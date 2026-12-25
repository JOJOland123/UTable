# 图标触发排序、列头筛选与表内查找替换

## 1. 仅点图标触发排序 (`sortable` + `[data-ut-sort]`)

UTable 对表头交互做了严格的热区防误触隔离：**点击表头标题文字或空白处不会意外触发排序**，仅在点击右侧双箭头排序图标（`↕`）时才按 `null → asc → desc → null` 切换：

- 按住 `Shift` 点击多列排序图标支持多列组合排序。
- 触发 `sort-change` 事件返回 `{ sorts, triggerColId, order }`。

```ts
{ field: "monthlySalary", title: "月薪", width: 140, sortable: true }
```

## 2. 仅点图标触发列头筛选 (`filter` + `[data-ut-filter]`)

列头开启 `filter` 后，标题旁会出现漏斗按钮，**仅点击漏斗图标时才弹出筛选面板**（`FilterPopoverController`），不会与排序、表头列拖拽或列宽拖拽冲突。

支持 4 种模式：

| 模式 | 配置示例 | 说明 |
| :--- | :--- | :--- |
| 文本筛选 | `filter: true` 或 `{ type: "text" }` | 支持 `contains`（包含）/ `equals`（精确）/ `startsWith`（前缀） |
| 多选枚举 | `{ type: "select", options? }` | 支持传固定选项；不传 `options` 时自动从当前数据去重采集并按 `dataVersion` 缓存（同一版数据反复打开弹窗不重复遍历 5 万行） |
| 数值区间 | `{ type: "number" }` | 支持最小/最大闭区间过滤 |
| 自定义谓词 | `{ type: "text", predicate: (row, val, col) => ... }` | 自定义任意行级筛选逻辑 |

- 可通过 `defaultFilters` 传入初始生效的筛选条件；
- 树形结构下开启筛选会自动保留命中子节点的完整祖先链路（`FilterModel.filterTreeRows`）；
- 常用 API：`setFilter(colId, value | null)`、`setFilters(map)`、`clearFilters(colId?)`、`getFilters()`。

### 服务端排序与筛选闭环 (`remoteFilter` / `remoteSort`)

<!-- framework:vue -->
若数据需要交由服务端排序过滤，开启 `remoteFilter: true` / `remoteSort: true` 后不在本地裁切数据，只需监听 `@filter-change` / `@sort-change` 调用 `tableApi.reload()`（`reload()` 会自动附带当前 `sorts` 与 `filters`）：

```vue
<script setup lang="ts">
const [Table, tableApi] = useTable({
  rowKey: "id",
  remoteFilter: true,
  remoteSort: true,
  columns: [
    { field: "dept", title: "部门", width: 140, filter: { type: "select" }, sortable: true },
  ],
  api: (params) => fetchList(params), // 自动收到 { sorts, filters, ... }
});
</script>

<template>
  <Table
    @filter-change="() => tableApi.reload(undefined, { resetPage: true })"
    @sort-change="() => tableApi.reload(undefined, { resetPage: true })"
  />
</template>
```
<!-- /framework -->

<!-- framework:native -->
若数据需要交由服务端排序过滤，开启 `remoteFilter: true` / `remoteSort: true` 后不在本地裁切数据，监听 `filter-change` / `sort-change` 主动拉取接口并调用 `grid.setData(rows)`：

```ts
const grid = createGrid(container, {
  rowKey: "id",
  remoteFilter: true,
  remoteSort: true,
  columns: [
    { field: "dept", title: "部门", width: 140, filter: { type: "select" }, sortable: true },
  ],
  data: initialRows,
});

const reloadRemote = async () => {
  const rows = await fetchList({ sorts: grid.getSorts(), filters: grid.getFilters() });
  grid.setData(rows);
};
grid.on("filter-change", reloadRemote);
grid.on("sort-change", reloadRemote);
```
<!-- /framework -->

## 3. 表内查找与批量替换 (`search`)

开启 `search: true` 后，焦点在表格内部按 `Ctrl+F`（或调用 `openSearch(initialQuery?)`）打开右上角悬浮查找条：

- **后台分段检索不卡输入**：超过 `2,000` 行时自动防抖，超过 `5,000` 行切换为每次 6ms 的时间片后台分段扫描，输入新关键字会立刻取消旧任务，在 50,000 × 500 大表里打字依然流畅。
- **高亮模式可配置 (`search.highlightMode`)**：支持 `"cell"`（仅高亮单元格）、`"text"`（仅重点标亮命中关键词）与 `"both"`（默认：单元格淡底定位 + 关键词文本重点标亮）。文本高亮基于浏览器原生 CSS Custom Highlight API（`CSS.highlights` + `::highlight(ut-search-match / ut-search-active)`），**不插入 `<mark>` 节点、零破坏 Vue 插槽 VNode**，旧浏览器自动回退单元格高亮；支持通过 `--ut-search-text-match-bg` / `--ut-search-text-active-bg` 等 CSS 变量自定义配色并内置暗黑主题适配。
- **粘性表头同步吸顶**：开启 `stickyHeader` 向下滚动时，查找浮条随粘性表头同帧吸顶停靠在视口右上角；滚到页面中段再按 `Ctrl+F` 打开也会直接对齐当前表头位置且不触发滚动跳动。
- **插槽 / 多字段列搜索**：查找引擎在纯数据层扫描（兼容虚拟滚动未挂载行），取值规则如下：
  1. **`searchValue`**（最高优先级，权威文本）：适合含状态字典翻译、标签拼接的自定义插槽列，不影响单元格渲染、复制、导出，且不参与 `replaceActive` / `replaceAll` 写回（保护底层字段编码不被误改）；返回 `null` 或 `""` 可将该列显式排除出搜索，且不受 60+ 列宽表跳过策略影响。
  2. **默认取值 + `fields` 联合补充**：未配置 `searchValue` 时，优先匹配 `formatter` / `field`；若同时声明了 `fields: ["pnr", "bigCode", "orderNo"]`，未命中时会继续补充扫描 `fields` 里的其余字段并精准高亮该格，纯多字段插槽无需手写函数。
- 支持高亮命中格与当前激活命中格、`Enter` / `Shift+Enter` 上下跳转；支持 **单格替换 (`replaceActive`)** 与 **全表批量替换 (`replaceAll`)**，全部纳入 `Ctrl+Z` 原子撤销栈。
- 常用 API：`openSearch()`、`closeSearch()`、`find(query, opts)`、`findNext()`、`findPrev()`、`replaceActive(text)`、`replaceAll(text)`。

```ts
const columns = [
  // 场景 1：纯多字段插槽，直接声明 fields 数组
  { title: "编码", fields: ["pnr", "bigCode"], width: 160 },
  // 场景 2：插槽内含状态翻译 / 派生文案，使用 searchValue（不影响渲染与复制）
  {
    field: "status",
    title: "订单状态",
    width: 140,
    searchValue: ({ row }) => `${statusMap[row.status] ?? ""} ${row.overdueDays > 0 ? `超${row.overdueDays}天` : ""}`,
  },
  // 场景 3：操作列或隐藏编码列，返回 null 排除参与搜索
  { title: "操作", width: 120, searchValue: () => null },
];
```

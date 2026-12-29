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
若数据需要交由服务端排序过滤，开启 `remoteFilter: true` / `remoteSort: true` 后不在本地裁切数据，且表格配置了 `api` 时会在排序或筛选变化后自动调用 `reload()`（仅在对应开关开启且有激活条件时附带 `sorts` / `filters`，无需重复绑定 `@filter-change` / `@sort-change` 手动触发；自动 `reload` 遵循 `pagination.resetPage`：`filter` 默认回第 1 页，`sort` 默认停留在当前页，如需排序也回第 1 页可配 `pagination: { resetPage: { sort: true } }`）：

```vue
<script setup lang="ts">
const [Table] = useTable({
  rowKey: "id",
  remoteFilter: true,
  remoteSort: true,
  columns: [
    { field: "dept", title: "部门", width: 140, filter: { type: "select" }, sortable: true },
  ],
  api: (params) => fetchList(params), // 有条件时自动收到 { sorts?, filters?, ... }
  // 若后端字段名不同，可在 beforeFetch 中转换并移除 sorts / filters：
  // beforeFetch: ({ sorts, filters: _filters, ...rest }) =>
  //   sorts?.[0] ? { ...rest, orderBy: sorts[0].colId } : rest,
});
</script>

<template>
  <Table />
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

- **大表不卡输入**：超 2,000 行自动防抖，超 5,000 行切后台分段扫描，打字和滚动都流畅。
- **高亮模式 (`search.highlightMode`)**：支持 `"cell"`（高亮单元格）、`"text"`（只高亮命中文字）和 `"both"`（默认，格子淡底 + 关键词重点标亮）。基于原生 `CSS.highlights`，不改 DOM 结构，直接兼容 Vue 插槽和暗黑模式，旧浏览器自动回退单元格高亮。
- **随粘性表头吸顶**：开启 `stickyHeader` 向下滚动时，查找条紧跟表头停在右上角，滚到页面中间按 `Ctrl+F` 也不会跳回顶部。
- **插槽 / 多字段搜索**：数据层直接扫描（未滚到的行也能搜到）：
  - **纯多字段插槽**：列上配 `fields: ["pnr", "bigCode"]`，不用写函数。
  - **带中文翻译 / 拼接文案的插槽**：配 `searchValue`，可返回单值或数组（自动忽略 `null` / `undefined` / `""`，保留 `0`，避免跨项误拼）。配了 `searchValue` 后该列只按它的返回值搜索，不影响渲染、复制和替换；返回 `null`、`""` 或 `[]` 可排除该列。
- **跳转与替换**：`Enter` / `Shift+Enter` 上下跳转，支持 `replaceActive` / `replaceAll` 且接入 `Ctrl+Z` 撤销。
- 常用 API：`openSearch()`、`closeSearch()`、`find(query, opts)`、`findNext()`、`findPrev()`、`replaceActive(text)`、`replaceAll(text)`。

```ts
const columns = [
  // 纯多字段插槽：直接列 fields
  { field: "pnr", fields: ["pnr", "bigCode"], title: "编码", width: 160 },
  // 含中文翻译 / 标签拼接：searchValue 直接返回数组
  {
    field: "status",
    title: "订单状态",
    width: 160,
    searchValue: ({ row }) => [
      row.pnr,
      statusMap[row.status],
      row.overdueDays > 0 ? `超${row.overdueDays}天` : null,
    ],
  },
  // 操作列：返回 null 不参与搜索
  { title: "操作", width: 120, searchValue: () => null },
];
```

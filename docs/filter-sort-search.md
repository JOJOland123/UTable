# 图标触发排序、列头筛选与表内查找替换

## 1. 仅点图标触发排序 (`sortable` + `[data-ut-sort]`)

UTable 对表头交互做了严格的热区防误触隔离：**点击表头标题文字或空白处不会意外触发排序**，仅在点击右侧双箭头排序图标（`↕`）时才按 `null → asc → desc → null` 切换：

- 按住 `Shift` 点击多列排序图标支持多列组合排序。
- 触发 `sort-change` 事件返回 `{ sorts, triggerColId, order }`。

```ts
{ id: "monthlySalary", field: "monthlySalary", title: "月薪", width: 140, sortable: true }
```

## 2. 仅点图标触发列头筛选 (`filter` + `[data-ut-filter]`)

列头开启 `filter` 后，标题旁会出现漏斗按钮，**仅点击漏斗图标时才弹出筛选面板**（`FilterPopoverController`），不会与排序、表头列拖拽或列宽拖拽冲突。

支持 4 种模式：

| 模式 | 配置示例 | 说明 |
| :--- | :--- | :--- |
| 文本筛选 | `filter: true` 或 `{ type: "text" }` | 支持 `contains`（包含）/ `equals`（精确）/ `startsWith`（前缀） |
| 多选枚举 | `{ type: "select", options? }` | 支持传固定选项；不传 `options` 时自动从当前数据去重采集并支持关键字二次搜选项 |
| 数值区间 | `{ type: "number" }` | 支持最小/最大闭区间过滤 |
| 自定义谓词 | `{ type: "text", predicate: (row, val, col) => ... }` | 自定义任意行级筛选逻辑 |

- 若需交由服务端筛选，开启 `remoteFilter: true` 后只派发 `filter-change` 事件，不在本地过滤数据。
- 树形结构下开启筛选会自动保留命中子节点的完整祖先链路（`FilterModel.filterTreeRows`）。
- 常用 API：`grid.setFilter(colId, value | null)`、`grid.setFilters(map)`、`grid.clearFilters(colId?)`、`grid.getFilters()`。

## 3. 表内查找与批量替换 (`search`)

开启 `search: true` 后，焦点在表格内部按 `Ctrl+F`（或调用 `grid.openSearch(initialQuery?)`）打开右上角悬浮查找条：

- 支持全量 50,000 行高亮命中格、高亮当前激活命中格、`Enter` / `Shift+Enter` 上下跳转，宽表场景自动按需预筛列元信息以维持毫秒级检索。
- 支持 **单格替换 (`replaceActive`)** 与 **全表批量替换 (`replaceAll`)**，全部纳入 `Ctrl+Z` 原子撤销栈。
- 常用 API：`openSearch()`、`closeSearch()`、`find(query, opts)`、`findNext()`、`findPrev()`、`replaceActive(text)`、`replaceAll(text)`。

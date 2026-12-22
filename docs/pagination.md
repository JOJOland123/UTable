# 分页与吸底置底 (Pagination & Sticky Bottom)

UTable 内置零依赖分页引擎与分页条组件，通过统一的 `pagination` 配置同时覆盖 **后端分页（默认）** 与 **前端切片分页**，并可与 `stickyHeader` 共享底层 `ScrollController` 实现高性能 GPU 吸底置底。

## 1. 启用与模式选择

- **不传或 `pagination: false`**：关闭分页，零分页 DOM 创建。
- **`pagination: true` 或配置对象**：开启分页，**默认 `mode: "server"`（后端分页）**。
- **`mode: "client"`**：前端切片分页，在筛选与排序之后自动切片渲染，同时保持 `getData()`（全量源数据）和 `getDisplayData()`（全量筛选排序结果）语义不变。

```ts
// 后端分页（默认）
createGrid(el, {
  columns,
  data: currentPageRows,
  pagination: {
    currentPage: 1,
    pageSize: 20,
    total: 260,
    sticky: true,
  },
});

// 前端切片分页
createGrid(el, {
  columns,
  data: allRows,
  pagination: {
    mode: "client",
    pageSize: 20,
    autoSeq: true,
  },
});
```

## 2. Vue 3 Props 驱动与显式 `reload()` 查询

在 Vue 3 中可直接向 `<UTable />` 传入 `api`、`searchInfo`、`pagination` 与 `totalField`：

- 挂载后自动携带 `{ currentPage, pageSize, sorts, filters, ...searchInfo }` 请求接口，并按 `totalField`（默认自动兼容 `total` / `totalCount` / `count` / `data.total` 等）回填总条数。
- 为避免深监听开销，组件**不对 `searchInfo` 做自动 `watch`**；变更查询条件后请显式调用 `tableApi.reload(undefined, { resetPage: true })`，`reload()` 会按需读取最新 `searchInfo` / `api` 等 Props 并回到第 1 页请求。
- 内置单调递增 `requestSeq` 竞态保护，快速翻页或切换条件时较慢的旧请求结果会被自动丢弃。

```vue
<UTable
  ref="tableRef"
  row-key="id"
  show-seq
  :columns="columns"
  :api="fetchList"
  :search-info="query"
  total-field="meta.total"
  :pagination="{ pageSize: 20, sticky: true }"
/>
<!-- 点击查询时：tableRef.value?.tableApi.reload(undefined, { resetPage: true }) -->
```

## 3. 可配置 `resetPage` 重置策略

通过 `pagination.resetPage` 精细控制各操作触发时是否自动回到第 1 页：

| 触发项 | 默认值 | 说明 |
| :--- | :--- | :--- |
| `search` | `true` | 供外部或自定义逻辑参考的查询重置开关（Vue 不再自动深监听 `searchInfo`） |
| `filter` | `true` | 表头列筛选变化时自动回第 1 页 |
| `pageSize` | `true` | 切换每页条数时自动回第 1 页 |
| `sort` | `false` | 排序变化时默认留在当前页 |
| `reload` | `false` | 调用 `tableApi.reload()` 默认留在当前页，单次可传 `reload(params, { resetPage: true })` 覆盖 |

传入 `resetPage: false` 可一键关闭全部自动重置。

## 4. GPU 吸底置底与自定义 `#pagination` 插槽

- **吸底置底**：开启 `pagination: { sticky: true }` 或 `{ sticky: { offsetBottom: 12 } }` 后，复用 `ScrollController` 单次监听与 `ResizeObserver` 缓存高度，滚动期间仅写 `translate3d(0, -Npx, 0)`（零额外监听、零同步回流），并自动将底部吸底横向滚动条抬升到分页条上方防重叠。
- **自定义插槽**：在 Vue 中提供 `<template #pagination="{ currentPage, pageSize, total, pageCount, setPage, setPageSize }">` 时，会自动隐藏内置分页 UI 并将其挂载到吸底容器内，直接继承吸底能力。

# 分页与吸底置底 (Pagination & Sticky Bottom)

通过 `pagination` 统一配置 **后端分页（默认）** 与 **前端分页**，支持吸底置底与自定义分页条。

## 1. 启用与模式选择

- **不传或 `pagination: false`**：关闭分页，零分页 DOM 创建。
- **`pagination: true` 或配置对象**：开启分页，**默认 `mode: "server"`（后端分页）**。
- **`mode: "client"`**：前端切片分页，在筛选与排序之后自动切片渲染，同时保持 `getData()`（全量源数据）和 `getDisplayData()`（全量筛选排序结果）语义不变。

<!-- framework:vue -->
```vue
<!-- 后端分页（默认）：Props 驱动 + 显式 reload() 查询 -->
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

<!-- 前端切片分页 -->
<UTable
  row-key="id"
  show-seq
  :columns="columns"
  :data="allRows"
  :pagination="{ mode: 'client', pageSize: 20, autoSeq: true }"
/>
```

## 2. Props 驱动与 `reload()` 查询

- 传入 `api`、`searchInfo`、`pagination` 与 `totalField` 后，挂载时自动带上 `{ currentPage, pageSize, ...searchInfo }`（开启 `remoteSort` / `remoteFilter` 且有激活条件时附带 `sorts` / `filters`）请求接口并回填总条数。
- 查询条件变化后，调用 `tableApi.reload(undefined, { resetPage: true })` 按最新 `searchInfo` 回到第 1 页重新查询（快速翻页或切条件时自动忽略过期响应）。
<!-- /framework -->

<!-- framework:native -->
```ts
// 后端分页（默认）
const grid = createGrid(el, {
  columns,
  data: currentPageRows,
  pagination: {
    currentPage: 1,
    pageSize: 20,
    total: 260,
    sticky: true,
  },
});

// 监听翻页 / 条数切换后拉取新页数据
grid.on("page-change", async ({ currentPage, pageSize }) => {
  const res = await fetchList({ currentPage, pageSize });
  grid.setData(res.list);
  grid.setPagination({ total: res.total });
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
<!-- /framework -->

## 3. 可配置 `resetPage` 重置策略

通过 `pagination.resetPage` 精细控制各操作触发时是否自动回到第 1 页：

| 触发项 | 默认值 | 说明 |
| :--- | :--- | :--- |
| `search` | `true` | 查询重置开关 |
| `filter` | `true` | 表头列筛选变化时自动回第 1 页（`mode: "server"` 下仅在开启 `remoteFilter` 时生效） |
| `pageSize` | `true` | 切换每页条数时自动回第 1 页 |
| `sort` | `false` | 排序变化时默认留在当前页（开启后，`mode: "server"` 下仅在开启 `remoteSort` 时生效） |
| `reload` | `false` | 刷新默认留在当前页，单次可传 `{ resetPage: true }` 覆盖 |

传入 `resetPage: false` 可一键关闭全部自动重置；服务端分页下未开启 `remoteFilter` / `remoteSort` 时，本地筛选/排序仅作用于当前页数据，不会重置页码。

## 4. 吸底置底与自定义分页条

- **吸底置底**：开启 `pagination: { sticky: true }` 或 `{ sticky: { offsetBottom: 12 } }`，滚动时分页条自动贴底，底部横向滚动条会自动抬升到分页条上方防重叠。
<!-- framework:vue -->
- **自定义 `#pagination` 插槽**：在 Vue 中提供 `<template #pagination="{ currentPage, pageSize, total, pageCount, setPage, setPageSize }">` 时，会自动隐藏内置分页 UI 并将其挂载到吸底容器内，直接继承吸底能力。
<!-- /framework -->
<!-- framework:native -->
- **自定义分页条**：原生模式下可设置 `pagination: { hideBuiltin: true }` 隐藏内置分页 UI，配合 `grid.getPagination()`、`grid.setPagination(...)` 与 `page-change` 事件对接任意自定义分页组件。
<!-- /framework -->

# 快速上手与业务接入指南

欢迎使用 **UTable**（npm 包名 `utable-grid`）：零三方运行时依赖的高性能双向虚拟滚动数据表格引擎，支持 **50,000 行 × 500 列**稳定流畅渲染，兼顾原生 TS/JS 与 Vue 3.3+ 组合式接入。

---

## 1. 安装与多入口介绍

```bash
pnpm add utable-grid
# 或 npm install utable-grid
```

> **重要**：请在应用入口或组件文件显式引入样式 `import "utable-grid/style.css"`。包已在 `package.json` 中声明 `"sideEffects": ["**/*.css"]`，Vite / Webpack / Rollup 打包时不会误裁剪样式。

<!-- framework:vue -->
| 入口路径 | 适用场景 | 核心导出 |
| :--- | :--- | :--- |
| `utable-grid/vue` | **Vue 3.3+ 业务项目（推荐）** | `useTable`、`UseTable`、`UTable`、`UTableApi`、`useTableContext`、`VueColumnDef` |
| `utable-grid/plugins` | 按需扩展插件 | `createColumnSettingsPlugin`、`createStatusBarPlugin`、`createBannerLayerPlugin`、`createRowFilterPlugin` 等 |
| `utable-grid/core` | 纯 TS 类型与工具（可选） | 核心模型、类型与守卫工具 |
<!-- /framework -->

<!-- framework:native -->
| 入口路径 | 适用场景 | 核心导出 |
| :--- | :--- | :--- |
| `utable-grid` | 全量默认入口 | `createGrid`、核心模型与类型 |
| `utable-grid/dom` | 原生 DOM 渲染层 | `createGrid`、DOM 辅助工具 |
| `utable-grid/core` | 纯 TS 内核（可运行于 Web Worker） | `ColumnModel`、`VirtualEngine`、`FilterModel`、`SearchModel`、`SelectionModel`、`ValidationModel`、`GroupModel`、`TreeModel`、`HistoryModel`、类型与守卫工具 |
| `utable-grid/plugins` | 按需扩展插件 | `createColumnSettingsPlugin`、`createStatusBarPlugin`、`createBannerLayerPlugin`、`createRowFilterPlugin` 等 |
<!-- /framework -->

---

<!-- framework:vue -->
## 2. 5 分钟 Vue 3 上手（`useTable`）

推荐采用 `[Table, tableApi] = useTable(options)` 组合式写法，支持完整泛型推导、服务端异步请求、内置功能列快捷开关（`showCheckbox` / `showSeq` / `showAction`）与 Vue 模板插槽：

```vue
<script setup lang="ts">
import { useTable, type VueColumnDef } from "utable-grid/vue";
import "utable-grid/style.css";

interface OrderRow {
  id: number;
  orderNo: string;
  customer: string;
  amount: number;
  status: "待审核" | "已完成" | "已取消";
  remark: string;
}

const columns: VueColumnDef<OrderRow>[] = [
  { field: "orderNo", title: "订单编号", width: 150, fixed: "left", sortable: true, filter: true },
  { field: "customer", title: "客户名称", width: 150, filter: true },
  {
    field: "amount",
    title: "订单金额",
    width: 130,
    align: "right",
    sortable: true,
    filter: { type: "number" },
    formatter: ({ value }) => `¥${Number(value ?? 0).toLocaleString("en-US")}`,
    summary: (rows) => `¥${rows.reduce((sum, r) => sum + r.amount, 0).toLocaleString("en-US")}`,
  },
  { field: "status", title: "状态", width: 110, filter: { type: "select" }, slots: { default: "statusTag" } },
  { field: "remark", title: "备注说明", width: 180, focusExpand: { minWidth: 320 } },
];

const [Table, tableApi] = useTable<OrderRow>({
  rowKey: "id",
  height: 520,
  rowHeight: 44,
  stripe: true,
  border: "full",
  showCheckbox: true,
  showSeq: true,
  showAction: { width: 120 },
  showSummary: true,
  showOverflow: "tooltip",
  focusExpand: true,
  search: true,
  statusBar: true,
  columns,
  api: async (params) => {
    const res = await fetch(`/api/orders?page=${params.currentPage ?? 1}`).then((r) => r.json());
    return res;
  },
  afterFetch: (res) => res.list,
});

const handleExport = () => {
  const matrix = tableApi.getExportData();
  console.log("导出矩阵：", matrix.headers, matrix.rows.length);
};
</script>

<template>
  <div style="display: flex; flex-direction: column; gap: 10px;">
    <div style="display: flex; gap: 8px;">
      <button type="button" @click="() => tableApi.reload({ currentPage: 1 })">刷新列表</button>
      <button type="button" @click="handleExport">读取导出数据</button>
    </div>

    <Table>
      <template #statusTag="{ value }">
        <span>{{ value }}</span>
      </template>

      <template #action="{ row }">
        <button type="button" @click="() => tableApi.updateRow(row.id, { status: '已完成' })">审核通过</button>
      </template>

      <!-- 全局自定义可移入 Tooltip -->
      <template #tooltip="{ column, defaultText }">
        <div>
          <strong>{{ column.title }}</strong>
          <div>{{ defaultText }}</div>
        </div>
      </template>

      <!-- 空态与筛选空态区分 -->
      <template #empty="{ filtered }">
        <div>{{ filtered ? "当前筛选条件下无匹配订单" : "暂无订单数据" }}</div>
      </template>
    </Table>
  </div>
</template>
```

---

## 3. 与 Element Plus / Ant Design Vue 混用接入指南

UTable 内置样式严格限定在 `.ut-root` / `.ut-popup*` / `--ut-*` 作用域，与主流 UI 库可直接混用，开箱注意两点即可：

1. **单元格内嵌 `<el-select>` / `<el-date-picker>` / `<a-select>`**：
   - 这些组件的下拉面板默认通过 `<Teleport to="body">` 挂载在 `.el-popper` / `.el-select-dropdown` / `.ant-select-dropdown` 中。
   - 若表格开启了 `focusExpand`，UTable 已内置常见组件库浮层白名单并在选值期间防误收起；如使用自研全局弹层，只需给弹层根节点加上 `data-ut-focus-keep` 或通过 `focusExpand: { ignoreOutsideSelector: ".my-popper" }` 声明即可。
   - 修改完字段后在控件的 `@change` / `@update:model-value` 中调用 `setValue(field, val)`，UTable 会自动同步脏标、校验消红与撤销栈。
2. **把 `<Table>` 放进 `<el-dialog>` / `<a-modal>` 弹框里**：
   - 无需手动调整 `z-index`：UTable 的 Tooltip、筛选面板、校验气泡、右键菜单与列设置浮层会自动沿祖先链探测最高弹窗层级并顺延覆盖，遇到原生 `<dialog open>` 或浏览器全屏时也会自动挂载到 Top Layer / 全屏宿主中。
   - 若业务使用了特殊第三方传送层，可传 `popupContainer` 与 `popupZIndex` 显式接管。
<!-- /framework -->

<!-- framework:native -->
## 2. 5 分钟纯原生 TS/JS 上手（`createGrid`）

```ts
import { createGrid, type ColumnDef } from "utable-grid";
import "utable-grid/style.css";

interface UserRow {
  id: number;
  empNo: string;
  name: string;
  department: string;
}

const columns: ColumnDef<UserRow>[] = [
  { type: "seq", title: "#", fixed: "left" },
  { field: "empNo", title: "工号", width: 120, sortable: true, filter: true },
  { field: "name", title: "姓名", width: 120 },
  { field: "department", title: "所属部门", minWidth: 160, flex: 1 },
];

const grid = createGrid<UserRow>(document.getElementById("grid-container")!, {
  rowKey: "id",
  height: 460,
  rowHeight: 42,
  columns,
  data: [
    { id: 1, empNo: "EMP1001", name: "张伟", department: "基础架构组" },
    { id: 2, empNo: "EMP1002", name: "李娜", department: "体验工程组" },
  ],
});

// 组件卸载或页面离开时释放监听与浮层节点
// grid.destroy();
```

---

## 3. 与第三方弹窗 / 原生 `<dialog>` 混用说明

- 无需手动调整 `z-index`：UTable 的 Tooltip、筛选面板、校验气泡、右键菜单与列设置浮层会自动沿祖先链探测最高弹窗层级并顺延覆盖，遇到原生 `<dialog open>` 或浏览器全屏时也会自动挂载到 Top Layer / 全屏宿主中。
- 若在单元格内嵌自研下拉浮层且开启了 `focusExpand`，只需给浮层根节点加上 `data-ut-focus-keep` 或通过 `focusExpand: { ignoreOutsideSelector: ".my-popper" }` 声明即可防止选值时误收起。
<!-- /framework -->

---

## 高频 FAQ

- **容器高度怎么配？**
  - 常规列表与工作台推荐固定 `height: 500` 或跟随父容器高度（`height: 100%; min-height: 0;`），表体内部使用独立虚拟滚动条；需要随内容自然撑高并与外层页面联动吸顶时可传 `height: "auto"`，底层依然启用外层视口纵向虚拟化裁剪，仅渲染外层可见视口 + 缓冲区行（千行以上同样维持常量 DOM）。
- **`rowKey` 是必须传的吗？**
  - 纯只读静态展示表可不传（默认按行下标）；只要涉及**勾选、排序筛选后保持状态、行内编辑、CRUD 差量、展开/树形、拖拽、带状态的单元格**，都应传入稳定的 `rowKey` 或 `getRowKey`。详见 [API 手册第 1 节](./api-reference.md#1-行主键-rowkey--getrowkey-是否必须)。
<!-- framework:vue -->
- **为什么 Vue 版不支持 `v-model:data`？**
  - 对 50,000 行对象数组建立深度响应式 Proxy 与双向 watch 会造成显著首屏与内存开销；Vue 版采用单向 `data` + `tableApi.updateRow()` / `setValue()` + `getRecordset()` 获取差量集，首屏与滚动维持在恒定毫秒级。
<!-- /framework -->
- **需要支持 Win7 / Chrome 109 等老内核吗？**
  - 内置一次性布局能力探测，老版本浏览器（Chrome < 123）会自动回退至兼容性垂直居中容器，保证文本单行省略与 Tooltip 触发一致。

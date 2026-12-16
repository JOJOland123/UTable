# Vue 3 胶水层接入指南 (`useTable` / `UseTable`)

UTable 提供轻量化、零额外三方 UI 依赖的 Vue 3.3+ 适配层（入口 `utable-grid/vue`），遵循 `[Table, tableApi] = useTable(options)`（同时导出大写别名 `UseTable`）与 `<UTable />` 组件两种使用风格，通过 **池化 `<Teleport>` Portal** 将 Vue 插槽渲染进底层原生 DOM 行/列对象池中，实现「原生性能 + Vue 模板体验」。

## 1. 安装与按需引入

```ts
import { UseTable, useTable, UTable } from "utable-grid/vue";
import type { VueColumnDef, UTableApi } from "utable-grid/vue";
import "utable-grid/style.css";
```

## 2. 推荐用法：`const [Table, tableApi] = useTable(options)`（或 `UseTable`）

支持完整 `Row` 泛型推导（内部已用 `NoInfer` 包裹 `options`，避免列回调引用 `tableApi` 时产生 TS 循环推断）：

```vue
<script setup lang="ts">
import { h } from "vue";
import { useTable, type VueColumnDef } from "utable-grid/vue";
import "utable-grid/style.css";

interface EmployeeRow {
  id: number;
  empNo: string;
  name: string;
  department: string;
  monthlySalary: number;
}

const columns: VueColumnDef<EmployeeRow>[] = [
  { id: "select", type: "checkbox", title: "", width: 42, fixed: "left" },
  { id: "seq", type: "seq", title: "#", fixed: "left" },
  { id: "expand", type: "expand", title: "详情", width: 54, fixed: "left" },
  { id: "empNo", field: "empNo", title: "工号", width: 130, fixed: "left", sortable: true, filter: true },
  {
    id: "name",
    field: "name",
    title: "姓名（JSX/h 函数插槽）",
    width: 150,
    slots: {
      default: ({ row, setValue, errors }) =>
        h("input", {
          value: row.name,
          class: errors.name ? "is-err" : "",
          onInput: (e: Event) => setValue("name", (e.target as HTMLInputElement).value),
        }),
    },
  },
  { id: "monthlySalary", field: "monthlySalary", title: "月薪", width: 130, sortable: true },
  { id: "ops", field: "id", title: "操作", width: 120, fixed: "right", slots: { default: "ops" } },
];

const [Table, tableApi] = useTable<EmployeeRow>({
  rowKey: "id",
  rowHeight: 46,
  api: async (params) => fetchEmployeePage(params),
  beforeFetch: (params) => ({ ...params, pageSize: 50 }),
  afterFetch: (res) => res.records,
  columns,
});
</script>

<template>
  <button @click="() => tableApi.reload({ dept: 'arch' })">刷新</button>
  <button @click="() => tableApi.setTheme('dark')">切换暗黑</button>

  <Table @row-click="({ row }) => console.log(row.empNo)">
      <!-- 列级/表级可移入自定义 Tooltip -->
      <template #tooltip="{ column, defaultText }">
        <div><strong>{{ column.title }}</strong>：{{ defaultText }}</div>
      </template>
      <template #ops="{ row }">
        <button @click="tableApi.toggleRowExpand(row.id)">详情</button>
      </template>
      <template #expand-content="{ row }">
        <div>档案备注：{{ row.name }} - ¥{{ row.monthlySalary }}</div>
      </template>
  </Table>
</template>
```

## 3. 组件直接用法与单向数据流（`<UTable :data="rows" />`）

出于 50,000 行大数据性能考虑，Vue 胶水层采用**纯单向数据流**（不启用高开销 `v-model` 双向深度 diff）：外部更新列表数组引用时 O(1) 触发视图刷新；表格内部行编辑、粘贴或批量修改统一通过事件（`@row-change` / `@paste`）与 `tableApi.getDataSource()` / `tableApi.getRecordset()` 获取差量记录集。

常用动态 Props（`data`、`columns`、`theme`、`height`、`stripe`、`border`、`locale`、`highlightCrosshair`、`scrollbarXPosition`、`grouping`、`pinnedTopRows`、`pinnedBottomRows`）均支持响应式同步生效：

```vue
<UTable
  ref="tableRef"
  :data="rows"
  row-key="id"
  :columns="columns"
  :theme="theme"
  :stripe="stripe"
  :border="borderMode"
  @selection-change="handleSelect"
>
  <template #ops="{ row }">...</template>
  <template #expand="{ row }">...</template>
  <template #empty="{ filtered }">{{ filtered ? "无筛选匹配" : "暂无数据" }}</template>
  <template #row-before="{ row }">...</template>
  <template #row-after="{ row }">...</template>
</UTable>
```

## 4. `UTableApi`（别名 `TableApi`）核心方法清单

| 分类 | 方法 / 响应式属性 |
| :--- | :--- |
| 响应式状态 | `state`、`loading`、`selectedKeys`、`selectedRows` |
| 配置与生命周期 | `setState()`、`setProps()`、`reload(params?)`（自动携带当前 `sorts` / `filters`）、`setLoading(bool)`、`getGrid()` / `getTableInstance()` |
| 数据与差量 | `getDataSource()`、`setData(rows)`、`insert()`、`remove()`、`updateRow()`、`applyTransaction()`、`getRecordset()`、`revertData()`、`refreshRows()` |
| 列配置 | `setTableColumns(cols)`、`getColumnState()`、`applyColumnState()` |
| 选择态 | `getSelectRowKeys()`、`getSelectRows()`、`getSelectionState()`、`setSelectedRowKeys()`、`clearSelectedRowKeys()`、`toggleAllSelection()`、`getRadioRowKey()`、`getRadioRow()`、`setRadioRowKey()` |
| 筛选 / 校验 / 样式与交互 | `setFilter()`、`setFilters()`、`clearFilters()`、`getFilters()`、`getSorts()`、`validate()`、`clearValidation()`、`getValidationErrors()`、`undo()`、`redo()`、`openSearch()`、`closeSearch()`、`scrollToCell()`、`toggleMaximize()`、`getExportData()`、`toggleRowExpand()`、`expandAllRows()`、`collapseAllRows()`、`toggleTreeNode()`、`expandAllTreeNodes()`、`collapseAllTreeNodes()`、`setPinnedTopRows()`、`setPinnedBottomRows()`、`setTheme()`、`getTheme()`、`setDensity()`、`setThemeTokens()`、`setHeight()`、`setStripe()`、`setBorder()`、`setLocale()`、`setHighlightCrosshair()`、`setScrollbarXPosition()`、`setGrouping()` |

## 5. 插槽池化与性能优化机制 (`createVuePortalPool`)

- 当某列配置了 Vue 插槽（`slots.default` / `slots.header` 或 `#<colId>` / `#<field>`），底层通过 `reuseOnRecycle: true` 复用单元格容器对应的 `<Teleport>`：纵向/横向虚拟滚动切换绑定行时**仅更新该格自己的 `ShallowRef` 参数**，不会卸载重建 `<Teleport>`，其余单元格保持零重绘。
- 任意 Vue 自定义单元格子组件内部还可调用 `useTableContext<Row>()` 直接获取所属 `UTableApi`。
- 可访问在线 [Vue 3 演示工作台](https://jojoland123.github.io/UTable/vue-demo.html) 或本地运行 `pnpm run dev` 体验 `UseTable` 交互、弹框/组件库联动与实时 **50,000 × 500** 性能压测。

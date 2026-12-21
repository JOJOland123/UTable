# Vue 3 组件接入指南 (`useTable` / `UseTable`)

UTable 提供轻量、无额外三方 UI 依赖的 Vue 3.3+ 组件封装（入口 `utable-grid/vue`），支持 `[Table, tableApi] = useTable(options)`（同时导出大写别名 `UseTable`）和 `<UTable />` 组件两种写法，通过插槽容器复用把 Vue 模板内容放进底层高性能 DOM 行/列格子里，既保留原生滚动速度，又能自然写 Vue 模板。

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
  { field: "empNo", title: "工号", width: 130, fixed: "left", sortable: true, filter: true },
  {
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
  { field: "monthlySalary", title: "月薪", width: 130, sortable: true },
  { title: "操作", width: 120, fixed: "right", slots: { default: "ops" } },
];

const [Table, tableApi] = useTable<EmployeeRow>({
  rowKey: "id",
  rowHeight: 46,
  showCheckbox: true,
  showSeq: true,
  showExpand: { title: "详情", width: 54 },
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

出于 50,000 行大数据性能考虑，Vue 封装采用**纯单向数据流**（不启用高开销的 `v-model` 深度双向监听）：外部更换列表数组引用时立刻局部刷新视图；表格内行编辑、粘贴或批量修改统一通过事件（`@row-change` / `@paste`）与 `tableApi.getDataSource()` / `tableApi.getRecordset()` 获取增删改明细。

> 提示：Vue 封装已刻意隐藏底层原生 DOM 渲染器字段（`cellRenderer`、`headerRenderer`、`tooltipRenderer`、`emptyRenderer` 等），自定义单元格/表头/弹窗/空状态一律直接使用 `#插槽` 或列上的 `slots`。

### 行内编辑受控写法与注意事项

在可编辑单元格插槽中，请使用受控绑定（如 `:model-value` + `@update:model-value` / `@change`）并调用 `setValue` / `setValues` 写入，不要直接对 `row.xxx` 使用 `v-model`（直接原地修改会绕过脏角标、校验消红、撤销栈与 `getRecordset()` 差量追踪）。实际使用时注意以下两点：

1. **原生 `<input>` 与中文输入法（IME）**：
   - 不需要逐字联动时，原生 `<input>` 推荐直接使用 `@change`（失焦或回车提交），既避免打拼音中间态写入，也减少高频重绘与撤销记录碎片。
   - 若确实需要实时输入响应，请在 `@input` 中过滤组合输入态，并配合 `@compositionend` 上屏后提交一次（`<el-input>` / `<a-input>` 等组件库已内置 IME 处理，直接用 `@update:model-value` 或 `@change` 即可）：
     ```html
     <input
       :value="row.name"
       @input="(e) => {
         if (!(e as InputEvent).isComposing) {
           setValue('name', (e.target as HTMLInputElement).value);
         }
       }"
       @compositionend="(e) => setValue('name', (e.target as HTMLInputElement).value)"
     />
     ```
2. **弹窗选值或异步回调回写请按 `rowKey` 更新**：
   - 底层开启了虚拟滚动槽位复用（`reuseOnRecycle: true`），插槽传入的 `setValue` 始终绑定该 DOM 槽位**当前**所在的行。若在打开弹窗或发起异步请求后延迟调用 `setValue`，期间发生滚动可能导致写入串行或槽位卸载后静默失效。
   - 正确做法是在触发交互时按值捕获 `rowKey`，异步完成后通过 `tableApi.updateRow(targetRowKey, patch, "user")` 按主键精准回写：
     ```ts
     const openUserPicker = (targetRowKey: RowKey) => {
       showDialog({
         onConfirm(pickedUser) {
           tableApi.updateRow(targetRowKey, { owner: pickedUser.name }, "user");
         },
       });
     };
     ```

常用动态 Props（`data`、`columns`、`showCheckbox`、`showRadio`、`showSeq`、`showExpand`、`showDrag`、`theme`、`height`、`stripe`、`border`、`locale`、`highlightCrosshair`、`scrollbarXPosition`、`grouping`、`pinnedTopRows`、`pinnedBottomRows`）均支持响应式同步生效：

### 内置非业务功能列快捷 Props

Vue 层将复选框、单选框、序号、展开行、行拖拽手柄抽离为独立的表格级 Props（均支持传 `boolean` 或对象覆写标题/宽度/`seqStartIndex`/`fixed` 等），让业务 `columns` 保持纯粹：

- `showCheckbox` / `showRadio` / `showSeq` / `showExpand` / `showDrag`（类型：`VueUtilityColumnOption`）
- **固定前置顺序**：`drag` → `expand` → `checkbox` → `radio` → `seq` → 业务 `columns`
- **智能左固定**：当业务列中存在 `fixed: "left"` 时，快捷功能列默认自动继承 `fixed: "left"`（对象中显式传 `fixed: undefined` 可关闭）
- **兼容与自动去重**：`columns` 中仍可直接手写 `{ type: "seq" }` 等功能列以自定义插入位置；若 `columns` 已包含同 `type` 列，对应快捷开关会自动跳过不重复生成

```vue
<UTable
  ref="tableRef"
  :data="rows"
  row-key="id"
  :columns="columns"
  show-checkbox
  :show-seq="{ title: '序号', seqStartIndex: 21 }"
  :theme="theme"
  :stripe="stripe"
  :border="borderMode"
  @checkbox-change="handleSelect"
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
| 响应式状态 | `state`、`loading`、`selectedKeys`、`selectedRows`、`radioRowKey`、`radioRow` |
| 配置与生命周期 | `setState()`、`setProps()`、`reload(params?)`（自动携带当前 `sorts` / `filters`）、`setLoading(bool)`、`getGrid()` / `getTableInstance()` |
| 数据与差量 | `getDataSource()`、`setData(rows)`、`insert()`、`remove()`、`updateRow()`、`applyTransaction()`、`getRecordset()`、`revertData()`、`refreshRows()` |
| 列配置 | `setTableColumns(cols)`、`getColumnState()`、`applyColumnState()` |
| 选择态 | `getSelectedRowKeys()`、`getSelectedRows()`、`getSelectionState()`、`setSelectedRowKeys()`、`clearSelectedRowKeys()`、`toggleAllSelection()`、`getRadioRowKey()`、`getRadioRow()`、`setRadioRowKey()`、`clearRadio()` |
| 筛选 / 校验 / 样式与交互 | `setFilter()`、`setFilters()`、`clearFilters()`、`getFilters()`、`getSorts()`、`validate()`、`clearValidation()`、`getValidationErrors()`、`undo()`、`redo()`、`openSearch()`、`closeSearch()`、`scrollToCell()`、`toggleMaximize()`、`getExportData()`、`toggleRowExpand()`、`expandAllRows()`、`collapseAllRows()`、`toggleTreeNode()`、`expandAllTreeNodes()`、`collapseAllTreeNodes()`、`setPinnedTopRows()`、`setPinnedBottomRows()`、`setTheme()`、`getTheme()`、`setDensity()`、`setThemeTokens()`、`setHeight()`、`setStripe()`、`setBorder()`、`setLocale()`、`setHighlightCrosshair()`、`setScrollbarXPosition()`、`setGrouping()` |

## 5. 插槽复用与性能优化机制 (`createVuePortalPool`)

- 当某列配置了 Vue 插槽（`slots.default` / `slots.header` 或 `#<colId>` / `#<field>`），底层通过 `reuseOnRecycle: true` 复用单元格容器对应的 `<Teleport>`：纵向/横向虚拟滚动切换绑定行时**仅更新该格自己的 `ShallowRef` 参数**，不会卸载重建 `<Teleport>`，其余单元格保持零重绘。
- 任意 Vue 自定义单元格子组件内部还可调用 `useTableContext<Row>()` 直接获取所属 `UTableApi`。
- 可访问在线 [Vue 3 演示工作台](https://jojoland123.github.io/UTable/vue-demo.html) 或本地运行 `pnpm run dev` 体验 `UseTable` 交互、弹框/组件库联动与实时 **50,000 × 500** 性能压测。

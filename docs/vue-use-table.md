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
  <button @click="() => tableApi.setProps({ theme: 'dark' })">切换暗黑</button>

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

出于 50,000 行大数据性能与数据隔离考虑，Vue 封装采用**单向数据源下发 + 行级写时复制（CoW）受控写入**（不启用高开销的 `v-model` 深度双向监听，且内部编辑不会修改外部传入的原行对象）：外部仅在初始化或整体刷新时通过 `:data` / `setData()` 下发数据；后续增删改查统一通过表格内置 API（`setValue` / `updateRow` / `insert` / `remove` / `applyTransaction`）操作，读取最新全量数据使用 `tableApi.getData()`，读取筛选排序后的当前视图数据使用 `tableApi.getDisplayData()`，读取差量集使用 `tableApi.getRecordset()`。

### 数据源使用方式与优先级

> **`api` + `immediate`（默认 `true`）大于一切**：推荐优先级 **`api` > `props`（`:data`）> `setData(data)` > `useTable / useGrid({ data })`**。日常开发建议只选一种主通道，避免混用抢控制权。

| 优先级 | 模式 | 典型写法 | 适用场景 | 核心规则 |
| :-----------------: | :-------------------------------- | :----------------------------------------------------------------------------------- | :----------------------------------------------------------------- | :----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| **1（最高）** | **远程 `api` 模式** | `useTable({ api, immediate? })<UTable :api="fetchList" />` | 业务列表页（分页、搜索联动、远程排序/筛选） | **只要配置了 `api`，数据源一律以 `api` 为准，不要再传 `:data`**。• `immediate: true`（默认）：挂载即请求并覆盖任何初始 `data`（含 `props.data` 与 `useTable({ data })`）；• `immediate: false`：挂载后不自动请求，待外部回填或点击查询时显式调用 `reload()`（返回结果仍以 `api` 为准）；• 自动管理 `loading`、`pagination.total` 及刷新清勾选；特殊清空场景（如查询前拦截清空）可调 `setData([])`（会作废在途 `reload()` 并复位 `loading`）。 |
| **2** | **模板 `props` 受控模式** | `<UTable :data="rows" /><Table :data="rows" />` | 详情子表、弹窗列表、由父组件 `ref`/`computed` 驱动的视图 | 通过替换数组引用（`rows.value = nextRows`）驱动更新（不做深度监听）；已用 `:data` 时优先改外部数据，不要混调 `setData()`；`:data` 切回 `undefined` 时自动回落到下层数据源。 |
| **3** | **命令式 `setData`** | `tableApi.setData(rows)tableApi.setData(prev => ...)``tableApi.setData(refRows)` | 手动拉取后灌数、弹窗回填、按钮清空、基于上次数据增量改写 | 覆盖 `useTable({ data })` 初始值；**无论是否传过初始 `data`，挂载前/后都可直接写入，或通过 `(prev) => ...` 在已有数据基础上插入**；支持普通数组、`Ref`、无参响应式 getter 及 `undefined` 解绑。 |
| **4（兜底）** | **Hook 初始配置** | `useTable({ data, columns })` | 静态表格、初始默认数据、或配合后续 `setData`/`setColumns` 使用 | 作为默认底座，支持普通数组或 `Ref`/getter；随时可被上层方式覆盖。 |

- **列定义 `columns` 优先级**：`props`（`:columns`）> `setColumns(cols)` > `useTable / useGrid({ columns })`；**`setColumns` 随时可直接写入，或通过 `(prev) => ...` 在已有列基础上插入/调整列**，同样支持普通数组、`Ref`、无参响应式 getter 及 `undefined` 解绑。
- **行级修改直接使用对应 API**：单行编辑、增删行统一使用 `updateRow` / `insert` / `remove` / `applyTransaction`，避免整表 `setData` 导致失焦与全量重算。
- **运行时冲突兜底**：底层仍按「最后一次写入生效（LWW）」处理，确保模板 prop 与命令式 API 混用时不会出现静默失效。

> 提示：Vue 封装已刻意隐藏底层原生 DOM 渲染器字段（`cellRenderer`、`headerRenderer`、`tooltipRenderer`、`emptyRenderer` 等），自定义单元格/表头/弹窗/空状态一律直接使用 `#插槽` 或列上的 `slots`。

### 行内编辑受控写法与注意事项

> [!CAUTION]
> **1. 禁止直接对 `row.xxx` 使用 `v-model`**：可编辑单元格请统一采用受控绑定（`:model-value` + `@update:model-value` / `@change`）并调用 `setValue` / `setValues` 写入，直接原地修改 `row` 会绕过脏角标、实时校验消红、撤销栈与 `getRecordset()` 差量追踪。
> **2. 原生 `<input>` 中文输入法（IME）处理**：无需逐字联动时请直接使用 `@change`；若需实时响应 `@input`，必须判断 `!(e as InputEvent).isComposing` 并配合 `@compositionend` 上屏补写一次（`<el-input>` / `<a-input>` 等组件库已内置 IME 处理，可直接使用）。
> **3. 弹窗 / 异步回调禁止延迟持有 `setValue`**：因虚拟滚动会复用单元格 DOM 槽位（`reuseOnRecycle: true`），跨弹窗选值或异步请求回写时**务必在触发瞬间按值捕获 `rowKey`**，回调完成后调用 `tableApi.updateRow(targetRowKey, patch, "user")` 按主键精准更新，避免滚动后写串行或静默失效。

原生 `<input>` 实时输入防 IME 打断示例：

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

弹窗 / 异步回调按 `rowKey` 安全回写示例：

```ts
const openUserPicker = (targetRowKey: RowKey) => {
  showDialog({
    onConfirm(pickedUser) {
      tableApi.updateRow(targetRowKey, { owner: pickedUser.name }, "user");
    },
  });
};
```

常用动态 Props（`data`、`columns`、`showCheckbox`、`showRadio`、`showSeq`、`showExpand`、`showDrag`、`showAction`、`theme`、`height`、`stripe`、`border`、`locale`、`highlightCrosshair`、`scrollbarXPosition`、`grouping`、`pinnedTopRows`、`pinnedBottomRows`）均支持响应式同步生效：

### 内置非业务功能列快捷 Props

Vue 层将复选框、单选框、序号、展开行、行拖拽手柄与右侧操作列抽离为独立的表格级 Props（均支持传 `boolean` 或对象覆写标题/宽度/`seqStartIndex`/`fixed` 等），让业务 `columns` 保持纯粹：

- `showCheckbox` / `showRadio` / `showSeq` / `showExpand` / `showDrag` / `showAction`（类型：`VueUtilityColumnOption`）
- **固定位置与宽度**：`drag` → `expand` → `checkbox` → `radio` → `seq` → 业务 `columns` → `action`；前置列默认宽度 `40px`（`seq` 为 `48px`）、默认 `fixed: "left"`；`showAction` 默认 `field: "action"`、`title: "操作"`、`width: 140`、`fixed: "right"`、`align: "center"`，配合 `#action` 插槽使用（任意快捷列传 `{ fixed: undefined }` 可取消固定，`showRadio` 默认空标题，传 `{ title: "单选" }` 可自定义）
- **兼容与自动去重**：`columns` 中仍可直接手写 `{ type: "seq" }` 或 `{ field: "action" }` 以自定义插入位置；若 `columns` 已包含同 `type` 或同 `field` 列，对应快捷开关会自动跳过不重复生成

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

| 分类               | 方法 / 响应式属性                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                   |
| :----------------- | :---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| 响应式状态         | `loading`、`pagination`、`selectedCount`、`selectedKeys`（`readonly RowKey[]` 运行期冻结）、`selectedRows`（`readonly Row[]` 运行期冻结；常规模式匹配全量源/树行，全选模式按筛选可见视图统计）、`radioRowKey`、`radioRow`（仅匹配当前渲染行，翻页/折叠/筛选隐藏时返回 `null`）                                                                                                                                                                                                                                                                                                                       |
| 配置与生命周期     | `getProps()`（获取当前配置只读浅冻结快照）、`setProps(propsOrFn)`（统一批量更新主题、密度、边框、斑马纹、国际化、表头显隐、置顶/置底行、分组、`showErrorTooltip`、`searchInfo`、`remoteSort`/`remoteFilter`、`show*` 等配置，支持对象补丁与函数式更新 `(prev) => patch`，不含 `data` / `columns`；与模板 prop 统一遵循「最后一次写入生效」）、`reload(params?, { resetPage? })`（按需携带 `currentPage` / `pageSize`，仅开启 `remoteSort` / `remoteFilter` 且有条件时附带 `sorts` / `filters`，并内置请求竞态保护；`reserveSelection: false` 时清空选区）、`getPagination()`、`setPagination(patch)`、`setLoading(bool)`、`getGrid()` |
| 数据与差量         | `getData()`、`getDisplayData()`、`setData(data)`（支持数组、`Ref`、无参响应式 getter、函数式更新 `(prev) => next` 或传 `undefined` 解绑；与模板 `:data` 统一遵循「最后一次写入生效」，模板 `:data` 切回 `undefined` 时恢复 API 源；替换数据时会作废在途 `reload()` 并复位其加载态；`reserveSelection: false` 时保留新数据中存活主键并清理已禁用单选行）、`insert()`、`remove()`、`updateRow()`、`applyTransaction()`、`getRecordset()`、`revertData()`、`refreshRows()`                                                                                                                         |
| 列配置             | `setColumns(cols)`（支持数组、`Ref`、无参响应式 getter、函数式更新 `(prev) => next` 或传 `undefined` 解绑；与模板 `:columns` 统一遵循「最后一次写入生效」，模板 `:columns` 切回 `undefined` 时恢复 API 源）、`getColumnState()`、`applyColumnState()`                                                                                                                                                                                                                                                                                                                                                             |
| 选择态             | `getSelectedRowKeys()` / `getSelectedRows()`（返回可变浅拷贝）、`getSelectionState()`、`setSelectedRowKeys()`、`toggleRowsSelection()`、`clearSelection()`、`toggleAllSelection()`、`getRadioRowKey()`、`getRadioRow()`、`setRadioRowKey()`、`clearRadio()`                                                                                                                                                                                                                                                                                                                                                   |
| 筛选 / 校验 / 交互 | `setFilter()`、`setFilters()`、`clearFilters()`、`getFilters()`、`getSorts()`、`validate()`、`clearValidation()`、`getValidationErrors()`、`getTheme()`、`undo()`、`redo()`、`openSearch()`、`closeSearch()`、`scrollToCell()`、`toggleMaximize()`、`getExportData()`、`toggleRowExpand()`、`expandAllRows()`、`collapseAllRows()`、`toggleTreeNode()`、`expandAllTreeNodes()`、`collapseAllTreeNodes()`                                                                                                                                                                                |

> 破坏性变更迁移（如旧版 `getTableInstance`、`clearSelectedRowKeys`、各类单属性 `setTheme`/`setShowErrorTooltip` 等收拢为 `setProps`）见 [全量参数与 API 手册 · 7.1](./api-reference.md#71-vue-utableapi-专属)。

## 5. 插槽复用与性能优化机制 (`createVuePortalPool`)

- 当某列配置了 Vue 插槽（`slots.default` / `slots.header` 或 `#<colId>` / `#<field>`），底层通过 `reuseOnRecycle: true` 复用单元格容器对应的 `<Teleport>`：纵向/横向虚拟滚动切换绑定行时**仅更新该格自己的 `ShallowRef` 参数**，不会卸载重建 `<Teleport>`，其余单元格保持零重绘。
- 任意 Vue 自定义单元格子组件内部还可调用 `useTableContext<Row>()` 直接获取所属 `UTableApi`。
- 可访问在线 [Vue 3 演示工作台](https://jojoland123.github.io/UTable/vue-demo.html) 或本地运行 `pnpm run dev` 体验 `UseTable` 交互、弹框/组件库联动与实时 **50,000 × 500** 性能压测。

## 6. 分页联动（后端 / 前端、Props 驱动、置底与 `#pagination` 插槽）

- **默认后端分页**：传入 `pagination`（`true` 或 `{ pageSize: 20, sticky: true }`）即可开启，默认 `mode: "server"`；不传或 `false` 时零分页 DOM 开销。
- **Props 驱动与显式 `reload()` 查询**：写 `<UTable :api="fetchList" :search-info="query" :pagination="{ pageSize: 20, sticky: true }" total-field="data.total" />` 时：
  - 挂载后自动带 `{ currentPage, pageSize, ...searchInfo }`（开启 `remoteSort` / `remoteFilter` 且有条件时附带 `sorts` / `filters`）请求并自动提取 `total`（默认兼容 `total` / `totalCount` / `count` / `data.total` 等，或通过 `totalField` 指定路径）；
  - 不对 `searchInfo` 做自动深监听（`pagination` 也仅浅监听引用变化），查询条件变更后请显式调用 `tableApi.reload(undefined, { resetPage: true })`（会按需读取最新 `api` / `searchInfo` 等 Props）；
  - 内置单调递增 `requestSeq` 竞态保护，快速翻页或切条件时旧慢请求返回结果自动丢弃。
- **前端切片分页**：配置 `pagination: { mode: "client", pageSize: 20 }` 时自动在过滤排序后切片渲染，`getData()` 与 `getDisplayData()` 保持全量/全量筛选数据不变，且 `show-seq` / `type: "seq"` 自动跨页连续编号。
- **吸底置底 (`sticky`)**：配置 `pagination: { sticky: true }` 或 `{ sticky: { offsetBottom: 12 } }` 复用底层 `ScrollController` 单次监听与 GPU `translate3d` 上浮，零额外滚动监听，且自动将底部横向滚动条抬升到分页条上方防重叠。
- **自定义 `#pagination` 插槽**：提供 `<template #pagination="{ currentPage, pageSize, total, pageCount, setPage, setPageSize }">` 时自动隐藏内置分页 UI，并将插槽内容挂载到吸底容器内，直接继承吸底能力。

## 7. 表内查找与插槽搜索

开启 `search: true`（或 `{ highlightMode: "both" | "text" | "cell" }`，默认 `"both"`）后按 `Ctrl+F` 即可表内查找，关键词文字会自动高亮且不破坏 Vue 插槽。

- **纯多字段插槽**：直接配 `fields: ["pnr", "bigCode"]`。
- **含 Store 字典转中文的插槽**：用 `computed` 把字典转成 `Map`，在 `searchValue` 里返回数组即可（在函数内读 `.value`，异步字典返回后自动生效；空值自动跳过）：

```vue
<script setup lang="ts">
import { computed } from "vue";
import { useTable, type VueColumnDef } from "utable-grid/vue";

const statusMap = computed(
  () => new Map(dictStore.statusList.map((item) => [item.value, item.label])),
);

const columns: VueColumnDef<OrderRow>[] = [
  { field: "pnr", fields: ["pnr", "bigCode"], title: "编码", slots: { default: "pnr" } },
  {
    field: "status",
    title: "状态",
    slots: { default: "status" },
    searchValue: ({ row }) => [statusMap.value.get(row.status), row.overdueText],
  },
  { title: "操作", slots: { default: "action" }, searchValue: () => null },
];

const [UTable] = useTable<OrderRow>({ rowKey: "id", columns, search: true });
</script>
```

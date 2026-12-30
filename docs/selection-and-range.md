# 行多选、单选与 Excel 风格区域框选复制

## 1. 多选与单选

支持 5 万行瞬间全选/反选、`Shift + 点击` 连选、按行禁用（`checkable`）以及跨页保留勾选（`reserveSelection`）。

<!-- framework:vue -->
在 Vue 3 中推荐直接使用 `showCheckbox` / `showRadio` 快捷开启多选与单选列，监听 `@checkbox-change`（事件载荷附带 `{ state, checked?, row?, rowKey?, isAll? }`）与 `@radio-change`，并通过 `tableApi.getSelectedRows()` / `tableApi.getSelectedRowKeys()` 或 `tableApi.radioRow` / `tableApi.radioRowKey` 读取选中结果：

```ts
const [Table, tableApi] = useTable<OrderRow>({
  rowKey: "id",
  showCheckbox: true,
  // 若需在多选框旁展示标签，可传入对象配置 slots.default（参数携带 { checked, disabled }）
  // showCheckbox: {
  //   width: 72,
  //   slots: { default: ({ row }) => h("span", { style: "font-size:11px;opacity:.75;" }, row.tag) },
  // },
  selection: {
    checkable: (row) => !row.locked,      // 按行禁用勾选/单选
    selectOnRowClick: false,              // 点击行是否联动勾选
    reserveSelection: false,              // 跨页多选可设为 true，在 reload/翻页后继续记住未在当前页的主键
    defaultSelectedRowKeys: [101, 102],
  },
  columns,
  data,
});
```

### 常用多选 / 单选 API（Vue）

- `tableApi.toggleAllSelection(checked?)`：瞬间全选 / 取消全选
- `tableApi.toggleRowsSelection(keys, checked?)`：批量增量勾选、取消或取反指定行
- `tableApi.getSelectionState()`：返回 `{ selectAllMode, selectedKeys, excludedKeys, selectedCount, headerState }`
- `tableApi.getSelectedRows()` / `tableApi.getSelectedRowKeys()`：返回已选业务行与主键的可变浅拷贝（响应式镜像 `tableApi.selectedKeys` / `tableApi.selectedRows` 为 `readonly` 且运行期冻结）
- `tableApi.setRadioRowKey(rowKey)` / `tableApi.clearRadio()` / `tableApi.getRadioRowKey()` / `tableApi.getRadioRow()`
- 事件监听：`@checkbox-change`、`@radio-change`
- 支持 `Shift + 点击` 连选，以及树形模式下父子节点级联勾选（`tree.cascadeSelection`）。
- **语义边界**：
  - `reserveSelection: false` 时：`setData()` 保留新数据中仍存活的选中键（后续 `setData`/`reload` 会清理已禁用单选行），`reload()` 请求成功后清空多选与单选；
  - 筛选下口径：常规模式（`!selectAllMode`）`selectedRows` 返回与 `selectedKeys` 对应的全量源/树行；全选模式（`selectAllMode`）按当前筛选可见视图统计；
  - 单选 `radioRow` / `getRadioRow()` 仅匹配当前已渲染/可见视图行；分页翻页、树折叠、分组折叠或筛选隐藏时返回 `null`，同时保留 `radioRowKey`。
<!-- /framework -->

<!-- framework:native -->
```ts
const grid = createGrid(container, {
  columns: [
    { type: "checkbox", title: "", width: 42, fixed: "left" },
    { type: "radio", title: "单选", width: 54, fixed: "left" },
    // ...业务列
  ],
  data,
  getRowKey: (row) => row.id,
  selection: {
    checkable: (row) => !row.locked,      // 按行禁用勾选/单选
    selectOnRowClick: false,              // 点击行是否联动勾选
    reserveSelection: false,              // 跨页多选可设为 true，在 reload/翻页后继续记住未在当前页的主键
    defaultSelectedRowKeys: [101, 102],
    defaultRadioRowKey: 101,
  },
});
```

### 常用多选 / 单选 API（原生 TS）

- `grid.toggleAllSelection(checked?)`：瞬间全选 / 取消全选
- `grid.toggleRowSelection(rowKey, checked?)`：单行切换
- `grid.getSelectionState()`：返回 `{ selectAllMode, selectedKeys, excludedKeys, selectedCount, headerState }`
- `grid.getSelectedRows()`：读取已选业务行对象数组
- `grid.setRadioRowKey(rowKey)` / `grid.clearRadio()` / `grid.getRadioRowKey()` / `grid.getRadioRow()`
- `grid.getRadioRow()` 仅匹配当前已渲染/可见视图行（翻页/折叠/筛选隐藏时返回 `null` 并保留 `radioRowKey`）；筛选下常规模式 `selectedRows` 与 `selectedKeys` 对应全量源/树行，全选模式按筛选可见视图统计。
- 事件监听：`grid.on("checkbox-change", ...)`、`grid.on("radio-change", ...)`
- 支持 `Shift + 点击` 连选，以及树形模式下父子节点级联勾选（`tree.cascadeSelection`）。
<!-- /framework -->

## 2. 区域框选与 Excel 复制粘贴 (`rangeSelection` & `clipboard`)

`rangeSelection` 默认关闭（`false`），保留原生鼠标拖选文字体验；需要类 Excel 框选时开启 `rangeSelection: true`（也支持在单列配置 `rangeSelection: true | false` 精细覆盖），支持拖选区域、`Shift + 点击` 扩选及 `Ctrl+C` / `Ctrl+V` 与 Excel 双向粘贴。

<!-- framework:vue -->
```ts
const [Table, tableApi] = useTable<EmployeeRow>({
  rowKey: "id",
  rangeSelection: true,
  columns: [
    {
      field: "employeeNo",
      title: "工号",
      width: 140,
      // 文本高频复制列可单独关闭框选，保留原生拖选文字
      rangeSelection: false,
      // 列级 copyValue 优先级最高：只取工号，避免复制格内按钮文字
      copyValue: ({ row }) => row.employeeNo,
    },
  ],
  clipboard: {
    enabled: true,
    allowPaste: true,
    copyMode: "auto",         // "auto" | "formatted" | "value" | "textContent"
    includeHeaders: false,    // 是否在首行带列标题复制
    copyCellValue: ({ colId, row, defaultText }) =>
      colId === "employeeNo" ? row.employeeNo : defaultText,
    parseCellValue: ({ text }) => text.trim(),
  },
  data,
});
```

### 选区与剪贴板 API（Vue）

- `tableApi.getExportData()`：无视虚拟滚动裁剪，导出全量可见列头与过滤/排序后的二维矩阵 `{ headers, rows }`
- `await tableApi.getGrid()?.copySelection({ copyMode: "value", includeHeaders: true })`
- 事件监听：`@range-selection-change`、`@copy`、`@paste`
<!-- /framework -->

<!-- framework:native -->
```ts
const grid = createGrid(container, {
  columns: [
    {
      field: "employeeNo",
      title: "工号",
      width: 140,
      // 文本高频复制列可单独关闭框选，保留原生拖选文字
      rangeSelection: false,
      // 列级 copyValue 优先级最高：只取工号，避免复制格内按钮文字
      copyValue: ({ row }) => row.employeeNo,
    },
  ],
  data,
  rowKey: "id",
  rangeSelection: true,
  clipboard: {
    enabled: true,
    allowPaste: true,
    copyMode: "auto",         // "auto" | "formatted" | "value" | "textContent"
    includeHeaders: false,    // 是否在首行带列标题复制
    copyCellValue: ({ colId, row, defaultText }) => {
      return colId === "employeeNo" ? row.employeeNo : defaultText;
    },
    parseCellValue: ({ text }) => text.trim(),
  },
});
```

### 选区与剪贴板 API（原生 TS）

- `grid.setSelectedRange(range)` / `grid.getSelectedRange()`
- `await grid.copySelection({ copyMode: "value", includeHeaders: true })`
- `grid.setClipboardConfig({ copyMode: "textContent", includeHeaders: true })`
- `grid.getExportData()`：无视虚拟滚动裁剪，导出全量可见列头与过滤/排序后的二维矩阵 `{ headers, rows }`
- 事件监听：`range-selection-change`、`copy`、`paste`
<!-- /framework -->

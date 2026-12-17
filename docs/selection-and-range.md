# 行多选、单选与 Excel 风格区域框选复制

## 1. 超大数据集秒级全选与单选 (`SelectionModel`)

在 50,000 行场景下，`SelectionModel` 采用**「全选开关 + 少量取消勾选记录」**来记录全选和反选状态，无需逐行遍历写入数组，全选切换瞬间完成。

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

### Vue 3 选中态与自定义多选插槽

在 Vue 3 中可直接监听 `@checkbox-change`（事件载荷附带 `{ state, checked?, row?, rowKey?, isAll? }`）与 `@radio-change`，并通过 `tableApi.getSelectedRows()` / `tableApi.getSelectedRowKeys()` 或 `tableApi.radioRow` / `tableApi.radioRowKey` 读取选中结果；若需在多选框旁展示标签或角标，也可给 `type: "checkbox"` 列配置 `slots.default`（参数携带 `{ checked, disabled }`）：

```ts
const [Table, tableApi] = useTable({
  rowKey: "id",
  columns: [
    {
      type: "checkbox",
      title: "",
      width: 72,
      fixed: "left",
      slots: {
        default: ({ row }) => h("span", { style: "font-size:11px;opacity:.75;" }, row.tag),
      },
    },
    // ...
  ],
});
```

### 常用多选 / 单选 API

- `grid.toggleAllSelection(checked?)`：瞬间全选 / 取消全选
- `grid.toggleRowSelection(rowKey, checked?)`：单行切换
- `grid.getSelectionState()`：返回 `{ selectAllMode, selectedKeys, excludedKeys, selectedCount, headerState }`
- `grid.getSelectedRows()`：读取已选业务行对象数组
- `grid.setRadioRowKey(rowKey)` / `grid.clearRadio()` / `grid.getRadioRowKey()` / `grid.getRadioRow()`
- 事件监听：`checkbox-change`、`radio-change`
- 支持 `Shift + 点击` 连选，以及树形模式下父子节点级联勾选（`tree.cascadeSelection`）。

## 2. Excel 风格区域框选与自定义复制 (`rangeSelection` & `clipboard`)

默认开启按住鼠标左键跨单元格拖拉框选区域（支持 `Shift + 点击` 扩选），通过蓝色虚实选区遮罩层高亮边界，同时支持 `Ctrl+C` 复制为制表符分隔（TSV）文本直接粘贴进 Excel，`Ctrl+V` 从 Excel 粘回网格并自动触发增量闪烁与撤销栈入栈（`type: "checkbox" | "radio" | "expand" | "drag" | "seq"` 等功能列自动跳过粘贴覆盖）。

```ts
const grid = createGrid(container, {
  columns: [
    {
      field: "employeeNo",
      title: "工号",
      width: 140,
      // 列级 copyValue 优先级最高：只取工号，避免复制格内“复制”按钮文字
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

### 选区与剪贴板 API

- `grid.setSelectedRange(range)` / `grid.getSelectedRange()`
- `await grid.copySelection({ copyMode: "value", includeHeaders: true })`
- `grid.setClipboardConfig({ copyMode: "textContent", includeHeaders: true })`
- `grid.getExportData()`：无视虚拟滚动裁剪，导出全量可见列头与过滤/排序后的二维矩阵 `{ headers, rows }`
- 事件监听：`range-selection-change`、`copy`、`paste`

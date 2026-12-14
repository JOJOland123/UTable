# 行多选、单选与 Excel 风格区域框选复制

## 1. $O(1)$ 大数据多选与单选 (`SelectionModel`)

在 50,000 行场景下，`SelectionModel` 采用**「全选开关 + 少量排除集合」**表达全选与反选状态，避免逐行写入数组引发主线程卡顿。

```ts
const grid = createGrid(container, {
  columns: [
    { id: "check", type: "checkbox", title: "", width: 42, fixed: "left" },
    { id: "radio", type: "radio", title: "单选", width: 54, fixed: "left" },
    // ...业务列
  ],
  data,
  getRowKey: (row) => row.id,
  selection: {
    checkable: (row) => !row.locked,      // 按行禁用勾选/单选
    selectOnRowClick: false,              // 点击行是否联动勾选
    defaultSelectedRowKeys: [101, 102],
    defaultRadioRowKey: 101,
  },
});
```

### 常用多选 / 单选 API

- `grid.toggleAllSelection(checked?)`：$O(1)$ 全选 / 取消全选
- `grid.toggleRowSelection(rowKey, checked?)`：单行切换
- `grid.getSelectionState()`：返回 `{ selectAllMode, selectedKeys, excludedKeys, selectedCount, headerState }`
- `grid.getSelectedRows()`：读取已选业务行对象数组
- `grid.setRadioRowKey(rowKey)` / `grid.getRadioRowKey()` / `grid.getRadioRow()`
- 事件监听：`selection-change`、`radio-change`
- 支持 `Shift + 点击` 连选，以及树形模式下父子节点级联勾选（`tree.cascadeSelection`）。

## 2. Excel 风格区域框选与自定义复制 (`rangeSelection` & `clipboard`)

默认开启按住鼠标左键跨单元格拖拉框选区域（支持 `Shift + 点击` 扩选），通过蓝色虚实选区遮罩层高亮边界，同时支持 `Ctrl+C` 复制为制表符分隔（TSV）文本直接粘贴进 Excel，`Ctrl+V` 从 Excel 粘回网格并自动触发增量闪烁与撤销栈入栈。

```ts
const grid = createGrid(container, {
  // ...
  rangeSelection: true,
  clipboard: {
    enabled: true,
    copyMode: "auto",        // "auto" | "dom" | "value"
    includeHeaders: false,   // 是否带表头复制
    copyFormatter: ({ row, colId, rawValue, textContent }) => {
      // 完全自定义导出文本内容（如只取主字段工号而非 DOM 上“复制”按钮文字）
      if (colId === "employeeNo") return row.employeeNo;
      return textContent;
    },
    pasteParser: (text) => text.trim(),
  },
});
```

### 选区与剪贴板 API

- `grid.setSelectedRange(range)` / `grid.getSelectedRange()`
- `await grid.copySelection({ copyMode: "value", includeHeaders: true })`
- `grid.setClipboardConfig({ copyMode: "dom", includeHeaders: true })`
- `grid.getExportData()`：无视虚拟滚动裁剪，导出全量可见列头与过滤/排序后的二维矩阵 `{ headers, rows }`
- 事件监听：`range-selection-change`、`copy`、`paste`

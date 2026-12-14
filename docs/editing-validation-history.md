# 行内编辑、CRUD 差量集、全表校验与撤销重做

## 1. 行内编辑与按行聚合事件 (`setValue` / `setValues` / `row-change`)

UTable 支持一格单字段或多字段联合表单（例如一个格子里同时放金额 + 币种 + 基本工资），通过 `CellRenderParams` 注入 `setValue` 与 `setValues` 写入数据并自动触发按行聚合的 `row-change` 事件、脏标记入栈与增量闪烁：

```ts
const col: ColumnDef<PersonRow> = {
  id: "compForm",
  field: "monthlySalary",
  fields: ["monthlySalary", "currency", "baseSalary"],
  title: "月薪 / 币种 / 基本",
  width: 180,
  cellRenderer: {
    reuseOnRecycle: true,
    mount(el, params) {
      // 渲染输入控件并在输入变更时调用：
      // params.setValue("monthlySalary", nextNum);
      // 或一次提交多字段，仅触发 1 次 row-change 与 1 步 Ctrl+Z：
      // params.setValues({ monthlySalary: 20000, currency: "USD" });
    },
  },
};
```

## 2. CRUD 增量事务与变更差量集 (`getRecordset` / `revertData`)

```ts
// 增量新增、更新、删除，不销毁现有焦点
grid.applyTransaction({
  add: [newRow],
  update: [{ ...row, monthlySalary: 25000 }],
  remove: [oldRowKey],
});

// 获取后端提交所需的真实增删改差量记录集
const { insertRecords, updateRecords, removeRecords } = grid.getRecordset();

// 回滚指定行或全部未保存修改
grid.revertData([rowKey]);
grid.revertData();
```

## 3. 全表字段级校验与自动消红 (`ValidationModel` + `rowSchema`)

支持同步/异步校验函数与 Standard/Zod 风格 `{ safeParseAsync }` 校验器：哪怕错误行远在未挂载的第 49,000 行虚拟视口之外，调用 `validate()` 也能全部检出并自动滚动定位首个报错单元格；修改该字段后支持自动单行复检消红。

```ts
const grid = createGrid(container, {
  columns,
  data,
  getRowKey: (r) => r.id,
  rowSchema: (row) => {
    const errors: Record<string, string> = {};
    if (!row.fullName.trim()) errors.fullName = "姓名不能为空";
    if (row.monthlySalary < 3000) errors.monthlySalary = "月薪不能低于 3000";
    return errors;
  },
});

const errors = await grid.validate(undefined, { scrollToError: true });
grid.clearValidation();
```

## 4. 撤销重做栈 (`undoRedo`) 与变更闪烁 (`flashChanges`)

- 开启 `undoRedo: true` 后，行内编辑、Excel `Ctrl+V` 粘贴与批量查找替换自动入栈；支持 `Ctrl+Z` / `Ctrl+Y`（或 `grid.undo()` / `grid.redo()`），已修改单元格显示右上角脏角标，撤回至初始值自动熄灭角标。
- 开启 `flashChanges: true` 后，编辑、粘贴、撤销、更新行会短暂高亮闪烁提示变更来源单元格（也可手动调用 `grid.flashCells([{ rowKey, colId }])`）。

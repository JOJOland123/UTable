# 行内编辑、CRUD 差量集、全表校验与撤销重做

## 1. 行内编辑、一格多表单与按行聚合事件 (`setValue` / `setValues` / `row-change`)

UTable 支持一格单字段或多字段联合表单（例如一个格子里同时放姓名 + 城市、或金额 + 币种），通过 `CellRenderParams` 注入 `setValue` 与 `setValues` 写入数据并自动触发按行聚合的 `row-change` 事件、脏标记入栈与增量闪烁。

### Vue 3 一格多字段 + 独立报错标红示例

在一格放多个控件时，给对应控件加上 `data-field="字段名"` 即可精准标红出错字段，互不干扰：

```ts
const columns: VueColumnDef<PersonRow>[] = [
  {
    field: "fullName",
    fields: ["fullName", "monthlySalary"],
    title: "姓名 / 月薪",
    width: 240,
    slots: {
      default: ({ row, setValue, setValues, errors }) =>
        h("div", { style: "display:flex;gap:6px;width:100%;" }, [
          h("input", {
            "data-field": "fullName",
            value: row.fullName,
            class: errors.fullName ? "is-field-invalid" : "",
            onInput: (e: Event) => setValue("fullName", (e.target as HTMLInputElement).value),
          }),
          h("input", {
            "data-field": "monthlySalary",
            type: "number",
            value: row.monthlySalary,
            class: errors.monthlySalary ? "is-field-invalid" : "",
            onChange: (e: Event) =>
              setValues({ monthlySalary: Number((e.target as HTMLInputElement).value) || 0 }),
          }),
        ]),
    },
  },
];
```

## 2. 增量增删改与记录获取 (`getRecordset` / `revertData`)

```ts
// 增量新增、更新、删除，不销毁现有焦点
grid.applyTransaction({
  add: [newRow],
  update: [{ ...row, monthlySalary: 25000 }],
  remove: [oldRowKey],
});

// 获取后端提交所需的真实增删改清单
const { insertRecords, updateRecords, removeRecords } = grid.getRecordset();

// 回滚指定行或全部未保存修改
grid.revertData([rowKey]);
grid.revertData();
```

## 3. 全表字段级校验与自动清除报错 (`rowSchema`)

支持同步/异步校验函数与 Zod 风格 `{ safeParseAsync }` 校验器：哪怕错误行远在可视区域外（比如第 49,000 行），调用 `validate()` 也能全部检出并自动滚动定位到首个报错单元格；开启 `showErrorTooltip: true`（或传 `validate(undefined, { scrollToError: true, showTooltip: true })`）时还会直接在首个报错单元格弹出红底错误提示气泡；修改该字段、滚动或点击报错格外部后气泡自动收起，错误原因也可随时悬停 `.ut-error-tooltip` 查看。

```ts
// 方式 A：函数式同步/异步校验
const grid = createGrid(container, {
  columns,
  data,
  rowKey: "id",
  rowSchema: (row) => {
    const errors: Record<string, string> = {};
    if (!row.fullName.trim()) errors.fullName = "姓名不能为空";
    if (row.monthlySalary < 3000) errors.monthlySalary = "月薪不能低于 3000";
    return errors;
  },
});

// 方式 B：直接传入 Zod Schema（含 safeParseAsync）
// rowSchema: z.object({
//   fullName: z.string().min(1, "姓名不能为空"),
//   monthlySalary: z.number().min(3000, "月薪不能低于 3000"),
// })
```

### 完整表单保存闭环流程

```ts
const handleSave = async () => {
  const errors = await tableApi.validate(undefined, {
    scrollToError: true,
    showTooltip: true, // 或在 useTable 配置 showErrorTooltip: true
  });
  if (errors) return; // 已自动滚动至首个报错格并弹出首个错误气泡

  const { insertRecords, updateRecords, removeRecords } = tableApi.getRecordset();
  await submitOrderChanges({ insertRecords, updateRecords, removeRecords });
  await tableApi.reload(); // 保存成功后刷新基线
};
```

## 4. 撤销重做栈 (`undoRedo`) 与变更闪烁 (`flashChanges`)

- 开启 `undoRedo: true` 后，行内编辑、Excel `Ctrl+V` 粘贴与批量查找替换自动入栈；支持 `Ctrl+Z` / `Ctrl+Y`（或 `grid.undo()` / `grid.redo()`），已修改单元格显示右上角脏角标，撤回至初始值自动熄灭角标。
- 开启 `flashChanges: true` 后，编辑、粘贴、撤销、更新行会短暂高亮闪烁提示变更来源单元格（也可手动调用 `grid.flashCells([{ rowKey, colId }])`）。

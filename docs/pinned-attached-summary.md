# 置顶行、置底行、汇总行与前置/后置附属行

## 1. 置顶固定行 (`pinnedTopRows`) & 置底固定行 (`pinnedBottomRows`)

置顶行与置底行独立渲染于表体上下边缘之外，不参与纵向虚拟滚动裁剪，随横向滚动与左右固定列严格同步。

<!-- framework:vue -->
```vue
<script setup lang="ts">
const pinnedTopList = ref([{ id: -1, empNo: "PIN-TOP", fullName: "置顶公告行", monthlySalary: 32000 }]);
const pinnedBottomList = ref([{ id: -2, empNo: "PIN-BTM", fullName: "置底基线行", monthlySalary: 18000 }]);

const [Table, tableApi] = useTable<PersonRow>({
  rowKey: "id",
  columns,
  data: rows,
});
</script>

<template>
  <Table :pinned-top-rows="pinnedTopList" :pinned-bottom-rows="pinnedBottomList" />
</template>
```
<!-- /framework -->

<!-- framework:native -->
```ts
const grid = createGrid(container, {
  columns,
  data: rows,
  getRowKey: (row) => row.id,
  pinnedTopRows: [{ id: -1, empNo: "PIN-TOP", fullName: "置顶公告行", monthlySalary: 32000 }],
  pinnedBottomRows: [{ id: -2, empNo: "PIN-BTM", fullName: "置底基线行", monthlySalary: 18000 }],
});

// 运行时动态替换
grid.setPinnedTopRows([...]);
grid.setPinnedBottomRows([...]);
```
<!-- /framework -->

## 2. 自动表尾汇总行 (`showSummary`)

开启 `showSummary: true` 后，表格底部会自动渲染一行全宽汇总行，遍历全量过滤后的数据执行列定义上的 `summary` 钩子：

- 内置 `checkbox` / `radio` / `expand` / `drag` / `seq` 功能列在置顶行、置底行与汇总行中默认显示空串；若序号列显式声明了 `summary`（如 `summary: (rows) => "共 " + rows.length + " 项"`），汇总行将优先输出该汇总结果。

<!-- framework:vue -->
```ts
const [Table] = useTable<PersonRow>({
  rowKey: "id",
  showSeq: true,
  showSummary: true,
  summaryLabel: "全员汇总", // 首个数据列标签（默认 "合计"）
  columns: [
    { field: "employeeNo", title: "工号", width: 150, fixed: "left" },
    {
      field: "monthlySalary",
      title: "月薪",
      width: 140,
      summary: (allRows) =>
        `¥${allRows.reduce((acc, r) => acc + r.monthlySalary, 0).toLocaleString("en-US")}`,
    },
  ],
  data,
});
```
<!-- /framework -->

<!-- framework:native -->
```ts
const columns: ColumnDef<PersonRow>[] = [
  { type: "seq", title: "#", fixed: "left" },
  { field: "employeeNo", title: "工号", width: 150, fixed: "left" },
  {
    field: "monthlySalary",
    title: "月薪",
    width: 140,
    summary: (allRows) => {
      const sum = allRows.reduce((acc, r) => acc + r.monthlySalary, 0);
      return `¥${sum.toLocaleString("en-US")}`;
    },
  },
];

createGrid(container, {
  columns,
  data,
  rowKey: "id",
  showSummary: true,
  summaryLabel: "全员汇总", // 首个数据列标签（默认 "合计"）
  pinnedBottomRows,       // 可与置底固定行叠加共存（置底行遵循真实列排版，汇总行紧贴其下）
});
```
<!-- /framework -->

## 3. 前置与后置附属通栏行 (`getRowBefore` / `getRowAfter`)

可在任意数据行上方或下方注入通栏提示条、异常警告横幅、分组间隔空行或子单补充信息，支持自适应高度与池化复用：

<!-- framework:vue -->
在 Vue 3 中只需在 `getRowBefore` / `getRowAfter` 返回高度配置（如 `{ height: "auto" }`），并在模板中使用 `#row-before` / `#row-after` 插槽：

```vue
<script setup lang="ts">
const [Table] = useTable<PersonRow>({
  rowKey: "id",
  columns,
  data,
  getRowBefore: (row) => (row.hasWarning ? { height: "auto", className: "my-warning-banner" } : null),
  getRowAfter: () => ({ height: 28 }),
});
</script>

<template>
  <Table>
    <template #row-before="{ row }">
      <div style="padding: 4px 12px;">前置警告：{{ row.employeeNo }} 合同即将到期</div>
    </template>
    <template #row-after="{ row }">
      <div style="padding: 4px 12px;">附属备注：{{ row.note }}</div>
    </template>
  </Table>
</template>
```
<!-- /framework -->

<!-- framework:native -->
```ts
createGrid(container, {
  columns,
  data,
  rowKey: "id",
  getRowBefore: (row) => {
    if (!row.hasWarning) return null;
    return {
      height: "auto",
      className: "my-warning-banner",
      renderer: {
        mount(el, { row: r }) {
          el.textContent = `预警提示：${r.employeeNo} 合同即将到期`;
        },
      },
    };
  },
  getRowAfter: (row) => ({
    height: 28,
    renderer: {
      mount(el, { row: r }) {
        el.textContent = `附属备注：${r.note}`;
      },
    },
  }),
});
```
<!-- /framework -->

## 4. 卡片式行间距 (`rowGap`)

设置 `rowGap: 6` 后，行间视觉间距直接计入 `VirtualEngine` 的虚拟行步长中，不产生多余间隔 DOM，滚动位置与锚点算法依然精确。

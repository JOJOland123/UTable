# 树形结构、多级分组聚合、展开行与三区跨行合并

## 1. 树形表格 (`tree`)

支持嵌套 `children` 树状结构展平虚拟化，折叠/展开仅局部重组展平索引，依然享受双向虚拟滚动，同时支持多选父子联动（`cascadeSelection`）与节点跨级拖拽放置。

<!-- framework:vue -->
```ts
const [Table, tableApi] = useTable<OrgRow>({
  rowKey: "id",
  showCheckbox: true,
  showDrag: true,
  columns: [{ field: "orgName", title: "组织/成员", width: 220 }],
  data: treeData,
  tree: {
    childrenField: "children",
    treeColId: "orgName",
    indentSize: 18,
    defaultExpandAll: false,
    defaultExpandedKeys: ["root-1"],
    cascadeSelection: true,
    hasChildren: (row) => Boolean(row.hasChild || row.children?.length),
  },
  rowDrag: {
    allowTreeDrop: true,
    canDrop: ({ position }) => position !== "inside" || true,
  },
});
```
<!-- /framework -->

<!-- framework:native -->
```ts
createGrid(container, {
  columns: [
    { type: "drag", title: "", fixed: "left" },
    { type: "checkbox", title: "", width: 42, fixed: "left" },
    { field: "orgName", title: "组织/成员", width: 220 },
  ],
  data: treeData,
  getRowKey: (row) => row.id,
  tree: {
    childrenField: "children",
    treeColId: "orgName",
    indentSize: 18,
    defaultExpandAll: false,
    defaultExpandedKeys: ["root-1"],
    cascadeSelection: true,
    hasChildren: (row) => Boolean(row.hasChild || row.children?.length),
  },
  rowDrag: {
    allowTreeDrop: true,
    canDrop: ({ position }) => position !== "inside" || true,
  },
});
```
<!-- /framework -->

- 常用 API：`toggleTreeNode(rowKey, expanded?)`、`expandAllTreeNodes()`、`collapseAllTreeNodes()`、`getExpandedTreeKeys()`
- 事件监听：`tree-expand-change`

## 2. 多级分组聚合与吸顶组头 (`grouping`)

支持按多字段层层分组与小计统计，上下滚动时通过快速二分定位当前所在分组并自动吸顶展示。

```ts
grouping: {
  fields: ["department", "memberStatus"],
  defaultExpandAll: true,
  stickyGroupHeader: true,
  aggregators: {
    monthlySalary: "sum", // 内置支持 "sum" | "avg" | "count" | "min" | "max"
    avgTenure: (rows) => Math.round(rows.reduce((a, r) => a + r.tenureYears, 0) / rows.length),
  },
}
```

- 常用 API：`setGrouping(config | null)`、`toggleGroup(groupKey, expanded?)`、`expandAllGroups()`、`collapseAllGroups()`
- 事件监听：`group-expand-change`

## 3. 行展开详情 (`expandable`)

展开行在虚拟列表层中作为独立通道插入，默认采用自适应高度，展开/收起原地向下方顺延，不影响目标数据行自身位置与固定列高度隔离。

<!-- framework:vue -->
```vue
<script setup lang="ts">
const [Table, tableApi] = useTable<PersonRow>({
  rowKey: "id",
  showExpand: true,
  columns,
  data,
  expandable: {
    height: "auto",
    accordion: false,
    rowExpandable: (row) => !row.archived,
  },
});
</script>

<template>
  <Table>
    <template #expand="{ row }">
      <div style="padding: 8px 16px;">档案详情：{{ row.fullName }}（{{ row.bio }}）</div>
    </template>
  </Table>
</template>
```
<!-- /framework -->

<!-- framework:native -->
```ts
createGrid(container, {
  columns: [
    { type: "expand", title: "详情", width: 52, fixed: "left" },
    // ...
  ],
  expandable: {
    height: "auto",
    accordion: false,
    rowExpandable: (row) => !row.archived,
    renderer: {
      mount(container, { row }) {
        container.textContent = `档案详情：${row.fullName}（${row.bio}）`;
      },
    },
  },
});
```
<!-- /framework -->

- 常用 API：`toggleRowExpand(rowKey, expanded?)`、`expandAllRows()`、`collapseAllRows()`、`getExpandedRowKeys()`

## 4. 左/中/右三区各自独立的合并单元格 (`spanMethod`)

左侧固定列、中间滚动区与右侧固定列各自独立渲染合并格，横向滚动时不会互相错位或挡住固定列。

```ts
spanMethod: ({ rowIndex, colId }) => {
  if (colId === "department" && rowIndex % 2 === 0) {
    return { rowspan: 2, colspan: 2 };
  }
  if (colId === "archiveCode") {
    return { rowspan: 0, colspan: 0 }; // 被前面合并覆盖的格子返回 0
  }
}
```

> 底层约束：跨区域（例如从左固定区跨越到中间滚动区）不建议强行合并，保证三区独立视觉一致性。

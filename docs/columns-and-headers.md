# 列定义、多级表头、固定列与列操作

UTable 基于 `ColumnModel` 实现单列与超宽表（500+ 列）横向二分虚拟化，结合 `flex + position: sticky` 确保左固定区、中间滚动区与右固定区严格同行对齐。

## 1. 基础列定义 (`ColumnDef`)

| 字段 | 类型 | 说明 |
| :--- | :--- | :--- |
| `id` | `string` | 列唯一标识 |
| `field` | `string` | 绑定的主字段名（支持点路径如 `"order.buyer.name"`） |
| `fields` | `string[]` | 同格多字段联合绑定（配合 `cellRenderer` 一格多表单与自动消红） |
| `title` | `string` | 表头显示标题 |
| `titleHelp` | `string` | 表头问号悬浮提示 |
| `width` / `minWidth` | `number` | 列宽与最小列宽边界限制（不设置默认最小 `50px`；功能列默认 `48~56px`） |
| `flex` | `number` | 视口有富余宽度时的弹性分配权重 |
| `fixed` | `"left" \| "right" \| null` | 左右固定列配置（视口过窄时自适应降级防锁死） |
| `align` | `"left" \| "center" \| "right"` | 对齐方式（内置功能列默认居中） |
| `type` | `"checkbox" \| "radio" \| "expand" \| "drag" \| "seq"` | 内置功能列（见第 1.1 节 `seq` 序号列） |
| `seqStartIndex` | `number` | 仅 `type: "seq"` 生效，序号起始值（默认 `1`，后端分页可传 `(page - 1) * pageSize + 1`） |
| `showOverflow` | `boolean \| "ellipsis" \| "tooltip"` | 列级溢出策略（`false` 折行、`"ellipsis"` 仅省略、`true`/`"tooltip"` 省略并弹窗） |
| `showHeaderOverflow` | `boolean \| "ellipsis" \| "tooltip"` | 表头标题溢出策略 |
| `wrap` | `boolean` | 兼容旧配置：等价于 `showOverflow: false` |
| `resizable` / `draggable` | `boolean` | 是否允许拖拽调宽 / 表头拖拽调序 |
| `visible` | `boolean` | 是否隐藏/显示该列（默认 `true`） |

### 1.1 内置序号列 (`type: "seq"`)

- 仅需配置 `{ id: "seq", type: "seq", title: "#" }` 即可渲染内置序号列，未指定 `title` 时自动回退为 `"#"`，未指定 `width` 时自动采用紧凑宽度 `56px`（且不参与空白弹性拉伸），内容默认居中与等宽数字展示。
- 序号按当前展示视图的 `dataIndex + (seqStartIndex ?? 1)` 计算；若接入服务端分页，直接传入 `seqStartIndex: (page - 1) * pageSize + 1` 即可跨页连号。
- 支持自定义 `formatter`（收到 `{ value: seqNum, row, rowIndex }`）、原生 `cellRenderer` 或 Vue `slots.default`，且会自动忽略排序/搜索/粘贴覆盖；在置顶行与表尾汇总行中默认显示空串（若配置了列级 `summary` 则正常输出汇总结果）。

```ts
// 后端分页连续序号示例
{
  id: "seq",
  type: "seq",
  title: "#",
  fixed: "left",
  seqStartIndex: (currentPage - 1) * pageSize + 1,
}
```

## 2. 多级分组表头 (`children`)

在 `ColumnDef` 中直接嵌套 `children` 即可生成多级合并表头；底层 `HeaderRenderer` 通过 CSS Grid 轨道映射并在横向滚动虚拟区间变化时同步裁剪父组 `colSpan`：

```ts
const columns: ColumnDef<PersonRow>[] = [
  {
    id: "grpIdentity",
    title: "核心标识",
    align: "center",
    children: [
      { id: "id", field: "id", title: "#", width: 58, fixed: "left" },
      { id: "employeeNo", field: "employeeNo", title: "工号", width: 150, fixed: "left" },
    ],
  },
  {
    id: "grpComp",
    title: "薪酬与激励",
    children: [
      { id: "baseSalary", field: "baseSalary", title: "基本薪资", width: 130, align: "right" },
      { id: "bonus", field: "bonus", title: "绩效奖金", width: 130, align: "right" },
    ],
  },
];
```

## 3. 横向 500+ 列虚拟化 & 列宽拖拽 / 列序拖拽

- 开启全局 `columnDraggable: true` 后，按住表头非图标空白区域即可横向拖拽换序，触发 `column-reorder` 事件，也可直接调用 `grid.reorderColumn(sourceColId, targetColId, "before" | "after")`。
- 按住表头右侧（或右固定列左侧）热区可实时拖拽调整列宽，期间渲染虚线参考辅助线，松手后自动触发测量失效并保留已拖拽的手动行高。

## 4. 列状态持久化快照

配合服务端存储用户个性化列偏好（列宽、隐藏、固定方向、排序与排列顺序）：

```ts
// 导出当前列配置快照
const snapshot = grid.getColumnState();
localStorage.setItem("utable:cols", JSON.stringify(snapshot));

// 下次进入恢复
const saved = JSON.parse(localStorage.getItem("utable:cols") || "[]");
grid.applyColumnState(saved);
```

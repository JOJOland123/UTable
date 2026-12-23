# 列定义、多级表头、固定列与列操作

支持 500+ 超宽列横向虚拟滚动、左右固定列、多级分组表头、拖拽调宽/调序与列状态持久化。

## 1. 基础列定义 (`ColumnDef`)

| 字段 | 类型 | 说明 |
| :--- | :--- | :--- |
| `id` | `string` | 列唯一标识 |
| `field` | `string` | 绑定的主字段名（支持点路径如 `"order.buyer.name"`） |
| `fields` | `string[]` | 同格多字段联合绑定（配合 `cellRenderer` 一格多表单与自动消红） |
| `title` | `string` | 表头显示标题 |
| `titleHelp` | `string` | 表头问号悬浮提示 |
| `editIcon` | `boolean \| string` | 表头可编辑铅笔图标（传 `true` 使用默认文案 `"可编辑"`，传字符串自定义提示，传 `false` 排除表格级开启后的单列；表格级传 `false` 时强制全表隐藏） |
| `width` / `minWidth` | `number` | 列宽与最小列宽边界限制（不设置时普通列继承表格级 `minWidth`，默认 `50px`；功能列默认 `48~56px`） |
| `flex` | `number` | 视口有富余宽度时的弹性分配权重 |
| `fixed` | `"left" \| "right" \| null` | 左右固定列配置（视口过窄时自适应降级防锁死） |
| `align` | `"left" \| "center" \| "right"` | 对齐方式（普通列默认继承表格级 `align`，未设时 `"left"`；内置功能列默认居中） |
| `type` | `"checkbox" \| "radio" \| "expand" \| "drag" \| "seq"` | 内置功能列（见第 1.1 节 `seq` 序号列） |
| `seqStartIndex` | `number` | 仅 `type: "seq"` 生效，序号起始值（默认 `1`，后端分页可传 `(page - 1) * pageSize + 1`） |
| `showOverflow` | `boolean \| "ellipsis" \| "tooltip" \| number \| OverflowConfig` | 列级溢出策略（`false` 折行、`"ellipsis"` 仅省略、`true`/`"tooltip"` 单行省略并弹窗、数字 `N` / `{ lines: N, tooltip?: boolean }` 超过 `N` 行再省略） |
| `showHeaderOverflow` | `boolean \| "ellipsis" \| "tooltip" \| number \| OverflowConfig` | 表头标题溢出策略（支持数字 `N` 多行省略） |
| `resizable` / `draggable` | `boolean` | 是否允许拖拽调宽（未设时继承表格级 `resizable`） / 表头拖拽调序 |
| `visible` | `boolean` | 是否隐藏/显示该列（默认 `true`） |

### 1.1 内置序号列

- 序号按当前展示视图的 `dataIndex + (seqStartIndex ?? 1)` 计算；若接入服务端分页，传入 `seqStartIndex: (page - 1) * pageSize + 1`（或开启内置分页默认 `seqContinuous: true`）即可跨页连号。
- 序号列自动采用紧凑宽度 `56px`、居中与等宽数字展示，且自动忽略排序/搜索/粘贴覆盖；在置顶行与表尾汇总行中默认显示空串（配置了列级 `summary` 则正常输出汇总结果）。

<!-- framework:vue -->
Vue 3 推荐直接通过表格级快捷 Props 开启 `showSeq`（以及 `showAction` 后置操作列），无需往业务 `columns` 中混写功能列：

```ts
const [Table, tableApi] = useTable<PersonRow>({
  rowKey: "id",
  showSeq: { title: "#", seqStartIndex: (currentPage - 1) * pageSize + 1 },
  showAction: { width: 140 }, // 默认右固定，配合 #action 插槽使用
  columns,
  data,
});
```
<!-- /framework -->

<!-- framework:native -->
原生模式在 `columns` 中配置 `{ type: "seq" }` 即可渲染内置序号列，支持自定义 `formatter` 或 `cellRenderer`：

```ts
// 后端分页连续序号示例
{
  type: "seq",
  title: "#",
  fixed: "left",
  seqStartIndex: (currentPage - 1) * pageSize + 1,
}
```
<!-- /framework -->

## 2. 多级分组表头 (`children`)

在列定义中嵌套 `children` 即可生成多级合并表头：

<!-- framework:vue -->
```ts
const columns: VueColumnDef<PersonRow>[] = [
  {
    title: "核心标识",
    align: "center",
    children: [
      { field: "employeeNo", title: "工号", width: 150, fixed: "left" },
      { field: "fullName", title: "姓名", width: 120, fixed: "left" },
    ],
  },
  {
    title: "薪酬与激励",
    children: [
      { field: "baseSalary", title: "基本薪资", width: 130, align: "right" },
      { field: "bonus", title: "绩效奖金", width: 130, align: "right" },
    ],
  },
];
```
<!-- /framework -->

<!-- framework:native -->
```ts
const columns: ColumnDef<PersonRow>[] = [
  {
    title: "核心标识",
    align: "center",
    children: [
      { field: "id", title: "#", width: 58, fixed: "left" },
      { field: "employeeNo", title: "工号", width: 150, fixed: "left" },
    ],
  },
  {
    title: "薪酬与激励",
    children: [
      { field: "baseSalary", title: "基本薪资", width: 130, align: "right" },
      { field: "bonus", title: "绩效奖金", width: 130, align: "right" },
    ],
  },
];
```
<!-- /framework -->

## 3. 横向 500+ 列虚拟化 & 列宽拖拽 / 列序拖拽

- 开启全局 `columnDraggable: true` 后，按住表头非图标空白区域即可横向拖拽换序，触发 `column-reorder` 事件，也可直接调用 `reorderColumn(sourceColId, targetColId, "before" | "after")`。
- 按住表头右侧（或右固定列左侧）热区可实时拖拽调整列宽，期间渲染虚线参考辅助线，松手后自动触发测量失效并保留已拖拽的手动行高。

## 4. 列状态持久化快照

配合服务端存储用户个性化列偏好（列宽、隐藏、固定方向、排序与排列顺序）：

<!-- framework:vue -->
```ts
// 导出当前列配置快照
const snapshot = tableApi.getColumnState();
localStorage.setItem("utable:cols", JSON.stringify(snapshot));

// 下次进入恢复
const saved = JSON.parse(localStorage.getItem("utable:cols") || "[]");
tableApi.applyColumnState(saved);
```
<!-- /framework -->

<!-- framework:native -->
```ts
// 导出当前列配置快照
const snapshot = grid.getColumnState();
localStorage.setItem("utable:cols", JSON.stringify(snapshot));

// 下次进入恢复
const saved = JSON.parse(localStorage.getItem("utable:cols") || "[]");
grid.applyColumnState(saved);
```
<!-- /framework -->

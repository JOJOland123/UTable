# UTable 全量参数与 API 手册

> 本文档与源码类型一一对应：核心类型见 `src/core/types.ts`，Vue 组件封装见 `src/vue/types.ts`、`src/vue/UTable.ts`、`src/vue/tableApi.ts`。

## 目录

1. [行主键 rowKey / getRowKey 是否必须](#1-行主键-rowkey--getrowkey-是否必须)
2. [表格参数 GridOptions](#2-表格参数-gridoptions)
3. [列参数 ColumnDef / VueColumnDef](#3-列参数-columndef--vuecolumndef)
4. [子配置对象](#4-子配置对象)
5. [Vue 3 专属参数、Props 与插槽](#5-vue-3-专属参数props-与插槽)
6. [事件 GridEventMap](#6-事件-grideventmap)
7. [实例方法 GridInstance / UTableApi](#7-实例方法-gridinstance--utableapi)

---

## 1. 行主键 rowKey / getRowKey 是否必须

| 使用方式 | 参数 | 是否必填 | 未传时行为 |
| :---------------------------------------------- | :--------------------------------------------------- | :----------- | :--------------------- |
| Vue / 原生：`useTable` / `createGrid` | `rowKey?: string`（支持点路径，如 `'meta.uid'`） | 否 | 回退为行下标 `index` |
| Vue / 原生：`useTable` / `createGrid` | `getRowKey?: (row, index) => RowKey` | 否 | 优先级高于 `rowKey` |

两边均统一采用解析优先级：`getRowKey` > `rowKey` > 行下标 `index`。若 `rowKey` 指向的值不是 `string | number`，该行同样回退为下标。

**什么时候可以不传**：纯展示、只读、数据不会增删和重排的静态表格。

**什么时候必须传**：只要用到下面任意能力，都应传入稳定唯一的业务主键，否则下标会随排序/筛选/增删变化，导致状态串行：

- 多选 / 单选（`selection`、`type: "checkbox" | "radio"`）
- 排序、筛选后仍需保持选中、展开、校验状态
- 编辑、`updateRow`、`applyTransaction`、`getRecordset`、撤销重做、脏标
- 全表校验 `validate` / `rowSchema`
- 展开行 `expandable`、树形 `tree`、行拖拽 `rowDrag`、手动行高 `rowResizable`
- 含内部状态的 Vue 插槽（输入框、下拉等），主键决定插槽实例是否复用

```ts
// Vue：推荐写法
const [Table, tableApi] = useTable<OrderRow>({ rowKey: "id", columns });

// Vue：复合主键
const [Table2] = useTable<OrderRow>({ getRowKey: (row) => `${row.orderNo}-${row.lineNo}`, columns });

// 原生：getRowKey 与 rowKey 均可选（有状态/交互表格建议传 rowKey 或 getRowKey）
createGrid(el, { columns, data, rowKey: "id" });
```

---

## 2. 表格参数 GridOptions

`GridOptions<Row>` 为原生 `createGrid` 的配置；Vue 的 `UTableProps<Row>` 继承了除 `columns` / `data` / `getRowKey` 以外的全部字段（这三个字段在 Vue 侧有各自的增强版本，见第 5 节）。

### 2.1 数据与行高

| 参数             | 类型                                         | 必填       | 默认值     | 说明                                                   |
| :--------------- | :------------------------------------------- | :--------- | :--------- | :----------------------------------------------------- |
| `columns`      | `ColumnDef<Row>[]`                         | 是         | —         | 列定义，见第 3 节                                      |
| `data`         | `Row[]`                                    | 否         | `[]`     | 初始数据源                                             |
| `rowKey`       | `string`                                   | 否         | —         | 行主键字段名（支持点路径，不传则使用 `getRowKey` 或行下标） |
| `getRowKey`    | `(row, index) => RowKey`                   | 否         | 行下标     | 行主键提取函数，见第 1 节                              |
| `height`       | `number \| "auto"`                          | 否         | 跟随容器   | 容器高度：固定像素，或 `"auto"` 随内容撑开           |
| `rowHeight`    | `number \| "auto" \| (row, index) => number` | 否         | `"auto"` | 行高模式：固定像素、内容自适应、按行计算               |
| `rowGap`       | `number`                                   | 否         | `0`      | 卡片式行间距（计入行步长，不产生额外 DOM）             |
| `rowResizable` | `boolean`                                  | 否         | `false`  | 允许拖拽行底边调整行高（拖动时只显示辅助线，松手生效） |

### 2.2 外观与主题

| 参数 | 类型 | 必填 | 默认值 | 说明 |
| :---------------------- | :----------------------------------------------- | :--- | :---------- | :--------------------------------------------------- |
| `theme` | `"light" \| "dark"` | 否 | `"light"` | 颜色主题 |
| `density` | `"compact" \| "default" \| "comfortable"` | 否 | `"default"` | 布局紧凑度密度预设 |
| `themeTokens` | `GridThemeTokens` | 否 | — | 样式 Token 化配置（覆盖内置 `--ut-*` 配色、字号、圆角、行高、内边距或 `customVars`） |
| `loading` | `boolean` | 否 | `false` | 是否展示内置半透明加载中遮罩 |
| `showHeader` | `boolean` | 否 | `true` | 是否显示表头行（传 `false` 可隐藏表头并自动扣减表头占位高度） |
| `editIcon` | `boolean \| string` | 否 | — | 整表可编辑表头图标开关：`true`/`"文案"` 为全部数据列默认开启（可被单列 `editIcon: false` 排除）；传 `false` 可在只读态一键隐藏全表编辑图标；功能列自动豁免 |
| `align` | `"left" \| "center" \| "right"` | 否 | `"left"` | 整表数据列默认水平对齐（可被单列 `align` 覆盖；内置功能列默认居中） |
| `resizable` | `boolean` | 否 | `true` | 整表列是否默认允许拖拽调宽（可被单列 `resizable` 覆盖） |
| `sortable` | `boolean` | 否 | `false` | 整表数据列是否默认允许排序（可被单列 `sortable` 覆盖；功能列与无 `field` 列自动豁免） |
| `minWidth` | `number` | 否 | `50` | 整表数据列默认最小列宽（px，可被单列 `minWidth` 覆盖） |
| `filter` | `boolean \| ColumnFilterConfig<Row>` | 否 | `false` | 整表数据列默认列筛选配置（可被单列 `filter` 覆盖；功能列与无 `field` 列自动豁免） |
| `showOverflow` | `boolean \| "ellipsis" \| "tooltip" \| number \| OverflowConfig` | 否 | `"tooltip"` | 全局数据单元格溢出模式：`false` 自动折行、`"ellipsis"` 单行仅省略、`true`/`"tooltip"` 单行省略并弹窗；传入数字 `N`（如 `2`）或 `{ lines: N, tooltip?: boolean }` 表示最多显示 `N` 行再省略 |
| `showHeaderOverflow` | `boolean \| "ellipsis" \| "tooltip" \| number \| OverflowConfig` | 否 | `"tooltip"` | 全局表头标题溢出模式（同样支持数字 `N` 多行省略） |
| `tooltip` | `boolean \| CellTooltipConfig<Row>` | 否 | `true` | 溢出 Tooltip 行为与全局自定义配置（含 `enterable` 默认 `true`、`hideDelay`、`formatter`、`renderer` 等） |
| `popupContainer` | `HTMLElement \| (() => HTMLElement \| null)` | 否 | 自动探测 | 全部内置浮层（Tooltip、筛选面板、右键菜单等）的挂载容器；默认自动兼容 `<dialog open>` Top Layer 与原生全屏，回退 `document.body` |
| `popupZIndex` | `number` | 否 | 自动抬升 | 显式指定浮层基准 `z-index`；不传时自动探测祖先链弹框最大层级并顺延覆盖，避免被弹框遮挡 |
| `stripe` | `boolean` | 否 | `false` | 斑马纹 |
| `border` | `"full" \| "inner" \| "outer" \| "none"` | 否 | `"full"` | 边框模式 |
| `highlightHoverRow` | `boolean` | 否 | `true` | 鼠标悬停高亮整行 |
| `highlightCurrentRow` | `boolean` | 否 | `false` | 点击高亮当前行 |
| `highlightCrosshair` | `boolean` | 否 | `false` | 宽表十字高亮（行列交叉） |
| `rowClassName` | `(row, index) => string` | 否 | — | 自定义行类名 |
| `rowStyle` | `(row, index) => Record<string, string>` | 否 | — | 自定义行内联样式 |
| `cellClassName` | `(ctx: CellContext) => string` | 否 | — | 自定义单元格类名 |
| `cellStyle` | `(ctx: CellContext) => Record<string, string>` | 否 | — | 自定义单元格内联样式 |
| `headerCellClassName` | `(params: HeaderRenderParams) => string` | 否 | — | 自定义表头单元格类名 |
| `locale` | `Partial<GridLocale>` | 否 | 简体中文 | 国际化文案覆盖，见 [4.16](#416-gridlocale-国际化文案) |
| `emptyRenderer` | `CustomMountAdapter<{ filtered; grid }>` | 否 | 内置空状态 | 原生专用自定义空状态；Vue 请用 `#empty` 插槽 |

### 2.3 滚动与交互

| 参数                   | 类型                                 | 必填 | 默认值       | 说明                               |
| :--------------------- | :----------------------------------- | :--- | :----------- | :--------------------------------- |
| `stickyHeader`       | `boolean \| StickyHeaderConfig`     | 否   | `false`    | 整页滚动时表头吸顶、横向滚动条吸底 |
| `scrollbarXPosition` | `"bottom" \| "top"`                 | 否   | `"bottom"` | 横向滚动条位置                     |
| `columnDraggable`    | `boolean`                          | 否   | `false`    | 拖拽表头调整列顺序                 |
| `rowDrag`            | `boolean \| RowDragConfig<Row>`     | 否   | `false`    | 行顺序 / 树节点跨级拖拽            |
| `focusExpand`        | `boolean \| FocusExpandConfig`      | 否   | `false`    | 窄列点击/聚焦时原地放大            |
| `rangeSelection`     | `boolean`                          | 否   | `false`    | Excel 风格单元格框选（按需开启，支持列级覆盖） |
| `clipboard`          | `boolean \| ClipboardConfig<Row>`   | 否   | 开启         | Ctrl/Cmd+C 复制、Ctrl/Cmd+V 粘贴   |
| `contextMenu`        | `boolean \| ContextMenuConfig<Row>` | 否   | `false`    | 右键菜单                           |
| `search`             | `boolean \| SearchConfig`           | 否   | `false`    | Ctrl+F 表内查找替换（支持 `highlightMode: "cell" \| "text" \| "both"`，默认 `"both"`） |
| `statusBar`          | `boolean \| StatusBarConfig`        | 否   | `false`    | 底部聚合状态栏                     |
| `undoRedo`           | `boolean \| UndoRedoConfig`         | 否   | `false`    | 撤销重做与脏单元格标记             |
| `flashChanges`       | `boolean \| FlashConfig`            | 否   | `false`    | 值变化时单元格闪烁                 |

### 2.4 选择、树、分组、合并、展开、固定行

| 参数                 | 类型                                                                     | 必填 | 默认值     | 说明                                       |
| :------------------- | :----------------------------------------------------------------------- | :--- | :--------- | :----------------------------------------- |
| `selection`        | `SelectionConfig<Row>`                                                 | 否   | —         | 多选 / 单选行为                            |
| `tree`             | `TreeConfig<Row>`                                                      | 否   | —         | 树形数据                                   |
| `grouping`         | `GroupConfig<Row>`                                                     | 否   | —         | 多级分组与聚合小计                         |
| `spanMethod`       | `(params: SpanMethodParams) => SpanResult \| [rowspan, colspan] \| void` | 否   | —         | 单元格合并（左/中/右三区各自合并，不跨区） |
| `expandable`       | `ExpandConfig<Row>`                                                    | 否   | —         | 展开行                                     |
| `getRowBefore`     | `(row, index) => FullWidthRowConfig \| null`                            | 否   | —         | 在数据行上方插入通栏附属行                 |
| `getRowAfter`      | `(row, index) => FullWidthRowConfig \| null`                            | 否   | —         | 在数据行下方插入通栏附属行                 |
| `pinnedTopRows`    | `Row[]`                                                                | 否   | `[]`     | 置顶行（表头下方常驻）                     |
| `pinnedBottomRows` | `Row[]`                                                                | 否   | `[]`     | 置底行                                     |
| `showSummary`      | `boolean`                                                              | 否   | `false`  | 根据列 `summary` 生成表尾汇总行          |
| `summaryLabel`     | `string`                                                               | 否   | `"合计"` | 汇总行首列文案                             |

### 2.5 校验、筛选与分页

| 参数               | 类型                  | 必填 | 默认值    | 说明                                                                                    |
| :----------------- | :-------------------- | :--- | :-------- | :-------------------------------------------------------------------------------------- |
| `rowSchema`      | `RowValidator<Row>` | 否   | —        | 行校验：Zod 风格 `safeParseAsync` 对象，或返回 `{ 字段: 错误信息 }` 的同步/异步函数 |
| `showErrorTooltip` | `boolean`         | 否   | `false`  | 校验失败后是否自动在首个报错单元格上弹出错误气泡（可被 `validate` 的 `showTooltip` 覆盖） |
| `remoteFilter`   | `boolean`           | 否   | `false` | `true` 时只派发 `filter-change`，不在本地过滤；Vue 版配 `api` 时在筛选变化后自动 `reload()`，仅非空时附带 `filters` |
| `remoteSort`     | `boolean`           | 否   | `false` | `true` 时只派发 `sort-change`，不在本地重排；Vue 版配 `api` 时在排序变化后自动 `reload()`，仅非空时附带 `sorts`   |
| `pagination`     | `boolean \| PaginationConfig` | 否 | `false` | 开启分页：`true` 启用默认后端分页（`mode: "server"`），或传配置对象（见 [4.18](#418-paginationconfig-分页配置)） |
| `defaultFilters` | `ColumnFilterMap`   | 否   | —        | 初始生效的筛选条件                                                                      |

---

## 3. 列参数 ColumnDef / VueColumnDef

> 原生 `ColumnDef` 与 Vue `VueColumnDef` 均**无需手动填写 `id`**，系统会自动根据 `field`、`type`、`title` 分配唯一内部列标识；Vue 版刻意隐藏了底层原生渲染器字段（`cellRenderer`、`headerRenderer`、`tooltipRenderer`），统一使用 `#插槽` 或 `slots`。

| 参数                | 类型                                                                              | 必填 | 默认值     | 说明                                                 |
| :------------------ | :-------------------------------------------------------------------------------- | :--- | :--------- | :--------------------------------------------------- |
| `title`           | `string`                                                                        | 是   | —         | 列标题                                               |
| `type`            | `"checkbox" \| "radio" \| "expand" \| "drag" \| "seq"`                            | 否   | —         | 内置功能列：多选 / 单选 / 展开 / 行拖拽手柄 / 序号列 |
| `seqStartIndex`   | `number`                                                                        | 否   | `1`       | 内置序号列起始值（仅 `type: "seq"` 生效，分页场景可传 `(page - 1) * pageSize + 1`） |
| `field`           | `string`                                                                        | 否   | —         | 取值字段，支持点路径 `'order.buyer.name'`          |
| `fields`          | `string[]`                                                                      | 否   | —         | 一格多表单关联的字段，用于校验定位、`errors` 下发与 `Ctrl+F` 表内多字段查找 |
| `titleHelp`       | `string`                                                                        | 否   | —         | 表头问号提示                                         |
| `editIcon`        | `boolean \| string`                                                             | 否   | 继承表格  | 表头可编辑铅笔图标（`true` 使用默认提示，传字符串自定义文案，`false` 排除单列；表格级传 `false` 时强制全表隐藏） |
| `width`           | `number`                                                                        | 否   | 自动分配   | 列宽（px）；不设置时按剩余空间分配                   |
| `minWidth`        | `number`                                                                        | 否   | 继承表格 (`50`) | 最小列宽，拖拽列宽时到此值停住                       |
| `flex`            | `number`                                                                        | 否   | —         | 总列宽小于容器时的撑满权重                           |
| `fixed`           | `"left" \| "right"`                                                              | 否   | —         | 固定列                                               |
| `visible`         | `boolean`                                                                       | 否   | `true`   | 是否显示                                             |
| `showOverflow`    | `boolean \| "ellipsis" \| "tooltip" \| number \| OverflowConfig`                | 否   | 继承表格 | 列级覆盖内容溢出策略（支持数字 `N` 或 `{ lines: N, tooltip?: boolean }` 多行再省略） |
| `showHeaderOverflow` | `boolean \| "ellipsis" \| "tooltip" \| number \| OverflowConfig`             | 否   | 继承表格 | 列级覆盖表头标题溢出策略（支持数字 `N` 多行省略）                             |
| `align`           | `"left" \| "center" \| "right"`                                                   | 否   | 继承表格 (`"left"`) | 水平对齐                                             |
| `sortable`        | `boolean`                                                                       | 否   | 继承表格 (`false`) | 可排序（仅点击排序图标触发）                         |
| `filter`          | `boolean \| ColumnFilterConfig<Row>`                                             | 否   | 继承表格 | 列筛选（仅点击漏斗图标触发）                         |
| `resizable`       | `boolean`                                                                       | 否   | 继承表格 (`true`) | 是否允许拖拽列宽                                     |
| `draggable`       | `boolean`                                                                       | 否   | 可拖       | 开启 `columnDraggable` 时该列能否被拖动            |
| `focusExpand`     | `boolean \| FocusExpandConfig`                                                   | 否   | 继承表格   | 列级覆盖窄列放大配置                                 |
| `tooltipFormatter` | `(params: CellTooltipRenderParams<Row>) => string \| null \| undefined`        | 否   | —         | 列级自定义 Tooltip 纯文本（返回 `null` / 空串可按行抑制） |
| `tooltipRenderer` | `CustomMountAdapter<CellTooltipRenderParams<Row>>`                              | 否   | —         | 原生专用：列级自定义 Tooltip DOM 挂载适配器（Vue 不暴露） |
| `formatter`       | `({ value, row, rowIndex }) => string`                                          | 否   | —         | 纯文本格式化                                         |
| `searchValue`     | `({ value, row, rowIndex }) => SearchValueResult`（即单值或 `readonly (string \| number \| null \| undefined)[]`） | 否   | —         | 列级自定义表内查找取值（专用于插槽/自定义列参与 `Ctrl+F` 搜索，优先级高于 `formatter` / `field` / `fields`；返回数组时逐项独立短路匹配并自动跳过 `undefined`/`null`/`""`，避免手动拼接大串与跨字段误命中；返回 `null`、`""` 或空数组可排除该列） |
| `cellRenderer`    | `CustomMountAdapter<CellRenderParams<Row>>`                                     | 否   | —         | 原生专用：单元格自定义 DOM 渲染（Vue 不暴露，请用插槽） |
| `headerRenderer`  | `CustomMountAdapter<HeaderRenderParams<Row>>`                                   | 否   | —         | 原生专用：表头自定义 DOM 渲染（Vue 不暴露，请用插槽） |
| `rangeSelection`  | `boolean`                                                                         | 否   | 继承表格   | 列级控制是否允许单元格框选（`false` 时该列始终允许原生划词） |
| `copyMode`        | `"auto" \| "formatted" \| "value" \| "textContent"`                                | 否   | 继承表格   | 列级复制取值策略                                     |
| `copyValue`       | `(params: ClipboardCopyParams) => string`                                       | 否   | —         | 列级自定义复制文本（优先级最高）                     |
| `summary`         | `(rows: Row[]) => string \| number`                                              | 否   | —         | 表尾汇总计算                                         |
| `children`        | `ColumnDef<Row>[]`                                                              | 否   | —         | 多级分组表头子列                                     |
| `slots`（仅 Vue） | `{ default?; header?; tooltip? }`                                               | 否   | —         | Vue 插槽：支持渲染函数或模板插槽名（含列级自定义 Tooltip `tooltip`） |

**单元格渲染参数 `CellRenderParams<Row>`**（`cellRenderer` / Vue `slots.default` 收到的参数）：

| 字段 | 说明 |
| :--- | :--- |
| `row` | 当前行数据对象 |
| `rowKey` | 当前行主键 |
| `rowIndex` | 当前行在展平视图中的下标 |
| `column` | 当前列定义对象 |
| `colId` | 当前列唯一标识 |
| `value` | 当前单元格字段值 |
| `setValue(field, value)` | 写入单字段，自动处理脏标、消红与 `row-change` |
| `setValues(patch)` | 批量写入多字段，只触发一次 `row-change` |
| `errors` | 当前行 `{ 字段: 错误信息 }`，用于一格多表单精确标红 |
| `grid` | 表格实例 |
| `checked` | 仅多选/单选列插槽：当前行勾选态 |
| `disabled` | 仅多选/单选列插槽：当前行禁用态 |
| `treeMeta` | 仅树形：`{ level, parentKey, hasChildren, isExpanded, childCount }` |

> 一格内放多个输入控件时，给控件加 `data-field="字段名"`，校验出错时会自动加 `is-field-invalid` 类并显示该字段的错误提示。

---

## 4. 子配置对象

### 4.1 SelectionConfig 选择

| 参数                       | 类型                           | 默认值    | 说明                  |
| :------------------------- | :----------------------------- | :-------- | :-------------------- |
| `checkable`              | `(row, rowIndex) => boolean` | 全部可选  | 判断某行能否勾选/单选 |
| `selectOnRowClick`       | `boolean`                    | `false` | 点击整行时切换勾选    |
| `reserveSelection`       | `boolean`                    | `false` | 跨页/刷新时保留已消失主键的勾选态，表头三态仅按当前页统计。为 `false` 时：`setData()` 仅保留新数据中仍存活的键（并在后续 `setData`/`reload` 清理已禁用单选行），`reload()` 请求成功后会先清空多选与单选；筛选口径上，常规模式（非全选态）`selectedRows` 返回与 `selectedKeys` 对应的全量源/树行，全选模式（`selectAllMode`）按当前筛选可见视图统计 |
| `defaultSelectedRowKeys` | `RowKey[]`                   | —        | 默认多选的行主键      |
| `defaultRadioRowKey`     | `RowKey \| null`              | —        | 默认单选的行主键      |

### 4.2 FocusExpandConfig 窄列放大

| 参数 | 类型 | 默认值 | 说明 |
| :------------------------ | :---------- | :----------------- | :----------------------------------------------------------- |
| `minWidth` | `number` | `260` | 放大后最小宽度 |
| `maxWidth` | `number` | `520` | 放大后最大宽度 |
| `readonly` | `boolean` | `true` | 只读格点击时弹出可读/可复制浮层 |
| `editable` | `boolean` | `true` | 可编辑格聚焦时原地放大输入框 |
| `onlyWhenOverflow` | `boolean` | `true` | 仅当内容溢出或宽度不足时触发 |
| `ignoreOutsideSelector` | `string` | 内置常用组件库弹层 | 点击匹配的外部弹层时不收起（如挂载到 body 的下拉、日期面板） |

### 4.2.1 CellTooltipConfig 溢出提示配置

| 参数 | 类型 | 默认值 | 说明 |
| :--- | :--- | :--- | :--- |
| `enabled` | `boolean` | `true` | 是否启用悬停溢出 Tooltip |
| `enterable` | `boolean` | `true` | 是否允许鼠标滑入弹窗选中文本或点击交互按钮 |
| `showDelay` | `number` | `120` | 悬停显示延迟（毫秒） |
| `hideDelay` | `number` | `150` | 鼠标移出延迟关闭（毫秒，配合透明悬停桥平滑过渡） |
| `maxWidth` | `number` | `380` | 气泡最大像素宽度 |
| `maxHeight` | `number` | `260` | 气泡最大像素高度（超出出现滚动条） |
| `className` | `string` | — | 附加自定义类名 |
| `includeHeader` | `boolean` | `true` | 是否同时对溢出的表头标题弹出 Tooltip |
| `formatter` | `(params: CellTooltipRenderParams<Row>) => string \| null \| undefined` | — | 全局纯文本格式化（返回 `null`/空串抑制弹出） |
| `renderer` | `CustomMountAdapter<CellTooltipRenderParams<Row>>` | — | 原生专用：全局自定义 Tooltip 渲染（Vue 请用 `#tooltip` 插槽） |

### 4.3 StickyHeaderConfig 整页吸顶

| 参数                  | 类型                                                         | 默认值   | 说明                                           |
| :-------------------- | :----------------------------------------------------------- | :------- | :--------------------------------------------- |
| `offsetTop`         | `number`                                                   | `0`    | 吸顶时距滚动容器顶部偏移（如固定导航栏高度）   |
| `offsetBottom`      | `number`                                                   | `0`    | 吸底横向滚动条距底部偏移                       |
| `scrollContainer`   | `HTMLElement \| Window \| () => HTMLElement \| Window \| null` | 自动查找 | 外层滚动容器                                   |
| `rememberScrollKey` | `string`                                                   | —       | KeepAlive 失活/重建时记忆并恢复滚动位置的键    |
| `scaleCompat`       | `boolean`                                                  | `true` | 自动补偿微前端父容器 `transform: scale` 偏差 |

### 4.4 ClipboardConfig 剪贴板

| 参数                | 类型                                                      | 默认值     | 说明                                                            |
| :------------------ | :-------------------------------------------------------- | :--------- | :-------------------------------------------------------------- |
| `enabled`         | `boolean`                                               | `true`   | 开启复制                                                        |
| `allowPaste`      | `boolean`                                               | `true`   | 开启粘贴回填                                                    |
| `copyMode`        | `"auto" \| "formatted" \| "value" \| "textContent"`        | `"auto"` | 复制取值策略；`auto` 优先格式化值/字段值，无字段时取 DOM 文本 |
| `includeHeaders`  | `boolean`                                               | `false`  | 复制时首行带列标题                                              |
| `copyCellValue`   | `(params) => string`                                    | —         | 自定义单格复制文本（低于列级 `copyValue`）                    |
| `processCopyData` | `(matrix, range) => string`                             | —         | 自定义最终复制文本序列化                                        |
| `parseCellValue`  | `({ text, row, rowIndex, colId, oldValue }) => unknown` | —         | 自定义粘贴文本解析                                              |

### 4.5 TreeConfig 树形

| 参数 | 类型 | 默认值 | 说明 |
| :---------------------- | :------------------- | :------------- | :--------------------- |
| `childrenField` | `string` | `"children"` | 子节点字段 |
| `treeColId` | `string` | 首个非选择列 | 显示缩进与折叠箭头的列 |
| `indentSize` | `number` | `18` | 每层缩进像素 |
| `defaultExpandAll` | `boolean` | `false` | 默认展开全部 |
| `defaultExpandedKeys` | `RowKey[]` | — | 默认展开的节点 |
| `cascadeSelection` | `boolean` | `true` | 勾选父节点时级联子孙 |
| `hasChildren` | `(row) => boolean` | — | 自定义判断是否有子节点 |

### 4.6 GroupConfig 分组

| 参数 | 类型 | 默认值 | 说明 |
| :-------------------- | :--------------------------------------------------------------------------------------------- | :------- | :--------------------------------- |
| `fields` | `string[]` | — | 依次分组的字段（必填，支持点路径） |
| `defaultExpandAll` | `boolean` | `true` | 默认展开全部分组 |
| `stickyGroupHeader` | `boolean` | `true` | 滚动时当前分组头吸顶 |
| `groupRowHeight` | `number` | `38` | 分组头行高 |
| `aggregators` | `Record<string, "sum" \| "avg" \| "count" \| "min" \| "max" \| (rows, field) => string \| number>` | — | 按字段或列 ID 配置聚合方式 |
| `labelFormatter` | `({ field, value, count, level, aggValues }) => string` | — | 自定义分组头文案 |

### 4.7 ExpandConfig 展开行

| 参数 | 类型 | 默认值 | 说明 |
| :------------------------- | :-------------------------------------------- | :--------- | :---------------------------------------------------- |
| `renderer` | `CustomMountAdapter<FullWidthRenderParams>` | — | 原生专用：展开内容渲染（Vue 中直接用 `#expand` 插槽，不暴露此字段） |
| `rowExpandable` | `(row, index) => boolean` | 全部可展开 | 判断某行能否展开 |
| `defaultExpandedRowKeys` | `RowKey[]` | — | 默认展开的行 |
| `defaultExpandAll` | `boolean` | `false` | 默认展开全部 |
| `accordion` | `boolean` | `false` | 手风琴模式（同时只展开一行） |
| `height` | `number \| "auto" \| (row, index) => number` | `"auto"` | 展开行高度 |
| `className` | `string` | — | 展开行附加类名 |

### 4.8 RowDragConfig 行拖拽

| 参数 | 类型 | 默认值 | 说明 |
| :---------------- | :-------------------------------------------------- | :------- | :--------------------------------------------------- |
| `enabled` | `boolean` | `true` | 启用行拖拽 |
| `allowTreeDrop` | `boolean` | `true` | 树形时允许拖入节点内部变更层级 |
| `canDrag` | `(row, rowIndex) => boolean` | — | 某行能否被拖起 |
| `canDrop` | `({ sourceRow, targetRow, position }) => boolean` | — | 能否放到目标行的 `before` / `after` / `inside` |

### 4.9 ColumnFilterConfig 列筛选

| 参数 | 类型 | 默认值 | 说明 |
| :-------------- | :------------------------------- | :------------- | :------------------------------- |
| `type` | `"text" \| "select" \| "number"` | `"text"` | 筛选面板类型 |
| `placeholder` | `string` | — | 输入框占位 |
| `options` | `{ label; value }[]` | 从数据去重采集 | `select` 类型的候选项 |
| `predicate` | `(row, value, col) => boolean` | — | 自定义过滤逻辑（优先于内置比对） |

筛选值 `ColumnFilterValue`：`{ type, text?, textMode?: "contains" \| "equals" \| "startsWith", selectedValues?, min?, max? }`。

### 4.10 StatusBarConfig 状态栏

| 参数               | 类型        | 默认值    | 说明                     |
| :----------------- | :---------- | :-------- | :----------------------- |
| `enabled`        | `boolean` | `true`  | 开启状态栏               |
| `height`         | `number`  | `32`    | 高度                     |
| `maxSampleCells` | `number`  | `20000` | 超大框选区聚合的采样上限 |

### 4.11 UndoRedoConfig 撤销重做

| 参数 | 类型 | 默认值 | 说明 |
| :--------------------- | :---------- | :------- | :--------------------------- |
| `enabled` | `boolean` | `true` | 启用 Ctrl+Z / Ctrl+Y |
| `maxHistory` | `number` | `100` | 最多保留步数 |
| `showDirtyIndicator` | `boolean` | `true` | 修改过的单元格右上角显示脏标 |

### 4.12 ContextMenuConfig 右键菜单

| 参数 | 类型 | 默认值 | 说明 |
| :---------- | :------------------------------------------- | :------- | :----------------------------------------- |
| `enabled` | `boolean` | `true` | 启用右键菜单 |
| `items` | `(ctx, defaultItems) => ContextMenuItem[]` | 内置菜单 | 返回最终菜单，可基于 `defaultItems` 增删 |

菜单项 `ContextMenuItem`：`{ id?, type?: "item" \| "separator", label?, shortcut?, disabled?, danger?, action?(ctx) }`；`ctx` 含 `zone`、`row`、`rowKey`、`rowIndex`、`column`、`colId`、`grid`。

### 4.13 SearchConfig 查找替换

| 参数 | 类型 | 默认值 | 说明 |
| :--------------- | :---------- | :-------- | :----------- |
| `enabled` | `boolean` | `true` | 启用 Ctrl+F |
| `allowReplace` | `boolean` | `true` | 允许替换 |
| `maxMatches` | `number` | `20000` | 最多命中条数 |
| `highlightMode` | `"cell" \| "text" \| "both"` | `"both"` | 高亮方式：仅单元格 / 仅关键词文本 / 单元格+关键词同时高亮 |

### 4.14 FlashConfig 变更闪烁

| 参数           | 类型        | 默认值   | 说明       |
| :------------- | :---------- | :------- | :--------- |
| `enabled`    | `boolean` | `true` | 启用闪烁   |
| `durationMs` | `number`  | `550`  | 持续毫秒数 |

### 4.15 FullWidthRowConfig 通栏行（附属行 / 空行）

| 参数          | 类型                                          | 默认值    | 说明                                                       |
| :------------ | :-------------------------------------------- | :-------- | :--------------------------------------------------------- |
| `height`    | `number \| "auto" \| (row, index) => number`  | —        | 行高（必填）                                               |
| `sticky`    | `boolean`                                   | `false` | 滚动经过时吸顶                                             |
| `className` | `string`                                    | —        | 附加类名                                                   |
| `renderer`  | `CustomMountAdapter<FullWidthRenderParams>` | —        | 原生专用：内容渲染（Vue 中直接用 `#row-before` / `#row-after` 插槽，不暴露此字段） |

### 4.16 GridLocale 国际化文案

内置预设：`ZH_CN_LOCALE`（默认）、`EN_US_LOCALE`，可用 `mergeLocale` 合并。传入 `locale` 时只需覆盖需要修改的键。

| 分类          | 键                                                                                                                                                                                                                                                                                               |
| :------------ | :----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| 空状态 / 加载 | `emptyText`、`emptyFilteredText`、`loadingText`                                                                                                                                                                                                                                            |
| 排序 / 全屏   | `sortAsc`、`sortDesc`、`clearSort`、`exitFullscreen`                                                                                                                                                                                                                                     |
| 列筛选        | `filterTitle`、`filterSearchPlaceholder`、`filterTextPlaceholder`、`filterMinPlaceholder`、`filterMaxPlaceholder`、`filterSelectAll`、`filterClearSelection`、`filterEmptyOptions`、`filterReset`、`filterApply`、`filterContains`、`filterEquals`、`filterStartsWith` |
| 查找替换      | `searchPlaceholder`、`replacePlaceholder`、`replace`、`replaceAll`                                                                                                                                                                                                                       |
| 状态栏        | `statusTotal`、`statusSelected`、`statusRange`、`statusCount`、`statusSum`、`statusAvg`、`statusMin`、`statusMax`、`statusHint`                                                                                                                                                |

### 4.17 CustomMountAdapter 自定义渲染契约

| 成员                           | 说明                                                                                                                        |
| :----------------------------- | :-------------------------------------------------------------------------------------------------------------------------- |
| `mount(container, params)`   | 首次挂载                                                                                                                    |
| `update?(container, params)` | 参数变化时原地更新                                                                                                          |
| `unmount?(container)`        | 出池或销毁时释放                                                                                                            |
| `reuseOnRecycle?: boolean`   | 默认 `false`，按 `rowKey:colId` 卸载重建以隔离组件状态；纯原生无状态渲染可设为 `true`，滚动时直接 `update` 复用 DOM |

### 4.18 PaginationConfig 分页配置

| 参数 | 类型 | 默认值 | 说明 |
| :--- | :--- | :--- | :--- |
| `mode` | `"server" \| "client"` | `"server"` | 分页模式：后端分页（默认）或前端切片分页 |
| `currentPage` | `number` | `1` | 当前页码（从 1 开始） |
| `pageSize` | `number` | `20` | 每页条数 |
| `total` | `number` | `0` | 总条数（`server` 模式由接口/外部传入；`client` 模式自动取筛选后总行数） |
| `pageSizes` | `number[]` | `[10, 20, 50, 100]` | 可选每页条数下拉选项 |
| `layout` | `PaginationLayoutItem[]` | `['total', 'sizes', 'prev', 'pager', 'next', 'jumper']` | 分页条元素布局顺序 |
| `align` | `"left" \| "center" \| "right"` | `"right"` | 分页条水平对齐方式 |
| `hideOnSinglePage` | `boolean` | `false` | 仅 1 页时是否自动隐藏分页条 |
| `disabled` | `boolean` | `false` | 是否禁用分页条全部交互控件 |
| `sticky` | `boolean \| PaginationStickyConfig` | `false` | 复用 `ScrollController` 吸底置底，支持 `{ offsetBottom?: number }` |
| `autoScrollTop` | `boolean` | `true` | 翻页或切换 `pageSize` 后是否自动滚回表体顶部 |
| `autoSeq` | `boolean` | `true` | 序号列是否自动按 `(currentPage - 1) * pageSize + 1` 连续编号 |
| `resetPage` | `boolean \| PaginationResetConfig` | 默认 `search/filter/pageSize` 为 `true` | 各操作触发时是否自动重置回第 1 页（`mode: "server"` 下 `filter` / `sort` 仅在开启对应 `remoteFilter` / `remoteSort` 时生效；`search` 仅供外部参考，Vue 不再自动深监听 `searchInfo`） |
| `hideBuiltin` | `boolean` | `false` | 隐藏内置分页条 UI（Vue 传入 `#pagination` 插槽时自动开启） |

---

## 5. Vue 3 专属参数、Props 与插槽

### 5.1 UTableProps（`useTable(options)` / `UseTable(options)` 的参数）

继承第 2 节全部参数（除 `columns` / `data` / `getRowKey`），并扩展：

| 参数            | 类型                                                          | 必填 | 默认值    | 说明                                                                                                                         |
| :-------------- | :------------------------------------------------------------ | :--- | :-------- | :--------------------------------------------------------------------------------------------------------------------------- |
| `rowKey`      | `string`                                                    | 否   | —        | 行主键字段名，支持点路径，见第 1 节                                                                                          |
| `getRowKey`   | `(row, index) => RowKey`                                    | 否   | —        | 行主键函数，优先于 `rowKey`                                                                                                |
| `columns`     | `MaybeRefOrGetter<VueColumnDef<Row>[]>`                     | 否   | —        | 列定义，可传数组、`ref`、`computed` 或 getter                                                                            |
| `showCheckbox` | `VueUtilityColumnOption<Row>`                               | 否   | `false`  | 快捷前置多选列（默认 `40px` + `fixed: "left"`，传 `{ width, fixed, slots }` 可覆盖，自动去重） |
| `showRadio`   | `VueUtilityColumnOption<Row>`                               | 否   | `false`  | 快捷前置单选列（默认 `40px` + 空标题 + `fixed: "left"`，传 `{ title, width, fixed }` 可覆盖，自动去重） |
| `showSeq`     | `VueUtilityColumnOption<Row>`                               | 否   | `false`  | 快捷前置序号列（默认 `48px` + `fixed: "left"`，传 `{ title, seqStartIndex, ... }` 可覆盖，自动去重） |
| `showExpand`  | `VueUtilityColumnOption<Row>`                               | 否   | `false`  | 快捷前置展开箭头列（默认 `40px` + `fixed: "left"`，传对象可覆盖，自动去重） |
| `showDrag`    | `VueUtilityColumnOption<Row>`                               | 否   | `false`  | 快捷前置行拖拽手柄列（默认 `40px` + `fixed: "left"`，传对象可覆盖，自动去重） |
| `showAction`  | `VueUtilityColumnOption<Row>`                               | 否   | `false`  | 快捷后置操作列（`true` 或 `{ title, width, fixed, ... }`，默认 `field: 'action'`、右固定、配合 `#action` 插槽，支持自动去重） |
| `data`        | `MaybeRefOrGetter<Row[]>`                                   | 否   | —        | **单向**数据源（不支持 `v-model`），修改数据请用 `tableApi`                                                        |
| `api`         | `(params: UTableFetchParams) => Promise<unknown> \| unknown` | 否   | —        | 远程请求函数，配合 `reload()`                                                                                              |
| `immediate`   | `boolean`                                                   | 否   | `true`  | 配置了 `api` 时挂载后立即请求                                                                                              |
| `searchInfo`  | `Record<string, unknown>`                                   | 否   | —        | 请求附加参数（Vue 不再自动深监听；变更后请调用 `tableApi.reload(undefined, { resetPage: true })` 按需读取最新值）                                                                                                                 |
| `beforeFetch` | `(params) => params \| Promise<params>`                      | 否   | —        | 请求前处理参数                                                                                                               |
| `afterFetch`  | `(result) => Row[] \| Promise<Row[]>`                        | 否   | —        | 请求结果转换为行数组                                                                                                         |
| `fetchField`  | `string`                                                    | 否   | 自动识别  | 从返回对象读取行数组的路径（如 `'data.records'`）；不传时依次尝试 `records` / `list` / `rows` / `items` / `data` |
| `totalField`  | `string`                                                    | 否   | 自动识别  | 从返回对象读取总条数的路径（如 `'meta.total'`）；不传时依次尝试 `total` / `totalCount` / `count` / `data.total` |
| `remoteFilter` | `boolean`                                                  | 否   | `false` | 服务端筛选：开启后不在本地过滤，配 `api` 时在筛选变化后自动触发 `reload()` 且仅非空时附带 `filters` |
| `remoteSort`  | `boolean`                                                   | 否   | `false` | 服务端排序：开启后不在本地重排，配 `api` 时在排序变化后自动触发 `reload()` 且仅非空时附带 `sorts` |
| `loading`     | `boolean`                                                   | 否   | `false` | 加载状态                                                                                                                     |
| `tableApi`    | `UTableApi<Row>`                                            | 否   | —        | 由 `useTable` 自动注入                                                                                                     |

请求参数 `UTableFetchParams`：`{ currentPage?, pageSize?, sorts?, filters?, ...任意字段 }`。仅在开启 `remoteSort: true` 且存在排序时附带 `sorts`，开启 `remoteFilter: true` 且存在筛选时附带 `filters`，再依次合并 `searchInfo` 与 `reload(params)` 传入的参数。

### 5.2 `<Table>` / `<UTable>` 组件动态 Props

下列 props 修改后会实时同步到表格，无需重建：

| Prop                                     | 类型                                    | 说明                                   |
| :--------------------------------------- | :-------------------------------------- | :------------------------------------- |
| `data`                                 | `Row[] \| Ref \| getter`                | 数据源（仅按引用变化浅监听刷新）    |
| `columns`                              | `VueColumnDef[] \| Ref \| getter`       | 列定义                                 |
| `showCheckbox` / `showRadio` / `showSeq` / `showExpand` / `showDrag` / `showAction` | `VueUtilityColumnOption` | 动态开关或微调前置功能列与后置操作列（支持对象与响应式切换） |
| `rowKey` / `getRowKey`               | 见第 1 节                               | 行主键                                 |
| `height`                               | `number \| "auto"`                     | 高度                                   |
| `stickyHeader`                         | `boolean \| StickyHeaderConfig`        | 整页滚动时表头吸顶、横向滚动条吸底       |
| `theme`                                | `"light" \| "dark"`                    | 主题                                   |
| `stripe`                               | `boolean`                             | 斑马纹                                 |
| `border`                               | `"full" \| "inner" \| "outer" \| "none"` | 边框                                   |
| `highlightCrosshair`                   | `boolean`                             | 十字高亮                               |
| `scrollbarXPosition`                   | `"bottom" \| "top"`                    | 横向滚动条位置                         |
| `grouping`                             | `GroupConfig`                         | 分组                                   |
| `locale`                               | `Partial<GridLocale>`                 | 国际化                                 |
| `loading`                              | `boolean`                             | 加载状态                               |
| `remoteFilter` / `remoteSort`          | `boolean`                             | 动态切换服务端筛选 / 排序开关（模板 prop 优先；由非 `undefined` 切回 `undefined` 时回退关闭） |
| `pinnedTopRows` / `pinnedBottomRows` | `Row[]`                               | 置顶 / 置底行                          |
| `tableApi`                             | `UTableApi`                           | 直接使用 `<UTable>` 时手动传入控制器 |

事件以 `@事件名` 监听，见第 6 节，例如 `@row-click`、`@checkbox-change`。

### 5.3 插槽

| 插槽 | 参数 | 说明 |
| :-------------------------------- | :------------------------ | :------------------------------------------------------- |
| `#empty` | `{ filtered, grid }` | 空状态；`filtered=true` 表示筛选后为空 |
| `#expand` | `FullWidthRenderParams` | 展开行内容（别名 `#expand-content`） |
| `#row-before` | `FullWidthRenderParams` | 前置附属通栏行内容 |
| `#row-after` | `FullWidthRenderParams` | 后置附属通栏行内容 |
| `#action` | `CellRenderParams` | 快捷操作列单元格插槽（配合 `showAction` 使用） |
| `#action_header` | `HeaderRenderParams` | 快捷操作列表头插槽（配合 `showAction` 使用） |
| `#tooltip` | `CellTooltipRenderParams` | 全局默认 Tooltip 气泡自定义插槽（可在其中复用单元格同一业务组件） |
| `#pagination` | `VuePaginationSlotProps` | 自定义分页条插槽（提供后自动隐藏内置分页 UI 并继承吸底容器） |
| `#列插槽名` | `CellRenderParams` | 列配置 `slots: { default: "插槽名" }` 指定的单元格插槽 |
| `#表头插槽名` | `HeaderRenderParams` | 列配置 `slots: { header: "插槽名" }` 指定的表头插槽 |
| `#tooltip插槽名` | `CellTooltipRenderParams` | 列配置 `slots: { tooltip: "插槽名" }` 或 `#colId_tooltip` 指定的列级 Tooltip 插槽 |

> **Tooltip 四级内容优先级与交互特性**：
> 1. **默认即可移入（`enterable: true`）**：鼠标可平稳滑入 Tooltip 内部选中复制文案或点击内部按钮（内置 `150ms hideDelay` 与悬停桥）；
> 2. **优先级从高到低**：`slots.tooltip` / `#tooltip` / `tooltipRenderer`（Vue 复用弹层或原生渲染器） > `tooltipFormatter`（返回 `null` 或空串可抑制弹窗） > 插槽节点声明 `data-ut-tooltip="..."`（设空串禁用） > 默认读取单元格或插槽可读文本（自动跳过按钮控件）；
> 3. **弹框层级防遮挡**：打开时自动探测祖先链最高 `z-index` 并顺延抬升，同时兼容原生 `<dialog>.showModal()` Top Layer 与全屏容器，必要时也可通过 `popupContainer` / `popupZIndex` 手动指定。

`FullWidthRenderParams`：`{ row, rowKey, rowIndex, grid }`；`HeaderRenderParams`：`{ column, colId, sortOrder, grid }`。

---

## 6. 事件 GridEventMap

原生用 `grid.on("事件名", handler)` 订阅（返回取消函数）；Vue 用 `@事件名`。

| 事件                       | 参数                                                          | 触发时机                                   |
| :------------------------- | :------------------------------------------------------------ | :----------------------------------------- |
| `row-click`              | `{ row, rowKey, rowIndex, event }`                          | 单击数据行                                 |
| `cell-click`             | `{ row, rowKey, rowIndex, column, colId, event }`           | 单击单元格                                 |
| `checkbox-change`        | `{ state, checked?, row?, rowKey?, isAll? }`                | 多选勾选变化                               |
| `radio-change`           | `{ rowKey, row }`                                           | 单选变化                                   |
| `row-change`             | `{ row, rowKey, rowIndex, changes: FieldChange[], source }` | 行内字段变更（同一行多个字段聚合一次触发） |
| `sort-change`            | `{ sorts, triggerColId, order }`                            | 排序变化                                   |
| `filter-change`          | `{ filters, activeCount, triggerColId }`                    | 筛选变化                                   |
| `scroll`                 | `{ scrollTop, scrollLeft }`                                 | 滚动                                       |
| `range-selection-change` | `{ range: CellRange \| null }`                               | 框选范围变化                               |
| `copy`                   | `{ text, rows, cols, range }`                               | 复制                                       |
| `paste`                  | `{ text, updatedRows, range }`                              | 粘贴                                       |
| `tree-expand-change`     | `{ rowKey, expanded, expandedKeys }`                        | 树节点展开/收起                            |
| `expand-change`          | `{ rowKey, expanded, expandedRowKeys }`                     | 展开行变化                                 |
| `group-expand-change`    | `{ groupKey, expanded, expandedGroupKeys }`                 | 分组展开/收起                              |
| `validation-change`      | `{ errors: ValidationErrorMap, errorCount }`                | 校验错误变化                               |
| `column-reorder`         | `{ sourceColId, targetColId, position, columnOrder }`       | 列顺序拖拽完成                             |
| `row-drag-end`           | `{ sourceKey, targetKey, position, data }`                  | 行拖拽放置完成                             |
| `row-resize`             | `{ rowKey, rowIndex, height }`                              | 行高拖拽完成                               |
| `history-change`         | `HistorySnapshot`                                           | 撤销栈或脏格数变化                         |
| `search-change`          | `SearchResult`                                              | 查找关键词或当前命中变化                   |
| `page-change`            | `{ currentPage, pageSize, total, pageCount, reason }`       | 页码、每页条数或自动重置变化               |
| `destroy`                | —                                                            | 表格销毁                                   |

`row-change` 的 `source` 取值：`"user" | "api" | "paste" | "undo" | "redo"`；`FieldChange`：`{ field, oldValue, newValue, colId? }`。

---

## 7. 实例方法 GridInstance / UTableApi

原生 `createGrid` 返回 `GridInstance`；Vue 的 `tableApi` 封装了常用方法，未封装的可通过 `tableApi.getGrid()` 拿到原生实例调用。表格挂载前调用 `tableApi` 方法不会报错（无实例时返回空值）。

### 7.1 Vue `UTableApi` 专属

| 成员 | 说明 |
| :--- | :--- |
| `loading` | `Ref<boolean>`，加载状态 |
| `pagination` | `ShallowRef<PaginationState>`，当前分页状态镜像，自动同步 |
| `selectedCount` | `ComputedRef<number>`，当前已勾选行数量镜像 |
| `selectedKeys` | `ComputedRef<readonly RowKey[]>`，多选勾选主键只读镜像（运行期 `Object.freeze` 冻结防原地修改） |
| `selectedRows` | `ComputedRef<readonly Row[]>`，多选勾选行数据只读镜像（运行期 `Object.freeze` 冻结防原地修改）。筛选下常规模式（非全选态）返回与 `selectedKeys` 对应的全量源/树行，全选模式（`selectAllMode`）按当前筛选可见视图统计 |
| `radioRowKey` | `ComputedRef<RowKey \| null>`，单选选中主键镜像 |
| `radioRow` | `ComputedRef<Row \| null>`，单选选中行数据镜像（仅匹配当前已渲染/可见视图行；分页翻页、树折叠、分组折叠或筛选隐藏时返回 `null`，同时保留 `radioRowKey`） |
| `reload(params?, opts?)` | 配置了 `api` 时重新请求（仅在开启 `remoteSort` / `remoteFilter` 且存在激活条件时附带 `sorts` / `filters`），请求成功后默认在更新数据前清空多选与单选选中态（开启 `selection.reserveSelection: true` 时保留勾选）；未配置 `api` 时仅刷新可见行。调用 `setData(data)` 会作废在途 `reload()` 并复位其加载态 |
| `getProps()` | 获取当前生效配置的只读浅拷贝快照（`Readonly<UTableProps<Row>>`，运行期 `Object.freeze` 冻结防原地修改） |
| `setProps(propsOrFn)` | 增量更新配置并同步到表格，支持局部对象补丁或函数式更新 `(prev) => patch`（不含 `data` / `columns`，数据源与列定义请分别使用 `setData` / `setColumns`；统一替代 `setState` 及各类外观/开关单属性 setter，与模板 prop 统一遵循「最后一次写入生效」） |
| `insert(records)` | 增量新增一条或多条行数据 |
| `remove(rowKeys)` | 按主键增量删除行数据 |
| `setData(data)` | 整体替换或绑定表格数据源（支持数组、`Ref`、无参响应式 getter、函数式更新 `(prev) => next` 或传 `undefined` 解绑；推荐优先级 `api` > `props` > `setData` > `useTable({ data })`，详见 [数据源使用方式与优先级](./vue-use-table.md#数据源使用方式与优先级)；替换数据时作废在途 `reload()` 并复位其加载态；行级增删改请直接使用 `updateRow` / `insert` / `remove` / `applyTransaction`） |
| `setColumns(columns)` | 更新或绑定列定义（支持 Vue 插槽配置、数组、`Ref`、无参响应式 getter、函数式更新 `(prev) => next` 或传 `undefined` 解绑；推荐优先级 `props` > `setColumns` > `useTable({ columns })`，详见 [数据源使用方式与优先级](./vue-use-table.md#数据源使用方式与优先级)） |
| `getSelectedRowKeys()` | 返回当前勾选主键浅拷贝数组（可变副本，不会污染 `selectedKeys` 缓存） |
| `getSelectedRows()` | 返回当前勾选行数据浅拷贝数组（可变副本，不会污染 `selectedRows` 缓存；筛选口径同 `selectedRows`） |
| `setSelectedRowKeys(keys, options?)` | 设置已勾选行主键集合（默认 `clearSelection: true` 全量覆盖；传 `{ clearSelection: false }` 增量追加） |
| `toggleRowsSelection(keys, checked?)` | 批量增量勾选、取消或逐行取反指定行 |
| `clearSelection()` | 清空全部多选勾选态 |
| `clearRadio()` | 清空单选选中态 |
| `getGrid()` | 获取底层原生 `GridInstance` 实例 |

**`UTableApi` 破坏性变更迁移对照表**：

| 旧用法 | 新用法 / 说明 |
| :--- | :--- |
| `getTableInstance()` | `getGrid()` |
| `clearSelectedRowKeys()` | `clearSelection()` |
| `setSelectedRowKeys(keys, checked)` | `setSelectedRowKeys(keys, { clearSelection? })`（覆盖/增量）或 `toggleRowsSelection(keys, checked)`（批量勾/取消/取反） |
| `setState(patchOrFn)` | 统一收拢为 `setProps(patchOrFn)`（支持对象补丁与函数式更新 `(prev) => patch`，且所有配置均会同步下发至底层表格） |
| `setTableColumns(columns)` | 更名为 `setColumns(columns)`（支持数组、`Ref`、无参响应式 getter、函数式更新 `(prev) => next` 及 `undefined` 解绑） |
| `setProps({ data, columns })` | `setProps` 不再接收 `data` / `columns`，请分别调用 `setData(data)` / `setColumns(columns)` |
| `setTheme` / `setDensity` / `setThemeTokens` / `setHeight` / `setStickyHeader` / `setShowHeader` / `setEditIcon` / `setColumnDefaults` / `setShowOverflow` / `setShowHeaderOverflow` / `setStripe` / `setBorder` / `setLocale` / `setHighlightCrosshair` / `setScrollbarXPosition` / `setAlwaysShowScrollbar` / `setGrouping` / `setPinnedTopRows` / `setPinnedBottomRows` / `setShowErrorTooltip` | 统一收拢为 `setProps({ ... })`（原生 `GridInstance` 仍保留对应方法） |
| `state` / `syncPaginationFromGrid()` / `syncSelectionFromGrid()` / `mount()` / `unmount()` / `consumeSyncedDataRef()` | 内部配置源与桥接已私有化，业务代码无需直接读写；读取配置请使用 `getProps()`，更新配置请使用 `setProps(patchOrFn)` |
| 可变 `selectedKeys.value` / `selectedRows.value` | 类型收紧为 `readonly RowKey[]` / `readonly Row[]` 且运行期 `Object.freeze` 冻结；如需修改副本请调用 `getSelectedRowKeys()` / `getSelectedRows()` |

### 7.2 数据与事务

| 方法 | 说明 |
| :--- | :--- |
| `getData()` | 读取全量最新源数据 |
| `getDisplayData()` | 读取当前筛选、排序后的展示视图数据 |
| `setData(rows)` | 整体替换表格数据源 |
| `updateRow(rowKey, patch, source?)` | 按主键局部更新字段 |
| `applyTransaction({ add?, update?, remove? })` | 增量新增、更新、删除，不丢失输入焦点 |
| `refreshRows(rowKeys?)` | 刷新指定行或全部可见行 |
| `getRecordset()` | 获取 `{ insertRecords, updateRecords, removeRecords }` 差量集 |
| `revertData(rowKeys?)` | 回滚指定行或全部未保存修改 |
| `getExportData()` | 按当前可见列和筛选结果导出 `{ headers, rows }` |

### 7.3 列与状态

| 方法 | 说明 |
| :--- | :--- |
| `setColumns(columns)` | 更新列定义 |
| `getColumnState()` | 导出列宽、显隐、固定、顺序、排序状态快照 |
| `applyColumnState(state)` | 恢复列配置状态快照 |
| `reorderColumn(sourceColId, targetColId, position)` | 调整列顺序 |

### 7.4 选择与框选

| 方法 | 说明 |
| :--- | :--- |
| `isRowSelected(rowKey)` | 判断指定行是否已勾选 |
| `toggleRowSelection(rowKey, checked?)` | 切换指定行勾选状态 |
| `toggleRowsSelection(rowKeys, checked?)` | 批量增量勾选、取消或逐行取反指定行 |
| `setSelectedRowKeys(rowKeys, options?)` | 设置已勾选行主键集合（默认 `clearSelection: true` 全量覆盖；传 `{ clearSelection: false }` 增量追加） |
| `toggleAllSelection(checked?)` | 一键全选或取消全选 |
| `clearSelection()` | 清空全部勾选状态 |
| `getSelectionState()` | 获取选择状态快照 |
| `getSelectedCount()` | O(1) 读取当前已勾选行数（零对象与零数组分配） |
| `getSelectedRowKeys()` | 读取已选行主键数组（非全选态 O(K)，全选态单次遍历） |
| `getSelectedRows()` | 读取已选行数据数组（筛选下常规模式返回与 `selectedKeys` 对应的全量源/树行，全选模式按当前筛选可见视图统计） |
| `getRadioRowKey()` | 读取当前单选行主键 |
| `getRadioRow()` | 读取当前单选行数据对象（仅匹配当前已渲染/可见视图行；分页翻页、树折叠、分组折叠或筛选隐藏时返回 `null`，同时保留 `radioRowKey`） |
| `setRadioRowKey(rowKey)` | 设置当前单选选中行 |
| `getSelectedRange()` | 获取当前框选区域范围 |
| `setSelectedRange(range)` | 设置当前框选区域范围 |
| `copySelection({ copyMode?, includeHeaders? })` | 复制当前选区并返回文本 |
| `setClipboardConfig(config)` | 动态更新剪贴板配置 |

### 7.5 排序与筛选

| 方法 | 说明 |
| :--- | :--- |
| `getSorts()` | 读取当前排序条件列表 |
| `setFilter(colId, value \| null)` | 设置或清除单列筛选条件 |
| `setFilters(filters)` | 批量设置多列筛选条件 |
| `clearFilters(colId?)` | 清除指定列或全部筛选条件 |
| `getFilters()` | 读取当前生效的筛选条件映射 |

### 7.6 校验与历史

| 方法 | 说明 |
| :--- | :--- |
| `validate(rowKeys?, { scrollToError?, showTooltip? })` | 校验全表或指定行，失败返回错误映射，通过返回 `null` |
| `clearValidation(rowKeys?)` | 清除指定行或全表校验错误 |
| `getValidationErrors()` | 读取当前全表校验错误映射 |
| `setShowErrorTooltip(show)` | 动态开启或关闭校验失败后自动弹出首个错误提示气泡 |
| `undo()` | 撤销上一步编辑/粘贴/替换 |
| `redo()` | 重做已撤销的操作 |
| `getHistoryState()` | 读取撤销栈与脏标快照 |
| `clearHistory()` | 清空撤销栈历史与脏标 |

### 7.7 树、分组、展开、查找

| 方法 | 说明 |
| :--- | :--- |
| `toggleRowExpand(rowKey, expanded?)` | 展开或收起指定展开行 |
| `expandAllRows()` | 展开全部展开行 |
| `collapseAllRows()` | 收起全部展开行 |
| `getExpandedRowKeys()` | 读取当前已展开行主键列表 |
| `toggleTreeNode(rowKey, expanded?)` | 展开或收起指定树节点 |
| `expandAllTreeNodes()` | 展开全部树节点 |
| `collapseAllTreeNodes()` | 收起全部树节点 |
| `getExpandedTreeKeys()` | 读取当前已展开树节点主键列表 |
| `setGrouping(config \| null)` | 设置或关闭多级分组配置 |
| `toggleGroup(groupKey, expanded?)` | 展开或收起指定分组 |
| `expandAllGroups()` | 展开全部分组 |
| `collapseAllGroups()` | 收起全部分组 |
| `openSearch(query?)` | 打开表内查找替换条 |
| `closeSearch()` | 关闭表内查找替换条 |
| `find(query, { caseSensitive?, jumpToFirst? })` | 执行表内查找 |
| `findNext()` | 跳转到下一个查找命中格 |
| `findPrev()` | 跳转到上一个查找命中格 |
| `replaceActive(text)` | 替换当前激活命中格文本 |
| `replaceAll(text)` | 批量替换全部命中格文本 |

### 7.8 滚动、外观与生命周期

| 方法 | 说明 |
| :--- | :--- |
| `scrollToCell(rowKey?, colId?)` | 滚动定位到指定单元格 |
| `getScrollPosition()` | 读取当前滚动坐标 `{ scrollTop, scrollLeft }` |
| `setScrollPosition({ scrollTop?, scrollLeft? })` | 设置滚动位置 |
| `setPinnedTopRows(rows)` | 动态更新置顶固定行 |
| `setPinnedBottomRows(rows)` | 动态更新置底固定行 |
| `setTheme(theme)` | 切换主题（`"light" \| "dark"`） |
| `getTheme()` | 读取当前主题 |
| `setLoading(loading)` | 控制内置加载遮罩显隐 |
| `isLoading()` | 读取当前加载状态 |
| `setDensity(density)` | 切换布局密度预设（`"compact" \| "default" \| "comfortable"`） |
| `setThemeTokens(tokens \| null)` | 覆盖或清空样式 `--ut-*` CSS 变量 Token |
| `setHeight(height)` | 动态切换表格高度（数字像素或 `"auto"`） |
| `setStickyHeader(cfg?)` | 动态开关或更新整页吸顶表头配置 |
| `setStripe(enabled)` | 动态开关斑马纹 |
| `setBorder(border)` | 动态切换边框模式 |
| `setShowOverflow(mode)` | 动态切换单元格溢出省略模式（支持 `number` 与 `OverflowConfig`） |
| `setShowHeaderOverflow(mode)` | 动态切换表头标题溢出省略模式 |
| `setShowHeader(show)` | 动态显隐表头行 |
| `setEditIcon(editIcon)` | 动态开关表头可编辑铅笔图标 |
| `setColumnDefaults(defaults)` | 批量更新全局列默认配置 |
| `setLocale(locale)` | 合并更新国际化文案 |
| `setHighlightCrosshair(enabled)` | 动态开关十字行列引导线 |
| `setScrollbarXPosition(pos)` | 动态切换横向滚动条位置（`"bottom" \| "top"`） |
| `toggleMaximize(force?)` | 切换全屏沉浸模式 |
| `flashCells([{ rowKey, colId }])` | 让指定单元格短暂高亮闪烁 |
| `getStatusBarSummary()` | 获取状态栏聚合统计快照 |
| `on(event, handler)` | 订阅表格事件，返回取消订阅函数（原生专用） |
| `use(plugin)` | 挂载扩展插件 |
| `destroy()` | 销毁实例并释放全部监听与资源 |

### 7.9 分页 (`pagination`)

| 方法 | 说明 |
| :--------------------------------- | :-------------------------------------------------------------------------------------------------- |
| `getPagination()` | 返回当前分页状态快照 `{ enabled, mode, currentPage, pageSize, total, pageCount }` |
| `setPagination(patch)` | 动态开关或局部更新分页配置（`false` 关闭、`true` 启用或传 `Partial<PaginationConfig>`） |

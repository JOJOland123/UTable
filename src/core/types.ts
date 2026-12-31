/** 行唯一标识 */
export type RowKey = string | number;

/** 表格边框展示模式：full 全边框 / inner 仅内线 / outer 仅外框 / horizontal 外框+横线 / vertical 外框+竖线 / none 无边框 */
export type GridBorderMode = "full" | "inner" | "outer" | "horizontal" | "vertical" | "none";

/** 行高配置模式：固定像素、内容自适应或按行动态计算 */
export type RowHeightMode<Row = Record<string, unknown>> =
  | number
  | "auto"
  | ((row: Row, index: number) => number);

/** 框架无关的外部自定义渲染挂载契约 */
export interface CustomMountAdapter<TParams = unknown> {
  /** 首次挂载自定义内容到目标容器 */
  mount(container: HTMLElement, params: TParams): void;
  /** 上下文参数变化时原地更新内容 */
  update?(container: HTMLElement, params: TParams): void;
  /** 单元格或节点销毁/出池时卸载并释放资源 */
  unmount?(container: HTMLElement): void;
  /**
   * 是否允许单元格槽位跨行复用已挂载的 DOM 树（默认 false，严格按 rowKey:colId 卸载重建以隔离 Vue/React 组件状态）。
   * 纯原生 DOM / 无状态渲染器开启后，行回收复用时将直接触发 update() 原地更新，实现滚动零节点重建。
   */
  reuseOnRecycle?: boolean;
}

/** 行变更来源 */
export type RowChangeSource = "user" | "api" | "paste" | "undo" | "redo";

/** 单个字段变更记录 */
export interface FieldChange {
  /** 发生变更的字段名（支持点路径，如 'order.amount'） */
  field: string;
  /** 变更前的旧值 */
  oldValue: unknown;
  /** 变更后的新值 */
  newValue: unknown;
  /** 触发变更的列 ID（如由格内交互触发） */
  colId?: string;
}

/** 轻量单元格上下文（用于样式/类名计算等热路径，避免构造完整渲染参数） */
export interface CellContext<Row = Record<string, unknown>> {
  /** 当前行原始数据对象 */
  row: Row;
  /** 当前行唯一主键 */
  rowKey: RowKey;
  /** 当前行在展平视图中的索引 */
  rowIndex: number;
  /** 当前列定义 */
  column: ColumnDef<Row>;
  /** 当前列唯一 ID */
  colId: string;
  /** 当前列字段读取到的值 */
  value: unknown;
}

/** 单元格矩形选区描述 */
export interface CellRange {
  /** 起始行下标（在当前展平视图中） */
  startRow: number;
  /** 结束行下标（在当前展平视图中） */
  endRow: number;
  /** 起始列 ID */
  startColId: string;
  /** 结束列 ID */
  endColId: string;
}

/** 剪贴板单元格文本提取策略 */
export type ClipboardCopyMode = "auto" | "formatted" | "value" | "textContent";

/** 单元格自定义复制上下文 */
export interface ClipboardCopyParams<Row = Record<string, unknown>> {
  /** 当前行数据对象 */
  row: Row;
  /** 当前行在展平视图中的索引 */
  rowIndex: number;
  /** 当前列定义 */
  column: ColumnDef<Row>;
  /** 当前列唯一 ID */
  colId: string;
  /** 当前列按 field 读取到的原始字段值 */
  value: unknown;
  /** 若该格当前正在视口内渲染，则为其 DOM 元素（视口外为 null） */
  cellEl: HTMLElement | null;
  /** 按当前 copyMode 解析出的默认复制文本 */
  defaultText: string;
}

/** 剪贴板复制/粘贴配置 */
export interface ClipboardConfig<Row = Record<string, unknown>> {
  /** 是否开启快捷键 Ctrl/Cmd+C 复制（默认 true） */
  enabled?: boolean;
  /** 是否开启快捷键 Ctrl/Cmd+V 粘贴回填（默认 true） */
  allowPaste?: boolean;
  /** 默认复制取值策略（"auto" 优先格式化值/字段值，无字段则回退 DOM textContent；默认 "auto"） */
  copyMode?: ClipboardCopyMode;
  /** 复制选区时是否在首行附带列标题表头（默认 false） */
  includeHeaders?: boolean;
  /** 自定义某格复制输出的纯文本（优先级低于列级 copyValue） */
  copyCellValue?: (params: ClipboardCopyParams<Row>) => string;
  /** 自定义最终复制矩阵序列化输出（如转为逗号分隔或自定义模板） */
  processCopyData?: (matrix: string[][], range: CellRange) => string;
  /** 自定义粘贴文本反序列化规则 */
  parseCellValue?: (params: {
    text: string;
    row: Row;
    rowIndex: number;
    colId: string;
    oldValue: unknown;
  }) => unknown;
}

/** 树形结构行元数据 */
export interface TreeRowMeta {
  /** 当前节点层级（0 为根节点） */
  level: number;
  /** 父节点主键（根节点为 null） */
  parentKey: RowKey | null;
  /** 是否存在子节点 */
  hasChildren: boolean;
  /** 当前是否处于展开态 */
  isExpanded: boolean;
  /** 直接子节点数量 */
  childCount: number;
}

/** 树形表格配置 */
export interface TreeConfig<Row = Record<string, unknown>> {
  /** 子节点数组字段名（默认 "children"） */
  childrenField?: string;
  /** 渲染树形缩进与折叠箭头的目标列 ID（默认取首个非选择列） */
  treeColId?: string;
  /** 每层缩进像素（默认 18） */
  indentSize?: number;
  /** 是否默认展开全部父节点 */
  defaultExpandAll?: boolean;
  /** 默认展开的节点主键列表 */
  defaultExpandedKeys?: RowKey[];
  /** 勾选父节点时是否级联勾选全部子孙节点（默认 true） */
  cascadeSelection?: boolean;
  /** 自定义判断节点是否含子集 */
  hasChildren?: (row: Row) => boolean;
}

/** 单元格渲染上下文 */
export interface CellRenderParams<Row = Record<string, unknown>> extends CellContext<Row> {
  /** 写入单个字段值（自动同步脏状态、校验消红与 row-change 事件） */
  setValue: (field: string, value: unknown) => void;
  /** 批量写入多个字段值（同一格多字段联动时仅触发一次 row-change） */
  setValues: (patch: Partial<Row>) => void;
  /** 当前行关联字段错误映射，供一格多表单精准标红 */
  errors: Record<string, string>;
  /** 所属表格实例 */
  grid: GridInstance<Row>;
  /** 当前行勾选态（仅多选/单选列自定义插槽传入） */
  checked?: boolean;
  /** 当前行禁用态（仅多选/单选列自定义插槽传入） */
  disabled?: boolean;
  /** 当前行树形节点元数据（仅启用 tree 时传入） */
  treeMeta?: TreeRowMeta | null;
}

/** 通栏行渲染上下文 */
export interface FullWidthRenderParams<Row = Record<string, unknown>> {
  /** 关联的业务行数据 */
  row: Row;
  /** 当前通栏行唯一主键 */
  rowKey: RowKey;
  /** 当前行在展平视图中的索引 */
  rowIndex: number;
  /** 所属表格实例 */
  grid: GridInstance<Row>;
}

/** 排序项 */
export interface SortItem {
  /** 参与排序的列 ID */
  colId: string;
  /** 排序方向（升序或降序） */
  order: "asc" | "desc";
}

/** 表头渲染上下文 */
export interface HeaderRenderParams<Row = Record<string, unknown>> {
  /** 当前列定义 */
  column: ColumnDef<Row>;
  /** 当前列唯一 ID */
  colId: string;
  /** 当前列排序状态 */
  sortOrder: "asc" | "desc" | null;
  /** 所属表格实例 */
  grid: GridInstance<Row>;
}

/** 支持 Standard/Zod 风格异步校验对象或同步/异步自定义行校验函数 */
export type RowValidator<Row = Record<string, unknown>> =
  | {
      /** 异步校验整行数据并返回 Zod 兼容的 issues 结构 */
      safeParseAsync: (data: Row) => Promise<{
        success: boolean;
        error?: { issues: Array<{ path: (string | number)[]; message: string }> };
      }>;
    }
  | ((
      row: Row,
      rowIndex: number,
    ) => Record<string, string> | null | Promise<Record<string, string> | null>);

/** 展平后的渲染行类型 */
export type RenderRowType = "data" | "group" | "full-width" | "expand";

/** 首个校验错误的精确定位信息 */
export interface ValidationErrorLocation {
  /** 出错行主键 */
  rowKey: RowKey;
  /** 出错行下标 */
  rowIndex: number;
  /** 出错字段名 */
  field: string;
  /** 关联的列 ID（匹配 field 或 fields，未找到时为 null） */
  colId: string | null;
  /** 错误提示文案 */
  message: string;
}

/** 展开行行为与渲染配置 */
export interface ExpandConfig<Row = Record<string, unknown>> {
  /** 判断指定行是否允许展开（默认全行可展开） */
  rowExpandable?: (row: Row, index: number) => boolean;
  /** 默认展开的行主键列表 */
  defaultExpandedRowKeys?: RowKey[];
  /** 是否默认展开全部可展开行 */
  defaultExpandAll?: boolean;
  /** 是否手风琴模式（同时仅展开一行） */
  accordion?: boolean;
  /** 展开行高度模式（固定像素、动态函数或自适应内容） */
  height?: RowHeightMode<Row>;
  /** 展开行附加样式类名 */
  className?: string;
  /** 展开内容自定义渲染适配器 */
  renderer: CustomMountAdapter<FullWidthRenderParams<Row>>;
}

/** 普通数据行（含树形元数据） */
export interface DataRenderRow<Row = Record<string, unknown>> {
  /** 行类型标识：普通数据行 */
  type: "data";
  /** 行唯一主键 */
  rowKey: RowKey;
  /** 关联业务行数据 */
  row: Row;
  /** 当前行索引 */
  rowIndex: number;
  /** 树形层级深度（根节点为 0） */
  level?: number;
  /** 是否存在子节点（用于展示树形展开图标） */
  hasChildren?: boolean;
  /** 树形子节点当前是否展开 */
  isExpanded?: boolean;
  /** 所属父节点主键 */
  parentKey?: RowKey;
}

/** 分组头行 */
export interface GroupRenderRow<Row = Record<string, unknown>> {
  /** 行类型标识：分组头行 */
  type: "group";
  /** 分组行唯一主键 */
  rowKey: RowKey;
  /** 当前行索引 */
  rowIndex: number;
  /** 分组依据的字段名 */
  groupField: string;
  /** 当前分组的键值 */
  groupValue: unknown;
  /** 分组嵌套深度（顶层为 0） */
  level: number;
  /** 当前分组是否展开 */
  isExpanded: boolean;
  /** 当前分组包含的明细行列表 */
  children: Row[];
  /** 按列聚合计算出的分组小计值映射 */
  aggValues?: Record<string, unknown>;
}

/** 通栏行与展开行 */
export interface FullWidthRenderRow<Row = Record<string, unknown>> {
  /** 行类型标识：通栏附属行或展开行 */
  type: "full-width" | "expand";
  /** 当前通栏行唯一主键 */
  rowKey: RowKey;
  /** 关联的宿主业务行数据 */
  row: Row;
  /** 当前行索引 */
  rowIndex: number;
  /** 所属宿主数据行的主键 */
  parentKey: RowKey;
  /** 通栏行的高度与自定义渲染配置 */
  fullWidthConfig: FullWidthRowConfig<Row>;
}

/** 展平管线输出的渲染行模型（可辨识联合类型） */
export type RenderRow<Row = Record<string, unknown>> =
  | DataRenderRow<Row>
  | GroupRenderRow<Row>
  | FullWidthRenderRow<Row>;

/** 窄列聚焦/点击原地展宽浮层配置 */
export interface FocusExpandConfig {
  /** 展宽后的目标最小像素宽度（默认 260） */
  minWidth?: number;
  /** 展宽后的最大像素宽度上限（默认 520） */
  maxWidth?: number;
  /** 只读单元格点击时是否弹出可读/可复制浮层（默认 true） */
  readonly?: boolean;
  /** 可编辑单元格聚焦时是否自动原地展宽输入框（默认 true） */
  editable?: boolean;
  /** 是否仅当内容实际溢出省略或单元格宽度不足时才触发（默认 true） */
  onlyWhenOverflow?: boolean;
  /** 外部弹层 CSS 选择器（点击或焦点落入匹配弹层时保持当前格展开不收起，默认已包含常用下拉/日期组件库弹层） */
  ignoreOutsideSelector?: string;
}

/** 整页滚动吸顶表头与 KeepAlive/微前端适配配置 */
export interface StickyHeaderConfig {
  /** 吸顶时距离外层滚动容器顶部的保留偏移（如固定导航栏高度，默认 0） */
  offsetTop?: number;
  /** 吸底横向滚动条距离外层滚动容器底部的偏移（默认 0） */
  offsetBottom?: number;
  /** 外层滚动宿主（默认自动向上查找最近可滚动祖先，找不到则回退 window） */
  scrollContainer?: HTMLElement | Window | (() => HTMLElement | Window | null);
  /** KeepAlive 失活/重建时自动记忆与恢复纵向/横向滚动位置的主键 */
  rememberScrollKey?: string;
  /** 是否自动探测并补偿微前端父容器 CSS transform scale 缩放偏差（默认 true） */
  scaleCompat?: boolean;
}

/** 行顺序 / 树节点跨级拖拽配置 */
export interface RowDragConfig<Row = Record<string, unknown>> {
  /** 是否启用行拖拽（默认 true） */
  enabled?: boolean;
  /** 启用 tree 时是否允许拖入目标节点内部变更父子层级（默认 true） */
  allowTreeDrop?: boolean;
  /** 判断某行是否允许被拖起 */
  canDrag?: (row: Row, rowIndex: number) => boolean;
  /** 放置前校验是否允许放在目标行的 before / after / inside 位置 */
  canDrop?: (params: {
    sourceRow: Row;
    targetRow: Row;
    position: "before" | "after" | "inside";
  }) => boolean;
}

/** 分组聚合器：内置统计方式或自定义聚合函数 */
export type GroupAggregator<Row = Record<string, unknown>> =
  | "sum"
  | "avg"
  | "count"
  | "min"
  | "max"
  | ((rows: readonly Row[], field: string) => string | number);

/** 多级数据分组与聚合配置 */
export interface GroupConfig<Row = Record<string, unknown>> {
  /** 依次分组的字段列表（支持点路径） */
  fields: string[];
  /** 是否默认展开全部分组（默认 true） */
  defaultExpandAll?: boolean;
  /** 是否在纵向滚动经过分组内数据时吸顶展示当前所属分组头（默认 true） */
  stickyGroupHeader?: boolean;
  /** 分组头行固定高度（单位 px，默认 38） */
  groupRowHeight?: number;
  /** 按字段或列 ID 配置分组聚合器 */
  aggregators?: Record<string, GroupAggregator<Row>>;
  /** 自定义分组头主标题文案 */
  labelFormatter?: (params: {
    field: string;
    value: unknown;
    count: number;
    level: number;
    aggValues: Record<string, string | number>;
  }) => string;
}

/** 单元格合并跨度描述 */
export interface SpanResult {
  /** 向下合并行数（0 表示被上方单元格合并并隐藏） */
  rowspan: number;
  /** 向右合并列数（0 表示被左侧单元格合并并隐藏） */
  colspan: number;
}

/** `spanMethod` 合并回调上下文 */
export interface SpanMethodParams<Row = Record<string, unknown>> {
  /** 当前行数据 */
  row: Row;
  /** 当前行主键 */
  rowKey: RowKey;
  /** 当前视觉渲染行下标 */
  rowIndex: number;
  /** 当前列定义 */
  column: ColumnDef<Row>;
  /** 当前列唯一 ID */
  colId: string;
  /** 当前列在展示列数组中的下标 */
  columnIndex: number;
}

/** 三区独立跨行/跨列合并计算函数（固定区不会跨越区边界合并） */
export type SpanMethod<Row = Record<string, unknown>> = (
  params: SpanMethodParams<Row>,
) => SpanResult | [number, number] | void;

/** 底部聚合状态栏配置 */
export interface StatusBarConfig {
  /** 是否开启底部状态栏（默认 true） */
  enabled?: boolean;
  /** 状态栏固定高度（px，默认 32） */
  height?: number;
  /** 超大框选区聚合采样上限（默认 20000 格） */
  maxSampleCells?: number;
}

/** 底部聚合状态栏统计快照 */
export interface StatusBarSummary {
  /** 当前总行数 */
  totalRows: number;
  /** 当前多选勾选行数 */
  selectedRows: number;
  /** 当前框选单元格总数 */
  rangeCellCount: number;
  /** 框选内有效数值单元格数量 */
  numericCount: number;
  /** 数值总和 */
  sum: number | null;
  /** 数值均值 */
  avg: number | null;
  /** 数值最小值 */
  min: number | null;
  /** 数值最大值 */
  max: number | null;
  /** 是否触发采样上限截断 */
  sampled: boolean;
}

/** 树节点嵌套点路径中的数组位置主键锚点 */
export interface HistoryPathAnchor {
  /** 路径段下标（如 children.1.name 中 1 的下标为 1） */
  segmentIndex: number;
  /** 变更前目标子节点主键 */
  beforeKey: RowKey;
  /** 变更后目标子节点主键 */
  afterKey: RowKey;
}

/** 历史撤销栈单字段变更记录 */
export interface HistoryFieldChange {
  /** 所属行主键 */
  rowKey: RowKey;
  /** 所属列 ID */
  colId: string;
  /** 变更字段路径 */
  field: string;
  /** 变更前旧值 */
  oldValue: unknown;
  /** 变更后新值 */
  newValue: unknown;
  /** 树形嵌套点路径的主键锚点，用于兄弟行增删或重排后精确定位目标节点 */
  pathAnchors?: HistoryPathAnchor[];
}

/** 撤销重做状态快照 */
export interface HistorySnapshot {
  /** 是否可撤销 */
  canUndo: boolean;
  /** 是否可重做 */
  canRedo: boolean;
  /** 可撤销步数 */
  undoCount: number;
  /** 可重做步数 */
  redoCount: number;
  /** 当前未还原的脏单元格数量 */
  dirtyCount: number;
}

/** 撤销重做与脏单元格配置 */
export interface UndoRedoConfig {
  /** 是否启用 Ctrl+Z / Ctrl+Y 历史栈（默认 true） */
  enabled?: boolean;
  /** 最大保留撤销步数（默认 100） */
  maxHistory?: number;
  /** 是否在修改过的单元格右上角展示脏标（默认 true） */
  showDirtyIndicator?: boolean;
}

/** 右键菜单触发区域 */
export type ContextMenuZone = "header" | "body" | "footer";

/** 右键菜单回调上下文 */
export interface ContextMenuContext<Row = Record<string, unknown>> {
  /** 触发区域（表头 / 表体 / 表尾） */
  zone: ContextMenuZone;
  /** 命中行数据（仅 body 区域非分组行存在） */
  row: Row | null;
  /** 命中行主键 */
  rowKey: RowKey | null;
  /** 命中渲染行下标 */
  rowIndex: number;
  /** 命中列定义 */
  column: ColumnDef<Row> | null;
  /** 命中列 ID */
  colId: string | null;
  /** 所属表格实例 */
  grid: GridInstance<Row>;
}

/** 右键菜单单项描述 */
export interface ContextMenuItem<Row = Record<string, unknown>> {
  /** 菜单项唯一标识 */
  id?: string;
  /** 分隔线标记 */
  type?: "item" | "separator";
  /** 展示文案 */
  label?: string;
  /** 快捷键提示文案 */
  shortcut?: string;
  /** 是否禁用 */
  disabled?: boolean;
  /** 是否危险高亮样式 */
  danger?: boolean;
  /** 点击动作回调 */
  action?: (ctx: ContextMenuContext<Row>) => void;
}

/** 右键菜单配置 */
export interface ContextMenuConfig<Row = Record<string, unknown>> {
  /** 是否启用右键菜单（默认 true） */
  enabled?: boolean;
  /** 自定义菜单项生成器，返回数组覆盖默认菜单（可调用 defaultItems 追加或裁剪） */
  items?: (
    ctx: ContextMenuContext<Row>,
    defaultItems: ContextMenuItem<Row>[],
  ) => ContextMenuItem<Row>[];
}

/** 查找命中高亮方式 */
export type SearchHighlightMode = "cell" | "text" | "both";

/** 查找替换配置 */
export interface SearchConfig {
  /** 是否启用 Ctrl+F 查找面板（默认 true） */
  enabled?: boolean;
  /** 是否开启替换能力（默认 true） */
  allowReplace?: boolean;
  /** 最大命中条数上限（默认 20000） */
  maxMatches?: number;
  /** 搜索命中高亮方式：'cell' 仅高亮单元格 | 'text' 仅高亮命中关键词 | 'both' 单元格与关键词同时高亮（默认 'both'） */
  highlightMode?: SearchHighlightMode;
}

/** 单条查找命中坐标 */
export interface SearchMatch {
  /** 命中行主键 */
  rowKey: RowKey;
  /** 命中行在当前展示数组中的渲染下标 */
  renderIndex: number;
  /** 命中列 ID */
  colId: string;
  /** 命中所读主字段（供替换写回） */
  field?: string;
}

/** 查找状态结果快照 */
export interface SearchResult {
  /** 当前检索关键词 */
  query: string;
  /** 是否区分大小写 */
  caseSensitive: boolean;
  /** 当前命中总条数 */
  total: number;
  /** 当前高亮序号（0-based，无命中为 -1） */
  activeIndex: number;
  /** 当前高亮命中详情 */
  activeMatch: SearchMatch | null;
  /** 是否达到 maxMatches 截断上限 */
  truncated: boolean;
}

/** 列级 searchValue 单项返回值 */
export type SearchValuePrimitive = string | number | null | undefined;

/** 列级 searchValue 返回值：支持单值或只读数组（数组逐项独立匹配并自动忽略空值，避免跨字段误拼） */
export type SearchValueResult = SearchValuePrimitive | readonly SearchValuePrimitive[];

/** 单元格数据变更闪烁提示配置 */
export interface FlashConfig {
  /** 是否启用变更闪烁（默认 true） */
  enabled?: boolean;
  /** 闪烁持续毫秒数（默认 550ms） */
  durationMs?: number;
}

/** 表格颜色主题模式 */
export type GridTheme = "light" | "dark";

/** 表格布局密度预设 */
export type GridDensity = "compact" | "default" | "comfortable";

/** 可配置化主题 CSS 变量 Token（直接映射至 --ut-* 样式变量） */
export interface GridThemeTokens {
  fontFamily?: string;
  fontSize?: number | string;
  bg?: string;
  headerBg?: string;
  headerTextColor?: string;
  textColor?: string;
  secondaryColor?: string;
  primaryColor?: string;
  primaryHover?: string;
  borderColor?: string;
  rowBorderColor?: string;
  rowStripeBg?: string;
  rowHoverBg?: string;
  rowSelectedBg?: string;
  rowMinHeight?: number | string;
  headerHeight?: number | string;
  cellPaddingX?: number | string;
  cellPaddingY?: number | string;
  radius?: number | string;
  /** 透传任意自定义 CSS 变量（如 { "--ut-border-color": "#cbd5e1" }） */
  customVars?: Record<string, string>;
}

/** 单元格或表头内容超出宽度时的多行省略配置 */
export interface OverflowConfig {
  /** 最多展示几行才省略（不传或 <= 1 为单行省略；>= 2 时超过该行数才省略并显示省略号） */
  lines?: number;
  /** 超出省略时鼠标悬停是否弹出完整内容提示（默认 true） */
  tooltip?: boolean;
}

/** 单元格/表头内容溢出显示模式：false 自动换行；'ellipsis' 单行省略不弹窗；true / 'tooltip' 单行省略并弹窗；传入数字（如 2）或配置对象表示最多展示指定行数后才省略 */
export type OverflowMode = boolean | "ellipsis" | "tooltip" | number | OverflowConfig;

/** 单元格或表头 Tooltip 自定义内容上下文参数 */
export interface CellTooltipRenderParams<Row = Record<string, unknown>> {
  /** 当前行原始数据对象（表头提示时为 null） */
  row: Row | null;
  /** 当前行唯一主键（表头提示时为 null） */
  rowKey: RowKey | null;
  /** 当前行在展平视图中的索引（表头或未知行时为 -1） */
  rowIndex: number;
  /** 当前列定义 */
  column: ColumnDef<Row>;
  /** 当前列唯一 ID */
  colId: string;
  /** 当前列按 field 读取到的原始字段值（表头时为 col.title） */
  value: unknown;
  /** 按默认策略提取出的纯文本内容 */
  defaultText: string;
  /** 是否为表头标题触发的 Tooltip */
  isHeader: boolean;
  /** 触发提示的目标锚点 DOM 元素 */
  anchorEl: HTMLElement;
  /** 所属表格实例 */
  grid: GridInstance<Row>;
}

/** 省略文本悬停提示浮层配置 */
export interface CellTooltipConfig<Row = Record<string, unknown>> {
  /** 是否启用省略文本悬停 tooltip（默认 true） */
  enabled?: boolean;
  /** 鼠标是否可移入 tooltip 内部进行选中复制或交互（默认 true） */
  enterable?: boolean;
  /** 悬停触发延迟毫秒数（默认 120） */
  showDelay?: number;
  /** 移出单元格/气泡后的延时关闭毫秒数（仅 enterable=true 生效，默认 150） */
  hideDelay?: number;
  /** 气泡最大像素宽度（默认 380） */
  maxWidth?: number;
  /** 是否同时对溢出的表头标题显示 tooltip（默认 true，受 showHeaderOverflow 协同控制） */
  includeHeader?: boolean;
  /** 全局自定义纯文本格式化回调（返回 null / 空串可按行/按列抑制弹出） */
  formatter?: (params: CellTooltipRenderParams<Row>) => string | null | undefined;
  /** 全局自定义富内容挂载适配器（优先级低于列级 tooltipRenderer） */
  renderer?: CustomMountAdapter<CellTooltipRenderParams<Row>>;
}

/** 表头列筛选类型 */
export type ColumnFilterType = "text" | "select" | "number";

/** 列筛选下拉候选项 */
export interface ColumnFilterOption {
  /** 选项显示文案 */
  label: string;
  /** 选项匹配值 */
  value: string | number | boolean;
}

/** 单列筛选激活值快照 */
export interface ColumnFilterValue {
  /** 筛选类型 */
  type: ColumnFilterType;
  /** 文本搜索关键词（type="text"） */
  text?: string;
  /** 文本匹配模式（默认 contains） */
  textMode?: "contains" | "equals" | "startsWith";
  /** 多选枚举勾选值（type="select"） */
  selectedValues?: Array<string | number | boolean>;
  /** 数值区间下限（type="number"，闭区间） */
  min?: number | null;
  /** 数值区间上限（type="number"，闭区间） */
  max?: number | null;
}

/** 按 colId 索引的表头筛选状态集合 */
export type ColumnFilterMap = Record<string, ColumnFilterValue>;

/** 列定义上的表头筛选配置 */
export interface ColumnFilterConfig<Row = Record<string, unknown>> {
  /** 筛选面板类型（默认按 field 推断或为 'text'） */
  type?: ColumnFilterType;
  /** 输入框占位提示 */
  placeholder?: string;
  /** type='select' 时的固定选项；不传时自动从当前数据去重采集 */
  options?: ColumnFilterOption[];
  /** 自定义行级过滤谓词（优先于内置文本/枚举/区间比对） */
  predicate?: (row: Row, value: ColumnFilterValue, col: ColumnDef<Row>) => boolean;
}

/** 表格级全局列默认行为（支持被单列 ColumnDef 覆盖） */
export interface ColumnDefaults<Row = Record<string, unknown>> {
  /** 整表数据列默认水平对齐方式（默认 'left'；内置功能列仍默认居中，除非单列显式指定） */
  align?: "left" | "center" | "right";
  /** 整表列是否默认允许拖拽调节列宽（默认 true） */
  resizable?: boolean;
  /** 整表数据列是否默认允许排序（默认 false） */
  sortable?: boolean;
  /** 整表数据列默认最小列宽限制（单位 px，默认 50） */
  minWidth?: number;
  /** 整表数据列默认表头筛选配置（true 或详细配置对象；内置功能列自动豁免） */
  filter?: boolean | ColumnFilterConfig<Row>;
  /** 整表可编辑表头图标开关：不传则仅在配置 editIcon 的列展示；传 true/"文案" 为所有数据列默认开启；传 false 在只读态强制隐藏全表编辑图标 */
  editIcon?: boolean | string;
}

/** 列定义 */
export interface ColumnDef<Row = Record<string, unknown>> {
  /** 内置功能列类型（checkbox 多选列 / radio 单选列 / expand 展开列 / drag 行拖拽手柄列 / seq 序号列） */
  type?: "checkbox" | "radio" | "expand" | "drag" | "seq";
  /** 内置序号列起始值（仅 `type: 'seq'` 生效，默认 1，后端分页可传 `(page - 1) * pageSize + 1`） */
  seqStartIndex?: number;
  /** 对应行数据的字段名（支持点路径如 'order.buyer.name'，也用作列排序/筛选/持久化时的标识） */
  field?: string;
  /** 声明一格多表单关联的多个字段，供全表校验精确定位该列与下发 errors */
  fields?: string[];
  /** 列标题文本 */
  title: string;
  /** 表头问号提示文案 */
  titleHelp?: string;
  /** 是否在表头展示可编辑图标（传 true 显示默认铅笔图标；传字符串可自定义悬停提示文案；传 false 可排除表格级 editIcon 开启后的单列；表格级 editIcon: false 时强制全表隐藏） */
  editIcon?: boolean | string;
  /** 固定列宽（单位 px） */
  width?: number;
  /** 最小列宽限制（单位 px） */
  minWidth?: number;
  /** 总列宽小于容器时的弹性撑满权重 */
  flex?: number;
  /** 固定方向（左侧或右侧固定显示） */
  fixed?: "left" | "right";
  /** 是否可见（默认 true） */
  visible?: boolean;
  /** 是否允许排序 */
  sortable?: boolean;
  /** 表头列筛选配置（true 使用默认文本筛选，或传入详细配置对象） */
  filter?: boolean | ColumnFilterConfig<Row>;
  /** 是否允许拖拽调节列宽 */
  resizable?: boolean;
  /** 是否允许拖拽调整列顺序 */
  draggable?: boolean;
  /** 单元格内容水平对齐方式 */
  align?: "left" | "center" | "right";
  /** 列级覆盖窄列点击/聚焦原地展宽配置 */
  focusExpand?: boolean | FocusExpandConfig;
  /** 内容超出列宽控制：false 不省略直接换行；'ellipsis' 单行省略；true/'tooltip' 单行省略并弹窗；传入数字（如 2）或 `{ lines: 2, tooltip?: boolean }` 表示最多显示指定行数，超出才省略 */
  showOverflow?: OverflowMode;
  /** 表头标题超出控制（覆盖全局 showHeaderOverflow） */
  showHeaderOverflow?: OverflowMode;
  /** 列级自定义 Tooltip 纯文本格式化函数（返回 null / 空串可不弹出） */
  tooltipFormatter?: (params: CellTooltipRenderParams<Row>) => string | null | undefined;
  /** 列级自定义 Tooltip 富内容挂载函数 */
  tooltipRenderer?: CustomMountAdapter<CellTooltipRenderParams<Row>>;
  /** 单元格自定义 DOM 渲染（原生 JS/TS 使用；Vue 项目直接用模板插槽或 slots） */
  cellRenderer?: CustomMountAdapter<CellRenderParams<Row>>;
  /** 表头自定义 DOM 渲染（原生 JS/TS 使用；Vue 项目直接用模板插槽或 slots） */
  headerRenderer?: CustomMountAdapter<HeaderRenderParams<Row>>;
  /** 纯文本格式化函数 */
  formatter?: (params: { value: unknown; row: Row; rowIndex: number }) => string;
  /** 列级自定义表内查找取值函数（专用于插槽/自定义渲染列参与 Ctrl+F 搜索，支持返回单值或数组；数组逐项短路匹配并自动忽略空值，优先级高于 formatter / field / fields，不影响渲染与导出） */
  searchValue?: (params: {
    value: unknown;
    row: Row;
    rowIndex: number;
  }) => SearchValueResult;
  /** 列级控制是否允许单元格框选（默认继承表格级 rangeSelection；设 false 时该列始终允许原生划词） */
  rangeSelection?: boolean;
  /** 列级覆盖复制取值策略 */
  copyMode?: ClipboardCopyMode;
  /** 列级自定义复制文本钩子（覆盖 copyMode 与全局 copyCellValue） */
  copyValue?: (params: ClipboardCopyParams<Row>) => string;
  /** 表尾汇总计算函数 */
  summary?: (rows: Row[]) => string | number;
  /** 多级分组表头子列 */
  children?: ColumnDef<Row>[];
}

/** 通栏行配置（空行、常驻附属行、展开行共用） */
export interface FullWidthRowConfig<Row = Record<string, unknown>> {
  /** 行高模式（固定像素、动态函数或自适应内容） */
  height: RowHeightMode<Row>;
  /** 是否支持滚动经过时吸顶 */
  sticky?: boolean;
  /** 附加到通栏行容器的自定义样式类名 */
  className?: string;
  /** 通栏行内容自定义渲染适配器 */
  renderer?: CustomMountAdapter<FullWidthRenderParams<Row>>;
}

/** 列状态持久化快照 */
export interface ColumnStateSnapshot {
  /** 列唯一标识 */
  id: string;
  /** 当前列宽 */
  width?: number;
  /** 是否显示 */
  visible?: boolean;
  /** 固定方向（null 表示不固定） */
  fixed?: "left" | "right" | null;
  /** 列排序顺序索引（从 0 开始） */
  order: number;
  /** 当前排序状态 */
  sortOrder?: "asc" | "desc" | null;
}

/** 全表字段级校验错误映射：rowKey -> (field -> message) */
export type ValidationErrorMap = Map<RowKey, Record<string, string>>;

/** 导出矩阵数据 */
export interface ExportMatrix {
  /** 导出的表头标题数组 */
  headers: string[];
  /** 按可见列序排列的二维单元格数据 */
  rows: Array<Array<string | number | boolean | null | undefined>>;
}

/** 内置国际化文案 */
export interface GridLocale {
  /** 空数据提示文案 */
  emptyText: string;
  /** 筛选后无匹配数据时的提示文案 */
  emptyFilteredText: string;
  /** 加载中提示文案 */
  loadingText: string;
  /** 升序提示文案 */
  sortAsc: string;
  /** 降序提示文案 */
  sortDesc: string;
  /** 取消排序提示文案 */
  clearSort: string;
  /** 退出全屏按钮文案 */
  exitFullscreen: string;
  /** 可编辑列表头图标默认悬停提示文案 */
  editableTitle: string;
  /** 列筛选弹窗标题后缀 */
  filterTitle: string;
  /** 列筛选枚举搜索占位 */
  filterSearchPlaceholder: string;
  /** 列筛选文本输入占位 */
  filterTextPlaceholder: string;
  /** 列筛选数值最小值占位 */
  filterMinPlaceholder: string;
  /** 列筛选数值最大值占位 */
  filterMaxPlaceholder: string;
  /** 列筛选全选可见选项 */
  filterSelectAll: string;
  /** 列筛选清空已勾选项 */
  filterClearSelection: string;
  /** 列筛选空枚举提示 */
  filterEmptyOptions: string;
  /** 列筛选重置按钮 */
  filterReset: string;
  /** 列筛选确定按钮 */
  filterApply: string;
  /** 列筛选文本包含模式 */
  filterContains: string;
  /** 列筛选文本精确模式 */
  filterEquals: string;
  /** 列筛选文本前缀模式 */
  filterStartsWith: string;
  /** 表内查找输入占位 */
  searchPlaceholder: string;
  /** 表内替换输入占位 */
  replacePlaceholder: string;
  /** 单格替换按钮 */
  replace: string;
  /** 全表替换按钮 */
  replaceAll: string;
  /** 状态栏总行数 */
  statusTotal: string;
  /** 状态栏已选行数 */
  statusSelected: string;
  /** 状态栏选区格数 */
  statusRange: string;
  /** 状态栏数值计数 */
  statusCount: string;
  /** 状态栏求和 */
  statusSum: string;
  /** 状态栏均值 */
  statusAvg: string;
  /** 状态栏最小值 */
  statusMin: string;
  /** 状态栏最大值 */
  statusMax: string;
  /** 状态栏默认操作提示 */
  statusHint: string;
  /** 分页总条数文案（支持 {total} 占位符） */
  paginationTotal: string;
  /** 分页每页条数单位文案 */
  paginationPerPage: string;
  /** 分页跳转前缀文案 */
  paginationGoto: string;
  /** 分页跳转后缀文案 */
  paginationPage: string;
  /** 上一页无障碍提示文案 */
  paginationPrev: string;
  /** 下一页无障碍提示文案 */
  paginationNext: string;
}

/** 分页模式：后端分页（默认）或前端切片分页 */
export type PaginationMode = "server" | "client";

/** 分页条布局元素 */
export type PaginationLayoutItem = "total" | "sizes" | "prev" | "pager" | "next" | "jumper";

/** 分页在各操作触发时是否自动重置到第 1 页 */
export interface PaginationResetConfig {
  /** 供外部或自定义逻辑参考的查询重置开关（Vue 不再自动深监听 searchInfo，默认 true） */
  search?: boolean;
  /** 表头列筛选变化时是否重置到第 1 页（默认 true） */
  filter?: boolean;
  /** 排序变化时是否重置到第 1 页（默认 false） */
  sort?: boolean;
  /** 切换每页条数时是否重置到第 1 页（默认 true） */
  pageSize?: boolean;
  /** 调用 reload() 时是否重置到第 1 页（默认 false） */
  reload?: boolean;
}

/** 分页条吸底置底配置 */
export interface PaginationStickyConfig {
  /** 距离外层滚动容器/视口底部的预留偏移（px，默认 0） */
  offsetBottom?: number;
}

/** 分页切换前拦截回调参数 */
export interface PaginationBeforeChangePayload {
  /** 当前页码 */
  currentPage: number;
  /** 当前每页条数 */
  pageSize: number;
  /** 目标页码 */
  nextPage: number;
  /** 目标每页条数 */
  nextPageSize: number;
  /** 触发原因 */
  reason: "page" | "page-size";
}

/** 分页配置项 */
export interface PaginationConfig {
  /** 分页模式：'server' 后端分页（默认） | 'client' 前端切片分页 */
  mode?: PaginationMode;
  /** 当前页码（从 1 开始，默认 1） */
  currentPage?: number;
  /** 每页条数（默认 20） */
  pageSize?: number;
  /** 总条数（server 模式由外部/接口传入；client 模式自动取筛选后总行数） */
  total?: number;
  /** 可选每页条数下拉选项（默认 [10, 20, 50, 100]） */
  pageSizes?: number[];
  /** 分页条元素布局顺序（默认 ['total', 'sizes', 'prev', 'pager', 'next', 'jumper']） */
  layout?: PaginationLayoutItem[];
  /** 分页条对齐方式（默认 'right'） */
  align?: "left" | "center" | "right";
  /** 仅 1 页时是否自动隐藏分页条（默认 false） */
  hideOnSinglePage?: boolean;
  /** 是否禁用全部交互控件（默认 false） */
  disabled?: boolean;
  /** 分页条吸底置底配置（默认 false；true 或 { offsetBottom } 复用 ScrollController 零额外监听吸底） */
  sticky?: boolean | PaginationStickyConfig;
  /** 翻页或切换 pageSize 后是否自动滚回表体顶部（默认 true） */
  autoScrollTop?: boolean;
  /** 序号列（type: 'seq' / showSeq）是否自动按 (currentPage - 1) * pageSize + 1 连续编号（默认 true） */
  autoSeq?: boolean;
  /** 各操作触发时是否自动重置页码到第 1 页 */
  resetPage?: boolean | PaginationResetConfig;
  /** 隐藏内置分页 UI，仅保留分页状态与外层容器（供 Vue #pagination 等自定义插槽挂载，默认 false） */
  hideBuiltin?: boolean;
  /** 用户翻页或切换每页条数前的拦截钩子（返回 false 或 reject 时阻止本次切换，页码与每页条数保持不变） */
  beforeChange?: (
    payload: PaginationBeforeChangePayload,
  ) => boolean | void | Promise<boolean | void>;
}

/** 分页状态快照 */
export interface PaginationState {
  /** 是否已启用分页 */
  enabled: boolean;
  /** 当前分页模式 */
  mode: PaginationMode;
  /** 当前页码（从 1 开始） */
  currentPage: number;
  /** 当前每页条数 */
  pageSize: number;
  /** 总条数 */
  total: number;
  /** 总页数（至少为 1） */
  pageCount: number;
}

/** 表格行选择配置（支持数万行秒级全选与单选） */
export interface SelectionConfig<Row = Record<string, unknown>> {
  /** 判断某行是否允许勾选/单选（不传则全量可选） */
  checkable?: (row: Row, rowIndex: number) => boolean;
  /** 点击数据行时是否联动切换勾选状态（默认 false） */
  selectOnRowClick?: boolean;
  /**
   * 跨页/刷新保留选中项（类似 reserve-selection，初始化静态配置，默认 false）：
   * - false（默认）：Vue `reload()` 远程刷新时清空多选与单选；直接调用 `setData()` 时按主键保留仍存在行的交集并重置全选态；
   * - true：翻页与 `reload()` 刷新后继续保留所有跨页已选主键与单选主键，表头全选三态仅按当前页行数计算。
   */
  reserveSelection?: boolean;
  /** 初始默认选中的多选行主键列表 */
  defaultSelectedRowKeys?: RowKey[];
  /** 初始默认选中的单选行主键 */
  defaultRadioRowKey?: RowKey | null;
}

/** 表格选择状态快照（支持 50,000 行秒级全选与反选记录） */
export interface SelectionState {
  /** 是否处于“全选排除法”模式 */
  selectAllMode: boolean;
  /** 非全选模式下显式勾选的主键列表 */
  selectedKeys: RowKey[];
  /** 全选模式下被单独反选排除的主键列表 */
  excludedKeys: RowKey[];
  /** 当前已勾选总行数 */
  selectedCount: number;
  /** 表头全选框三态状态 */
  headerState: "none" | "indeterminate" | "all";
}

/** 核心事件映射表 */
export interface GridEventMap<Row = Record<string, unknown>> {
  /** 单击数据行触发 */
  "row-click": (payload: { row: Row; rowKey: RowKey; rowIndex: number; event: MouseEvent }) => void;
  /** 单击单元格触发 */
  "cell-click": (payload: {
    row: Row;
    rowKey: RowKey;
    rowIndex: number;
    column: ColumnDef<Row>;
    colId: string;
    event: MouseEvent;
  }) => void;
  /** 多选勾选状态变化触发 */
  "checkbox-change": (payload: {
    state: SelectionState;
    checked?: boolean;
    row?: Row;
    rowKey?: RowKey;
    isAll?: boolean;
  }) => void;
  /** 单选选中行变化触发 */
  "radio-change": (payload: { rowKey: RowKey | null; row: Row | null }) => void;
  /** 行内一个或多个字段值变更后按行聚合触发 */
  "row-change": (payload: {
    row: Row;
    rowKey: RowKey;
    rowIndex: number;
    changes: FieldChange[];
    source: RowChangeSource;
  }) => void;
  /** 排序状态变化触发（支持多列组合排序） */
  "sort-change": (payload: {
    sorts: SortItem[];
    triggerColId: string;
    order: "asc" | "desc" | null;
  }) => void;
  /** 表头列筛选条件变化时触发 */
  "filter-change": (payload: {
    filters: ColumnFilterMap;
    activeCount: number;
    triggerColId: string | null;
  }) => void;
  /** 横向或纵向滚动位置变化触发 */
  "scroll": (payload: { scrollTop: number; scrollLeft: number }) => void;
  /** 单元格框选范围变化触发 */
  "range-selection-change": (payload: { range: CellRange | null }) => void;
  /** 复制选区数据触发 */
  "copy": (payload: { text: string; rows: number; cols: number; range: CellRange }) => void;
  /** 粘贴回填数据触发 */
  "paste": (payload: { text: string; updatedRows: number; range: CellRange }) => void;
  /** 树形节点展开/收起状态变化触发 */
  "tree-expand-change": (payload: {
    rowKey: RowKey | null;
    expanded: boolean;
    expandedKeys: RowKey[];
  }) => void;
  /** 行展开/收起状态变化触发 */
  "expand-change": (payload: {
    rowKey: RowKey | null;
    expanded: boolean;
    expandedRowKeys: RowKey[];
  }) => void;
  /** 全表或局部字段校验错误集合变化时触发 */
  "validation-change": (payload: { errors: ValidationErrorMap; errorCount: number }) => void;
  /** 表头拖拽调整列顺序完成时触发 */
  "column-reorder": (payload: {
    sourceColId: string;
    targetColId: string;
    position: "before" | "after";
    columnOrder: string[];
  }) => void;
  /** 行顺序拖拽或树节点跨级拖拽放置完成时触发 */
  "row-drag-end": (payload: {
    sourceKey: RowKey;
    targetKey: RowKey;
    position: "before" | "after" | "inside";
    data: Row[];
  }) => void;
  /** 拖拽调整单行高度完成时触发 */
  "row-resize": (payload: { rowKey: RowKey; rowIndex: number; height: number }) => void;
  /** 数据分组头展开/收起状态变化时触发 */
  "group-expand-change": (payload: {
    groupKey: RowKey | null;
    expanded: boolean;
    expandedGroupKeys: RowKey[];
  }) => void;
  /** 撤销/重做历史栈与脏格数变化时触发 */
  "history-change": (payload: HistorySnapshot) => void;
  /** 表内查找关键词或激活命中条目变化时触发 */
  "search-change": (payload: SearchResult) => void;
  /** 分页页码、每页条数或自动重置发生变化时触发 */
  "page-change": (payload: {
    currentPage: number;
    pageSize: number;
    total: number;
    pageCount: number;
    reason: "page" | "page-size" | "reset" | "api";
  }) => void;
  /** 表格实例销毁释放时触发 */
  "destroy": () => void;
}

/** 表格初始化配置项 */
export interface GridOptions<Row = Record<string, unknown>> {
  /** 列定义配置列表 */
  columns: ColumnDef<Row>[];
  /** 当所有列总宽度小于容器可视宽度时，自动将剩余空间按 flex 权重均分撑满容器（默认 true；功能列、固定列与手动拖拽调宽后的列保持原宽） */
  fit?: boolean;
  /** 初始数据源 */
  data?: Row[];
  /** 行主键字段名（支持点路径如 'meta.uid'；与 getRowKey 均可省略，缺失时按 WeakMap 自动分配不污染原对象的稳定键） */
  rowKey?: string;
  /** 行主键提取函数（优先于 rowKey；不传时回退为 rowKey 或行下标） */
  getRowKey?: (row: Row, index: number) => RowKey;
  /** 容器高度（固定像素或随内容撑开） */
  height?: number | "auto";
  /** 整页滚动吸顶表头 + 吸底横向滚动条（支持详细配置对象） */
  stickyHeader?: boolean | StickyHeaderConfig;
  /** 横向滚动条挂载位置（默认 bottom，支持切至 top） */
  scrollbarXPosition?: "bottom" | "top";
  /** 是否常驻显示滚动条（默认 false，仅在悬停或滚动期间显现；设为 true 时有溢出即常驻显示） */
  alwaysShowScrollbar?: boolean;
  /** 全局默认行高模式 */
  rowHeight?: RowHeightMode<Row>;
  /** 是否允许鼠标拖拽单行底部边缘实时调整行高 */
  rowResizable?: boolean;
  /** 是否开启表头原生 Pointer 拖拽调整列顺序 */
  columnDraggable?: boolean;
  /** 行顺序及树形节点跨级拖拽配置 */
  rowDrag?: boolean | RowDragConfig<Row>;
  /** 多级数据分组与聚合小计配置 */
  grouping?: GroupConfig<Row>;
  /** 三区独立单元格合并计算回调 */
  spanMethod?: SpanMethod<Row>;
  /** 卡片式行间距（直接计入行步长，不产生额外空 DOM） */
  rowGap?: number;
  /** 永久置顶在表头下方的行数据 */
  pinnedTopRows?: Row[];
  /** 永久置底的汇总/固定行数据 */
  pinnedBottomRows?: Row[];
  /** 是否开启基于列 `summary` 钩子的置底表尾汇总行 */
  showSummary?: boolean;
  /** 自动汇总行第一列展示的汇总标签文案（默认 "合计"） */
  summaryLabel?: string;
  /** 展开行配置 */
  expandable?: ExpandConfig<Row>;
  /** 在指定数据行上方插入通栏空行或附属行 */
  getRowBefore?: (row: Row, index: number) => FullWidthRowConfig<Row> | null;
  /** 在指定数据行下方插入通栏空行或附属行 */
  getRowAfter?: (row: Row, index: number) => FullWidthRowConfig<Row> | null;
  /** 是否点击高亮当前行 */
  highlightCurrentRow?: boolean;
  /** 是否鼠标悬停高亮整行 */
  highlightHoverRow?: boolean;
  /** 宽表十字高亮（同时高亮当前行列交叉背景） */
  highlightCrosshair?: boolean;
  /** 是否开启斑马纹 */
  stripe?: boolean;
  /** 边框展示模式 */
  border?: GridBorderMode;
  /** 自定义行样式类名钩子 */
  rowClassName?: (row: Row, index: number) => string;
  /** 自定义行内联样式钩子 */
  rowStyle?: (row: Row, index: number) => Partial<CSSStyleDeclaration> | Record<string, string>;
  /** 自定义单元格样式类名钩子 */
  cellClassName?: (params: CellContext<Row>) => string;
  /** 自定义单元格内联样式钩子 */
  cellStyle?: (params: CellContext<Row>) => Partial<CSSStyleDeclaration> | Record<string, string>;
  /** 自定义表头单元格样式类名钩子 */
  headerCellClassName?: (params: HeaderRenderParams<Row>) => string;
  /** 窄列点击/聚焦原地浮起扩宽（同时支持只读文本展开复制与窄列输入框扩宽编辑） */
  focusExpand?: boolean | FocusExpandConfig;
  /** 表格多选 / 单选行为配置 */
  selection?: SelectionConfig<Row>;
  /** 是否开启 Excel 风格单元格框选（默认 false，按需开启；列级可通过 ColumnDef.rangeSelection 单独覆盖） */
  rangeSelection?: boolean;
  /** 剪贴板 Ctrl+C / Ctrl+V 复制粘贴配置（默认开启） */
  clipboard?: boolean | ClipboardConfig<Row>;
  /** 树形层级数据配置 */
  tree?: TreeConfig<Row>;
  /** 全表字段级校验（兼容 Zod / 自定义验证函数） */
  rowSchema?: RowValidator<Row>;
  /** 校验失败后是否自动在首个报错单元格上弹出错误提示气泡（默认 false；可被 validate() 的 showTooltip 覆盖） */
  showErrorTooltip?: boolean;
  /** 底部聚合状态栏配置 */
  statusBar?: boolean | StatusBarConfig;
  /** 撤销重做栈与脏单元格标记配置 */
  undoRedo?: boolean | UndoRedoConfig;
  /** 右键上下文菜单配置 */
  contextMenu?: boolean | ContextMenuConfig<Row>;
  /** 表内 Ctrl+F 查找定位与替换配置 */
  search?: boolean | SearchConfig;
  /** 单元格值更新/粘贴/撤销时短暂高亮闪烁提示 */
  flashChanges?: boolean | FlashConfig;
  /** 颜色主题模式（'light' | 'dark'，默认 'light'） */
  theme?: GridTheme;
  /** 是否显示内置加载中遮罩 */
  loading?: boolean;
  /** 表格紧凑度密度预设（'compact' | 'default' | 'comfortable'） */
  density?: GridDensity;
  /** 可配置化 CSS 变量主题（覆盖内置 --ut-* 配色、字号、圆角、行高与间距） */
  themeTokens?: GridThemeTokens;
  /** 全局数据单元格内容溢出显示模式（默认 'tooltip'：自动单行省略并在溢出时弹出可移入 Tooltip） */
  showOverflow?: OverflowMode;
  /** 全局表头标题内容溢出显示模式（默认 'tooltip'） */
  showHeaderOverflow?: OverflowMode;
  /** 是否显示表头行（默认 true；传 false 可隐藏表头并自动扣减表头占位高度） */
  showHeader?: boolean;
  /** 整表表头可编辑图标开关：不传则由各列 editIcon 决定；传 true/"文案" 为全部数据列默认开启（可被单列 editIcon: false 排除）；传 false 可在只读态一键隐藏全表编辑图标 */
  editIcon?: boolean | string;
  /** 整表数据列默认水平对齐方式（默认 'left'，可被单列 align 覆盖） */
  align?: "left" | "center" | "right";
  /** 整表列是否默认允许拖拽调节列宽（默认 true，可被单列 resizable 覆盖） */
  resizable?: boolean;
  /** 整表数据列是否默认允许排序（默认 false，可被单列 sortable 覆盖） */
  sortable?: boolean;
  /** 整表数据列默认最小列宽（单位 px，默认 50，可被单列 minWidth 覆盖） */
  minWidth?: number;
  /** 整表数据列默认列筛选（可被单列 filter 覆盖） */
  filter?: boolean | ColumnFilterConfig<Row>;
  /** 单元格/表头内容溢出省略时悬停显示完整文本浮层（默认开启） */
  tooltip?: boolean | CellTooltipConfig<Row>;
  /** 浮层挂载宿主容器（适用于特殊滚动/全屏或隔离弹框场景；默认自动穿透 <dialog> 与全屏，回退 document.body） */
  popupContainer?: HTMLElement | (() => HTMLElement | null);
  /** 显式覆盖内置浮层基准 z-index（不传则自动探测祖先弹框最大层级并抬升防遮挡） */
  popupZIndex?: number;
  /** 是否将表头筛选交由服务端处理（true 时仅派发 filter-change 不在本地过滤行） */
  remoteFilter?: boolean;
  /** 是否将列排序交由服务端处理（true 时仅派发 sort-change 不在本地重排行） */
  remoteSort?: boolean;
  /** 分页配置（不传或传 false 关闭分页；传 true 开启默认后端分页，或传详细配置对象） */
  pagination?: boolean | PaginationConfig;
  /** 初始默认生效的表头筛选条件 */
  defaultFilters?: ColumnFilterMap;
  /** 自定义空状态渲染适配器（filtered=true 表示筛选后为空） */
  emptyRenderer?: CustomMountAdapter<{ filtered: boolean; grid: GridInstance<Row> }>;
  /** 国际化文案覆盖 */
  locale?: Partial<GridLocale>;
}

/** 数据变换阶段 */
export type RowTransformStage = "filter" | "sort" | "flatten";

/** 图层插槽位置 */
export type GridLayerSlot = "header-after" | "body-overlay" | "footer-after";

/** 插件上下文 */
export interface GridPluginContext<Row = Record<string, unknown>> {
  /** 所属表格实例 */
  grid: GridInstance<Row>;
  /** 向 DataPipeline 注入数据变换阶段（如树展平、分组聚合） */
  registerRowTransform: (
    stage: RowTransformStage,
    fn: (rows: RenderRow<Row>[]) => RenderRow<Row>[],
  ) => () => void;
  /** 向 GridRenderer 挂载独立 DOM 图层（如 spanned-layer / 选区层 / 状态栏） */
  registerLayer: (slot: GridLayerSlot, el: HTMLElement) => () => void;
  /** 订阅根容器委托事件与核心生命周期 */
  on: <K extends keyof GridEventMap<Row>>(event: K, handler: GridEventMap<Row>[K]) => () => void;
}

/** 表格插件标准契约 */
export interface GridPlugin<Row = Record<string, unknown>> {
  /** 唯一插件名称（重复注册同名称插件将被忽略） */
  name: string;
  /** 安装插件并返回清理函数，供 destroy() 自动回收 */
  install(ctx: GridPluginContext<Row>): () => void;
}

/** 表格实例公开门面 */
export interface GridInstance<Row = Record<string, unknown>> {
  /**
   * 挂载表格插件。
   * @param plugin 符合 GridPlugin 契约的插件实例
   */
  use(plugin: GridPlugin<Row>): this;
  /**
   * 订阅表格核心事件。
   * @param event 事件名称
   * @param handler 事件处理函数
   * @returns 用于取消本次订阅的清理函数
   */
  on<K extends keyof GridEventMap<Row>>(event: K, handler: GridEventMap<Row>[K]): () => void;
  /**
   * 获取指定行对象当前生效的唯一主键（优先 getRowKey / rowKey，缺省时返回内置 WeakMap 稳定键）。
   * @param row 目标行数据对象
   * @param index 可选行下标（供自定义 getRowKey 或非对象兜底使用，默认 -1）
   * @returns 行唯一主键
   */
  getRowKey(row: Row, index?: number): RowKey;
  /** 获取当前全量行数据浅拷贝数组（含未保存编辑与被筛选隐藏的行） */
  getData(): Row[];
  /** 获取当前筛选与排序后的视图行数据浅拷贝数组 */
  getDisplayData(): Row[];
  /**
   * 全量替换表格数据并触发重绘。
   * @param rows 新的行数据数组
   */
  setData(rows: Row[]): void;
  /**
   * 按行主键增量更新局部字段并触发局部刷新。
   * @param rowKey 目标行唯一主键
   * @param patch 需要合并更新的字段集合
   * @param source 变更来源标识
   */
  updateRow(rowKey: RowKey, patch: Partial<Row>, source?: RowChangeSource): void;
  /**
   * 主动刷新指定行或当前全部可见行的 DOM 视图。
   * @param rowKeys 指定刷新的行主键列表，不传则刷新全部可见行
   */
  refreshRows(rowKeys?: RowKey[]): void;
  /**
   * 应用增量事务变更（新增、更新、删除）且不丢失当前输入焦点。
   * 注意：无 `rowKey`（隐式键）模式下，`update` 需传入原行对象引用；如需按主键传入局部字段补丁请使用 `updateRow(rowKey, patch)`。
   * @param tx 事务变更描述对象
   */
  applyTransaction(tx: { add?: Row[]; update?: Row[]; remove?: RowKey[] }): void;
  /** 获取当前表格的 CRUD 差量记录集（新增、修改、删除） */
  getRecordset(): { insertRecords: Row[]; updateRecords: Row[]; removeRecords: Row[] };
  /**
   * 回滚指定行或全部行的未保存修改。
   * @param rowKeys 需要回滚的行主键列表，不传则回滚整表
   */
  revertData(rowKeys?: RowKey[]): void;
  /**
   * 更新表格列定义并重新计算表头与虚拟列区间。
   * @param columns 新的列定义数组
   */
  setColumns(columns: ColumnDef<Row>[]): void;
  /** 导出当前列宽、显隐、固定、排序与顺序状态快照 */
  getColumnState(): ColumnStateSnapshot[];
  /**
   * 应用列状态快照以恢复列配置。
   * @param state 之前导出的列状态快照数组
   */
  applyColumnState(state: ColumnStateSnapshot[]): void;
  /**
   * 对全表或指定行执行字段级校验。
   * @param rowKeys 需要校验的行主键列表，不传则校验全量数据
   * @param options 校验附加行为（如是否自动滚动定位首个报错格、是否自动弹出首个错误提示气泡）
   * @returns 校验失败时返回错误映射，全部通过返回 null
   */
  validate(
    rowKeys?: RowKey[],
    options?: { scrollToError?: boolean; showTooltip?: boolean },
  ): Promise<ValidationErrorMap | null>;
  /**
   * 清除指定行或全部行的校验错误状态。
   * @param rowKeys 需要清理的行主键列表，不传则清空整表
   */
  clearValidation(rowKeys?: RowKey[]): void;
  /** 动态控制校验失败后是否自动弹出首个错误提示气泡 */
  setShowErrorTooltip(show: boolean): void;
  /** 获取当前字段级校验错误映射 */
  getValidationErrors(): ValidationErrorMap;
  /**
   * 切换或设置数据行展开状态。
   * @param rowKey 目标行唯一主键
   * @param expanded 可选显式指定展开状态，不传则取反
   */
  toggleRowExpand(rowKey: RowKey, expanded?: boolean): void;
  /** 展开全部可展开的数据行 */
  expandAllRows(): void;
  /** 收起全部已展开的数据行 */
  collapseAllRows(): void;
  /** 获取当前处于展开态的行主键列表 */
  getExpandedRowKeys(): RowKey[];
  /** 动态更新置顶固定行 */
  setPinnedTopRows(rows: Row[]): void;
  /** 动态更新置底固定行 */
  setPinnedBottomRows(rows: Row[]): void;
  /** 动态切换横向滚动条挂载位置（底部或紧贴表头上方） */
  setScrollbarXPosition(pos: "bottom" | "top"): void;
  /** 动态切换是否默认常驻显示滚动条 */
  setAlwaysShowScrollbar(always: boolean): void;
  /**
   * 编程式调整同区列展示顺序。
   * @param sourceColId 被移动列 ID
   * @param targetColId 目标参照列 ID
   * @param position 插入在目标列之前或之后
   */
  reorderColumn(sourceColId: string, targetColId: string, position: "before" | "after"): void;
  /** 动态更新或关闭多级数据分组与聚合配置 */
  setGrouping(config: GroupConfig<Row> | null): void;
  /**
   * 切换或设置指定分组头的展开状态。
   * @param groupKey 分组主键
   * @param expanded 可选目标展开态，不传则取反
   */
  toggleGroup(groupKey: RowKey, expanded?: boolean): void;
  /** 一键展开全部数据分组 */
  expandAllGroups(): void;
  /** 一键收起全部数据分组 */
  collapseAllGroups(): void;
  /**
   * 将指定单元格滚动到可视区域内；不传 rowKey 时仅横向滚动到目标列。
   * @param rowKey 目标行唯一主键（不传或传 null 则保持当前纵向滚动位置）
   * @param colId 可选目标列 ID
   */
  scrollToCell(rowKey?: RowKey | null, colId?: string): void;
  /**
   * 切换或强制设置表格全屏放大模式。
   * @param force 传入布尔值显式指定开关状态，不传则自动切换
   */
  toggleMaximize(force?: boolean): void;
  /** 获取无视虚拟滚动的全量导出矩阵（按当前可见列序与过滤结果） */
  getExportData(): ExportMatrix;
  /**
   * 判断指定行当前是否被多选勾选。
   * @param rowKey 目标行唯一主键
   */
  isRowSelected(rowKey: RowKey): boolean;
  /**
   * 切换或强制设置指定行的多选勾选状态。
   * @param rowKey 目标行唯一主键
   * @param checked 可选显式指定勾选状态，不传则取反
   */
  toggleRowSelection(rowKey: RowKey, checked?: boolean): void;
  /**
   * 批量增量切换或强制设置多行的多选勾选状态（单次事件与单次渲染）。
   * @param rowKeys 目标行主键列表
   * @param checked 可选显式指定勾选状态，不传则逐行取反
   */
  toggleRowsSelection(rowKeys: readonly RowKey[], checked?: boolean): void;
  /**
   * 设置已勾选行主键集合（单次事件与单次渲染）。
   * @param rowKeys 目标已勾选行主键列表
   * @param options 可选配置：`clearSelection` 默认 `true`（先清空旧选中再全量覆盖，传空数组清空）；设为 `false` 时保留已有选中并增量追加
   */
  setSelectedRowKeys(rowKeys: readonly RowKey[], options?: { clearSelection?: boolean }): void;
  /**
   * 全选或取消全选当前全部可选行。
   * @param checked 可选显式指定全选/全不选，不传则按表头状态切换
   */
  toggleAllSelection(checked?: boolean): void;
  /** 清空全部多选勾选状态 */
  clearSelection(): void;
  /** 获取当前多选状态快照 */
  getSelectionState(): SelectionState;
  /** 获取当前已勾选行数 */
  getSelectedCount(): number;
  /** 获取当前已勾选的全部行主键数组 */
  getSelectedRowKeys(): RowKey[];
  /** 获取当前已勾选的全部行数据数组 */
  getSelectedRows(): Row[];
  /** 获取当前单选选中行主键 */
  getRadioRowKey(): RowKey | null;
  /** 获取当前单选选中行数据对象 */
  getRadioRow(): Row | null;
  /**
   * 设置当前单选选中行主键。
   * @param rowKey 目标行唯一主键，传 null 则清空单选
   */
  setRadioRowKey(rowKey: RowKey | null): void;
  /** 清空当前单选选中状态 */
  clearRadio(): void;
  /** 获取当前单元格框选范围（无选区返回 null） */
  getSelectedRange(): CellRange | null;
  /**
   * 编程式设置或清空单元格框选范围。
   * @param range 目标范围（传 null 清空选区）
   */
  setSelectedRange(range: CellRange | null): void;
  /**
   * 将当前选中单元格区域复制为 Excel 兼容 TSV 文本并写入剪贴板。
   * @param options 可选单次覆盖 copyMode 或 includeHeaders
   */
  copySelection(options?: { copyMode?: ClipboardCopyMode; includeHeaders?: boolean }): Promise<string>;
  /** 动态更新剪贴板复制/粘贴配置 */
  setClipboardConfig(config: boolean | ClipboardConfig<Row>): void;
  /**
   * 切换或设置树形节点展开/收起状态。
   * @param rowKey 目标节点主键
   * @param expanded 可选显式展开状态，不传则取反
   */
  toggleTreeNode(rowKey: RowKey, expanded?: boolean): void;
  /** 一键展开全部树形节点 */
  expandAllTreeNodes(): void;
  /** 一键收起全部树形节点 */
  collapseAllTreeNodes(): void;
  /** 获取当前处于展开态的树形节点主键列表 */
  getExpandedTreeKeys(): RowKey[];
  /** 获取当前表格纵向与横向逻辑滚动偏移 */
  getScrollPosition(): { scrollTop: number; scrollLeft: number };
  /**
   * 编程式设置表格纵向或横向滚动偏移。
   * @param pos 目标滚动位置（缺省某轴则保持该轴当前位置）
   */
  setScrollPosition(pos: { scrollTop?: number; scrollLeft?: number }): void;
  /** 撤销最近一步单元格或批量修改 */
  undo(): boolean;
  /** 重做最近被撤销的修改 */
  redo(): boolean;
  /** 获取当前撤销栈与脏单元格状态快照 */
  getHistoryState(): HistorySnapshot;
  /** 清空撤销历史栈与脏单元格角标 */
  clearHistory(): void;
  /** 打开表内 Ctrl+F 查找面板（可选预填关键词） */
  openSearch(initialQuery?: string): void;
  /** 关闭表内查找面板并清理高亮 */
  closeSearch(): void;
  /** 按关键词搜索全表并返回命中结果 */
  find(query: string, opts?: { caseSensitive?: boolean; jumpToFirst?: boolean }): SearchResult;
  /** 跳转至下一条查找命中项 */
  findNext(): SearchResult;
  /** 跳转至上一条查找命中项 */
  findPrev(): SearchResult;
  /** 替换当前激活命中单元格的文本 */
  replaceActive(replacement: string): boolean;
  /** 批量替换当前全部命中单元格文本（支持单步 Ctrl+Z 整批撤销） */
  replaceAll(replacement: string): number;
  /** 触发指定可见单元格的高亮闪烁动画 */
  flashCells(targets: ReadonlyArray<{ rowKey: RowKey; colId: string }>): void;
  /** 动态开关鼠标悬停十字高亮 */
  setHighlightCrosshair(enabled: boolean): void;
  /** 读取当前底部状态栏统计快照 */
  getStatusBarSummary(): StatusBarSummary;
  /** 动态切换浅色 / 暗黑主题 */
  setTheme(theme: GridTheme): void;
  /** 获取当前表格主题 */
  getTheme(): GridTheme;
  /** 动态显示/隐藏内置加载遮罩 */
  setLoading(loading: boolean): void;
  /** 获取当前加载状态 */
  isLoading(): boolean;
  /** 动态切换布局密度预设 */
  setDensity(density: GridDensity): void;
  /** 动态更新可配置化 CSS 变量 Token（传 null 重置恢复默认变量） */
  setThemeTokens(tokens: GridThemeTokens | null): void;
  /** 动态更新容器高度模式 */
  setHeight(height: number | "auto" | undefined): void;
  /** 动态更新整页粘性表头配置（true / StickyHeaderConfig / false / undefined） */
  setStickyHeader(stickyHeader?: boolean | StickyHeaderConfig): void;
  /** 动态显示或隐藏表头 */
  setShowHeader(show: boolean): void;
  /** 动态更新表格级表头可编辑图标配置（true/"文案"/false/undefined） */
  setEditIcon(editIcon: boolean | string | undefined): void;
  /** 动态批量更新表格级全局列默认配置（align / resizable / sortable / minWidth / filter / editIcon） */
  setColumnDefaults(defaults: Partial<ColumnDefaults<Row>>): void;
  /** 动态开关列自动撑满容器宽度 */
  setFit(fit: boolean): void;
  /** 动态更新全局表体省略与提示模式（含多行行数） */
  setShowOverflow(mode: OverflowMode | undefined): void;
  /** 动态更新全局表头标题省略与提示模式 */
  setShowHeaderOverflow(mode: OverflowMode | undefined): void;
  /** 动态开关斑马纹 */
  setStripe(enabled: boolean): void;
  /** 动态切换边框展示模式 */
  setBorder(border: GridBorderMode): void;
  /** 动态合并更新国际化文案 */
  setLocale(locale: Partial<GridLocale>): void;
  /** 获取当前生效的排序条件快照 */
  getSorts(): SortItem[];
  /** 设置或清除指定列的筛选条件（传 null 清除该列筛选；传 `{ silent: true }` 时不派发 filter-change 且不重置页码） */
  setFilter(
    colId: string,
    value: ColumnFilterValue | null,
    options?: { silent?: boolean },
  ): void;
  /** 整体替换当前全部表头筛选条件（传 `{ silent: true }` 时不派发 filter-change 且不重置页码） */
  setFilters(filters: ColumnFilterMap, options?: { silent?: boolean }): void;
  /** 清除指定列或全部列的表头筛选条件（传 `{ silent: true }` 时不派发 filter-change 且不重置页码） */
  clearFilters(colId?: string, options?: { silent?: boolean }): void;
  /** 读取当前全部激活的表头筛选条件快照 */
  getFilters(): ColumnFilterMap;
  /** 获取当前分页状态快照 */
  getPagination(): PaginationState;
  /** 动态更新分页配置或页码/条数/总数（传 false 关闭分页，传 true 启用默认后端分页，传对象局部更新） */
  setPagination(patch: boolean | Partial<PaginationConfig>): void;
  /** 销毁表格实例并释放所有监听器、Observer、定时器与插件资源 */
  destroy(): void;
}

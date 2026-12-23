import {
  defineComponent,
  h,
  inject,
  onBeforeUnmount,
  onMounted,
  provide,
  ref,
  Teleport,
  toValue,
  watch,
  type InjectionKey,
  type PropType,
  type Slots,
  type VNodeChild,
} from "vue";
import {
  type CellTooltipConfig,
  type CellTooltipRenderParams,
  type ColumnDefaults,
  type ColumnDef,
  type ColumnFilterConfig,
  type ExpandConfig,
  type FullWidthRenderParams,
  type FullWidthRowConfig,
  type GridDensity,
  type GridEventMap,
  type GridInstance,
  type GridLocale,
  type GridOptions,
  type GridThemeTokens,
  type GroupConfig,
  type OverflowMode,
  type PaginationConfig,
  type RowKey,
  type StickyHeaderConfig,
} from "../core";
import { getValueByPath, isFunction, isObject, isRowKey, isString } from "../core/utils";
import { createGrid } from "../dom";
import { createVuePortalPool, VuePortalLayer, type VuePortalPool } from "./portal";
import { UTableApi } from "./tableApi";
import type {
  UTableFetchFn,
  UTableFetchParams,
  UTableProps,
  VueColumnDef,
  VueTooltipConfig,
  VueUtilityColumnOption,
} from "./types";

const UTABLE_CONTEXT_KEY: InjectionKey<UTableApi<Record<string, unknown>>> =
  Symbol("UTableContext");

const UTILITY_SHORTCUT_SPECS = [
  { key: "showDrag", type: "drag", defaultTitle: "" },
  { key: "showExpand", type: "expand", defaultTitle: "" },
  { key: "showCheckbox", type: "checkbox", defaultTitle: "" },
  { key: "showRadio", type: "radio", defaultTitle: "单选" },
  { key: "showSeq", type: "seq", defaultTitle: "#" },
] as const;

const COLUMN_DEFAULT_KEYS = [
  "editIcon",
  "align",
  "resizable",
  "sortable",
  "minWidth",
  "filter",
] as const;

/** 在子组件或自定义单元格组件中获取当前 UTable 的控制器实例 */
export function useTableContext<Row = Record<string, unknown>>(): UTableApi<Row> | undefined {
  return inject(UTABLE_CONTEXT_KEY, undefined) as UTableApi<Row> | undefined;
}

function pickSlotFn<TParams>(
  slots: Slots,
  explicitSlot: string | ((params: TParams) => VNodeChild) | undefined,
  fallbackNames: string[],
): ((params: TParams) => VNodeChild) | undefined {
  if (isFunction(explicitSlot)) {
    return explicitSlot;
  }
  if (isString(explicitSlot)) {
    const matched = slots[explicitSlot];
    if (matched) {
      return (params) => matched(params as unknown as Record<string, unknown>);
    }
    return undefined;
  }
  for (let i = 0; i < fallbackNames.length; i++) {
    const matched = slots[fallbackNames[i]!];
    if (matched) {
      return (params) => matched(params as unknown as Record<string, unknown>);
    }
  }
  return undefined;
}

function convertVueColumns<Row>(
  cols: readonly VueColumnDef<Row>[],
  portalPool: VuePortalPool,
  slots: Slots,
  tooltipPortalPool: VuePortalPool,
): ColumnDef<Row>[] {
  const result: ColumnDef<Row>[] = [];
  for (let i = 0; i < cols.length; i++) {
    const raw = cols[i]!;
    const { slots: colSlots, children, ...rest } = raw;
    const next: ColumnDef<Row> = { ...rest };

    const bodyKeys: string[] = [];
    if (raw.field) bodyKeys.push(raw.field);
    else if (raw.type) bodyKeys.push(raw.type);

    const cellFn = pickSlotFn(slots, colSlots?.default, bodyKeys);
    if (cellFn) {
      next.cellRenderer = portalPool.createAdapter(cellFn);
    }

    const hdrKeys: string[] = [];
    if (raw.field) hdrKeys.push(`${raw.field}_header`);
    else if (raw.type) hdrKeys.push(`${raw.type}_header`);

    const headerFn = pickSlotFn(slots, colSlots?.header, hdrKeys);
    if (headerFn) {
      next.headerRenderer = portalPool.createAdapter(headerFn);
    }

    const tipKeys: string[] = [];
    if (raw.field) tipKeys.push(`${raw.field}_tooltip`);
    else if (raw.type) tipKeys.push(`${raw.type}_tooltip`);

    const tooltipFn = pickSlotFn(slots, colSlots?.tooltip, tipKeys);
    if (tooltipFn) {
      next.tooltipRenderer = tooltipPortalPool.createAdapter(tooltipFn);
    }

    if (children && children.length > 0) {
      next.children = convertVueColumns(children, portalPool, slots, tooltipPortalPool);
    }
    result.push(next);
  }
  return result;
}

/**
 * 递归扫描列配置元信息，收集已声明的功能列类型与字段名并判断是否存在左固定列
 * @param cols 待扫描的 Vue 列配置列表
 * @param existingTypes 用于记录已存在的功能列 type 集合（防重复前置）
 * @param existingFields 用于记录已存在的列 field 集合（防重复追加操作列）
 * @returns 是否存在任意左固定列
 */
function scanColumnMeta<Row>(
  cols: readonly VueColumnDef<Row>[],
  existingTypes: Set<string>,
  existingFields: Set<string>,
): boolean {
  let hasLeftFixed = false;
  for (let i = 0; i < cols.length; i++) {
    const col = cols[i]!;
    if (col.fixed === "left") hasLeftFixed = true;
    if (col.type) existingTypes.add(col.type);
    if (col.field) existingFields.add(col.field);
    if (
      col.children &&
      col.children.length > 0 &&
      scanColumnMeta(col.children, existingTypes, existingFields)
    ) {
      hasLeftFixed = true;
    }
  }
  return hasLeftFixed;
}

/**
 * 合并前置快捷功能列（showDrag/showExpand/showCheckbox/showRadio/showSeq）与后置快捷操作列（showAction）
 * @param columns 业务传入的原始列配置列表
 * @param opts 合并后的 Vue 表格配置项
 * @returns 合并并去重后的最终列配置列表
 */
function mergeUtilityColumns(
  columns: VueColumnDef<Record<string, unknown>>[],
  opts: UTableProps<Record<string, unknown>>,
): VueColumnDef<Record<string, unknown>>[] {
  let hasAnyShortcut = Boolean(opts.showAction);
  if (!hasAnyShortcut) {
    for (let i = 0; i < UTILITY_SHORTCUT_SPECS.length; i++) {
      if (opts[UTILITY_SHORTCUT_SPECS[i]!.key]) {
        hasAnyShortcut = true;
        break;
      }
    }
  }
  if (!hasAnyShortcut) return columns;

  /** 已手写的功能列 type 集合，用于自动跳过重复前置 */
  const existingTypes = new Set<string>();
  /** 已手写的业务列 field 集合，用于自动跳过重复追加操作列 */
  const existingFields = new Set<string>();
  const hasLeftFixed = scanColumnMeta(columns, existingTypes, existingFields);
  /** 待前置的功能列列表 */
  const prepended: VueColumnDef<Record<string, unknown>>[] = [];

  for (let i = 0; i < UTILITY_SHORTCUT_SPECS.length; i++) {
    const spec = UTILITY_SHORTCUT_SPECS[i]!;
    const opt = opts[spec.key];
    if (!opt || existingTypes.has(spec.type)) continue;
    const overrides = isObject(opt)
      ? (opt as Omit<Partial<VueColumnDef<Record<string, unknown>>>, "type" | "children">)
      : undefined;
    const col: VueColumnDef<Record<string, unknown>> = overrides
      ? { title: spec.defaultTitle, ...overrides, type: spec.type }
      : { type: spec.type, title: spec.defaultTitle };
    if (hasLeftFixed && !(overrides && "fixed" in overrides)) {
      col.fixed = "left";
    }
    prepended.push(col);
  }

  /** 待追加到最右侧的快捷操作列 */
  let appendedAction: VueColumnDef<Record<string, unknown>> | null = null;
  const actionOpt = opts.showAction;
  if (actionOpt) {
    const overrides = isObject(actionOpt)
      ? (actionOpt as Omit<Partial<VueColumnDef<Record<string, unknown>>>, "type" | "children">)
      : undefined;
    const targetField = overrides?.field ?? "action";
    if (!existingFields.has(targetField)) {
      const actionCol: VueColumnDef<Record<string, unknown>> = {
        field: targetField,
        title: "操作",
        width: 140,
        align: "center",
        sortable: false,
        filter: false,
        editIcon: false,
        rangeSelection: false,
        ...overrides,
      };
      if (!(overrides && "fixed" in overrides)) {
        actionCol.fixed = "right";
      }
      appendedAction = actionCol;
    }
  }

  if (prepended.length === 0 && !appendedAction) return columns;
  return appendedAction ? [...prepended, ...columns, appendedAction] : [...prepended, ...columns];
}

function buildRowKeyGetter<Row>(
  opts: UTableProps<Row>,
): (row: Row, index: number) => RowKey {
  if (opts.getRowKey) return opts.getRowKey;
  if (opts.rowKey) {
    const keyPath = opts.rowKey;
    return (row, index) => {
      const val = getValueByPath(row, keyPath);
      if (isRowKey(val)) return val;
      return index;
    };
  }
  return (_row, index) => index;
}

function withHideBuiltinPagination(
  pg: boolean | PaginationConfig | undefined,
  hasCustomSlot: boolean,
): boolean | PaginationConfig | undefined {
  if (!pg || !hasCustomSlot) return pg;
  if (pg === true) return { hideBuiltin: true };
  return { ...pg, hideBuiltin: true };
}

function arePaginationValuesEqual(a: unknown, b: unknown): boolean {
  if (Object.is(a, b)) return true;
  if (Array.isArray(a) && Array.isArray(b)) {
    if (a.length !== b.length) return false;
    for (let i = 0; i < a.length; i++) {
      if (!Object.is(a[i], b[i])) return false;
    }
    return true;
  }
  if (isObject(a) && isObject(b)) {
    const aKeys = Object.keys(a);
    const bKeys = Object.keys(b);
    if (aKeys.length !== bKeys.length) return false;
    for (let i = 0; i < aKeys.length; i++) {
      const k = aKeys[i]!;
      if (!Object.prototype.hasOwnProperty.call(b, k)) return false;
      if (!Object.is((a as Record<string, unknown>)[k], (b as Record<string, unknown>)[k])) {
        return false;
      }
    }
    return true;
  }
  return false;
}

function clonePaginationProp(
  pg: boolean | PaginationConfig | undefined,
): boolean | PaginationConfig | undefined {
  if (!isObject(pg)) return pg;
  const cloned: PaginationConfig = { ...pg };
  if (pg.pageSizes) cloned.pageSizes = pg.pageSizes.slice();
  if (pg.layout) cloned.layout = pg.layout.slice();
  if (isObject(pg.sticky)) cloned.sticky = { ...pg.sticky };
  if (isObject(pg.resetPage)) cloned.resetPage = { ...pg.resetPage };
  return cloned;
}

function diffPaginationProp(
  prev: boolean | PaginationConfig | undefined,
  next: boolean | PaginationConfig | undefined,
): boolean | Partial<PaginationConfig> | null {
  if (next === undefined) return null;
  if (!isObject(prev) || !isObject(next)) {
    return Object.is(prev, next) ? null : next;
  }
  const patch: Record<string, unknown> = {};
  let hasDiff = false;
  const prevRec = prev as Record<string, unknown>;
  const nextRec = next as Record<string, unknown>;
  for (const key of Object.keys(nextRec)) {
    if (!arePaginationValuesEqual(prevRec[key], nextRec[key])) {
      patch[key] = nextRec[key];
      hasDiff = true;
    }
  }
  return hasDiff ? (patch as Partial<PaginationConfig>) : null;
}

/**
 * UTable Vue 3 组件：
 * - 既可配合 `const [Table, tableApi] = useTable(options)` 使用，也可直接作为 `<UTable />` 组件使用；
 * - 内部自动把列模板插槽 / 展开行 / 附属行桥接到高效渲染层，滚动复用槽位时不重复销毁组件。
 */
export const UTable = defineComponent({
  name: "UTable",
  props: {
    /** 由 useTable / UseTable 传入的控制器实例 */
    tableApi: {
      type: Object as PropType<UTableApi<Record<string, unknown>>>,
      default: undefined,
    },
    /** 表格数据源（支持数组、Ref 或 Getter） */
    data: {
      type: [Array, Object, Function] as PropType<UTableProps<Record<string, unknown>>["data"]>,
      default: undefined,
    },
    /** 列配置列表（支持数组、Ref 或 Getter） */
    columns: {
      type: [Array, Object, Function] as PropType<UTableProps<Record<string, unknown>>["columns"]>,
      default: undefined,
    },
    /** 快捷前置多选复选框列（true 或局部列配置；columns 已手写同 type 时自动去重） */
    showCheckbox: {
      type: [Boolean, Object] as PropType<VueUtilityColumnOption<Record<string, unknown>>>,
      default: undefined,
    },
    /** 快捷前置单选框列（true 或局部列配置；columns 已手写同 type 列时自动去重） */
    showRadio: {
      type: [Boolean, Object] as PropType<VueUtilityColumnOption<Record<string, unknown>>>,
      default: undefined,
    },
    /** 快捷前置序号列（true 或局部列配置如 seqStartIndex；columns 已手写同 type 列时自动去重） */
    showSeq: {
      type: [Boolean, Object] as PropType<VueUtilityColumnOption<Record<string, unknown>>>,
      default: undefined,
    },
    /** 快捷前置展开箭头列（true 或局部列配置；columns 已手写同 type 列时自动去重） */
    showExpand: {
      type: [Boolean, Object] as PropType<VueUtilityColumnOption<Record<string, unknown>>>,
      default: undefined,
    },
    /** 快捷前置行拖拽手柄列（true 或局部列配置；columns 已手写同 type 列时自动去重） */
    showDrag: {
      type: [Boolean, Object] as PropType<VueUtilityColumnOption<Record<string, unknown>>>,
      default: undefined,
    },
    /** 快捷后置操作列（true 或局部列配置，默认右固定、配合 #action 插槽使用；columns 已手写同 field/colId 列时自动去重） */
    showAction: {
      type: [Boolean, Object] as PropType<VueUtilityColumnOption<Record<string, unknown>>>,
      default: undefined,
    },
    /** 行主键字段名（支持点路径如 'meta.uid'） */
    rowKey: { type: String, default: undefined },
    /** 自定义行主键提取函数（优先级高于 rowKey） */
    getRowKey: {
      type: Function as PropType<UTableProps<Record<string, unknown>>["getRowKey"]>,
      default: undefined,
    },
    /** 容器高度（固定像素，或 "auto" 随内容撑开并启用外层视口虚拟滚动） */
    height: { type: [Number, String] as PropType<number | "auto">, default: undefined },
    /** 主题外观模式 */
    theme: { type: String as PropType<"light" | "dark">, default: undefined },
    /** 表格行高与内边距密度预设 */
    density: {
      type: String as PropType<GridDensity>,
      default: undefined,
    },
    /** 自定义 CSS 主题变量令牌覆盖 */
    themeTokens: {
      type: Object as PropType<GridThemeTokens>,
      default: undefined,
    },
    /** 是否开启斑马纹交替行背景 */
    stripe: { type: Boolean, default: undefined },
    /** 边框显示模式 */
    border: {
      type: String as PropType<"full" | "inner" | "outer" | "none">,
      default: undefined,
    },
    /** 鼠标悬停单元格时是否高亮十字行列引导线 */
    highlightCrosshair: { type: Boolean, default: undefined },
    /** 横向悬浮滚动条挂载位置（底部或紧贴表头上方） */
    scrollbarXPosition: { type: String as PropType<"bottom" | "top">, default: undefined },
    /** 多级数据分组与聚合配置 */
    grouping: {
      type: Object as PropType<GroupConfig<Record<string, unknown>>>,
      default: undefined,
    },
    /** 国际化文本覆写配置 */
    locale: {
      type: Object as PropType<Partial<GridLocale>>,
      default: undefined,
    },
    /** 是否显示内置加载遮罩状态 */
    loading: { type: Boolean, default: undefined },
    /** 全局单元格超出显示与多行省略控制（可传 true/false/'ellipsis'/'tooltip'/行数/配置对象） */
    showOverflow: {
      type: [Boolean, String, Number, Object] as PropType<OverflowMode>,
      default: undefined,
    },
    /** 全局表头标题超出显示与多行省略控制 */
    showHeaderOverflow: {
      type: [Boolean, String, Number, Object] as PropType<OverflowMode>,
      default: undefined,
    },
    /** 是否显示表头区域 */
    showHeader: { type: Boolean, default: undefined },
    /** 整表表头可编辑图标开关（true/"文案" 全部数据列显示，false 强制全部隐藏，不传则按各列 editIcon 配置） */
    editIcon: { type: [Boolean, String] as PropType<boolean | string>, default: undefined },
    /** 整表数据列默认水平对齐方式 */
    align: { type: String as PropType<"left" | "center" | "right">, default: undefined },
    /** 整表列默认是否允许拖拽调整列宽 */
    resizable: { type: Boolean, default: undefined },
    /** 整表数据列默认是否允许排序 */
    sortable: { type: Boolean, default: undefined },
    /** 整表数据列默认最小列宽（单位 px） */
    minWidth: { type: Number, default: undefined },
    /** 整表数据列默认列筛选配置 */
    filter: {
      type: [Boolean, Object] as PropType<boolean | ColumnFilterConfig<Record<string, unknown>>>,
      default: undefined,
    },
    /** 无固定列宽总和不足容器时是否自动按比例平分撑满剩余宽度 */
    fit: { type: Boolean, default: undefined },
    /** 全局 Tooltip 浮层开关或样式/延时配置 */
    tooltip: {
      type: [Boolean, Object] as PropType<boolean | VueTooltipConfig<Record<string, unknown>>>,
      default: undefined,
    },
    /** 浮层（Tooltip/筛选/菜单/校验气泡）自定义挂载容器 */
    popupContainer: {
      type: [Object, Function] as PropType<GridOptions<Record<string, unknown>>["popupContainer"]>,
      default: undefined,
    },
    /** 浮层基础层级 z-index 覆盖值 */
    popupZIndex: { type: Number, default: undefined },
    /** 校验失败后是否自动在首个报错单元格上弹出错误提示气泡 */
    showErrorTooltip: { type: Boolean, default: undefined },
    /** 顶部固定（置顶）行数据 */
    pinnedTopRows: {
      type: Array as PropType<Record<string, unknown>[]>,
      default: undefined,
    },
    /** 底部固定（置底）行数据 */
    pinnedBottomRows: {
      type: Array as PropType<Record<string, unknown>[]>,
      default: undefined,
    },
    /** 整页滚动粘性表头配置（true / StickyHeaderConfig / false） */
    stickyHeader: {
      type: [Boolean, Object] as PropType<boolean | StickyHeaderConfig>,
      default: undefined,
    },
    /** 分页配置（false 关闭；true 开启默认后端分页；对象自定义配置） */
    pagination: {
      type: [Boolean, Object] as PropType<boolean | PaginationConfig>,
      default: undefined,
    },
    /** 远程请求数据方法 */
    api: {
      type: Function as PropType<UTableFetchFn<Record<string, unknown>>>,
      default: undefined,
    },
    /** 配置 api 时是否挂载后立即请求（默认 true） */
    immediate: {
      type: Boolean,
      default: undefined,
    },
    /** 远程请求附加查询参数（变更时自动触发重置页码并重新请求） */
    searchInfo: {
      type: Object as PropType<Record<string, unknown>>,
      default: undefined,
    },
    /** 请求前置参数钩子 */
    beforeFetch: {
      type: Function as PropType<
        (params: UTableFetchParams) => UTableFetchParams | Promise<UTableFetchParams>
      >,
      default: undefined,
    },
    /** 请求结果后置转换钩子 */
    afterFetch: {
      type: Function as PropType<
        (result: unknown) => Record<string, unknown>[] | Promise<Record<string, unknown>[]>
      >,
      default: undefined,
    },
    /** 从接口返回对象中读取行数组的字段路径 */
    fetchField: {
      type: String,
      default: undefined,
    },
    /** 从接口返回对象中读取总条数的字段路径 */
    totalField: {
      type: String,
      default: undefined,
    },
    /** 是否将表头筛选交由服务端处理 */
    remoteFilter: {
      type: Boolean,
      default: undefined,
    },
    /** 是否将列排序交由服务端处理 */
    remoteSort: {
      type: Boolean,
      default: undefined,
    },
  },
  emits: [
    "row-click",
    "cell-click",
    "checkbox-change",
    "radio-change",
    "row-change",
    "sort-change",
    "filter-change",
    "scroll",
    "range-selection-change",
    "copy",
    "paste",
    "tree-expand-change",
    "expand-change",
    "validation-change",
    "column-reorder",
    "row-drag-end",
    "row-resize",
    "group-expand-change",
    "history-change",
    "search-change",
    "page-change",
    "destroy",
  ],
  setup(props, { attrs, emit, expose, slots }) {
    const hostEl = ref<HTMLDivElement | null>(null);
    const paginationSlotHost = ref<HTMLDivElement | null>(null);
    const portalPool = createVuePortalPool();
    const tooltipPortalPool = createVuePortalPool();
    const activeApi = props.tableApi ?? new UTableApi<Record<string, unknown>>();
    provide(UTABLE_CONTEXT_KEY, activeApi);

    let grid: GridInstance<Record<string, unknown>> | null = null;
    const eventCleanups: Array<() => void> = [];
    let lastPropPagination = clonePaginationProp(props.pagination);

    const getMergedOptions = (): UTableProps<Record<string, unknown>> => {
      const apiState = activeApi.state.value;
      const merged: UTableProps<Record<string, unknown>> = {
        ...apiState,
        ...(attrs as Partial<UTableProps<Record<string, unknown>>>),
      };
      if (props.data !== undefined) merged.data = props.data;
      if (props.columns !== undefined) merged.columns = props.columns;
      if (props.showCheckbox !== undefined) merged.showCheckbox = props.showCheckbox;
      if (props.showRadio !== undefined) merged.showRadio = props.showRadio;
      if (props.showSeq !== undefined) merged.showSeq = props.showSeq;
      if (props.showExpand !== undefined) merged.showExpand = props.showExpand;
      if (props.showDrag !== undefined) merged.showDrag = props.showDrag;
      if (props.showAction !== undefined) merged.showAction = props.showAction;
      if (props.rowKey !== undefined) merged.rowKey = props.rowKey;
      if (props.getRowKey !== undefined) merged.getRowKey = props.getRowKey;
      if (props.height !== undefined) merged.height = props.height;
      if (props.theme !== undefined) merged.theme = props.theme;
      if (props.density !== undefined) merged.density = props.density;
      if (props.themeTokens !== undefined) merged.themeTokens = props.themeTokens;
      if (props.stripe !== undefined) merged.stripe = props.stripe;
      if (props.border !== undefined) merged.border = props.border;
      if (props.highlightCrosshair !== undefined) merged.highlightCrosshair = props.highlightCrosshair;
      if (props.scrollbarXPosition !== undefined) merged.scrollbarXPosition = props.scrollbarXPosition;
      if (props.grouping !== undefined) merged.grouping = props.grouping;
      if (props.locale !== undefined) merged.locale = props.locale;
      if (props.loading !== undefined) merged.loading = props.loading;
      if (props.showOverflow !== undefined) merged.showOverflow = props.showOverflow;
      if (props.showHeaderOverflow !== undefined) merged.showHeaderOverflow = props.showHeaderOverflow;
      if (props.showHeader !== undefined) merged.showHeader = props.showHeader;
      if (props.editIcon !== undefined) merged.editIcon = props.editIcon;
      if (props.align !== undefined) merged.align = props.align;
      if (props.resizable !== undefined) merged.resizable = props.resizable;
      if (props.sortable !== undefined) merged.sortable = props.sortable;
      if (props.minWidth !== undefined) merged.minWidth = props.minWidth;
      if (props.filter !== undefined) merged.filter = props.filter;
      if (props.fit !== undefined) merged.fit = props.fit;
      if (props.tooltip !== undefined) merged.tooltip = props.tooltip;
      if (props.popupContainer !== undefined) merged.popupContainer = props.popupContainer;
      if (props.popupZIndex !== undefined) merged.popupZIndex = props.popupZIndex;
      if (props.showErrorTooltip !== undefined) merged.showErrorTooltip = props.showErrorTooltip;
      if (props.pinnedTopRows !== undefined) merged.pinnedTopRows = props.pinnedTopRows;
      if (props.pinnedBottomRows !== undefined) merged.pinnedBottomRows = props.pinnedBottomRows;
      if (props.stickyHeader !== undefined) merged.stickyHeader = props.stickyHeader;
      if (props.pagination !== undefined) merged.pagination = props.pagination;
      if (props.api !== undefined) merged.api = props.api;
      if (props.immediate !== undefined) merged.immediate = props.immediate;
      if (props.searchInfo !== undefined) merged.searchInfo = props.searchInfo;
      if (props.beforeFetch !== undefined) merged.beforeFetch = props.beforeFetch;
      if (props.afterFetch !== undefined) merged.afterFetch = props.afterFetch;
      if (props.fetchField !== undefined) merged.fetchField = props.fetchField;
      if (props.totalField !== undefined) merged.totalField = props.totalField;
      if (props.remoteFilter !== undefined) merged.remoteFilter = props.remoteFilter;
      if (props.remoteSort !== undefined) merged.remoteSort = props.remoteSort;
      return merged;
    };

    const getPropsRows = (opts: UTableProps<Record<string, unknown>>): Record<string, unknown>[] => {
      if (opts.data !== undefined) return toValue(opts.data);
      return [];
    };

    const bindForwardEvent = <K extends keyof GridEventMap<Record<string, unknown>>>(
      instance: GridInstance<Record<string, unknown>>,
      eventName: K,
      extra?: (payload: Parameters<GridEventMap<Record<string, unknown>>[K]>[0]) => void,
    ): void => {
      const handler = ((
        payload: Parameters<GridEventMap<Record<string, unknown>>[K]>[0],
      ): void => {
        extra?.(payload);
        emit(eventName, payload);
      }) as GridEventMap<Record<string, unknown>>[K];
      const off = instance.on(eventName, handler);
      eventCleanups.push(off);
    };

    const buildGridOptions = (
      opts: UTableProps<Record<string, unknown>>,
    ): GridOptions<Record<string, unknown>> => {
      const {
        rowKey: _rk,
        getRowKey: _gk,
        columns: rawCols,
        showCheckbox: _sc,
        showRadio: _sr,
        showSeq: _ss,
        showExpand: _se,
        showDrag: _sd,
        showAction: _sa,
        data: _d,
        api: _api,
        immediate: _imm,
        searchInfo: _si,
        beforeFetch: _bf,
        afterFetch: _af,
        fetchField: _ff,
        totalField: _tf,
        loading: _ld,
        tableApi: _ta,
        ...restOpts
      } = opts;

      const vueCols = rawCols ? toValue(rawCols) : [];
      const effectiveCols = mergeUtilityColumns(vueCols, opts);
      const columns = convertVueColumns(effectiveCols, portalPool, slots, tooltipPortalPool);

      const expandSlot = slots.expand ?? slots["expand-content"];
      let expandable = restOpts.expandable as ExpandConfig<Record<string, unknown>> | undefined;
      if (expandSlot) {
        const baseExpand: Partial<ExpandConfig<Record<string, unknown>>> = isObject(expandable)
          ? expandable
          : {};
        expandable = {
          ...baseExpand,
          renderer: portalPool.createAdapter<FullWidthRenderParams<Record<string, unknown>>>((p) =>
            expandSlot(p as unknown as Record<string, unknown>),
          ),
        };
      }

      const rowBeforeSlot = slots["row-before"];
      let getRowBefore = restOpts.getRowBefore as
        | GridOptions<Record<string, unknown>>["getRowBefore"]
        | undefined;
      if (rowBeforeSlot) {
        const beforeAdapter = portalPool.createAdapter<
          FullWidthRenderParams<Record<string, unknown>>
        >((p) => rowBeforeSlot(p as unknown as Record<string, unknown>));
        if (!getRowBefore) {
          getRowBefore = (): FullWidthRowConfig<Record<string, unknown>> => ({
            height: "auto",
            renderer: beforeAdapter,
          });
        } else {
          const userBefore = getRowBefore;
          getRowBefore = (row, index) => {
            const cfg = userBefore(row, index);
            if (!cfg) return null;
            return { ...cfg, renderer: beforeAdapter };
          };
        }
      }

      const rowAfterSlot = slots["row-after"];
      let getRowAfter = restOpts.getRowAfter as
        | GridOptions<Record<string, unknown>>["getRowAfter"]
        | undefined;
      if (rowAfterSlot) {
        const afterAdapter = portalPool.createAdapter<
          FullWidthRenderParams<Record<string, unknown>>
        >((p) => rowAfterSlot(p as unknown as Record<string, unknown>));
        if (!getRowAfter) {
          getRowAfter = (): FullWidthRowConfig<Record<string, unknown>> => ({
            height: "auto",
            renderer: afterAdapter,
          });
        } else {
          const userAfter = getRowAfter;
          getRowAfter = (row, index) => {
            const cfg = userAfter(row, index);
            if (!cfg) return null;
            return { ...cfg, renderer: afterAdapter };
          };
        }
      }

      const emptySlot = slots.empty;
      const emptyRenderer = emptySlot
        ? portalPool.createAdapter<{
            filtered: boolean;
            grid: GridInstance<Record<string, unknown>>;
          }>((p) => emptySlot(p as unknown as Record<string, unknown>))
        : undefined;

      const tooltipSlot = slots.tooltip;
      let tooltip = restOpts.tooltip as
        | boolean
        | CellTooltipConfig<Record<string, unknown>>
        | undefined;
      if (tooltipSlot && tooltip !== false) {
        const baseTooltip: CellTooltipConfig<Record<string, unknown>> = isObject(tooltip)
          ? tooltip
          : {};
        tooltip = {
          ...baseTooltip,
          renderer: tooltipPortalPool.createAdapter<CellTooltipRenderParams<Record<string, unknown>>>(
            (p) => tooltipSlot(p as unknown as Record<string, unknown>),
          ),
        };
      }

      return {
        ...restOpts,
        columns,
        data: getPropsRows(opts),
        getRowKey: buildRowKeyGetter(opts),
        loading: Boolean(opts.loading ?? activeApi.loading.value),
        expandable,
        emptyRenderer,
        tooltip,
        pagination: withHideBuiltinPagination(restOpts.pagination, Boolean(slots.pagination)),
        getRowBefore,
        getRowAfter,
      };
    };

    const applyVueColumns = (
      rawCols?: VueColumnDef<Record<string, unknown>>[],
    ): void => {
      if (!grid) return;
      const opts = getMergedOptions();
      if (rawCols === undefined && !opts.columns) return;
      const baseCols = rawCols ?? (opts.columns ? toValue(opts.columns) : []);
      const effectiveCols = mergeUtilityColumns(baseCols, opts);
      grid.setColumns(convertVueColumns(effectiveCols, portalPool, slots, tooltipPortalPool));
    };

    onMounted(() => {
      if (!hostEl.value) return;
      const merged = getMergedOptions();
      activeApi.setState(merged);
      const gridOpts = buildGridOptions(merged);
      const instance = createGrid(hostEl.value, gridOpts);
      grid = instance;
      if (slots.pagination) {
        paginationSlotHost.value = instance.getPaginationSlotHost?.() ?? null;
      }

      bindForwardEvent(instance, "row-click");
      bindForwardEvent(instance, "cell-click");
      bindForwardEvent(instance, "checkbox-change", () => activeApi.syncSelectionFromGrid());
      bindForwardEvent(instance, "radio-change", () => activeApi.syncSelectionFromGrid());
      bindForwardEvent(instance, "row-change");
      bindForwardEvent(instance, "sort-change", () => {
        activeApi.syncPaginationFromGrid();
        const curApi = props.api ?? activeApi.state.value.api;
        const curRemoteSort = props.remoteSort ?? activeApi.state.value.remoteSort;
        if (curApi && curRemoteSort) {
          void activeApi.reload(undefined, { resetPage: false });
        }
      });
      bindForwardEvent(instance, "filter-change", () => {
        activeApi.syncPaginationFromGrid();
        const curApi = props.api ?? activeApi.state.value.api;
        const curRemoteFilter = props.remoteFilter ?? activeApi.state.value.remoteFilter;
        if (curApi && curRemoteFilter) {
          void activeApi.reload(undefined, { resetPage: false });
        }
      });
      bindForwardEvent(instance, "page-change", (payload) => {
        activeApi.syncPaginationFromGrid();
        const curApi = props.api ?? activeApi.state.value.api;
        const pg = activeApi.getPagination();
        if (
          curApi &&
          pg.enabled &&
          pg.mode === "server" &&
          (payload.reason === "page" || payload.reason === "page-size")
        ) {
          void activeApi.reload(undefined, { resetPage: false });
        }
      });
      bindForwardEvent(instance, "scroll");
      bindForwardEvent(instance, "range-selection-change");
      bindForwardEvent(instance, "copy");
      bindForwardEvent(instance, "paste");
      bindForwardEvent(instance, "tree-expand-change");
      bindForwardEvent(instance, "expand-change");
      bindForwardEvent(instance, "validation-change");
      bindForwardEvent(instance, "column-reorder");
      bindForwardEvent(instance, "row-drag-end");
      bindForwardEvent(instance, "row-resize");
      bindForwardEvent(instance, "group-expand-change");
      bindForwardEvent(instance, "history-change");
      bindForwardEvent(instance, "search-change");
      bindForwardEvent(instance, "destroy");

      activeApi.mount(instance, {
        applyProps(patch) {
          if (!grid) return;
          const hasShortcutPatch =
            "showAction" in patch || UTILITY_SHORTCUT_SPECS.some((spec) => spec.key in patch);
          if (patch.columns !== undefined || hasShortcutPatch) {
            applyVueColumns(
              patch.columns !== undefined ? toValue(patch.columns) : undefined,
            );
          }
          if (patch.data !== undefined) {
            grid.setData(toValue(patch.data));
            activeApi.syncSelectionFromGrid();
          }
          if (patch.theme !== undefined) {
            grid.setTheme(patch.theme);
          }
          if (patch.density !== undefined) {
            grid.setDensity(patch.density);
          }
          if ("themeTokens" in patch) {
            grid.setThemeTokens(patch.themeTokens ?? null);
          }
          if (patch.loading !== undefined) {
            grid.setLoading(patch.loading);
          }
          if ("height" in patch) {
            grid.setHeight(patch.height);
          }
          if ("showOverflow" in patch) {
            grid.setShowOverflow(patch.showOverflow);
          }
          if ("showHeaderOverflow" in patch) {
            grid.setShowHeaderOverflow(patch.showHeaderOverflow);
          }
          if (patch.showHeader !== undefined) {
            grid.setShowHeader(patch.showHeader);
          }
          if (patch.showErrorTooltip !== undefined) {
            grid.setShowErrorTooltip(patch.showErrorTooltip);
          }
          const colDefaultsPatch: Partial<ColumnDefaults<Record<string, unknown>>> = {};
          let hasColDefaultsPatch = false;
          for (let i = 0; i < COLUMN_DEFAULT_KEYS.length; i++) {
            const key = COLUMN_DEFAULT_KEYS[i]!;
            if (key in patch) {
              (colDefaultsPatch as Record<string, unknown>)[key] = (
                patch as Record<string, unknown>
              )[key];
              hasColDefaultsPatch = true;
            }
          }
          if (hasColDefaultsPatch) {
            grid.setColumnDefaults(colDefaultsPatch);
          }
          if (patch.stripe !== undefined) {
            grid.setStripe(patch.stripe);
          }
          if (patch.border !== undefined) {
            grid.setBorder(patch.border);
          }
          if (patch.highlightCrosshair !== undefined) {
            grid.setHighlightCrosshair(patch.highlightCrosshair);
          }
          if (patch.scrollbarXPosition !== undefined) {
            grid.setScrollbarXPosition(patch.scrollbarXPosition);
          }
          if (patch.grouping !== undefined) {
            grid.setGrouping(patch.grouping);
          }
          if (patch.locale !== undefined) {
            grid.setLocale(patch.locale);
          }
          if (patch.pinnedTopRows !== undefined) {
            grid.setPinnedTopRows(patch.pinnedTopRows);
          }
          if (patch.pinnedBottomRows !== undefined) {
            grid.setPinnedBottomRows(patch.pinnedBottomRows);
          }
          if (patch.pagination !== undefined) {
            grid.setPagination(
              withHideBuiltinPagination(patch.pagination, Boolean(slots.pagination)) ?? false,
            );
            activeApi.syncPaginationFromGrid();
          }
          if ("stickyHeader" in patch) {
            grid.setStickyHeader(patch.stickyHeader);
          }
          if (patch.remoteFilter !== undefined || patch.remoteSort !== undefined) {
            (
              grid as {
                setRemoteMode?: (remote: { remoteFilter?: boolean; remoteSort?: boolean }) => void;
              }
            ).setRemoteMode?.({
              remoteFilter: patch.remoteFilter,
              remoteSort: patch.remoteSort,
            });
          }
        },
        setColumns(cols) {
          applyVueColumns(cols);
        },
        getFetchOptions() {
          const s = activeApi.state.value;
          return {
            api: props.api ?? s.api,
            searchInfo: props.searchInfo ?? s.searchInfo,
            beforeFetch: props.beforeFetch ?? s.beforeFetch,
            afterFetch: props.afterFetch ?? s.afterFetch,
            fetchField: props.fetchField ?? s.fetchField,
            totalField: props.totalField ?? s.totalField,
          };
        },
        syncLoading(internalLoading) {
          grid?.setLoading(Boolean(props.loading ?? internalLoading));
        },
      });

      if (merged.api && merged.immediate !== false) {
        void activeApi.reload();
      }
    });

    // 纯单向数据流：仅追踪数据数组引用或 getter 返回值（O(1)，无 deep 遍历），内部变更通过 tableApi / getRecordset 读取
    watch(
      () => {
        const d = props.data ?? activeApi.state.value.data;
        return d ? toValue(d) : undefined;
      },
      (nextRows) => {
        if (!grid || nextRows === undefined) return;
        grid.setData(nextRows);
        activeApi.syncSelectionFromGrid();
      },
    );

    watch(
      () => {
        const c = props.columns ?? activeApi.state.value.columns;
        return [
          c ? toValue(c) : undefined,
          props.showDrag,
          props.showExpand,
          props.showCheckbox,
          props.showRadio,
          props.showSeq,
          props.showAction,
        ] as const;
      },
      ([nextCols]) => {
        applyVueColumns(nextCols);
      },
    );

    // 收拢全部配置 props 为单个批量浅监听，父组件同时切换多个 prop 时在同一微任务内按需局部更新
    watch(
      () =>
        [
          props.theme,
          props.density,
          props.themeTokens,
          props.height,
          props.showHeader,
          props.showOverflow,
          props.showHeaderOverflow,
          props.stripe,
          props.border,
          props.highlightCrosshair,
          props.scrollbarXPosition,
          props.grouping,
          props.locale,
          props.pinnedTopRows,
          props.pinnedBottomRows,
          props.editIcon,
          props.align,
          props.resizable,
          props.sortable,
          props.minWidth,
          props.filter,
          props.showErrorTooltip,
          props.remoteFilter,
          props.remoteSort,
          props.loading,
          props.pagination,
          props.stickyHeader,
        ] as const,
      (next, prev) => {
        if (!grid) return;
        const [
          theme,
          density,
          themeTokens,
          height,
          showHeader,
          showOverflow,
          showHeaderOverflow,
          stripe,
          border,
          highlightCrosshair,
          scrollbarXPosition,
          grouping,
          locale,
          pinnedTopRows,
          pinnedBottomRows,
          editIcon,
          align,
          resizable,
          sortable,
          minWidth,
          filter,
          showErrorTooltip,
          remoteFilter,
          remoteSort,
          loading,
          pagination,
          stickyHeader,
        ] = next;
        if (theme !== prev[0] && theme) grid.setTheme(theme);
        if (density !== prev[1] && density) grid.setDensity(density);
        if (themeTokens !== prev[2]) grid.setThemeTokens(themeTokens ?? null);
        if (height !== prev[3]) grid.setHeight(height);
        if (showHeader !== prev[4] && showHeader !== undefined) grid.setShowHeader(showHeader);
        if (showOverflow !== prev[5]) grid.setShowOverflow(showOverflow);
        if (showHeaderOverflow !== prev[6]) grid.setShowHeaderOverflow(showHeaderOverflow);
        if (stripe !== prev[7] && stripe !== undefined) grid.setStripe(stripe);
        if (border !== prev[8] && border) grid.setBorder(border);
        if (highlightCrosshair !== prev[9] && highlightCrosshair !== undefined) {
          grid.setHighlightCrosshair(highlightCrosshair);
        }
        if (scrollbarXPosition !== prev[10] && scrollbarXPosition) {
          grid.setScrollbarXPosition(scrollbarXPosition);
        }
        if (grouping !== prev[11]) grid.setGrouping(grouping ?? null);
        if (locale !== prev[12] && locale) grid.setLocale(locale);
        if (pinnedTopRows !== prev[13] && pinnedTopRows !== undefined) {
          grid.setPinnedTopRows(pinnedTopRows);
        }
        if (pinnedBottomRows !== prev[14] && pinnedBottomRows !== undefined) {
          grid.setPinnedBottomRows(pinnedBottomRows);
        }
        const colDefaultsPatch: Partial<ColumnDefaults<Record<string, unknown>>> = {};
        let hasColDefaultsChange = false;
        if (editIcon !== prev[15]) {
          colDefaultsPatch.editIcon = editIcon;
          hasColDefaultsChange = true;
        }
        if (align !== prev[16]) {
          colDefaultsPatch.align = align;
          hasColDefaultsChange = true;
        }
        if (resizable !== prev[17]) {
          colDefaultsPatch.resizable = resizable;
          hasColDefaultsChange = true;
        }
        if (sortable !== prev[18]) {
          colDefaultsPatch.sortable = sortable;
          hasColDefaultsChange = true;
        }
        if (minWidth !== prev[19]) {
          colDefaultsPatch.minWidth = minWidth;
          hasColDefaultsChange = true;
        }
        if (filter !== prev[20]) {
          colDefaultsPatch.filter = filter;
          hasColDefaultsChange = true;
        }
        if (hasColDefaultsChange) {
          grid.setColumnDefaults(colDefaultsPatch);
        }
        if (showErrorTooltip !== prev[21] && showErrorTooltip !== undefined) {
          grid.setShowErrorTooltip(showErrorTooltip);
        }
        if (remoteFilter !== prev[22] || remoteSort !== prev[23]) {
          const remotePatch: { remoteFilter?: boolean; remoteSort?: boolean } = {};
          if (remoteFilter !== prev[22] && remoteFilter !== undefined) {
            remotePatch.remoteFilter = remoteFilter;
          }
          if (remoteSort !== prev[23] && remoteSort !== undefined) {
            remotePatch.remoteSort = remoteSort;
          }
          if (Object.keys(remotePatch).length > 0) {
            activeApi.setState(remotePatch);
            (
              grid as {
                setRemoteMode?: (remote: { remoteFilter?: boolean; remoteSort?: boolean }) => void;
              }
            ).setRemoteMode?.(remotePatch);
          }
        }
        if (loading !== prev[24]) {
          grid.setLoading(Boolean(loading ?? activeApi.loading.value));
        }
        if (pagination !== prev[25] && pagination !== undefined) {
          const diff = diffPaginationProp(lastPropPagination, pagination);
          lastPropPagination = clonePaginationProp(pagination);
          if (diff !== null) {
            if (typeof diff === "boolean") {
              activeApi.setState({ pagination: diff });
            } else {
              const prevStatePg = activeApi.state.value.pagination;
              activeApi.setState({
                pagination: {
                  ...(isObject(prevStatePg) ? prevStatePg : {}),
                  ...diff,
                },
              });
            }
            if (slots.pagination && !paginationSlotHost.value) {
              paginationSlotHost.value =
                (
                  grid as { getPaginationSlotHost?: () => HTMLDivElement }
                ).getPaginationSlotHost?.() ?? null;
            }
            grid.setPagination(
              withHideBuiltinPagination(diff, Boolean(slots.pagination)) ?? false,
            );
            activeApi.syncPaginationFromGrid();
          }
        }
        if (stickyHeader !== prev[26]) {
          grid.setStickyHeader(stickyHeader);
        }
      },
    );

    const setSlotPage = (nextPage: number): void => {
      if (!grid) return;
      const before = grid.getPagination();
      if (!before.enabled) return;
      const clamped = Math.max(1, Math.min(before.pageCount, Math.floor(nextPage)));
      if (clamped === before.currentPage) return;
      grid.setPagination({ currentPage: clamped });
      activeApi.syncPaginationFromGrid();
      const after = grid.getPagination();
      emit("page-change", {
        currentPage: after.currentPage,
        pageSize: after.pageSize,
        total: after.total,
        pageCount: after.pageCount,
        reason: "page",
      });
      if ((props.api ?? activeApi.state.value.api) && after.mode === "server") {
        void activeApi.reload(undefined, { resetPage: false });
      }
    };

    const setSlotPageSize = (nextSize: number): void => {
      if (!grid) return;
      const before = grid.getPagination();
      if (!before.enabled) return;
      const validSize = Math.max(1, Math.floor(nextSize));
      if (validSize === before.pageSize) return;
      const pgCfg = activeApi.state.value.pagination;
      const rp = isObject(pgCfg) ? pgCfg.resetPage : undefined;
      const resetOnSize =
        rp === false ? false : isObject(rp) ? rp.pageSize !== false : true;
      grid.setPagination(
        resetOnSize ? { pageSize: validSize, currentPage: 1 } : { pageSize: validSize },
      );
      activeApi.syncPaginationFromGrid();
      const after = grid.getPagination();
      emit("page-change", {
        currentPage: after.currentPage,
        pageSize: after.pageSize,
        total: after.total,
        pageCount: after.pageCount,
        reason: "page-size",
      });
      if ((props.api ?? activeApi.state.value.api) && after.mode === "server") {
        void activeApi.reload(undefined, { resetPage: false });
      }
    };

    onBeforeUnmount(() => {
      for (let i = 0; i < eventCleanups.length; i++) {
        eventCleanups[i]!();
      }
      eventCleanups.length = 0;
      paginationSlotHost.value = null;
      activeApi.unmount();
      grid?.destroy();
      grid = null;
      portalPool.clear();
      tooltipPortalPool.clear();
    });

    expose({
      tableApi: activeApi,
      getGrid: () => grid,
    });

    return () => {
      const mergedOpts = getMergedOptions();
      const fillHeight = mergedOpts.height === undefined;
      const themeVal = mergedOpts.theme ?? activeApi.state.value.theme ?? "light";
      return h(
        "div",
        {
          class: "ut-vue-wrapper",
          "data-theme": themeVal,
          style: fillHeight
            ? "position: relative; width: 100%; height: 100%;"
            : "position: relative; width: 100%;",
        },
        [
          h("div", {
            ref: hostEl,
            class: "ut-vue-host",
            style: fillHeight ? "width: 100%; height: 100%;" : "width: 100%;",
          }),
          h(VuePortalLayer, { pool: portalPool }),
          h(VuePortalLayer, { pool: tooltipPortalPool }),
          slots.pagination && paginationSlotHost.value && activeApi.pagination.value.enabled
            ? h(
                Teleport,
                { to: paginationSlotHost.value },
                slots.pagination({
                  ...activeApi.pagination.value,
                  setPage: setSlotPage,
                  setPageSize: setSlotPageSize,
                }),
              )
            : null,
        ],
      );
    };
  },
});

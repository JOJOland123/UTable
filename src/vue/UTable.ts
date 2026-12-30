import {
  computed,
  defineComponent,
  h,
  inject,
  onBeforeUnmount,
  onMounted,
  provide,
  ref,
  shallowRef,
  Teleport,
  toValue,
  watch,
  type InjectionKey,
  type PropType,
} from "vue";
import {
  type CellTooltipConfig,
  type CellTooltipRenderParams,
  type ColumnDefaults,
  type ColumnFilterConfig,
  type ExpandConfig,
  type FullWidthRenderParams,
  type FullWidthRowConfig,
  type GridBorderMode,
  type GridDensity,
  type GridEventMap,
  type GridInstance,
  type GridLocale,
  type GridOptions,
  type GridThemeTokens,
  type GroupConfig,
  type OverflowMode,
  type PaginationConfig,
  type StickyHeaderConfig,
} from "../core";
import { isObject } from "../core/utils";
import { createGrid } from "../dom";
import {
  arePaginationValuesEqual,
  buildRowKeyGetter,
  clonePaginationProp,
  COLUMN_DEFAULT_KEYS,
  convertVueColumns,
  mergeUtilityColumns,
  UTILITY_SHORTCUT_SPECS,
  withHideBuiltinPagination,
} from "./helpers";
import { createVuePortalPool, VuePortalLayer } from "./portal";
import { getTableApiInternal, UTableApi } from "./tableApi";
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

/** 在子组件或自定义单元格组件中获取当前 UTable 的控制器实例 */
export function useTableContext<Row = Record<string, unknown>>(): UTableApi<Row> | undefined {
  return inject(UTABLE_CONTEXT_KEY, undefined) as UTableApi<Row> | undefined;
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
      type: String as PropType<GridBorderMode>,
      default: undefined,
    },
    /** 鼠标悬停单元格时是否高亮十字行列引导线 */
    highlightCrosshair: { type: Boolean, default: undefined },
    /** 横向悬浮滚动条挂载位置（底部或紧贴表头上方） */
    scrollbarXPosition: { type: String as PropType<"bottom" | "top">, default: undefined },
    /** 是否常驻显示滚动条（默认 false，仅悬停或滚动期间显现；设为 true 时有溢出即常驻显示） */
    alwaysShowScrollbar: { type: Boolean, default: undefined },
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
    /** 远程请求附加查询参数（变更时同步更新下次 reload() 携带的参数，不自动发起请求） */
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
        (
          result: unknown,
          rows: Record<string, unknown>[],
        ) => Record<string, unknown>[] | void | Promise<Record<string, unknown>[] | void>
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
    "fetch-end",
    "destroy",
  ],
  setup(props, { attrs, emit, expose, slots }) {
    const hostEl = ref<HTMLDivElement | null>(null);
    const paginationSlotHost = ref<HTMLDivElement | null>(null);
    const portalPool = createVuePortalPool();
    const tooltipPortalPool = createVuePortalPool();
    const activeApi = props.tableApi ?? new UTableApi<Record<string, unknown>>();
    const apiInternal = getTableApiInternal(activeApi);
    provide(UTABLE_CONTEXT_KEY, activeApi);

    let grid: ReturnType<typeof createGrid<Record<string, unknown>>> | null = null;
    const eventCleanups: Array<() => void> = [];
    const apiDataSource = shallowRef<UTableProps<Record<string, unknown>>["data"]>();
    apiDataSource.value = activeApi.state.value.data;
    const apiColumnsSource = shallowRef<UTableProps<Record<string, unknown>>["columns"]>();
    apiColumnsSource.value = activeApi.state.value.columns;
    const activeDataChannel = ref<"prop" | "api">(props.data !== undefined ? "prop" : "api");
    const activeColumnsChannel = ref<"prop" | "api">(props.columns !== undefined ? "prop" : "api");
    const propDataValue = computed(() =>
      props.data !== undefined ? toValue(props.data) : undefined,
    );
    const propColumnsValue = computed(() =>
      props.columns !== undefined ? toValue(props.columns) : undefined,
    );
    const dataPushVersion = ref(0);
    const columnsPushVersion = ref(0);
    const effectiveData = computed(() =>
      activeDataChannel.value === "prop" && propDataValue.value !== undefined
        ? propDataValue.value
        : apiDataSource.value !== undefined
          ? toValue(apiDataSource.value)
          : undefined,
    );
    const effectiveColumns = computed(() =>
      activeColumnsChannel.value === "prop" && propColumnsValue.value !== undefined
        ? propColumnsValue.value
        : apiColumnsSource.value !== undefined
          ? toValue(apiColumnsSource.value)
          : undefined,
    );
    watch(
      propDataValue,
      (next) => {
        activeDataChannel.value = next !== undefined ? "prop" : "api";
      },
      { flush: "sync" },
    );
    watch(
      propColumnsValue,
      (next) => {
        activeColumnsChannel.value = next !== undefined ? "prop" : "api";
      },
      { flush: "sync" },
    );
    let lastAppliedData: Record<string, unknown>[] | undefined;
    let lastAppliedCols: VueColumnDef<Record<string, unknown>>[] | undefined;
    let lastPropPagination = clonePaginationProp(props.pagination);
    let latestHeight: number | "auto" | undefined;
    let latestStickyHeader: boolean | StickyHeaderConfig | undefined;
    const effectiveFillHeight = ref(false);

    /** 同步外层容器是否占满父高（与内核 getEffectiveHeight 策略一致，同时响应 prop 与 tableApi 命令式更新） */
    const updateFillHeight = (
      nextHeight: number | "auto" | undefined,
      nextSticky: boolean | StickyHeaderConfig | undefined,
    ): void => {
      latestHeight = nextHeight;
      latestStickyHeader = nextSticky;
      effectiveFillHeight.value = nextHeight === undefined && !nextSticky;
    };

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
      if (props.alwaysShowScrollbar !== undefined) merged.alwaysShowScrollbar = props.alwaysShowScrollbar;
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

    const initOpts = getMergedOptions();
    updateFillHeight(initOpts.height, initOpts.stickyHeader);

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
      initialRows?: Record<string, unknown>[],
      initialCols?: VueColumnDef<Record<string, unknown>>[],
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

      const vueCols = initialCols ?? (rawCols ? toValue(rawCols) : []);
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
          }>((p) =>
            emptySlot({
              ...p,
              loading: Boolean(props.loading ?? activeApi.loading.value),
              loaded: activeApi.loaded.value,
            } as unknown as Record<string, unknown>),
          )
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
        data: initialRows ?? getPropsRows(opts),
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

    const setGridRemoteMode = (remotePatch: {
      remoteFilter?: boolean;
      remoteSort?: boolean;
    }): void => {
      if (!grid) return;
      grid.setRemoteMode?.(remotePatch);
      apiInternal.refreshPagination();
    };

    const pushDataToGrid = (rows: Record<string, unknown>[]): void => {
      if (!grid) return;
      lastAppliedData = rows;
      grid.setData(rows);
    };

    const updateVueColumns = (
      rawCols?: VueColumnDef<Record<string, unknown>>[],
    ): void => {
      if (!grid) return;
      const baseCols = rawCols ?? effectiveColumns.value;
      if (baseCols === undefined) return;
      lastAppliedCols = baseCols;
      const effectiveCols = mergeUtilityColumns(baseCols, activeApi.state.value);
      grid.setColumns(convertVueColumns(effectiveCols, portalPool, slots, tooltipPortalPool));
    };

    onMounted(() => {
      if (!hostEl.value) return;
      const initialApiData = activeApi.state.value.data;
      const initialApiColumns = activeApi.state.value.columns;
      apiDataSource.value = initialApiData;
      apiColumnsSource.value = initialApiColumns;
      const merged = getMergedOptions();
      apiInternal.patchState({
        ...merged,
        data: initialApiData,
        columns: initialApiColumns,
      });
      const initialRows = effectiveData.value;
      const initialCols = effectiveColumns.value;
      const gridOpts = buildGridOptions(merged, initialRows, initialCols);
      const instance = createGrid(hostEl.value, gridOpts);
      grid = instance;
      lastAppliedData = initialRows;
      lastAppliedCols = initialCols;
      if (instance.onSelectionInvalidated) {
        eventCleanups.push(
          instance.onSelectionInvalidated((change) => {
            apiInternal.invalidateSelection(change);
          }),
        );
      }
      if (slots.pagination) {
        paginationSlotHost.value = instance.getPaginationSlotHost?.() ?? null;
      }

      bindForwardEvent(instance, "row-click");
      bindForwardEvent(instance, "cell-click");
      bindForwardEvent(instance, "checkbox-change");
      bindForwardEvent(instance, "radio-change");
      bindForwardEvent(instance, "row-change");
      bindForwardEvent(instance, "sort-change", () => {
        apiInternal.refreshPagination();
        const curApi = activeApi.state.value.api;
        const curRemoteSort = activeApi.state.value.remoteSort;
        if (curApi && curRemoteSort) {
          activeApi.reload(undefined, { resetPage: false });
        }
      });
      bindForwardEvent(instance, "filter-change", () => {
        apiInternal.refreshPagination();
        const curApi = activeApi.state.value.api;
        const curRemoteFilter = activeApi.state.value.remoteFilter;
        if (curApi && curRemoteFilter) {
          activeApi.reload(undefined, { resetPage: false });
        }
      });
      bindForwardEvent(instance, "page-change", (payload) => {
        apiInternal.refreshPagination();
        const curApi = activeApi.state.value.api;
        const pg = activeApi.getPagination();
        if (
          curApi &&
          pg.enabled &&
          pg.mode === "server" &&
          (payload.reason === "page" || payload.reason === "page-size")
        ) {
          activeApi.reload(undefined, { resetPage: false });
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
      bindForwardEvent(instance, "history-change", () => {
        apiInternal.invalidateSelection({ keys: false, rows: true });
      });
      bindForwardEvent(instance, "search-change");
      bindForwardEvent(instance, "destroy");

      apiInternal.mount(instance, {
        updateProps(patch) {
          if (!grid) return;
          const hasShortcutPatch =
            "showAction" in patch || UTILITY_SHORTCUT_SPECS.some((spec) => spec.key in patch);
          if (hasShortcutPatch) {
            updateVueColumns(undefined);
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
            updateFillHeight(patch.height, latestStickyHeader);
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
          if (patch.fit !== undefined) {
            grid.setFit?.(patch.fit);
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
          if (patch.alwaysShowScrollbar !== undefined) {
            grid.setAlwaysShowScrollbar(patch.alwaysShowScrollbar);
          }
          if ("grouping" in patch) {
            grid.setGrouping(patch.grouping ?? null);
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
            apiInternal.refreshPagination();
          }
          if ("stickyHeader" in patch) {
            grid.setStickyHeader(patch.stickyHeader);
            updateFillHeight(latestHeight, patch.stickyHeader);
          }
          const remotePatch: { remoteFilter?: boolean; remoteSort?: boolean } = {};
          if ("remoteFilter" in patch) {
            remotePatch.remoteFilter = Boolean(patch.remoteFilter);
          }
          if ("remoteSort" in patch) {
            remotePatch.remoteSort = Boolean(patch.remoteSort);
          }
          if (remotePatch.remoteFilter !== undefined || remotePatch.remoteSort !== undefined) {
            setGridRemoteMode(remotePatch);
          }
        },
        setColumns(cols) {
          apiColumnsSource.value = cols;
          if (cols !== undefined) {
            activeColumnsChannel.value = "api";
            const nextCols = effectiveColumns.value;
            if (nextCols !== undefined) {
              updateVueColumns(nextCols);
              columnsPushVersion.value += 1;
            }
          } else if (propColumnsValue.value !== undefined) {
            activeColumnsChannel.value = "prop";
            const nextCols = effectiveColumns.value;
            if (nextCols !== undefined) {
              updateVueColumns(nextCols);
              columnsPushVersion.value += 1;
            }
          }
        },
        getColumns() {
          return effectiveColumns.value ?? lastAppliedCols;
        },
        setData(data) {
          apiDataSource.value = data;
          if (data !== undefined) {
            activeDataChannel.value = "api";
            const nextRows = effectiveData.value;
            if (nextRows !== undefined) {
              pushDataToGrid(nextRows);
              dataPushVersion.value += 1;
            }
          } else if (propDataValue.value !== undefined) {
            activeDataChannel.value = "prop";
            const nextRows = effectiveData.value;
            if (nextRows !== undefined) {
              pushDataToGrid(nextRows);
              dataPushVersion.value += 1;
            }
          }
        },
        getFetchOptions() {
          const s = activeApi.state.value;
          return {
            api: s.api,
            searchInfo: s.searchInfo,
            beforeFetch: s.beforeFetch,
            afterFetch: s.afterFetch,
            fetchField: s.fetchField,
            totalField: s.totalField,
            selection: s.selection ?? (attrs.selection as typeof s.selection),
            remoteSort: s.remoteSort,
            remoteFilter: s.remoteFilter,
          };
        },
        setLoading(internalLoading) {
          grid?.setLoading(internalLoading);
        },
        onFetchEnd(payload) {
          emit("fetch-end", payload);
        },
      });

      if (merged.api && merged.immediate !== false) {
        activeApi.reload();
      }
    });

    // 统一监听有效数据源（模板 props.data 与 setData 最后写入生效；感知同步下发版本变化并按实际已下发引用去重）
    watch([effectiveData, dataPushVersion], ([nextRows]) => {
      if (!grid || nextRows === undefined || nextRows === lastAppliedData) return;
      lastAppliedData = nextRows;
      grid.setData(nextRows);
    });

    // 统一监听有效列源与快捷列开关（模板 props.columns 与 setColumns/setProps 最后写入生效；感知同步下发版本变化并去重）
    watch(
      [
        effectiveColumns,
        columnsPushVersion,
        () => props.showDrag,
        () => props.showExpand,
        () => props.showCheckbox,
        () => props.showRadio,
        () => props.showSeq,
        () => props.showAction,
      ],
      (
        [nextCols, , showDrag, showExpand, showCheckbox, showRadio, showSeq, showAction],
        [, , prevDrag, prevExpand, prevCheckbox, prevRadio, prevSeq, prevAction],
      ) => {
        const flagPatch: Partial<UTableProps<Record<string, unknown>>> = {};
        let flagsChanged = false;
        if (showDrag !== prevDrag) {
          flagPatch.showDrag = showDrag;
          flagsChanged = true;
        }
        if (showExpand !== prevExpand) {
          flagPatch.showExpand = showExpand;
          flagsChanged = true;
        }
        if (showCheckbox !== prevCheckbox) {
          flagPatch.showCheckbox = showCheckbox;
          flagsChanged = true;
        }
        if (showRadio !== prevRadio) {
          flagPatch.showRadio = showRadio;
          flagsChanged = true;
        }
        if (showSeq !== prevSeq) {
          flagPatch.showSeq = showSeq;
          flagsChanged = true;
        }
        if (showAction !== prevAction) {
          flagPatch.showAction = showAction;
          flagsChanged = true;
        }
        if (flagsChanged) {
          apiInternal.patchState(flagPatch);
        }
        if (!flagsChanged && nextCols === lastAppliedCols) return;
        updateVueColumns(nextCols);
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
          props.alwaysShowScrollbar,
          props.api,
          props.searchInfo,
          props.beforeFetch,
          props.afterFetch,
          props.fetchField,
          props.totalField,
          props.fit,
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
          alwaysShowScrollbar,
          api,
          searchInfo,
          beforeFetch,
          afterFetch,
          fetchField,
          totalField,
          fit,
        ] = next;
        const statePatch: Partial<UTableProps<Record<string, unknown>>> = {};
        let hasStatePatch = false;
        if (theme !== prev[0]) {
          statePatch.theme = theme;
          hasStatePatch = true;
          if (theme) grid.setTheme(theme);
        }
        if (density !== prev[1]) {
          statePatch.density = density;
          hasStatePatch = true;
          if (density) grid.setDensity(density);
        }
        if (themeTokens !== prev[2]) {
          statePatch.themeTokens = themeTokens;
          hasStatePatch = true;
          grid.setThemeTokens(themeTokens ?? null);
        }
        if (height !== prev[3]) {
          statePatch.height = height;
          hasStatePatch = true;
          grid.setHeight(height);
          updateFillHeight(height, latestStickyHeader);
        }
        if (showHeader !== prev[4]) {
          statePatch.showHeader = showHeader;
          hasStatePatch = true;
          if (showHeader !== undefined) grid.setShowHeader(showHeader);
        }
        if (showOverflow !== prev[5]) {
          statePatch.showOverflow = showOverflow;
          hasStatePatch = true;
          grid.setShowOverflow(showOverflow);
        }
        if (showHeaderOverflow !== prev[6]) {
          statePatch.showHeaderOverflow = showHeaderOverflow;
          hasStatePatch = true;
          grid.setShowHeaderOverflow(showHeaderOverflow);
        }
        if (stripe !== prev[7]) {
          statePatch.stripe = stripe;
          hasStatePatch = true;
          if (stripe !== undefined) grid.setStripe(stripe);
        }
        if (border !== prev[8]) {
          statePatch.border = border;
          hasStatePatch = true;
          if (border) grid.setBorder(border);
        }
        if (highlightCrosshair !== prev[9]) {
          statePatch.highlightCrosshair = highlightCrosshair;
          hasStatePatch = true;
          if (highlightCrosshair !== undefined) grid.setHighlightCrosshair(highlightCrosshair);
        }
        if (scrollbarXPosition !== prev[10]) {
          statePatch.scrollbarXPosition = scrollbarXPosition;
          hasStatePatch = true;
          if (scrollbarXPosition) grid.setScrollbarXPosition(scrollbarXPosition);
        }
        if (grouping !== prev[11]) {
          statePatch.grouping = grouping;
          hasStatePatch = true;
          grid.setGrouping(grouping ?? null);
        }
        if (locale !== prev[12]) {
          statePatch.locale = locale;
          hasStatePatch = true;
          if (locale) grid.setLocale(locale);
        }
        if (pinnedTopRows !== prev[13]) {
          statePatch.pinnedTopRows = pinnedTopRows;
          hasStatePatch = true;
          if (pinnedTopRows !== undefined) grid.setPinnedTopRows(pinnedTopRows);
        }
        if (pinnedBottomRows !== prev[14]) {
          statePatch.pinnedBottomRows = pinnedBottomRows;
          hasStatePatch = true;
          if (pinnedBottomRows !== undefined) grid.setPinnedBottomRows(pinnedBottomRows);
        }
        const colDefaultsPatch: Partial<ColumnDefaults<Record<string, unknown>>> = {};
        let hasColDefaultsChange = false;
        if (editIcon !== prev[15]) {
          statePatch.editIcon = editIcon;
          hasStatePatch = true;
          colDefaultsPatch.editIcon = editIcon;
          hasColDefaultsChange = true;
        }
        if (align !== prev[16]) {
          statePatch.align = align;
          hasStatePatch = true;
          colDefaultsPatch.align = align;
          hasColDefaultsChange = true;
        }
        if (resizable !== prev[17]) {
          statePatch.resizable = resizable;
          hasStatePatch = true;
          colDefaultsPatch.resizable = resizable;
          hasColDefaultsChange = true;
        }
        if (sortable !== prev[18]) {
          statePatch.sortable = sortable;
          hasStatePatch = true;
          colDefaultsPatch.sortable = sortable;
          hasColDefaultsChange = true;
        }
        if (minWidth !== prev[19]) {
          statePatch.minWidth = minWidth;
          hasStatePatch = true;
          colDefaultsPatch.minWidth = minWidth;
          hasColDefaultsChange = true;
        }
        if (filter !== prev[20]) {
          statePatch.filter = filter;
          hasStatePatch = true;
          colDefaultsPatch.filter = filter;
          hasColDefaultsChange = true;
        }
        if (hasColDefaultsChange) {
          grid.setColumnDefaults(colDefaultsPatch);
        }
        if (showErrorTooltip !== prev[21]) {
          statePatch.showErrorTooltip = showErrorTooltip;
          hasStatePatch = true;
          if (showErrorTooltip !== undefined) grid.setShowErrorTooltip(showErrorTooltip);
        }
        if (remoteFilter !== prev[22] || remoteSort !== prev[23]) {
          const gridPatch: { remoteFilter?: boolean; remoteSort?: boolean } = {};
          if (remoteFilter !== prev[22]) {
            statePatch.remoteFilter = remoteFilter;
            hasStatePatch = true;
            gridPatch.remoteFilter = Boolean(remoteFilter);
          }
          if (remoteSort !== prev[23]) {
            statePatch.remoteSort = remoteSort;
            hasStatePatch = true;
            gridPatch.remoteSort = Boolean(remoteSort);
          }
          setGridRemoteMode(gridPatch);
        }
        if (loading !== prev[24]) {
          statePatch.loading = loading;
          hasStatePatch = true;
          if (loading !== undefined) {
            activeApi.loading.value = loading;
            grid.setLoading(loading);
          } else {
            grid.setLoading(activeApi.loading.value);
          }
        }
        if (pagination !== prev[25] && pagination !== undefined) {
          const diff = diffPaginationProp(lastPropPagination, pagination);
          lastPropPagination = clonePaginationProp(pagination);
          if (diff !== null) {
            if (typeof diff === "boolean") {
              apiInternal.patchState({ pagination: diff });
            } else {
              const prevStatePg = activeApi.state.value.pagination;
              apiInternal.patchState({
                pagination: {
                  ...(isObject(prevStatePg) ? prevStatePg : {}),
                  ...diff,
                },
              });
            }
            if (slots.pagination && !paginationSlotHost.value) {
              paginationSlotHost.value = grid.getPaginationSlotHost?.() ?? null;
            }
            grid.setPagination(
              withHideBuiltinPagination(diff, Boolean(slots.pagination)) ?? false,
            );
            apiInternal.refreshPagination();
          }
        }
        if (stickyHeader !== prev[26]) {
          statePatch.stickyHeader = stickyHeader;
          hasStatePatch = true;
          grid.setStickyHeader(stickyHeader);
          updateFillHeight(latestHeight, stickyHeader);
        }
        if (alwaysShowScrollbar !== prev[27]) {
          statePatch.alwaysShowScrollbar = alwaysShowScrollbar;
          hasStatePatch = true;
          if (alwaysShowScrollbar !== undefined) grid.setAlwaysShowScrollbar(alwaysShowScrollbar);
        }
        if (api !== prev[28]) {
          statePatch.api = api;
          hasStatePatch = true;
        }
        if (searchInfo !== prev[29]) {
          statePatch.searchInfo = searchInfo;
          hasStatePatch = true;
        }
        if (beforeFetch !== prev[30]) {
          statePatch.beforeFetch = beforeFetch;
          hasStatePatch = true;
        }
        if (afterFetch !== prev[31]) {
          statePatch.afterFetch = afterFetch;
          hasStatePatch = true;
        }
        if (fetchField !== prev[32]) {
          statePatch.fetchField = fetchField;
          hasStatePatch = true;
        }
        if (totalField !== prev[33]) {
          statePatch.totalField = totalField;
          hasStatePatch = true;
        }
        if (fit !== prev[34]) {
          statePatch.fit = fit;
          hasStatePatch = true;
          if (fit !== undefined) grid.setFit?.(fit);
        }
        if (hasStatePatch) {
          apiInternal.patchState(statePatch);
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
      apiInternal.refreshPagination();
      const after = grid.getPagination();
      emit("page-change", {
        currentPage: after.currentPage,
        pageSize: after.pageSize,
        total: after.total,
        pageCount: after.pageCount,
        reason: "page",
      });
      if (activeApi.state.value.api && after.mode === "server") {
        activeApi.reload(undefined, { resetPage: false });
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
      apiInternal.refreshPagination();
      const after = grid.getPagination();
      emit("page-change", {
        currentPage: after.currentPage,
        pageSize: after.pageSize,
        total: after.total,
        pageCount: after.pageCount,
        reason: "page-size",
      });
      if (activeApi.state.value.api && after.mode === "server") {
        activeApi.reload(undefined, { resetPage: false });
      }
    };

    onBeforeUnmount(() => {
      const currentGrid = grid;
      paginationSlotHost.value = null;
      currentGrid?.destroy();
      for (let i = 0; i < eventCleanups.length; i++) {
        eventCleanups[i]!();
      }
      eventCleanups.length = 0;
      apiInternal.unmount(currentGrid ?? undefined);
      grid = null;
      portalPool.clear();
      tooltipPortalPool.clear();
    });

    expose({
      tableApi: activeApi,
      getGrid: () => grid,
    });

    return () => {
      const fillHeight = effectiveFillHeight.value;
      const themeVal = activeApi.state.value.theme ?? props.theme ?? "light";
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

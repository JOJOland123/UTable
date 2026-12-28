import {
  isArray,
  mergeLocale,
  type ClipboardConfig,
  type ColumnFilterOption,
  type ColumnModel,
  type FilterModel,
  type GridBorderMode,
  type GridDensity,
  type GridEventMap,
  type GridInstance,
  type GridLocale,
  type GridOptions,
  type GridTheme,
  type GroupModel,
  type LayoutColumn,
  type OverflowMode,
  type RowKey,
  type SelectionModel,
  type SortItem,
  type StickyHeaderConfig,
  type TreeModel,
  type VirtualEngine,
} from "../core";
import type { FrameScheduler } from "./FrameScheduler";
import type { GridDomScaffold } from "./GridDomScaffold";
import type { PopupLayerOptions } from "./popupLayer";
import type { RenderEntry } from "./RowPool";
import type { AutoViewportWindow } from "./ScrollController";
import { getEffectiveHeight, normalizeClipboardConfig } from "./gridHelpers";

export type GridEventHandler<Row> = GridEventMap<Row>[keyof GridEventMap<Row>];

/**
 * 表格内部共享运行时上下文（平铺字段结构，利于 V8 Hidden Class 内联缓存，替代巨型闭包裸 let 变量）。
 * 各子协调器通过 GridContext 读写共享状态与核心模型，严禁子协调器彼此直接形成网状依赖。
 */
export class GridContext<Row> {
  readonly gridId: string;
  readonly options: GridOptions<Row>;
  readonly getRowKey: (row: Row, index: number) => RowKey;
  readonly columnModel: ColumnModel<Row>;
  readonly virtualEngine: VirtualEngine<Row>;
  readonly selectionModel: SelectionModel<Row>;
  readonly treeModel: TreeModel<Row>;
  readonly groupModel: GroupModel<Row>;
  readonly filterModel: FilterModel<Row>;
  readonly scheduler: FrameScheduler;
  readonly dom: GridDomScaffold;

  /** 对外公开的稳定实例句柄（组装阶段 Object.assign 填充方法，彻底消除 100 行手工转发代理） */
  readonly grid: GridInstance<Row>;

  // 事件订阅表
  readonly listeners = new Map<keyof GridEventMap<Row>, Set<GridEventHandler<Row>>>();

  // 数据与渲染条目状态
  sourceRows: Row[];
  displayRows: Row[];
  renderedRows: Row[];
  remoteFilterEnabled: boolean;
  remoteSortEnabled: boolean;
  lastTreeAllNodes: Row[] = [];
  renderEntries: RenderEntry<Row>[] | null = null;
  readonly rowIndexMap = new Map<RowKey, number>();
  readonly expandedRowKeys: Set<RowKey>;
  pinnedTopRows: Row[];
  pinnedBottomRows: Row[];
  sorts: SortItem[] = [];

  // 外观与交互配置态
  currentRowKey: RowKey | null = null;
  currentTheme: GridTheme;
  currentDensity: GridDensity;
  currentLocale: GridLocale;
  explicitHeight: number | "auto" | undefined;
  currentHeight: number | "auto" | undefined;
  currentStickyHeader: boolean | StickyHeaderConfig | undefined;
  currentShowOverflow: OverflowMode | undefined;
  currentShowHeaderOverflow: OverflowMode | undefined;
  showHeaderEnabled: boolean;
  showErrorTooltipEnabled: boolean;
  loadingEnabled: boolean;
  stripeEnabled: boolean;
  borderMode: GridBorderMode;
  readonly appliedThemeTokenKeys: Set<string>;
  isMaximized = false;
  destroyed = false;

  // 缓存的容器几何尺寸（仅在初始化和 ResizeObserver 中更新，滚动热路径零 DOM 读取）
  viewportWidth = 0;
  viewportTopOffset = 0;
  viewportHeight = 0;
  headerHeight = 42;
  pinnedTopHeight = 0;
  pinnedBottomHeight = 0;
  stickyGroupBarHeight = 0;
  cachedBodyHeight = 0;
  lastAnchorRowIndex = 0;
  scrollbarXPosition: "bottom" | "top";
  alwaysShowScrollbar: boolean;
  activeStickyGroupKey: RowKey | null = null;
  lastStickyGroupKey: RowKey | null = null;

  // 渲染版本与脏状态短路标记
  layoutVersion = 1;
  dataVersion = 1;
  sortVersion = 1;
  filterVersion = 1;
  selectionVersion = 1;
  pinnedVersion = 1;
  renderPending = false;
  forceRender = true;
  lastStartRow = -1;
  lastEndRow = -2;
  lastStartCol = -1;
  lastEndCol = -2;
  lastLayoutVersion = -1;
  lastDataVersion = -1;
  lastSortVersion = -1;
  lastFilterVersion = -1;
  lastSelectionVersion = -1;
  lastRangeVersion = -1;
  lastPinnedVersion = -1;
  lastScrolledLeft = false;
  lastScrolledRight = false;
  lastCanvasWidth = "";
  lastAutoBodyHeightPx = "";
  lastAutoBodyHeight = 0;
  pendingAutoScrollDelta = 0;
  lastAriaRowCount = "";
  lastAriaColCount = "";
  virtualScrollTop = 0;
  currentScrollLeft = 0;
  lastRenderedScrollTop = -1;
  lastRenderedScrollLeft = -1;
  externalAutoWindow: AutoViewportWindow | null = null;
  pendingClearHeaderMinHeight = false;
  lastAutoWindowTop = -1;
  measurePending = false;
  isFastDragging = false;
  externalFastScrollClassActive = false;
  scrollIdleTimer: number | null = null;
  suppressAnchorCompensationUntil = 0;

  // 行高与辅助缓存
  readonly manualRowHeightKeys = new Set<RowKey>();
  readonly measuredHeightByKey = new Map<RowKey, number>();
  readonly visibleColIndexMap = new Map<string, number>();
  visibleColMapVersion = -1;
  readonly distinctOptionsCache = new Map<string, ColumnFilterOption[]>();
  distinctOptionsCacheVersion = -1;

  // 选区/剪贴板/状态栏/十字准星与空态标志
  readonly rangeEnabled: boolean;
  clipboardCfg: ClipboardConfig<Row>;
  crosshairEnabled: boolean;
  activeCrosshairColId: string | null = null;
  emptyMounted = false;
  emptyLastKey = "";

  // 事务通知延迟标志
  pendingSelectionNotifyAfterTx = false;
  pendingRadioNotifyAfterTx = false;
  pendingValidationNotifyAfterTx = false;

  constructor(params: {
    gridId: string;
    options: GridOptions<Row>;
    getRowKey: (row: Row, index: number) => RowKey;
    columnModel: ColumnModel<Row>;
    virtualEngine: VirtualEngine<Row>;
    selectionModel: SelectionModel<Row>;
    treeModel: TreeModel<Row>;
    groupModel: GroupModel<Row>;
    filterModel: FilterModel<Row>;
    scheduler: FrameScheduler;
    dom: GridDomScaffold;
    grid: GridInstance<Row>;
    appliedThemeTokenKeys: Set<string>;
  }) {
    this.gridId = params.gridId;
    this.options = params.options;
    this.getRowKey = params.getRowKey;
    this.columnModel = params.columnModel;
    this.virtualEngine = params.virtualEngine;
    this.selectionModel = params.selectionModel;
    this.treeModel = params.treeModel;
    this.groupModel = params.groupModel;
    this.filterModel = params.filterModel;
    this.scheduler = params.scheduler;
    this.dom = params.dom;
    this.grid = params.grid;
    this.appliedThemeTokenKeys = params.appliedThemeTokenKeys;

    const opts = params.options;
    this.sourceRows = [...(opts.data ?? [])];
    this.displayRows = [...this.sourceRows];
    this.renderedRows = this.displayRows;
    this.remoteFilterEnabled = Boolean(opts.remoteFilter);
    this.remoteSortEnabled = Boolean(opts.remoteSort);
    this.expandedRowKeys = new Set<RowKey>(opts.expandable?.defaultExpandedRowKeys ?? []);
    this.pinnedTopRows = [...(opts.pinnedTopRows ?? [])];
    this.pinnedBottomRows = [...(opts.pinnedBottomRows ?? [])];

    this.currentTheme = opts.theme ?? "light";
    this.currentDensity = opts.density ?? "default";
    this.currentLocale = mergeLocale(opts.locale);
    this.explicitHeight = opts.height;
    this.currentHeight = getEffectiveHeight(opts.height, opts.stickyHeader);
    this.currentStickyHeader = opts.stickyHeader;
    this.currentShowOverflow = opts.showOverflow;
    this.currentShowHeaderOverflow = opts.showHeaderOverflow;
    this.showHeaderEnabled = opts.showHeader !== false;
    this.showErrorTooltipEnabled = Boolean(opts.showErrorTooltip);
    this.loadingEnabled = Boolean(opts.loading);
    this.stripeEnabled = Boolean(opts.stripe);
    this.borderMode = opts.border ?? "full";
    this.scrollbarXPosition = opts.scrollbarXPosition ?? "bottom";
    this.alwaysShowScrollbar = Boolean(opts.alwaysShowScrollbar);
    this.rangeEnabled = Boolean(opts.rangeSelection);
    this.clipboardCfg = normalizeClipboardConfig(opts.clipboard);
    this.crosshairEnabled = Boolean(opts.highlightCrosshair);
  }

  /** 订阅表格事件并返回取消函数 */
  readonly subscribe = <K extends keyof GridEventMap<Row>>(
    event: K,
    handler: GridEventMap<Row>[K],
  ): (() => void) => {
    if (this.destroyed) return () => {};
    let set = this.listeners.get(event);
    if (!set) {
      set = new Set<GridEventHandler<Row>>();
      this.listeners.set(event, set);
    }
    const fn = handler as GridEventHandler<Row>;
    set.add(fn);
    return () => {
      set?.delete(fn);
    };
  };

  /** 派发表格事件 */
  readonly emit = <K extends keyof GridEventMap<Row>>(
    event: K,
    ...args: Parameters<GridEventMap<Row>[K]>
  ): void => {
    const set = this.listeners.get(event);
    if (!set || set.size === 0) return;
    for (const handler of set) {
      (handler as (...a: Parameters<GridEventMap<Row>[K]>) => void)(...args);
    }
  };

  /** 获取当前浮层挂载与层级配置 */
  readonly getPopupLayerOptions = (): PopupLayerOptions => ({
    popupContainer: this.options.popupContainer,
    popupZIndex: this.options.popupZIndex,
  });

  /** 当前是否处于外层滚动的 auto 高度模式（全屏最大化期间强制为固定视口滚动） */
  readonly isAutoHeightMode = (): boolean => !this.isMaximized && this.currentHeight === "auto";

  /** 当前表体可视高度 */
  readonly getBodyViewportHeight = (): number => {
    if (this.isAutoHeightMode()) {
      return Math.max(1, Math.round(this.virtualEngine.getVirtualHeight()));
    }
    return this.cachedBodyHeight > 0
      ? this.cachedBodyHeight
      : Math.max(
          100,
          this.viewportHeight -
            this.headerHeight -
            this.pinnedTopHeight -
            this.pinnedBottomHeight -
            this.stickyGroupBarHeight,
        );
  };

  /** 当前内部纵向最大可滚动偏移 */
  readonly getMaxScrollTop = (): number =>
    this.isAutoHeightMode()
      ? 0
      : Math.max(0, this.virtualEngine.getVirtualHeight() - this.getBodyViewportHeight());

  /** 当前虚拟渲染队列总行数 */
  readonly getRenderCount = (): number =>
    this.renderEntries ? this.renderEntries.length : this.renderedRows.length;

  /** 按渲染下标获取对应数据行信息（分组头/展开行返回 null） */
  readonly getDataAtRenderIndex = (
    renderIndex: number,
  ): { row: Row; rowKey: RowKey; dataIndex: number } | null => {
    if (renderIndex < 0) return null;
    if (this.renderEntries) {
      const entry = this.renderEntries[renderIndex];
      if (!entry || entry.kind !== "data") return null;
      return { row: entry.row, rowKey: entry.rowKey, dataIndex: entry.dataIndex };
    }
    const row = this.renderedRows[renderIndex];
    if (!row) return null;
    return {
      row,
      rowKey: this.getRowKey(row, renderIndex),
      dataIndex: renderIndex,
    };
  };

  /** 从事件目标元素反查所属渲染行下标 */
  readonly getRenderIndexFromTarget = (target: Element): number | null => {
    const rowEl = target.closest<HTMLElement>(".ut-row[data-row-index]");
    const raw = rowEl
      ? rowEl.dataset.rowIndex
      : target.closest<HTMLElement>(".ut-span-cell[data-row-index]")?.dataset.rowIndex;
    if (raw === undefined) return null;
    const idx = Number(raw);
    return Number.isNaN(idx) ? null : idx;
  };

  /** 解析 Tooltip 锚点所属行上下文（兼容普通行、合并单元格、置顶/置底行） */
  readonly getTooltipRowContext = (
    anchor: HTMLElement,
  ): { row: Row; rowKey: RowKey; rowIndex: number } | null => {
    if (anchor.classList.contains("ut-span-cell") && anchor.dataset.rowIndex !== undefined) {
      const idx = Number(anchor.dataset.rowIndex);
      const entry = this.getDataAtRenderIndex(idx);
      return entry ? { row: entry.row, rowKey: entry.rowKey, rowIndex: entry.dataIndex } : null;
    }
    const rowEl = anchor.closest<HTMLElement>(".ut-row");
    if (!rowEl) return null;
    if (rowEl.dataset.rowIndex !== undefined) {
      const idx = Number(rowEl.dataset.rowIndex);
      const entry = this.getDataAtRenderIndex(idx);
      return entry ? { row: entry.row, rowKey: entry.rowKey, rowIndex: entry.dataIndex } : null;
    }
    if (this.dom.pinnedTopEl.contains(rowEl)) {
      const idx = Array.prototype.indexOf.call(this.dom.pinnedTopEl.children, rowEl);
      const pRow = this.pinnedTopRows[idx];
      return pRow ? { row: pRow, rowKey: this.getRowKey(pRow, idx), rowIndex: -1 - idx } : null;
    }
    if (this.dom.pinnedBottomEl.contains(rowEl)) {
      const idx = Array.prototype.indexOf.call(this.dom.pinnedBottomEl.children, rowEl);
      const pRow = this.pinnedBottomRows[idx];
      return pRow ? { row: pRow, rowKey: this.getRowKey(pRow, idx), rowIndex: -1 - idx } : null;
    }
    return null;
  };

  /** 判断指定数据行是否允许展开 */
  readonly isRowExpandable = (row: Row, dataIndex: number): boolean => {
    if (!this.options.expandable) return false;
    return this.options.expandable.rowExpandable
      ? this.options.expandable.rowExpandable(row, dataIndex)
      : true;
  };

  /** 查找指定分组主键在 renderEntries 中的渲染下标 */
  readonly findGroupRenderIndex = (targetGroupKey: RowKey): number | undefined => {
    const entries = this.renderEntries;
    if (!entries) return undefined;
    for (let i = 0; i < entries.length; i++) {
      const entry = entries[i]!;
      if (entry.kind === "group" && entry.item.groupKey === targetGroupKey) {
        return i;
      }
    }
    return undefined;
  };

  /** 确保可见列下标映射表与当前 layoutVersion 同步 */
  readonly ensureVisibleColMap = (): void => {
    if (this.visibleColMapVersion === this.layoutVersion) return;
    this.visibleColMapVersion = this.layoutVersion;
    this.visibleColIndexMap.clear();
    const displayCols = this.columnModel.getDisplayColumns();
    for (let i = 0; i < displayCols.length; i++) {
      this.visibleColIndexMap.set(displayCols[i]!.colId, i);
    }
  };

  private cachedDefaultTreeColIdVersion = -1;
  private cachedDefaultTreeColId: string | null = null;
  private cachedSelectionColKindVersion = -1;
  private cachedSelectionColKind: "checkbox" | "radio" | null = null;

  /** 查找树形展开箭头挂载列 ID */
  readonly findTreeColId = (): string | null => {
    if (!this.treeModel.isActive()) return null;
    if (this.options.tree?.treeColId) return this.options.tree.treeColId;
    if (this.cachedDefaultTreeColIdVersion === this.layoutVersion) {
      return this.cachedDefaultTreeColId;
    }
    this.cachedDefaultTreeColIdVersion = this.layoutVersion;
    const displayCols = this.columnModel.getDisplayColumns();
    for (let i = 0; i < displayCols.length; i++) {
      const col = displayCols[i]!;
      if (!col.def.type) {
        this.cachedDefaultTreeColId = col.colId;
        return col.colId;
      }
    }
    this.cachedDefaultTreeColId = null;
    return null;
  };

  /** 获取当前生效的选择列类型（checkbox / radio / null） */
  readonly getSelectionColumnKind = (): "checkbox" | "radio" | null => {
    if (this.cachedSelectionColKindVersion === this.layoutVersion) {
      return this.cachedSelectionColKind;
    }
    this.cachedSelectionColKindVersion = this.layoutVersion;
    const cols = this.columnModel.getDisplayColumns();
    for (let i = 0; i < cols.length; i++) {
      const t = cols[i]!.def.type;
      if (t === "checkbox" || t === "radio") {
        this.cachedSelectionColKind = t;
        return t;
      }
    }
    this.cachedSelectionColKind = null;
    return null;
  };

  /** 判断某单元格是否已被 spanMethod 合并覆盖而隐藏 */
  readonly isMergedHiddenAt = (
    renderIndex: number,
    col: LayoutColumn<Row>,
    displayColIndex: number,
  ): boolean => {
    const spanMethod = this.options.spanMethod;
    if (!spanMethod || col.def.type) return false;
    const item = this.getDataAtRenderIndex(renderIndex);
    if (!item) return false;
    const rawSpan = spanMethod({
      row: item.row,
      rowKey: item.rowKey,
      rowIndex: renderIndex,
      column: col.def,
      colId: col.colId,
      columnIndex: displayColIndex,
    });
    if (!rawSpan) return false;
    const rowspan = isArray(rawSpan) ? rawSpan[0] : rawSpan.rowspan;
    const colspan = isArray(rawSpan) ? rawSpan[1] : rawSpan.colspan;
    return rowspan <= 0 || colspan <= 0;
  };
}

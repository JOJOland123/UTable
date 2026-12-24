import {
  ColumnModel,
  FilterModel,
  GroupModel,
  HistoryModel,
  SearchModel,
  SelectionModel,
  TreeModel,
  ValidationModel,
  VirtualEngine,
  clamp,
  getValueByPath,
  isArray,
  isBoolean,
  isFunction,
  isNumber,
  isObject,
  isString,
  mergeLocale,
  setValueByPathImmutable,
} from "../core";
import type {
  CellRange,
  ClipboardConfig,
  ClipboardCopyMode,
  ColumnDefaults,
  ColumnDef,
  ColumnFilterMap,
  ColumnFilterOption,
  ColumnFilterValue,
  ColumnStateSnapshot,
  ExportMatrix,
  FieldChange,
  GridDensity,
  GridEventMap,
  GridInstance,
  GridLocale,
  GridOptions,
  GridPlugin,
  GridTheme,
  GridThemeTokens,
  GroupConfig,
  HistoryFieldChange,
  HistorySnapshot,
  LayoutColumn,
  OverflowMode,
  PaginationConfig,
  PaginationLayoutItem,
  PaginationMode,
  PaginationResetConfig,
  PaginationState,
  PaginationStickyConfig,
  RowChangeSource,
  RowKey,
  SearchMatch,
  SearchResult,
  SelectionState,
  SortItem,
  StatusBarSummary,
  StickyHeaderConfig,
  ValidationErrorMap,
} from "../core";
import type { CellRangeFlags, CellRenderBridge } from "./CellPool";
import { CellTooltipController } from "./CellTooltipController";
import { ContextMenuController } from "./ContextMenuController";
import { DragController } from "./DragController";
import { ErrorTooltipController } from "./ErrorTooltipController";
import { FilterPopoverController } from "./FilterPopoverController";
import { FocusExpandController } from "./FocusExpandController";
import { FrameScheduler } from "./FrameScheduler";
import { buildGridBodyPipeline } from "./GridBodyPipeline";
import { GridClipboard } from "./GridClipboard";
import { GridScrollInteraction } from "./GridScrollInteraction";
import { HeaderRenderer } from "./HeaderRenderer";
import { KeyboardController } from "./KeyboardController";
import { OverlayScrollbar } from "./OverlayScrollbar";
import { PinnedRowRenderer } from "./PinnedRowRenderer";
import { PluginRuntime } from "./PluginRuntime";
import { RangeSelectionController } from "./RangeSelectionController";
import { RowPool } from "./RowPool";
import type { RenderEntry, RowPositionMode } from "./RowPool";
import { ScrollController, type AutoViewportWindow } from "./ScrollController";
import { SearchBarController } from "./SearchBarController";
import { SpanLayerRenderer } from "./SpanLayerRenderer";
import { PaginationBar } from "./PaginationBar";
import { StatusBarRenderer } from "./StatusBarRenderer";
import type { PopupLayerOptions } from "./popupLayer";
import {
  applyContainerSize,
  applyThemeTokens,
  buildRootClassName,
  buildSortComparator,
  createRowKeyGetter,
  exportMatrixToCsv,
  isEditableElement,
  isInteractiveElement,
  isUtilityColumn,
  moveFlatSourceRow,
  moveTreeSourceRow,
  normalizeClipboardConfig,
  getCellOverflowSpec,
  getHeaderOverflowSpec,
} from "./gridHelpers";

let gridSeq = 0;

/** 扩展 DOM 实例诊断接口（供 Playground 监控常驻节点数） */
export interface GridRenderDiagnostics {
  totalRows: number;
  totalColumns: number;
  activeDomRows: number;
  activeDomCells: number;
  activeHeaderCells: number;
  virtualHeight: number;
  domHeight: number;
  isScaled: boolean;
}

/** 渲染器附加调试选项 */
export interface CreateGridInternalOptions {
  /** 行池定位模式（默认 transform，支持切 top 验证浏览器合成层表现） */
  rowPositionMode?: RowPositionMode;
}

/**
 * 创建 UTable 纯原生 DOM 表格实例（零框架依赖）。
 * @param container 挂载表格的根 DOM 容器
 * @param options 表格初始化配置项
 * @param internalOptions 可选底层渲染调优参数
 */
export function createGrid<Row = Record<string, unknown>>(
  container: HTMLElement,
  options: GridOptions<Row>,
  internalOptions?: CreateGridInternalOptions,
): GridInstance<Row> & {
  getDiagnostics?: () => GridRenderDiagnostics;
  setRowPositionMode?: (mode: RowPositionMode) => void;
  getPaginationSlotHost?: () => HTMLDivElement;
  setRemoteMode?: (remote: { remoteFilter?: boolean; remoteSort?: boolean }) => void;
} {
  type EventHandler = GridEventMap<Row>[keyof GridEventMap<Row>];

  const gridId = `utg-${++gridSeq}`;
  const getRowKey = createRowKeyGetter(options.rowKey, options.getRowKey);
  const columnModel = new ColumnModel<Row>({
    fit: options.fit !== false,
    defaults: {
      align: options.align,
      resizable: options.resizable,
      sortable: options.sortable,
      minWidth: options.minWidth,
      filter: options.filter,
      editIcon: options.editIcon,
    },
  });
  const virtualEngine = new VirtualEngine<Row>();
  const selectionModel = new SelectionModel<Row>(options.selection);
  const treeModel = new TreeModel<Row>();
  const groupModel = new GroupModel<Row>();
  const filterModel = new FilterModel<Row>(options.defaultFilters);
  const validationModel = new ValidationModel<Row>(options.rowSchema);
  const scheduler = new FrameScheduler();
  groupModel.init(options.grouping);

  const listeners = new Map<keyof GridEventMap<Row>, Set<EventHandler>>();

  let sourceRows: Row[] = [...(options.data ?? [])];
  let displayRows: Row[] = [...sourceRows];
  let renderedRows: Row[] = displayRows;
  let remoteFilterEnabled = Boolean(options.remoteFilter);
  let remoteSortEnabled = Boolean(options.remoteSort);

  const DEFAULT_PAGE_SIZES = [10, 20, 50, 100];
  const DEFAULT_PAGINATION_LAYOUT: PaginationLayoutItem[] = [
    "total",
    "sizes",
    "prev",
    "pager",
    "next",
    "jumper",
  ];

  const initPgObj = isObject(options.pagination) ? options.pagination : undefined;
  let paginationEnabled = Boolean(options.pagination);
  let paginationMode: PaginationMode = initPgObj?.mode ?? "server";
  let paginationCurrentPage = Math.max(1, Math.floor(initPgObj?.currentPage ?? 1));
  let paginationPageSize = Math.max(1, Math.floor(initPgObj?.pageSize ?? 20));
  let paginationTotal = Math.max(0, Math.floor(initPgObj?.total ?? 0));
  let paginationPageSizes: number[] =
    initPgObj?.pageSizes && initPgObj.pageSizes.length > 0
      ? initPgObj.pageSizes.slice()
      : DEFAULT_PAGE_SIZES.slice();
  let paginationLayout: PaginationLayoutItem[] =
    initPgObj?.layout && initPgObj.layout.length > 0
      ? initPgObj.layout.slice()
      : DEFAULT_PAGINATION_LAYOUT.slice();
  let paginationAlign: "left" | "center" | "right" = initPgObj?.align ?? "right";
  let paginationHideOnSinglePage = Boolean(initPgObj?.hideOnSinglePage);
  let paginationDisabled = Boolean(initPgObj?.disabled);
  let paginationSticky: boolean | PaginationStickyConfig | undefined = initPgObj?.sticky;
  let paginationAutoScrollTop = initPgObj?.autoScrollTop !== false;
  let paginationAutoSeq = initPgObj?.autoSeq !== false;
  let paginationResetPage: boolean | PaginationResetConfig | undefined = initPgObj?.resetPage;
  let paginationHideBuiltin = Boolean(initPgObj?.hideBuiltin);

  const shouldResetPaginationOn = (action: keyof PaginationResetConfig): boolean => {
    if (!paginationEnabled || paginationResetPage === false) return false;
    const defaults: Record<keyof PaginationResetConfig, boolean> = {
      search: true,
      filter: true,
      sort: false,
      pageSize: true,
      reload: false,
    };
    if (paginationResetPage === true || paginationResetPage === undefined) {
      return defaults[action];
    }
    return paginationResetPage[action] ?? defaults[action];
  };

  const getPaginationSnapshot = (): PaginationState => {
    const effectiveTotal =
      paginationEnabled && paginationMode === "client" ? displayRows.length : paginationTotal;
    const pageCount = Math.max(1, Math.ceil(effectiveTotal / paginationPageSize));
    const currentPage = paginationEnabled
      ? Math.max(1, Math.min(pageCount, paginationCurrentPage))
      : 1;
    return {
      enabled: paginationEnabled,
      mode: paginationMode,
      currentPage,
      pageSize: paginationPageSize,
      total: effectiveTotal,
      pageCount,
    };
  };
  let lastTreeAllNodes: Row[] = [];
  let renderEntries: RenderEntry<Row>[] | null = null;
  const rowIndexMap = new Map<RowKey, number>();
  const expandedRowKeys = new Set<RowKey>(options.expandable?.defaultExpandedRowKeys ?? []);
  let pinnedTopRows: Row[] = [...(options.pinnedTopRows ?? [])];
  let pinnedBottomRows: Row[] = [...(options.pinnedBottomRows ?? [])];

  const sourceIndexMap = new Map<RowKey, number>();
  const insertedKeys = new Set<RowKey>();
  const updatedRowMap = new Map<RowKey, Row>();
  const originalRowMap = new Map<RowKey, Row>();
  const originalFieldMap = new Map<RowKey, Map<string, unknown>>();
  const removedRows: Row[] = [];

  let currentRowKey: RowKey | null = null;
  let currentTheme: GridTheme = options.theme ?? "light";
  let currentDensity: GridDensity = options.density ?? "default";
  let currentLocale: GridLocale = mergeLocale(options.locale);
  let currentHeight: number | "auto" | undefined = options.height;
  let currentStickyHeader: boolean | StickyHeaderConfig | undefined = options.stickyHeader;
  let currentShowOverflow: OverflowMode | undefined = options.showOverflow;
  let currentShowHeaderOverflow: OverflowMode | undefined = options.showHeaderOverflow;
  let showHeaderEnabled = options.showHeader !== false;
  let showErrorTooltipEnabled = Boolean(options.showErrorTooltip);
  let loadingEnabled = Boolean(options.loading);
  let stripeEnabled = Boolean(options.stripe);
  let borderMode: "full" | "inner" | "outer" | "none" = options.border ?? "full";
  const appliedThemeTokenKeys = new Set<string>();
  let sorts: SortItem[] = [];
  let isMaximized = false;
  let destroyed = false;

  // 缓存的容器几何尺寸（仅在初始化和 ResizeObserver 中更新，滚动热路径零 DOM 几何读取）
  let viewportWidth = 0;
  let viewportTopOffset = 0;
  let viewportHeight = 0;
  let headerHeight = 42;
  let pinnedTopHeight = 0;
  let pinnedBottomHeight = 0;
  let stickyGroupBarHeight = 0;
  let cachedBodyHeight = 0;
  let lastAnchorRowIndex = 0;
  let scrollbarXPosition: "bottom" | "top" = options.scrollbarXPosition ?? "bottom";
  let activeStickyGroupKey: RowKey | null = null;
  let lastStickyGroupKey: RowKey | null = null;

  // 渲染版本与脏状态短路标记
  let layoutVersion = 1;
  let dataVersion = 1;
  let sortVersion = 1;
  let filterVersion = 1;
  let selectionVersion = 1;
  let pinnedVersion = 1;
  let renderPending = false;
  let forceRender = true;
  let lastStartRow = -1;
  let lastEndRow = -2;
  let lastStartCol = -1;
  let lastEndCol = -2;
  let lastLayoutVersion = -1;
  let lastDataVersion = -1;
  let lastSortVersion = -1;
  let lastFilterVersion = -1;
  let lastSelectionVersion = -1;
  let lastRangeVersion = -1;
  let lastPinnedVersion = -1;
  let lastScrolledLeft = false;
  let lastScrolledRight = false;
  let lastCanvasWidth = "";
  let lastAutoBodyHeightPx = "";
  let lastAriaRowCount = "";
  let lastAriaColCount = "";
  let virtualScrollTop = 0;
  let currentScrollLeft = 0;
  let lastRenderedScrollTop = -1;
  let lastRenderedScrollLeft = -1;
  let externalAutoWindow: AutoViewportWindow | null = null;
  let lastAutoWindowTop = -1;
  let measurePending = false;
  let isFastDragging = false;
  let scrollIdleTimer: number | null = null;
  let suppressAnchorCompensationUntil = 0;
  /** 记录已被用户通过底边手柄手工固定高度的行主键，避免动态 ResizeObserver 覆盖 */
  const manualRowHeightKeys = new Set<RowKey>();
  /** 按行或渲染槽位主键缓存已实测的内容高度（px，不含 rowGap），用于展开/分组重建时零跳动保留 */
  const measuredHeightByKey = new Map<RowKey, number>();

  const invalidateMeasuredRow = (renderIdx: number | undefined, rowKey: RowKey): void => {
    if (!manualRowHeightKeys.has(rowKey)) {
      measuredHeightByKey.delete(rowKey);
    }
    if (virtualEngine.isDynamicHeight && renderIdx !== undefined) {
      virtualEngine.invalidateRow(renderIdx);
      rowPool.clearMinHeights([rowKey]);
    }
  };

  /**
   * 展开/折叠行、分组或树节点前后保持被操作行在视口内的纵坐标静止（原地展开零跳动）。
   */
  const anchorScrollAfterRebuild = (
    beforeIdx: number | undefined,
    runRebuild: () => void,
    findAfterIdx: () => number | undefined,
  ): void => {
    const beforeLocalY =
      beforeIdx !== undefined ? virtualEngine.getRowLocalY(beforeIdx, virtualScrollTop) : null;
    runRebuild();
    const afterIdx = findAfterIdx();
    if (beforeLocalY !== null && afterIdx !== undefined) {
      virtualScrollTop = clamp(
        virtualEngine.getRowTop(afterIdx) - beforeLocalY,
        0,
        getMaxScrollTop(),
      );
    }
  };

  const findGroupRenderIndex = (targetGroupKey: RowKey): number | undefined => {
    if (!renderEntries) return undefined;
    for (let i = 0; i < renderEntries.length; i++) {
      const entry = renderEntries[i]!;
      if (entry.kind === "group" && entry.item.groupKey === targetGroupKey) {
        return i;
      }
    }
    return undefined;
  };

  const rangeEnabled = Boolean(options.rangeSelection);
  let clipboardCfg: ClipboardConfig<Row> = normalizeClipboardConfig(options.clipboard);
  const visibleColIndexMap = new Map<string, number>();
  let visibleColMapVersion = -1;
  let scrollInteraction: GridScrollInteraction | null = null;

  const undoRedoObj = isObject(options.undoRedo) ? options.undoRedo : undefined;
  const undoRedoEnabled = Boolean(
    options.undoRedo && (options.undoRedo === true || options.undoRedo.enabled !== false),
  );
  const showDirtyIndicator = undoRedoEnabled && undoRedoObj?.showDirtyIndicator !== false;
  const historyModel = new HistoryModel(undoRedoEnabled, undoRedoObj?.maxHistory ?? 100);

  const statusBarObj = isObject(options.statusBar) ? options.statusBar : undefined;
  const statusBarEnabled = Boolean(
    options.statusBar && (options.statusBar === true || options.statusBar.enabled !== false),
  );
  const statusBarMaxSample = Math.max(100, statusBarObj?.maxSampleCells ?? 20_000);

  const searchObj = isObject(options.search) ? options.search : undefined;
  const searchEnabled = Boolean(
    options.search && (options.search === true || options.search.enabled !== false),
  );
  const searchMaxMatches = Math.max(100, searchObj?.maxMatches ?? 20_000);
  const searchModel = new SearchModel<Row>();

  const flashObj = isObject(options.flashChanges) ? options.flashChanges : undefined;
  const flashEnabled = Boolean(
    options.flashChanges &&
      (options.flashChanges === true || options.flashChanges.enabled !== false),
  );
  const flashDurationMs = Math.max(150, flashObj?.durationMs ?? 550);
  let cellFlashTimer: number | null = null;
  const flashedCellEls = new Set<HTMLElement>();

  let crosshairEnabled = Boolean(options.highlightCrosshair);
  let activeCrosshairColId: string | null = null;

  let scrollbarY!: OverlayScrollbar;
  let scrollbarX!: OverlayScrollbar;

  const isYDragging = (): boolean => scrollbarY.isDragging();
  const shouldCompensateScrollTop = (): boolean =>
    !isYDragging() && !isFastDragging && performance.now() >= suppressAnchorCompensationUntil;

  // 搭建单视口 + 零占位纯自绘悬浮滚动条 DOM 结构
  const rootEl = document.createElement("div");
  rootEl.className = buildRootClassName(options, false, currentDensity);
  rootEl.dataset.utGridId = gridId;
  rootEl.dataset.theme = currentTheme;
  rootEl.setAttribute("role", "grid");
  rootEl.tabIndex = -1;
  applyContainerSize(rootEl, options.height);
  applyThemeTokens(rootEl, options.themeTokens, appliedThemeTokenKeys);

  const exitMaxBtn = document.createElement("button");
  exitMaxBtn.type = "button";
  exitMaxBtn.className = "ut-exit-max-btn";
  exitMaxBtn.textContent = currentLocale.exitFullscreen;
  exitMaxBtn.addEventListener("click", () => {
    instance.toggleMaximize(false);
  });

  const loadingOverlayEl = document.createElement("div");
  loadingOverlayEl.className = "ut-loading-overlay";
  loadingOverlayEl.setAttribute("aria-busy", "true");
  loadingOverlayEl.hidden = !loadingEnabled;
  const loadingBoxEl = document.createElement("div");
  loadingBoxEl.className = "ut-loading-box";
  const loadingSpinnerEl = document.createElement("span");
  loadingSpinnerEl.className = "ut-loading-spinner";
  loadingSpinnerEl.setAttribute("aria-hidden", "true");
  const loadingTextEl = document.createElement("span");
  loadingTextEl.className = "ut-loading-text";
  loadingTextEl.textContent = currentLocale.loadingText;
  loadingBoxEl.append(loadingSpinnerEl, loadingTextEl);
  loadingOverlayEl.appendChild(loadingBoxEl);

  const viewportEl = document.createElement("div");
  viewportEl.className = "ut-viewport";

  const canvasEl = document.createElement("div");
  canvasEl.className = "ut-canvas";

  const headerEl = document.createElement("div");
  headerEl.className = "ut-header";
  headerEl.setAttribute("role", "rowgroup");
  if (!showHeaderEnabled) {
    headerEl.style.display = "none";
    rootEl.classList.add("ut-no-header");
  }

  const pinnedTopEl = document.createElement("div");
  pinnedTopEl.className = "ut-pinned-top";
  pinnedTopEl.setAttribute("role", "rowgroup");
  pinnedTopEl.style.display = "none";

  const stickyGroupEl = document.createElement("div");
  stickyGroupEl.className = "ut-sticky-group-bar";
  stickyGroupEl.style.display = "none";
  const stickyGroupBarInner = document.createElement("div");
  stickyGroupBarInner.className = "ut-group-bar";
  stickyGroupBarInner.dataset.gridInteractive = "1";
  const stickyGroupChevron = document.createElement("span");
  stickyGroupChevron.className = "ut-group-chevron is-expanded";
  stickyGroupChevron.innerHTML =
    '<svg viewBox="0 0 12 12" width="12" height="12" aria-hidden="true"><path d="M4.2 2.5L7.8 6L4.2 9.5" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round"/></svg>';
  const stickyGroupTitleEl = document.createElement("span");
  stickyGroupTitleEl.className = "ut-group-title";
  const stickyGroupTitleNode = document.createTextNode("");
  stickyGroupTitleEl.appendChild(stickyGroupTitleNode);
  const stickyGroupAggEl = document.createElement("div");
  stickyGroupAggEl.className = "ut-group-aggs";
  stickyGroupBarInner.append(stickyGroupChevron, stickyGroupTitleEl, stickyGroupAggEl);
  stickyGroupEl.appendChild(stickyGroupBarInner);
  stickyGroupBarInner.addEventListener("click", (e) => {
    e.stopPropagation();
    if (activeStickyGroupKey !== null) {
      instance.toggleGroup(activeStickyGroupKey);
    }
  });

  const bodyEl = document.createElement("div");
  bodyEl.className = "ut-body";
  bodyEl.setAttribute("role", "rowgroup");

  const emptyEl = document.createElement("div");
  emptyEl.className = "ut-empty";
  emptyEl.hidden = true;
  let emptyMounted = false;
  let emptyLastKey = "";

  const pinnedBottomEl = document.createElement("div");
  pinnedBottomEl.className = "ut-pinned-bottom";
  pinnedBottomEl.setAttribute("role", "rowgroup");
  pinnedBottomEl.style.display = "none";

  canvasEl.appendChild(headerEl);
  canvasEl.appendChild(pinnedTopEl);
  canvasEl.appendChild(stickyGroupEl);
  bodyEl.appendChild(emptyEl);
  canvasEl.appendChild(bodyEl);
  canvasEl.appendChild(pinnedBottomEl);
  viewportEl.appendChild(canvasEl);

  const getPopupLayerOptions = (): PopupLayerOptions => ({
    popupContainer: options.popupContainer,
    popupZIndex: options.popupZIndex,
  });

  const pinnedRowRenderer = new PinnedRowRenderer<Row>(pinnedTopEl, pinnedBottomEl);
  const spanLayerRenderer = options.spanMethod ? new SpanLayerRenderer<Row>(bodyEl) : null;
  const statusBarRenderer = new StatusBarRenderer(rootEl, () => currentLocale);
  const paginationBar = new PaginationBar({
    rootEl,
    getLocale: () => currentLocale,
    getPopupLayerOptions,
    onPageChange: (nextPage) => {
      if (!paginationEnabled) return;
      const snapBefore = getPaginationSnapshot();
      const clamped = Math.max(1, Math.min(snapBefore.pageCount, Math.floor(nextPage)));
      if (clamped === paginationCurrentPage) return;
      paginationCurrentPage = clamped;
      resetScrollTopForPagination();
      if (paginationMode === "client") {
        syncPaginationSlice();
        rebuildBodyEntries(true);
      } else {
        renderPaginationBar();
        if (paginationAutoSeq) {
          rowPool.markAllDirty();
          forceRender = true;
        }
      }
      renderSync();
      refreshStatusBar();
      const snap = getPaginationSnapshot();
      emit("page-change", {
        currentPage: snap.currentPage,
        pageSize: snap.pageSize,
        total: snap.total,
        pageCount: snap.pageCount,
        reason: "page",
      });
    },
    onPageSizeChange: (nextSize) => {
      if (!paginationEnabled) return;
      const validSize = Math.max(1, Math.floor(nextSize));
      if (validSize === paginationPageSize) return;
      paginationPageSize = validSize;
      if (shouldResetPaginationOn("pageSize")) {
        paginationCurrentPage = 1;
      } else {
        const snapTmp = getPaginationSnapshot();
        paginationCurrentPage = snapTmp.currentPage;
      }
      resetScrollTopForPagination();
      if (paginationMode === "client") {
        syncPaginationSlice();
        rebuildBodyEntries(true);
      } else {
        renderPaginationBar();
        if (paginationAutoSeq) {
          rowPool.markAllDirty();
          forceRender = true;
        }
      }
      renderSync();
      refreshStatusBar();
      const snap = getPaginationSnapshot();
      emit("page-change", {
        currentPage: snap.currentPage,
        pageSize: snap.pageSize,
        total: snap.total,
        pageCount: snap.pageCount,
        reason: "page-size",
      });
    },
    onHeightChange: () => {
      if (destroyed || !instance) return;
      if (syncViewportMetrics()) {
        forceRender = true;
        renderSync();
      } else {
        syncScrollbars(getBodyViewportHeight(), columnModel.totalWidth);
      }
    },
  });

  const renderPaginationBar = (): void => {
    const snap = getPaginationSnapshot();
    paginationBar.render({
      enabled: paginationEnabled,
      state: snap,
      pageSizes: paginationPageSizes,
      layout: paginationLayout,
      align: paginationAlign,
      hideOnSinglePage: paginationHideOnSinglePage,
      disabled: paginationDisabled,
      hideBuiltin: paginationHideBuiltin,
    });
  };

  const syncPaginationSlice = (): void => {
    if (paginationEnabled && paginationMode === "client") {
      paginationTotal = displayRows.length;
      const pageCount = Math.max(1, Math.ceil(paginationTotal / paginationPageSize));
      if (paginationCurrentPage > pageCount) {
        paginationCurrentPage = pageCount;
      } else if (paginationCurrentPage < 1) {
        paginationCurrentPage = 1;
      }
      const start = (paginationCurrentPage - 1) * paginationPageSize;
      renderedRows = displayRows.slice(start, start + paginationPageSize);
    } else {
      renderedRows = displayRows;
    }
    renderPaginationBar();
  };
  const errorTooltipController = new ErrorTooltipController({
    rootEl,
    bodyEl,
    getTheme: () => currentTheme,
    getPopupLayerOptions,
  });
  const cellTooltipController = new CellTooltipController<Row>({
    rootEl,
    getTheme: () => currentTheme,
    getConfig: () => options.tooltip,
    getGlobalShowOverflow: () => currentShowOverflow,
    getGlobalShowHeaderOverflow: () => currentShowHeaderOverflow,
    getPopupLayerOptions,
    getColumn: (colId) => columnModel.getColumn(colId),
    getRowContext: (anchor) => getTooltipRowContext(anchor),
    getGrid: () => gridProxy,
  });

  rootEl.appendChild(exitMaxBtn);
  rootEl.appendChild(viewportEl);
  rootEl.appendChild(loadingOverlayEl);
  statusBarRenderer.configure(statusBarEnabled, statusBarObj?.height ?? 32);
  container.appendChild(rootEl);

  const subscribe = <K extends keyof GridEventMap<Row>>(
    event: K,
    handler: GridEventMap<Row>[K],
  ): (() => void) => {
    let set = listeners.get(event);
    if (!set) {
      set = new Set<EventHandler>();
      listeners.set(event, set);
    }
    const fn = handler as EventHandler;
    set.add(fn);
    return () => {
      set?.delete(fn);
    };
  };

  const emit = <K extends keyof GridEventMap<Row>>(
    event: K,
    ...args: Parameters<GridEventMap<Row>[K]>
  ): void => {
    const set = listeners.get(event);
    if (!set || set.size === 0) return;
    for (const handler of set) {
      (handler as (...a: Parameters<GridEventMap<Row>[K]>) => void)(...args);
    }
  };

  const getRenderCount = (): number =>
    renderEntries ? renderEntries.length : renderedRows.length;

  const getDataAtRenderIndex = (
    renderIndex: number,
  ): { row: Row; rowKey: RowKey; dataIndex: number } | null => {
    if (renderIndex < 0) return null;
    if (renderEntries) {
      const entry = renderEntries[renderIndex];
      if (!entry || entry.kind !== "data") return null;
      return { row: entry.row, rowKey: entry.rowKey, dataIndex: entry.dataIndex };
    }
    const row = renderedRows[renderIndex];
    if (!row) return null;
    return {
      row,
      rowKey: getRowKey(row, renderIndex),
      dataIndex: renderIndex,
    };
  };

  const getTooltipRowContext = (
    anchor: HTMLElement,
  ): { row: Row; rowKey: RowKey; rowIndex: number } | null => {
    if (anchor.classList.contains("ut-span-cell") && anchor.dataset.rowIndex !== undefined) {
      const idx = Number(anchor.dataset.rowIndex);
      const entry = getDataAtRenderIndex(idx);
      return entry ? { row: entry.row, rowKey: entry.rowKey, rowIndex: entry.dataIndex } : null;
    }
    const rowEl = anchor.closest<HTMLElement>(".ut-row");
    if (!rowEl) return null;
    if (rowEl.dataset.rowIndex !== undefined) {
      const idx = Number(rowEl.dataset.rowIndex);
      const entry = getDataAtRenderIndex(idx);
      return entry ? { row: entry.row, rowKey: entry.rowKey, rowIndex: entry.dataIndex } : null;
    }
    if (pinnedTopEl.contains(rowEl)) {
      const idx = Array.prototype.indexOf.call(pinnedTopEl.children, rowEl);
      const pRow = pinnedTopRows[idx];
      return pRow ? { row: pRow, rowKey: getRowKey(pRow, idx), rowIndex: -1 - idx } : null;
    }
    if (pinnedBottomEl.contains(rowEl)) {
      const idx = Array.prototype.indexOf.call(pinnedBottomEl.children, rowEl);
      const pRow = pinnedBottomRows[idx];
      return pRow ? { row: pRow, rowKey: getRowKey(pRow, idx), rowIndex: -1 - idx } : null;
    }
    return null;
  };

  const isRowExpandable = (row: Row, dataIndex: number): boolean => {
    if (!options.expandable) return false;
    return options.expandable.rowExpandable
      ? options.expandable.rowExpandable(row, dataIndex)
      : true;
  };

  const initDefaultExpandedRows = (): void => {
    if (options.expandable?.defaultExpandAll) {
      for (let i = 0; i < displayRows.length; i++) {
        const row = displayRows[i]!;
        if (isRowExpandable(row, i)) {
          expandedRowKeys.add(getRowKey(row, i));
        }
      }
    }
  };

  const pluginRuntime = new PluginRuntime<Row>({
    rootEl,
    canvasEl,
    pinnedTopEl,
    bodyEl,
    getGrid: () => instance,
    subscribe,
    onLayerChanged: () => {
      if (destroyed || !instance) return;
      if (syncViewportMetrics()) {
        forceRender = true;
        renderSync();
      }
    },
    onTransformsChanged: () => {
      if (destroyed || !instance) return;
      applySortAndRebuild(true);
      renderSync();
      refreshStatusBar();
    },
  });

  const rebuildBodyEntries = (preserveDefaultHeight = false, bumpDataVersion = true): void => {
    renderEntries = buildGridBodyPipeline({
      displayRows: renderedRows,
      preserveDefaultHeight,
      rowHeightMode: options.rowHeight,
      rowGap: options.rowGap ?? 0,
      getRowKey: getRowKey,
      columnModel,
      groupModel,
      virtualEngine,
      pluginRuntime,
      expandedRowKeys,
      isRowExpandable,
      expandableConfig: options.expandable,
      getRowBefore: options.getRowBefore,
      getRowAfter: options.getRowAfter,
      measuredHeightByKey,
      manualRowHeightKeys,
      rowIndexMap,
    });

    rangeController.reconcileAfterRowsChange();
    rowPool.setDynamicHeightEnabled(virtualEngine.isDynamicHeight);
    rowPool.markAllDirty();
    if (bumpDataVersion) {
      cancelAsyncSearch();
      dataVersion += 1;
    }
    forceRender = true;
  };

  const getRenderIndexFromTarget = (target: Element): number | null => {
    const rowEl = target.closest<HTMLElement>(".ut-row[data-row-index]");
    const raw = rowEl
      ? rowEl.dataset.rowIndex
      : target.closest<HTMLElement>(".ut-span-cell[data-row-index]")?.dataset.rowIndex;
    if (raw === undefined) return null;
    const idx = Number(raw);
    return Number.isNaN(idx) ? null : idx;
  };

  const rangeController = new RangeSelectionController<Row>({
    rootEl,
    bodyEl,
    enabled: rangeEnabled,
    isRowResizable: () => Boolean(options.rowResizable),
    getRenderCount,
    getDisplayColumns: () => columnModel.getDisplayColumns(),
    getColumn: (colId) => columnModel.getColumn(colId),
    getColIndex: (colId) => {
      ensureVisibleColMap();
      return visibleColIndexMap.get(colId);
    },
    getColIndexAtViewportX: (localX, scrollLeft, vpWidth) =>
      columnModel.getDisplayColumnIndexAtViewportX(localX, scrollLeft, vpWidth),
    getDataAtRenderIndex,
    getRenderIndexByKey: (rowKey) => rowIndexMap.get(rowKey),
    getRenderIndexFromTarget,
    getRowIndexAtOffset: (offset) => virtualEngine.getRowIndexAtOffset(offset),
    getScrollState: () => ({
      scrollTop: virtualScrollTop,
      maxScrollTop: getMaxScrollTop(),
      scrollLeft: currentScrollLeft,
      viewportWidth,
      totalWidth: columnModel.totalWidth,
    }),
    scrollByDrag: (deltaX, deltaY) => {
      if (deltaY !== 0) {
        virtualScrollTop = clamp(virtualScrollTop + deltaY, 0, getMaxScrollTop());
        scrollbarY.showActivity();
      }
      if (deltaX !== 0) {
        const maxLeft = Math.max(0, columnModel.totalWidth - viewportWidth);
        const nextLeft = clamp(currentScrollLeft + deltaX, 0, maxLeft);
        currentScrollLeft = nextLeft;
        viewportEl.scrollLeft = nextLeft;
        scrollbarX.showActivity();
      }
    },
    onRangeChange: (range) => emit("range-selection-change", { range }),
    onHideTooltip: () => cellTooltipController.hide(),
    onRenderSync: () => renderSync(),
    onRefreshStatusBar: () => refreshStatusBar(),
    isDestroyed: () => destroyed,
  });

  const recordOriginalField = (rowKey: RowKey, field: string, oldValue: unknown): void => {
    if (insertedKeys.has(rowKey)) return;
    let origMap = originalFieldMap.get(rowKey);
    if (!origMap) {
      origMap = new Map<string, unknown>();
      originalFieldMap.set(rowKey, origMap);
    }
    if (!origMap.has(field)) {
      origMap.set(field, oldValue);
    }
  };

  const rebuildSourceIndexMap = (): void => {
    sourceIndexMap.clear();
    for (let i = 0; i < sourceRows.length; i++) {
      sourceIndexMap.set(getRowKey(sourceRows[i]!, i), i);
    }
  };

  const replaceRowInTree = (
    nodes: Row[],
    childrenField: string,
    prevRow: Row,
    nextRow: Row,
  ): boolean => {
    for (let i = 0; i < nodes.length; i++) {
      const node = nodes[i]!;
      if (node === prevRow) {
        nodes[i] = nextRow;
        return true;
      }
      const children = (node as Record<string, unknown>)[childrenField];
      if (isArray(children) && children.length > 0) {
        if (replaceRowInTree(children as Row[], childrenField, prevRow, nextRow)) {
          return true;
        }
      }
    }
    return false;
  };

  /** 行级写时复制（CoW）后同步替换内部源数组、树节点、显示数组与渲染项中的行引用 */
  const replaceRowRef = (rowKey: RowKey, prevRow: Row, nextRow: Row): void => {
    if (prevRow === nextRow) return;
    const srcIdx = sourceIndexMap.get(rowKey);
    if (srcIdx !== undefined && sourceRows[srcIdx] === prevRow) {
      sourceRows[srcIdx] = nextRow;
    } else if (treeModel.isActive()) {
      const childrenField = options.tree?.childrenField ?? "children";
      replaceRowInTree(sourceRows, childrenField, prevRow, nextRow);
      const treeIdx = lastTreeAllNodes.indexOf(prevRow);
      if (treeIdx !== -1) {
        lastTreeAllNodes[treeIdx] = nextRow;
      }
    }
    const renderIdx = rowIndexMap.get(rowKey);
    if (renderIdx !== undefined) {
      if (renderEntries) {
        const entry = renderEntries[renderIdx];
        if (entry && entry.kind === "data") {
          entry.row = nextRow;
          if (renderedRows[entry.dataIndex] === prevRow) {
            renderedRows[entry.dataIndex] = nextRow;
          }
        }
      } else if (renderedRows[renderIdx] === prevRow) {
        renderedRows[renderIdx] = nextRow;
      }
    }
    if (renderedRows !== displayRows) {
      const dispIdx = displayRows.indexOf(prevRow);
      if (dispIdx !== -1) {
        displayRows[dispIdx] = nextRow;
      }
    }
  };

  /** 以行级写时复制（CoW）方式写入字段，确保不修改外部传入的原始行对象 */
  const applyImmutableRowPatch = (
    rowKey: RowKey,
    currentRow: Row,
    entries: ReadonlyArray<readonly [string, unknown]>,
  ): Row => {
    if (entries.length === 0) return currentRow;
    if (!insertedKeys.has(rowKey) && !originalRowMap.has(rowKey)) {
      originalRowMap.set(rowKey, currentRow);
    }
    let nextRow = currentRow;
    for (let i = 0; i < entries.length; i++) {
      const [field, newValue] = entries[i]!;
      nextRow = setValueByPathImmutable(nextRow, field, newValue);
    }
    replaceRowRef(rowKey, currentRow, nextRow);
    return nextRow;
  };

  const ensureVisibleColMap = (): void => {
    if (visibleColMapVersion === layoutVersion) return;
    visibleColMapVersion = layoutVersion;
    visibleColIndexMap.clear();
    const displayCols = columnModel.getDisplayColumns();
    for (let i = 0; i < displayCols.length; i++) {
      visibleColIndexMap.set(displayCols[i]!.colId, i);
    }
  };

  const findTreeColId = (): string | null => {
    if (!treeModel.isActive()) return null;
    if (options.tree?.treeColId) return options.tree.treeColId;
    const displayCols = columnModel.getDisplayColumns();
    for (let i = 0; i < displayCols.length; i++) {
      const col = displayCols[i]!;
      if (!col.def.type) {
        return col.colId;
      }
    }
    return null;
  };

  /** 列宽变化或溢出省略策略变化后清空自动测量的行高缓存（保留用户手动拖拽的行高） */
  const invalidateAutoRowHeights = (): void => {
    if (!virtualEngine.isDynamicHeight) return;
    for (const key of measuredHeightByKey.keys()) {
      if (!manualRowHeightKeys.has(key)) measuredHeightByKey.delete(key);
    }
    virtualEngine.invalidateAllMeasured(
      manualRowHeightKeys.size > 0
        ? (idx) => {
            const item = getDataAtRenderIndex(idx);
            return Boolean(item && manualRowHeightKeys.has(item.rowKey));
          }
        : undefined,
    );
    rowPool.clearMinHeights(
      undefined,
      manualRowHeightKeys.size > 0 ? (key) => manualRowHeightKeys.has(key) : undefined,
    );
  };

  const applySortAndRebuild = (
    preserveDefaultHeight = false,
    prevDataRows?: readonly Row[],
  ): void => {
    rebuildSourceIndexMap();
    const sortComparator = remoteSortEnabled ? undefined : buildSortComparator(sorts, columnModel);
    const hasFilterTransforms = pluginRuntime.hasStageTransforms("filter");
    const hasSortTransforms = pluginRuntime.hasStageTransforms("sort");
    const useFilter = filterModel.hasActiveFilters() && !remoteFilterEnabled;

    if (treeModel.isActive()) {
      let treeInput = useFilter
        ? filterModel.filterTreeRows(
            sourceRows,
            options.tree?.childrenField ?? "children",
            (id) => columnModel.getColumn(id),
          )
        : sourceRows;
      if (hasFilterTransforms) {
        treeInput = pluginRuntime.applyDataStage("filter", treeInput, getRowKey);
      }
      if (hasSortTransforms) {
        treeInput = pluginRuntime.applyDataStage("sort", treeInput, getRowKey);
      }
      const rebuilt = treeModel.rebuild(treeInput, getRowKey, sortComparator);
      displayRows = rebuilt.displayRows;
      lastTreeAllNodes = rebuilt.allNodes;
      if (prevDataRows !== undefined) {
        selectionModel.reconcileOnDataReplace(prevDataRows, rebuilt.allNodes, getRowKey);
      }
      selectionModel.syncRows(rebuilt.allNodes, getRowKey);
    } else {
      let baseRows = useFilter
        ? filterModel.filterRows(sourceRows, (id) => columnModel.getColumn(id))
        : sourceRows;
      if (hasFilterTransforms) {
        baseRows = pluginRuntime.applyDataStage("filter", baseRows, getRowKey);
      }
      let nextDisplay = sortComparator ? [...baseRows].sort(sortComparator) : [...baseRows];
      if (hasSortTransforms) {
        nextDisplay = pluginRuntime.applyDataStage("sort", nextDisplay, getRowKey);
      }
      displayRows = nextDisplay;
      if (prevDataRows !== undefined) {
        selectionModel.reconcileOnDataReplace(prevDataRows, sourceRows, getRowKey);
      }
      selectionModel.syncRows(displayRows, getRowKey);
    }

    syncPaginationSlice();
    rebuildBodyEntries(preserveDefaultHeight);
    selectionVersion += 1;
  };

  const findCellErrorElement = (
    rowKey: RowKey,
    colId: string | null,
    field: string,
  ): HTMLElement | null => {
    const renderIdx = rowIndexMap.get(rowKey);
    if (renderIdx === undefined) return null;
    let cellEl: HTMLElement | null = colId
      ? (spanLayerRenderer?.getCellElement(renderIdx, colId) ?? null)
      : null;
    if (!cellEl) {
      const rowEl = bodyEl.querySelector<HTMLElement>(`.ut-row[data-row-index="${renderIdx}"]`);
      if (!rowEl) return null;
      const cells = rowEl.querySelectorAll<HTMLElement>(".ut-cell");
      for (let i = 0; i < cells.length; i++) {
        const candidate = cells[i]!;
        if (colId ? candidate.dataset.colId === colId : candidate.classList.contains("is-invalid")) {
          cellEl = candidate;
          break;
        }
      }
    }
    if (!cellEl) return null;
    if (field) {
      const fieldEls = cellEl.querySelectorAll<HTMLElement>("[data-field]");
      for (let i = 0; i < fieldEls.length; i++) {
        const fe = fieldEls[i]!;
        if (fe.dataset.field === field && fe.dataset.errorMsg) return fe;
      }
    }
    return cellEl;
  };

  const emitValidationChange = (): void => {
    emit("validation-change", {
      errors: validationModel.getErrorMap(),
      errorCount: validationModel.getErrorCount(),
    });
  };

  const revalidateRowIfNeeded = (row: Row, dataIndex: number, rowKey: RowKey): void => {
    if (!validationModel.hasRowErrors(rowKey) || !validationModel.hasValidator()) return;
    void validationModel.validateSingleRow(row, dataIndex, rowKey).then((changed) => {
      if (destroyed || !changed) return;
      rowPool.markRowDirty(rowKey);
      forceRender = true;
      scheduleRender();
      emitValidationChange();
    });
  };

  const isAutoHeightMode = (): boolean => !isMaximized && currentHeight === "auto";

  const getBodyViewportHeight = (): number => {
    if (isAutoHeightMode()) {
      return Math.max(1, Math.round(virtualEngine.getVirtualHeight()));
    }
    return cachedBodyHeight > 0
      ? cachedBodyHeight
      : Math.max(
          100,
          viewportHeight - headerHeight - pinnedTopHeight - pinnedBottomHeight - stickyGroupBarHeight,
        );
  };

  const getMaxScrollTop = (): number =>
    isAutoHeightMode()
      ? 0
      : Math.max(0, virtualEngine.getVirtualHeight() - getBodyViewportHeight());

  const rowPool = new RowPool<Row>({
    bodyEl,
    positionMode: internalOptions?.rowPositionMode ?? "transform",
    onRowBatchResize: (measurements) => {
      if (destroyed || isYDragging() || isFastDragging) return;
      const prevMaxScroll = getMaxScrollTop();
      const wasAtBottom = prevMaxScroll > 0 && virtualScrollTop >= prevMaxScroll - 2;
      let totalScrollDelta = 0;
      let hasDelta = false;
      for (let i = 0; i < measurements.length; i++) {
        const item = measurements[i]!;
        if (item.slot.generation !== item.generation) continue;
        if (item.slot.boundRowKey !== null) {
          if (manualRowHeightKeys.has(item.slot.boundRowKey)) continue;
          measuredHeightByKey.set(item.slot.boundRowKey, Math.round(item.height));
        }
        const res = virtualEngine.applyMeasuredHeight(
          item.rowIndex,
          item.height,
          lastAnchorRowIndex,
          true,
        );
        if (res.delta !== 0 || res.converged) {
          hasDelta = true;
          totalScrollDelta += res.scrollDelta;
        }
      }
      if (!hasDelta) return;
      if (isAutoHeightMode()) {
        if (totalScrollDelta !== 0 && shouldCompensateScrollTop()) {
          scrollController.adjustScrollBy(totalScrollDelta);
        }
      } else if (wasAtBottom) {
        virtualScrollTop = getMaxScrollTop();
      } else if (totalScrollDelta !== 0 && shouldCompensateScrollTop()) {
        virtualScrollTop = clamp(virtualScrollTop + totalScrollDelta, 0, getMaxScrollTop());
      }
      forceRender = true;
      scheduleRender();
    },
  });

  let instance!: GridInstance<Row> & {
    getDiagnostics?: () => GridRenderDiagnostics;
    setRowPositionMode?: (mode: RowPositionMode) => void;
    getPaginationSlotHost?: () => HTMLDivElement;
    setRemoteMode?: (remote: { remoteFilter?: boolean; remoteSort?: boolean }) => void;
  };

  const gridProxy: GridInstance<Row> = {
    use: (p) => instance.use(p),
    on: subscribe,
    getData: () => instance.getData(),
    getDisplayData: () => instance.getDisplayData(),
    setData: (r) => instance.setData(r),
    updateRow: (k, p, s) => instance.updateRow(k, p, s),
    refreshRows: (k) => instance.refreshRows(k),
    applyTransaction: (t) => instance.applyTransaction(t),
    getRecordset: () => instance.getRecordset(),
    revertData: (k) => instance.revertData(k),
    setColumns: (c) => instance.setColumns(c),
    getColumnState: () => instance.getColumnState(),
    applyColumnState: (s) => instance.applyColumnState(s),
    validate: (k, opts) => instance.validate(k, opts),
    clearValidation: (k) => instance.clearValidation(k),
    getValidationErrors: () => instance.getValidationErrors(),
    toggleRowExpand: (k, e) => instance.toggleRowExpand(k, e),
    expandAllRows: () => instance.expandAllRows(),
    collapseAllRows: () => instance.collapseAllRows(),
    getExpandedRowKeys: () => instance.getExpandedRowKeys(),
    setPinnedTopRows: (r) => instance.setPinnedTopRows(r),
    setPinnedBottomRows: (r) => instance.setPinnedBottomRows(r),
    setScrollbarXPosition: (pos) => instance.setScrollbarXPosition(pos),
    reorderColumn: (s, t, p) => instance.reorderColumn(s, t, p),
    setGrouping: (cfg) => instance.setGrouping(cfg),
    toggleGroup: (k, e) => instance.toggleGroup(k, e),
    expandAllGroups: () => instance.expandAllGroups(),
    collapseAllGroups: () => instance.collapseAllGroups(),
    scrollToCell: (k, c) => instance.scrollToCell(k, c),
    toggleMaximize: (f) => instance.toggleMaximize(f),
    getExportData: () => instance.getExportData(),
    isRowSelected: (k) => instance.isRowSelected(k),
    toggleRowSelection: (k, c) => instance.toggleRowSelection(k, c),
    toggleAllSelection: (c) => instance.toggleAllSelection(c),
    clearSelection: () => instance.clearSelection(),
    getSelectionState: () => instance.getSelectionState(),
    getSelectedRows: () => instance.getSelectedRows(),
    getRadioRowKey: () => instance.getRadioRowKey(),
    getRadioRow: () => instance.getRadioRow(),
    setRadioRowKey: (k) => instance.setRadioRowKey(k),
    clearRadio: () => instance.clearRadio(),
    getSelectedRange: () => instance.getSelectedRange(),
    setSelectedRange: (r) => instance.setSelectedRange(r),
    copySelection: (opts) => instance.copySelection(opts),
    setClipboardConfig: (cfg) => instance.setClipboardConfig(cfg),
    toggleTreeNode: (k, e) => instance.toggleTreeNode(k, e),
    expandAllTreeNodes: () => instance.expandAllTreeNodes(),
    collapseAllTreeNodes: () => instance.collapseAllTreeNodes(),
    getExpandedTreeKeys: () => instance.getExpandedTreeKeys(),
      getScrollPosition: () => instance.getScrollPosition(),
    setScrollPosition: (p) => instance.setScrollPosition(p),
    undo: () => instance.undo(),
    redo: () => instance.redo(),
    getHistoryState: () => instance.getHistoryState(),
    clearHistory: () => instance.clearHistory(),
    openSearch: (q) => instance.openSearch(q),
    closeSearch: () => instance.closeSearch(),
    find: (q, opts) => instance.find(q, opts),
    findNext: () => instance.findNext(),
    findPrev: () => instance.findPrev(),
    replaceActive: (rep) => instance.replaceActive(rep),
    replaceAll: (rep) => instance.replaceAll(rep),
    flashCells: (targets) => instance.flashCells(targets),
    setHighlightCrosshair: (enabled) => instance.setHighlightCrosshair(enabled),
    getStatusBarSummary: () => instance.getStatusBarSummary(),
    setTheme: (theme) => instance.setTheme(theme),
    getTheme: () => instance.getTheme(),
    setLoading: (loading) => instance.setLoading(loading),
    isLoading: () => instance.isLoading(),
    setDensity: (density) => instance.setDensity(density),
    setThemeTokens: (tokens) => instance.setThemeTokens(tokens),
    setHeight: (height) => instance.setHeight(height),
    setStickyHeader: (stickyHeader) => instance.setStickyHeader(stickyHeader),
    setShowHeader: (show) => instance.setShowHeader(show),
    setShowErrorTooltip: (show) => instance.setShowErrorTooltip(show),
    setEditIcon: (editIcon) => instance.setEditIcon(editIcon),
    setColumnDefaults: (defaults) => instance.setColumnDefaults(defaults),
    setShowOverflow: (mode) => instance.setShowOverflow(mode),
    setShowHeaderOverflow: (mode) => instance.setShowHeaderOverflow(mode),
    setStripe: (enabled) => instance.setStripe(enabled),
    setBorder: (border) => instance.setBorder(border),
    setLocale: (locale) => instance.setLocale(locale),
    getSorts: () => instance.getSorts(),
    setFilter: (colId, val) => instance.setFilter(colId, val),
    setFilters: (filters) => instance.setFilters(filters),
    clearFilters: (colId) => instance.clearFilters(colId),
    getFilters: () => instance.getFilters(),
    getPagination: () => instance.getPagination(),
    setPagination: (patch) => instance.setPagination(patch),
    destroy: () => instance.destroy(),
  };

  const emitHistoryChange = (): void => {
    emit("history-change", historyModel.getSnapshot());
  };

  const triggerFlashCells = (targets: ReadonlyArray<{ rowKey: RowKey; colId: string }>): void => {
    if (!flashEnabled || targets.length === 0 || destroyed) return;
    for (let i = 0; i < targets.length; i++) {
      const t = targets[i]!;
      const el = rowPool.getCellElement(t.rowKey, t.colId);
      const cellEl = el?.closest<HTMLElement>(".ut-cell");
      if (!cellEl) continue;
      if (cellEl.classList.contains("is-cell-flash")) {
        cellEl.classList.remove("is-cell-flash");
        void cellEl.offsetWidth;
      }
      cellEl.classList.add("is-cell-flash");
      flashedCellEls.add(cellEl);
    }
    if (flashedCellEls.size === 0) return;
    if (cellFlashTimer !== null) window.clearTimeout(cellFlashTimer);
    cellFlashTimer = window.setTimeout(() => {
      cellFlashTimer = null;
      if (destroyed) return;
      for (const el of flashedCellEls) {
        el.classList.remove("is-cell-flash");
      }
      flashedCellEls.clear();
    }, flashDurationMs);
  };

  const computeStatusBarSummary = (): StatusBarSummary => {
    const selState = selectionModel.getState();
    const bounds = rangeController.getNormalizedBounds();
    if (!bounds) {
      return {
        totalRows: displayRows.length,
        selectedRows: selState.selectedCount,
        rangeCellCount: 0,
        numericCount: 0,
        sum: null,
        avg: null,
        min: null,
        max: null,
        sampled: false,
      };
    }

    const displayCols = columnModel.getDisplayColumns();
    let rangeCellCount = 0;
    let numericCount = 0;
    let sum = 0;
    let min = Number.POSITIVE_INFINITY;
    let max = Number.NEGATIVE_INFINITY;
    let sampled = false;

    outer: for (let r = bounds.minRow; r <= bounds.maxRow; r++) {
      const item = getDataAtRenderIndex(r);
      if (!item) continue;
      for (let c = bounds.minCol; c <= bounds.maxCol; c++) {
        if (rangeCellCount >= statusBarMaxSample) {
          sampled = true;
          break outer;
        }
        const col = displayCols[c];
        if (!col || isUtilityCol(col)) continue;
        rangeCellCount++;
        const raw = col.def.field ? getValueByPath(item.row, col.def.field) : undefined;
        let numVal: number | null = null;
        if (isNumber(raw) && Number.isFinite(raw)) {
          numVal = raw;
        } else if (isString(raw)) {
          const trimmed = raw.trim();
          if (trimmed !== "" && /^-?\d+(\.\d+)?$/.test(trimmed)) {
            const parsed = Number(trimmed);
            if (Number.isFinite(parsed)) numVal = parsed;
          }
        }
        if (numVal !== null) {
          numericCount++;
          sum += numVal;
          if (numVal < min) min = numVal;
          if (numVal > max) max = numVal;
        }
      }
    }

    return {
      totalRows: displayRows.length,
      selectedRows: selState.selectedCount,
      rangeCellCount,
      numericCount,
      sum: numericCount > 0 ? Number(sum.toFixed(4)) : null,
      avg: numericCount > 0 ? Number((sum / numericCount).toFixed(4)) : null,
      min: numericCount > 0 ? min : null,
      max: numericCount > 0 ? max : null,
      sampled,
    };
  };

  const refreshStatusBar = (): void => {
    if (!statusBarEnabled || destroyed) return;
    statusBarRenderer.render(computeStatusBarSummary());
  };

  const emitCheckboxChange = (meta?: {
    checked?: boolean;
    row?: Row;
    rowKey?: RowKey;
    isAll?: boolean;
  }): void => {
    emit("checkbox-change", { state: selectionModel.getState(), ...meta });
    refreshStatusBar();
  };

  const emitRadioChange = (): void => {
    const key = selectionModel.getRadioKey();
    const item = key !== null ? getDataAtRenderIndex(rowIndexMap.get(key) ?? -1) : null;
    emit("radio-change", {
      rowKey: key,
      row: item?.row ?? null,
    });
  };

  let cancelActiveAsyncSearch: (() => void) | null = null;
  const cancelAsyncSearch = (): void => {
    if (cancelActiveAsyncSearch) {
      cancelActiveAsyncSearch();
      cancelActiveAsyncSearch = null;
    }
  };
  const distinctOptionsCache = new Map<string, ColumnFilterOption[]>();
  let distinctOptionsCacheVersion = -1;

  const filterPopoverController = new FilterPopoverController<Row>({
    rootEl,
    getColumn: (colId) => columnModel.getColumn(colId),
    getFilterValue: (colId) => filterModel.getFilter(colId),
    getDistinctOptions: (col) => {
      if (distinctOptionsCacheVersion !== dataVersion) {
        distinctOptionsCache.clear();
        distinctOptionsCacheVersion = dataVersion;
      }
      const cached = distinctOptionsCache.get(col.colId);
      if (cached) return cached;
      const computed = filterModel.collectDistinctOptions(sourceRows, col);
      distinctOptionsCache.set(col.colId, computed);
      return computed;
    },
    getLocale: () => currentLocale,
    getPopupLayerOptions,
    onApply: (colId, val) => {
      instance.setFilter(colId, val);
    },
  });

  const toggleColumnSort = (colId: string, shiftKey: boolean): void => {
    const col = columnModel.getColumn(colId);
    if (!col?.sortable) return;
    const existingIdx = sorts.findIndex((s) => s.colId === colId);
    const currentOrder = existingIdx >= 0 ? sorts[existingIdx]!.order : null;
    const nextOrder: "asc" | "desc" | null =
      currentOrder === null ? "asc" : currentOrder === "asc" ? "desc" : null;

    if (!shiftKey) {
      sorts = nextOrder ? [{ colId, order: nextOrder }] : [];
    } else if (existingIdx >= 0) {
      if (nextOrder) sorts[existingIdx] = { colId, order: nextOrder };
      else sorts.splice(existingIdx, 1);
    } else if (nextOrder) {
      sorts = [...sorts, { colId, order: nextOrder }];
    }

    sortVersion += 1;
    let didResetPage = false;
    if (shouldResetPaginationOn("sort") && paginationCurrentPage !== 1) {
      paginationCurrentPage = 1;
      didResetPage = true;
    }
    applySortAndRebuild(true);
    emit("sort-change", { sorts: [...sorts], triggerColId: colId, order: nextOrder });
    if (didResetPage) {
      const snap = getPaginationSnapshot();
      emit("page-change", {
        currentPage: snap.currentPage,
        pageSize: snap.pageSize,
        total: snap.total,
        pageCount: snap.pageCount,
        reason: "reset",
      });
    }
    renderSync();
  };

  const getSelectionColumnKind = (): "checkbox" | "radio" | null => {
    const cols = columnModel.getDisplayColumns();
    for (let i = 0; i < cols.length; i++) {
      const t = cols[i]!.def.type;
      if (t === "checkbox" || t === "radio") return t;
    }
    return null;
  };

  const headerRenderer = new HeaderRenderer<Row>({
    headerEl,
    grid: gridProxy,
    getLocale: () => currentLocale,
    headerCellClassName: options.headerCellClassName,
    getHeaderOverflowSpec: (col) =>
      getHeaderOverflowSpec(col.def, currentShowHeaderOverflow, options.tooltip),
    onToggleAllSelection: () => {
      instance.toggleAllSelection();
    },
    onFilterClick: (colId, anchorEl) => {
      cellTooltipController.hide();
      filterPopoverController.toggle(colId, anchorEl);
    },
    onSortClick: toggleColumnSort,
    getColumnMinWidth: (colId) => columnModel.getColumn(colId)?.minWidth ?? 40,
    onColumnResize: (colId, nextWidth) => {
      focusExpandController.close();
      const appliedWidth = columnModel.resizeColumn(colId, nextWidth);
      invalidateAutoRowHeights();
      layoutVersion += 1;
      forceRender = true;
      renderSync();
      return appliedWidth;
    },
  });

  const treeIndentSize = options.tree?.indentSize ?? 18;

  const cellBridge: CellRenderBridge<Row> = {
    gridId,
    grid: gridProxy,
    hasAnyErrors: () => validationModel.getErrorCount() > 0,
    getErrors: (rowKey) => validationModel.getRowErrors(rowKey),
    isRowSelected: (rowKey) => selectionModel.isSelected(rowKey),
    isRowCheckable: (rowKey) => selectionModel.isKeyCheckable(rowKey),
    toggleRowSelection: (rowKey, checked) => {
      instance.toggleRowSelection(rowKey, checked);
    },
    getRadioRowKey: () => selectionModel.getRadioKey(),
    setRadioRowKey: (rowKey) => {
      instance.setRadioRowKey(rowKey);
    },
    get treeColId() {
      return findTreeColId();
    },
    treeIndentSize,
    getTreeMeta: (rowKey) => (treeModel.isActive() ? treeModel.getMeta(rowKey) : null),
    toggleTreeNode: (rowKey) => {
      instance.toggleTreeNode(rowKey);
    },
    isRowExpanded: (rowKey) => expandedRowKeys.has(rowKey),
    isRowExpandable: (row, dataIndex) => isRowExpandable(row, dataIndex),
    toggleRowExpand: (rowKey) => {
      instance.toggleRowExpand(rowKey);
    },
    getSeqStartIndex: () =>
      paginationEnabled && paginationAutoSeq
        ? (paginationCurrentPage - 1) * paginationPageSize + 1
        : 1,
    toggleGroup: (groupKey) => {
      instance.toggleGroup(groupKey);
    },
    isCellCoveredBySpan: spanLayerRenderer
      ? (renderIdx, colId) => spanLayerRenderer.isCellCovered(renderIdx, colId)
      : undefined,
    hasDirtyCells: showDirtyIndicator ? () => historyModel.hasDirtyCells() : undefined,
    isCellDirty: showDirtyIndicator
      ? (rowKey, colId) => historyModel.isCellDirty(rowKey, colId)
      : undefined,
    hasSearchMatches: searchEnabled ? () => searchModel.hasMatches() : undefined,
    getSearchMatchState: searchEnabled
      ? (rowKey, colId) => searchModel.getMatchState(rowKey, colId)
      : undefined,
    getCrosshairColId: () => (crosshairEnabled ? activeCrosshairColId : null),
    getCellRangeFlags: (rowIndex, colId): CellRangeFlags | null =>
      rangeController.getCellFlags(rowIndex, colId),
    getSpanRangeFlags: (rowStart, rowEnd, colStart, colEnd): CellRangeFlags | null =>
      rangeController.getSpanFlags(rowStart, rowEnd, colStart, colEnd),
    setValue: (row, rowKey, dataIndex, colId, field, value) => {
      const renderIdx = rowIndexMap.get(rowKey);
      const latestItem = renderIdx !== undefined ? getDataAtRenderIndex(renderIdx) : null;
      const currentRow = latestItem?.row ?? row;
      const oldValue = getValueByPath(currentRow, field);
      if (oldValue === value) return;
      recordOriginalField(rowKey, field, oldValue);
      const nextRow = applyImmutableRowPatch(rowKey, currentRow, [[field, value]]);
      if (!insertedKeys.has(rowKey)) {
        updatedRowMap.set(rowKey, nextRow);
      }
      invalidateMeasuredRow(renderIdx, rowKey);
      historyModel.record([{ rowKey, colId, field, oldValue, newValue: value }]);
      if (undoRedoEnabled) emitHistoryChange();
      rowPool.markRowDirty(rowKey);
      dataVersion += 1;
      forceRender = true;
      emit("row-change", {
        row: nextRow,
        rowKey,
        rowIndex: dataIndex,
        changes: [{ field, oldValue, newValue: value, colId }],
        source: "user",
      });
      revalidateRowIfNeeded(nextRow, dataIndex, rowKey);
      renderSync();
      triggerFlashCells([{ rowKey, colId }]);
      refreshStatusBar();
    },
    setValues: (row, rowKey, dataIndex, colId, patch) => {
      const renderIdx = rowIndexMap.get(rowKey);
      const latestItem = renderIdx !== undefined ? getDataAtRenderIndex(renderIdx) : null;
      const currentRow = latestItem?.row ?? row;
      const changes: FieldChange[] = [];
      const histBatch: HistoryFieldChange[] = [];
      const fieldUpdates: Array<[string, unknown]> = [];
      const entries = Object.entries(patch as Record<string, unknown>);
      for (let i = 0; i < entries.length; i++) {
        const [field, newValue] = entries[i]!;
        const oldValue = getValueByPath(currentRow, field);
        if (oldValue !== newValue) {
          recordOriginalField(rowKey, field, oldValue);
          fieldUpdates.push([field, newValue]);
          changes.push({ field, oldValue, newValue, colId });
          histBatch.push({ rowKey, colId, field, oldValue, newValue });
        }
      }
      if (changes.length === 0) return;
      const nextRow = applyImmutableRowPatch(rowKey, currentRow, fieldUpdates);
      if (!insertedKeys.has(rowKey)) {
        updatedRowMap.set(rowKey, nextRow);
      }
      invalidateMeasuredRow(renderIdx, rowKey);
      historyModel.record(histBatch);
      if (undoRedoEnabled) emitHistoryChange();
      rowPool.markRowDirty(rowKey);
      dataVersion += 1;
      forceRender = true;
      emit("row-change", {
        row: nextRow,
        rowKey,
        rowIndex: dataIndex,
        changes,
        source: "user",
      });
      revalidateRowIfNeeded(nextRow, dataIndex, rowKey);
      renderSync();
      triggerFlashCells([{ rowKey, colId }]);
      refreshStatusBar();
    },
    cellClassName: options.cellClassName,
    cellStyle: options.cellStyle,
    getCellOverflowSpec: (col) =>
      getCellOverflowSpec(col.def, currentShowOverflow, options.tooltip),
  };

  const syncScrollbars = (
    bodyViewportHeight: number,
    totalWidth: number,
    scrollLeft = currentScrollLeft,
  ): void => {
    const autoHeightMode = isAutoHeightMode();
    const virtualHeight = virtualEngine.getVirtualHeight();
    const hasY = !autoHeightMode && virtualHeight > bodyViewportHeight + 1;
    const hasX = totalWidth > viewportWidth + 1;
    const yStart = headerHeight + pinnedTopHeight + stickyGroupBarHeight;
    const stickyTopOffset = scrollController.getStickyTop();
    const bottomStickyInset = scrollController.getBottomStickyInset();
    const paginationBottomInset = scrollController.getPaginationBottomInset();
    const xTopOffset = headerHeight + stickyTopOffset + 1;
    const statusBarH = statusBarRenderer.getHeight();
    const paginationH = paginationBar.getHeight();
    paginationBar.setStickyOffset(paginationBottomInset);
    const bottomBarsH = statusBarH + paginationH;
    const isPaginationStickyActive = paginationH > 0 && paginationBottomInset > 0;
    statusBarRenderer.setStickyOffset(isPaginationStickyActive ? paginationBottomInset : 0);
    const xBottomBase = isPaginationStickyActive
      ? paginationBottomInset + bottomBarsH
      : bottomBarsH;
    const isPaginationStickyMode = paginationEnabled && Boolean(paginationSticky) && paginationH > 0;
    const isBottomSticky =
      scrollbarXPosition === "bottom" &&
      (bottomStickyInset > bottomBarsH || isPaginationStickyActive || isPaginationStickyMode);
    const xBottomOffset = Math.max(bottomBarsH, bottomStickyInset, xBottomBase);
    const yInsetEnd =
      scrollbarXPosition === "top"
        ? Math.max(pinnedBottomHeight + bottomBarsH + 3, bottomStickyInset + 3)
        : Math.max(pinnedBottomHeight + bottomBarsH + 3, xBottomOffset + (hasX ? 16 : 3));

    scrollbarY.update({
      scrollOffset: virtualScrollTop,
      contentSize: virtualHeight,
      viewportSize: autoHeightMode ? virtualHeight : bodyViewportHeight,
      insetStart:
        viewportTopOffset + yStart + (scrollbarXPosition === "top" && hasX ? 14 : 3) + stickyTopOffset,
      insetEnd: yInsetEnd,
      trackSize: viewportTopOffset + yStart + bodyViewportHeight + pinnedBottomHeight + bottomBarsH,
    });

    scrollbarX.update({
      scrollOffset: scrollLeft,
      contentSize: totalWidth,
      viewportSize: viewportWidth,
      insetStart: isBottomSticky ? 0 : 3,
      insetEnd: isBottomSticky ? 0 : (hasY ? 14 : 3),
      trackSize: viewportWidth,
      position: scrollbarXPosition,
      crossAxisOffset: scrollbarXPosition === "top" ? xTopOffset : xBottomOffset,
      sticky: isBottomSticky,
    });
  };

  const scrollController = new ScrollController({
    rootEl,
    bodyEl,
    headerEl,
    pinnedTopEl,
    stickyGroupEl,
    getStickyHeaderConfig: () => currentStickyHeader,
    getPaginationStickyConfig: () => (paginationEnabled ? paginationSticky : undefined),
    isAutoHeightMode,
    getScrollbarXPosition: () => scrollbarXPosition,
    getHeaderHeight: () => headerHeight,
    getPinnedTopHeight: () => pinnedTopHeight + stickyGroupBarHeight,
    onAfterStickySync: () => {
      syncScrollbars(getBodyViewportHeight(), columnModel.totalWidth);
    },
    onExternalViewportChange: (autoWindow) => {
      externalAutoWindow = autoWindow;
      try {
        renderSync();
      } finally {
        externalAutoWindow = null;
      }
    },
  });

  const resetScrollTopForPagination = (): void => {
    if (!paginationAutoScrollTop) return;
    virtualScrollTop = 0;
    if (isAutoHeightMode()) {
      scrollController.scrollToRootTopIfNeeded();
    }
  };

  const syncStickyGroupBar = (anchorRowIndex: number): void => {
    if (!groupModel.isActive() || !groupModel.isStickyHeaderEnabled()) {
      if (stickyGroupBarHeight !== 0 || stickyGroupEl.style.display !== "none") {
        stickyGroupEl.style.display = "none";
        stickyGroupBarHeight = 0;
        activeStickyGroupKey = null;
        lastStickyGroupKey = null;
      }
      return;
    }

    const info = groupModel.findActiveStickyGroup(anchorRowIndex);
    const show = Boolean(info && anchorRowIndex > info.renderIndex);
    if (!show || !info) {
      if (stickyGroupEl.style.display !== "none") {
        stickyGroupEl.style.display = "none";
        stickyGroupBarHeight = 0;
        activeStickyGroupKey = null;
        lastStickyGroupKey = null;
      }
      return;
    }

    stickyGroupBarHeight = groupModel.getGroupRowHeight();
    if (stickyGroupEl.style.display !== "") {
      stickyGroupEl.style.display = "";
      stickyGroupEl.style.height = `${stickyGroupBarHeight}px`;
    }
    activeStickyGroupKey = info.header.groupKey;
    if (lastStickyGroupKey !== info.header.groupKey) {
      lastStickyGroupKey = info.header.groupKey;
      stickyGroupBarInner.style.paddingLeft = `${12 + info.header.level * 18}px`;
      if (stickyGroupTitleNode.nodeValue !== info.header.label) {
        stickyGroupTitleNode.nodeValue = info.header.label;
      }
      const entriesAgg = Object.entries(info.header.aggValues);
      if (entriesAgg.length === 0) {
        if (stickyGroupAggEl.childElementCount > 0) stickyGroupAggEl.textContent = "";
      } else {
        while (stickyGroupAggEl.children.length < entriesAgg.length) {
          const pill = document.createElement("span");
          pill.className = "ut-group-agg-pill";
          pill.appendChild(document.createTextNode(""));
          stickyGroupAggEl.appendChild(pill);
        }
        for (let a = 0; a < stickyGroupAggEl.children.length; a++) {
          const pill = stickyGroupAggEl.children[a] as HTMLElement;
          const pair = entriesAgg[a];
          if (!pair) {
            pill.style.display = "none";
          } else {
            pill.style.display = "";
            const txt = `${pair[0]}: ${String(pair[1])}`;
            const tn = pill.firstChild;
            if (tn && tn.nodeType === 3 && tn.nodeValue !== txt) {
              tn.nodeValue = txt;
            }
          }
        }
      }
    }
  };

  const syncEmptyState = (isEmptyNow: boolean): void => {
    if (!isEmptyNow) {
      if (!emptyEl.hidden) {
        emptyEl.hidden = true;
      }
      if (bodyEl.style.minHeight !== "") {
        bodyEl.style.minHeight = "";
      }
      if (emptyMounted && options.emptyRenderer && !options.emptyRenderer.reuseOnRecycle) {
        options.emptyRenderer.unmount?.(emptyEl);
        emptyEl.textContent = "";
        emptyMounted = false;
      }
      emptyLastKey = "";
      return;
    }

    const filtered = filterModel.hasActiveFilters();
    if (bodyEl.style.minHeight !== "180px") {
      bodyEl.style.minHeight = "180px";
    }
    if (emptyEl.hidden) {
      emptyEl.hidden = false;
    }

    if (options.emptyRenderer) {
      const params = { filtered, grid: gridProxy };
      if (emptyMounted && options.emptyRenderer.reuseOnRecycle) {
        options.emptyRenderer.update?.(emptyEl, params);
      } else {
        if (emptyMounted) {
          options.emptyRenderer.unmount?.(emptyEl);
        }
        emptyEl.textContent = "";
        options.emptyRenderer.mount(emptyEl, params);
        emptyMounted = true;
      }
      return;
    }

    const msg = filtered ? currentLocale.emptyFilteredText : currentLocale.emptyText;
    const key = `${filtered ? 1 : 0}|${msg}`;
    if (emptyLastKey !== key) {
      emptyLastKey = key;
      emptyEl.innerHTML =
        '<div class="ut-empty-box">' +
        '<svg class="ut-empty-icon" viewBox="0 0 48 48" width="40" height="40" aria-hidden="true">' +
        '<rect x="7" y="10" width="34" height="28" rx="4" fill="none" stroke="currentColor" stroke-width="2" opacity="0.55"/>' +
        '<path d="M7 18h34M16 10v28M23 26h11M23 32h7" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" opacity="0.45"/>' +
        "</svg>" +
        `<span class="ut-empty-text"></span>` +
        "</div>";
      const span = emptyEl.querySelector(".ut-empty-text");
      if (span) span.textContent = msg;
    }
  };

  const renderSync = (): void => {
    if (destroyed) return;
    renderPending = false;

    const autoHeightMode = isAutoHeightMode();
    const totalVirtualHeight = virtualEngine.getVirtualHeight();
    const renderCount = getRenderCount();
    if (autoHeightMode && renderCount > 0) {
      const targetBodyPx = `${Math.max(1, Math.round(totalVirtualHeight))}px`;
      if (lastAutoBodyHeightPx !== targetBodyPx) {
        bodyEl.style.height = targetBodyPx;
        lastAutoBodyHeightPx = targetBodyPx;
        scrollController.scheduleSync();
      }
    } else if (lastAutoBodyHeightPx !== "") {
      bodyEl.style.height = "";
      lastAutoBodyHeightPx = "";
      scrollController.scheduleSync();
    }

    const bodyViewportHeight = getBodyViewportHeight();
    const scrollLeft = currentScrollLeft;

    const totalWidth = columnModel.totalWidth;
    const maxScrollLeft = Math.max(0, totalWidth - viewportWidth);
    const scrolledLeft = scrollLeft > 1;
    const scrolledRight = maxScrollLeft - scrollLeft > 1;

    if (scrolledLeft !== lastScrolledLeft) {
      rootEl.classList.toggle("is-scrolled-left", scrolledLeft);
      lastScrolledLeft = scrolledLeft;
    }
    if (scrolledRight !== lastScrolledRight) {
      rootEl.classList.toggle("is-scrolled-right", scrolledRight);
      lastScrolledRight = scrolledRight;
    }

    const avgRowHeight = Math.max(
      36,
      virtualEngine.getVirtualHeight() / Math.max(1, getRenderCount()),
    );
    const overscan = Math.max(
      2,
      Math.min(autoHeightMode ? 5 : 4, Math.ceil(220 / avgRowHeight)),
    );
    const autoWindow = autoHeightMode
      ? (externalAutoWindow ?? scrollController.getAutoViewportWindow(totalVirtualHeight))
      : null;
    const yRange =
      autoWindow && !autoWindow.inViewport
        ? {
            startIndex: 0,
            endIndex: -1,
            virtualScrollTop: 0,
            anchorRowIndex: 0,
            anchorOffset: 0,
          }
        : virtualEngine.computeYRangeDirect(
            autoWindow ? autoWindow.top : virtualScrollTop,
            autoWindow ? autoWindow.height : bodyViewportHeight,
            overscan,
          );
    if (!autoHeightMode) {
      virtualScrollTop = yRange.virtualScrollTop;
    }
    const localOffsetBase = autoHeightMode ? 0 : yRange.virtualScrollTop;
    const activeWindowTop = autoWindow
      ? (autoWindow.inViewport ? Math.round(autoWindow.top) : -1)
      : virtualScrollTop;
    lastAnchorRowIndex = yRange.anchorRowIndex;

    const xRange = columnModel.getVisibleCenterRange(scrollLeft, viewportWidth || 1000, 2);

    const yRangeChanged = yRange.startIndex !== lastStartRow || yRange.endIndex !== lastEndRow;
    const xRangeChanged = xRange.startIndex !== lastStartCol || xRange.endIndex !== lastEndCol;
    const layoutChanged = layoutVersion !== lastLayoutVersion;
    const dataChanged = dataVersion !== lastDataVersion;
    const sortChanged = sortVersion !== lastSortVersion;
    const filterChanged = filterVersion !== lastFilterVersion;
    const selectionChanged = selectionVersion !== lastSelectionVersion;
    const rangeVersion = rangeController.getVersion();
    const rangeChanged = rangeVersion !== lastRangeVersion;
    const pinnedChanged = pinnedVersion !== lastPinnedVersion;
    const scrollTopChanged = autoHeightMode
      ? activeWindowTop !== lastAutoWindowTop
      : virtualScrollTop !== lastRenderedScrollTop;

    // 滚动热路径短路：可见区间与版本均未变化时，仅轻量同步局部 Y 偏移、框选态与滑块位置
    if (
      !forceRender &&
      !yRangeChanged &&
      !xRangeChanged &&
      !layoutChanged &&
      !dataChanged &&
      !sortChanged &&
      !filterChanged &&
      !selectionChanged &&
      !pinnedChanged
    ) {
      if (scrollTopChanged || scrollLeft !== lastRenderedScrollLeft) {
        focusExpandController.onScroll();
        filterPopoverController.close();
        errorTooltipController.hide();
        cellTooltipController.hide();
      }
      syncStickyGroupBar(yRange.anchorRowIndex);
      if (rangeChanged) {
        rowPool.updateRangeClassesOnly(cellBridge);
        spanLayerRenderer?.updateRangeClassesOnly(cellBridge);
        lastRangeVersion = rangeVersion;
      }
      if (scrollTopChanged) {
        if (!autoHeightMode) {
          rowPool.updatePositionsOnly((idx) =>
            virtualEngine.getRowLocalY(idx, localOffsetBase),
          );
          lastRenderedScrollTop = virtualScrollTop;
        } else {
          lastAutoWindowTop = activeWindowTop;
        }
      }
      lastRenderedScrollLeft = scrollLeft;
      syncScrollbars(bodyViewportHeight, totalWidth, scrollLeft);
      return;
    }

    if (scrollTopChanged || scrollLeft !== lastRenderedScrollLeft || dataChanged || filterChanged) {
      focusExpandController.onScroll();
      filterPopoverController.close();
      errorTooltipController.hide();
      cellTooltipController.hide();
    }
    syncStickyGroupBar(yRange.anchorRowIndex);

    forceRender = false;
    lastStartRow = yRange.startIndex;
    lastEndRow = yRange.endIndex;
    lastStartCol = xRange.startIndex;
    lastEndCol = xRange.endIndex;
    lastLayoutVersion = layoutVersion;
    lastDataVersion = dataVersion;
    lastSortVersion = sortVersion;
    lastFilterVersion = filterVersion;
    lastSelectionVersion = selectionVersion;
    lastRangeVersion = rangeVersion;
    lastPinnedVersion = pinnedVersion;
    if (autoHeightMode) {
      lastAutoWindowTop = activeWindowTop;
    } else {
      lastRenderedScrollTop = virtualScrollTop;
    }
    lastRenderedScrollLeft = scrollLeft;

    const totalWidthPx = `${totalWidth}px`;
    if (lastCanvasWidth !== totalWidthPx) {
      canvasEl.style.width = totalWidthPx;
      lastCanvasWidth = totalWidthPx;
    }

    const leftCols = columnModel.getLeftColumns();
    const centerCols = columnModel.getCenterColumns();
    const rightCols = columnModel.getRightColumns();
    const headerRowDepth = showHeaderEnabled ? columnModel.maxHeaderDepth : 0;
    const totalRenderRows = getRenderCount();
    const nextAriaRows = String(totalRenderRows + headerRowDepth);
    if (lastAriaRowCount !== nextAriaRows) {
      rootEl.setAttribute("aria-rowcount", nextAriaRows);
      lastAriaRowCount = nextAriaRows;
    }
    const nextAriaCols = String(leftCols.length + centerCols.length + rightCols.length);
    if (lastAriaColCount !== nextAriaCols) {
      rootEl.setAttribute("aria-colcount", nextAriaCols);
      lastAriaColCount = nextAriaCols;
    }

    const shouldRenderHeader =
      xRangeChanged || layoutChanged || sortChanged || filterChanged || selectionChanged;
    if (showHeaderEnabled && shouldRenderHeader) {
      const maxHeaderDepth = columnModel.maxHeaderDepth;
      headerRenderer.render({
        totalWidth,
        leftCols,
        centerCols,
        rightCols,
        startCol: xRange.startIndex,
        endCol: xRange.endIndex,
        leftSpacerWidth: xRange.leftSpacerWidth,
        rightSpacerWidth: xRange.rightSpacerWidth,
        sorts,
        activeFilterColIds: filterModel.hasActiveFilters()
          ? filterModel.getActiveColIdSet()
          : undefined,
        selectionHeaderState: selectionModel.getState().headerState,
        maxHeaderDepth,
        leftGroups:
          maxHeaderDepth > 1 ? columnModel.getHeaderGroups("left") : undefined,
        centerGroups:
          maxHeaderDepth > 1
            ? columnModel.getHeaderGroups("center", xRange.startIndex, xRange.endIndex)
            : undefined,
        rightGroups:
          maxHeaderDepth > 1 ? columnModel.getHeaderGroups("right") : undefined,
      });
    }

    const hasPinnedSection =
      pinnedTopRows.length > 0 || pinnedBottomRows.length > 0 || Boolean(options.showSummary);
    if (hasPinnedSection && (xRangeChanged || layoutChanged || dataChanged || pinnedChanged)) {
      pinnedRowRenderer.render({
        pinnedTopRows,
        pinnedBottomRows,
        showSummary: Boolean(options.showSummary),
        summaryLabel: options.summaryLabel ?? "合计",
        dataRows: displayRows,
        dataVersion,
        layoutVersion,
        totalWidth,
        displayCols: columnModel.getDisplayColumns(),
        leftCols,
        centerCols,
        rightCols,
        startCol: xRange.startIndex,
        endCol: xRange.endIndex,
        leftSpacerWidth: xRange.leftSpacerWidth,
        rightSpacerWidth: xRange.rightSpacerWidth,
        getRowKey: getRowKey,
        bridge: cellBridge,
        forceUpdate: layoutChanged || dataChanged || pinnedChanged,
      });
    } else if (!hasPinnedSection && (pinnedTopHeight > 0 || pinnedBottomHeight > 0)) {
      pinnedRowRenderer.render({
        pinnedTopRows: [],
        pinnedBottomRows: [],
        showSummary: false,
        summaryLabel: options.summaryLabel ?? "合计",
        dataRows: displayRows,
        dataVersion,
        layoutVersion,
        totalWidth,
        displayCols: columnModel.getDisplayColumns(),
        leftCols,
        centerCols,
        rightCols,
        startCol: xRange.startIndex,
        endCol: xRange.endIndex,
        leftSpacerWidth: xRange.leftSpacerWidth,
        rightSpacerWidth: xRange.rightSpacerWidth,
        getRowKey: getRowKey,
        bridge: cellBridge,
        forceUpdate: true,
      });
      pinnedTopHeight = 0;
      pinnedBottomHeight = 0;
    }

    syncScrollbars(bodyViewportHeight, totalWidth, scrollLeft);

    if (spanLayerRenderer && options.spanMethod) {
      spanLayerRenderer.render({
        spanMethod: options.spanMethod,
        rows: renderedRows,
        entries: renderEntries,
        startRow: yRange.startIndex,
        endRow: yRange.endIndex,
        totalCount: getRenderCount(),
        getRowKey: getRowKey,
        getRowY: (idx) => virtualEngine.getRowLocalY(idx, localOffsetBase),
        getRowHeight: (idx) => virtualEngine.getRowHeight(idx),
        leftCols,
        centerCols,
        rightCols,
        startCol: xRange.startIndex,
        endCol: xRange.endIndex,
        leftTotalWidth: columnModel.leftTotalWidth,
        rightTotalWidth: columnModel.rightTotalWidth,
        totalWidth,
        getColumnOffset: (colId) => columnModel.getColumnOffset(colId),
        bridge: cellBridge,
      });
    } else if (spanLayerRenderer) {
      spanLayerRenderer.clear();
    }

    rowPool.renderRange({
      rows: renderedRows,
      entries: renderEntries,
      startRow: yRange.startIndex,
      endRow: yRange.endIndex,
      getRowKey: getRowKey,
      getRowY: (idx) => virtualEngine.getRowLocalY(idx, localOffsetBase),
      getRowHeight: (idx) => virtualEngine.getRowHeight(idx),
      isRowMeasured: (idx) => virtualEngine.isRowMeasured(idx),
      isRowManualHeight: (key) => manualRowHeightKeys.has(key),
      isFixedDataRowMode: isNumber(options.rowHeight) || isFunction(options.rowHeight),
      totalWidth,
      leftCols,
      centerCols,
      rightCols,
      startCol: xRange.startIndex,
      endCol: xRange.endIndex,
      leftSpacerWidth: xRange.leftSpacerWidth,
      rightSpacerWidth: xRange.rightSpacerWidth,
      colLayoutVersion: layoutVersion,
      bridge: cellBridge,
      stripe: stripeEnabled,
      currentRowKey,
      isRowSelected: (key) => selectionModel.isSelected(key),
      radioRowKey: selectionModel.getRadioKey(),
      lockHeightDuringDrag: isYDragging() || isFastDragging,
      rangeChanged,
      rowResizable: options.rowResizable,
      rowClassName: options.rowClassName,
      rowStyle: options.rowStyle,
      ariaRowOffset: showHeaderEnabled ? columnModel.maxHeaderDepth : 0,
      hasSelectionCol: getSelectionColumnKind() !== null,
    });

    syncEmptyState(getRenderCount() === 0);
    errorTooltipController.syncActiveAnchor();

    if (
      virtualEngine.isDynamicHeight &&
      !isYDragging() &&
      !isFastDragging &&
      scrollIdleTimer === null
    ) {
      scheduleUnmeasuredCheck();
    }
  };

  function scheduleUnmeasuredCheck(): void {
    if (destroyed || measurePending) return;
    measurePending = true;
    scheduler.scheduleMeasure(() => {
      measurePending = false;
      if (destroyed || !virtualEngine.isDynamicHeight || isYDragging() || isFastDragging) {
        return;
      }
      const measurements = rowPool.collectUnmeasuredHeights(
        (idx) => virtualEngine.isRowMeasured(idx),
        manualRowHeightKeys.size > 0 ? (key) => manualRowHeightKeys.has(key) : undefined,
      );
      if (measurements.length === 0) return;

      const prevMaxScroll = getMaxScrollTop();
      const wasAtBottom = prevMaxScroll > 0 && virtualScrollTop >= prevMaxScroll - 2;
      let totalScrollDelta = 0;
      let needsRelayout = false;
      for (let i = 0; i < measurements.length; i++) {
        const item = measurements[i]!;
        if (item.slot.generation !== item.generation) continue;
        if (item.slot.boundRowKey !== null) {
          if (manualRowHeightKeys.has(item.slot.boundRowKey)) continue;
          measuredHeightByKey.set(item.slot.boundRowKey, Math.round(item.height));
        }
        const res = virtualEngine.applyMeasuredHeight(
          item.rowIndex,
          item.height,
          lastAnchorRowIndex,
          false,
        );
        if (res.delta !== 0 || res.converged || item.hadLockedHeight) {
          needsRelayout = true;
        }
        totalScrollDelta += res.scrollDelta;
      }

      if (isAutoHeightMode()) {
        if (totalScrollDelta !== 0 && shouldCompensateScrollTop()) {
          scrollController.adjustScrollBy(totalScrollDelta);
        }
      } else if (wasAtBottom) {
        virtualScrollTop = getMaxScrollTop();
        needsRelayout = true;
      } else if (totalScrollDelta !== 0 && shouldCompensateScrollTop()) {
        virtualScrollTop = clamp(virtualScrollTop + totalScrollDelta, 0, getMaxScrollTop());
      }
      if (needsRelayout) {
        // 仅当实测引发坐标变化或释放了拖拽行锁时，在同一 rAF 内同步更新坐标
        forceRender = true;
        renderSync();
      }
    });
  }

  function scheduleRender(): void {
    if (destroyed || renderPending) return;
    renderPending = true;
    scheduler.scheduleMutate(() => {
      if (!renderPending) return;
      renderSync();
    });
  }

  const syncViewportMetrics = (): boolean => {
    const nextWidth = viewportEl.clientWidth || rootEl.clientWidth;
    const nextViewportTop = viewportEl.offsetTop;
    const nextHeader = showHeaderEnabled ? (headerEl.offsetHeight || headerHeight) : 0;
    const nextPinnedTop = pinnedRowRenderer.getTopHeight();
    const nextPinnedBottom = pinnedRowRenderer.getBottomHeight();
    const nextBodyHeight = isAutoHeightMode()
      ? Math.max(0, Math.round(virtualEngine.getVirtualHeight()))
      : bodyEl.clientHeight ||
        Math.max(0, viewportEl.clientHeight - nextHeader - nextPinnedTop - nextPinnedBottom);
    const nextViewportHeight =
      nextBodyHeight > 0
        ? nextHeader + nextPinnedTop + nextBodyHeight + nextPinnedBottom
        : viewportEl.clientHeight || rootEl.clientHeight;

    let changed = false;
    if (nextViewportTop !== viewportTopOffset) {
      viewportTopOffset = nextViewportTop;
      changed = true;
    }
    if (nextWidth > 0 && nextWidth !== viewportWidth) {
      viewportWidth = nextWidth;
      rootEl.style.setProperty("--ut-viewport-w", `${nextWidth}px`);
      columnModel.layout(viewportWidth);
      layoutVersion += 1;
      changed = true;
    }
    if (nextViewportHeight > 0 && nextViewportHeight !== viewportHeight) {
      viewportHeight = nextViewportHeight;
      changed = true;
    }
    if (nextHeader !== headerHeight && (nextHeader > 0 || !showHeaderEnabled)) {
      headerHeight = nextHeader;
      changed = true;
    }
    if (nextPinnedTop !== pinnedTopHeight) {
      pinnedTopHeight = nextPinnedTop;
      changed = true;
    }
    if (nextPinnedBottom !== pinnedBottomHeight) {
      pinnedBottomHeight = nextPinnedBottom;
      changed = true;
    }
    if (nextBodyHeight > 0 && nextBodyHeight !== cachedBodyHeight) {
      cachedBodyHeight = nextBodyHeight;
      changed = true;
    }

    if (changed) {
      syncScrollbars(getBodyViewportHeight(), columnModel.totalWidth);
    }
    return changed;
  };

  const stopTouchInertia = (): void => {
    scrollInteraction?.stopInertia();
  };

  const handleScrollIdle = (): void => {
    scrollIdleTimer = null;
    if (destroyed) return;
    const wasFastDragging = isFastDragging;
    isFastDragging = false;
    if (wasFastDragging && virtualEngine.isDynamicHeight) {
      forceRender = true;
      scheduleRender();
    }
    if (virtualEngine.isDynamicHeight) {
      scheduleUnmeasuredCheck();
    }
  };

  const applyVerticalScroll = (nextTop: number, fromDrag: boolean, immediate = true): void => {
    const clampedTop = clamp(nextTop, 0, getMaxScrollTop());
    const deltaY = Math.abs(clampedTop - virtualScrollTop);
    virtualScrollTop = clampedTop;

    if (virtualEngine.isDynamicHeight) {
      if (fromDrag || deltaY >= 150) {
        isFastDragging = true;
        suppressAnchorCompensationUntil = performance.now() + 180;
      }

      if (scrollIdleTimer !== null) {
        window.clearTimeout(scrollIdleTimer);
      }
      scrollIdleTimer = window.setTimeout(handleScrollIdle, 140);
    }

    scrollbarY.showActivity();
    if (immediate) {
      renderSync();
    } else {
      scheduleRender();
    }
    emit("scroll", {
      scrollTop: virtualScrollTop,
      scrollLeft: currentScrollLeft,
    });
  };

  scrollbarY = new OverlayScrollbar({
    axis: "y",
    container: rootEl,
    onScroll: (nextOffset, fromDrag) => {
      stopTouchInertia();
      applyVerticalScroll(nextOffset, fromDrag, !fromDrag);
    },
    onDragStateChange: (dragging) => {
      if (dragging) {
        stopTouchInertia();
        if (virtualEngine.isDynamicHeight) {
          isFastDragging = true;
          suppressAnchorCompensationUntil = performance.now() + 180;
        }
        return;
      }
      if (!virtualEngine.isDynamicHeight) return;
      suppressAnchorCompensationUntil = performance.now() + 120;
      if (scrollIdleTimer === null && !destroyed) {
        handleScrollIdle();
      }
    },
  });

  scrollbarX = new OverlayScrollbar({
    axis: "x",
    container: rootEl,
    onScroll: (nextOffset) => {
      currentScrollLeft = nextOffset;
      viewportEl.scrollLeft = nextOffset;
      scrollbarX.showActivity();
      scheduleRender();
      emit("scroll", {
        scrollTop: virtualScrollTop,
        scrollLeft: currentScrollLeft,
      });
    },
  });

  scrollInteraction = new GridScrollInteraction({
    viewportEl,
    bodyEl,
    getViewportWidth: () => viewportWidth,
    getTotalWidth: () => columnModel.totalWidth,
    getBodyViewportHeight,
    getMaxScrollTop,
    getVirtualScrollTop: () => virtualScrollTop,
    getCurrentScrollLeft: () => currentScrollLeft,
    getLastRenderedScrollLeft: () => lastRenderedScrollLeft,
    setHorizontalOffset: (nextLeft) => {
      currentScrollLeft = nextLeft;
    },
    applyVerticalScroll,
    renderSync,
    scheduleRender,
    showScrollbarXActivity: () => scrollbarX.showActivity(),
    emitScroll: (scrollTop, scrollLeft) => emit("scroll", { scrollTop, scrollLeft }),
  });

  const isUtilityCol = isUtilityColumn;

  const isMergedHiddenAt = (
    renderIndex: number,
    col: LayoutColumn<Row>,
    displayColIndex: number,
  ): boolean => {
    const spanMethod = options.spanMethod;
    if (!spanMethod || col.def.type) return false;
    const item = getDataAtRenderIndex(renderIndex);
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

  const clipboardController = new GridClipboard<Row>({
    rootEl,
    bodyEl,
    columnModel,
    rowPool,
    getSpanCellElement: (rowKey, colId) => spanLayerRenderer?.getCellElement(rowKey, colId) ?? null,
    isMergedHiddenCell: isMergedHiddenAt,
    historyModel,
    getClipboardConfig: () => clipboardCfg,
    getNormalizedRangeBounds: () => rangeController.getNormalizedBounds(),
    toPublicCellRange: () => rangeController.toPublicRange(),
    getRenderCount,
    getDataAtRenderIndex,
    isDynamicHeight: () => virtualEngine.isDynamicHeight,
    invalidateRowHeight: (renderIdx, rowKey) => {
      virtualEngine.invalidateRow(renderIdx);
      rowPool.clearMinHeights([rowKey]);
    },
    recordOriginalField,
    applyRowFields: applyImmutableRowPatch,
    markRowUpdated: (rowKey, row) => {
      if (!insertedKeys.has(rowKey)) {
        updatedRowMap.set(rowKey, row);
      }
    },
    revalidateRowIfNeeded,
    onUndoRedoHistoryChange: () => {
      if (undoRedoEnabled) emitHistoryChange();
    },
    onDataMutated: () => {
      dataVersion += 1;
      forceRender = true;
      renderSync();
    },
    triggerFlashCells,
    refreshStatusBar,
    emitCopy: (payload) => emit("copy", payload),
    emitPaste: (payload) => emit("paste", payload),
    emitRowChange: (payload) => emit("row-change", payload),
    isDestroyed: () => destroyed,
  });

  const handleDocumentPaste = (event: ClipboardEvent): void => {
    clipboardController.handlePaste(event);
  };

  const handleRootClick = (event: MouseEvent): void => {
    const target = event.target as HTMLElement | null;
    if (!target || target.closest("[data-ut-grid-id]") !== rootEl) return;
    if (isInteractiveElement(target)) return;

    rootEl.focus({ preventScroll: true });

    const rowIndex = getRenderIndexFromTarget(target);
    if (rowIndex === null) return;
    const item = getDataAtRenderIndex(rowIndex);
    if (!item) return;

    const { row, rowKey, dataIndex } = item;
    if (options.highlightCurrentRow && currentRowKey !== rowKey) {
      currentRowKey = rowKey;
      forceRender = true;
      scheduleRender();
    }

    emit("row-click", { row, rowKey, rowIndex: dataIndex, event });

    if (options.selection?.selectOnRowClick) {
      instance.toggleRowSelection(rowKey);
    }

    const cellEl = target.closest<HTMLElement>(".ut-cell");
    const colId = cellEl?.dataset.colId;
    if (colId) {
      const layoutCol = columnModel.getColumn(colId);
      if (layoutCol) {
        emit("cell-click", {
          row,
          rowKey,
          rowIndex: dataIndex,
          column: layoutCol.def,
          colId,
          event,
        });
      }
    }
  };

  const handleRootFieldAutoClear = (event: Event): void => {
    if (destroyed || !validationModel.hasValidator()) return;
    const target = event.target as HTMLElement | null;
    if (!target || target.closest("[data-ut-grid-id]") !== rootEl) return;
    if (!isEditableElement(target)) return;
    const rowIndex = getRenderIndexFromTarget(target);
    if (rowIndex === null) return;
    const item = getDataAtRenderIndex(rowIndex);
    if (!item || !validationModel.hasRowErrors(item.rowKey)) return;
    revalidateRowIfNeeded(item.row, item.dataIndex, item.rowKey);
  };

  const syncAllVisualHighlights = (): void => {
    rowPool.updateVisualHighlightsOnly(cellBridge);
    spanLayerRenderer?.updateVisualHighlightsOnly(cellBridge);
  };

  const handleBodyPointerOver = (event: PointerEvent): void => {
    if (!crosshairEnabled || rangeController.isDragging() || isYDragging() || isFastDragging) return;
    const cellEl = (event.target as HTMLElement | null)?.closest<HTMLElement>(".ut-cell");
    const nextColId = cellEl?.dataset.colId ?? null;
    if (nextColId === activeCrosshairColId) return;
    activeCrosshairColId = nextColId;
    syncAllVisualHighlights();
  };

  const handleBodyPointerLeave = (): void => {
    if (activeCrosshairColId === null) return;
    activeCrosshairColId = null;
    syncAllVisualHighlights();
  };

  bodyEl.addEventListener("pointerover", handleBodyPointerOver);
  bodyEl.addEventListener("pointerleave", handleBodyPointerLeave);
  rootEl.addEventListener("click", handleRootClick);
  rootEl.addEventListener("input", handleRootFieldAutoClear);
  rootEl.addEventListener("change", handleRootFieldAutoClear);
  document.addEventListener("paste", handleDocumentPaste);

  const keyboardController = new KeyboardController<Row>({
    rootEl,
    searchEnabled,
    undoRedoEnabled,
    rangeEnabled,
    isSearchOpen: () => searchBarController.isOpen(),
    isMaximized: () => isMaximized,
    isClipboardEnabled: () => clipboardCfg.enabled !== false,
    getRangeAnchor: () => rangeController.getAnchor(),
    getRangeEnd: () => rangeController.getEnd(),
    getDisplayColumns: () => columnModel.getDisplayColumns(),
    getRenderCount,
    getDataAtRenderIndex,
    updateRangeSelection: (anchor, end) => rangeController.updateSelection(anchor, end),
    ensureCellVisible: (rowIndex) => {
      const rowTop = virtualEngine.getRowTop(rowIndex);
      const rowH = virtualEngine.getRowHeight(rowIndex);
      if (isAutoHeightMode()) {
        scrollController.ensureBodyOffsetVisible(rowTop, rowH);
      } else {
        const bodyH = getBodyViewportHeight();
        if (rowTop < virtualScrollTop) {
          applyVerticalScroll(rowTop, false);
        } else if (rowTop + rowH > virtualScrollTop + bodyH) {
          applyVerticalScroll(rowTop + rowH - bodyH, false);
        }
      }
    },
    getPageScrollDelta: () => ({
      currentTop: virtualScrollTop,
      maxTop: getMaxScrollTop(),
      pageStep: Math.round(getBodyViewportHeight() * 0.9),
    }),
    scrollToTop: (top) => {
      stopTouchInertia();
      applyVerticalScroll(top, false);
    },
    openSearch: () => instance.openSearch(),
    closeSearch: () => instance.closeSearch(),
    exitMaximize: () => instance.toggleMaximize(false),
    undo: () => {
      void instance.undo();
    },
    redo: () => {
      void instance.redo();
    },
    copySelection: () => {
      void instance.copySelection();
    },
    isMergedHiddenAt,
    onHeaderSortKey: toggleColumnSort,
    canToggleRowSelection: () => getSelectionColumnKind() !== null,
    onToggleRowSelectionKey: (rowKey) => {
      const kind = getSelectionColumnKind();
      if (kind === "checkbox") instance.toggleRowSelection(rowKey);
      else if (kind === "radio") instance.setRadioRowKey(rowKey);
    },
  });

  const focusExpandController = new FocusExpandController<Row>({
    rootEl,
    bodyEl,
    getGlobalConfig: () => options.focusExpand,
    getColumn: (colId) => columnModel.getColumn(colId),
    isRangeDragging: () => rangeController.isDragging(),
    onExpand: () => cellTooltipController.hide(),
  });

  /** 统一执行一批撤销或重做变更并同步校验、闪现与状态栏 */
  const applyHistoryBatch = (
    batch: HistoryFieldChange[],
    direction: "undo" | "redo",
  ): void => {
    const grouped = new Map<
      RowKey,
      { row: Row; dataIndex: number; changes: FieldChange[] }
    >();
    const flashTargets: Array<{ rowKey: RowKey; colId: string }> = [];

    for (let i = 0; i < batch.length; i++) {
      const item = batch[i]!;
      const renderIdx = rowIndexMap.get(item.rowKey);
      const dataEntry = renderIdx !== undefined ? getDataAtRenderIndex(renderIdx) : null;
      if (!dataEntry) continue;

      const targetVal = direction === "undo" ? item.oldValue : item.newValue;
      const prevVal = getValueByPath(dataEntry.row, item.field);
      const nextRow = applyImmutableRowPatch(item.rowKey, dataEntry.row, [[item.field, targetVal]]);
      if (!insertedKeys.has(item.rowKey)) {
        updatedRowMap.set(item.rowKey, nextRow);
      }

      let bucket = grouped.get(item.rowKey);
      if (!bucket) {
        bucket = { row: nextRow, dataIndex: dataEntry.dataIndex, changes: [] };
        grouped.set(item.rowKey, bucket);
      } else {
        bucket.row = nextRow;
      }
      bucket.changes.push({
        field: item.field,
        oldValue: prevVal,
        newValue: targetVal,
        colId: item.colId,
      });
      if (flashTargets.length < 60) {
        flashTargets.push({ rowKey: item.rowKey, colId: item.colId });
      }
    }

    for (const [rowKey, bucket] of grouped.entries()) {
      const renderIdx = rowIndexMap.get(rowKey);
      invalidateMeasuredRow(renderIdx, rowKey);
      rowPool.markRowDirty(rowKey);
      emit("row-change", {
        row: bucket.row,
        rowKey,
        rowIndex: bucket.dataIndex,
        changes: bucket.changes,
        source: direction,
      });
      revalidateRowIfNeeded(bucket.row, bucket.dataIndex, rowKey);
    }

    if (grouped.size > 0) {
      dataVersion += 1;
      forceRender = true;
      renderSync();
      triggerFlashCells(flashTargets);
    } else {
      syncAllVisualHighlights();
    }
    emitHistoryChange();
    refreshStatusBar();
  };

  /** 根据指定方向切换列排序状态 */
  const toggleSortColumn = (colId: string, order: "asc" | "desc" | null): void => {
    sorts = order ? [{ colId, order }] : [];
    sortVersion += 1;
    applySortAndRebuild(true);
    emit("sort-change", { sorts: [...sorts], triggerColId: colId, order });
    renderSync();
  };

  /** 通过 ColumnStateSnapshot 变更列冻结侧 */
  const setColumnFixed = (colId: string, fixed: "left" | "right" | null): void => {
    const next = columnModel.getColumnState().map((s) =>
      s.id === colId ? { ...s, fixed } : s,
    );
    instance.applyColumnState(next);
  };

  /** 通过 ColumnStateSnapshot 隐藏指定列 */
  const hideColumn = (colId: string): void => {
    const next = columnModel.getColumnState().map((s) =>
      s.id === colId ? { ...s, visible: false } : s,
    );
    instance.applyColumnState(next);
  };

  /** 将当前展示矩阵导出并触发 CSV 文件下载 */
  const exportCsvData = (): void => {
    exportMatrixToCsv(instance.getExportData());
  };

  /** 将当前搜索命中格定位滚动入视口 */
  const scrollToSearchMatch = (match: SearchMatch | null): void => {
    if (!match) return;
    instance.scrollToCell(match.rowKey, match.colId);
  };

  /** 在不丢失数值类型的前提下执行关键词文本替换 */
  const replaceCellQueryValue = (
    oldValue: unknown,
    query: string,
    replacement: string,
    caseSensitive: boolean,
  ): unknown => {
    const baseText = oldValue !== null && oldValue !== undefined ? String(oldValue) : "";
    const escaped = query.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
    const regex = new RegExp(escaped, caseSensitive ? "g" : "gi");
    const nextStr = baseText.replace(regex, replacement);
    if (isNumber(oldValue)) {
      const trimmed = nextStr.trim();
      const num = Number(trimmed);
      if (trimmed !== "" && !Number.isNaN(num) && Number.isFinite(num)) {
        return num;
      }
    }
    return nextStr;
  };

  const contextMenuController = new ContextMenuController<Row>({
    rootEl,
    headerEl,
    bodyEl,
    pinnedBottomEl,
    grid: gridProxy,
    getConfig: () => options.contextMenu,
    getPopupLayerOptions,
    getColumn: (colId) => columnModel.getColumn(colId),
    getDataByRenderIndex: (idx) => getDataAtRenderIndex(idx),
    canUndo: () => historyModel.getSnapshot().canUndo,
    canRedo: () => historyModel.getSnapshot().canRedo,
    canExpandRow: (row, dataIndex) => isRowExpandable(row, dataIndex),
    isRowExpanded: (rowKey) => expandedRowKeys.has(rowKey),
    toggleSortColumn,
    setColumnFixed,
    hideColumn,
    exportCsvData,
  });

  const searchBarController = new SearchBarController({
    rootEl,
    getConfig: () => options.search,
    getLocale: () => currentLocale,
    getRowCount: () => getRenderCount(),
    onSearch: (query, caseSensitive) => {
      if (getRenderCount() <= 5000) {
        return instance.find(query, { caseSensitive, jumpToFirst: true });
      }
      cancelAsyncSearch();
      let jumpedFirst = false;
      cancelActiveAsyncSearch = searchModel.searchAsync(
        {
          query,
          caseSensitive,
          maxMatches: searchMaxMatches,
          getRowCount: () => getRenderCount(),
          getItemAtRenderIndex: (r) => getDataAtRenderIndex(r),
          columns: columnModel.getDisplayColumns(),
        },
        {
          onProgress: (res) => {
            if (destroyed) return;
            searchBarController.syncResult(res);
            if (!jumpedFirst && res.activeMatch) {
              jumpedFirst = true;
              syncAllVisualHighlights();
              scrollToSearchMatch(res.activeMatch);
            }
          },
          onComplete: (res) => {
            cancelActiveAsyncSearch = null;
            if (destroyed) return;
            searchBarController.syncResult(res);
            syncAllVisualHighlights();
            if (!jumpedFirst && res.activeMatch) {
              scrollToSearchMatch(res.activeMatch);
            }
            emit("search-change", res);
          },
        },
      );
    },
    onNext: () => instance.findNext(),
    onPrev: () => instance.findPrev(),
    onReplaceActive: (replacement) => {
      instance.replaceActive(replacement);
    },
    onReplaceAll: (replacement) => {
      instance.replaceAll(replacement);
    },
    onClose: () => {
      instance.closeSearch();
    },
  });

  const dragController = new DragController<Row>({
    rootEl,
    headerEl,
    bodyEl,
    viewportEl,
    getColumnDraggable: () => Boolean(options.columnDraggable),
    getRowDragConfig: () => options.rowDrag,
    getRowResizable: () => Boolean(options.rowResizable),
    isTreeActive: () => treeModel.isActive(),
    isTreeDescendant: (parentKey, childKey) =>
      treeModel.getDescendantKeys(parentKey).includes(childKey),
    getColumn: (colId) => columnModel.getColumn(colId),
    getDataByRenderIndex: (idx) => getDataAtRenderIndex(idx),
    getRenderIndexByKey: (key) => rowIndexMap.get(key),
    getRowHeight: (idx) => virtualEngine.getRowHeight(idx),
    getViewportWidth: () => viewportWidth,
    getTotalWidth: () => columnModel.totalWidth,
    getScrollLeft: () => currentScrollLeft,
    setScrollLeft: (nextLeft) => {
      currentScrollLeft = nextLeft;
      viewportEl.scrollLeft = nextLeft;
      scrollbarX.showActivity();
      renderSync();
    },
    getScrollTop: () => virtualScrollTop,
    getMaxScrollTop,
    setScrollTop: (nextTop) => {
      applyVerticalScroll(nextTop, false, false);
    },
    onColumnReorder: (sourceColId, targetColId, position) => {
      instance.reorderColumn(sourceColId, targetColId, position);
    },
    onRowDrop: (sourceKey, targetKey, position) => {
      const moved = treeModel.isActive()
        ? moveTreeSourceRow(
            sourceRows,
            getRowKey,
            options.tree?.childrenField ?? "children",
            sourceKey,
            targetKey,
            position,
            (key) => treeModel.toggle(key, true),
          )
        : position === "inside"
          ? false
          : moveFlatSourceRow(sourceRows, getRowKey, sourceKey, targetKey, position);
      if (!moved) return;
      applySortAndRebuild(true);
      renderSync();
      emit("row-drag-end", {
        sourceKey,
        targetKey,
        position,
        data: [...displayRows],
      });
    },
    onRowResize: (rowKey, renderIdx, nextHeight) => {
      focusExpandController.close();
      const safeHeight = Math.max(20, Math.round(nextHeight));
      manualRowHeightKeys.add(rowKey);
      measuredHeightByKey.set(rowKey, safeHeight);
      const delta = virtualEngine.setManualRowHeight(renderIdx, safeHeight);
      if (delta === 0) return;
      if (virtualScrollTop > getMaxScrollTop()) {
        virtualScrollTop = getMaxScrollTop();
      }
      rowPool.markRowDirty(rowKey);
      forceRender = true;
      renderSync();
      emit("row-resize", { rowKey, rowIndex: renderIdx, height: safeHeight });
    },
  });

  let viewportResizeObserver: ResizeObserver | null = null;
  if (typeof ResizeObserver !== "undefined") {
    viewportResizeObserver = new ResizeObserver(() => {
      if (syncViewportMetrics()) {
        forceRender = true;
        scheduleRender();
      }
    });
    viewportResizeObserver.observe(viewportEl);
    viewportResizeObserver.observe(headerEl);
    viewportResizeObserver.observe(pinnedTopEl);
    viewportResizeObserver.observe(pinnedBottomEl);
    viewportResizeObserver.observe(bodyEl);
  }

  // 初始化尺寸缓存、列模型、树形展平索引、行高树并执行首屏渲染（零首屏回流）
  viewportWidth = viewportEl.clientWidth || rootEl.clientWidth || 1000;
  viewportTopOffset = viewportEl.offsetTop;
  renderPaginationBar();
  viewportHeight =
    viewportEl.clientHeight ||
    Math.max(
      100,
      (rootEl.clientHeight || 600) - statusBarRenderer.getHeight() - paginationBar.getHeight(),
    );
  columnModel.setColumns(options.columns, viewportWidth);
  rootEl.style.setProperty("--ut-viewport-w", `${viewportWidth}px`);
  headerHeight = !showHeaderEnabled
    ? 0
    : columnModel.maxHeaderDepth > 1
      ? 44 + (columnModel.maxHeaderDepth - 1) * 32
      : 44;
  pinnedTopHeight = pinnedTopRows.length * 36;
  pinnedBottomHeight = (pinnedBottomRows.length + (options.showSummary ? 1 : 0)) * 36;
  cachedBodyHeight = Math.max(
    100,
    viewportHeight - headerHeight - pinnedTopHeight - pinnedBottomHeight,
  );
  treeModel.init(sourceRows, getRowKey, options.tree);
  applySortAndRebuild();
  initDefaultExpandedRows();
  if (expandedRowKeys.size > 0) {
    rebuildBodyEntries(false);
  }
  const stickyCfgObj = isObject(options.stickyHeader) ? options.stickyHeader : undefined;
  if (stickyCfgObj?.rememberScrollKey) {
    const saved = ScrollController.loadMemory(stickyCfgObj.rememberScrollKey);
    if (saved) {
      virtualScrollTop = clamp(saved.scrollTop, 0, getMaxScrollTop());
      const maxLeft = Math.max(0, columnModel.totalWidth - viewportWidth);
      currentScrollLeft = clamp(saved.scrollLeft, 0, maxLeft);
    }
  }
  renderSync();
  if (currentScrollLeft > 0) {
    viewportEl.scrollLeft = currentScrollLeft;
  }
  scrollController.syncSticky();
  refreshStatusBar();

  instance = {
    use(plugin: GridPlugin<Row>) {
      pluginRuntime.use(plugin);
      return instance;
    },
    on: subscribe,
    getData() {
      return [...sourceRows];
    },
    getDisplayData() {
      return [...displayRows];
    },
    setData(nextRows: Row[]) {
      const prevRowsForSelection = treeModel.isActive() ? lastTreeAllNodes : sourceRows;
      focusExpandController.close();

      // 仅淘汰已删除或行对象引用已变更的实测行高，保留未变更行的行高缓存以防视口跳动
      if (measuredHeightByKey.size > 0) {
        const survivingKeys = new Set<RowKey>();
        for (let i = 0; i < nextRows.length; i++) {
          const nextRow = nextRows[i]!;
          const key = getRowKey(nextRow, i);
          if (!measuredHeightByKey.has(key)) continue;
          const prevIdx = sourceIndexMap.get(key);
          if (prevIdx !== undefined && sourceRows[prevIdx] === nextRow) {
            survivingKeys.add(key);
          }
        }
        for (const key of measuredHeightByKey.keys()) {
          if (!survivingKeys.has(key)) {
            measuredHeightByKey.delete(key);
          }
        }
      }

      // 若当前处于滚动状态且首个可视锚点行在新数据中仍存在，重建后保持该行视口位置不跳动
      let anchorKey: RowKey | null = null;
      let anchorLocalY = 0;
      if (!isAutoHeightMode() && virtualScrollTop > 0) {
        const anchorItem = getDataAtRenderIndex(lastAnchorRowIndex);
        if (anchorItem) {
          anchorKey = getRowKey(anchorItem.row, anchorItem.dataIndex);
          anchorLocalY = virtualEngine.getRowLocalY(lastAnchorRowIndex, virtualScrollTop);
        }
      }

      sourceRows = [...nextRows];
      insertedKeys.clear();
      updatedRowMap.clear();
      originalRowMap.clear();
      originalFieldMap.clear();
      removedRows.length = 0;
      validationModel.clear();
      expandedRowKeys.clear();
      manualRowHeightKeys.clear();
      historyModel.clear();
      if (undoRedoEnabled) emitHistoryChange();
      if (searchEnabled) {
        const res = searchModel.clear();
        searchBarController.syncResult(res);
        emit("search-change", res);
      }
      if (options.expandable?.defaultExpandedRowKeys) {
        for (let i = 0; i < options.expandable.defaultExpandedRowKeys.length; i++) {
          expandedRowKeys.add(options.expandable.defaultExpandedRowKeys[i]!);
        }
      }
      applySortAndRebuild(false, prevRowsForSelection);
      initDefaultExpandedRows();
      if (expandedRowKeys.size > 0) {
        rebuildBodyEntries(false);
      }
      if (anchorKey !== null) {
        const afterIdx = rowIndexMap.get(anchorKey);
        if (afterIdx !== undefined) {
          virtualScrollTop = clamp(
            virtualEngine.getRowTop(afterIdx) - anchorLocalY,
            0,
            getMaxScrollTop(),
          );
        }
      }
      renderSync();
      refreshStatusBar();
    },
    updateRow(rowKey: RowKey, patch: Partial<Row>, source: RowChangeSource = "api") {
      const renderIdx = rowIndexMap.get(rowKey);
      const item = renderIdx !== undefined ? getDataAtRenderIndex(renderIdx) : null;
      const srcIdx = item ? undefined : sourceIndexMap.get(rowKey);
      const currentRow = item ? item.row : srcIdx !== undefined ? sourceRows[srcIdx] : undefined;
      if (!currentRow) return;
      const dataIndex = item ? item.dataIndex : (srcIdx ?? -1);

      const changes: FieldChange[] = [];
      const fieldUpdates: Array<[string, unknown]> = [];
      const entries = Object.entries(patch as Record<string, unknown>);
      for (let i = 0; i < entries.length; i++) {
        const [field, newValue] = entries[i]!;
        const oldValue = getValueByPath(currentRow, field);
        if (oldValue !== newValue) {
          recordOriginalField(rowKey, field, oldValue);
          fieldUpdates.push([field, newValue]);
          changes.push({ field, oldValue, newValue });
        }
      }
      if (changes.length === 0) return;
      const nextRow = applyImmutableRowPatch(rowKey, currentRow, fieldUpdates);
      if (!insertedKeys.has(rowKey)) {
        updatedRowMap.set(rowKey, nextRow);
      }
      if (renderIdx !== undefined) {
        invalidateMeasuredRow(renderIdx, rowKey);
        rowPool.markRowDirty(rowKey);
      }
      dataVersion += 1;
      forceRender = true;
      emit("row-change", { row: nextRow, rowKey, rowIndex: dataIndex, changes, source });
      if (item) {
        revalidateRowIfNeeded(nextRow, dataIndex, rowKey);
      }
      scheduleRender();
      refreshStatusBar();
    },
    refreshRows(rowKeys?: RowKey[]) {
      if (rowKeys && rowKeys.length > 0) {
        for (let i = 0; i < rowKeys.length; i++) {
          rowPool.markRowDirty(rowKeys[i]!);
        }
      } else {
        rowPool.markAllDirty();
      }
      dataVersion += 1;
      forceRender = true;
      scheduleRender();
    },
    applyTransaction(tx: { add?: Row[]; update?: Row[]; remove?: RowKey[] }) {
      let changed = false;
      if (tx.remove && tx.remove.length > 0) {
        const removeSet = new Set<RowKey>(tx.remove);
        const removedKeys: RowKey[] = [];
        sourceRows = sourceRows.filter((row, idx) => {
          const key = getRowKey(row, idx);
          if (removeSet.has(key)) {
            if (!insertedKeys.has(key)) removedRows.push(row);
            insertedKeys.delete(key);
            updatedRowMap.delete(key);
            originalRowMap.delete(key);
            originalFieldMap.delete(key);
            removedKeys.push(key);
            changed = true;
            return false;
          }
          return true;
        });
        if (removedKeys.length > 0) {
          validationModel.clear(removedKeys);
          for (let i = 0; i < removedKeys.length; i++) {
            expandedRowKeys.delete(removedKeys[i]!);
          }
          const pruned = selectionModel.pruneKeys(removedKeys);
          if (pruned.selectionChanged) emitCheckboxChange();
          if (pruned.radioChanged) emitRadioChange();
        }
      }

      if (tx.update && tx.update.length > 0) {
        const keyIndexMap = new Map<RowKey, number>();
        for (let i = 0; i < sourceRows.length; i++) {
          keyIndexMap.set(getRowKey(sourceRows[i]!, i), i);
        }
        for (let i = 0; i < tx.update.length; i++) {
          const nextRow = tx.update[i]!;
          const key = getRowKey(nextRow, i);
          const srcIdx = keyIndexMap.get(key);
          const target = srcIdx !== undefined ? sourceRows[srcIdx] : undefined;
          if (target && srcIdx !== undefined) {
            const nextEntries = Object.entries(nextRow as Record<string, unknown>);
            if (!insertedKeys.has(key)) {
              if (!originalRowMap.has(key)) {
                originalRowMap.set(key, target);
              }
              for (let j = 0; j < nextEntries.length; j++) {
                const [field, newValue] = nextEntries[j]!;
                const oldValue = (target as Record<string, unknown>)[field];
                if (oldValue !== newValue) {
                  recordOriginalField(key, field, oldValue);
                }
              }
            }
            const mergedRow = {
              ...(target as Record<string, unknown>),
              ...(nextRow as Record<string, unknown>),
            } as Row;
            sourceRows[srcIdx] = mergedRow;
            if (!insertedKeys.has(key)) {
              updatedRowMap.set(key, mergedRow);
            }
            const displayIdx = rowIndexMap.get(key);
            invalidateMeasuredRow(displayIdx, key);
            rowPool.markRowDirty(key);
            const item = displayIdx !== undefined ? getDataAtRenderIndex(displayIdx) : null;
            if (item) {
              revalidateRowIfNeeded(mergedRow, item.dataIndex, key);
            }
            changed = true;
          }
        }
      }

      if (tx.add && tx.add.length > 0) {
        for (let i = 0; i < tx.add.length; i++) {
          const row = tx.add[i]!;
          const key = getRowKey(row, sourceRows.length);
          insertedKeys.add(key);
          sourceRows.push(row);
        }
        changed = true;
      }

      if (changed) {
        applySortAndRebuild(true);
        renderSync();
        refreshStatusBar();
      }
    },
    getRecordset() {
      const insertRecords: Row[] = [];
      for (let i = 0; i < sourceRows.length; i++) {
        const row = sourceRows[i]!;
        if (insertedKeys.has(getRowKey(row, i))) {
          insertRecords.push(row);
        }
      }
      return {
        insertRecords,
        updateRecords: [...updatedRowMap.values()],
        removeRecords: [...removedRows],
      };
    },
    revertData(rowKeys?: RowKey[]) {
      const targets =
        rowKeys && rowKeys.length > 0
          ? rowKeys
          : [...new Set([...originalRowMap.keys(), ...originalFieldMap.keys()])];
      const invalidatedKeys: RowKey[] = [];
      for (let i = 0; i < targets.length; i++) {
        const rowKey = targets[i]!;
        const origRow = originalRowMap.get(rowKey);
        const renderIdx = rowIndexMap.get(rowKey);
        const item = renderIdx !== undefined ? getDataAtRenderIndex(renderIdx) : null;
        const srcIdx = item ? undefined : sourceIndexMap.get(rowKey);
        const currentRow = item ? item.row : srcIdx !== undefined ? sourceRows[srcIdx] : undefined;
        if (origRow && currentRow) {
          replaceRowRef(rowKey, currentRow, origRow);
          if (!manualRowHeightKeys.has(rowKey)) {
            measuredHeightByKey.delete(rowKey);
          }
          if (virtualEngine.isDynamicHeight && renderIdx !== undefined) {
            virtualEngine.invalidateRow(renderIdx);
            invalidatedKeys.push(rowKey);
          }
          if (renderIdx !== undefined) {
            rowPool.markRowDirty(rowKey);
          }
          if (item) {
            revalidateRowIfNeeded(origRow, item.dataIndex, rowKey);
          }
        }
        originalRowMap.delete(rowKey);
        originalFieldMap.delete(rowKey);
        updatedRowMap.delete(rowKey);
      }
      if (invalidatedKeys.length > 0) {
        rowPool.clearMinHeights(invalidatedKeys);
      }
      if (!rowKeys || rowKeys.length === 0) {
        updatedRowMap.clear();
        originalRowMap.clear();
        originalFieldMap.clear();
        historyModel.clear();
        if (undoRedoEnabled) emitHistoryChange();
        rowPool.markAllDirty();
      }
      dataVersion += 1;
      forceRender = true;
      renderSync();
      refreshStatusBar();
    },
    setColumns(nextColumns: ColumnDef<Row>[]) {
      focusExpandController.close();
      columnModel.setColumns(nextColumns, viewportWidth);
      layoutVersion += 1;
      forceRender = true;
      scheduleRender();
    },
    getColumnState(): ColumnStateSnapshot[] {
      return columnModel.getColumnState();
    },
    applyColumnState(state: ColumnStateSnapshot[]) {
      focusExpandController.close();
      columnModel.applyColumnState(state);
      layoutVersion += 1;
      forceRender = true;
      scheduleRender();
    },
    async validate(
      rowKeys?: RowKey[],
      validateOpts?: { scrollToError?: boolean; showTooltip?: boolean },
    ): Promise<ValidationErrorMap | null> {
      const result = await validationModel.validateRows(
        displayRows,
        getRowKey,
        rowKeys,
      );
      if (destroyed) return result.errors;

      if (result.changedKeys.length > 0) {
        if (result.changedKeys.length > 64) {
          rowPool.markAllDirty();
        } else {
          for (let i = 0; i < result.changedKeys.length; i++) {
            rowPool.markRowDirty(result.changedKeys[i]!);
          }
        }
        forceRender = true;
        renderSync();
        emitValidationChange();
      }

      if (!result.errors) {
        errorTooltipController.hide();
        return null;
      }

      const shouldScroll = Boolean(validateOpts?.scrollToError);
      const shouldShowTooltip = validateOpts?.showTooltip ?? showErrorTooltipEnabled;
      if (shouldScroll || shouldShowTooltip) {
        const loc = validationModel.findFirstError(
          displayRows,
          getRowKey,
          columnModel.getDisplayColumns(),
          rowKeys,
        );
        if (loc) {
          if (
            paginationEnabled &&
            paginationMode === "client" &&
            rowIndexMap.get(loc.rowKey) === undefined
          ) {
            const dispIdx = displayRows.findIndex((r, i) => getRowKey(r, i) === loc.rowKey);
            if (dispIdx >= 0) {
              const targetPage = Math.floor(dispIdx / paginationPageSize) + 1;
              if (targetPage !== paginationCurrentPage) {
                paginationCurrentPage = targetPage;
                if (paginationAutoScrollTop) {
                  virtualScrollTop = 0;
                }
                syncPaginationSlice();
                rebuildBodyEntries(true);
                renderSync();
                refreshStatusBar();
                const snap = getPaginationSnapshot();
                emit("page-change", {
                  currentPage: snap.currentPage,
                  pageSize: snap.pageSize,
                  total: snap.total,
                  pageCount: snap.pageCount,
                  reason: "page",
                });
              }
            }
          }
          if (shouldScroll) {
            instance.scrollToCell(loc.rowKey, loc.colId ?? undefined);
          }
          if (shouldShowTooltip) {
            const targetEl = findCellErrorElement(loc.rowKey, loc.colId, loc.field);
            if (targetEl) {
              errorTooltipController.showForElement(targetEl, loc.message);
            }
          }
        }
      }

      return result.errors;
    },
    clearValidation(rowKeys?: RowKey[]): void {
      const cleared = validationModel.clear(rowKeys);
      if (cleared.length === 0) return;
      if (cleared.length > 64) {
        rowPool.markAllDirty();
      } else {
        for (let i = 0; i < cleared.length; i++) {
          rowPool.markRowDirty(cleared[i]!);
        }
      }
      forceRender = true;
      renderSync();
      emitValidationChange();
    },
    setShowErrorTooltip(show: boolean): void {
      showErrorTooltipEnabled = show;
      if (!show) errorTooltipController.hide();
    },
    getValidationErrors(): ValidationErrorMap {
      return validationModel.getErrorMap();
    },
    toggleRowExpand(rowKey: RowKey, expanded?: boolean): void {
      if (!options.expandable) return;
      const renderIdx = rowIndexMap.get(rowKey);
      const item = renderIdx !== undefined ? getDataAtRenderIndex(renderIdx) : null;
      if (!item || !isRowExpandable(item.row, item.dataIndex)) return;

      const currentlyExpanded = expandedRowKeys.has(rowKey);
      const nextExpanded = expanded ?? !currentlyExpanded;
      if (nextExpanded === currentlyExpanded) return;

      if (nextExpanded) {
        if (options.expandable.accordion) {
          expandedRowKeys.clear();
        }
        expandedRowKeys.add(rowKey);
      } else {
        expandedRowKeys.delete(rowKey);
      }

      anchorScrollAfterRebuild(
        renderIdx,
        () => rebuildBodyEntries(true, false),
        () => rowIndexMap.get(rowKey),
      );
      renderSync();
      emit("expand-change", {
        rowKey,
        expanded: nextExpanded,
        expandedRowKeys: [...expandedRowKeys],
      });
    },
    expandAllRows(): void {
      if (!options.expandable) return;
      let changed = false;
      for (let i = 0; i < displayRows.length; i++) {
        const row = displayRows[i]!;
        if (!isRowExpandable(row, i)) continue;
        const key = getRowKey(row, i);
        if (!expandedRowKeys.has(key)) {
          expandedRowKeys.add(key);
          changed = true;
        }
      }
      if (!changed) return;
      rebuildBodyEntries(true, false);
      renderSync();
      emit("expand-change", {
        rowKey: null,
        expanded: true,
        expandedRowKeys: [...expandedRowKeys],
      });
    },
    collapseAllRows(): void {
      if (!options.expandable || expandedRowKeys.size === 0) return;
      expandedRowKeys.clear();
      rebuildBodyEntries(true, false);
      renderSync();
      emit("expand-change", {
        rowKey: null,
        expanded: false,
        expandedRowKeys: [],
      });
    },
    getExpandedRowKeys(): RowKey[] {
      return [...expandedRowKeys];
    },
    setPinnedTopRows(rows: Row[]): void {
      pinnedTopRows = [...rows];
      pinnedVersion += 1;
      forceRender = true;
      renderSync();
    },
    setPinnedBottomRows(rows: Row[]): void {
      pinnedBottomRows = [...rows];
      pinnedVersion += 1;
      forceRender = true;
      renderSync();
    },
    setScrollbarXPosition(pos: "bottom" | "top"): void {
      if (scrollbarXPosition === pos) return;
      scrollbarXPosition = pos;
      scrollController.syncSticky();
      syncScrollbars(getBodyViewportHeight(), columnModel.totalWidth);
    },
    reorderColumn(sourceColId: string, targetColId: string, position: "before" | "after"): void {
      if (!columnModel.reorderColumn(sourceColId, targetColId, position)) return;
      layoutVersion += 1;
      forceRender = true;
      renderSync();
      emit("column-reorder", {
        sourceColId,
        targetColId,
        position,
        columnOrder: columnModel.getColumnOrder(),
      });
    },
    setGrouping(config: GroupConfig<Row> | null): void {
      virtualScrollTop = 0;
      groupModel.init(config);
      rebuildBodyEntries(true);
      renderSync();
    },
    toggleGroup(groupKey: RowKey, expanded?: boolean): void {
      const beforeGroupIdx = findGroupRenderIndex(groupKey);
      if (!groupModel.toggle(groupKey, expanded)) return;
      anchorScrollAfterRebuild(
        beforeGroupIdx,
        () => rebuildBodyEntries(true, false),
        () => findGroupRenderIndex(groupKey),
      );
      renderSync();
      emit("group-expand-change", {
        groupKey,
        expanded: groupModel.getExpandedKeys().includes(groupKey),
        expandedGroupKeys: groupModel.getExpandedKeys(),
      });
    },
    expandAllGroups(): void {
      if (!groupModel.expandAll()) return;
      rebuildBodyEntries(true, false);
      renderSync();
      emit("group-expand-change", {
        groupKey: null,
        expanded: true,
        expandedGroupKeys: groupModel.getExpandedKeys(),
      });
    },
    collapseAllGroups(): void {
      if (!groupModel.collapseAll()) return;
      rebuildBodyEntries(true, false);
      renderSync();
      emit("group-expand-change", {
        groupKey: null,
        expanded: false,
        expandedGroupKeys: [],
      });
    },
    scrollToCell(rowKey?: RowKey | null, colId?: string) {
      stopTouchInertia();
      if (rowKey !== undefined && rowKey !== null) {
        const rowIndex = rowIndexMap.get(rowKey);
        if (rowIndex !== undefined) {
          const virtualTop = virtualEngine.getRowTop(rowIndex);
          if (isAutoHeightMode()) {
            scrollController.scrollToBodyOffset(virtualTop);
          } else {
            virtualScrollTop = clamp(virtualTop, 0, getMaxScrollTop());
            suppressAnchorCompensationUntil = performance.now() + 180;
          }
        }
      }
      if (colId) {
        const colOffset = columnModel.getColumnOffset(colId);
        if (colOffset !== null) {
          const maxLeft = Math.max(0, columnModel.totalWidth - viewportWidth);
          const nextLeft = clamp(colOffset - columnModel.leftTotalWidth, 0, maxLeft);
          currentScrollLeft = nextLeft;
          viewportEl.scrollLeft = nextLeft;
        }
      }
      forceRender = true;
      renderSync();
    },
    toggleMaximize(force?: boolean) {
      isMaximized = force ?? !isMaximized;
      rootEl.classList.toggle("is-maximized", isMaximized);
      if (isMaximized) {
        rootEl.classList.remove("ut-auto-height");
        rootEl.style.height = "";
        if (lastAutoBodyHeightPx !== "") {
          bodyEl.style.height = "";
          lastAutoBodyHeightPx = "";
        }
        cachedBodyHeight = 0;
        viewportHeight = 0;
      } else {
        applyContainerSize(rootEl, currentHeight);
        if (currentHeight === "auto") {
          virtualScrollTop = 0;
        } else {
          cachedBodyHeight = 0;
          viewportHeight = 0;
        }
      }
      scrollController.updateTrackingMode();
      syncViewportMetrics();
      forceRender = true;
      renderSync();
      scrollController.syncSticky();
    },
    getExportData(): ExportMatrix {
      const visibleCols = columnModel.getVisibleColumns();
      return {
        headers: visibleCols.map((col) => col.def.title),
        rows: displayRows.map((row, rowIndex) =>
          visibleCols.map((col) => {
            const rawVal = col.def.field ? getValueByPath(row, col.def.field) : undefined;
            if (col.def.formatter) {
              return col.def.formatter({ value: rawVal, row, rowIndex });
            }
            if (
              isString(rawVal) ||
              isNumber(rawVal) ||
              isBoolean(rawVal) ||
              rawVal === null ||
              rawVal === undefined
            ) {
              return rawVal;
            }
            return String(rawVal);
          }),
        ),
      };
    },
    isRowSelected(rowKey: RowKey): boolean {
      return selectionModel.isSelected(rowKey);
    },
    toggleRowSelection(rowKey: RowKey, checked?: boolean): void {
      if (treeModel.isActive() && options.tree?.cascadeSelection !== false) {
        const nextChecked = checked ?? !selectionModel.isSelected(rowKey);
        const descendants = treeModel.getDescendantKeys(rowKey);
        const changed = selectionModel.setKeysSelected([rowKey, ...descendants], nextChecked);
        if (changed.length === 0) return;
        for (let i = 0; i < changed.length; i++) {
          rowPool.markRowDirty(changed[i]!);
        }
      } else {
        if (!selectionModel.toggleRow(rowKey, checked)) return;
        rowPool.markRowDirty(rowKey);
      }
      selectionVersion += 1;
      forceRender = true;
      const nextChecked = selectionModel.isSelected(rowKey);
      const idx = rowIndexMap.get(rowKey);
      const row = idx !== undefined ? getDataAtRenderIndex(idx)?.row : undefined;
      emitCheckboxChange({ checked: nextChecked, rowKey, row });
      renderSync();
    },
    toggleAllSelection(checked?: boolean): void {
      if (!selectionModel.toggleAll(checked)) return;
      rowPool.markAllDirty();
      selectionVersion += 1;
      forceRender = true;
      const st = selectionModel.getState();
      const nextChecked = st.selectAllMode || st.headerState === "all";
      emitCheckboxChange({ checked: nextChecked, isAll: true });
      renderSync();
    },
    clearSelection(): void {
      if (!selectionModel.clearSelection()) return;
      rowPool.markAllDirty();
      selectionVersion += 1;
      forceRender = true;
      emitCheckboxChange({ checked: false });
      renderSync();
    },
    getSelectionState(): SelectionState {
      return selectionModel.getState();
    },
    getSelectedRows(): Row[] {
      return selectionModel.getSelectedRows(displayRows, getRowKey);
    },
    getRadioRowKey(): RowKey | null {
      return selectionModel.getRadioKey();
    },
    getRadioRow(): Row | null {
      const key = selectionModel.getRadioKey();
      if (key === null) return null;
      const idx = rowIndexMap.get(key);
      return idx !== undefined ? (getDataAtRenderIndex(idx)?.row ?? null) : null;
    },
    setRadioRowKey(rowKey: RowKey | null): void {
      const prevKey = selectionModel.getRadioKey();
      if (!selectionModel.setRadioKey(rowKey)) return;
      if (prevKey !== null) rowPool.markRowDirty(prevKey);
      if (rowKey !== null) rowPool.markRowDirty(rowKey);
      selectionVersion += 1;
      forceRender = true;
      emitRadioChange();
      renderSync();
    },
    clearRadio(): void {
      instance.setRadioRowKey(null);
    },
    getSelectedRange(): CellRange | null {
      return rangeController.toPublicRange();
    },
    setSelectedRange(range: CellRange | null): void {
      rangeController.setSelectedRange(range);
    },
    setClipboardConfig(config: boolean | ClipboardConfig<Row>): void {
      clipboardCfg = normalizeClipboardConfig(config);
    },
    async copySelection(copyOptions?: {
      copyMode?: ClipboardCopyMode;
      includeHeaders?: boolean;
    }): Promise<string> {
      return clipboardController.copySelection(copyOptions);
    },
    toggleTreeNode(rowKey: RowKey, expanded?: boolean): void {
      if (!treeModel.isActive()) return;
      const beforeIdx = rowIndexMap.get(rowKey);
      if (!treeModel.toggle(rowKey, expanded)) return;
      anchorScrollAfterRebuild(
        beforeIdx,
        () => applySortAndRebuild(true),
        () => rowIndexMap.get(rowKey),
      );
      renderSync();
      emit("tree-expand-change", {
        rowKey,
        expanded: treeModel.getMeta(rowKey)?.isExpanded ?? false,
        expandedKeys: treeModel.getExpandedKeys(),
      });
    },
    expandAllTreeNodes(): void {
      if (!treeModel.isActive() || !treeModel.expandAll()) return;
      applySortAndRebuild(true);
      renderSync();
      emit("tree-expand-change", {
        rowKey: null,
        expanded: true,
        expandedKeys: treeModel.getExpandedKeys(),
      });
    },
    collapseAllTreeNodes(): void {
      if (!treeModel.isActive() || !treeModel.collapseAll()) return;
      applySortAndRebuild(true);
      renderSync();
      emit("tree-expand-change", {
        rowKey: null,
        expanded: false,
        expandedKeys: treeModel.getExpandedKeys(),
      });
    },
    getExpandedTreeKeys(): RowKey[] {
      return treeModel.getExpandedKeys();
    },
    getPaginationSlotHost() {
      return paginationBar.getCustomSlotHost();
    },
    setRemoteMode(remote: { remoteFilter?: boolean; remoteSort?: boolean }) {
      let changed = false;
      if (remote.remoteFilter !== undefined && remote.remoteFilter !== remoteFilterEnabled) {
        remoteFilterEnabled = remote.remoteFilter;
        changed = true;
      }
      if (remote.remoteSort !== undefined && remote.remoteSort !== remoteSortEnabled) {
        remoteSortEnabled = remote.remoteSort;
        changed = true;
      }
      if (changed) {
        applySortAndRebuild(true);
        renderSync();
      }
    },
    setRowPositionMode(mode: RowPositionMode) {
      rowPool.setPositionMode(mode);
      forceRender = true;
      renderSync();
    },
    getScrollPosition() {
      return {
        scrollTop: virtualScrollTop,
        scrollLeft: currentScrollLeft,
      };
    },
    setScrollPosition(pos: { scrollTop?: number; scrollLeft?: number }) {
      stopTouchInertia();
      if (pos.scrollLeft !== undefined) {
        const maxLeft = Math.max(0, columnModel.totalWidth - viewportWidth);
        const nextLeft = clamp(pos.scrollLeft, 0, maxLeft);
        currentScrollLeft = nextLeft;
        viewportEl.scrollLeft = nextLeft;
        scrollbarX.showActivity();
      }
      if (pos.scrollTop !== undefined) {
        applyVerticalScroll(pos.scrollTop, false);
        return;
      }
      renderSync();
    },
    getDiagnostics(): GridRenderDiagnostics {
      const counts = rowPool.getActiveCounts();
      return {
        totalRows: displayRows.length,
        totalColumns: columnModel.getVisibleColumns().length,
        activeDomRows: counts.rows,
        activeDomCells: counts.cells,
        activeHeaderCells: headerRenderer.getActiveHeaderCount(),
        virtualHeight: virtualEngine.getVirtualHeight(),
        domHeight: virtualEngine.getDomHeight(),
        isScaled: false,
      };
    },
    undo(): boolean {
      const batch = historyModel.undo();
      if (!batch) return false;
      applyHistoryBatch(batch, "undo");
      return true;
    },
    redo(): boolean {
      const batch = historyModel.redo();
      if (!batch) return false;
      applyHistoryBatch(batch, "redo");
      return true;
    },
    getHistoryState(): HistorySnapshot {
      return historyModel.getSnapshot();
    },
    clearHistory(): void {
      historyModel.clear();
      syncAllVisualHighlights();
      emitHistoryChange();
    },
    openSearch(initialQuery?: string): void {
      if (!searchEnabled) return;
      searchBarController.open(initialQuery);
    },
    closeSearch(): void {
      cancelAsyncSearch();
      if (searchBarController.isOpen()) {
        searchBarController.close();
      }
      const res = searchModel.clear();
      syncAllVisualHighlights();
      emit("search-change", res);
    },
    find(
      query: string,
      opts?: { caseSensitive?: boolean; jumpToFirst?: boolean },
    ): SearchResult {
      cancelAsyncSearch();
      const res = searchModel.search({
        query,
        caseSensitive: opts?.caseSensitive,
        maxMatches: searchMaxMatches,
        getRowCount: () => getRenderCount(),
        getItemAtRenderIndex: (r) => getDataAtRenderIndex(r),
        columns: columnModel.getDisplayColumns(),
      });
      searchBarController.syncResult(res);
      syncAllVisualHighlights();
      if (opts?.jumpToFirst !== false && res.activeMatch) {
        scrollToSearchMatch(res.activeMatch);
      }
      emit("search-change", res);
      return res;
    },
    findNext(): SearchResult {
      const res = searchModel.next();
      searchBarController.syncResult(res);
      syncAllVisualHighlights();
      scrollToSearchMatch(res.activeMatch);
      emit("search-change", res);
      return res;
    },
    findPrev(): SearchResult {
      const res = searchModel.prev();
      searchBarController.syncResult(res);
      syncAllVisualHighlights();
      scrollToSearchMatch(res.activeMatch);
      emit("search-change", res);
      return res;
    },
    replaceActive(replacement: string): boolean {
      const snapshot = searchModel.getResult();
      const match = snapshot.activeMatch;
      if (!match || !match.field) return false;
      const item = getDataAtRenderIndex(match.renderIndex);
      if (!item) return false;
      const oldValue = getValueByPath(item.row, match.field);
      const newValue = replaceCellQueryValue(
        oldValue,
        snapshot.query,
        replacement,
        snapshot.caseSensitive,
      );
      if (Object.is(oldValue, newValue)) return false;

      recordOriginalField(item.rowKey, match.field, oldValue);
      const nextRow = applyImmutableRowPatch(item.rowKey, item.row, [[match.field, newValue]]);
      if (!insertedKeys.has(item.rowKey)) {
        updatedRowMap.set(item.rowKey, nextRow);
      }
      historyModel.record([
        { rowKey: item.rowKey, colId: match.colId, field: match.field, oldValue, newValue },
      ]);
      if (undoRedoEnabled) emitHistoryChange();

      invalidateMeasuredRow(match.renderIndex, item.rowKey);
      rowPool.markRowDirty(item.rowKey);
      dataVersion += 1;
      forceRender = true;
      emit("row-change", {
        row: nextRow,
        rowKey: item.rowKey,
        rowIndex: item.dataIndex,
        changes: [{ field: match.field, oldValue, newValue, colId: match.colId }],
        source: "api",
      });
      revalidateRowIfNeeded(nextRow, item.dataIndex, item.rowKey);

      const nextRes = searchModel.search({
        query: snapshot.query,
        caseSensitive: snapshot.caseSensitive,
        maxMatches: searchMaxMatches,
        getRowCount: () => getRenderCount(),
        getItemAtRenderIndex: (r) => getDataAtRenderIndex(r),
        columns: columnModel.getDisplayColumns(),
      });
      searchBarController.syncResult(nextRes);
      renderSync();
      triggerFlashCells([{ rowKey: item.rowKey, colId: match.colId }]);
      refreshStatusBar();
      emit("search-change", nextRes);
      return true;
    },
    replaceAll(replacement: string): number {
      const snapshot = searchModel.getResult();
      const allMatches = searchModel.getMatches();
      if (!snapshot.query.trim() || allMatches.length === 0) return 0;

      const histBatch: HistoryFieldChange[] = [];
      const flashTargets: Array<{ rowKey: RowKey; colId: string }> = [];
      const grouped = new Map<
        RowKey,
        { row: Row; dataIndex: number; changes: FieldChange[] }
      >();
      const seenCell = new Set<string>();

      for (let i = 0; i < allMatches.length; i++) {
        const match = allMatches[i]!;
        if (!match.field) continue;
        const cellToken = `${String(match.rowKey)}:${match.field}`;
        if (seenCell.has(cellToken)) continue;
        seenCell.add(cellToken);

        const item = getDataAtRenderIndex(match.renderIndex);
        if (!item) continue;
        const oldValue = getValueByPath(item.row, match.field);
        const newValue = replaceCellQueryValue(
          oldValue,
          snapshot.query,
          replacement,
          snapshot.caseSensitive,
        );
        if (Object.is(oldValue, newValue)) continue;

        recordOriginalField(item.rowKey, match.field, oldValue);
        const nextRow = applyImmutableRowPatch(item.rowKey, item.row, [[match.field, newValue]]);
        if (!insertedKeys.has(item.rowKey)) {
          updatedRowMap.set(item.rowKey, nextRow);
        }
        histBatch.push({
          rowKey: item.rowKey,
          colId: match.colId,
          field: match.field,
          oldValue,
          newValue,
        });

        let bucket = grouped.get(item.rowKey);
        if (!bucket) {
          bucket = { row: nextRow, dataIndex: item.dataIndex, changes: [] };
          grouped.set(item.rowKey, bucket);
        } else {
          bucket.row = nextRow;
        }
        bucket.changes.push({
          field: match.field,
          oldValue,
          newValue,
          colId: match.colId,
        });
        if (flashTargets.length < 60) {
          flashTargets.push({ rowKey: item.rowKey, colId: match.colId });
        }
      }

      if (histBatch.length === 0) return 0;

      historyModel.record(histBatch);
      if (undoRedoEnabled) emitHistoryChange();

      for (const [rowKey, bucket] of grouped.entries()) {
        const renderIdx = rowIndexMap.get(rowKey);
        invalidateMeasuredRow(renderIdx, rowKey);
        rowPool.markRowDirty(rowKey);
        emit("row-change", {
          row: bucket.row,
          rowKey,
          rowIndex: bucket.dataIndex,
          changes: bucket.changes,
          source: "api",
        });
        revalidateRowIfNeeded(bucket.row, bucket.dataIndex, rowKey);
      }

      dataVersion += 1;
      forceRender = true;
      const nextRes = searchModel.search({
        query: snapshot.query,
        caseSensitive: snapshot.caseSensitive,
        maxMatches: searchMaxMatches,
        getRowCount: () => getRenderCount(),
        getItemAtRenderIndex: (r) => getDataAtRenderIndex(r),
        columns: columnModel.getDisplayColumns(),
      });
      searchBarController.syncResult(nextRes);
      renderSync();
      triggerFlashCells(flashTargets);
      refreshStatusBar();
      emit("search-change", nextRes);
      return histBatch.length;
    },
    flashCells(targets: ReadonlyArray<{ rowKey: RowKey; colId: string }>): void {
      triggerFlashCells(targets);
    },
    setHighlightCrosshair(enabled: boolean): void {
      crosshairEnabled = enabled;
      if (!enabled) activeCrosshairColId = null;
      syncAllVisualHighlights();
    },
    getStatusBarSummary(): StatusBarSummary {
      return computeStatusBarSummary();
    },
    setTheme(theme: GridTheme): void {
      if (currentTheme === theme) return;
      currentTheme = theme;
      rootEl.dataset.theme = theme;
      filterPopoverController.close();
      cellTooltipController.hide();
    },
    getTheme(): GridTheme {
      return currentTheme;
    },
    setLoading(loading: boolean): void {
      if (loadingEnabled === loading) return;
      loadingEnabled = loading;
      loadingOverlayEl.hidden = !loading;
    },
    isLoading(): boolean {
      return loadingEnabled;
    },
    setDensity(density: GridDensity): void {
      if (currentDensity === density) return;
      currentDensity = density;
      rootEl.classList.toggle("ut-density-compact", density === "compact");
      rootEl.classList.toggle("ut-density-comfortable", density === "comfortable");
      syncViewportMetrics();
      forceRender = true;
      renderSync();
    },
    setThemeTokens(tokens: GridThemeTokens | null): void {
      applyThemeTokens(rootEl, tokens, appliedThemeTokenKeys);
      syncViewportMetrics();
      forceRender = true;
      renderSync();
    },
    setHeight(height: number | "auto" | undefined): void {
      const wasAuto = currentHeight === "auto";
      currentHeight = height;
      if (!isMaximized) {
        if (height === "auto") {
          virtualScrollTop = 0;
        } else if (wasAuto) {
          if (lastAutoBodyHeightPx !== "") {
            bodyEl.style.height = "";
            lastAutoBodyHeightPx = "";
          }
          cachedBodyHeight = 0;
          viewportHeight = 0;
        }
        applyContainerSize(rootEl, currentHeight);
        scrollController.updateTrackingMode();
        syncViewportMetrics();
        forceRender = true;
        renderSync();
        scrollController.syncSticky();
      }
    },
    setStickyHeader(stickyHeader?: boolean | StickyHeaderConfig): void {
      currentStickyHeader = stickyHeader;
      scrollController.updateTrackingMode();
      scrollController.syncSticky();
      syncScrollbars(getBodyViewportHeight(), columnModel.totalWidth);
    },
    setShowHeader(show: boolean): void {
      if (showHeaderEnabled === show) return;
      showHeaderEnabled = show;
      headerEl.style.display = show ? "" : "none";
      rootEl.classList.toggle("ut-no-header", !show);
      if (!show) {
        headerHeight = 0;
      } else {
        headerHeight =
          headerEl.offsetHeight ||
          (columnModel.maxHeaderDepth > 1 ? 44 + (columnModel.maxHeaderDepth - 1) * 32 : 44);
      }
      layoutVersion += 1;
      forceRender = true;
      syncViewportMetrics();
      renderSync();
      scrollController.syncSticky();
    },
    setEditIcon(editIcon: boolean | string | undefined): void {
      instance.setColumnDefaults({ editIcon });
    },
    setColumnDefaults(defaults: Partial<ColumnDefaults<Row>>): void {
      if (!columnModel.setDefaults(defaults)) return;
      const affectsWidth = "minWidth" in defaults;
      if (affectsWidth) {
        invalidateAutoRowHeights();
        syncViewportMetrics();
      }
      if (affectsWidth || "align" in defaults) {
        rowPool.markAllDirty();
      }
      layoutVersion += 1;
      forceRender = true;
      renderSync();
      if (affectsWidth) {
        scrollController.syncSticky();
      }
    },
    setShowOverflow(mode: OverflowMode | undefined): void {
      if (!isObject(mode) && Object.is(currentShowOverflow, mode)) return;
      currentShowOverflow = mode;
      cellTooltipController.hide();
      invalidateAutoRowHeights();
      rowPool.markAllDirty();
      layoutVersion += 1;
      forceRender = true;
      renderSync();
    },
    setShowHeaderOverflow(mode: OverflowMode | undefined): void {
      if (!isObject(mode) && Object.is(currentShowHeaderOverflow, mode)) return;
      currentShowHeaderOverflow = mode;
      cellTooltipController.hide();
      layoutVersion += 1;
      forceRender = true;
      renderSync();
    },
    setStripe(enabled: boolean): void {
      if (stripeEnabled === enabled) return;
      stripeEnabled = enabled;
      layoutVersion += 1;
      forceRender = true;
      renderSync();
    },
    setBorder(border: "full" | "inner" | "outer" | "none"): void {
      if (borderMode === border) return;
      rootEl.classList.remove(`ut-border-${borderMode}`);
      borderMode = border;
      rootEl.classList.add(`ut-border-${borderMode}`);
      layoutVersion += 1;
      forceRender = true;
      renderSync();
    },
    setLocale(locale: Partial<GridLocale>): void {
      currentLocale = mergeLocale({ ...currentLocale, ...locale });
      exitMaxBtn.textContent = currentLocale.exitFullscreen;
      loadingTextEl.textContent = currentLocale.loadingText;
      statusBarRenderer.applyLocale();
      paginationBar.applyLocale();
      searchBarController.applyLocale();
      emptyLastKey = "";
      layoutVersion += 1;
      forceRender = true;
      renderSync();
      refreshStatusBar();
    },
    getSorts(): SortItem[] {
      return sorts.map((s) => ({ ...s }));
    },
    setFilter(colId: string, value: ColumnFilterValue | null): void {
      if (!filterModel.setFilter(colId, value)) return;
      filterVersion += 1;
      virtualScrollTop = 0;
      let didResetPage = false;
      if (shouldResetPaginationOn("filter") && paginationCurrentPage !== 1) {
        paginationCurrentPage = 1;
        didResetPage = true;
      }
      applySortAndRebuild(true);
      renderSync();
      refreshStatusBar();
      const filters = filterModel.getFilters();
      emit("filter-change", {
        filters,
        activeCount: Object.keys(filters).length,
        triggerColId: colId,
      });
      if (didResetPage) {
        const snap = getPaginationSnapshot();
        emit("page-change", {
          currentPage: snap.currentPage,
          pageSize: snap.pageSize,
          total: snap.total,
          pageCount: snap.pageCount,
          reason: "reset",
        });
      }
    },
    setFilters(filters: ColumnFilterMap): void {
      filterModel.setFilters(filters);
      filterVersion += 1;
      virtualScrollTop = 0;
      let didResetPage = false;
      if (shouldResetPaginationOn("filter") && paginationCurrentPage !== 1) {
        paginationCurrentPage = 1;
        didResetPage = true;
      }
      applySortAndRebuild(true);
      renderSync();
      refreshStatusBar();
      const snap = filterModel.getFilters();
      emit("filter-change", {
        filters: snap,
        activeCount: Object.keys(snap).length,
        triggerColId: null,
      });
      if (didResetPage) {
        const pgSnap = getPaginationSnapshot();
        emit("page-change", {
          currentPage: pgSnap.currentPage,
          pageSize: pgSnap.pageSize,
          total: pgSnap.total,
          pageCount: pgSnap.pageCount,
          reason: "reset",
        });
      }
    },
    clearFilters(colId?: string): void {
      if (!filterModel.clear(colId)) return;
      filterVersion += 1;
      virtualScrollTop = 0;
      let didResetPage = false;
      if (shouldResetPaginationOn("filter") && paginationCurrentPage !== 1) {
        paginationCurrentPage = 1;
        didResetPage = true;
      }
      applySortAndRebuild(true);
      renderSync();
      refreshStatusBar();
      const filters = filterModel.getFilters();
      emit("filter-change", {
        filters,
        activeCount: Object.keys(filters).length,
        triggerColId: colId ?? null,
      });
      if (didResetPage) {
        const pgSnap = getPaginationSnapshot();
        emit("page-change", {
          currentPage: pgSnap.currentPage,
          pageSize: pgSnap.pageSize,
          total: pgSnap.total,
          pageCount: pgSnap.pageCount,
          reason: "reset",
        });
      }
    },
    getFilters(): ColumnFilterMap {
      return filterModel.getFilters();
    },
    getPagination(): PaginationState {
      return getPaginationSnapshot();
    },
    setPagination(patch: boolean | Partial<PaginationConfig>): void {
      const prevEnabled = paginationEnabled;
      const prevMode = paginationMode;
      const prevPage = paginationCurrentPage;
      const prevSize = paginationPageSize;
      const prevSticky = paginationSticky;

      if (patch === false) {
        paginationEnabled = false;
        paginationSticky = undefined;
      } else if (patch === true) {
        paginationEnabled = true;
      } else {
        paginationEnabled = true;
        if (patch.mode !== undefined) paginationMode = patch.mode;
        if (patch.currentPage !== undefined) {
          paginationCurrentPage = Math.max(1, Math.floor(patch.currentPage));
        }
        if (patch.pageSize !== undefined) {
          paginationPageSize = Math.max(1, Math.floor(patch.pageSize));
        }
        if (patch.total !== undefined) {
          paginationTotal = Math.max(0, Math.floor(patch.total));
        }
        if (patch.pageSizes !== undefined && patch.pageSizes.length > 0) {
          paginationPageSizes = patch.pageSizes.slice();
        }
        if (patch.layout !== undefined && patch.layout.length > 0) {
          paginationLayout = patch.layout.slice();
        }
        if (patch.align !== undefined) paginationAlign = patch.align;
        if (patch.hideOnSinglePage !== undefined) {
          paginationHideOnSinglePage = patch.hideOnSinglePage;
        }
        if (patch.disabled !== undefined) paginationDisabled = patch.disabled;
        if ("sticky" in patch) paginationSticky = patch.sticky;
        if (patch.autoScrollTop !== undefined) paginationAutoScrollTop = patch.autoScrollTop;
        if (patch.autoSeq !== undefined) paginationAutoSeq = patch.autoSeq;
        if ("resetPage" in patch) paginationResetPage = patch.resetPage;
        if (patch.hideBuiltin !== undefined) paginationHideBuiltin = patch.hideBuiltin;
      }

      const modeOrSliceChanged =
        prevEnabled !== paginationEnabled ||
        prevMode !== paginationMode ||
        (paginationEnabled &&
          paginationMode === "client" &&
          (prevPage !== paginationCurrentPage || prevSize !== paginationPageSize));

      const seqChanged =
        paginationEnabled &&
        paginationAutoSeq &&
        (prevPage !== paginationCurrentPage || prevSize !== paginationPageSize);

      if (
        paginationAutoScrollTop &&
        (prevPage !== paginationCurrentPage || prevSize !== paginationPageSize)
      ) {
        resetScrollTopForPagination();
      }
      if (modeOrSliceChanged) {
        syncPaginationSlice();
        rebuildBodyEntries(true);
      } else {
        syncPaginationSlice();
        if (seqChanged) {
          rowPool.markAllDirty();
          forceRender = true;
        }
      }

      if (prevSticky !== paginationSticky || prevEnabled !== paginationEnabled) {
        scrollController.updateTrackingMode();
      }
      renderSync();
      scrollController.syncSticky();
      refreshStatusBar();
    },
    destroy() {
      if (destroyed) return;
      destroyed = true;
      const destroyStickyCfg = isObject(currentStickyHeader) ? currentStickyHeader : undefined;
      if (destroyStickyCfg?.rememberScrollKey) {
        ScrollController.saveMemory(destroyStickyCfg.rememberScrollKey, {
          scrollTop: virtualScrollTop,
          scrollLeft: viewportEl.scrollLeft || currentScrollLeft,
        });
      }
      stopTouchInertia();
      rangeController.destroy();
      keyboardController.destroy();
      if (scrollIdleTimer !== null) {
        window.clearTimeout(scrollIdleTimer);
        scrollIdleTimer = null;
      }
      clipboardController.destroy();
      if (cellFlashTimer !== null) {
        window.clearTimeout(cellFlashTimer);
        cellFlashTimer = null;
      }
      flashedCellEls.clear();
      emit("destroy");
      pluginRuntime.destroy();
      scheduler.destroy();
      filterPopoverController.destroy();
      contextMenuController.destroy();
      searchBarController.destroy();
      statusBarRenderer.destroy();
      paginationBar.destroy();
      errorTooltipController.destroy();
      cellTooltipController.destroy();
      loadingOverlayEl.remove();
      appliedThemeTokenKeys.clear();
      if (emptyMounted && options.emptyRenderer) {
        options.emptyRenderer.unmount?.(emptyEl);
        emptyMounted = false;
      }
      emptyEl.remove();
      focusExpandController.destroy();
      dragController.destroy();
      scrollInteraction.destroy();
      scrollController.destroy();
      spanLayerRenderer?.destroy();
      viewportResizeObserver?.disconnect();
      viewportResizeObserver = null;
      bodyEl.removeEventListener("pointerover", handleBodyPointerOver);
      bodyEl.removeEventListener("pointerleave", handleBodyPointerLeave);
      rootEl.removeEventListener("click", handleRootClick);
      rootEl.removeEventListener("input", handleRootFieldAutoClear);
      rootEl.removeEventListener("change", handleRootFieldAutoClear);
      document.removeEventListener("paste", handleDocumentPaste);
      scrollbarY.destroy();
      scrollbarX.destroy();
      pinnedRowRenderer.destroy();
      headerRenderer.destroy();
      rowPool.destroy();
      expandedRowKeys.clear();
      manualRowHeightKeys.clear();
      measuredHeightByKey.clear();
      validationModel.clear();
      historyModel.clear();
      cancelAsyncSearch();
      distinctOptionsCache.clear();
      searchModel.clear();
      listeners.clear();
      rootEl.remove();
    },
  };

  return instance;
}

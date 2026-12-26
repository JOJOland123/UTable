import {
  ColumnModel,
  FilterModel,
  GroupModel,
  SelectionModel,
  TreeModel,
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
  GridBorderMode,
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
  PaginationState,
  RowChangeSource,
  RowKey,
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
import { GridDataStore } from "./GridDataStore";
import { createGridDomScaffold } from "./GridDomScaffold";
import {
  computeGridStatusBarSummary,
  GridCellFlashController,
  GridHistoryController,
} from "./GridHistoryAndStatusController";
import { GridPaginationController } from "./GridPaginationController";
import { GridScrollInteraction } from "./GridScrollInteraction";
import { GridSearchController } from "./GridSearchController";
import { GridValidationController } from "./GridValidationController";
import { HeaderRenderer } from "./HeaderRenderer";
import { KeyboardController } from "./KeyboardController";
import { OverlayScrollbar } from "./OverlayScrollbar";
import { PinnedRowRenderer } from "./PinnedRowRenderer";
import { PluginRuntime } from "./PluginRuntime";
import { RangeSelectionController } from "./RangeSelectionController";
import { RowPool } from "./RowPool";
import type { RenderEntry, RowPositionMode } from "./RowPool";
import { ScrollController, type AutoViewportWindow } from "./ScrollController";
import { SpanLayerRenderer } from "./SpanLayerRenderer";
import { StatusBarRenderer } from "./StatusBarRenderer";
import type { PopupLayerOptions } from "./popupLayer";
import {
  applyContainerSize,
  applyThemeTokens,
  buildSortComparator,
  createRowKeyGetter,
  exportMatrixToCsv,
  getEffectiveHeight,
  isEditableElement,
  isInteractiveElement,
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
  const scheduler = new FrameScheduler();
  groupModel.init(options.grouping);

  const listeners = new Map<keyof GridEventMap<Row>, Set<EventHandler>>();

  let sourceRows: Row[] = [...(options.data ?? [])];
  let displayRows: Row[] = [...sourceRows];
  let renderedRows: Row[] = displayRows;
  let remoteFilterEnabled = Boolean(options.remoteFilter);
  let remoteSortEnabled = Boolean(options.remoteSort);
  let lastTreeAllNodes: Row[] = [];
  let renderEntries: RenderEntry<Row>[] | null = null;
  const rowIndexMap = new Map<RowKey, number>();
  const expandedRowKeys = new Set<RowKey>(options.expandable?.defaultExpandedRowKeys ?? []);
  let pinnedTopRows: Row[] = [...(options.pinnedTopRows ?? [])];
  let pinnedBottomRows: Row[] = [...(options.pinnedBottomRows ?? [])];

  let currentRowKey: RowKey | null = null;
  let currentTheme: GridTheme = options.theme ?? "light";
  let currentDensity: GridDensity = options.density ?? "default";
  let currentLocale: GridLocale = mergeLocale(options.locale);
  let explicitHeight: number | "auto" | undefined = options.height;
  let currentHeight: number | "auto" | undefined = getEffectiveHeight(options.height, options.stickyHeader);
  let currentStickyHeader: boolean | StickyHeaderConfig | undefined = options.stickyHeader;
  let currentShowOverflow: OverflowMode | undefined = options.showOverflow;
  let currentShowHeaderOverflow: OverflowMode | undefined = options.showHeaderOverflow;
  let showHeaderEnabled = options.showHeader !== false;
  let showErrorTooltipEnabled = Boolean(options.showErrorTooltip);
  let loadingEnabled = Boolean(options.loading);
  let stripeEnabled = Boolean(options.stripe);
  let borderMode: GridBorderMode = options.border ?? "full";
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
  let alwaysShowScrollbar = Boolean(options.alwaysShowScrollbar);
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
  let lastAutoBodyHeight = 0;
  let pendingAutoScrollDelta = 0;
  let lastAriaRowCount = "";
  let lastAriaColCount = "";
  let virtualScrollTop = 0;
  let currentScrollLeft = 0;
  let lastRenderedScrollTop = -1;
  let lastRenderedScrollLeft = -1;
  let externalAutoWindow: AutoViewportWindow | null = null;
  let pendingClearHeaderMinHeight = false;
  let lastAutoWindowTop = -1;
  let measurePending = false;
  let isFastDragging = false;
  let externalFastScrollClassActive = false;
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

  const statusBarObj = isObject(options.statusBar) ? options.statusBar : undefined;
  const statusBarEnabled = Boolean(
    options.statusBar && (options.statusBar === true || options.statusBar.enabled !== false),
  );
  const statusBarMaxSample = Math.max(100, statusBarObj?.maxSampleCells ?? 20_000);

  let crosshairEnabled = Boolean(options.highlightCrosshair);
  let activeCrosshairColId: string | null = null;

  let scrollbarY!: OverlayScrollbar;
  let scrollbarX!: OverlayScrollbar;

  const isYDragging = (): boolean => scrollbarY.isDragging();
  const shouldCompensateScrollTop = (): boolean =>
    !isYDragging() && !isFastDragging && performance.now() >= suppressAnchorCompensationUntil;

  // 搭建单视口 + 零占位纯自绘悬浮滚动条 DOM 结构
  const {
    rootEl,
    exitMaxBtn,
    loadingOverlayEl,
    loadingTextEl,
    viewportEl,
    canvasEl,
    headerEl,
    pinnedTopEl,
    stickyGroupEl,
    stickyGroupBarInner,
    stickyGroupTitleNode,
    stickyGroupAggEl,
    bodyEl,
    emptyEl,
    pinnedBottomEl,
  } = createGridDomScaffold({
    options,
    gridId,
    density: currentDensity,
    theme: currentTheme,
    locale: currentLocale,
    loadingEnabled,
    showHeaderEnabled,
    appliedThemeTokenKeys,
    onExitMaximize: () => {
      instance.toggleMaximize(false);
    },
    onStickyGroupClick: () => {
      if (activeStickyGroupKey !== null) {
        instance.toggleGroup(activeStickyGroupKey);
      }
    },
  });
  let emptyMounted = false;
  let emptyLastKey = "";

  const getPopupLayerOptions = (): PopupLayerOptions => ({
    popupContainer: options.popupContainer,
    popupZIndex: options.popupZIndex,
  });

  const pinnedRowRenderer = new PinnedRowRenderer<Row>(pinnedTopEl, pinnedBottomEl);
  const spanLayerRenderer = options.spanMethod ? new SpanLayerRenderer<Row>(bodyEl) : null;
  const statusBarRenderer = new StatusBarRenderer(rootEl, () => currentLocale);
  const paginationController = new GridPaginationController<Row>({
    rootEl,
    initialConfig: options.pagination,
    getLocale: () => currentLocale,
    getPopupLayerOptions,
    getDisplayRowCount: () => displayRows.length,
    onResetScrollTop: () => resetScrollTopForPagination(),
    onClientSliceChanged: () => {
      syncPaginationSlice();
      rebuildBodyEntries(true);
    },
    onServerSeqChanged: () => {
      rowPool.markAllDirty();
      forceRender = true;
    },
    onAfterPageMutation: () => {
      renderSync();
      refreshStatusBar();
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
    onEmitPageChange: (payload) => emit("page-change", payload),
  });

  /** 派发行变更事件并在配置了 selection.checkable 时 O(1) 增量同步单行禁用态 */
  const notifyRowChange = (payload: Parameters<GridEventMap<Row>["row-change"]>[0]): void => {
    let selectionChanged = false;
    if (options.selection?.checkable) {
      const synced = selectionModel.syncRowCheckable(payload.rowKey, payload.row);
      if (synced.changed) {
        selectionVersion += 1;
      }
      selectionChanged = synced.selectionChanged;
    }
    emit("row-change", payload);
    if (selectionChanged) {
      emitCheckboxChange();
    }
  };

  const syncPaginationSlice = (): void => {
    renderedRows = paginationController.sliceDisplayRows(displayRows);
  };
  const searchController = new GridSearchController<Row>({
    rootEl,
    searchConfig: options.search,
    getLocale: () => currentLocale,
    isDestroyed: () => destroyed,
    getRenderCount: () => getRenderCount(),
    getItemAtRenderIndex: (r) => getDataAtRenderIndex(r),
    getDisplayColumns: () => columnModel.getDisplayColumns(),
    scrollToCell: (rowKey, colId) => {
      instance.scrollToCell(rowKey, colId);
    },
    syncAllVisualHighlights: () => syncAllVisualHighlights(),
    emitSearchChange: (res) => emit("search-change", res),
    applyCellPatch: (rowKey, row, field, oldValue, newValue) =>
      dataStore.applyFieldPatch(rowKey, row, field, oldValue, newValue),
    commitReplacements: ({ histBatch, grouped, singleRenderIndex }) => {
      historyController.record(histBatch);
      for (const [rowKey, bucket] of grouped.entries()) {
        const renderIdx =
          singleRenderIndex !== undefined ? singleRenderIndex : rowIndexMap.get(rowKey);
        invalidateMeasuredRow(renderIdx, rowKey);
        rowPool.markRowDirty(rowKey);
        notifyRowChange({
          row: bucket.row,
          rowKey,
          rowIndex: bucket.dataIndex,
          changes: bucket.changes,
          source: "api",
        });
        validationController.revalidateRowIfNeeded(bucket.row, bucket.dataIndex, rowKey);
      }
      dataVersion += 1;
      forceRender = true;
    },
    afterReplaceRender: (flashTargets) => {
      renderSync();
      cellFlashController.triggerFlashCells(flashTargets);
      refreshStatusBar();
    },
  });
  const errorTooltipController = new ErrorTooltipController({
    rootEl,
    bodyEl,
    getTheme: () => currentTheme,
    getPopupLayerOptions,
  });
  const cellFlashController = new GridCellFlashController({
    flashConfig: options.flashChanges,
    getCellElement: (rowKey, colId) => rowPool.getCellElement(rowKey, colId),
    isDestroyed: () => destroyed,
  });
  const validationController = new GridValidationController<Row>({
    rowSchema: options.rowSchema,
    bodyEl,
    isDestroyed: () => destroyed,
    getDisplayRows: () => displayRows,
    getRowKey,
    getColumns: () => columnModel.getDisplayColumns(),
    getRowIndexMap: () => rowIndexMap,
    getSpanCellElement: (renderIdx, colId) => spanLayerRenderer?.getCellElement(renderIdx, colId) ?? null,
    isClientPagination: () => paginationController.isClientMode(),
    jumpToClientRowIndex: (dispIdx) => {
      if (paginationController.jumpToClientRowIndex(dispIdx)) {
        if (paginationController.isAutoScrollTopEnabled()) {
          virtualScrollTop = 0;
        }
        syncPaginationSlice();
        rebuildBodyEntries(true);
        renderSync();
        refreshStatusBar();
        paginationController.emitPageChange("page");
      }
    },
    scrollToCell: (rowKey, colId) => {
      instance.scrollToCell(rowKey, colId);
    },
    isShowErrorTooltipEnabled: () => showErrorTooltipEnabled,
    showErrorTooltip: (targetEl, message) => errorTooltipController.showForElement(targetEl, message),
    hideErrorTooltip: () => errorTooltipController.hide(),
    markRowDirty: (rowKey) => rowPool.markRowDirty(rowKey),
    markAllDirty: () => rowPool.markAllDirty(),
    scheduleRender: () => {
      forceRender = true;
      scheduleRender();
    },
    renderSync: () => {
      forceRender = true;
      renderSync();
    },
    emitValidationChange: (payload) => emit("validation-change", payload),
  });
  let pendingSelectionNotifyAfterTx = false;
  let pendingRadioNotifyAfterTx = false;
  let pendingValidationNotifyAfterTx = false;
  const dataStore = new GridDataStore<Row>({
    getRowKey,
    getSourceRows: () => sourceRows,
    setSourceRows: (rows) => {
      sourceRows = rows;
    },
    getDisplayRows: () => displayRows,
    getRenderedRows: () => renderedRows,
    getLastTreeAllNodes: () => lastTreeAllNodes,
    getRenderEntries: () => renderEntries,
    isTreeActive: () => treeModel.isActive(),
    getTreeChildrenField: () => options.tree?.childrenField ?? "children",
    getRenderIndex: (rowKey) => rowIndexMap.get(rowKey),
    getDataAtRenderIndex: (r) => getDataAtRenderIndex(r),
    invalidateMeasuredRow,
    invalidateRevertedRowHeight: (renderIdx, rowKey) => {
      if (!manualRowHeightKeys.has(rowKey)) {
        measuredHeightByKey.delete(rowKey);
      }
      if (virtualEngine.isDynamicHeight && renderIdx !== undefined) {
        virtualEngine.invalidateRow(renderIdx);
        return true;
      }
      return false;
    },
    clearMinHeights: (rowKeys) => rowPool.clearMinHeights(rowKeys),
    markRowDirty: (rowKey) => rowPool.markRowDirty(rowKey),
    revalidateRowIfNeeded: (row, dataIndex, rowKey) =>
      validationController.revalidateRowIfNeeded(row, dataIndex, rowKey),
    emitRowChange: notifyRowChange,
    onDataMutated: () => {
      dataVersion += 1;
      forceRender = true;
    },
    scheduleRender: () => scheduleRender(),
    renderSync: () => renderSync(),
    refreshStatusBar: () => refreshStatusBar(),
    onRowsRemoved: (removedKeys) => {
      if (validationController.clear(removedKeys).length > 0) {
        pendingValidationNotifyAfterTx = true;
      }
      for (let i = 0; i < removedKeys.length; i++) {
        expandedRowKeys.delete(removedKeys[i]!);
      }
      const pruned = selectionModel.pruneKeys(removedKeys);
      if (pruned.selectionChanged) pendingSelectionNotifyAfterTx = true;
      if (pruned.radioChanged) pendingRadioNotifyAfterTx = true;
    },
    onTransactionCommitted: () => {
      applySortAndRebuild(true);
      renderSync();
      refreshStatusBar();
      if (pendingSelectionNotifyAfterTx) {
        pendingSelectionNotifyAfterTx = false;
        emitCheckboxChange();
      }
      if (pendingRadioNotifyAfterTx) {
        pendingRadioNotifyAfterTx = false;
        emitRadioChange();
      }
      if (pendingValidationNotifyAfterTx) {
        pendingValidationNotifyAfterTx = false;
        validationController.emitValidationChange();
      }
    },
    onRowKeyChanged: () => {
      applySortAndRebuild(true);
      renderSync();
      refreshStatusBar();
    },
    onRowsReverted: (revertedKeys) => {
      historyController.clearRows(revertedKeys);
      if (options.selection?.checkable) {
        let changed = false;
        let selectionChanged = false;
        for (let i = 0; i < revertedKeys.length; i++) {
          const key = revertedKeys[i]!;
          const rIdx = rowIndexMap.get(key);
          const item = rIdx !== undefined ? getDataAtRenderIndex(rIdx) : null;
          const row = item ? item.row : selectionModel.getSyncedRowByKey(key);
          if (row) {
            const res = selectionModel.syncRowCheckable(key, row);
            if (res.changed) changed = true;
            if (res.selectionChanged) selectionChanged = true;
          }
        }
        if (changed) selectionVersion += 1;
        if (selectionChanged) emitCheckboxChange();
      }
    },
    onFullRevert: () => {
      historyController.clear({ emit: historyController.enabled });
      if (options.selection?.checkable) {
        const prevSelectedCount = selectionModel.getState().selectedCount;
        selectionModel.syncRows(treeModel.isActive() ? lastTreeAllNodes : displayRows, getRowKey);
        selectionVersion += 1;
        if (selectionModel.getState().selectedCount !== prevSelectedCount) {
          emitCheckboxChange();
        }
      }
      rowPool.markAllDirty();
    },
  });
  const historyController = new GridHistoryController<Row>({
    undoRedoConfig: options.undoRedo,
    getRowIndexMap: () => rowIndexMap,
    getDataAtRenderIndex: (r) => getDataAtRenderIndex(r),
    applyRowPatch: (rowKey, row, entries) => dataStore.applyImmutableRowPatch(rowKey, row, entries),
    markRowUpdated: (rowKey, nextRow) => dataStore.markUpdated(rowKey, nextRow),
    invalidateMeasuredRow,
    markRowDirty: (rowKey) => rowPool.markRowDirty(rowKey),
    revalidateRowIfNeeded: (row, dataIndex, rowKey) =>
      validationController.revalidateRowIfNeeded(row, dataIndex, rowKey),
    onDataMutated: () => {
      dataVersion += 1;
      forceRender = true;
      renderSync();
    },
    syncAllVisualHighlights: () => syncAllVisualHighlights(),
    triggerFlashCells: (targets) => cellFlashController.triggerFlashCells(targets),
    refreshStatusBar: () => refreshStatusBar(),
    emitRowChange: notifyRowChange,
    emitHistoryChange: (snapshot) => emit("history-change", snapshot),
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
      searchController.cancelAsync();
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
    dataStore.rebuildSourceIndexMap();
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
          scrollController.adjustStickyTopBy(totalScrollDelta);
          pendingAutoScrollDelta += totalScrollDelta;
          scrollController.scheduleSync();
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
    getRowKey: (row, index) => instance.getRowKey(row, index),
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
    setAlwaysShowScrollbar: (always) => instance.setAlwaysShowScrollbar(always),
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

  const computeStatusBarSummary = (): StatusBarSummary =>
    computeGridStatusBarSummary({
      totalRows: displayRows.length,
      selectedRows: selectionModel.getState().selectedCount,
      bounds: rangeController.getNormalizedBounds(),
      displayCols: columnModel.getDisplayColumns(),
      getDataAtRenderIndex,
      maxSample: statusBarMaxSample,
    });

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
    const didResetPage = paginationController.resetPageIfNeeded("sort");
    applySortAndRebuild(true);
    emit("sort-change", { sorts: [...sorts], triggerColId: colId, order: nextOrder });
    if (didResetPage) {
      paginationController.emitPageChange("reset");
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
      pendingClearHeaderMinHeight = true;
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
    hasAnyErrors: () => validationController.hasAnyErrors(),
    getErrors: (rowKey) => validationController.getRowErrors(rowKey),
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
    getSeqStartIndex: () => paginationController.getSeqStart(),
    toggleGroup: (groupKey) => {
      instance.toggleGroup(groupKey);
    },
    isCellCoveredBySpan: spanLayerRenderer
      ? (renderIdx, colId) => spanLayerRenderer.isCellCovered(renderIdx, colId)
      : undefined,
    hasDirtyCells: historyController.showDirtyIndicator
      ? () => historyController.hasDirtyCells()
      : undefined,
    isCellDirty: historyController.showDirtyIndicator
      ? (rowKey, colId) => historyController.isCellDirty(rowKey, colId)
      : undefined,
    hasSearchMatches: searchController.enabled ? () => searchController.hasMatches() : undefined,
    getSearchMatchState: searchController.enabled
      ? (rowKey, colId) => searchController.getMatchState(rowKey, colId)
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
      const nextRow = dataStore.applyFieldPatch(rowKey, currentRow, field, oldValue, value);
      invalidateMeasuredRow(renderIdx, rowKey);
      historyController.record([{ rowKey, colId, field, oldValue, newValue: value }]);
      rowPool.markRowDirty(rowKey);
      dataVersion += 1;
      forceRender = true;
      notifyRowChange({
        row: nextRow,
        rowKey,
        rowIndex: dataIndex,
        changes: [{ field, oldValue, newValue: value, colId }],
        source: "user",
      });
      validationController.revalidateRowIfNeeded(nextRow, dataIndex, rowKey);
      renderSync();
      cellFlashController.triggerFlashCells([{ rowKey, colId }]);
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
          dataStore.recordOriginalField(rowKey, field, oldValue);
          fieldUpdates.push([field, newValue]);
          changes.push({ field, oldValue, newValue, colId });
          histBatch.push({ rowKey, colId, field, oldValue, newValue });
        }
      }
      if (changes.length === 0) return;
      const nextRow = dataStore.applyImmutableRowPatch(rowKey, currentRow, fieldUpdates);
      dataStore.markUpdated(rowKey, nextRow);
      invalidateMeasuredRow(renderIdx, rowKey);
      historyController.record(histBatch);
      rowPool.markRowDirty(rowKey);
      dataVersion += 1;
      forceRender = true;
      notifyRowChange({
        row: nextRow,
        rowKey,
        rowIndex: dataIndex,
        changes,
        source: "user",
      });
      validationController.revalidateRowIfNeeded(nextRow, dataIndex, rowKey);
      renderSync();
      cellFlashController.triggerFlashCells([{ rowKey, colId }]);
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
    const paginationH = paginationController.getHeight();
    const useNativePgSticky = statusBarH === 0 && scrollController.canUseNativePaginationSticky();
    paginationController.setStickyOffset(
      paginationBottomInset,
      useNativePgSticky,
      scrollController.getPaginationStickyOffsetBottom(),
    );
    const bottomBarsH = statusBarH + paginationH;
    const isPaginationStickyActive = paginationH > 0 && paginationBottomInset > 0;
    statusBarRenderer.setStickyOffset(isPaginationStickyActive ? paginationBottomInset : 0);
    const xBottomBase = isPaginationStickyActive
      ? paginationBottomInset + bottomBarsH
      : bottomBarsH;
    const isBottomSticky =
      scrollbarXPosition === "bottom" &&
      (bottomStickyInset > bottomBarsH || isPaginationStickyActive);
    const xBottomOffset = Math.max(bottomBarsH, bottomStickyInset, xBottomBase);
    const yInsetEnd =
      scrollbarXPosition === "top"
        ? Math.max(pinnedBottomHeight + bottomBarsH + 3, bottomStickyInset + 3)
        : Math.max(pinnedBottomHeight + bottomBarsH + 3, xBottomOffset + (hasX ? 13 : 3));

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
    loadingOverlayEl,
    getStickyHeaderConfig: () => currentStickyHeader,
    getPaginationStickyConfig: () => paginationController.getStickyConfig(),
    isAutoHeightMode,
    isLoading: () => loadingEnabled,
    getScrollbarXPosition: () => scrollbarXPosition,
    getHeaderHeight: () => headerHeight,
    getPinnedTopHeight: () => pinnedTopHeight + stickyGroupBarHeight,
    onStickySync: () => {
      pendingAutoScrollDelta = 0;
      syncScrollbars(getBodyViewportHeight(), columnModel.totalWidth);
    },
    onStickyTopChange: (stickyTop) => {
      searchController.setStickyTop(stickyTop);
    },
    onExternalViewportChange: (autoWindow, stickyAlreadySynced) => {
      pendingAutoScrollDelta = 0;
      const nextWinTop = autoWindow.inViewport ? Math.round(autoWindow.top) : -1;
      const deltaY =
        lastAutoWindowTop >= 0 && nextWinTop >= 0 ? Math.abs(nextWinTop - lastAutoWindowTop) : 0;
      if (deltaY > 0) {
        if (deltaY >= 200) {
          isFastDragging = true;
          if (!externalFastScrollClassActive) {
            rootEl.classList.add("ut-fast-scrolling");
            externalFastScrollClassActive = true;
          }
          if (virtualEngine.isDynamicHeight) {
            suppressAnchorCompensationUntil = performance.now() + 180;
          }
        }
        // 仅在快滚态且有实质滚动位移（>= 16px）时调度/续期恢复定时器，普通慢速滚轮不挂定时器
        if (
          (isFastDragging || externalFastScrollClassActive) &&
          (scrollIdleTimer === null || deltaY >= 16)
        ) {
          if (scrollIdleTimer !== null) {
            window.clearTimeout(scrollIdleTimer);
          }
          scrollIdleTimer = window.setTimeout(handleScrollIdle, 100);
        }
      }
      externalAutoWindow = autoWindow;
      try {
        renderSync(stickyAlreadySynced);
      } finally {
        externalAutoWindow = null;
      }
    },
  });

  const resetScrollTopForPagination = (): void => {
    if (!paginationController.isAutoScrollTopEnabled()) return;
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

  const renderSync = (stickyAlreadySynced = false): void => {
    if (destroyed) return;
    renderPending = false;

    const autoHeightMode = isAutoHeightMode();
    const totalVirtualHeight = virtualEngine.getVirtualHeight();
    const renderCount = getRenderCount();
    const targetBodyH = autoHeightMode && renderCount > 0 ? Math.max(1, Math.round(totalVirtualHeight)) : 0;
    // 读写分离：仅在已有高度且非缩小时提前读取外层视口窗口（首帧与高度骤减需先写高度防误裁切/闪白）
    const canReadAutoWindowBeforeResize =
      autoHeightMode &&
      externalAutoWindow === null &&
      lastAutoBodyHeight > 0 &&
      targetBodyH >= lastAutoBodyHeight;
    let autoWindow: AutoViewportWindow | null = canReadAutoWindowBeforeResize
      ? scrollController.getAutoViewportWindow(totalVirtualHeight)
      : externalAutoWindow;
    const scrollDelta = pendingAutoScrollDelta;
    pendingAutoScrollDelta = 0;
    let autoBodyHeightChanged = false;
    if (autoHeightMode && renderCount > 0) {
      const targetBodyPx = `${targetBodyH}px`;
      let deltaH = 0;
      if (lastAutoBodyHeightPx !== targetBodyPx) {
        deltaH = lastAutoBodyHeight > 0 ? targetBodyH - lastAutoBodyHeight : 0;
        bodyEl.style.height = targetBodyPx;
        lastAutoBodyHeightPx = targetBodyPx;
        lastAutoBodyHeight = targetBodyH;
        autoBodyHeightChanged = true;
        scrollController.scheduleSync();
      }
      const netBottomDelta = deltaH - scrollDelta;
      if (netBottomDelta !== 0) {
        scrollController.adjustBottomInsetsBy(netBottomDelta);
      }
    } else if (lastAutoBodyHeightPx !== "") {
      bodyEl.style.height = "";
      lastAutoBodyHeightPx = "";
      lastAutoBodyHeight = 0;
      autoBodyHeightChanged = true;
      scrollController.scheduleSync();
    } else if (scrollDelta !== 0) {
      scrollController.adjustBottomInsetsBy(-scrollDelta);
    }
    if (autoHeightMode && autoWindow === null) {
      autoWindow = scrollController.getAutoViewportWindow(totalVirtualHeight);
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
    const overscan =
      (isYDragging() || isFastDragging) && !options.spanMethod
        ? 1
        : Math.max(2, Math.min(autoHeightMode ? 5 : 4, Math.ceil(220 / avgRowHeight)));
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
        cellTooltipController.onScroll();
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
      const scrollLeftChanged = scrollLeft !== lastRenderedScrollLeft;
      lastRenderedScrollLeft = scrollLeft;
      if (!stickyAlreadySynced || autoBodyHeightChanged || scrollLeftChanged) {
        syncScrollbars(bodyViewportHeight, totalWidth, scrollLeft);
      }
      return;
    }

    const scrollLeftChanged = scrollLeft !== lastRenderedScrollLeft;
    if (scrollTopChanged || scrollLeftChanged) {
      focusExpandController.onScroll();
      filterPopoverController.close();
      errorTooltipController.hide();
      cellTooltipController.onScroll();
    } else if (dataChanged || filterChanged) {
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

    if (pendingClearHeaderMinHeight) {
      pendingClearHeaderMinHeight = false;
      headerRenderer.clearMinHeightLock();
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
        selectionHeaderDisabled: selectionModel.getSelectableCount() === 0,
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

    if (
      !stickyAlreadySynced ||
      autoBodyHeightChanged ||
      scrollLeftChanged ||
      layoutChanged ||
      pinnedChanged
    ) {
      syncScrollbars(bodyViewportHeight, totalWidth, scrollLeft);
    }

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

    if (virtualEngine.isDynamicHeight && !isYDragging() && !isFastDragging) {
      scheduleUnmeasuredCheck();
    }
    if (searchController.hasMatches()) {
      searchController.scheduleTextHighlightSync();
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
          scrollController.adjustStickyTopBy(totalScrollDelta);
          pendingAutoScrollDelta += totalScrollDelta;
          scrollController.scheduleSync();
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
    const measuredHeader = showHeaderEnabled ? headerEl.offsetHeight : 0;
    const nextHeader = showHeaderEnabled ? (measuredHeader || headerHeight) : 0;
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
    const widthChanged = nextWidth > 0 && nextWidth !== viewportWidth;
    if (widthChanged) {
      viewportWidth = nextWidth;
      rootEl.style.setProperty("--ut-viewport-w", `${nextWidth}px`);
      columnModel.layout(viewportWidth);
      if (options.fit !== false) {
        headerRenderer.clearMinHeightLock();
        pendingClearHeaderMinHeight = true;
      }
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

  const resetFastScrollState = (): void => {
    if (scrollIdleTimer !== null) {
      window.clearTimeout(scrollIdleTimer);
      scrollIdleTimer = null;
    }
    isFastDragging = false;
    if (externalFastScrollClassActive) {
      rootEl.classList.remove("ut-fast-scrolling");
      externalFastScrollClassActive = false;
    }
  };

  const handleScrollIdle = (): void => {
    scrollIdleTimer = null;
    if (destroyed) return;
    const wasFastDragging = isFastDragging;
    isFastDragging = false;
    if (externalFastScrollClassActive) {
      rootEl.classList.remove("ut-fast-scrolling");
      externalFastScrollClassActive = false;
    }
    if (wasFastDragging) {
      forceRender = true;
      scheduleRender();
    }
    if (virtualEngine.isDynamicHeight) {
      scheduleUnmeasuredCheck();
    }
  };

  const applyVerticalScroll = (nextTop: number, fromDrag: boolean, immediate = true): void => {
    const clampedTop = clamp(nextTop, 0, getMaxScrollTop());
    if (clampedTop === virtualScrollTop && !immediate) return;
    const deltaY = Math.abs(clampedTop - virtualScrollTop);
    virtualScrollTop = clampedTop;

    if (virtualEngine.isDynamicHeight) {
      if (fromDrag || deltaY >= 150) {
        isFastDragging = true;
        suppressAnchorCompensationUntil = performance.now() + 180;
      }

      if (fromDrag || deltaY >= 150 || isFastDragging) {
        if (scrollIdleTimer !== null) {
          window.clearTimeout(scrollIdleTimer);
        }
        scrollIdleTimer = window.setTimeout(handleScrollIdle, 140);
      }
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
      if (!virtualEngine.isDynamicHeight) {
        if (!destroyed) {
          forceRender = true;
          scheduleRender();
        }
        return;
      }
      suppressAnchorCompensationUntil = performance.now() + 120;
      if (scrollIdleTimer === null && !destroyed) {
        handleScrollIdle();
      } else if (!destroyed) {
        forceRender = true;
        scheduleRender();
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
    historyModel: historyController.model,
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
    recordOriginalField: (k, f, v) => dataStore.recordOriginalField(k, f, v),
    applyRowFields: (k, r, e) => dataStore.applyImmutableRowPatch(k, r, e),
    markRowUpdated: (k, r) => dataStore.markUpdated(k, r),
    revalidateRowIfNeeded: (row, dataIndex, rowKey) =>
      validationController.revalidateRowIfNeeded(row, dataIndex, rowKey),
    onUndoRedoHistoryChange: () => {
      if (historyController.enabled) historyController.emitHistoryChange();
    },
    onDataMutated: () => {
      dataVersion += 1;
      forceRender = true;
      renderSync();
    },
    triggerFlashCells: (targets) => cellFlashController.triggerFlashCells(targets),
    refreshStatusBar,
    emitCopy: (payload) => emit("copy", payload),
    emitPaste: (payload) => emit("paste", payload),
    emitRowChange: notifyRowChange,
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
    if (destroyed || !validationController.hasValidator()) return;
    const target = event.target as HTMLElement | null;
    if (!target || target.closest("[data-ut-grid-id]") !== rootEl) return;
    if (!isEditableElement(target)) return;
    const rowIndex = getRenderIndexFromTarget(target);
    if (rowIndex === null) return;
    const item = getDataAtRenderIndex(rowIndex);
    if (!item || !validationController.hasRowError(item.rowKey)) return;
    validationController.revalidateRowIfNeeded(item.row, item.dataIndex, item.rowKey);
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
    searchEnabled: searchController.enabled,
    undoRedoEnabled: historyController.enabled,
    rangeEnabled,
    isSearchOpen: () => searchController.isOpen(),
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
    canUndo: () => historyController.canUndo(),
    canRedo: () => historyController.canRedo(),
    canExpandRow: (row, dataIndex) => isRowExpandable(row, dataIndex),
    isRowExpanded: (rowKey) => expandedRowKeys.has(rowKey),
    toggleSortColumn,
    setColumnFixed,
    hideColumn,
    exportCsvData,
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
  paginationController.renderBar();
  viewportHeight =
    viewportEl.clientHeight ||
    Math.max(
      100,
      (rootEl.clientHeight || 600) - statusBarRenderer.getHeight() - paginationController.getHeight(),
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
  if (showHeaderEnabled) {
    const measuredHeader = headerEl.offsetHeight;
    if (measuredHeader > 0) {
      headerHeight = measuredHeader;
    }
    headerRenderer.lockCurrentRowHeight();
  }
  if (currentScrollLeft > 0) {
    viewportEl.scrollLeft = currentScrollLeft;
  }
  scrollController.syncSticky();
  refreshStatusBar();

  /** 应用最新生效高度：处理 auto 态切换与残留清理，并在非最大化时同步容器尺寸、视口指标与重绘 */
  const applyEffectiveHeight = (nextHeight: number | "auto" | undefined): void => {
    const wasAuto = currentHeight === "auto";
    currentHeight = nextHeight;
    if (isMaximized) return;
    if (currentHeight === "auto") {
      virtualScrollTop = 0;
    } else if (wasAuto) {
      if (lastAutoBodyHeightPx !== "") {
        bodyEl.style.height = "";
        lastAutoBodyHeightPx = "";
        lastAutoBodyHeight = 0;
      }
      pendingAutoScrollDelta = 0;
      resetFastScrollState();
      cachedBodyHeight = 0;
      viewportHeight = 0;
    }
    applyContainerSize(rootEl, currentHeight);
    scrollController.updateTrackingMode();
    syncViewportMetrics();
    forceRender = true;
    renderSync();
    scrollController.syncSticky();
  };

  instance = {
    use(plugin: GridPlugin<Row>) {
      pluginRuntime.use(plugin);
      return instance;
    },
    on: subscribe,
    getRowKey(row: Row, index = -1): RowKey {
      return getRowKey(row, index);
    },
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
          const prevIdx = dataStore.getSourceIndex(key);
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
      dataStore.clearTracking();
      validationController.clear();
      expandedRowKeys.clear();
      manualRowHeightKeys.clear();
      historyController.clear({ emit: historyController.enabled });
      searchController.clearOnDataReset();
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
      searchController.rerunIfOpen();
      refreshStatusBar();
    },
    updateRow(rowKey: RowKey, patch: Partial<Row>, source: RowChangeSource = "api") {
      dataStore.updateRow(rowKey, patch, source);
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
      dataStore.applyTransaction(tx);
    },
    getRecordset() {
      return dataStore.getRecordset();
    },
    revertData(rowKeys?: RowKey[]) {
      dataStore.revertData(rowKeys);
    },
    setColumns(nextColumns: ColumnDef<Row>[]) {
      focusExpandController.close();
      headerRenderer.clearMinHeightLock();
      pendingClearHeaderMinHeight = true;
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
      headerRenderer.clearMinHeightLock();
      pendingClearHeaderMinHeight = true;
      columnModel.applyColumnState(state);
      layoutVersion += 1;
      forceRender = true;
      scheduleRender();
    },
    async validate(
      rowKeys?: RowKey[],
      validateOpts?: { scrollToError?: boolean; showTooltip?: boolean },
    ): Promise<ValidationErrorMap | null> {
      return validationController.validate(rowKeys, validateOpts);
    },
    clearValidation(rowKeys?: RowKey[]): void {
      validationController.clearValidation(rowKeys);
    },
    setShowErrorTooltip(show: boolean): void {
      showErrorTooltipEnabled = show;
      if (!show) errorTooltipController.hide();
    },
    getValidationErrors(): ValidationErrorMap {
      return validationController.getValidationErrors();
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
    setAlwaysShowScrollbar(always: boolean): void {
      if (alwaysShowScrollbar === always) return;
      alwaysShowScrollbar = always;
      rootEl.classList.toggle("ut-scrollbar-always", always);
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
          lastAutoBodyHeight = 0;
        }
        pendingAutoScrollDelta = 0;
        resetFastScrollState();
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
      return paginationController.getCustomSlotHost();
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
      return historyController.undo();
    },
    redo(): boolean {
      return historyController.redo();
    },
    getHistoryState(): HistorySnapshot {
      return historyController.getHistory();
    },
    clearHistory(): void {
      historyController.clear({ syncVisuals: true, emit: true });
    },
    openSearch(initialQuery?: string): void {
      searchController.open(initialQuery);
    },
    closeSearch(): void {
      searchController.close();
    },
    find(
      query: string,
      opts?: { caseSensitive?: boolean; jumpToFirst?: boolean },
    ): SearchResult {
      return searchController.find(query, opts);
    },
    findNext(): SearchResult {
      return searchController.findNext();
    },
    findPrev(): SearchResult {
      return searchController.findPrev();
    },
    replaceActive(replacement: string): boolean {
      return searchController.replaceActive(replacement);
    },
    replaceAll(replacement: string): number {
      return searchController.replaceAll(replacement);
    },
    flashCells(targets: ReadonlyArray<{ rowKey: RowKey; colId: string }>): void {
      cellFlashController.triggerFlashCells(targets);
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
      rootEl.dataset.themeLocked = "1";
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
      if (loading && isAutoHeightMode()) {
        scrollController.syncSticky();
      } else if (!loading) {
        scrollController.resetLoadingOverlay();
      }
    },
    isLoading(): boolean {
      return loadingEnabled;
    },
    setDensity(density: GridDensity): void {
      if (currentDensity === density) return;
      currentDensity = density;
      headerRenderer.clearMinHeightLock();
      pendingClearHeaderMinHeight = true;
      rootEl.classList.toggle("ut-density-compact", density === "compact");
      rootEl.classList.toggle("ut-density-comfortable", density === "comfortable");
      syncViewportMetrics();
      forceRender = true;
      renderSync();
    },
    setThemeTokens(tokens: GridThemeTokens | null): void {
      headerRenderer.clearMinHeightLock();
      pendingClearHeaderMinHeight = true;
      applyThemeTokens(rootEl, tokens, appliedThemeTokenKeys);
      syncViewportMetrics();
      forceRender = true;
      renderSync();
    },
    setHeight(height: number | "auto" | undefined): void {
      explicitHeight = height;
      const nextHeight = getEffectiveHeight(height, currentStickyHeader);
      if (nextHeight === currentHeight) return;
      applyEffectiveHeight(nextHeight);
    },
    setStickyHeader(stickyHeader?: boolean | StickyHeaderConfig): void {
      currentStickyHeader = stickyHeader;
      const nextHeight = getEffectiveHeight(explicitHeight, stickyHeader);
      if (nextHeight !== currentHeight && !isMaximized) {
        applyEffectiveHeight(nextHeight);
        return;
      }
      currentHeight = nextHeight;
      scrollController.updateTrackingMode();
      scrollController.syncSticky();
      syncScrollbars(getBodyViewportHeight(), columnModel.totalWidth);
    },
    setShowHeader(show: boolean): void {
      if (showHeaderEnabled === show) return;
      showHeaderEnabled = show;
      headerRenderer.clearMinHeightLock();
      pendingClearHeaderMinHeight = true;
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
      if (affectsWidth || "editIcon" in defaults) {
        pendingClearHeaderMinHeight = true;
      }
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
      pendingClearHeaderMinHeight = true;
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
    setBorder(border: GridBorderMode): void {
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
      paginationController.applyLocale();
      searchController.applyLocale();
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
      const didResetPage = paginationController.resetPageIfNeeded("filter");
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
        paginationController.emitPageChange("reset");
      }
    },
    setFilters(filters: ColumnFilterMap): void {
      filterModel.setFilters(filters);
      filterVersion += 1;
      virtualScrollTop = 0;
      const didResetPage = paginationController.resetPageIfNeeded("filter");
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
        paginationController.emitPageChange("reset");
      }
    },
    clearFilters(colId?: string): void {
      if (!filterModel.clear(colId)) return;
      filterVersion += 1;
      virtualScrollTop = 0;
      const didResetPage = paginationController.resetPageIfNeeded("filter");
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
        paginationController.emitPageChange("reset");
      }
    },
    getFilters(): ColumnFilterMap {
      return filterModel.getFilters();
    },
    getPagination(): PaginationState {
      return paginationController.getSnapshot();
    },
    setPagination(patch: boolean | Partial<PaginationConfig>): void {
      const effect = paginationController.applyPatch(patch);
      if (effect.shouldResetScrollTop) {
        resetScrollTopForPagination();
      }
      if (effect.modeOrSliceChanged) {
        syncPaginationSlice();
        rebuildBodyEntries(true);
      } else {
        syncPaginationSlice();
        if (effect.seqChanged) {
          rowPool.markAllDirty();
          forceRender = true;
        }
      }

      if (effect.stickyChanged) {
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
      resetFastScrollState();
      clipboardController.destroy();
      cellFlashController.destroy();
      emit("destroy");
      pluginRuntime.destroy();
      scheduler.destroy();
      filterPopoverController.destroy();
      contextMenuController.destroy();
      searchController.destroy();
      statusBarRenderer.destroy();
      paginationController.destroy();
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
      validationController.clear();
      historyController.clear();
      distinctOptionsCache.clear();
      listeners.clear();
      rootEl.remove();
    },
  };

  return instance;
}

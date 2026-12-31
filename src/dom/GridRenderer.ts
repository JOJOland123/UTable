import {
  ColumnModel,
  FilterModel,
  GroupModel,
  SelectionModel,
  TreeModel,
  VirtualEngine,
  isObject,
  mergeLocale,
  type ClipboardConfig,
  type ClipboardCopyMode,
  type ColumnDefaults,
  type ColumnDef,
  type ColumnFilterMap,
  type ColumnFilterValue,
  type ColumnStateSnapshot,
  type ExportMatrix,
  type GridBorderMode,
  type GridDensity,
  type GridEventMap,
  type GridInstance,
  type GridLocale,
  type GridOptions,
  type GridPlugin,
  type GridTheme,
  type GridThemeTokens,
  type GroupConfig,
  type HistorySnapshot,
  type OverflowMode,
  type PaginationConfig,
  type PaginationState,
  type RowChangeSource,
  type RowKey,
  type SearchResult,
  type SelectionState,
  type SortItem,
  type StatusBarSummary,
  type StickyHeaderConfig,
  type ValidationErrorMap,
} from "../core";
import { CellTooltipController } from "./CellTooltipController";
import { ErrorTooltipController } from "./ErrorTooltipController";
import { FrameScheduler } from "./FrameScheduler";
import { GridAppearanceController } from "./GridAppearanceController";
import { deleteRowMeasuredHeights } from "./GridBodyPipeline";
import { GridContext } from "./GridContext";
import { GridDataCoordinator } from "./GridDataCoordinator";
import { GridDataStore } from "./GridDataStore";
import { createGridDomScaffold } from "./GridDomScaffold";
import {
  computeGridStatusBarSummary,
  GridCellFlashController,
  GridHistoryController,
} from "./GridHistoryAndStatusController";
import { GridInteractionBinder } from "./GridInteractionBinder";
import { GridPaginationController } from "./GridPaginationController";
import { GridRenderEngine } from "./GridRenderEngine";
import { GridScrollCoordinator } from "./GridScrollCoordinator";
import { GridSearchController } from "./GridSearchController";
import { GridValidationController } from "./GridValidationController";
import { PinnedRowRenderer } from "./PinnedRowRenderer";
import { PluginRuntime } from "./PluginRuntime";
import { RowPool, type RowPositionMode } from "./RowPool";
import { SpanLayerRenderer } from "./SpanLayerRenderer";
import { StatusBarRenderer } from "./StatusBarRenderer";
import { createRowKeyGetter, normalizeClipboardConfig } from "./gridHelpers";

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

type ExtendedGridInstance<Row> = GridInstance<Row> & {
  getDiagnostics?: () => GridRenderDiagnostics;
  setRowPositionMode?: (mode: RowPositionMode) => void;
  getPaginationSlotHost?: () => HTMLDivElement | null;
  requestPaginationPage?: (nextPage: number) => void;
  requestPaginationPageSize?: (nextSize: number) => void;
  setRemoteMode?: (remote: { remoteFilter?: boolean; remoteSort?: boolean }) => void;
  onSelectionInvalidated?: (
    listener: (change: { keys: boolean; rows: boolean }) => void,
  ) => () => void;
};

/**
 * 创建 UTable 纯原生 DOM 表格实例（零框架依赖）。
 * 作为纯装配入口（Composition Root），负责初始化 GridContext 与各职责单一的内部协调器并对外暴露 GridInstance。
 * @param container 挂载表格的根 DOM 容器
 * @param options 表格初始化配置项
 * @param internalOptions 可选底层渲染调优参数
 */
export function createGrid<Row = Record<string, unknown>>(
  container: HTMLElement,
  options: GridOptions<Row>,
  internalOptions?: CreateGridInternalOptions,
): ExtendedGridInstance<Row> {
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

  const appliedThemeTokenKeys = new Set<string>();
  const instance = {} as ExtendedGridInstance<Row>;
  let initialized = false;
  /** 数据整体替换（setData）代际号，用于在校验回调触发换源后中止旧批次的后续复检与选区同步 */
  let dataReplaceGeneration = 0;

  const dom = createGridDomScaffold({
    options,
    gridId,
    density: options.density ?? "default",
    theme: options.theme ?? "light",
    locale: mergeLocale(options.locale),
    loadingEnabled: Boolean(options.loading),
    showHeaderEnabled: options.showHeader !== false,
    appliedThemeTokenKeys,
    onExitMaximize: () => {
      instance.toggleMaximize(false);
    },
    onStickyGroupClick: () => {
      if (ctx.activeStickyGroupKey !== null) {
        instance.toggleGroup(ctx.activeStickyGroupKey);
      }
    },
  });

  const ctx = new GridContext<Row>({
    gridId,
    options,
    getRowKey,
    columnModel,
    virtualEngine,
    selectionModel,
    treeModel,
    groupModel,
    filterModel,
    scheduler,
    dom,
    grid: instance,
    appliedThemeTokenKeys,
  });

  const selectionInvalidationListeners = new Set<
    (change: { keys: boolean; rows: boolean }) => void
  >();
  let lastNotifiedDataVersion = ctx.dataVersion;
  let lastNotifiedSelectionVersion = ctx.selectionVersion;

  /** 按数据/选区版本号精确区分键变更与行内容变更，去重通知外部选区镜像失效 */
  const flushSelectionInvalidation = (forceRows = false): void => {
    if (ctx.destroyed) return;
    const dataChanged = ctx.dataVersion !== lastNotifiedDataVersion;
    const selectionChanged = ctx.selectionVersion !== lastNotifiedSelectionVersion;
    if (!forceRows && !dataChanged && !selectionChanged) return;
    lastNotifiedDataVersion = ctx.dataVersion;
    lastNotifiedSelectionVersion = ctx.selectionVersion;
    if (selectionInvalidationListeners.size === 0) return;
    const change = {
      keys: selectionChanged,
      rows: forceRows || dataChanged || selectionChanged,
    };
    for (const listener of selectionInvalidationListeners) {
      listener(change);
    }
  };

  const SELECTION_INVALIDATION_EVENTS = new Set<keyof GridEventMap<Row>>([
    "checkbox-change",
    "radio-change",
    "row-change",
    "sort-change",
    "filter-change",
    "group-expand-change",
  ]);
  const rawEmit = ctx.emit;
  (ctx as { emit: GridContext<Row>["emit"] }).emit = (event, ...args) => {
    if (SELECTION_INVALIDATION_EVENTS.has(event)) {
      flushSelectionInvalidation(event === "group-expand-change");
    }
    rawEmit(event, ...args);
  };

  /** 同步渲染并在数据或选区版本号变化时通知外部选区镜像失效（高频滚动 0 回调开销） */
  const notifyRenderSync = (): void => {
    renderEngine.renderSync();
    flushSelectionInvalidation();
  };

  const statusBarObj = isObject(options.statusBar) ? options.statusBar : undefined;
  const statusBarEnabled = Boolean(
    options.statusBar && (options.statusBar === true || options.statusBar.enabled !== false),
  );
  const statusBarMaxSample = Math.max(100, statusBarObj?.maxSampleCells ?? 20_000);

  const pinnedRowRenderer = new PinnedRowRenderer<Row>(dom.pinnedTopEl, dom.pinnedBottomEl);
  const spanLayerRenderer = options.spanMethod ? new SpanLayerRenderer<Row>(dom.bodyEl) : null;
  const statusBarRenderer = new StatusBarRenderer(dom.rootEl, () => ctx.currentLocale);

  const errorTooltipController = new ErrorTooltipController({
    rootEl: dom.rootEl,
    bodyEl: dom.bodyEl,
    getTheme: () => ctx.currentTheme,
    getPopupLayerOptions: ctx.getPopupLayerOptions,
  });

  const cellTooltipController = new CellTooltipController<Row>({
    rootEl: dom.rootEl,
    getTheme: () => ctx.currentTheme,
    getConfig: () => options.tooltip,
    getGlobalShowOverflow: () => ctx.currentShowOverflow,
    getGlobalShowHeaderOverflow: () => ctx.currentShowHeaderOverflow,
    getPopupLayerOptions: ctx.getPopupLayerOptions,
    getColumn: (colId) => columnModel.getColumn(colId),
    getRowContext: ctx.getTooltipRowContext,
    getGrid: () => instance,
  });

  const rowPool = new RowPool<Row>({
    bodyEl: dom.bodyEl,
    positionMode: internalOptions?.rowPositionMode ?? "transform",
    onRowBatchResize: (measurements) => {
      renderEngine.applyRowHeightMeasurements(measurements, "resize-observer");
    },
  });

  const cellFlashController = new GridCellFlashController({
    flashConfig: options.flashChanges,
    getCellElement: (rowKey, colId) => rowPool.getCellElement(rowKey, colId),
    isDestroyed: () => ctx.destroyed,
  });

  const computeStatusBarSummary = (): StatusBarSummary =>
    computeGridStatusBarSummary({
      totalRows: ctx.displayRows.length,
      selectedRows: selectionModel.getState().selectedCount,
      bounds: interactions.rangeController.getNormalizedBounds(),
      displayCols: columnModel.getDisplayColumns(),
      getDataAtRenderIndex: ctx.getDataAtRenderIndex,
      maxSample: statusBarMaxSample,
    });

  const refreshStatusBar = (): void => {
    if (!statusBarEnabled || ctx.destroyed) return;
    statusBarRenderer.render(computeStatusBarSummary());
  };

  const paginationController = new GridPaginationController<Row>({
    rootEl: dom.rootEl,
    initialConfig: options.pagination,
    getLocale: () => ctx.currentLocale,
    getPopupLayerOptions: ctx.getPopupLayerOptions,
    getDisplayRowCount: () => ctx.displayRows.length,
    onResetScrollTop: () => scrollCoordinator.resetScrollTopForPagination(),
    onClientSliceChanged: () => {
      dataCoordinator.syncPaginationSlice();
      dataCoordinator.rebuildBodyEntries(true);
    },
    onServerSeqChanged: () => {
      rowPool.markAllDirty();
      ctx.forceRender = true;
    },
    onAfterPageMutation: () => {
      notifyRenderSync();
      refreshStatusBar();
    },
    onHeightChange: () => {
      if (ctx.destroyed || !initialized) return;
      if (renderEngine.syncViewportMetrics()) {
        ctx.forceRender = true;
        notifyRenderSync();
      } else {
        scrollCoordinator.syncScrollbars(ctx.getBodyViewportHeight(), columnModel.totalWidth);
      }
    },
    onEmitPageChange: (payload) => ctx.emit("page-change", payload),
  });

  const validationController = new GridValidationController<Row>({
    rowSchema: options.rowSchema,
    bodyEl: dom.bodyEl,
    isDestroyed: () => ctx.destroyed,
    getDisplayRows: () => ctx.displayRows,
    getValidationRows: () => (treeModel.isActive() ? ctx.lastTreeAllNodes : ctx.displayRows),
    expandRowAncestors: (rowKey) => {
      if (!treeModel.isActive()) return;
      const toExpand: RowKey[] = [];
      let cursor = treeModel.getMeta(rowKey)?.parentKey ?? null;
      const visited = new Set<RowKey>();
      while (cursor !== null && !visited.has(cursor)) {
        visited.add(cursor);
        const meta = treeModel.getMeta(cursor);
        if (!meta) break;
        if (!meta.isExpanded) {
          toExpand.push(cursor);
        }
        cursor = meta.parentKey;
      }
      if (toExpand.length === 0) return;
      let changed = false;
      for (let i = toExpand.length - 1; i >= 0; i--) {
        if (treeModel.toggle(toExpand[i]!, true)) {
          changed = true;
        }
      }
      if (!changed) return;
      dataCoordinator.applySortAndRebuild(true);
      notifyRenderSync();
      ctx.emit("tree-expand-change", {
        rowKey: null,
        expanded: true,
        expandedKeys: treeModel.getExpandedKeys(),
      });
    },
    getRowKey,
    getColumns: () => columnModel.getDisplayColumns(),
    getRowIndexMap: () => ctx.rowIndexMap,
    getSpanCellElement: (renderIdx, colId) =>
      spanLayerRenderer?.getCellElement(renderIdx, colId) ?? null,
    isClientPagination: () => paginationController.isClientMode(),
    jumpToClientRowIndex: (dispIdx) => {
      if (paginationController.jumpToClientRowIndex(dispIdx)) {
        if (paginationController.isAutoScrollTopEnabled()) {
          ctx.virtualScrollTop = 0;
        }
        dataCoordinator.syncPaginationSlice();
        dataCoordinator.rebuildBodyEntries(true);
        notifyRenderSync();
        refreshStatusBar();
        paginationController.emitPageChange("page");
      }
    },
    scrollToCell: (rowKey, colId) => {
      scrollCoordinator.scrollToCell(rowKey, colId);
    },
    isShowErrorTooltipEnabled: () => ctx.showErrorTooltipEnabled,
    showErrorTooltip: (targetEl, message) => errorTooltipController.showForElement(targetEl, message),
    hideErrorTooltip: () => errorTooltipController.hide(),
    markRowDirty: (rowKey) => rowPool.markRowDirty(rowKey),
    markAllDirty: () => rowPool.markAllDirty(),
    scheduleRender: () => {
      ctx.forceRender = true;
      renderEngine.scheduleRender();
    },
    renderSync: () => {
      ctx.forceRender = true;
      notifyRenderSync();
    },
    emitValidationChange: (payload) => ctx.emit("validation-change", payload),
  });

  const revalidatePendingRekeyKeys = (
    pendingKeys: readonly RowKey[],
    replaceGen: number,
  ): void => {
    for (let i = 0; i < pendingKeys.length; i++) {
      if (dataReplaceGeneration !== replaceGen || ctx.destroyed) return;
      const nextKey = pendingKeys[i]!;
      const latest = dataStore.getRowByKey(nextKey);
      if (latest) {
        validationController.revalidateRow(latest.row, latest.dataIndex, nextKey);
      }
    }
  };

  const dataStore = new GridDataStore<Row>({
    getRowKey,
    getSourceRows: () => ctx.sourceRows,
    setSourceRows: (rows) => {
      ctx.sourceRows = rows;
    },
    getDisplayRows: () => ctx.displayRows,
    getRenderedRows: () => ctx.renderedRows,
    getLastTreeAllNodes: () => ctx.lastTreeAllNodes,
    getRenderEntries: () => ctx.renderEntries,
    isTreeActive: () => treeModel.isActive(),
    getTreeChildrenField: () => options.tree?.childrenField ?? "children",
    getRenderIndex: (rowKey) => ctx.rowIndexMap.get(rowKey),
    getDataAtRenderIndex: ctx.getDataAtRenderIndex,
    invalidateMeasuredRow: (renderIdx, rowKey) =>
      renderEngine.invalidateMeasuredRow(renderIdx, rowKey),
    invalidateRevertedRowHeight: (renderIdx, rowKey) => {
      if (!ctx.manualRowHeightKeys.has(rowKey)) {
        ctx.measuredHeightByKey.delete(rowKey);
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
    hasValidator: () => validationController.hasValidator(),
    emitRowChange: (payload) => dataCoordinator.notifyRowChange(payload),
    onDataMutated: () => {
      ctx.dataVersion += 1;
      ctx.forceRender = true;
    },
    scheduleRender: () => renderEngine.scheduleRender(),
    renderSync: notifyRenderSync,
    refreshStatusBar,
    onRowsRemoved: (removedKeys) => {
      if (validationController.clear(removedKeys).length > 0) {
        ctx.pendingValidationNotifyAfterTx = true;
      }
      if (removedKeys.length > 0) {
        interactions.clipboardController.notifyRowsRemoved(removedKeys);
        historyController.notifyRowsRemoved(removedKeys);
        searchController.notifyRowsRemoved(removedKeys);
        historyController.clearRows(removedKeys);
      }
      for (let i = 0; i < removedKeys.length; i++) {
        const key = removedKeys[i]!;
        ctx.expandedRowKeys.delete(key);
        ctx.manualRowHeightKeys.delete(key);
        deleteRowMeasuredHeights(ctx.measuredHeightByKey, key);
      }
      const pruned = selectionModel.pruneKeys(removedKeys);
      if (pruned.selectionChanged) ctx.pendingSelectionNotifyAfterTx = true;
      if (pruned.radioChanged) ctx.pendingRadioNotifyAfterTx = true;
    },
    onTransactionCommitted: () => {
      const replaceGen = dataReplaceGeneration;
      const syncResult = dataCoordinator.applySortAndRebuild(true, undefined, {
        pruneDisabledRadio: true,
      });
      if (syncResult.selectionChanged) ctx.pendingSelectionNotifyAfterTx = true;
      if (syncResult.radioChanged) ctx.pendingRadioNotifyAfterTx = true;
      notifyRenderSync();
      if (dataReplaceGeneration !== replaceGen || ctx.destroyed) return;
      refreshStatusBar();
      if (ctx.pendingSelectionNotifyAfterTx) {
        ctx.pendingSelectionNotifyAfterTx = false;
        dataCoordinator.emitCheckboxChange();
        if (dataReplaceGeneration !== replaceGen || ctx.destroyed) return;
      }
      if (ctx.pendingRadioNotifyAfterTx) {
        ctx.pendingRadioNotifyAfterTx = false;
        dataCoordinator.emitRadioChange();
        if (dataReplaceGeneration !== replaceGen || ctx.destroyed) return;
      }
      if (ctx.pendingValidationNotifyAfterTx) {
        ctx.pendingValidationNotifyAfterTx = false;
        validationController.emitValidationChange();
      }
    },
    onRowKeyChanged: (prevKey, nextKey) => {
      const replaceGen = dataReplaceGeneration;
      const pair = [{ prevKey, nextKey }];
      interactions.clipboardController.notifyRowKeyChanged(prevKey, nextKey);
      historyController.notifyRowKeyChanged(prevKey, nextKey);
      searchController.notifyRowKeyChanged(prevKey, nextKey);
      treeModel.rekeyBatch(pair);
      if (selectionModel.rekeyBatch(pair) || (prevKey !== nextKey && selectionModel.isSelectAllMode())) {
        ctx.selectionVersion += 1;
      }
      historyController.rekeyBatch(pair);
      const validationRekey = validationController.rekeyBatch(pair, { emit: false });
      dataCoordinator.rekeyExpandedRows(pair);
      const syncResult = dataCoordinator.applySortAndRebuild(true, undefined, {
        pruneDisabledRadio: true,
      });
      notifyRenderSync();
      if (dataReplaceGeneration !== replaceGen || ctx.destroyed) return;
      refreshStatusBar();
      if (syncResult.selectionChanged) {
        dataCoordinator.emitCheckboxChange();
      }
      if (dataReplaceGeneration !== replaceGen || ctx.destroyed) return;
      if (syncResult.radioChanged) {
        dataCoordinator.emitRadioChange();
      }
      if (dataReplaceGeneration !== replaceGen || ctx.destroyed) return;
      if (validationRekey.changed) {
        validationController.emitValidationChange();
      }
      if (dataReplaceGeneration !== replaceGen || ctx.destroyed) return;
      revalidatePendingRekeyKeys(validationRekey.pendingKeys, replaceGen);
    },
    onBatchRowKeysChanged: (pairs) => {
      const replaceGen = dataReplaceGeneration;
      interactions.clipboardController.notifyBatchRowKeysChanged(pairs);
      historyController.notifyBatchRowKeysChanged(pairs);
      searchController.notifyBatchRowKeysChanged(pairs);
      treeModel.rekeyBatch(pairs);
      if (selectionModel.rekeyBatch(pairs) || selectionModel.isSelectAllMode()) {
        ctx.selectionVersion += 1;
      }
      historyController.rekeyBatch(pairs);
      const validationRekey = validationController.rekeyBatch(pairs, { emit: false });
      dataCoordinator.rekeyExpandedRows(pairs);
      const syncResult = dataCoordinator.applySortAndRebuild(true, undefined, {
        pruneDisabledRadio: true,
      });
      notifyRenderSync();
      if (dataReplaceGeneration !== replaceGen || ctx.destroyed) return;
      refreshStatusBar();
      if (syncResult.selectionChanged) {
        dataCoordinator.emitCheckboxChange();
      }
      if (dataReplaceGeneration !== replaceGen || ctx.destroyed) return;
      if (syncResult.radioChanged) {
        dataCoordinator.emitRadioChange();
      }
      if (dataReplaceGeneration !== replaceGen || ctx.destroyed) return;
      if (validationRekey.changed) {
        validationController.emitValidationChange();
      }
      if (dataReplaceGeneration !== replaceGen || ctx.destroyed) return;
      revalidatePendingRekeyKeys(validationRekey.pendingKeys, replaceGen);
    },
    onRowsReverted: (revertedKeys, rekeyed) => {
      const replaceGen = dataReplaceGeneration;
      historyController.clearRows(revertedKeys);
      let checkboxChanged = false;
      let radioChanged = false;
      if (rekeyed.length > 0) {
        interactions.clipboardController.notifyBatchRowKeysChanged(rekeyed);
        historyController.notifyBatchRowKeysChanged(rekeyed);
        searchController.notifyBatchRowKeysChanged(rekeyed);
        treeModel.rekeyBatch(rekeyed);
        if (selectionModel.rekeyBatch(rekeyed) || selectionModel.isSelectAllMode()) {
          ctx.selectionVersion += 1;
        }
        const validationRekey = validationController.rekeyBatch(rekeyed, { emit: false });
        dataCoordinator.rekeyExpandedRows(rekeyed);
        const syncResult = dataCoordinator.applySortAndRebuild(true, undefined, {
          pruneDisabledRadio: true,
        });
        checkboxChanged = syncResult.selectionChanged;
        radioChanged = syncResult.radioChanged;
        if (validationRekey.changed) {
          validationController.emitValidationChange();
          if (dataReplaceGeneration !== replaceGen || ctx.destroyed) return;
        }
        revalidatePendingRekeyKeys(validationRekey.pendingKeys, replaceGen);
        if (dataReplaceGeneration !== replaceGen || ctx.destroyed) return;
      }
      if (options.selection?.checkable) {
        const rekeyMap =
          rekeyed.length > 0
            ? new Map(rekeyed.map((entry) => [entry.prevKey, entry.nextKey]))
            : null;
        let changed = false;
        for (let i = 0; i < revertedKeys.length; i++) {
          if (dataReplaceGeneration !== replaceGen || ctx.destroyed) return;
          const rawKey = revertedKeys[i]!;
          const key = rekeyMap?.get(rawKey) ?? rawKey;
          const rIdx = ctx.rowIndexMap.get(key);
          const item = rIdx !== undefined ? ctx.getDataAtRenderIndex(rIdx) : null;
          const row = item ? item.row : selectionModel.getSyncedRowByKey(key);
          if (row) {
            const prevRadioKey = selectionModel.getRadioKey();
            const res = selectionModel.syncRowCheckable(key, row);
            if (res.changed) changed = true;
            if (res.selectionChanged) checkboxChanged = true;
            if (selectionModel.getRadioKey() !== prevRadioKey) radioChanged = true;
          }
        }
        if (changed) ctx.selectionVersion += 1;
      }
      if (dataReplaceGeneration !== replaceGen || ctx.destroyed) return;
      if (checkboxChanged) {
        dataCoordinator.emitCheckboxChange();
        if (dataReplaceGeneration !== replaceGen || ctx.destroyed) return;
      }
      if (radioChanged) {
        dataCoordinator.emitRadioChange();
      }
    },
    onFullRevert: (rekeyed) => {
      const replaceGen = dataReplaceGeneration;
      historyController.clear({ emit: historyController.enabled });
      let syncResult = { selectionChanged: false, radioChanged: false };
      if (rekeyed.length > 0) {
        interactions.clipboardController.notifyBatchRowKeysChanged(rekeyed);
        historyController.notifyBatchRowKeysChanged(rekeyed);
        searchController.notifyBatchRowKeysChanged(rekeyed);
        treeModel.rekeyBatch(rekeyed);
        if (selectionModel.rekeyBatch(rekeyed) || selectionModel.isSelectAllMode()) {
          ctx.selectionVersion += 1;
        }
        const validationRekey = validationController.rekeyBatch(rekeyed, { emit: false });
        dataCoordinator.rekeyExpandedRows(rekeyed);
        syncResult = dataCoordinator.applySortAndRebuild(true, undefined, {
          pruneDisabledRadio: true,
        });
        if (validationRekey.changed) {
          validationController.emitValidationChange();
          if (dataReplaceGeneration !== replaceGen || ctx.destroyed) return;
        }
        revalidatePendingRekeyKeys(validationRekey.pendingKeys, replaceGen);
        if (dataReplaceGeneration !== replaceGen || ctx.destroyed) return;
      } else if (options.selection?.checkable) {
        syncResult = selectionModel.syncRows(
          treeModel.isActive() ? ctx.lastTreeAllNodes : ctx.displayRows,
          getRowKey,
          { pruneDisabledRadio: true, isFiltered: dataCoordinator.isFilterActive() },
        );
        ctx.selectionVersion += 1;
      }
      if (dataReplaceGeneration !== replaceGen || ctx.destroyed) return;
      if (syncResult.selectionChanged) {
        dataCoordinator.emitCheckboxChange();
        if (dataReplaceGeneration !== replaceGen || ctx.destroyed) return;
      }
      if (syncResult.radioChanged) {
        dataCoordinator.emitRadioChange();
        if (dataReplaceGeneration !== replaceGen || ctx.destroyed) return;
      }
      rowPool.markAllDirty();
    },
  });

  const historyController = new GridHistoryController<Row>({
    undoRedoConfig: options.undoRedo,
    getRowKey,
    getSourceIndex: (rowKey) => dataStore.getSourceIndex(rowKey),
    getRowIndexMap: () => ctx.rowIndexMap,
    getRowByKey: (rowKey) => dataStore.getRowByKey(rowKey),
    applyRowPatch: (rowKey, row, entries, deferRekey) =>
      dataStore.applyImmutableRowPatch(rowKey, row, entries, deferRekey),
    hasKeyCollision: (plannedRekeys) => dataStore.hasKeyCollision(plannedRekeys),
    validateBatchRowPatches: (patches) => dataStore.validateBatchRowPatches(patches),
    getTreeChildrenField: () =>
      treeModel.isActive() ? (options.tree?.childrenField ?? "children") : "",
    applyTreeStructureBatch: (patches, opts) => dataStore.applyTreeStructureBatch(patches, opts),
    commitRekeyBatch: (pairs) => dataStore.commitRekeyBatch(pairs),
    markRowUpdated: (rowKey, nextRow) => dataStore.markUpdated(rowKey, nextRow),
    invalidateMeasuredRow: (renderIdx, rowKey) =>
      renderEngine.invalidateMeasuredRow(renderIdx, rowKey),
    markRowDirty: (rowKey) => rowPool.markRowDirty(rowKey),
    revalidateRowIfNeeded: (row, dataIndex, rowKey) =>
      validationController.revalidateRowIfNeeded(row, dataIndex, rowKey),
    onDataMutated: notifyRenderSync,
    syncAllVisualHighlights: () => interactions.syncAllVisualHighlights(),
    triggerFlashCells: (targets) => cellFlashController.triggerFlashCells(targets),
    refreshStatusBar,
    emitRowChange: (payload) => dataCoordinator.notifyRowChange(payload),
    emitHistoryChange: (snapshot) => ctx.emit("history-change", snapshot),
    onCleared: () => interactions.clipboardController.notifyHistoryCleared(),
    onHistoryReplayed: () => interactions.clipboardController.notifyHistoryCleared(),
  });

  const searchController = new GridSearchController<Row>({
    rootEl: dom.rootEl,
    searchConfig: options.search,
    getLocale: () => ctx.currentLocale,
    isDestroyed: () => ctx.destroyed,
    getRowKey,
    getSourceIndex: (rowKey) => dataStore.getSourceIndex(rowKey),
    getRenderCount: ctx.getRenderCount,
    getItemAtRenderIndex: ctx.getDataAtRenderIndex,
    getRowByKey: (rowKey) => dataStore.getRowByKey(rowKey),
    getDisplayColumns: () => columnModel.getDisplayColumns(),
    scrollToCell: (rowKey, colId) => {
      scrollCoordinator.scrollToCell(rowKey, colId);
    },
    syncAllVisualHighlights: () => interactions.syncAllVisualHighlights(),
    emitSearchChange: (res) => ctx.emit("search-change", res),
    recordOriginalField: (rowKey, field, oldValue, baseRow, afterRow, precomputedAnchors) =>
      dataStore.recordOriginalField(rowKey, field, oldValue, baseRow, afterRow, precomputedAnchors),
    applyCellPatch: (rowKey, row, field, oldValue, newValue) =>
      dataStore.applyFieldPatch(rowKey, row, field, oldValue, newValue),
    applyRowPatch: (rowKey, row, entries, deferRekey) =>
      dataStore.applyImmutableRowPatch(rowKey, row, entries, deferRekey),
    markRowUpdated: (rowKey, row) => dataStore.markUpdated(rowKey, row),
    hasKeyCollision: (plannedRekeys) => dataStore.hasKeyCollision(plannedRekeys),
    validateBatchRowPatches: (patches) => dataStore.validateBatchRowPatches(patches),
    isTreeActive: () => treeModel.isActive(),
    getTreeChildrenField: () =>
      treeModel.isActive() ? (options.tree?.childrenField ?? "children") : "",
    applyTreeStructureBatch: (patches, opts) => dataStore.applyTreeStructureBatch(patches, opts),
    commitRekeyBatch: (pairs) => dataStore.commitRekeyBatch(pairs),
    recordHistory: (histBatch) => historyController.record(histBatch),
    markRowChanged: (rowKey, singleRenderIndex) => {
      const renderIdx =
        singleRenderIndex !== undefined ? singleRenderIndex : ctx.rowIndexMap.get(rowKey);
      renderEngine.invalidateMeasuredRow(renderIdx, rowKey);
      rowPool.markRowDirty(rowKey);
    },
    emitRowChange: (payload) => dataCoordinator.notifyRowChange(payload),
    revalidateRowIfNeeded: (row, dataIndex, rowKey) =>
      validationController.revalidateRowIfNeeded(row, dataIndex, rowKey),
    afterReplaceRender: (flashTargets) => {
      notifyRenderSync();
      cellFlashController.triggerFlashCells(flashTargets);
      refreshStatusBar();
    },
  });

  const pluginRuntime = new PluginRuntime<Row>({
    rootEl: dom.rootEl,
    canvasEl: dom.canvasEl,
    pinnedTopEl: dom.pinnedTopEl,
    bodyEl: dom.bodyEl,
    getGrid: () => instance,
    subscribe: ctx.subscribe,
    onLayerChanged: () => {
      if (ctx.destroyed || !initialized) return;
      if (renderEngine.syncViewportMetrics()) {
        ctx.forceRender = true;
        notifyRenderSync();
      }
    },
    onTransformsChanged: () => {
      if (ctx.destroyed || !initialized) return;
      dataCoordinator.applySortAndRebuild(true);
      notifyRenderSync();
      refreshStatusBar();
    },
  });

  dom.rootEl.appendChild(dom.exitMaxBtn);
  dom.rootEl.appendChild(dom.viewportEl);
  dom.rootEl.appendChild(dom.loadingOverlayEl);
  statusBarRenderer.configure(statusBarEnabled, statusBarObj?.height ?? 32);
  container.appendChild(dom.rootEl);

  const renderEngine: GridRenderEngine<Row> = new GridRenderEngine<Row>(ctx, {
    rowPool,
    pinnedRowRenderer,
    spanLayerRenderer,
    errorTooltipController,
    cellTooltipController,
    searchController,
  });

  const scrollCoordinator: GridScrollCoordinator<Row> = new GridScrollCoordinator<Row>(ctx, {
    paginationController,
    statusBarRenderer,
    searchController,
    renderSync: notifyRenderSync,
    scheduleRender: renderEngine.scheduleRender,
    scheduleUnmeasuredCheck: renderEngine.scheduleUnmeasuredCheck,
  });

  const dataCoordinator = new GridDataCoordinator<Row>(ctx, {
    rowPool,
    dataStore,
    paginationController,
    validationController,
    historyController,
    searchController,
    pluginRuntime,
    reconcileRangeAfterRowsChange: () => interactions.rangeController.reconcileAfterRowsChange(),
    closeFocusExpand: () => interactions.focusExpandController.close(),
    clearHeaderMinHeightLock: () => interactions.headerRenderer.clearMinHeightLock(),
    onDataReplaced: () => {
      dataReplaceGeneration += 1;
      ctx.pendingSelectionNotifyAfterTx = false;
      ctx.pendingRadioNotifyAfterTx = false;
      ctx.pendingValidationNotifyAfterTx = false;
      interactions.clipboardController.notifyDataReplaced();
      historyController.notifyDataReplaced();
      searchController.notifyDataReplaced();
    },
    anchorScrollAfterRebuild: scrollCoordinator.anchorScrollAfterRebuild,
    resetScrollTopForPagination: scrollCoordinator.resetScrollTopForPagination,
    updateScrollTrackingMode: () => scrollCoordinator.scrollController.updateTrackingMode(),
    syncScrollSticky: () => scrollCoordinator.scrollController.syncSticky(),
    renderSync: notifyRenderSync,
    scheduleRender: renderEngine.scheduleRender,
    refreshStatusBar,
  });

  const interactions = new GridInteractionBinder<Row>(ctx, {
    rowPool,
    spanLayerRenderer,
    dataStore,
    paginationController,
    validationController,
    historyController,
    searchController,
    cellFlashController,
    cellTooltipController,
    dataCoordinator,
    scrollCoordinator,
    renderEngine,
    renderSync: notifyRenderSync,
    refreshStatusBar,
  });

  renderEngine.attachCollaborators({
    scrollCoordinator,
    headerRenderer: interactions.headerRenderer,
    rangeController: interactions.rangeController,
    filterPopoverController: interactions.filterPopoverController,
    focusExpandController: interactions.focusExpandController,
    cellBridge: interactions.cellBridge,
  });

  const appearance = new GridAppearanceController<Row>(ctx, {
    clearHeaderMinHeightLock: () => interactions.headerRenderer.clearMinHeightLock(),
    invalidateAutoRowHeights: renderEngine.invalidateAutoRowHeights,
    markAllRowsDirty: () => rowPool.markAllDirty(),
    hideCellTooltip: () => cellTooltipController.hide(),
    hideErrorTooltip: () => errorTooltipController.hide(),
    closeFilterPopover: () => interactions.filterPopoverController.close(),
    resetFastScrollState: scrollCoordinator.resetFastScrollState,
    updateScrollTrackingMode: () => scrollCoordinator.scrollController.updateTrackingMode(),
    syncScrollSticky: () => scrollCoordinator.scrollController.syncSticky(),
    resetLoadingOverlay: () => scrollCoordinator.scrollController.resetLoadingOverlay(),
    syncScrollbars: () =>
      scrollCoordinator.syncScrollbars(ctx.getBodyViewportHeight(), columnModel.totalWidth),
    syncViewportMetrics: renderEngine.syncViewportMetrics,
    syncAllVisualHighlights: interactions.syncAllVisualHighlights,
    applyStatusBarLocale: () => statusBarRenderer.applyLocale(),
    applyPaginationLocale: () => paginationController.applyLocale(),
    applySearchLocale: () => searchController.applyLocale(),
    renderSync: notifyRenderSync,
    refreshStatusBar,
  });

  const EMPTY_SEARCH_RESULT: SearchResult = {
    query: "",
    caseSensitive: false,
    total: 0,
    activeIndex: -1,
    truncated: false,
    activeMatch: null,
  };

  Object.assign(instance, {
    use(plugin: GridPlugin<Row>) {
      if (!ctx.destroyed) {
        pluginRuntime.use(plugin);
      }
      return instance;
    },
    on: ctx.subscribe,
    getRowKey(row: Row, index = -1): RowKey {
      return getRowKey(row, index);
    },
    getData: () => [...ctx.sourceRows],
    getDisplayData: () => [...ctx.displayRows],
    setData: (nextRows: Row[]) => {
      if (!ctx.destroyed) dataCoordinator.setData(nextRows);
    },
    updateRow: (rowKey: RowKey, patch: Partial<Row>, source: RowChangeSource = "api") => {
      if (!ctx.destroyed) dataStore.updateRow(rowKey, patch, source);
    },
    refreshRows: (rowKeys?: RowKey[]) => {
      if (!ctx.destroyed) dataCoordinator.refreshRows(rowKeys);
    },
    applyTransaction: (tx: { add?: Row[]; update?: Row[]; remove?: RowKey[] }) => {
      if (!ctx.destroyed) dataStore.applyTransaction(tx);
    },
    getRecordset: () => dataStore.getRecordset(),
    revertData: (rowKeys?: RowKey[]) => {
      if (!ctx.destroyed) dataStore.revertData(rowKeys);
    },
    setColumns: (nextColumns: ColumnDef<Row>[]) => {
      if (!ctx.destroyed) dataCoordinator.setColumns(nextColumns);
    },
    getColumnState: (): ColumnStateSnapshot[] => columnModel.getColumnState(),
    applyColumnState: (state: ColumnStateSnapshot[]) => {
      if (!ctx.destroyed) dataCoordinator.applyColumnState(state);
    },
    validate: (
      rowKeys?: RowKey[],
      validateOpts?: { scrollToError?: boolean; showTooltip?: boolean },
    ): Promise<ValidationErrorMap | null> =>
      ctx.destroyed ? Promise.resolve(null) : validationController.validate(rowKeys, validateOpts),
    clearValidation: (rowKeys?: RowKey[]) => {
      if (!ctx.destroyed) validationController.clearValidation(rowKeys);
    },
    setShowErrorTooltip: (show: boolean) => {
      if (!ctx.destroyed) appearance.setShowErrorTooltip(show);
    },
    getValidationErrors: (): ValidationErrorMap => validationController.getValidationErrors(),
    toggleRowExpand: (rowKey: RowKey, expanded?: boolean) => {
      if (!ctx.destroyed) dataCoordinator.toggleRowExpand(rowKey, expanded);
    },
    expandAllRows: () => {
      if (!ctx.destroyed) dataCoordinator.expandAllRows();
    },
    collapseAllRows: () => {
      if (!ctx.destroyed) dataCoordinator.collapseAllRows();
    },
    getExpandedRowKeys: (): RowKey[] => [...ctx.expandedRowKeys],
    setPinnedTopRows: (rows: Row[]) => {
      if (!ctx.destroyed) dataCoordinator.setPinnedTopRows(rows);
    },
    setPinnedBottomRows: (rows: Row[]) => {
      if (!ctx.destroyed) dataCoordinator.setPinnedBottomRows(rows);
    },
    setScrollbarXPosition: (pos: "bottom" | "top") => {
      if (!ctx.destroyed) appearance.setScrollbarXPosition(pos);
    },
    setAlwaysShowScrollbar: (always: boolean) => {
      if (!ctx.destroyed) appearance.setAlwaysShowScrollbar(always);
    },
    reorderColumn: (sourceColId: string, targetColId: string, position: "before" | "after") => {
      if (!ctx.destroyed) dataCoordinator.reorderColumn(sourceColId, targetColId, position);
    },
    setGrouping: (config: GroupConfig<Row> | null) => {
      if (!ctx.destroyed) dataCoordinator.setGrouping(config);
    },
    toggleGroup: (groupKey: RowKey, expanded?: boolean) => {
      if (!ctx.destroyed) dataCoordinator.toggleGroup(groupKey, expanded);
    },
    expandAllGroups: () => {
      if (!ctx.destroyed) dataCoordinator.expandAllGroups();
    },
    collapseAllGroups: () => {
      if (!ctx.destroyed) dataCoordinator.collapseAllGroups();
    },
    scrollToCell: (rowKey?: RowKey | null, colId?: string) => {
      if (!ctx.destroyed) scrollCoordinator.scrollToCell(rowKey, colId);
    },
    toggleMaximize: (force?: boolean) => {
      if (!ctx.destroyed) appearance.toggleMaximize(force);
    },
    getExportData: (): ExportMatrix => dataCoordinator.getExportData(),
    isRowSelected: (rowKey: RowKey): boolean => selectionModel.isSelected(rowKey),
    toggleRowSelection: (rowKey: RowKey, checked?: boolean) => {
      if (!ctx.destroyed) dataCoordinator.toggleRowSelection(rowKey, checked);
    },
    toggleRowsSelection: (rowKeys: readonly RowKey[], checked?: boolean) => {
      if (!ctx.destroyed) dataCoordinator.toggleRowsSelection(rowKeys, checked);
    },
    setSelectedRowKeys: (rowKeys: readonly RowKey[], options?: { clearSelection?: boolean }) => {
      if (!ctx.destroyed) dataCoordinator.setSelectedRowKeys(rowKeys, options);
    },
    toggleAllSelection: (checked?: boolean) => {
      if (!ctx.destroyed) dataCoordinator.toggleAllSelection(checked);
    },
    clearSelection: () => {
      if (!ctx.destroyed) dataCoordinator.clearSelection();
    },
    getSelectionState: (): SelectionState => selectionModel.getState(),
    getSelectedCount: (): number => selectionModel.getSelectedCount(),
    getSelectedRowKeys: (): RowKey[] =>
      selectionModel.getSelectedRowKeys(
        ctx.treeModel.isActive() ? ctx.lastTreeAllNodes : ctx.displayRows,
        getRowKey,
      ),
    getSelectedRows: (): Row[] => {
      if (dataCoordinator.isFilterActive() && !selectionModel.isSelectAllMode()) {
        const keys = selectionModel.getSelectedRowKeys(
          ctx.treeModel.isActive() ? ctx.lastTreeAllNodes : ctx.displayRows,
          getRowKey,
        );
        const result: Row[] = [];
        for (let i = 0; i < keys.length; i++) {
          const found = dataStore.getRowByKey(keys[i]!);
          if (found) result.push(found.row);
        }
        return result;
      }
      return selectionModel.getSelectedRows(
        ctx.treeModel.isActive() ? ctx.lastTreeAllNodes : ctx.displayRows,
        getRowKey,
      );
    },
    getRadioRowKey: (): RowKey | null => selectionModel.getRadioKey(),
    getRadioRow: (): Row | null => dataCoordinator.getRadioRow(),
    setRadioRowKey: (rowKey: RowKey | null) => {
      if (!ctx.destroyed) dataCoordinator.setRadioRowKey(rowKey);
    },
    clearRadio: () => {
      if (!ctx.destroyed) dataCoordinator.setRadioRowKey(null);
    },
    getSelectedRange: () => interactions.rangeController.toPublicRange(),
    setSelectedRange: (range) => {
      if (!ctx.destroyed) interactions.rangeController.setSelectedRange(range);
    },
    setClipboardConfig: (config: boolean | ClipboardConfig<Row>) => {
      if (!ctx.destroyed) ctx.clipboardCfg = normalizeClipboardConfig(config);
    },
    copySelection: (copyOptions?: {
      copyMode?: ClipboardCopyMode;
      includeHeaders?: boolean;
    }): Promise<string> =>
      ctx.destroyed
        ? Promise.resolve("")
        : interactions.clipboardController.copySelection(copyOptions),
    toggleTreeNode: (rowKey: RowKey, expanded?: boolean) => {
      if (!ctx.destroyed) dataCoordinator.toggleTreeNode(rowKey, expanded);
    },
    expandAllTreeNodes: () => {
      if (!ctx.destroyed) dataCoordinator.expandAllTreeNodes();
    },
    collapseAllTreeNodes: () => {
      if (!ctx.destroyed) dataCoordinator.collapseAllTreeNodes();
    },
    getExpandedTreeKeys: (): RowKey[] => treeModel.getExpandedKeys(),
    getPaginationSlotHost: () => (ctx.destroyed ? null : paginationController.getCustomSlotHost()),
    requestPaginationPage: (nextPage: number) => {
      if (!ctx.destroyed) paginationController.requestPageChange(nextPage);
    },
    requestPaginationPageSize: (nextSize: number) => {
      if (!ctx.destroyed) paginationController.requestPageSizeChange(nextSize);
    },
    setRemoteMode: (remote: { remoteFilter?: boolean; remoteSort?: boolean }) => {
      if (!ctx.destroyed) dataCoordinator.setRemoteMode(remote);
    },
    onSelectionInvalidated: (
      listener: (change: { keys: boolean; rows: boolean }) => void,
    ): (() => void) => {
      if (ctx.destroyed) return () => {};
      selectionInvalidationListeners.add(listener);
      return () => {
        selectionInvalidationListeners.delete(listener);
      };
    },
    setRowPositionMode: (mode: RowPositionMode) => {
      if (ctx.destroyed) return;
      rowPool.setPositionMode(mode);
      ctx.forceRender = true;
      notifyRenderSync();
    },
    getScrollPosition: () => scrollCoordinator.getScrollPosition(),
    setScrollPosition: (pos: { scrollTop?: number; scrollLeft?: number }) => {
      if (!ctx.destroyed) scrollCoordinator.setScrollPosition(pos);
    },
    getDiagnostics(): GridRenderDiagnostics {
      const counts = rowPool.getActiveCounts();
      return {
        totalRows: ctx.displayRows.length,
        totalColumns: columnModel.getVisibleColumns().length,
        activeDomRows: counts.rows,
        activeDomCells: counts.cells,
        activeHeaderCells: interactions.headerRenderer.getActiveHeaderCount(),
        virtualHeight: virtualEngine.getVirtualHeight(),
        domHeight: virtualEngine.getDomHeight(),
        isScaled: false,
      };
    },
    undo: (): boolean => (ctx.destroyed ? false : historyController.undo()),
    redo: (): boolean => (ctx.destroyed ? false : historyController.redo()),
    getHistoryState: (): HistorySnapshot => historyController.getHistory(),
    clearHistory: () => {
      if (!ctx.destroyed) historyController.clear({ syncVisuals: true, emit: true });
    },
    openSearch: (initialQuery?: string) => {
      if (!ctx.destroyed) searchController.open(initialQuery);
    },
    closeSearch: () => {
      if (!ctx.destroyed) searchController.close();
    },
    find: (
      query: string,
      opts?: { caseSensitive?: boolean; jumpToFirst?: boolean },
    ): SearchResult =>
      ctx.destroyed ? { ...EMPTY_SEARCH_RESULT } : searchController.find(query, opts),
    findNext: (): SearchResult =>
      ctx.destroyed ? { ...EMPTY_SEARCH_RESULT } : searchController.findNext(),
    findPrev: (): SearchResult =>
      ctx.destroyed ? { ...EMPTY_SEARCH_RESULT } : searchController.findPrev(),
    replaceActive: (replacement: string): boolean =>
      ctx.destroyed ? false : searchController.replaceActive(replacement),
    replaceAll: (replacement: string): number =>
      ctx.destroyed ? 0 : searchController.replaceAll(replacement),
    flashCells: (targets: ReadonlyArray<{ rowKey: RowKey; colId: string }>) => {
      if (!ctx.destroyed) cellFlashController.triggerFlashCells(targets);
    },
    setHighlightCrosshair: (enabled: boolean) => {
      if (!ctx.destroyed) appearance.setHighlightCrosshair(enabled);
    },
    getStatusBarSummary: (): StatusBarSummary => computeStatusBarSummary(),
    setTheme: (theme: GridTheme) => {
      if (!ctx.destroyed) appearance.setTheme(theme);
    },
    getTheme: (): GridTheme => appearance.getTheme(),
    setLoading: (loading: boolean) => {
      if (!ctx.destroyed) appearance.setLoading(loading);
    },
    isLoading: (): boolean => appearance.isLoading(),
    setDensity: (density: GridDensity) => {
      if (!ctx.destroyed) appearance.setDensity(density);
    },
    setThemeTokens: (tokens: GridThemeTokens | null) => {
      if (!ctx.destroyed) appearance.setThemeTokens(tokens);
    },
    setHeight: (height: number | "auto" | undefined) => {
      if (!ctx.destroyed) appearance.setHeight(height);
    },
    setStickyHeader: (stickyHeader?: boolean | StickyHeaderConfig) => {
      if (!ctx.destroyed) appearance.setStickyHeader(stickyHeader);
    },
    setShowHeader: (show: boolean) => {
      if (!ctx.destroyed) appearance.setShowHeader(show);
    },
    setEditIcon: (editIcon: boolean | string | undefined) => {
      if (!ctx.destroyed) appearance.setColumnDefaults({ editIcon });
    },
    setColumnDefaults: (defaults: Partial<ColumnDefaults<Row>>) => {
      if (!ctx.destroyed) appearance.setColumnDefaults(defaults);
    },
    setFit: (fit: boolean) => {
      if (!ctx.destroyed) appearance.setFit(fit);
    },
    setShowOverflow: (mode: OverflowMode | undefined) => {
      if (!ctx.destroyed) appearance.setShowOverflow(mode);
    },
    setShowHeaderOverflow: (mode: OverflowMode | undefined) => {
      if (!ctx.destroyed) appearance.setShowHeaderOverflow(mode);
    },
    setStripe: (enabled: boolean) => {
      if (!ctx.destroyed) appearance.setStripe(enabled);
    },
    setBorder: (border: GridBorderMode) => {
      if (!ctx.destroyed) appearance.setBorder(border);
    },
    setLocale: (locale: Partial<GridLocale>) => {
      if (!ctx.destroyed) appearance.setLocale(locale);
    },
    getSorts: (): SortItem[] => ctx.sorts.map((s) => ({ ...s })),
    setFilter: (colId: string, value: ColumnFilterValue | null, options?: { silent?: boolean }) => {
      if (!ctx.destroyed) dataCoordinator.setFilter(colId, value, options);
    },
    setFilters: (filters: ColumnFilterMap, options?: { silent?: boolean }) => {
      if (!ctx.destroyed) dataCoordinator.setFilters(filters, options);
    },
    clearFilters: (colId?: string, options?: { silent?: boolean }) => {
      if (!ctx.destroyed) dataCoordinator.clearFilters(colId, options);
    },
    getFilters: (): ColumnFilterMap => filterModel.getFilters(),
    getPagination: (): PaginationState => paginationController.getSnapshot(),
    setPagination: (patch: boolean | Partial<PaginationConfig>) => {
      if (!ctx.destroyed) dataCoordinator.setPagination(patch);
    },
    destroy() {
      if (ctx.destroyed) return;
      ctx.destroyed = true;
      let firstError: unknown;
      let hasError = false;
      const runSafe = (fn: () => void): void => {
        try {
          fn();
        } catch (err) {
          if (!hasError) {
            hasError = true;
            firstError = err;
          }
        }
      };
      runSafe(() => scrollCoordinator.saveScrollMemory());
      runSafe(() => scrollCoordinator.stopTouchInertia());
      runSafe(() => cellFlashController.destroy());
      runSafe(() => ctx.emit("destroy"));
      runSafe(() => pluginRuntime.destroy());
      runSafe(() => scheduler.destroy());
      runSafe(() => interactions.destroy());
      runSafe(() => searchController.destroy());
      runSafe(() => statusBarRenderer.destroy());
      runSafe(() => paginationController.destroy());
      runSafe(() => errorTooltipController.destroy());
      runSafe(() => cellTooltipController.destroy());
      runSafe(() => dom.loadingOverlayEl.remove());
      ctx.appliedThemeTokenKeys.clear();
      runSafe(() => renderEngine.destroy());
      runSafe(() => scrollCoordinator.destroy());
      runSafe(() => spanLayerRenderer?.destroy());
      runSafe(() => pinnedRowRenderer.destroy());
      runSafe(() => rowPool.destroy());
      ctx.expandedRowKeys.clear();
      ctx.manualRowHeightKeys.clear();
      ctx.measuredHeightByKey.clear();
      runSafe(() => validationController.clear());
      runSafe(() => historyController.clear());
      ctx.distinctOptionsCache.clear();
      ctx.listeners.clear();
      selectionInvalidationListeners.clear();
      runSafe(() => dom.rootEl.remove());
      if (hasError) throw firstError;
    },
  } satisfies ExtendedGridInstance<Row>);

  // 启动尺寸监听并执行零首屏回流初始化序列
  renderEngine.setupResizeObserver();

  ctx.viewportWidth = dom.viewportEl.clientWidth || dom.rootEl.clientWidth || 1000;
  ctx.viewportTopOffset = dom.viewportEl.offsetTop;
  paginationController.renderBar();
  ctx.viewportHeight =
    dom.viewportEl.clientHeight ||
    Math.max(
      100,
      (dom.rootEl.clientHeight || 600) -
        statusBarRenderer.getHeight() -
        paginationController.getHeight(),
    );
  columnModel.setColumns(options.columns, ctx.viewportWidth);
  dom.rootEl.style.setProperty("--ut-viewport-w", `${ctx.viewportWidth}px`);
  ctx.headerHeight = !ctx.showHeaderEnabled
    ? 0
    : columnModel.maxHeaderDepth > 1
      ? 44 + (columnModel.maxHeaderDepth - 1) * 32
      : 44;
  ctx.pinnedTopHeight = ctx.pinnedTopRows.length * 36;
  ctx.pinnedBottomHeight = (ctx.pinnedBottomRows.length + (options.showSummary ? 1 : 0)) * 36;
  ctx.cachedBodyHeight = Math.max(
    100,
    ctx.viewportHeight - ctx.headerHeight - ctx.pinnedTopHeight - ctx.pinnedBottomHeight,
  );
  treeModel.init(ctx.sourceRows, getRowKey, options.tree);
  dataCoordinator.applySortAndRebuild();
  dataCoordinator.initDefaultExpandedRows();
  if (ctx.expandedRowKeys.size > 0) {
    dataCoordinator.rebuildBodyEntries(false);
  }
  scrollCoordinator.restoreScrollMemory();
  initialized = true;
  notifyRenderSync();
  if (ctx.destroyed) {
    return instance;
  }
  if (ctx.showHeaderEnabled) {
    const measuredHeader = dom.headerEl.offsetHeight;
    if (measuredHeader > 0) {
      ctx.headerHeight = measuredHeader;
    }
    interactions.headerRenderer.lockCurrentRowHeight();
  }
  if (ctx.currentScrollLeft > 0) {
    dom.viewportEl.scrollLeft = ctx.currentScrollLeft;
  }
  scrollCoordinator.scrollController.syncSticky();
  refreshStatusBar();

  return instance;
}

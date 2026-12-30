import {
  clamp,
  getValueByPath,
  type FieldChange,
  type HistoryFieldChange,
  type HistoryPathAnchor,
} from "../core";
import type { CellRangeFlags, CellRenderBridge } from "./CellPool";
import type { CellTooltipController } from "./CellTooltipController";
import { ContextMenuController } from "./ContextMenuController";
import { DragController } from "./DragController";
import { FilterPopoverController } from "./FilterPopoverController";
import { FocusExpandController } from "./FocusExpandController";
import { GridClipboard } from "./GridClipboard";
import type { GridContext } from "./GridContext";
import type { GridDataCoordinator } from "./GridDataCoordinator";
import {
  extractTreePathAnchors,
  mapDisplayPathToSourcePath,
  type GridDataStore,
  type SourceArrayKeyIndexCache,
} from "./GridDataStore";
import type {
  GridCellFlashController,
  GridHistoryController,
} from "./GridHistoryAndStatusController";
import type { GridPaginationController } from "./GridPaginationController";
import type { GridRenderEngine } from "./GridRenderEngine";
import type { GridScrollCoordinator } from "./GridScrollCoordinator";
import type { GridSearchController } from "./GridSearchController";
import type { GridValidationController } from "./GridValidationController";
import { HeaderRenderer } from "./HeaderRenderer";
import { KeyboardController } from "./KeyboardController";
import { RangeSelectionController } from "./RangeSelectionController";
import type { RowPool } from "./RowPool";
import type { SpanLayerRenderer } from "./SpanLayerRenderer";
import {
  exportMatrixToCsv,
  getCellOverflowSpec,
  getHeaderOverflowSpec,
  isEditableElement,
  isInteractiveElement,
  moveFlatSourceRow,
  moveTreeSourceRow,
} from "./gridHelpers";

/** GridInteractionBinder 外部协作者集合 */
export interface GridInteractionBinderDeps<Row> {
  rowPool: RowPool<Row>;
  spanLayerRenderer: SpanLayerRenderer<Row> | null;
  dataStore: GridDataStore<Row>;
  paginationController: GridPaginationController<Row>;
  validationController: GridValidationController<Row>;
  historyController: GridHistoryController<Row>;
  searchController: GridSearchController<Row>;
  cellFlashController: GridCellFlashController;
  cellTooltipController: CellTooltipController<Row>;
  dataCoordinator: GridDataCoordinator<Row>;
  scrollCoordinator: GridScrollCoordinator<Row>;
  renderEngine: GridRenderEngine<Row>;
  renderSync: () => void;
  refreshStatusBar: () => void;
}

/**
 * 表格交互装配与表体 DOM 事件委托中心：
 * 统一装配 HeaderRenderer、RangeSelectionController、FilterPopoverController、GridClipboard、
 * KeyboardController、FocusExpandController、ContextMenuController、DragController，
 * 并维护 cellBridge 与根容器事件委托，析构时按既定安全顺序集中清理。
 */
export class GridInteractionBinder<Row> {
  private readonly ctx: GridContext<Row>;
  private readonly deps: GridInteractionBinderDeps<Row>;

  readonly rangeController: RangeSelectionController<Row>;
  readonly filterPopoverController: FilterPopoverController<Row>;
  readonly headerRenderer: HeaderRenderer<Row>;
  readonly cellBridge: CellRenderBridge<Row>;
  readonly clipboardController: GridClipboard<Row>;
  readonly keyboardController: KeyboardController<Row>;
  readonly focusExpandController: FocusExpandController<Row>;
  readonly contextMenuController: ContextMenuController<Row>;
  readonly dragController: DragController<Row>;

  constructor(ctx: GridContext<Row>, deps: GridInteractionBinderDeps<Row>) {
    this.ctx = ctx;
    this.deps = deps;

    const { rootEl, headerEl, bodyEl, viewportEl, pinnedBottomEl } = ctx.dom;
    const {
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
      renderSync,
      refreshStatusBar,
    } = deps;

    this.rangeController = new RangeSelectionController<Row>({
      rootEl,
      bodyEl,
      enabled: ctx.rangeEnabled,
      isRowResizable: () => Boolean(ctx.options.rowResizable),
      getRenderCount: ctx.getRenderCount,
      getDisplayColumns: () => ctx.columnModel.getDisplayColumns(),
      getColumn: (colId) => ctx.columnModel.getColumn(colId),
      getColIndex: (colId) => {
        ctx.ensureVisibleColMap();
        return ctx.visibleColIndexMap.get(colId);
      },
      getColIndexAtViewportX: (localX, scrollLeft, vpWidth) =>
        ctx.columnModel.getDisplayColumnIndexAtViewportX(localX, scrollLeft, vpWidth),
      getDataAtRenderIndex: ctx.getDataAtRenderIndex,
      getRenderIndexByKey: (rowKey) => ctx.rowIndexMap.get(rowKey),
      getRenderIndexFromTarget: ctx.getRenderIndexFromTarget,
      getRowIndexAtOffset: (offset) => ctx.virtualEngine.getRowIndexAtOffset(offset),
      getScrollState: () => ({
        scrollTop: ctx.virtualScrollTop,
        maxScrollTop: ctx.getMaxScrollTop(),
        scrollLeft: ctx.currentScrollLeft,
        viewportWidth: ctx.viewportWidth,
        totalWidth: ctx.columnModel.totalWidth,
      }),
      scrollByDrag: (deltaX, deltaY) => {
        if (deltaY !== 0) {
          ctx.virtualScrollTop = clamp(ctx.virtualScrollTop + deltaY, 0, ctx.getMaxScrollTop());
          scrollCoordinator.scrollbarY.showActivity();
        }
        if (deltaX !== 0) {
          const maxLeft = Math.max(0, ctx.columnModel.totalWidth - ctx.viewportWidth);
          const nextLeft = clamp(ctx.currentScrollLeft + deltaX, 0, maxLeft);
          ctx.currentScrollLeft = nextLeft;
          viewportEl.scrollLeft = nextLeft;
          scrollCoordinator.scrollbarX.showActivity();
        }
      },
      onRangeChange: (range) => ctx.emit("range-selection-change", { range }),
      onHideTooltip: () => cellTooltipController.hide(),
      onRenderSync: renderSync,
      onRefreshStatusBar: refreshStatusBar,
      isDestroyed: () => ctx.destroyed,
    });

    this.filterPopoverController = new FilterPopoverController<Row>({
      rootEl,
      getColumn: (colId) => ctx.columnModel.getColumn(colId),
      getFilterValue: (colId) => ctx.filterModel.getFilter(colId),
      getDistinctOptions: (col) => dataCoordinator.getDistinctFilterOptions(col),
      getLocale: () => ctx.currentLocale,
      getPopupLayerOptions: ctx.getPopupLayerOptions,
      onApply: (colId, val) => {
        ctx.grid.setFilter(colId, val);
      },
    });

    this.focusExpandController = new FocusExpandController<Row>({
      rootEl,
      bodyEl,
      getGlobalConfig: () => ctx.options.focusExpand,
      getColumn: (colId) => ctx.columnModel.getColumn(colId),
      isRangeDragging: () => this.rangeController.isDragging(),
      onExpand: () => cellTooltipController.hide(),
    });

    this.headerRenderer = new HeaderRenderer<Row>({
      headerEl,
      grid: ctx.grid,
      getLocale: () => ctx.currentLocale,
      headerCellClassName: ctx.options.headerCellClassName,
      getHeaderOverflowSpec: (col) =>
        getHeaderOverflowSpec(col.def, ctx.currentShowHeaderOverflow, ctx.options.tooltip),
      onToggleAllSelection: () => {
        ctx.grid.toggleAllSelection();
      },
      onFilterClick: (colId, anchorEl) => {
        cellTooltipController.hide();
        this.filterPopoverController.toggle(colId, anchorEl);
      },
      onSortClick: dataCoordinator.toggleColumnSort,
      getColumnMinWidth: (colId) => ctx.columnModel.getColumn(colId)?.minWidth ?? 40,
      onColumnResize: (colId, nextWidth) => {
        this.focusExpandController.close();
        const appliedWidth = ctx.columnModel.resizeColumn(colId, nextWidth);
        ctx.pendingClearHeaderMinHeight = true;
        renderEngine.invalidateAutoRowHeights();
        ctx.layoutVersion += 1;
        ctx.forceRender = true;
        renderSync();
        return appliedWidth;
      },
    });

    const treeIndentSize = ctx.options.tree?.indentSize ?? 18;

    this.cellBridge = {
      gridId: ctx.gridId,
      grid: ctx.grid,
      hasAnyErrors: () => validationController.hasAnyErrors(),
      getErrors: (rowKey) => validationController.getRowErrors(rowKey),
      isRowSelected: (rowKey) => ctx.selectionModel.isSelected(rowKey),
      isRowCheckable: (rowKey) => ctx.selectionModel.isKeyCheckable(rowKey),
      toggleRowSelection: (rowKey, checked) => {
        ctx.grid.toggleRowSelection(rowKey, checked);
      },
      getRadioRowKey: () => ctx.selectionModel.getRadioKey(),
      setRadioRowKey: (rowKey) => {
        ctx.grid.setRadioRowKey(rowKey);
      },
      get treeColId() {
        return ctx.findTreeColId();
      },
      treeIndentSize,
      getTreeMeta: (rowKey) => (ctx.treeModel.isActive() ? ctx.treeModel.getMeta(rowKey) : null),
      toggleTreeNode: (rowKey) => {
        ctx.grid.toggleTreeNode(rowKey);
      },
      isRowExpanded: (rowKey) => ctx.expandedRowKeys.has(rowKey),
      isRowExpandable: (row, dataIndex) => ctx.isRowExpandable(row, dataIndex),
      toggleRowExpand: (rowKey) => {
        ctx.grid.toggleRowExpand(rowKey);
      },
      getSeqStartIndex: () => paginationController.getSeqStart(),
      toggleGroup: (groupKey) => {
        ctx.grid.toggleGroup(groupKey);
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
      getCrosshairColId: () => (ctx.crosshairEnabled ? ctx.activeCrosshairColId : null),
      getCellRangeFlags: (rowIndex, colId): CellRangeFlags | null =>
        this.rangeController.getCellFlags(rowIndex, colId),
      getSpanRangeFlags: (rowStart, rowEnd, colStart, colEnd): CellRangeFlags | null =>
        this.rangeController.getSpanFlags(rowStart, rowEnd, colStart, colEnd),
      setValue: (row, rowKey, dataIndex, colId, field, value) => {
        if (ctx.destroyed) return;
        const renderIdx = ctx.rowIndexMap.get(rowKey);
        const latestItem = renderIdx !== undefined ? ctx.getDataAtRenderIndex(renderIdx) : null;
        const viewRow = latestItem?.row ?? row;
        const latestSource = dataStore.getRowByKey(rowKey);
        const currentRow = latestSource?.row ?? viewRow;
        const sourceField = mapDisplayPathToSourcePath(
          viewRow,
          currentRow,
          field,
          ctx.getRowKey,
        );
        if (sourceField === null) return;
        const oldValue = getValueByPath(currentRow, sourceField);
        if (oldValue === value) return;
        const gen = dataStore.getDataGeneration();
        const patched = dataStore.applyFieldPatch(
          rowKey,
          currentRow,
          sourceField,
          oldValue,
          value,
        );
        if (patched.rejected || patched.aborted || dataStore.getDataGeneration() !== gen) return;
        const { row: nextRow, rowKey: effectiveKey } = patched;
        const pathAnchors = ctx.treeModel.isActive()
          ? extractTreePathAnchors(
              currentRow,
              nextRow,
              sourceField,
              ctx.options.tree?.childrenField ?? "children",
              ctx.getRowKey,
            )
          : undefined;
        const effectiveRenderIdx = ctx.rowIndexMap.get(effectiveKey);
        renderEngine.invalidateMeasuredRow(effectiveRenderIdx, effectiveKey);
        historyController.record([
          { rowKey: effectiveKey, colId, field: sourceField, oldValue, newValue: value, pathAnchors },
        ]);
        rowPool.markRowDirty(effectiveKey);
        dataCoordinator.notifyRowChange({
          row: nextRow,
          rowKey: effectiveKey,
          rowIndex: dataIndex,
          changes: [{ field: sourceField, oldValue, newValue: value, colId }],
          source: "user",
        });
        if (ctx.destroyed || dataStore.getDataGeneration() !== gen) return;
        validationController.revalidateRowIfNeeded(nextRow, dataIndex, effectiveKey);
        renderSync();
        cellFlashController.triggerFlashCells([{ rowKey: effectiveKey, colId }]);
        refreshStatusBar();
      },
      setValues: (row, rowKey, dataIndex, colId, patch) => {
        if (ctx.destroyed) return;
        const renderIdx = ctx.rowIndexMap.get(rowKey);
        const latestItem = renderIdx !== undefined ? ctx.getDataAtRenderIndex(renderIdx) : null;
        const viewRow = latestItem?.row ?? row;
        const latestSource = dataStore.getRowByKey(rowKey);
        const currentRow = latestSource?.row ?? viewRow;
        const pathLookupCache: SourceArrayKeyIndexCache = new WeakMap();
        const changes: FieldChange[] = [];
        const histBatch: HistoryFieldChange[] = [];
        const fieldUpdates: Array<[string, unknown]> = [];
        const entries = Object.entries(patch as Record<string, unknown>);
        for (let i = 0; i < entries.length; i++) {
          const [field, newValue] = entries[i]!;
          const sourceField = mapDisplayPathToSourcePath(
            viewRow,
            currentRow,
            field,
            ctx.getRowKey,
            pathLookupCache,
          );
          if (sourceField === null) continue;
          const oldValue = getValueByPath(currentRow, sourceField);
          if (oldValue !== newValue) {
            fieldUpdates.push([sourceField, newValue]);
            changes.push({ field: sourceField, oldValue, newValue, colId });
            histBatch.push({ rowKey, colId, field: sourceField, oldValue, newValue });
          }
        }
        if (changes.length === 0) return;
        const gen = dataStore.getDataGeneration();
        const patched = dataStore.applyImmutableRowPatch(
          rowKey,
          currentRow,
          fieldUpdates,
        );
        if (patched.rejected || patched.aborted || dataStore.getDataGeneration() !== gen) return;
        const { row: nextRow, rowKey: effectiveKey } = patched;
        const isTree = ctx.treeModel.isActive();
        const childrenField = isTree ? (ctx.options.tree?.childrenField ?? "children") : "";
        for (let i = 0; i < changes.length; i++) {
          const ch = changes[i]!;
          let pathAnchors: HistoryPathAnchor[] | undefined;
          if (isTree) {
            pathAnchors = extractTreePathAnchors(
              currentRow,
              nextRow,
              ch.field,
              childrenField,
              ctx.getRowKey,
            );
            if (pathAnchors) {
              histBatch[i]!.pathAnchors = pathAnchors;
            }
          }
          dataStore.recordOriginalField(
            effectiveKey,
            ch.field,
            ch.oldValue,
            currentRow,
            nextRow,
            pathAnchors,
          );
        }
        if (effectiveKey !== rowKey) {
          for (let i = 0; i < histBatch.length; i++) {
            histBatch[i]!.rowKey = effectiveKey;
          }
        }
        dataStore.markUpdated(effectiveKey, nextRow);
        const effectiveRenderIdx = ctx.rowIndexMap.get(effectiveKey);
        renderEngine.invalidateMeasuredRow(effectiveRenderIdx, effectiveKey);
        historyController.record(histBatch);
        rowPool.markRowDirty(effectiveKey);
        dataCoordinator.notifyRowChange({
          row: nextRow,
          rowKey: effectiveKey,
          rowIndex: dataIndex,
          changes,
          source: "user",
        });
        if (ctx.destroyed || dataStore.getDataGeneration() !== gen) return;
        validationController.revalidateRowIfNeeded(nextRow, dataIndex, effectiveKey);
        renderSync();
        cellFlashController.triggerFlashCells([{ rowKey: effectiveKey, colId }]);
        refreshStatusBar();
      },
      cellClassName: ctx.options.cellClassName,
      cellStyle: ctx.options.cellStyle,
      getCellOverflowSpec: (col) =>
        getCellOverflowSpec(col.def, ctx.currentShowOverflow, ctx.options.tooltip),
    };

    this.clipboardController = new GridClipboard<Row>({
      rootEl,
      bodyEl,
      columnModel: ctx.columnModel,
      rowPool,
      getSpanCellElement: (rowKey, colId) => spanLayerRenderer?.getCellElement(rowKey, colId) ?? null,
      isMergedHiddenCell: ctx.isMergedHiddenAt,
      historyModel: historyController.model,
      getClipboardConfig: () => ctx.clipboardCfg,
      getNormalizedRangeBounds: () => this.rangeController.getNormalizedBounds(),
      toPublicCellRange: () => this.rangeController.toPublicRange(),
      getRenderCount: ctx.getRenderCount,
      getRowKey: ctx.getRowKey,
      getSourceIndex: (rowKey) => dataStore.getSourceIndex(rowKey),
      getDataAtRenderIndex: ctx.getDataAtRenderIndex,
      getRowByKey: (rowKey) => dataStore.getRowByKey(rowKey),
      getRenderIndex: (rowKey) => ctx.rowIndexMap.get(rowKey),
      isDynamicHeight: () => ctx.virtualEngine.isDynamicHeight,
      invalidateRowHeight: (renderIdx, rowKey) => {
        ctx.virtualEngine.invalidateRow(renderIdx);
        rowPool.clearMinHeights([rowKey]);
      },
      recordOriginalField: (k, f, v, baseRow, afterRow, anchors) =>
        dataStore.recordOriginalField(k, f, v, baseRow, afterRow, anchors),
      applyRowFields: (k, r, e, deferRekey, skipStructureValidation) =>
        dataStore.applyImmutableRowPatch(k, r, e, deferRekey, skipStructureValidation),
      isTreeActive: () => ctx.treeModel.isActive(),
      getTreeChildrenField: () => ctx.options.tree?.childrenField ?? "children",
      hasKeyCollision: (plannedRekeys) => dataStore.hasKeyCollision(plannedRekeys),
      validateBatchRowPatches: (patches) => dataStore.validateBatchRowPatches(patches),
      applyTreeStructureBatch: (patches, opts) => dataStore.applyTreeStructureBatch(patches, opts),
      commitRekeyBatch: (pairs) => dataStore.commitRekeyBatch(pairs),
      markRowUpdated: (k, r) => dataStore.markUpdated(k, r),
      revalidateRowIfNeeded: (row, dataIndex, rowKey) =>
        validationController.revalidateRowIfNeeded(row, dataIndex, rowKey),
      onUndoRedoHistoryChange: () => {
        if (historyController.enabled) historyController.emitHistoryChange();
      },
      onDataMutated: renderSync,
      triggerFlashCells: (targets) => cellFlashController.triggerFlashCells(targets),
      refreshStatusBar,
      emitCopy: (payload) => ctx.emit("copy", payload),
      emitPaste: (payload) => ctx.emit("paste", payload),
      emitRowChange: dataCoordinator.notifyRowChange,
      isDestroyed: () => ctx.destroyed,
    });

    this.keyboardController = new KeyboardController<Row>({
      rootEl,
      searchEnabled: searchController.enabled,
      undoRedoEnabled: historyController.enabled,
      rangeEnabled: ctx.rangeEnabled,
      isSearchOpen: () => searchController.isOpen(),
      isMaximized: () => ctx.isMaximized,
      isClipboardEnabled: () => ctx.clipboardCfg.enabled !== false,
      getRangeAnchor: () => this.rangeController.getAnchor(),
      getRangeEnd: () => this.rangeController.getEnd(),
      getDisplayColumns: () => ctx.columnModel.getDisplayColumns(),
      getRenderCount: ctx.getRenderCount,
      getDataAtRenderIndex: ctx.getDataAtRenderIndex,
      updateRangeSelection: (anchor, end) => this.rangeController.updateSelection(anchor, end),
      ensureCellVisible: (rowIndex) => {
        const rowTop = ctx.virtualEngine.getRowTop(rowIndex);
        const rowH = ctx.virtualEngine.getRowHeight(rowIndex);
        if (ctx.isAutoHeightMode()) {
          scrollCoordinator.scrollController.ensureBodyOffsetVisible(rowTop, rowH);
        } else {
          const bodyH = ctx.getBodyViewportHeight();
          if (rowTop < ctx.virtualScrollTop) {
            scrollCoordinator.applyVerticalScroll(rowTop, false);
          } else if (rowTop + rowH > ctx.virtualScrollTop + bodyH) {
            scrollCoordinator.applyVerticalScroll(rowTop + rowH - bodyH, false);
          }
        }
      },
      getPageScrollDelta: () => ({
        currentTop: ctx.virtualScrollTop,
        maxTop: ctx.getMaxScrollTop(),
        pageStep: Math.round(ctx.getBodyViewportHeight() * 0.9),
      }),
      scrollToTop: (top) => {
        scrollCoordinator.stopTouchInertia();
        scrollCoordinator.applyVerticalScroll(top, false);
      },
      openSearch: () => ctx.grid.openSearch(),
      closeSearch: () => ctx.grid.closeSearch(),
      exitMaximize: () => ctx.grid.toggleMaximize(false),
      undo: () => {
        ctx.grid.undo();
      },
      redo: () => {
        ctx.grid.redo();
      },
      copySelection: () => {
        ctx.grid.copySelection();
      },
      isMergedHiddenAt: ctx.isMergedHiddenAt,
      onHeaderSortKey: dataCoordinator.toggleColumnSort,
      canToggleRowSelection: () => ctx.getSelectionColumnKind() !== null,
      onToggleRowSelectionKey: (rowKey) => {
        const kind = ctx.getSelectionColumnKind();
        if (kind === "checkbox") ctx.grid.toggleRowSelection(rowKey);
        else if (kind === "radio") ctx.grid.setRadioRowKey(rowKey);
      },
    });

    this.contextMenuController = new ContextMenuController<Row>({
      rootEl,
      headerEl,
      bodyEl,
      pinnedBottomEl,
      grid: ctx.grid,
      getConfig: () => ctx.options.contextMenu,
      getPopupLayerOptions: ctx.getPopupLayerOptions,
      getColumn: (colId) => ctx.columnModel.getColumn(colId),
      getDataByRenderIndex: (idx) => ctx.getDataAtRenderIndex(idx),
      canUndo: () => historyController.canUndo(),
      canRedo: () => historyController.canRedo(),
      canExpandRow: (row, dataIndex) => ctx.isRowExpandable(row, dataIndex),
      isRowExpanded: (rowKey) => ctx.expandedRowKeys.has(rowKey),
      toggleSortColumn: dataCoordinator.toggleSortColumn,
      setColumnFixed: dataCoordinator.setColumnFixed,
      hideColumn: dataCoordinator.hideColumn,
      exportCsvData: () => {
        exportMatrixToCsv(ctx.grid.getExportData());
      },
    });

    this.dragController = new DragController<Row>({
      rootEl,
      headerEl,
      bodyEl,
      viewportEl,
      getColumnDraggable: () => Boolean(ctx.options.columnDraggable),
      getRowDragConfig: () => ctx.options.rowDrag,
      getRowResizable: () => Boolean(ctx.options.rowResizable),
      isTreeActive: () => ctx.treeModel.isActive(),
      isTreeDescendant: (parentKey, childKey) =>
        ctx.treeModel.getDescendantKeys(parentKey).includes(childKey),
      getColumn: (colId) => ctx.columnModel.getColumn(colId),
      getDataByRenderIndex: (idx) => ctx.getDataAtRenderIndex(idx),
      getRenderIndexByKey: (key) => ctx.rowIndexMap.get(key),
      getRowHeight: (idx) => ctx.virtualEngine.getRowHeight(idx),
      getViewportWidth: () => ctx.viewportWidth,
      getTotalWidth: () => ctx.columnModel.totalWidth,
      getScrollLeft: () => ctx.currentScrollLeft,
      setScrollLeft: (nextLeft) => {
        ctx.currentScrollLeft = nextLeft;
        viewportEl.scrollLeft = nextLeft;
        scrollCoordinator.scrollbarX.showActivity();
        renderSync();
      },
      getScrollTop: () => ctx.virtualScrollTop,
      getMaxScrollTop: ctx.getMaxScrollTop,
      setScrollTop: (nextTop) => {
        scrollCoordinator.applyVerticalScroll(nextTop, false, false);
      },
      onColumnReorder: (sourceColId, targetColId, position) => {
        ctx.grid.reorderColumn(sourceColId, targetColId, position);
      },
      onRowDrop: (sourceKey, targetKey, position) => {
        const moved = ctx.treeModel.isActive()
          ? moveTreeSourceRow(
              ctx.sourceRows,
              ctx.getRowKey,
              ctx.options.tree?.childrenField ?? "children",
              sourceKey,
              targetKey,
              position,
              (key) => ctx.treeModel.toggle(key, true),
            )
          : position === "inside"
            ? false
            : moveFlatSourceRow(ctx.sourceRows, ctx.getRowKey, sourceKey, targetKey, position);
        if (!moved) return;
        dataCoordinator.applySortAndRebuild(true);
        renderSync();
        ctx.emit("row-drag-end", {
          sourceKey,
          targetKey,
          position,
          data: [...ctx.displayRows],
        });
      },
      onRowResize: (rowKey, renderIdx, nextHeight) => {
        this.focusExpandController.close();
        const safeHeight = Math.max(20, Math.round(nextHeight));
        ctx.manualRowHeightKeys.add(rowKey);
        ctx.measuredHeightByKey.set(rowKey, safeHeight);
        const delta = ctx.virtualEngine.setManualRowHeight(renderIdx, safeHeight);
        if (delta === 0) return;
        if (ctx.virtualScrollTop > ctx.getMaxScrollTop()) {
          ctx.virtualScrollTop = ctx.getMaxScrollTop();
        }
        rowPool.markRowDirty(rowKey);
        ctx.forceRender = true;
        renderSync();
        ctx.emit("row-resize", { rowKey, rowIndex: renderIdx, height: safeHeight });
      },
    });

    bodyEl.addEventListener("pointerover", this.handleBodyPointerOver);
    bodyEl.addEventListener("pointerleave", this.handleBodyPointerLeave);
    rootEl.addEventListener("click", this.handleRootClick);
    rootEl.addEventListener("input", this.handleRootFieldAutoClear);
    rootEl.addEventListener("change", this.handleRootFieldAutoClear);
    document.addEventListener("paste", this.handleDocumentPaste);
  }

  readonly syncAllVisualHighlights = (): void => {
    this.deps.rowPool.updateVisualHighlightsOnly(this.cellBridge);
    this.deps.spanLayerRenderer?.updateVisualHighlightsOnly(this.cellBridge);
  };

  private readonly handleDocumentPaste = (event: ClipboardEvent): void => {
    this.clipboardController.handlePaste(event);
  };

  private readonly handleRootClick = (event: MouseEvent): void => {
    const { ctx, deps } = this;
    const target = event.target as HTMLElement | null;
    if (!target || target.closest("[data-ut-grid-id]") !== ctx.dom.rootEl) return;
    if (isInteractiveElement(target)) return;

    ctx.dom.rootEl.focus({ preventScroll: true });

    const rowIndex = ctx.getRenderIndexFromTarget(target);
    if (rowIndex === null) return;
    const item = ctx.getDataAtRenderIndex(rowIndex);
    if (!item) return;

    const { row, rowKey, dataIndex } = item;
    if (ctx.options.highlightCurrentRow && ctx.currentRowKey !== rowKey) {
      ctx.currentRowKey = rowKey;
      ctx.forceRender = true;
      deps.renderEngine.scheduleRender();
    }

    ctx.emit("row-click", { row, rowKey, rowIndex: dataIndex, event });

    if (ctx.options.selection?.selectOnRowClick) {
      ctx.grid.toggleRowSelection(rowKey);
    }

    const cellEl = target.closest<HTMLElement>(".ut-cell");
    const colId = cellEl?.dataset.colId;
    if (colId) {
      const layoutCol = ctx.columnModel.getColumn(colId);
      if (layoutCol) {
        ctx.emit("cell-click", {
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

  private readonly handleRootFieldAutoClear = (event: Event): void => {
    const { ctx, deps } = this;
    if (ctx.destroyed || !deps.validationController.hasValidator()) return;
    const target = event.target as HTMLElement | null;
    if (!target || target.closest("[data-ut-grid-id]") !== ctx.dom.rootEl) return;
    if (!isEditableElement(target)) return;
    const rowIndex = ctx.getRenderIndexFromTarget(target);
    if (rowIndex === null) return;
    const item = ctx.getDataAtRenderIndex(rowIndex);
    if (!item || !deps.validationController.hasRowError(item.rowKey)) return;
    deps.validationController.revalidateRowIfNeeded(item.row, item.dataIndex, item.rowKey);
  };

  private readonly handleBodyPointerOver = (event: PointerEvent): void => {
    const { ctx, deps } = this;
    if (
      !ctx.crosshairEnabled ||
      this.rangeController.isDragging() ||
      deps.scrollCoordinator.isYDragging() ||
      ctx.isFastDragging
    ) {
      return;
    }
    const cellEl = (event.target as HTMLElement | null)?.closest<HTMLElement>(".ut-cell");
    const nextColId = cellEl?.dataset.colId ?? null;
    if (nextColId === ctx.activeCrosshairColId) return;
    ctx.activeCrosshairColId = nextColId;
    this.syncAllVisualHighlights();
  };

  private readonly handleBodyPointerLeave = (): void => {
    if (this.ctx.activeCrosshairColId === null) return;
    this.ctx.activeCrosshairColId = null;
    this.syncAllVisualHighlights();
  };

  /** 销毁所有事件监听与交互控制器 */
  destroy(): void {
    const { rootEl, bodyEl } = this.ctx.dom;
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
    runSafe(() => this.rangeController.destroy());
    runSafe(() => this.keyboardController.destroy());
    runSafe(() => this.clipboardController.destroy());
    runSafe(() => this.filterPopoverController.destroy());
    runSafe(() => this.contextMenuController.destroy());
    runSafe(() => this.focusExpandController.destroy());
    runSafe(() => this.dragController.destroy());
    runSafe(() => bodyEl.removeEventListener("pointerover", this.handleBodyPointerOver));
    runSafe(() => bodyEl.removeEventListener("pointerleave", this.handleBodyPointerLeave));
    runSafe(() => rootEl.removeEventListener("click", this.handleRootClick));
    runSafe(() => rootEl.removeEventListener("input", this.handleRootFieldAutoClear));
    runSafe(() => rootEl.removeEventListener("change", this.handleRootFieldAutoClear));
    runSafe(() => document.removeEventListener("paste", this.handleDocumentPaste));
    runSafe(() => this.headerRenderer.destroy());
    if (hasError) throw firstError;
  }
}

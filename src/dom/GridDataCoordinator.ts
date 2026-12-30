import {
  clamp,
  getValueByPath,
  isBoolean,
  isNumber,
  isString,
  type ColumnDef,
  type ColumnFilterMap,
  type ColumnFilterOption,
  type ColumnFilterValue,
  type ColumnStateSnapshot,
  type ExportMatrix,
  type GridEventMap,
  type GroupConfig,
  type LayoutColumn,
  type PaginationConfig,
  type RowKey,
  type SelectionState,
} from "../core";
import { buildGridBodyPipeline } from "./GridBodyPipeline";
import type { GridContext } from "./GridContext";
import type { GridDataStore } from "./GridDataStore";
import type { GridHistoryController } from "./GridHistoryAndStatusController";
import type { GridPaginationController } from "./GridPaginationController";
import type { GridSearchController } from "./GridSearchController";
import type { GridValidationController } from "./GridValidationController";
import type { PluginRuntime } from "./PluginRuntime";
import type { RowPool } from "./RowPool";
import { buildSortComparator } from "./gridHelpers";

/** GridDataCoordinator 外部协作者依赖集合 */
export interface GridDataCoordinatorDeps<Row> {
  rowPool: RowPool<Row>;
  dataStore: GridDataStore<Row>;
  paginationController: GridPaginationController<Row>;
  validationController: GridValidationController<Row>;
  historyController: GridHistoryController<Row>;
  searchController: GridSearchController<Row>;
  pluginRuntime: PluginRuntime<Row>;
  reconcileRangeAfterRowsChange: () => void;
  closeFocusExpand: () => void;
  clearHeaderMinHeightLock: () => void;
  onDataReplaced: () => void;
  anchorScrollAfterRebuild: (
    beforeIdx: number | undefined,
    runRebuild: () => void,
    findAfterIdx: () => number | undefined,
  ) => void;
  resetScrollTopForPagination: () => void;
  updateScrollTrackingMode: () => void;
  syncScrollSticky: () => void;
  renderSync: () => void;
  scheduleRender: () => void;
  refreshStatusBar: () => void;
}

/**
 * 表格数据流、排序筛选、分页切片、树/分组/展开与选区状态协调器。
 * 统一收口数据重建、版本递增与增量脏标逻辑，确保行为与原 GridRenderer 严格一致。
 */
export class GridDataCoordinator<Row> {
  private readonly ctx: GridContext<Row>;
  private readonly deps: GridDataCoordinatorDeps<Row>;
  private lastSelectableEmpty = true;
  private lastHeaderState: SelectionState["headerState"] = "none";
  private lastSelectedCount = 0;

  constructor(ctx: GridContext<Row>, deps: GridDataCoordinatorDeps<Row>) {
    this.ctx = ctx;
    this.deps = deps;
  }

  private bumpSelectionVersion(): void {
    this.ctx.selectionVersion += 1;
    this.lastSelectableEmpty = this.ctx.selectionModel.getSelectableCount() === 0;
    this.lastHeaderState = this.ctx.selectionModel.getHeaderState();
    this.lastSelectedCount = this.ctx.selectionModel.getSelectedCount();
  }

  /** 派发行变更事件并在配置了 selection.checkable 时 O(1) 增量同步单行禁用态 */
  readonly notifyRowChange = (payload: Parameters<GridEventMap<Row>["row-change"]>[0]): void => {
    const { ctx } = this;
    let selectionChanged = false;
    let radioChanged = false;
    if (ctx.options.selection?.checkable) {
      const prevRadioKey = ctx.selectionModel.getRadioKey();
      const synced = ctx.selectionModel.syncRowCheckable(payload.rowKey, payload.row);
      if (synced.changed) {
        this.bumpSelectionVersion();
      }
      selectionChanged = synced.selectionChanged;
      radioChanged = ctx.selectionModel.getRadioKey() !== prevRadioKey;
    }
    ctx.emit("row-change", payload);
    if (selectionChanged) {
      this.emitCheckboxChange();
    }
    if (radioChanged) {
      this.emitRadioChange();
    }
  };

  readonly emitCheckboxChange = (meta?: {
    checked?: boolean;
    row?: Row;
    rowKey?: RowKey;
    isAll?: boolean;
  }): void => {
    this.ctx.emit("checkbox-change", { state: this.ctx.selectionModel.getState(), ...meta });
    this.deps.refreshStatusBar();
  };

  readonly emitRadioChange = (): void => {
    const { ctx } = this;
    const key = ctx.selectionModel.getRadioKey();
    const item = key !== null ? ctx.getDataAtRenderIndex(ctx.rowIndexMap.get(key) ?? -1) : null;
    ctx.emit("radio-change", {
      rowKey: key,
      row: item?.row ?? null,
    });
  };

  syncPaginationSlice(): void {
    this.ctx.renderedRows = this.deps.paginationController.sliceDisplayRows(this.ctx.displayRows);
  }

  initDefaultExpandedRows(): void {
    const { ctx } = this;
    if (ctx.options.expandable?.defaultExpandAll) {
      for (let i = 0; i < ctx.displayRows.length; i++) {
        const row = ctx.displayRows[i]!;
        if (ctx.isRowExpandable(row, i)) {
          ctx.expandedRowKeys.add(ctx.getRowKey(row, i));
        }
      }
    }
  }

  rebuildBodyEntries(preserveDefaultHeight = false, bumpDataVersion = true): void {
    const { ctx, deps } = this;
    ctx.renderEntries = buildGridBodyPipeline({
      displayRows: ctx.renderedRows,
      preserveDefaultHeight,
      rowHeightMode: ctx.options.rowHeight,
      rowGap: ctx.options.rowGap ?? 0,
      getRowKey: ctx.getRowKey,
      columnModel: ctx.columnModel,
      groupModel: ctx.groupModel,
      virtualEngine: ctx.virtualEngine,
      pluginRuntime: deps.pluginRuntime,
      expandedRowKeys: ctx.expandedRowKeys,
      isRowExpandable: ctx.isRowExpandable,
      expandableConfig: ctx.options.expandable,
      getRowBefore: ctx.options.getRowBefore,
      getRowAfter: ctx.options.getRowAfter,
      measuredHeightByKey: ctx.measuredHeightByKey,
      manualRowHeightKeys: ctx.manualRowHeightKeys,
      rowIndexMap: ctx.rowIndexMap,
    });

    deps.reconcileRangeAfterRowsChange();
    deps.rowPool.setDynamicHeightEnabled(ctx.virtualEngine.isDynamicHeight);
    deps.rowPool.markAllDirty();
    if (bumpDataVersion) {
      deps.searchController.cancelAsync();
      ctx.dataVersion += 1;
    }
    ctx.forceRender = true;
  }

  /** 当前是否存在生效的本地筛选或插件筛选变换 */
  isFilterActive(): boolean {
    const useFilter = this.ctx.filterModel.hasActiveFilters() && !this.ctx.remoteFilterEnabled;
    return useFilter || this.deps.pluginRuntime.hasStageTransforms("filter");
  }

  applySortAndRebuild(
    preserveDefaultHeight = false,
    prevDataRows?: readonly Row[],
    syncOpts?: { pruneDisabledRadio?: boolean },
  ): { selectionChanged: boolean; radioChanged: boolean } {
    const { ctx, deps } = this;
    deps.dataStore.rebuildSourceIndexMap();
    const sortComparator = ctx.remoteSortEnabled
      ? undefined
      : buildSortComparator(ctx.sorts, ctx.columnModel);
    const hasFilterTransforms = deps.pluginRuntime.hasStageTransforms("filter");
    const hasSortTransforms = deps.pluginRuntime.hasStageTransforms("sort");
    const useFilter = ctx.filterModel.hasActiveFilters() && !ctx.remoteFilterEnabled;
    const isFiltered = useFilter || hasFilterTransforms;
    const effectiveSyncOpts = syncOpts
      ? { ...syncOpts, isFiltered }
      : { isFiltered };
    let syncResult = { selectionChanged: false, radioChanged: false };

    if (ctx.treeModel.isActive()) {
      let treeInput = useFilter
        ? ctx.filterModel.filterTreeRows(
            ctx.sourceRows,
            ctx.options.tree?.childrenField ?? "children",
            (id) => ctx.columnModel.getColumn(id),
          )
        : ctx.sourceRows;
      if (hasFilterTransforms) {
        treeInput = deps.pluginRuntime.applyDataStage("filter", treeInput, ctx.getRowKey);
      }
      if (hasSortTransforms) {
        treeInput = deps.pluginRuntime.applyDataStage("sort", treeInput, ctx.getRowKey);
      }
      const rebuilt = ctx.treeModel.rebuild(treeInput, ctx.getRowKey, sortComparator);
      ctx.displayRows = rebuilt.displayRows;
      ctx.lastTreeAllNodes = rebuilt.allNodes;
      if (prevDataRows !== undefined) {
        ctx.selectionModel.reconcileOnDataReplace(prevDataRows, rebuilt.allNodes, ctx.getRowKey);
      }
      syncResult = ctx.selectionModel.syncRows(rebuilt.allNodes, ctx.getRowKey, effectiveSyncOpts);
    } else {
      let baseRows = useFilter
        ? ctx.filterModel.filterRows(ctx.sourceRows, (id) => ctx.columnModel.getColumn(id))
        : ctx.sourceRows;
      if (hasFilterTransforms) {
        baseRows = deps.pluginRuntime.applyDataStage("filter", baseRows, ctx.getRowKey);
      }
      let nextDisplay = sortComparator ? [...baseRows].sort(sortComparator) : [...baseRows];
      if (hasSortTransforms) {
        nextDisplay = deps.pluginRuntime.applyDataStage("sort", nextDisplay, ctx.getRowKey);
      }
      ctx.displayRows = nextDisplay;
      if (prevDataRows !== undefined) {
        ctx.selectionModel.reconcileOnDataReplace(prevDataRows, ctx.sourceRows, ctx.getRowKey);
      }
      syncResult = ctx.selectionModel.syncRows(ctx.displayRows, ctx.getRowKey, effectiveSyncOpts);
    }

    this.syncPaginationSlice();
    this.rebuildBodyEntries(preserveDefaultHeight);
    const nextSelectableEmpty = ctx.selectionModel.getSelectableCount() === 0;
    const nextHeaderState = ctx.selectionModel.getHeaderState();
    const nextSelectedCount = ctx.selectionModel.getSelectedCount();
    const headerStateChanged =
      nextSelectableEmpty !== this.lastSelectableEmpty ||
      nextHeaderState !== this.lastHeaderState ||
      nextSelectedCount !== this.lastSelectedCount;
    if (
      syncResult.selectionChanged ||
      syncResult.radioChanged ||
      prevDataRows !== undefined ||
      headerStateChanged ||
      (ctx.selectionModel.isSelectAllMode() && (isFiltered || ctx.sorts.length > 0))
    ) {
      this.bumpSelectionVersion();
    }
    return syncResult;
  }

  getDistinctFilterOptions(col: LayoutColumn<Row>): ColumnFilterOption[] {
    const { ctx } = this;
    if (ctx.distinctOptionsCacheVersion !== ctx.dataVersion) {
      ctx.distinctOptionsCache.clear();
      ctx.distinctOptionsCacheVersion = ctx.dataVersion;
    }
    const cached = ctx.distinctOptionsCache.get(col.colId);
    if (cached) return cached;
    const computed = ctx.filterModel.collectDistinctOptions(ctx.sourceRows, col);
    ctx.distinctOptionsCache.set(col.colId, computed);
    return computed;
  }

  /** 表头点击触发的列排序（支持 Shift 多列排序与分页页码重置） */
  readonly toggleColumnSort = (colId: string, shiftKey: boolean): void => {
    const { ctx, deps } = this;
    const col = ctx.columnModel.getColumn(colId);
    if (!col?.sortable) return;
    const existingIdx = ctx.sorts.findIndex((s) => s.colId === colId);
    const currentOrder = existingIdx >= 0 ? ctx.sorts[existingIdx]!.order : null;
    const nextOrder: "asc" | "desc" | null =
      currentOrder === null ? "asc" : currentOrder === "asc" ? "desc" : null;

    if (!shiftKey) {
      ctx.sorts = nextOrder ? [{ colId, order: nextOrder }] : [];
    } else if (existingIdx >= 0) {
      if (nextOrder) ctx.sorts[existingIdx] = { colId, order: nextOrder };
      else ctx.sorts.splice(existingIdx, 1);
    } else if (nextOrder) {
      ctx.sorts = [...ctx.sorts, { colId, order: nextOrder }];
    }

    ctx.sortVersion += 1;
    const didResetPage =
      (deps.paginationController.isClientMode() || ctx.remoteSortEnabled) &&
      deps.paginationController.resetPageIfNeeded("sort");
    this.applySortAndRebuild(true);
    ctx.emit("sort-change", { sorts: [...ctx.sorts], triggerColId: colId, order: nextOrder });
    if (didResetPage) {
      deps.paginationController.emitPageChange("reset");
    }
    deps.renderSync();
  };

  /** 根据指定方向切换列排序状态（右键菜单调用） */
  readonly toggleSortColumn = (colId: string, order: "asc" | "desc" | null): void => {
    const { ctx, deps } = this;
    const col = ctx.columnModel.getColumn(colId);
    if (!col?.sortable) return;
    const isUnchanged = order
      ? ctx.sorts.length === 1 && ctx.sorts[0]!.colId === colId && ctx.sorts[0]!.order === order
      : ctx.sorts.length === 0;
    if (isUnchanged) return;
    ctx.sorts = order ? [{ colId, order }] : [];
    ctx.sortVersion += 1;
    const didResetPage =
      (deps.paginationController.isClientMode() || ctx.remoteSortEnabled) &&
      deps.paginationController.resetPageIfNeeded("sort");
    this.applySortAndRebuild(true);
    ctx.emit("sort-change", { sorts: [...ctx.sorts], triggerColId: colId, order });
    if (didResetPage) {
      deps.paginationController.emitPageChange("reset");
    }
    deps.renderSync();
  };

  setData(nextRows: Row[]): void {
    const { ctx, deps } = this;
    if (ctx.destroyed) return;
    deps.onDataReplaced();
    const prevRowsForSelection = ctx.treeModel.isActive() ? ctx.lastTreeAllNodes : ctx.sourceRows;
    deps.closeFocusExpand();

    // 仅淘汰已删除或行对象引用已变更的实测行高，保留未变更行的行高缓存以防视口跳动
    if (ctx.measuredHeightByKey.size > 0) {
      const survivingKeys = new Set<RowKey>();
      for (let i = 0; i < nextRows.length; i++) {
        const nextRow = nextRows[i]!;
        const key = ctx.getRowKey(nextRow, i);
        if (!ctx.measuredHeightByKey.has(key)) continue;
        const prevIdx = deps.dataStore.getSourceIndex(key);
        if (prevIdx !== undefined && ctx.sourceRows[prevIdx] === nextRow) {
          survivingKeys.add(key);
        }
      }
      for (const key of ctx.measuredHeightByKey.keys()) {
        if (!survivingKeys.has(key)) {
          ctx.measuredHeightByKey.delete(key);
        }
      }
    }

    // 若当前处于滚动状态且首个可视锚点行在新数据中仍存在，重建后保持该行视口位置不跳动
    let anchorKey: RowKey | null = null;
    let anchorLocalY = 0;
    if (!ctx.isAutoHeightMode() && ctx.virtualScrollTop > 0) {
      const anchorItem = ctx.getDataAtRenderIndex(ctx.lastAnchorRowIndex);
      if (anchorItem) {
        anchorKey = ctx.getRowKey(anchorItem.row, anchorItem.dataIndex);
        anchorLocalY = ctx.virtualEngine.getRowLocalY(ctx.lastAnchorRowIndex, ctx.virtualScrollTop);
      }
    }

    ctx.sourceRows = [...nextRows];
    deps.dataStore.clearTracking();
    deps.validationController.clear();
    ctx.expandedRowKeys.clear();
    ctx.manualRowHeightKeys.clear();
    deps.historyController.clear({ emit: deps.historyController.enabled });
    deps.searchController.clearOnDataReset();
    if (ctx.options.expandable?.defaultExpandedRowKeys) {
      for (let i = 0; i < ctx.options.expandable.defaultExpandedRowKeys.length; i++) {
        ctx.expandedRowKeys.add(ctx.options.expandable.defaultExpandedRowKeys[i]!);
      }
    }
    this.applySortAndRebuild(false, prevRowsForSelection, { pruneDisabledRadio: true });
    this.initDefaultExpandedRows();
    if (ctx.expandedRowKeys.size > 0) {
      this.rebuildBodyEntries(false);
    }
    if (anchorKey !== null) {
      const afterIdx = ctx.rowIndexMap.get(anchorKey);
      if (afterIdx !== undefined) {
        ctx.virtualScrollTop = clamp(
          ctx.virtualEngine.getRowTop(afterIdx) - anchorLocalY,
          0,
          ctx.getMaxScrollTop(),
        );
      }
    }
    deps.renderSync();
    deps.searchController.rerunIfOpen();
    deps.refreshStatusBar();
  }

  refreshRows(rowKeys?: RowKey[]): void {
    const { ctx, deps } = this;
    if (rowKeys && rowKeys.length > 0) {
      for (let i = 0; i < rowKeys.length; i++) {
        deps.rowPool.markRowDirty(rowKeys[i]!);
      }
    } else {
      deps.rowPool.markAllDirty();
    }
    ctx.dataVersion += 1;
    ctx.forceRender = true;
    deps.scheduleRender();
  }

  setColumns(nextColumns: ColumnDef<Row>[]): void {
    const { ctx, deps } = this;
    deps.closeFocusExpand();
    deps.clearHeaderMinHeightLock();
    ctx.pendingClearHeaderMinHeight = true;
    ctx.columnModel.setColumns(nextColumns, ctx.viewportWidth);
    ctx.layoutVersion += 1;
    ctx.forceRender = true;
    deps.scheduleRender();
  }

  applyColumnState(state: ColumnStateSnapshot[]): void {
    const { ctx, deps } = this;
    deps.closeFocusExpand();
    deps.clearHeaderMinHeightLock();
    ctx.pendingClearHeaderMinHeight = true;
    ctx.columnModel.applyColumnState(state);
    ctx.layoutVersion += 1;
    ctx.forceRender = true;
    deps.scheduleRender();
  }

  reorderColumn(sourceColId: string, targetColId: string, position: "before" | "after"): void {
    const { ctx, deps } = this;
    if (!ctx.columnModel.reorderColumn(sourceColId, targetColId, position)) return;
    ctx.layoutVersion += 1;
    ctx.forceRender = true;
    deps.renderSync();
    ctx.emit("column-reorder", {
      sourceColId,
      targetColId,
      position,
      columnOrder: ctx.columnModel.getColumnOrder(),
    });
  }

  /** 通过 ColumnStateSnapshot 变更列冻结侧 */
  readonly setColumnFixed = (colId: string, fixed: "left" | "right" | null): void => {
    const next = this.ctx.columnModel
      .getColumnState()
      .map((s) => (s.id === colId ? { ...s, fixed } : s));
    this.applyColumnState(next);
  };

  /** 通过 ColumnStateSnapshot 隐藏指定列 */
  readonly hideColumn = (colId: string): void => {
    const next = this.ctx.columnModel
      .getColumnState()
      .map((s) => (s.id === colId ? { ...s, visible: false } : s));
    this.applyColumnState(next);
  };

  /**
   * 批量原子迁移详情展开行主键集合，安全支持主键互换与链式改键且防止复用旧键继承展开态
   * @param pairs 主键变更映射列表
   * @returns 展开主键集合是否发生变更
   */
  rekeyExpandedRows(pairs: ReadonlyArray<{ prevKey: RowKey; nextKey: RowKey }>): boolean {
    const { expandedRowKeys } = this.ctx;
    if (expandedRowKeys.size === 0 || pairs.length === 0) return false;
    const nextExpanded: RowKey[] = [];
    for (let i = 0; i < pairs.length; i++) {
      const { prevKey, nextKey } = pairs[i]!;
      if (prevKey !== nextKey && expandedRowKeys.has(prevKey)) {
        nextExpanded.push(nextKey);
      }
    }
    if (nextExpanded.length === 0) return false;
    for (let i = 0; i < pairs.length; i++) {
      const { prevKey, nextKey } = pairs[i]!;
      if (prevKey !== nextKey) {
        expandedRowKeys.delete(prevKey);
      }
    }
    for (let i = 0; i < nextExpanded.length; i++) {
      expandedRowKeys.add(nextExpanded[i]!);
    }
    return true;
  }

  toggleRowExpand(rowKey: RowKey, expanded?: boolean): void {
    const { ctx, deps } = this;
    if (!ctx.options.expandable) return;
    const renderIdx = ctx.rowIndexMap.get(rowKey);
    const item = renderIdx !== undefined ? ctx.getDataAtRenderIndex(renderIdx) : null;
    if (!item || !ctx.isRowExpandable(item.row, item.dataIndex)) return;

    const currentlyExpanded = ctx.expandedRowKeys.has(rowKey);
    const nextExpanded = expanded ?? !currentlyExpanded;
    if (nextExpanded === currentlyExpanded) return;

    if (nextExpanded) {
      if (ctx.options.expandable.accordion) {
        ctx.expandedRowKeys.clear();
      }
      ctx.expandedRowKeys.add(rowKey);
    } else {
      ctx.expandedRowKeys.delete(rowKey);
    }

    deps.anchorScrollAfterRebuild(
      renderIdx,
      () => this.rebuildBodyEntries(true, false),
      () => ctx.rowIndexMap.get(rowKey),
    );
    deps.renderSync();
    ctx.emit("expand-change", {
      rowKey,
      expanded: nextExpanded,
      expandedRowKeys: [...ctx.expandedRowKeys],
    });
  }

  expandAllRows(): void {
    const { ctx, deps } = this;
    if (!ctx.options.expandable) return;
    let changed = false;
    for (let i = 0; i < ctx.displayRows.length; i++) {
      const row = ctx.displayRows[i]!;
      if (!ctx.isRowExpandable(row, i)) continue;
      const key = ctx.getRowKey(row, i);
      if (!ctx.expandedRowKeys.has(key)) {
        ctx.expandedRowKeys.add(key);
        changed = true;
      }
    }
    if (!changed) return;
    this.rebuildBodyEntries(true, false);
    deps.renderSync();
    ctx.emit("expand-change", {
      rowKey: null,
      expanded: true,
      expandedRowKeys: [...ctx.expandedRowKeys],
    });
  }

  collapseAllRows(): void {
    const { ctx, deps } = this;
    if (!ctx.options.expandable || ctx.expandedRowKeys.size === 0) return;
    ctx.expandedRowKeys.clear();
    this.rebuildBodyEntries(true, false);
    deps.renderSync();
    ctx.emit("expand-change", {
      rowKey: null,
      expanded: false,
      expandedRowKeys: [],
    });
  }

  setPinnedTopRows(rows: Row[]): void {
    this.ctx.pinnedTopRows = [...rows];
    this.ctx.pinnedVersion += 1;
    this.ctx.forceRender = true;
    this.deps.renderSync();
  }

  setPinnedBottomRows(rows: Row[]): void {
    this.ctx.pinnedBottomRows = [...rows];
    this.ctx.pinnedVersion += 1;
    this.ctx.forceRender = true;
    this.deps.renderSync();
  }

  setGrouping(config: GroupConfig<Row> | null): void {
    this.ctx.virtualScrollTop = 0;
    this.ctx.groupModel.init(config);
    this.rebuildBodyEntries(true);
    this.deps.renderSync();
  }

  toggleGroup(groupKey: RowKey, expanded?: boolean): void {
    const { ctx, deps } = this;
    const beforeGroupIdx = ctx.findGroupRenderIndex(groupKey);
    if (!ctx.groupModel.toggle(groupKey, expanded)) return;
    deps.anchorScrollAfterRebuild(
      beforeGroupIdx,
      () => this.rebuildBodyEntries(true, false),
      () => ctx.findGroupRenderIndex(groupKey),
    );
    deps.renderSync();
    ctx.emit("group-expand-change", {
      groupKey,
      expanded: ctx.groupModel.getExpandedKeys().includes(groupKey),
      expandedGroupKeys: ctx.groupModel.getExpandedKeys(),
    });
  }

  expandAllGroups(): void {
    const { ctx, deps } = this;
    if (!ctx.groupModel.expandAll()) return;
    this.rebuildBodyEntries(true, false);
    deps.renderSync();
    ctx.emit("group-expand-change", {
      groupKey: null,
      expanded: true,
      expandedGroupKeys: ctx.groupModel.getExpandedKeys(),
    });
  }

  collapseAllGroups(): void {
    const { ctx, deps } = this;
    if (!ctx.groupModel.collapseAll()) return;
    this.rebuildBodyEntries(true, false);
    deps.renderSync();
    ctx.emit("group-expand-change", {
      groupKey: null,
      expanded: false,
      expandedGroupKeys: [],
    });
  }

  getExportData(): ExportMatrix {
    const { ctx } = this;
    const visibleCols = ctx.columnModel.getVisibleColumns();
    return {
      headers: visibleCols.map((col) => col.def.title),
      rows: ctx.displayRows.map((row, rowIndex) =>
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
  }

  toggleRowSelection(rowKey: RowKey, checked?: boolean): void {
    const { ctx, deps } = this;
    if (ctx.treeModel.isActive() && ctx.options.tree?.cascadeSelection !== false) {
      if (!ctx.selectionModel.isKeyCheckable(rowKey)) return;
      const nextChecked = checked ?? !ctx.selectionModel.isSelected(rowKey);
      const descendants = ctx.treeModel.getDescendantKeys(rowKey);
      const changed = ctx.selectionModel.setKeysSelected([rowKey, ...descendants], nextChecked);
      if (changed.length === 0) return;
      for (let i = 0; i < changed.length; i++) {
        deps.rowPool.markRowDirty(changed[i]!);
      }
    } else {
      if (!ctx.selectionModel.toggleRow(rowKey, checked)) return;
      deps.rowPool.markRowDirty(rowKey);
    }
    this.bumpSelectionVersion();
    ctx.forceRender = true;
    const nextChecked = ctx.selectionModel.isSelected(rowKey);
    const idx = ctx.rowIndexMap.get(rowKey);
    const row = idx !== undefined ? ctx.getDataAtRenderIndex(idx)?.row : undefined;
    this.emitCheckboxChange({ checked: nextChecked, rowKey, row });
    deps.renderSync();
  }

  /** 批量增量勾选、取消或取反指定行（单次事件与单次渲染） */
  toggleRowsSelection(rowKeys: readonly RowKey[], checked?: boolean): void {
    if (rowKeys.length === 0) return;
    const { ctx, deps } = this;
    const uniqueKeys: RowKey[] = [];
    const seen = new Set<RowKey>();
    for (let i = 0; i < rowKeys.length; i++) {
      const key = rowKeys[i]!;
      if (!seen.has(key)) {
        seen.add(key);
        uniqueKeys.push(key);
      }
    }

    const cascade = ctx.treeModel.isActive() && ctx.options.tree?.cascadeSelection !== false;
    const changed: RowKey[] = [];
    if (cascade) {
      const targetStates = new Map<RowKey, boolean>();
      if (checked !== undefined) {
        for (let i = 0; i < uniqueKeys.length; i++) {
          const key = uniqueKeys[i]!;
          if (!ctx.selectionModel.isKeyCheckable(key)) continue;
          targetStates.set(key, checked);
          const descendants = ctx.treeModel.getDescendantKeys(key);
          for (let j = 0; j < descendants.length; j++) {
            targetStates.set(descendants[j]!, checked);
          }
        }
      } else {
        // 按操作前选中状态快照计算每个显式输入键的目标值，并按树层级从浅到深合并，消除父子重叠输入顺序差异
        const entries = uniqueKeys.map((key) => ({
          key,
          nextChecked: !ctx.selectionModel.isSelected(key),
          level: ctx.treeModel.getMeta(key)?.level ?? 0,
        }));
        entries.sort((a, b) => a.level - b.level);
        for (let i = 0; i < entries.length; i++) {
          const { key, nextChecked } = entries[i]!;
          if (!ctx.selectionModel.isKeyCheckable(key)) continue;
          targetStates.set(key, nextChecked);
          const descendants = ctx.treeModel.getDescendantKeys(key);
          for (let j = 0; j < descendants.length; j++) {
            targetStates.set(descendants[j]!, nextChecked);
          }
        }
      }
      for (const [key, nextChecked] of targetStates) {
        if (ctx.selectionModel.toggleRow(key, nextChecked)) {
          changed.push(key);
        }
      }
    } else {
      for (let i = 0; i < uniqueKeys.length; i++) {
        const key = uniqueKeys[i]!;
        const nextChecked = checked ?? !ctx.selectionModel.isSelected(key);
        if (ctx.selectionModel.toggleRow(key, nextChecked)) {
          changed.push(key);
        }
      }
    }
    if (changed.length === 0) return;
    for (let i = 0; i < changed.length; i++) {
      deps.rowPool.markRowDirty(changed[i]!);
    }
    this.bumpSelectionVersion();
    ctx.forceRender = true;
    this.emitCheckboxChange(checked !== undefined ? { checked } : undefined);
    deps.renderSync();
  }

  /** 设置已勾选行主键集合（默认全量覆盖，传 `{ clearSelection: false }` 时保留已有选中并增量追加） */
  setSelectedRowKeys(
    rowKeys: readonly RowKey[],
    options?: { clearSelection?: boolean },
  ): void {
    if (options?.clearSelection === false) {
      this.toggleRowsSelection(rowKeys, true);
      return;
    }
    const { ctx, deps } = this;
    let targetKeys: readonly RowKey[] = rowKeys;
    if (ctx.treeModel.isActive() && ctx.options.tree?.cascadeSelection !== false) {
      const expanded: RowKey[] = [];
      for (let i = 0; i < rowKeys.length; i++) {
        const key = rowKeys[i]!;
        if (!ctx.selectionModel.isKeyCheckable(key)) continue;
        expanded.push(key);
        const descendants = ctx.treeModel.getDescendantKeys(key);
        for (let j = 0; j < descendants.length; j++) {
          expanded.push(descendants[j]!);
        }
      }
      targetKeys = expanded;
    }
    if (!ctx.selectionModel.replaceSelectedKeys(targetKeys)) return;
    deps.rowPool.markAllDirty();
    this.bumpSelectionVersion();
    ctx.forceRender = true;
    this.emitCheckboxChange();
    deps.renderSync();
  }

  toggleAllSelection(checked?: boolean): void {
    const { ctx, deps } = this;
    if (!ctx.selectionModel.toggleAll(checked)) return;
    deps.rowPool.markAllDirty();
    this.bumpSelectionVersion();
    ctx.forceRender = true;
    const st = ctx.selectionModel.getState();
    const nextChecked = st.selectAllMode || st.headerState === "all";
    this.emitCheckboxChange({ checked: nextChecked, isAll: true });
    deps.renderSync();
  }

  clearSelection(): void {
    const { ctx, deps } = this;
    if (!ctx.selectionModel.clearSelection()) return;
    deps.rowPool.markAllDirty();
    this.bumpSelectionVersion();
    ctx.forceRender = true;
    this.emitCheckboxChange({ checked: false });
    deps.renderSync();
  }

  getRadioRow(): Row | null {
    const { ctx } = this;
    const key = ctx.selectionModel.getRadioKey();
    if (key === null) return null;
    const idx = ctx.rowIndexMap.get(key);
    return idx !== undefined ? (ctx.getDataAtRenderIndex(idx)?.row ?? null) : null;
  }

  setRadioRowKey(rowKey: RowKey | null): void {
    const { ctx, deps } = this;
    const prevKey = ctx.selectionModel.getRadioKey();
    if (!ctx.selectionModel.setRadioKey(rowKey)) return;
    if (prevKey !== null) deps.rowPool.markRowDirty(prevKey);
    if (rowKey !== null) deps.rowPool.markRowDirty(rowKey);
    ctx.selectionVersion += 1;
    ctx.forceRender = true;
    this.emitRadioChange();
    deps.renderSync();
  }

  toggleTreeNode(rowKey: RowKey, expanded?: boolean): void {
    const { ctx, deps } = this;
    if (!ctx.treeModel.isActive()) return;
    const beforeIdx = ctx.rowIndexMap.get(rowKey);
    if (!ctx.treeModel.toggle(rowKey, expanded)) return;
    deps.anchorScrollAfterRebuild(
      beforeIdx,
      () => this.applySortAndRebuild(true),
      () => ctx.rowIndexMap.get(rowKey),
    );
    deps.renderSync();
    ctx.emit("tree-expand-change", {
      rowKey,
      expanded: ctx.treeModel.getMeta(rowKey)?.isExpanded ?? false,
      expandedKeys: ctx.treeModel.getExpandedKeys(),
    });
  }

  expandAllTreeNodes(): void {
    const { ctx, deps } = this;
    if (!ctx.treeModel.isActive() || !ctx.treeModel.expandAll()) return;
    this.applySortAndRebuild(true);
    deps.renderSync();
    ctx.emit("tree-expand-change", {
      rowKey: null,
      expanded: true,
      expandedKeys: ctx.treeModel.getExpandedKeys(),
    });
  }

  collapseAllTreeNodes(): void {
    const { ctx, deps } = this;
    if (!ctx.treeModel.isActive() || !ctx.treeModel.collapseAll()) return;
    this.applySortAndRebuild(true);
    deps.renderSync();
    ctx.emit("tree-expand-change", {
      rowKey: null,
      expanded: false,
      expandedKeys: ctx.treeModel.getExpandedKeys(),
    });
  }

  setRemoteMode(remote: { remoteFilter?: boolean; remoteSort?: boolean }): void {
    const { ctx, deps } = this;
    let changed = false;
    if (remote.remoteFilter !== undefined && remote.remoteFilter !== ctx.remoteFilterEnabled) {
      ctx.remoteFilterEnabled = remote.remoteFilter;
      changed = true;
    }
    if (remote.remoteSort !== undefined && remote.remoteSort !== ctx.remoteSortEnabled) {
      ctx.remoteSortEnabled = remote.remoteSort;
      changed = true;
    }
    if (changed) {
      this.applySortAndRebuild(true);
      deps.renderSync();
    }
  }

  setFilter(
    colId: string,
    value: ColumnFilterValue | null,
    options?: { silent?: boolean },
  ): void {
    const { ctx, deps } = this;
    if (!ctx.filterModel.setFilter(colId, value)) return;
    ctx.filterVersion += 1;
    ctx.virtualScrollTop = 0;
    const silent = Boolean(options?.silent);
    const didResetPage =
      !silent &&
      (deps.paginationController.isClientMode() || ctx.remoteFilterEnabled) &&
      deps.paginationController.resetPageIfNeeded("filter");
    this.applySortAndRebuild(true);
    deps.renderSync();
    deps.refreshStatusBar();
    if (!silent) {
      const filters = ctx.filterModel.getFilters();
      ctx.emit("filter-change", {
        filters,
        activeCount: Object.keys(filters).length,
        triggerColId: colId,
      });
      if (didResetPage) {
        deps.paginationController.emitPageChange("reset");
      }
    }
  }

  setFilters(filters: ColumnFilterMap, options?: { silent?: boolean }): void {
    const { ctx, deps } = this;
    ctx.filterModel.setFilters(filters);
    ctx.filterVersion += 1;
    ctx.virtualScrollTop = 0;
    const silent = Boolean(options?.silent);
    const didResetPage =
      !silent &&
      (deps.paginationController.isClientMode() || ctx.remoteFilterEnabled) &&
      deps.paginationController.resetPageIfNeeded("filter");
    this.applySortAndRebuild(true);
    deps.renderSync();
    deps.refreshStatusBar();
    if (!silent) {
      const snap = ctx.filterModel.getFilters();
      ctx.emit("filter-change", {
        filters: snap,
        activeCount: Object.keys(snap).length,
        triggerColId: null,
      });
      if (didResetPage) {
        deps.paginationController.emitPageChange("reset");
      }
    }
  }

  clearFilters(colId?: string, options?: { silent?: boolean }): void {
    const { ctx, deps } = this;
    if (!ctx.filterModel.clear(colId)) return;
    ctx.filterVersion += 1;
    ctx.virtualScrollTop = 0;
    const silent = Boolean(options?.silent);
    const didResetPage =
      !silent &&
      (deps.paginationController.isClientMode() || ctx.remoteFilterEnabled) &&
      deps.paginationController.resetPageIfNeeded("filter");
    this.applySortAndRebuild(true);
    if (ctx.selectionModel.isSelectAllMode()) {
      this.bumpSelectionVersion();
    }
    deps.renderSync();
    deps.refreshStatusBar();
    if (!silent) {
      const filters = ctx.filterModel.getFilters();
      ctx.emit("filter-change", {
        filters,
        activeCount: Object.keys(filters).length,
        triggerColId: colId ?? null,
      });
      if (didResetPage) {
        deps.paginationController.emitPageChange("reset");
      }
    }
  }

  setPagination(patch: boolean | Partial<PaginationConfig>): void {
    const { ctx, deps } = this;
    const effect = deps.paginationController.applyPatch(patch);
    if (effect.shouldResetScrollTop) {
      deps.resetScrollTopForPagination();
    }
    if (effect.modeOrSliceChanged) {
      this.syncPaginationSlice();
      this.rebuildBodyEntries(true);
    } else {
      this.syncPaginationSlice();
      if (effect.seqChanged) {
        deps.rowPool.markAllDirty();
        ctx.forceRender = true;
      }
    }

    if (effect.stickyChanged) {
      deps.updateScrollTrackingMode();
    }
    deps.renderSync();
    deps.syncScrollSticky();
    deps.refreshStatusBar();
  }
}

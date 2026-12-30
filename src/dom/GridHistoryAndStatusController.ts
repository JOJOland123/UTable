import {
  HistoryModel,
  getValueByPath,
  inheritAutoRowKey,
  isNumber,
  isObject,
  isString,
  setValueByPathImmutable,
  type FieldChange,
  type FlashConfig,
  type HistoryFieldChange,
  type HistorySnapshot,
  type LayoutColumn,
  type RowKey,
  type StatusBarSummary,
  type UndoRedoConfig,
} from "../core";
import {
  locateAnchoredTreePath,
  type GridDataRenderItem,
  type GridRowPatchResult,
  type GridRowRekeyBatchEntry,
  type GridRowRekeyEntry,
  type GridTreeStructureBatchResult,
  type GridTreeStructurePatch,
  type SourceArrayKeyIndexCache,
} from "./GridDataStore";
import type { NormalizedRangeBounds } from "./RangeSelectionController";
import { isUtilityColumn } from "./gridHelpers";

/** 渲染下标对应的数据行条目 */
export interface RenderRowDataEntry<Row> {
  row: Row;
  rowKey: RowKey;
  dataIndex: number;
}

/** 单元格变更闪现目标 */
export interface CellFlashTarget {
  rowKey: RowKey;
  colId: string;
}

/** 撤销/重做触发的行变更事件载荷 */
export interface HistoryRowChangePayload<Row> {
  row: Row;
  rowKey: RowKey;
  rowIndex: number;
  changes: FieldChange[];
  source: "undo" | "redo";
}

/** GridHistoryController 初始化参数 */
export interface GridHistoryControllerOptions<Row> {
  undoRedoConfig: boolean | UndoRedoConfig | undefined;
  getRowKey: (row: Row, index: number) => RowKey;
  getSourceIndex: (rowKey: RowKey) => number | undefined;
  getRowIndexMap: () => ReadonlyMap<RowKey, number>;
  getRowByKey: (rowKey: RowKey) => GridDataRenderItem<Row> | null;
  applyRowPatch: (
    rowKey: RowKey,
    row: Row,
    entries: Array<[string, unknown]>,
    deferRekey?: boolean,
  ) => GridRowPatchResult<Row>;
  hasKeyCollision: (plannedRekeys: ReadonlyArray<GridRowRekeyEntry>) => boolean;
  validateBatchRowPatches?: (
    patches: ReadonlyArray<{
      prevKey: RowKey;
      nextKey: RowKey;
      baseRow: Row;
      nextRow: Row;
    }>,
  ) => boolean;
  getTreeChildrenField?: () => string;
  applyTreeStructureBatch?: (
    patches: ReadonlyArray<GridTreeStructurePatch>,
    options?: { skipMissingOnAncestorReplace?: boolean; isHistoryReplay?: boolean },
  ) => GridTreeStructureBatchResult<Row> | null;
  commitRekeyBatch: (pairs: ReadonlyArray<GridRowRekeyBatchEntry<Row>>) => void;
  markRowUpdated: (rowKey: RowKey, nextRow: Row) => void;
  invalidateMeasuredRow: (renderIndex: number | undefined, rowKey: RowKey) => void;
  markRowDirty: (rowKey: RowKey) => void;
  revalidateRowIfNeeded: (row: Row, dataIndex: number, rowKey: RowKey) => void;
  onDataMutated: () => void;
  syncAllVisualHighlights: () => void;
  triggerFlashCells: (targets: ReadonlyArray<CellFlashTarget>) => void;
  refreshStatusBar: () => void;
  emitRowChange: (payload: HistoryRowChangePayload<Row>) => void;
  emitHistoryChange: (snapshot: HistorySnapshot) => void;
  onCleared?: () => void;
  onHistoryReplayed?: () => void;
}

/**
 * 表格撤销 / 重做历史协调器
 * 封装 HistoryModel、批量回放应用、脏单元格查询与历史变更通知
 */
export class GridHistoryController<Row> {
  readonly enabled: boolean;
  readonly showDirtyIndicator: boolean;
  readonly model: HistoryModel;
  private readonly opts: GridHistoryControllerOptions<Row>;
  private readonly activeReplayFrames: Array<{
    targets: Array<{ rowKey: RowKey; removed: boolean }>;
    startIndex: number;
    aborted: boolean;
  }> = [];

  /**
   * 创建撤销/重做历史控制器实例
   * @param opts 历史栈配置与渲染宿主回调集合
   */
  constructor(opts: GridHistoryControllerOptions<Row>) {
    this.opts = opts;
    const undoRedoObj = isObject(opts.undoRedoConfig) ? opts.undoRedoConfig : undefined;
    this.enabled = Boolean(
      opts.undoRedoConfig &&
        (opts.undoRedoConfig === true || opts.undoRedoConfig.enabled !== false),
    );
    this.showDirtyIndicator = this.enabled && undoRedoObj?.showDirtyIndicator !== false;
    this.model = new HistoryModel(this.enabled, undoRedoObj?.maxHistory ?? 100);
  }

  /**
   * 派发历史栈状态变更事件
   */
  emitHistoryChange(): void {
    this.opts.emitHistoryChange(this.model.getSnapshot());
  }

  /**
   * 记录一次字段变更批次，启用时自动派发历史变更事件
   * @param batch 本次变更的字段记录数组
   */
  record(batch: HistoryFieldChange[]): void {
    this.model.record(batch);
    if (this.enabled) {
      this.emitHistoryChange();
    }
  }

  /**
   * 将增量字段变更追加到进行中的历史批次，启用时实时入栈以受删除/改键联动管理
   * @param targetBatch 目标历史批次数组
   * @param changes 本次新增的字段变更记录
   */
  appendToBatch(targetBatch: HistoryFieldChange[], changes: HistoryFieldChange[]): void {
    if (this.enabled && changes.length > 0) {
      this.model.appendToBatch(targetBatch, changes);
    }
  }

  /**
   * 批量原子迁移历史栈、原值表与脏格集合中的行主键
   * @param pairs 主键变更映射列表
   */
  rekeyBatch(pairs: ReadonlyArray<{ prevKey: RowKey; nextKey: RowKey }>): void {
    this.model.rekeyBatch(pairs);
  }

  /**
   * 历史回放派发事件期间标记被外部回调删除的目标行，防止向复用主键的新增替代行派发旧变更事件
   * @param keys 本次被移除的行主键列表
   */
  notifyRowsRemoved(keys: readonly RowKey[]): void {
    if (this.activeReplayFrames.length === 0 || keys.length === 0) return;
    const removedSet = keys.length === 1 ? null : new Set<RowKey>(keys);
    const singleKey = keys.length === 1 ? keys[0]! : undefined;
    for (let f = 0; f < this.activeReplayFrames.length; f++) {
      const frame = this.activeReplayFrames[f]!;
      for (let i = frame.startIndex; i < frame.targets.length; i++) {
        const target = frame.targets[i]!;
        if (target.removed) continue;
        if (removedSet ? removedSet.has(target.rowKey) : target.rowKey === singleKey) {
          target.removed = true;
        }
      }
    }
  }

  /**
   * 历史回放派发事件期间同步迁移尚未派发目标行的主键，防止跳过或误命中复用旧键的新行
   * @param prevKey 变更前的行主键
   * @param nextKey 变更后的行主键
   */
  notifyRowKeyChanged(prevKey: RowKey, nextKey: RowKey): void {
    if (this.activeReplayFrames.length === 0 || prevKey === nextKey) return;
    for (let f = 0; f < this.activeReplayFrames.length; f++) {
      const frame = this.activeReplayFrames[f]!;
      for (let i = frame.startIndex; i < frame.targets.length; i++) {
        const target = frame.targets[i]!;
        if (!target.removed && target.rowKey === prevKey) {
          target.rowKey = nextKey;
        }
      }
    }
  }

  /**
   * 历史回放派发事件期间按单次原子映射批量迁移尚未派发目标行的主键，避免互换或链式改键冲突
   * @param pairs 主键变更映射列表
   */
  notifyBatchRowKeysChanged(pairs: ReadonlyArray<{ prevKey: RowKey; nextKey: RowKey }>): void {
    if (this.activeReplayFrames.length === 0 || pairs.length === 0) return;
    const keyMap = new Map<RowKey, RowKey>();
    for (let i = 0; i < pairs.length; i++) {
      const { prevKey, nextKey } = pairs[i]!;
      if (prevKey !== nextKey) {
        keyMap.set(prevKey, nextKey);
      }
    }
    if (keyMap.size === 0) return;
    for (let f = 0; f < this.activeReplayFrames.length; f++) {
      const frame = this.activeReplayFrames[f]!;
      for (let i = frame.startIndex; i < frame.targets.length; i++) {
        const target = frame.targets[i]!;
        if (target.removed) continue;
        const nextKey = keyMap.get(target.rowKey);
        if (nextKey !== undefined) {
          target.rowKey = nextKey;
        }
      }
    }
  }

  /**
   * 数据源整体替换时立即中止进行中的历史回放事件派发与收尾动作，防止旧事件落到新数据集
   */
  notifyDataReplaced(): void {
    for (let f = 0; f < this.activeReplayFrames.length; f++) {
      this.activeReplayFrames[f]!.aborted = true;
    }
  }

  /**
   * 统一执行一批撤销或重做变更并同步校验、闪现与状态栏
   * @param batch 待回放的字段变更批次
   * @param direction 回放方向（undo 撤销 / redo 重做）
   * @returns 是否实际应用了变更（无可定位行或存在主键冲突时返回 false，由调用方回退栈指针）
   */
  applyHistoryBatch(batch: HistoryFieldChange[], direction: "undo" | "redo"): boolean {
    // 按行主键 O(batch.length) 预归组，避免逐字段改键时 O(M²) 扫描批次
    const itemsByRowKey = new Map<RowKey, HistoryFieldChange[]>();
    for (let i = 0; i < batch.length; i++) {
      const item = batch[i]!;
      let list = itemsByRowKey.get(item.rowKey);
      if (!list) {
        list = [];
        itemsByRowKey.set(item.rowKey, list);
      }
      list.push(item);
    }

    const plannedRows: Array<{
      prevKey: RowKey;
      plannedNextKey: RowKey;
      previewRow: Row;
      dataEntry: GridDataRenderItem<Row>;
      fieldUpdates: Array<[string, unknown]>;
      changes: FieldChange[];
      flashColIds: string[];
    }> = [];
    const childrenField = this.opts.getTreeChildrenField?.() ?? "";
    const pathLookupCache: SourceArrayKeyIndexCache = new WeakMap();
    let hasChildrenChange = false;
    const plannedRekeys: GridRowRekeyEntry[] = [];

    for (const [prevKey, items] of itemsByRowKey) {
      const dataEntry = this.opts.getRowByKey(prevKey);
      if (!dataEntry) continue;

      const fieldUpdates: Array<[string, unknown]> = [];
      const changes: FieldChange[] = [];
      const flashColIds: string[] = [];
      let previewRow = dataEntry.row;

      for (let i = 0; i < items.length; i++) {
        const item = items[i]!;
        let targetField = item.field;
        if (item.pathAnchors && item.pathAnchors.length > 0) {
          const targetAnchors = item.pathAnchors.map((a) => ({
            segmentIndex: a.segmentIndex,
            nodeKey: direction === "undo" ? a.afterKey : a.beforeKey,
          }));
          const mapped = locateAnchoredTreePath(
            dataEntry.row,
            item.field,
            targetAnchors,
            this.opts.getRowKey,
            pathLookupCache,
          );
          if (mapped === null) continue;
          targetField = mapped;
        }
        const targetVal = direction === "undo" ? item.oldValue : item.newValue;
        const prevVal = getValueByPath(dataEntry.row, targetField);
        fieldUpdates.push([targetField, targetVal]);
        changes.push({
          field: targetField,
          oldValue: prevVal,
          newValue: targetVal,
          colId: item.colId,
        });
        flashColIds.push(item.colId);
        previewRow = setValueByPathImmutable(previewRow, targetField, targetVal);
      }

      if (fieldUpdates.length === 0) continue;

      if (
        childrenField !== "" &&
        (dataEntry.row as Record<string, unknown>)[childrenField] !==
          (previewRow as Record<string, unknown>)[childrenField]
      ) {
        hasChildrenChange = true;
      }

      inheritAutoRowKey(dataEntry.row, previewRow);
      const sourceIdx = this.opts.getSourceIndex(prevKey) ?? -1;
      const plannedNextKey = this.opts.getRowKey(previewRow, sourceIdx);
      if (plannedNextKey !== prevKey) {
        plannedRekeys.push({ prevKey, nextKey: plannedNextKey });
      }
      plannedRows.push({
        prevKey,
        plannedNextKey,
        previewRow,
        dataEntry,
        fieldUpdates,
        changes,
        flashColIds,
      });
    }

    if (plannedRows.length === 0) return false;

    const rekeyBatchEntries: GridRowRekeyBatchEntry<Row>[] = [];
    const pendingRowChanges: Array<{
      rowKey: RowKey;
      removed: boolean;
      row: Row;
      dataIndex: number;
      changes: FieldChange[];
      flashColIds: string[];
    }> = [];

    const replayFrame = {
      targets: pendingRowChanges,
      startIndex: 0,
      aborted: false,
    };
    this.activeReplayFrames.push(replayFrame);
    let aborted = false;
    try {
      if (hasChildrenChange && this.opts.applyTreeStructureBatch) {
        const batchResult = this.opts.applyTreeStructureBatch(
          plannedRows.map((p) => ({
            prevKey: p.prevKey,
            fieldUpdates: p.fieldUpdates,
          })),
          { skipMissingOnAncestorReplace: true, isHistoryReplay: true },
        );
        if (replayFrame.aborted || batchResult?.aborted) {
          return true;
        }
        if (!batchResult) {
          return false;
        }
        this.opts.onHistoryReplayed?.();
        for (let i = 0; i < batchResult.results.length; i++) {
          const res = batchResult.results[i]!;
          if (!res.applied) continue;
          const plan = plannedRows[res.index]!;
          pendingRowChanges.push({
            rowKey: res.nextKey,
            removed: false,
            row: res.row,
            dataIndex: plan.dataEntry.dataIndex,
            changes: plan.changes,
            flashColIds: plan.flashColIds,
          });
        }
      } else {
        if (this.opts.validateBatchRowPatches) {
          if (
            !this.opts.validateBatchRowPatches(
              plannedRows.map((p) => ({
                prevKey: p.prevKey,
                nextKey: p.plannedNextKey,
                baseRow: p.dataEntry.row,
                nextRow: p.previewRow,
              })),
            )
          ) {
            return false;
          }
        } else if (plannedRekeys.length > 0 && this.opts.hasKeyCollision(plannedRekeys)) {
          return false;
        }

        this.opts.onHistoryReplayed?.();

        for (let i = 0; i < plannedRows.length; i++) {
          if (replayFrame.aborted) return true;
          const plan = plannedRows[i]!;
          const patchRes = this.opts.applyRowPatch(
            plan.prevKey,
            plan.dataEntry.row,
            plan.fieldUpdates,
            true,
          );
          if (replayFrame.aborted || patchRes.aborted) return true;
          if (patchRes.rejected) {
            continue;
          }
          const { row: nextRow, rowKey: effectiveRowKey } = patchRes;
          if (effectiveRowKey !== plan.prevKey) {
            rekeyBatchEntries.push({
              prevKey: plan.prevKey,
              nextKey: effectiveRowKey,
              nextRow,
            });
          }
          pendingRowChanges.push({
            rowKey: effectiveRowKey,
            removed: false,
            row: nextRow,
            dataIndex: plan.dataEntry.dataIndex,
            changes: plan.changes,
            flashColIds: plan.flashColIds,
          });
        }
      }

      if (pendingRowChanges.length === 0) {
        return false;
      }

      if (rekeyBatchEntries.length > 0) {
        this.opts.commitRekeyBatch(rekeyBatchEntries);
        if (replayFrame.aborted) return true;
      }

      const rowIndexMap = this.opts.getRowIndexMap();
      for (let i = 0; i < pendingRowChanges.length; i++) {
        const item = pendingRowChanges[i]!;
        const rowKey = item.rowKey;
        const latestItem = this.opts.getRowByKey(rowKey);
        const latestRow = latestItem ? latestItem.row : item.row;
        item.row = latestRow;
        this.opts.markRowUpdated(rowKey, latestRow);
        const renderIdx = rowIndexMap.get(rowKey);
        this.opts.invalidateMeasuredRow(renderIdx, rowKey);
        this.opts.markRowDirty(rowKey);
      }

      for (let i = 0; i < pendingRowChanges.length; i++) {
        if (replayFrame.aborted) break;
        replayFrame.startIndex = i;
        const item = pendingRowChanges[i]!;
        if (item.removed) continue;
        const latestBeforeEmit = this.opts.getRowByKey(item.rowKey);
        if (!latestBeforeEmit) continue;
        this.opts.emitRowChange({
          row: latestBeforeEmit.row,
          rowKey: item.rowKey,
          rowIndex: latestBeforeEmit.dataIndex,
          changes: item.changes,
          source: direction,
        });
        if (replayFrame.aborted) break;
        if (!item.removed) {
          const latestAfterEmit = this.opts.getRowByKey(item.rowKey);
          if (latestAfterEmit) {
            this.opts.revalidateRowIfNeeded(
              latestAfterEmit.row,
              latestAfterEmit.dataIndex,
              item.rowKey,
            );
          }
        }
      }
      aborted = replayFrame.aborted;
    } finally {
      const frameIdx = this.activeReplayFrames.lastIndexOf(replayFrame);
      if (frameIdx >= 0) {
        this.activeReplayFrames.splice(frameIdx, 1);
      }
    }

    if (!aborted) {
      const flashTargets: CellFlashTarget[] = [];
      for (let i = 0; i < pendingRowChanges.length && flashTargets.length < 60; i++) {
        const item = pendingRowChanges[i]!;
        if (item.removed) continue;
        for (let j = 0; j < item.flashColIds.length && flashTargets.length < 60; j++) {
          flashTargets.push({ rowKey: item.rowKey, colId: item.flashColIds[j]! });
        }
      }
      this.opts.onDataMutated();
      this.opts.triggerFlashCells(flashTargets);
      this.emitHistoryChange();
      this.opts.refreshStatusBar();
    }
    return true;
  }

  /**
   * 撤销最近一次单元格变更批次
   * @returns 是否成功执行了撤销
   */
  undo(): boolean {
    const batch = this.model.undo();
    if (!batch) return false;
    if (!this.applyHistoryBatch(batch, "undo")) {
      this.model.redo();
      return false;
    }
    return true;
  }

  /**
   * 重做最近一次被撤销的单元格变更批次
   * @returns 是否成功执行了重做
   */
  redo(): boolean {
    const batch = this.model.redo();
    if (!batch) return false;
    if (!this.applyHistoryBatch(batch, "redo")) {
      this.model.undo();
      return false;
    }
    return true;
  }

  /**
   * 判断当前是否可执行撤销操作
   * @returns 可撤销返回 true，否则返回 false
   */
  canUndo(): boolean {
    return this.model.getSnapshot().canUndo;
  }

  /**
   * 判断当前是否可执行重做操作
   * @returns 可重做返回 true，否则返回 false
   */
  canRedo(): boolean {
    return this.model.getSnapshot().canRedo;
  }

  /**
   * 获取当前历史栈状态快照
   * @returns 包含可撤销/可重做状态与计数的快照对象
   */
  getHistory(): HistorySnapshot {
    return this.model.getSnapshot();
  }

  /**
   * 清理指定行集合关联的历史批次与脏格状态，有变更时同步视觉高亮与通知
   * @param rowKeys 需要清理历史记录的行主键列表
   */
  clearRows(rowKeys: readonly RowKey[]): void {
    if (!this.model.clearRows(rowKeys)) return;
    this.opts.syncAllVisualHighlights();
    if (this.enabled) {
      this.emitHistoryChange();
    }
  }

  /**
   * 清空历史栈与脏格状态，可选同步视觉高亮与派发事件
   * @param options 清理后的联动控制项（syncVisuals 同步高亮、emit 派发变更事件）
   */
  clear(options?: { syncVisuals?: boolean; emit?: boolean }): void {
    this.model.clear();
    this.opts.onCleared?.();
    if (options?.syncVisuals) {
      this.opts.syncAllVisualHighlights();
    }
    if (options?.emit) {
      this.emitHistoryChange();
    }
  }

  /**
   * 判断当前是否存在任意未还原的脏单元格
   * @returns 存在脏单元格返回 true，否则返回 false
   */
  hasDirtyCells(): boolean {
    return this.model.hasDirtyCells();
  }

  /**
   * 查询指定单元格是否处于脏态
   * @param rowKey 行唯一主键
   * @param colId 列 ID
   * @returns 该单元格为脏态返回 true，否则返回 false
   */
  isCellDirty(rowKey: RowKey, colId: string): boolean {
    return this.model.isCellDirty(rowKey, colId);
  }
}

/** GridCellFlashController 初始化参数 */
export interface GridCellFlashControllerOptions {
  flashConfig: boolean | FlashConfig | undefined;
  getCellElement: (rowKey: RowKey, colId: string) => HTMLElement | null;
  isDestroyed: () => boolean;
}

/**
 * 单元格变更闪现高亮控制器
 * 统一管理闪现样式类名添加、重入重触发与定时器清理
 */
export class GridCellFlashController {
  readonly flashEnabled: boolean;
  readonly flashDuration: number;
  private readonly opts: GridCellFlashControllerOptions;
  private readonly flashedCellEls = new Set<HTMLElement>();
  private cellFlashTimer: number | null = null;

  /**
   * 创建单元格闪现控制器实例
   * @param opts 闪现配置与单元格 DOM 查询回调
   */
  constructor(opts: GridCellFlashControllerOptions) {
    this.opts = opts;
    const flashObj = isObject(opts.flashConfig) ? opts.flashConfig : undefined;
    this.flashEnabled = Boolean(
      opts.flashConfig && (opts.flashConfig === true || opts.flashConfig.enabled !== false),
    );
    this.flashDuration = Math.max(150, flashObj?.durationMs ?? 550);
  }

  /**
   * 触发指定单元格集合的变更闪现动画，并在持续时间结束后自动移除高亮类
   * @param targets 需要闪现的单元格主键与列 ID 列表
   */
  triggerFlashCells(targets: ReadonlyArray<CellFlashTarget>): void {
    if (!this.flashEnabled || targets.length === 0 || this.opts.isDestroyed()) return;
    for (let i = 0; i < targets.length; i++) {
      const t = targets[i]!;
      const el = this.opts.getCellElement(t.rowKey, t.colId);
      const cellEl = el?.closest<HTMLElement>(".ut-cell");
      if (!cellEl) continue;
      if (cellEl.classList.contains("is-cell-flash")) {
        cellEl.classList.remove("is-cell-flash");
        cellEl.getBoundingClientRect();
      }
      cellEl.classList.add("is-cell-flash");
      this.flashedCellEls.add(cellEl);
    }
    if (this.flashedCellEls.size === 0) return;
    if (this.cellFlashTimer !== null) window.clearTimeout(this.cellFlashTimer);
    this.cellFlashTimer = window.setTimeout(() => {
      this.cellFlashTimer = null;
      if (this.opts.isDestroyed()) return;
      for (const el of this.flashedCellEls) {
        el.classList.remove("is-cell-flash");
      }
      this.flashedCellEls.clear();
    }, this.flashDuration);
  }

  /**
   * 销毁控制器，清理未到期定时器并释放已记录的单元格引用
   */
  destroy(): void {
    if (this.cellFlashTimer !== null) {
      window.clearTimeout(this.cellFlashTimer);
      this.cellFlashTimer = null;
    }
    this.flashedCellEls.clear();
  }
}

/** 底部状态栏选区统计入参 */
export interface ComputeGridStatusBarSummaryParams<Row> {
  totalRows: number;
  selectedRows: number;
  bounds: NormalizedRangeBounds | null;
  displayCols: readonly LayoutColumn<Row>[];
  getDataAtRenderIndex: (renderIndex: number) => RenderRowDataEntry<Row> | null;
  maxSample: number;
}

/**
 * 纯函数：计算底部状态栏的选区单元格计数与数值聚合摘要（求和、均值、最小、最大与采样截断标记）
 * @param params 当前展示行数、选中行数、归一化选区边界、可见列列表、数据读取器及最大采样上限
 * @returns 状态栏统计摘要对象
 */
export function computeGridStatusBarSummary<Row>(
  params: ComputeGridStatusBarSummaryParams<Row>,
): StatusBarSummary {
  const { totalRows, selectedRows, bounds, displayCols, getDataAtRenderIndex, maxSample } =
    params;

  if (!bounds) {
    return {
      totalRows,
      selectedRows,
      rangeCellCount: 0,
      numericCount: 0,
      sum: null,
      avg: null,
      min: null,
      max: null,
      sampled: false,
    };
  }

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
      if (rangeCellCount >= maxSample) {
        sampled = true;
        break outer;
      }
      const col = displayCols[c];
      if (!col || isUtilityColumn(col)) continue;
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
    totalRows,
    selectedRows,
    rangeCellCount,
    numericCount,
    sum: numericCount > 0 ? Number(sum.toFixed(4)) : null,
    avg: numericCount > 0 ? Number((sum / numericCount).toFixed(4)) : null,
    min: numericCount > 0 ? min : null,
    max: numericCount > 0 ? max : null,
    sampled,
  };
}

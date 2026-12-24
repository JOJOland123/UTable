import {
  HistoryModel,
  getValueByPath,
  isNumber,
  isObject,
  isString,
  type FieldChange,
  type FlashConfig,
  type HistoryFieldChange,
  type HistorySnapshot,
  type LayoutColumn,
  type RowKey,
  type StatusBarSummary,
  type UndoRedoConfig,
} from "../core";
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
  getRowIndexMap: () => ReadonlyMap<RowKey, number>;
  getDataAtRenderIndex: (renderIndex: number) => RenderRowDataEntry<Row> | null;
  applyRowPatch: (rowKey: RowKey, row: Row, entries: Array<[string, unknown]>) => Row;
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
   * 统一执行一批撤销或重做变更并同步校验、闪现与状态栏
   * @param batch 待回放的字段变更批次
   * @param direction 回放方向（undo 撤销 / redo 重做）
   */
  applyHistoryBatch(batch: HistoryFieldChange[], direction: "undo" | "redo"): void {
    const grouped = new Map<
      RowKey,
      { row: Row; dataIndex: number; changes: FieldChange[] }
    >();
    const flashTargets: CellFlashTarget[] = [];
    const rowIndexMap = this.opts.getRowIndexMap();

    for (let i = 0; i < batch.length; i++) {
      const item = batch[i]!;
      const renderIdx = rowIndexMap.get(item.rowKey);
      const dataEntry =
        renderIdx !== undefined ? this.opts.getDataAtRenderIndex(renderIdx) : null;
      if (!dataEntry) continue;

      const targetVal = direction === "undo" ? item.oldValue : item.newValue;
      const prevVal = getValueByPath(dataEntry.row, item.field);
      const nextRow = this.opts.applyRowPatch(item.rowKey, dataEntry.row, [
        [item.field, targetVal],
      ]);
      this.opts.markRowUpdated(item.rowKey, nextRow);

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
      this.opts.invalidateMeasuredRow(renderIdx, rowKey);
      this.opts.markRowDirty(rowKey);
      this.opts.emitRowChange({
        row: bucket.row,
        rowKey,
        rowIndex: bucket.dataIndex,
        changes: bucket.changes,
        source: direction,
      });
      this.opts.revalidateRowIfNeeded(bucket.row, bucket.dataIndex, rowKey);
    }

    if (grouped.size > 0) {
      this.opts.onDataMutated();
      this.opts.triggerFlashCells(flashTargets);
    } else {
      this.opts.syncAllVisualHighlights();
    }
    this.emitHistoryChange();
    this.opts.refreshStatusBar();
  }

  /**
   * 撤销最近一次单元格变更批次
   * @returns 是否成功执行了撤销
   */
  undo(): boolean {
    const batch = this.model.undo();
    if (!batch) return false;
    this.applyHistoryBatch(batch, "undo");
    return true;
  }

  /**
   * 重做最近一次被撤销的单元格变更批次
   * @returns 是否成功执行了重做
   */
  redo(): boolean {
    const batch = this.model.redo();
    if (!batch) return false;
    this.applyHistoryBatch(batch, "redo");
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
        void cellEl.offsetWidth;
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

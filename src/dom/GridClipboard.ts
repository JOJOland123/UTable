import {
  getValueByPath,
  inheritAutoRowKey,
  isNumber,
  setValueByPathImmutable,
} from "../core";
import type {
  CellRange,
  ClipboardConfig,
  ClipboardCopyMode,
  ClipboardCopyParams,
  ColumnModel,
  FieldChange,
  HistoryFieldChange,
  HistoryModel,
  HistoryPathAnchor,
  LayoutColumn,
  RowKey,
} from "../core";
import {
  extractTreePathAnchors,
  mapDisplayPathToSourcePath,
  type GridDataRenderItem,
  type GridRowPatchResult,
  type GridRowRekeyBatchEntry,
  type GridRowRekeyEntry,
  type GridTreeStructureBatchResult,
  type GridTreeStructurePatch,
  type SourceArrayKeyIndexCache,
} from "./GridDataStore";
import type { RowPool } from "./RowPool";
import { extractCellReadableText, isEditableElement, isUtilityColumn } from "./gridHelpers";

export interface GridClipboardOptions<Row> {
  rootEl: HTMLElement;
  bodyEl: HTMLElement;
  columnModel: ColumnModel<Row>;
  rowPool: RowPool<Row>;
  getSpanCellElement?: (rowKey: RowKey, colId: string) => HTMLElement | null;
  isMergedHiddenCell?: (
    renderIndex: number,
    col: LayoutColumn<Row>,
    displayColIndex: number,
  ) => boolean;
  historyModel: HistoryModel;
  getClipboardConfig: () => ClipboardConfig<Row>;
  getNormalizedRangeBounds: () => {
    minRow: number;
    maxRow: number;
    minCol: number;
    maxCol: number;
  } | null;
  toPublicCellRange: () => CellRange | null;
  getRenderCount: () => number;
  getRowKey: (row: Row, index: number) => RowKey;
  getSourceIndex: (rowKey: RowKey) => number | undefined;
  getDataAtRenderIndex: (
    renderIndex: number,
  ) => { row: Row; rowKey: RowKey; dataIndex: number } | null;
  getRowByKey: (rowKey: RowKey) => GridDataRenderItem<Row> | null;
  getRenderIndex: (rowKey: RowKey) => number | undefined;
  isDynamicHeight: () => boolean;
  invalidateRowHeight: (renderIndex: number, rowKey: RowKey) => void;
  recordOriginalField: (
    rowKey: RowKey,
    field: string,
    oldValue: unknown,
    baseRow?: Row,
    afterRow?: Row,
    precomputedAnchors?: ReadonlyArray<HistoryPathAnchor>,
  ) => void;
  applyRowFields: (
    rowKey: RowKey,
    currentRow: Row,
    entries: ReadonlyArray<readonly [string, unknown]>,
    deferRekey?: boolean,
    skipStructureValidation?: boolean,
  ) => GridRowPatchResult<Row>;
  isTreeActive?: () => boolean;
  getTreeChildrenField?: () => string;
  hasKeyCollision: (plannedRekeys: ReadonlyArray<GridRowRekeyEntry>) => boolean;
  validateBatchRowPatches?: (
    patches: ReadonlyArray<{
      prevKey: RowKey;
      nextKey: RowKey;
      baseRow: Row;
      nextRow: Row;
    }>,
  ) => boolean;
  applyTreeStructureBatch?: (
    patches: ReadonlyArray<GridTreeStructurePatch>,
    options?: { skipMissingOnAncestorReplace?: boolean; isHistoryReplay?: boolean },
  ) => GridTreeStructureBatchResult<Row> | null;
  commitRekeyBatch: (pairs: ReadonlyArray<GridRowRekeyBatchEntry<Row>>) => void;
  markRowUpdated: (rowKey: RowKey, row: Row) => void;
  revalidateRowIfNeeded: (row: Row, dataIndex: number, rowKey: RowKey) => void;
  onUndoRedoHistoryChange: () => void;
  onDataMutated: () => void;
  triggerFlashCells: (targets: ReadonlyArray<{ rowKey: RowKey; colId: string }>) => void;
  refreshStatusBar: () => void;
  emitCopy: (payload: { text: string; rows: number; cols: number; range: CellRange }) => void;
  emitPaste: (payload: { text: string; updatedRows: number; range: CellRange }) => void;
  emitRowChange: (payload: {
    row: Row;
    rowKey: RowKey;
    rowIndex: number;
    changes: FieldChange[];
    source: "paste";
  }) => void;
  isDestroyed: () => boolean;
}

/**
 * 表格 TSV 剪贴板控制器：
 * 承载选区复制（支持 auto/formatted/value/textContent 与闪烁提示）及多行多列粘贴回填。
 */
export class GridClipboard<Row> {
  private readonly opts: GridClipboardOptions<Row>;
  private copyFlashTimer: number | null = null;
  private activePasteTargets: Array<{ rowKey: RowKey; removed: boolean }> | null = null;
  private activePasteStartIndex = 0;
  private activePasteHistBatch: HistoryFieldChange[] | null = null;
  private activePasteAborted = false;

  constructor(options: GridClipboardOptions<Row>) {
    this.opts = options;
  }

  /**
   * 粘贴逐行写回期间标记被外部回调删除的目标行，防止后续写入误命中复用主键的新增替代行
   * @param keys 本次被移除的行主键列表
   */
  notifyRowsRemoved(keys: readonly RowKey[]): void {
    if (!this.activePasteTargets || keys.length === 0) return;
    const removedSet = keys.length === 1 ? null : new Set<RowKey>(keys);
    const singleKey = keys.length === 1 ? keys[0]! : undefined;
    for (let i = this.activePasteStartIndex; i < this.activePasteTargets.length; i++) {
      const target = this.activePasteTargets[i]!;
      if (target.removed) continue;
      if (removedSet ? removedSet.has(target.rowKey) : target.rowKey === singleKey) {
        target.removed = true;
      }
    }
  }

  /**
   * 粘贴逐行写回期间同步迁移尚未写入目标行的主键，防止后续写入跳过或误命中复用旧键的新行
   * @param prevKey 变更前的行主键
   * @param nextKey 变更后的行主键
   */
  notifyRowKeyChanged(prevKey: RowKey, nextKey: RowKey): void {
    if (!this.activePasteTargets || prevKey === nextKey) return;
    for (let i = this.activePasteStartIndex; i < this.activePasteTargets.length; i++) {
      const target = this.activePasteTargets[i]!;
      if (!target.removed && target.rowKey === prevKey) {
        target.rowKey = nextKey;
      }
    }
  }

  /**
   * 粘贴逐行写回期间按单次原子映射批量迁移尚未写入目标行的主键，避免互换或链式改键冲突
   * @param pairs 主键变更映射列表
   */
  notifyBatchRowKeysChanged(pairs: ReadonlyArray<{ prevKey: RowKey; nextKey: RowKey }>): void {
    if (!this.activePasteTargets || pairs.length === 0) return;
    const keyMap = new Map<RowKey, RowKey>();
    for (let i = 0; i < pairs.length; i++) {
      const { prevKey, nextKey } = pairs[i]!;
      if (prevKey !== nextKey) {
        keyMap.set(prevKey, nextKey);
      }
    }
    if (keyMap.size === 0) return;
    for (let i = this.activePasteStartIndex; i < this.activePasteTargets.length; i++) {
      const target = this.activePasteTargets[i]!;
      if (target.removed) continue;
      const nextKey = keyMap.get(target.rowKey);
      if (nextKey !== undefined) {
        target.rowKey = nextKey;
      }
    }
  }

  /**
   * 历史栈全量清空时断开当前粘贴持有的历史批次引用，后续行将开启全新历史批次
   */
  notifyHistoryCleared(): void {
    this.activePasteHistBatch = null;
  }

  /**
   * 数据源整体替换时立即中止进行中的粘贴循环并断开历史批次引用，防止旧数据目标写入新数据集
   */
  notifyDataReplaced(): void {
    this.activePasteAborted = true;
    this.activePasteHistBatch = null;
  }

  /** 将当前框选区域复制为 Excel 兼容 TSV 并写入系统剪贴板 */
  async copySelection(copyOptions?: {
    copyMode?: ClipboardCopyMode;
    includeHeaders?: boolean;
  }): Promise<string> {
    const bounds = this.opts.getNormalizedRangeBounds();
    if (!bounds) return "";

    const clipboardCfg = this.opts.getClipboardConfig();
    const displayCols = this.opts.columnModel.getDisplayColumns();
    const selectedCols: typeof displayCols[number][] = [];
    const selectedColIndices: number[] = [];
    for (let c = bounds.minCol; c <= bounds.maxCol; c++) {
      const col = displayCols[c];
      if (!col || isUtilityColumn(col)) continue;
      selectedCols.push(col);
      selectedColIndices.push(c);
    }

    const matrix: string[][] = [];
    const includeHeaders = copyOptions?.includeHeaders ?? clipboardCfg.includeHeaders ?? false;
    if (includeHeaders && selectedCols.length > 0) {
      matrix.push(
        selectedCols.map((col) => (col.def.title || col.colId).replace(/[\t\r\n]+/g, " ")),
      );
    }

    const isMultiCellRange = bounds.minRow !== bounds.maxRow || bounds.minCol !== bounds.maxCol;
    let dataRowCount = 0;
    for (let r = bounds.minRow; r <= bounds.maxRow; r++) {
      const item = this.opts.getDataAtRenderIndex(r);
      if (!item) continue;
      const { row, rowKey, dataIndex } = item;
      dataRowCount++;
      const cells: string[] = [];
      for (let c = 0; c < selectedCols.length; c++) {
        const col = selectedCols[c]!;
        if (
          isMultiCellRange &&
          this.opts.isMergedHiddenCell?.(r, col, selectedColIndices[c]!)
        ) {
          cells.push("");
          continue;
        }
        const rawVal = col.def.field ? getValueByPath(row, col.def.field) : undefined;
        const cellEl =
          this.opts.getSpanCellElement?.(rowKey, col.colId) ??
          this.opts.rowPool.getCellElement(rowKey, col.colId);
        const mode: ClipboardCopyMode =
          copyOptions?.copyMode ?? col.def.copyMode ?? clipboardCfg.copyMode ?? "auto";

        let baseText = "";
        if (mode === "value") {
          baseText = rawVal !== null && rawVal !== undefined ? String(rawVal) : "";
        } else if (mode === "formatted") {
          if (col.def.formatter) {
            baseText = col.def.formatter({ value: rawVal, row, rowIndex: dataIndex });
          } else if (rawVal !== null && rawVal !== undefined) {
            baseText = String(rawVal);
          }
        } else if (mode === "textContent") {
          if (cellEl) {
            baseText = extractCellReadableText(cellEl);
          } else if (col.def.formatter) {
            baseText = col.def.formatter({ value: rawVal, row, rowIndex: dataIndex });
          } else if (rawVal !== null && rawVal !== undefined) {
            baseText = String(rawVal);
          }
        } else {
          // "auto"：优先 formatter 或字段值，无字段自定义渲染列自动回退 DOM textContent
          if (col.def.formatter) {
            baseText = col.def.formatter({ value: rawVal, row, rowIndex: dataIndex });
          } else if (col.def.field && rawVal !== null && rawVal !== undefined) {
            baseText = String(rawVal);
          } else if (cellEl) {
            baseText = extractCellReadableText(cellEl);
          }
        }

        const defaultText = baseText.replace(/[\t\r\n]+/g, " ");
        const copyParams: ClipboardCopyParams<Row> = {
          row,
          rowIndex: dataIndex,
          column: col.def,
          colId: col.colId,
          value: rawVal,
          cellEl,
          defaultText,
        };

        let cellText = defaultText;
        if (col.def.copyValue) {
          cellText = col.def.copyValue(copyParams);
        } else if (clipboardCfg.copyCellValue) {
          cellText = clipboardCfg.copyCellValue(copyParams);
        }
        cells.push(cellText.replace(/[\t\r\n]+/g, " "));
      }
      matrix.push(cells);
    }

    const range = this.opts.toPublicCellRange();
    const tsv =
      clipboardCfg.processCopyData && range
        ? clipboardCfg.processCopyData(matrix, range)
        : matrix.map((line) => line.join("\t")).join("\n");

    if (tsv && navigator.clipboard?.writeText) {
      navigator.clipboard.writeText(tsv).catch(() => {});
    }

    if (range) {
      this.opts.emitCopy({
        text: tsv,
        rows: dataRowCount,
        cols: selectedCols.length,
        range,
      });
    }

    this.flashCopiedRange();
    return tsv;
  }

  /** 处理文档级 paste 事件并按矩形选区左上角起点回填字段 */
  handlePaste(event: ClipboardEvent): void {
    const clipboardCfg = this.opts.getClipboardConfig();
    if (
      this.opts.isDestroyed() ||
      clipboardCfg.enabled === false ||
      clipboardCfg.allowPaste === false
    ) {
      return;
    }

    const activeEl = document.activeElement;
    if (!activeEl || !this.opts.rootEl.contains(activeEl) || isEditableElement(activeEl)) return;
    const bounds = this.opts.getNormalizedRangeBounds();
    if (!bounds) return;

    const text = event.clipboardData?.getData("text/plain") ?? "";
    if (!text) return;

    event.preventDefault();
    const rawLines = text.replace(/\r\n/g, "\n").replace(/\n$/, "").split("\n");
    const matrix = rawLines.map((line) => line.split("\t"));
    const displayCols = this.opts.columnModel.getDisplayColumns();
    const entryCount = this.opts.getRenderCount();
    let updatedRows = 0;
    const histBatch: HistoryFieldChange[] = [];
    const flashTargets: Array<{ rowKey: RowKey; colId: string }> = [];

    // 先一次性快照整批目标行身份与计划变更，并在首次写入前校验最终主键与整树结构唯一性
    const isTree = this.opts.isTreeActive?.() ?? false;
    const childrenField = isTree ? (this.opts.getTreeChildrenField?.() ?? "children") : "";
    const plannedRows: Array<{
      rowKey: RowKey;
      plannedNextKey: RowKey;
      removed: boolean;
      row: Row;
      previewRow: Row;
      dataIndex: number;
      plannedCells: Array<{ colId: string; field: string; newValue: unknown }>;
      changes: FieldChange[];
      fieldUpdates: Array<[string, unknown]>;
    }> = [];
    const plannedRekeys: GridRowRekeyEntry[] = [];
    const pathLookupCache: SourceArrayKeyIndexCache = new WeakMap();
    let hasChildrenChange = false;
    let dataOffset = 0;
    for (
      let renderIdx = bounds.minRow;
      renderIdx < entryCount && dataOffset < matrix.length;
      renderIdx++
    ) {
      const item = this.opts.getDataAtRenderIndex(renderIdx);
      if (!item) continue;
      const lineCells = matrix[dataOffset++]!;
      const { rowKey, dataIndex } = item;
      const sourceEntry = this.opts.getRowByKey(rowKey);
      const row = sourceEntry ? sourceEntry.row : item.row;
      const plannedCells: Array<{ colId: string; field: string; newValue: unknown }> = [];
      const changes: FieldChange[] = [];
      const fieldUpdates: Array<[string, unknown]> = [];
      let previewRow = row;

      for (let dc = 0; dc < lineCells.length; dc++) {
        const targetColIdx = bounds.minCol + dc;
        if (targetColIdx >= displayCols.length) break;
        const col = displayCols[targetColIdx]!;
        const field = col.def.field;
        if (!field || isUtilityColumn(col)) continue;

        const sourceField = mapDisplayPathToSourcePath(
          item.row,
          row,
          field,
          this.opts.getRowKey,
          pathLookupCache,
        );
        if (sourceField === null) continue;

        const rawCellText = lineCells[dc] ?? "";
        const oldValue = getValueByPath(row, sourceField);
        let newValue: unknown;
        if (clipboardCfg.parseCellValue) {
          newValue = clipboardCfg.parseCellValue({
            text: rawCellText,
            row,
            rowIndex: dataIndex,
            colId: col.colId,
            oldValue,
          });
        } else if (isNumber(oldValue)) {
          const trimmed = rawCellText.trim();
          const num = Number(trimmed);
          newValue = trimmed !== "" && !Number.isNaN(num) ? num : rawCellText;
        } else {
          newValue = rawCellText;
        }

        plannedCells.push({ colId: col.colId, field: sourceField, newValue });
        if (oldValue !== newValue) {
          fieldUpdates.push([sourceField, newValue]);
          changes.push({ field: sourceField, oldValue, newValue, colId: col.colId });
          previewRow = setValueByPathImmutable(previewRow, sourceField, newValue);
        }
      }

      if (plannedCells.length > 0) {
        let plannedNextKey = rowKey;
        if (changes.length > 0) {
          inheritAutoRowKey(row, previewRow);
          const sourceIdx = this.opts.getSourceIndex(rowKey) ?? -1;
          plannedNextKey = this.opts.getRowKey(previewRow, sourceIdx);
          if (plannedNextKey !== rowKey) {
            plannedRekeys.push({ prevKey: rowKey, nextKey: plannedNextKey });
          }
          if (
            isTree &&
            (row as Record<string, unknown>)[childrenField] !==
              (previewRow as Record<string, unknown>)[childrenField]
          ) {
            hasChildrenChange = true;
          }
        }
        plannedRows.push({
          rowKey,
          plannedNextKey,
          removed: false,
          row,
          previewRow,
          dataIndex,
          plannedCells,
          changes,
          fieldUpdates,
        });
      }
    }

    const useTreeStructureBatch = Boolean(
      isTree && hasChildrenChange && this.opts.applyTreeStructureBatch,
    );
    if (!useTreeStructureBatch && plannedRekeys.length > 0 && this.opts.hasKeyCollision(plannedRekeys)) {
      return;
    }

    const useBatchMode = plannedRekeys.length > 0 || hasChildrenChange;
    let batchPreValidated = false;
    if (!useTreeStructureBatch && useBatchMode && this.opts.validateBatchRowPatches) {
      const batchPatches: Array<{
        prevKey: RowKey;
        nextKey: RowKey;
        baseRow: Row;
        nextRow: Row;
      }> = [];
      for (let i = 0; i < plannedRows.length; i++) {
        const plan = plannedRows[i]!;
        if (plan.changes.length === 0) continue;
        batchPatches.push({
          prevKey: plan.rowKey,
          nextKey: plan.plannedNextKey,
          baseRow: plan.row,
          nextRow: plan.previewRow,
        });
      }
      if (batchPatches.length > 0) {
        if (!this.opts.validateBatchRowPatches(batchPatches)) {
          return;
        }
        batchPreValidated = true;
      }
    }

    const isDynamicHeight = this.opts.isDynamicHeight();
    let aborted = false;

    if (!useBatchMode) {
      // 无主键与树结构变更：逐行写入并实时追加到同一历史批次，使回调中的删除/改键/清史/换源立刻同步
      this.activePasteTargets = plannedRows;
      this.activePasteStartIndex = 0;
      this.activePasteHistBatch = [];
      this.activePasteAborted = false;
      try {
        for (let i = 0; i < plannedRows.length; i++) {
          if (this.activePasteAborted) break;
          this.activePasteStartIndex = i;
          const plan = plannedRows[i]!;
          if (plan.removed) continue;
          const latestItem = this.opts.getRowByKey(plan.rowKey);
          if (!latestItem) continue;
          const latestRow = latestItem.row;
          const latestDataIndex = latestItem.dataIndex;
          let rowChanges: FieldChange[];
          let rowFieldUpdates: Array<[string, unknown]>;
          if (latestRow === plan.row) {
            if (plan.changes.length === 0) continue;
            rowChanges = plan.changes;
            rowFieldUpdates = plan.fieldUpdates;
          } else {
            rowChanges = [];
            rowFieldUpdates = [];
            for (let j = 0; j < plan.plannedCells.length; j++) {
              const cell = plan.plannedCells[j]!;
              const currentOldValue = getValueByPath(latestRow, cell.field);
              if (currentOldValue !== cell.newValue) {
                rowFieldUpdates.push([cell.field, cell.newValue]);
                rowChanges.push({
                  field: cell.field,
                  oldValue: currentOldValue,
                  newValue: cell.newValue,
                  colId: cell.colId,
                });
              }
            }
            if (rowChanges.length === 0) continue;
          }
          const patched = this.opts.applyRowFields(
            plan.rowKey,
            latestRow,
            rowFieldUpdates,
            false,
          );
          if (this.activePasteAborted || patched.aborted) break;
          if (patched.rejected) continue;
          const { row: nextRow, rowKey: effectiveRowKey } = patched;
          plan.rowKey = effectiveRowKey;
          const rowAnchors: Array<HistoryPathAnchor[] | undefined> = [];
          for (let j = 0; j < rowChanges.length; j++) {
            const ch = rowChanges[j]!;
            const pathAnchors = isTree
              ? extractTreePathAnchors(
                  latestRow,
                  nextRow,
                  ch.field,
                  childrenField,
                  this.opts.getRowKey,
                )
              : undefined;
            if (isTree) rowAnchors.push(pathAnchors);
            this.opts.recordOriginalField(
              effectiveRowKey,
              ch.field,
              ch.oldValue,
              latestRow,
              nextRow,
              pathAnchors,
            );
          }
          this.opts.markRowUpdated(effectiveRowKey, nextRow);
          if (isDynamicHeight) {
            const currentRenderIdx = this.opts.getRenderIndex(effectiveRowKey);
            if (currentRenderIdx !== undefined) {
              this.opts.invalidateRowHeight(currentRenderIdx, effectiveRowKey);
            }
          }
          this.opts.rowPool.markRowDirty(effectiveRowKey);
          const rowHistEntries: HistoryFieldChange[] = [];
          for (let j = 0; j < rowChanges.length; j++) {
            const ch = rowChanges[j]!;
            const colId = ch.colId ?? "";
            rowHistEntries.push({
              rowKey: effectiveRowKey,
              colId,
              field: ch.field,
              oldValue: ch.oldValue,
              newValue: ch.newValue,
              pathAnchors: isTree ? rowAnchors[j] : undefined,
            });
            flashTargets.push({ rowKey: effectiveRowKey, colId });
          }
          if (!this.activePasteHistBatch) {
            this.activePasteHistBatch = [];
          }
          this.opts.historyModel.appendToBatch(this.activePasteHistBatch, rowHistEntries);
          updatedRows++;
          this.opts.emitRowChange({
            row: nextRow,
            rowKey: effectiveRowKey,
            rowIndex: latestDataIndex,
            changes: rowChanges,
            source: "paste",
          });
          if (this.activePasteAborted) break;
          if (!plan.removed) {
            const postEmitItem = this.opts.getRowByKey(plan.rowKey);
            if (postEmitItem) {
              this.opts.revalidateRowIfNeeded(
                postEmitItem.row,
                postEmitItem.dataIndex,
                plan.rowKey,
              );
            }
          }
        }
        aborted = this.activePasteAborted;
      } finally {
        this.activePasteTargets = null;
        this.activePasteStartIndex = 0;
        this.activePasteHistBatch = null;
        this.activePasteAborted = false;
      }

      if (!aborted && updatedRows > 0) {
        this.opts.onUndoRedoHistoryChange();
        this.opts.onDataMutated();
        this.opts.triggerFlashCells(flashTargets);
        this.opts.refreshStatusBar();
      }
    } else {
      // 含主键或树结构变更：先全量延迟写回，再一次性原子迁键并重建索引，最后记录历史并跟踪目标派发事件
      const rekeyBatchEntries: GridRowRekeyBatchEntry<Row>[] = [];
      const pendingRowChanges: Array<{
        rowKey: RowKey;
        removed: boolean;
        row: Row;
        dataIndex: number;
        changes: FieldChange[];
      }> = [];

      this.activePasteTargets = null;
      this.activePasteStartIndex = 0;
      this.activePasteAborted = false;
      try {
        if (useTreeStructureBatch) {
          const activePlans = plannedRows.filter((p) => p.changes.length > 0);
          if (activePlans.length > 0) {
            const batchResult = this.opts.applyTreeStructureBatch!(
              activePlans.map((p) => ({
                prevKey: p.rowKey,
                fieldUpdates: p.fieldUpdates,
              })),
            );
            if (this.activePasteAborted || batchResult?.aborted) {
              aborted = true;
            } else {
              if (!batchResult) return;
              for (let i = 0; i < batchResult.results.length; i++) {
                const res = batchResult.results[i]!;
                if (!res.applied) continue;
                const plan = activePlans[res.index]!;
                const effectiveRowKey = res.nextKey;
                for (let j = 0; j < plan.changes.length; j++) {
                  const ch = plan.changes[j]!;
                  const pathAnchors = extractTreePathAnchors(
                    plan.row,
                    res.row,
                    ch.field,
                    childrenField,
                    this.opts.getRowKey,
                  );
                  this.opts.recordOriginalField(
                    effectiveRowKey,
                    ch.field,
                    ch.oldValue,
                    plan.row,
                    res.row,
                    pathAnchors,
                  );
                  const colId = ch.colId ?? "";
                  histBatch.push({
                    rowKey: effectiveRowKey,
                    colId,
                    field: ch.field,
                    oldValue: ch.oldValue,
                    newValue: ch.newValue,
                    pathAnchors,
                  });
                  flashTargets.push({ rowKey: effectiveRowKey, colId });
                }
                pendingRowChanges.push({
                  rowKey: effectiveRowKey,
                  removed: false,
                  row: res.row,
                  dataIndex: plan.dataIndex,
                  changes: plan.changes,
                });
              }
            }
          }
        } else {
          for (let i = 0; i < plannedRows.length; i++) {
            if (this.activePasteAborted) break;
            const plan = plannedRows[i]!;
            if (plan.changes.length === 0) continue;
            const patched = this.opts.applyRowFields(
              plan.rowKey,
              plan.row,
              plan.fieldUpdates,
              true,
              batchPreValidated,
            );
            if (this.activePasteAborted || patched.aborted) break;
            if (patched.rejected) continue;
            const { row: nextRow, rowKey: effectiveRowKey } = patched;
            const rowAnchors: Array<HistoryPathAnchor[] | undefined> = [];
            for (let j = 0; j < plan.changes.length; j++) {
              const ch = plan.changes[j]!;
              const pathAnchors = isTree
                ? extractTreePathAnchors(
                    plan.row,
                    nextRow,
                    ch.field,
                    childrenField,
                    this.opts.getRowKey,
                  )
                : undefined;
              if (isTree) rowAnchors.push(pathAnchors);
              this.opts.recordOriginalField(
                plan.rowKey,
                ch.field,
                ch.oldValue,
                plan.row,
                undefined,
                pathAnchors,
              );
            }
            if (effectiveRowKey !== plan.rowKey) {
              rekeyBatchEntries.push({
                prevKey: plan.rowKey,
                nextKey: effectiveRowKey,
                nextRow,
              });
            }
            for (let j = 0; j < plan.changes.length; j++) {
              const ch = plan.changes[j]!;
              const colId = ch.colId ?? "";
              histBatch.push({
                rowKey: effectiveRowKey,
                colId,
                field: ch.field,
                oldValue: ch.oldValue,
                newValue: ch.newValue,
                pathAnchors: isTree ? rowAnchors[j] : undefined,
              });
              flashTargets.push({ rowKey: effectiveRowKey, colId });
            }
            pendingRowChanges.push({
              rowKey: effectiveRowKey,
              removed: false,
              row: nextRow,
              dataIndex: plan.dataIndex,
              changes: plan.changes,
            });
          }
          if (this.activePasteAborted) {
            aborted = true;
          }
        }

        updatedRows = pendingRowChanges.length;

        if (!aborted && updatedRows > 0) {
          if (rekeyBatchEntries.length > 0) {
            this.opts.commitRekeyBatch(rekeyBatchEntries);
            if (this.activePasteAborted) {
              aborted = true;
            }
          }
        }

        if (!aborted && updatedRows > 0) {
          for (let i = 0; i < pendingRowChanges.length; i++) {
            const item = pendingRowChanges[i]!;
            const latestItem = this.opts.getRowByKey(item.rowKey);
            if (latestItem) {
              item.row = latestItem.row;
              item.dataIndex = latestItem.dataIndex;
            }
            this.opts.markRowUpdated(item.rowKey, item.row);
            if (isDynamicHeight) {
              const currentRenderIdx = this.opts.getRenderIndex(item.rowKey);
              if (currentRenderIdx !== undefined) {
                this.opts.invalidateRowHeight(currentRenderIdx, item.rowKey);
              }
            }
            this.opts.rowPool.markRowDirty(item.rowKey);
          }
          this.opts.historyModel.record(histBatch);
          this.activePasteTargets = pendingRowChanges;
          this.activePasteStartIndex = 0;
          this.opts.onUndoRedoHistoryChange();
          for (let i = 0; i < pendingRowChanges.length; i++) {
            if (this.activePasteAborted) break;
            this.activePasteStartIndex = i;
            const item = pendingRowChanges[i]!;
            if (item.removed) continue;
            const latestBeforeEmit = this.opts.getRowByKey(item.rowKey);
            if (!latestBeforeEmit) continue;
            this.opts.emitRowChange({
              row: latestBeforeEmit.row,
              rowKey: item.rowKey,
              rowIndex: latestBeforeEmit.dataIndex,
              changes: item.changes,
              source: "paste",
            });
            if (this.activePasteAborted) break;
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
          aborted = this.activePasteAborted;
        }
      } finally {
        this.activePasteTargets = null;
        this.activePasteStartIndex = 0;
        this.activePasteAborted = false;
      }

      if (!aborted && updatedRows > 0) {
        this.opts.onDataMutated();
        this.opts.triggerFlashCells(flashTargets);
        this.opts.refreshStatusBar();
      }
    }

    if (!aborted) {
      const range = this.opts.toPublicCellRange();
      if (range) {
        this.opts.emitPaste({ text, updatedRows, range });
      }
    }
  }

  private flashCopiedRange(): void {
    if (this.copyFlashTimer !== null) {
      window.clearTimeout(this.copyFlashTimer);
    }
    const flashed = this.opts.bodyEl.querySelectorAll<HTMLElement>(".ut-cell.is-in-range");
    for (let i = 0; i < flashed.length; i++) {
      flashed[i]!.classList.add("is-copied-flash");
    }
    this.copyFlashTimer = window.setTimeout(() => {
      this.copyFlashTimer = null;
      if (this.opts.isDestroyed()) return;
      const cur = this.opts.bodyEl.querySelectorAll<HTMLElement>(".ut-cell.is-copied-flash");
      for (let i = 0; i < cur.length; i++) cur[i]!.classList.remove("is-copied-flash");
    }, 260);
  }

  /** 清理未完成的高亮定时器 */
  destroy(): void {
    if (this.copyFlashTimer !== null) {
      window.clearTimeout(this.copyFlashTimer);
      this.copyFlashTimer = null;
    }
  }
}

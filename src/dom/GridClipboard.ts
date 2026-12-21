import { getValueByPath, isNumber } from "../core";
import type {
  CellRange,
  ClipboardConfig,
  ClipboardCopyMode,
  ClipboardCopyParams,
  ColumnModel,
  FieldChange,
  HistoryFieldChange,
  HistoryModel,
  LayoutColumn,
  RowKey,
} from "../core";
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
  getDataAtRenderIndex: (
    renderIndex: number,
  ) => { row: Row; rowKey: RowKey; dataIndex: number } | null;
  isDynamicHeight: () => boolean;
  invalidateRowHeight: (renderIndex: number, rowKey: RowKey) => void;
  recordOriginalField: (rowKey: RowKey, field: string, oldValue: unknown) => void;
  applyRowFields: (
    rowKey: RowKey,
    currentRow: Row,
    entries: ReadonlyArray<readonly [string, unknown]>,
  ) => Row;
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

  constructor(options: GridClipboardOptions<Row>) {
    this.opts = options;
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
      void navigator.clipboard.writeText(tsv).catch(() => {});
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

    let dataOffset = 0;
    for (
      let renderIdx = bounds.minRow;
      renderIdx < entryCount && dataOffset < matrix.length;
      renderIdx++
    ) {
      const item = this.opts.getDataAtRenderIndex(renderIdx);
      if (!item) continue;
      const { row, rowKey, dataIndex } = item;
      const lineCells = matrix[dataOffset++]!;
      const changes: FieldChange[] = [];
      const fieldUpdates: Array<[string, unknown]> = [];

      for (let dc = 0; dc < lineCells.length; dc++) {
        const targetColIdx = bounds.minCol + dc;
        if (targetColIdx >= displayCols.length) break;
        const col = displayCols[targetColIdx]!;
        const field = col.def.field;
        if (!field || isUtilityColumn(col)) continue;

        const rawCellText = lineCells[dc] ?? "";
        const oldValue = getValueByPath(row, field);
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

        if (oldValue !== newValue) {
          this.opts.recordOriginalField(rowKey, field, oldValue);
          fieldUpdates.push([field, newValue]);
          changes.push({ field, oldValue, newValue, colId: col.colId });
          histBatch.push({ rowKey, colId: col.colId, field, oldValue, newValue });
          flashTargets.push({ rowKey, colId: col.colId });
        }
      }

      if (changes.length > 0) {
        const nextRow = this.opts.applyRowFields(rowKey, row, fieldUpdates);
        this.opts.markRowUpdated(rowKey, nextRow);
        if (this.opts.isDynamicHeight()) {
          this.opts.invalidateRowHeight(renderIdx, rowKey);
        }
        this.opts.rowPool.markRowDirty(rowKey);
        updatedRows++;
        this.opts.emitRowChange({
          row: nextRow,
          rowKey,
          rowIndex: dataIndex,
          changes,
          source: "paste",
        });
        this.opts.revalidateRowIfNeeded(nextRow, dataIndex, rowKey);
      }
    }

    if (updatedRows > 0) {
      this.opts.historyModel.record(histBatch);
      this.opts.onUndoRedoHistoryChange();
      this.opts.onDataMutated();
      this.opts.triggerFlashCells(flashTargets);
      this.opts.refreshStatusBar();
    }

    const range = this.opts.toPublicCellRange();
    if (range) {
      this.opts.emitPaste({ text, updatedRows, range });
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

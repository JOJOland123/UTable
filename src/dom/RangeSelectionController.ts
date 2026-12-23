import { clamp, type CellRange, type LayoutColumn, type RowKey } from "../core";
import type { CellRangeFlags } from "./CellPool";
import { isInteractiveElement, isUtilityColumn } from "./gridHelpers";

export interface RangePoint {
  rowIndex: number;
  colIndex: number;
  rowKey: RowKey;
}

export interface NormalizedRangeBounds {
  minRow: number;
  maxRow: number;
  minCol: number;
  maxCol: number;
  startColId: string;
  endColId: string;
}

export interface RangeSelectionControllerOptions<Row> {
  rootEl: HTMLElement;
  bodyEl: HTMLElement;
  enabled: boolean;
  isRowResizable: () => boolean;
  getRenderCount: () => number;
  getDisplayColumns: () => readonly LayoutColumn<Row>[];
  getColumn: (colId: string) => LayoutColumn<Row> | undefined;
  getColIndex: (colId: string) => number | undefined;
  getColIndexAtViewportX: (localX: number, scrollLeft: number, vpWidth: number) => number;
  getDataAtRenderIndex: (
    renderIndex: number,
  ) => { row: Row; rowKey: RowKey; dataIndex: number } | null;
  getRenderIndexByKey: (rowKey: RowKey) => number | undefined;
  getRenderIndexFromTarget: (target: Element) => number | null;
  getRowIndexAtOffset: (offset: number) => number;
  getScrollState: () => {
    scrollTop: number;
    maxScrollTop: number;
    scrollLeft: number;
    viewportWidth: number;
    totalWidth: number;
  };
  scrollByDrag: (deltaX: number, deltaY: number) => void;
  onRangeChange: (range: CellRange | null) => void;
  onHideTooltip: () => void;
  onRenderSync: () => void;
  onRefreshStatusBar: () => void;
  isDestroyed: () => boolean;
}

/**
 * Excel 风格单元格框选与拖拽自动滚动控制器：
 * 管理框选锚点/终点状态、跨三区（含合并单元格）坐标命中、帧合并拖拽及边缘自动滚屏。
 */
export class RangeSelectionController<Row> {
  private readonly opts: RangeSelectionControllerOptions<Row>;
  private anchor: RangePoint | null = null;
  private end: RangePoint | null = null;
  private dragging = false;
  private version = 1;
  private autoScrollRaf: number | null = null;
  private moveFrame: number | null = null;
  private moveTarget: EventTarget | null = null;
  private lastPointer: { x: number; y: number } | null = null;
  private lastDownTime = -Infinity;
  private lastDownX = 0;
  private lastDownY = 0;
  private lastDownPos: RangePoint | null = null;

  constructor(options: RangeSelectionControllerOptions<Row>) {
    this.opts = options;
    this.opts.bodyEl.addEventListener("pointerdown", this.handleBodyPointerDown);
    window.addEventListener("pointermove", this.handleWindowPointerMove);
    window.addEventListener("pointerup", this.handleWindowPointerUp);
    window.addEventListener("pointercancel", this.handleWindowPointerUp);
  }

  getVersion(): number {
    return this.version;
  }

  getAnchor(): RangePoint | null {
    return this.anchor;
  }

  getEnd(): RangePoint | null {
    return this.end;
  }

  isDragging(): boolean {
    return this.dragging;
  }

  getNormalizedBounds(): NormalizedRangeBounds | null {
    const entryCount = this.opts.getRenderCount();
    if (!this.anchor || !this.end || entryCount === 0) return null;
    const displayCols = this.opts.getDisplayColumns();
    if (displayCols.length === 0) return null;
    const maxR = entryCount - 1;
    const maxC = displayCols.length - 1;
    const minRow = clamp(Math.min(this.anchor.rowIndex, this.end.rowIndex), 0, maxR);
    const maxRow = clamp(Math.max(this.anchor.rowIndex, this.end.rowIndex), 0, maxR);
    const minCol = clamp(Math.min(this.anchor.colIndex, this.end.colIndex), 0, maxC);
    const maxCol = clamp(Math.max(this.anchor.colIndex, this.end.colIndex), 0, maxC);
    return {
      minRow,
      maxRow,
      minCol,
      maxCol,
      startColId: displayCols[minCol]!.colId,
      endColId: displayCols[maxCol]!.colId,
    };
  }

  toPublicRange(): CellRange | null {
    const bounds = this.getNormalizedBounds();
    if (!bounds) return null;
    return {
      startRow: bounds.minRow,
      endRow: bounds.maxRow,
      startColId: bounds.startColId,
      endColId: bounds.endColId,
    };
  }

  getCellFlags(rowIndex: number, colId: string): CellRangeFlags | null {
    if (!this.anchor || !this.end) return null;
    const bounds = this.getNormalizedBounds();
    if (!bounds) return null;
    const colIdx = this.opts.getColIndex(colId);
    if (colIdx === undefined) return null;
    if (
      rowIndex < bounds.minRow ||
      rowIndex > bounds.maxRow ||
      colIdx < bounds.minCol ||
      colIdx > bounds.maxCol
    ) {
      return null;
    }
    return {
      inRange: true,
      isFocus: rowIndex === this.anchor.rowIndex && colIdx === this.anchor.colIndex,
      top: rowIndex === bounds.minRow,
      right: colIdx === bounds.maxCol,
      bottom: rowIndex === bounds.maxRow,
      left: colIdx === bounds.minCol,
    };
  }

  getSpanFlags(
    rowStart: number,
    rowEnd: number,
    colStart: number,
    colEnd: number,
  ): CellRangeFlags | null {
    if (!this.anchor || !this.end) return null;
    const bounds = this.getNormalizedBounds();
    if (!bounds) return null;
    if (
      rowEnd < bounds.minRow ||
      rowStart > bounds.maxRow ||
      colEnd < bounds.minCol ||
      colStart > bounds.maxCol
    ) {
      return null;
    }
    return {
      inRange: true,
      isFocus:
        this.anchor.rowIndex >= rowStart &&
        this.anchor.rowIndex <= rowEnd &&
        this.anchor.colIndex >= colStart &&
        this.anchor.colIndex <= colEnd,
      top: rowStart <= bounds.minRow,
      right: colEnd >= bounds.maxCol,
      bottom: rowEnd >= bounds.maxRow,
      left: colStart <= bounds.minCol,
    };
  }

  reconcileAfterRowsChange(): void {
    if (!this.anchor || !this.end) return;
    const nextAnchorRow = this.opts.getRenderIndexByKey(this.anchor.rowKey);
    const nextEndRow = this.opts.getRenderIndexByKey(this.end.rowKey);
    if (nextAnchorRow === undefined || nextEndRow === undefined) {
      this.anchor = null;
      this.end = null;
      this.version += 1;
      this.opts.onRangeChange(null);
      return;
    }
    if (nextAnchorRow !== this.anchor.rowIndex || nextEndRow !== this.end.rowIndex) {
      this.anchor = { ...this.anchor, rowIndex: nextAnchorRow };
      this.end = { ...this.end, rowIndex: nextEndRow };
      this.version += 1;
      this.opts.onRangeChange(this.toPublicRange());
    }
  }

  updateSelection(nextAnchor: RangePoint | null, nextEnd: RangePoint | null): void {
    this.anchor = nextAnchor;
    this.end = nextEnd;
    this.version += 1;
    this.opts.onRenderSync();
    this.opts.onRangeChange(this.toPublicRange());
    this.opts.onRefreshStatusBar();
  }

  setSelectedRange(range: CellRange | null): void {
    const entryCount = this.opts.getRenderCount();
    if (!range || entryCount === 0) {
      this.updateSelection(null, null);
      return;
    }
    const startRowIdx = clamp(range.startRow, 0, entryCount - 1);
    const endRowIdx = clamp(range.endRow, 0, entryCount - 1);
    const startCol = this.opts.getColIndex(range.startColId) ?? 0;
    const endCol = this.opts.getColIndex(range.endColId) ?? startCol;
    const startItem = this.opts.getDataAtRenderIndex(startRowIdx);
    const endItem = this.opts.getDataAtRenderIndex(endRowIdx);
    if (!startItem || !endItem) {
      this.updateSelection(null, null);
      return;
    }
    this.updateSelection(
      { rowIndex: startRowIdx, colIndex: startCol, rowKey: startItem.rowKey },
      { rowIndex: endRowIdx, colIndex: endCol, rowKey: endItem.rowKey },
    );
  }

  private getCellPosFromEvent(target: EventTarget | null): RangePoint | null {
    if (!(target instanceof Element)) return null;
    const cellEl = target.closest<HTMLElement>(".ut-cell[data-col-id]");
    if (!cellEl) return null;
    const colId = cellEl.dataset.colId;
    const rowIndex = this.opts.getRenderIndexFromTarget(cellEl);
    if (!colId || rowIndex === null) return null;
    const col = this.opts.getColumn(colId);
    if (isUtilityColumn(col)) return null;
    const colIndex = this.opts.getColIndex(colId);
    if (colIndex === undefined) return null;
    const item = this.opts.getDataAtRenderIndex(rowIndex);
    if (!item) return null;
    return { rowIndex, colIndex, rowKey: item.rowKey };
  }

  private getCellPosFromPoint(clientX: number, clientY: number): RangePoint | null {
    const bodyRect = this.opts.bodyEl.getBoundingClientRect();
    const entryCount = this.opts.getRenderCount();
    if (bodyRect.width <= 0 || bodyRect.height <= 0 || entryCount === 0) return null;
    const scrollState = this.opts.getScrollState();
    const localX = clamp(clientX - bodyRect.left, 0, Math.max(0, bodyRect.width - 1));
    const localY = clamp(clientY - bodyRect.top, 0, Math.max(0, bodyRect.height - 1));
    let rowIndex = this.opts.getRowIndexAtOffset(scrollState.scrollTop + localY);
    if (rowIndex < 0 || rowIndex >= entryCount) return null;
    let item = this.opts.getDataAtRenderIndex(rowIndex);
    if (!item) {
      // 落入非数据通栏/展开行时就近回溯最近的数据行，保障跨展开行拖拽丝滑
      for (let d = 1; d <= 3; d++) {
        const up = this.opts.getDataAtRenderIndex(rowIndex - d);
        if (up) {
          rowIndex -= d;
          item = up;
          break;
        }
        const down = this.opts.getDataAtRenderIndex(rowIndex + d);
        if (down) {
          rowIndex += d;
          item = down;
          break;
        }
      }
    }
    if (!item) return null;

    const displayCols = this.opts.getDisplayColumns();
    let colIndex = this.opts.getColIndexAtViewportX(
      localX,
      scrollState.scrollLeft,
      scrollState.viewportWidth || bodyRect.width,
    );
    if (colIndex < 0) return null;
    while (colIndex < displayCols.length - 1 && isUtilityColumn(displayCols[colIndex])) {
      colIndex++;
    }
    const col = displayCols[colIndex];
    if (isUtilityColumn(col)) return null;
    return { rowIndex, colIndex, rowKey: item.rowKey };
  }

  private computeAutoScrollDelta(pointer: { x: number; y: number }): {
    deltaX: number;
    deltaY: number;
  } {
    const bodyRect = this.opts.bodyEl.getBoundingClientRect();
    const edge = 28;
    const { scrollTop, maxScrollTop, scrollLeft, viewportWidth, totalWidth } =
      this.opts.getScrollState();
    let deltaY = 0;
    let deltaX = 0;

    if (pointer.y < bodyRect.top + edge && scrollTop > 0) {
      deltaY = -clamp(Math.ceil((bodyRect.top + edge - pointer.y) / 4), 4, 24);
    } else if (pointer.y > bodyRect.bottom - edge && scrollTop < maxScrollTop) {
      deltaY = clamp(Math.ceil((pointer.y - (bodyRect.bottom - edge)) / 4), 4, 24);
    }

    const maxLeft = Math.max(0, totalWidth - (viewportWidth || bodyRect.width));
    if (pointer.x < bodyRect.left + edge && scrollLeft > 0) {
      deltaX = -clamp(Math.ceil((bodyRect.left + edge - pointer.x) / 4), 4, 24);
    } else if (pointer.x > bodyRect.right - edge && scrollLeft < maxLeft) {
      deltaX = clamp(Math.ceil((pointer.x - (bodyRect.right - edge)) / 4), 4, 24);
    }

    return { deltaX, deltaY };
  }

  private stopAutoScroll(): void {
    if (this.autoScrollRaf !== null) {
      cancelAnimationFrame(this.autoScrollRaf);
      this.autoScrollRaf = null;
    }
  }

  private ensureAutoScrollLoop(): void {
    if (this.autoScrollRaf !== null || !this.dragging || this.opts.isDestroyed()) return;
    const step = (): void => {
      this.autoScrollRaf = null;
      if (this.opts.isDestroyed() || !this.dragging || !this.anchor || !this.lastPointer) return;
      const { deltaX, deltaY } = this.computeAutoScrollDelta(this.lastPointer);
      if (deltaX === 0 && deltaY === 0) return;

      this.opts.scrollByDrag(deltaX, deltaY);

      const pos = this.getCellPosFromPoint(this.lastPointer.x, this.lastPointer.y);
      if (
        pos &&
        (!this.end || this.end.rowIndex !== pos.rowIndex || this.end.colIndex !== pos.colIndex)
      ) {
        this.updateSelection(this.anchor, pos);
      } else {
        this.opts.onRenderSync();
      }
      this.autoScrollRaf = requestAnimationFrame(step);
    };
    this.autoScrollRaf = requestAnimationFrame(step);
  }

  private isColRangeEnabled(colIndex: number): boolean {
    const col = this.opts.getDisplayColumns()[colIndex];
    if (!col) return false;
    return col.def.rangeSelection ?? this.opts.enabled;
  }

  private readonly handleBodyPointerDown = (event: PointerEvent): void => {
    if (event.button !== 0 || event.detail >= 2) return;
    const target = event.target as Element | null;
    if (!target || isInteractiveElement(target as HTMLElement)) return;
    if (this.opts.isRowResizable()) {
      const hitRow = (target as HTMLElement).closest<HTMLElement>(".ut-row");
      if (hitRow && hitRow.getBoundingClientRect().bottom - event.clientY <= 5) {
        return;
      }
    }
    const pos = this.getCellPosFromEvent(target);
    if (!pos || !this.isColRangeEnabled(pos.colIndex)) return;
    const now = performance.now();
    const sameCell =
      this.lastDownPos !== null &&
      this.lastDownPos.rowIndex === pos.rowIndex &&
      this.lastDownPos.colIndex === pos.colIndex;
    const isMultiClick =
      sameCell &&
      now - this.lastDownTime <= 400 &&
      Math.abs(event.clientX - this.lastDownX) <= 6 &&
      Math.abs(event.clientY - this.lastDownY) <= 6;
    this.lastDownTime = now;
    this.lastDownX = event.clientX;
    this.lastDownY = event.clientY;
    this.lastDownPos = pos;
    if (isMultiClick) return;
    event.preventDefault();
    window.getSelection()?.removeAllRanges();
    this.opts.rootEl.focus({ preventScroll: true });
    if (event.shiftKey && this.anchor) {
      this.updateSelection(this.anchor, pos);
    } else {
      this.dragging = true;
      this.lastPointer = { x: event.clientX, y: event.clientY };
      this.opts.rootEl.classList.add("is-range-dragging");
      this.updateSelection(pos, pos);
    }
  };

  private readonly processMove = (): void => {
    this.moveFrame = null;
    if (!this.dragging || !this.anchor || !this.lastPointer) return;
    const pos =
      this.getCellPosFromEvent(this.moveTarget) ??
      this.getCellPosFromPoint(this.lastPointer.x, this.lastPointer.y);
    if (
      pos &&
      (!this.end || this.end.rowIndex !== pos.rowIndex || this.end.colIndex !== pos.colIndex)
    ) {
      if (pos.rowIndex !== this.anchor.rowIndex || pos.colIndex !== this.anchor.colIndex) {
        this.opts.onHideTooltip();
      }
      this.updateSelection(this.anchor, pos);
    }
    const { deltaX, deltaY } = this.computeAutoScrollDelta(this.lastPointer);
    if (deltaX !== 0 || deltaY !== 0) {
      this.ensureAutoScrollLoop();
    } else {
      this.stopAutoScroll();
    }
  };

  private readonly handleWindowPointerMove = (event: PointerEvent): void => {
    if (!this.dragging || !this.anchor) return;
    this.lastPointer = { x: event.clientX, y: event.clientY };
    this.moveTarget = event.target;
    if (this.moveFrame === null) {
      this.moveFrame = requestAnimationFrame(this.processMove);
    }
  };

  private readonly handleWindowPointerUp = (): void => {
    if (!this.dragging && this.autoScrollRaf === null) return;
    if (this.moveFrame !== null) {
      cancelAnimationFrame(this.moveFrame);
      this.processMove();
    }
    this.dragging = false;
    this.lastPointer = null;
    this.moveTarget = null;
    this.stopAutoScroll();
    this.opts.rootEl.classList.remove("is-range-dragging");
  };

  destroy(): void {
    this.stopAutoScroll();
    if (this.moveFrame !== null) {
      cancelAnimationFrame(this.moveFrame);
      this.moveFrame = null;
    }
    this.dragging = false;
    this.lastPointer = null;
    this.moveTarget = null;
    this.opts.rootEl.classList.remove("is-range-dragging");
    this.opts.bodyEl.removeEventListener("pointerdown", this.handleBodyPointerDown);
    window.removeEventListener("pointermove", this.handleWindowPointerMove);
    window.removeEventListener("pointerup", this.handleWindowPointerUp);
    window.removeEventListener("pointercancel", this.handleWindowPointerUp);
  }
}

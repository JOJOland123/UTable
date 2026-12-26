import { clamp, type LayoutColumn, type RowKey } from "../core";
import { isEditableElement, isUtilityColumn } from "./gridHelpers";
import type { RangePoint } from "./RangeSelectionController";

export interface KeyboardControllerOptions<Row> {
  rootEl: HTMLElement;
  searchEnabled: boolean;
  undoRedoEnabled: boolean;
  rangeEnabled: boolean;
  isSearchOpen: () => boolean;
  isMaximized: () => boolean;
  isClipboardEnabled: () => boolean;
  getRangeAnchor: () => RangePoint | null;
  getRangeEnd: () => RangePoint | null;
  getDisplayColumns: () => readonly LayoutColumn<Row>[];
  getRenderCount: () => number;
  getDataAtRenderIndex: (
    renderIndex: number,
  ) => { row: Row; rowKey: RowKey; dataIndex: number } | null;
  updateRangeSelection: (anchor: RangePoint, end: RangePoint) => void;
  ensureCellVisible: (rowIndex: number) => void;
  getPageScrollDelta: () => { currentTop: number; maxTop: number; pageStep: number };
  scrollToTop: (top: number) => void;
  openSearch: () => void;
  closeSearch: () => void;
  exitMaximize: () => void;
  undo: () => void;
  redo: () => void;
  copySelection: () => void;
  isMergedHiddenAt?: (
    renderIndex: number,
    col: LayoutColumn<Row>,
    displayColIndex: number,
  ) => boolean;
  onHeaderSortKey?: (colId: string, shiftKey: boolean) => void;
  canToggleRowSelection?: () => boolean;
  onToggleRowSelectionKey?: (rowKey: RowKey) => void;
}

/**
 * 表格键盘交互控制器：
 * 承载全局快捷键（Ctrl+F/Z/Y/C、Esc）、Excel 选区方向键导航及整页翻页滚动，并与主渲染器生命周期同步销毁。
 */
export class KeyboardController<Row> {
  private readonly opts: KeyboardControllerOptions<Row>;

  constructor(options: KeyboardControllerOptions<Row>) {
    this.opts = options;
    document.addEventListener("keydown", this.handleDocumentKeyDown);
  }

  private readonly handleDocumentKeyDown = (event: KeyboardEvent): void => {
    const { rootEl } = this.opts;
    const activeEl = document.activeElement;

    if (
      this.opts.searchEnabled &&
      (event.ctrlKey || event.metaKey) &&
      event.key.toLowerCase() === "f" &&
      activeEl &&
      rootEl.contains(activeEl)
    ) {
      event.preventDefault();
      this.opts.openSearch();
      return;
    }

    if (event.key === "Escape") {
      if (event.isComposing) return;
      if (this.opts.isSearchOpen()) {
        event.preventDefault();
        this.opts.closeSearch();
        return;
      }
      if (this.opts.isMaximized()) {
        this.opts.exitMaximize();
        return;
      }
    }

    if (!activeEl || !rootEl.contains(activeEl) || isEditableElement(activeEl)) {
      return;
    }

    // 表头可排序列聚焦时支持 Enter / Space 键盘排序
    if (
      (event.key === "Enter" || event.key === " ") &&
      activeEl instanceof HTMLElement &&
      activeEl.classList.contains("ut-header-cell") &&
      activeEl.classList.contains("is-sortable") &&
      activeEl.dataset.colId
    ) {
      event.preventDefault();
      this.opts.onHeaderSortKey?.(activeEl.dataset.colId, event.shiftKey);
      return;
    }

    const lowerKey = event.key.toLowerCase();
    if (this.opts.undoRedoEnabled && (event.ctrlKey || event.metaKey)) {
      if (lowerKey === "z" && !event.shiftKey) {
        event.preventDefault();
        this.opts.undo();
        return;
      }
      if (lowerKey === "y" || (lowerKey === "z" && event.shiftKey)) {
        event.preventDefault();
        this.opts.redo();
        return;
      }
    }

    const anchor = this.opts.getRangeAnchor();
    if (
      (event.ctrlKey || event.metaKey) &&
      lowerKey === "c" &&
      this.opts.isClipboardEnabled() &&
      anchor !== null &&
      !window.getSelection()?.toString()
    ) {
      event.preventDefault();
      this.opts.copySelection();
      return;
    }

    // 数据区有框选焦点且非交互元素内按 Space 切换当前行选择状态
    if (
      event.key === " " &&
      anchor !== null &&
      this.opts.canToggleRowSelection?.() &&
      this.opts.onToggleRowSelectionKey
    ) {
      event.preventDefault();
      this.opts.onToggleRowSelectionKey(anchor.rowKey);
      return;
    }

    if (
      anchor !== null &&
      (event.key === "ArrowUp" ||
        event.key === "ArrowDown" ||
        event.key === "ArrowLeft" ||
        event.key === "ArrowRight")
    ) {
      const displayCols = this.opts.getDisplayColumns();
      const entryCount = this.opts.getRenderCount();
      if (entryCount > 0 && displayCols.length > 0) {
        event.preventDefault();
        const end = this.opts.getRangeEnd();
        const base = event.shiftKey && end ? end : anchor;
        const dRow = event.key === "ArrowUp" ? -1 : event.key === "ArrowDown" ? 1 : 0;
        const dCol = event.key === "ArrowLeft" ? -1 : event.key === "ArrowRight" ? 1 : 0;

        let minSelectableCol = 0;
        while (
          minSelectableCol < displayCols.length - 1 &&
          isUtilityColumn(displayCols[minSelectableCol])
        ) {
          minSelectableCol++;
        }

        let nextRow = clamp(base.rowIndex + dRow, 0, entryCount - 1);
        let nextCol = clamp(base.colIndex + dCol, minSelectableCol, displayCols.length - 1);

        // 跨越合并单元格时沿方向自动跳过被合并遮罩的子格，避免焦点陷入合并块内部
        if (this.opts.isMergedHiddenAt && !event.shiftKey) {
          let steps = 0;
          while (steps < 64) {
            const col = displayCols[nextCol];
            if (!col || !this.opts.isMergedHiddenAt(nextRow, col, nextCol)) break;
            const candidateRow = clamp(nextRow + dRow, 0, entryCount - 1);
            const candidateCol = clamp(nextCol + dCol, minSelectableCol, displayCols.length - 1);
            if (candidateRow === nextRow && candidateCol === nextCol) {
              nextRow = base.rowIndex;
              nextCol = base.colIndex;
              break;
            }
            nextRow = candidateRow;
            nextCol = candidateCol;
            steps++;
          }
        }

        const item = this.opts.getDataAtRenderIndex(nextRow);
        const target: RangePoint = {
          rowIndex: nextRow,
          colIndex: nextCol,
          rowKey: item ? item.rowKey : anchor.rowKey,
        };
        if (event.shiftKey) {
          this.opts.updateRangeSelection(anchor, target);
        } else {
          this.opts.updateRangeSelection(target, target);
        }
        this.opts.ensureCellVisible(nextRow);
        return;
      }
    }

    const { currentTop, maxTop, pageStep } = this.opts.getPageScrollDelta();
    if (maxTop <= 0) return;

    let nextTop: number | null = null;
    if (event.key === "PageDown") {
      nextTop = currentTop + pageStep;
    } else if (event.key === "PageUp") {
      nextTop = currentTop - pageStep;
    } else if (event.key === "Home") {
      nextTop = 0;
    } else if (event.key === "End") {
      nextTop = maxTop;
    }

    if (nextTop !== null) {
      event.preventDefault();
      this.opts.scrollToTop(nextTop);
    }
  };

  destroy(): void {
    document.removeEventListener("keydown", this.handleDocumentKeyDown);
  }
}

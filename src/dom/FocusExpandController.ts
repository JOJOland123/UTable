import type { ResolvedColumn } from "../core";
import type { FocusExpandConfig } from "../core";

export interface FocusExpandControllerOptions<Row> {
  rootEl: HTMLElement;
  bodyEl: HTMLElement;
  getGlobalConfig: () => boolean | FocusExpandConfig | undefined;
  getColumn: (colId: string) => ResolvedColumn<Row> | undefined;
  isRangeDragging: () => boolean;
}

interface NormalizedFocusConfig {
  minWidth: number;
  maxWidth: number;
  readonly: boolean;
  editable: boolean;
  onlyWhenOverflow: boolean;
}

/**
 * 窄列点击/聚焦原地展宽控制器：
 * 1. 可编辑输入框/下拉框聚焦时原地无位移扩宽（负外边距抵消，兄弟列零抖动）；
 * 2. 只读单元格文本溢出时点击弹出单例浮层全文展示并支持一键复制。
 */
export class FocusExpandController<Row = Record<string, unknown>> {
  private readonly rootEl: HTMLElement;
  private readonly bodyEl: HTMLElement;
  private readonly getGlobalConfig: () => boolean | FocusExpandConfig | undefined;
  private readonly getColumn: (colId: string) => ResolvedColumn<Row> | undefined;
  private readonly isRangeDragging: () => boolean;

  private activeEditCell: HTMLElement | null = null;
  private activeEditRow: HTMLElement | null = null;
  private prevCellWidth = "";
  private prevCellFlexBasis = "";
  private prevCellMarginLeft = "";
  private prevCellMarginRight = "";

  private popoverEl: HTMLDivElement | null = null;
  private popoverBodyEl: HTMLDivElement | null = null;
  private copyBtnEl: HTMLButtonElement | null = null;
  private activeReadonlyCell: HTMLElement | null = null;
  private activeReadonlyText = "";
  private copyResetTimer: number | null = null;
  private destroyed = false;

  constructor(options: FocusExpandControllerOptions<Row>) {
    this.rootEl = options.rootEl;
    this.bodyEl = options.bodyEl;
    this.getGlobalConfig = options.getGlobalConfig;
    this.getColumn = options.getColumn;
    this.isRangeDragging = options.isRangeDragging;

    this.bodyEl.addEventListener("focusin", this.handleFocusIn);
    this.bodyEl.addEventListener("focusout", this.handleFocusOut);
    this.bodyEl.addEventListener("click", this.handleBodyClick);
    document.addEventListener("keydown", this.handleDocumentKeyDown);
    document.addEventListener("pointerdown", this.handleDocumentPointerDown, true);
  }

  private resolveConfig(colId: string | undefined): NormalizedFocusConfig | null {
    const col = colId ? this.getColumn(colId) : undefined;
    if (col?.def.type) return null;

    const colCfg = col?.def.focusExpand;
    if (colCfg === false) return null;
    const globalCfg = this.getGlobalConfig();
    if (!colCfg && !globalCfg) return null;

    const gObj = typeof globalCfg === "object" ? globalCfg : undefined;
    const cObj = typeof colCfg === "object" ? colCfg : undefined;

    return {
      minWidth: cObj?.minWidth ?? gObj?.minWidth ?? 260,
      maxWidth: cObj?.maxWidth ?? gObj?.maxWidth ?? 520,
      readonly: cObj?.readonly ?? gObj?.readonly ?? true,
      editable: cObj?.editable ?? gObj?.editable ?? true,
      onlyWhenOverflow: cObj?.onlyWhenOverflow ?? gObj?.onlyWhenOverflow ?? true,
    };
  }

  private readonly handleFocusIn = (event: FocusEvent): void => {
    if (this.destroyed) return;
    const target = event.target as HTMLElement | null;
    const cell = target?.closest<HTMLElement>(".ut-cell");
    if (!cell || !this.bodyEl.contains(cell)) return;
    if (this.activeEditCell === cell) return;

    this.restoreEditExpand();

    const cfg = this.resolveConfig(cell.dataset.colId);
    if (!cfg || !cfg.editable) return;
    const isEditableTarget =
      target instanceof HTMLInputElement ||
      target instanceof HTMLSelectElement ||
      target instanceof HTMLTextAreaElement ||
      target?.isContentEditable;
    if (!isEditableTarget) return;

    const currentWidth = cell.offsetWidth;
    const targetOverflow =
      target instanceof HTMLElement ? target.scrollWidth > target.clientWidth + 2 : false;
    if (cfg.onlyWhenOverflow && currentWidth >= cfg.minWidth && !targetOverflow) {
      return;
    }

    const desired = Math.min(
      cfg.maxWidth,
      Math.max(cfg.minWidth, target instanceof HTMLElement ? target.scrollWidth + 28 : cfg.minWidth),
    );
    const delta = desired - currentWidth;
    if (delta <= 8) return;

    const rootRect = this.rootEl.getBoundingClientRect();
    const cellRect = cell.getBoundingClientRect();
    const isRightFixed = cell.classList.contains("is-fixed-right");
    const overflowRight = cellRect.left + desired > rootRect.right - 10;

    this.activeEditCell = cell;
    this.activeEditRow = cell.closest<HTMLElement>(".ut-row");
    this.prevCellWidth = cell.style.width;
    this.prevCellFlexBasis = cell.style.flexBasis;
    this.prevCellMarginLeft = cell.style.marginLeft;
    this.prevCellMarginRight = cell.style.marginRight;

    cell.classList.add("is-focus-expanded");
    this.activeEditRow?.classList.add("is-focus-expanding");
    cell.style.width = `${desired}px`;
    cell.style.flexBasis = `${desired}px`;
    if (isRightFixed || overflowRight) {
      cell.style.marginLeft = `-${delta}px`;
    } else {
      cell.style.marginRight = `-${delta}px`;
    }
  };

  private readonly handleFocusOut = (event: FocusEvent): void => {
    if (!this.activeEditCell) return;
    const next = event.relatedTarget as Node | null;
    if (next && this.activeEditCell.contains(next)) return;
    this.restoreEditExpand();
  };

  private readonly handleBodyClick = (event: MouseEvent): void => {
    if (this.destroyed || this.isRangeDragging() || event.button !== 0) return;
    const target = event.target as HTMLElement | null;
    if (!target) return;
    if (
      target instanceof HTMLInputElement ||
      target instanceof HTMLSelectElement ||
      target instanceof HTMLTextAreaElement ||
      target.closest("button, a, label, [data-grid-interactive]")
    ) {
      return;
    }

    const sel = window.getSelection();
    if (sel && !sel.isCollapsed && sel.toString().length > 0) return;

    const cell = target.closest<HTMLElement>(".ut-cell");
    if (!cell || !this.bodyEl.contains(cell)) return;

    const cfg = this.resolveConfig(cell.dataset.colId);
    if (!cfg || !cfg.readonly) return;

    const hasOverflow = this.detectCellOverflow(cell);
    if (cfg.onlyWhenOverflow && !hasOverflow) {
      this.closeReadonlyPopover();
      return;
    }

    const fullText = (cell.innerText || cell.textContent || "").replace(/\s*\n\s*/g, "\n").trim();
    if (!fullText) return;

    if (this.activeReadonlyCell === cell && this.popoverEl && !this.popoverEl.hidden) {
      this.closeReadonlyPopover();
      return;
    }

    this.showReadonlyPopover(cell, fullText, cfg.maxWidth);
  };

  private detectCellOverflow(cell: HTMLElement): boolean {
    if (cell.scrollWidth > cell.clientWidth + 2 || cell.scrollHeight > cell.clientHeight + 2) {
      return true;
    }
    const children = cell.querySelectorAll<HTMLElement>("*");
    for (let i = 0; i < children.length; i++) {
      const child = children[i]!;
      if (child.scrollWidth > child.clientWidth + 2) return true;
    }
    return false;
  }

  private ensurePopover(): void {
    if (this.popoverEl) return;
    const pop = document.createElement("div");
    pop.className = "ut-focus-readonly-popover";
    pop.hidden = true;

    const header = document.createElement("div");
    header.className = "ut-focus-popover-head";
    const label = document.createElement("span");
    label.textContent = "完整内容";

    const copyBtn = document.createElement("button");
    copyBtn.type = "button";
    copyBtn.className = "ut-focus-popover-copy";
    copyBtn.textContent = "复制";
    copyBtn.addEventListener("click", (e) => {
      e.stopPropagation();
      void navigator.clipboard?.writeText(this.activeReadonlyText);
      copyBtn.textContent = "已复制";
      if (this.copyResetTimer !== null) window.clearTimeout(this.copyResetTimer);
      this.copyResetTimer = window.setTimeout(() => {
        this.copyResetTimer = null;
        copyBtn.textContent = "复制";
      }, 1000);
    });

    header.append(label, copyBtn);

    const body = document.createElement("div");
    body.className = "ut-focus-popover-body";
    pop.append(header, body);

    this.rootEl.appendChild(pop);
    this.popoverEl = pop;
    this.popoverBodyEl = body;
    this.copyBtnEl = copyBtn;
  }

  private showReadonlyPopover(cell: HTMLElement, text: string, maxWidth: number): void {
    this.ensurePopover();
    if (!this.popoverEl || !this.popoverBodyEl) return;

    this.activeReadonlyCell = cell;
    this.activeReadonlyText = text;
    if (this.copyBtnEl) this.copyBtnEl.textContent = "复制";
    this.popoverBodyEl.textContent = text;
    this.popoverEl.style.maxWidth = `${Math.max(260, maxWidth)}px`;
    this.popoverEl.hidden = false;

    const rootRect = this.rootEl.getBoundingClientRect();
    const cellRect = cell.getBoundingClientRect();
    const popWidth = Math.min(Math.max(280, cellRect.width + 120), maxWidth, Math.max(240, rootRect.width - 16));
    this.popoverEl.style.minWidth = `${Math.min(popWidth, cellRect.width + 60)}px`;

    const left = Math.max(
      8,
      Math.min(rootRect.width - popWidth - 8, cellRect.left - rootRect.left),
    );
    const popHeight = this.popoverEl.offsetHeight || 96;
    let top = cellRect.top - rootRect.top - 2;
    if (top + popHeight > rootRect.height - 8) {
      top = Math.max(8, rootRect.height - popHeight - 8);
    }

    this.popoverEl.style.left = `${Math.round(left)}px`;
    this.popoverEl.style.top = `${Math.round(top)}px`;
  }

  private readonly handleDocumentKeyDown = (event: KeyboardEvent): void => {
    if (event.key !== "Escape") return;
    this.restoreEditExpand();
    this.closeReadonlyPopover();
  };

  private readonly handleDocumentPointerDown = (event: PointerEvent): void => {
    if (!this.popoverEl || this.popoverEl.hidden) return;
    const target = event.target as Node | null;
    if (target && (this.popoverEl.contains(target) || this.activeReadonlyCell?.contains(target))) {
      return;
    }
    this.closeReadonlyPopover();
  };

  /** 滚动时立即收起浮层并还原聚焦展宽 */
  onScroll(): void {
    this.closeReadonlyPopover();
    if (this.activeEditCell && !this.bodyEl.contains(document.activeElement)) {
      this.restoreEditExpand();
    }
  }

  private restoreEditExpand(): void {
    if (!this.activeEditCell) return;
    const cell = this.activeEditCell;
    cell.classList.remove("is-focus-expanded");
    cell.style.width = this.prevCellWidth;
    cell.style.flexBasis = this.prevCellFlexBasis;
    cell.style.marginLeft = this.prevCellMarginLeft;
    cell.style.marginRight = this.prevCellMarginRight;
    this.activeEditRow?.classList.remove("is-focus-expanding");
    this.activeEditCell = null;
    this.activeEditRow = null;
  }

  private closeReadonlyPopover(): void {
    if (this.popoverEl && !this.popoverEl.hidden) {
      this.popoverEl.hidden = true;
    }
    this.activeReadonlyCell = null;
    this.activeReadonlyText = "";
  }

  /** 销毁控制器并释放事件与 DOM 浮层 */
  destroy(): void {
    if (this.destroyed) return;
    this.destroyed = true;
    this.restoreEditExpand();
    this.closeReadonlyPopover();
    if (this.copyResetTimer !== null) {
      window.clearTimeout(this.copyResetTimer);
      this.copyResetTimer = null;
    }
    this.bodyEl.removeEventListener("focusin", this.handleFocusIn);
    this.bodyEl.removeEventListener("focusout", this.handleFocusOut);
    this.bodyEl.removeEventListener("click", this.handleBodyClick);
    document.removeEventListener("keydown", this.handleDocumentKeyDown);
    document.removeEventListener("pointerdown", this.handleDocumentPointerDown, true);
    this.popoverEl?.remove();
    this.popoverEl = null;
    this.popoverBodyEl = null;
    this.copyBtnEl = null;
  }
}

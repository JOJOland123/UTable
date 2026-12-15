import { isObject, type CellTooltipConfig, type GridTheme, type ResolvedColumn } from "../core";
import { extractCellReadableText } from "./gridHelpers";

export interface CellTooltipControllerOptions<Row> {
  rootEl: HTMLElement;
  getTheme: () => GridTheme;
  getConfig: () => boolean | CellTooltipConfig | undefined;
  getColumn: (colId: string) => ResolvedColumn<Row> | undefined;
}

interface ResolvedTooltipTarget {
  anchor: HTMLElement;
  text: string;
}

const SKIP_OVERFLOW_TAGS = new Set(["INPUT", "TEXTAREA", "SELECT", "BUTTON", "SVG"]);

/**
 * 全局单例溢出文本 Tooltip 控制器：
 * - 事件委托监听 `.ut-root`，零逐格事件监听开销；
 * - 仅当单元格或表头标题发生省略截断（scrollWidth > clientWidth）时展示完整文本；
 * - 自动避让报错单元格（交由 ErrorTooltipController）与 FocusExpand 已展开单元格。
 */
export class CellTooltipController<Row = Record<string, unknown>> {
  private readonly opts: CellTooltipControllerOptions<Row>;
  private tooltipEl: HTMLDivElement | null = null;
  private activeAnchor: HTMLElement | null = null;
  private showTimer: number | null = null;
  private destroyed = false;

  constructor(options: CellTooltipControllerOptions<Row>) {
    this.opts = options;
    this.opts.rootEl.addEventListener("pointerover", this.handlePointerOver);
    this.opts.rootEl.addEventListener("pointerout", this.handlePointerOut);
  }

  private resolveSettings(): {
    enabled: boolean;
    showDelay: number;
    maxWidth: number;
    includeHeader: boolean;
  } {
    const raw = this.opts.getConfig();
    if (raw === false) {
      return { enabled: false, showDelay: 120, maxWidth: 380, includeHeader: true };
    }
    const cfg = isObject(raw) ? raw : undefined;
    return {
      enabled: cfg?.enabled !== false,
      showDelay: Math.max(0, cfg?.showDelay ?? 120),
      maxWidth: Math.max(160, cfg?.maxWidth ?? 380),
      includeHeader: cfg?.includeHeader !== false,
    };
  }

  private ensureMounted(): HTMLDivElement {
    if (!this.tooltipEl) {
      const el = document.createElement("div");
      el.className = "ut-cell-tooltip";
      el.setAttribute("role", "tooltip");
      el.hidden = true;
      document.body.appendChild(el);
      this.tooltipEl = el;
    }
    return this.tooltipEl;
  }

  private isElementOverflowed(cell: HTMLElement): boolean {
    if (cell.scrollWidth > cell.clientWidth + 1) {
      return true;
    }
    const descendants = cell.getElementsByTagName("*");
    const limit = Math.min(descendants.length, 24);
    for (let i = 0; i < limit; i++) {
      const el = descendants[i];
      if (!el || SKIP_OVERFLOW_TAGS.has(el.tagName)) continue;
      if (el instanceof HTMLElement && el.clientWidth > 0 && el.scrollWidth > el.clientWidth + 1) {
        return true;
      }
    }
    return false;
  }

  private resolveTarget(
    rawTarget: EventTarget | null,
    includeHeader: boolean,
  ): ResolvedTooltipTarget | null {
    if (!(rawTarget instanceof HTMLElement) || !this.opts.rootEl.contains(rawTarget)) {
      return null;
    }

    // 表头标题溢出提示
    const headerCell = rawTarget.closest<HTMLElement>(".ut-header-cell[data-col-id]");
    if (headerCell) {
      if (!includeHeader) return null;
      const colId = headerCell.dataset.colId;
      if (!colId) return null;
      const col = this.opts.getColumn(colId);
      if (!col || col.def.type || col.def.showOverflowTooltip === false) return null;
      const titleEl = headerCell.querySelector<HTMLElement>(".ut-header-title");
      if (!titleEl || titleEl.clientWidth <= 0 || titleEl.scrollWidth <= titleEl.clientWidth + 1) {
        return null;
      }
      const text = titleEl.textContent?.trim() ?? "";
      return text ? { anchor: headerCell, text } : null;
    }

    // 数据单元格溢出提示
    const cell = rawTarget.closest<HTMLElement>(".ut-cell[data-col-id]");
    if (!cell || !this.opts.rootEl.contains(cell)) return null;
    if (cell.classList.contains("is-focus-expanded") || cell.dataset.utFocusExpanded === "1") {
      return null;
    }
    if (cell.dataset.errorMsg || rawTarget.closest("[data-error-msg]")) {
      return null;
    }
    if (rawTarget.closest("input, textarea, select, button, [contenteditable]")) {
      return null;
    }

    const colId = cell.dataset.colId;
    if (!colId) return null;
    const col = this.opts.getColumn(colId);
    if (!col || col.def.type || col.def.showOverflowTooltip === false) return null;

    if (!this.isElementOverflowed(cell)) return null;

    const text = extractCellReadableText(cell);
    return text ? { anchor: cell, text } : null;
  }

  private showAt(anchor: HTMLElement, text: string, maxWidth: number): void {
    const tip = this.ensureMounted();
    tip.dataset.theme = this.opts.getTheme();
    tip.style.maxWidth = `${maxWidth}px`;
    tip.textContent = text;
    tip.style.left = "0px";
    tip.style.top = "0px";
    tip.hidden = false;

    const anchorRect = anchor.getBoundingClientRect();
    const tipRect = tip.getBoundingClientRect();
    const pad = 8;

    let top = anchorRect.top - tipRect.height - 6;
    if (top < pad) {
      top = anchorRect.bottom + 6;
    }
    const left = Math.max(
      pad,
      Math.min(
        anchorRect.left + Math.round((anchorRect.width - tipRect.width) / 2),
        window.innerWidth - tipRect.width - pad,
      ),
    );
    tip.style.left = `${Math.round(left)}px`;
    tip.style.top = `${Math.round(top)}px`;
  }

  private clearTimer(): void {
    if (this.showTimer !== null) {
      window.clearTimeout(this.showTimer);
      this.showTimer = null;
    }
  }

  private readonly handlePointerOver = (event: PointerEvent): void => {
    if (this.destroyed) return;
    const settings = this.resolveSettings();
    if (!settings.enabled) {
      this.hide();
      return;
    }

    const resolved = this.resolveTarget(event.target, settings.includeHeader);
    if (!resolved) {
      if (this.activeAnchor) this.hide();
      return;
    }

    if (resolved.anchor === this.activeAnchor && this.tooltipEl && !this.tooltipEl.hidden) {
      return;
    }

    this.clearTimer();
    this.activeAnchor = resolved.anchor;
    if (settings.showDelay <= 0) {
      this.showAt(resolved.anchor, resolved.text, settings.maxWidth);
      return;
    }
    this.showTimer = window.setTimeout(() => {
      this.showTimer = null;
      if (this.destroyed || this.activeAnchor !== resolved.anchor) return;
      this.showAt(resolved.anchor, resolved.text, settings.maxWidth);
    }, settings.showDelay);
  };

  private readonly handlePointerOut = (event: PointerEvent): void => {
    if (!this.activeAnchor) return;
    const related = event.relatedTarget;
    if (related instanceof Node && this.activeAnchor.contains(related)) {
      return;
    }
    const settings = this.resolveSettings();
    if (settings.enabled) {
      const nextResolved = this.resolveTarget(related, settings.includeHeader);
      if (nextResolved && nextResolved.anchor === this.activeAnchor) {
        return;
      }
    }
    this.hide();
  };

  /** 主动隐藏气泡（滚屏/展开/数据变更时调用） */
  hide(): void {
    this.clearTimer();
    this.activeAnchor = null;
    if (this.tooltipEl) {
      this.tooltipEl.hidden = true;
    }
  }

  /** 销毁实例与 DOM 节点 */
  destroy(): void {
    if (this.destroyed) return;
    this.destroyed = true;
    this.clearTimer();
    this.opts.rootEl.removeEventListener("pointerover", this.handlePointerOver);
    this.opts.rootEl.removeEventListener("pointerout", this.handlePointerOut);
    this.tooltipEl?.remove();
    this.tooltipEl = null;
    this.activeAnchor = null;
  }
}

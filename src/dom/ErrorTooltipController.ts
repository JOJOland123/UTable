import type { GridTheme } from "../core";
import { attachPopupLayer, type PopupLayerOptions } from "./popupLayer";

export interface ErrorTooltipControllerOptions {
  rootEl: HTMLElement;
  bodyEl: HTMLElement;
  getTheme: () => GridTheme;
  getPopupLayerOptions?: () => PopupLayerOptions;
}

/**
 * 全局单例校验错误气泡控制器：
 * - 事件委托监听表体 `pointerover` / `focusin`，精准展示 `[data-error-msg]`；
 * - 优先展示控件级 `.is-field-invalid[data-error-msg]`，其次回退单元格级错误；
 * - 零逐格监听开销，滚屏/失焦/销毁自动隐藏与回收。
 */
export class ErrorTooltipController {
  private readonly rootEl: HTMLElement;
  private readonly bodyEl: HTMLElement;
  private readonly getTheme: () => GridTheme;
  private readonly getPopupLayerOptions?: () => PopupLayerOptions;
  private tooltipEl: HTMLDivElement | null = null;
  private activeAnchor: HTMLElement | null = null;
  private activeMsg = "";
  private destroyed = false;

  constructor(options: ErrorTooltipControllerOptions) {
    this.rootEl = options.rootEl;
    this.bodyEl = options.bodyEl;
    this.getTheme = options.getTheme;
    this.getPopupLayerOptions = options.getPopupLayerOptions;
    this.bodyEl.addEventListener("pointerover", this.handlePointerOver);
    this.bodyEl.addEventListener("pointerout", this.handlePointerOut);
    this.bodyEl.addEventListener("focusin", this.handleFocusIn);
    this.bodyEl.addEventListener("focusout", this.handleFocusOut);
  }

  private ensureMounted(): HTMLDivElement {
    if (!this.tooltipEl) {
      const el = document.createElement("div");
      el.className = "ut-error-tooltip";
      el.setAttribute("role", "tooltip");
      el.hidden = true;
      this.tooltipEl = el;
    }
    attachPopupLayer(
      this.tooltipEl,
      this.rootEl,
      this.getPopupLayerOptions?.(),
      10080,
      80,
    );
    return this.tooltipEl;
  }

  private findErrorTarget(raw: EventTarget | null): HTMLElement | null {
    if (!(raw instanceof HTMLElement) || !this.bodyEl.contains(raw)) return null;
    const matched = raw.closest<HTMLElement>("[data-error-msg]");
    if (!matched || !this.bodyEl.contains(matched)) return null;
    const msg = matched.dataset.errorMsg;
    return msg ? matched : null;
  }

  private showFor(target: HTMLElement): void {
    const msg = target.dataset.errorMsg ?? "";
    if (!msg) {
      this.hide();
      return;
    }

    const anchor = target.closest<HTMLElement>(".ut-cell, .ut-span-cell") ?? target;
    if (anchor === this.activeAnchor && msg === this.activeMsg && this.tooltipEl && !this.tooltipEl.hidden) {
      return;
    }

    this.activeAnchor = anchor;
    this.activeMsg = msg;
    const tip = this.ensureMounted();
    tip.dataset.theme = this.getTheme();
    tip.textContent = msg;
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

  private readonly handlePointerOver = (event: PointerEvent): void => {
    if (this.destroyed) return;
    const target = this.findErrorTarget(event.target);
    if (!target) {
      if (this.activeAnchor) this.hide();
      return;
    }
    this.showFor(target);
  };

  private readonly handlePointerOut = (event: PointerEvent): void => {
    if (!this.activeAnchor) return;
    const nextTarget = this.findErrorTarget(event.relatedTarget);
    if (nextTarget) {
      this.showFor(nextTarget);
      return;
    }
    this.hide();
  };

  private readonly handleFocusIn = (event: FocusEvent): void => {
    if (this.destroyed) return;
    const target = this.findErrorTarget(event.target);
    if (target) this.showFor(target);
  };

  private readonly handleFocusOut = (event: FocusEvent): void => {
    if (!this.activeAnchor) return;
    const next = this.findErrorTarget(event.relatedTarget);
    if (!next) this.hide();
  };

  /** 主动隐藏错误气泡（滚动或数据变更时调用） */
  hide(): void {
    this.activeAnchor = null;
    this.activeMsg = "";
    if (this.tooltipEl) {
      this.tooltipEl.hidden = true;
    }
  }

  /** 销毁气泡实例与事件监听 */
  destroy(): void {
    if (this.destroyed) return;
    this.destroyed = true;
    this.bodyEl.removeEventListener("pointerover", this.handlePointerOver);
    this.bodyEl.removeEventListener("pointerout", this.handlePointerOut);
    this.bodyEl.removeEventListener("focusin", this.handleFocusIn);
    this.bodyEl.removeEventListener("focusout", this.handleFocusOut);
    this.tooltipEl?.remove();
    this.tooltipEl = null;
    this.activeAnchor = null;
    this.activeMsg = "";
  }
}

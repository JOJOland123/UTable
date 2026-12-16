import { isFunction, isNumber } from "../core";

/** 浮层挂载宿主与动态层级配置 */
export interface PopupLayerOptions {
  /** 自定义浮层挂载容器（不传则自动兼容全屏与原生 `<dialog>` Top Layer，否则挂载至 `document.body`） */
  popupContainer?: HTMLElement | (() => HTMLElement | null);
  /** 显式基准 z-index（不传则自动探测表格祖先链最大层级并顺延抬升） */
  popupZIndex?: number;
}

/** 获取浮层挂载宿主节点，优先支持自定义容器、原生全屏节点与 `<dialog open>` 顶层 */
export function getPopupHost(
  rootEl: HTMLElement,
  custom?: HTMLElement | (() => HTMLElement | null),
): HTMLElement {
  const customEl = isFunction(custom) ? custom() : custom;
  if (customEl instanceof HTMLElement && customEl.isConnected) {
    return customEl;
  }

  const fsEl = document.fullscreenElement;
  if (fsEl instanceof HTMLElement && fsEl.contains(rootEl)) {
    return fsEl;
  }

  const dialogEl = rootEl.closest("dialog[open]");
  if (dialogEl instanceof HTMLElement) {
    return dialogEl;
  }

  return document.body;
}

/** 计算浮层实际 `z-index`，在弹框内自动超越全部已定位祖先层的最大层级 */
export function computePopupZIndex(
  rootEl: HTMLElement,
  baseZIndex: number,
  offset: number,
  customZIndex?: number,
): number {
  if (isNumber(customZIndex) && Number.isFinite(customZIndex)) {
    return customZIndex + offset;
  }

  let maxAncestorZ = 0;
  let cur: HTMLElement | null = rootEl;
  const docEl = document.documentElement;
  while (cur && cur !== docEl) {
    const zStr = window.getComputedStyle(cur).zIndex;
    if (zStr && zStr !== "auto") {
      const parsed = Number.parseInt(zStr, 10);
      if (Number.isFinite(parsed) && parsed > maxAncestorZ) {
        maxAncestorZ = parsed;
      }
    }
    cur = cur.parentElement;
  }

  return Math.max(baseZIndex, maxAncestorZ + offset);
}

/** 打开浮层时动态校验挂载宿主与层级，确保弹框/抽屉/全屏场景永不被遮挡 */
export function attachPopupLayer(
  popupEl: HTMLElement,
  rootEl: HTMLElement,
  layerOpts: PopupLayerOptions | undefined,
  baseZIndex: number,
  offset: number,
): void {
  const host = getPopupHost(rootEl, layerOpts?.popupContainer);
  if (popupEl.parentNode !== host) {
    host.appendChild(popupEl);
  }
  const zIndex = computePopupZIndex(rootEl, baseZIndex, offset, layerOpts?.popupZIndex);
  popupEl.style.zIndex = String(zIndex);
}

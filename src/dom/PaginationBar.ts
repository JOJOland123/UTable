import {
  DEFAULT_LOCALE,
  type GridLocale,
  type PaginationLayoutItem,
  type PaginationState,
} from "../core";
import { attachPopupLayer, type PopupLayerOptions } from "./popupLayer";

export interface PaginationBarRenderOptions {
  enabled: boolean;
  state: PaginationState;
  pageSizes: number[];
  layout: PaginationLayoutItem[];
  align: "left" | "center" | "right";
  hideOnSinglePage: boolean;
  disabled: boolean;
  hideBuiltin: boolean;
}

export interface PaginationBarOptions {
  rootEl: HTMLElement;
  getLocale?: () => GridLocale;
  getPopupLayerOptions?: () => PopupLayerOptions;
  onPageChange: (nextPage: number) => void;
  onPageSizeChange: (nextSize: number) => void;
  onHeightChange?: () => void;
}

const DEFAULT_PAGINATION_HEIGHT = 40;

const PREV_SVG =
  '<svg viewBox="0 0 12 12" width="12" height="12" aria-hidden="true">' +
  '<path d="M7.6 2.4L4 6l3.6 3.6" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round"/>' +
  "</svg>";

const NEXT_SVG =
  '<svg viewBox="0 0 12 12" width="12" height="12" aria-hidden="true">' +
  '<path d="M4.4 2.4L8 6l-3.6 3.6" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round"/>' +
  "</svg>";

const CHEVRON_DOWN_SVG =
  '<svg class="ut-pagination-sizes-arrow" viewBox="0 0 12 12" width="12" height="12" aria-hidden="true">' +
  '<path d="M2.8 4.4L6 7.6l3.2-3.2" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round"/>' +
  "</svg>";

const CHECK_SVG =
  '<svg class="ut-pagination-size-check" viewBox="0 0 12 12" width="12" height="12" aria-hidden="true">' +
  '<path d="M2.4 6.2L4.9 8.7L9.6 3.6" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round"/>' +
  "</svg>";

type PagerToken =
  | { kind: "page"; page: number }
  | { kind: "ellipsis"; targetPage: number };

function buildPagerTokens(currentPage: number, pageCount: number): PagerToken[] {
  const total = Math.max(1, pageCount);
  if (total <= 7) {
    const out: PagerToken[] = [];
    for (let i = 1; i <= total; i++) {
      out.push({ kind: "page", page: i });
    }
    return out;
  }

  const out: PagerToken[] = [{ kind: "page", page: 1 }];
  let start = Math.max(2, currentPage - 2);
  let end = Math.min(total - 1, currentPage + 2);

  if (currentPage <= 4) {
    start = 2;
    end = 5;
  } else if (currentPage >= total - 3) {
    start = total - 4;
    end = total - 1;
  }

  if (start > 2) {
    out.push({ kind: "ellipsis", targetPage: Math.max(1, currentPage - 5) });
  }
  for (let i = start; i <= end; i++) {
    out.push({ kind: "page", page: i });
  }
  if (end < total - 1) {
    out.push({ kind: "ellipsis", targetPage: Math.min(total, currentPage + 5) });
  }
  out.push({ kind: "page", page: total });
  return out;
}

/**
 * 零依赖内置分页条渲染器（未开启时零 DOM 创建；支持 Vue #pagination 自定义插槽宿主与 GPU 吸底）。
 */
export class PaginationBar {
  private readonly rootEl: HTMLElement;
  private readonly getLocale: () => GridLocale;
  private readonly getPopupLayerOptions?: () => PopupLayerOptions;
  private readonly onPageChange: (nextPage: number) => void;
  private readonly onPageSizeChange: (nextSize: number) => void;
  private readonly onHeightChange?: () => void;
  private destroyed = false;

  private wrapEl: HTMLDivElement | null = null;
  private barEl: HTMLDivElement | null = null;
  private customSlotEl: HTMLDivElement | null = null;
  private resizeObserver: ResizeObserver | null = null;
  private sizeMenuEl: HTMLDivElement | null = null;
  private sizeTriggerEl: HTMLButtonElement | null = null;
  private jumperInputEl: HTMLInputElement | null = null;
  private sizeMenuCleanup: (() => void) | null = null;

  private visible = false;
  private cachedHeight = 0;
  private lastStickyOffset = 0;
  private lastIsSticky = false;
  private lastNativeSticky = false;
  private lastStickyBottom = "";
  private lastRenderKey = "";
  private lastOpts: PaginationBarRenderOptions | null = null;

  constructor(options: PaginationBarOptions) {
    this.rootEl = options.rootEl;
    this.getLocale = options.getLocale ?? (() => DEFAULT_LOCALE);
    this.getPopupLayerOptions = options.getPopupLayerOptions;
    this.onPageChange = options.onPageChange;
    this.onPageSizeChange = options.onPageSizeChange;
    this.onHeightChange = options.onHeightChange;
  }

  private closeSizeMenu(): void {
    this.sizeMenuCleanup?.();
    this.sizeMenuCleanup = null;
    if (this.sizeTriggerEl) {
      this.sizeTriggerEl.classList.remove("is-open");
      this.sizeTriggerEl.setAttribute("aria-expanded", "false");
      this.sizeTriggerEl = null;
    }
    this.sizeMenuEl?.remove();
    this.sizeMenuEl = null;
  }

  private openSizeMenu(
    trigger: HTMLButtonElement,
    sizesList: number[],
    currentSize: number,
    perPageText: string,
  ): void {
    if (this.sizeTriggerEl === trigger && this.sizeMenuEl) {
      this.closeSizeMenu();
      return;
    }
    this.closeSizeMenu();

    const menu = document.createElement("div");
    menu.className = "ut-pagination-size-menu";
    menu.setAttribute("role", "listbox");
    const theme = this.rootEl.dataset.theme;
    if (theme) menu.dataset.theme = theme;
    if (this.rootEl.dataset.themeLocked === "1") {
      menu.dataset.themeLocked = "1";
    }

    for (let i = 0; i < sizesList.length; i++) {
      const sizeVal = sizesList[i]!;
      const isSelected = sizeVal === currentSize;
      const opt = document.createElement("button");
      opt.type = "button";
      opt.className = isSelected
        ? "ut-pagination-size-option is-selected"
        : "ut-pagination-size-option";
      opt.setAttribute("role", "option");
      opt.setAttribute("aria-selected", isSelected ? "true" : "false");

      const textSpan = document.createElement("span");
      textSpan.textContent = `${sizeVal} ${perPageText}`;
      opt.appendChild(textSpan);

      if (isSelected) {
        const checkWrap = document.createElement("span");
        checkWrap.className = "ut-pagination-size-check-wrap";
        checkWrap.innerHTML = CHECK_SVG;
        opt.appendChild(checkWrap);
      }

      opt.addEventListener("click", () => {
        this.closeSizeMenu();
        if (sizeVal !== currentSize) {
          this.onPageSizeChange(sizeVal);
        }
      });
      menu.appendChild(opt);
    }

    attachPopupLayer(menu, this.rootEl, this.getPopupLayerOptions?.(), 10070, 20);

    const rect = trigger.getBoundingClientRect();
    const minW = Math.max(Math.round(rect.width), 98);
    menu.style.minWidth = `${minW}px`;
    const menuH = menu.offsetHeight || sizesList.length * 32 + 10;
    const menuW = Math.max(minW, menu.offsetWidth || minW);
    const winH = window.innerHeight || 768;
    const winW = window.innerWidth || 1024;
    const spaceBelow = winH - rect.bottom;
    const spaceAbove = rect.top;
    const openUp = spaceBelow < menuH + 10 && spaceAbove > spaceBelow;
    const top = openUp
      ? Math.max(8, Math.round(rect.top - menuH - 6))
      : Math.min(winH - menuH - 8, Math.round(rect.bottom + 6));
    const left = Math.max(8, Math.min(winW - menuW - 8, Math.round(rect.left)));
    menu.style.top = `${top}px`;
    menu.style.left = `${left}px`;
    if (openUp) menu.classList.add("is-up");

    trigger.classList.add("is-open");
    trigger.setAttribute("aria-expanded", "true");
    this.sizeTriggerEl = trigger;
    this.sizeMenuEl = menu;

    const onPointerDown = (e: PointerEvent): void => {
      const target = e.target as Node | null;
      if (target && (menu.contains(target) || trigger.contains(target))) return;
      this.closeSizeMenu();
    };
    const onKeyDown = (e: KeyboardEvent): void => {
      if (e.key === "Escape") {
        this.closeSizeMenu();
        trigger.focus();
      }
    };
    const onViewportChange = (e: Event): void => {
      const target = e.target as Node | null;
      if (target && menu.contains(target)) return;
      this.closeSizeMenu();
    };
    document.addEventListener("pointerdown", onPointerDown, true);
    document.addEventListener("keydown", onKeyDown, true);
    window.addEventListener("resize", onViewportChange, { passive: true });
    window.addEventListener("scroll", onViewportChange, true);
    this.sizeMenuCleanup = () => {
      document.removeEventListener("pointerdown", onPointerDown, true);
      document.removeEventListener("keydown", onKeyDown, true);
      window.removeEventListener("resize", onViewportChange);
      window.removeEventListener("scroll", onViewportChange, true);
    };
  }

  private ensureMounted(): void {
    if (this.destroyed || this.wrapEl) return;
    const wrap = document.createElement("div");
    wrap.className = "ut-pagination-wrap";
    wrap.style.display = "none";

    const bar = document.createElement("div");
    bar.className = "ut-pagination";
    bar.setAttribute("role", "navigation");
    bar.setAttribute("aria-label", "Pagination");

    const custom = document.createElement("div");
    custom.className = "ut-pagination-custom";
    custom.style.display = "none";

    wrap.append(bar, custom);
    this.rootEl.appendChild(wrap);

    this.wrapEl = wrap;
    this.barEl = bar;
    this.customSlotEl = custom;

    if (typeof ResizeObserver !== "undefined") {
      this.resizeObserver = new ResizeObserver((entries) => {
        if (!this.visible) return;
        const entry = entries[0];
        const nextH = entry
          ? Math.round(entry.borderBoxSize?.[0]?.blockSize ?? entry.contentRect.height)
          : wrap.offsetHeight;
        const resolved = nextH > 0 ? nextH : this.cachedHeight;
        if (resolved !== this.cachedHeight) {
          this.cachedHeight = resolved;
          this.onHeightChange?.();
        }
      });
      this.resizeObserver.observe(wrap);
    }
  }

  /** 返回供 Vue #pagination 等自定义插槽挂载的容器（位于 .ut-pagination-wrap 内部，自动继承吸底） */
  getCustomSlotHost(): HTMLDivElement | null {
    this.ensureMounted();
    return this.customSlotEl;
  }

  /** 当前缓存占用高度（px，隐藏时返回 0，滚动期间零同步回流） */
  getHeight(): number {
    return this.visible ? this.cachedHeight : 0;
  }

  /** 是否当前可见 */
  isVisible(): boolean {
    return this.visible;
  }

  /** 由 ScrollController 驱动的吸底定位（优先原生 position: sticky，不满足条件时降级为 GPU translate3d） */
  setStickyOffset(insetPx: number, nativeSticky = false, offsetBottomPx = 0): void {
    const useNative = this.visible && nativeSticky;
    const isSticky = this.visible && insetPx > 0;
    const nextOffset = !useNative && isSticky ? Math.round(insetPx) : 0;
    const roundedBottom = useNative ? Math.round(offsetBottomPx) : 0;
    const nextBottom = useNative && roundedBottom !== 0 ? `${roundedBottom}px` : "";
    if (
      useNative === this.lastNativeSticky &&
      isSticky === this.lastIsSticky &&
      nextOffset === this.lastStickyOffset &&
      nextBottom === this.lastStickyBottom
    ) {
      return;
    }
    if (!this.wrapEl) return;
    if (useNative !== this.lastNativeSticky) {
      this.lastNativeSticky = useNative;
      this.wrapEl.classList.toggle("is-native-sticky", useNative);
    }
    if (nextBottom !== this.lastStickyBottom) {
      this.lastStickyBottom = nextBottom;
      if (nextBottom) {
        this.wrapEl.style.setProperty("--ut-pg-sticky-bottom", nextBottom);
      } else {
        this.wrapEl.style.removeProperty("--ut-pg-sticky-bottom");
      }
    }
    if (nextOffset !== this.lastStickyOffset) {
      this.lastStickyOffset = nextOffset;
      this.wrapEl.style.transform = nextOffset > 0 ? `translate3d(0, -${nextOffset}px, 0)` : "";
    }
    if (isSticky !== this.lastIsSticky) {
      this.lastIsSticky = isSticky;
      this.wrapEl.classList.toggle("is-sticky", isSticky);
    }
  }

  /** 动态刷新国际化文案 */
  applyLocale(): void {
    this.lastRenderKey = "";
    if (this.lastOpts) {
      this.render(this.lastOpts);
    }
  }

  /** 渲染或更新分页条 */
  render(opts: PaginationBarRenderOptions): void {
    if (this.destroyed) return;
    this.lastOpts = opts;
    const shouldShow =
      opts.enabled && !(opts.hideOnSinglePage && opts.state.pageCount <= 1);

    if (!shouldShow) {
      this.closeSizeMenu();
      const wasVisible = this.visible;
      this.visible = false;
      this.cachedHeight = 0;
      if (this.wrapEl) {
        this.wrapEl.style.display = "none";
        if (
          this.lastStickyOffset !== 0 ||
          this.lastIsSticky ||
          this.lastNativeSticky ||
          this.lastStickyBottom !== ""
        ) {
          this.lastStickyOffset = 0;
          this.lastIsSticky = false;
          this.lastNativeSticky = false;
          this.lastStickyBottom = "";
          this.wrapEl.style.transform = "";
          this.wrapEl.style.removeProperty("--ut-pg-sticky-bottom");
          this.wrapEl.classList.remove("is-sticky", "is-native-sticky");
        }
      }
      if (wasVisible) {
        this.onHeightChange?.();
      }
      return;
    }

    this.ensureMounted();
    const wrap = this.wrapEl!;
    const bar = this.barEl!;
    const custom = this.customSlotEl!;
    const wasVisible = this.visible;
    this.visible = true;
    wrap.style.display = "";

    if (opts.hideBuiltin) {
      this.closeSizeMenu();
      bar.style.display = "none";
      custom.style.display = "";
      const measured = wrap.offsetHeight || this.cachedHeight || DEFAULT_PAGINATION_HEIGHT;
      if (measured !== this.cachedHeight || !wasVisible) {
        this.cachedHeight = measured;
        this.onHeightChange?.();
      }
      return;
    }

    bar.style.display = "";
    custom.style.display = "none";

    const loc = this.getLocale();
    const { state, pageSizes, layout, align, disabled } = opts;
    const renderKey = [
      state.currentPage,
      state.pageSize,
      state.total,
      state.pageCount,
      pageSizes.join(","),
      layout.join(","),
      align,
      disabled ? 1 : 0,
      loc.paginationTotal,
      loc.paginationPerPage,
      loc.paginationGoto,
      loc.paginationPage,
    ].join("|");

    if (renderKey !== this.lastRenderKey) {
      this.closeSizeMenu();
      this.jumperInputEl = null;
      this.lastRenderKey = renderKey;
      bar.dataset.align = align;
      bar.classList.toggle("is-disabled", disabled);

      const frag = document.createDocumentFragment();
      for (let i = 0; i < layout.length; i++) {
        const item = layout[i]!;
        if (item === "total") {
          const span = document.createElement("span");
          span.className = "ut-pagination-total";
          span.textContent = loc.paginationTotal.replace(
            "{total}",
            state.total.toLocaleString(),
          );
          frag.appendChild(span);
        } else if (item === "sizes") {
          const sizesList = pageSizes.includes(state.pageSize)
            ? pageSizes
            : [...pageSizes, state.pageSize].sort((a, b) => a - b);
          const trigger = document.createElement("button");
          trigger.type = "button";
          trigger.className = "ut-pagination-sizes";
          trigger.disabled = disabled;
          trigger.setAttribute("aria-haspopup", "listbox");
          trigger.setAttribute("aria-expanded", "false");
          trigger.setAttribute("aria-label", loc.paginationPerPage);

          const labelSpan = document.createElement("span");
          labelSpan.className = "ut-pagination-sizes-label";
          labelSpan.textContent = `${state.pageSize} ${loc.paginationPerPage}`;
          trigger.appendChild(labelSpan);

          const arrowWrap = document.createElement("span");
          arrowWrap.className = "ut-pagination-sizes-arrow-wrap";
          arrowWrap.innerHTML = CHEVRON_DOWN_SVG;
          trigger.appendChild(arrowWrap);

          trigger.addEventListener("click", () => {
            if (disabled) return;
            this.openSizeMenu(trigger, sizesList, state.pageSize, loc.paginationPerPage);
          });
          frag.appendChild(trigger);
        } else if (item === "prev") {
          const btn = document.createElement("button");
          btn.type = "button";
          btn.className = "ut-pagination-btn ut-pagination-prev";
          btn.disabled = disabled || state.currentPage <= 1;
          btn.setAttribute("aria-label", loc.paginationPrev);
          btn.innerHTML = PREV_SVG;
          btn.addEventListener("click", () => {
            if (state.currentPage > 1) {
              this.onPageChange(state.currentPage - 1);
            }
          });
          frag.appendChild(btn);
        } else if (item === "next") {
          const btn = document.createElement("button");
          btn.type = "button";
          btn.className = "ut-pagination-btn ut-pagination-next";
          btn.disabled = disabled || state.currentPage >= state.pageCount;
          btn.setAttribute("aria-label", loc.paginationNext);
          btn.innerHTML = NEXT_SVG;
          btn.addEventListener("click", () => {
            if (state.currentPage < state.pageCount) {
              this.onPageChange(state.currentPage + 1);
            }
          });
          frag.appendChild(btn);
        } else if (item === "pager") {
          const pagerWrap = document.createElement("div");
          pagerWrap.className = "ut-pagination-pager";
          const tokens = buildPagerTokens(state.currentPage, state.pageCount);
          for (let t = 0; t < tokens.length; t++) {
            const token = tokens[t]!;
            const btn = document.createElement("button");
            btn.type = "button";
            btn.disabled = disabled;
            if (token.kind === "ellipsis") {
              btn.className = "ut-pagination-btn ut-pagination-ellipsis";
              btn.textContent = "···";
              btn.addEventListener("click", () => {
                if (token.targetPage !== state.currentPage) {
                  this.onPageChange(token.targetPage);
                }
              });
            } else {
              const isActive = token.page === state.currentPage;
              btn.className = isActive
                ? "ut-pagination-btn ut-pagination-page is-active"
                : "ut-pagination-btn ut-pagination-page";
              btn.textContent = String(token.page);
              if (isActive) {
                btn.setAttribute("aria-current", "page");
              }
              btn.addEventListener("click", () => {
                if (token.page !== state.currentPage) {
                  this.onPageChange(token.page);
                }
              });
            }
            pagerWrap.appendChild(btn);
          }
          frag.appendChild(pagerWrap);
        } else if (item === "jumper") {
          const jumperWrap = document.createElement("label");
          jumperWrap.className = "ut-pagination-jumper";

          const prefix = document.createElement("span");
          prefix.textContent = loc.paginationGoto;
          jumperWrap.appendChild(prefix);

          const input = document.createElement("input");
          input.type = "number";
          input.className = "ut-pagination-jumper-input";
          input.min = "1";
          input.max = String(state.pageCount);
          input.value = String(state.currentPage);
          input.disabled = disabled;

          const commitJump = (): void => {
            const parsed = Math.floor(Number(input.value));
            if (!Number.isFinite(parsed)) {
              input.value = String(state.currentPage);
              return;
            }
            const clamped = Math.max(1, Math.min(state.pageCount, parsed));
            input.value = String(clamped);
            if (clamped !== state.currentPage) {
              this.onPageChange(clamped);
            }
          };

          input.addEventListener("keydown", (e) => {
            if (e.key === "Enter") {
              e.preventDefault();
              commitJump();
            }
          });
          input.addEventListener("blur", commitJump);

          jumperWrap.appendChild(input);
          this.jumperInputEl = input;

          if (loc.paginationPage) {
            const suffix = document.createElement("span");
            suffix.textContent = loc.paginationPage;
            jumperWrap.appendChild(suffix);
          }

          frag.appendChild(jumperWrap);
        }
      }

      bar.replaceChildren(frag);
    } else if (this.jumperInputEl) {
      const currentStr = String(state.currentPage);
      if (this.jumperInputEl.value !== currentStr) {
        this.jumperInputEl.value = currentStr;
      }
    }

    const measured = wrap.offsetHeight || this.cachedHeight || DEFAULT_PAGINATION_HEIGHT;
    if (measured !== this.cachedHeight || !wasVisible) {
      this.cachedHeight = measured;
      this.onHeightChange?.();
    }
  }

  /** 销毁分页条 DOM 与观察器 */
  destroy(): void {
    this.destroyed = true;
    this.closeSizeMenu();
    this.resizeObserver?.disconnect();
    this.resizeObserver = null;
    this.wrapEl?.remove();
    this.wrapEl = null;
    this.barEl = null;
    this.customSlotEl = null;
    this.jumperInputEl = null;
    this.visible = false;
    this.cachedHeight = 0;
    this.lastStickyOffset = 0;
    this.lastIsSticky = false;
    this.lastNativeSticky = false;
    this.lastStickyBottom = "";
    this.lastRenderKey = "";
    this.lastOpts = null;
  }
}

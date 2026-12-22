import {
  DEFAULT_LOCALE,
  type GridLocale,
  type PaginationLayoutItem,
  type PaginationState,
} from "../core";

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
  onPageChange: (nextPage: number) => void;
  onPageSizeChange: (nextSize: number) => void;
  onHeightChange?: () => void;
}

const DEFAULT_PAGINATION_HEIGHT = 44;

const PREV_SVG =
  '<svg viewBox="0 0 12 12" width="12" height="12" aria-hidden="true">' +
  '<path d="M7.6 2.4L4 6l3.6 3.6" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round"/>' +
  "</svg>";

const NEXT_SVG =
  '<svg viewBox="0 0 12 12" width="12" height="12" aria-hidden="true">' +
  '<path d="M4.4 2.4L8 6l-3.6 3.6" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round"/>' +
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
  private readonly onPageChange: (nextPage: number) => void;
  private readonly onPageSizeChange: (nextSize: number) => void;
  private readonly onHeightChange?: () => void;

  private wrapEl: HTMLDivElement | null = null;
  private barEl: HTMLDivElement | null = null;
  private customSlotEl: HTMLDivElement | null = null;
  private resizeObserver: ResizeObserver | null = null;

  private visible = false;
  private cachedHeight = 0;
  private lastStickyOffset = 0;
  private lastRenderKey = "";
  private lastOpts: PaginationBarRenderOptions | null = null;

  constructor(options: PaginationBarOptions) {
    this.rootEl = options.rootEl;
    this.getLocale = options.getLocale ?? (() => DEFAULT_LOCALE);
    this.onPageChange = options.onPageChange;
    this.onPageSizeChange = options.onPageSizeChange;
    this.onHeightChange = options.onHeightChange;
  }

  private ensureMounted(): void {
    if (this.wrapEl) return;
    const wrap = document.createElement("div");
    wrap.className = "ut-pagination-wrap";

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
  getCustomSlotHost(): HTMLDivElement {
    this.ensureMounted();
    return this.customSlotEl!;
  }

  /** 当前缓存占用高度（px，隐藏时返回 0，滚动期间零同步回流） */
  getHeight(): number {
    return this.visible ? this.cachedHeight : 0;
  }

  /** 是否当前可见 */
  isVisible(): boolean {
    return this.visible;
  }

  /** 由 ScrollController 驱动的 GPU 吸底偏移（仅值变化时写入 transform，零布局读取） */
  setStickyOffset(insetPx: number): void {
    const next = this.visible && insetPx > 0 ? Math.round(insetPx) : 0;
    if (next === this.lastStickyOffset) return;
    this.lastStickyOffset = next;
    if (!this.wrapEl) return;
    this.wrapEl.style.transform = next > 0 ? `translate3d(0, -${next}px, 0)` : "";
    this.wrapEl.classList.toggle("is-sticky", next > 0);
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
    this.lastOpts = opts;
    const shouldShow =
      opts.enabled && !(opts.hideOnSinglePage && opts.state.pageCount <= 1);

    if (!shouldShow) {
      const wasVisible = this.visible;
      this.visible = false;
      this.cachedHeight = 0;
      if (this.wrapEl) {
        this.wrapEl.style.display = "none";
        if (this.lastStickyOffset !== 0) {
          this.lastStickyOffset = 0;
          this.wrapEl.style.transform = "";
          this.wrapEl.classList.remove("is-sticky");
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
          const select = document.createElement("select");
          select.className = "ut-pagination-sizes";
          select.disabled = disabled;
          select.setAttribute("aria-label", loc.paginationPerPage);
          const sizesList = pageSizes.includes(state.pageSize)
            ? pageSizes
            : [...pageSizes, state.pageSize].sort((a, b) => a - b);
          for (let s = 0; s < sizesList.length; s++) {
            const sizeVal = sizesList[s]!;
            const optEl = document.createElement("option");
            optEl.value = String(sizeVal);
            optEl.textContent = `${sizeVal} ${loc.paginationPerPage}`;
            if (sizeVal === state.pageSize) optEl.selected = true;
            select.appendChild(optEl);
          }
          select.addEventListener("change", () => {
            const next = Number(select.value);
            if (Number.isFinite(next) && next > 0 && next !== state.pageSize) {
              this.onPageSizeChange(next);
            }
          });
          frag.appendChild(select);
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

          if (loc.paginationPage) {
            const suffix = document.createElement("span");
            suffix.textContent = loc.paginationPage;
            jumperWrap.appendChild(suffix);
          }

          frag.appendChild(jumperWrap);
        }
      }

      bar.replaceChildren(frag);
    }

    const measured = wrap.offsetHeight || this.cachedHeight || DEFAULT_PAGINATION_HEIGHT;
    if (measured !== this.cachedHeight || !wasVisible) {
      this.cachedHeight = measured;
      this.onHeightChange?.();
    }
  }

  /** 销毁分页条 DOM 与观察器 */
  destroy(): void {
    this.resizeObserver?.disconnect();
    this.resizeObserver = null;
    this.wrapEl?.remove();
    this.wrapEl = null;
    this.barEl = null;
    this.customSlotEl = null;
    this.visible = false;
    this.cachedHeight = 0;
    this.lastStickyOffset = 0;
    this.lastRenderKey = "";
    this.lastOpts = null;
  }
}

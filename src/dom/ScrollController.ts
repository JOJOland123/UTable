import { isFunction, isObject, type StickyHeaderConfig } from "../core";

const scrollMemoryStore = new Map<string, { scrollTop: number; scrollLeft: number }>();

export interface ScrollControllerOptions {
  rootEl: HTMLElement;
  headerEl: HTMLElement;
  pinnedTopEl: HTMLElement;
  stickyGroupEl: HTMLElement;
  getStickyHeaderConfig: () => boolean | StickyHeaderConfig | undefined;
  getScrollbarXBottomStickyTarget?: () => HTMLElement | null;
  getScrollbarXPosition: () => "bottom" | "top";
  getHeaderHeight: () => number;
  getPinnedTopHeight: () => number;
  onAfterStickySync?: () => void;
}

function findScrollableAncestor(el: HTMLElement): HTMLElement | Window {
  let cur: HTMLElement | null = el.parentElement;
  while (cur && cur !== document.documentElement && cur !== document.body) {
    const style = window.getComputedStyle(cur);
    const overflowY = style.overflowY;
    if (
      (overflowY === "auto" || overflowY === "scroll" || overflowY === "overlay") &&
      cur.scrollHeight > cur.clientHeight + 1
    ) {
      return cur;
    }
    cur = cur.parentElement;
  }
  return window;
}

/**
 * 整页粘性表头与 KeepAlive/微前端缩放滚动控制器：
 * - 未开启 stickyHeader 时零外部监听开销；
 * - 支持外层滚动容器中表头与置顶行自动吸顶、吸底横向滚动条偏移，以及 CSS transform scale 补偿；
 * - 静态内存表持久化 `rememberScrollKey`，支持 KeepAlive 切页还原滚动位置。
 */
export class ScrollController {
  private readonly rootEl: HTMLElement;
  private readonly headerEl: HTMLElement;
  private readonly pinnedTopEl: HTMLElement;
  private readonly stickyGroupEl: HTMLElement;
  private readonly getStickyHeaderConfig: () => boolean | StickyHeaderConfig | undefined;
  private readonly getScrollbarXPosition: () => "bottom" | "top";
  private readonly getHeaderHeight: () => number;
  private readonly getPinnedTopHeight: () => number;
  private readonly onAfterStickySync?: () => void;

  private scrollHost: HTMLElement | Window | null = null;
  private resizeObserver: ResizeObserver | null = null;
  private rafId: number | null = null;
  private lastStickyTop = 0;
  private lastBottomInset = 0;
  private destroyed = false;

  constructor(options: ScrollControllerOptions) {
    this.rootEl = options.rootEl;
    this.headerEl = options.headerEl;
    this.pinnedTopEl = options.pinnedTopEl;
    this.stickyGroupEl = options.stickyGroupEl;
    this.getStickyHeaderConfig = options.getStickyHeaderConfig;
    this.getScrollbarXPosition = options.getScrollbarXPosition;
    this.getHeaderHeight = options.getHeaderHeight;
    this.getPinnedTopHeight = options.getPinnedTopHeight;
    this.onAfterStickySync = options.onAfterStickySync;

    if (this.isStickyEnabled()) {
      this.bindStickyHost();
    }
  }

  /** 读取 KeepAlive 记忆的滚动位置 */
  static loadMemory(key: string): { scrollTop: number; scrollLeft: number } | undefined {
    return scrollMemoryStore.get(key);
  }

  /** 写入 KeepAlive 记忆的滚动位置 */
  static saveMemory(key: string, pos: { scrollTop: number; scrollLeft: number }): void {
    scrollMemoryStore.set(key, { scrollTop: pos.scrollTop, scrollLeft: pos.scrollLeft });
  }

  private isStickyEnabled(): boolean {
    return Boolean(this.getStickyHeaderConfig());
  }

  private getConfigObj(): StickyHeaderConfig {
    const raw = this.getStickyHeaderConfig();
    return isObject(raw) ? raw : {};
  }

  /** 解析并绑定外层滚动宿主 */
  private bindStickyHost(): void {
    const cfg = this.getConfigObj();
    let host: HTMLElement | Window | null = null;
    if (isFunction(cfg.scrollContainer)) {
      host = cfg.scrollContainer();
    } else if (cfg.scrollContainer) {
      host = cfg.scrollContainer;
    }
    if (!host) {
      host = findScrollableAncestor(this.rootEl);
    }
    this.scrollHost = host;
    host.addEventListener("scroll", this.scheduleSync, { passive: true });
    if (host !== window) {
      window.addEventListener("scroll", this.scheduleSync, { passive: true });
    }
    window.addEventListener("resize", this.scheduleSync, { passive: true });
    if (typeof ResizeObserver !== "undefined") {
      this.resizeObserver = new ResizeObserver(this.scheduleSync);
      this.resizeObserver.observe(this.rootEl);
      if (host instanceof HTMLElement) {
        this.resizeObserver.observe(host);
      }
    }
  }

  private readonly scheduleSync = (): void => {
    if (this.destroyed || this.rafId !== null) return;
    this.rafId = requestAnimationFrame(() => {
      this.rafId = null;
      this.syncSticky();
    });
  };

  /** 获取当前吸顶偏移量（px） */
  getStickyTop(): number {
    return this.lastStickyTop;
  }

  /** 获取吸底横向滚动条因外层容器底部裁切需要上浮的底部偏移量（px） */
  getBottomStickyInset(): number {
    return this.lastBottomInset;
  }

  /** 计算微前端或缩放容器导致的视觉/布局比例 */
  getScaleFactors(): { scaleX: number; scaleY: number } {
    const cfg = this.getConfigObj();
    if (cfg.scaleCompat === false) return { scaleX: 1, scaleY: 1 };
    const ow = this.rootEl.offsetWidth;
    const oh = this.rootEl.offsetHeight;
    if (ow <= 0 || oh <= 0) return { scaleX: 1, scaleY: 1 };
    const rect = this.rootEl.getBoundingClientRect();
    const sx = rect.width > 0 ? rect.width / ow : 1;
    const sy = rect.height > 0 ? rect.height / oh : 1;
    return {
      scaleX: Math.abs(sx - 1) > 0.01 ? sx : 1,
      scaleY: Math.abs(sy - 1) > 0.01 ? sy : 1,
    };
  }

  /** 同步计算表头、置顶行与吸顶分组头位移 */
  syncSticky(): void {
    if (this.destroyed || !this.isStickyEnabled()) {
      const hadOffset = this.lastStickyTop !== 0 || this.lastBottomInset !== 0;
      this.lastBottomInset = 0;
      if (this.lastStickyTop !== 0) {
        this.applyStickyTransform(0);
      }
      if (hadOffset) {
        this.onAfterStickySync?.();
      }
      return;
    }

    const cfg = this.getConfigObj();
    const offsetTop = cfg.offsetTop ?? 0;
    const offsetBottom = cfg.offsetBottom ?? 0;
    const rootRect = this.rootEl.getBoundingClientRect();
    const { scaleY } = this.getScaleFactors();

    let hostTop = 0;
    let hostBottom = window.innerHeight;
    if (this.scrollHost && this.scrollHost !== window) {
      const hostEl = this.scrollHost as HTMLElement;
      const hRect = hostEl.getBoundingClientRect();
      hostTop = hRect.top + hostEl.clientTop;
      hostBottom = Math.min(window.innerHeight, hRect.top + hostEl.clientTop + hostEl.clientHeight);
    }

    const headerH = this.getHeaderHeight() + this.getPinnedTopHeight();
    const maxTravel = Math.max(0, this.rootEl.offsetHeight - headerH - 48);
    const rawDelta = (hostTop + offsetTop - rootRect.top) / scaleY;
    const stickyTop = Math.max(0, Math.min(maxTravel, Math.round(rawDelta)));

    const rootInnerBottom = rootRect.top + (this.rootEl.clientTop + this.rootEl.clientHeight) * scaleY;
    const rawBottomOverflow = (rootInnerBottom - (hostBottom - offsetBottom)) / scaleY;
    const maxBottomInset = Math.max(0, this.rootEl.clientHeight - headerH - 24);
    const nextBottomInset =
      this.getScrollbarXPosition() === "bottom"
        ? Math.max(0, Math.min(maxBottomInset, Math.round(rawBottomOverflow)))
        : 0;

    const changed = stickyTop !== this.lastStickyTop || nextBottomInset !== this.lastBottomInset;
    this.lastBottomInset = nextBottomInset;
    if (stickyTop !== this.lastStickyTop) {
      this.applyStickyTransform(stickyTop);
    }
    if (changed) {
      this.onAfterStickySync?.();
    }
  }

  private applyStickyTransform(stickyTop: number): void {
    this.lastStickyTop = stickyTop;
    const tf = stickyTop > 0 ? `translate3d(0, ${stickyTop}px, 0)` : "";
    this.headerEl.style.transform = tf;
    this.pinnedTopEl.style.transform = tf;
    this.stickyGroupEl.style.transform = tf;
    this.headerEl.classList.toggle("is-page-sticky", stickyTop > 0);
  }

  /** 销毁控制器并解除外层滚动监听 */
  destroy(): void {
    if (this.destroyed) return;
    this.destroyed = true;
    if (this.rafId !== null) {
      cancelAnimationFrame(this.rafId);
      this.rafId = null;
    }
    this.resizeObserver?.disconnect();
    this.resizeObserver = null;
    this.scrollHost?.removeEventListener("scroll", this.scheduleSync);
    window.removeEventListener("scroll", this.scheduleSync);
    window.removeEventListener("resize", this.scheduleSync);
    this.scrollHost = null;
    this.applyStickyTransform(0);
  }
}

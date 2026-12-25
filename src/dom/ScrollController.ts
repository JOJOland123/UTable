import { isFunction, isObject, type PaginationStickyConfig, type StickyHeaderConfig } from "../core";

const scrollMemoryStore = new Map<string, { scrollTop: number; scrollLeft: number }>();

export interface AutoViewportWindow {
  /** 表体可视切片起始逻辑 Y（相对于 .ut-body 顶部，px） */
  top: number;
  /** 表体可视切片高度（px） */
  height: number;
  /** 表体是否与可视视口相交（含缓冲边距） */
  inViewport: boolean;
}

export interface ScrollControllerOptions {
  rootEl: HTMLElement;
  bodyEl: HTMLElement;
  headerEl: HTMLElement;
  pinnedTopEl: HTMLElement;
  stickyGroupEl: HTMLElement;
  loadingOverlayEl?: HTMLElement;
  getStickyHeaderConfig: () => boolean | StickyHeaderConfig | undefined;
  getPaginationStickyConfig?: () => boolean | PaginationStickyConfig | undefined;
  isAutoHeightMode: () => boolean;
  isLoading?: () => boolean;
  getScrollbarXBottomStickyTarget?: () => HTMLElement | null;
  getScrollbarXPosition: () => "bottom" | "top";
  getHeaderHeight: () => number;
  getPinnedTopHeight: () => number;
  /** 吸顶/吸底位移写入后、外层视口重绘前同步触发，用于同帧驱动吸底分页/状态栏/滚动条偏移 */
  onStickySync?: () => void;
  /** 粘性表头吸顶偏移变化时同帧回调，用于驱动表内悬浮查找条等随表头同步吸顶 */
  onStickyTopChange?: (stickyTop: number) => void;
  onAfterStickySync?: () => void;
  onExternalViewportChange?: (autoWindow: AutoViewportWindow, stickyAlreadySynced: boolean) => void;
}

const AUTO_VIEWPORT_BUFFER_PX = 320;

function supportsOverflowClip(): boolean {
  return (
    typeof CSS !== "undefined" &&
    typeof CSS.supports === "function" &&
    CSS.supports("overflow", "clip")
  );
}

function isOverflowStickySafe(val: string): boolean {
  return val === "" || val === "visible" || val === "clip";
}

function hasBlockingStickyAncestor(
  rootEl: HTMLElement,
  scrollHost: HTMLElement | Window | null,
): boolean {
  let cur: HTMLElement | null = rootEl.parentElement;
  while (
    cur &&
    cur !== scrollHost &&
    cur !== document.documentElement &&
    cur !== document.body
  ) {
    const style = window.getComputedStyle(cur);
    if (!isOverflowStickySafe(style.overflowY) || !isOverflowStickySafe(style.overflowX)) {
      return true;
    }
    cur = cur.parentElement;
  }
  return false;
}

function findScrollableAncestor(el: HTMLElement): HTMLElement | Window {
  let cur: HTMLElement | null = el.parentElement;
  while (cur && cur !== document.documentElement && cur !== document.body) {
    const style = window.getComputedStyle(cur);
    const overflowY = style.overflowY;
    if (overflowY === "auto" || overflowY === "scroll" || overflowY === "overlay") {
      return cur;
    }
    cur = cur.parentElement;
  }
  return window;
}

function collectClipAncestors(
  rootEl: HTMLElement,
  explicitHost?: HTMLElement | Window | null,
): HTMLElement[] {
  const list: HTMLElement[] = [];
  let cur: HTMLElement | null = rootEl.parentElement;
  while (cur && cur !== document.documentElement && cur !== document.body) {
    const style = window.getComputedStyle(cur);
    const overflowY = style.overflowY;
    if (
      overflowY === "auto" ||
      overflowY === "scroll" ||
      overflowY === "overlay" ||
      overflowY === "hidden" ||
      overflowY === "clip"
    ) {
      list.push(cur);
    }
    cur = cur.parentElement;
  }
  if (
    explicitHost &&
    explicitHost !== window &&
    explicitHost !== document.documentElement &&
    explicitHost !== document.body &&
    explicitHost instanceof HTMLElement &&
    !list.includes(explicitHost) &&
    explicitHost.contains(rootEl)
  ) {
    list.push(explicitHost);
  }
  return list;
}

/**
 * 整页粘性表头、内容撑开外层视口虚拟化与微前端缩放滚动控制器：
 * - 仅在开启 stickyHeader 或处于 height: "auto" 自适应撑开模式时绑定外层滚动监听，固定高度普通表零开销；
 * - 支持外层滚动容器中表头与置顶行自动吸顶、吸底横向滚动条偏移，以及视口外行零挂载裁剪；
 * - 静态内存表持久化 `rememberScrollKey`，支持 KeepAlive 切页还原滚动位置。
 */
export class ScrollController {
  private readonly rootEl: HTMLElement;
  private readonly bodyEl: HTMLElement;
  private readonly headerEl: HTMLElement;
  private readonly pinnedTopEl: HTMLElement;
  private readonly stickyGroupEl: HTMLElement;
  private readonly loadingOverlayEl?: HTMLElement;
  private readonly getStickyHeaderConfig: () => boolean | StickyHeaderConfig | undefined;
  private readonly getPaginationStickyConfig?: () => boolean | PaginationStickyConfig | undefined;
  private readonly isAutoHeightMode: () => boolean;
  private readonly isLoading?: () => boolean;
  private readonly getScrollbarXPosition: () => "bottom" | "top";
  private readonly getHeaderHeight: () => number;
  private readonly getPinnedTopHeight: () => number;
  private readonly onStickySync?: () => void;
  private readonly onStickyTopChange?: (stickyTop: number) => void;
  private readonly onAfterStickySync?: () => void;
  private readonly onExternalViewportChange?: (
    autoWindow: AutoViewportWindow,
    stickyAlreadySynced: boolean,
  ) => void;

  private scrollHost: HTMLElement | Window | null = null;
  private extraScrollHosts: HTMLElement[] = [];
  private clipAncestors: HTMLElement[] = [];
  private hasIntermediateClipAncestor = false;
  private hostBottomClipped = false;
  private resizeObserver: ResizeObserver | null = null;
  private rafId: number | null = null;
  private trackingBound = false;
  private wasConnected = false;
  private lastStickyTop = 0;
  private lastMaxTravel = Infinity;
  private lastScaleY = 1;
  private lastBottomInset = 0;
  private lastPaginationBottomInset = 0;
  private lastLoadingActive = false;
  private lastLoadingTop = 0;
  private lastLoadingHeight = -1;
  private lastAutoWinTop: number | null = null;
  private lastAutoWinHeight = 0;
  private lastAutoInViewport = true;
  private destroyed = false;

  constructor(options: ScrollControllerOptions) {
    this.rootEl = options.rootEl;
    this.bodyEl = options.bodyEl;
    this.headerEl = options.headerEl;
    this.pinnedTopEl = options.pinnedTopEl;
    this.stickyGroupEl = options.stickyGroupEl;
    this.loadingOverlayEl = options.loadingOverlayEl;
    this.getStickyHeaderConfig = options.getStickyHeaderConfig;
    this.getPaginationStickyConfig = options.getPaginationStickyConfig;
    this.isAutoHeightMode = options.isAutoHeightMode;
    this.isLoading = options.isLoading;
    this.getScrollbarXPosition = options.getScrollbarXPosition;
    this.getHeaderHeight = options.getHeaderHeight;
    this.getPinnedTopHeight = options.getPinnedTopHeight;
    this.onStickySync = options.onStickySync;
    this.onStickyTopChange = options.onStickyTopChange;
    this.onAfterStickySync = options.onAfterStickySync;
    this.onExternalViewportChange = options.onExternalViewportChange;

    if (this.shouldTrack()) {
      this.bindTrackingHost();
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

  private isPaginationStickyEnabled(): boolean {
    return Boolean(this.getPaginationStickyConfig?.());
  }

  private getPaginationStickyObj(): PaginationStickyConfig {
    const raw = this.getPaginationStickyConfig?.();
    return isObject(raw) ? raw : {};
  }

  private shouldTrack(): boolean {
    return this.isStickyEnabled() || this.isPaginationStickyEnabled() || this.isAutoHeightMode();
  }

  private getConfigObj(): StickyHeaderConfig {
    const raw = this.getStickyHeaderConfig();
    return isObject(raw) ? raw : {};
  }

  private findScrollHost(): HTMLElement | Window {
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
    return host;
  }

  /** 解析并绑定外层滚动宿主与可视裁切祖先 */
  private bindTrackingHost(): void {
    if (this.trackingBound || this.destroyed) return;
    const host = this.findScrollHost();
    this.scrollHost = host;
    this.clipAncestors = collectClipAncestors(this.rootEl, host);
    this.hasIntermediateClipAncestor = hasBlockingStickyAncestor(this.rootEl, host);
    this.extraScrollHosts = [];
    this.wasConnected = this.rootEl.isConnected;
    host.addEventListener("scroll", this.handleHostScroll, { passive: true });
    for (let i = 0; i < this.clipAncestors.length; i++) {
      const ancestor = this.clipAncestors[i]!;
      if (ancestor === host) continue;
      const overflowY = window.getComputedStyle(ancestor).overflowY;
      if (overflowY === "auto" || overflowY === "scroll" || overflowY === "overlay") {
        ancestor.addEventListener("scroll", this.handleHostScroll, { passive: true });
        this.extraScrollHosts.push(ancestor);
      }
    }
    if (host !== window) {
      window.addEventListener("scroll", this.handleHostScroll, { passive: true });
    }
    window.addEventListener("resize", this.scheduleSync, { passive: true });
    if (typeof ResizeObserver !== "undefined") {
      this.resizeObserver = new ResizeObserver(() => {
        this.refreshAncestorsIfNeeded(true);
        this.scheduleSync();
      });
      this.resizeObserver.observe(this.rootEl);
      if (host instanceof HTMLElement) {
        this.resizeObserver.observe(host);
      }
    }
    this.trackingBound = true;
  }

  private unbindTrackingHost(): void {
    if (!this.trackingBound) return;
    if (this.rafId !== null) {
      cancelAnimationFrame(this.rafId);
      this.rafId = null;
    }
    this.resizeObserver?.disconnect();
    this.resizeObserver = null;
    this.scrollHost?.removeEventListener("scroll", this.handleHostScroll);
    for (let i = 0; i < this.extraScrollHosts.length; i++) {
      this.extraScrollHosts[i]!.removeEventListener("scroll", this.handleHostScroll);
    }
    this.extraScrollHosts = [];
    window.removeEventListener("scroll", this.handleHostScroll);
    window.removeEventListener("resize", this.scheduleSync);
    this.scrollHost = null;
    this.clipAncestors = [];
    this.hasIntermediateClipAncestor = false;
    this.hostBottomClipped = false;
    this.lastAutoWinTop = null;
    this.trackingBound = false;
  }

  private refreshAncestorsIfNeeded(force = false): void {
    if (this.destroyed || !this.trackingBound) return;
    const connected = this.rootEl.isConnected;
    if (!force && connected === this.wasConnected) return;
    this.wasConnected = connected;
    const nextHost = this.findScrollHost();
    if (nextHost !== this.scrollHost) {
      this.unbindTrackingHost();
      this.bindTrackingHost();
      return;
    }
    const nextClip = collectClipAncestors(this.rootEl, nextHost);
    let clipChanged = nextClip.length !== this.clipAncestors.length;
    if (!clipChanged) {
      for (let i = 0; i < nextClip.length; i++) {
        if (nextClip[i] !== this.clipAncestors[i]) {
          clipChanged = true;
          break;
        }
      }
    }
    if (clipChanged) {
      this.unbindTrackingHost();
      this.bindTrackingHost();
      return;
    }
    this.hasIntermediateClipAncestor = hasBlockingStickyAncestor(this.rootEl, nextHost);
  }

  /** 模式切换（如 height <-> auto / toggleMaximize）后动态启用或释放外层滚动监听 */
  updateTrackingMode(): void {
    if (this.destroyed) return;
    const needed = this.shouldTrack();
    if (needed && !this.trackingBound) {
      this.bindTrackingHost();
    } else if (!needed && this.trackingBound) {
      this.unbindTrackingHost();
      const hadBottom = this.lastBottomInset !== 0 || this.lastPaginationBottomInset !== 0;
      this.lastBottomInset = 0;
      this.lastPaginationBottomInset = 0;
      if (this.lastStickyTop !== 0) {
        this.applyStickyTransform(0);
      }
      this.resetLoadingOverlay();
      if (hadBottom) {
        if (this.onStickySync) this.onStickySync();
        else this.onAfterStickySync?.();
      }
    } else if (needed) {
      this.lastAutoWinTop = null;
      this.refreshAncestorsIfNeeded(true);
      let cleared = false;
      if (!this.isStickyEnabled() && this.lastStickyTop !== 0) {
        this.applyStickyTransform(0);
        cleared = true;
      }
      if (!this.isPaginationStickyEnabled() && this.lastPaginationBottomInset !== 0) {
        this.lastPaginationBottomInset = 0;
        cleared = true;
      }
      if (!this.isAutoHeightMode()) {
        this.resetLoadingOverlay();
      }
      if (cleared) {
        if (this.onStickySync) this.onStickySync();
        else this.onAfterStickySync?.();
      }
    }
  }

  private readonly handleHostScroll = (): void => {
    if (this.destroyed) return;
    if (this.rafId !== null) {
      cancelAnimationFrame(this.rafId);
      this.rafId = null;
    }
    this.syncSticky();
  };

  /** 预约下一帧同步吸顶/吸底几何偏移（同帧多次调用自动合并，避免动态行高变更后吸底条滞留旧位置） */
  readonly scheduleSync = (): void => {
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

  /** 获取吸底分页条因外层容器底部裁切需要上浮的底部偏移量（px） */
  getPaginationBottomInset(): number {
    return this.lastPaginationBottomInset;
  }

  /** 当前是否具备启用原生 CSS position: sticky 吸底分页条的条件 */
  canUseNativePaginationSticky(): boolean {
    return (
      supportsOverflowClip() &&
      this.isAutoHeightMode() &&
      this.isPaginationStickyEnabled() &&
      !this.hasIntermediateClipAncestor &&
      !this.hostBottomClipped &&
      this.lastScaleY === 1
    );
  }

  /** 获取吸底分页条距滚动容器底部的留白偏移（px） */
  getPaginationStickyOffsetBottom(): number {
    return this.getPaginationStickyObj().offsetBottom ?? this.getConfigObj().offsetBottom ?? 0;
  }

  /**
   * 纯数值增量同步吸顶表头偏移（零 DOM 读取、零强制回流）：
   * 当动态行高补偿触发外层滚动增量平移时，同帧同步修正已吸顶的表头/置顶行位移。
   * @param deltaPx 外层滚动补偿增量（px，正值表示向下滚动、吸顶偏移同步增加）
   */
  adjustStickyTopBy(deltaPx: number): void {
    if (this.destroyed || deltaPx === 0 || !this.isStickyEnabled() || this.lastStickyTop <= 0) {
      return;
    }
    const rounded = Math.round(deltaPx / this.lastScaleY);
    if (rounded === 0) return;
    const nextStickyTop = Math.max(0, Math.min(this.lastMaxTravel, this.lastStickyTop + rounded));
    if (nextStickyTop !== this.lastStickyTop) {
      this.applyStickyTransform(nextStickyTop);
    }
  }

  /**
   * 纯数值增量同步底部吸底偏移（零 DOM 读取、零强制回流）：
   * 当 auto-height 表体高度变化或外层滚动补偿发生在当前帧时，立即按增量修正已吸底偏移，
   * 避免同帧写入旧偏移导致粘性分页条上下跳动，同时不触发同步布局重排。
   * @param deltaPx 表格底边相对视口底部的逻辑位移增量（正值向下、负值向上）
   */
  adjustBottomInsetsBy(deltaPx: number): void {
    if (this.destroyed || deltaPx === 0) return;
    const rounded = Math.round(deltaPx);
    if (rounded === 0) return;
    if (this.lastBottomInset > 0) {
      this.lastBottomInset = Math.max(0, this.lastBottomInset + rounded);
    }
    if (this.lastPaginationBottomInset > 0) {
      this.lastPaginationBottomInset = Math.max(0, this.lastPaginationBottomInset + rounded);
    }
  }

  private computeScaleFactorsFromRect(
    rect: DOMRect,
    ow: number,
    oh: number,
  ): { scaleX: number; scaleY: number } {
    const cfg = this.getConfigObj();
    if (cfg.scaleCompat === false || ow <= 0 || oh <= 0) {
      return { scaleX: 1, scaleY: 1 };
    }
    const sx = rect.width > 0 ? rect.width / ow : 1;
    const sy = rect.height > 0 ? rect.height / oh : 1;
    return {
      scaleX: Math.abs(sx - 1) > 0.01 ? sx : 1,
      scaleY: Math.abs(sy - 1) > 0.01 ? sy : 1,
    };
  }

  /** 计算微前端或缩放容器导致的视觉/布局比例 */
  getScaleFactors(): { scaleX: number; scaleY: number } {
    const cfg = this.getConfigObj();
    if (cfg.scaleCompat === false) return { scaleX: 1, scaleY: 1 };
    const ow = this.rootEl.offsetWidth;
    const oh = this.rootEl.offsetHeight;
    if (ow <= 0 || oh <= 0) return { scaleX: 1, scaleY: 1 };
    return this.computeScaleFactorsFromRect(this.rootEl.getBoundingClientRect(), ow, oh);
  }

  private computeClipBounds(): {
    top: number;
    bottom: number;
    hostTop: number;
    hostBottom: number;
  } {
    const winH = typeof window !== "undefined" ? window.innerHeight || 768 : 768;
    let top = 0;
    let bottom = winH;
    let hostTop = 0;
    let hostBottom = winH;
    let rawHostInnerBottom: number | null = null;
    let hostMeasured = false;

    for (let i = 0; i < this.clipAncestors.length; i++) {
      const el = this.clipAncestors[i]!;
      const rect = el.getBoundingClientRect();
      const innerTop = rect.top + el.clientTop;
      const innerBottom = innerTop + el.clientHeight;
      if (innerTop > top) top = innerTop;
      if (innerBottom < bottom) bottom = innerBottom;
      if (el === this.scrollHost) {
        hostTop = innerTop;
        rawHostInnerBottom = innerBottom;
        hostBottom = Math.min(winH, innerBottom);
        hostMeasured = true;
      }
    }

    if (!hostMeasured && this.scrollHost && this.scrollHost !== window) {
      const hostEl = this.scrollHost as HTMLElement;
      const hRect = hostEl.getBoundingClientRect();
      hostTop = hRect.top + hostEl.clientTop;
      rawHostInnerBottom = hostTop + hostEl.clientHeight;
      hostBottom = Math.min(winH, rawHostInnerBottom);
    }

    if (bottom > top) {
      hostTop = Math.max(top, hostTop);
      hostBottom = Math.min(bottom, hostBottom);
    }

    this.hostBottomClipped = rawHostInnerBottom !== null && rawHostInnerBottom > hostBottom + 1;

    return { top, bottom, hostTop, hostBottom };
  }

  private getStickyHeaderReserve(): number {
    if (!this.isStickyEnabled()) return 0;
    const cfg = this.getConfigObj();
    return this.getHeaderHeight() + this.getPinnedTopHeight() + (cfg.offsetTop ?? 0);
  }

  private computeAutoViewportWindow(
    totalVirtualHeight?: number,
    clipBounds?: { top: number; bottom: number },
    scaleYHint?: number,
  ): AutoViewportWindow {
    const clip = clipBounds ?? this.computeClipBounds();
    if (clip.bottom <= clip.top) {
      return { top: 0, height: 0, inViewport: false };
    }

    const bodyRect = this.bodyEl.getBoundingClientRect();
    if (bodyRect.height <= 0) {
      return {
        top: 0,
        height: Math.max(1, Math.round(clip.bottom - clip.top)),
        inViewport: true,
      };
    }

    let sy = scaleYHint ?? 1;
    if (scaleYHint === undefined) {
      const cfg = this.getConfigObj();
      if (cfg.scaleCompat !== false) {
        const oh = this.bodyEl.offsetHeight;
        const rawSy = oh > 0 ? bodyRect.height / oh : 1;
        sy = Math.abs(rawSy - 1) > 0.01 ? rawSy : 1;
      }
    }

    const logicalH = Math.max(
      1,
      totalVirtualHeight ?? (this.bodyEl.offsetHeight || bodyRect.height / sy),
    );
    const rawStart = (clip.top - bodyRect.top) / sy;
    const rawEnd = (clip.bottom - bodyRect.top) / sy;

    if (rawEnd < -AUTO_VIEWPORT_BUFFER_PX || rawStart > logicalH + AUTO_VIEWPORT_BUFFER_PX) {
      return { top: 0, height: 0, inViewport: false };
    }
    if (rawEnd <= 0) {
      return { top: 0, height: 1, inViewport: true };
    }
    if (rawStart >= logicalH) {
      return { top: Math.max(0, logicalH - 1), height: 1, inViewport: true };
    }

    const visTop = Math.max(0, rawStart);
    const visBottom = Math.min(logicalH, rawEnd);
    return {
      top: visTop,
      height: Math.max(1, visBottom - visTop),
      inViewport: true,
    };
  }

  /** 实时测量 height: "auto" 表体在外层视口内的可见逻辑窗口 */
  getAutoViewportWindow(totalVirtualHeight: number): AutoViewportWindow {
    this.refreshAncestorsIfNeeded();
    return this.computeAutoViewportWindow(totalVirtualHeight);
  }

  /** 将外层滚动宿主增量平移指定像素（用于动态行高锚点防跳动） */
  adjustScrollBy(deltaY: number): void {
    if (this.destroyed || deltaY === 0) return;
    if (!this.scrollHost || this.scrollHost === window) {
      window.scrollBy(0, deltaY);
      return;
    }
    (this.scrollHost as HTMLElement).scrollTop += deltaY;
  }

  /** 翻页回顶（仅当表格顶边已滚出宿主可视顶部时向上滚回表头，不向下拉动视口） */
  scrollToRootTopIfNeeded(): void {
    if (this.destroyed || !this.trackingBound) return;
    this.refreshAncestorsIfNeeded();
    const clip = this.computeClipBounds();
    const rootRect = this.rootEl.getBoundingClientRect();
    const cfg = this.getConfigObj();
    const targetTop = clip.hostTop + (cfg.offsetTop ?? 0);
    const delta = rootRect.top - targetTop;
    if (delta < -1) {
      this.adjustScrollBy(delta);
      this.syncSticky();
    }
  }

  /** 在 height: "auto" 模式下将表体内目标逻辑 Y 滚入可视区 */
  scrollToBodyOffset(offsetY: number): void {
    if (this.destroyed) return;
    this.refreshAncestorsIfNeeded();
    const clip = this.computeClipBounds();
    const bodyRect = this.bodyEl.getBoundingClientRect();
    if (bodyRect.height <= 0) return;
    const { scaleY } = this.getScaleFactors();
    const headerReserve = this.getStickyHeaderReserve();
    const currentClientY = bodyRect.top + offsetY * scaleY;
    const targetClientY = clip.top + headerReserve * scaleY;
    const delta = currentClientY - targetClientY;
    if (Math.abs(delta) >= 1) {
      this.adjustScrollBy(delta);
    }
  }

  /** 键盘方向键切换焦点时确保目标行范围在可视视口内 */
  ensureBodyOffsetVisible(offsetY: number, itemHeight: number): void {
    if (this.destroyed) return;
    this.refreshAncestorsIfNeeded();
    const clip = this.computeClipBounds();
    const bodyRect = this.bodyEl.getBoundingClientRect();
    if (bodyRect.height <= 0) return;
    const { scaleY } = this.getScaleFactors();
    const headerReserve = this.getStickyHeaderReserve();
    const rowTopClient = bodyRect.top + offsetY * scaleY;
    const rowBottomClient = rowTopClient + itemHeight * scaleY;
    const safeTop = clip.top + headerReserve * scaleY;
    if (rowTopClient < safeTop) {
      this.adjustScrollBy(rowTopClient - safeTop);
    } else if (rowBottomClient > clip.bottom) {
      this.adjustScrollBy(rowBottomClient - clip.bottom);
    }
  }

  /** 同步计算表头、置顶行位移、吸底分页偏移以及 height: "auto" 外层视口虚拟窗口 */
  syncSticky(): void {
    if (this.destroyed || !this.shouldTrack()) {
      const hadOffset =
        this.lastStickyTop !== 0 ||
        this.lastBottomInset !== 0 ||
        this.lastPaginationBottomInset !== 0;
      this.lastBottomInset = 0;
      this.lastPaginationBottomInset = 0;
      if (this.lastStickyTop !== 0) {
        this.applyStickyTransform(0);
      }
      this.resetLoadingOverlay();
      if (hadOffset) {
        if (this.onStickySync) this.onStickySync();
        else this.onAfterStickySync?.();
      }
      return;
    }

    this.refreshAncestorsIfNeeded();
    const stickyEnabled = this.isStickyEnabled();
    const paginationStickyEnabled = this.isPaginationStickyEnabled();
    const autoMode = this.isAutoHeightMode();
    const loadingActive = Boolean(this.loadingOverlayEl && autoMode && this.isLoading?.());
    const prevHostBottomClipped = this.hostBottomClipped;
    const clip = this.computeClipBounds();

    // 读阶段集中完成，复用同一份 rootRect 与 hostBounds，避免重复触发布局读取
    let nextStickyTop = 0;
    let nextBottomInset = 0;
    let nextPaginationBottomInset = 0;
    let nextLoadingTop: number | null = null;
    let nextLoadingHeight = 0;
    let scaleYForAuto: number | undefined;

    if (stickyEnabled || paginationStickyEnabled || loadingActive) {
      const cfg = this.getConfigObj();
      const rootRect = this.rootEl.getBoundingClientRect();
      const rootW = this.rootEl.offsetWidth;
      const rootH = this.rootEl.offsetHeight;
      const { scaleY } = this.computeScaleFactorsFromRect(rootRect, rootW, rootH);
      scaleYForAuto = scaleY;
      this.lastScaleY = scaleY;

      const headerH = this.getHeaderHeight() + this.getPinnedTopHeight();
      const rootInnerTop = rootRect.top + this.rootEl.clientTop * scaleY;
      const rootClientH = this.rootEl.clientHeight || rootH || Math.round(rootRect.height / scaleY);
      const rootInnerBottom = rootInnerTop + rootClientH * scaleY;
      const maxBottomInset = Math.max(0, rootClientH - headerH - 24);

      if (stickyEnabled) {
        const offsetTop = cfg.offsetTop ?? 0;
        const offsetBottom = cfg.offsetBottom ?? 0;
        const maxTravel = Math.max(0, rootH - headerH - 48);
        this.lastMaxTravel = maxTravel;
        const rawDelta = (clip.hostTop + offsetTop - rootInnerTop) / scaleY;
        nextStickyTop = Math.max(0, Math.min(maxTravel, Math.round(rawDelta)));

        if (this.getScrollbarXPosition() === "bottom") {
          const rawBottomOverflow = (rootInnerBottom - (clip.hostBottom - offsetBottom)) / scaleY;
          nextBottomInset = Math.max(0, Math.min(maxBottomInset, Math.round(rawBottomOverflow)));
        }
      }

      if (paginationStickyEnabled) {
        const pgCfg = this.getPaginationStickyObj();
        const pgOffsetBottom = pgCfg.offsetBottom ?? cfg.offsetBottom ?? 0;
        const rawPgOverflow = (rootInnerBottom - (clip.hostBottom - pgOffsetBottom)) / scaleY;
        nextPaginationBottomInset = Math.max(
          0,
          Math.min(maxBottomInset, Math.round(rawPgOverflow)),
        );
      }

      if (loadingActive && rootClientH > 0) {
        const visTop = Math.max(0, Math.min(rootClientH, (clip.top - rootInnerTop) / scaleY));
        const visBottom = Math.max(visTop, Math.min(rootClientH, (clip.bottom - rootInnerTop) / scaleY));
        nextLoadingTop = Math.round(visTop);
        nextLoadingHeight = Math.round(visBottom - visTop);
      }
    }

    const autoWindow = autoMode
      ? this.computeAutoViewportWindow(undefined, clip, scaleYForAuto)
      : null;

    // 写阶段集中生效
    const stickyChanged =
      nextStickyTop !== this.lastStickyTop ||
      nextBottomInset !== this.lastBottomInset ||
      nextPaginationBottomInset !== this.lastPaginationBottomInset ||
      this.hostBottomClipped !== prevHostBottomClipped;
    this.lastBottomInset = nextBottomInset;
    this.lastPaginationBottomInset = nextPaginationBottomInset;
    if (nextStickyTop !== this.lastStickyTop) {
      this.applyStickyTransform(nextStickyTop);
    }
    let stickySynced = false;
    if (stickyChanged && this.onStickySync) {
      this.onStickySync();
      stickySynced = true;
    }
    if (nextLoadingTop !== null) {
      this.applyLoadingOverlayGeometry(nextLoadingTop, nextLoadingHeight);
    } else {
      this.resetLoadingOverlay();
    }

    if (autoWindow) {
      const nextTopInt = Math.round(autoWindow.top);
      const nextHeightInt = Math.round(autoWindow.height);
      const autoChanged =
        this.lastAutoWinTop !== nextTopInt ||
        this.lastAutoWinHeight !== nextHeightInt ||
        this.lastAutoInViewport !== autoWindow.inViewport;
      if (autoChanged) {
        this.lastAutoWinTop = nextTopInt;
        this.lastAutoWinHeight = nextHeightInt;
        this.lastAutoInViewport = autoWindow.inViewport;
        this.onExternalViewportChange?.(autoWindow, stickySynced);
      } else if (stickyChanged && !stickySynced) {
        this.onAfterStickySync?.();
      }
    } else if (stickyChanged && !stickySynced) {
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
    this.onStickyTopChange?.(stickyTop);
  }

  /** 将 auto-height 下的 loading 遮罩贴合到「表格 ∩ 可视视口」交集矩形，避免超大模糊层并保证居中 */
  private applyLoadingOverlayGeometry(top: number, height: number): void {
    const el = this.loadingOverlayEl;
    if (!el) return;
    if (!this.lastLoadingActive) {
      el.style.bottom = "auto";
      this.lastLoadingActive = true;
    }
    if (height !== this.lastLoadingHeight) {
      el.style.height = `${height}px`;
      this.lastLoadingHeight = height;
    }
    if (top !== this.lastLoadingTop) {
      el.style.transform = top > 0 ? `translate3d(0, ${top}px, 0)` : "";
      this.lastLoadingTop = top;
    }
  }

  /** 还原 loading 遮罩内联定位，退回默认 inset: 0 居中 */
  resetLoadingOverlay(): void {
    if (!this.lastLoadingActive || !this.loadingOverlayEl) return;
    this.loadingOverlayEl.style.bottom = "";
    this.loadingOverlayEl.style.height = "";
    this.loadingOverlayEl.style.transform = "";
    this.lastLoadingActive = false;
    this.lastLoadingTop = 0;
    this.lastLoadingHeight = -1;
  }

  /** 销毁控制器并解除外层滚动监听 */
  destroy(): void {
    if (this.destroyed) return;
    this.destroyed = true;
    this.unbindTrackingHost();
    this.applyStickyTransform(0);
    this.resetLoadingOverlay();
  }
}

import {
  isObject,
  mergeLocale,
  type ColumnDefaults,
  type GridBorderMode,
  type GridDensity,
  type GridLocale,
  type GridTheme,
  type GridThemeTokens,
  type OverflowMode,
  type StickyHeaderConfig,
} from "../core";
import type { GridContext } from "./GridContext";
import { applyContainerSize, applyThemeTokens, getEffectiveHeight } from "./gridHelpers";

/** GridAppearanceController 外部协作者回调集合 */
export interface GridAppearanceDeps {
  clearHeaderMinHeightLock: () => void;
  invalidateAutoRowHeights: () => void;
  markAllRowsDirty: () => void;
  hideCellTooltip: () => void;
  hideErrorTooltip: () => void;
  closeFilterPopover: () => void;
  resetFastScrollState: () => void;
  updateScrollTrackingMode: () => void;
  syncScrollSticky: () => void;
  resetLoadingOverlay: () => void;
  syncScrollbars: () => void;
  syncViewportMetrics: () => boolean;
  syncAllVisualHighlights: () => void;
  applyStatusBarLocale: () => void;
  applyPaginationLocale: () => void;
  applySearchLocale: () => void;
  renderSync: () => void;
  refreshStatusBar: () => void;
}

/**
 * 表格外观、尺寸、主题令牌、溢出策略、全屏最大化与国际化配置控制器。
 * 所有方法与原 GridRenderer 内实现保持 1:1 逻辑与调用顺序等价。
 */
export class GridAppearanceController<Row> {
  private readonly ctx: GridContext<Row>;
  private readonly deps: GridAppearanceDeps;

  constructor(ctx: GridContext<Row>, deps: GridAppearanceDeps) {
    this.ctx = ctx;
    this.deps = deps;
  }

  /** 应用最新生效高度：处理 auto 态切换与残留清理，并在非最大化时同步容器尺寸、视口指标与重绘 */
  applyEffectiveHeight(nextHeight: number | "auto" | undefined): void {
    const { ctx, deps } = this;
    const wasAuto = ctx.currentHeight === "auto";
    ctx.currentHeight = nextHeight;
    if (ctx.isMaximized) return;
    if (ctx.currentHeight === "auto") {
      ctx.virtualScrollTop = 0;
    } else if (wasAuto) {
      if (ctx.lastAutoBodyHeightPx !== "") {
        ctx.dom.bodyEl.style.height = "";
        ctx.lastAutoBodyHeightPx = "";
        ctx.lastAutoBodyHeight = 0;
      }
      ctx.pendingAutoScrollDelta = 0;
      deps.resetFastScrollState();
      ctx.cachedBodyHeight = 0;
      ctx.viewportHeight = 0;
    }
    applyContainerSize(ctx.dom.rootEl, ctx.currentHeight);
    deps.updateScrollTrackingMode();
    deps.syncViewportMetrics();
    ctx.forceRender = true;
    deps.renderSync();
    deps.syncScrollSticky();
  }

  toggleMaximize(force?: boolean): void {
    const { ctx, deps } = this;
    ctx.isMaximized = force ?? !ctx.isMaximized;
    ctx.dom.rootEl.classList.toggle("is-maximized", ctx.isMaximized);
    if (ctx.isMaximized) {
      ctx.dom.rootEl.classList.remove("ut-auto-height");
      ctx.dom.rootEl.style.height = "";
      if (ctx.lastAutoBodyHeightPx !== "") {
        ctx.dom.bodyEl.style.height = "";
        ctx.lastAutoBodyHeightPx = "";
        ctx.lastAutoBodyHeight = 0;
      }
      ctx.pendingAutoScrollDelta = 0;
      deps.resetFastScrollState();
      ctx.cachedBodyHeight = 0;
      ctx.viewportHeight = 0;
    } else {
      applyContainerSize(ctx.dom.rootEl, ctx.currentHeight);
      if (ctx.currentHeight === "auto") {
        ctx.virtualScrollTop = 0;
      } else {
        ctx.cachedBodyHeight = 0;
        ctx.viewportHeight = 0;
      }
    }
    deps.updateScrollTrackingMode();
    deps.syncViewportMetrics();
    ctx.forceRender = true;
    deps.renderSync();
    deps.syncScrollSticky();
  }

  setHighlightCrosshair(enabled: boolean): void {
    this.ctx.crosshairEnabled = enabled;
    if (!enabled) this.ctx.activeCrosshairColId = null;
    this.deps.syncAllVisualHighlights();
  }

  setScrollbarXPosition(pos: "bottom" | "top"): void {
    if (this.ctx.scrollbarXPosition === pos) return;
    this.ctx.scrollbarXPosition = pos;
    this.deps.syncScrollSticky();
    this.deps.syncScrollbars();
  }

  setAlwaysShowScrollbar(always: boolean): void {
    if (this.ctx.alwaysShowScrollbar === always) return;
    this.ctx.alwaysShowScrollbar = always;
    this.ctx.dom.rootEl.classList.toggle("ut-scrollbar-always", always);
  }

  setTheme(theme: GridTheme): void {
    const { ctx, deps } = this;
    ctx.dom.rootEl.dataset.themeLocked = "1";
    if (ctx.currentTheme === theme) return;
    ctx.currentTheme = theme;
    ctx.dom.rootEl.dataset.theme = theme;
    deps.closeFilterPopover();
    deps.hideCellTooltip();
    deps.hideErrorTooltip();
  }

  getTheme(): GridTheme {
    return this.ctx.currentTheme;
  }

  setLoading(loading: boolean): void {
    const { ctx, deps } = this;
    if (ctx.loadingEnabled === loading) return;
    ctx.loadingEnabled = loading;
    ctx.dom.loadingOverlayEl.hidden = !loading;
    if (loading && ctx.isAutoHeightMode()) {
      deps.syncScrollSticky();
    } else if (!loading) {
      deps.resetLoadingOverlay();
    }
  }

  isLoading(): boolean {
    return this.ctx.loadingEnabled;
  }

  setDensity(density: GridDensity): void {
    const { ctx, deps } = this;
    if (ctx.currentDensity === density) return;
    ctx.currentDensity = density;
    deps.clearHeaderMinHeightLock();
    ctx.pendingClearHeaderMinHeight = true;
    ctx.dom.rootEl.classList.toggle("ut-density-compact", density === "compact");
    ctx.dom.rootEl.classList.toggle("ut-density-comfortable", density === "comfortable");
    deps.syncViewportMetrics();
    ctx.forceRender = true;
    deps.renderSync();
  }

  setThemeTokens(tokens: GridThemeTokens | null): void {
    const { ctx, deps } = this;
    deps.clearHeaderMinHeightLock();
    ctx.pendingClearHeaderMinHeight = true;
    applyThemeTokens(ctx.dom.rootEl, tokens, ctx.appliedThemeTokenKeys);
    deps.syncViewportMetrics();
    ctx.forceRender = true;
    deps.renderSync();
  }

  setHeight(height: number | "auto" | undefined): void {
    const { ctx } = this;
    ctx.explicitHeight = height;
    const nextHeight = getEffectiveHeight(height, ctx.currentStickyHeader);
    if (nextHeight === ctx.currentHeight) return;
    this.applyEffectiveHeight(nextHeight);
  }

  setStickyHeader(stickyHeader?: boolean | StickyHeaderConfig): void {
    const { ctx, deps } = this;
    ctx.currentStickyHeader = stickyHeader;
    const nextHeight = getEffectiveHeight(ctx.explicitHeight, stickyHeader);
    if (nextHeight !== ctx.currentHeight && !ctx.isMaximized) {
      this.applyEffectiveHeight(nextHeight);
      return;
    }
    ctx.currentHeight = nextHeight;
    deps.updateScrollTrackingMode();
    deps.syncScrollSticky();
    deps.syncScrollbars();
  }

  setShowHeader(show: boolean): void {
    const { ctx, deps } = this;
    if (ctx.showHeaderEnabled === show) return;
    ctx.showHeaderEnabled = show;
    deps.clearHeaderMinHeightLock();
    ctx.pendingClearHeaderMinHeight = true;
    ctx.dom.headerEl.style.display = show ? "" : "none";
    ctx.dom.rootEl.classList.toggle("ut-no-header", !show);
    if (!show) {
      ctx.headerHeight = 0;
    } else {
      ctx.headerHeight =
        ctx.dom.headerEl.offsetHeight ||
        (ctx.columnModel.maxHeaderDepth > 1 ? 44 + (ctx.columnModel.maxHeaderDepth - 1) * 32 : 44);
    }
    ctx.layoutVersion += 1;
    ctx.forceRender = true;
    deps.syncViewportMetrics();
    deps.renderSync();
    deps.syncScrollSticky();
  }

  setShowErrorTooltip(show: boolean): void {
    this.ctx.showErrorTooltipEnabled = show;
    if (!show) this.deps.hideErrorTooltip();
  }

  setColumnDefaults(defaults: Partial<ColumnDefaults<Row>>): void {
    const { ctx, deps } = this;
    if (!ctx.columnModel.setDefaults(defaults)) return;
    const affectsWidth = "minWidth" in defaults;
    if (affectsWidth || "editIcon" in defaults) {
      ctx.pendingClearHeaderMinHeight = true;
    }
    if (affectsWidth) {
      deps.invalidateAutoRowHeights();
      deps.syncViewportMetrics();
    }
    if (affectsWidth || "align" in defaults) {
      deps.markAllRowsDirty();
    }
    ctx.layoutVersion += 1;
    ctx.forceRender = true;
    deps.renderSync();
    if (affectsWidth) {
      deps.syncScrollSticky();
    }
  }

  setFit(fit: boolean): void {
    const { ctx, deps } = this;
    if (!ctx.columnModel.setFit(fit)) return;
    ctx.pendingClearHeaderMinHeight = true;
    deps.invalidateAutoRowHeights();
    deps.markAllRowsDirty();
    ctx.layoutVersion += 1;
    ctx.forceRender = true;
    deps.syncViewportMetrics();
    deps.renderSync();
    deps.syncScrollSticky();
  }

  setShowOverflow(mode: OverflowMode | undefined): void {
    const { ctx, deps } = this;
    if (!isObject(mode) && Object.is(ctx.currentShowOverflow, mode)) return;
    ctx.currentShowOverflow = mode;
    deps.hideCellTooltip();
    deps.invalidateAutoRowHeights();
    deps.markAllRowsDirty();
    ctx.layoutVersion += 1;
    ctx.forceRender = true;
    deps.renderSync();
  }

  setShowHeaderOverflow(mode: OverflowMode | undefined): void {
    const { ctx, deps } = this;
    if (!isObject(mode) && Object.is(ctx.currentShowHeaderOverflow, mode)) return;
    ctx.currentShowHeaderOverflow = mode;
    ctx.pendingClearHeaderMinHeight = true;
    deps.hideCellTooltip();
    ctx.layoutVersion += 1;
    ctx.forceRender = true;
    deps.renderSync();
  }

  setStripe(enabled: boolean): void {
    const { ctx, deps } = this;
    if (ctx.stripeEnabled === enabled) return;
    ctx.stripeEnabled = enabled;
    ctx.layoutVersion += 1;
    ctx.forceRender = true;
    deps.renderSync();
  }

  setBorder(border: GridBorderMode): void {
    const { ctx, deps } = this;
    if (ctx.borderMode === border) return;
    ctx.dom.rootEl.classList.remove(`ut-border-${ctx.borderMode}`);
    ctx.borderMode = border;
    ctx.dom.rootEl.classList.add(`ut-border-${ctx.borderMode}`);
    ctx.layoutVersion += 1;
    ctx.forceRender = true;
    deps.renderSync();
  }

  setLocale(locale: Partial<GridLocale>): void {
    const { ctx, deps } = this;
    ctx.currentLocale = mergeLocale({ ...ctx.currentLocale, ...locale });
    ctx.dom.exitMaxBtn.textContent = ctx.currentLocale.exitFullscreen;
    ctx.dom.loadingTextEl.textContent = ctx.currentLocale.loadingText;
    deps.applyStatusBarLocale();
    deps.applyPaginationLocale();
    deps.applySearchLocale();
    ctx.emptyLastKey = "";
    ctx.layoutVersion += 1;
    ctx.forceRender = true;
    deps.renderSync();
    deps.refreshStatusBar();
  }
}

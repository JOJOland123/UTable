import { clamp, isObject, type RowKey } from "../core";
import type { GridContext } from "./GridContext";
import type { GridPaginationController } from "./GridPaginationController";
import { GridScrollInteraction } from "./GridScrollInteraction";
import type { GridSearchController } from "./GridSearchController";
import { OverlayScrollbar } from "./OverlayScrollbar";
import { ScrollController } from "./ScrollController";
import type { StatusBarRenderer } from "./StatusBarRenderer";

/** GridScrollCoordinator 外部协作者回调集合 */
export interface GridScrollCoordinatorDeps<Row> {
  paginationController: GridPaginationController<Row>;
  statusBarRenderer: StatusBarRenderer;
  searchController: GridSearchController<Row>;
  renderSync: (stickyAlreadySynced?: boolean) => void;
  scheduleRender: () => void;
  scheduleUnmeasuredCheck: () => void;
}

/**
 * 表格双向滚动、自绘悬浮滚动条、外层吸顶协调、快滚态防抖与锚点定位协调器。
 * 统一封装 ScrollController、OverlayScrollbar（X/Y）与 GridScrollInteraction，彻底消除原悬空变量声明。
 */
export class GridScrollCoordinator<Row> {
  private readonly ctx: GridContext<Row>;
  private readonly deps: GridScrollCoordinatorDeps<Row>;
  readonly scrollController: ScrollController;
  readonly scrollbarY: OverlayScrollbar;
  readonly scrollbarX: OverlayScrollbar;
  readonly scrollInteraction: GridScrollInteraction;

  constructor(ctx: GridContext<Row>, deps: GridScrollCoordinatorDeps<Row>) {
    this.ctx = ctx;
    this.deps = deps;

    this.scrollController = new ScrollController({
      rootEl: ctx.dom.rootEl,
      bodyEl: ctx.dom.bodyEl,
      headerEl: ctx.dom.headerEl,
      pinnedTopEl: ctx.dom.pinnedTopEl,
      stickyGroupEl: ctx.dom.stickyGroupEl,
      loadingOverlayEl: ctx.dom.loadingOverlayEl,
      getStickyHeaderConfig: () => (ctx.isMaximized ? undefined : ctx.currentStickyHeader),
      getPaginationStickyConfig: () =>
        ctx.isMaximized ? undefined : deps.paginationController.getStickyConfig(),
      isAutoHeightMode: ctx.isAutoHeightMode,
      isLoading: () => ctx.loadingEnabled,
      getScrollbarXPosition: () => ctx.scrollbarXPosition,
      getHeaderHeight: () => ctx.headerHeight,
      getPinnedTopHeight: () => ctx.pinnedTopHeight + ctx.stickyGroupBarHeight,
      onStickySync: () => {
        ctx.pendingAutoScrollDelta = 0;
        this.syncScrollbars(ctx.getBodyViewportHeight(), ctx.columnModel.totalWidth);
      },
      onStickyTopChange: (stickyTop) => {
        deps.searchController.setStickyTop(stickyTop);
      },
      onExternalViewportChange: (autoWindow, stickyAlreadySynced) => {
        ctx.pendingAutoScrollDelta = 0;
        const nextWinTop = autoWindow.inViewport ? Math.round(autoWindow.top) : -1;
        const deltaY =
          ctx.lastAutoWindowTop >= 0 && nextWinTop >= 0
            ? Math.abs(nextWinTop - ctx.lastAutoWindowTop)
            : 0;
        if (deltaY > 0) {
          if (deltaY >= 200) {
            ctx.isFastDragging = true;
            if (!ctx.externalFastScrollClassActive) {
              ctx.dom.rootEl.classList.add("ut-fast-scrolling");
              ctx.externalFastScrollClassActive = true;
            }
            if (ctx.virtualEngine.isDynamicHeight) {
              ctx.suppressAnchorCompensationUntil = performance.now() + 180;
            }
          }
          // 仅在快滚态且有实质滚动位移（>= 16px）时调度/续期恢复定时器，普通慢速滚轮不挂定时器
          if (
            (ctx.isFastDragging || ctx.externalFastScrollClassActive) &&
            (ctx.scrollIdleTimer === null || deltaY >= 16)
          ) {
            if (ctx.scrollIdleTimer !== null) {
              window.clearTimeout(ctx.scrollIdleTimer);
            }
            ctx.scrollIdleTimer = window.setTimeout(this.handleScrollIdle, 100);
          }
        }
        ctx.externalAutoWindow = autoWindow;
        try {
          deps.renderSync(stickyAlreadySynced);
        } finally {
          ctx.externalAutoWindow = null;
        }
      },
    });

    this.scrollbarY = new OverlayScrollbar({
      axis: "y",
      container: ctx.dom.rootEl,
      onScroll: (nextOffset, fromDrag) => {
        this.stopTouchInertia();
        this.applyVerticalScroll(nextOffset, fromDrag, !fromDrag);
      },
      onDragStateChange: (dragging) => {
        if (dragging) {
          this.stopTouchInertia();
          if (ctx.virtualEngine.isDynamicHeight) {
            ctx.isFastDragging = true;
            ctx.suppressAnchorCompensationUntil = performance.now() + 180;
          }
          return;
        }
        if (!ctx.virtualEngine.isDynamicHeight) {
          if (!ctx.destroyed) {
            ctx.forceRender = true;
            deps.scheduleRender();
          }
          return;
        }
        ctx.suppressAnchorCompensationUntil = performance.now() + 120;
        if (ctx.scrollIdleTimer === null && !ctx.destroyed) {
          this.handleScrollIdle();
        } else if (!ctx.destroyed) {
          ctx.forceRender = true;
          deps.scheduleRender();
        }
      },
    });

    this.scrollbarX = new OverlayScrollbar({
      axis: "x",
      container: ctx.dom.rootEl,
      onScroll: (nextOffset) => {
        ctx.currentScrollLeft = nextOffset;
        ctx.dom.viewportEl.scrollLeft = nextOffset;
        this.scrollbarX.showActivity();
        deps.scheduleRender();
        ctx.emit("scroll", {
          scrollTop: ctx.virtualScrollTop,
          scrollLeft: ctx.currentScrollLeft,
        });
      },
    });

    this.scrollInteraction = new GridScrollInteraction({
      viewportEl: ctx.dom.viewportEl,
      bodyEl: ctx.dom.bodyEl,
      getViewportWidth: () => ctx.viewportWidth,
      getTotalWidth: () => ctx.columnModel.totalWidth,
      getBodyViewportHeight: ctx.getBodyViewportHeight,
      getMaxScrollTop: ctx.getMaxScrollTop,
      getVirtualScrollTop: () => ctx.virtualScrollTop,
      getCurrentScrollLeft: () => ctx.currentScrollLeft,
      getLastRenderedScrollLeft: () => ctx.lastRenderedScrollLeft,
      setHorizontalOffset: (nextLeft) => {
        ctx.currentScrollLeft = nextLeft;
      },
      applyVerticalScroll: this.applyVerticalScroll,
      renderSync: () => deps.renderSync(),
      scheduleRender: deps.scheduleRender,
      showScrollbarXActivity: () => this.scrollbarX.showActivity(),
      emitScroll: (scrollTop, scrollLeft) => ctx.emit("scroll", { scrollTop, scrollLeft }),
    });
  }

  readonly isYDragging = (): boolean => this.scrollbarY.isDragging();

  readonly shouldCompensateScrollTop = (): boolean =>
    !this.isYDragging() &&
    !this.ctx.isFastDragging &&
    performance.now() >= this.ctx.suppressAnchorCompensationUntil;

  readonly stopTouchInertia = (): void => {
    this.scrollInteraction.stopInertia();
  };

  readonly resetFastScrollState = (): void => {
    const { ctx } = this;
    if (ctx.scrollIdleTimer !== null) {
      window.clearTimeout(ctx.scrollIdleTimer);
      ctx.scrollIdleTimer = null;
    }
    ctx.isFastDragging = false;
    if (ctx.externalFastScrollClassActive) {
      ctx.dom.rootEl.classList.remove("ut-fast-scrolling");
      ctx.externalFastScrollClassActive = false;
    }
  };

  readonly handleScrollIdle = (): void => {
    const { ctx, deps } = this;
    ctx.scrollIdleTimer = null;
    if (ctx.destroyed) return;
    const wasFastDragging = ctx.isFastDragging;
    ctx.isFastDragging = false;
    if (ctx.externalFastScrollClassActive) {
      ctx.dom.rootEl.classList.remove("ut-fast-scrolling");
      ctx.externalFastScrollClassActive = false;
    }
    if (wasFastDragging) {
      ctx.forceRender = true;
      deps.scheduleRender();
    }
    if (ctx.virtualEngine.isDynamicHeight) {
      deps.scheduleUnmeasuredCheck();
    }
  };

  readonly applyVerticalScroll = (nextTop: number, fromDrag: boolean, immediate = true): void => {
    const { ctx, deps } = this;
    if (ctx.destroyed) return;
    const clampedTop = clamp(nextTop, 0, ctx.getMaxScrollTop());
    if (clampedTop === ctx.virtualScrollTop && !immediate) return;
    const deltaY = Math.abs(clampedTop - ctx.virtualScrollTop);
    ctx.virtualScrollTop = clampedTop;

    if (ctx.virtualEngine.isDynamicHeight) {
      if (fromDrag || deltaY >= 150) {
        ctx.isFastDragging = true;
        ctx.suppressAnchorCompensationUntil = performance.now() + 180;
      }

      if (fromDrag || deltaY >= 150 || ctx.isFastDragging) {
        if (ctx.scrollIdleTimer !== null) {
          window.clearTimeout(ctx.scrollIdleTimer);
        }
        ctx.scrollIdleTimer = window.setTimeout(this.handleScrollIdle, 140);
      }
    }

    this.scrollbarY.showActivity();
    if (immediate) {
      deps.renderSync();
    } else {
      deps.scheduleRender();
    }
    ctx.emit("scroll", {
      scrollTop: ctx.virtualScrollTop,
      scrollLeft: ctx.currentScrollLeft,
    });
  };

  readonly syncScrollbars = (
    bodyViewportHeight: number,
    totalWidth: number,
    scrollLeft = this.ctx.currentScrollLeft,
  ): void => {
    const { ctx, deps } = this;
    const autoHeightMode = ctx.isAutoHeightMode();
    const virtualHeight = ctx.virtualEngine.getVirtualHeight();
    const hasY = !autoHeightMode && virtualHeight > bodyViewportHeight + 1;
    const hasX = totalWidth > ctx.viewportWidth + 1;
    const yStart = ctx.headerHeight + ctx.pinnedTopHeight + ctx.stickyGroupBarHeight;
    const stickyTopOffset = this.scrollController.getStickyTop();
    const bottomStickyInset = this.scrollController.getBottomStickyInset();
    const paginationBottomInset = this.scrollController.getPaginationBottomInset();
    const xTopOffset = ctx.headerHeight + stickyTopOffset + 1;
    const statusBarH = deps.statusBarRenderer.getHeight();
    const paginationH = deps.paginationController.getHeight();
    const useNativePgSticky =
      statusBarH === 0 && this.scrollController.canUseNativePaginationSticky();
    deps.paginationController.setStickyOffset(
      paginationBottomInset,
      useNativePgSticky,
      this.scrollController.getPaginationStickyOffsetBottom(),
    );
    const bottomBarsH = statusBarH + paginationH;
    const isPaginationStickyActive = paginationH > 0 && paginationBottomInset > 0;
    deps.statusBarRenderer.setStickyOffset(isPaginationStickyActive ? paginationBottomInset : 0);
    const xBottomBase = isPaginationStickyActive
      ? paginationBottomInset + bottomBarsH
      : bottomBarsH;
    const isBottomSticky =
      ctx.scrollbarXPosition === "bottom" &&
      (bottomStickyInset > bottomBarsH || isPaginationStickyActive);
    const xBottomOffset = Math.max(bottomBarsH, bottomStickyInset, xBottomBase);
    const yInsetEnd =
      ctx.scrollbarXPosition === "top"
        ? Math.max(ctx.pinnedBottomHeight + bottomBarsH + 3, bottomStickyInset + 3)
        : Math.max(ctx.pinnedBottomHeight + bottomBarsH + 3, xBottomOffset + (hasX ? 13 : 3));

    this.scrollbarY.update({
      scrollOffset: ctx.virtualScrollTop,
      contentSize: virtualHeight,
      viewportSize: autoHeightMode ? virtualHeight : bodyViewportHeight,
      insetStart:
        ctx.viewportTopOffset +
        yStart +
        (ctx.scrollbarXPosition === "top" && hasX ? 14 : 3) +
        stickyTopOffset,
      insetEnd: yInsetEnd,
      trackSize:
        ctx.viewportTopOffset + yStart + bodyViewportHeight + ctx.pinnedBottomHeight + bottomBarsH,
    });

    this.scrollbarX.update({
      scrollOffset: scrollLeft,
      contentSize: totalWidth,
      viewportSize: ctx.viewportWidth,
      insetStart: isBottomSticky ? 0 : 3,
      insetEnd: isBottomSticky ? 0 : hasY ? 14 : 3,
      trackSize: ctx.viewportWidth,
      position: ctx.scrollbarXPosition,
      crossAxisOffset: ctx.scrollbarXPosition === "top" ? xTopOffset : xBottomOffset,
      sticky: isBottomSticky,
    });
  };

  /** 展开/折叠行、分组或树节点前后保持被操作行在视口内的纵坐标静止（原地展开零跳动） */
  readonly anchorScrollAfterRebuild = (
    beforeIdx: number | undefined,
    runRebuild: () => void,
    findAfterIdx: () => number | undefined,
  ): void => {
    const { ctx } = this;
    const beforeLocalY =
      beforeIdx !== undefined ? ctx.virtualEngine.getRowLocalY(beforeIdx, ctx.virtualScrollTop) : null;
    runRebuild();
    const afterIdx = findAfterIdx();
    if (beforeLocalY !== null && afterIdx !== undefined) {
      ctx.virtualScrollTop = clamp(
        ctx.virtualEngine.getRowTop(afterIdx) - beforeLocalY,
        0,
        ctx.getMaxScrollTop(),
      );
    }
  };

  readonly resetScrollTopForPagination = (): void => {
    if (!this.deps.paginationController.isAutoScrollTopEnabled()) return;
    this.ctx.virtualScrollTop = 0;
    if (this.ctx.isAutoHeightMode()) {
      this.scrollController.scrollToRootTopIfNeeded();
    }
  };

  scrollToCell(rowKey?: RowKey | null, colId?: string): void {
    const { ctx, deps } = this;
    if (ctx.destroyed) return;
    this.stopTouchInertia();
    if (rowKey !== undefined && rowKey !== null) {
      const rowIndex = ctx.rowIndexMap.get(rowKey);
      if (rowIndex !== undefined) {
        const virtualTop = ctx.virtualEngine.getRowTop(rowIndex);
        if (ctx.isAutoHeightMode()) {
          this.scrollController.scrollToBodyOffset(virtualTop);
        } else {
          ctx.virtualScrollTop = clamp(virtualTop, 0, ctx.getMaxScrollTop());
          ctx.suppressAnchorCompensationUntil = performance.now() + 180;
        }
      }
    }
    if (colId) {
      const colOffset = ctx.columnModel.getColumnOffset(colId);
      if (colOffset !== null) {
        const maxLeft = Math.max(0, ctx.columnModel.totalWidth - ctx.viewportWidth);
        const nextLeft = clamp(colOffset - ctx.columnModel.leftTotalWidth, 0, maxLeft);
        ctx.currentScrollLeft = nextLeft;
        ctx.dom.viewportEl.scrollLeft = nextLeft;
      }
    }
    ctx.forceRender = true;
    deps.renderSync();
  }

  getScrollPosition(): { scrollTop: number; scrollLeft: number } {
    return {
      scrollTop: this.ctx.virtualScrollTop,
      scrollLeft: this.ctx.currentScrollLeft,
    };
  }

  setScrollPosition(pos: { scrollTop?: number; scrollLeft?: number }): void {
    const { ctx, deps } = this;
    if (ctx.destroyed) return;
    this.stopTouchInertia();
    if (pos.scrollLeft !== undefined) {
      const maxLeft = Math.max(0, ctx.columnModel.totalWidth - ctx.viewportWidth);
      const nextLeft = clamp(pos.scrollLeft, 0, maxLeft);
      ctx.currentScrollLeft = nextLeft;
      ctx.dom.viewportEl.scrollLeft = nextLeft;
      this.scrollbarX.showActivity();
    }
    if (pos.scrollTop !== undefined) {
      this.applyVerticalScroll(pos.scrollTop, false);
      return;
    }
    deps.renderSync();
  }

  restoreScrollMemory(): void {
    const { ctx } = this;
    const stickyCfgObj = isObject(ctx.options.stickyHeader) ? ctx.options.stickyHeader : undefined;
    if (stickyCfgObj?.rememberScrollKey) {
      const saved = ScrollController.loadMemory(stickyCfgObj.rememberScrollKey);
      if (saved) {
        ctx.virtualScrollTop = clamp(saved.scrollTop, 0, ctx.getMaxScrollTop());
        const maxLeft = Math.max(0, ctx.columnModel.totalWidth - ctx.viewportWidth);
        ctx.currentScrollLeft = clamp(saved.scrollLeft, 0, maxLeft);
      }
    }
  }

  saveScrollMemory(): void {
    const { ctx } = this;
    const destroyStickyCfg = isObject(ctx.currentStickyHeader) ? ctx.currentStickyHeader : undefined;
    if (destroyStickyCfg?.rememberScrollKey) {
      ScrollController.saveMemory(destroyStickyCfg.rememberScrollKey, {
        scrollTop: ctx.virtualScrollTop,
        scrollLeft: ctx.dom.viewportEl.scrollLeft || ctx.currentScrollLeft,
      });
    }
  }

  destroy(): void {
    this.stopTouchInertia();
    this.resetFastScrollState();
    this.scrollInteraction.destroy();
    this.scrollController.destroy();
    this.scrollbarY.destroy();
    this.scrollbarX.destroy();
  }
}

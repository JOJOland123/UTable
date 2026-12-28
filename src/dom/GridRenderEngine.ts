import { clamp, isFunction, isNumber, type RowKey } from "../core";
import type { CellRenderBridge } from "./CellPool";
import type { CellTooltipController } from "./CellTooltipController";
import type { ErrorTooltipController } from "./ErrorTooltipController";
import type { FilterPopoverController } from "./FilterPopoverController";
import type { FocusExpandController } from "./FocusExpandController";
import type { GridContext } from "./GridContext";
import type { GridScrollCoordinator } from "./GridScrollCoordinator";
import type { GridSearchController } from "./GridSearchController";
import type { HeaderRenderer } from "./HeaderRenderer";
import type { PinnedRowRenderer } from "./PinnedRowRenderer";
import type { RangeSelectionController } from "./RangeSelectionController";
import type { PooledRow, RowPool } from "./RowPool";
import type { AutoViewportWindow } from "./ScrollController";
import type { SpanLayerRenderer } from "./SpanLayerRenderer";

/** 单条实测行高条目 */
export interface RowHeightMeasurement<Row> {
  rowIndex: number;
  generation: number;
  height: number;
  slot: PooledRow<Row>;
  hadLockedHeight?: boolean;
}

/** GridRenderEngine 外部协作者集合 */
export interface GridRenderEngineDeps<Row> {
  rowPool: RowPool<Row>;
  pinnedRowRenderer: PinnedRowRenderer<Row>;
  spanLayerRenderer: SpanLayerRenderer<Row> | null;
  errorTooltipController: ErrorTooltipController;
  cellTooltipController: CellTooltipController<Row>;
  searchController: GridSearchController<Row>;
}

/** 延迟装配的交互与滚动协作者引用（构造后绑定一次，避免渲染热路径重复调用闭包 getter） */
export interface GridRenderEngineCollaborators<Row> {
  scrollCoordinator: GridScrollCoordinator<Row>;
  headerRenderer: HeaderRenderer<Row>;
  rangeController: RangeSelectionController<Row>;
  filterPopoverController: FilterPopoverController<Row>;
  focusExpandController: FocusExpandController<Row>;
  cellBridge: CellRenderBridge<Row>;
}

/**
 * 表格核心渲染引擎：
 * 负责 renderSync 主渲染周期、FrameScheduler 调度、视口尺寸同步、吸顶分组条、空态渲染
 * 以及动态行高 ResizeObserver / 首屏未测行的统一回写与锚点防跳动补偿。
 */
export class GridRenderEngine<Row> {
  private readonly ctx: GridContext<Row>;
  private readonly deps: GridRenderEngineDeps<Row>;
  private scrollCoordinator!: GridScrollCoordinator<Row>;
  private headerRenderer!: HeaderRenderer<Row>;
  private rangeController!: RangeSelectionController<Row>;
  private filterPopoverController!: FilterPopoverController<Row>;
  private focusExpandController!: FocusExpandController<Row>;
  private cellBridge!: CellRenderBridge<Row>;
  private viewportResizeObserver: ResizeObserver | null = null;
  private isRendering = false;
  private rerunRequested = false;

  constructor(ctx: GridContext<Row>, deps: GridRenderEngineDeps<Row>) {
    this.ctx = ctx;
    this.deps = deps;
  }

  /** 装配后期构造完成的滚动与交互协作者引用 */
  attachCollaborators(collaborators: GridRenderEngineCollaborators<Row>): void {
    this.scrollCoordinator = collaborators.scrollCoordinator;
    this.headerRenderer = collaborators.headerRenderer;
    this.rangeController = collaborators.rangeController;
    this.filterPopoverController = collaborators.filterPopoverController;
    this.focusExpandController = collaborators.focusExpandController;
    this.cellBridge = collaborators.cellBridge;
  }

  /** 清除指定行已缓存的自动实测行高（保留手工拖拽定高） */
  readonly invalidateMeasuredRow = (renderIdx: number | undefined, rowKey: RowKey): void => {
    const { ctx, deps } = this;
    if (!ctx.manualRowHeightKeys.has(rowKey)) {
      ctx.measuredHeightByKey.delete(rowKey);
    }
    if (ctx.virtualEngine.isDynamicHeight && renderIdx !== undefined) {
      ctx.virtualEngine.invalidateRow(renderIdx);
      deps.rowPool.clearMinHeights([rowKey]);
    }
  };

  /** 列宽变化或溢出省略策略变化后清空自动测量的行高缓存（保留用户手动拖拽的行高） */
  readonly invalidateAutoRowHeights = (): void => {
    const { ctx, deps } = this;
    if (!ctx.virtualEngine.isDynamicHeight) return;
    for (const key of ctx.measuredHeightByKey.keys()) {
      if (!ctx.manualRowHeightKeys.has(key)) ctx.measuredHeightByKey.delete(key);
    }
    ctx.virtualEngine.invalidateAllMeasured(
      ctx.manualRowHeightKeys.size > 0
        ? (idx) => {
            const item = ctx.getDataAtRenderIndex(idx);
            return Boolean(item && ctx.manualRowHeightKeys.has(item.rowKey));
          }
        : undefined,
    );
    deps.rowPool.clearMinHeights(
      undefined,
      ctx.manualRowHeightKeys.size > 0 ? (key) => ctx.manualRowHeightKeys.has(key) : undefined,
    );
  };

  /**
   * 统一处理实测行高回写与视口锚点补偿（同时服务 ResizeObserver 批量回测与 rAF 未测行回测）。
   */
  readonly applyRowHeightMeasurements = (
    measurements: ReadonlyArray<RowHeightMeasurement<Row>>,
    mode: "resize-observer" | "unmeasured-check",
  ): void => {
    const { ctx } = this;
    const scroll = this.scrollCoordinator;
    if (ctx.destroyed || scroll.isYDragging() || ctx.isFastDragging) return;
    if (measurements.length === 0) return;

    const prevMaxScroll = ctx.getMaxScrollTop();
    const wasAtBottom = prevMaxScroll > 0 && ctx.virtualScrollTop >= prevMaxScroll - 2;
    const allowConverge = mode === "resize-observer";
    let totalScrollDelta = 0;
    let hasChanges = false;

    for (let i = 0; i < measurements.length; i++) {
      const item = measurements[i]!;
      if (item.slot.generation !== item.generation) continue;
      if (item.slot.boundRowKey !== null) {
        if (ctx.manualRowHeightKeys.has(item.slot.boundRowKey)) continue;
        ctx.measuredHeightByKey.set(item.slot.boundRowKey, Math.round(item.height));
      }
      const res = ctx.virtualEngine.applyMeasuredHeight(
        item.rowIndex,
        item.height,
        ctx.lastAnchorRowIndex,
        allowConverge,
      );
      if (res.delta !== 0 || res.converged || (mode === "unmeasured-check" && item.hadLockedHeight)) {
        hasChanges = true;
      }
      if (mode === "resize-observer") {
        if (res.delta !== 0 || res.converged) {
          totalScrollDelta += res.scrollDelta;
        }
      } else {
        totalScrollDelta += res.scrollDelta;
      }
    }

    if (mode === "resize-observer" && !hasChanges) return;

    if (ctx.isAutoHeightMode()) {
      if (totalScrollDelta !== 0 && scroll.shouldCompensateScrollTop()) {
        scroll.scrollController.adjustScrollBy(totalScrollDelta);
        scroll.scrollController.adjustStickyTopBy(totalScrollDelta);
        ctx.pendingAutoScrollDelta += totalScrollDelta;
        scroll.scrollController.scheduleSync();
      }
    } else if (wasAtBottom) {
      ctx.virtualScrollTop = ctx.getMaxScrollTop();
      if (mode === "unmeasured-check") hasChanges = true;
    } else if (totalScrollDelta !== 0 && scroll.shouldCompensateScrollTop()) {
      ctx.virtualScrollTop = clamp(ctx.virtualScrollTop + totalScrollDelta, 0, ctx.getMaxScrollTop());
    }

    if (mode === "resize-observer") {
      ctx.forceRender = true;
      this.scheduleRender();
    } else if (hasChanges) {
      // 仅当实测引发坐标变化或释放了拖拽行锁时，在同一 rAF 内同步更新坐标
      ctx.forceRender = true;
      this.renderSync();
    }
  };

  readonly scheduleUnmeasuredCheck = (): void => {
    const { ctx, deps } = this;
    if (ctx.destroyed || ctx.measurePending) return;
    ctx.measurePending = true;
    ctx.scheduler.scheduleMeasure(() => {
      ctx.measurePending = false;
      const scroll = this.scrollCoordinator;
      if (ctx.destroyed || !ctx.virtualEngine.isDynamicHeight || scroll.isYDragging() || ctx.isFastDragging) {
        return;
      }
      const measurements = deps.rowPool.collectUnmeasuredHeights(
        (idx) => ctx.virtualEngine.isRowMeasured(idx),
        ctx.manualRowHeightKeys.size > 0 ? (key) => ctx.manualRowHeightKeys.has(key) : undefined,
      );
      this.applyRowHeightMeasurements(measurements, "unmeasured-check");
    });
  };

  readonly scheduleRender = (): void => {
    const { ctx } = this;
    if (ctx.destroyed || ctx.renderPending) return;
    ctx.renderPending = true;
    ctx.scheduler.scheduleMutate(() => {
      if (!ctx.renderPending) return;
      this.renderSync();
    });
  };

  readonly syncStickyGroupBar = (anchorRowIndex: number): void => {
    const { ctx } = this;
    const { stickyGroupEl, stickyGroupBarInner, stickyGroupTitleNode, stickyGroupAggEl } = ctx.dom;

    if (!ctx.groupModel.isActive() || !ctx.groupModel.isStickyHeaderEnabled()) {
      if (ctx.stickyGroupBarHeight !== 0 || stickyGroupEl.style.display !== "none") {
        stickyGroupEl.style.display = "none";
        ctx.stickyGroupBarHeight = 0;
        ctx.activeStickyGroupKey = null;
        ctx.lastStickyGroupKey = null;
      }
      return;
    }

    const info = ctx.groupModel.findActiveStickyGroup(anchorRowIndex);
    const show = Boolean(info && anchorRowIndex > info.renderIndex);
    if (!show || !info) {
      if (stickyGroupEl.style.display !== "none") {
        stickyGroupEl.style.display = "none";
        ctx.stickyGroupBarHeight = 0;
        ctx.activeStickyGroupKey = null;
        ctx.lastStickyGroupKey = null;
      }
      return;
    }

    ctx.stickyGroupBarHeight = ctx.groupModel.getGroupRowHeight();
    if (stickyGroupEl.style.display !== "") {
      stickyGroupEl.style.display = "";
      stickyGroupEl.style.height = `${ctx.stickyGroupBarHeight}px`;
    }
    ctx.activeStickyGroupKey = info.header.groupKey;
    if (ctx.lastStickyGroupKey !== info.header.groupKey) {
      ctx.lastStickyGroupKey = info.header.groupKey;
      stickyGroupBarInner.style.paddingLeft = `${12 + info.header.level * 18}px`;
      if (stickyGroupTitleNode.nodeValue !== info.header.label) {
        stickyGroupTitleNode.nodeValue = info.header.label;
      }
      const entriesAgg = Object.entries(info.header.aggValues);
      if (entriesAgg.length === 0) {
        if (stickyGroupAggEl.childElementCount > 0) stickyGroupAggEl.textContent = "";
      } else {
        while (stickyGroupAggEl.children.length < entriesAgg.length) {
          const pill = document.createElement("span");
          pill.className = "ut-group-agg-pill";
          pill.appendChild(document.createTextNode(""));
          stickyGroupAggEl.appendChild(pill);
        }
        for (let a = 0; a < stickyGroupAggEl.children.length; a++) {
          const pill = stickyGroupAggEl.children[a] as HTMLElement;
          const pair = entriesAgg[a];
          if (!pair) {
            pill.style.display = "none";
          } else {
            pill.style.display = "";
            const txt = `${pair[0]}: ${String(pair[1])}`;
            const tn = pill.firstChild;
            if (tn && tn.nodeType === 3 && tn.nodeValue !== txt) {
              tn.nodeValue = txt;
            }
          }
        }
      }
    }
  };

  readonly syncEmptyState = (isEmptyNow: boolean): void => {
    const { ctx } = this;
    if (ctx.destroyed) return;
    const { emptyEl, bodyEl } = ctx.dom;

    if (!isEmptyNow) {
      if (!emptyEl.hidden) {
        emptyEl.hidden = true;
      }
      if (bodyEl.style.minHeight !== "") {
        bodyEl.style.minHeight = "";
      }
      if (ctx.emptyMounted && ctx.options.emptyRenderer && !ctx.options.emptyRenderer.reuseOnRecycle) {
        ctx.options.emptyRenderer.unmount?.(emptyEl);
        emptyEl.textContent = "";
        ctx.emptyMounted = false;
      }
      ctx.emptyLastKey = "";
      return;
    }

    const filtered = ctx.filterModel.hasActiveFilters();
    if (bodyEl.style.minHeight !== "180px") {
      bodyEl.style.minHeight = "180px";
    }
    if (emptyEl.hidden) {
      emptyEl.hidden = false;
    }

    if (ctx.options.emptyRenderer) {
      const params = { filtered, grid: ctx.grid };
      if (ctx.emptyMounted && ctx.options.emptyRenderer.reuseOnRecycle) {
        ctx.options.emptyRenderer.update?.(emptyEl, params);
      } else {
        if (ctx.emptyMounted) {
          ctx.options.emptyRenderer.unmount?.(emptyEl);
          ctx.emptyMounted = false;
        }
        if (ctx.destroyed) return;
        emptyEl.textContent = "";
        ctx.emptyMounted = true;
        ctx.options.emptyRenderer.mount(emptyEl, params);
      }
      return;
    }

    const msg = filtered ? ctx.currentLocale.emptyFilteredText : ctx.currentLocale.emptyText;
    const key = `${filtered ? 1 : 0}|${msg}`;
    if (ctx.emptyLastKey !== key) {
      ctx.emptyLastKey = key;
      emptyEl.innerHTML =
        '<div class="ut-empty-box">' +
        '<svg class="ut-empty-icon" viewBox="0 0 48 48" width="40" height="40" aria-hidden="true">' +
        '<rect x="7" y="10" width="34" height="28" rx="4" fill="none" stroke="currentColor" stroke-width="2" opacity="0.55"/>' +
        '<path d="M7 18h34M16 10v28M23 26h11M23 32h7" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" opacity="0.45"/>' +
        "</svg>" +
        `<span class="ut-empty-text"></span>` +
        "</div>";
      const span = emptyEl.querySelector(".ut-empty-text");
      if (span) span.textContent = msg;
    }
  };

  readonly renderSync = (stickyAlreadySynced = false): void => {
    const { ctx } = this;
    if (ctx.destroyed) return;
    if (this.isRendering) {
      this.rerunRequested = true;
      ctx.forceRender = true;
      return;
    }
    this.isRendering = true;
    let pass = 0;
    let needsFollowUp = false;
    try {
      do {
        this.rerunRequested = false;
        this.renderPass(pass === 0 ? stickyAlreadySynced : false);
        pass += 1;
      } while (this.rerunRequested && !ctx.destroyed && pass < 4);
      needsFollowUp = this.rerunRequested && !ctx.destroyed;
    } finally {
      this.isRendering = false;
      this.rerunRequested = false;
    }
    if (needsFollowUp) {
      ctx.forceRender = true;
      this.scheduleRender();
    }
  };

  private renderPass(stickyAlreadySynced: boolean): void {
    const { ctx, deps } = this;
    if (ctx.destroyed) return;
    ctx.renderPending = false;

    const scroll = this.scrollCoordinator;
    const headerRenderer = this.headerRenderer;
    const rangeController = this.rangeController;
    const filterPopoverController = this.filterPopoverController;
    const focusExpandController = this.focusExpandController;
    const cellBridge = this.cellBridge;

    const autoHeightMode = ctx.isAutoHeightMode();
    const totalVirtualHeight = ctx.virtualEngine.getVirtualHeight();
    const renderCount = ctx.getRenderCount();
    const targetBodyH =
      autoHeightMode && renderCount > 0 ? Math.max(1, Math.round(totalVirtualHeight)) : 0;
    // 读写分离：仅在已有高度且非缩小时提前读取外层视口窗口（首帧与高度骤减需先写高度防误裁切/闪白）
    const canReadAutoWindowBeforeResize =
      autoHeightMode &&
      ctx.externalAutoWindow === null &&
      ctx.lastAutoBodyHeight > 0 &&
      targetBodyH >= ctx.lastAutoBodyHeight;
    let autoWindow: AutoViewportWindow | null = canReadAutoWindowBeforeResize
      ? scroll.scrollController.getAutoViewportWindow(totalVirtualHeight)
      : ctx.externalAutoWindow;
    const scrollDelta = ctx.pendingAutoScrollDelta;
    ctx.pendingAutoScrollDelta = 0;
    let autoBodyHeightChanged = false;
    if (autoHeightMode && renderCount > 0) {
      const targetBodyPx = `${targetBodyH}px`;
      let deltaH = 0;
      if (ctx.lastAutoBodyHeightPx !== targetBodyPx) {
        deltaH = ctx.lastAutoBodyHeight > 0 ? targetBodyH - ctx.lastAutoBodyHeight : 0;
        ctx.dom.bodyEl.style.height = targetBodyPx;
        ctx.lastAutoBodyHeightPx = targetBodyPx;
        ctx.lastAutoBodyHeight = targetBodyH;
        autoBodyHeightChanged = true;
        scroll.scrollController.scheduleSync();
      }
      const netBottomDelta = deltaH - scrollDelta;
      if (netBottomDelta !== 0) {
        scroll.scrollController.adjustBottomInsetsBy(netBottomDelta);
      }
    } else if (ctx.lastAutoBodyHeightPx !== "") {
      ctx.dom.bodyEl.style.height = "";
      ctx.lastAutoBodyHeightPx = "";
      ctx.lastAutoBodyHeight = 0;
      autoBodyHeightChanged = true;
      scroll.scrollController.scheduleSync();
    } else if (scrollDelta !== 0) {
      scroll.scrollController.adjustBottomInsetsBy(-scrollDelta);
    }
    if (autoHeightMode && autoWindow === null) {
      autoWindow = scroll.scrollController.getAutoViewportWindow(totalVirtualHeight);
    }

    const bodyViewportHeight = ctx.getBodyViewportHeight();
    const scrollLeft = ctx.currentScrollLeft;

    const totalWidth = ctx.columnModel.totalWidth;
    const maxScrollLeft = Math.max(0, totalWidth - ctx.viewportWidth);
    const scrolledLeft = scrollLeft > 1;
    const scrolledRight = maxScrollLeft - scrollLeft > 1;

    if (scrolledLeft !== ctx.lastScrolledLeft) {
      ctx.dom.rootEl.classList.toggle("is-scrolled-left", scrolledLeft);
      ctx.lastScrolledLeft = scrolledLeft;
    }
    if (scrolledRight !== ctx.lastScrolledRight) {
      ctx.dom.rootEl.classList.toggle("is-scrolled-right", scrolledRight);
      ctx.lastScrolledRight = scrolledRight;
    }

    const avgRowHeight = Math.max(
      36,
      ctx.virtualEngine.getVirtualHeight() / Math.max(1, ctx.getRenderCount()),
    );
    const overscan =
      (scroll.isYDragging() || ctx.isFastDragging) && !ctx.options.spanMethod
        ? 1
        : Math.max(2, Math.min(autoHeightMode ? 5 : 4, Math.ceil(220 / avgRowHeight)));
    const yRange =
      autoWindow && !autoWindow.inViewport
        ? {
            startIndex: 0,
            endIndex: -1,
            virtualScrollTop: 0,
            anchorRowIndex: 0,
            anchorOffset: 0,
          }
        : ctx.virtualEngine.computeYRangeDirect(
            autoWindow ? autoWindow.top : ctx.virtualScrollTop,
            autoWindow ? autoWindow.height : bodyViewportHeight,
            overscan,
          );
    if (!autoHeightMode) {
      ctx.virtualScrollTop = yRange.virtualScrollTop;
    }
    const localOffsetBase = autoHeightMode ? 0 : yRange.virtualScrollTop;
    const activeWindowTop = autoWindow
      ? autoWindow.inViewport
        ? Math.round(autoWindow.top)
        : -1
      : ctx.virtualScrollTop;
    ctx.lastAnchorRowIndex = yRange.anchorRowIndex;

    const xRange = ctx.columnModel.getVisibleCenterRange(scrollLeft, ctx.viewportWidth || 1000, 2);

    const layoutVersion = ctx.layoutVersion;
    const dataVersion = ctx.dataVersion;
    const sortVersion = ctx.sortVersion;
    const filterVersion = ctx.filterVersion;
    const selectionVersion = ctx.selectionVersion;
    const rangeVersion = rangeController.getVersion();
    const pinnedVersion = ctx.pinnedVersion;

    const yRangeChanged = yRange.startIndex !== ctx.lastStartRow || yRange.endIndex !== ctx.lastEndRow;
    const xRangeChanged = xRange.startIndex !== ctx.lastStartCol || xRange.endIndex !== ctx.lastEndCol;
    const layoutChanged = layoutVersion !== ctx.lastLayoutVersion;
    const dataChanged = dataVersion !== ctx.lastDataVersion;
    const sortChanged = sortVersion !== ctx.lastSortVersion;
    const filterChanged = filterVersion !== ctx.lastFilterVersion;
    const selectionChanged = selectionVersion !== ctx.lastSelectionVersion;
    const rangeChanged = rangeVersion !== ctx.lastRangeVersion;
    const pinnedChanged = pinnedVersion !== ctx.lastPinnedVersion;
    const scrollTopChanged = autoHeightMode
      ? activeWindowTop !== ctx.lastAutoWindowTop
      : ctx.virtualScrollTop !== ctx.lastRenderedScrollTop;

    // 滚动热路径短路：可见区间与版本均未变化时，仅轻量同步局部 Y 偏移、框选态与滑块位置
    if (
      !ctx.forceRender &&
      !yRangeChanged &&
      !xRangeChanged &&
      !layoutChanged &&
      !dataChanged &&
      !sortChanged &&
      !filterChanged &&
      !selectionChanged &&
      !pinnedChanged
    ) {
      if (scrollTopChanged || scrollLeft !== ctx.lastRenderedScrollLeft) {
        focusExpandController.onScroll();
        filterPopoverController.close();
        deps.errorTooltipController.hide();
        deps.cellTooltipController.onScroll();
      }
      this.syncStickyGroupBar(yRange.anchorRowIndex);
      if (rangeChanged) {
        deps.rowPool.updateRangeClassesOnly(cellBridge);
        deps.spanLayerRenderer?.updateRangeClassesOnly(cellBridge);
        ctx.lastRangeVersion = rangeVersion;
      }
      if (scrollTopChanged) {
        if (!autoHeightMode) {
          deps.rowPool.updatePositionsOnly((idx) =>
            ctx.virtualEngine.getRowLocalY(idx, localOffsetBase),
          );
          ctx.lastRenderedScrollTop = ctx.virtualScrollTop;
        } else {
          ctx.lastAutoWindowTop = activeWindowTop;
        }
      }
      const scrollLeftChanged = scrollLeft !== ctx.lastRenderedScrollLeft;
      ctx.lastRenderedScrollLeft = scrollLeft;
      if (!stickyAlreadySynced || autoBodyHeightChanged || scrollLeftChanged) {
        scroll.syncScrollbars(bodyViewportHeight, totalWidth, scrollLeft);
      }
      return;
    }

    const scrollLeftChanged = scrollLeft !== ctx.lastRenderedScrollLeft;
    if (scrollTopChanged || scrollLeftChanged) {
      focusExpandController.onScroll();
      filterPopoverController.close();
      deps.errorTooltipController.hide();
      deps.cellTooltipController.onScroll();
    } else if (dataChanged || filterChanged) {
      focusExpandController.onScroll();
      filterPopoverController.close();
      deps.errorTooltipController.hide();
      deps.cellTooltipController.hide();
    }
    this.syncStickyGroupBar(yRange.anchorRowIndex);

    // 仅清除进入本轮的 forceRender 标志；版本快照推迟到所有渲染器完成后再提交，
    // 防止 headerRenderer/pinnedRowRenderer 同步重入中止本轮后，下轮误判 layout/pinned/range 未变更
    ctx.forceRender = false;

    const totalWidthPx = `${totalWidth}px`;
    if (ctx.lastCanvasWidth !== totalWidthPx) {
      ctx.dom.canvasEl.style.width = totalWidthPx;
      ctx.lastCanvasWidth = totalWidthPx;
    }

    const leftCols = ctx.columnModel.getLeftColumns();
    const centerCols = ctx.columnModel.getCenterColumns();
    const rightCols = ctx.columnModel.getRightColumns();
    const headerRowDepth = ctx.showHeaderEnabled ? ctx.columnModel.maxHeaderDepth : 0;
    const totalRenderRows = ctx.getRenderCount();
    const nextAriaRows = String(totalRenderRows + headerRowDepth);
    if (ctx.lastAriaRowCount !== nextAriaRows) {
      ctx.dom.rootEl.setAttribute("aria-rowcount", nextAriaRows);
      ctx.lastAriaRowCount = nextAriaRows;
    }
    const nextAriaCols = String(leftCols.length + centerCols.length + rightCols.length);
    if (ctx.lastAriaColCount !== nextAriaCols) {
      ctx.dom.rootEl.setAttribute("aria-colcount", nextAriaCols);
      ctx.lastAriaColCount = nextAriaCols;
    }

    if (ctx.pendingClearHeaderMinHeight) {
      ctx.pendingClearHeaderMinHeight = false;
      headerRenderer.clearMinHeightLock();
    }
    const shouldRenderHeader =
      xRangeChanged || layoutChanged || sortChanged || filterChanged || selectionChanged;
    if (ctx.showHeaderEnabled && shouldRenderHeader) {
      const maxHeaderDepth = ctx.columnModel.maxHeaderDepth;
      headerRenderer.render({
        totalWidth,
        leftCols,
        centerCols,
        rightCols,
        startCol: xRange.startIndex,
        endCol: xRange.endIndex,
        leftSpacerWidth: xRange.leftSpacerWidth,
        rightSpacerWidth: xRange.rightSpacerWidth,
        sorts: ctx.sorts,
        activeFilterColIds: ctx.filterModel.hasActiveFilters()
          ? ctx.filterModel.getActiveColIdSet()
          : undefined,
        selectionHeaderState: ctx.selectionModel.getState().headerState,
        selectionHeaderDisabled: ctx.selectionModel.getSelectableCount() === 0,
        maxHeaderDepth,
        leftGroups: maxHeaderDepth > 1 ? ctx.columnModel.getHeaderGroups("left") : undefined,
        centerGroups:
          maxHeaderDepth > 1
            ? ctx.columnModel.getHeaderGroups("center", xRange.startIndex, xRange.endIndex)
            : undefined,
        rightGroups: maxHeaderDepth > 1 ? ctx.columnModel.getHeaderGroups("right") : undefined,
      });
      if (ctx.destroyed || this.rerunRequested) return;
    }

    const hasPinnedSection =
      ctx.pinnedTopRows.length > 0 ||
      ctx.pinnedBottomRows.length > 0 ||
      Boolean(ctx.options.showSummary);
    if (hasPinnedSection && (xRangeChanged || layoutChanged || dataChanged || pinnedChanged)) {
      deps.pinnedRowRenderer.render({
        pinnedTopRows: ctx.pinnedTopRows,
        pinnedBottomRows: ctx.pinnedBottomRows,
        showSummary: Boolean(ctx.options.showSummary),
        summaryLabel: ctx.options.summaryLabel ?? "合计",
        dataRows: ctx.displayRows,
        dataVersion,
        layoutVersion,
        totalWidth,
        displayCols: ctx.columnModel.getDisplayColumns(),
        leftCols,
        centerCols,
        rightCols,
        startCol: xRange.startIndex,
        endCol: xRange.endIndex,
        leftSpacerWidth: xRange.leftSpacerWidth,
        rightSpacerWidth: xRange.rightSpacerWidth,
        getRowKey: ctx.getRowKey,
        bridge: cellBridge,
        forceUpdate: layoutChanged || dataChanged || pinnedChanged,
      });
      if (ctx.destroyed || this.rerunRequested) return;
    } else if (!hasPinnedSection && (ctx.pinnedTopHeight > 0 || ctx.pinnedBottomHeight > 0)) {
      deps.pinnedRowRenderer.render({
        pinnedTopRows: [],
        pinnedBottomRows: [],
        showSummary: false,
        summaryLabel: ctx.options.summaryLabel ?? "合计",
        dataRows: ctx.displayRows,
        dataVersion,
        layoutVersion,
        totalWidth,
        displayCols: ctx.columnModel.getDisplayColumns(),
        leftCols,
        centerCols,
        rightCols,
        startCol: xRange.startIndex,
        endCol: xRange.endIndex,
        leftSpacerWidth: xRange.leftSpacerWidth,
        rightSpacerWidth: xRange.rightSpacerWidth,
        getRowKey: ctx.getRowKey,
        bridge: cellBridge,
        forceUpdate: true,
      });
      ctx.pinnedTopHeight = 0;
      ctx.pinnedBottomHeight = 0;
      if (ctx.destroyed || this.rerunRequested) return;
    }

    if (
      !stickyAlreadySynced ||
      autoBodyHeightChanged ||
      scrollLeftChanged ||
      layoutChanged ||
      pinnedChanged
    ) {
      scroll.syncScrollbars(bodyViewportHeight, totalWidth, scrollLeft);
    }

    if (deps.spanLayerRenderer && ctx.options.spanMethod) {
      deps.spanLayerRenderer.render({
        spanMethod: ctx.options.spanMethod,
        rows: ctx.renderedRows,
        entries: ctx.renderEntries,
        startRow: yRange.startIndex,
        endRow: yRange.endIndex,
        totalCount: ctx.getRenderCount(),
        getRowKey: ctx.getRowKey,
        getRowY: (idx) => ctx.virtualEngine.getRowLocalY(idx, localOffsetBase),
        getRowHeight: (idx) => ctx.virtualEngine.getRowHeight(idx),
        leftCols,
        centerCols,
        rightCols,
        startCol: xRange.startIndex,
        endCol: xRange.endIndex,
        leftTotalWidth: ctx.columnModel.leftTotalWidth,
        rightTotalWidth: ctx.columnModel.rightTotalWidth,
        totalWidth,
        getColumnOffset: (colId) => ctx.columnModel.getColumnOffset(colId),
        bridge: cellBridge,
      });
      if (ctx.destroyed || this.rerunRequested) return;
    } else if (deps.spanLayerRenderer) {
      deps.spanLayerRenderer.clear();
    }

    deps.rowPool.renderRange({
      rows: ctx.renderedRows,
      entries: ctx.renderEntries,
      startRow: yRange.startIndex,
      endRow: yRange.endIndex,
      getRowKey: ctx.getRowKey,
      getRowY: (idx) => ctx.virtualEngine.getRowLocalY(idx, localOffsetBase),
      getRowHeight: (idx) => ctx.virtualEngine.getRowHeight(idx),
      isRowMeasured: (idx) => ctx.virtualEngine.isRowMeasured(idx),
      isRowManualHeight: (key) => ctx.manualRowHeightKeys.has(key),
      isFixedDataRowMode: isNumber(ctx.options.rowHeight) || isFunction(ctx.options.rowHeight),
      totalWidth,
      leftCols,
      centerCols,
      rightCols,
      startCol: xRange.startIndex,
      endCol: xRange.endIndex,
      leftSpacerWidth: xRange.leftSpacerWidth,
      rightSpacerWidth: xRange.rightSpacerWidth,
      colLayoutVersion: layoutVersion,
      bridge: cellBridge,
      stripe: ctx.stripeEnabled,
      currentRowKey: ctx.currentRowKey,
      isRowSelected: (key) => ctx.selectionModel.isSelected(key),
      radioRowKey: ctx.selectionModel.getRadioKey(),
      lockHeightDuringDrag: scroll.isYDragging() || ctx.isFastDragging,
      rangeChanged,
      rowResizable: ctx.options.rowResizable,
      rowClassName: ctx.options.rowClassName,
      rowStyle: ctx.options.rowStyle,
      ariaRowOffset: ctx.showHeaderEnabled ? ctx.columnModel.maxHeaderDepth : 0,
      hasSelectionCol: ctx.getSelectionColumnKind() !== null,
      shouldAbort: () => this.rerunRequested,
    });
    if (ctx.destroyed || this.rerunRequested) return;

    this.syncEmptyState(ctx.getRenderCount() === 0);
    if (ctx.destroyed || this.rerunRequested) return;

    // 全部渲染器完整落盘后统一提交已渲染快照，确保中途重入或销毁不会丢失脏标记
    ctx.lastStartRow = yRange.startIndex;
    ctx.lastEndRow = yRange.endIndex;
    ctx.lastStartCol = xRange.startIndex;
    ctx.lastEndCol = xRange.endIndex;
    ctx.lastLayoutVersion = layoutVersion;
    ctx.lastDataVersion = dataVersion;
    ctx.lastSortVersion = sortVersion;
    ctx.lastFilterVersion = filterVersion;
    ctx.lastSelectionVersion = selectionVersion;
    ctx.lastRangeVersion = rangeVersion;
    ctx.lastPinnedVersion = pinnedVersion;
    if (autoHeightMode) {
      ctx.lastAutoWindowTop = activeWindowTop;
    } else {
      ctx.lastRenderedScrollTop = ctx.virtualScrollTop;
    }
    ctx.lastRenderedScrollLeft = scrollLeft;

    deps.errorTooltipController.syncActiveAnchor();

    if (ctx.virtualEngine.isDynamicHeight && !scroll.isYDragging() && !ctx.isFastDragging) {
      this.scheduleUnmeasuredCheck();
    }
    if (deps.searchController.hasMatches()) {
      deps.searchController.scheduleTextHighlightSync();
    }
  };

  readonly syncViewportMetrics = (): boolean => {
    const { ctx, deps } = this;
    const { viewportEl, rootEl, headerEl, bodyEl } = ctx.dom;
    const nextWidth = viewportEl.clientWidth || rootEl.clientWidth;
    const nextViewportTop = viewportEl.offsetTop;
    const measuredHeader = ctx.showHeaderEnabled ? headerEl.offsetHeight : 0;
    const nextHeader = ctx.showHeaderEnabled ? measuredHeader || ctx.headerHeight : 0;
    const nextPinnedTop = deps.pinnedRowRenderer.getTopHeight();
    const nextPinnedBottom = deps.pinnedRowRenderer.getBottomHeight();
    const nextBodyHeight = ctx.isAutoHeightMode()
      ? Math.max(0, Math.round(ctx.virtualEngine.getVirtualHeight()))
      : bodyEl.clientHeight ||
        Math.max(0, viewportEl.clientHeight - nextHeader - nextPinnedTop - nextPinnedBottom);
    const nextViewportHeight =
      nextBodyHeight > 0
        ? nextHeader + nextPinnedTop + nextBodyHeight + nextPinnedBottom
        : viewportEl.clientHeight || rootEl.clientHeight;

    let changed = false;
    if (nextViewportTop !== ctx.viewportTopOffset) {
      ctx.viewportTopOffset = nextViewportTop;
      changed = true;
    }
    const widthChanged = nextWidth > 0 && nextWidth !== ctx.viewportWidth;
    if (widthChanged) {
      ctx.viewportWidth = nextWidth;
      rootEl.style.setProperty("--ut-viewport-w", `${nextWidth}px`);
      ctx.columnModel.layout(ctx.viewportWidth);
      if (ctx.options.fit !== false) {
        this.headerRenderer.clearMinHeightLock();
        ctx.pendingClearHeaderMinHeight = true;
      }
      ctx.layoutVersion += 1;
      changed = true;
    }
    if (nextViewportHeight > 0 && nextViewportHeight !== ctx.viewportHeight) {
      ctx.viewportHeight = nextViewportHeight;
      changed = true;
    }
    if (nextHeader !== ctx.headerHeight && (nextHeader > 0 || !ctx.showHeaderEnabled)) {
      ctx.headerHeight = nextHeader;
      changed = true;
    }
    if (nextPinnedTop !== ctx.pinnedTopHeight) {
      ctx.pinnedTopHeight = nextPinnedTop;
      changed = true;
    }
    if (nextPinnedBottom !== ctx.pinnedBottomHeight) {
      ctx.pinnedBottomHeight = nextPinnedBottom;
      changed = true;
    }
    if (nextBodyHeight > 0 && nextBodyHeight !== ctx.cachedBodyHeight) {
      ctx.cachedBodyHeight = nextBodyHeight;
      changed = true;
    }

    if (changed) {
      this.scrollCoordinator.syncScrollbars(ctx.getBodyViewportHeight(), ctx.columnModel.totalWidth);
    }
    return changed;
  };

  setupResizeObserver(): void {
    const { ctx } = this;
    if (typeof ResizeObserver === "undefined") return;
    this.viewportResizeObserver = new ResizeObserver(() => {
      if (this.syncViewportMetrics()) {
        ctx.forceRender = true;
        this.scheduleRender();
      }
    });
    this.viewportResizeObserver.observe(ctx.dom.viewportEl);
    this.viewportResizeObserver.observe(ctx.dom.headerEl);
    this.viewportResizeObserver.observe(ctx.dom.pinnedTopEl);
    this.viewportResizeObserver.observe(ctx.dom.pinnedBottomEl);
    this.viewportResizeObserver.observe(ctx.dom.bodyEl);
  }

  destroy(): void {
    const { ctx } = this;
    this.viewportResizeObserver?.disconnect();
    this.viewportResizeObserver = null;
    try {
      if (ctx.emptyMounted && ctx.options.emptyRenderer) {
        ctx.options.emptyRenderer.unmount?.(ctx.dom.emptyEl);
      }
    } finally {
      ctx.emptyMounted = false;
      ctx.dom.emptyEl.remove();
    }
  }
}

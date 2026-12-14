import {
  ColumnModel,
  DEFAULT_ROW_HEIGHT,
  FilterModel,
  GroupModel,
  HistoryModel,
  SearchModel,
  SelectionModel,
  TreeModel,
  ValidationModel,
  VirtualEngine,
  clamp,
  getValueByPath,
  mergeLocale,
  setValueByPath,
} from "../core";
import type {
  CellRange,
  ClipboardConfig,
  ClipboardCopyMode,
  ClipboardCopyParams,
  ColumnDef,
  ColumnFilterMap,
  ColumnFilterValue,
  ColumnStateSnapshot,
  ExportMatrix,
  FieldChange,
  FullWidthRowConfig,
  GridEventMap,
  GridInstance,
  GridLocale,
  GridOptions,
  GridPlugin,
  GridTheme,
  GroupConfig,
  HistoryFieldChange,
  HistorySnapshot,
  RowChangeSource,
  RowKey,
  SearchMatch,
  SearchResult,
  SelectionState,
  SortItem,
  StatusBarSummary,
  ValidationErrorMap,
} from "../core";
import type { CellRangeFlags, CellRenderBridge } from "./CellPool";
import { ContextMenuController } from "./ContextMenuController";
import { DragController } from "./DragController";
import { ErrorTooltipController } from "./ErrorTooltipController";
import { FilterPopoverController } from "./FilterPopoverController";
import { FocusExpandController } from "./FocusExpandController";
import { FrameScheduler } from "./FrameScheduler";
import { HeaderRenderer } from "./HeaderRenderer";
import { OverlayScrollbar } from "./OverlayScrollbar";
import { PinnedRowRenderer } from "./PinnedRowRenderer";
import { RowPool } from "./RowPool";
import type { RenderEntry, RowPositionMode } from "./RowPool";
import { ScrollController } from "./ScrollController";
import { SearchBarController } from "./SearchBarController";
import { SpanLayerRenderer } from "./SpanLayerRenderer";
import { StatusBarRenderer } from "./StatusBarRenderer";

let gridSeq = 0;

function compareCellValues(a: unknown, b: unknown): number {
  if (a === b) return 0;
  if (a === null || a === undefined) return -1;
  if (b === null || b === undefined) return 1;
  if (typeof a === "number" && typeof b === "number") return a - b;
  return String(a).localeCompare(String(b), "zh-CN");
}

function isInteractiveElement(target: HTMLElement): boolean {
  const tag = target.tagName;
  if (tag === "INPUT" || tag === "TEXTAREA" || tag === "SELECT" || tag === "BUTTON") {
    return true;
  }
  return Boolean(
    target.closest(
      "[contenteditable], [data-grid-interactive], [data-ut-row-resizer], [data-ut-row-drag-handle]",
    ),
  );
}

function isEditableElement(target: EventTarget | null): boolean {
  if (!(target instanceof HTMLElement)) return false;
  const tag = target.tagName;
  if (tag === "INPUT" || tag === "TEXTAREA" || tag === "SELECT") {
    return true;
  }
  return target.isContentEditable;
}

function canDescendantScrollY(
  target: EventTarget | null,
  boundary: HTMLElement,
  deltaY: number,
): boolean {
  if (deltaY === 0 || !(target instanceof HTMLElement)) return false;
  let el: HTMLElement | null = target;
  while (el && el !== boundary) {
    if (el.scrollHeight > el.clientHeight + 1) {
      const overflowY = getComputedStyle(el).overflowY;
      if (overflowY === "auto" || overflowY === "scroll") {
        const canDown = deltaY > 0 && el.scrollTop + el.clientHeight < el.scrollHeight - 1;
        const canUp = deltaY < 0 && el.scrollTop > 1;
        if (canDown || canUp) return true;
      }
    }
    el = el.parentElement;
  }
  return false;
}

/** 扩展 DOM 实例诊断接口（供 Playground 监控常驻节点数） */
export interface GridRenderDiagnostics {
  totalRows: number;
  totalColumns: number;
  activeDomRows: number;
  activeDomCells: number;
  activeHeaderCells: number;
  virtualHeight: number;
  domHeight: number;
  isScaled: boolean;
}

/** 渲染器附加调试选项 */
export interface CreateGridInternalOptions {
  /** 行池定位模式（默认 transform，支持切 top 验证浏览器合成层表现） */
  rowPositionMode?: RowPositionMode;
}

/**
 * 创建 UTable 纯原生 DOM 表格实例（零框架依赖）。
 * @param container 挂载表格的根 DOM 容器
 * @param options 表格初始化配置项
 * @param internalOptions 可选底层渲染调优参数
 */
export function createGrid<Row = Record<string, unknown>>(
  container: HTMLElement,
  options: GridOptions<Row>,
  internalOptions?: CreateGridInternalOptions,
): GridInstance<Row> & {
  getDiagnostics?: () => GridRenderDiagnostics;
  setRowPositionMode?: (mode: RowPositionMode) => void;
} {
  type EventHandler = GridEventMap<Row>[keyof GridEventMap<Row>];

  const gridId = `utg-${++gridSeq}`;
  const columnModel = new ColumnModel<Row>();
  const virtualEngine = new VirtualEngine<Row>();
  const selectionModel = new SelectionModel<Row>(options.selection);
  const treeModel = new TreeModel<Row>();
  const groupModel = new GroupModel<Row>();
  const filterModel = new FilterModel<Row>(options.defaultFilters);
  const validationModel = new ValidationModel<Row>(options.rowSchema);
  const scheduler = new FrameScheduler();
  groupModel.init(options.grouping);

  const plugins = new Map<string, () => void>();
  const listeners = new Map<keyof GridEventMap<Row>, Set<EventHandler>>();

  let sourceRows: Row[] = [...(options.data ?? [])];
  let displayRows: Row[] = [...sourceRows];
  let renderEntries: RenderEntry<Row>[] | null = null;
  const rowIndexMap = new Map<RowKey, number>();
  const expandedRowKeys = new Set<RowKey>(options.expandable?.defaultExpandedRowKeys ?? []);
  let pinnedTopRows: Row[] = [...(options.pinnedTopRows ?? [])];
  let pinnedBottomRows: Row[] = [...(options.pinnedBottomRows ?? [])];

  const insertedKeys = new Set<RowKey>();
  const updatedRowMap = new Map<RowKey, Row>();
  const originalFieldMap = new Map<RowKey, Map<string, unknown>>();
  const removedRows: Row[] = [];

  let currentRowKey: RowKey | null = null;
  let currentTheme: GridTheme = options.theme ?? "light";
  let currentLocale: GridLocale = mergeLocale(options.locale);
  let currentHeight: number | "auto" | undefined = options.height;
  let stripeEnabled = Boolean(options.stripe);
  let borderMode: "full" | "inner" | "outer" | "none" = options.border ?? "full";
  let sorts: SortItem[] = [];
  let isMaximized = false;
  let destroyed = false;

  // 缓存的容器几何尺寸（仅在初始化和 ResizeObserver 中更新，滚动热路径零 DOM 几何读取）
  let viewportWidth = 0;
  let viewportHeight = 0;
  let headerHeight = 42;
  let pinnedTopHeight = 0;
  let pinnedBottomHeight = 0;
  let stickyGroupBarHeight = 0;
  let cachedBodyHeight = 0;
  let lastAnchorRowIndex = 0;
  let scrollbarXPosition: "bottom" | "top" = options.scrollbarXPosition ?? "bottom";
  let activeStickyGroupKey: RowKey | null = null;
  let lastStickyGroupKey: RowKey | null = null;

  // 渲染版本与脏状态短路标记
  let layoutVersion = 1;
  let dataVersion = 1;
  let sortVersion = 1;
  let filterVersion = 1;
  let selectionVersion = 1;
  let rangeVersion = 1;
  let pinnedVersion = 1;
  let renderPending = false;
  let forceRender = true;
  let lastStartRow = -1;
  let lastEndRow = -2;
  let lastStartCol = -1;
  let lastEndCol = -2;
  let lastLayoutVersion = -1;
  let lastDataVersion = -1;
  let lastSortVersion = -1;
  let lastFilterVersion = -1;
  let lastSelectionVersion = -1;
  let lastRangeVersion = -1;
  let lastPinnedVersion = -1;
  let lastScrolledLeft = false;
  let lastScrolledRight = false;
  let lastCanvasWidth = "";
  let virtualScrollTop = 0;
  let currentScrollLeft = 0;
  let lastRenderedScrollTop = -1;
  let lastRenderedScrollLeft = -1;
  let measurePending = false;
  let isFastDragging = false;
  let scrollIdleTimer: number | null = null;
  let suppressAnchorCompensationUntil = 0;
  /** 记录已被用户通过底边手柄手工固定高度的行主键，避免动态 ResizeObserver 覆盖 */
  const manualRowHeightKeys = new Set<RowKey>();
  /** 按行或渲染槽位主键缓存已实测的内容高度（px，不含 rowGap），用于展开/分组重建时零跳动保留 */
  const measuredHeightByKey = new Map<RowKey, number>();

  const invalidateMeasuredRow = (renderIdx: number | undefined, rowKey: RowKey): void => {
    if (!manualRowHeightKeys.has(rowKey)) {
      measuredHeightByKey.delete(rowKey);
    }
    if (virtualEngine.isDynamicHeight && renderIdx !== undefined) {
      virtualEngine.invalidateRow(renderIdx);
      rowPool.clearMinHeights([rowKey]);
    }
  };

  /**
   * 展开/折叠行、分组或树节点前后保持被操作行在视口内的纵坐标静止（原地展开零跳动）。
   */
  const anchorScrollAfterRebuild = (
    beforeIdx: number | undefined,
    runRebuild: () => void,
    findAfterIdx: () => number | undefined,
  ): void => {
    const beforeLocalY =
      beforeIdx !== undefined ? virtualEngine.getRowLocalY(beforeIdx, virtualScrollTop) : null;
    runRebuild();
    const afterIdx = findAfterIdx();
    if (beforeLocalY !== null && afterIdx !== undefined) {
      virtualScrollTop = clamp(
        virtualEngine.getRowTop(afterIdx) - beforeLocalY,
        0,
        getMaxScrollTop(),
      );
    }
  };

  const findGroupRenderIndex = (targetGroupKey: RowKey): number | undefined => {
    if (!renderEntries) return undefined;
    for (let i = 0; i < renderEntries.length; i++) {
      const entry = renderEntries[i]!;
      if (entry.kind === "group" && entry.item.groupKey === targetGroupKey) {
        return i;
      }
    }
    return undefined;
  };

  const rangeEnabled = options.rangeSelection !== false;
  const normalizeClipboardConfig = (
    cfg: boolean | ClipboardConfig<Row> | undefined,
  ): ClipboardConfig<Row> =>
    typeof cfg === "object" && cfg !== null
      ? { ...cfg, enabled: cfg.enabled !== false, allowPaste: cfg.allowPaste !== false }
      : { enabled: cfg !== false, allowPaste: cfg !== false };
  let clipboardCfg: ClipboardConfig<Row> = normalizeClipboardConfig(options.clipboard);

  interface RangePoint {
    rowIndex: number;
    colIndex: number;
    rowKey: RowKey;
  }
  let rangeAnchor: RangePoint | null = null;
  let rangeEnd: RangePoint | null = null;
  let isRangeDragging = false;
  let rangeAutoScrollRaf: number | null = null;
  let lastRangePointer: { x: number; y: number } | null = null;
  let copyFlashTimer: number | null = null;
  const visibleColIndexMap = new Map<string, number>();
  let visibleColMapVersion = -1;

  let touchStartY = 0;
  let touchLastY = 0;
  let touchLastTime = 0;
  let touchVelocityY = 0;
  let touchActive = false;
  let touchInertiaRaf: number | null = null;

  const undoRedoObj = typeof options.undoRedo === "object" ? options.undoRedo : undefined;
  const undoRedoEnabled = Boolean(
    options.undoRedo && (options.undoRedo === true || options.undoRedo.enabled !== false),
  );
  const showDirtyIndicator = undoRedoEnabled && undoRedoObj?.showDirtyIndicator !== false;
  const historyModel = new HistoryModel(undoRedoEnabled, undoRedoObj?.maxHistory ?? 100);

  const statusBarObj = typeof options.statusBar === "object" ? options.statusBar : undefined;
  const statusBarEnabled = Boolean(
    options.statusBar && (options.statusBar === true || options.statusBar.enabled !== false),
  );
  const statusBarMaxSample = Math.max(100, statusBarObj?.maxSampleCells ?? 20_000);

  const searchObj = typeof options.search === "object" ? options.search : undefined;
  const searchEnabled = Boolean(
    options.search && (options.search === true || options.search.enabled !== false),
  );
  const searchMaxMatches = Math.max(100, searchObj?.maxMatches ?? 20_000);
  const searchModel = new SearchModel<Row>();

  const flashObj = typeof options.flashChanges === "object" ? options.flashChanges : undefined;
  const flashEnabled = Boolean(
    options.flashChanges &&
      (options.flashChanges === true || options.flashChanges.enabled !== false),
  );
  const flashDurationMs = Math.max(150, flashObj?.durationMs ?? 550);
  let cellFlashTimer: number | null = null;
  const flashedCellEls = new Set<HTMLElement>();

  let crosshairEnabled = Boolean(options.highlightCrosshair);
  let activeCrosshairColId: string | null = null;

  let scrollbarY!: OverlayScrollbar;
  let scrollbarX!: OverlayScrollbar;

  const isYDragging = (): boolean => scrollbarY.isDragging();
  const shouldCompensateScrollTop = (): boolean =>
    !isYDragging() && !isFastDragging && performance.now() >= suppressAnchorCompensationUntil;

  // 搭建单视口 + 零占位纯自绘悬浮滚动条 DOM 结构
  const rootEl = document.createElement("div");
  rootEl.className = buildRootClassName(options, false);
  rootEl.dataset.utGridId = gridId;
  rootEl.dataset.theme = currentTheme;
  rootEl.setAttribute("role", "grid");
  rootEl.tabIndex = -1;
  applyContainerSize(rootEl, options.height);

  const exitMaxBtn = document.createElement("button");
  exitMaxBtn.type = "button";
  exitMaxBtn.className = "ut-exit-max-btn";
  exitMaxBtn.textContent = currentLocale.exitFullscreen;
  exitMaxBtn.addEventListener("click", () => {
    instance.toggleMaximize(false);
  });

  const viewportEl = document.createElement("div");
  viewportEl.className = "ut-viewport";

  const canvasEl = document.createElement("div");
  canvasEl.className = "ut-canvas";

  const headerEl = document.createElement("div");
  headerEl.className = "ut-header";
  headerEl.setAttribute("role", "rowgroup");

  const pinnedTopEl = document.createElement("div");
  pinnedTopEl.className = "ut-pinned-top";
  pinnedTopEl.setAttribute("role", "rowgroup");
  pinnedTopEl.style.display = "none";

  const stickyGroupEl = document.createElement("div");
  stickyGroupEl.className = "ut-sticky-group-bar";
  stickyGroupEl.style.display = "none";
  const stickyGroupBarInner = document.createElement("div");
  stickyGroupBarInner.className = "ut-group-bar";
  stickyGroupBarInner.dataset.gridInteractive = "1";
  const stickyGroupChevron = document.createElement("span");
  stickyGroupChevron.className = "ut-group-chevron is-expanded";
  stickyGroupChevron.innerHTML =
    '<svg viewBox="0 0 12 12" width="12" height="12" aria-hidden="true"><path d="M4.2 2.5L7.8 6L4.2 9.5" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round"/></svg>';
  const stickyGroupTitleEl = document.createElement("span");
  stickyGroupTitleEl.className = "ut-group-title";
  const stickyGroupTitleNode = document.createTextNode("");
  stickyGroupTitleEl.appendChild(stickyGroupTitleNode);
  const stickyGroupAggEl = document.createElement("div");
  stickyGroupAggEl.className = "ut-group-aggs";
  stickyGroupBarInner.append(stickyGroupChevron, stickyGroupTitleEl, stickyGroupAggEl);
  stickyGroupEl.appendChild(stickyGroupBarInner);
  stickyGroupBarInner.addEventListener("click", (e) => {
    e.stopPropagation();
    if (activeStickyGroupKey !== null) {
      instance.toggleGroup(activeStickyGroupKey);
    }
  });

  const bodyEl = document.createElement("div");
  bodyEl.className = "ut-body";
  bodyEl.setAttribute("role", "rowgroup");

  const emptyEl = document.createElement("div");
  emptyEl.className = "ut-empty";
  emptyEl.hidden = true;
  let emptyMounted = false;
  let emptyLastKey = "";

  const pinnedBottomEl = document.createElement("div");
  pinnedBottomEl.className = "ut-pinned-bottom";
  pinnedBottomEl.setAttribute("role", "rowgroup");
  pinnedBottomEl.style.display = "none";

  canvasEl.appendChild(headerEl);
  canvasEl.appendChild(pinnedTopEl);
  canvasEl.appendChild(stickyGroupEl);
  bodyEl.appendChild(emptyEl);
  canvasEl.appendChild(bodyEl);
  canvasEl.appendChild(pinnedBottomEl);
  viewportEl.appendChild(canvasEl);

  const pinnedRowRenderer = new PinnedRowRenderer<Row>(pinnedTopEl, pinnedBottomEl);
  const spanLayerRenderer = options.spanMethod ? new SpanLayerRenderer<Row>(bodyEl) : null;
  const statusBarRenderer = new StatusBarRenderer(rootEl, () => currentLocale);
  const errorTooltipController = new ErrorTooltipController({
    bodyEl,
    getTheme: () => currentTheme,
  });

  rootEl.appendChild(exitMaxBtn);
  rootEl.appendChild(viewportEl);
  statusBarRenderer.configure(statusBarEnabled, statusBarObj?.height ?? 32);
  container.appendChild(rootEl);

  const subscribe = <K extends keyof GridEventMap<Row>>(
    event: K,
    handler: GridEventMap<Row>[K],
  ): (() => void) => {
    let set = listeners.get(event);
    if (!set) {
      set = new Set<EventHandler>();
      listeners.set(event, set);
    }
    const fn = handler as EventHandler;
    set.add(fn);
    return () => {
      set?.delete(fn);
    };
  };

  const emit = <K extends keyof GridEventMap<Row>>(
    event: K,
    ...args: Parameters<GridEventMap<Row>[K]>
  ): void => {
    const set = listeners.get(event);
    if (!set || set.size === 0) return;
    for (const handler of set) {
      (handler as (...a: Parameters<GridEventMap<Row>[K]>) => void)(...args);
    }
  };

  const getRenderCount = (): number =>
    renderEntries ? renderEntries.length : displayRows.length;

  const getDataAtRenderIndex = (
    renderIndex: number,
  ): { row: Row; rowKey: RowKey; dataIndex: number } | null => {
    if (renderIndex < 0) return null;
    if (renderEntries) {
      const entry = renderEntries[renderIndex];
      if (!entry || entry.kind !== "data") return null;
      return { row: entry.row, rowKey: entry.rowKey, dataIndex: entry.dataIndex };
    }
    const row = displayRows[renderIndex];
    if (!row) return null;
    return {
      row,
      rowKey: options.getRowKey(row, renderIndex),
      dataIndex: renderIndex,
    };
  };

  const resolveConfiguredHeight = (
    heightMode: GridOptions<Row>["rowHeight"],
    row: Row,
    dataIndex: number,
    fallback: number,
  ): number => {
    if (typeof heightMode === "number") return Math.max(1, heightMode);
    if (typeof heightMode === "function") return Math.max(1, Math.round(heightMode(row, dataIndex)));
    return fallback;
  };

  const isRowExpandable = (row: Row, dataIndex: number): boolean => {
    if (!options.expandable) return false;
    return options.expandable.rowExpandable
      ? options.expandable.rowExpandable(row, dataIndex)
      : true;
  };

  const initDefaultExpandedRows = (): void => {
    if (options.expandable?.defaultExpandAll) {
      for (let i = 0; i < displayRows.length; i++) {
        const row = displayRows[i]!;
        if (isRowExpandable(row, i)) {
          expandedRowKeys.add(options.getRowKey(row, i));
        }
      }
    }
  };

  const rebuildBodyEntries = (preserveDefaultHeight = false, bumpDataVersion = true): void => {
    const fallbackDataHeight =
      typeof options.rowHeight === "number"
        ? options.rowHeight
        : preserveDefaultHeight
          ? virtualEngine.getDefaultRowHeight()
          : DEFAULT_ROW_HEIGHT;
    const isFixedRowMode =
      typeof options.rowHeight === "number" || typeof options.rowHeight === "function";

    if (groupModel.isActive()) {
      const grouped = groupModel.rebuild(
        displayRows,
        options.getRowKey,
        columnModel.getDisplayColumns(),
      );
      const entries: RenderEntry<Row>[] = [];
      const heights = new Float64Array(grouped.length);
      const measuredFlags = new Uint8Array(grouped.length);
      const groupH = groupModel.getGroupRowHeight();
      const hasDynamicAuto = options.rowHeight === "auto" || options.rowHeight === undefined;
      rowIndexMap.clear();

      for (let i = 0; i < grouped.length; i++) {
        const gItem = grouped[i]!;
        if (gItem.kind === "group") {
          entries.push({ kind: "group", item: gItem });
          heights[i] = groupH;
          measuredFlags[i] = 1;
        } else {
          rowIndexMap.set(gItem.rowKey, entries.length);
          entries.push({
            kind: "data",
            row: gItem.row,
            rowKey: gItem.rowKey,
            dataIndex: gItem.dataIndex,
          });
          const cached = preserveDefaultHeight ? measuredHeightByKey.get(gItem.rowKey) : undefined;
          if (cached !== undefined) {
            heights[i] = cached;
            measuredFlags[i] = 1;
          } else {
            heights[i] = resolveConfiguredHeight(
              options.rowHeight,
              gItem.row,
              gItem.dataIndex,
              fallbackDataHeight,
            );
            measuredFlags[i] = isFixedRowMode ? 1 : 0;
          }
        }
      }

      renderEntries = entries;
      virtualEngine.resetWithEntryHeights(
        heights,
        hasDynamicAuto,
        options.rowGap ?? 0,
        preserveDefaultHeight,
        measuredFlags,
      );
      reconcileRangeAfterRowsChange();
      rowPool.setDynamicHeightEnabled(virtualEngine.isDynamicHeight);
      rowPool.markAllDirty();
      if (bumpDataVersion) {
        dataVersion += 1;
      }
      forceRender = true;
      return;
    }

    const hasSpecialRows =
      expandedRowKeys.size > 0 ||
      Boolean(options.getRowBefore) ||
      Boolean(options.getRowAfter);

    if (!hasSpecialRows) {
      renderEntries = null;
      rowIndexMap.clear();
      const hasDynamicAuto = options.rowHeight === "auto" || options.rowHeight === undefined;
      const canReuseMeasured =
        (preserveDefaultHeight && hasDynamicAuto && measuredHeightByKey.size > 0) ||
        manualRowHeightKeys.size > 0;
      const heights = canReuseMeasured ? new Float64Array(displayRows.length) : null;
      const measuredFlags = canReuseMeasured ? new Uint8Array(displayRows.length) : null;

      for (let i = 0; i < displayRows.length; i++) {
        const key = options.getRowKey(displayRows[i]!, i);
        rowIndexMap.set(key, i);
        if (heights && measuredFlags) {
          const cached =
            manualRowHeightKeys.has(key) || (preserveDefaultHeight && hasDynamicAuto)
              ? measuredHeightByKey.get(key)
              : undefined;
          if (cached !== undefined) {
            heights[i] = cached;
            measuredFlags[i] = 1;
          } else {
            heights[i] = resolveConfiguredHeight(
              options.rowHeight,
              displayRows[i]!,
              i,
              fallbackDataHeight,
            );
            measuredFlags[i] = isFixedRowMode ? 1 : 0;
          }
        }
      }

      if (heights && measuredFlags) {
        virtualEngine.resetWithEntryHeights(
          heights,
          hasDynamicAuto,
          options.rowGap ?? 0,
          preserveDefaultHeight && hasDynamicAuto,
          measuredFlags,
        );
      } else {
        virtualEngine.reset(
          displayRows,
          options.rowHeight,
          options.rowGap ?? 0,
          preserveDefaultHeight,
        );
      }
    } else {
      const entries: RenderEntry<Row>[] = [];
      const heights: number[] = [];
      const measuredFlags: number[] = [];
      let hasDynamicAuto = options.rowHeight === "auto" || options.rowHeight === undefined;
      rowIndexMap.clear();

      for (let i = 0; i < displayRows.length; i++) {
        const row = displayRows[i]!;
        const rowKey = options.getRowKey(row, i);

        const beforeCfg = options.getRowBefore?.(row, i);
        if (beforeCfg) {
          const beforeKey = `__ut_fw_b_${String(rowKey)}`;
          if (beforeCfg.height === "auto") hasDynamicAuto = true;
          entries.push({
            kind: "full-width",
            row,
            rowKey,
            renderKey: beforeKey,
            dataIndex: i,
            config: beforeCfg,
          });
          const cachedBefore = preserveDefaultHeight
            ? measuredHeightByKey.get(beforeKey)
            : undefined;
          if (cachedBefore !== undefined) {
            heights.push(cachedBefore);
            measuredFlags.push(1);
          } else {
            heights.push(resolveConfiguredHeight(beforeCfg.height, row, i, 36));
            measuredFlags.push(beforeCfg.height === "auto" ? 0 : 1);
          }
        }

        const dataRenderIndex = entries.length;
        rowIndexMap.set(rowKey, dataRenderIndex);
        entries.push({ kind: "data", row, rowKey, dataIndex: i });
        const cachedData =
          manualRowHeightKeys.has(rowKey) || (preserveDefaultHeight && !isFixedRowMode)
            ? measuredHeightByKey.get(rowKey)
            : undefined;
        if (cachedData !== undefined) {
          heights.push(cachedData);
          measuredFlags.push(1);
        } else {
          heights.push(
            resolveConfiguredHeight(options.rowHeight, row, i, fallbackDataHeight),
          );
          measuredFlags.push(isFixedRowMode ? 1 : 0);
        }

        if (options.expandable && expandedRowKeys.has(rowKey) && isRowExpandable(row, i)) {
          const expCfg = options.expandable;
          const expHeightMode = expCfg.height ?? "auto";
          const expKey = `__ut_exp_${String(rowKey)}`;
          if (expHeightMode === "auto") hasDynamicAuto = true;
          const fwConfig: FullWidthRowConfig<Row> = {
            height: expHeightMode,
            className: expCfg.className,
            renderer: expCfg.renderer,
          };
          entries.push({
            kind: "expand",
            row,
            rowKey,
            renderKey: expKey,
            dataIndex: i,
            config: fwConfig,
          });
          const cachedExp = preserveDefaultHeight ? measuredHeightByKey.get(expKey) : undefined;
          if (cachedExp !== undefined) {
            heights.push(cachedExp);
            measuredFlags.push(1);
          } else {
            heights.push(resolveConfiguredHeight(expHeightMode, row, i, 120));
            measuredFlags.push(expHeightMode === "auto" ? 0 : 1);
          }
        }

        const afterCfg = options.getRowAfter?.(row, i);
        if (afterCfg) {
          const afterKey = `__ut_fw_a_${String(rowKey)}`;
          if (afterCfg.height === "auto") hasDynamicAuto = true;
          entries.push({
            kind: "full-width",
            row,
            rowKey,
            renderKey: afterKey,
            dataIndex: i,
            config: afterCfg,
          });
          const cachedAfter = preserveDefaultHeight ? measuredHeightByKey.get(afterKey) : undefined;
          if (cachedAfter !== undefined) {
            heights.push(cachedAfter);
            measuredFlags.push(1);
          } else {
            heights.push(resolveConfiguredHeight(afterCfg.height, row, i, 36));
            measuredFlags.push(afterCfg.height === "auto" ? 0 : 1);
          }
        }
      }

      renderEntries = entries;
      virtualEngine.resetWithEntryHeights(
        Float64Array.from(heights),
        hasDynamicAuto,
        options.rowGap ?? 0,
        preserveDefaultHeight,
        Uint8Array.from(measuredFlags),
      );
    }

    reconcileRangeAfterRowsChange();
    rowPool.setDynamicHeightEnabled(virtualEngine.isDynamicHeight);
    rowPool.markAllDirty();
    if (bumpDataVersion) {
      dataVersion += 1;
    }
    forceRender = true;
  };

  const recordOriginalField = (rowKey: RowKey, field: string, oldValue: unknown): void => {
    if (insertedKeys.has(rowKey)) return;
    let origMap = originalFieldMap.get(rowKey);
    if (!origMap) {
      origMap = new Map<string, unknown>();
      originalFieldMap.set(rowKey, origMap);
    }
    if (!origMap.has(field)) {
      origMap.set(field, oldValue);
    }
  };

  const ensureVisibleColMap = (): void => {
    if (visibleColMapVersion === layoutVersion) return;
    visibleColMapVersion = layoutVersion;
    visibleColIndexMap.clear();
    const displayCols = columnModel.getDisplayColumns();
    for (let i = 0; i < displayCols.length; i++) {
      visibleColIndexMap.set(displayCols[i]!.colId, i);
    }
  };

  const resolveTreeColId = (): string | null => {
    if (!treeModel.isActive()) return null;
    if (options.tree?.treeColId) return options.tree.treeColId;
    const displayCols = columnModel.getDisplayColumns();
    for (let i = 0; i < displayCols.length; i++) {
      const col = displayCols[i]!;
      if (!col.def.type) {
        return col.colId;
      }
    }
    return null;
  };

  const getNormalizedRangeBounds = (): {
    minRow: number;
    maxRow: number;
    minCol: number;
    maxCol: number;
    startColId: string;
    endColId: string;
  } | null => {
    const entryCount = getRenderCount();
    if (!rangeAnchor || !rangeEnd || entryCount === 0) return null;
    const displayCols = columnModel.getDisplayColumns();
    if (displayCols.length === 0) return null;
    const maxR = entryCount - 1;
    const maxC = displayCols.length - 1;
    const minRow = clamp(Math.min(rangeAnchor.rowIndex, rangeEnd.rowIndex), 0, maxR);
    const maxRow = clamp(Math.max(rangeAnchor.rowIndex, rangeEnd.rowIndex), 0, maxR);
    const minCol = clamp(Math.min(rangeAnchor.colIndex, rangeEnd.colIndex), 0, maxC);
    const maxCol = clamp(Math.max(rangeAnchor.colIndex, rangeEnd.colIndex), 0, maxC);
    return {
      minRow,
      maxRow,
      minCol,
      maxCol,
      startColId: displayCols[minCol]!.colId,
      endColId: displayCols[maxCol]!.colId,
    };
  };

  const toPublicCellRange = (): CellRange | null => {
    const bounds = getNormalizedRangeBounds();
    if (!bounds) return null;
    return {
      startRow: bounds.minRow,
      endRow: bounds.maxRow,
      startColId: bounds.startColId,
      endColId: bounds.endColId,
    };
  };

  const reconcileRangeAfterRowsChange = (): void => {
    if (!rangeAnchor || !rangeEnd) return;
    const nextAnchorRow = rowIndexMap.get(rangeAnchor.rowKey);
    const nextEndRow = rowIndexMap.get(rangeEnd.rowKey);
    if (nextAnchorRow === undefined || nextEndRow === undefined) {
      rangeAnchor = null;
      rangeEnd = null;
      rangeVersion += 1;
      emit("range-selection-change", { range: null });
      return;
    }
    if (nextAnchorRow !== rangeAnchor.rowIndex || nextEndRow !== rangeEnd.rowIndex) {
      rangeAnchor = { ...rangeAnchor, rowIndex: nextAnchorRow };
      rangeEnd = { ...rangeEnd, rowIndex: nextEndRow };
      rangeVersion += 1;
      emit("range-selection-change", { range: toPublicCellRange() });
    }
  };

  const applySortAndRebuild = (preserveDefaultHeight = false): void => {
    const sortComparator =
      sorts.length > 0
        ? (rowA: Row, rowB: Row): number => {
            for (let i = 0; i < sorts.length; i++) {
              const item = sorts[i]!;
              const col = columnModel.getColumn(item.colId);
              const field = col?.def.field;
              if (!field) continue;
              const cmp = compareCellValues(
                getValueByPath(rowA, field),
                getValueByPath(rowB, field),
              );
              if (cmp !== 0) {
                return item.order === "asc" ? cmp : -cmp;
              }
            }
            return 0;
          }
        : undefined;

    const useFilter = filterModel.hasActiveFilters() && !options.remoteFilter;
    if (treeModel.isActive()) {
      const treeInput = useFilter
        ? filterModel.filterTreeRows(
            sourceRows,
            options.tree?.childrenField ?? "children",
            (id) => columnModel.getColumn(id),
          )
        : sourceRows;
      const rebuilt = treeModel.rebuild(treeInput, options.getRowKey, sortComparator);
      displayRows = rebuilt.displayRows;
      selectionModel.syncRows(rebuilt.allNodes, options.getRowKey);
    } else {
      const baseRows = useFilter
        ? filterModel.filterRows(sourceRows, (id) => columnModel.getColumn(id))
        : sourceRows;
      displayRows = sortComparator ? [...baseRows].sort(sortComparator) : [...baseRows];
      selectionModel.syncRows(displayRows, options.getRowKey);
    }

    rebuildBodyEntries(preserveDefaultHeight);
    selectionVersion += 1;
  };

  const emitValidationChange = (): void => {
    emit("validation-change", {
      errors: validationModel.getErrorMap(),
      errorCount: validationModel.getErrorCount(),
    });
  };

  const revalidateRowIfNeeded = (row: Row, dataIndex: number, rowKey: RowKey): void => {
    if (!validationModel.hasRowErrors(rowKey) || !validationModel.hasValidator()) return;
    void validationModel.validateSingleRow(row, dataIndex, rowKey).then((changed) => {
      if (destroyed || !changed) return;
      rowPool.markRowDirty(rowKey);
      forceRender = true;
      scheduleRender();
      emitValidationChange();
    });
  };

  const getBodyViewportHeight = (): number =>
    cachedBodyHeight > 0
      ? cachedBodyHeight
      : Math.max(
          100,
          viewportHeight - headerHeight - pinnedTopHeight - pinnedBottomHeight - stickyGroupBarHeight,
        );

  const getMaxScrollTop = (): number =>
    Math.max(0, virtualEngine.getVirtualHeight() - getBodyViewportHeight());

  const rowPool = new RowPool<Row>({
    bodyEl,
    positionMode: internalOptions?.rowPositionMode ?? "transform",
    onRowBatchResize: (measurements) => {
      if (destroyed || isYDragging() || isFastDragging) return;
      const prevMaxScroll = getMaxScrollTop();
      const wasAtBottom = prevMaxScroll > 0 && virtualScrollTop >= prevMaxScroll - 2;
      let totalScrollDelta = 0;
      let hasDelta = false;
      for (let i = 0; i < measurements.length; i++) {
        const item = measurements[i]!;
        if (item.slot.generation !== item.generation) continue;
        if (item.slot.boundRowKey !== null) {
          if (manualRowHeightKeys.has(item.slot.boundRowKey)) continue;
          measuredHeightByKey.set(item.slot.boundRowKey, Math.round(item.height));
        }
        const res = virtualEngine.applyMeasuredHeight(
          item.rowIndex,
          item.height,
          lastAnchorRowIndex,
          true,
        );
        if (res.delta !== 0 || res.converged) {
          hasDelta = true;
          totalScrollDelta += res.scrollDelta;
        }
      }
      if (!hasDelta) return;
      if (wasAtBottom) {
        virtualScrollTop = getMaxScrollTop();
      } else if (totalScrollDelta !== 0 && shouldCompensateScrollTop()) {
        virtualScrollTop = clamp(virtualScrollTop + totalScrollDelta, 0, getMaxScrollTop());
      }
      forceRender = true;
      scheduleRender();
    },
  });

  let instance!: GridInstance<Row> & {
    getDiagnostics?: () => GridRenderDiagnostics;
    setRowPositionMode?: (mode: RowPositionMode) => void;
  };

  const gridProxy: GridInstance<Row> = {
    use: (p) => instance.use(p),
    on: subscribe,
    getData: () => instance.getData(),
    setData: (r) => instance.setData(r),
    updateRow: (k, p, s) => instance.updateRow(k, p, s),
    refreshRows: (k) => instance.refreshRows(k),
    applyTransaction: (t) => instance.applyTransaction(t),
    getRecordset: () => instance.getRecordset(),
    revertData: (k) => instance.revertData(k),
    setColumns: (c) => instance.setColumns(c),
    getColumnState: () => instance.getColumnState(),
    applyColumnState: (s) => instance.applyColumnState(s),
    validate: (k, opts) => instance.validate(k, opts),
    clearValidation: (k) => instance.clearValidation(k),
    getValidationErrors: () => instance.getValidationErrors(),
    toggleRowExpand: (k, e) => instance.toggleRowExpand(k, e),
    expandAllRows: () => instance.expandAllRows(),
    collapseAllRows: () => instance.collapseAllRows(),
    getExpandedRowKeys: () => instance.getExpandedRowKeys(),
    setPinnedTopRows: (r) => instance.setPinnedTopRows(r),
    setPinnedBottomRows: (r) => instance.setPinnedBottomRows(r),
    setScrollbarXPosition: (pos) => instance.setScrollbarXPosition(pos),
    reorderColumn: (s, t, p) => instance.reorderColumn(s, t, p),
    setGrouping: (cfg) => instance.setGrouping(cfg),
    toggleGroup: (k, e) => instance.toggleGroup(k, e),
    expandAllGroups: () => instance.expandAllGroups(),
    collapseAllGroups: () => instance.collapseAllGroups(),
    scrollToCell: (k, c) => instance.scrollToCell(k, c),
    toggleMaximize: (f) => instance.toggleMaximize(f),
    getExportData: () => instance.getExportData(),
    isRowSelected: (k) => instance.isRowSelected(k),
    toggleRowSelection: (k, c) => instance.toggleRowSelection(k, c),
    toggleAllSelection: (c) => instance.toggleAllSelection(c),
    clearSelection: () => instance.clearSelection(),
    getSelectionState: () => instance.getSelectionState(),
    getSelectedRows: () => instance.getSelectedRows(),
    getRadioRowKey: () => instance.getRadioRowKey(),
    getRadioRow: () => instance.getRadioRow(),
    setRadioRowKey: (k) => instance.setRadioRowKey(k),
    getSelectedRange: () => instance.getSelectedRange(),
    setSelectedRange: (r) => instance.setSelectedRange(r),
    copySelection: (opts) => instance.copySelection(opts),
    setClipboardConfig: (cfg) => instance.setClipboardConfig(cfg),
    toggleTreeNode: (k, e) => instance.toggleTreeNode(k, e),
    expandAllTreeNodes: () => instance.expandAllTreeNodes(),
    collapseAllTreeNodes: () => instance.collapseAllTreeNodes(),
    getExpandedTreeKeys: () => instance.getExpandedTreeKeys(),
      getScrollPosition: () => instance.getScrollPosition(),
    setScrollPosition: (p) => instance.setScrollPosition(p),
    undo: () => instance.undo(),
    redo: () => instance.redo(),
    getHistoryState: () => instance.getHistoryState(),
    clearHistory: () => instance.clearHistory(),
    openSearch: (q) => instance.openSearch(q),
    closeSearch: () => instance.closeSearch(),
    find: (q, opts) => instance.find(q, opts),
    findNext: () => instance.findNext(),
    findPrev: () => instance.findPrev(),
    replaceActive: (rep) => instance.replaceActive(rep),
    replaceAll: (rep) => instance.replaceAll(rep),
    flashCells: (targets) => instance.flashCells(targets),
    setHighlightCrosshair: (enabled) => instance.setHighlightCrosshair(enabled),
    getStatusBarSummary: () => instance.getStatusBarSummary(),
    setTheme: (theme) => instance.setTheme(theme),
    getTheme: () => instance.getTheme(),
    setHeight: (height) => instance.setHeight(height),
    setStripe: (enabled) => instance.setStripe(enabled),
    setBorder: (border) => instance.setBorder(border),
    setLocale: (locale) => instance.setLocale(locale),
    getSorts: () => instance.getSorts(),
    setFilter: (colId, val) => instance.setFilter(colId, val),
    setFilters: (filters) => instance.setFilters(filters),
    clearFilters: (colId) => instance.clearFilters(colId),
    getFilters: () => instance.getFilters(),
    destroy: () => instance.destroy(),
  };

  const emitHistoryChange = (): void => {
    emit("history-change", historyModel.getSnapshot());
  };

  const triggerFlashCells = (targets: ReadonlyArray<{ rowKey: RowKey; colId: string }>): void => {
    if (!flashEnabled || targets.length === 0 || destroyed) return;
    for (let i = 0; i < targets.length; i++) {
      const t = targets[i]!;
      const el = rowPool.getCellElement(t.rowKey, t.colId);
      const cellEl = el?.closest<HTMLElement>(".ut-cell");
      if (!cellEl) continue;
      if (cellEl.classList.contains("is-cell-flash")) {
        cellEl.classList.remove("is-cell-flash");
        void cellEl.offsetWidth;
      }
      cellEl.classList.add("is-cell-flash");
      flashedCellEls.add(cellEl);
    }
    if (flashedCellEls.size === 0) return;
    if (cellFlashTimer !== null) window.clearTimeout(cellFlashTimer);
    cellFlashTimer = window.setTimeout(() => {
      cellFlashTimer = null;
      if (destroyed) return;
      for (const el of flashedCellEls) {
        el.classList.remove("is-cell-flash");
      }
      flashedCellEls.clear();
    }, flashDurationMs);
  };

  const computeStatusBarSummary = (): StatusBarSummary => {
    const selState = selectionModel.getState();
    const bounds = getNormalizedRangeBounds();
    if (!bounds) {
      return {
        totalRows: displayRows.length,
        selectedRows: selState.selectedCount,
        rangeCellCount: 0,
        numericCount: 0,
        sum: null,
        avg: null,
        min: null,
        max: null,
        sampled: false,
      };
    }

    const displayCols = columnModel.getDisplayColumns();
    let rangeCellCount = 0;
    let numericCount = 0;
    let sum = 0;
    let min = Number.POSITIVE_INFINITY;
    let max = Number.NEGATIVE_INFINITY;
    let sampled = false;

    outer: for (let r = bounds.minRow; r <= bounds.maxRow; r++) {
      const item = getDataAtRenderIndex(r);
      if (!item) continue;
      for (let c = bounds.minCol; c <= bounds.maxCol; c++) {
        if (rangeCellCount >= statusBarMaxSample) {
          sampled = true;
          break outer;
        }
        const col = displayCols[c];
        if (!col || isUtilityCol(col)) continue;
        rangeCellCount++;
        const raw = col.def.field ? getValueByPath(item.row, col.def.field) : undefined;
        let numVal: number | null = null;
        if (typeof raw === "number" && Number.isFinite(raw)) {
          numVal = raw;
        } else if (typeof raw === "string") {
          const trimmed = raw.trim();
          if (trimmed !== "" && /^-?\d+(\.\d+)?$/.test(trimmed)) {
            const parsed = Number(trimmed);
            if (Number.isFinite(parsed)) numVal = parsed;
          }
        }
        if (numVal !== null) {
          numericCount++;
          sum += numVal;
          if (numVal < min) min = numVal;
          if (numVal > max) max = numVal;
        }
      }
    }

    return {
      totalRows: displayRows.length,
      selectedRows: selState.selectedCount,
      rangeCellCount,
      numericCount,
      sum: numericCount > 0 ? Number(sum.toFixed(4)) : null,
      avg: numericCount > 0 ? Number((sum / numericCount).toFixed(4)) : null,
      min: numericCount > 0 ? min : null,
      max: numericCount > 0 ? max : null,
      sampled,
    };
  };

  const refreshStatusBar = (): void => {
    if (!statusBarEnabled || destroyed) return;
    statusBarRenderer.render(computeStatusBarSummary());
  };

  const emitSelectionChange = (): void => {
    emit("selection-change", { state: selectionModel.getState() });
    refreshStatusBar();
  };

  const emitRadioChange = (): void => {
    const key = selectionModel.getRadioKey();
    const item = key !== null ? getDataAtRenderIndex(rowIndexMap.get(key) ?? -1) : null;
    emit("radio-change", {
      rowKey: key,
      row: item?.row ?? null,
    });
  };

  const filterPopoverController = new FilterPopoverController<Row>({
    rootEl,
    getColumn: (colId) => columnModel.getColumn(colId),
    getFilterValue: (colId) => filterModel.getFilter(colId),
    getDistinctOptions: (col) => filterModel.collectDistinctOptions(sourceRows, col),
    getLocale: () => currentLocale,
    onApply: (colId, val) => {
      instance.setFilter(colId, val);
    },
  });

  const headerRenderer = new HeaderRenderer<Row>({
    headerEl,
    grid: gridProxy,
    getLocale: () => currentLocale,
    headerCellClassName: options.headerCellClassName,
    onToggleAllSelection: () => {
      instance.toggleAllSelection();
    },
    onFilterClick: (colId, anchorEl) => {
      filterPopoverController.toggle(colId, anchorEl);
    },
    onSortClick: (colId, shiftKey) => {
      const col = columnModel.getColumn(colId);
      if (!col?.def.sortable) return;
      const existingIdx = sorts.findIndex((s) => s.colId === colId);
      const currentOrder = existingIdx >= 0 ? sorts[existingIdx]!.order : null;
      const nextOrder: "asc" | "desc" | null =
        currentOrder === null ? "asc" : currentOrder === "asc" ? "desc" : null;

      if (!shiftKey) {
        sorts = nextOrder ? [{ colId, order: nextOrder }] : [];
      } else if (existingIdx >= 0) {
        if (nextOrder) sorts[existingIdx] = { colId, order: nextOrder };
        else sorts.splice(existingIdx, 1);
      } else if (nextOrder) {
        sorts = [...sorts, { colId, order: nextOrder }];
      }

      sortVersion += 1;
      applySortAndRebuild(true);
      emit("sort-change", { sorts: [...sorts], triggerColId: colId, order: nextOrder });
      renderSync();
    },
    getColumnMinWidth: (colId) => columnModel.getColumn(colId)?.minWidth ?? 40,
    onColumnResize: (colId, nextWidth) => {
      focusExpandController.close();
      const appliedWidth = columnModel.resizeColumn(colId, nextWidth);
      if (virtualEngine.isDynamicHeight) {
        for (const key of measuredHeightByKey.keys()) {
          if (!manualRowHeightKeys.has(key)) measuredHeightByKey.delete(key);
        }
        virtualEngine.invalidateAllMeasured(
          manualRowHeightKeys.size > 0
            ? (idx) => {
                const item = getDataAtRenderIndex(idx);
                return Boolean(item && manualRowHeightKeys.has(item.rowKey));
              }
            : undefined,
        );
        rowPool.clearMinHeights(
          undefined,
          manualRowHeightKeys.size > 0 ? (key) => manualRowHeightKeys.has(key) : undefined,
        );
      }
      layoutVersion += 1;
      forceRender = true;
      renderSync();
      return appliedWidth;
    },
  });

  const treeIndentSize = options.tree?.indentSize ?? 18;

  const cellBridge: CellRenderBridge<Row> = {
    gridId,
    grid: gridProxy,
    hasAnyErrors: () => validationModel.getErrorCount() > 0,
    getErrors: (rowKey) => validationModel.getRowErrors(rowKey),
    isRowSelected: (rowKey) => selectionModel.isSelected(rowKey),
    isRowCheckable: (rowKey) => selectionModel.isKeyCheckable(rowKey),
    toggleRowSelection: (rowKey, checked) => {
      instance.toggleRowSelection(rowKey, checked);
    },
    getRadioRowKey: () => selectionModel.getRadioKey(),
    setRadioRowKey: (rowKey) => {
      instance.setRadioRowKey(rowKey);
    },
    get treeColId() {
      return resolveTreeColId();
    },
    treeIndentSize,
    getTreeMeta: (rowKey) => (treeModel.isActive() ? treeModel.getMeta(rowKey) : null),
    toggleTreeNode: (rowKey) => {
      instance.toggleTreeNode(rowKey);
    },
    isRowExpanded: (rowKey) => expandedRowKeys.has(rowKey),
    isRowExpandable: (row, dataIndex) => isRowExpandable(row, dataIndex),
    toggleRowExpand: (rowKey) => {
      instance.toggleRowExpand(rowKey);
    },
    toggleGroup: (groupKey) => {
      instance.toggleGroup(groupKey);
    },
    isCellCoveredBySpan: spanLayerRenderer
      ? (renderIdx, colId) => spanLayerRenderer.isCellCovered(renderIdx, colId)
      : undefined,
    hasDirtyCells: showDirtyIndicator ? () => historyModel.hasDirtyCells() : undefined,
    isCellDirty: showDirtyIndicator
      ? (rowKey, colId) => historyModel.isCellDirty(rowKey, colId)
      : undefined,
    hasSearchMatches: searchEnabled ? () => searchModel.hasMatches() : undefined,
    getSearchMatchState: searchEnabled
      ? (rowKey, colId) => searchModel.getMatchState(rowKey, colId)
      : undefined,
    getCrosshairColId: () => (crosshairEnabled ? activeCrosshairColId : null),
    getCellRangeFlags: (rowIndex, colId): CellRangeFlags | null => {
      if (!rangeEnabled || !rangeAnchor || !rangeEnd) return null;
      const bounds = getNormalizedRangeBounds();
      if (!bounds) return null;
      ensureVisibleColMap();
      const colIdx = visibleColIndexMap.get(colId);
      if (colIdx === undefined) return null;
      if (
        rowIndex < bounds.minRow ||
        rowIndex > bounds.maxRow ||
        colIdx < bounds.minCol ||
        colIdx > bounds.maxCol
      ) {
        return null;
      }
      return {
        inRange: true,
        isFocus: rowIndex === rangeAnchor.rowIndex && colIdx === rangeAnchor.colIndex,
        top: rowIndex === bounds.minRow,
        right: colIdx === bounds.maxCol,
        bottom: rowIndex === bounds.maxRow,
        left: colIdx === bounds.minCol,
      };
    },
    setValue: (row, rowKey, dataIndex, colId, field, value) => {
      const oldValue = getValueByPath(row, field);
      if (oldValue === value) return;
      recordOriginalField(rowKey, field, oldValue);
      setValueByPath(row, field, value);
      if (!insertedKeys.has(rowKey)) {
        updatedRowMap.set(rowKey, row);
      }
      const renderIdx = rowIndexMap.get(rowKey);
      invalidateMeasuredRow(renderIdx, rowKey);
      historyModel.record([{ rowKey, colId, field, oldValue, newValue: value }]);
      if (undoRedoEnabled) emitHistoryChange();
      rowPool.markRowDirty(rowKey);
      dataVersion += 1;
      forceRender = true;
      emit("row-change", {
        row,
        rowKey,
        rowIndex: dataIndex,
        changes: [{ field, oldValue, newValue: value, colId }],
        source: "user",
      });
      revalidateRowIfNeeded(row, dataIndex, rowKey);
      renderSync();
      triggerFlashCells([{ rowKey, colId }]);
      refreshStatusBar();
    },
    setValues: (row, rowKey, dataIndex, colId, patch) => {
      const changes: FieldChange[] = [];
      const histBatch: HistoryFieldChange[] = [];
      const entries = Object.entries(patch as Record<string, unknown>);
      for (let i = 0; i < entries.length; i++) {
        const [field, newValue] = entries[i]!;
        const oldValue = getValueByPath(row, field);
        if (oldValue !== newValue) {
          recordOriginalField(rowKey, field, oldValue);
          setValueByPath(row, field, newValue);
          changes.push({ field, oldValue, newValue, colId });
          histBatch.push({ rowKey, colId, field, oldValue, newValue });
        }
      }
      if (changes.length === 0) return;
      if (!insertedKeys.has(rowKey)) {
        updatedRowMap.set(rowKey, row);
      }
      const renderIdx = rowIndexMap.get(rowKey);
      invalidateMeasuredRow(renderIdx, rowKey);
      historyModel.record(histBatch);
      if (undoRedoEnabled) emitHistoryChange();
      rowPool.markRowDirty(rowKey);
      dataVersion += 1;
      forceRender = true;
      emit("row-change", {
        row,
        rowKey,
        rowIndex: dataIndex,
        changes,
        source: "user",
      });
      revalidateRowIfNeeded(row, dataIndex, rowKey);
      renderSync();
      triggerFlashCells([{ rowKey, colId }]);
      refreshStatusBar();
    },
    cellClassName: options.cellClassName,
    cellStyle: options.cellStyle,
  };

  const syncScrollbars = (
    bodyViewportHeight: number,
    totalWidth: number,
    scrollLeft = currentScrollLeft,
  ): void => {
    const virtualHeight = virtualEngine.getVirtualHeight();
    const hasY = virtualHeight > bodyViewportHeight + 1;
    const hasX = totalWidth > viewportWidth + 1;
    const yStart = headerHeight + pinnedTopHeight + stickyGroupBarHeight;
    const stickyTopOffset = scrollController.getStickyTop();
    const bottomStickyInset = scrollController.getBottomStickyInset();
    const xTopOffset = headerHeight + stickyTopOffset + 1;
    const statusBarH = statusBarRenderer.getHeight();
    const isBottomSticky = scrollbarXPosition === "bottom" && bottomStickyInset > statusBarH;
    const xBottomOffset = Math.max(statusBarH, bottomStickyInset);
    const yInsetEnd =
      scrollbarXPosition === "top"
        ? Math.max(pinnedBottomHeight + statusBarH + 3, bottomStickyInset + 3)
        : Math.max(pinnedBottomHeight + statusBarH + 3, xBottomOffset + (hasX ? 16 : 3));

    scrollbarY.update({
      scrollOffset: virtualScrollTop,
      contentSize: virtualHeight,
      viewportSize: bodyViewportHeight,
      insetStart: yStart + (scrollbarXPosition === "top" && hasX ? 14 : 3) + stickyTopOffset,
      insetEnd: yInsetEnd,
      trackSize: yStart + bodyViewportHeight + pinnedBottomHeight + statusBarH,
    });

    scrollbarX.update({
      scrollOffset: scrollLeft,
      contentSize: totalWidth,
      viewportSize: viewportWidth,
      insetStart: isBottomSticky ? 0 : 3,
      insetEnd: isBottomSticky ? 0 : (hasY ? 14 : 3),
      trackSize: viewportWidth,
      position: scrollbarXPosition,
      crossAxisOffset: scrollbarXPosition === "top" ? xTopOffset : xBottomOffset,
      sticky: isBottomSticky,
    });
  };

  const scrollController = new ScrollController({
    rootEl,
    headerEl,
    pinnedTopEl,
    stickyGroupEl,
    getStickyHeaderConfig: () => options.stickyHeader,
    getScrollbarXPosition: () => scrollbarXPosition,
    getHeaderHeight: () => headerHeight,
    getPinnedTopHeight: () => pinnedTopHeight + stickyGroupBarHeight,
    onAfterStickySync: () => {
      syncScrollbars(getBodyViewportHeight(), columnModel.totalWidth);
    },
  });

  const syncStickyGroupBar = (anchorRowIndex: number): void => {
    if (!groupModel.isActive() || !groupModel.isStickyHeaderEnabled()) {
      if (stickyGroupBarHeight !== 0 || stickyGroupEl.style.display !== "none") {
        stickyGroupEl.style.display = "none";
        stickyGroupBarHeight = 0;
        activeStickyGroupKey = null;
        lastStickyGroupKey = null;
      }
      return;
    }

    const info = groupModel.findActiveStickyGroup(anchorRowIndex);
    const show = Boolean(info && anchorRowIndex > info.renderIndex);
    if (!show || !info) {
      if (stickyGroupEl.style.display !== "none") {
        stickyGroupEl.style.display = "none";
        stickyGroupBarHeight = 0;
        activeStickyGroupKey = null;
        lastStickyGroupKey = null;
      }
      return;
    }

    stickyGroupBarHeight = groupModel.getGroupRowHeight();
    if (stickyGroupEl.style.display !== "") {
      stickyGroupEl.style.display = "";
      stickyGroupEl.style.height = `${stickyGroupBarHeight}px`;
    }
    activeStickyGroupKey = info.header.groupKey;
    if (lastStickyGroupKey !== info.header.groupKey) {
      lastStickyGroupKey = info.header.groupKey;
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

  const syncEmptyState = (isEmptyNow: boolean): void => {
    if (!isEmptyNow) {
      if (!emptyEl.hidden) {
        emptyEl.hidden = true;
      }
      if (bodyEl.style.minHeight !== "") {
        bodyEl.style.minHeight = "";
      }
      if (emptyMounted && options.emptyRenderer && !options.emptyRenderer.reuseOnRecycle) {
        options.emptyRenderer.unmount?.(emptyEl);
        emptyEl.textContent = "";
        emptyMounted = false;
      }
      emptyLastKey = "";
      return;
    }

    const filtered = filterModel.hasActiveFilters();
    if (bodyEl.style.minHeight !== "180px") {
      bodyEl.style.minHeight = "180px";
    }
    if (emptyEl.hidden) {
      emptyEl.hidden = false;
    }

    if (options.emptyRenderer) {
      const params = { filtered, grid: gridProxy };
      if (emptyMounted && options.emptyRenderer.reuseOnRecycle) {
        options.emptyRenderer.update?.(emptyEl, params);
      } else {
        if (emptyMounted) {
          options.emptyRenderer.unmount?.(emptyEl);
        }
        emptyEl.textContent = "";
        options.emptyRenderer.mount(emptyEl, params);
        emptyMounted = true;
      }
      return;
    }

    const msg = filtered ? currentLocale.emptyFilteredText : currentLocale.emptyText;
    const key = `${filtered ? 1 : 0}|${msg}`;
    if (emptyLastKey !== key) {
      emptyLastKey = key;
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

  const renderSync = (): void => {
    if (destroyed) return;
    renderPending = false;

    const bodyViewportHeight = getBodyViewportHeight();
    const scrollLeft = currentScrollLeft;

    const totalWidth = columnModel.totalWidth;
    const maxScrollLeft = Math.max(0, totalWidth - viewportWidth);
    const scrolledLeft = scrollLeft > 1;
    const scrolledRight = maxScrollLeft - scrollLeft > 1;

    if (scrolledLeft !== lastScrolledLeft) {
      rootEl.classList.toggle("is-scrolled-left", scrolledLeft);
      lastScrolledLeft = scrolledLeft;
    }
    if (scrolledRight !== lastScrolledRight) {
      rootEl.classList.toggle("is-scrolled-right", scrolledRight);
      lastScrolledRight = scrolledRight;
    }

    const avgRowHeight = Math.max(
      36,
      virtualEngine.getVirtualHeight() / Math.max(1, getRenderCount()),
    );
    const overscan = Math.max(2, Math.min(4, Math.ceil(220 / avgRowHeight)));
    const yRange = virtualEngine.computeYRangeDirect(virtualScrollTop, bodyViewportHeight, overscan);
    virtualScrollTop = yRange.virtualScrollTop;
    lastAnchorRowIndex = yRange.anchorRowIndex;

    const xRange = columnModel.getVisibleCenterRange(scrollLeft, viewportWidth || 1000, 2);

    const yRangeChanged = yRange.startIndex !== lastStartRow || yRange.endIndex !== lastEndRow;
    const xRangeChanged = xRange.startIndex !== lastStartCol || xRange.endIndex !== lastEndCol;
    const layoutChanged = layoutVersion !== lastLayoutVersion;
    const dataChanged = dataVersion !== lastDataVersion;
    const sortChanged = sortVersion !== lastSortVersion;
    const filterChanged = filterVersion !== lastFilterVersion;
    const selectionChanged = selectionVersion !== lastSelectionVersion;
    const rangeChanged = rangeVersion !== lastRangeVersion;
    const pinnedChanged = pinnedVersion !== lastPinnedVersion;
    const scrollTopChanged = virtualScrollTop !== lastRenderedScrollTop;

    // 滚动热路径短路：可见区间与版本均未变化时，仅轻量同步局部 Y 偏移、框选态与滑块位置
    if (
      !forceRender &&
      !yRangeChanged &&
      !xRangeChanged &&
      !layoutChanged &&
      !dataChanged &&
      !sortChanged &&
      !filterChanged &&
      !selectionChanged &&
      !pinnedChanged
    ) {
      if (scrollTopChanged || scrollLeft !== lastRenderedScrollLeft) {
        focusExpandController.onScroll();
        filterPopoverController.close();
        errorTooltipController.hide();
      }
      syncStickyGroupBar(yRange.anchorRowIndex);
      if (rangeChanged) {
        rowPool.updateRangeClassesOnly(cellBridge);
        lastRangeVersion = rangeVersion;
      }
      if (scrollTopChanged) {
        rowPool.updatePositionsOnly((idx) =>
          virtualEngine.getRowLocalY(idx, yRange.virtualScrollTop),
        );
        lastRenderedScrollTop = virtualScrollTop;
      }
      lastRenderedScrollLeft = scrollLeft;
      syncScrollbars(bodyViewportHeight, totalWidth, scrollLeft);
      return;
    }

    if (scrollTopChanged || scrollLeft !== lastRenderedScrollLeft || dataChanged || filterChanged) {
      focusExpandController.onScroll();
      filterPopoverController.close();
      errorTooltipController.hide();
    }
    syncStickyGroupBar(yRange.anchorRowIndex);

    forceRender = false;
    lastStartRow = yRange.startIndex;
    lastEndRow = yRange.endIndex;
    lastStartCol = xRange.startIndex;
    lastEndCol = xRange.endIndex;
    lastLayoutVersion = layoutVersion;
    lastDataVersion = dataVersion;
    lastSortVersion = sortVersion;
    lastFilterVersion = filterVersion;
    lastSelectionVersion = selectionVersion;
    lastRangeVersion = rangeVersion;
    lastPinnedVersion = pinnedVersion;
    lastRenderedScrollTop = virtualScrollTop;
    lastRenderedScrollLeft = scrollLeft;

    const totalWidthPx = `${totalWidth}px`;
    if (lastCanvasWidth !== totalWidthPx) {
      canvasEl.style.width = totalWidthPx;
      lastCanvasWidth = totalWidthPx;
    }

    const leftCols = columnModel.getLeftColumns();
    const centerCols = columnModel.getCenterColumns();
    const rightCols = columnModel.getRightColumns();

    const shouldRenderHeader =
      xRangeChanged || layoutChanged || sortChanged || filterChanged || selectionChanged;
    if (shouldRenderHeader) {
      const maxHeaderDepth = columnModel.maxHeaderDepth;
      headerRenderer.render({
        totalWidth,
        leftCols,
        centerCols,
        rightCols,
        startCol: xRange.startIndex,
        endCol: xRange.endIndex,
        leftSpacerWidth: xRange.leftSpacerWidth,
        rightSpacerWidth: xRange.rightSpacerWidth,
        sorts,
        activeFilterColIds: filterModel.hasActiveFilters()
          ? filterModel.getActiveColIdSet()
          : undefined,
        selectionHeaderState: selectionModel.getState().headerState,
        maxHeaderDepth,
        leftGroups:
          maxHeaderDepth > 1 ? columnModel.getHeaderGroups("left") : undefined,
        centerGroups:
          maxHeaderDepth > 1
            ? columnModel.getHeaderGroups("center", xRange.startIndex, xRange.endIndex)
            : undefined,
        rightGroups:
          maxHeaderDepth > 1 ? columnModel.getHeaderGroups("right") : undefined,
      });
    }

    const hasPinnedSection =
      pinnedTopRows.length > 0 || pinnedBottomRows.length > 0 || Boolean(options.showSummary);
    if (hasPinnedSection && (xRangeChanged || layoutChanged || dataChanged || pinnedChanged)) {
      pinnedRowRenderer.render({
        pinnedTopRows,
        pinnedBottomRows,
        showSummary: Boolean(options.showSummary),
        summaryLabel: options.summaryLabel ?? "合计",
        dataRows: displayRows,
        dataVersion,
        layoutVersion,
        totalWidth,
        displayCols: columnModel.getDisplayColumns(),
        leftCols,
        centerCols,
        rightCols,
        startCol: xRange.startIndex,
        endCol: xRange.endIndex,
        leftSpacerWidth: xRange.leftSpacerWidth,
        rightSpacerWidth: xRange.rightSpacerWidth,
        getRowKey: options.getRowKey,
        bridge: cellBridge,
        forceUpdate: layoutChanged || dataChanged || pinnedChanged,
      });
    } else if (!hasPinnedSection && (pinnedTopHeight > 0 || pinnedBottomHeight > 0)) {
      pinnedRowRenderer.render({
        pinnedTopRows: [],
        pinnedBottomRows: [],
        showSummary: false,
        summaryLabel: options.summaryLabel ?? "合计",
        dataRows: displayRows,
        dataVersion,
        layoutVersion,
        totalWidth,
        displayCols: columnModel.getDisplayColumns(),
        leftCols,
        centerCols,
        rightCols,
        startCol: xRange.startIndex,
        endCol: xRange.endIndex,
        leftSpacerWidth: xRange.leftSpacerWidth,
        rightSpacerWidth: xRange.rightSpacerWidth,
        getRowKey: options.getRowKey,
        bridge: cellBridge,
        forceUpdate: true,
      });
      pinnedTopHeight = 0;
      pinnedBottomHeight = 0;
    }

    syncScrollbars(bodyViewportHeight, totalWidth, scrollLeft);

    if (spanLayerRenderer && options.spanMethod) {
      spanLayerRenderer.render({
        spanMethod: options.spanMethod,
        rows: displayRows,
        entries: renderEntries,
        startRow: yRange.startIndex,
        endRow: yRange.endIndex,
        totalCount: getRenderCount(),
        getRowKey: options.getRowKey,
        getRowY: (idx) => virtualEngine.getRowLocalY(idx, yRange.virtualScrollTop),
        getRowHeight: (idx) => virtualEngine.getRowHeight(idx),
        leftCols,
        centerCols,
        rightCols,
        startCol: xRange.startIndex,
        endCol: xRange.endIndex,
        leftTotalWidth: columnModel.leftTotalWidth,
        rightTotalWidth: columnModel.rightTotalWidth,
        totalWidth,
        getColumnOffset: (colId) => columnModel.getColumnOffset(colId),
        bridge: cellBridge,
      });
    } else if (spanLayerRenderer) {
      spanLayerRenderer.clear();
    }

    rowPool.renderRange({
      rows: displayRows,
      entries: renderEntries,
      startRow: yRange.startIndex,
      endRow: yRange.endIndex,
      getRowKey: options.getRowKey,
      getRowY: (idx) => virtualEngine.getRowLocalY(idx, yRange.virtualScrollTop),
      getRowHeight: (idx) => virtualEngine.getRowHeight(idx),
      isRowMeasured: (idx) => virtualEngine.isRowMeasured(idx),
      isRowManualHeight: (key) => manualRowHeightKeys.has(key),
      isFixedDataRowMode:
        typeof options.rowHeight === "number" || typeof options.rowHeight === "function",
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
      stripe: stripeEnabled,
      currentRowKey,
      isRowSelected: (key) => selectionModel.isSelected(key),
      radioRowKey: selectionModel.getRadioKey(),
      lockHeightDuringDrag: isYDragging() || isFastDragging,
      rangeChanged,
      rowResizable: options.rowResizable,
      rowClassName: options.rowClassName,
      rowStyle: options.rowStyle,
    });

    syncEmptyState(getRenderCount() === 0);

    if (
      virtualEngine.isDynamicHeight &&
      !isYDragging() &&
      !isFastDragging &&
      scrollIdleTimer === null
    ) {
      scheduleUnmeasuredCheck();
    }
  };

  function scheduleUnmeasuredCheck(): void {
    if (destroyed || measurePending) return;
    measurePending = true;
    scheduler.scheduleMeasure(() => {
      measurePending = false;
      if (destroyed || !virtualEngine.isDynamicHeight || isYDragging() || isFastDragging) {
        return;
      }
      const measurements = rowPool.collectUnmeasuredHeights(
        (idx) => virtualEngine.isRowMeasured(idx),
        manualRowHeightKeys.size > 0 ? (key) => manualRowHeightKeys.has(key) : undefined,
      );
      if (measurements.length === 0) return;

      const prevMaxScroll = getMaxScrollTop();
      const wasAtBottom = prevMaxScroll > 0 && virtualScrollTop >= prevMaxScroll - 2;
      let totalScrollDelta = 0;
      let needsRelayout = false;
      for (let i = 0; i < measurements.length; i++) {
        const item = measurements[i]!;
        if (item.slot.generation !== item.generation) continue;
        if (item.slot.boundRowKey !== null) {
          if (manualRowHeightKeys.has(item.slot.boundRowKey)) continue;
          measuredHeightByKey.set(item.slot.boundRowKey, Math.round(item.height));
        }
        const res = virtualEngine.applyMeasuredHeight(
          item.rowIndex,
          item.height,
          lastAnchorRowIndex,
          false,
        );
        if (res.delta !== 0 || res.converged || item.hadLockedHeight) {
          needsRelayout = true;
        }
        totalScrollDelta += res.scrollDelta;
      }

      if (wasAtBottom) {
        virtualScrollTop = getMaxScrollTop();
        needsRelayout = true;
      } else if (totalScrollDelta !== 0 && shouldCompensateScrollTop()) {
        virtualScrollTop = clamp(virtualScrollTop + totalScrollDelta, 0, getMaxScrollTop());
      }
      if (needsRelayout) {
        // 仅当实测引发坐标变化或释放了拖拽行锁时，在同一 rAF 内同步更新坐标
        forceRender = true;
        renderSync();
      }
    });
  }

  function scheduleRender(): void {
    if (destroyed || renderPending) return;
    renderPending = true;
    scheduler.scheduleMutate(() => {
      if (!renderPending) return;
      renderSync();
    });
  }

  const syncViewportMetrics = (): boolean => {
    const nextWidth = viewportEl.clientWidth || rootEl.clientWidth;
    const nextHeader = headerEl.offsetHeight || headerHeight;
    const nextPinnedTop = pinnedRowRenderer.getTopHeight();
    const nextPinnedBottom = pinnedRowRenderer.getBottomHeight();
    const nextBodyHeight =
      bodyEl.clientHeight ||
      Math.max(0, viewportEl.clientHeight - nextHeader - nextPinnedTop - nextPinnedBottom);
    const nextViewportHeight =
      nextBodyHeight > 0
        ? nextHeader + nextPinnedTop + nextBodyHeight + nextPinnedBottom
        : viewportEl.clientHeight || rootEl.clientHeight;

    let changed = false;
    if (nextWidth > 0 && nextWidth !== viewportWidth) {
      viewportWidth = nextWidth;
      rootEl.style.setProperty("--ut-viewport-w", `${nextWidth}px`);
      columnModel.layout(viewportWidth);
      layoutVersion += 1;
      changed = true;
    }
    if (nextViewportHeight > 0 && nextViewportHeight !== viewportHeight) {
      viewportHeight = nextViewportHeight;
      changed = true;
    }
    if (nextHeader > 0 && nextHeader !== headerHeight) {
      headerHeight = nextHeader;
      changed = true;
    }
    if (nextPinnedTop !== pinnedTopHeight) {
      pinnedTopHeight = nextPinnedTop;
      changed = true;
    }
    if (nextPinnedBottom !== pinnedBottomHeight) {
      pinnedBottomHeight = nextPinnedBottom;
      changed = true;
    }
    if (nextBodyHeight > 0 && nextBodyHeight !== cachedBodyHeight) {
      cachedBodyHeight = nextBodyHeight;
      changed = true;
    }

    if (changed) {
      syncScrollbars(getBodyViewportHeight(), columnModel.totalWidth);
    }
    return changed;
  };

  const stopTouchInertia = (): void => {
    if (touchInertiaRaf !== null) {
      cancelAnimationFrame(touchInertiaRaf);
      touchInertiaRaf = null;
    }
  };

  const handleScrollIdle = (): void => {
    scrollIdleTimer = null;
    if (destroyed) return;
    const wasFastDragging = isFastDragging;
    isFastDragging = false;
    if (wasFastDragging) {
      forceRender = true;
      scheduleRender();
    }
    if (virtualEngine.isDynamicHeight) {
      scheduleUnmeasuredCheck();
    }
  };

  const applyVerticalScroll = (nextTop: number, fromDrag: boolean, immediate = true): void => {
    const clampedTop = clamp(nextTop, 0, getMaxScrollTop());
    const deltaY = Math.abs(clampedTop - virtualScrollTop);
    virtualScrollTop = clampedTop;

    if (fromDrag || deltaY >= 150) {
      isFastDragging = true;
      suppressAnchorCompensationUntil = performance.now() + 180;
    }

    if (scrollIdleTimer !== null) {
      window.clearTimeout(scrollIdleTimer);
    }
    scrollIdleTimer = window.setTimeout(handleScrollIdle, 140);

    scrollbarY.showActivity();
    if (immediate) {
      renderSync();
    } else {
      scheduleRender();
    }
    emit("scroll", {
      scrollTop: virtualScrollTop,
      scrollLeft: currentScrollLeft,
    });
  };

  scrollbarY = new OverlayScrollbar({
    axis: "y",
    container: rootEl,
    onScroll: (nextOffset, fromDrag) => {
      stopTouchInertia();
      applyVerticalScroll(nextOffset, fromDrag, !fromDrag);
    },
    onDragStateChange: (dragging) => {
      if (dragging) {
        stopTouchInertia();
        isFastDragging = true;
        suppressAnchorCompensationUntil = performance.now() + 180;
        return;
      }
      suppressAnchorCompensationUntil = performance.now() + 120;
      if (scrollIdleTimer === null && !destroyed) {
        handleScrollIdle();
      }
    },
  });

  scrollbarX = new OverlayScrollbar({
    axis: "x",
    container: rootEl,
    onScroll: (nextOffset) => {
      currentScrollLeft = nextOffset;
      viewportEl.scrollLeft = nextOffset;
      scrollbarX.showActivity();
      scheduleRender();
      emit("scroll", {
        scrollTop: virtualScrollTop,
        scrollLeft: currentScrollLeft,
      });
    },
  });

  const handleHorizontalScroll = (): void => {
    const nextLeft = viewportEl.scrollLeft;
    if (nextLeft === lastRenderedScrollLeft) return;
    currentScrollLeft = nextLeft;
    scrollbarX.showActivity();
    renderSync();
    emit("scroll", {
      scrollTop: virtualScrollTop,
      scrollLeft: currentScrollLeft,
    });
  };

  const handleViewportWheel = (event: WheelEvent): void => {
    if (event.ctrlKey || event.metaKey) return;
    const currentBodyHeight = getBodyViewportHeight();
    let deltaY = event.deltaY;
    let deltaX = event.deltaX;
    if (event.deltaMode === 1) {
      deltaY *= 36;
      deltaX *= 36;
    } else if (event.deltaMode === 2) {
      deltaY *= currentBodyHeight;
      deltaX *= viewportWidth || 800;
    }

    // Shift + 滚轮：转发为横向滚动，满足宽表横移习惯
    if (event.shiftKey && deltaX === 0 && deltaY !== 0) {
      const maxLeft = Math.max(0, columnModel.totalWidth - viewportWidth);
      if (maxLeft > 0) {
        const prevLeft = currentScrollLeft;
        const nextLeft = clamp(prevLeft + deltaY, 0, maxLeft);
        if (nextLeft !== prevLeft) {
          event.preventDefault();
          currentScrollLeft = nextLeft;
          viewportEl.scrollLeft = nextLeft;
          scrollbarX.showActivity();
          renderSync();
          emit("scroll", {
            scrollTop: virtualScrollTop,
            scrollLeft: currentScrollLeft,
          });
        }
      }
      return;
    }

    // 若事件源自单元格内嵌套的可纵向滚动控件（如多行 textarea / 内部列表），优先放行给内部消费
    if (canDescendantScrollY(event.target, viewportEl, deltaY)) {
      return;
    }

    const maxTop = getMaxScrollTop();
    if (deltaY !== 0 && maxTop > 0) {
      const nextTop = clamp(virtualScrollTop + deltaY, 0, maxTop);
      if (nextTop !== virtualScrollTop) {
        event.preventDefault();
        stopTouchInertia();
        if (deltaX !== 0) {
          const maxLeft = Math.max(0, columnModel.totalWidth - viewportWidth);
          const nextLeft = clamp(currentScrollLeft + deltaX, 0, maxLeft);
          currentScrollLeft = nextLeft;
          viewportEl.scrollLeft = nextLeft;
        }
        applyVerticalScroll(nextTop, false, false);
      }
    }
  };

  const handleBodyTouchStart = (event: TouchEvent): void => {
    if (event.touches.length !== 1) return;
    stopTouchInertia();
    const touch = event.touches[0]!;
    touchStartY = touch.clientY;
    touchLastY = touch.clientY;
    touchLastTime = performance.now();
    touchVelocityY = 0;
    touchActive = true;
  };

  const handleBodyTouchMove = (event: TouchEvent): void => {
    if (!touchActive || event.touches.length !== 1) return;
    const touch = event.touches[0]!;
    const curY = touch.clientY;
    const dy = touchLastY - curY;
    const now = performance.now();
    const dt = Math.max(8, now - touchLastTime);
    touchLastY = curY;
    touchLastTime = now;
    if (Math.abs(dy) > 0.5) {
      touchVelocityY = dy / dt;
    }

    const maxTop = getMaxScrollTop();
    if (Math.abs(curY - touchStartY) > 4 && maxTop > 0) {
      const nextTop = clamp(virtualScrollTop + dy, 0, maxTop);
      if (nextTop !== virtualScrollTop) {
        event.preventDefault();
        applyVerticalScroll(nextTop, true);
      }
    }
  };

  const handleBodyTouchEnd = (): void => {
    if (!touchActive) return;
    touchActive = false;
    let velocity = touchVelocityY;
    const maxTop = getMaxScrollTop();
    if (Math.abs(velocity) <= 0.15 || maxTop <= 0) {
      return;
    }
    let lastFrameTime = performance.now();
    const tickInertia = (now: number): void => {
      if (destroyed || touchActive) {
        touchInertiaRaf = null;
        return;
      }
      const dt = Math.min(32, Math.max(4, now - lastFrameTime));
      lastFrameTime = now;
      const stepDelta = velocity * dt;
      const curMax = getMaxScrollTop();
      const nextTop = clamp(virtualScrollTop + stepDelta, 0, curMax);
      const hitBoundary = nextTop === virtualScrollTop;
      if (!hitBoundary) {
        applyVerticalScroll(nextTop, true);
      }
      velocity *= Math.pow(0.94, dt / 16);
      if (hitBoundary || Math.abs(velocity) < 0.08) {
        touchInertiaRaf = null;
        return;
      }
      touchInertiaRaf = requestAnimationFrame(tickInertia);
    };
    touchInertiaRaf = requestAnimationFrame(tickInertia);
  };

  const isUtilityCol = (col: { def: ColumnDef<Row> } | undefined): boolean =>
    !col || col.def.type === "checkbox" || col.def.type === "radio" || col.def.type === "expand";

  const resolveCellTargetFromEvent = (target: EventTarget | null): RangePoint | null => {
    if (!(target instanceof Element)) return null;
    const cellEl = target.closest<HTMLElement>(".ut-cell[data-col-id]");
    const rowEl = cellEl?.closest<HTMLElement>(".ut-row[data-row-index]");
    if (!cellEl || !rowEl) return null;
    const colId = cellEl.dataset.colId;
    const rowIdxStr = rowEl.dataset.rowIndex;
    if (!colId || rowIdxStr === undefined) return null;
    const col = columnModel.getColumn(colId);
    if (isUtilityCol(col)) return null;
    ensureVisibleColMap();
    const colIndex = visibleColIndexMap.get(colId);
    const rowIndex = Number(rowIdxStr);
    if (colIndex === undefined || Number.isNaN(rowIndex)) return null;
    const item = getDataAtRenderIndex(rowIndex);
    if (!item) return null;
    return { rowIndex, colIndex, rowKey: item.rowKey };
  };

  const resolveCellTargetFromPoint = (clientX: number, clientY: number): RangePoint | null => {
    const bodyRect = bodyEl.getBoundingClientRect();
    const entryCount = getRenderCount();
    if (bodyRect.width <= 0 || bodyRect.height <= 0 || entryCount === 0) return null;
    const localX = clamp(clientX - bodyRect.left, 0, Math.max(0, bodyRect.width - 1));
    const localY = clamp(clientY - bodyRect.top, 0, Math.max(0, bodyRect.height - 1));
    let rowIndex = virtualEngine.getRowIndexAtOffset(virtualScrollTop + localY);
    if (rowIndex < 0 || rowIndex >= entryCount) return null;
    let item = getDataAtRenderIndex(rowIndex);
    if (!item) {
      // 落入非数据通栏/展开行时就近回溯最近的数据行，保障跨展开行拖拽丝滑
      for (let d = 1; d <= 3; d++) {
        const up = getDataAtRenderIndex(rowIndex - d);
        if (up) {
          rowIndex -= d;
          item = up;
          break;
        }
        const down = getDataAtRenderIndex(rowIndex + d);
        if (down) {
          rowIndex += d;
          item = down;
          break;
        }
      }
    }
    if (!item) return null;

    const displayCols = columnModel.getDisplayColumns();
    let colIndex = columnModel.getDisplayColumnIndexAtViewportX(
      localX,
      currentScrollLeft,
      viewportWidth || bodyRect.width,
    );
    if (colIndex < 0) return null;
    while (colIndex < displayCols.length - 1 && isUtilityCol(displayCols[colIndex])) {
      colIndex++;
    }
    const col = displayCols[colIndex];
    if (isUtilityCol(col)) return null;
    return { rowIndex, colIndex, rowKey: item.rowKey };
  };

  const updateRangeSelection = (
    nextAnchor: RangePoint | null,
    nextEnd: RangePoint | null,
  ): void => {
    rangeAnchor = nextAnchor;
    rangeEnd = nextEnd;
    rangeVersion += 1;
    renderSync();
    emit("range-selection-change", { range: toPublicCellRange() });
    refreshStatusBar();
  };

  const stopRangeAutoScroll = (): void => {
    if (rangeAutoScrollRaf !== null) {
      cancelAnimationFrame(rangeAutoScrollRaf);
      rangeAutoScrollRaf = null;
    }
  };

  const computeRangeAutoScrollDelta = (
    pointer: { x: number; y: number },
  ): { deltaX: number; deltaY: number } => {
    const bodyRect = bodyEl.getBoundingClientRect();
    const edge = 28;
    let deltaY = 0;
    let deltaX = 0;

    if (pointer.y < bodyRect.top + edge && virtualScrollTop > 0) {
      deltaY = -clamp(Math.ceil((bodyRect.top + edge - pointer.y) / 4), 4, 24);
    } else if (pointer.y > bodyRect.bottom - edge && virtualScrollTop < getMaxScrollTop()) {
      deltaY = clamp(Math.ceil((pointer.y - (bodyRect.bottom - edge)) / 4), 4, 24);
    }

    const maxLeft = Math.max(0, columnModel.totalWidth - (viewportWidth || bodyRect.width));
    if (pointer.x < bodyRect.left + edge && currentScrollLeft > 0) {
      deltaX = -clamp(Math.ceil((bodyRect.left + edge - pointer.x) / 4), 4, 24);
    } else if (pointer.x > bodyRect.right - edge && currentScrollLeft < maxLeft) {
      deltaX = clamp(Math.ceil((pointer.x - (bodyRect.right - edge)) / 4), 4, 24);
    }

    return { deltaX, deltaY };
  };

  const ensureRangeAutoScrollLoop = (): void => {
    if (rangeAutoScrollRaf !== null || !isRangeDragging || destroyed) return;
    const step = (): void => {
      rangeAutoScrollRaf = null;
      if (destroyed || !isRangeDragging || !rangeAnchor || !lastRangePointer) return;
      const { deltaX, deltaY } = computeRangeAutoScrollDelta(lastRangePointer);
      if (deltaX === 0 && deltaY === 0) return;

      if (deltaY !== 0) {
        virtualScrollTop = clamp(virtualScrollTop + deltaY, 0, getMaxScrollTop());
        scrollbarY.showActivity();
      }
      if (deltaX !== 0) {
        const maxLeft = Math.max(0, columnModel.totalWidth - viewportWidth);
        const nextLeft = clamp(currentScrollLeft + deltaX, 0, maxLeft);
        currentScrollLeft = nextLeft;
        viewportEl.scrollLeft = nextLeft;
        scrollbarX.showActivity();
      }

      const pos = resolveCellTargetFromPoint(lastRangePointer.x, lastRangePointer.y);
      if (
        pos &&
        (!rangeEnd || rangeEnd.rowIndex !== pos.rowIndex || rangeEnd.colIndex !== pos.colIndex)
      ) {
        updateRangeSelection(rangeAnchor, pos);
      } else {
        renderSync();
      }
      rangeAutoScrollRaf = requestAnimationFrame(step);
    };
    rangeAutoScrollRaf = requestAnimationFrame(step);
  };

  const handleBodyPointerDown = (event: PointerEvent): void => {
    if (!rangeEnabled || event.button !== 0 || event.detail >= 2) return;
    const target = event.target as Element | null;
    if (!target || isInteractiveElement(target as HTMLElement)) return;
    if (options.rowResizable) {
      const hitRow = (target as HTMLElement).closest<HTMLElement>(".ut-row");
      if (hitRow && hitRow.getBoundingClientRect().bottom - event.clientY <= 5) {
        return;
      }
    }
    const pos = resolveCellTargetFromEvent(target);
    if (!pos) return;
    event.preventDefault();
    window.getSelection()?.removeAllRanges();
    rootEl.focus({ preventScroll: true });
    if (event.shiftKey && rangeAnchor) {
      updateRangeSelection(rangeAnchor, pos);
    } else {
      isRangeDragging = true;
      lastRangePointer = { x: event.clientX, y: event.clientY };
      rootEl.classList.add("is-range-dragging");
      updateRangeSelection(pos, pos);
    }
  };

  /** 框选拖拽：每帧最多执行一次命中测试与重绘，消除高频 pointermove 带来的重复渲染 */
  let rangeMoveFrame: number | null = null;
  let rangeMoveTarget: EventTarget | null = null;

  const processRangeMove = (): void => {
    rangeMoveFrame = null;
    if (!isRangeDragging || !rangeAnchor || !lastRangePointer) return;
    const pos =
      resolveCellTargetFromEvent(rangeMoveTarget) ??
      resolveCellTargetFromPoint(lastRangePointer.x, lastRangePointer.y);
    if (
      pos &&
      (!rangeEnd || rangeEnd.rowIndex !== pos.rowIndex || rangeEnd.colIndex !== pos.colIndex)
    ) {
      updateRangeSelection(rangeAnchor, pos);
    }
    const { deltaX, deltaY } = computeRangeAutoScrollDelta(lastRangePointer);
    if (deltaX !== 0 || deltaY !== 0) {
      ensureRangeAutoScrollLoop();
    } else {
      stopRangeAutoScroll();
    }
  };

  const handleWindowPointerMoveRange = (event: PointerEvent): void => {
    if (!isRangeDragging || !rangeAnchor) return;
    lastRangePointer = { x: event.clientX, y: event.clientY };
    rangeMoveTarget = event.target;
    if (rangeMoveFrame === null) rangeMoveFrame = requestAnimationFrame(processRangeMove);
  };

  const handleWindowPointerUpRange = (): void => {
    if (!isRangeDragging && rangeAutoScrollRaf === null) return;
    if (rangeMoveFrame !== null) {
      cancelAnimationFrame(rangeMoveFrame);
      processRangeMove();
    }
    isRangeDragging = false;
    lastRangePointer = null;
    rangeMoveTarget = null;
    stopRangeAutoScroll();
    rootEl.classList.remove("is-range-dragging");
  };

  const handleDocumentPaste = (event: ClipboardEvent): void => {
    if (
      destroyed ||
      clipboardCfg.enabled === false ||
      clipboardCfg.allowPaste === false
    ) {
      return;
    }
    const activeEl = document.activeElement;
    if (!activeEl || !rootEl.contains(activeEl) || isEditableElement(activeEl)) return;
    const bounds = getNormalizedRangeBounds();
    if (!bounds) return;

    const text = event.clipboardData?.getData("text/plain") ?? "";
    if (!text) return;

    event.preventDefault();
    const rawLines = text.replace(/\r\n/g, "\n").replace(/\n$/, "").split("\n");
    const matrix = rawLines.map((line) => line.split("\t"));
    const displayCols = columnModel.getDisplayColumns();
    const entryCount = getRenderCount();
    let updatedRows = 0;
    const histBatch: HistoryFieldChange[] = [];
    const flashTargets: Array<{ rowKey: RowKey; colId: string }> = [];

    let dataOffset = 0;
    for (let renderIdx = bounds.minRow; renderIdx < entryCount && dataOffset < matrix.length; renderIdx++) {
      const item = getDataAtRenderIndex(renderIdx);
      if (!item) continue;
      const { row, rowKey, dataIndex } = item;
      const lineCells = matrix[dataOffset++]!;
      const changes: FieldChange[] = [];

      for (let dc = 0; dc < lineCells.length; dc++) {
        const targetColIdx = bounds.minCol + dc;
        if (targetColIdx >= displayCols.length) break;
        const col = displayCols[targetColIdx]!;
        const field = col.def.field;
        if (!field || isUtilityCol(col)) continue;

        const rawCellText = lineCells[dc] ?? "";
        const oldValue = getValueByPath(row, field);
        let newValue: unknown;
        if (clipboardCfg.parseCellValue) {
          newValue = clipboardCfg.parseCellValue({
            text: rawCellText,
            row,
            rowIndex: dataIndex,
            colId: col.colId,
            oldValue,
          });
        } else if (typeof oldValue === "number") {
          const trimmed = rawCellText.trim();
          const num = Number(trimmed);
          newValue = trimmed !== "" && !Number.isNaN(num) ? num : rawCellText;
        } else {
          newValue = rawCellText;
        }

        if (oldValue !== newValue) {
          recordOriginalField(rowKey, field, oldValue);
          setValueByPath(row, field, newValue);
          changes.push({ field, oldValue, newValue, colId: col.colId });
          histBatch.push({ rowKey, colId: col.colId, field, oldValue, newValue });
          flashTargets.push({ rowKey, colId: col.colId });
        }
      }

      if (changes.length > 0) {
        if (!insertedKeys.has(rowKey)) {
          updatedRowMap.set(rowKey, row);
        }
        if (virtualEngine.isDynamicHeight) {
          virtualEngine.invalidateRow(renderIdx);
          rowPool.clearMinHeights([rowKey]);
        }
        rowPool.markRowDirty(rowKey);
        updatedRows++;
        emit("row-change", {
          row,
          rowKey,
          rowIndex: dataIndex,
          changes,
          source: "paste",
        });
        revalidateRowIfNeeded(row, dataIndex, rowKey);
      }
    }

    if (updatedRows > 0) {
      historyModel.record(histBatch);
      if (undoRedoEnabled) emitHistoryChange();
      dataVersion += 1;
      forceRender = true;
      renderSync();
      triggerFlashCells(flashTargets);
      refreshStatusBar();
    }

    const range = toPublicCellRange();
    if (range) {
      emit("paste", { text, updatedRows, range });
    }
  };

  const handleRootClick = (event: MouseEvent): void => {
    const target = event.target as HTMLElement | null;
    if (!target || target.closest("[data-ut-grid-id]") !== rootEl) return;
    if (isInteractiveElement(target)) return;

    rootEl.focus({ preventScroll: true });

    const rowEl = target.closest<HTMLElement>(".ut-row");
    if (!rowEl) return;

    const rowIndexStr = rowEl.dataset.rowIndex;
    if (rowIndexStr === undefined) return;
    const item = getDataAtRenderIndex(Number(rowIndexStr));
    if (!item) return;

    const { row, rowKey, dataIndex } = item;
    if (options.highlightCurrentRow && currentRowKey !== rowKey) {
      currentRowKey = rowKey;
      forceRender = true;
      scheduleRender();
    }

    emit("row-click", { row, rowKey, rowIndex: dataIndex, event });

    if (options.selection?.selectOnRowClick) {
      instance.toggleRowSelection(rowKey);
    }

    const cellEl = target.closest<HTMLElement>(".ut-cell");
    const colId = cellEl?.dataset.colId;
    if (colId) {
      const resolvedCol = columnModel.getColumn(colId);
      if (resolvedCol) {
        emit("cell-click", {
          row,
          rowKey,
          rowIndex: dataIndex,
          column: resolvedCol.def,
          colId,
          event,
        });
      }
    }
  };

  const handleRootFieldAutoClear = (event: Event): void => {
    if (destroyed || !validationModel.hasValidator()) return;
    const target = event.target as HTMLElement | null;
    if (!target || target.closest("[data-ut-grid-id]") !== rootEl) return;
    if (!isEditableElement(target)) return;
    const rowEl = target.closest<HTMLElement>(".ut-row[data-row-index]");
    if (!rowEl || rowEl.dataset.rowIndex === undefined) return;
    const item = getDataAtRenderIndex(Number(rowEl.dataset.rowIndex));
    if (!item || !validationModel.hasRowErrors(item.rowKey)) return;
    revalidateRowIfNeeded(item.row, item.dataIndex, item.rowKey);
  };

  const handleDocumentKeyDown = (event: KeyboardEvent): void => {
    const activeEl = document.activeElement;
    if (
      searchEnabled &&
      (event.ctrlKey || event.metaKey) &&
      event.key.toLowerCase() === "f" &&
      activeEl &&
      rootEl.contains(activeEl)
    ) {
      event.preventDefault();
      instance.openSearch();
      return;
    }

    if (event.key === "Escape") {
      if (searchBarController.isOpen()) {
        event.preventDefault();
        instance.closeSearch();
        return;
      }
      if (isMaximized) {
        instance.toggleMaximize(false);
        return;
      }
    }

    if (!activeEl || !rootEl.contains(activeEl) || isEditableElement(activeEl)) {
      return;
    }

    const lowerKey = event.key.toLowerCase();
    if (undoRedoEnabled && (event.ctrlKey || event.metaKey)) {
      if (lowerKey === "z" && !event.shiftKey) {
        event.preventDefault();
        instance.undo();
        return;
      }
      if (lowerKey === "y" || (lowerKey === "z" && event.shiftKey)) {
        event.preventDefault();
        instance.redo();
        return;
      }
    }

    if (
      (event.ctrlKey || event.metaKey) &&
      lowerKey === "c" &&
      clipboardCfg.enabled !== false &&
      rangeAnchor !== null &&
      !window.getSelection()?.toString()
    ) {
      event.preventDefault();
      void instance.copySelection();
      return;
    }

    if (
      rangeEnabled &&
      rangeAnchor !== null &&
      (event.key === "ArrowUp" ||
        event.key === "ArrowDown" ||
        event.key === "ArrowLeft" ||
        event.key === "ArrowRight")
    ) {
      const displayCols = columnModel.getDisplayColumns();
      const entryCount = getRenderCount();
      if (entryCount > 0 && displayCols.length > 0) {
        event.preventDefault();
        const base = event.shiftKey && rangeEnd ? rangeEnd : rangeAnchor;
        let nextRow = base.rowIndex;
        let nextCol = base.colIndex;
        if (event.key === "ArrowUp") nextRow -= 1;
        else if (event.key === "ArrowDown") nextRow += 1;
        else if (event.key === "ArrowLeft") nextCol -= 1;
        else if (event.key === "ArrowRight") nextCol += 1;

        let minSelectableCol = 0;
        while (
          minSelectableCol < displayCols.length - 1 &&
          isUtilityCol(displayCols[minSelectableCol])
        ) {
          minSelectableCol++;
        }
        nextRow = clamp(nextRow, 0, entryCount - 1);
        nextCol = clamp(nextCol, minSelectableCol, displayCols.length - 1);
        const item = getDataAtRenderIndex(nextRow);
        const target: RangePoint = {
          rowIndex: nextRow,
          colIndex: nextCol,
          rowKey: item ? item.rowKey : rangeAnchor.rowKey,
        };
        if (event.shiftKey) {
          updateRangeSelection(rangeAnchor, target);
        } else {
          updateRangeSelection(target, target);
        }
        const rowTop = virtualEngine.getRowTop(nextRow);
        const rowH = virtualEngine.getRowHeight(nextRow);
        const bodyH = getBodyViewportHeight();
        if (rowTop < virtualScrollTop) {
          applyVerticalScroll(rowTop, false);
        } else if (rowTop + rowH > virtualScrollTop + bodyH) {
          applyVerticalScroll(rowTop + rowH - bodyH, false);
        }
        return;
      }
    }

    const maxTop = getMaxScrollTop();
    if (maxTop <= 0) return;

    let nextTop: number | null = null;
    if (event.key === "PageDown") {
      nextTop = virtualScrollTop + Math.round(getBodyViewportHeight() * 0.9);
    } else if (event.key === "PageUp") {
      nextTop = virtualScrollTop - Math.round(getBodyViewportHeight() * 0.9);
    } else if (event.key === "Home") {
      nextTop = 0;
    } else if (event.key === "End") {
      nextTop = maxTop;
    }

    if (nextTop !== null) {
      event.preventDefault();
      stopTouchInertia();
      applyVerticalScroll(nextTop, false);
    }
  };

  const handleBodyPointerOver = (event: PointerEvent): void => {
    if (!crosshairEnabled || isRangeDragging || isYDragging() || isFastDragging) return;
    const cellEl = (event.target as HTMLElement | null)?.closest<HTMLElement>(".ut-cell");
    const nextColId = cellEl?.dataset.colId ?? null;
    if (nextColId === activeCrosshairColId) return;
    activeCrosshairColId = nextColId;
    rowPool.updateVisualHighlightsOnly(cellBridge);
  };

  const handleBodyPointerLeave = (): void => {
    if (activeCrosshairColId === null) return;
    activeCrosshairColId = null;
    rowPool.updateVisualHighlightsOnly(cellBridge);
  };

  viewportEl.addEventListener("scroll", handleHorizontalScroll, { passive: true });
  viewportEl.addEventListener("wheel", handleViewportWheel, { passive: false });
  bodyEl.addEventListener("pointerdown", handleBodyPointerDown);
  bodyEl.addEventListener("pointerover", handleBodyPointerOver);
  bodyEl.addEventListener("pointerleave", handleBodyPointerLeave);
  bodyEl.addEventListener("touchstart", handleBodyTouchStart, { passive: true });
  bodyEl.addEventListener("touchmove", handleBodyTouchMove, { passive: false });
  bodyEl.addEventListener("touchend", handleBodyTouchEnd);
  bodyEl.addEventListener("touchcancel", handleBodyTouchEnd);
  window.addEventListener("pointermove", handleWindowPointerMoveRange);
  window.addEventListener("pointerup", handleWindowPointerUpRange);
  window.addEventListener("pointercancel", handleWindowPointerUpRange);
  rootEl.addEventListener("click", handleRootClick);
  rootEl.addEventListener("input", handleRootFieldAutoClear);
  rootEl.addEventListener("change", handleRootFieldAutoClear);
  document.addEventListener("keydown", handleDocumentKeyDown);
  document.addEventListener("paste", handleDocumentPaste);

  const focusExpandController = new FocusExpandController<Row>({
    rootEl,
    bodyEl,
    getGlobalConfig: () => options.focusExpand,
    getColumn: (colId) => columnModel.getColumn(colId),
    isRangeDragging: () => isRangeDragging,
  });

  /** 统一执行一批撤销或重做变更并同步校验、闪现与状态栏 */
  const applyHistoryBatch = (
    batch: HistoryFieldChange[],
    direction: "undo" | "redo",
  ): void => {
    const grouped = new Map<
      RowKey,
      { row: Row; dataIndex: number; changes: FieldChange[] }
    >();
    const flashTargets: Array<{ rowKey: RowKey; colId: string }> = [];

    for (let i = 0; i < batch.length; i++) {
      const item = batch[i]!;
      const renderIdx = rowIndexMap.get(item.rowKey);
      const dataEntry = renderIdx !== undefined ? getDataAtRenderIndex(renderIdx) : null;
      if (!dataEntry) continue;

      const targetVal = direction === "undo" ? item.oldValue : item.newValue;
      const prevVal = getValueByPath(dataEntry.row, item.field);
      setValueByPath(dataEntry.row, item.field, targetVal);
      if (!insertedKeys.has(item.rowKey)) {
        updatedRowMap.set(item.rowKey, dataEntry.row);
      }

      let bucket = grouped.get(item.rowKey);
      if (!bucket) {
        bucket = { row: dataEntry.row, dataIndex: dataEntry.dataIndex, changes: [] };
        grouped.set(item.rowKey, bucket);
      }
      bucket.changes.push({
        field: item.field,
        oldValue: prevVal,
        newValue: targetVal,
        colId: item.colId,
      });
      if (flashTargets.length < 60) {
        flashTargets.push({ rowKey: item.rowKey, colId: item.colId });
      }
    }

    for (const [rowKey, bucket] of grouped.entries()) {
      const renderIdx = rowIndexMap.get(rowKey);
      invalidateMeasuredRow(renderIdx, rowKey);
      rowPool.markRowDirty(rowKey);
      emit("row-change", {
        row: bucket.row,
        rowKey,
        rowIndex: bucket.dataIndex,
        changes: bucket.changes,
        source: direction,
      });
      revalidateRowIfNeeded(bucket.row, bucket.dataIndex, rowKey);
    }

    if (grouped.size > 0) {
      dataVersion += 1;
      forceRender = true;
      renderSync();
      triggerFlashCells(flashTargets);
    } else {
      rowPool.updateVisualHighlightsOnly(cellBridge);
    }
    emitHistoryChange();
    refreshStatusBar();
  };

  /** 根据指定方向切换列排序状态 */
  const toggleSortColumn = (colId: string, order: "asc" | "desc" | null): void => {
    sorts = order ? [{ colId, order }] : [];
    sortVersion += 1;
    applySortAndRebuild(true);
    emit("sort-change", { sorts: [...sorts], triggerColId: colId, order });
    renderSync();
  };

  /** 通过 ColumnStateSnapshot 变更列冻结侧 */
  const setColumnFixed = (colId: string, fixed: "left" | "right" | null): void => {
    const next = columnModel.getColumnState().map((s) =>
      s.id === colId ? { ...s, fixed } : s,
    );
    instance.applyColumnState(next);
  };

  /** 通过 ColumnStateSnapshot 隐藏指定列 */
  const hideColumn = (colId: string): void => {
    const next = columnModel.getColumnState().map((s) =>
      s.id === colId ? { ...s, visible: false } : s,
    );
    instance.applyColumnState(next);
  };

  /** 将当前展示矩阵导出并触发 CSV 文件下载 */
  const exportCsvData = (): void => {
    const matrix = instance.getExportData();
    const escapeCell = (val: string | number | boolean | null | undefined): string => {
      if (val === null || val === undefined) return "";
      const raw = String(val);
      return /[,"\r\n]/.test(raw) ? `"${raw.replace(/"/g, '""')}"` : raw;
    };
    const lines = [
      matrix.headers.map(escapeCell).join(","),
      ...matrix.rows.map((r) => r.map(escapeCell).join(",")),
    ];
    const blob = new Blob([`\uFEFF${lines.join("\r\n")}`], {
      type: "text/csv;charset=utf-8;",
    });
    const url = URL.createObjectURL(blob);
    const link = document.createElement("a");
    link.href = url;
    link.download = "utable-export.csv";
    document.body.appendChild(link);
    link.click();
    link.remove();
    URL.revokeObjectURL(url);
  };

  /** 将当前搜索命中格定位滚动入视口 */
  const scrollToSearchMatch = (match: SearchMatch | null): void => {
    if (!match) return;
    instance.scrollToCell(match.rowKey, match.colId);
  };

  /** 在不丢失数值类型的前提下执行关键词文本替换 */
  const replaceCellQueryValue = (
    oldValue: unknown,
    query: string,
    replacement: string,
    caseSensitive: boolean,
  ): unknown => {
    const baseText = oldValue !== null && oldValue !== undefined ? String(oldValue) : "";
    const escaped = query.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
    const regex = new RegExp(escaped, caseSensitive ? "g" : "gi");
    const nextStr = baseText.replace(regex, replacement);
    if (typeof oldValue === "number") {
      const trimmed = nextStr.trim();
      const num = Number(trimmed);
      if (trimmed !== "" && !Number.isNaN(num) && Number.isFinite(num)) {
        return num;
      }
    }
    return nextStr;
  };

  const contextMenuController = new ContextMenuController<Row>({
    rootEl,
    headerEl,
    bodyEl,
    pinnedBottomEl,
    grid: gridProxy,
    getConfig: () => options.contextMenu,
    getColumn: (colId) => columnModel.getColumn(colId),
    getDataByRenderIndex: (idx) => getDataAtRenderIndex(idx),
    canUndo: () => historyModel.getSnapshot().canUndo,
    canRedo: () => historyModel.getSnapshot().canRedo,
    canExpandRow: (row, dataIndex) => isRowExpandable(row, dataIndex),
    isRowExpanded: (rowKey) => expandedRowKeys.has(rowKey),
    toggleSortColumn,
    setColumnFixed,
    hideColumn,
    exportCsvData,
  });

  const searchBarController = new SearchBarController({
    rootEl,
    getConfig: () => options.search,
    getLocale: () => currentLocale,
    onSearch: (query, caseSensitive) =>
      instance.find(query, { caseSensitive, jumpToFirst: true }),
    onNext: () => instance.findNext(),
    onPrev: () => instance.findPrev(),
    onReplaceActive: (replacement) => {
      instance.replaceActive(replacement);
    },
    onReplaceAll: (replacement) => {
      instance.replaceAll(replacement);
    },
    onClose: () => {
      instance.closeSearch();
    },
  });

  const moveFlatSourceRow = (
    sourceKey: RowKey,
    targetKey: RowKey,
    position: "before" | "after",
  ): boolean => {
    const srcIdx = sourceRows.findIndex((r, idx) => options.getRowKey(r, idx) === sourceKey);
    const tgtIdx = sourceRows.findIndex((r, idx) => options.getRowKey(r, idx) === targetKey);
    if (srcIdx < 0 || tgtIdx < 0 || srcIdx === tgtIdx) return false;
    const [moved] = sourceRows.splice(srcIdx, 1);
    if (!moved) return false;
    const nextTgtIdx = sourceRows.findIndex((r, idx) => options.getRowKey(r, idx) === targetKey);
    if (nextTgtIdx < 0) return false;
    sourceRows.splice(position === "before" ? nextTgtIdx : nextTgtIdx + 1, 0, moved);
    return true;
  };

  const moveTreeSourceRow = (
    sourceKey: RowKey,
    targetKey: RowKey,
    position: "before" | "after" | "inside",
  ): boolean => {
    const childrenField = options.tree?.childrenField ?? "children";
    let detached: Row | null = null;

    const detachNode = (list: Row[]): boolean => {
      for (let i = 0; i < list.length; i++) {
        const node = list[i]!;
        if (options.getRowKey(node, i) === sourceKey) {
          list.splice(i, 1);
          detached = node;
          return true;
        }
        const kids = (node as Record<string, unknown>)[childrenField];
        if (Array.isArray(kids) && detachNode(kids as Row[])) {
          return true;
        }
      }
      return false;
    };

    const insertNode = (list: Row[]): boolean => {
      if (!detached) return false;
      for (let i = 0; i < list.length; i++) {
        const node = list[i]!;
        if (options.getRowKey(node, i) === targetKey) {
          if (position === "inside") {
            const obj = node as Record<string, unknown>;
            if (!Array.isArray(obj[childrenField])) {
              obj[childrenField] = [];
            }
            (obj[childrenField] as Row[]).push(detached);
            treeModel.toggle(targetKey, true);
          } else {
            list.splice(position === "before" ? i : i + 1, 0, detached);
          }
          return true;
        }
        const kids = (node as Record<string, unknown>)[childrenField];
        if (Array.isArray(kids) && insertNode(kids as Row[])) {
          return true;
        }
      }
      return false;
    };

    if (!detachNode(sourceRows) || !detached) return false;
    if (!insertNode(sourceRows)) {
      sourceRows.push(detached);
      return false;
    }
    return true;
  };

  const dragController = new DragController<Row>({
    rootEl,
    headerEl,
    bodyEl,
    viewportEl,
    getColumnDraggable: () => Boolean(options.columnDraggable),
    getRowDragConfig: () => options.rowDrag,
    getRowResizable: () => Boolean(options.rowResizable),
    isTreeActive: () => treeModel.isActive(),
    isTreeDescendant: (parentKey, childKey) =>
      treeModel.getDescendantKeys(parentKey).includes(childKey),
    getColumn: (colId) => columnModel.getColumn(colId),
    getDataByRenderIndex: (idx) => getDataAtRenderIndex(idx),
    getRenderIndexByKey: (key) => rowIndexMap.get(key),
    getRowHeight: (idx) => virtualEngine.getRowHeight(idx),
    getViewportWidth: () => viewportWidth,
    getTotalWidth: () => columnModel.totalWidth,
    getScrollLeft: () => currentScrollLeft,
    setScrollLeft: (nextLeft) => {
      currentScrollLeft = nextLeft;
      viewportEl.scrollLeft = nextLeft;
      scrollbarX.showActivity();
      renderSync();
    },
    getScrollTop: () => virtualScrollTop,
    getMaxScrollTop,
    setScrollTop: (nextTop) => {
      applyVerticalScroll(nextTop, false, false);
    },
    onColumnReorder: (sourceColId, targetColId, position) => {
      instance.reorderColumn(sourceColId, targetColId, position);
    },
    onRowDrop: (sourceKey, targetKey, position) => {
      const moved = treeModel.isActive()
        ? moveTreeSourceRow(sourceKey, targetKey, position)
        : position === "inside"
          ? false
          : moveFlatSourceRow(sourceKey, targetKey, position);
      if (!moved) return;
      applySortAndRebuild(true);
      renderSync();
      emit("row-drag-end", {
        sourceKey,
        targetKey,
        position,
        data: [...displayRows],
      });
    },
    onRowResize: (rowKey, renderIdx, nextHeight) => {
      focusExpandController.close();
      const safeHeight = Math.max(20, Math.round(nextHeight));
      manualRowHeightKeys.add(rowKey);
      measuredHeightByKey.set(rowKey, safeHeight);
      const delta = virtualEngine.setManualRowHeight(renderIdx, safeHeight);
      if (delta === 0) return;
      if (virtualScrollTop > getMaxScrollTop()) {
        virtualScrollTop = getMaxScrollTop();
      }
      rowPool.markRowDirty(rowKey);
      forceRender = true;
      renderSync();
      emit("row-resize", { rowKey, rowIndex: renderIdx, height: safeHeight });
    },
  });

  let viewportResizeObserver: ResizeObserver | null = null;
  if (typeof ResizeObserver !== "undefined") {
    viewportResizeObserver = new ResizeObserver(() => {
      if (syncViewportMetrics()) {
        forceRender = true;
        scheduleRender();
      }
    });
    viewportResizeObserver.observe(viewportEl);
    viewportResizeObserver.observe(headerEl);
    viewportResizeObserver.observe(pinnedTopEl);
    viewportResizeObserver.observe(pinnedBottomEl);
    viewportResizeObserver.observe(bodyEl);
  }

  // 初始化尺寸缓存、列模型、树形展平索引、行高树并执行首屏渲染（零首屏回流）
  viewportWidth = viewportEl.clientWidth || rootEl.clientWidth || 1000;
  viewportHeight =
    viewportEl.clientHeight ||
    Math.max(100, (rootEl.clientHeight || 600) - statusBarRenderer.getHeight());
  columnModel.setColumns(options.columns, viewportWidth);
  rootEl.style.setProperty("--ut-viewport-w", `${viewportWidth}px`);
  headerHeight =
    columnModel.maxHeaderDepth > 1 ? 44 + (columnModel.maxHeaderDepth - 1) * 32 : 44;
  pinnedTopHeight = pinnedTopRows.length * 36;
  pinnedBottomHeight = (pinnedBottomRows.length + (options.showSummary ? 1 : 0)) * 36;
  cachedBodyHeight = Math.max(
    100,
    viewportHeight - headerHeight - pinnedTopHeight - pinnedBottomHeight,
  );
  treeModel.init(sourceRows, options.getRowKey, options.tree);
  applySortAndRebuild();
  initDefaultExpandedRows();
  if (expandedRowKeys.size > 0) {
    rebuildBodyEntries(false);
  }
  const stickyCfgObj = typeof options.stickyHeader === "object" ? options.stickyHeader : undefined;
  if (stickyCfgObj?.rememberScrollKey) {
    const saved = ScrollController.loadMemory(stickyCfgObj.rememberScrollKey);
    if (saved) {
      virtualScrollTop = clamp(saved.scrollTop, 0, getMaxScrollTop());
      const maxLeft = Math.max(0, columnModel.totalWidth - viewportWidth);
      currentScrollLeft = clamp(saved.scrollLeft, 0, maxLeft);
    }
  }
  renderSync();
  if (currentScrollLeft > 0) {
    viewportEl.scrollLeft = currentScrollLeft;
  }
  scrollController.syncSticky();
  refreshStatusBar();

  instance = {
    use(plugin: GridPlugin<Row>) {
      if (destroyed || plugins.has(plugin.name)) return instance;
      const cleanup = plugin.install({
        grid: instance,
        registerRowTransform: () => () => {},
        registerLayer: () => () => {},
        on: subscribe,
      });
      plugins.set(plugin.name, cleanup);
      return instance;
    },
    on: subscribe,
    getData() {
      return [...displayRows];
    },
    setData(nextRows: Row[]) {
      focusExpandController.close();
      sourceRows = [...nextRows];
      insertedKeys.clear();
      updatedRowMap.clear();
      originalFieldMap.clear();
      removedRows.length = 0;
      validationModel.clear();
      expandedRowKeys.clear();
      manualRowHeightKeys.clear();
      measuredHeightByKey.clear();
      historyModel.clear();
      if (undoRedoEnabled) emitHistoryChange();
      if (searchEnabled) {
        const res = searchModel.clear();
        searchBarController.syncResult(res);
        emit("search-change", res);
      }
      if (options.expandable?.defaultExpandedRowKeys) {
        for (let i = 0; i < options.expandable.defaultExpandedRowKeys.length; i++) {
          expandedRowKeys.add(options.expandable.defaultExpandedRowKeys[i]!);
        }
      }
      applySortAndRebuild();
      initDefaultExpandedRows();
      if (expandedRowKeys.size > 0) {
        rebuildBodyEntries(false);
      }
      renderSync();
      refreshStatusBar();
    },
    updateRow(rowKey: RowKey, patch: Partial<Row>, source: RowChangeSource = "api") {
      const renderIdx = rowIndexMap.get(rowKey);
      if (renderIdx === undefined) return;
      const item = getDataAtRenderIndex(renderIdx);
      if (!item) return;
      const { row, dataIndex } = item;

      const changes: FieldChange[] = [];
      const entries = Object.entries(patch as Record<string, unknown>);
      let origMap = !insertedKeys.has(rowKey) ? originalFieldMap.get(rowKey) : undefined;
      for (let i = 0; i < entries.length; i++) {
        const [field, newValue] = entries[i]!;
        const oldValue = getValueByPath(row, field);
        if (oldValue !== newValue) {
          if (!insertedKeys.has(rowKey)) {
            if (!origMap) {
              origMap = new Map<string, unknown>();
              originalFieldMap.set(rowKey, origMap);
            }
            if (!origMap.has(field)) {
              origMap.set(field, oldValue);
            }
          }
          setValueByPath(row, field, newValue);
          changes.push({ field, oldValue, newValue });
        }
      }
      if (changes.length === 0) return;
      if (!insertedKeys.has(rowKey)) {
        updatedRowMap.set(rowKey, row);
      }
      invalidateMeasuredRow(renderIdx, rowKey);
      rowPool.markRowDirty(rowKey);
      dataVersion += 1;
      forceRender = true;
      emit("row-change", { row, rowKey, rowIndex: dataIndex, changes, source });
      revalidateRowIfNeeded(row, dataIndex, rowKey);
      scheduleRender();
      refreshStatusBar();
    },
    refreshRows(rowKeys?: RowKey[]) {
      if (rowKeys && rowKeys.length > 0) {
        for (let i = 0; i < rowKeys.length; i++) {
          rowPool.markRowDirty(rowKeys[i]!);
        }
      } else {
        rowPool.markAllDirty();
      }
      dataVersion += 1;
      forceRender = true;
      scheduleRender();
    },
    applyTransaction(tx: { add?: Row[]; update?: Row[]; remove?: RowKey[] }) {
      let changed = false;
      if (tx.remove && tx.remove.length > 0) {
        const removeSet = new Set<RowKey>(tx.remove);
        const removedKeys: RowKey[] = [];
        sourceRows = sourceRows.filter((row, idx) => {
          const key = options.getRowKey(row, idx);
          if (removeSet.has(key)) {
            if (!insertedKeys.has(key)) removedRows.push(row);
            insertedKeys.delete(key);
            updatedRowMap.delete(key);
            removedKeys.push(key);
            changed = true;
            return false;
          }
          return true;
        });
        if (removedKeys.length > 0) {
          validationModel.clear(removedKeys);
          for (let i = 0; i < removedKeys.length; i++) {
            expandedRowKeys.delete(removedKeys[i]!);
          }
          const pruned = selectionModel.pruneKeys(removedKeys);
          if (pruned.selectionChanged) emitSelectionChange();
          if (pruned.radioChanged) emitRadioChange();
        }
      }

      if (tx.update && tx.update.length > 0) {
        const keyMap = new Map<RowKey, Row>();
        for (let i = 0; i < sourceRows.length; i++) {
          keyMap.set(options.getRowKey(sourceRows[i]!, i), sourceRows[i]!);
        }
        for (let i = 0; i < tx.update.length; i++) {
          const nextRow = tx.update[i]!;
          const key = options.getRowKey(nextRow, i);
          const target = keyMap.get(key);
          if (target) {
            if (!insertedKeys.has(key)) {
              const nextEntries = Object.entries(nextRow as Record<string, unknown>);
              let origMap = originalFieldMap.get(key);
              for (let j = 0; j < nextEntries.length; j++) {
                const [field, newValue] = nextEntries[j]!;
                const oldValue = (target as Record<string, unknown>)[field];
                if (oldValue !== newValue) {
                  if (!origMap) {
                    origMap = new Map<string, unknown>();
                    originalFieldMap.set(key, origMap);
                  }
                  if (!origMap.has(field)) {
                    origMap.set(field, oldValue);
                  }
                }
              }
              updatedRowMap.set(key, target);
            }
            Object.assign(target as Record<string, unknown>, nextRow);
            const displayIdx = rowIndexMap.get(key);
            invalidateMeasuredRow(displayIdx, key);
            rowPool.markRowDirty(key);
            const item = displayIdx !== undefined ? getDataAtRenderIndex(displayIdx) : null;
            if (item) {
              revalidateRowIfNeeded(item.row, item.dataIndex, key);
            }
            changed = true;
          }
        }
      }

      if (tx.add && tx.add.length > 0) {
        for (let i = 0; i < tx.add.length; i++) {
          const row = tx.add[i]!;
          const key = options.getRowKey(row, sourceRows.length);
          insertedKeys.add(key);
          sourceRows.push(row);
        }
        changed = true;
      }

      if (changed) {
        applySortAndRebuild(true);
        renderSync();
        refreshStatusBar();
      }
    },
    getRecordset() {
      const insertRecords: Row[] = [];
      for (let i = 0; i < sourceRows.length; i++) {
        const row = sourceRows[i]!;
        if (insertedKeys.has(options.getRowKey(row, i))) {
          insertRecords.push(row);
        }
      }
      return {
        insertRecords,
        updateRecords: [...updatedRowMap.values()],
        removeRecords: [...removedRows],
      };
    },
    revertData(rowKeys?: RowKey[]) {
      const targets = rowKeys && rowKeys.length > 0 ? rowKeys : [...originalFieldMap.keys()];
      const invalidatedKeys: RowKey[] = [];
      for (let i = 0; i < targets.length; i++) {
        const rowKey = targets[i]!;
        const origMap = originalFieldMap.get(rowKey);
        const renderIdx = rowIndexMap.get(rowKey);
        const item = renderIdx !== undefined ? getDataAtRenderIndex(renderIdx) : null;
        if (origMap && item) {
          for (const [field, oldVal] of origMap.entries()) {
            setValueByPath(item.row, field, oldVal);
          }
          if (!manualRowHeightKeys.has(rowKey)) {
            measuredHeightByKey.delete(rowKey);
          }
          if (virtualEngine.isDynamicHeight && renderIdx !== undefined) {
            virtualEngine.invalidateRow(renderIdx);
            invalidatedKeys.push(rowKey);
          }
          rowPool.markRowDirty(rowKey);
          revalidateRowIfNeeded(item.row, item.dataIndex, rowKey);
        }
        originalFieldMap.delete(rowKey);
        updatedRowMap.delete(rowKey);
      }
      if (invalidatedKeys.length > 0) {
        rowPool.clearMinHeights(invalidatedKeys);
      }
      if (!rowKeys || rowKeys.length === 0) {
        updatedRowMap.clear();
        originalFieldMap.clear();
        historyModel.clear();
        if (undoRedoEnabled) emitHistoryChange();
        rowPool.markAllDirty();
      }
      dataVersion += 1;
      forceRender = true;
      renderSync();
      refreshStatusBar();
    },
    setColumns(nextColumns: ColumnDef<Row>[]) {
      focusExpandController.close();
      columnModel.setColumns(nextColumns, viewportWidth);
      layoutVersion += 1;
      forceRender = true;
      scheduleRender();
    },
    getColumnState(): ColumnStateSnapshot[] {
      return columnModel.getColumnState();
    },
    applyColumnState(state: ColumnStateSnapshot[]) {
      focusExpandController.close();
      columnModel.applyColumnState(state);
      layoutVersion += 1;
      forceRender = true;
      scheduleRender();
    },
    async validate(
      rowKeys?: RowKey[],
      validateOpts?: { scrollToError?: boolean },
    ): Promise<ValidationErrorMap | null> {
      const result = await validationModel.validateRows(
        displayRows,
        options.getRowKey,
        rowKeys,
      );
      if (destroyed) return result.errors;

      if (result.changedKeys.length > 0) {
        if (result.changedKeys.length > 64) {
          rowPool.markAllDirty();
        } else {
          for (let i = 0; i < result.changedKeys.length; i++) {
            rowPool.markRowDirty(result.changedKeys[i]!);
          }
        }
        forceRender = true;
        renderSync();
        emitValidationChange();
      }

      if (validateOpts?.scrollToError && result.errors) {
        const loc = validationModel.findFirstError(
          displayRows,
          options.getRowKey,
          columnModel.getDisplayColumns().map((c) => c.def),
        );
        if (loc) {
          instance.scrollToCell(loc.rowKey, loc.colId ?? undefined);
        }
      }

      return result.errors;
    },
    clearValidation(rowKeys?: RowKey[]): void {
      const cleared = validationModel.clear(rowKeys);
      if (cleared.length === 0) return;
      if (cleared.length > 64) {
        rowPool.markAllDirty();
      } else {
        for (let i = 0; i < cleared.length; i++) {
          rowPool.markRowDirty(cleared[i]!);
        }
      }
      forceRender = true;
      renderSync();
      emitValidationChange();
    },
    getValidationErrors(): ValidationErrorMap {
      return validationModel.getErrorMap();
    },
    toggleRowExpand(rowKey: RowKey, expanded?: boolean): void {
      if (!options.expandable) return;
      const renderIdx = rowIndexMap.get(rowKey);
      const item = renderIdx !== undefined ? getDataAtRenderIndex(renderIdx) : null;
      if (!item || !isRowExpandable(item.row, item.dataIndex)) return;

      const currentlyExpanded = expandedRowKeys.has(rowKey);
      const nextExpanded = expanded ?? !currentlyExpanded;
      if (nextExpanded === currentlyExpanded) return;

      if (nextExpanded) {
        if (options.expandable.accordion) {
          expandedRowKeys.clear();
        }
        expandedRowKeys.add(rowKey);
      } else {
        expandedRowKeys.delete(rowKey);
      }

      anchorScrollAfterRebuild(
        renderIdx,
        () => rebuildBodyEntries(true, false),
        () => rowIndexMap.get(rowKey),
      );
      renderSync();
      emit("expand-change", {
        rowKey,
        expanded: nextExpanded,
        expandedRowKeys: [...expandedRowKeys],
      });
    },
    expandAllRows(): void {
      if (!options.expandable) return;
      let changed = false;
      for (let i = 0; i < displayRows.length; i++) {
        const row = displayRows[i]!;
        if (!isRowExpandable(row, i)) continue;
        const key = options.getRowKey(row, i);
        if (!expandedRowKeys.has(key)) {
          expandedRowKeys.add(key);
          changed = true;
        }
      }
      if (!changed) return;
      rebuildBodyEntries(true, false);
      renderSync();
      emit("expand-change", {
        rowKey: null,
        expanded: true,
        expandedRowKeys: [...expandedRowKeys],
      });
    },
    collapseAllRows(): void {
      if (!options.expandable || expandedRowKeys.size === 0) return;
      expandedRowKeys.clear();
      rebuildBodyEntries(true, false);
      renderSync();
      emit("expand-change", {
        rowKey: null,
        expanded: false,
        expandedRowKeys: [],
      });
    },
    getExpandedRowKeys(): RowKey[] {
      return [...expandedRowKeys];
    },
    setPinnedTopRows(rows: Row[]): void {
      pinnedTopRows = [...rows];
      pinnedVersion += 1;
      forceRender = true;
      renderSync();
    },
    setPinnedBottomRows(rows: Row[]): void {
      pinnedBottomRows = [...rows];
      pinnedVersion += 1;
      forceRender = true;
      renderSync();
    },
    setScrollbarXPosition(pos: "bottom" | "top"): void {
      if (scrollbarXPosition === pos) return;
      scrollbarXPosition = pos;
      scrollController.syncSticky();
      syncScrollbars(getBodyViewportHeight(), columnModel.totalWidth);
    },
    reorderColumn(sourceColId: string, targetColId: string, position: "before" | "after"): void {
      if (!columnModel.reorderColumn(sourceColId, targetColId, position)) return;
      layoutVersion += 1;
      forceRender = true;
      renderSync();
      emit("column-reorder", {
        sourceColId,
        targetColId,
        position,
        columnOrder: columnModel.getColumnOrder(),
      });
    },
    setGrouping(config: GroupConfig<Row> | null): void {
      virtualScrollTop = 0;
      groupModel.init(config);
      rebuildBodyEntries(true);
      renderSync();
    },
    toggleGroup(groupKey: RowKey, expanded?: boolean): void {
      const beforeGroupIdx = findGroupRenderIndex(groupKey);
      if (!groupModel.toggle(groupKey, expanded)) return;
      anchorScrollAfterRebuild(
        beforeGroupIdx,
        () => rebuildBodyEntries(true, false),
        () => findGroupRenderIndex(groupKey),
      );
      renderSync();
      emit("group-expand-change", {
        groupKey,
        expanded: groupModel.getExpandedKeys().includes(groupKey),
        expandedGroupKeys: groupModel.getExpandedKeys(),
      });
    },
    expandAllGroups(): void {
      if (!groupModel.expandAll()) return;
      rebuildBodyEntries(true, false);
      renderSync();
      emit("group-expand-change", {
        groupKey: null,
        expanded: true,
        expandedGroupKeys: groupModel.getExpandedKeys(),
      });
    },
    collapseAllGroups(): void {
      if (!groupModel.collapseAll()) return;
      rebuildBodyEntries(true, false);
      renderSync();
      emit("group-expand-change", {
        groupKey: null,
        expanded: false,
        expandedGroupKeys: [],
      });
    },
    scrollToCell(rowKey?: RowKey | null, colId?: string) {
      stopTouchInertia();
      if (rowKey !== undefined && rowKey !== null) {
        const rowIndex = rowIndexMap.get(rowKey);
        if (rowIndex !== undefined) {
          const virtualTop = virtualEngine.getRowTop(rowIndex);
          virtualScrollTop = clamp(virtualTop, 0, getMaxScrollTop());
          suppressAnchorCompensationUntil = performance.now() + 180;
        }
      }
      if (colId) {
        const colOffset = columnModel.getColumnOffset(colId);
        if (colOffset !== null) {
          const maxLeft = Math.max(0, columnModel.totalWidth - viewportWidth);
          const nextLeft = clamp(colOffset - columnModel.leftTotalWidth, 0, maxLeft);
          currentScrollLeft = nextLeft;
          viewportEl.scrollLeft = nextLeft;
        }
      }
      forceRender = true;
      renderSync();
    },
    toggleMaximize(force?: boolean) {
      isMaximized = force ?? !isMaximized;
      rootEl.classList.toggle("is-maximized", isMaximized);
      if (isMaximized) {
        rootEl.style.height = "";
      } else {
        applyContainerSize(rootEl, currentHeight);
      }
      syncViewportMetrics();
      forceRender = true;
      renderSync();
    },
    getExportData(): ExportMatrix {
      const visibleCols = columnModel.getVisibleColumns();
      return {
        headers: visibleCols.map((col) => col.def.title),
        rows: displayRows.map((row, rowIndex) =>
          visibleCols.map((col) => {
            const rawVal = col.def.field ? getValueByPath(row, col.def.field) : undefined;
            if (col.def.formatter) {
              return col.def.formatter({ value: rawVal, row, rowIndex });
            }
            if (
              typeof rawVal === "string" ||
              typeof rawVal === "number" ||
              typeof rawVal === "boolean" ||
              rawVal === null ||
              rawVal === undefined
            ) {
              return rawVal;
            }
            return String(rawVal);
          }),
        ),
      };
    },
    isRowSelected(rowKey: RowKey): boolean {
      return selectionModel.isSelected(rowKey);
    },
    toggleRowSelection(rowKey: RowKey, checked?: boolean): void {
      if (treeModel.isActive() && options.tree?.cascadeSelection !== false) {
        const nextChecked = checked ?? !selectionModel.isSelected(rowKey);
        const descendants = treeModel.getDescendantKeys(rowKey);
        const changed = selectionModel.setKeysSelected([rowKey, ...descendants], nextChecked);
        if (changed.length === 0) return;
        for (let i = 0; i < changed.length; i++) {
          rowPool.markRowDirty(changed[i]!);
        }
      } else {
        if (!selectionModel.toggleRow(rowKey, checked)) return;
        rowPool.markRowDirty(rowKey);
      }
      selectionVersion += 1;
      forceRender = true;
      emitSelectionChange();
      renderSync();
    },
    toggleAllSelection(checked?: boolean): void {
      if (!selectionModel.toggleAll(checked)) return;
      rowPool.markAllDirty();
      selectionVersion += 1;
      forceRender = true;
      emitSelectionChange();
      renderSync();
    },
    clearSelection(): void {
      if (!selectionModel.clearSelection()) return;
      rowPool.markAllDirty();
      selectionVersion += 1;
      forceRender = true;
      emitSelectionChange();
      renderSync();
    },
    getSelectionState(): SelectionState {
      return selectionModel.getState();
    },
    getSelectedRows(): Row[] {
      return selectionModel.getSelectedRows(displayRows, options.getRowKey);
    },
    getRadioRowKey(): RowKey | null {
      return selectionModel.getRadioKey();
    },
    getRadioRow(): Row | null {
      const key = selectionModel.getRadioKey();
      if (key === null) return null;
      const idx = rowIndexMap.get(key);
      return idx !== undefined ? (getDataAtRenderIndex(idx)?.row ?? null) : null;
    },
    setRadioRowKey(rowKey: RowKey | null): void {
      const prevKey = selectionModel.getRadioKey();
      if (!selectionModel.setRadioKey(rowKey)) return;
      if (prevKey !== null) rowPool.markRowDirty(prevKey);
      if (rowKey !== null) rowPool.markRowDirty(rowKey);
      selectionVersion += 1;
      forceRender = true;
      emitRadioChange();
      renderSync();
    },
    getSelectedRange(): CellRange | null {
      return toPublicCellRange();
    },
    setSelectedRange(range: CellRange | null): void {
      const entryCount = getRenderCount();
      if (!range || entryCount === 0) {
        updateRangeSelection(null, null);
        return;
      }
      ensureVisibleColMap();
      const startRowIdx = clamp(range.startRow, 0, entryCount - 1);
      const endRowIdx = clamp(range.endRow, 0, entryCount - 1);
      const startCol = visibleColIndexMap.get(range.startColId) ?? 0;
      const endCol = visibleColIndexMap.get(range.endColId) ?? startCol;
      const startItem = getDataAtRenderIndex(startRowIdx);
      const endItem = getDataAtRenderIndex(endRowIdx);
      if (!startItem || !endItem) {
        updateRangeSelection(null, null);
        return;
      }
      updateRangeSelection(
        {
          rowIndex: startRowIdx,
          colIndex: startCol,
          rowKey: startItem.rowKey,
        },
        {
          rowIndex: endRowIdx,
          colIndex: endCol,
          rowKey: endItem.rowKey,
        },
      );
    },
    setClipboardConfig(config: boolean | ClipboardConfig<Row>): void {
      clipboardCfg = normalizeClipboardConfig(config);
    },
    async copySelection(copyOptions?: {
      copyMode?: ClipboardCopyMode;
      includeHeaders?: boolean;
    }): Promise<string> {
      const bounds = getNormalizedRangeBounds();
      if (!bounds) return "";
      const displayCols = columnModel.getDisplayColumns();
      const selectedCols: typeof displayCols[number][] = [];
      for (let c = bounds.minCol; c <= bounds.maxCol; c++) {
        const col = displayCols[c];
        if (!col || isUtilityCol(col)) continue;
        selectedCols.push(col);
      }

      const matrix: string[][] = [];
      const includeHeaders = copyOptions?.includeHeaders ?? clipboardCfg.includeHeaders ?? false;
      if (includeHeaders && selectedCols.length > 0) {
        matrix.push(
          selectedCols.map((col) => (col.def.title || col.colId).replace(/[\t\r\n]+/g, " ")),
        );
      }

      let dataRowCount = 0;
      for (let r = bounds.minRow; r <= bounds.maxRow; r++) {
        const item = getDataAtRenderIndex(r);
        if (!item) continue;
        const { row, rowKey, dataIndex } = item;
        dataRowCount++;
        const cells: string[] = [];
        for (let c = 0; c < selectedCols.length; c++) {
          const col = selectedCols[c]!;
          const rawVal = col.def.field ? getValueByPath(row, col.def.field) : undefined;
          const cellEl = rowPool.getCellElement(rowKey, col.colId);
          const mode: ClipboardCopyMode =
            copyOptions?.copyMode ?? col.def.copyMode ?? clipboardCfg.copyMode ?? "auto";

          let baseText = "";
          if (mode === "value") {
            baseText = rawVal !== null && rawVal !== undefined ? String(rawVal) : "";
          } else if (mode === "formatted") {
            if (col.def.formatter) {
              baseText = col.def.formatter({ value: rawVal, row, rowIndex: dataIndex });
            } else if (rawVal !== null && rawVal !== undefined) {
              baseText = String(rawVal);
            }
          } else if (mode === "textContent") {
            if (cellEl) {
              baseText = extractCellReadableText(cellEl);
            } else if (col.def.formatter) {
              baseText = col.def.formatter({ value: rawVal, row, rowIndex: dataIndex });
            } else if (rawVal !== null && rawVal !== undefined) {
              baseText = String(rawVal);
            }
          } else {
            // "auto"：优先 formatter 或字段值，无字段自定义渲染列自动回退 DOM textContent
            if (col.def.formatter) {
              baseText = col.def.formatter({ value: rawVal, row, rowIndex: dataIndex });
            } else if (col.def.field && rawVal !== null && rawVal !== undefined) {
              baseText = String(rawVal);
            } else if (cellEl) {
              baseText = extractCellReadableText(cellEl);
            }
          }

          const defaultText = baseText.replace(/[\t\r\n]+/g, " ");
          const copyParams: ClipboardCopyParams<Row> = {
            row,
            rowIndex: dataIndex,
            column: col.def,
            colId: col.colId,
            value: rawVal,
            cellEl,
            defaultText,
          };

          let resolvedText = defaultText;
          if (col.def.copyValue) {
            resolvedText = col.def.copyValue(copyParams);
          } else if (clipboardCfg.copyCellValue) {
            resolvedText = clipboardCfg.copyCellValue(copyParams);
          }
          cells.push(resolvedText.replace(/[\t\r\n]+/g, " "));
        }
        matrix.push(cells);
      }

      const range = toPublicCellRange();
      const tsv =
        clipboardCfg.processCopyData && range
          ? clipboardCfg.processCopyData(matrix, range)
          : matrix.map((line) => line.join("\t")).join("\n");
      if (tsv && navigator.clipboard?.writeText) {
        void navigator.clipboard.writeText(tsv).catch(() => {});
      }

      if (range) {
        emit("copy", {
          text: tsv,
          rows: dataRowCount,
          cols: selectedCols.length,
          range,
        });
      }

      if (copyFlashTimer !== null) {
        window.clearTimeout(copyFlashTimer);
      }
      const flashed = bodyEl.querySelectorAll<HTMLElement>(".ut-cell.is-in-range");
      for (let i = 0; i < flashed.length; i++) {
        flashed[i]!.classList.add("is-copied-flash");
      }
      copyFlashTimer = window.setTimeout(() => {
        copyFlashTimer = null;
        if (destroyed) return;
        const cur = bodyEl.querySelectorAll<HTMLElement>(".ut-cell.is-copied-flash");
        for (let i = 0; i < cur.length; i++) cur[i]!.classList.remove("is-copied-flash");
      }, 260);

      return tsv;
    },
    toggleTreeNode(rowKey: RowKey, expanded?: boolean): void {
      if (!treeModel.isActive()) return;
      const beforeIdx = rowIndexMap.get(rowKey);
      if (!treeModel.toggle(rowKey, expanded)) return;
      anchorScrollAfterRebuild(
        beforeIdx,
        () => applySortAndRebuild(true),
        () => rowIndexMap.get(rowKey),
      );
      renderSync();
      emit("tree-expand-change", {
        rowKey,
        expanded: treeModel.getMeta(rowKey)?.isExpanded ?? false,
        expandedKeys: treeModel.getExpandedKeys(),
      });
    },
    expandAllTreeNodes(): void {
      if (!treeModel.isActive() || !treeModel.expandAll()) return;
      applySortAndRebuild(true);
      renderSync();
      emit("tree-expand-change", {
        rowKey: null,
        expanded: true,
        expandedKeys: treeModel.getExpandedKeys(),
      });
    },
    collapseAllTreeNodes(): void {
      if (!treeModel.isActive() || !treeModel.collapseAll()) return;
      applySortAndRebuild(true);
      renderSync();
      emit("tree-expand-change", {
        rowKey: null,
        expanded: false,
        expandedKeys: treeModel.getExpandedKeys(),
      });
    },
    getExpandedTreeKeys(): RowKey[] {
      return treeModel.getExpandedKeys();
    },
    setRowPositionMode(mode: RowPositionMode) {
      rowPool.setPositionMode(mode);
      forceRender = true;
      renderSync();
    },
    getScrollPosition() {
      return {
        scrollTop: virtualScrollTop,
        scrollLeft: currentScrollLeft,
      };
    },
    setScrollPosition(pos: { scrollTop?: number; scrollLeft?: number }) {
      stopTouchInertia();
      if (pos.scrollLeft !== undefined) {
        const maxLeft = Math.max(0, columnModel.totalWidth - viewportWidth);
        const nextLeft = clamp(pos.scrollLeft, 0, maxLeft);
        currentScrollLeft = nextLeft;
        viewportEl.scrollLeft = nextLeft;
        scrollbarX.showActivity();
      }
      if (pos.scrollTop !== undefined) {
        applyVerticalScroll(pos.scrollTop, false);
        return;
      }
      renderSync();
    },
    getDiagnostics(): GridRenderDiagnostics {
      const counts = rowPool.getActiveCounts();
      return {
        totalRows: displayRows.length,
        totalColumns: columnModel.getVisibleColumns().length,
        activeDomRows: counts.rows,
        activeDomCells: counts.cells,
        activeHeaderCells: headerRenderer.getActiveHeaderCount(),
        virtualHeight: virtualEngine.getVirtualHeight(),
        domHeight: virtualEngine.getDomHeight(),
        isScaled: false,
      };
    },
    undo(): boolean {
      const batch = historyModel.undo();
      if (!batch) return false;
      applyHistoryBatch(batch, "undo");
      return true;
    },
    redo(): boolean {
      const batch = historyModel.redo();
      if (!batch) return false;
      applyHistoryBatch(batch, "redo");
      return true;
    },
    getHistoryState(): HistorySnapshot {
      return historyModel.getSnapshot();
    },
    clearHistory(): void {
      historyModel.clear();
      rowPool.updateVisualHighlightsOnly(cellBridge);
      emitHistoryChange();
    },
    openSearch(initialQuery?: string): void {
      if (!searchEnabled) return;
      searchBarController.open(initialQuery);
    },
    closeSearch(): void {
      if (searchBarController.isOpen()) {
        searchBarController.close();
      }
      const res = searchModel.clear();
      rowPool.updateVisualHighlightsOnly(cellBridge);
      emit("search-change", res);
    },
    find(
      query: string,
      opts?: { caseSensitive?: boolean; jumpToFirst?: boolean },
    ): SearchResult {
      const res = searchModel.search({
        query,
        caseSensitive: opts?.caseSensitive,
        maxMatches: searchMaxMatches,
        getRowCount: () => getRenderCount(),
        getItemAtRenderIndex: (r) => getDataAtRenderIndex(r),
        columns: columnModel.getDisplayColumns(),
      });
      searchBarController.syncResult(res);
      rowPool.updateVisualHighlightsOnly(cellBridge);
      if (opts?.jumpToFirst !== false && res.activeMatch) {
        scrollToSearchMatch(res.activeMatch);
      }
      emit("search-change", res);
      return res;
    },
    findNext(): SearchResult {
      const res = searchModel.next();
      searchBarController.syncResult(res);
      rowPool.updateVisualHighlightsOnly(cellBridge);
      scrollToSearchMatch(res.activeMatch);
      emit("search-change", res);
      return res;
    },
    findPrev(): SearchResult {
      const res = searchModel.prev();
      searchBarController.syncResult(res);
      rowPool.updateVisualHighlightsOnly(cellBridge);
      scrollToSearchMatch(res.activeMatch);
      emit("search-change", res);
      return res;
    },
    replaceActive(replacement: string): boolean {
      const snapshot = searchModel.getResult();
      const match = snapshot.activeMatch;
      if (!match || !match.field) return false;
      const item = getDataAtRenderIndex(match.renderIndex);
      if (!item) return false;
      const oldValue = getValueByPath(item.row, match.field);
      const newValue = replaceCellQueryValue(
        oldValue,
        snapshot.query,
        replacement,
        snapshot.caseSensitive,
      );
      if (Object.is(oldValue, newValue)) return false;

      recordOriginalField(item.rowKey, match.field, oldValue);
      setValueByPath(item.row, match.field, newValue);
      if (!insertedKeys.has(item.rowKey)) {
        updatedRowMap.set(item.rowKey, item.row);
      }
      historyModel.record([
        { rowKey: item.rowKey, colId: match.colId, field: match.field, oldValue, newValue },
      ]);
      if (undoRedoEnabled) emitHistoryChange();

      invalidateMeasuredRow(match.renderIndex, item.rowKey);
      rowPool.markRowDirty(item.rowKey);
      dataVersion += 1;
      forceRender = true;
      emit("row-change", {
        row: item.row,
        rowKey: item.rowKey,
        rowIndex: item.dataIndex,
        changes: [{ field: match.field, oldValue, newValue, colId: match.colId }],
        source: "api",
      });
      revalidateRowIfNeeded(item.row, item.dataIndex, item.rowKey);

      const nextRes = searchModel.search({
        query: snapshot.query,
        caseSensitive: snapshot.caseSensitive,
        maxMatches: searchMaxMatches,
        getRowCount: () => getRenderCount(),
        getItemAtRenderIndex: (r) => getDataAtRenderIndex(r),
        columns: columnModel.getDisplayColumns(),
      });
      searchBarController.syncResult(nextRes);
      renderSync();
      triggerFlashCells([{ rowKey: item.rowKey, colId: match.colId }]);
      refreshStatusBar();
      emit("search-change", nextRes);
      return true;
    },
    replaceAll(replacement: string): number {
      const snapshot = searchModel.getResult();
      const allMatches = searchModel.getMatches();
      if (!snapshot.query.trim() || allMatches.length === 0) return 0;

      const histBatch: HistoryFieldChange[] = [];
      const flashTargets: Array<{ rowKey: RowKey; colId: string }> = [];
      const grouped = new Map<
        RowKey,
        { row: Row; dataIndex: number; changes: FieldChange[] }
      >();
      const seenCell = new Set<string>();

      for (let i = 0; i < allMatches.length; i++) {
        const match = allMatches[i]!;
        if (!match.field) continue;
        const cellToken = `${String(match.rowKey)}:${match.field}`;
        if (seenCell.has(cellToken)) continue;
        seenCell.add(cellToken);

        const item = getDataAtRenderIndex(match.renderIndex);
        if (!item) continue;
        const oldValue = getValueByPath(item.row, match.field);
        const newValue = replaceCellQueryValue(
          oldValue,
          snapshot.query,
          replacement,
          snapshot.caseSensitive,
        );
        if (Object.is(oldValue, newValue)) continue;

        recordOriginalField(item.rowKey, match.field, oldValue);
        setValueByPath(item.row, match.field, newValue);
        if (!insertedKeys.has(item.rowKey)) {
          updatedRowMap.set(item.rowKey, item.row);
        }
        histBatch.push({
          rowKey: item.rowKey,
          colId: match.colId,
          field: match.field,
          oldValue,
          newValue,
        });

        let bucket = grouped.get(item.rowKey);
        if (!bucket) {
          bucket = { row: item.row, dataIndex: item.dataIndex, changes: [] };
          grouped.set(item.rowKey, bucket);
        }
        bucket.changes.push({
          field: match.field,
          oldValue,
          newValue,
          colId: match.colId,
        });
        if (flashTargets.length < 60) {
          flashTargets.push({ rowKey: item.rowKey, colId: match.colId });
        }
      }

      if (histBatch.length === 0) return 0;

      historyModel.record(histBatch);
      if (undoRedoEnabled) emitHistoryChange();

      for (const [rowKey, bucket] of grouped.entries()) {
        const renderIdx = rowIndexMap.get(rowKey);
        invalidateMeasuredRow(renderIdx, rowKey);
        rowPool.markRowDirty(rowKey);
        emit("row-change", {
          row: bucket.row,
          rowKey,
          rowIndex: bucket.dataIndex,
          changes: bucket.changes,
          source: "api",
        });
        revalidateRowIfNeeded(bucket.row, bucket.dataIndex, rowKey);
      }

      dataVersion += 1;
      forceRender = true;
      const nextRes = searchModel.search({
        query: snapshot.query,
        caseSensitive: snapshot.caseSensitive,
        maxMatches: searchMaxMatches,
        getRowCount: () => getRenderCount(),
        getItemAtRenderIndex: (r) => getDataAtRenderIndex(r),
        columns: columnModel.getDisplayColumns(),
      });
      searchBarController.syncResult(nextRes);
      renderSync();
      triggerFlashCells(flashTargets);
      refreshStatusBar();
      emit("search-change", nextRes);
      return histBatch.length;
    },
    flashCells(targets: ReadonlyArray<{ rowKey: RowKey; colId: string }>): void {
      triggerFlashCells(targets);
    },
    setHighlightCrosshair(enabled: boolean): void {
      crosshairEnabled = enabled;
      if (!enabled) activeCrosshairColId = null;
      rowPool.updateVisualHighlightsOnly(cellBridge);
    },
    getStatusBarSummary(): StatusBarSummary {
      return computeStatusBarSummary();
    },
    setTheme(theme: GridTheme): void {
      if (currentTheme === theme) return;
      currentTheme = theme;
      rootEl.dataset.theme = theme;
      filterPopoverController.close();
    },
    getTheme(): GridTheme {
      return currentTheme;
    },
    setHeight(height: number | "auto" | undefined): void {
      currentHeight = height;
      if (!isMaximized) {
        applyContainerSize(rootEl, currentHeight);
        syncViewportMetrics();
        forceRender = true;
        renderSync();
      }
    },
    setStripe(enabled: boolean): void {
      if (stripeEnabled === enabled) return;
      stripeEnabled = enabled;
      layoutVersion += 1;
      forceRender = true;
      renderSync();
    },
    setBorder(border: "full" | "inner" | "outer" | "none"): void {
      if (borderMode === border) return;
      rootEl.classList.remove(`ut-border-${borderMode}`);
      borderMode = border;
      rootEl.classList.add(`ut-border-${borderMode}`);
      layoutVersion += 1;
      forceRender = true;
      renderSync();
    },
    setLocale(locale: Partial<GridLocale>): void {
      currentLocale = mergeLocale({ ...currentLocale, ...locale });
      exitMaxBtn.textContent = currentLocale.exitFullscreen;
      statusBarRenderer.applyLocale();
      searchBarController.applyLocale();
      emptyLastKey = "";
      layoutVersion += 1;
      forceRender = true;
      renderSync();
      refreshStatusBar();
    },
    getSorts(): SortItem[] {
      return sorts.map((s) => ({ ...s }));
    },
    setFilter(colId: string, value: ColumnFilterValue | null): void {
      if (!filterModel.setFilter(colId, value)) return;
      filterVersion += 1;
      virtualScrollTop = 0;
      applySortAndRebuild(true);
      renderSync();
      refreshStatusBar();
      const filters = filterModel.getFilters();
      emit("filter-change", {
        filters,
        activeCount: Object.keys(filters).length,
        triggerColId: colId,
      });
    },
    setFilters(filters: ColumnFilterMap): void {
      filterModel.setFilters(filters);
      filterVersion += 1;
      virtualScrollTop = 0;
      applySortAndRebuild(true);
      renderSync();
      refreshStatusBar();
      const snap = filterModel.getFilters();
      emit("filter-change", {
        filters: snap,
        activeCount: Object.keys(snap).length,
        triggerColId: null,
      });
    },
    clearFilters(colId?: string): void {
      if (!filterModel.clear(colId)) return;
      filterVersion += 1;
      virtualScrollTop = 0;
      applySortAndRebuild(true);
      renderSync();
      refreshStatusBar();
      const filters = filterModel.getFilters();
      emit("filter-change", {
        filters,
        activeCount: Object.keys(filters).length,
        triggerColId: colId ?? null,
      });
    },
    getFilters(): ColumnFilterMap {
      return filterModel.getFilters();
    },
    destroy() {
      if (destroyed) return;
      destroyed = true;
      if (stickyCfgObj?.rememberScrollKey) {
        ScrollController.saveMemory(stickyCfgObj.rememberScrollKey, {
          scrollTop: virtualScrollTop,
          scrollLeft: viewportEl.scrollLeft || currentScrollLeft,
        });
      }
      stopTouchInertia();
      stopRangeAutoScroll();
      if (rangeMoveFrame !== null) {
        cancelAnimationFrame(rangeMoveFrame);
        rangeMoveFrame = null;
      }
      isRangeDragging = false;
      lastRangePointer = null;
      rangeMoveTarget = null;
      rootEl.classList.remove("is-range-dragging");
      if (scrollIdleTimer !== null) {
        window.clearTimeout(scrollIdleTimer);
        scrollIdleTimer = null;
      }
      if (copyFlashTimer !== null) {
        window.clearTimeout(copyFlashTimer);
        copyFlashTimer = null;
      }
      if (cellFlashTimer !== null) {
        window.clearTimeout(cellFlashTimer);
        cellFlashTimer = null;
      }
      flashedCellEls.clear();
      emit("destroy");
      scheduler.destroy();
      filterPopoverController.destroy();
      contextMenuController.destroy();
      searchBarController.destroy();
      statusBarRenderer.destroy();
      errorTooltipController.destroy();
      if (emptyMounted && options.emptyRenderer) {
        options.emptyRenderer.unmount?.(emptyEl);
        emptyMounted = false;
      }
      emptyEl.remove();
      focusExpandController.destroy();
      dragController.destroy();
      scrollController.destroy();
      spanLayerRenderer?.destroy();
      viewportResizeObserver?.disconnect();
      viewportResizeObserver = null;
      viewportEl.removeEventListener("scroll", handleHorizontalScroll);
      viewportEl.removeEventListener("wheel", handleViewportWheel);
      bodyEl.removeEventListener("pointerdown", handleBodyPointerDown);
      bodyEl.removeEventListener("pointerover", handleBodyPointerOver);
      bodyEl.removeEventListener("pointerleave", handleBodyPointerLeave);
      bodyEl.removeEventListener("touchstart", handleBodyTouchStart);
      bodyEl.removeEventListener("touchmove", handleBodyTouchMove);
      bodyEl.removeEventListener("touchend", handleBodyTouchEnd);
      bodyEl.removeEventListener("touchcancel", handleBodyTouchEnd);
      window.removeEventListener("pointermove", handleWindowPointerMoveRange);
      window.removeEventListener("pointerup", handleWindowPointerUpRange);
      window.removeEventListener("pointercancel", handleWindowPointerUpRange);
      rootEl.removeEventListener("click", handleRootClick);
      rootEl.removeEventListener("input", handleRootFieldAutoClear);
      rootEl.removeEventListener("change", handleRootFieldAutoClear);
      document.removeEventListener("keydown", handleDocumentKeyDown);
      document.removeEventListener("paste", handleDocumentPaste);
      scrollbarY.destroy();
      scrollbarX.destroy();
      pinnedRowRenderer.destroy();
      headerRenderer.destroy();
      rowPool.destroy();
      expandedRowKeys.clear();
      manualRowHeightKeys.clear();
      measuredHeightByKey.clear();
      validationModel.clear();
      historyModel.clear();
      searchModel.clear();
      for (const cleanup of plugins.values()) cleanup();
      plugins.clear();
      listeners.clear();
      rootEl.remove();
    },
  };

  return instance;
}

function extractCellReadableText(rootEl: HTMLElement): string {
  const parts: string[] = [];

  const walk = (node: Node): void => {
    if (node.nodeType === Node.TEXT_NODE) {
      const text = node.textContent?.replace(/\s+/g, " ").trim();
      if (text) parts.push(text);
      return;
    }
    if (node.nodeType !== Node.ELEMENT_NODE || node instanceof SVGElement) return;
    const el = node as HTMLElement;
    if (
      el.hidden ||
      el.style.display === "none" ||
      el.getAttribute("aria-hidden") === "true" ||
      el.classList.contains("ut-tree-prefix") ||
      el.classList.contains("ut-selector-hit")
    ) {
      return;
    }

    if (el instanceof HTMLInputElement) {
      if (el.type === "checkbox" || el.type === "radio") {
        parts.push(el.checked ? "是" : "否");
      } else {
        const val = el.value.trim();
        if (val) parts.push(val);
      }
      return;
    }
    if (el instanceof HTMLTextAreaElement) {
      const val = el.value.trim();
      if (val) parts.push(val);
      return;
    }
    if (el instanceof HTMLSelectElement) {
      const text = el.selectedOptions[0]?.textContent?.trim() || el.value.trim();
      if (text) parts.push(text);
      return;
    }

    const children = el.childNodes;
    for (let i = 0; i < children.length; i++) {
      walk(children[i]!);
    }
  };

  walk(rootEl);
  return parts.join(" ").replace(/\s+/g, " ").trim();
}

function buildRootClassName<Row>(options: GridOptions<Row>, maximized: boolean): string {
  const borderMode = options.border ?? "full";
  let cls = `ut-root ut-border-${borderMode}`;
  if (options.highlightHoverRow !== false) cls += " ut-hover-row";
  if ((options.rowGap ?? 0) > 0) cls += " ut-has-row-gap";
  if (maximized) cls += " is-maximized";
  return cls;
}

function applyContainerSize(rootEl: HTMLElement, height?: number | "auto"): void {
  if (typeof height === "number") {
    rootEl.style.height = `${height}px`;
  } else if (height === "auto") {
    rootEl.style.height = "auto";
  } else {
    rootEl.style.height = "100%";
  }
}

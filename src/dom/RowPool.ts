import type {
  CustomMountAdapter,
  FullWidthRenderParams,
  FullWidthRowConfig,
  GroupFlattenedHeader,
  LayoutColumn,
  RowKey,
} from "../core";
import { CellPool } from "./CellPool";
import type { CellRenderBridge } from "./CellPool";

/** 行渲染统一入口项（兼容普通数据行、分组头行、展开详情行与通栏附属行） */
export type RenderEntry<Row> =
  | { kind: "data"; row: Row; rowKey: RowKey; dataIndex: number }
  | { kind: "group"; item: GroupFlattenedHeader<Row> }
  | {
      kind: "full-width" | "expand";
      row: Row;
      rowKey: RowKey;
      renderKey: RowKey;
      dataIndex: number;
      config: FullWidthRowConfig<Row>;
    };

/** 行 DOM 定位模式（默认 transform，保留 top 备选验证） */
export type RowPositionMode = "transform" | "top";

/** 行复用槽位 */
export interface PooledRow<Row> {
  el: HTMLDivElement;
  cells: CellPool<Row>;
  /** 复用版本号：防止 ResizeObserver 异步回调把旧行的高度错写到复用后的新行上 */
  generation: number;
  boundRowIndex: number;
  boundRowKey: RowKey | null;
  visible: boolean;
  lastY: number;
  lastWidth: number;
  lastHeightPx: string;
  lastMinHeightPx: string;
  lastClassName: string;
  lastAriaRowIndex: string;
  lastAriaSelected: string;
  isFullWidthMode: boolean;
  fullWidthEl: HTMLDivElement | null;
  mountedFullWidthAdapter: CustomMountAdapter<FullWidthRenderParams<Row>> | null;
  mountedFullWidthKey: string | null;
  isGroupMode: boolean;
  groupEl: HTMLDivElement | null;
  groupChevronEl: HTMLSpanElement | null;
  groupLabelNode: Text | null;
  groupAggEl: HTMLDivElement | null;
  boundGroupKey: RowKey | null;
  resizerEl: HTMLDivElement | null;
  lastResizerVisible: boolean;
  /** 行结构形态分类：0 普通/叶节点行，1 树分支节点行，2 分组头行，3 通栏/展开行 */
  lastShapeKind: number;
}

/**
 * 判定待渲染行的结构形态分类，供行池优先执行同构槽位复用
 * @param entry 当前行渲染入口项（普通列表模式为 undefined）
 * @param rowKey 当前行唯一主键
 * @param bridge 单元格渲染桥接器
 * @returns 形态编码：0 普通/叶节点，1 树分支，2 分组头，3 通栏/展开
 */
function getRowShapeKind<Row>(
  entry: RenderEntry<Row> | undefined,
  rowKey: RowKey,
  bridge: CellRenderBridge<Row>,
): number {
  if (entry?.kind === "group") return 2;
  if (entry?.kind === "full-width" || entry?.kind === "expand") return 3;
  if (bridge.getTreeMeta(rowKey)?.hasChildren) return 1;
  return 0;
}

/**
 * 从池尾部查找并 O(1) swap-pop 弹出首个同形态槽位
 * @param pool 候选槽位池
 * @param shapeKind 目标行形态编码
 * @returns 命中的槽位，未命中返回 undefined
 */
function pickMatchingSlot<Row>(
  pool: PooledRow<Row>[],
  shapeKind: number,
): PooledRow<Row> | undefined {
  for (let i = pool.length - 1; i >= 0; i--) {
    const slot = pool[i]!;
    if (slot.lastShapeKind === shapeKind) {
      const last = pool.pop()!;
      if (i < pool.length) {
        pool[i] = last;
      }
      return slot;
    }
  }
  return undefined;
}

/** 行池初始化与交互回调 */
export interface RowPoolOptions<Row> {
  bodyEl: HTMLElement;
  positionMode?: RowPositionMode;
  onRowBatchResize?: (
    measurements: Array<{ rowIndex: number; generation: number; height: number; slot: PooledRow<Row> }>,
  ) => void;
}

/**
 * Keyed 稳态行 DOM 复用池：
 * 滚出视口的行才回收，仍在视口内的老行原地保留 DOM 槽位，在纯纵滚时仅更新新增进入的 1~2 行；
 * 严格仅在行容器设置 `contain: style`（不设 `contain: layout` 以确保内部 sticky 固定列生效）。
 */
export class RowPool<Row = Record<string, unknown>> {
  private readonly bodyEl: HTMLElement;
  private positionMode: RowPositionMode;
  private readonly onRowBatchResize?: RowPoolOptions<Row>["onRowBatchResize"];

  private readonly allSlots: PooledRow<Row>[] = [];
  private readonly activeByKey = new Map<RowKey, PooledRow<Row>>();
  private readonly freeSlots: PooledRow<Row>[] = [];
  private readonly elToSlot = new WeakMap<HTMLElement, PooledRow<Row>>();

  private dirtyKeys = new Set<RowKey>();
  private allDirty = true;
  private lastStartCol = 0;
  private lastEndCol = -1;
  private lastColLayoutVersion = -1;
  /** 记录视口曾经同时渲染过的最大行数，避免树折叠/筛选变少时过早销毁行池与 Vue Portal */
  private peakVisibleRows = 0;

  private resizeObserver: ResizeObserver | null = null;
  private dynamicHeightEnabled = false;
  private destroyed = false;

  constructor(options: RowPoolOptions<Row>) {
    this.bodyEl = options.bodyEl;
    this.positionMode = options.positionMode ?? "transform";
    this.onRowBatchResize = options.onRowBatchResize;
  }

  private ensureResizeObserver(): void {
    if (
      this.destroyed ||
      this.resizeObserver ||
      !this.onRowBatchResize ||
      typeof ResizeObserver === "undefined"
    ) {
      return;
    }
    this.resizeObserver = new ResizeObserver((entries) => {
      if (this.destroyed || !this.dynamicHeightEnabled || !this.onRowBatchResize) return;
      const batch: Array<{
        rowIndex: number;
        generation: number;
        height: number;
        slot: PooledRow<Row>;
      }> = [];
      for (let i = 0; i < entries.length; i++) {
        const entry = entries[i]!;
        const slot = this.elToSlot.get(entry.target as HTMLElement);
        if (!slot || !slot.visible || slot.boundRowIndex < 0 || slot.el.dataset.utFocusExpanding === "1") {
          continue;
        }
        const borderBox = entry.borderBoxSize?.[0];
        const height = borderBox ? borderBox.blockSize : entry.contentRect.height;
        if (height > 0) {
          batch.push({
            rowIndex: slot.boundRowIndex,
            generation: slot.generation,
            height,
            slot,
          });
        }
      }
      if (batch.length > 0) {
        this.onRowBatchResize(batch);
      }
    });
    for (let i = 0; i < this.allSlots.length; i++) {
      this.resizeObserver.observe(this.allSlots[i]!.el);
    }
  }

  /** 控制是否启用动态行高观测；固定行高模式下彻底断开 ResizeObserver 零观测开销 */
  setDynamicHeightEnabled(enabled: boolean): void {
    if (this.destroyed) return;
    if (this.dynamicHeightEnabled === enabled) return;
    this.dynamicHeightEnabled = enabled;
    if (enabled) {
      this.ensureResizeObserver();
    } else if (this.resizeObserver) {
      this.resizeObserver.disconnect();
      this.resizeObserver = null;
    }
  }

  /** 切换行定位模式（transform / top） */
  setPositionMode(mode: RowPositionMode): void {
    if (this.positionMode === mode) return;
    this.positionMode = mode;
    for (let i = 0; i < this.allSlots.length; i++) {
      const slot = this.allSlots[i]!;
      slot.el.style.transform = "";
      slot.el.style.top = "";
      slot.lastY = Number.NaN;
    }
  }

  /** 标记全部行需要重刷单元格 */
  markAllDirty(): void {
    this.allDirty = true;
  }

  /** 标记单行需要重刷单元格 */
  markRowDirty(rowKey: RowKey): void {
    this.dirtyKeys.add(rowKey);
  }

  /**
   * 清除指定行或全部活跃行的 minHeight 锁定，允许内容变短或列宽变宽后自然回缩；
   * 批量清除时通过 isRowManualHeight 跳过手工拖拽定高行。
   * @param rowKeys 指定行主键集合，不传则清除全部非手工定高的活跃行
   * @param isRowManualHeight 可选手工定高判定回调
   */
  clearMinHeights(
    rowKeys?: readonly RowKey[],
    isRowManualHeight?: (rowKey: RowKey) => boolean,
  ): void {
    if (!rowKeys) {
      for (const slot of this.activeByKey.values()) {
        if (slot.boundRowKey !== null && isRowManualHeight?.(slot.boundRowKey)) {
          continue;
        }
        slot.el.style.minHeight = "";
        slot.lastMinHeightPx = "";
      }
      return;
    }
    for (let i = 0; i < rowKeys.length; i++) {
      const slot = this.activeByKey.get(rowKeys[i]!);
      if (slot) {
        slot.el.style.minHeight = "";
        slot.lastMinHeightPx = "";
      }
    }
  }

  /**
   * 批量读取所有尚未实测的活跃行实际渲染高度（在 FrameScheduler Measure 阶段调用）。
   * 补齐 ResizeObserver 对尺寸碰巧未变化的复用槽位不触发回调的盲区，同时严格跳过手工定高行。
   */
  collectUnmeasuredHeights(
    isRowMeasured: (index: number) => boolean,
    isRowManualHeight?: (rowKey: RowKey) => boolean,
  ): Array<{
    rowIndex: number;
    generation: number;
    height: number;
    slot: PooledRow<Row>;
    hadLockedHeight: boolean;
  }> {
    const pendingSlots: PooledRow<Row>[] = [];
    const lockedFlags: boolean[] = [];
    for (const slot of this.activeByKey.values()) {
      if (!slot.visible || slot.boundRowIndex < 0) continue;
      if (slot.boundRowKey !== null && isRowManualHeight?.(slot.boundRowKey)) continue;
      if (!isRowMeasured(slot.boundRowIndex)) {
        pendingSlots.push(slot);
        lockedFlags.push(slot.lastHeightPx !== "");
      }
    }
    if (pendingSlots.length === 0) return [];

    // 批量释放拖拽锁定的未测行高度，在同一次布局计算内读完自然高度
    for (let i = 0; i < pendingSlots.length; i++) {
      const slot = pendingSlots[i]!;
      if (slot.lastHeightPx !== "") {
        slot.el.style.height = "";
        slot.el.style.overflow = "";
        slot.lastHeightPx = "";
      }
      if (slot.lastMinHeightPx !== "") {
        slot.el.style.minHeight = "";
        slot.lastMinHeightPx = "";
      }
    }

    const result: Array<{
      rowIndex: number;
      generation: number;
      height: number;
      slot: PooledRow<Row>;
      hadLockedHeight: boolean;
    }> = [];
    for (let i = 0; i < pendingSlots.length; i++) {
      const slot = pendingSlots[i]!;
      const height = slot.el.getBoundingClientRect().height;
      if (height > 0) {
        result.push({
          rowIndex: slot.boundRowIndex,
          generation: slot.generation,
          height,
          slot,
          hadLockedHeight: Boolean(lockedFlags[i]),
        });
      }
    }
    return result;
  }

  private createSlot(): PooledRow<Row> {
    const el = document.createElement("div");
    el.className = "ut-row";
    el.setAttribute("role", "row");
    const slot: PooledRow<Row> = {
      el,
      cells: new CellPool<Row>(el),
      generation: 0,
      boundRowIndex: -1,
      boundRowKey: null,
      visible: true,
      lastY: Number.NaN,
      lastWidth: -1,
      lastHeightPx: "",
      lastMinHeightPx: "",
      lastClassName: "ut-row",
      lastAriaRowIndex: "",
      lastAriaSelected: "",
      isFullWidthMode: false,
      fullWidthEl: null,
      mountedFullWidthAdapter: null,
      mountedFullWidthKey: null,
      isGroupMode: false,
      groupEl: null,
      groupChevronEl: null,
      groupLabelNode: null,
      groupAggEl: null,
      boundGroupKey: null,
      resizerEl: null,
      lastResizerVisible: false,
      lastShapeKind: 0,
    };
    this.allSlots.push(slot);
    this.elToSlot.set(el, slot);
    this.bodyEl.appendChild(el);
    if (this.dynamicHeightEnabled) {
      this.ensureResizeObserver();
      this.resizeObserver?.observe(el);
    }
    return slot;
  }

  private disposeSlot(slot: PooledRow<Row>): void {
    this.resizeObserver?.unobserve(slot.el);
    this.unmountFullWidth(slot);
    slot.cells.destroy();
    slot.el.remove();
    const idx = this.allSlots.indexOf(slot);
    if (idx >= 0) {
      const last = this.allSlots.pop()!;
      if (idx < this.allSlots.length) {
        this.allSlots[idx] = last;
      }
    }
  }

  /** 行位置仅 Y 轴平移极速刷新（可视行区间未变时零单元格读写） */
  updatePositionsOnly(getRowY: (index: number) => number): void {
    for (const slot of this.activeByKey.values()) {
      if (!slot.visible || slot.boundRowIndex < 0) continue;
      const y = getRowY(slot.boundRowIndex);
      if (slot.lastY !== y) {
        slot.lastY = y;
        if (this.positionMode === "transform" && slot.el.dataset.utFocusExpanding !== "1") {
          slot.el.style.transform = `translate3d(0, ${y}px, 0)`;
        } else {
          slot.el.style.top = `${y}px`;
        }
      }
    }
  }

  /** 仅原地刷新可见行内单元格的框选高亮边界样式 */
  updateRangeClassesOnly(bridge: CellRenderBridge<Row>): void {
    for (const slot of this.activeByKey.values()) {
      if (!slot.visible || slot.boundRowIndex < 0) continue;
      slot.cells.updateRangeClasses(slot.boundRowIndex, bridge);
    }
  }

  /** 仅原地刷新可见行内单元格的脏标/查找/十字高亮状态 */
  updateVisualHighlightsOnly(bridge: CellRenderBridge<Row>): void {
    for (const slot of this.activeByKey.values()) {
      if (!slot.visible || slot.boundRowIndex < 0 || slot.boundRowKey === null) continue;
      slot.cells.updateVisualHighlights(slot.boundRowKey, bridge);
    }
  }

  private unmountFullWidth(slot: PooledRow<Row>): void {
    const adapter = slot.mountedFullWidthAdapter;
    const host = slot.fullWidthEl;
    if (!adapter || !host) return;
    slot.mountedFullWidthAdapter = null;
    slot.mountedFullWidthKey = null;
    try {
      adapter.unmount?.(host);
    } finally {
      host.textContent = "";
    }
  }

  /** 中途因重入中止本帧渲染时，归还尚未消费完的脏标记并回收离开槽位（避免每帧在 renderRange 内创建闭包） */
  private restoreDirtyAndLeavingOnAbort(
    wasAllDirty: boolean,
    frameDirtyKeys: Set<RowKey> | null,
    leavingSlots: readonly PooledRow<Row>[],
    bridge: CellRenderBridge<Row>,
  ): void {
    if (wasAllDirty) this.allDirty = true;
    if (frameDirtyKeys) {
      for (const k of frameDirtyKeys) this.dirtyKeys.add(k);
    }
    for (let j = 0; j < leavingSlots.length; j++) {
      const s = leavingSlots[j]!;
      s.cells.updateRangeClasses(-1, bridge);
      s.el.style.display = "none";
      s.visible = false;
      this.freeSlots.push(s);
    }
  }

  /**
   * Keyed 稳态渲染可视区间 `[startRow, endRow]` 内的所有行。
   */
  renderRange(params: {
    rows: readonly Row[];
    entries?: readonly RenderEntry<Row>[] | null;
    startRow: number;
    endRow: number;
    getRowKey: (row: Row, index: number) => RowKey;
    getRowY: (index: number) => number;
    getRowHeight: (index: number) => number;
    isRowMeasured?: (index: number) => boolean;
    isRowManualHeight?: (rowKey: RowKey) => boolean;
    isFixedDataRowMode?: boolean;
    totalWidth: number;
    leftCols: readonly LayoutColumn<Row>[];
    centerCols: readonly LayoutColumn<Row>[];
    rightCols: readonly LayoutColumn<Row>[];
    startCol: number;
    endCol: number;
    leftSpacerWidth: number;
    rightSpacerWidth: number;
    colLayoutVersion: number;
    bridge: CellRenderBridge<Row>;
    stripe?: boolean;
    currentRowKey?: RowKey | null;
    isRowSelected?: (rowKey: RowKey) => boolean;
    radioRowKey?: RowKey | null;
    lockHeightDuringDrag?: boolean;
    rangeChanged?: boolean;
    rowResizable?: boolean;
    rowClassName?: (row: Row, index: number) => string;
    rowStyle?: (row: Row, index: number) => Partial<CSSStyleDeclaration> | Record<string, string>;
    ariaRowOffset?: number;
    hasSelectionCol?: boolean;
    /** 渲染中途发生同步重入时提前中止，将未消费脏标记留给下一轮补跑 */
    shouldAbort?: () => boolean;
  }): void {
    if (this.destroyed) return;
    const {
      rows,
      entries,
      startRow,
      endRow,
      getRowKey,
      getRowY,
      getRowHeight,
      isRowMeasured,
      isRowManualHeight,
      isFixedDataRowMode,
      totalWidth,
      leftCols,
      centerCols,
      rightCols,
      startCol,
      endCol,
      leftSpacerWidth,
      rightSpacerWidth,
      colLayoutVersion,
      bridge,
      stripe,
      currentRowKey,
      isRowSelected,
      radioRowKey,
      lockHeightDuringDrag,
      rangeChanged,
      rowResizable,
      rowClassName,
      rowStyle,
      ariaRowOffset = 1,
      hasSelectionCol = false,
      shouldAbort,
    } = params;

    // 入口快照并立即清空待消费脏标：本帧渲染期间回调新写入的脏标落入新集合，绝不被本帧末尾误清
    const wasAllDirty = this.allDirty;
    this.allDirty = false;
    let frameDirtyKeys: Set<RowKey> | null = null;
    if (this.dirtyKeys.size > 0) {
      frameDirtyKeys = this.dirtyKeys;
      this.dirtyKeys = new Set<RowKey>();
    }

    const neededCount = endRow >= startRow ? endRow - startRow + 1 : 0;
    const neededKeys = new Set<RowKey>();
    const visibleKeys: RowKey[] = [];

    for (let i = 0; i < neededCount; i++) {
      const rowIndex = startRow + i;
      const entry = entries?.[rowIndex];
      const key = entry
        ? entry.kind === "data"
          ? entry.rowKey
          : entry.kind === "group"
            ? entry.item.groupKey
            : entry.renderKey
        : getRowKey(rows[rowIndex]!, rowIndex);
      visibleKeys.push(key);
      neededKeys.add(key);
    }

    // 1. 收集滚出视口的行槽位（先不隐藏，同帧优先直接移交新进入行复用，避免 display: none -> flex 触发 LayoutObject 重建）
    const leavingSlots: PooledRow<Row>[] = [];
    for (const [key, slot] of this.activeByKey) {
      if (!neededKeys.has(key)) {
        this.activeByKey.delete(key);
        slot.cells.releaseNonReusableMounts();
        if (this.destroyed) return;
        if (slot.mountedFullWidthAdapter && !slot.mountedFullWidthAdapter.reuseOnRecycle) {
          this.unmountFullWidth(slot);
          if (this.destroyed) return;
        }
        slot.boundRowIndex = -1;
        slot.boundRowKey = null;
        slot.generation += 1;
        leavingSlots.push(slot);
        if (shouldAbort?.()) {
          this.restoreDirtyAndLeavingOnAbort(wasAllDirty, frameDirtyKeys, leavingSlots, bridge);
          return;
        }
      }
    }

    const colsChanged =
      startCol !== this.lastStartCol ||
      endCol !== this.lastEndCol ||
      colLayoutVersion !== this.lastColLayoutVersion;

    const widthPx = `${totalWidth}px`;

    // 2. 更新保留行几何，并对新增/脏行绑定单元格或通栏渲染器
    for (let i = 0; i < neededCount; i++) {
      const rowIndex = startRow + i;
      const entry = entries?.[rowIndex];
      const isGroup = Boolean(entry && entry.kind === "group");
      const isFullWidth = Boolean(entry && (entry.kind === "full-width" || entry.kind === "expand"));
      const row =
        entry && entry.kind !== "group" ? entry.row : isGroup ? (entry as { item: GroupFlattenedHeader<Row> }).item.children[0]! : rows[rowIndex]!;
      const rowKey = visibleKeys[i]!;
      const dataIndex = entry && entry.kind !== "group" ? entry.dataIndex : rowIndex;

      let slot = this.activeByKey.get(rowKey);
      let isNewSlot = false;
      const shapeKind = getRowShapeKind(entry, rowKey, bridge);
      if (!slot) {
        isNewSlot = true;
        slot =
          pickMatchingSlot(leavingSlots, shapeKind) ??
          pickMatchingSlot(this.freeSlots, shapeKind) ??
          leavingSlots.pop() ??
          this.freeSlots.pop() ??
          this.createSlot();
        this.activeByKey.set(rowKey, slot);
        if (!slot.visible) {
          slot.el.style.display = "flex";
          slot.visible = true;
        }
        slot.generation += 1;
        slot.boundRowKey = rowKey;
        slot.el.dataset.rowKey = String(rowKey);
      }

      const rowIndexChanged = slot.boundRowIndex !== rowIndex;
      if (rowIndexChanged) {
        slot.boundRowIndex = rowIndex;
        slot.el.dataset.rowIndex = String(rowIndex);
      }
      const nextAriaRowIdx = String(rowIndex + 1 + ariaRowOffset);
      if (slot.lastAriaRowIndex !== nextAriaRowIdx) {
        slot.el.setAttribute("aria-rowindex", nextAriaRowIdx);
        slot.lastAriaRowIndex = nextAriaRowIdx;
      }

      if (slot.lastWidth !== totalWidth) {
        slot.el.style.width = widthPx;
        slot.lastWidth = totalWidth;
      }

      const y = getRowY(rowIndex);
      if (slot.lastY !== y) {
        slot.lastY = y;
        if (this.positionMode === "transform" && slot.el.dataset.utFocusExpanding !== "1") {
          slot.el.style.transform = `translate3d(0, ${y}px, 0)`;
        } else {
          slot.el.style.top = `${y}px`;
        }
      }

      const explicitFullWidthHeight =
        entry && (entry.kind === "full-width" || entry.kind === "expand") && entry.config.height !== "auto";
      const shouldLockHeight =
        !this.dynamicHeightEnabled ||
        Boolean(isFixedDataRowMode && !isFullWidth && !isGroup) ||
        Boolean(lockHeightDuringDrag) ||
        Boolean(explicitFullWidthHeight) ||
        Boolean(isRowManualHeight?.(rowKey)) ||
        isGroup;
      const isFocusExpandingRow = slot.el.dataset.utFocusExpanding === "1";
      const targetHeightPx = shouldLockHeight ? `${getRowHeight(rowIndex)}px` : "";
      if (!isFocusExpandingRow && slot.lastHeightPx !== targetHeightPx) {
        slot.el.style.height = targetHeightPx;
        slot.el.style.overflow = shouldLockHeight ? "clip" : "";
        slot.lastHeightPx = targetHeightPx;
      }

      // 固定行高或显式定高/拖拽锁高模式下强制 minHeight=0px 避免 CSS 默认最小行高撑破行步距；动态高模式下为已实测行锁定 minHeight 防空白间隙
      const targetMinHeightPx = shouldLockHeight
        ? "0px"
        : this.dynamicHeightEnabled && isRowMeasured?.(rowIndex)
          ? `${getRowHeight(rowIndex)}px`
          : "";
      if (slot.lastMinHeightPx !== targetMinHeightPx) {
        slot.el.style.minHeight = targetMinHeightPx;
        slot.lastMinHeightPx = targetMinHeightPx;
      }

      if (isGroup && entry && entry.kind === "group") {
        if (slot.isFullWidthMode) {
          this.unmountFullWidth(slot);
          if (slot.fullWidthEl) slot.fullWidthEl.style.display = "none";
          slot.isFullWidthMode = false;
        }
        if (!slot.isGroupMode) {
          slot.cells.releaseNonReusableMounts();
          slot.cells.setContainersVisible(false);
          slot.isGroupMode = true;
        }
        if (slot.lastResizerVisible && slot.resizerEl) {
          slot.resizerEl.style.display = "none";
          slot.lastResizerVisible = false;
        }
        const g = entry.item;
        const gCls = `ut-row ut-row--group is-level-${g.level}`;
        if (slot.lastClassName !== gCls) {
          slot.el.className = gCls;
          slot.lastClassName = gCls;
        }
        slot.el.dataset.rowType = "group";
        if (slot.lastAriaSelected !== "") {
          slot.el.removeAttribute("aria-selected");
          slot.lastAriaSelected = "";
        }

        if (!slot.groupEl) {
          const grp = document.createElement("div");
          grp.className = "ut-group-bar";
          grp.dataset.gridInteractive = "1";
          const chev = document.createElement("span");
          chev.className = "ut-group-chevron";
          chev.innerHTML =
            '<svg viewBox="0 0 12 12" width="12" height="12" aria-hidden="true"><path d="M4.2 2.5L7.8 6L4.2 9.5" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round"/></svg>';
          const titleSpan = document.createElement("span");
          titleSpan.className = "ut-group-title";
          const titleNode = document.createTextNode("");
          titleSpan.appendChild(titleNode);
          const aggEl = document.createElement("div");
          aggEl.className = "ut-group-aggs";
          grp.append(chev, titleSpan, aggEl);
          grp.addEventListener("click", (e) => {
            e.stopPropagation();
            if (slot.boundGroupKey !== null) {
              bridge.toggleGroup?.(slot.boundGroupKey);
            }
          });
          slot.groupEl = grp;
          slot.groupChevronEl = chev;
          slot.groupLabelNode = titleNode;
          slot.groupAggEl = aggEl;
          slot.el.appendChild(grp);
        }
        slot.boundGroupKey = g.groupKey;
        slot.groupEl.style.display = "";
        slot.groupEl.style.paddingLeft = `${12 + g.level * 18}px`;
        slot.groupChevronEl?.classList.toggle("is-expanded", g.isExpanded);
        if (slot.groupLabelNode && slot.groupLabelNode.nodeValue !== g.label) {
          slot.groupLabelNode.nodeValue = g.label;
        }
        if (slot.groupAggEl) {
          const entriesAgg = Object.entries(g.aggValues);
          if (entriesAgg.length === 0) {
            if (slot.groupAggEl.childElementCount > 0) slot.groupAggEl.textContent = "";
          } else {
            while (slot.groupAggEl.children.length < entriesAgg.length) {
              const pill = document.createElement("span");
              pill.className = "ut-group-agg-pill";
              pill.appendChild(document.createTextNode(""));
              slot.groupAggEl.appendChild(pill);
            }
            for (let a = 0; a < slot.groupAggEl.children.length; a++) {
              const pill = slot.groupAggEl.children[a] as HTMLElement;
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
        continue;
      }

      if (slot.isGroupMode) {
        if (slot.groupEl) slot.groupEl.style.display = "none";
        slot.boundGroupKey = null;
        slot.cells.setContainersVisible(true);
        slot.isGroupMode = false;
        delete slot.el.dataset.rowType;
      }

      if (isFullWidth && entry && (entry.kind === "full-width" || entry.kind === "expand")) {
        if (slot.lastResizerVisible && slot.resizerEl) {
          slot.resizerEl.style.display = "none";
          slot.lastResizerVisible = false;
        }
        if (!slot.isFullWidthMode) {
          slot.cells.releaseNonReusableMounts();
          slot.cells.setContainersVisible(false);
          slot.isFullWidthMode = true;
        }

        let fwCls = "ut-row ut-row--full-width";
        if (entry.kind === "expand") fwCls += " ut-row--expand";
        if (entry.config.className) fwCls += ` ${entry.config.className}`;
        if (slot.lastClassName !== fwCls) {
          slot.el.className = fwCls;
          slot.lastClassName = fwCls;
        }
        slot.el.dataset.rowType = entry.kind;
        if (slot.lastAriaSelected !== "") {
          slot.el.removeAttribute("aria-selected");
          slot.lastAriaSelected = "";
        }

        if (!slot.fullWidthEl) {
          const fw = document.createElement("div");
          fw.className = "ut-full-width-viewport";
          slot.fullWidthEl = fw;
          slot.el.appendChild(fw);
        }
        slot.fullWidthEl.style.display = "";

        const fwRenderer = entry.config.renderer;
        const rowIsDirty =
          wasAllDirty ||
          (frameDirtyKeys !== null &&
            (frameDirtyKeys.has(rowKey) || frameDirtyKeys.has(entry.rowKey)));
        if (fwRenderer) {
          if (isNewSlot || rowIsDirty || slot.mountedFullWidthAdapter !== fwRenderer) {
            const mountKey = String(rowKey);
            const fwParams: FullWidthRenderParams<Row> = {
              row: entry.row,
              rowKey: entry.rowKey,
              rowIndex: dataIndex,
              grid: bridge.grid,
            };
            const canReuse =
              slot.mountedFullWidthAdapter === fwRenderer &&
              (slot.mountedFullWidthKey === mountKey ||
                Boolean(fwRenderer.reuseOnRecycle && fwRenderer.update));
            if (canReuse) {
              slot.mountedFullWidthKey = mountKey;
              fwRenderer.update?.(slot.fullWidthEl, fwParams);
            } else {
              this.unmountFullWidth(slot);
              if (this.destroyed) return;
              slot.mountedFullWidthKey = mountKey;
              slot.mountedFullWidthAdapter = fwRenderer;
              fwRenderer.mount(slot.fullWidthEl, fwParams);
            }
            if (this.destroyed) return;
            if (shouldAbort?.()) {
              this.restoreDirtyAndLeavingOnAbort(wasAllDirty, frameDirtyKeys, leavingSlots, bridge);
              return;
            }
          }
        } else {
          this.unmountFullWidth(slot);
          if (this.destroyed) return;
        }
        continue;
      }

      if (slot.isFullWidthMode) {
        this.unmountFullWidth(slot);
        if (this.destroyed) return;
        if (slot.fullWidthEl) slot.fullWidthEl.style.display = "none";
        slot.cells.setContainersVisible(true);
        slot.isFullWidthMode = false;
        delete slot.el.dataset.rowType;
      }

      const selected = Boolean(isRowSelected?.(rowKey));
      const radioSelected =
        radioRowKey !== undefined && radioRowKey !== null && radioRowKey === rowKey;
      const nextAriaSelected = hasSelectionCol
        ? selected || radioSelected
          ? "true"
          : "false"
        : "";
      if (slot.lastAriaSelected !== nextAriaSelected) {
        if (nextAriaSelected) slot.el.setAttribute("aria-selected", nextAriaSelected);
        else slot.el.removeAttribute("aria-selected");
        slot.lastAriaSelected = nextAriaSelected;
      }

      let cls = "ut-row";
      if (stripe && (dataIndex & 1) === 1) cls += " ut-row--stripe";
      if (selected) cls += " is-selected";
      if (radioSelected) {
        cls += " is-radio-selected";
      }
      if (currentRowKey !== undefined && currentRowKey !== null && currentRowKey === rowKey) {
        cls += " is-current";
      }
      if (rowClassName) {
        const extra = rowClassName(row, dataIndex);
        if (extra) cls += ` ${extra}`;
      }
      if (slot.lastClassName !== cls) {
        slot.el.className = cls;
        slot.lastClassName = cls;
      }

      if (rowStyle) {
        Object.assign(slot.el.style, rowStyle(row, dataIndex));
      }

      if (rowResizable) {
        if (!slot.resizerEl) {
          const rz = document.createElement("div");
          rz.className = "ut-row-resizer";
          rz.dataset.utRowResizer = "1";
          slot.resizerEl = rz;
          slot.el.appendChild(rz);
        }
        if (!slot.lastResizerVisible) {
          slot.resizerEl.style.display = "";
          slot.lastResizerVisible = true;
        }
      } else if (slot.lastResizerVisible && slot.resizerEl) {
        slot.resizerEl.style.display = "none";
        slot.lastResizerVisible = false;
      }

      const rowIsDirty = wasAllDirty || (frameDirtyKeys !== null && frameDirtyKeys.has(rowKey));
      if (isNewSlot || rowIsDirty) {
        slot.lastShapeKind = shapeKind;
      }
      if (isNewSlot || colsChanged || rowIsDirty) {
        slot.cells.render(
          row,
          rowKey,
          rowIndex,
          leftCols,
          centerCols,
          rightCols,
          startCol,
          endCol,
          leftSpacerWidth,
          rightSpacerWidth,
          bridge,
          rowIsDirty,
          dataIndex,
        );
        if (this.destroyed) return;
        if (shouldAbort?.()) {
          this.restoreDirtyAndLeavingOnAbort(wasAllDirty, frameDirtyKeys, leavingSlots, bridge);
          return;
        }
      } else if (rangeChanged || rowIndexChanged) {
        slot.cells.updateRangeClasses(rowIndex, bridge);
      }
    }

    // 3. 仅将未被同帧直接复用的多余离开槽位清空选区态并隐藏入空闲池
    for (let i = 0; i < leavingSlots.length; i++) {
      const slot = leavingSlots[i]!;
      slot.cells.updateRangeClasses(-1, bridge);
      slot.el.style.display = "none";
      slot.visible = false;
      this.freeSlots.push(slot);
    }

    if (neededCount > this.peakVisibleRows) {
      this.peakVisibleRows = neededCount;
    }

    // 4. 整表彻底离屏时收缩至 8 行释放内存；仍在视口内时按视口峰值保留闲置槽位，避免树折叠/筛选切换后反复销毁重建 DOM 与 Vue Portal
    const maxIdleSlots =
      this.activeByKey.size === 0
        ? 8
        : Math.min(64, Math.max(24, this.peakVisibleRows));
    while (this.freeSlots.length > maxIdleSlots) {
      const excess = this.freeSlots.pop()!;
      this.disposeSlot(excess);
    }

    this.lastStartCol = startCol;
    this.lastEndCol = endCol;
    this.lastColLayoutVersion = colLayoutVersion;
  }

  /** 获取当前活跃行指定列已渲染的单元格元素（视口外返回 null） */
  getCellElement(rowKey: RowKey, colId: string): HTMLElement | null {
    return this.activeByKey.get(rowKey)?.cells.getCellElement(colId) ?? null;
  }

  /** 获取当前活跃行与活跃单元格数量（诊断统计） */
  getActiveCounts(): { rows: number; cells: number } {
    let cells = 0;
    for (const slot of this.activeByKey.values()) {
      cells += slot.cells.getActiveCellCount();
    }
    return { rows: this.activeByKey.size, cells };
  }

  /** 彻底销毁行池与唯一 ResizeObserver */
  destroy(): void {
    this.destroyed = true;
    this.resizeObserver?.disconnect();
    this.resizeObserver = null;
    this.activeByKey.clear();
    this.freeSlots.length = 0;
    this.dirtyKeys.clear();
    this.peakVisibleRows = 0;
    let firstError: unknown;
    let hasError = false;
    for (let i = 0; i < this.allSlots.length; i++) {
      const slot = this.allSlots[i]!;
      try {
        this.unmountFullWidth(slot);
      } catch (err) {
        if (!hasError) {
          hasError = true;
          firstError = err;
        }
      }
      try {
        slot.cells.destroy();
      } catch (err) {
        if (!hasError) {
          hasError = true;
          firstError = err;
        }
      }
      slot.el.remove();
    }
    this.allSlots.length = 0;
    if (hasError) throw firstError;
  }
}

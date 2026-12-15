import { FenwickTree } from "./FenwickTree";
import type { RowHeightMode } from "./types";
import { clamp, isFunction, isNumber } from "./utils";

/** 浏览器安全容器高度上限（超过后启用线性坐标压缩映射） */
export const MAX_DOM_HEIGHT = 10_000_000;
/** 默认未测量行高 */
export const DEFAULT_ROW_HEIGHT = 40;
const MIN_MEASURED_ROW_HEIGHT = 20;
const AUTO_CONVERGE_SAMPLE_SIZE = 5;

/** Y 轴可见行区间与锚点信息 */
export interface VisibleYRange {
  /** 含缓冲的起始渲染行下标 */
  startIndex: number;
  /** 含缓冲的结束渲染行下标（无数据时为 -1） */
  endIndex: number;
  /** 映射后的真实逻辑滚动位置 */
  virtualScrollTop: number;
  /** 视口顶部锚点行下标（用于动态行高修正时补偿 scrollTop 防跳动） */
  anchorRowIndex: number;
  /** 锚点行顶部相对视口顶部的偏移 */
  anchorOffset: number;
}

/** 实测行高回写结果 */
export interface MeasuredHeightResult {
  /** 本行实际变化高度 */
  delta: number;
  /** 当变化行位于锚点行上方时需要静默补偿的 scrollTop 差值 */
  scrollDelta: number;
  /** 本次回写是否触发了未测行默认行高的全局收敛 */
  converged: boolean;
}

/**
 * Y 轴虚拟滚动与动态行高计算引擎：
 * 集成 FenwickTree 前缀和索引、超大高度线性压缩（scrollScale）、高水位锁定与锚点防跳动补偿。
 */
export class VirtualEngine<Row = Record<string, unknown>> {
  private readonly tree = new FenwickTree();
  private rowGap = 0;
  private defaultRowHeight = DEFAULT_ROW_HEIGHT;
  private isAutoMode = true;
  private convergedDefault = false;
  private measuredSum = 0;
  private measuredCount = 0;

  /**
   * 重置数据源行高索引。
   * @param rows 当前数据行列表
   * @param rowHeightMode 行高配置（固定数字 / 函数 / 'auto'）
   * @param rowGap 卡片式行间距
   * @param preserveDefaultHeight 是否保留已收敛的默认均高（增删改排序时避免总高退回 40px 引起跳飞）
   */
  reset(
    rows: readonly Row[],
    rowHeightMode?: RowHeightMode<Row>,
    rowGap = 0,
    preserveDefaultHeight = false,
  ): void {
    this.rowGap = Math.max(0, rowGap);
    const keepConverged =
      preserveDefaultHeight &&
      this.convergedDefault &&
      (rowHeightMode === undefined || rowHeightMode === "auto");

    this.measuredSum = 0;
    this.measuredCount = 0;
    this.convergedDefault = keepConverged;

    if (isNumber(rowHeightMode)) {
      this.isAutoMode = false;
      this.defaultRowHeight = Math.max(1, rowHeightMode);
      this.tree.reset(rows.length, this.defaultRowHeight + this.rowGap);
      return;
    }

    if (isFunction(rowHeightMode)) {
      this.isAutoMode = false;
      this.defaultRowHeight = DEFAULT_ROW_HEIGHT;
      const heights = new Float64Array(rows.length);
      for (let i = 0; i < rows.length; i++) {
        heights[i] = Math.max(1, Math.round(rowHeightMode(rows[i]!, i))) + this.rowGap;
      }
      this.tree.resetWithHeights(heights, true);
      return;
    }

    this.isAutoMode = true;
    if (!keepConverged) {
      this.defaultRowHeight = DEFAULT_ROW_HEIGHT;
    }
    this.tree.reset(rows.length, this.defaultRowHeight + this.rowGap);
  }

  /**
   * 按混合渲染项预计算高度数组 O(N) 初始化引擎（供展开行与通栏附属行共享）。
   * @param heights 每项内容高度数组（不含 rowGap）
   * @param hasDynamicAuto 是否仍有数据行需要在挂载后异步自适应测高
   * @param rowGap 行间距像素
   * @param preserveDefaultHeight 是否继承已收敛默认均高
   */
  resetWithEntryHeights(
    heights: Float64Array,
    hasDynamicAuto: boolean,
    rowGap = 0,
    preserveDefaultHeight = false,
    measuredFlags?: Uint8Array,
  ): void {
    this.rowGap = Math.max(0, rowGap);
    this.isAutoMode = hasDynamicAuto;
    if (!preserveDefaultHeight && hasDynamicAuto) {
      this.defaultRowHeight = DEFAULT_ROW_HEIGHT;
    }
    this.convergedDefault = preserveDefaultHeight && hasDynamicAuto && this.convergedDefault;
    if (measuredFlags) {
      let sum = 0;
      let cnt = 0;
      for (let i = 0; i < heights.length; i++) {
        if (measuredFlags[i] === 1) {
          sum += Math.max(1, Math.round(heights[i]!));
          cnt += 1;
        }
      }
      this.measuredSum = sum;
      this.measuredCount = cnt;
    } else {
      this.measuredSum = 0;
      this.measuredCount = 0;
    }

    const strides = new Float64Array(heights.length);
    for (let i = 0; i < heights.length; i++) {
      strides[i] = Math.max(1, Math.round(heights[i]!)) + this.rowGap;
    }
    this.tree.resetWithHeights(strides, measuredFlags ?? !hasDynamicAuto);
  }

  /** 获取当前已收敛的默认行高（px，不含 rowGap） */
  getDefaultRowHeight(): number {
    return this.defaultRowHeight;
  }

  /** 当前引擎管理的总行数 */
  get rowCount(): number {
    return this.tree.size;
  }

  /** 当前是否处于动态自适应行高模式 */
  get isDynamicHeight(): boolean {
    return this.isAutoMode;
  }

  /** 返回逻辑总高度（未压缩） */
  getVirtualHeight(): number {
    return this.tree.total();
  }

  /** 返回用于撑开表体 DOM 的安全高度（超过 MAX_DOM_HEIGHT 自动钳制） */
  getDomHeight(): number {
    return Math.min(this.tree.total(), MAX_DOM_HEIGHT);
  }

  /** 返回当前是否启用了高度压缩映射 */
  isScaled(): boolean {
    return this.tree.total() > MAX_DOM_HEIGHT;
  }

  /**
   * 判断指定行是否已完成实测。
   * @param rowIndex 行下标
   */
  isRowMeasured(rowIndex: number): boolean {
    return this.tree.isMeasured(rowIndex);
  }

  /**
   * 使指定行实测缓存失效，允许在内容变短后向下回缩。
   * @param rowIndex 行下标
   */
  invalidateRow(rowIndex: number): void {
    this.tree.unmarkMeasured(rowIndex);
  }

  /**
   * 使全部行实测缓存失效（如拖拽改变列宽后），可通过 keepPredicate 跳过手工定高行。
   * @param keepPredicate 返回 true 时保留该行的已实测状态与当前高度
   */
  invalidateAllMeasured(keepPredicate?: (rowIndex: number) => boolean): void {
    this.tree.unmarkAllMeasured(keepPredicate);
  }

  /**
   * 获取指定行内容高度（不含 rowGap）。
   * @param rowIndex 行下标
   */
  getRowHeight(rowIndex: number): number {
    const stride = this.tree.get(rowIndex);
    if (stride <= 0) return 0;
    return Math.max(1, stride - this.rowGap);
  }

  /**
   * 获取指定行的逻辑顶部坐标。
   * @param rowIndex 行下标
   */
  getRowTop(rowIndex: number): number {
    return this.tree.prefixSum(rowIndex);
  }

  /**
   * O(log N) 根据纵向逻辑像素偏移定位对应的行下标（空数据时返回 -1）。
   * @param offsetY 纵向逻辑偏移像素
   */
  getRowIndexAtOffset(offsetY: number): number {
    const count = this.tree.size;
    if (count === 0) return -1;
    return clamp(this.tree.findIndexByOffset(Math.max(0, offsetY)), 0, count - 1);
  }

  /**
   * 将真实容器 domScrollTop 映射为逻辑 virtualScrollTop。
   * @param domScrollTop 真实 DOM scrollTop
   * @param viewportHeight 表体可视区高度
   */
  domScrollToVirtual(domScrollTop: number, viewportHeight: number): number {
    const virtualHeight = this.tree.total();
    const domHeight = Math.min(virtualHeight, MAX_DOM_HEIGHT);
    if (virtualHeight <= MAX_DOM_HEIGHT) {
      return clamp(domScrollTop, 0, Math.max(0, virtualHeight - viewportHeight));
    }

    const maxDomScroll = Math.max(0, domHeight - viewportHeight);
    const maxVirtualScroll = Math.max(0, virtualHeight - viewportHeight);
    if (maxDomScroll === 0) return 0;
    const ratio = clamp(domScrollTop / maxDomScroll, 0, 1);
    return ratio * maxVirtualScroll;
  }

  /**
   * 将逻辑 virtualTop 反向映射为真实容器 domScrollTop（用于 scrollToCell 等定位）。
   * @param virtualTop 逻辑纵向坐标
   * @param viewportHeight 表体可视区高度
   */
  virtualToDomScroll(virtualTop: number, viewportHeight: number): number {
    const virtualHeight = this.tree.total();
    const domHeight = Math.min(virtualHeight, MAX_DOM_HEIGHT);
    const maxVirtualScroll = Math.max(0, virtualHeight - viewportHeight);
    const clampedVirtual = clamp(virtualTop, 0, maxVirtualScroll);
    if (virtualHeight <= MAX_DOM_HEIGHT || maxVirtualScroll === 0) {
      return clampedVirtual;
    }

    const maxDomScroll = Math.max(0, domHeight - viewportHeight);
    return (clampedVirtual / maxVirtualScroll) * maxDomScroll;
  }

  /**
   * 计算某行在 DOM 表体内的 Y 轴定位坐标（兼容超大高度压缩）。
   * @param rowIndex 行下标
   * @param domScrollTop 真实 DOM scrollTop
   * @param virtualScrollTop 当前映射后的逻辑 scrollTop
   */
  getRowDomY(rowIndex: number, domScrollTop: number, virtualScrollTop: number): number {
    const virtualTop = this.tree.prefixSum(rowIndex);
    if (this.tree.total() <= MAX_DOM_HEIGHT) {
      return virtualTop;
    }
    return domScrollTop + (virtualTop - virtualScrollTop);
  }

  /**
   * 计算某行相对于视口钉死层（.ut-body-sticky）顶部的局部 Y 坐标。
   * 无论数据总高是否超过 1000 万压缩阈值，局部坐标始终落在视口附近区间，避免高速拖动白屏。
   * @param rowIndex 行下标
   * @param virtualScrollTop 当前映射后的逻辑滚动偏移
   */
  getRowLocalY(rowIndex: number, virtualScrollTop: number): number {
    return this.tree.prefixSum(rowIndex) - virtualScrollTop;
  }

  /**
   * 计算当前 Y 轴需要渲染的行区间与视口顶部锚点行。
   * @param domScrollTop 真实 DOM scrollTop
   * @param viewportHeight 表体可视区高度
   * @param overscan 上下缓冲行数（默认 4）
   */
  computeYRange(domScrollTop: number, viewportHeight: number, overscan = 4): VisibleYRange {
    const count = this.tree.size;
    if (count === 0) {
      return {
        startIndex: 0,
        endIndex: -1,
        virtualScrollTop: 0,
        anchorRowIndex: 0,
        anchorOffset: 0,
      };
    }

    const virtualScrollTop = this.domScrollToVirtual(domScrollTop, viewportHeight);
    const anchorRowIndex = clamp(this.tree.findIndexByOffset(virtualScrollTop), 0, count - 1);
    const anchorTop = this.tree.prefixSum(anchorRowIndex);
    const anchorOffset = virtualScrollTop - anchorTop;

    const endOffset = virtualScrollTop + Math.max(1, viewportHeight);
    const rawEnd = clamp(this.tree.findIndexByOffset(endOffset), anchorRowIndex, count - 1);

    const startIndex = Math.max(0, anchorRowIndex - overscan);
    const endIndex = Math.min(count - 1, rawEnd + overscan);

    return {
      startIndex,
      endIndex,
      virtualScrollTop,
      anchorRowIndex,
      anchorOffset,
    };
  }

  /**
   * 直接基于无压缩的逻辑 scrollTop 计算 Y 轴可见区间（突破 1000 万像素 DOM 高度上限）。
   * @param virtualScrollTop 逻辑纵向滚动偏移
   * @param viewportHeight 表体可视区高度
   * @param overscan 上下缓冲行数（默认 4）
   */
  computeYRangeDirect(
    virtualScrollTop: number,
    viewportHeight: number,
    overscan = 4,
  ): VisibleYRange {
    const count = this.tree.size;
    if (count === 0) {
      return {
        startIndex: 0,
        endIndex: -1,
        virtualScrollTop: 0,
        anchorRowIndex: 0,
        anchorOffset: 0,
      };
    }

    const totalHeight = this.tree.total();
    const clampedTop = clamp(virtualScrollTop, 0, Math.max(0, totalHeight - viewportHeight));
    const anchorRowIndex = clamp(this.tree.findIndexByOffset(clampedTop), 0, count - 1);
    const anchorTop = this.tree.prefixSum(anchorRowIndex);
    const anchorOffset = clampedTop - anchorTop;

    const endOffset = clampedTop + Math.max(1, viewportHeight);
    const rawEnd = clamp(this.tree.findIndexByOffset(endOffset), anchorRowIndex, count - 1);

    return {
      startIndex: Math.max(0, anchorRowIndex - overscan),
      endIndex: Math.min(count - 1, rawEnd + overscan),
      virtualScrollTop: clampedTop,
      anchorRowIndex,
      anchorOffset,
    };
  }

  /**
   * 回写单行实测高度到 FenwickTree，支持高水位锁定与锚点行上方变化防跳动补偿。
   * @param rowIndex 行下标
   * @param measuredContentHeight 实测内容高度（不含 rowGap）
   * @param anchorRowIndex 当前视口顶部锚点行下标
   * @param highWaterMark 是否启用高水位锁定（默认 true，防止宽表横向滚动时行高回缩抽搐）
   */
  applyMeasuredHeight(
    rowIndex: number,
    measuredContentHeight: number,
    anchorRowIndex: number,
    highWaterMark = true,
  ): MeasuredHeightResult {
    if (!this.isAutoMode || rowIndex < 0 || rowIndex >= this.tree.size) {
      return { delta: 0, scrollDelta: 0, converged: false };
    }

    const safeMeasured = Math.max(MIN_MEASURED_ROW_HEIGHT, Math.round(measuredContentHeight));
    const currentContent = this.getRowHeight(rowIndex);
    const alreadyMeasured = this.tree.isMeasured(rowIndex);

    const nextContent =
      highWaterMark && alreadyMeasured
        ? Math.max(currentContent, safeMeasured)
        : safeMeasured;

    const delta = this.tree.update(rowIndex, nextContent + this.rowGap, true);
    let reconcileScrollDelta = 0;
    let converged = false;

    if (!alreadyMeasured && !this.convergedDefault) {
      this.measuredSum += safeMeasured;
      this.measuredCount += 1;
      const sampleTarget = Math.min(AUTO_CONVERGE_SAMPLE_SIZE, this.tree.size);
      if (this.measuredCount >= sampleTarget) {
        this.convergedDefault = true;
        const avg = Math.max(
          MIN_MEASURED_ROW_HEIGHT,
          Math.round(this.measuredSum / this.measuredCount),
        );
        if (Math.abs(avg - this.defaultRowHeight) >= 2) {
          const beforeAnchorTop = anchorRowIndex > 0 ? this.tree.prefixSum(anchorRowIndex) : 0;
          this.defaultRowHeight = avg;
          this.tree.reconcileUnmeasured(avg + this.rowGap);
          const afterAnchorTop = anchorRowIndex > 0 ? this.tree.prefixSum(anchorRowIndex) : 0;
          reconcileScrollDelta = afterAnchorTop - beforeAnchorTop;
          converged = true;
        }
      }
    }

    const scrollDelta = (rowIndex < anchorRowIndex ? delta : 0) + reconcileScrollDelta;
    return { delta, scrollDelta, converged };
  }

  /**
   * 手动拖拽调整单行高度并标记该行已实测（固定/动态行高模式下均即时生效）。
   * @param rowIndex 行下标
   * @param heightPx 新内容高度像素（不含 rowGap）
   */
  setManualRowHeight(rowIndex: number, heightPx: number): number {
    if (rowIndex < 0 || rowIndex >= this.tree.size) return 0;
    const safeHeight = Math.max(MIN_MEASURED_ROW_HEIGHT, Math.round(heightPx));
    return this.tree.update(rowIndex, safeHeight + this.rowGap, true);
  }
}

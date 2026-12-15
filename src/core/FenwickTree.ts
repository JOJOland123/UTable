import { isBoolean } from "./utils";

/**
 * 基于树状数组（Fenwick Tree）的 O(log N) 动态行高前缀和索引。
 * 用于在数万行不固定行高下实现微秒级的行坐标定位与高度更新。
 */
export class FenwickTree {
  private count = 0;
  private heights = new Float64Array(0);
  private tree = new Float64Array(0);
  private measured = new Uint8Array(0);
  private totalHeight = 0;

  /** 获取当前管理的行数 */
  get size(): number {
    return this.count;
  }

  /**
   * 以统一的初始行高 O(N) 线性初始化树状数组。
   * @param count 行总数
   * @param initialHeight 每行初始高度（含 rowGap）
   */
  reset(count: number, initialHeight: number): void {
    const safeCount = Math.max(0, count);
    this.count = safeCount;
    this.heights = new Float64Array(safeCount);
    this.tree = new Float64Array(safeCount + 1);
    this.measured = new Uint8Array(safeCount);

    if (safeCount === 0) {
      this.totalHeight = 0;
      return;
    }

    this.heights.fill(initialHeight);
    for (let i = 1; i <= safeCount; i++) {
      this.tree[i] = (this.tree[i] ?? 0) + initialHeight;
      const parent = i + (i & -i);
      if (parent <= safeCount) {
        this.tree[parent] = (this.tree[parent] ?? 0) + (this.tree[i] ?? 0);
      }
    }
    this.totalHeight = safeCount * initialHeight;
  }

  /**
   * 按指定高度序列 O(N) 线性建树。
   * @param initialHeights 每行高度数组
   * @param markMeasured 是否直接标记为已测量，或按行传入 0/1 实测标记数组
   */
  resetWithHeights(
    initialHeights: ArrayLike<number>,
    markMeasured: boolean | Uint8Array = false,
  ): void {
    const safeCount = Math.max(0, initialHeights.length);
    this.count = safeCount;
    this.heights = new Float64Array(safeCount);
    this.tree = new Float64Array(safeCount + 1);
    this.measured = new Uint8Array(safeCount);
    if (isBoolean(markMeasured)) {
      if (markMeasured) this.measured.fill(1);
    } else {
      const copyLen = Math.min(safeCount, markMeasured.length);
      for (let i = 0; i < copyLen; i++) {
        this.measured[i] = markMeasured[i] ? 1 : 0;
      }
    }

    let sum = 0;
    for (let i = 0; i < safeCount; i++) {
      const h = initialHeights[i] ?? 0;
      this.heights[i] = h;
      sum += h;
      const bitIndex = i + 1;
      this.tree[bitIndex] = (this.tree[bitIndex] ?? 0) + h;
      const parent = bitIndex + (bitIndex & -bitIndex);
      if (parent <= safeCount) {
        this.tree[parent] = (this.tree[parent] ?? 0) + (this.tree[bitIndex] ?? 0);
      }
    }
    this.totalHeight = sum;
  }

  /**
   * O(1) 获取指定行的当前高度。
   * @param index 行索引（从 0 开始）
   */
  get(index: number): number {
    if (index < 0 || index >= this.count) return 0;
    return this.heights[index] ?? 0;
  }

  /**
   * 判断指定行是否已完成实测。
   * @param index 行索引
   */
  isMeasured(index: number): boolean {
    if (index < 0 || index >= this.count) return false;
    return (this.measured[index] ?? 0) === 1;
  }

  /**
   * 清除指定行的实测标记（保留当前占位高度等待下次主动测量更新）。
   * @param index 行索引
   */
  unmarkMeasured(index: number): void {
    if (index < 0 || index >= this.count) return;
    this.measured[index] = 0;
  }

  /**
   * 清除全部行的实测标记（支持传入保留判断跳过手工定高行）。
   * @param keepPredicate 返回 true 时保留该行的已实测标记
   */
  unmarkAllMeasured(keepPredicate?: (index: number) => boolean): void {
    if (!keepPredicate) {
      this.measured.fill(0);
      return;
    }
    for (let i = 0; i < this.count; i++) {
      if (!keepPredicate(i)) {
        this.measured[i] = 0;
      }
    }
  }

  /**
   * O(log N) 更新指定行高度，高度差不足 0.5px 时忽略以防止亚像素震荡。
   * @param index 行索引
   * @param newHeight 新高度
   * @param markMeasured 是否标记该行已实测（默认 true）
   * @returns 实际发生变化的高度增量 delta
   */
  update(index: number, newHeight: number, markMeasured = true): number {
    if (index < 0 || index >= this.count) return 0;
    if (markMeasured) {
      this.measured[index] = 1;
    }
    const oldHeight = this.heights[index] ?? 0;
    const delta = newHeight - oldHeight;
    if (Math.abs(delta) < 0.5) return 0;

    this.heights[index] = newHeight;
    this.totalHeight += delta;

    for (let i = index + 1; i <= this.count; i += i & -i) {
      this.tree[i] = (this.tree[i] ?? 0) + delta;
    }
    return delta;
  }

  /**
   * 批量收敛所有尚未实测行的默认高度（保持已实测行不变）。
   * @param defaultHeight 新的默认高度
   */
  reconcileUnmeasured(defaultHeight: number): void {
    if (this.count === 0) return;
    let changed = false;
    for (let i = 0; i < this.count; i++) {
      if (this.measured[i] === 0 && Math.abs((this.heights[i] ?? 0) - defaultHeight) >= 0.5) {
        this.heights[i] = defaultHeight;
        changed = true;
      }
    }
    if (!changed) return;

    this.tree.fill(0);
    let sum = 0;
    for (let i = 0; i < this.count; i++) {
      const h = this.heights[i] ?? 0;
      sum += h;
      const bitIndex = i + 1;
      this.tree[bitIndex] = (this.tree[bitIndex] ?? 0) + h;
      const parent = bitIndex + (bitIndex & -bitIndex);
      if (parent <= this.count) {
        this.tree[parent] = (this.tree[parent] ?? 0) + (this.tree[bitIndex] ?? 0);
      }
    }
    this.totalHeight = sum;
  }

  /**
   * O(log N) 计算前 count 行的累计总高（即第 count 行的顶部纵坐标）。
   * @param count 行数
   */
  prefixSum(count: number): number {
    if (count <= 0 || this.count === 0) return 0;
    let sum = 0;
    let i = count > this.count ? this.count : count;
    while (i > 0) {
      sum += this.tree[i] ?? 0;
      i -= i & -i;
    }
    return sum;
  }

  /**
   * O(1) 返回所有行累计总高度。
   */
  total(): number {
    return this.totalHeight;
  }

  /**
   * 通过树状数组二进制倍增 O(log N) 查找指定纵向偏移命中的行索引。
   * @param offset 纵向像素偏移量
   */
  findIndexByOffset(offset: number): number {
    if (this.count === 0) return -1;
    if (offset <= 0) return 0;
    if (offset >= this.totalHeight) return this.count - 1;

    let idx = 0;
    let acc = 0;
    let bitMask = 1;
    while (bitMask << 1 <= this.count) {
      bitMask <<= 1;
    }

    while (bitMask > 0) {
      const next = idx + bitMask;
      if (next <= this.count && acc + (this.tree[next] ?? 0) <= offset) {
        idx = next;
        acc += this.tree[next] ?? 0;
      }
      bitMask >>= 1;
    }

    return idx < this.count ? idx : this.count - 1;
  }
}

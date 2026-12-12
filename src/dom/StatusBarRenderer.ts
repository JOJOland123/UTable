import type { StatusBarSummary } from "../core";

const numFmt = new Intl.NumberFormat("zh-CN", {
  minimumFractionDigits: 0,
  maximumFractionDigits: 2,
});

function createStatItem(labelText: string): {
  root: HTMLSpanElement;
  valueNode: Text;
} {
  const root = document.createElement("span");
  root.className = "ut-status-item";
  const label = document.createElement("span");
  label.className = "ut-status-label";
  label.textContent = labelText;
  const val = document.createElement("strong");
  val.className = "ut-status-val";
  const valueNode = document.createTextNode("0");
  val.appendChild(valueNode);
  root.append(label, val);
  return { root, valueNode };
}

/**
 * 底部聚合状态栏渲染器（未开启时零 DOM 创建，开启后使用稳态 TextNode 原地刷新统计值）。
 */
export class StatusBarRenderer {
  private readonly rootEl: HTMLElement;
  private barEl: HTMLDivElement | null = null;
  private enabled = false;
  private barHeight = 32;

  private totalNode: Text | null = null;
  private selectedNode: Text | null = null;
  private rangeItem: HTMLSpanElement | null = null;
  private rangeNode: Text | null = null;
  private countItem: HTMLSpanElement | null = null;
  private countNode: Text | null = null;
  private sumItem: HTMLSpanElement | null = null;
  private sumNode: Text | null = null;
  private avgItem: HTMLSpanElement | null = null;
  private avgNode: Text | null = null;
  private minItem: HTMLSpanElement | null = null;
  private minNode: Text | null = null;
  private maxItem: HTMLSpanElement | null = null;
  private maxNode: Text | null = null;
  private rightHintEl: HTMLSpanElement | null = null;
  private lastSummaryKey = "";

  constructor(rootEl: HTMLElement) {
    this.rootEl = rootEl;
  }

  private ensureMounted(): void {
    if (this.barEl) return;
    const bar = document.createElement("div");
    bar.className = "ut-status-bar";
    bar.style.height = `${this.barHeight}px`;

    const leftGroup = document.createElement("div");
    leftGroup.className = "ut-status-left";
    const total = createStatItem("总行");
    const selected = createStatItem("已选");
    this.totalNode = total.valueNode;
    this.selectedNode = selected.valueNode;
    leftGroup.append(total.root, selected.root);

    const rightGroup = document.createElement("div");
    rightGroup.className = "ut-status-right";

    const range = createStatItem("选区");
    const count = createStatItem("计数");
    const sum = createStatItem("求和");
    const avg = createStatItem("均值");
    const min = createStatItem("最小");
    const max = createStatItem("最大");

    this.rangeItem = range.root;
    this.rangeNode = range.valueNode;
    this.countItem = count.root;
    this.countNode = count.valueNode;
    this.sumItem = sum.root;
    this.sumNode = sum.valueNode;
    this.avgItem = avg.root;
    this.avgNode = avg.valueNode;
    this.minItem = min.root;
    this.minNode = min.valueNode;
    this.maxItem = max.root;
    this.maxNode = max.valueNode;

    const hint = document.createElement("span");
    hint.className = "ut-status-hint";
    hint.textContent = "拖拽框选可实时聚合";
    this.rightHintEl = hint;

    rightGroup.append(
      range.root,
      count.root,
      sum.root,
      avg.root,
      min.root,
      max.root,
      hint,
    );
    bar.append(leftGroup, rightGroup);
    this.rootEl.appendChild(bar);
    this.barEl = bar;
  }

  /** 配置是否启用及高度 */
  configure(enabled: boolean, height = 32): void {
    this.enabled = enabled;
    this.barHeight = Math.max(24, Math.round(height));
    if (!enabled) {
      if (this.barEl) this.barEl.style.display = "none";
      return;
    }
    this.ensureMounted();
    if (this.barEl) {
      this.barEl.style.display = "";
      this.barEl.style.height = `${this.barHeight}px`;
    }
  }

  /** 当前占用高度（px，未启用返回 0） */
  getHeight(): number {
    return this.enabled ? this.barHeight : 0;
  }

  /** 原地更新状态栏统计数字 */
  render(summary: StatusBarSummary): void {
    if (!this.enabled || !this.barEl) return;
    const key = `${summary.totalRows}|${summary.selectedRows}|${summary.rangeCellCount}|${summary.numericCount}|${summary.sum}|${summary.avg}|${summary.min}|${summary.max}|${summary.sampled}`;
    if (this.lastSummaryKey === key) return;
    this.lastSummaryKey = key;

    if (this.totalNode) this.totalNode.nodeValue = summary.totalRows.toLocaleString();
    if (this.selectedNode) this.selectedNode.nodeValue = summary.selectedRows.toLocaleString();

    const hasRange = summary.rangeCellCount > 0;
    const hasNum = summary.numericCount > 0;
    if (this.rangeItem) this.rangeItem.style.display = hasRange ? "" : "none";
    if (this.rangeNode && hasRange) {
      this.rangeNode.nodeValue = summary.sampled
        ? `${summary.rangeCellCount.toLocaleString()} (采样)`
        : `${summary.rangeCellCount.toLocaleString()} 格`;
    }

    if (this.countItem) this.countItem.style.display = hasNum ? "" : "none";
    if (this.sumItem) this.sumItem.style.display = hasNum ? "" : "none";
    if (this.avgItem) this.avgItem.style.display = hasNum ? "" : "none";
    if (this.minItem) this.minItem.style.display = hasNum ? "" : "none";
    if (this.maxItem) this.maxItem.style.display = hasNum ? "" : "none";
    if (this.rightHintEl) this.rightHintEl.style.display = hasRange ? "none" : "";

    if (hasNum) {
      if (this.countNode) this.countNode.nodeValue = summary.numericCount.toLocaleString();
      if (this.sumNode && summary.sum !== null) this.sumNode.nodeValue = numFmt.format(summary.sum);
      if (this.avgNode && summary.avg !== null) this.avgNode.nodeValue = numFmt.format(summary.avg);
      if (this.minNode && summary.min !== null) this.minNode.nodeValue = numFmt.format(summary.min);
      if (this.maxNode && summary.max !== null) this.maxNode.nodeValue = numFmt.format(summary.max);
    }
  }

  /** 销毁状态栏 DOM */
  destroy(): void {
    this.barEl?.remove();
    this.barEl = null;
    this.totalNode = null;
    this.selectedNode = null;
    this.rangeItem = null;
    this.rangeNode = null;
    this.countItem = null;
    this.countNode = null;
    this.sumItem = null;
    this.sumNode = null;
    this.avgItem = null;
    this.avgNode = null;
    this.minItem = null;
    this.minNode = null;
    this.maxItem = null;
    this.maxNode = null;
    this.rightHintEl = null;
  }
}

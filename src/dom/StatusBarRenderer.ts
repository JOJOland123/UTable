import { DEFAULT_LOCALE, type GridLocale, type StatusBarSummary } from "../core";

const numFmt = new Intl.NumberFormat("zh-CN", {
  minimumFractionDigits: 0,
  maximumFractionDigits: 2,
});

function createStatItem(labelText: string): {
  root: HTMLSpanElement;
  labelEl: HTMLSpanElement;
  valueNode: Text;
} {
  const root = document.createElement("span");
  root.className = "ut-status-item";
  const labelEl = document.createElement("span");
  labelEl.className = "ut-status-label";
  labelEl.textContent = labelText;
  const val = document.createElement("strong");
  val.className = "ut-status-val";
  const valueNode = document.createTextNode("0");
  val.appendChild(valueNode);
  root.append(labelEl, val);
  return { root, labelEl, valueNode };
}

/**
 * 底部聚合状态栏渲染器（未开启时零 DOM 创建，开启后使用稳态 TextNode 原地刷新统计值）。
 */
export class StatusBarRenderer {
  private readonly rootEl: HTMLElement;
  private readonly getLocale: () => GridLocale;
  private barEl: HTMLDivElement | null = null;
  private enabled = false;
  private barHeight = 32;
  private lastStickyOffset = 0;

  private totalLabel: HTMLSpanElement | null = null;
  private totalNode: Text | null = null;
  private selectedLabel: HTMLSpanElement | null = null;
  private selectedNode: Text | null = null;
  private rangeItem: HTMLSpanElement | null = null;
  private rangeLabel: HTMLSpanElement | null = null;
  private rangeNode: Text | null = null;
  private countItem: HTMLSpanElement | null = null;
  private countLabel: HTMLSpanElement | null = null;
  private countNode: Text | null = null;
  private sumItem: HTMLSpanElement | null = null;
  private sumLabel: HTMLSpanElement | null = null;
  private sumNode: Text | null = null;
  private avgItem: HTMLSpanElement | null = null;
  private avgLabel: HTMLSpanElement | null = null;
  private avgNode: Text | null = null;
  private minItem: HTMLSpanElement | null = null;
  private minLabel: HTMLSpanElement | null = null;
  private minNode: Text | null = null;
  private maxItem: HTMLSpanElement | null = null;
  private maxLabel: HTMLSpanElement | null = null;
  private maxNode: Text | null = null;
  private rightHintEl: HTMLSpanElement | null = null;
  private lastSummaryKey = "";

  constructor(rootEl: HTMLElement, getLocale?: () => GridLocale) {
    this.rootEl = rootEl;
    this.getLocale = getLocale ?? (() => DEFAULT_LOCALE);
  }

  private ensureMounted(): void {
    if (this.barEl) return;
    const loc = this.getLocale();
    const bar = document.createElement("div");
    bar.className = "ut-status-bar";
    bar.style.height = `${this.barHeight}px`;

    const leftGroup = document.createElement("div");
    leftGroup.className = "ut-status-left";
    const total = createStatItem(loc.statusTotal);
    const selected = createStatItem(loc.statusSelected);
    this.totalLabel = total.labelEl;
    this.totalNode = total.valueNode;
    this.selectedLabel = selected.labelEl;
    this.selectedNode = selected.valueNode;
    leftGroup.append(total.root, selected.root);

    const rightGroup = document.createElement("div");
    rightGroup.className = "ut-status-right";

    const range = createStatItem(loc.statusRange);
    const count = createStatItem(loc.statusCount);
    const sum = createStatItem(loc.statusSum);
    const avg = createStatItem(loc.statusAvg);
    const min = createStatItem(loc.statusMin);
    const max = createStatItem(loc.statusMax);

    this.rangeItem = range.root;
    this.rangeLabel = range.labelEl;
    this.rangeNode = range.valueNode;
    this.countItem = count.root;
    this.countLabel = count.labelEl;
    this.countNode = count.valueNode;
    this.sumItem = sum.root;
    this.sumLabel = sum.labelEl;
    this.sumNode = sum.valueNode;
    this.avgItem = avg.root;
    this.avgLabel = avg.labelEl;
    this.avgNode = avg.valueNode;
    this.minItem = min.root;
    this.minLabel = min.labelEl;
    this.minNode = min.valueNode;
    this.maxItem = max.root;
    this.maxLabel = max.labelEl;
    this.maxNode = max.valueNode;

    const hint = document.createElement("span");
    hint.className = "ut-status-hint";
    hint.textContent = loc.statusHint;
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

  /** 动态刷新国际化标签文案 */
  applyLocale(): void {
    if (!this.barEl) return;
    const loc = this.getLocale();
    if (this.totalLabel) this.totalLabel.textContent = loc.statusTotal;
    if (this.selectedLabel) this.selectedLabel.textContent = loc.statusSelected;
    if (this.rangeLabel) this.rangeLabel.textContent = loc.statusRange;
    if (this.countLabel) this.countLabel.textContent = loc.statusCount;
    if (this.sumLabel) this.sumLabel.textContent = loc.statusSum;
    if (this.avgLabel) this.avgLabel.textContent = loc.statusAvg;
    if (this.minLabel) this.minLabel.textContent = loc.statusMin;
    if (this.maxLabel) this.maxLabel.textContent = loc.statusMax;
    if (this.rightHintEl) this.rightHintEl.textContent = loc.statusHint;
  }

  /** 配置是否启用及高度 */
  configure(enabled: boolean, height = 32): void {
    this.enabled = enabled;
    this.barHeight = Math.max(24, Math.round(height));
    if (!enabled) {
      this.setStickyOffset(0);
      if (this.barEl) this.barEl.style.display = "none";
      return;
    }
    this.ensureMounted();
    if (this.barEl) {
      this.barEl.style.display = "";
      this.barEl.style.height = `${this.barHeight}px`;
    }
  }

  /** 由分页条吸底偏移驱动同步上浮，避免与吸底分页条重叠 */
  setStickyOffset(insetPx: number): void {
    const next = this.enabled && insetPx > 0 ? Math.round(insetPx) : 0;
    if (next === this.lastStickyOffset) return;
    this.lastStickyOffset = next;
    if (!this.barEl) return;
    this.barEl.style.transform = next > 0 ? `translate3d(0, -${next}px, 0)` : "";
    this.barEl.classList.toggle("is-sticky", next > 0);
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
        ? `${summary.rangeCellCount.toLocaleString()}*`
        : `${summary.rangeCellCount.toLocaleString()}`;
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
    this.lastStickyOffset = 0;
    this.barEl?.remove();
    this.barEl = null;
    this.totalLabel = null;
    this.totalNode = null;
    this.selectedLabel = null;
    this.selectedNode = null;
    this.rangeItem = null;
    this.rangeLabel = null;
    this.rangeNode = null;
    this.countItem = null;
    this.countLabel = null;
    this.countNode = null;
    this.sumItem = null;
    this.sumLabel = null;
    this.sumNode = null;
    this.avgItem = null;
    this.avgLabel = null;
    this.avgNode = null;
    this.minItem = null;
    this.minLabel = null;
    this.minNode = null;
    this.maxItem = null;
    this.maxLabel = null;
    this.maxNode = null;
    this.rightHintEl = null;
  }
}

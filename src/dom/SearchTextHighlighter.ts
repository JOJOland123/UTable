import type { SearchHighlightMode } from "../core";

interface HighlightLike {
  readonly size: number;
}

interface HighlightConstructor {
  new (...ranges: AbstractRange[]): HighlightLike;
}

interface HighlightRegistryLike {
  set(name: string, highlight: HighlightLike): void;
  delete(name: string): boolean;
}

interface InstanceHighlightBucket {
  matchRanges: Range[];
  activeRanges: Range[];
}

const MATCH_HIGHLIGHT_NAME = "ut-search-match";
const ACTIVE_HIGHLIGHT_NAME = "ut-search-active";
const MAX_HIGHLIGHT_RANGES = 2000;

/** 多表格实例共享注册表，避免实例间清理/更新相互覆盖全局 CSS.highlights */
const activeBuckets = new Map<SearchTextHighlighter, InstanceHighlightBucket>();

function getCssHighlightRuntime(): {
  registry: HighlightRegistryLike;
  HighlightCtor: HighlightConstructor;
} | null {
  if (typeof CSS === "undefined" || !("highlights" in CSS)) return null;
  const registry = (CSS as unknown as { highlights?: HighlightRegistryLike }).highlights;
  const HighlightCtor = (globalThis as unknown as { Highlight?: HighlightConstructor }).Highlight;
  if (!registry || typeof HighlightCtor !== "function") return null;
  return { registry, HighlightCtor };
}

/** 检测当前运行时是否支持原生 CSS Custom Highlight API */
export function supportsCssCustomHighlight(): boolean {
  return getCssHighlightRuntime() !== null;
}

/** 合并当前页面所有存活表格实例的文本高亮 Range 并同步到全局 CSS.highlights */
function flushGlobalHighlights(): void {
  const runtime = getCssHighlightRuntime();
  if (!runtime) return;
  const allMatch: Range[] = [];
  const allActive: Range[] = [];
  for (const bucket of activeBuckets.values()) {
    for (let i = 0; i < bucket.matchRanges.length; i++) {
      allMatch.push(bucket.matchRanges[i]!);
    }
    for (let i = 0; i < bucket.activeRanges.length; i++) {
      allActive.push(bucket.activeRanges[i]!);
    }
  }
  if (allMatch.length > 0) {
    runtime.registry.set(MATCH_HIGHLIGHT_NAME, new runtime.HighlightCtor(...allMatch));
  } else {
    runtime.registry.delete(MATCH_HIGHLIGHT_NAME);
  }
  if (allActive.length > 0) {
    runtime.registry.set(ACTIVE_HIGHLIGHT_NAME, new runtime.HighlightCtor(...allActive));
  } else {
    runtime.registry.delete(ACTIVE_HIGHLIGHT_NAME);
  }
}

/**
 * 基于浏览器原生 CSS Custom Highlight API 的关键词文本高亮控制器：
 * - 不插入任何 `<mark>` DOM 节点，零破坏 Vue 插槽 VNode 与行复用；
 * - 仅扫描当前视口内已挂载的 `.ut-cell.is-search-match` 节点，滚动热路径无搜索时零开销；
 * - 支持多表格实例共存互不踩踏；不支持 `CSS.highlights` 的旧环境自动回退单元格高亮。
 */
export class SearchTextHighlighter {
  private readonly rootEl: HTMLElement;
  private readonly textEnabled: boolean;
  private rafId: number | null = null;
  private destroyed = false;

  constructor(rootEl: HTMLElement, mode: SearchHighlightMode) {
    this.rootEl = rootEl;
    this.textEnabled = mode === "text" || mode === "both";
    if (mode === "text" && supportsCssCustomHighlight()) {
      rootEl.dataset.searchHighlight = "text";
    } else {
      rootEl.removeAttribute("data-search-highlight");
    }
  }

  /**
   * 立即扫描当前视口内已命中的单元格文本并更新关键词高亮 Range
   * @param query 当前查找关键词
   * @param caseSensitive 是否区分大小写
   */
  sync(query: string, caseSensitive: boolean): void {
    this.cancelScheduled();
    if (this.destroyed || !this.textEnabled) return;
    const runtime = getCssHighlightRuntime();
    if (!runtime) return;

    const trimmed = query.trim();
    if (!trimmed) {
      this.clear();
      return;
    }

    const needle = caseSensitive ? trimmed : trimmed.toLowerCase();
    const needleLen = needle.length;
    let fallbackRegex: RegExp | null = null;
    const matchRanges: Range[] = [];
    const activeRanges: Range[] = [];
    let totalRanges = 0;

    const cells = this.rootEl.querySelectorAll<HTMLElement>(".ut-cell.is-search-match");
    for (let i = 0; i < cells.length && totalRanges < MAX_HIGHLIGHT_RANGES; i++) {
      const cellEl = cells[i]!;
      // 跳过 RowPool 闲置行池、隐藏列槽位及合并遮盖格，避免滚离命中区仍残留 Range
      if (cellEl.style.display === "none" || cellEl.style.visibility === "hidden") continue;
      const rowEl = cellEl.parentElement;
      if (rowEl && rowEl.style.display === "none") continue;
      const targetList = cellEl.classList.contains("is-search-active") ? activeRanges : matchRanges;
      const walker = document.createTreeWalker(cellEl, NodeFilter.SHOW_TEXT);
      let node = walker.nextNode();
      while (node && totalRanges < MAX_HIGHLIGHT_RANGES) {
        const raw = node.nodeValue;
        if (raw && raw.length > 0) {
          const hay = caseSensitive ? raw : raw.toLowerCase();
          if (caseSensitive || hay.length === raw.length) {
            if (raw.length >= needleLen) {
              let start = hay.indexOf(needle);
              while (start !== -1 && totalRanges < MAX_HIGHLIGHT_RANGES) {
                const range = document.createRange();
                range.setStart(node, start);
                range.setEnd(node, start + needleLen);
                targetList.push(range);
                totalRanges += 1;
                start = hay.indexOf(needle, start + needleLen);
              }
            }
          } else {
            // Unicode 大小写展开导致 UTF-16 长度变化（如 İ -> i\u0307）时，回退正则直接在 raw 上定位避免 IndexSizeError
            if (!fallbackRegex) {
              const escaped = trimmed.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
              fallbackRegex = new RegExp(escaped, "gi");
            }
            fallbackRegex.lastIndex = 0;
            let m = fallbackRegex.exec(raw);
            while (m && m[0].length > 0 && totalRanges < MAX_HIGHLIGHT_RANGES) {
              const range = document.createRange();
              range.setStart(node, m.index);
              range.setEnd(node, m.index + m[0].length);
              targetList.push(range);
              totalRanges += 1;
              m = fallbackRegex.exec(raw);
            }
          }
        }
        node = walker.nextNode();
      }
    }

    if (matchRanges.length > 0 || activeRanges.length > 0) {
      activeBuckets.set(this, { matchRanges, activeRanges });
    } else {
      activeBuckets.delete(this);
    }
    flushGlobalHighlights();
  }

  /**
   * 合并同一帧内多次渲染/滚动触发，延迟至下一动画帧刷新关键词高亮（同时覆盖 Vue Teleport 插槽异步挂载）
   * @param getSnapshot 读取最新搜索关键词与大小写状态的回调
   */
  scheduleSync(getSnapshot: () => { query: string; caseSensitive: boolean }): void {
    if (this.destroyed || !this.textEnabled || this.rafId !== null) return;
    if (!supportsCssCustomHighlight()) return;
    this.rafId = window.requestAnimationFrame(() => {
      this.rafId = null;
      if (this.destroyed) return;
      const snap = getSnapshot();
      this.sync(snap.query, snap.caseSensitive);
    });
  }

  /** 清空本表格实例注册的全部关键词高亮 Range */
  clear(): void {
    this.cancelScheduled();
    if (activeBuckets.delete(this)) {
      flushGlobalHighlights();
    }
  }

  /** 销毁高亮控制器并还原根节点属性 */
  destroy(): void {
    if (this.destroyed) return;
    this.destroyed = true;
    this.clear();
    this.rootEl.removeAttribute("data-search-highlight");
  }

  private cancelScheduled(): void {
    if (this.rafId !== null) {
      window.cancelAnimationFrame(this.rafId);
      this.rafId = null;
    }
  }
}

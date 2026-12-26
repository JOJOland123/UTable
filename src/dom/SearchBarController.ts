import {
  DEFAULT_LOCALE,
  isObject,
  type GridLocale,
  type SearchConfig,
  type SearchResult,
} from "../core";

export interface SearchBarControllerOptions {
  rootEl: HTMLElement;
  getConfig: () => boolean | SearchConfig | undefined;
  getLocale?: () => GridLocale;
  getRowCount?: () => number;
  onSearch: (query: string, caseSensitive: boolean) => SearchResult | void;
  onNext: () => SearchResult;
  onPrev: () => SearchResult;
  onReplaceActive: (replacement: string) => void;
  onReplaceAll: (replacement: string) => void;
  onClose: () => void;
}

/**
 * 表内悬浮 Ctrl+F 查找与批量替换面板控制器（未触发打开前零 DOM 创建）。
 */
export class SearchBarController {
  private readonly opts: SearchBarControllerOptions;
  private barEl: HTMLDivElement | null = null;
  private queryInput: HTMLInputElement | null = null;
  private replaceInput: HTMLInputElement | null = null;
  private replaceRowEl: HTMLDivElement | null = null;
  private replaceToggleBtn: HTMLButtonElement | null = null;
  private replaceOneBtn: HTMLButtonElement | null = null;
  private replaceAllBtn: HTMLButtonElement | null = null;
  private caseBtn: HTMLButtonElement | null = null;
  private counterEl: HTMLSpanElement | null = null;
  private caseSensitive = false;
  private showReplace = false;
  private openState = false;
  private isComposing = false;
  private skipNextInputAfterComposition = false;
  private stickyTop = 0;
  private debounceTimer: number | null = null;
  private destroyed = false;

  constructor(options: SearchBarControllerOptions) {
    this.opts = options;
  }

  private clearDebounceTimer(): void {
    if (this.debounceTimer !== null) {
      window.clearTimeout(this.debounceTimer);
      this.debounceTimer = null;
    }
  }

  private scheduleSearchInput(query: string): void {
    const count = this.opts.getRowCount?.() ?? 0;
    if (count > 2000) {
      this.clearDebounceTimer();
      this.debounceTimer = window.setTimeout(() => {
        this.debounceTimer = null;
        if (this.destroyed || !this.openState) return;
        this.triggerSearchNow(query);
      }, 120);
      return;
    }
    this.triggerSearchNow(query);
  }

  private triggerSearchNow(query: string): void {
    this.clearDebounceTimer();
    const res = this.opts.onSearch(query, this.caseSensitive);
    if (res) {
      this.syncResult(res);
    }
  }

  private getAllowReplace(): boolean {
    const raw = this.opts.getConfig();
    if (isObject(raw)) return raw.allowReplace !== false;
    return true;
  }

  private ensureMounted(): void {
    if (this.barEl) return;

    const bar = document.createElement("div");
    bar.className = "ut-search-bar";
    bar.dataset.gridInteractive = "1";
    bar.hidden = true;

    const findRow = document.createElement("div");
    findRow.className = "ut-search-row";

    const replaceToggle = document.createElement("button");
    replaceToggle.type = "button";
    replaceToggle.className = "ut-search-icon-btn";
    replaceToggle.title = "展开/收起替换";
    replaceToggle.textContent = "▸";
    replaceToggle.addEventListener("click", (e) => {
      e.stopPropagation();
      this.showReplace = !this.showReplace;
      this.syncReplaceVisibility();
    });

    const loc = this.opts.getLocale ? this.opts.getLocale() : DEFAULT_LOCALE;
    const input = document.createElement("input");
    input.type = "text";
    input.className = "ut-search-input";
    input.placeholder = loc.searchPlaceholder;
    input.setAttribute("aria-label", "表内查找关键词");
    input.addEventListener("compositionstart", () => {
      this.isComposing = true;
      this.skipNextInputAfterComposition = false;
      this.clearDebounceTimer();
    });
    input.addEventListener("compositionend", () => {
      this.isComposing = false;
      this.skipNextInputAfterComposition = true;
      queueMicrotask(() => {
        this.skipNextInputAfterComposition = false;
      });
      if (this.destroyed || !this.openState) return;
      this.scheduleSearchInput(input.value);
    });
    input.addEventListener("input", (e) => {
      if (this.isComposing || (e as InputEvent).isComposing) return;
      if (this.skipNextInputAfterComposition) {
        this.skipNextInputAfterComposition = false;
        return;
      }
      this.scheduleSearchInput(input.value);
    });
    input.addEventListener("keydown", (e) => {
      if (this.isComposing || e.isComposing) {
        if (e.key === "Escape") e.stopPropagation();
        return;
      }
      if (e.key === "Enter") {
        e.preventDefault();
        const res = e.shiftKey ? this.opts.onPrev() : this.opts.onNext();
        this.syncResult(res);
      } else if (e.key === "Escape") {
        e.preventDefault();
        this.close();
      }
    });

    const caseBtn = document.createElement("button");
    caseBtn.type = "button";
    caseBtn.className = "ut-search-icon-btn";
    caseBtn.title = "区分大小写";
    caseBtn.textContent = "Aa";
    caseBtn.addEventListener("click", (e) => {
      e.stopPropagation();
      this.caseSensitive = !this.caseSensitive;
      caseBtn.classList.toggle("is-active", this.caseSensitive);
      this.triggerSearchNow(input.value);
    });

    const counter = document.createElement("span");
    counter.className = "ut-search-count";
    counter.textContent = "0 / 0";

    const prevBtn = document.createElement("button");
    prevBtn.type = "button";
    prevBtn.className = "ut-search-icon-btn";
    prevBtn.title = "上一个 (Shift+Enter)";
    prevBtn.textContent = "↑";
    prevBtn.addEventListener("click", (e) => {
      e.stopPropagation();
      this.syncResult(this.opts.onPrev());
    });

    const nextBtn = document.createElement("button");
    nextBtn.type = "button";
    nextBtn.className = "ut-search-icon-btn";
    nextBtn.title = "下一个 (Enter)";
    nextBtn.textContent = "↓";
    nextBtn.addEventListener("click", (e) => {
      e.stopPropagation();
      this.syncResult(this.opts.onNext());
    });

    const closeBtn = document.createElement("button");
    closeBtn.type = "button";
    closeBtn.className = "ut-search-icon-btn";
    closeBtn.title = "关闭查找 (ESC)";
    closeBtn.textContent = "×";
    closeBtn.addEventListener("click", (e) => {
      e.stopPropagation();
      this.close();
    });

    findRow.append(replaceToggle, input, caseBtn, counter, prevBtn, nextBtn, closeBtn);

    const replaceRow = document.createElement("div");
    replaceRow.className = "ut-search-row ut-search-replace-row";
    replaceRow.hidden = true;

    const repInput = document.createElement("input");
    repInput.type = "text";
    repInput.className = "ut-search-input";
    repInput.placeholder = loc.replacePlaceholder;
    repInput.setAttribute("aria-label", loc.replacePlaceholder);
    repInput.addEventListener("keydown", (e) => {
      if (e.isComposing) {
        if (e.key === "Escape") e.stopPropagation();
        return;
      }
      if (e.key === "Escape") {
        e.preventDefault();
        this.close();
      }
    });

    const repOneBtn = document.createElement("button");
    repOneBtn.type = "button";
    repOneBtn.className = "ut-search-action-btn";
    repOneBtn.textContent = loc.replace;
    repOneBtn.addEventListener("click", (e) => {
      e.stopPropagation();
      this.opts.onReplaceActive(repInput.value);
    });

    const repAllBtn = document.createElement("button");
    repAllBtn.type = "button";
    repAllBtn.className = "ut-search-action-btn";
    repAllBtn.textContent = loc.replaceAll;
    repAllBtn.addEventListener("click", (e) => {
      e.stopPropagation();
      this.opts.onReplaceAll(repInput.value);
    });

    replaceRow.append(repInput, repOneBtn, repAllBtn);
    bar.append(findRow, replaceRow);
    this.opts.rootEl.appendChild(bar);

    this.barEl = bar;
    this.queryInput = input;
    this.replaceInput = repInput;
    this.replaceRowEl = replaceRow;
    this.replaceToggleBtn = replaceToggle;
    this.replaceOneBtn = repOneBtn;
    this.replaceAllBtn = repAllBtn;
    this.caseBtn = caseBtn;
    this.counterEl = counter;
    this.syncReplaceVisibility();
    this.applyStickyTop();
  }

  private applyStickyTop(): void {
    if (!this.barEl) return;
    this.barEl.style.transform =
      this.stickyTop > 0 ? `translate3d(0, ${this.stickyTop}px, 0)` : "";
  }

  /**
   * 同步粘性表头垂直吸顶偏移，使查找浮条随表头同步停靠在视口右上角
   * @param top 相对于表格根容器顶部的吸顶偏移量（px）
   */
  setStickyTop(top: number): void {
    const next = top > 0 ? top : 0;
    if (next === this.stickyTop) return;
    this.stickyTop = next;
    this.applyStickyTop();
  }

  private syncReplaceVisibility(): void {
    const allow = this.getAllowReplace();
    if (this.replaceToggleBtn) {
      this.replaceToggleBtn.style.display = allow ? "" : "none";
      this.replaceToggleBtn.textContent = this.showReplace ? "▾" : "▸";
    }
    if (this.replaceRowEl) {
      this.replaceRowEl.hidden = !allow || !this.showReplace;
    }
  }

  /** 动态刷新语言包 */
  applyLocale(): void {
    if (!this.barEl) return;
    const loc = this.opts.getLocale ? this.opts.getLocale() : DEFAULT_LOCALE;
    if (this.queryInput) this.queryInput.placeholder = loc.searchPlaceholder;
    if (this.replaceInput) this.replaceInput.placeholder = loc.replacePlaceholder;
    if (this.replaceOneBtn) this.replaceOneBtn.textContent = loc.replace;
    if (this.replaceAllBtn) this.replaceAllBtn.textContent = loc.replaceAll;
  }

  /** 打开或聚焦查找浮条 */
  open(initialQuery?: string): void {
    if (this.destroyed) return;
    this.ensureMounted();
    if (!this.barEl || !this.queryInput) return;
    this.openState = true;
    this.isComposing = false;
    this.skipNextInputAfterComposition = false;
    this.barEl.hidden = false;
    this.syncReplaceVisibility();

    if (initialQuery !== undefined) {
      this.queryInput.value = initialQuery;
      this.triggerSearchNow(initialQuery);
    } else if (this.queryInput.value.trim()) {
      this.triggerSearchNow(this.queryInput.value);
    }
    this.queryInput.focus({ preventScroll: true });
    this.queryInput.select();
  }

  /** 关闭查找浮条 */
  close(): void {
    this.clearDebounceTimer();
    this.isComposing = false;
    this.skipNextInputAfterComposition = false;
    if (!this.openState) return;
    this.openState = false;
    if (this.barEl) this.barEl.hidden = true;
    this.opts.onClose();
    this.opts.rootEl.focus({ preventScroll: true });
  }

  /** 当前面板是否处于打开态 */
  isOpen(): boolean {
    return this.openState;
  }

  /** 获取当前输入框中的查找关键词 */
  getQuery(): string {
    return this.queryInput?.value ?? "";
  }

  /** 获取当前是否开启区分大小写 */
  isCaseSensitive(): boolean {
    return this.caseSensitive;
  }

  /**
   * 同步最新命中计数到面板
   * @param result 搜索结果快照
   * @param options 可选控制项（preserveInput 为 true 时保留输入框当前词不覆写）
   */
  syncResult(result: SearchResult, options?: { preserveInput?: boolean }): void {
    if (!this.counterEl) return;
    if (result.total === 0) {
      this.counterEl.textContent = "0 / 0";
    } else {
      const suffix = result.truncated ? "+" : "";
      this.counterEl.textContent = `${result.activeIndex + 1} / ${result.total}${suffix}`;
    }
    if (
      !options?.preserveInput &&
      this.queryInput &&
      this.queryInput.value !== result.query &&
      document.activeElement !== this.queryInput
    ) {
      this.queryInput.value = result.query;
    }
    if (this.caseBtn) {
      this.caseBtn.classList.toggle("is-active", result.caseSensitive);
    }
  }

  /** 销毁查找面板 */
  destroy(): void {
    if (this.destroyed) return;
    this.destroyed = true;
    this.clearDebounceTimer();
    this.openState = false;
    this.isComposing = false;
    this.skipNextInputAfterComposition = false;
    this.stickyTop = 0;
    this.barEl?.remove();
    this.barEl = null;
    this.queryInput = null;
    this.replaceInput = null;
    this.replaceRowEl = null;
    this.replaceToggleBtn = null;
    this.replaceOneBtn = null;
    this.replaceAllBtn = null;
    this.caseBtn = null;
    this.counterEl = null;
  }
}

import {
  getValueByPath,
  isObject,
  isString,
  type CellTooltipConfig,
  type CellTooltipRenderParams,
  type CustomMountAdapter,
  type GridInstance,
  type GridTheme,
  type OverflowMode,
  type LayoutColumn,
  type RowKey,
} from "../core";
import {
  extractCellReadableText,
  getCellOverflowMode,
  getHeaderOverflowMode,
} from "./gridHelpers";
import { attachPopupLayer, type PopupLayerOptions } from "./popupLayer";

export interface CellTooltipControllerOptions<Row> {
  rootEl: HTMLElement;
  getTheme: () => GridTheme;
  getConfig: () => boolean | CellTooltipConfig<Row> | undefined;
  getGlobalShowOverflow: () => OverflowMode | undefined;
  getGlobalShowHeaderOverflow: () => OverflowMode | undefined;
  getPopupLayerOptions: () => PopupLayerOptions;
  getColumn: (colId: string) => LayoutColumn<Row> | undefined;
  getRowContext: (
    anchor: HTMLElement,
  ) => { row: Row; rowKey: RowKey; rowIndex: number } | null;
  getGrid: () => GridInstance<Row>;
}

interface TooltipSettings<Row> {
  enabled: boolean;
  enterable: boolean;
  showDelay: number;
  hideDelay: number;
  maxWidth: number;
  globalFormatter?: (params: CellTooltipRenderParams<Row>) => string | null | undefined;
  globalRenderer?: CustomMountAdapter<CellTooltipRenderParams<Row>>;
}

type MatchedTooltipTarget<Row> =
  | {
      mode: "text";
      anchor: HTMLElement;
      text: string;
    }
  | {
      mode: "custom";
      anchor: HTMLElement;
      renderer: CustomMountAdapter<CellTooltipRenderParams<Row>>;
      params: CellTooltipRenderParams<Row>;
    };

const SKIP_OVERFLOW_TAGS = new Set(["INPUT", "TEXTAREA", "SELECT", "BUTTON", "SVG"]);
const INTERACTIVE_POINTER_SELECTOR =
  'input, textarea, select, button, a, label, [role="button"], [role="combobox"], [role="option"], [role="menuitem"], [contenteditable="true"], [data-ut-filter], [data-ut-sort], [data-ut-resizer], .ut-selector-hit, .ut-drag-handle, .ut-expand-btn, .ut-tree-toggle';
const EDIT_FOCUS_SELECTOR = 'input, textarea, select, [role="combobox"]';

/**
 * 全局单例溢出文本与自定义内容 Tooltip 控制器：
 * - 事件委托监听 `.ut-root`，支持普通行、合并行与置顶/置底固定行；
 * - 默认 `enterable: true`（可移入复制或点击内部交互），搭配 `hideDelay` 与透明悬停桥防闪烁；
 * - 支持四级优先级：`slots.tooltip` / `tooltipRenderer` > `tooltipFormatter` > `data-ut-tooltip` > 默认截断文本；
 * - 自动适配高 `z-index` 弹框、全屏节点与原生 `<dialog>` Top Layer，彻底避免遮挡。
 */
export class CellTooltipController<Row = Record<string, unknown>> {
  private readonly opts: CellTooltipControllerOptions<Row>;
  private tooltipEl: HTMLDivElement | null = null;
  private bodyEl: HTMLDivElement | null = null;
  private activeAnchor: HTMLElement | null = null;
  private pendingAnchor: HTMLElement | null = null;
  private mountedRenderer: CustomMountAdapter<CellTooltipRenderParams<Row>> | null = null;
  private pointerInTooltip = false;
  private docListenersBound = false;
  private showTimer: number | null = null;
  private hideTimer: number | null = null;
  private recheckTimer: number | null = null;
  private lastPointerX: number | null = null;
  private lastPointerY: number | null = null;
  private destroyed = false;

  constructor(options: CellTooltipControllerOptions<Row>) {
    this.opts = options;
    this.opts.rootEl.addEventListener("pointerover", this.handlePointerOver);
    this.opts.rootEl.addEventListener("pointerout", this.handlePointerOut);
    this.opts.rootEl.addEventListener("pointerleave", this.handleRootPointerLeave);
    this.opts.rootEl.addEventListener("wheel", this.handleWheel, { passive: true });
    this.opts.rootEl.addEventListener("focusin", this.handleFocusIn);
  }

  private getSettings(): TooltipSettings<Row> {
    const raw = this.opts.getConfig();
    if (raw === false) {
      return {
        enabled: false,
        enterable: true,
        showDelay: 120,
        hideDelay: 150,
        maxWidth: 380,
      };
    }
    const cfg = isObject(raw) ? raw : undefined;
    return {
      enabled: cfg?.enabled !== false,
      enterable: cfg?.enterable !== false,
      showDelay: Math.max(0, cfg?.showDelay ?? 120),
      hideDelay: Math.max(0, cfg?.hideDelay ?? 150),
      maxWidth: Math.max(160, cfg?.maxWidth ?? 380),
      globalFormatter: cfg?.formatter,
      globalRenderer: cfg?.renderer,
    };
  }

  private ensureMounted(): { tip: HTMLDivElement; body: HTMLDivElement } {
    if (!this.tooltipEl || !this.bodyEl) {
      const tip = document.createElement("div");
      tip.className = "ut-cell-tooltip";
      tip.setAttribute("role", "tooltip");
      tip.hidden = true;

      const body = document.createElement("div");
      body.className = "ut-cell-tooltip-body";
      tip.appendChild(body);

      tip.addEventListener("pointerenter", this.handleTooltipPointerEnter);
      tip.addEventListener("pointerleave", this.handleTooltipPointerLeave);

      this.tooltipEl = tip;
      this.bodyEl = body;
    }

    if (!this.docListenersBound) {
      document.addEventListener("pointerdown", this.handleDocumentPointerDown, true);
      window.addEventListener("blur", this.handleWindowBlur);
      this.docListenersBound = true;
    }

    attachPopupLayer(
      this.tooltipEl,
      this.opts.rootEl,
      this.opts.getPopupLayerOptions(),
      10075,
      75,
    );
    return { tip: this.tooltipEl, body: this.bodyEl };
  }

  private isElementOverflowed(cell: HTMLElement): boolean {
    if (cell.scrollWidth > cell.clientWidth + 1 || cell.scrollHeight > cell.clientHeight + 2) {
      return true;
    }
    if (!cell.firstElementChild) {
      return false;
    }
    const descendants = cell.getElementsByTagName("*");
    const limit = Math.min(descendants.length, 32);
    for (let i = 0; i < limit; i++) {
      const el = descendants[i];
      if (!el || SKIP_OVERFLOW_TAGS.has(el.tagName)) continue;
      if (
        el instanceof HTMLElement &&
        el.clientWidth > 0 &&
        (el.scrollWidth > el.clientWidth + 1 ||
          (el.clientHeight > 0 && el.scrollHeight > el.clientHeight + 2))
      ) {
        return true;
      }
    }
    return false;
  }

  private findAttrElement(targetEl: HTMLElement, container: HTMLElement): HTMLElement | null {
    if (!container.firstElementChild && !container.hasAttribute("data-ut-tooltip")) {
      return null;
    }
    const direct = targetEl.closest<HTMLElement>("[data-ut-tooltip]");
    if (direct && container.contains(direct)) return direct;
    const inner = container.querySelector<HTMLElement>("[data-ut-tooltip]");
    return inner && container.contains(inner) ? inner : null;
  }

  /**
   * 轻量 O(1) 悬停候选定位：
   * 仅读取类名、dataset 与列配置，严禁在 pointerover 热路径读取几何属性（scrollWidth/clientWidth）。
   */
  private getCandidateAnchor(
    rawTarget: EventTarget | null,
  ): { targetEl: HTMLElement; anchor: HTMLElement } | null {
    if (!(rawTarget instanceof Element) || !this.opts.rootEl.contains(rawTarget)) {
      return null;
    }
    const targetEl = rawTarget instanceof HTMLElement ? rawTarget : rawTarget.parentElement;
    if (!targetEl || !this.opts.rootEl.contains(targetEl)) return null;

    const anchor = targetEl.closest<HTMLElement>(
      ".ut-cell[data-col-id], .ut-span-cell[data-col-id], .ut-header-cell[data-col-id]",
    );
    if (!anchor || !this.opts.rootEl.contains(anchor)) return null;

    const colId = anchor.dataset.colId;
    if (!colId) return null;
    const col = this.opts.getColumn(colId);
    if (!col || col.def.type) return null;

    if (anchor.classList.contains("ut-header-cell")) {
      const headerMode = getHeaderOverflowMode(
        col.def,
        this.opts.getGlobalShowHeaderOverflow(),
        this.opts.getConfig(),
      );
      return headerMode === "tooltip" ? { targetEl, anchor } : null;
    }

    if (
      anchor.classList.contains("is-focus-expanded") ||
      anchor.dataset.utFocusExpanded === "1" ||
      anchor.dataset.errorMsg ||
      targetEl.dataset.errorMsg
    ) {
      return null;
    }

    const cellMode = getCellOverflowMode(
      col.def,
      this.opts.getGlobalShowOverflow(),
      this.opts.getConfig(),
    );
    return cellMode === "tooltip" ? { targetEl, anchor } : null;
  }

  private finalizeTarget(
    anchor: HTMLElement,
    col: LayoutColumn<Row>,
    params: CellTooltipRenderParams<Row>,
    settings: TooltipSettings<Row>,
    hasDomAttr: boolean,
    attrText: string,
  ): MatchedTooltipTarget<Row> | null {
    if (hasDomAttr && !attrText) {
      return null;
    }

    let nextParams = params;
    if (hasDomAttr && attrText) {
      nextParams = { ...params, defaultText: attrText };
    }

    const colFormatter = col.def.tooltipFormatter;
    if (colFormatter) {
      const formatted = colFormatter(nextParams);
      if (!isString(formatted) || formatted.trim() === "") return null;
      nextParams = { ...nextParams, defaultText: formatted };
    } else if (!col.def.tooltipRenderer && settings.globalFormatter) {
      const formatted = settings.globalFormatter(nextParams);
      if (!isString(formatted) || formatted.trim() === "") return null;
      nextParams = { ...nextParams, defaultText: formatted };
    }

    const renderer = col.def.tooltipRenderer ?? settings.globalRenderer;
    if (renderer) {
      return {
        mode: "custom",
        anchor,
        renderer,
        params: nextParams,
      };
    }

    return nextParams.defaultText
      ? {
          mode: "text",
          anchor,
          text: nextParams.defaultText,
        }
      : null;
  }

  private matchTooltipTarget(
    rawTarget: EventTarget | null,
    settings: TooltipSettings<Row>,
  ): MatchedTooltipTarget<Row> | null {
    if (!(rawTarget instanceof Element) || !this.opts.rootEl.contains(rawTarget)) {
      return null;
    }
    const targetEl = rawTarget instanceof HTMLElement ? rawTarget : rawTarget.parentElement;
    if (!targetEl || !this.opts.rootEl.contains(targetEl)) return null;

    // 1) 表头标题溢出提示
    const headerCell = targetEl.closest<HTMLElement>(".ut-header-cell[data-col-id]");
    if (headerCell) {
      const colId = headerCell.dataset.colId;
      if (!colId) return null;
      const col = this.opts.getColumn(colId);
      if (!col || col.def.type) return null;

      const headerMode = getHeaderOverflowMode(
        col.def,
        this.opts.getGlobalShowHeaderOverflow(),
        this.opts.getConfig(),
      );
      if (headerMode !== "tooltip") return null;

      const attrEl = this.findAttrElement(targetEl, headerCell);
      const hasDomAttr = Boolean(attrEl);
      const attrText = attrEl ? (attrEl.getAttribute("data-ut-tooltip") ?? "").trim() : "";
      if (hasDomAttr && !attrText) return null;

      const titleEl = headerCell.querySelector<HTMLElement>(".ut-header-title");
      const titleOverflowed = Boolean(
        titleEl &&
          titleEl.clientWidth > 0 &&
          (titleEl.scrollWidth > titleEl.clientWidth + 1 ||
            (titleEl.clientHeight > 0 && titleEl.scrollHeight > titleEl.clientHeight + 2)),
      );
      if (!attrText && !titleOverflowed) return null;

      const defaultText = attrText || (titleEl?.textContent?.trim() ?? col.def.title ?? "");
      const params: CellTooltipRenderParams<Row> = {
        row: null,
        rowKey: null,
        rowIndex: -1,
        column: col.def,
        colId: col.colId,
        value: col.def.title,
        defaultText,
        isHeader: true,
        anchorEl: headerCell,
        grid: this.opts.getGrid(),
      };
      return this.finalizeTarget(headerCell, col, params, settings, hasDomAttr, attrText);
    }

    // 2) 数据行 / 固定行 / 合并单元格溢出提示
    const cell = targetEl.closest<HTMLElement>(".ut-cell[data-col-id], .ut-span-cell[data-col-id]");
    if (!cell || !this.opts.rootEl.contains(cell)) return null;
    if (cell.classList.contains("is-focus-expanded") || cell.dataset.utFocusExpanded === "1") {
      return null;
    }
    if (cell.dataset.errorMsg || targetEl.closest("[data-error-msg]")) {
      return null;
    }

    const attrEl = this.findAttrElement(targetEl, cell);
    const hasDomAttr = Boolean(attrEl);
    const attrText = attrEl ? (attrEl.getAttribute("data-ut-tooltip") ?? "").trim() : "";
    if (hasDomAttr && !attrText) return null;

    if (
      !hasDomAttr &&
      targetEl.closest(
        "input, textarea, select, button, [contenteditable], [role='combobox'], .el-select, .el-date-editor, .el-cascader, .ant-select, .ant-picker, .ant-cascader",
      )
    ) {
      return null;
    }

    const colId = cell.dataset.colId;
    if (!colId) return null;
    const col = this.opts.getColumn(colId);
    if (!col || col.def.type) return null;

    const cellMode = getCellOverflowMode(
      col.def,
      this.opts.getGlobalShowOverflow(),
      this.opts.getConfig(),
    );
    if (cellMode !== "tooltip") return null;

    if (!attrText && !this.isElementOverflowed(cell)) {
      return null;
    }

    const defaultText = attrText
      ? attrText
      : !cell.firstElementChild
        ? (cell.textContent?.trim() ?? "")
        : extractCellReadableText(cell, { skipInteractiveControls: true });

    const rowCtx = this.opts.getRowContext(cell);
    const rawVal =
      rowCtx && col.def.field ? getValueByPath(rowCtx.row, col.def.field) : undefined;
    const params: CellTooltipRenderParams<Row> = {
      row: rowCtx?.row ?? null,
      rowKey: rowCtx?.rowKey ?? null,
      rowIndex: rowCtx?.rowIndex ?? -1,
      column: col.def,
      colId: col.colId,
      value: rawVal,
      defaultText,
      isHeader: false,
      anchorEl: cell,
      grid: this.opts.getGrid(),
    };
    return this.finalizeTarget(cell, col, params, settings, hasDomAttr, attrText);
  }

  private unmountCustom(): void {
    if (this.mountedRenderer && this.bodyEl) {
      this.mountedRenderer.unmount?.(this.bodyEl);
      this.mountedRenderer = null;
      this.bodyEl.textContent = "";
    }
  }

  private updatePosition(anchor: HTMLElement): void {
    const tip = this.tooltipEl;
    if (!tip || tip.hidden || !anchor.isConnected) return;

    tip.style.left = "0px";
    tip.style.top = "0px";

    const anchorRect = anchor.getBoundingClientRect();
    const tipRect = tip.getBoundingClientRect();
    const pad = 8;
    const gap = 4;

    const spaceAbove = anchorRect.top - pad - gap;
    const spaceBelow = window.innerHeight - anchorRect.bottom - pad - gap;
    let placement: "top" | "bottom" = "top";
    let top = anchorRect.top - tipRect.height - gap;
    if (top < pad) {
      if (spaceBelow >= tipRect.height || spaceBelow >= spaceAbove) {
        placement = "bottom";
        top = Math.max(
          pad,
          Math.min(anchorRect.bottom + gap, window.innerHeight - tipRect.height - pad),
        );
      } else {
        top = pad;
      }
    }

    const left = Math.max(
      pad,
      Math.min(
        anchorRect.left + Math.round((anchorRect.width - tipRect.width) / 2),
        window.innerWidth - tipRect.width - pad,
      ),
    );
    tip.dataset.placement = placement;
    tip.style.left = `${Math.round(left)}px`;
    tip.style.top = `${Math.round(top)}px`;
  }

  private renderTarget(
    target: MatchedTooltipTarget<Row>,
    settings: TooltipSettings<Row>,
  ): void {
    const { tip, body } = this.ensureMounted();
    tip.dataset.theme = this.opts.getTheme();
    tip.classList.toggle("is-enterable", settings.enterable);
    tip.style.maxWidth = `${settings.maxWidth}px`;

    if (target.mode === "custom") {
      tip.classList.add("is-custom");
      if (this.mountedRenderer === target.renderer && target.renderer.update) {
        target.renderer.update(body, target.params);
      } else {
        this.unmountCustom();
        body.textContent = "";
        this.mountedRenderer = target.renderer;
        target.renderer.mount(body, target.params);
      }
      tip.hidden = false;
      this.updatePosition(target.anchor);
      // 适配 Vue <Teleport> 异步微任务挂载后的真实宽高二次重定位
      queueMicrotask(() => {
        if (
          !this.destroyed &&
          this.activeAnchor === target.anchor &&
          this.tooltipEl &&
          !this.tooltipEl.hidden
        ) {
          this.updatePosition(target.anchor);
        }
      });
      return;
    }

    tip.classList.remove("is-custom");
    this.unmountCustom();
    body.textContent = target.text;
    tip.hidden = false;
    this.updatePosition(target.anchor);
  }

  private clearShowTimer(): void {
    if (this.showTimer !== null) {
      window.clearTimeout(this.showTimer);
      this.showTimer = null;
    }
  }

  private clearHideTimer(): void {
    if (this.hideTimer !== null) {
      window.clearTimeout(this.hideTimer);
      this.hideTimer = null;
    }
  }

  private scheduleHide(delayMs: number): void {
    this.clearHideTimer();
    if (delayMs <= 0) {
      this.hide();
      return;
    }
    this.hideTimer = window.setTimeout(() => {
      this.hideTimer = null;
      if (!this.pointerInTooltip) {
        this.hide();
      }
    }, delayMs);
  }

  private readonly handleTooltipPointerEnter = (): void => {
    this.pointerInTooltip = true;
    this.clearHideTimer();
  };

  private readonly handleTooltipPointerLeave = (event: PointerEvent): void => {
    this.pointerInTooltip = false;
    const related = event.relatedTarget;
    if (related instanceof Node && this.activeAnchor?.contains(related)) {
      return;
    }
    const settings = this.getSettings();
    if (settings.enterable) {
      this.scheduleHide(settings.hideDelay);
    } else {
      this.hide();
    }
  };

  private readonly handleDocumentPointerDown = (event: PointerEvent): void => {
    if (!this.activeAnchor || !this.tooltipEl || this.tooltipEl.hidden) return;
    const target = event.target;
    if (target instanceof Node && this.tooltipEl.contains(target)) {
      return;
    }
    // 左键点击当前锚点单元格本身的纯展示区域时保持 Tooltip 显示，点击内部交互控件仍立即收起
    if (event.button === 0 && target instanceof Element && this.activeAnchor.contains(target)) {
      const interactiveEl = target.closest(INTERACTIVE_POINTER_SELECTOR);
      if (!interactiveEl || !this.activeAnchor.contains(interactiveEl)) {
        return;
      }
    }
    this.hide();
  };

  private readonly handleFocusIn = (event: FocusEvent): void => {
    if (!this.activeAnchor || !this.tooltipEl || this.tooltipEl.hidden) return;
    const target = event.target;
    if (!(target instanceof Element) || !this.activeAnchor.contains(target)) return;
    if (
      target.matches(EDIT_FOCUS_SELECTOR) ||
      (target instanceof HTMLElement && target.isContentEditable)
    ) {
      this.hide();
    }
  };

  private readonly handleWindowBlur = (): void => {
    this.hide();
  };

  private clearRecheckTimer(): void {
    if (this.recheckTimer !== null) {
      window.clearTimeout(this.recheckTimer);
      this.recheckTimer = null;
    }
  }

  private readonly handleRootPointerLeave = (): void => {
    this.lastPointerX = null;
    this.lastPointerY = null;
    this.clearRecheckTimer();
  };

  private readonly handleWheel = (event: WheelEvent): void => {
    if (this.destroyed) return;
    this.lastPointerX = event.clientX;
    this.lastPointerY = event.clientY;
  };

  private evaluatePointerTarget(rawTarget: EventTarget | null, immediate = false): void {
    if (this.destroyed) return;
    const settings = this.getSettings();
    if (!settings.enabled) {
      this.hide();
      return;
    }

    const candidate = this.getCandidateAnchor(rawTarget);
    if (!candidate) {
      this.clearShowTimer();
      this.pendingAnchor = null;
      if (this.activeAnchor) {
        if (settings.enterable) {
          this.scheduleHide(settings.hideDelay);
        } else {
          this.hide();
        }
      }
      return;
    }

    if (candidate.anchor === this.activeAnchor && this.tooltipEl && !this.tooltipEl.hidden) {
      this.clearHideTimer();
      if (settings.showDelay <= 0 || immediate) {
        const matched = this.matchTooltipTarget(candidate.targetEl, settings);
        if (!matched) this.hide();
      }
      return;
    }

    if (candidate.anchor === this.pendingAnchor && this.showTimer !== null) {
      return;
    }

    this.clearShowTimer();
    this.pendingAnchor = candidate.anchor;

    if (settings.showDelay <= 0 || immediate) {
      const matched = this.matchTooltipTarget(candidate.targetEl, settings);
      if (!matched) {
        this.pendingAnchor = null;
        if (this.activeAnchor) {
          if (settings.enterable) {
            this.scheduleHide(settings.hideDelay);
          } else {
            this.hide();
          }
        }
        return;
      }
      this.clearHideTimer();
      this.activeAnchor = matched.anchor;
      this.renderTarget(matched, settings);
      return;
    }

    // 延时模式下把 scrollWidth/clientWidth 等几何测量延后至实际停留触发，确保快速划过与滚屏零强制回流
    this.showTimer = window.setTimeout(() => {
      this.showTimer = null;
      if (this.destroyed || this.pendingAnchor !== candidate.anchor || !candidate.anchor.isConnected) {
        return;
      }
      const latestSettings = this.getSettings();
      if (!latestSettings.enabled) {
        this.hide();
        return;
      }
      const matched = this.matchTooltipTarget(candidate.targetEl, latestSettings);
      if (!matched) {
        this.pendingAnchor = null;
        if (this.activeAnchor) {
          this.hide();
        }
        return;
      }
      this.clearHideTimer();
      this.activeAnchor = matched.anchor;
      this.renderTarget(matched, latestSettings);
    }, settings.showDelay);
  }

  private readonly handlePointerOver = (event: PointerEvent): void => {
    if (this.destroyed) return;
    this.lastPointerX = event.clientX;
    this.lastPointerY = event.clientY;
    this.clearRecheckTimer();
    this.evaluatePointerTarget(event.target, false);
  };

  private readonly handlePointerOut = (event: PointerEvent): void => {
    if (!this.activeAnchor && !this.pendingAnchor) return;
    const related = event.relatedTarget;
    if (
      related instanceof Node &&
      (this.pendingAnchor?.contains(related) || this.activeAnchor?.contains(related))
    ) {
      return;
    }
    if (this.pendingAnchor && this.pendingAnchor !== this.activeAnchor) {
      this.clearShowTimer();
      this.pendingAnchor = null;
    }
    if (!this.activeAnchor) return;

    const settings = this.getSettings();
    if (settings.enterable && related instanceof Node && this.tooltipEl?.contains(related)) {
      this.clearHideTimer();
      return;
    }
    if (settings.enterable) {
      this.scheduleHide(settings.hideDelay);
    } else {
      this.hide();
    }
  };

  /** 滚屏时立即隐藏旧气泡，并在滚屏停止后自动复检当前指针下方的新单元格（解决滚轮滑到溢出项不触发 pointerover 问题） */
  onScroll(): void {
    this.hide();
    if (this.destroyed || this.lastPointerX === null || this.lastPointerY === null) return;
    const settings = this.getSettings();
    if (!settings.enabled) return;
    const delay = Math.max(120, settings.showDelay);
    this.recheckTimer = window.setTimeout(() => {
      this.recheckTimer = null;
      if (this.destroyed || this.lastPointerX === null || this.lastPointerY === null) return;
      if (typeof document.elementFromPoint !== "function") return;
      const elUnderPointer = document.elementFromPoint(this.lastPointerX, this.lastPointerY);
      if (elUnderPointer && this.opts.rootEl.contains(elUnderPointer)) {
        this.evaluatePointerTarget(elUnderPointer, true);
      }
    }, delay);
  }

  /** 主动隐藏气泡（滚屏/展开/数据变更时调用） */
  hide(): void {
    this.clearShowTimer();
    this.clearHideTimer();
    this.clearRecheckTimer();
    this.pointerInTooltip = false;
    this.pendingAnchor = null;
    this.activeAnchor = null;
    this.unmountCustom();
    if (this.bodyEl) {
      this.bodyEl.textContent = "";
    }
    if (this.tooltipEl) {
      this.tooltipEl.classList.remove("is-custom");
      this.tooltipEl.hidden = true;
    }
  }

  /** 销毁实例与 DOM 节点 */
  destroy(): void {
    if (this.destroyed) return;
    this.destroyed = true;
    this.hide();
    this.lastPointerX = null;
    this.lastPointerY = null;
    this.opts.rootEl.removeEventListener("pointerover", this.handlePointerOver);
    this.opts.rootEl.removeEventListener("pointerout", this.handlePointerOut);
    this.opts.rootEl.removeEventListener("pointerleave", this.handleRootPointerLeave);
    this.opts.rootEl.removeEventListener("wheel", this.handleWheel);
    this.opts.rootEl.removeEventListener("focusin", this.handleFocusIn);
    if (this.tooltipEl) {
      this.tooltipEl.removeEventListener("pointerenter", this.handleTooltipPointerEnter);
      this.tooltipEl.removeEventListener("pointerleave", this.handleTooltipPointerLeave);
      this.tooltipEl.remove();
      this.tooltipEl = null;
      this.bodyEl = null;
    }
    if (this.docListenersBound) {
      document.removeEventListener("pointerdown", this.handleDocumentPointerDown, true);
      window.removeEventListener("blur", this.handleWindowBlur);
      this.docListenersBound = false;
    }
  }
}

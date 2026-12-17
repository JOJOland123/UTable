import { isObject, type FocusExpandConfig, type LayoutColumn } from "../core";

export interface FocusExpandControllerOptions<Row> {
  rootEl: HTMLElement;
  bodyEl: HTMLElement;
  getGlobalConfig: () => boolean | FocusExpandConfig | undefined;
  getColumn: (colId: string) => LayoutColumn<Row> | undefined;
  isRangeDragging: () => boolean;
  onExpand?: () => void;
}

interface NormalizedFocusConfig {
  minWidth: number;
  maxWidth: number;
  readonly: boolean;
  editable: boolean;
  onlyWhenOverflow: boolean;
  ignoreOutsideSelector?: string;
}

const DEFAULT_EXTERNAL_POPOVER_SELECTOR =
  "[data-ut-focus-keep], .el-popper, .el-select-dropdown, .el-picker-panel, .el-cascader__dropdown, .el-popover, .el-dropdown__popper, .ant-select-dropdown, .ant-picker-dropdown, .ant-dropdown, .ant-popover, .ant-cascader-dropdown, [data-floating-ui-portal], [role='listbox'], [role='dialog']";

interface ActiveZoomState {
  cell: HTMLElement;
  row: HTMLElement | null;
  zone: HTMLElement | null;
  trigger: "click" | "focus";
  isSpanCell: boolean;
  prevCellWidth: string;
  prevCellFlexBasis: string;
  prevCellHeight: string;
  prevCellMinHeight: string;
  prevCellMaxHeight: string;
  prevCellMarginLeft: string;
  prevCellMarginRight: string;
  prevCellMarginTop: string;
  prevCellZIndex: string;
  prevCellTransform: string;
  prevRowHeight: string;
  prevRowOverflow: string;
  prevRowTransform: string;
  prevRowTop: string;
}

/**
 * 窄列点击/聚焦原地真实放大控制器：
 * - 不剥离 DOM 另建浮层，直接放大原 `.ut-cell` 本身（100% 保留内部徽章、标签、多行排版与输入控件）；
 * - 通过负外边距与行高锁定抵消占位变化，确保同行兄弟列水平 `0px` 位移、上下行 `0px` 跳动；
 * - 支持固定列区域层级提升、视口底部自动向上翻折防裁切以及三区合并层单元格原地放大。
 */
export class FocusExpandController<Row = Record<string, unknown>> {
  private readonly rootEl: HTMLElement;
  private readonly bodyEl: HTMLElement;
  private readonly getGlobalConfig: () => boolean | FocusExpandConfig | undefined;
  private readonly getColumn: (colId: string) => LayoutColumn<Row> | undefined;
  private readonly isRangeDragging: () => boolean;
  private readonly onExpand?: () => void;

  private activeZoom: ActiveZoomState | null = null;
  private pointerDownPos: { x: number; y: number } | null = null;
  private lastProtectedPointerDownAt = 0;
  private destroyed = false;

  constructor(options: FocusExpandControllerOptions<Row>) {
    this.rootEl = options.rootEl;
    this.bodyEl = options.bodyEl;
    this.getGlobalConfig = options.getGlobalConfig;
    this.getColumn = options.getColumn;
    this.isRangeDragging = options.isRangeDragging;
    this.onExpand = options.onExpand;

    this.bodyEl.addEventListener("pointerdown", this.handleBodyPointerDown);
    this.bodyEl.addEventListener("focusin", this.handleFocusIn);
    this.bodyEl.addEventListener("focusout", this.handleFocusOut);
    this.bodyEl.addEventListener("click", this.handleBodyClick);
    document.addEventListener("keydown", this.handleDocumentKeyDown);
    document.addEventListener("pointerdown", this.handleDocumentPointerDown, true);
  }

  private getColumnFocusConfig(colId: string | undefined): NormalizedFocusConfig | null {
    const col = colId ? this.getColumn(colId) : undefined;
    if (col?.def.type) return null;

    const colCfg = col?.def.focusExpand;
    if (colCfg === false) return null;
    const globalCfg = this.getGlobalConfig();
    if (!colCfg && !globalCfg) return null;

    const gObj = isObject(globalCfg) ? globalCfg : undefined;
    const cObj = isObject(colCfg) ? colCfg : undefined;

    return {
      minWidth: cObj?.minWidth ?? gObj?.minWidth ?? 260,
      maxWidth: cObj?.maxWidth ?? gObj?.maxWidth ?? 520,
      readonly: cObj?.readonly ?? gObj?.readonly ?? true,
      editable: cObj?.editable ?? gObj?.editable ?? true,
      onlyWhenOverflow: cObj?.onlyWhenOverflow ?? gObj?.onlyWhenOverflow ?? true,
      ignoreOutsideSelector: cObj?.ignoreOutsideSelector ?? gObj?.ignoreOutsideSelector,
    };
  }

  private readonly handleBodyPointerDown = (event: PointerEvent): void => {
    if (event.button !== 0) return;
    this.pointerDownPos = { x: event.clientX, y: event.clientY };
  };

  private readonly handleFocusIn = (event: FocusEvent): void => {
    if (this.destroyed) return;
    const target = event.target as HTMLElement | null;
    if (!target) return;
    const cell = target.closest<HTMLElement>(".ut-cell");
    if (!cell || !this.bodyEl.contains(cell)) return;

    const isEditableTarget =
      target instanceof HTMLInputElement ||
      target instanceof HTMLSelectElement ||
      target instanceof HTMLTextAreaElement ||
      target.getAttribute("role") === "combobox" ||
      Boolean(target?.isContentEditable);
    if (!isEditableTarget) return;

    const cfg = this.getColumnFocusConfig(cell.dataset.colId);
    if (!cfg || !cfg.editable) {
      if (this.activeZoom && this.activeZoom.cell !== cell) {
        this.restoreExpand();
      }
      return;
    }

    if (this.activeZoom?.cell === cell && this.activeZoom.trigger === "focus") {
      return;
    }
    this.restoreExpand();
    this.expandCell(cell, cfg, "focus", target);
  };

  private isTargetProtected(target: EventTarget | null): boolean {
    if (!this.activeZoom || !(target instanceof Node)) return false;
    if (this.activeZoom.cell.contains(target)) return true;
    const el = target instanceof Element ? target : target.parentElement;
    if (!el) return false;
    const cfg = this.getColumnFocusConfig(this.activeZoom.cell.dataset.colId);
    const customSel = cfg?.ignoreOutsideSelector;
    if (el.closest(DEFAULT_EXTERNAL_POPOVER_SELECTOR)) return true;
    return Boolean(customSel && el.closest(customSel));
  }

  private readonly handleFocusOut = (event: FocusEvent): void => {
    if (!this.activeZoom || this.activeZoom.trigger !== "focus") return;
    if (this.isTargetProtected(event.relatedTarget)) return;
    if (
      event.relatedTarget === null &&
      performance.now() - this.lastProtectedPointerDownAt < 250
    ) {
      return;
    }
    this.restoreExpand();
  };

  private readonly handleBodyClick = (event: MouseEvent): void => {
    if (this.destroyed || this.isRangeDragging() || event.button !== 0) return;

    if (this.pointerDownPos) {
      const moved =
        Math.abs(event.clientX - this.pointerDownPos.x) +
        Math.abs(event.clientY - this.pointerDownPos.y);
      this.pointerDownPos = null;
      if (moved > 4) return;
    }

    const sel = window.getSelection();
    if (sel && !sel.isCollapsed && sel.toString().length > 0) return;

    const target = event.target as HTMLElement | null;
    if (!target) return;

    if (
      target instanceof HTMLInputElement ||
      target instanceof HTMLSelectElement ||
      target instanceof HTMLTextAreaElement ||
      target.closest(
        "button, a, label, [contenteditable], [role='combobox'], .el-select, .el-date-editor, .el-cascader, .ant-select, .ant-picker, .ant-cascader, .ut-selector-hit, .ut-tree-toggle, .ut-expand-btn, [data-ut-row-drag-handle], [data-ut-row-resizer], [data-grid-interactive]",
      )
    ) {
      return;
    }

    const cell = target.closest<HTMLElement>(".ut-cell");
    if (!cell || !this.bodyEl.contains(cell)) return;

    if (this.activeZoom?.cell === cell && this.activeZoom.trigger === "click") {
      this.restoreExpand();
      return;
    }

    const cfg = this.getColumnFocusConfig(cell.dataset.colId);
    if (!cfg || !cfg.readonly) return;

    this.restoreExpand();
    this.expandCell(cell, cfg, "click", target);
  };

  private measureOverflowAndNaturalWidth(
    cell: HTMLElement,
    focusTarget?: HTMLElement,
  ): { hasOverflowX: boolean; hasOverflowY: boolean; naturalWidth: number } {
    const origW = cell.offsetWidth;
    const cellRect = cell.getBoundingClientRect();
    let hasOverflowX = cell.scrollWidth > cell.clientWidth + 2;
    let hasOverflowY = cell.scrollHeight > cell.clientHeight + 2;
    let neededWidth = hasOverflowX ? origW + (cell.scrollWidth - cell.clientWidth) + 12 : origW;

    const directChildren = cell.children;
    for (let i = 0; i < directChildren.length; i++) {
      const ch = directChildren[i];
      if (!(ch instanceof HTMLElement) || ch.offsetWidth <= 0 || ch.offsetHeight <= 0) continue;
      const chRect = ch.getBoundingClientRect();
      if (chRect.right > cellRect.right + 1.5 || chRect.left < cellRect.left - 1.5) {
        hasOverflowX = true;
        neededWidth = Math.max(
          neededWidth,
          Math.ceil(
            origW +
              Math.max(0, chRect.right - cellRect.right) +
              Math.max(0, cellRect.left - chRect.left) +
              12,
          ),
        );
      }
      if (chRect.bottom > cellRect.bottom + 1.5 || chRect.top < cellRect.top - 1.5) {
        hasOverflowY = true;
      }
    }

    if (
      focusTarget &&
      (focusTarget instanceof HTMLInputElement || focusTarget instanceof HTMLTextAreaElement)
    ) {
      if (focusTarget.scrollWidth > focusTarget.clientWidth + 2) {
        hasOverflowX = true;
        neededWidth = Math.max(
          neededWidth,
          origW + (focusTarget.scrollWidth - focusTarget.clientWidth) + 16,
        );
      }
      if (
        focusTarget instanceof HTMLTextAreaElement &&
        focusTarget.scrollHeight > focusTarget.clientHeight + 2
      ) {
        hasOverflowY = true;
      }
    }

    const descendants = cell.querySelectorAll<HTMLElement>("*");
    const limit = Math.min(descendants.length, 64);
    for (let i = 0; i < limit; i++) {
      const child = descendants[i]!;
      if (child.clientWidth <= 0 || child.clientHeight <= 0) continue;
      const dx = child.scrollWidth - child.clientWidth;
      const dy = child.scrollHeight - child.clientHeight;
      if (dx <= 2 && dy <= 2) continue;

      if (child instanceof HTMLInputElement || child instanceof HTMLTextAreaElement) {
        if (dx > 2) {
          hasOverflowX = true;
          neededWidth = Math.max(neededWidth, origW + dx + 16);
        }
        if (child instanceof HTMLTextAreaElement && dy > 2) {
          hasOverflowY = true;
        }
        continue;
      }

      const cs = window.getComputedStyle(child);
      const clipsX =
        cs.overflowX === "hidden" ||
        cs.overflowX === "clip" ||
        cs.overflowX === "auto" ||
        cs.overflowX === "scroll";
      const clipsY =
        cs.overflowY === "hidden" ||
        cs.overflowY === "clip" ||
        cs.overflowY === "auto" ||
        cs.overflowY === "scroll";
      if (dx > 2 && clipsX) {
        hasOverflowX = true;
        neededWidth = Math.max(neededWidth, origW + dx + 12);
      }
      if (dy > 2 && clipsY) {
        hasOverflowY = true;
      }
    }

    return {
      hasOverflowX,
      hasOverflowY,
      naturalWidth: neededWidth,
    };
  }

  private expandCell(
    cell: HTMLElement,
    cfg: NormalizedFocusConfig,
    trigger: "click" | "focus",
    focusTarget?: HTMLElement,
  ): void {
    const { hasOverflowX, hasOverflowY, naturalWidth } = this.measureOverflowAndNaturalWidth(
      cell,
      focusTarget,
    );
    if (cfg.onlyWhenOverflow && !hasOverflowX && !hasOverflowY) return;

    const origW = cell.offsetWidth;
    if (origW <= 0) return;

    const rootRect = this.rootEl.getBoundingClientRect();
    const cellRect = cell.getBoundingClientRect();
    const bodyRect = this.bodyEl.getBoundingClientRect();
    const origCellH = cell.offsetHeight;
    const isSpanCell = cell.classList.contains("ut-span-cell");
    const row = isSpanCell ? null : cell.closest<HTMLElement>(".ut-row");
    const zone = isSpanCell
      ? cell.closest<HTMLElement>(".ut-span-zone")
      : cell.closest<HTMLElement>(".ut-row-fixed-left, .ut-row-fixed-right");
    const origRowH = row?.offsetHeight ?? origCellH;

    // 严格以拖拽后的当前列宽 / 行高为基准计算放大尺寸，绝不缩小回退
    const viewportMaxW = Math.max(origW, Math.floor(rootRect.width - 24));
    let desiredW = origW;
    if (hasOverflowX || (!cfg.onlyWhenOverflow && origW < cfg.minWidth)) {
      const capW = Math.min(viewportMaxW, Math.max(cfg.maxWidth, origW + 220));
      desiredW = Math.min(capW, Math.max(cfg.minWidth, origW + 48, naturalWidth));
    }
    const deltaW = desiredW - origW;
    const maxAllowedH = Math.max(
      origCellH,
      Math.min(480, Math.max(260, Math.floor(bodyRect.height - 16))),
    );

    if (deltaW <= 0 && !hasOverflowY) return;

    this.activeZoom = {
      cell,
      row,
      zone,
      trigger,
      isSpanCell,
      prevCellWidth: cell.style.width,
      prevCellFlexBasis: cell.style.flexBasis,
      prevCellHeight: cell.style.height,
      prevCellMinHeight: cell.style.minHeight,
      prevCellMaxHeight: cell.style.maxHeight,
      prevCellMarginLeft: cell.style.marginLeft,
      prevCellMarginRight: cell.style.marginRight,
      prevCellMarginTop: cell.style.marginTop,
      prevCellZIndex: cell.style.zIndex,
      prevCellTransform: cell.style.transform,
      prevRowHeight: row ? row.style.height : "",
      prevRowOverflow: row ? row.style.overflow : "",
      prevRowTransform: row ? row.style.transform : "",
      prevRowTop: row ? row.style.top : "",
    };

    if (row) {
      row.dataset.utFocusExpanding = "1";
      row.classList.add("is-focus-expanding");
      // 锁死所属数据行当前像素高度，防止单格增高撑动同行或挤压下一行
      row.style.height = `${origRowH}px`;
      row.style.overflow = "visible";
      // 临时剥离行的 transform 合成层上下文，避免同行非固定单元格层级压过固定列与 Span 合并层
      const tfMatch = /^translate3d\(\s*0(?:px)?,\s*([-\d.]+)px,\s*0(?:px)?\)$/.exec(
        row.style.transform.trim(),
      );
      if (tfMatch) {
        row.style.transform = "none";
        row.style.top = `${tfMatch[1]!}px`;
      }
    }
    if (zone) {
      zone.dataset.utFocusZone = "1";
    }

    cell.dataset.utFocusExpanded = "1";
    cell.classList.add("is-focus-expanded");
    cell.style.width = `${desiredW}px`;
    cell.style.height = "auto";
    cell.style.minHeight = `${origCellH}px`;
    cell.style.maxHeight = `${maxAllowedH}px`;

    const isRightFixed = cell.classList.contains("is-fixed-right") || Boolean(zone?.classList.contains("ut-span-zone--right"));
    const overflowRight = cellRect.left + desiredW > rootRect.right - 10;

    if (isSpanCell) {
      cell.style.zIndex = "30";
      if ((isRightFixed || overflowRight) && deltaW > 0) {
        const shiftX = Math.min(deltaW, Math.max(0, Math.round(cellRect.left - rootRect.left - 8)));
        cell.style.transform = `${this.activeZoom.prevCellTransform} translateX(-${shiftX}px)`.trim();
      }
    } else {
      cell.style.flexBasis = `${desiredW}px`;
      if (deltaW > 0) {
        if (isRightFixed || overflowRight) {
          const maxLeftShift = Math.max(0, Math.round(cellRect.left - rootRect.left - 8));
          const leftShift = Math.min(deltaW, maxLeftShift);
          const rightShift = deltaW - leftShift;
          if (leftShift > 0) cell.style.marginLeft = `-${leftShift}px`;
          if (rightShift > 0) cell.style.marginRight = `-${rightShift}px`;
        } else {
          cell.style.marginRight = `-${deltaW}px`;
        }
      }
    }

    // 底部边界防裁切：若放大后向下越出表体区域，自动按越界高度向上平移展开
    const expandedRect = cell.getBoundingClientRect();
    if (expandedRect.bottom > bodyRect.bottom - 6) {
      const overflowBottom = Math.ceil(expandedRect.bottom - (bodyRect.bottom - 6));
      const availableUp = Math.max(0, Math.floor(expandedRect.top - (bodyRect.top + 4)));
      const shiftUp = Math.min(overflowBottom, availableUp);
      if (shiftUp > 0) {
        cell.style.marginTop = `-${shiftUp}px`;
      }
    }

    this.onExpand?.();
  }

  private readonly handleDocumentKeyDown = (event: KeyboardEvent): void => {
    if (event.key !== "Escape") return;
    this.restoreExpand();
  };

  private readonly handleDocumentPointerDown = (event: PointerEvent): void => {
    if (!this.activeZoom) return;
    if (this.isTargetProtected(event.target)) {
      this.lastProtectedPointerDownAt = performance.now();
      return;
    }
    this.restoreExpand();
  };

  /** 滚动或数据更新时视情况还原原单元格尺寸（聚焦编辑及受保护外部浮层交互期间保持展开） */
  onScroll(): void {
    if (!this.activeZoom) return;
    if (
      this.activeZoom.trigger === "focus" &&
      (this.activeZoom.cell.contains(document.activeElement) ||
        this.isTargetProtected(document.activeElement) ||
        performance.now() - this.lastProtectedPointerDownAt < 250)
    ) {
      return;
    }
    this.restoreExpand();
  }

  /** 主动收敛并关闭当前放大状态（供列宽/行高拖拽及数据重置调用） */
  close(): void {
    this.restoreExpand();
  }

  private restoreExpand(): void {
    const state = this.activeZoom;
    if (!state) return;
    this.activeZoom = null;

    const { cell, row, zone } = state;
    delete cell.dataset.utFocusExpanded;
    cell.classList.remove("is-focus-expanded");
    cell.style.width = state.prevCellWidth;
    cell.style.flexBasis = state.prevCellFlexBasis;
    cell.style.height = state.prevCellHeight;
    cell.style.minHeight = state.prevCellMinHeight;
    cell.style.maxHeight = state.prevCellMaxHeight;
    cell.style.marginLeft = state.prevCellMarginLeft;
    cell.style.marginRight = state.prevCellMarginRight;
    cell.style.marginTop = state.prevCellMarginTop;
    cell.style.zIndex = state.prevCellZIndex;
    cell.style.transform = state.prevCellTransform;

    if (row) {
      delete row.dataset.utFocusExpanding;
      row.classList.remove("is-focus-expanding");
      row.style.height = state.prevRowHeight;
      row.style.overflow = state.prevRowOverflow;
      if (state.prevRowTransform.startsWith("translate3d(")) {
        const liveTop = Number.parseFloat(row.style.top);
        row.style.transform = Number.isNaN(liveTop)
          ? state.prevRowTransform
          : `translate3d(0, ${liveTop}px, 0)`;
      } else {
        row.style.transform = state.prevRowTransform;
      }
      row.style.top = state.prevRowTop;
    }
    if (zone) {
      delete zone.dataset.utFocusZone;
    }
  }

  /** 销毁控制器并解除事件绑定 */
  destroy(): void {
    if (this.destroyed) return;
    this.destroyed = true;
    this.restoreExpand();
    this.pointerDownPos = null;
    this.bodyEl.removeEventListener("pointerdown", this.handleBodyPointerDown);
    this.bodyEl.removeEventListener("focusin", this.handleFocusIn);
    this.bodyEl.removeEventListener("focusout", this.handleFocusOut);
    this.bodyEl.removeEventListener("click", this.handleBodyClick);
    document.removeEventListener("keydown", this.handleDocumentKeyDown);
    document.removeEventListener("pointerdown", this.handleDocumentPointerDown, true);
  }
}

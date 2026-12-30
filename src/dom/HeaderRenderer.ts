import type { GridLocale, HeaderGroupCell, LayoutColumn } from "../core";
import { DEFAULT_LOCALE, isString } from "../core";
import type {
  CustomMountAdapter,
  GridInstance,
  HeaderRenderParams,
  SortItem,
} from "../core";
import type { OverflowSpec } from "./gridHelpers";

interface PooledHeaderGroupCell {
  el: HTMLDivElement;
  titleEl: HTMLSpanElement;
  titleNode: Text;
  helpEl: HTMLSpanElement | null;
  visible: boolean;
  lastGridColumn: string;
  lastGridRow: string;
  lastTitle: string;
}

interface PooledHeaderCell<Row> {
  el: HTMLDivElement;
  titleEl: HTMLSpanElement;
  titleNode: Text;
  checkboxHitEl: HTMLLabelElement | null;
  checkboxEl: HTMLInputElement | null;
  helpEl: HTMLSpanElement | null;
  editIconEl: HTMLSpanElement | null;
  sortEl: HTMLButtonElement | null;
  filterBtnEl: HTMLButtonElement | null;
  resizerEl: HTMLDivElement | null;
  customHost: HTMLDivElement | null;
  mountedKey: string | null;
  mountedAdapter: CustomMountAdapter<HeaderRenderParams<Row>> | null;
  visible: boolean;
  lastWidth: number;
  lastGridColumn: string;
  lastGridRow: string;
  lastClampLines: number;
  lastEditIconTitle: string;
  lastAriaColIndex: string;
  lastAriaSort: string;
  lastTabIndex: string;
}

export interface HeaderRendererOptions<Row> {
  headerEl: HTMLElement;
  grid: GridInstance<Row>;
  getLocale?: () => GridLocale;
  headerCellClassName?: (params: HeaderRenderParams<Row>) => string;
  getHeaderOverflowSpec?: (col: LayoutColumn<Row>) => OverflowSpec;
  onSortClick?: (colId: string, shiftKey: boolean) => void;
  onFilterClick?: (colId: string, anchorEl: HTMLElement) => void;
  /** 列宽拖拽松手后一次性提交最终宽度（拖拽过程中不会调用） */
  onColumnResize?: (colId: string, nextWidth: number) => number | void;
  /** 获取列的最小宽度，用于拖拽辅助线在下限处停住 */
  getColumnMinWidth?: (colId: string) => number;
  onToggleAllSelection?: () => void;
}

const SORT_SVG_PATH =
  '<svg class="ut-sort-svg" viewBox="0 0 10 14" width="10" height="14" aria-hidden="true">' +
  '<path class="ut-sort-up" d="M5 2L8.5 5.5L7.55 6.45L5 3.9L2.45 6.45L1.5 5.5L5 2Z"/>' +
  '<path class="ut-sort-down" d="M5 12L1.5 8.5L2.45 7.55L5 10.1L7.55 7.55L8.5 8.5L5 12Z"/>' +
  "</svg>";

const FILTER_SVG_PATH =
  '<svg class="ut-filter-svg" viewBox="0 0 14 14" width="12" height="12" aria-hidden="true">' +
  '<path d="M2 3h10L8.2 7.5v3.2L5.8 12V7.5L2 3z" fill="none" stroke="currentColor" stroke-width="1.35" stroke-linejoin="round"/>' +
  "</svg>";

const EDIT_SVG_PATH =
  '<svg class="ut-edit-svg" viewBox="0 0 16 16" width="13" height="13" aria-hidden="true">' +
  '<path d="M11.6 2.4a1.4 1.4 0 0 1 2 2L6.2 11.8l-3 .8.8-3 7.6-7.2Z" fill="none" stroke="currentColor" stroke-width="1.4" stroke-linecap="round" stroke-linejoin="round"/>' +
  '<path d="M9.9 4.1l2 2" fill="none" stroke="currentColor" stroke-width="1.4" stroke-linecap="round"/>' +
  "</svg>";

function nextVisibleSibling(node: Node): Node | null {
  let cur = node.nextSibling;
  while (cur && cur instanceof HTMLElement && cur.style.display === "none") {
    cur = cur.nextSibling;
  }
  return cur;
}

/**
 * 原生 DOM 表头渲染器：
 * 与表体共享 X 轴可见列区间实现 500 列表头同步横向虚拟化，
 * 采用 Keyed 中间列复用，内置原生排序指示器、问号提示与 Pointer Events 列宽拖拽手柄。
 */
export class HeaderRenderer<Row = Record<string, unknown>> {
  private destroyed = false;
  private readonly headerEl: HTMLElement;
  private readonly grid: GridInstance<Row>;
  private readonly headerCellClassName?: (params: HeaderRenderParams<Row>) => string;
  private readonly getHeaderOverflowSpec?: (col: LayoutColumn<Row>) => OverflowSpec;
  private readonly getLocale: () => GridLocale;
  private readonly onSortClick?: (colId: string, shiftKey: boolean) => void;
  private readonly onFilterClick?: (colId: string, anchorEl: HTMLElement) => void;
  private readonly onColumnResize?: (colId: string, nextWidth: number) => number | void;
  private readonly getColumnMinWidth?: (colId: string) => number;
  private readonly onToggleAllSelection?: () => void;

  private readonly rowEl: HTMLDivElement;
  private readonly leftFixedEl: HTMLDivElement;
  private readonly centerZoneEl: HTMLDivElement;
  private readonly leftSpacer: HTMLDivElement;
  private readonly rightSpacer: HTMLDivElement;
  private readonly rightFixedEl: HTMLDivElement;
  private readonly leftSlots: PooledHeaderCell<Row>[] = [];
  private readonly centerByColId = new Map<string, PooledHeaderCell<Row>>();
  private readonly freeCenterSlots: PooledHeaderCell<Row>[] = [];
  private readonly allCenterSlots: PooledHeaderCell<Row>[] = [];
  private readonly rightSlots: PooledHeaderCell<Row>[] = [];
  private readonly leftGroupSlots: PooledHeaderGroupCell[] = [];
  private readonly centerGroupSlots: PooledHeaderGroupCell[] = [];
  private readonly rightGroupSlots: PooledHeaderGroupCell[] = [];
  private isGroupedLayout = false;
  private lastRowTemplate = "";
  private lastLeftGridCols = "";
  private lastCenterGridCols = "";
  private lastRightGridCols = "";
  private lastLeftFixedDisplay = "none";
  private lastRightFixedDisplay = "none";
  private lastLeftSpacerGrid = "";
  private lastRightSpacerGrid = "";

  private activeResizeColId: string | null = null;
  private activeResizeCleanup: (() => void) | null = null;
  private lastResizeEndTime = 0;
  private lockedMinHeight = 0;
  private rowResizeObserver: ResizeObserver | null = null;

  constructor(options: HeaderRendererOptions<Row>) {
    this.headerEl = options.headerEl;
    this.grid = options.grid;
    this.getLocale = options.getLocale ?? (() => DEFAULT_LOCALE);
    this.headerCellClassName = options.headerCellClassName;
    this.getHeaderOverflowSpec = options.getHeaderOverflowSpec;
    this.onSortClick = options.onSortClick;
    this.onFilterClick = options.onFilterClick;
    this.onColumnResize = options.onColumnResize;
    this.getColumnMinWidth = options.getColumnMinWidth;
    this.onToggleAllSelection = options.onToggleAllSelection;

    this.rowEl = document.createElement("div");
    this.rowEl.className = "ut-header-row";
    this.rowEl.setAttribute("role", "row");

    this.leftFixedEl = document.createElement("div");
    this.leftFixedEl.className = "ut-header-fixed-left";
    this.leftFixedEl.style.display = "none";

    this.centerZoneEl = document.createElement("div");
    this.centerZoneEl.className = "ut-header-center";

    this.leftSpacer = document.createElement("div");
    this.leftSpacer.className = "ut-x-spacer";
    this.rightSpacer = document.createElement("div");
    this.rightSpacer.className = "ut-x-spacer";

    this.rightFixedEl = document.createElement("div");
    this.rightFixedEl.className = "ut-header-fixed-right";
    this.rightFixedEl.style.display = "none";

    this.centerZoneEl.appendChild(this.leftSpacer);
    this.centerZoneEl.appendChild(this.rightSpacer);
    this.rowEl.appendChild(this.leftFixedEl);
    this.rowEl.appendChild(this.centerZoneEl);
    this.rowEl.appendChild(this.rightFixedEl);
    this.headerEl.appendChild(this.rowEl);

    this.rowEl.addEventListener("pointerdown", this.handlePointerDown);
    this.rowEl.addEventListener("click", this.handleClick);

    if (typeof ResizeObserver !== "undefined") {
      this.rowResizeObserver = new ResizeObserver((entries) => {
        const entry = entries[0];
        if (!entry) return;
        const boxHeight = entry.borderBoxSize?.[0]?.blockSize;
        const nextH = Math.round(boxHeight && boxHeight > 0 ? boxHeight : entry.contentRect.height);
        if (nextH > this.lockedMinHeight) {
          this.lockMinHeight(nextH);
        }
      });
      this.rowResizeObserver.observe(this.rowEl);
    }
  }

  /**
   * 单调锁定表头最小高度（只增不减），防止多行表头列被横向虚拟化卸载后表头高度塌陷跳动。
   * @param heightPx 实测表头行高度（px，须与 rowEl 同源，不含外层 .ut-header 边框）
   */
  lockMinHeight(heightPx: number): void {
    const nextH = Math.round(heightPx);
    if (nextH > this.lockedMinHeight) {
      this.lockedMinHeight = nextH;
      this.rowEl.style.minHeight = `${nextH}px`;
    }
  }

  /** 以当前表头行自身实际高度锁定最小高度（同源读取 rowEl.offsetHeight，避免边框差值循环撑高） */
  lockCurrentRowHeight(): void {
    const nextH = this.rowEl.offsetHeight;
    if (nextH > 0) {
      this.lockMinHeight(nextH);
    }
  }

  /** 清空表头最小高度锁，使密度/列配置/换行等布局变化后可重新自适应高度 */
  clearMinHeightLock(): void {
    this.lockedMinHeight = 0;
    if (this.rowEl.style.minHeight !== "") {
      this.rowEl.style.minHeight = "";
    }
  }

  private createSlot(): PooledHeaderCell<Row> {
    const el = document.createElement("div");
    el.className = "ut-header-cell";
    el.setAttribute("role", "columnheader");

    const titleEl = document.createElement("span");
    titleEl.className = "ut-header-title";
    const titleNode = document.createTextNode("");
    titleEl.appendChild(titleNode);
    el.appendChild(titleEl);

    return {
      el,
      titleEl,
      titleNode,
      checkboxHitEl: null,
      checkboxEl: null,
      helpEl: null,
      editIconEl: null,
      sortEl: null,
      filterBtnEl: null,
      resizerEl: null,
      customHost: null,
      mountedKey: null,
      mountedAdapter: null,
      visible: true,
      lastWidth: -1,
      lastGridColumn: "",
      lastGridRow: "",
      lastClampLines: 0,
      lastEditIconTitle: "",
      lastAriaColIndex: "",
      lastAriaSort: "",
      lastTabIndex: "",
    };
  }

  private unmountSlot(slot: PooledHeaderCell<Row>): void {
    const adapter = slot.mountedAdapter;
    const host = slot.customHost;
    if (!adapter || !host) return;
    slot.mountedAdapter = null;
    slot.mountedKey = null;
    try {
      adapter.unmount?.(host);
    } finally {
      host.textContent = "";
    }
  }

  private syncFixedSlots(
    slots: PooledHeaderCell<Row>[],
    count: number,
    parentEl: HTMLElement,
  ): void {
    while (slots.length < count) {
      const slot = this.createSlot();
      slots.push(slot);
      parentEl.appendChild(slot.el);
    }
    for (let i = 0; i < slots.length; i++) {
      const slot = slots[i]!;
      const show = i < count;
      if (show && !slot.visible) {
        slot.el.style.display = "";
        slot.el.removeAttribute("aria-hidden");
        slot.visible = true;
      } else if (!show && slot.visible) {
        this.unmountSlot(slot);
        if (this.destroyed) return;
        slot.el.style.display = "none";
        slot.el.setAttribute("aria-hidden", "true");
        delete slot.el.dataset.colId;
        slot.visible = false;
      }
    }
  }

  private bindSlot(
    slot: PooledHeaderCell<Row>,
    col: LayoutColumn<Row>,
    sortOrder: "asc" | "desc" | null,
    isFiltered: boolean,
    selectionHeaderState: "none" | "indeterminate" | "all",
    selectionHeaderDisabled: boolean,
    isLastLeftFixed: boolean,
    isFirstRightFixed: boolean,
    isBeforeFixedRight = false,
    ariaColIndex = 0,
  ): void {
    const el = slot.el;
    if (slot.lastWidth !== col.width) {
      const px = `${col.width}px`;
      el.style.flexBasis = px;
      el.style.width = px;
      slot.lastWidth = col.width;
    }

    el.dataset.colId = col.colId;
    if (ariaColIndex > 0) {
      const colIdxStr = String(ariaColIndex);
      if (slot.lastAriaColIndex !== colIdxStr) {
        el.setAttribute("aria-colindex", colIdxStr);
        slot.lastAriaColIndex = colIdxStr;
      }
    }

    const nextAriaSort = col.sortable
      ? sortOrder === "asc"
        ? "ascending"
        : sortOrder === "desc"
          ? "descending"
          : "none"
      : "";
    if (slot.lastAriaSort !== nextAriaSort) {
      if (nextAriaSort) el.setAttribute("aria-sort", nextAriaSort);
      else el.removeAttribute("aria-sort");
      slot.lastAriaSort = nextAriaSort;
    }
    const nextTabIndex = col.sortable ? "0" : "";
    if (slot.lastTabIndex !== nextTabIndex) {
      if (nextTabIndex) el.setAttribute("tabindex", nextTabIndex);
      else el.removeAttribute("tabindex");
      slot.lastTabIndex = nextTabIndex;
    }

    let cls = "ut-header-cell";
    if (col.fixed === "left") {
      cls += " is-fixed-left";
      if (isLastLeftFixed) cls += " is-fixed-left-last";
    } else if (col.fixed === "right") {
      cls += " is-fixed-right";
      if (isFirstRightFixed) cls += " is-fixed-right-first";
    } else if (isBeforeFixedRight) {
      cls += " is-before-fixed-right";
    }

    const editIconCfg = col.editIcon;
    const isDefaultTitleCell = col.def.type !== "checkbox" && !col.def.headerRenderer;
    const showEditIcon =
      isDefaultTitleCell &&
      (editIconCfg === true || (isString(editIconCfg) && editIconCfg.length > 0));
    if (showEditIcon) cls += " is-editable";
    if (col.sortable) cls += " is-sortable";
    if (col.filter) cls += " is-filterable";
    if (isFiltered) cls += " is-filtered";
    if (col.def.type === "checkbox" || col.def.type === "radio") cls += " ut-header-cell--selector";
    else if (col.def.type === "seq") cls += " ut-header-cell--seq";
    if (sortOrder === "asc") cls += " is-sort-asc";
    else if (sortOrder === "desc") cls += " is-sort-desc";
    if (col.align === "center" || (!col.align && col.def.type)) cls += " is-align-center";
    else if (col.align === "right") cls += " is-align-right";
    const headerSpec = this.getHeaderOverflowSpec?.(col);
    const headerClampLines = headerSpec && headerSpec.lines > 1 ? headerSpec.lines : 0;
    if (headerSpec?.mode === "none") {
      cls += " ut-header-cell--wrap";
    } else if (headerClampLines > 1) {
      cls += " ut-header-cell--clamp";
    }
    if (this.activeResizeColId === col.colId) cls += " is-resizing";

    const params: HeaderRenderParams<Row> = {
      column: col.def,
      colId: col.colId,
      sortOrder,
      grid: this.grid,
    };

    if (this.headerCellClassName) {
      const extra = this.headerCellClassName(params);
      if (extra) cls += ` ${extra}`;
    }

    if (el.className !== cls) {
      el.className = cls;
    }
    if (slot.lastClampLines !== headerClampLines) {
      if (headerClampLines > 1) {
        el.style.setProperty("--ut-line-clamp", String(headerClampLines));
      } else {
        el.style.removeProperty("--ut-line-clamp");
      }
      slot.lastClampLines = headerClampLines;
    }

    if (col.def.type === "checkbox") {
      this.unmountSlot(slot);
      if (slot.customHost) slot.customHost.style.display = "none";
      if (slot.editIconEl) slot.editIconEl.style.display = "none";
      slot.titleEl.style.display = "none";
      if (!slot.checkboxHitEl || !slot.checkboxEl) {
        const hitLabel = document.createElement("label");
        hitLabel.className = "ut-selector-hit";
        hitLabel.dataset.gridInteractive = "1";
        hitLabel.addEventListener("click", (e) => e.stopPropagation());

        const input = document.createElement("input");
        input.type = "checkbox";
        input.className = "ut-checkbox-input";
        input.setAttribute("aria-label", col.def.title || "全选");
        input.addEventListener("change", () => {
          if (input.disabled) {
            input.checked = false;
            input.indeterminate = false;
            return;
          }
          this.onToggleAllSelection?.();
        });
        hitLabel.appendChild(input);
        slot.checkboxHitEl = hitLabel;
        slot.checkboxEl = input;
        el.insertBefore(hitLabel, slot.titleEl);
      }
      slot.checkboxHitEl.style.display = "flex";
      slot.checkboxHitEl.classList.toggle("is-disabled", selectionHeaderDisabled);
      slot.checkboxEl.disabled = selectionHeaderDisabled;
      slot.checkboxEl.checked = !selectionHeaderDisabled && selectionHeaderState === "all";
      slot.checkboxEl.indeterminate =
        !selectionHeaderDisabled && selectionHeaderState === "indeterminate";
    } else if (col.def.headerRenderer) {
      if (slot.checkboxHitEl) slot.checkboxHitEl.style.display = "none";
      if (slot.editIconEl) slot.editIconEl.style.display = "none";
      slot.titleEl.style.display = "none";
      if (!slot.customHost) {
        slot.customHost = document.createElement("div");
        slot.customHost.className = "ut-header-custom";
        el.insertBefore(slot.customHost, slot.titleEl);
      }
      slot.customHost.style.display = "";
      const canReuse =
        slot.mountedAdapter === col.def.headerRenderer &&
        (slot.mountedKey === col.colId ||
          Boolean(col.def.headerRenderer.reuseOnRecycle && col.def.headerRenderer.update));
      if (canReuse) {
        slot.mountedKey = col.colId;
        col.def.headerRenderer.update?.(slot.customHost, params);
      } else {
        this.unmountSlot(slot);
        if (this.destroyed) return;
        slot.mountedKey = col.colId;
        slot.mountedAdapter = col.def.headerRenderer;
        col.def.headerRenderer.mount(slot.customHost, params);
      }
    } else {
      this.unmountSlot(slot);
      if (slot.checkboxHitEl) slot.checkboxHitEl.style.display = "none";
      if (slot.customHost) slot.customHost.style.display = "none";
      slot.titleEl.style.display = "";
      const titleText =
        col.def.type === "seq" ? col.def.title || "#" : (col.def.title ?? "");
      if (slot.titleNode.nodeValue !== titleText) {
        slot.titleNode.nodeValue = titleText;
      }
      if (showEditIcon) {
        if (!slot.editIconEl) {
          const iconEl = document.createElement("span");
          iconEl.className = "ut-header-edit-icon";
          iconEl.innerHTML = EDIT_SVG_PATH;
          slot.editIconEl = iconEl;
          slot.titleEl.insertBefore(iconEl, slot.titleNode);
        }
        slot.editIconEl.style.display = "";
        const nextEditTitle = isString(editIconCfg)
          ? editIconCfg
          : this.getLocale().editableTitle;
        if (slot.lastEditIconTitle !== nextEditTitle) {
          slot.editIconEl.title = nextEditTitle;
          slot.lastEditIconTitle = nextEditTitle;
        }
      } else if (slot.editIconEl) {
        slot.editIconEl.style.display = "none";
      }
    }

    if (col.def.titleHelp) {
      if (!slot.helpEl) {
        slot.helpEl = document.createElement("span");
        slot.helpEl.className = "ut-header-help";
        slot.helpEl.textContent = "?";
        el.appendChild(slot.helpEl);
      }
      slot.helpEl.style.display = "";
      slot.helpEl.title = col.def.titleHelp;
    } else if (slot.helpEl) {
      slot.helpEl.style.display = "none";
    }

    if (col.sortable) {
      const loc = this.getLocale();
      if (!slot.sortEl) {
        const sortBtn = document.createElement("button");
        sortBtn.type = "button";
        sortBtn.className = "ut-header-sort";
        sortBtn.dataset.utSort = "1";
        sortBtn.dataset.gridInteractive = "1";
        sortBtn.innerHTML = SORT_SVG_PATH;
        slot.sortEl = sortBtn;
        const anchor = slot.filterBtnEl ?? slot.resizerEl;
        if (anchor) {
          el.insertBefore(sortBtn, anchor);
        } else {
          el.appendChild(sortBtn);
        }
      }
      const nextSortTitle =
        sortOrder === "asc"
          ? loc.sortDesc
          : sortOrder === "desc"
            ? loc.clearSort
            : loc.sortAsc;
      slot.sortEl.title = nextSortTitle;
      slot.sortEl.setAttribute("aria-label", nextSortTitle);
      slot.sortEl.style.display = "";
    } else if (slot.sortEl) {
      slot.sortEl.style.display = "none";
    }

    if (col.filter) {
      const loc = this.getLocale();
      if (!slot.filterBtnEl) {
        const filterBtn = document.createElement("button");
        filterBtn.type = "button";
        filterBtn.className = "ut-header-filter-btn";
        filterBtn.dataset.utFilter = "1";
        filterBtn.dataset.gridInteractive = "1";
        filterBtn.innerHTML = FILTER_SVG_PATH;
        slot.filterBtnEl = filterBtn;
        if (slot.resizerEl) {
          el.insertBefore(filterBtn, slot.resizerEl);
        } else {
          el.appendChild(filterBtn);
        }
      }
      slot.filterBtnEl.title = loc.filterTitle;
      slot.filterBtnEl.setAttribute("aria-label", loc.filterTitle);
      slot.filterBtnEl.style.display = "";
      slot.filterBtnEl.classList.toggle("is-active", isFiltered);
    } else if (slot.filterBtnEl) {
      slot.filterBtnEl.style.display = "none";
    }

    if (col.resizable) {
      if (!slot.resizerEl) {
        slot.resizerEl = document.createElement("div");
        slot.resizerEl.className = "ut-col-resizer";
        slot.resizerEl.dataset.utResizer = "1";
        el.appendChild(slot.resizerEl);
      }
      slot.resizerEl.style.display = "";
      slot.resizerEl.classList.toggle("is-resizing", this.activeResizeColId === col.colId);
    } else if (slot.resizerEl) {
      slot.resizerEl.style.display = "none";
    }
  }

  private syncGroupSlots(
    pool: PooledHeaderGroupCell[],
    groups: readonly HeaderGroupCell<Row>[],
    parentEl: HTMLElement,
    trackOffset: number,
    zoneEdge?: { kind: "left" | "center" | "right"; colCount?: number },
  ): void {
    while (pool.length < groups.length) {
      const el = document.createElement("div");
      el.className = "ut-header-group-cell";
      el.setAttribute("role", "columnheader");
      const titleEl = document.createElement("span");
      titleEl.className = "ut-header-title";
      const titleNode = document.createTextNode("");
      titleEl.appendChild(titleNode);
      el.appendChild(titleEl);
      parentEl.appendChild(el);
      pool.push({
        el,
        titleEl,
        titleNode,
        helpEl: null,
        visible: true,
        lastGridColumn: "",
        lastGridRow: "",
        lastTitle: "",
      });
    }

    for (let i = 0; i < pool.length; i++) {
      const slot = pool[i]!;
      const group = groups[i];
      if (!group) {
        if (slot.visible) {
          slot.el.style.display = "none";
          slot.visible = false;
        }
        continue;
      }
      if (!slot.visible) {
        slot.el.style.display = "";
        slot.visible = true;
      }
      slot.el.dataset.groupId = group.id;
      const alignCls = group.align ? ` is-align-${group.align}` : " is-align-center";
      let edgeCls = "";
      if (zoneEdge) {
        if (zoneEdge.kind === "right" && group.startIndex === 0) {
          edgeCls += " is-right-zone-first";
        }
        if (
          zoneEdge.colCount !== undefined &&
          group.startIndex + group.colSpan >= zoneEdge.colCount
        ) {
          edgeCls += zoneEdge.kind === "left" ? " is-left-zone-last" : " is-zone-last";
        }
      }
      const cls = `ut-header-group-cell${alignCls}${edgeCls}`;
      if (slot.el.className !== cls) {
        slot.el.className = cls;
      }
      const gridCol = `${trackOffset + group.startIndex} / span ${group.colSpan}`;
      if (slot.lastGridColumn !== gridCol) {
        slot.el.style.gridColumn = gridCol;
        slot.lastGridColumn = gridCol;
      }
      const gridRow = `${group.level + 1} / span 1`;
      if (slot.lastGridRow !== gridRow) {
        slot.el.style.gridRow = gridRow;
        slot.lastGridRow = gridRow;
      }
      if (slot.lastTitle !== group.title) {
        slot.titleNode.nodeValue = group.title;
        slot.lastTitle = group.title;
      }
      if (group.titleHelp) {
        if (!slot.helpEl) {
          slot.helpEl = document.createElement("span");
          slot.helpEl.className = "ut-header-help";
          slot.helpEl.textContent = "?";
          slot.el.appendChild(slot.helpEl);
        }
        slot.helpEl.style.display = "";
        slot.helpEl.title = group.titleHelp;
      } else if (slot.helpEl) {
        slot.helpEl.style.display = "none";
      }
    }
  }

  private applySlotGridPlacement(
    slot: PooledHeaderCell<Row>,
    col: LayoutColumn<Row>,
    trackIndex: number,
    maxHeaderDepth: number,
    grouped: boolean,
  ): void {
    const nextCol = grouped ? `${trackIndex} / span 1` : "";
    const nextRow = grouped ? `${col.headerAncestors.length + 1} / ${maxHeaderDepth + 1}` : "";
    if (slot.lastGridColumn !== nextCol) {
      slot.el.style.gridColumn = nextCol;
      slot.lastGridColumn = nextCol;
    }
    if (slot.lastGridRow !== nextRow) {
      slot.el.style.gridRow = nextRow;
      slot.lastGridRow = nextRow;
    }
  }

  /**
   * 渲染表头区间（同时支持平铺单层与多级分组表头横向虚拟化）。
   */
  render(params: {
    totalWidth: number;
    leftCols: readonly LayoutColumn<Row>[];
    centerCols: readonly LayoutColumn<Row>[];
    rightCols: readonly LayoutColumn<Row>[];
    startCol: number;
    endCol: number;
    leftSpacerWidth: number;
    rightSpacerWidth: number;
    sorts: readonly SortItem[];
    activeFilterColIds?: ReadonlySet<string>;
    selectionHeaderState: "none" | "indeterminate" | "all";
    selectionHeaderDisabled?: boolean;
    maxHeaderDepth?: number;
    leftGroups?: readonly HeaderGroupCell<Row>[];
    centerGroups?: readonly HeaderGroupCell<Row>[];
    rightGroups?: readonly HeaderGroupCell<Row>[];
  }): void {
    if (this.destroyed) return;
    const {
      totalWidth,
      leftCols,
      centerCols,
      rightCols,
      startCol,
      endCol,
      leftSpacerWidth,
      rightSpacerWidth,
      sorts,
      activeFilterColIds,
      selectionHeaderState,
      selectionHeaderDisabled = false,
      maxHeaderDepth = 1,
      leftGroups = [],
      centerGroups = [],
      rightGroups = [],
    } = params;

    const grouped = maxHeaderDepth > 1;
    const widthPx = `${totalWidth}px`;
    if (this.rowEl.style.width !== widthPx) {
      this.rowEl.style.width = widthPx;
    }
    if (this.isGroupedLayout !== grouped) {
      this.isGroupedLayout = grouped;
      this.rowEl.classList.toggle("ut-header-row--grouped", grouped);
      this.centerZoneEl.classList.toggle("ut-header-center--grouped", grouped);
      if (!grouped) {
        this.leftFixedEl.style.display = "";
        this.leftFixedEl.style.gridTemplateRows = "";
        this.leftFixedEl.style.gridTemplateColumns = "";
        this.centerZoneEl.style.gridTemplateRows = "";
        this.centerZoneEl.style.gridTemplateColumns = "";
        this.rightFixedEl.style.display = "";
        this.rightFixedEl.style.gridTemplateRows = "";
        this.rightFixedEl.style.gridTemplateColumns = "";
        this.leftSpacer.style.display = "";
        this.leftSpacer.style.gridColumn = "";
        this.leftSpacer.style.gridRow = "";
        this.rightSpacer.style.display = "";
        this.rightSpacer.style.gridColumn = "";
        this.rightSpacer.style.gridRow = "";
        this.lastRowTemplate = "";
        this.lastLeftGridCols = "";
        this.lastCenterGridCols = "";
        this.lastRightGridCols = "";
        this.lastLeftFixedDisplay = "";
        this.lastRightFixedDisplay = "";
        this.lastLeftSpacerGrid = "";
        this.lastRightSpacerGrid = "";
      }
    }

    const rowTemplate = grouped
      ? `repeat(${maxHeaderDepth - 1}, var(--ut-header-group-height, 32px)) minmax(var(--ut-header-height), 1fr)`
      : "";

    const sortMap = new Map<string, "asc" | "desc">();
    for (let i = 0; i < sorts.length; i++) {
      sortMap.set(sorts[i]!.colId, sorts[i]!.order);
    }

    const nextLeftDisplay = leftCols.length > 0 ? (grouped ? "grid" : "") : "none";
    if (this.lastLeftFixedDisplay !== nextLeftDisplay) {
      this.leftFixedEl.style.display = nextLeftDisplay;
      this.lastLeftFixedDisplay = nextLeftDisplay;
    }
    if (grouped && leftCols.length > 0) {
      if (this.leftFixedEl.style.gridTemplateRows !== rowTemplate) {
        this.leftFixedEl.style.gridTemplateRows = rowTemplate;
      }
      const nextLeftCols = leftCols.map((c) => `${c.width}px`).join(" ");
      if (this.lastLeftGridCols !== nextLeftCols) {
        this.leftFixedEl.style.gridTemplateColumns = nextLeftCols;
        this.lastLeftGridCols = nextLeftCols;
      }
    }
    this.syncFixedSlots(this.leftSlots, leftCols.length, this.leftFixedEl);
    if (this.destroyed) return;
    for (let i = 0; i < leftCols.length; i++) {
      const col = leftCols[i]!;
      const slot = this.leftSlots[i]!;
      this.bindSlot(
        slot,
        col,
        sortMap.get(col.colId) ?? null,
        Boolean(activeFilterColIds?.has(col.colId)),
        selectionHeaderState,
        selectionHeaderDisabled,
        i === leftCols.length - 1,
        false,
        false,
        i + 1,
      );
      if (this.destroyed) return;
      this.applySlotGridPlacement(slot, col, i + 1, maxHeaderDepth, grouped);
    }
    this.syncGroupSlots(
      this.leftGroupSlots,
      grouped ? leftGroups : [],
      this.leftFixedEl,
      1,
      { kind: "left", colCount: leftCols.length },
    );

    const centerCount = endCol >= startCol ? endCol - startCol + 1 : 0;
    const neededColIds = new Set<string>();
    for (let i = 0; i < centerCount; i++) {
      neededColIds.add(centerCols[startCol + i]!.colId);
    }

    for (const [colId, slot] of this.centerByColId) {
      if (!neededColIds.has(colId)) {
        this.centerByColId.delete(colId);
        if (!slot.mountedAdapter?.reuseOnRecycle) {
          this.unmountSlot(slot);
          if (this.destroyed) return;
        }
        slot.el.style.display = "none";
        slot.el.setAttribute("aria-hidden", "true");
        delete slot.el.dataset.colId;
        slot.visible = false;
        this.freeCenterSlots.push(slot);
      }
    }

    const orderedCenterSlots: PooledHeaderCell<Row>[] = [];
    for (let i = 0; i < centerCount; i++) {
      const col = centerCols[startCol + i]!;
      let slot = this.centerByColId.get(col.colId);
      if (!slot) {
        slot = this.freeCenterSlots.pop();
        if (!slot) {
          slot = this.createSlot();
          this.allCenterSlots.push(slot);
          this.centerZoneEl.insertBefore(slot.el, this.rightSpacer);
        }
        if (!slot.visible) {
          slot.el.style.display = "";
          slot.el.removeAttribute("aria-hidden");
          slot.visible = true;
        }
        this.centerByColId.set(col.colId, slot);
      }
      orderedCenterSlots.push(slot);
      this.bindSlot(
        slot,
        col,
        sortMap.get(col.colId) ?? null,
        Boolean(activeFilterColIds?.has(col.colId)),
        selectionHeaderState,
        selectionHeaderDisabled,
        false,
        false,
        rightCols.length > 0 && startCol + i === centerCols.length - 1,
        leftCols.length + startCol + i + 1,
      );
      if (this.destroyed) return;
    }

    let anchor: Node = this.rightSpacer;
    for (let i = centerCount - 1; i >= 0; i--) {
      const slot = orderedCenterSlots[i]!;
      if (nextVisibleSibling(slot.el) !== anchor) {
        this.centerZoneEl.insertBefore(slot.el, anchor);
      }
      anchor = slot.el;
    }

    const leftPx = `${leftSpacerWidth}px`;
    if (this.leftSpacer.style.flexBasis !== leftPx) {
      this.leftSpacer.style.flexBasis = leftPx;
      this.leftSpacer.style.width = leftPx;
    }
    const rightPx = `${rightSpacerWidth}px`;
    if (this.rightSpacer.style.flexBasis !== rightPx) {
      this.rightSpacer.style.flexBasis = rightPx;
      this.rightSpacer.style.width = rightPx;
    }

    if (grouped) {
      const tracks: string[] = [];
      let centerColOffset = 1;
      if (leftSpacerWidth > 0) {
        tracks.push(leftPx);
        const nextGrid = `1 / ${maxHeaderDepth + 1}`;
        if (this.lastLeftSpacerGrid !== nextGrid) {
          this.leftSpacer.style.display = "";
          this.leftSpacer.style.gridColumn = "1 / span 1";
          this.leftSpacer.style.gridRow = nextGrid;
          this.lastLeftSpacerGrid = nextGrid;
        }
        centerColOffset = 2;
      } else if (this.lastLeftSpacerGrid !== "none") {
        this.leftSpacer.style.display = "none";
        this.lastLeftSpacerGrid = "none";
      }

      for (let i = 0; i < centerCount; i++) {
        const col = centerCols[startCol + i]!;
        tracks.push(`${col.width}px`);
        this.applySlotGridPlacement(
          orderedCenterSlots[i]!,
          col,
          centerColOffset + i,
          maxHeaderDepth,
          true,
        );
      }

      if (rightSpacerWidth > 0) {
        tracks.push(rightPx);
        const nextCol = `${centerColOffset + centerCount} / span 1`;
        const nextRow = `1 / ${maxHeaderDepth + 1}`;
        const nextKey = `${nextCol}|${nextRow}`;
        if (this.lastRightSpacerGrid !== nextKey) {
          this.rightSpacer.style.display = "";
          this.rightSpacer.style.gridColumn = nextCol;
          this.rightSpacer.style.gridRow = nextRow;
          this.lastRightSpacerGrid = nextKey;
        }
      } else if (this.lastRightSpacerGrid !== "none") {
        this.rightSpacer.style.display = "none";
        this.lastRightSpacerGrid = "none";
      }

      if (this.lastRowTemplate !== rowTemplate) {
        this.centerZoneEl.style.gridTemplateRows = rowTemplate;
        this.lastRowTemplate = rowTemplate;
      }
      const nextCenterCols = tracks.length > 0 ? tracks.join(" ") : "0px";
      if (this.lastCenterGridCols !== nextCenterCols) {
        this.centerZoneEl.style.gridTemplateColumns = nextCenterCols;
        this.lastCenterGridCols = nextCenterCols;
      }
      this.syncGroupSlots(
        this.centerGroupSlots,
        centerGroups,
        this.centerZoneEl,
        centerColOffset,
        rightCols.length > 0 && endCol === centerCols.length - 1
          ? { kind: "center", colCount: centerCount }
          : undefined,
      );
    } else {
      for (let i = 0; i < centerCount; i++) {
        this.applySlotGridPlacement(
          orderedCenterSlots[i]!,
          centerCols[startCol + i]!,
          1,
          1,
          false,
        );
      }
      this.syncGroupSlots(this.centerGroupSlots, [], this.centerZoneEl, 1);
    }

    const nextRightDisplay = rightCols.length > 0 ? (grouped ? "grid" : "") : "none";
    if (this.lastRightFixedDisplay !== nextRightDisplay) {
      this.rightFixedEl.style.display = nextRightDisplay;
      this.lastRightFixedDisplay = nextRightDisplay;
    }
    if (grouped && rightCols.length > 0) {
      if (this.rightFixedEl.style.gridTemplateRows !== rowTemplate) {
        this.rightFixedEl.style.gridTemplateRows = rowTemplate;
      }
      const nextRightCols = rightCols.map((c) => `${c.width}px`).join(" ");
      if (this.lastRightGridCols !== nextRightCols) {
        this.rightFixedEl.style.gridTemplateColumns = nextRightCols;
        this.lastRightGridCols = nextRightCols;
      }
    }
    this.syncFixedSlots(this.rightSlots, rightCols.length, this.rightFixedEl);
    if (this.destroyed) return;
    for (let i = 0; i < rightCols.length; i++) {
      const col = rightCols[i]!;
      const slot = this.rightSlots[i]!;
      this.bindSlot(
        slot,
        col,
        sortMap.get(col.colId) ?? null,
        Boolean(activeFilterColIds?.has(col.colId)),
        selectionHeaderState,
        selectionHeaderDisabled,
        false,
        i === 0,
        false,
        leftCols.length + centerCols.length + i + 1,
      );
      if (this.destroyed) return;
      this.applySlotGridPlacement(slot, col, i + 1, maxHeaderDepth, grouped);
    }
    this.syncGroupSlots(
      this.rightGroupSlots,
      grouped ? rightGroups : [],
      this.rightFixedEl,
      1,
      { kind: "right", colCount: rightCols.length },
    );
  }

  private readonly handleClick = (event: MouseEvent): void => {
    if (performance.now() - this.lastResizeEndTime < 200) return;
    const target = event.target as HTMLElement | null;
    if (!target) return;
    if (target.closest("[data-ut-resizer]")) return;
    const filterBtn = target.closest<HTMLElement>("[data-ut-filter]");
    const sortBtn = target.closest<HTMLElement>("[data-ut-sort]");
    const cellEl = target.closest<HTMLElement>(".ut-header-cell");
    const colId = cellEl?.dataset.colId;
    if (!colId) return;
    if (filterBtn) {
      event.stopPropagation();
      this.onFilterClick?.(colId, filterBtn);
      return;
    }
    if (sortBtn && this.onSortClick) {
      event.stopPropagation();
      this.onSortClick(colId, event.shiftKey);
    }
  };

  private readonly handlePointerDown = (event: PointerEvent): void => {
    const target = event.target as HTMLElement | null;
    const resizer = target?.closest<HTMLElement>("[data-ut-resizer]");
    if (!resizer || !this.onColumnResize) return;

    const cellEl = resizer.closest<HTMLElement>(".ut-header-cell");
    const colId = cellEl?.dataset.colId;
    if (!cellEl || !colId) return;

    event.preventDefault();
    event.stopPropagation();

    this.activeResizeCleanup?.();

    // 按下时一次性读取全部几何信息，拖拽过程中零布局读取、零列宽写入、零表体重绘
    const startX = event.clientX;
    const cellRect = cellEl.getBoundingClientRect();
    const startWidth = Math.round(cellRect.width);
    const minWidth = this.getColumnMinWidth?.(colId) ?? 40;
    const isRightFixed = cellEl.classList.contains("is-fixed-right");
    const startEdge = isRightFixed ? cellRect.left : cellRect.right;
    const rootEl = this.headerEl.closest<HTMLElement>(".ut-root");
    if (!rootEl) return;
    const rootRect = rootEl.getBoundingClientRect();
    const originX = rootRect.left + rootEl.clientLeft;
    const maxGuideX = rootEl.clientWidth - 2;

    this.activeResizeColId = colId;
    document.body.classList.add("ut-resizing-col");
    resizer.classList.add("is-resizing");
    cellEl.classList.add("is-resizing");

    const guideEl = document.createElement("div");
    guideEl.className = "ut-resize-guide";
    const badgeEl = document.createElement("span");
    badgeEl.className = "ut-resize-badge";
    const badgeText = document.createTextNode(`${startWidth}px`);
    badgeEl.appendChild(badgeText);
    guideEl.appendChild(badgeEl);
    rootEl.appendChild(guideEl);

    let nextWidth = startWidth;
    let pendingClientX = startX;
    let frameId: number | null = null;

    /** 按指针 X 计算夹紧后的预览宽度，并仅通过 transform 移动辅助线 */
    const paintGuide = (): void => {
      frameId = null;
      const delta = pendingClientX - startX;
      nextWidth = Math.max(minWidth, Math.round(isRightFixed ? startWidth - delta : startWidth + delta));
      const edge = isRightFixed ? startEdge - (nextWidth - startWidth) : startEdge + (nextWidth - startWidth);
      const guideX = Math.max(0, Math.min(maxGuideX, Math.round(edge - originX) - 1));
      guideEl.style.transform = `translate3d(${guideX}px, 0, 0)`;
      badgeText.nodeValue = `${nextWidth}px`;
    };
    paintGuide();

    const onMove = (moveEvent: PointerEvent): void => {
      pendingClientX = moveEvent.clientX;
      if (frameId === null) frameId = requestAnimationFrame(paintGuide);
    };

    /** 结束拖拽并按需一次性提交列宽
     * @param commit 为 true 时提交最终宽度，Esc 取消时为 false
     */
    const finish = (commit: boolean): void => {
      if (frameId !== null) {
        cancelAnimationFrame(frameId);
        frameId = null;
        if (commit) paintGuide();
      }
      this.lastResizeEndTime = performance.now();
      this.activeResizeColId = null;
      document.body.classList.remove("ut-resizing-col");
      resizer.classList.remove("is-resizing");
      cellEl.classList.remove("is-resizing");
      guideEl.remove();
      document.removeEventListener("pointermove", onMove);
      document.removeEventListener("pointerup", onUp);
      document.removeEventListener("pointercancel", onCancel);
      document.removeEventListener("keydown", onKeyDown, true);
      this.activeResizeCleanup = null;
      if (commit && nextWidth !== startWidth) {
        this.onColumnResize?.(colId, nextWidth);
      }
    };
    const onUp = (): void => finish(true);
    const onCancel = (): void => finish(false);
    const onKeyDown = (keyEvent: KeyboardEvent): void => {
      if (keyEvent.key !== "Escape") return;
      keyEvent.preventDefault();
      keyEvent.stopPropagation();
      finish(false);
    };

    this.activeResizeCleanup = onCancel;
    document.addEventListener("pointermove", onMove);
    document.addEventListener("pointerup", onUp);
    document.addEventListener("pointercancel", onCancel);
    document.addEventListener("keydown", onKeyDown, true);
  };

  /** 统计当前正在显示的活跃表头格数量 */
  getActiveHeaderCount(): number {
    let count = 0;
    for (let i = 0; i < this.leftSlots.length; i++) if (this.leftSlots[i]!.visible) count++;
    for (let i = 0; i < this.allCenterSlots.length; i++) {
      if (this.allCenterSlots[i]!.visible) count++;
    }
    for (let i = 0; i < this.rightSlots.length; i++) if (this.rightSlots[i]!.visible) count++;
    return count;
  }

  /** 销毁表头渲染器与拖拽监听 */
  destroy(): void {
    this.destroyed = true;
    this.rowResizeObserver?.disconnect();
    this.rowResizeObserver = null;
    this.activeResizeCleanup?.();
    this.rowEl.removeEventListener("pointerdown", this.handlePointerDown);
    this.rowEl.removeEventListener("click", this.handleClick);
    let firstError: unknown;
    let hasError = false;
    const unmountList = (slots: readonly PooledHeaderCell<Row>[]): void => {
      for (let i = 0; i < slots.length; i++) {
        try {
          this.unmountSlot(slots[i]!);
        } catch (err) {
          if (!hasError) {
            hasError = true;
            firstError = err;
          }
        }
      }
    };
    unmountList(this.leftSlots);
    unmountList(this.allCenterSlots);
    unmountList(this.rightSlots);
    this.leftSlots.length = 0;
    this.rightSlots.length = 0;
    this.centerByColId.clear();
    this.freeCenterSlots.length = 0;
    this.allCenterSlots.length = 0;
    this.leftGroupSlots.length = 0;
    this.centerGroupSlots.length = 0;
    this.rightGroupSlots.length = 0;
    this.rowEl.remove();
    if (hasError) throw firstError;
  }
}

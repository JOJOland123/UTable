import type { LayoutColumn } from "../core";
import { getValueByPath, isBoolean, isNumber, isString } from "../core";
import type {
  CellContext,
  CellRenderParams,
  CustomMountAdapter,
  GridInstance,
  RowKey,
  TreeRowMeta,
} from "../core";

import { supportsBlockAlignContent, type OverflowSpec } from "./gridHelpers";

/** 单元格框选边框标记 */
export interface CellRangeFlags {
  inRange: boolean;
  isFocus: boolean;
  top: boolean;
  right: boolean;
  bottom: boolean;
  left: boolean;
}

/** 单元格复用槽位（缓存上次 DOM 属性以跳过冗余写入） */
interface PooledCellSlot<Row> {
  el: HTMLDivElement;
  textEl: HTMLSpanElement | null;
  textNode: Text | null;
  selectorInput: HTMLInputElement | null;
  selectorLabel: HTMLLabelElement | null;
  selectorSlotHost: HTMLDivElement | null;
  expandBtn: HTMLButtonElement | null;
  expandSpacer: HTMLSpanElement | null;
  dragBtn: HTMLButtonElement | null;
  lastExpanded: boolean | null;
  lastSpanHidden: boolean;
  lastSelectorType: "checkbox" | "radio" | "expand" | "drag" | null;
  lastSelectorDisabled: boolean;
  treePrefixEl: HTMLSpanElement | null;
  treeToggleBtn: HTMLButtonElement | null;
  treeSpacerEl: HTMLSpanElement | null;
  contentHost: HTMLDivElement | null;
  boundRow: Row | null;
  boundRowKey: RowKey | null;
  boundRowIndex: number;
  boundDataIndex: number;
  boundColId: string;
  boundBridge: CellRenderBridge<Row> | null;
  boundSetValue: ((field: string, value: unknown) => void) | null;
  boundSetValues: ((patch: Partial<Row>) => void) | null;
  lastRowKey: RowKey | null;
  lastColId: string;
  lastFixed: "left" | "right" | null;
  lastStickyOffset: number;
  lastClassName: string;
  lastRangeKey: string;
  lastHighlightKey: string;
  lastText: string;
  lastClampLines: number;
  hadCellError: boolean;
  hadFieldError: boolean;
  mountedKey: string | null;
  mountedAdapter: CustomMountAdapter<CellRenderParams<Row>> | null;
  mountedContainer: HTMLElement | null;
  visible: boolean;
  lastWidth: number;
  lastAriaColIndex: string;
}

const DRAG_HANDLE_SVG =
  '<svg viewBox="0 0 12 14" width="12" height="14" aria-hidden="true">' +
  '<circle cx="4" cy="3" r="1.15" fill="currentColor"/><circle cx="8" cy="3" r="1.15" fill="currentColor"/>' +
  '<circle cx="4" cy="7" r="1.15" fill="currentColor"/><circle cx="8" cy="7" r="1.15" fill="currentColor"/>' +
  '<circle cx="4" cy="11" r="1.15" fill="currentColor"/><circle cx="8" cy="11" r="1.15" fill="currentColor"/>' +
  "</svg>";

const TREE_CHEVRON_SVG =
  '<svg class="ut-tree-chevron" viewBox="0 0 12 12" width="12" height="12" aria-hidden="true">' +
  '<path d="M4.2 2.5L7.8 6L4.2 9.5" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round"/>' +
  "</svg>";

/** 单元格渲染所需的上下文构建器 */
export interface CellRenderBridge<Row> {
  gridId: string;
  grid: GridInstance<Row>;
  hasAnyErrors: () => boolean;
  getErrors: (rowKey: RowKey) => Record<string, string>;
  isRowSelected: (rowKey: RowKey) => boolean;
  isRowCheckable: (rowKey: RowKey) => boolean;
  toggleRowSelection: (rowKey: RowKey, checked: boolean) => void;
  getRadioRowKey: () => RowKey | null;
  setRadioRowKey: (rowKey: RowKey) => void;
  treeColId: string | null;
  treeIndentSize: number;
  getTreeMeta: (rowKey: RowKey) => TreeRowMeta | null;
  toggleTreeNode: (rowKey: RowKey) => void;
  isRowExpanded: (rowKey: RowKey) => boolean;
  isRowExpandable: (row: Row, dataIndex: number) => boolean;
  toggleRowExpand: (rowKey: RowKey) => void;
  getSeqStartIndex?: () => number;
  toggleGroup?: (groupKey: RowKey) => void;
  isCellCoveredBySpan?: (rowIndex: number, colId: string) => boolean;
  hasDirtyCells?: () => boolean;
  isCellDirty?: (rowKey: RowKey, colId: string) => boolean;
  hasSearchMatches?: () => boolean;
  getSearchMatchState?: (rowKey: RowKey, colId: string) => 0 | 1 | 2;
  getCrosshairColId?: () => string | null;
  getCellRangeFlags: (rowIndex: number, colId: string) => CellRangeFlags | null;
  getSpanRangeFlags?: (
    rowStart: number,
    rowEnd: number,
    colStart: number,
    colEnd: number,
  ) => CellRangeFlags | null;
  setValue: (
    row: Row,
    rowKey: RowKey,
    rowIndex: number,
    colId: string,
    field: string,
    value: unknown,
  ) => void;
  setValues: (
    row: Row,
    rowKey: RowKey,
    rowIndex: number,
    colId: string,
    patch: Partial<Row>,
  ) => void;
  cellClassName?: (params: CellContext<Row>) => string;
  cellStyle?: (params: CellContext<Row>) => Partial<CSSStyleDeclaration> | Record<string, string>;
  getCellOverflowSpec?: (col: LayoutColumn<Row>) => OverflowSpec;
}

function formatCellValue(value: unknown): string {
  if (value === null || value === undefined) return "";
  if (isString(value)) return value;
  if (isNumber(value) || isBoolean(value)) return String(value);
  return String(value);
}

function nextVisibleSibling(node: Node): Node | null {
  let cur = node.nextSibling;
  while (cur && cur instanceof HTMLElement && cur.style.display === "none") {
    cur = cur.nextSibling;
  }
  return cur;
}

/**
 * 单行单元格复用池：管理左固定分组容器、Keyed 横向虚拟化中间格池与右固定分组容器。
 * 纯文本格零对象分配、仅在值或属性变化时改写 DOM；自定义渲染格支持按 reuseOnRecycle 跨行原地更新。
 */
export class CellPool<Row = Record<string, unknown>> {
  private readonly rowEl: HTMLDivElement;
  private readonly leftFixedEl: HTMLDivElement;
  private readonly leftSpacer: HTMLDivElement;
  private readonly rightSpacer: HTMLDivElement;
  private readonly rightFixedEl: HTMLDivElement;
  private readonly leftSlots: PooledCellSlot<Row>[] = [];
  private destroyed = false;
  private readonly centerByColId = new Map<string, PooledCellSlot<Row>>();
  private readonly freeCenterSlots: PooledCellSlot<Row>[] = [];
  private readonly allCenterSlots: PooledCellSlot<Row>[] = [];
  private readonly rightSlots: PooledCellSlot<Row>[] = [];
  private lastLeftSpacerWidth = -1;
  private lastRightSpacerWidth = -1;
  private lastLeftFixedVisible = false;
  private lastRightFixedVisible = false;
  private lastCenterColsRef: readonly LayoutColumn<Row>[] | null = null;
  private lastStartCol = -1;
  private lastEndCol = -1;
  private orderedCenterSlots: PooledCellSlot<Row>[] = [];
  private readonly neededColIds = new Set<string>();

  constructor(rowEl: HTMLDivElement) {
    this.rowEl = rowEl;
    this.leftFixedEl = document.createElement("div");
    this.leftFixedEl.className = "ut-row-fixed-left";
    this.leftFixedEl.style.display = "none";

    this.leftSpacer = document.createElement("div");
    this.leftSpacer.className = "ut-x-spacer";
    this.rightSpacer = document.createElement("div");
    this.rightSpacer.className = "ut-x-spacer";

    this.rightFixedEl = document.createElement("div");
    this.rightFixedEl.className = "ut-row-fixed-right";
    this.rightFixedEl.style.display = "none";

    this.rowEl.appendChild(this.leftFixedEl);
    this.rowEl.appendChild(this.leftSpacer);
    this.rowEl.appendChild(this.rightSpacer);
    this.rowEl.appendChild(this.rightFixedEl);
  }

  private createSlot(isFixed: boolean): PooledCellSlot<Row> {
    const el = document.createElement("div");
    const className = isFixed ? "ut-cell" : "ut-cell ut-cell--center";
    el.className = className;
    return {
      el,
      textEl: null,
      textNode: null,
      selectorInput: null,
      selectorLabel: null,
      selectorSlotHost: null,
      expandBtn: null,
      expandSpacer: null,
      dragBtn: null,
      lastExpanded: null,
      lastSpanHidden: false,
      lastSelectorType: null,
      lastSelectorDisabled: false,
      treePrefixEl: null,
      treeToggleBtn: null,
      treeSpacerEl: null,
      contentHost: null,
      boundRow: null,
      boundRowKey: null,
      boundRowIndex: -1,
      boundDataIndex: -1,
      boundColId: "",
      boundBridge: null,
      boundSetValue: null,
      boundSetValues: null,
      lastRowKey: null,
      lastColId: "",
      lastFixed: null,
      lastStickyOffset: Number.NaN,
      lastClassName: className,
      lastRangeKey: "",
      lastHighlightKey: "",
      lastText: "",
      lastClampLines: 0,
      hadCellError: false,
      hadFieldError: false,
      mountedKey: null,
      mountedAdapter: null,
      mountedContainer: null,
      visible: true,
      lastWidth: -1,
      lastAriaColIndex: "",
    };
  }

  private syncCellErrors(
    slot: PooledCellSlot<Row>,
    col: LayoutColumn<Row>,
    rowKey: RowKey,
    bridge: CellRenderBridge<Row>,
  ): void {
    if (!bridge.hasAnyErrors() && !slot.hadCellError && !slot.hadFieldError) return;
    const rowErrs = bridge.getErrors(rowKey);
    const colFields = col.def.fields?.length
      ? col.def.fields
      : col.def.field
        ? [col.def.field]
        : null;

    let firstMsg = "";
    if (colFields) {
      for (let i = 0; i < colFields.length; i++) {
        const msg = rowErrs[colFields[i]!];
        if (msg) {
          firstMsg = msg;
          break;
        }
      }
    }

    const hasCellError = firstMsg !== "";
    if (hasCellError || slot.hadCellError) {
      slot.el.classList.toggle("is-invalid", hasCellError);
      if (hasCellError) {
        slot.el.dataset.errorMsg = firstMsg;
      } else {
        delete slot.el.dataset.errorMsg;
      }
      slot.hadCellError = hasCellError;
    }

    if (col.def.cellRenderer && (slot.hadFieldError || Object.keys(rowErrs).length > 0)) {
      const fieldEls = slot.el.querySelectorAll<HTMLElement>("[data-field]");
      let anyFieldErr = false;
      for (let i = 0; i < fieldEls.length; i++) {
        const fe = fieldEls[i]!;
        const fieldName = fe.dataset.field;
        const msg = fieldName ? rowErrs[fieldName] : undefined;
        const isInvalid = Boolean(msg);
        if (isInvalid) anyFieldErr = true;
        fe.classList.toggle("is-field-invalid", isInvalid);
        if (msg) {
          fe.dataset.errorMsg = msg;
        } else {
          delete fe.dataset.errorMsg;
        }
      }
      slot.hadFieldError = anyFieldErr;
    } else if (slot.hadFieldError) {
      slot.hadFieldError = false;
    }
  }

  private syncRangeClasses(
    slot: PooledCellSlot<Row>,
    rowIndex: number,
    colId: string,
    bridge: CellRenderBridge<Row>,
  ): void {
    const flags = rowIndex >= 0 && colId ? bridge.getCellRangeFlags(rowIndex, colId) : null;
    const key = flags
      ? `${flags.inRange ? 1 : 0}${flags.isFocus ? 1 : 0}${flags.top ? 1 : 0}${flags.right ? 1 : 0}${flags.bottom ? 1 : 0}${flags.left ? 1 : 0}`
      : "";
    if (slot.lastRangeKey === key) return;
    slot.lastRangeKey = key;

    const cl = slot.el.classList;
    cl.toggle("is-in-range", Boolean(flags?.inRange));
    cl.toggle("is-range-focus", Boolean(flags?.isFocus));
    cl.toggle("is-range-top", Boolean(flags?.top));
    cl.toggle("is-range-right", Boolean(flags?.right));
    cl.toggle("is-range-bottom", Boolean(flags?.bottom));
    cl.toggle("is-range-left", Boolean(flags?.left));
  }

  private syncVisualHighlights(
    slot: PooledCellSlot<Row>,
    rowKey: RowKey,
    colId: string,
    bridge: CellRenderBridge<Row>,
  ): void {
    const dirty = Boolean(bridge.hasDirtyCells?.() && bridge.isCellDirty?.(rowKey, colId));
    const matchState = bridge.hasSearchMatches?.()
      ? (bridge.getSearchMatchState?.(rowKey, colId) ?? 0)
      : 0;
    const crosshairCol = bridge.getCrosshairColId?.() ?? null;
    const isCrosshair = crosshairCol !== null && crosshairCol === colId;
    const key =
      dirty || matchState !== 0 || isCrosshair
        ? `${dirty ? 1 : 0}${matchState}${isCrosshair ? 1 : 0}`
        : "";
    if (slot.lastHighlightKey === key) return;
    slot.lastHighlightKey = key;

    const cl = slot.el.classList;
    cl.toggle("is-cell-dirty", dirty);
    cl.toggle("is-search-match", matchState > 0);
    cl.toggle("is-search-active", matchState === 2);
    cl.toggle("is-crosshair-col", isCrosshair);
  }

  private unmountSlot(slot: PooledCellSlot<Row>): void {
    const adapter = slot.mountedAdapter;
    if (!adapter) return;
    const host = slot.mountedContainer ?? slot.el;
    slot.mountedAdapter = null;
    slot.mountedKey = null;
    slot.mountedContainer = null;
    try {
      adapter.unmount?.(host);
    } finally {
      host.textContent = "";
      if (host === slot.el || host === slot.contentHost) {
        slot.textEl = null;
        slot.textNode = null;
        slot.lastText = "";
      }
    }
  }

  private syncFixedSlots(
    slots: PooledCellSlot<Row>[],
    count: number,
    parentEl: HTMLElement,
  ): void {
    while (slots.length < count) {
      const slot = this.createSlot(true);
      slots.push(slot);
      parentEl.appendChild(slot.el);
    }
    for (let i = 0; i < slots.length; i++) {
      const slot = slots[i]!;
      const shouldShow = i < count;
      if (shouldShow && !slot.visible) {
        slot.el.style.display = "";
        slot.visible = true;
      } else if (!shouldShow && slot.visible) {
        this.unmountSlot(slot);
        if (this.destroyed) return;
        slot.el.style.display = "none";
        slot.visible = false;
        slot.lastRowKey = null;
        slot.boundRowIndex = -1;
      }
    }
  }

  private ensureSlotMutators(slot: PooledCellSlot<Row>): {
    setValue: (field: string, value: unknown) => void;
    setValues: (patch: Partial<Row>) => void;
  } {
    if (!slot.boundSetValue) {
      slot.boundSetValue = (field, val) => {
        if (!slot.boundBridge || !slot.boundRow || slot.boundRowKey === null) return;
        slot.boundBridge.setValue(
          slot.boundRow,
          slot.boundRowKey,
          slot.boundDataIndex,
          slot.boundColId,
          field,
          val,
        );
      };
    }
    if (!slot.boundSetValues) {
      slot.boundSetValues = (patch) => {
        if (!slot.boundBridge || !slot.boundRow || slot.boundRowKey === null) return;
        slot.boundBridge.setValues(
          slot.boundRow,
          slot.boundRowKey,
          slot.boundDataIndex,
          slot.boundColId,
          patch,
        );
      };
    }
    return { setValue: slot.boundSetValue, setValues: slot.boundSetValues };
  }

  private bindSlot(
    slot: PooledCellSlot<Row>,
    col: LayoutColumn<Row>,
    row: Row,
    rowKey: RowKey,
    rowIndex: number,
    bridge: CellRenderBridge<Row>,
    isLastLeftFixed: boolean,
    isFirstRightFixed: boolean,
    forceUpdate: boolean,
    dataIndex = rowIndex,
    isBeforeFixedRight = false,
    ariaColIndex = 0,
  ): void {
    const el = slot.el;

    if (el.dataset.utFocusExpanded !== "1" && slot.lastWidth !== col.width) {
      const px = `${col.width}px`;
      el.style.flexBasis = px;
      el.style.width = px;
      slot.lastWidth = col.width;
    }
    if (ariaColIndex > 0) {
      const colIdxStr = String(ariaColIndex);
      if (slot.lastAriaColIndex !== colIdxStr) {
        el.setAttribute("aria-colindex", colIdxStr);
        slot.lastAriaColIndex = colIdxStr;
      }
    }

    slot.boundRow = row;
    slot.boundRowKey = rowKey;
    slot.boundRowIndex = rowIndex;
    slot.boundDataIndex = dataIndex;
    slot.boundColId = col.colId;
    slot.boundBridge = bridge;
    const nextSpanHidden = Boolean(bridge.isCellCoveredBySpan?.(rowIndex, col.colId));
    if (slot.lastSpanHidden !== nextSpanHidden) {
      el.style.visibility = nextSpanHidden ? "hidden" : "";
      slot.lastSpanHidden = nextSpanHidden;
    }

    const sameRowAndCol = slot.lastRowKey === rowKey && slot.lastColId === col.colId;
    if (sameRowAndCol && !forceUpdate) {
      this.syncRangeClasses(slot, rowIndex, col.colId, bridge);
      this.syncVisualHighlights(slot, rowKey, col.colId, bridge);
      return;
    }

    if (slot.lastColId !== col.colId) {
      el.dataset.colId = col.colId;
      slot.lastColId = col.colId;
    }

    const isSelector =
      col.def.type === "checkbox" ||
      col.def.type === "radio" ||
      col.def.type === "expand" ||
      col.def.type === "drag";
    const isSeq = col.def.type === "seq";
    const hasSelectorSlot = isSelector && Boolean(col.def.cellRenderer);
    const treeMeta = bridge.treeColId === col.colId ? bridge.getTreeMeta(rowKey) : null;
    const hasHooks = Boolean(
      bridge.cellClassName || bridge.cellStyle || col.def.cellRenderer || treeMeta,
    );

    const rawValue = isSeq
      ? dataIndex >= 0
        ? (col.def.seqStartIndex ?? bridge.getSeqStartIndex?.() ?? 1) + dataIndex
        : null
      : col.def.field
        ? getValueByPath(row, col.def.field)
        : undefined;
    const cellCtx: CellContext<Row> | null = hasHooks
      ? {
          row,
          rowKey,
          rowIndex: dataIndex,
          column: col.def,
          colId: col.colId,
          value: rawValue,
        }
      : null;

    let className = col.fixed ? "ut-cell" : "ut-cell ut-cell--center";
    if (col.fixed === "left") {
      className += isLastLeftFixed ? " is-fixed-left is-fixed-left-last" : " is-fixed-left";
    } else if (col.fixed === "right") {
      className += isFirstRightFixed ? " is-fixed-right is-fixed-right-first" : " is-fixed-right";
    } else if (isBeforeFixedRight) {
      className += " is-before-fixed-right";
    }
    const useBlockEllipsis = supportsBlockAlignContent();
    const overflowSpec: OverflowSpec = bridge.getCellOverflowSpec
      ? bridge.getCellOverflowSpec(col)
      : { mode: "tooltip", lines: 1 };
    const nextClampLines = overflowSpec.lines > 1 && !isSelector ? overflowSpec.lines : 0;
    if (overflowSpec.mode === "none" && !isSelector) {
      className +=
        useBlockEllipsis && treeMeta === null
          ? " ut-cell--text ut-cell--wrap"
          : " ut-cell--wrap";
    } else if (nextClampLines > 1) {
      className += " ut-cell--clamp";
    } else if (useBlockEllipsis && !isSelector && treeMeta === null) {
      className += " ut-cell--text";
    }
    if (isSelector) {
      className += hasSelectorSlot ? " ut-cell--selector ut-cell--selector-slot" : " ut-cell--selector";
    } else if (isSeq) {
      className += " ut-cell--seq";
    }
    if (
      col.align === "center" ||
      (!col.align && ((isSelector && !hasSelectorSlot) || isSeq))
    ) {
      className += " is-align-center";
    } else if (col.align === "right") {
      className += " is-align-right";
    }

    if (bridge.cellClassName && cellCtx) {
      const extraClass = bridge.cellClassName(cellCtx);
      if (extraClass) className += ` ${extraClass}`;
    }

    if (slot.lastClassName !== className) {
      el.className = className;
      slot.lastClassName = className;
      slot.lastRangeKey = "";
      slot.lastHighlightKey = "";
    }
    this.syncRangeClasses(slot, rowIndex, col.colId, bridge);
    this.syncVisualHighlights(slot, rowKey, col.colId, bridge);

    if (slot.lastClampLines !== nextClampLines) {
      if (nextClampLines > 1) {
        el.style.setProperty("--ut-line-clamp", String(nextClampLines));
      } else {
        el.style.removeProperty("--ut-line-clamp");
      }
      slot.lastClampLines = nextClampLines;
    }

    if (bridge.cellStyle && cellCtx) {
      Object.assign(el.style, bridge.cellStyle(cellCtx));
    }

    slot.lastRowKey = rowKey;
    slot.boundRowKey = rowKey;

    if (isSelector) {
      if (slot.treePrefixEl) {
        slot.treePrefixEl.remove();
        slot.treePrefixEl = null;
        slot.treeToggleBtn = null;
        slot.treeSpacerEl = null;
      }
      if (slot.contentHost) {
        this.unmountSlot(slot);
        slot.contentHost.remove();
        slot.contentHost = null;
      }
      if (slot.textEl) {
        slot.textEl.remove();
        slot.textEl = null;
      }
      if (slot.textNode) {
        slot.textNode.remove();
        slot.textNode = null;
        slot.lastText = "";
      }
      if (slot.mountedContainer && slot.mountedContainer !== slot.selectorSlotHost) {
        this.unmountSlot(slot);
      }
      if (slot.hadCellError || slot.hadFieldError) {
        slot.el.classList.remove("is-invalid");
        delete slot.el.dataset.errorMsg;
        slot.el.title = "";
        slot.hadCellError = false;
        slot.hadFieldError = false;
      }

      if (col.def.type === "drag") {
        if (slot.selectorLabel) {
          slot.selectorLabel.remove();
          slot.selectorLabel = null;
          slot.selectorInput = null;
        }
        if (slot.expandBtn) {
          slot.expandBtn.remove();
          slot.expandBtn = null;
          slot.lastExpanded = null;
        }
        if (slot.expandSpacer) {
          slot.expandSpacer.remove();
          slot.expandSpacer = null;
        }
        if (slot.selectorSlotHost) {
          this.unmountSlot(slot);
          slot.selectorSlotHost.remove();
          slot.selectorSlotHost = null;
        }
        if (slot.lastSelectorType !== "drag" || !slot.dragBtn) {
          slot.el.textContent = "";
          slot.lastSelectorType = "drag";
          const btn = document.createElement("button");
          btn.type = "button";
          btn.className = "ut-drag-handle";
          btn.dataset.utRowDragHandle = "1";
          btn.dataset.gridInteractive = "1";
          btn.setAttribute("aria-label", "拖拽调整行顺序");
          btn.innerHTML = DRAG_HANDLE_SVG;
          slot.dragBtn = btn;
          slot.el.appendChild(btn);
        }
        return;
      }

      if (slot.dragBtn) {
        slot.dragBtn.remove();
        slot.dragBtn = null;
      }

      if (col.def.type === "expand") {
        if (slot.selectorLabel) {
          slot.selectorLabel.remove();
          slot.selectorLabel = null;
          slot.selectorInput = null;
        }
        if (slot.lastSelectorType !== "expand") {
          this.unmountSlot(slot);
          slot.el.textContent = "";
          slot.selectorSlotHost = null;
          slot.lastSelectorType = "expand";
          slot.expandBtn = null;
          slot.expandSpacer = null;
          slot.lastExpanded = null;
        }
        const canExpand = bridge.isRowExpandable(row, dataIndex);
        const isExpanded = canExpand && bridge.isRowExpanded(rowKey);
        if (canExpand) {
          if (slot.expandSpacer && slot.expandSpacer.style.display !== "none") {
            slot.expandSpacer.style.display = "none";
          }
          if (!slot.expandBtn) {
            const btn = document.createElement("button");
            btn.type = "button";
            btn.className = "ut-expand-toggle";
            btn.dataset.gridInteractive = "1";
            btn.setAttribute("aria-label", "展开或收起行详情");
            btn.innerHTML = TREE_CHEVRON_SVG;
            btn.addEventListener("click", (e) => {
              e.stopPropagation();
              if (slot.boundRowKey !== null) {
                bridge.toggleRowExpand(slot.boundRowKey);
              }
            });
            slot.expandBtn = btn;
            slot.el.appendChild(btn);
          }
          if (slot.expandBtn.style.display !== "") {
            slot.expandBtn.style.display = "";
          }
          if (slot.lastExpanded !== isExpanded) {
            slot.expandBtn.classList.toggle("is-expanded", isExpanded);
            slot.expandBtn.setAttribute("aria-expanded", String(isExpanded));
            slot.lastExpanded = isExpanded;
          }
        } else {
          if (slot.expandBtn && slot.expandBtn.style.display !== "none") {
            slot.expandBtn.style.display = "none";
          }
          if (!slot.expandSpacer) {
            const sp = document.createElement("span");
            sp.className = "ut-tree-leaf-spacer";
            slot.expandSpacer = sp;
            slot.el.appendChild(sp);
          }
          if (slot.expandSpacer.style.display !== "") {
            slot.expandSpacer.style.display = "";
          }
          slot.lastExpanded = null;
        }

        const expandRenderer = col.def.cellRenderer;
        if (expandRenderer && cellCtx) {
          if (!slot.selectorSlotHost) {
            const host = document.createElement("div");
            host.className = "ut-selector-slot";
            slot.selectorSlotHost = host;
            slot.el.appendChild(host);
          }
          const nextKey = `${String(rowKey)}:${col.colId}`;
          const mutators = this.ensureSlotMutators(slot);
          const params: CellRenderParams<Row> = {
            ...cellCtx,
            treeMeta: bridge.getTreeMeta(rowKey),
            setValue: mutators.setValue,
            setValues: mutators.setValues,
            errors: bridge.getErrors(rowKey),
            grid: bridge.grid,
          };
          const canReuse =
            slot.mountedAdapter === expandRenderer &&
            slot.mountedContainer === slot.selectorSlotHost &&
            (slot.mountedKey === nextKey || Boolean(expandRenderer.reuseOnRecycle && expandRenderer.update));
          if (canReuse) {
            slot.mountedKey = nextKey;
            expandRenderer.update?.(slot.selectorSlotHost, params);
          } else {
            this.unmountSlot(slot);
            if (this.destroyed) return;
            slot.selectorSlotHost.textContent = "";
            slot.mountedKey = nextKey;
            slot.mountedAdapter = expandRenderer;
            slot.mountedContainer = slot.selectorSlotHost;
            expandRenderer.mount(slot.selectorSlotHost, params);
          }
        } else if (slot.selectorSlotHost) {
          this.unmountSlot(slot);
          slot.selectorSlotHost.remove();
          slot.selectorSlotHost = null;
        }
        return;
      }

      if (slot.expandBtn) {
        slot.expandBtn.remove();
        slot.expandBtn = null;
        slot.lastExpanded = null;
      }
      if (slot.expandSpacer) {
        slot.expandSpacer.remove();
        slot.expandSpacer = null;
      }

      const selectorType: "checkbox" | "radio" =
        col.def.type === "radio" ? "radio" : "checkbox";
      if (!slot.selectorInput || !slot.selectorLabel || slot.lastSelectorType !== selectorType) {
        this.unmountSlot(slot);
        slot.el.textContent = "";
        slot.selectorSlotHost = null;
        const label = document.createElement("label");
        label.className = "ut-selector-hit";
        label.dataset.gridInteractive = "1";

        const input = document.createElement("input");
        input.type = selectorType;
        input.className = selectorType === "checkbox" ? "ut-checkbox-input" : "ut-radio-input";
        if (selectorType === "radio") {
          input.name = `${bridge.gridId}-radio`;
        }
        input.addEventListener("change", () => {
          if (slot.boundRowKey === null) return;
          if (slot.lastSelectorType === "checkbox") {
            bridge.toggleRowSelection(slot.boundRowKey, input.checked);
          } else if (slot.lastSelectorType === "radio" && input.checked) {
            bridge.setRadioRowKey(slot.boundRowKey);
          }
        });
        label.appendChild(input);
        slot.selectorLabel = label;
        slot.selectorInput = input;
        slot.lastSelectorType = selectorType;
        slot.lastSelectorDisabled = false;
        slot.el.appendChild(label);
      }

      const disabled = !bridge.isRowCheckable(rowKey);
      const checked =
        col.def.type === "checkbox"
          ? bridge.isRowSelected(rowKey)
          : bridge.getRadioRowKey() === rowKey;
      if (slot.selectorInput.disabled !== disabled) slot.selectorInput.disabled = disabled;
      if (slot.lastSelectorDisabled !== disabled) {
        slot.selectorLabel.classList.toggle("is-disabled", disabled);
        slot.lastSelectorDisabled = disabled;
      }
      if (slot.selectorInput.checked !== checked) slot.selectorInput.checked = checked;

      const renderer = col.def.cellRenderer;
      if (renderer && cellCtx) {
        if (!slot.selectorSlotHost) {
          const host = document.createElement("div");
          host.className = "ut-selector-slot";
          slot.selectorSlotHost = host;
          slot.el.appendChild(host);
        }
        const nextKey = `${String(rowKey)}:${col.colId}`;
        const mutators = this.ensureSlotMutators(slot);
        const params: CellRenderParams<Row> = {
          ...cellCtx,
          checked,
          disabled,
          treeMeta: bridge.getTreeMeta(rowKey),
          setValue: mutators.setValue,
          setValues: mutators.setValues,
          errors: bridge.getErrors(rowKey),
          grid: bridge.grid,
        };
        const canReuse =
          slot.mountedAdapter === renderer &&
          slot.mountedContainer === slot.selectorSlotHost &&
          (slot.mountedKey === nextKey || Boolean(renderer.reuseOnRecycle && renderer.update));
        if (canReuse) {
          slot.mountedKey = nextKey;
          renderer.update?.(slot.selectorSlotHost, params);
        } else {
          this.unmountSlot(slot);
          if (this.destroyed) return;
          slot.selectorSlotHost.textContent = "";
          slot.mountedKey = nextKey;
          slot.mountedAdapter = renderer;
          slot.mountedContainer = slot.selectorSlotHost;
          renderer.mount(slot.selectorSlotHost, params);
        }
      } else if (slot.selectorSlotHost) {
        this.unmountSlot(slot);
        slot.selectorSlotHost.remove();
        slot.selectorSlotHost = null;
      }
      return;
    }

    if (slot.selectorLabel) {
      slot.selectorLabel.remove();
      slot.selectorLabel = null;
      slot.selectorInput = null;
      slot.lastSelectorType = null;
    }
    if (slot.dragBtn) {
      slot.dragBtn.remove();
      slot.dragBtn = null;
      slot.lastSelectorType = null;
    }
    if (slot.expandBtn) {
      slot.expandBtn.remove();
      slot.expandBtn = null;
      slot.lastExpanded = null;
      slot.lastSelectorType = null;
    }
    if (slot.expandSpacer) {
      slot.expandSpacer.remove();
      slot.expandSpacer = null;
    }
    if (slot.selectorSlotHost) {
      this.unmountSlot(slot);
      slot.selectorSlotHost.remove();
      slot.selectorSlotHost = null;
    }

    // 树形前缀与内容容器管理（确保折叠按钮与自定义 cellRenderer 和谐共存）
    let renderTarget: HTMLElement = el;
    if (treeMeta !== null) {
      if (!slot.treePrefixEl) {
        this.unmountSlot(slot);
        if (slot.textEl) {
          slot.textEl.remove();
          slot.textEl = null;
        }
        if (slot.textNode) {
          slot.textNode.remove();
          slot.textNode = null;
          slot.lastText = "";
        }
        const prefix = document.createElement("span");
        prefix.className = "ut-tree-prefix";
        slot.treePrefixEl = prefix;
        el.appendChild(prefix);
      }
      const indentPx = `${treeMeta.level * bridge.treeIndentSize}px`;
      if (slot.treePrefixEl.style.paddingLeft !== indentPx) {
        slot.treePrefixEl.style.paddingLeft = indentPx;
      }

      if (treeMeta.hasChildren) {
        if (slot.treeSpacerEl && slot.treeSpacerEl.style.display !== "none") {
          slot.treeSpacerEl.style.display = "none";
        }
        if (!slot.treeToggleBtn) {
          const btn = document.createElement("button");
          btn.type = "button";
          btn.className = "ut-tree-toggle";
          btn.dataset.gridInteractive = "1";
          btn.setAttribute("aria-label", "展开或收起子节点");
          btn.innerHTML = TREE_CHEVRON_SVG;
          btn.addEventListener("click", (e) => {
            e.stopPropagation();
            if (slot.boundRowKey !== null) {
              bridge.toggleTreeNode(slot.boundRowKey);
            }
          });
          slot.treeToggleBtn = btn;
          slot.treePrefixEl.appendChild(btn);
        }
        if (slot.treeToggleBtn.style.display !== "") {
          slot.treeToggleBtn.style.display = "";
        }
        slot.treeToggleBtn.classList.toggle("is-expanded", treeMeta.isExpanded);
      } else {
        if (slot.treeToggleBtn && slot.treeToggleBtn.style.display !== "none") {
          slot.treeToggleBtn.style.display = "none";
        }
        if (!slot.treeSpacerEl) {
          const sp = document.createElement("span");
          sp.className = "ut-tree-leaf-spacer";
          slot.treeSpacerEl = sp;
          slot.treePrefixEl.appendChild(sp);
        }
        if (slot.treeSpacerEl.style.display !== "") {
          slot.treeSpacerEl.style.display = "";
        }
      }

      if (!slot.contentHost) {
        const host = document.createElement("div");
        host.className = "ut-cell-content";
        slot.contentHost = host;
        el.appendChild(host);
      }
      renderTarget = slot.contentHost;
    } else {
      if (slot.treePrefixEl) {
        slot.treePrefixEl.remove();
        slot.treePrefixEl = null;
        slot.treeToggleBtn = null;
        slot.treeSpacerEl = null;
      }
      if (col.def.cellRenderer && cellCtx && (nextClampLines > 1 || !useBlockEllipsis)) {
        // 多行省略与老内核回退挂载至块级 .ut-cell-content；现代浏览器单行与换行模式均由 .ut-cell--text 零额外 DOM 承载块级排版与省略号
        if (!slot.contentHost) {
          if (slot.mountedAdapter) {
            this.unmountSlot(slot);
          }
          if (slot.textEl) {
            slot.textEl.remove();
            slot.textEl = null;
          }
          if (slot.textNode) {
            slot.textNode.remove();
            slot.textNode = null;
            slot.lastText = "";
          }
          const host = document.createElement("div");
          host.className = "ut-cell-content";
          slot.contentHost = host;
          el.appendChild(host);
        }
        renderTarget = slot.contentHost;
      } else if (slot.contentHost) {
        this.unmountSlot(slot);
        if (slot.textEl) {
          slot.textEl.remove();
          slot.textEl = null;
        }
        if (slot.textNode) {
          slot.textNode.remove();
          slot.textNode = null;
          slot.lastText = "";
        }
        slot.contentHost.remove();
        slot.contentHost = null;
      }
    }

    const renderer = col.def.cellRenderer;
    if (renderer && cellCtx) {
      const nextKey = `${String(rowKey)}:${col.colId}`;
      const mutators = this.ensureSlotMutators(slot);
      const params: CellRenderParams<Row> = {
        ...cellCtx,
        treeMeta,
        setValue: mutators.setValue,
        setValues: mutators.setValues,
        errors: bridge.getErrors(rowKey),
        grid: bridge.grid,
      };
      const canReuse =
        slot.mountedAdapter === renderer &&
        slot.mountedContainer === renderTarget &&
        (slot.mountedKey === nextKey || Boolean(renderer.reuseOnRecycle && renderer.update));
      if (canReuse) {
        slot.mountedKey = nextKey;
        renderer.update?.(renderTarget, params);
      } else {
        this.unmountSlot(slot);
        if (this.destroyed) return;
        renderTarget.textContent = "";
        slot.textEl = null;
        slot.textNode = null;
        slot.lastText = "";
        slot.mountedKey = nextKey;
        slot.mountedAdapter = renderer;
        slot.mountedContainer = renderTarget;
        renderer.mount(renderTarget, params);
      }
      this.syncCellErrors(slot, col, rowKey, bridge);
      return;
    }

    if (slot.mountedAdapter) {
      this.unmountSlot(slot);
    }

    const text =
      isSeq && rawValue === null
        ? ""
        : col.def.formatter
          ? col.def.formatter({ value: rawValue, row, rowIndex: dataIndex })
          : formatCellValue(rawValue);

    if (nextClampLines <= 1 && (useBlockEllipsis || treeMeta !== null)) {
      if (slot.textEl) {
        slot.textEl.remove();
        slot.textEl = null;
        slot.textNode = null;
        slot.lastText = "";
      }
      if (!slot.textNode || slot.textNode.parentNode !== renderTarget) {
        slot.textNode?.remove();
        const tn = document.createTextNode(text);
        renderTarget.appendChild(tn);
        slot.textNode = tn;
        slot.lastText = text;
      } else if (slot.lastText !== text) {
        slot.textNode.nodeValue = text;
        slot.lastText = text;
      }
    } else if (!slot.textEl || slot.textEl.parentNode !== renderTarget || !slot.textNode) {
      slot.textEl?.remove();
      slot.textNode?.remove();
      const span = document.createElement("span");
      span.className = "ut-cell-text";
      const tn = document.createTextNode(text);
      span.appendChild(tn);
      renderTarget.appendChild(span);
      slot.textEl = span;
      slot.textNode = tn;
      slot.lastText = text;
    } else if (slot.lastText !== text) {
      slot.textNode.nodeValue = text;
      slot.lastText = text;
    }
    this.syncCellErrors(slot, col, rowKey, bridge);
  }

  /** 切换通栏行与普通列单元格容器显隐 */
  setContainersVisible(visible: boolean): void {
    const disp = visible ? "" : "none";
    this.leftFixedEl.style.display = visible && this.lastLeftFixedVisible ? "" : "none";
    this.leftSpacer.style.display = disp;
    this.rightSpacer.style.display = disp;
    this.rightFixedEl.style.display = visible && this.lastRightFixedVisible ? "" : "none";
    for (const slot of this.centerByColId.values()) {
      slot.el.style.display = visible && slot.visible ? "" : "none";
    }
  }

  /** 仅原地刷新当前活跃单元格的框选高亮边界样式（零内容重建） */
  updateRangeClasses(rowIndex: number, bridge: CellRenderBridge<Row>): void {
    for (let i = 0; i < this.leftSlots.length; i++) {
      const s = this.leftSlots[i]!;
      if (s.visible && s.lastColId) this.syncRangeClasses(s, rowIndex, s.lastColId, bridge);
    }
    for (const s of this.centerByColId.values()) {
      if (s.visible && s.lastColId) this.syncRangeClasses(s, rowIndex, s.lastColId, bridge);
    }
    for (let i = 0; i < this.rightSlots.length; i++) {
      const s = this.rightSlots[i]!;
      if (s.visible && s.lastColId) this.syncRangeClasses(s, rowIndex, s.lastColId, bridge);
    }
  }

  /** 仅原地刷新当前活跃单元格的脏标/查找命中/十字高亮样式（零内容重建） */
  updateVisualHighlights(rowKey: RowKey, bridge: CellRenderBridge<Row>): void {
    for (let i = 0; i < this.leftSlots.length; i++) {
      const s = this.leftSlots[i]!;
      if (s.visible && s.lastColId) this.syncVisualHighlights(s, rowKey, s.lastColId, bridge);
    }
    for (const s of this.centerByColId.values()) {
      if (s.visible && s.lastColId) this.syncVisualHighlights(s, rowKey, s.lastColId, bridge);
    }
    for (let i = 0; i < this.rightSlots.length; i++) {
      const s = this.rightSlots[i]!;
      if (s.visible && s.lastColId) this.syncVisualHighlights(s, rowKey, s.lastColId, bridge);
    }
  }

  /**
   * 绑定并更新当前行内所有可见单元格（左固定 + 中间虚拟区 + 右固定）。
   */
  render(
    row: Row,
    rowKey: RowKey,
    rowIndex: number,
    leftCols: readonly LayoutColumn<Row>[],
    centerCols: readonly LayoutColumn<Row>[],
    rightCols: readonly LayoutColumn<Row>[],
    startCol: number,
    endCol: number,
    leftSpacerWidth: number,
    rightSpacerWidth: number,
    bridge: CellRenderBridge<Row>,
    forceUpdate: boolean,
    dataIndex = rowIndex,
  ): void {
    if (this.destroyed) return;
    const hasLeft = leftCols.length > 0;
    if (this.lastLeftFixedVisible !== hasLeft) {
      this.leftFixedEl.style.display = hasLeft ? "" : "none";
      this.lastLeftFixedVisible = hasLeft;
    }
    this.syncFixedSlots(this.leftSlots, leftCols.length, this.leftFixedEl);
    if (this.destroyed) return;
    for (let i = 0; i < leftCols.length; i++) {
      this.bindSlot(
        this.leftSlots[i]!,
        leftCols[i]!,
        row,
        rowKey,
        rowIndex,
        bridge,
        i === leftCols.length - 1,
        false,
        forceUpdate,
        dataIndex,
        false,
        i + 1,
      );
      if (this.destroyed) return;
    }

    if (this.lastLeftSpacerWidth !== leftSpacerWidth) {
      const leftPx = `${leftSpacerWidth}px`;
      this.leftSpacer.style.flexBasis = leftPx;
      this.leftSpacer.style.width = leftPx;
      this.lastLeftSpacerWidth = leftSpacerWidth;
    }

    const hasRight = rightCols.length > 0;
    const centerCount = endCol >= startCol ? endCol - startCol + 1 : 0;
    const sameCenterSlice =
      this.lastCenterColsRef === centerCols &&
      this.lastStartCol === startCol &&
      this.lastEndCol === endCol &&
      this.orderedCenterSlots.length === centerCount;

    if (sameCenterSlice) {
      // 纯纵向滚动高速路径：跳过 Set 构建、淘汰遍历与 DOM 兄弟顺序校验，零额外内存分配
      for (let i = 0; i < centerCount; i++) {
        this.bindSlot(
          this.orderedCenterSlots[i]!,
          centerCols[startCol + i]!,
          row,
          rowKey,
          rowIndex,
          bridge,
          false,
          false,
          forceUpdate,
          dataIndex,
          hasRight && startCol + i === centerCols.length - 1,
          leftCols.length + startCol + i + 1,
        );
        if (this.destroyed) return;
      }
    } else {
      const needed = this.neededColIds;
      needed.clear();
      for (let i = 0; i < centerCount; i++) {
        needed.add(centerCols[startCol + i]!.colId);
      }

      for (const [colId, slot] of this.centerByColId) {
        if (!needed.has(colId)) {
          this.centerByColId.delete(colId);
          if (!slot.mountedAdapter?.reuseOnRecycle) {
            this.unmountSlot(slot);
            if (this.destroyed) return;
          }
          slot.el.style.display = "none";
          slot.visible = false;
          slot.lastRowKey = null;
          this.freeCenterSlots.push(slot);
        }
      }

      if (this.orderedCenterSlots.length !== centerCount) {
        this.orderedCenterSlots.length = centerCount;
      }
      for (let i = 0; i < centerCount; i++) {
        const col = centerCols[startCol + i]!;
        let slot = this.centerByColId.get(col.colId);
        if (!slot) {
          slot = this.freeCenterSlots.pop();
          if (!slot) {
            slot = this.createSlot(false);
            this.allCenterSlots.push(slot);
            this.rowEl.insertBefore(slot.el, this.rightSpacer);
          }
          if (!slot.visible) {
            slot.el.style.display = "";
            slot.visible = true;
          }
          this.centerByColId.set(col.colId, slot);
        }
        this.orderedCenterSlots[i] = slot;
        this.bindSlot(
          slot,
          col,
          row,
          rowKey,
          rowIndex,
          bridge,
          false,
          false,
          forceUpdate,
          dataIndex,
          hasRight && startCol + i === centerCols.length - 1,
          leftCols.length + startCol + i + 1,
        );
        if (this.destroyed) return;
      }

      if (this.destroyed) return;
      let anchor: Node = this.rightSpacer;
      for (let i = centerCount - 1; i >= 0; i--) {
        const slot = this.orderedCenterSlots[i];
        if (!slot) continue;
        if (nextVisibleSibling(slot.el) !== anchor) {
          this.rowEl.insertBefore(slot.el, anchor);
        }
        anchor = slot.el;
      }

      this.lastCenterColsRef = centerCols;
      this.lastStartCol = startCol;
      this.lastEndCol = endCol;
    }

    if (this.lastRightSpacerWidth !== rightSpacerWidth) {
      const rightPx = `${rightSpacerWidth}px`;
      this.rightSpacer.style.flexBasis = rightPx;
      this.rightSpacer.style.width = rightPx;
      this.lastRightSpacerWidth = rightSpacerWidth;
    }

    if (this.lastRightFixedVisible !== hasRight) {
      this.rightFixedEl.style.display = hasRight ? "" : "none";
      this.lastRightFixedVisible = hasRight;
    }
    this.syncFixedSlots(this.rightSlots, rightCols.length, this.rightFixedEl);
    if (this.destroyed) return;
    for (let i = 0; i < rightCols.length; i++) {
      this.bindSlot(
        this.rightSlots[i]!,
        rightCols[i]!,
        row,
        rowKey,
        rowIndex,
        bridge,
        false,
        i === 0,
        forceUpdate,
        dataIndex,
        false,
        leftCols.length + centerCols.length + i + 1,
      );
      if (this.destroyed) return;
    }
  }

  /** 行出池回收时释放非复用挂载实例（保留 reuseOnRecycle 原生 DOM 树并重置行键） */
  releaseNonReusableMounts(): void {
    for (let i = 0; i < this.leftSlots.length; i++) {
      const s = this.leftSlots[i]!;
      if (s.mountedAdapter && !s.mountedAdapter.reuseOnRecycle) {
        this.unmountSlot(s);
        if (this.destroyed) return;
      }
      s.lastRowKey = null;
    }
    for (let i = 0; i < this.allCenterSlots.length; i++) {
      const s = this.allCenterSlots[i]!;
      if (s.mountedAdapter && !s.mountedAdapter.reuseOnRecycle) {
        this.unmountSlot(s);
        if (this.destroyed) return;
      }
      s.lastRowKey = null;
    }
    for (let i = 0; i < this.rightSlots.length; i++) {
      const s = this.rightSlots[i]!;
      if (s.mountedAdapter && !s.mountedAdapter.reuseOnRecycle) {
        this.unmountSlot(s);
        if (this.destroyed) return;
      }
      s.lastRowKey = null;
    }
  }

  /** 彻底卸载全量自定义渲染器（用于销毁清理） */
  releaseCustomMounts(): void {
    let firstError: unknown;
    let hasError = false;
    const releaseList = (slots: readonly PooledCellSlot<Row>[]): void => {
      for (let i = 0; i < slots.length; i++) {
        const s = slots[i]!;
        try {
          this.unmountSlot(s);
        } catch (err) {
          if (!hasError) {
            hasError = true;
            firstError = err;
          }
        }
        s.lastRowKey = null;
      }
    };
    releaseList(this.leftSlots);
    releaseList(this.allCenterSlots);
    releaseList(this.rightSlots);
    if (hasError) throw firstError;
  }

  /** 获取当前行指定列正在显示的单元格内容宿主元素（供 textContent 复制策略读取） */
  getCellElement(colId: string): HTMLElement | null {
    for (let i = 0; i < this.leftSlots.length; i++) {
      const s = this.leftSlots[i]!;
      if (s.visible && s.lastColId === colId) return s.contentHost ?? s.el;
    }
    const centerSlot = this.centerByColId.get(colId);
    if (centerSlot && centerSlot.visible) {
      return centerSlot.contentHost ?? centerSlot.el;
    }
    for (let i = 0; i < this.rightSlots.length; i++) {
      const s = this.rightSlots[i]!;
      if (s.visible && s.lastColId === colId) return s.contentHost ?? s.el;
    }
    return null;
  }

  /** 获取当前正在显示中的单元格数量（用于诊断面板统计） */
  getActiveCellCount(): number {
    let count = 0;
    for (let i = 0; i < this.leftSlots.length; i++) {
      if (this.leftSlots[i]!.visible) count++;
    }
    for (let i = 0; i < this.allCenterSlots.length; i++) {
      if (this.allCenterSlots[i]!.visible) count++;
    }
    for (let i = 0; i < this.rightSlots.length; i++) {
      if (this.rightSlots[i]!.visible) count++;
    }
    return count;
  }

  /** 销毁所有单元格及挂载资源 */
  destroy(): void {
    this.destroyed = true;
    try {
      this.releaseCustomMounts();
    } finally {
      this.leftSlots.length = 0;
      this.centerByColId.clear();
      this.freeCenterSlots.length = 0;
      this.allCenterSlots.length = 0;
      this.orderedCenterSlots.length = 0;
      this.neededColIds.clear();
      this.lastCenterColsRef = null;
      this.lastStartCol = -1;
      this.lastEndCol = -1;
      this.rightSlots.length = 0;
    }
  }
}

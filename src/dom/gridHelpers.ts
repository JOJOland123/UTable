import {
  clamp,
  getOrCreateAutoRowKey,
  getValueByPath,
  isArray,
  isFunction,
  isNumber,
  isObject,
  isRowKey,
} from "../core";
import type {
  CellTooltipConfig,
  ClipboardConfig,
  ColumnDef,
  ColumnModel,
  ExportMatrix,
  GridDensity,
  GridOptions,
  GridThemeTokens,
  OverflowMode,
  RowHeightMode,
  RowKey,
  SortItem,
  StickyHeaderConfig,
} from "../core";

/** 构建行主键提取函数：优先级 getRowKey > rowKey（点路径） > WeakMap 隐式稳定键 */
export function createRowKeyGetter<Row>(
  rowKey?: string,
  getRowKey?: (row: Row, index: number) => RowKey,
): (row: Row, index: number) => RowKey {
  if (getRowKey) return getRowKey;
  if (rowKey) {
    return (row, index) => {
      const val = getValueByPath(row, rowKey);
      return isRowKey(val) ? val : getOrCreateAutoRowKey(row, index);
    };
  }
  return (row, index) => getOrCreateAutoRowKey(row, index);
}

const THEME_TOKEN_VAR_MAP: ReadonlyArray<
  readonly [keyof Omit<GridThemeTokens, "customVars">, string, boolean]
> = [
  ["fontFamily", "--ut-font-family", false],
  ["fontSize", "--ut-font-size", true],
  ["bg", "--ut-bg", false],
  ["headerBg", "--ut-header-bg", false],
  ["headerTextColor", "--ut-header-text-color", false],
  ["textColor", "--ut-text-color", false],
  ["secondaryColor", "--ut-secondary-color", false],
  ["primaryColor", "--ut-primary-color", false],
  ["primaryHover", "--ut-primary-hover", false],
  ["borderColor", "--ut-border-color", false],
  ["rowBorderColor", "--ut-row-border-color", false],
  ["rowStripeBg", "--ut-row-stripe-bg", false],
  ["rowHoverBg", "--ut-row-hover-bg", false],
  ["rowSelectedBg", "--ut-row-selected-bg", false],
  ["rowMinHeight", "--ut-row-min-height", true],
  ["headerHeight", "--ut-header-height", true],
  ["cellPaddingX", "--ut-cell-padding-x", true],
  ["cellPaddingY", "--ut-cell-padding-y", true],
  ["radius", "--ut-radius", true],
];

/** 将主题样式 Token 映射写入根容器 CSS 变量，并在传 null 或更新时清除过期变量 */
export function applyThemeTokens(
  rootEl: HTMLElement,
  tokens: GridThemeTokens | null | undefined,
  appliedKeys: Set<string>,
): void {
  const nextMap = new Map<string, string>();
  if (tokens) {
    for (let i = 0; i < THEME_TOKEN_VAR_MAP.length; i++) {
      const [field, cssVar, isPx] = THEME_TOKEN_VAR_MAP[i]!;
      const raw = tokens[field];
      if (raw !== undefined) {
        nextMap.set(cssVar, isPx && isNumber(raw) ? `${raw}px` : String(raw));
      }
    }
    if (tokens.customVars) {
      for (const [key, val] of Object.entries(tokens.customVars)) {
        const cssVar = key.startsWith("--") ? key : `--${key}`;
        nextMap.set(cssVar, val);
      }
    }
  }

  for (const prevKey of appliedKeys) {
    if (!nextMap.has(prevKey)) {
      rootEl.style.removeProperty(prevKey);
      appliedKeys.delete(prevKey);
    }
  }
  for (const [cssVar, val] of nextMap) {
    rootEl.style.setProperty(cssVar, val);
    appliedKeys.add(cssVar);
  }
}

export function compareCellValues(a: unknown, b: unknown): number {
  if (a === b) return 0;
  if (a === null || a === undefined) return -1;
  if (b === null || b === undefined) return 1;
  if (isNumber(a) && isNumber(b)) return a - b;
  return String(a).localeCompare(String(b), "zh-CN");
}

export function isInteractiveElement(target: HTMLElement): boolean {
  const tag = target.tagName;
  if (tag === "INPUT" || tag === "TEXTAREA" || tag === "SELECT" || tag === "BUTTON") {
    return true;
  }
  return Boolean(
    target.closest(
      "[contenteditable], [data-grid-interactive], [data-ut-row-resizer], [data-ut-row-drag-handle]",
    ),
  );
}

export function isEditableElement(target: EventTarget | null): boolean {
  if (!(target instanceof HTMLElement)) return false;
  const tag = target.tagName;
  if (tag === "INPUT" || tag === "TEXTAREA" || tag === "SELECT") {
    return true;
  }
  return target.isContentEditable;
}

export function canDescendantScrollY(
  target: EventTarget | null,
  boundary: HTMLElement,
  deltaY: number,
): boolean {
  if (deltaY === 0 || !(target instanceof HTMLElement) || target === boundary) return false;
  if (target.classList.contains("ut-cell--text") || target.classList.contains("ut-row")) {
    return false;
  }
  let el: HTMLElement | null = target;
  while (el && el !== boundary) {
    const cl = el.classList;
    if (cl.contains("ut-row") || cl.contains("ut-body") || cl.contains("ut-canvas")) {
      break;
    }
    const isCell = cl.contains("ut-cell");
    if (isCell && !cl.contains("is-focus-expanded")) {
      break;
    }
    if (el.scrollHeight > el.clientHeight + 1) {
      const overflowY = getComputedStyle(el).overflowY;
      if (overflowY === "auto" || overflowY === "scroll") {
        const canDown = deltaY > 0 && el.scrollTop + el.clientHeight < el.scrollHeight - 1;
        const canUp = deltaY < 0 && el.scrollTop > 1;
        if (canDown || canUp) return true;
      }
    }
    if (isCell) break;
    el = el.parentElement;
  }
  return false;
}

export function isUtilityColumn<Row>(col: { def: ColumnDef<Row> } | undefined): boolean {
  return !col || Boolean(col.def.type);
}

export function normalizeClipboardConfig<Row>(
  cfg: boolean | ClipboardConfig<Row> | undefined,
): ClipboardConfig<Row> {
  return isObject(cfg)
    ? { ...cfg, enabled: cfg.enabled !== false, allowPaste: cfg.allowPaste !== false }
    : { enabled: cfg !== false, allowPaste: cfg !== false };
}

export function computeRowHeight<Row>(
  mode: RowHeightMode<Row> | undefined,
  row: Row,
  dataIndex: number,
  fallback: number,
): number {
  if (isNumber(mode)) return Math.max(1, mode);
  if (isFunction(mode)) return Math.max(1, Math.round(mode(row, dataIndex)));
  return fallback;
}

export function buildSortComparator<Row>(
  sorts: readonly SortItem[],
  columnModel: ColumnModel<Row>,
): ((rowA: Row, rowB: Row) => number) | undefined {
  if (sorts.length === 0) return undefined;
  return (rowA: Row, rowB: Row): number => {
    for (let i = 0; i < sorts.length; i++) {
      const item = sorts[i]!;
      const col = columnModel.getColumn(item.colId);
      const field = col?.def.field;
      if (!field) continue;
      const cmp = compareCellValues(getValueByPath(rowA, field), getValueByPath(rowB, field));
      if (cmp !== 0) {
        return item.order === "asc" ? cmp : -cmp;
      }
    }
    return 0;
  };
}

/** 归一化后的溢出控制策略 */
export type NormalizedOverflowMode = "none" | "ellipsis" | "tooltip";

/** 计算后的完整溢出策略（含最多显示行数） */
export interface OverflowSpec {
  mode: NormalizedOverflowMode;
  /** 0 表示不限制行数直接换行；1 表示单行省略；>= 2 表示超过指定行数才省略 */
  lines: number;
}

// 预分配常见行数的只读规格单例，消除 CellPool 热路径短生命周期对象分配
const SPEC_NONE: OverflowSpec = Object.freeze({ mode: "none", lines: 0 });
const SPEC_ELLIPSIS_1: OverflowSpec = Object.freeze({ mode: "ellipsis", lines: 1 });
const SPEC_TOOLTIP_1: OverflowSpec = Object.freeze({ mode: "tooltip", lines: 1 });
const SPEC_ELLIPSIS_2: OverflowSpec = Object.freeze({ mode: "ellipsis", lines: 2 });
const SPEC_TOOLTIP_2: OverflowSpec = Object.freeze({ mode: "tooltip", lines: 2 });
const SPEC_ELLIPSIS_3: OverflowSpec = Object.freeze({ mode: "ellipsis", lines: 3 });
const SPEC_TOOLTIP_3: OverflowSpec = Object.freeze({ mode: "tooltip", lines: 3 });

function pickStaticOverflowSpec(mode: NormalizedOverflowMode, lines: number): OverflowSpec | null {
  if (mode === "none" || lines <= 0) return SPEC_NONE;
  if (lines === 1) return mode === "ellipsis" ? SPEC_ELLIPSIS_1 : SPEC_TOOLTIP_1;
  if (lines === 2) return mode === "ellipsis" ? SPEC_ELLIPSIS_2 : SPEC_TOOLTIP_2;
  if (lines === 3) return mode === "ellipsis" ? SPEC_ELLIPSIS_3 : SPEC_TOOLTIP_3;
  return null;
}

function isTooltipGloballyDisabled<Row>(
  tooltip: boolean | CellTooltipConfig<Row> | undefined,
  forHeader: boolean,
): boolean {
  if (tooltip === false) return true;
  if (isObject(tooltip)) {
    if (tooltip.enabled === false) return true;
    if (forHeader && tooltip.includeHeader === false) return true;
  }
  return false;
}

function normalizeOverflowSpec(
  raw: OverflowMode | undefined,
  globalRaw: OverflowMode | undefined,
  tooltipDisabled: boolean,
): OverflowSpec {
  const effective = raw ?? globalRaw ?? "tooltip";
  let mode: NormalizedOverflowMode;
  let lines: number;

  if (effective === false) {
    mode = "none";
    lines = 0;
  } else if (effective === "ellipsis") {
    mode = "ellipsis";
    lines = 1;
  } else if (isNumber(effective)) {
    const safeLines = Math.floor(effective);
    if (safeLines <= 0) {
      mode = "none";
      lines = 0;
    } else {
      mode = "tooltip";
      lines = safeLines;
    }
  } else if (isObject(effective)) {
    const safeLines = isNumber(effective.lines) ? Math.max(0, Math.floor(effective.lines)) : 1;
    if (safeLines === 0) {
      mode = "none";
      lines = 0;
    } else {
      mode = effective.tooltip === false ? "ellipsis" : "tooltip";
      lines = safeLines;
    }
  } else {
    mode = "tooltip";
    lines = 1;
  }

  if (mode === "tooltip" && tooltipDisabled) {
    mode = "ellipsis";
  }
  return pickStaticOverflowSpec(mode, lines) ?? { mode, lines };
}

/** 计算数据单元格实际生效的溢出策略与省略行数 */
export function getCellOverflowSpec<Row>(
  colDef: ColumnDef<Row>,
  globalShowOverflow?: OverflowMode,
  globalTooltip?: boolean | CellTooltipConfig<Row>,
): OverflowSpec {
  return normalizeOverflowSpec(
    colDef.showOverflow,
    globalShowOverflow,
    isTooltipGloballyDisabled(globalTooltip, false),
  );
}

/** 计算数据单元格实际生效的溢出控制策略 */
export function getCellOverflowMode<Row>(
  colDef: ColumnDef<Row>,
  globalShowOverflow?: OverflowMode,
  globalTooltip?: boolean | CellTooltipConfig<Row>,
): NormalizedOverflowMode {
  return getCellOverflowSpec(colDef, globalShowOverflow, globalTooltip).mode;
}

/** 计算表头标题实际生效的溢出策略与省略行数 */
export function getHeaderOverflowSpec<Row>(
  colDef: ColumnDef<Row>,
  globalHeaderOverflow?: OverflowMode,
  globalTooltip?: boolean | CellTooltipConfig<Row>,
): OverflowSpec {
  return normalizeOverflowSpec(
    colDef.showHeaderOverflow,
    globalHeaderOverflow,
    isTooltipGloballyDisabled(globalTooltip, true),
  );
}

/** 计算表头标题实际生效的溢出控制策略 */
export function getHeaderOverflowMode<Row>(
  colDef: ColumnDef<Row>,
  globalHeaderOverflow?: OverflowMode,
  globalTooltip?: boolean | CellTooltipConfig<Row>,
): NormalizedOverflowMode {
  return getHeaderOverflowSpec(colDef, globalHeaderOverflow, globalTooltip).mode;
}

let cachedBlockAlignContentSupport: boolean | null = null;

/** 仅用于测试覆盖老版本内核回退分支，传入 null 恢复真实环境探测 */
export function setBlockAlignContentSupportForTest(val: boolean | null): void {
  cachedBlockAlignContentSupport = val;
}

/** 探测当前浏览器是否支持普通 block 容器的 `align-content: center` 垂直居中（Chrome 123+） */
export function supportsBlockAlignContent(): boolean {
  if (cachedBlockAlignContentSupport !== null) {
    return cachedBlockAlignContentSupport;
  }
  const body = globalThis.document?.body;
  if (!body) {
    return true;
  }
  const box = document.createElement("div");
  box.style.cssText =
    "position:fixed;left:-9999px;top:0;width:40px;height:40px;display:block;align-content:center;font-size:12px;line-height:12px;visibility:hidden;pointer-events:none;";
  const probe = document.createElement("span");
  probe.textContent = "A";
  box.appendChild(probe);
  body.appendChild(box);
  const boxRect = box.getBoundingClientRect();
  const probeRect = probe.getBoundingClientRect();
  box.remove();

  // 无真实布局引擎（如 happy-dom）时回退 true，避免零几何尺寸误伤现代路径测试
  const supported = boxRect.height <= 0 ? true : probeRect.top - boxRect.top > 4;
  cachedBlockAlignContentSupport = supported;
  return supported;
}

export function extractCellReadableText(
  rootEl: HTMLElement,
  opts?: { skipInteractiveControls?: boolean },
): string {
  const parts: string[] = [];
  const skipControls = Boolean(opts?.skipInteractiveControls);

  const walk = (node: Node): void => {
    if (node.nodeType === Node.TEXT_NODE) {
      const text = node.textContent?.replace(/\s+/g, " ").trim();
      if (text) parts.push(text);
      return;
    }
    if (node.nodeType !== Node.ELEMENT_NODE || node instanceof SVGElement) return;
    const el = node as HTMLElement;
    if (
      el.hidden ||
      el.style.display === "none" ||
      el.getAttribute("aria-hidden") === "true" ||
      el.classList.contains("ut-tree-prefix") ||
      el.classList.contains("ut-selector-hit")
    ) {
      return;
    }

    if (el instanceof HTMLButtonElement && skipControls) {
      return;
    }
    if (el instanceof HTMLInputElement) {
      if (skipControls) return;
      if (el.type === "checkbox" || el.type === "radio") {
        parts.push(el.checked ? "是" : "否");
      } else {
        const val = el.value.trim();
        if (val) parts.push(val);
      }
      return;
    }
    if (el instanceof HTMLTextAreaElement) {
      if (skipControls) return;
      const val = el.value.trim();
      if (val) parts.push(val);
      return;
    }
    if (el instanceof HTMLSelectElement) {
      if (skipControls) return;
      const text = el.selectedOptions[0]?.textContent?.trim() || el.value.trim();
      if (text) parts.push(text);
      return;
    }
    if (
      skipControls &&
      (el.getAttribute("role") === "combobox" ||
        el.classList.contains("el-select") ||
        el.classList.contains("el-date-editor") ||
        el.classList.contains("el-cascader") ||
        el.classList.contains("ant-select") ||
        el.classList.contains("ant-picker") ||
        el.classList.contains("ant-cascader"))
    ) {
      return;
    }

    const children = el.childNodes;
    for (let i = 0; i < children.length; i++) {
      walk(children[i]!);
    }
  };

  walk(rootEl);
  return parts.join(" ").replace(/\s+/g, " ").trim();
}

export function buildRootClassName<Row>(
  options: GridOptions<Row>,
  maximized: boolean,
  density: GridDensity = options.density ?? "default",
): string {
  const borderMode = options.border ?? "full";
  let cls = `ut-root ut-border-${borderMode}`;
  if (density === "compact") cls += " ut-density-compact";
  else if (density === "comfortable") cls += " ut-density-comfortable";
  if (options.highlightHoverRow !== false) cls += " ut-hover-row";
  if (options.alwaysShowScrollbar) cls += " ut-scrollbar-always";
  if ((options.rowGap ?? 0) > 0) cls += " ut-has-row-gap";
  if (maximized) cls += " is-maximized";
  return cls;
}

/** 计算容器最终生效高度：未显式指定 height 且启用 stickyHeader 时自动降级为 "auto" */
export function getEffectiveHeight(
  height?: number | "auto",
  stickyHeader?: boolean | StickyHeaderConfig,
): number | "auto" | undefined {
  if (height === undefined && Boolean(stickyHeader)) return "auto";
  return height;
}

export function applyContainerSize(rootEl: HTMLElement, height?: number | "auto"): void {
  rootEl.classList.toggle("ut-auto-height", height === "auto");
  if (isNumber(height)) {
    rootEl.style.height = `${height}px`;
  } else if (height === "auto") {
    rootEl.style.height = "auto";
  } else {
    rootEl.style.height = "100%";
  }
}

export function exportMatrixToCsv(matrix: ExportMatrix, filename = "utable-export.csv"): void {
  const escapeCell = (val: string | number | boolean | null | undefined): string => {
    if (val === null || val === undefined) return "";
    const raw = String(val);
    return /[,"\r\n]/.test(raw) ? `"${raw.replace(/"/g, '""')}"` : raw;
  };
  const lines = [
    matrix.headers.map(escapeCell).join(","),
    ...matrix.rows.map((r) => r.map(escapeCell).join(",")),
  ];
  const blob = new Blob([`\uFEFF${lines.join("\r\n")}`], {
    type: "text/csv;charset=utf-8;",
  });
  const url = URL.createObjectURL(blob);
  const link = document.createElement("a");
  link.href = url;
  link.download = filename;
  document.body.appendChild(link);
  link.click();
  link.remove();
  URL.revokeObjectURL(url);
}

export function moveFlatSourceRow<Row>(
  sourceRows: Row[],
  getRowKey: (row: Row, index: number) => RowKey,
  sourceKey: RowKey,
  targetKey: RowKey,
  position: "before" | "after",
): boolean {
  const srcIdx = sourceRows.findIndex((r, idx) => getRowKey(r, idx) === sourceKey);
  const tgtIdx = sourceRows.findIndex((r, idx) => getRowKey(r, idx) === targetKey);
  if (srcIdx < 0 || tgtIdx < 0 || srcIdx === tgtIdx) return false;
  const [moved] = sourceRows.splice(srcIdx, 1);
  if (!moved) return false;
  const nextTgtIdx = sourceRows.findIndex((r, idx) => getRowKey(r, idx) === targetKey);
  if (nextTgtIdx < 0) return false;
  sourceRows.splice(position === "before" ? nextTgtIdx : nextTgtIdx + 1, 0, moved);
  return true;
}

export function moveTreeSourceRow<Row>(
  sourceRows: Row[],
  getRowKey: (row: Row, index: number) => RowKey,
  childrenField: string,
  sourceKey: RowKey,
  targetKey: RowKey,
  position: "before" | "after" | "inside",
  onExpandTarget: (targetKey: RowKey) => void,
): boolean {
  let detached: Row | null = null;

  const detachNode = (list: Row[]): boolean => {
    for (let i = 0; i < list.length; i++) {
      const node = list[i]!;
      if (getRowKey(node, i) === sourceKey) {
        list.splice(i, 1);
        detached = node;
        return true;
      }
      const kids = (node as Record<string, unknown>)[childrenField];
      if (isArray(kids) && detachNode(kids as Row[])) {
        return true;
      }
    }
    return false;
  };

  const insertNode = (list: Row[]): boolean => {
    if (!detached) return false;
    for (let i = 0; i < list.length; i++) {
      const node = list[i]!;
      if (getRowKey(node, i) === targetKey) {
        if (position === "inside") {
          const obj = node as Record<string, unknown>;
          if (!isArray(obj[childrenField])) {
            obj[childrenField] = [];
          }
          (obj[childrenField] as Row[]).push(detached);
          onExpandTarget(targetKey);
        } else {
          list.splice(position === "before" ? i : i + 1, 0, detached);
        }
        return true;
      }
      const kids = (node as Record<string, unknown>)[childrenField];
      if (isArray(kids) && insertNode(kids as Row[])) {
        return true;
      }
    }
    return false;
  };

  if (!detachNode(sourceRows) || !detached) return false;
  if (!insertNode(sourceRows)) {
    sourceRows.push(detached);
    return false;
  }
  return true;
}

export function computeNormalizedRangeBounds(
  rangeAnchor: { rowIndex: number; colIndex: number } | null,
  rangeEnd: { rowIndex: number; colIndex: number } | null,
  entryCount: number,
  colCount: number,
): { minRow: number; maxRow: number; minCol: number; maxCol: number } | null {
  if (!rangeAnchor || !rangeEnd || entryCount === 0 || colCount === 0) return null;
  const maxRowIdx = entryCount - 1;
  const maxColIdx = colCount - 1;
  const r1 = clamp(rangeAnchor.rowIndex, 0, maxRowIdx);
  const r2 = clamp(rangeEnd.rowIndex, 0, maxRowIdx);
  const c1 = clamp(rangeAnchor.colIndex, 0, maxColIdx);
  const c2 = clamp(rangeEnd.colIndex, 0, maxColIdx);
  return {
    minRow: Math.min(r1, r2),
    maxRow: Math.max(r1, r2),
    minCol: Math.min(c1, c2),
    maxCol: Math.max(c1, c2),
  };
}

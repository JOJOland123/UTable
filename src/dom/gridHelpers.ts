import { clamp, getValueByPath } from "../core";
import type {
  ClipboardConfig,
  ColumnDef,
  ColumnModel,
  ExportMatrix,
  GridOptions,
  RowHeightMode,
  RowKey,
  SortItem,
} from "../core";

export function compareCellValues(a: unknown, b: unknown): number {
  if (a === b) return 0;
  if (a === null || a === undefined) return -1;
  if (b === null || b === undefined) return 1;
  if (typeof a === "number" && typeof b === "number") return a - b;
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
  if (deltaY === 0 || !(target instanceof HTMLElement)) return false;
  let el: HTMLElement | null = target;
  while (el && el !== boundary) {
    if (el.scrollHeight > el.clientHeight + 1) {
      const overflowY = getComputedStyle(el).overflowY;
      if (overflowY === "auto" || overflowY === "scroll") {
        const canDown = deltaY > 0 && el.scrollTop + el.clientHeight < el.scrollHeight - 1;
        const canUp = deltaY < 0 && el.scrollTop > 1;
        if (canDown || canUp) return true;
      }
    }
    el = el.parentElement;
  }
  return false;
}

export function isUtilityColumn<Row>(col: { def: ColumnDef<Row> } | undefined): boolean {
  return !col || col.def.type === "checkbox" || col.def.type === "radio" || col.def.type === "expand";
}

export function normalizeClipboardConfig<Row>(
  cfg: boolean | ClipboardConfig<Row> | undefined,
): ClipboardConfig<Row> {
  return typeof cfg === "object" && cfg !== null
    ? { ...cfg, enabled: cfg.enabled !== false, allowPaste: cfg.allowPaste !== false }
    : { enabled: cfg !== false, allowPaste: cfg !== false };
}

export function resolveConfiguredHeight<Row>(
  mode: RowHeightMode<Row> | undefined,
  row: Row,
  dataIndex: number,
  fallback: number,
): number {
  if (typeof mode === "number") return Math.max(1, mode);
  if (typeof mode === "function") return Math.max(1, Math.round(mode(row, dataIndex)));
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

export function extractCellReadableText(rootEl: HTMLElement): string {
  const parts: string[] = [];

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

    if (el instanceof HTMLInputElement) {
      if (el.type === "checkbox" || el.type === "radio") {
        parts.push(el.checked ? "是" : "否");
      } else {
        const val = el.value.trim();
        if (val) parts.push(val);
      }
      return;
    }
    if (el instanceof HTMLTextAreaElement) {
      const val = el.value.trim();
      if (val) parts.push(val);
      return;
    }
    if (el instanceof HTMLSelectElement) {
      const text = el.selectedOptions[0]?.textContent?.trim() || el.value.trim();
      if (text) parts.push(text);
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

export function buildRootClassName<Row>(options: GridOptions<Row>, maximized: boolean): string {
  const borderMode = options.border ?? "full";
  let cls = `ut-root ut-border-${borderMode}`;
  if (options.highlightHoverRow !== false) cls += " ut-hover-row";
  if ((options.rowGap ?? 0) > 0) cls += " ut-has-row-gap";
  if (maximized) cls += " is-maximized";
  return cls;
}

export function applyContainerSize(rootEl: HTMLElement, height?: number | "auto"): void {
  if (typeof height === "number") {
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
      if (Array.isArray(kids) && detachNode(kids as Row[])) {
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
          if (!Array.isArray(obj[childrenField])) {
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
      if (Array.isArray(kids) && insertNode(kids as Row[])) {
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

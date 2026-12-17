import type { LayoutColumn } from "../core";
import { getValueByPath } from "../core";
import type {
  CellRenderParams,
  CustomMountAdapter,
  RowKey,
  SpanMethod,
} from "../core";
import type { CellRenderBridge } from "./CellPool";
import { supportsBlockAlignContent, type OverflowSpec } from "./gridHelpers";
import type { RenderEntry } from "./RowPool";

interface SpanSlot<Row> {
  el: HTMLDivElement;
  textEl: HTMLSpanElement | null;
  textNode: Text | null;
  lastText: string;
  lastKey: string;
  lastClampLines: number;
  lastBaseClassName: string;
  lastInRange: boolean;
  mountedKey: string | null;
  mountedAdapter: CustomMountAdapter<CellRenderParams<Row>> | null;
  visible: boolean;
  boundRowStart: number;
  boundRowEnd: number;
  boundColStart: number;
  boundColEnd: number;
  boundRowKey: RowKey | null;
  boundColId: string;
}

const SPAN_LOOKBACK_ROWS = 30;

/**
 * 三区独立跨行/跨列合并覆盖层渲染器（仅当配置 spanMethod 时按需激活，未开启时零 DOM 零开销）：
 * 分别在左固定区、中间滚动区与右固定区独立渲染合并块（严格不跨固定边界），
 * 并输出当前视口被覆盖单元格集合供 CellPool 原地隐身占位。
 */
export class SpanLayerRenderer<Row = Record<string, unknown>> {
  private readonly bodyEl: HTMLElement;
  private readonly layerEl: HTMLDivElement;
  private readonly leftZoneEl: HTMLDivElement;
  private readonly centerZoneEl: HTMLDivElement;
  private readonly rightZoneEl: HTMLDivElement;

  private readonly leftSlots: SpanSlot<Row>[] = [];
  private readonly centerSlots: SpanSlot<Row>[] = [];
  private readonly rightSlots: SpanSlot<Row>[] = [];

  private coveredKeys = new Set<string>();
  private mounted = false;

  constructor(bodyEl: HTMLElement) {
    this.bodyEl = bodyEl;
    this.layerEl = document.createElement("div");
    this.layerEl.className = "ut-span-layer";

    this.leftZoneEl = document.createElement("div");
    this.leftZoneEl.className = "ut-span-zone ut-span-zone--left";

    this.centerZoneEl = document.createElement("div");
    this.centerZoneEl.className = "ut-span-zone ut-span-zone--center";

    this.rightZoneEl = document.createElement("div");
    this.rightZoneEl.className = "ut-span-zone ut-span-zone--right";

    this.layerEl.append(this.leftZoneEl, this.centerZoneEl, this.rightZoneEl);
  }

  /** 判断某个单元格是否因被他人合并或作为合并源而被遮罩隐藏 */
  isCellCovered(rowIndex: number, colId: string): boolean {
    return this.coveredKeys.has(`${rowIndex}:${colId}`);
  }

  private ensureMounted(): void {
    if (!this.mounted) {
      this.bodyEl.appendChild(this.layerEl);
      this.mounted = true;
    }
  }

  /** 当移除 spanMethod 或表体无合并数据时隐藏清空覆盖层 */
  clear(): void {
    this.coveredKeys.clear();
    if (!this.mounted) return;
    this.syncZone(this.leftSlots, 0, this.leftZoneEl);
    this.syncZone(this.centerSlots, 0, this.centerZoneEl);
    this.syncZone(this.rightSlots, 0, this.rightZoneEl);
    this.layerEl.style.display = "none";
  }

  private createSlot(parent: HTMLElement): SpanSlot<Row> {
    const el = document.createElement("div");
    el.className = "ut-cell ut-span-cell";
    el.setAttribute("role", "gridcell");
    parent.appendChild(el);
    return {
      el,
      textEl: null,
      textNode: null,
      lastText: "",
      lastKey: "",
      lastClampLines: 0,
      lastBaseClassName: "ut-cell ut-span-cell",
      lastInRange: false,
      mountedKey: null,
      mountedAdapter: null,
      visible: true,
      boundRowStart: -1,
      boundRowEnd: -1,
      boundColStart: -1,
      boundColEnd: -1,
      boundRowKey: null,
      boundColId: "",
    };
  }

  private unmountSlot(slot: SpanSlot<Row>): void {
    if (slot.mountedAdapter) {
      slot.mountedAdapter.unmount?.(slot.el);
      slot.mountedAdapter = null;
      slot.mountedKey = null;
      slot.el.textContent = "";
      slot.textEl = null;
      slot.textNode = null;
      slot.lastText = "";
    }
  }

  private syncZone(slots: SpanSlot<Row>[], used: number, parent: HTMLElement): void {
    while (slots.length < used) {
      slots.push(this.createSlot(parent));
    }
    for (let i = used; i < slots.length; i++) {
      const s = slots[i]!;
      if (s.visible) {
        this.unmountSlot(s);
        s.el.style.display = "none";
        s.visible = false;
        s.boundRowStart = -1;
        s.boundRowEnd = -1;
        s.boundColStart = -1;
        s.boundColEnd = -1;
        s.boundRowKey = null;
        s.boundColId = "";
        if (s.lastInRange) {
          this.syncRangeClasses(s, null);
        }
      }
    }
  }

  private syncRangeClasses(slot: SpanSlot<Row>, bridge: CellRenderBridge<Row> | null): void {
    const flags =
      bridge && slot.visible && slot.boundRowStart >= 0
        ? (bridge.getSpanRangeFlags?.(
            slot.boundRowStart,
            slot.boundRowEnd,
            slot.boundColStart,
            slot.boundColEnd,
          ) ?? null)
        : null;
    if (!flags && !slot.lastInRange) return;
    const cl = slot.el.classList;
    const inRange = Boolean(flags?.inRange);
    cl.toggle("is-in-range", inRange);
    cl.toggle("is-range-focus", Boolean(flags?.isFocus));
    cl.toggle("is-range-top", Boolean(flags?.top));
    cl.toggle("is-range-right", Boolean(flags?.right));
    cl.toggle("is-range-bottom", Boolean(flags?.bottom));
    cl.toggle("is-range-left", Boolean(flags?.left));
    slot.lastInRange = inRange;
  }

  private findCellInPool(
    slots: readonly SpanSlot<Row>[],
    rowKey: RowKey,
    colId: string,
  ): HTMLElement | null {
    for (let i = 0; i < slots.length; i++) {
      const slot = slots[i]!;
      if (slot.visible && slot.boundRowKey === rowKey && slot.boundColId === colId) {
        return slot.el;
      }
    }
    return null;
  }

  /** 框选拖拽热路径：仅刷新三区合并单元格的选区高亮类，零 DOM 重建 */
  updateRangeClassesOnly(bridge: CellRenderBridge<Row>): void {
    if (!this.mounted) return;
    for (let i = 0; i < this.leftSlots.length; i++) {
      if (this.leftSlots[i]!.visible) this.syncRangeClasses(this.leftSlots[i]!, bridge);
    }
    for (let i = 0; i < this.centerSlots.length; i++) {
      if (this.centerSlots[i]!.visible) this.syncRangeClasses(this.centerSlots[i]!, bridge);
    }
    for (let i = 0; i < this.rightSlots.length; i++) {
      if (this.rightSlots[i]!.visible) this.syncRangeClasses(this.rightSlots[i]!, bridge);
    }
  }

  /** 获取当前可见的合并单元格 DOM（用于无 field 渲染列或 textContent 模式复制读取） */
  getCellElement(rowKey: RowKey, colId: string): HTMLElement | null {
    if (!this.mounted) return null;
    return (
      this.findCellInPool(this.leftSlots, rowKey, colId) ??
      this.findCellInPool(this.centerSlots, rowKey, colId) ??
      this.findCellInPool(this.rightSlots, rowKey, colId)
    );
  }

  /**
   * 计算并绘制可见行区间内的左/中/右三区合并单元格。
   */
  render(params: {
    spanMethod: SpanMethod<Row>;
    rows: readonly Row[];
    entries: readonly RenderEntry<Row>[] | null;
    startRow: number;
    endRow: number;
    totalCount: number;
    getRowKey: (row: Row, index: number) => RowKey;
    getRowY: (renderIndex: number) => number;
    getRowHeight: (renderIndex: number) => number;
    leftCols: readonly LayoutColumn<Row>[];
    centerCols: readonly LayoutColumn<Row>[];
    rightCols: readonly LayoutColumn<Row>[];
    startCol: number;
    endCol: number;
    leftTotalWidth: number;
    rightTotalWidth: number;
    totalWidth: number;
    getColumnOffset: (colId: string) => number | null;
    bridge: CellRenderBridge<Row>;
  }): void {
    const {
      spanMethod,
      rows,
      entries,
      startRow,
      endRow,
      totalCount,
      getRowKey,
      getRowY,
      getRowHeight,
      leftCols,
      centerCols,
      rightCols,
      startCol,
      endCol,
      leftTotalWidth,
      rightTotalWidth,
      totalWidth,
      getColumnOffset,
      bridge,
    } = params;

    this.ensureMounted();
    this.layerEl.style.display = "";
    this.layerEl.style.width = `${totalWidth}px`;
    this.leftZoneEl.style.width = `${leftTotalWidth}px`;
    this.rightZoneEl.style.width = `${rightTotalWidth}px`;

    this.coveredKeys.clear();
    if (endRow < startRow || totalCount === 0) {
      this.syncZone(this.leftSlots, 0, this.leftZoneEl);
      this.syncZone(this.centerSlots, 0, this.centerZoneEl);
      this.syncZone(this.rightSlots, 0, this.rightZoneEl);
      return;
    }

    const scanStart = Math.max(0, startRow - SPAN_LOOKBACK_ROWS);
    let leftUsed = 0;
    let centerUsed = 0;
    let rightUsed = 0;

    const processZone = (
      zoneCols: readonly LayoutColumn<Row>[],
      zoneKind: "left" | "center" | "right",
      colIndexBase: number,
      minZoneColIdx: number,
      maxZoneColIdx: number,
    ): void => {
      if (zoneCols.length === 0 || maxZoneColIdx < minZoneColIdx) return;

      for (let r = scanStart; r <= endRow; r++) {
        const entry = entries?.[r];
        if (entry && entry.kind !== "data") continue;
        const row = entry ? entry.row : rows[r];
        if (!row) continue;
        const rowKey = entry ? entry.rowKey : getRowKey(row, r);
        const dataIndex = entry ? entry.dataIndex : r;

        for (let zc = 0; zc < zoneCols.length; zc++) {
          const col = zoneCols[zc]!;
          if (col.def.type) continue;

          const rawSpan = spanMethod({
            row,
            rowKey,
            rowIndex: r,
            column: col.def,
            colId: col.colId,
            columnIndex: colIndexBase + zc,
          });
          if (!rawSpan) continue;

          const rowspan = Array.isArray(rawSpan) ? rawSpan[0] : rawSpan.rowspan;
          const colspan = Array.isArray(rawSpan) ? rawSpan[1] : rawSpan.colspan;

          if (rowspan <= 0 || colspan <= 0) {
            if (r >= startRow) {
              this.coveredKeys.add(`${r}:${col.colId}`);
            }
            continue;
          }
          if (rowspan === 1 && colspan === 1) continue;

          const spanEndRow = Math.min(totalCount - 1, r + rowspan - 1);
          if (spanEndRow < startRow) continue;

          const clampedColEnd = Math.min(zoneCols.length - 1, zc + colspan - 1);
          if (clampedColEnd < minZoneColIdx || zc > maxZoneColIdx) continue;

          // 标记合并覆盖范围内的单元格为隐藏，避免底层重影
          const markFromR = Math.max(startRow, r);
          const markToR = Math.min(endRow, spanEndRow);
          for (let mr = markFromR; mr <= markToR; mr++) {
            for (let mc = zc; mc <= clampedColEnd; mc++) {
              this.coveredKeys.add(`${mr}:${zoneCols[mc]!.colId}`);
            }
          }

          let spanHeight = 0;
          for (let hr = r; hr <= spanEndRow; hr++) {
            spanHeight += getRowHeight(hr);
          }
          let spanWidth = 0;
          for (let wc = zc; wc <= clampedColEnd; wc++) {
            spanWidth += zoneCols[wc]!.width;
          }
          const topY = getRowY(r);
          let leftX = 0;
          if (zoneKind === "left") {
            leftX = col.stickyOffset;
          } else if (zoneKind === "right") {
            const totalZoneRight = rightTotalWidth;
            let rightEdgeFromEnd = col.stickyOffset + col.width;
            leftX = Math.max(0, totalZoneRight - rightEdgeFromEnd);
          } else {
            leftX = getColumnOffset(col.colId) ?? 0;
          }

          const targetSlots =
            zoneKind === "left"
              ? this.leftSlots
              : zoneKind === "right"
                ? this.rightSlots
                : this.centerSlots;
          const targetZoneEl =
            zoneKind === "left"
              ? this.leftZoneEl
              : zoneKind === "right"
                ? this.rightZoneEl
                : this.centerZoneEl;
          const slotIdx =
            zoneKind === "left" ? leftUsed++ : zoneKind === "right" ? rightUsed++ : centerUsed++;

          while (targetSlots.length <= slotIdx) {
            targetSlots.push(this.createSlot(targetZoneEl));
          }
          const slot = targetSlots[slotIdx]!;
          if (!slot.visible) {
            slot.el.style.display = "";
            slot.visible = true;
          }

          if (slot.el.dataset.utFocusExpanded !== "1") {
            slot.el.style.transform = `translate3d(${leftX}px, ${topY}px, 0)`;
            slot.el.style.width = `${spanWidth}px`;
            slot.el.style.height = `${spanHeight}px`;
          }

          const useBlockEllipsis = supportsBlockAlignContent();
          const overflowSpec: OverflowSpec = bridge.getCellOverflowSpec
            ? bridge.getCellOverflowSpec(col)
            : { mode: "tooltip", lines: 1 };
          const clampLines =
            overflowSpec.lines > 1 && !col.def.cellRenderer ? overflowSpec.lines : 0;
          let cls = "ut-cell ut-span-cell";
          if (zoneKind === "left") {
            cls += clampedColEnd === zoneCols.length - 1 ? " is-fixed-left is-fixed-left-last" : " is-fixed-left";
          } else if (zoneKind === "right") {
            cls += " is-fixed-right";
            if (zc === 0) cls += " is-fixed-right-first";
            if (clampedColEnd === zoneCols.length - 1) cls += " is-fixed-right-last";
          } else if (rightCols.length > 0 && clampedColEnd === zoneCols.length - 1) {
            cls += " is-before-fixed-right";
          }
          if (col.def.align === "center") cls += " is-align-center";
          else if (col.def.align === "right") cls += " is-align-right";
          if (overflowSpec.mode === "none") {
            cls += " ut-cell--wrap";
          } else if (clampLines > 1) {
            cls += " ut-cell--clamp";
          } else if (useBlockEllipsis && !col.def.cellRenderer) {
            cls += " ut-cell--text";
          }
          if (slot.lastBaseClassName !== cls) {
            slot.el.className = cls;
            slot.lastBaseClassName = cls;
            slot.lastInRange = false;
          }
          if (slot.lastClampLines !== clampLines) {
            if (clampLines > 1) {
              slot.el.style.setProperty("--ut-line-clamp", String(clampLines));
            } else {
              slot.el.style.removeProperty("--ut-line-clamp");
            }
            slot.lastClampLines = clampLines;
          }
          slot.boundRowStart = r;
          slot.boundRowEnd = spanEndRow;
          slot.boundColStart = colIndexBase + zc;
          slot.boundColEnd = colIndexBase + clampedColEnd;
          slot.boundRowKey = rowKey;
          slot.boundColId = col.colId;
          slot.el.dataset.colId = col.colId;
          slot.el.dataset.rowIndex = String(r);
          slot.el.dataset.rowKey = String(rowKey);
          this.syncRangeClasses(slot, bridge);

          const rawVal = col.def.field ? getValueByPath(row, col.def.field) : undefined;
          const renderer = col.def.cellRenderer;
          if (renderer) {
            const nextKey = `${String(rowKey)}:${col.colId}`;
            const cellParams: CellRenderParams<Row> = {
              row,
              rowKey,
              rowIndex: dataIndex,
              column: col.def,
              colId: col.colId,
              value: rawVal,
              treeMeta: bridge.getTreeMeta(rowKey),
              setValue: (field, val) => bridge.setValue(row, rowKey, dataIndex, col.colId, field, val),
              setValues: (patch) => bridge.setValues(row, rowKey, dataIndex, col.colId, patch),
              errors: bridge.getErrors(rowKey),
              grid: bridge.grid,
            };
            const canReuse =
              slot.mountedAdapter === renderer &&
              (slot.mountedKey === nextKey || Boolean(renderer.reuseOnRecycle && renderer.update));
            if (canReuse) {
              slot.mountedKey = nextKey;
              renderer.update?.(slot.el, cellParams);
            } else {
              this.unmountSlot(slot);
              slot.mountedKey = nextKey;
              slot.mountedAdapter = renderer;
              renderer.mount(slot.el, cellParams);
            }
          } else {
            this.unmountSlot(slot);
            const text = col.def.formatter
              ? col.def.formatter({ value: rawVal, row, rowIndex: dataIndex })
              : rawVal === null || rawVal === undefined
                ? ""
                : String(rawVal);
            if (useBlockEllipsis && clampLines <= 1) {
              if (slot.textEl) {
                slot.textEl.remove();
                slot.textEl = null;
                slot.textNode = null;
                slot.lastText = "";
              }
              if (!slot.textNode || slot.textNode.parentNode !== slot.el) {
                slot.textNode?.remove();
                const tn = document.createTextNode(text);
                slot.el.appendChild(tn);
                slot.textNode = tn;
                slot.lastText = text;
              } else if (slot.lastText !== text) {
                slot.textNode.nodeValue = text;
                slot.lastText = text;
              }
            } else if (!slot.textEl || slot.textEl.parentNode !== slot.el || !slot.textNode) {
              slot.textEl?.remove();
              slot.textNode?.remove();
              const span = document.createElement("span");
              span.className = "ut-cell-text";
              const tn = document.createTextNode(text);
              span.appendChild(tn);
              slot.el.appendChild(span);
              slot.textEl = span;
              slot.textNode = tn;
              slot.lastText = text;
            } else if (slot.lastText !== text) {
              slot.textNode.nodeValue = text;
              slot.lastText = text;
            }
          }
        }
      }
    };

    processZone(leftCols, "left", 0, 0, leftCols.length - 1);
    processZone(centerCols, "center", leftCols.length, startCol, endCol);
    processZone(
      rightCols,
      "right",
      leftCols.length + centerCols.length,
      0,
      rightCols.length - 1,
    );

    this.syncZone(this.leftSlots, leftUsed, this.leftZoneEl);
    this.syncZone(this.centerSlots, centerUsed, this.centerZoneEl);
    this.syncZone(this.rightSlots, rightUsed, this.rightZoneEl);
  }

  /** 销毁合并层及全部已挂载节点 */
  destroy(): void {
    for (let i = 0; i < this.leftSlots.length; i++) this.unmountSlot(this.leftSlots[i]!);
    for (let i = 0; i < this.centerSlots.length; i++) this.unmountSlot(this.centerSlots[i]!);
    for (let i = 0; i < this.rightSlots.length; i++) this.unmountSlot(this.rightSlots[i]!);
    this.coveredKeys.clear();
    this.layerEl.remove();
    this.mounted = false;
  }
}

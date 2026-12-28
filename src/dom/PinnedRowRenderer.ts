import type { LayoutColumn, RowKey } from "../core";
import { isNumber, setValueByPath } from "../core";
import type { CellRenderBridge } from "./CellPool";
import { CellPool } from "./CellPool";
import { isUtilityColumn } from "./gridHelpers";

interface PinnedRowSlot<Row> {
  el: HTMLDivElement;
  cells: CellPool<Row>;
}

/**
 * 永久置顶行 / 置底行与表尾汇总行渲染器：
 * 复用 `CellPool` 共享 `[startCol, endCol]` 与左右固定列，实现 500 列横向滚动与表体零偏差同步。
 */
export class PinnedRowRenderer<Row = Record<string, unknown>> {
  private readonly topContainerEl: HTMLElement;
  private readonly bottomContainerEl: HTMLElement;
  private readonly topSlots: PinnedRowSlot<Row>[] = [];
  private readonly bottomSlots: PinnedRowSlot<Row>[] = [];

  private cachedSummaryRow: Row | null = null;
  private cachedSummaryDataVersion = -1;
  private cachedSummaryLayoutVersion = -1;
  private cachedSummaryColsVersion = -1;
  private cachedSummaryLeft: LayoutColumn<Row>[] = [];
  private cachedSummaryCenter: LayoutColumn<Row>[] = [];
  private cachedSummaryRight: LayoutColumn<Row>[] = [];
  private lastSourceBridge: CellRenderBridge<Row> | null = null;
  private cachedPinnedBridge: CellRenderBridge<Row> | null = null;
  private destroyed = false;

  constructor(topContainerEl: HTMLElement, bottomContainerEl: HTMLElement) {
    this.topContainerEl = topContainerEl;
    this.bottomContainerEl = bottomContainerEl;
  }

  private createSlot(parent: HTMLElement): PinnedRowSlot<Row> {
    const el = document.createElement("div");
    el.className = "ut-row ut-row--pinned";
    el.setAttribute("role", "row");
    parent.appendChild(el);
    return {
      el,
      cells: new CellPool<Row>(el),
    };
  }

  private syncSlotCount(
    slots: PinnedRowSlot<Row>[],
    count: number,
    parent: HTMLElement,
  ): void {
    while (slots.length < count) {
      slots.push(this.createSlot(parent));
    }
    let firstError: unknown;
    let hasError = false;
    while (slots.length > count) {
      const removed = slots.pop()!;
      try {
        removed.cells.destroy();
      } catch (err) {
        if (!hasError) {
          hasError = true;
          firstError = err;
        }
      }
      removed.el.remove();
    }
    if (hasError) throw firstError;
  }

  private buildSummaryRow(
    dataRows: readonly Row[],
    displayCols: readonly LayoutColumn<Row>[],
    summaryLabel: string,
  ): Row {
    const summaryObj: Record<string, unknown> = {};
    let labelAssigned = false;

    for (let i = 0; i < displayCols.length; i++) {
      const col = displayCols[i]!;
      if (isUtilityColumn(col) && !col.def.summary) continue;

      if (col.def.summary) {
        const val = col.def.summary(dataRows as Row[]);
        if (col.def.field) {
          setValueByPath(summaryObj, col.def.field, val);
        } else {
          summaryObj[col.colId] = val;
        }
      } else if (!labelAssigned && col.def.field) {
        setValueByPath(summaryObj, col.def.field, summaryLabel);
        labelAssigned = true;
      }
    }

    return summaryObj as Row;
  }

  private renderZone(params: {
    slots: PinnedRowSlot<Row>[];
    containerEl: HTMLElement;
    rows: readonly { row: Row; rowKey: RowKey; className: string; isSummary?: boolean }[];
    totalWidth: number;
    leftCols: readonly LayoutColumn<Row>[];
    centerCols: readonly LayoutColumn<Row>[];
    rightCols: readonly LayoutColumn<Row>[];
    summaryCols?: {
      left: readonly LayoutColumn<Row>[];
      center: readonly LayoutColumn<Row>[];
      right: readonly LayoutColumn<Row>[];
    };
    startCol: number;
    endCol: number;
    leftSpacerWidth: number;
    rightSpacerWidth: number;
    bridge: CellRenderBridge<Row>;
    forceUpdate: boolean;
  }): void {
    if (this.destroyed) return;
    const {
      slots,
      containerEl,
      rows,
      totalWidth,
      leftCols,
      centerCols,
      rightCols,
      summaryCols,
      startCol,
      endCol,
      leftSpacerWidth,
      rightSpacerWidth,
      bridge,
      forceUpdate,
    } = params;

    containerEl.style.display = rows.length > 0 ? "" : "none";
    this.syncSlotCount(slots, rows.length, containerEl);
    if (rows.length === 0) return;

    const widthPx = `${totalWidth}px`;
    if (this.lastSourceBridge !== bridge || !this.cachedPinnedBridge) {
      this.lastSourceBridge = bridge;
      this.cachedPinnedBridge = {
        ...bridge,
        hasAnyErrors: () => false,
        getCellRangeFlags: () => null,
        getTreeMeta: () => null,
        isRowExpandable: () => false,
        isRowExpanded: () => false,
      };
    }
    const pinnedBridge = this.cachedPinnedBridge;

    for (let i = 0; i < rows.length; i++) {
      if (this.destroyed) return;
      const item = rows[i]!;
      const slot = slots[i];
      if (!slot) return;
      if (slot.el.style.width !== widthPx) {
        slot.el.style.width = widthPx;
      }
      if (slot.el.className !== item.className) {
        slot.el.className = item.className;
      }
      const useSummaryCols = Boolean(item.isSummary && summaryCols);
      slot.cells.render(
        item.row,
        item.rowKey,
        -1 - i,
        useSummaryCols ? summaryCols!.left : leftCols,
        useSummaryCols ? summaryCols!.center : centerCols,
        useSummaryCols ? summaryCols!.right : rightCols,
        startCol,
        endCol,
        leftSpacerWidth,
        rightSpacerWidth,
        pinnedBridge,
        forceUpdate,
      );
      if (this.destroyed) return;
    }
  }

  /**
   * 同步渲染置顶行、置底固定行与表尾自动汇总行。
   */
  render(params: {
    pinnedTopRows: readonly Row[];
    pinnedBottomRows: readonly Row[];
    showSummary: boolean;
    summaryLabel: string;
    dataRows: readonly Row[];
    dataVersion: number;
    layoutVersion: number;
    totalWidth: number;
    displayCols: readonly LayoutColumn<Row>[];
    leftCols: readonly LayoutColumn<Row>[];
    centerCols: readonly LayoutColumn<Row>[];
    rightCols: readonly LayoutColumn<Row>[];
    startCol: number;
    endCol: number;
    leftSpacerWidth: number;
    rightSpacerWidth: number;
    getRowKey: (row: Row, index: number) => RowKey;
    bridge: CellRenderBridge<Row>;
    forceUpdate: boolean;
  }): void {
    if (this.destroyed) return;
    const {
      pinnedTopRows,
      pinnedBottomRows,
      showSummary,
      summaryLabel,
      dataRows,
      dataVersion,
      layoutVersion,
      displayCols,
      getRowKey,
      forceUpdate,
    } = params;

    if (pinnedTopRows.length > 0 || this.topSlots.length > 0) {
      const topItems = pinnedTopRows.map((row, idx) => ({
        row,
        rowKey: `__ut_ptop_${String(getRowKey(row, idx))}`,
        className: "ut-row ut-row--pinned ut-row--pinned-top",
      }));

      this.renderZone({
        ...params,
        slots: this.topSlots,
        containerEl: this.topContainerEl,
        rows: topItems,
        forceUpdate,
      });
      if (this.destroyed) return;
    } else if (this.topContainerEl.style.display !== "none") {
      this.topContainerEl.style.display = "none";
    }

    if (showSummary) {
      const bottomItems =
        pinnedBottomRows.length > 0
          ? pinnedBottomRows.map((row, idx) => ({
              row,
              rowKey: `__ut_pbot_${String(getRowKey(row, idx))}`,
              className: "ut-row ut-row--pinned ut-row--pinned-bottom",
            }))
          : [];

      let summaryRow = this.cachedSummaryRow;
      const needRebuildSummary =
        !summaryRow ||
        this.cachedSummaryDataVersion !== dataVersion ||
        this.cachedSummaryLayoutVersion !== layoutVersion;
      if (needRebuildSummary || !summaryRow) {
        summaryRow = this.buildSummaryRow(dataRows, displayCols, summaryLabel);
        this.cachedSummaryRow = summaryRow;
        this.cachedSummaryDataVersion = dataVersion;
        this.cachedSummaryLayoutVersion = layoutVersion;
      }

      // 将含 summary 钩子且无 cellRenderer 的列切换为纯文本显示列复用同一 CellPool（按 layoutVersion 缓存避免每帧 map 500 列）
      if (this.cachedSummaryColsVersion !== layoutVersion) {
        this.cachedSummaryLeft = params.leftCols.map((c) => toSummaryColumn(c));
        this.cachedSummaryCenter = params.centerCols.map((c) => toSummaryColumn(c));
        this.cachedSummaryRight = params.rightCols.map((c) => toSummaryColumn(c));
        this.cachedSummaryColsVersion = layoutVersion;
      }

      this.renderZone({
        ...params,
        summaryCols: {
          left: this.cachedSummaryLeft,
          center: this.cachedSummaryCenter,
          right: this.cachedSummaryRight,
        },
        slots: this.bottomSlots,
        containerEl: this.bottomContainerEl,
        rows: [
          ...bottomItems,
          {
            row: summaryRow,
            rowKey: "__ut_summary__",
            className: "ut-row ut-row--pinned ut-row--pinned-bottom ut-row--summary",
            isSummary: true,
          },
        ],
        forceUpdate: forceUpdate || needRebuildSummary,
      });
      return;
    }

    this.cachedSummaryRow = null;
    if (pinnedBottomRows.length > 0 || this.bottomSlots.length > 0) {
      const bottomItems = pinnedBottomRows.map((row, idx) => ({
        row,
        rowKey: `__ut_pbot_${String(getRowKey(row, idx))}`,
        className: "ut-row ut-row--pinned ut-row--pinned-bottom",
      }));
      this.renderZone({
        ...params,
        slots: this.bottomSlots,
        containerEl: this.bottomContainerEl,
        rows: bottomItems,
        forceUpdate,
      });
    } else if (this.bottomContainerEl.style.display !== "none") {
      this.bottomContainerEl.style.display = "none";
    }
  }

  /** 获取当前置顶固定区渲染高度 */
  getTopHeight(): number {
    return this.topSlots.length > 0 ? this.topContainerEl.offsetHeight : 0;
  }

  /** 获取当前置底固定区渲染高度 */
  getBottomHeight(): number {
    return this.bottomSlots.length > 0 ? this.bottomContainerEl.offsetHeight : 0;
  }

  /** 销毁全部置顶/置底槽位 */
  destroy(): void {
    this.destroyed = true;
    let firstError: unknown;
    let hasError = false;
    try {
      this.syncSlotCount(this.topSlots, 0, this.topContainerEl);
    } catch (err) {
      hasError = true;
      firstError = err;
    }
    try {
      this.syncSlotCount(this.bottomSlots, 0, this.bottomContainerEl);
    } catch (err) {
      if (!hasError) {
        hasError = true;
        firstError = err;
      }
    }
    this.cachedSummaryRow = null;
    this.cachedSummaryLeft = [];
    this.cachedSummaryCenter = [];
    this.cachedSummaryRight = [];
    this.lastSourceBridge = null;
    this.cachedPinnedBridge = null;
    if (hasError) throw firstError;
  }
}

function toSummaryColumn<Row>(col: LayoutColumn<Row>): LayoutColumn<Row> {
  if (col.def.summary) {
    return {
      ...col,
      def: {
        ...col.def,
        type: undefined,
        cellRenderer: undefined,
        formatter: ({ value, row, rowIndex }) => {
          const val = col.def.field
            ? value
            : (row as Record<string, unknown>)[col.colId];
          if (col.def.formatter && isNumber(val)) {
            return col.def.formatter({ value: val, row, rowIndex });
          }
          return String(val ?? "");
        },
      },
    };
  }
  if (isUtilityColumn(col)) {
    return {
      ...col,
      def: {
        ...col.def,
        type: undefined,
        cellRenderer: undefined,
        formatter: () => "",
      },
    };
  }
  return {
    ...col,
    def: {
      ...col.def,
      cellRenderer: undefined,
      formatter: ({ value }) => (value === null || value === undefined ? "" : String(value)),
    },
  };
}

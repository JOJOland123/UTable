import type { ResolvedColumn, RowDragConfig, RowKey } from "../core";
import { clamp } from "../core";

export interface DragControllerOptions<Row> {
  rootEl: HTMLElement;
  headerEl: HTMLElement;
  bodyEl: HTMLElement;
  viewportEl: HTMLElement;
  getColumnDraggable: () => boolean;
  getRowDragConfig: () => boolean | RowDragConfig<Row> | undefined;
  getRowResizable: () => boolean;
  isTreeActive: () => boolean;
  isTreeDescendant: (parentKey: RowKey, candidateChildKey: RowKey) => boolean;
  getColumn: (colId: string) => ResolvedColumn<Row> | undefined;
  getDataByRenderIndex: (
    renderIndex: number,
  ) => { row: Row; rowKey: RowKey; dataIndex: number } | null;
  getRenderIndexByKey: (rowKey: RowKey) => number | undefined;
  getRowHeight: (renderIndex: number) => number;
  getViewportWidth: () => number;
  getTotalWidth: () => number;
  getScrollLeft: () => number;
  setScrollLeft: (nextLeft: number) => void;
  getScrollTop: () => number;
  getMaxScrollTop: () => number;
  setScrollTop: (nextTop: number) => void;
  onColumnReorder: (sourceColId: string, targetColId: string, position: "before" | "after") => void;
  onRowDrop: (sourceKey: RowKey, targetKey: RowKey, position: "before" | "after" | "inside") => void;
  onRowResize: (rowKey: RowKey, renderIndex: number, nextHeight: number) => void;
}

type DragMode =
  | {
      kind: "col";
      sourceColId: string;
      sourceTitle: string;
      sourceFixed: "left" | "right" | null;
      startX: number;
      startY: number;
      active: boolean;
      targetColId: string | null;
      position: "before" | "after";
    }
  | {
      kind: "row";
      sourceKey: RowKey;
      sourceRowIndex: number;
      sourceRow: unknown;
      sourceLabel: string;
      startX: number;
      startY: number;
      active: boolean;
      targetKey: RowKey | null;
      position: "before" | "after" | "inside";
    }
  | {
      kind: "row-resize";
      rowKey: RowKey;
      renderIndex: number;
      rowTopInBody: number;
      startHeight: number;
      startY: number;
      nextHeight: number;
    };

/**
 * 100% 原生 Pointer Events 拖拽控制器（零第三方依赖）：
 * 统一承载表头列序调整、平铺/树形跨级行拖拽（含边缘自动滚屏）与单行高度实时调节。
 */
export class DragController<Row = Record<string, unknown>> {
  private readonly opts: DragControllerOptions<Row>;
  private mode: DragMode | null = null;
  private pointerId: number | null = null;
  private lastClientX = 0;
  private lastClientY = 0;

  private ghostEl: HTMLDivElement | null = null;
  private colIndicatorEl: HTMLDivElement | null = null;
  private rowIndicatorEl: HTMLDivElement | null = null;
  private rowResizeGuideEl: HTMLDivElement | null = null;
  private rowResizeBadgeText: Text | null = null;
  private rowResizeFrame: number | null = null;
  private dropTargetFrame: number | null = null;
  private insideDropRowEl: HTMLElement | null = null;
  private autoScrollRaf: number | null = null;
  private destroyed = false;

  constructor(options: DragControllerOptions<Row>) {
    this.opts = options;
    this.opts.headerEl.addEventListener("pointerdown", this.handleHeaderPointerDown);
    this.opts.bodyEl.addEventListener("pointerdown", this.handleBodyPointerDown);
  }

  private getNormalizedRowDrag(): RowDragConfig<Row> | null {
    const raw = this.opts.getRowDragConfig();
    if (!raw) return null;
    if (raw === true) return { enabled: true, allowTreeDrop: true };
    if (raw.enabled === false) return null;
    return raw;
  }

  private readonly handleHeaderPointerDown = (event: PointerEvent): void => {
    if (this.destroyed || event.button !== 0 || !this.opts.getColumnDraggable()) return;
    const target = event.target as HTMLElement | null;
    if (!target || target.closest("[data-ut-resizer], [data-ut-sort], [data-ut-filter], [data-grid-interactive], input, button")) {
      return;
    }

    const cellEl = target.closest<HTMLElement>(".ut-header-cell");
    const colId = cellEl?.dataset.colId;
    if (!cellEl || !colId) return;

    const col = this.opts.getColumn(colId);
    if (!col || col.def.type || col.def.draggable === false) return;

    this.pointerId = event.pointerId;
    this.lastClientX = event.clientX;
    this.lastClientY = event.clientY;
    this.mode = {
      kind: "col",
      sourceColId: colId,
      sourceTitle: col.def.title || colId,
      sourceFixed: col.fixed,
      startX: event.clientX,
      startY: event.clientY,
      active: false,
      targetColId: null,
      position: "after",
    };
    this.attachWindowListeners();
  };

  private readonly handleBodyPointerDown = (event: PointerEvent): void => {
    if (this.destroyed || event.button !== 0) return;
    const target = event.target as HTMLElement | null;
    if (!target) return;

    // 1. 优先识别行高拖拽条或数据行底边 5px 区域
    const resizerEl = target.closest<HTMLElement>("[data-ut-row-resizer]");
    const rowEl = target.closest<HTMLElement>(".ut-row");
    if (this.opts.getRowResizable() && rowEl && rowEl.dataset.rowIndex !== undefined) {
      const renderIdx = Number(rowEl.dataset.rowIndex);
      const item = this.opts.getDataByRenderIndex(renderIdx);
      if (item) {
        const rowRect = rowEl.getBoundingClientRect();
        if (resizerEl || rowRect.bottom - event.clientY <= 5) {
          event.preventDefault();
          event.stopPropagation();
          const bodyRect = this.opts.bodyEl.getBoundingClientRect();
          const curHeight = this.opts.getRowHeight(renderIdx) || Math.round(rowRect.height);
          this.pointerId = event.pointerId;
          this.lastClientX = event.clientX;
          this.lastClientY = event.clientY;
          this.mode = {
            kind: "row-resize",
            rowKey: item.rowKey,
            renderIndex: renderIdx,
            rowTopInBody: rowRect.top - bodyRect.top,
            startHeight: curHeight,
            startY: event.clientY,
            nextHeight: curHeight,
          };
          document.body.classList.add("ut-resizing-row");
          this.ensureRowResizeGuide(rowRect.top - bodyRect.top + curHeight, curHeight);
          this.attachWindowListeners();
          window.addEventListener("keydown", this.handleResizeKeyDown, true);
          return;
        }
      }
    }

    // 2. 识别行/树拖拽手柄
    const handleEl = target.closest<HTMLElement>("[data-ut-row-drag-handle]");
    if (!handleEl || !rowEl || rowEl.dataset.rowIndex === undefined) return;
    const cfg = this.getNormalizedRowDrag();
    if (!cfg) return;

    const renderIdx = Number(rowEl.dataset.rowIndex);
    const item = this.opts.getDataByRenderIndex(renderIdx);
    if (!item) return;
    if (cfg.canDrag && !cfg.canDrag(item.row, item.dataIndex)) return;

    event.preventDefault();
    event.stopPropagation();
    const rowObj = item.row as Record<string, unknown>;
    const previewTitle = String(
      rowObj.name ?? rowObj.fullName ?? rowObj.title ?? rowObj.code ?? `#${String(item.rowKey)}`,
    );
    this.pointerId = event.pointerId;
    this.lastClientX = event.clientX;
    this.lastClientY = event.clientY;
    this.mode = {
      kind: "row",
      sourceKey: item.rowKey,
      sourceRowIndex: renderIdx,
      sourceRow: item.row,
      sourceLabel: previewTitle,
      startX: event.clientX,
      startY: event.clientY,
      active: false,
      targetKey: null,
      position: "after",
    };
    this.attachWindowListeners();
  };

  private attachWindowListeners(): void {
    window.addEventListener("pointermove", this.handlePointerMove);
    window.addEventListener("pointerup", this.handlePointerUp);
    window.addEventListener("pointercancel", this.handlePointerUp);
  }

  private detachWindowListeners(): void {
    window.removeEventListener("pointermove", this.handlePointerMove);
    window.removeEventListener("pointerup", this.handlePointerUp);
    window.removeEventListener("pointercancel", this.handlePointerUp);
  }

  private readonly handlePointerMove = (event: PointerEvent): void => {
    if (!this.mode || (this.pointerId !== null && event.pointerId !== this.pointerId)) return;
    this.lastClientX = event.clientX;
    this.lastClientY = event.clientY;

    if (this.mode.kind === "row-resize") {
      const deltaY = event.clientY - this.mode.startY;
      this.mode.nextHeight = Math.max(28, Math.round(this.mode.startHeight + deltaY));
      // 拖拽中只按帧移动辅助线，松手后才一次性提交行高
      if (this.rowResizeFrame === null) {
        this.rowResizeFrame = requestAnimationFrame(this.paintRowResizeGuide);
      }
      return;
    }

    if (this.mode.kind === "col") {
      if (!this.mode.active) {
        if (Math.abs(event.clientX - this.mode.startX) < 5) return;
        this.mode.active = true;
        document.body.classList.add("ut-dragging-col");
        this.showGhost(this.mode.sourceTitle, event.clientX, event.clientY);
        this.ensureAutoScrollLoop();
      }
      this.moveGhost(event.clientX, event.clientY);
      this.scheduleDropTargetUpdate();
      return;
    }

    if (this.mode.kind === "row") {
      if (!this.mode.active) {
        if (Math.abs(event.clientY - this.mode.startY) < 4) return;
        this.mode.active = true;
        document.body.classList.add("ut-dragging-row");
        this.showGhost(this.mode.sourceLabel, event.clientX, event.clientY);
        this.ensureAutoScrollLoop();
      }
      this.moveGhost(event.clientX, event.clientY);
      this.scheduleDropTargetUpdate();
    }
  };

  /** 将列/行放置目标命中测试合并到每帧一次，避免高频 pointermove 反复读取布局 */
  private scheduleDropTargetUpdate(): void {
    if (this.dropTargetFrame !== null) return;
    this.dropTargetFrame = requestAnimationFrame(() => {
      this.dropTargetFrame = null;
      if (!this.mode) return;
      if (this.mode.kind === "col") this.updateColumnTarget(this.lastClientX);
      else if (this.mode.kind === "row") this.updateRowTarget(this.lastClientY);
    });
  }

  private updateColumnTarget(clientX: number): void {
    if (!this.mode || this.mode.kind !== "col") return;
    const headerCells = this.opts.headerEl.querySelectorAll<HTMLElement>(".ut-header-cell");
    const rootRect = this.opts.rootEl.getBoundingClientRect();

    let bestColId: string | null = null;
    let bestPos: "before" | "after" = "after";
    let bestDist = Number.POSITIVE_INFINITY;
    let indicatorX = -1;

    for (let i = 0; i < headerCells.length; i++) {
      const el = headerCells[i]!;
      if (el.style.display === "none") continue;
      const cid = el.dataset.colId;
      if (!cid || cid === this.mode.sourceColId) continue;
      const col = this.opts.getColumn(cid);
      if (!col || col.def.type || col.fixed !== this.mode.sourceFixed) continue;

      const rect = el.getBoundingClientRect();
      const mid = (rect.left + rect.right) / 2;
      const dist = Math.abs(clientX - mid);
      if (dist < bestDist) {
        bestDist = dist;
        bestColId = cid;
        bestPos = clientX < mid ? "before" : "after";
        indicatorX = Math.round((bestPos === "before" ? rect.left : rect.right) - rootRect.left);
      }
    }

    this.mode.targetColId = bestColId;
    this.mode.position = bestPos;
    if (bestColId && indicatorX >= 0) {
      if (!this.colIndicatorEl) {
        const el = document.createElement("div");
        el.className = "ut-drop-indicator-x";
        this.opts.rootEl.appendChild(el);
        this.colIndicatorEl = el;
      }
      this.colIndicatorEl.style.display = "block";
      this.colIndicatorEl.style.transform = `translate3d(${clamp(indicatorX, 0, Math.max(0, rootRect.width - 2))}px, 0, 0)`;
    } else if (this.colIndicatorEl) {
      this.colIndicatorEl.style.display = "none";
    }
  }

  private updateRowTarget(clientY: number): void {
    if (!this.mode || this.mode.kind !== "row") return;
    const cfg = this.getNormalizedRowDrag();
    const isTree = this.opts.isTreeActive() && cfg?.allowTreeDrop !== false;
    const bodyRect = this.opts.bodyEl.getBoundingClientRect();
    const rows = this.opts.bodyEl.querySelectorAll<HTMLElement>(".ut-row");

    let bestKey: RowKey | null = null;
    let bestPos: "before" | "after" | "inside" = "after";
    let bestRowEl: HTMLElement | null = null;
    let indicatorY = -1;

    for (let i = 0; i < rows.length; i++) {
      const el = rows[i]!;
      if (el.style.display === "none" || el.dataset.rowIndex === undefined) continue;
      const renderIdx = Number(el.dataset.rowIndex);
      const item = this.opts.getDataByRenderIndex(renderIdx);
      if (!item || item.rowKey === this.mode.sourceKey) continue;
      if (isTree && this.opts.isTreeDescendant(this.mode.sourceKey, item.rowKey)) continue;

      const rect = el.getBoundingClientRect();
      if (clientY < rect.top || clientY > rect.bottom) continue;

      const rel = (clientY - rect.top) / Math.max(1, rect.height);
      let pos: "before" | "after" | "inside";
      if (isTree) {
        pos = rel < 0.28 ? "before" : rel > 0.72 ? "after" : "inside";
      } else {
        pos = rel < 0.5 ? "before" : "after";
      }

      if (
        cfg?.canDrop &&
        !cfg.canDrop({
          sourceRow: this.mode.sourceRow as Row,
          targetRow: item.row,
          position: pos,
        })
      ) {
        continue;
      }

      bestKey = item.rowKey;
      bestPos = pos;
      bestRowEl = el;
      indicatorY = Math.round((pos === "before" ? rect.top : rect.bottom) - bodyRect.top);
      break;
    }

    this.clearInsideRowHighlight();
    this.mode.targetKey = bestKey;
    this.mode.position = bestPos;

    if (bestKey !== null && bestPos === "inside" && bestRowEl) {
      bestRowEl.classList.add("is-drop-inside");
      this.insideDropRowEl = bestRowEl;
      if (this.rowIndicatorEl) this.rowIndicatorEl.style.display = "none";
      return;
    }

    if (bestKey !== null && indicatorY >= 0) {
      if (!this.rowIndicatorEl) {
        const el = document.createElement("div");
        el.className = "ut-drop-indicator-y";
        this.opts.bodyEl.appendChild(el);
        this.rowIndicatorEl = el;
      }
      this.rowIndicatorEl.style.display = "block";
      this.rowIndicatorEl.style.transform = `translate3d(0, ${clamp(indicatorY, 0, Math.max(0, bodyRect.height - 2))}px, 0)`;
    } else if (this.rowIndicatorEl) {
      this.rowIndicatorEl.style.display = "none";
    }
  }

  private ensureAutoScrollLoop(): void {
    if (this.autoScrollRaf !== null || this.destroyed) return;
    const tick = (): void => {
      this.autoScrollRaf = null;
      if (this.destroyed || !this.mode || this.mode.kind === "row-resize" || !this.mode.active) {
        return;
      }

      if (this.mode.kind === "col") {
        const vpRect = this.opts.viewportEl.getBoundingClientRect();
        const edge = 36;
        let dx = 0;
        if (this.lastClientX < vpRect.left + edge) {
          dx = -16;
        } else if (this.lastClientX > vpRect.right - edge) {
          dx = 16;
        }
        if (dx !== 0) {
          const maxLeft = Math.max(0, this.opts.getTotalWidth() - this.opts.getViewportWidth());
          const next = clamp(this.opts.getScrollLeft() + dx, 0, maxLeft);
          if (next !== this.opts.getScrollLeft()) {
            this.opts.setScrollLeft(next);
            this.updateColumnTarget(this.lastClientX);
          }
        }
      } else if (this.mode.kind === "row") {
        const bRect = this.opts.bodyEl.getBoundingClientRect();
        const edge = 32;
        let dy = 0;
        if (this.lastClientY < bRect.top + edge) {
          dy = -14;
        } else if (this.lastClientY > bRect.bottom - edge) {
          dy = 14;
        }
        if (dy !== 0) {
          const nextTop = clamp(this.opts.getScrollTop() + dy, 0, this.opts.getMaxScrollTop());
          if (nextTop !== this.opts.getScrollTop()) {
            this.opts.setScrollTop(nextTop);
            this.updateRowTarget(this.lastClientY);
          }
        }
      }

      this.autoScrollRaf = requestAnimationFrame(tick);
    };
    this.autoScrollRaf = requestAnimationFrame(tick);
  }

  /** 按当前预览行高移动行高辅助线（rAF 合并，每帧最多一次） */
  private readonly paintRowResizeGuide = (): void => {
    this.rowResizeFrame = null;
    if (!this.mode || this.mode.kind !== "row-resize") return;
    this.ensureRowResizeGuide(this.mode.rowTopInBody + this.mode.nextHeight, this.mode.nextHeight);
  };

  /** 行高拖拽中按 Esc 取消本次调整 */
  private readonly handleResizeKeyDown = (event: KeyboardEvent): void => {
    if (event.key !== "Escape" || !this.mode || this.mode.kind !== "row-resize") return;
    event.preventDefault();
    event.stopPropagation();
    this.mode.nextHeight = this.mode.startHeight;
    this.handlePointerUp();
  };

  private readonly handlePointerUp = (): void => {
    // 松手前补算尚未执行的那一帧命中测试，保证落点与最后指针位置一致
    if (this.dropTargetFrame !== null && this.mode?.kind === "col") {
      this.updateColumnTarget(this.lastClientX);
    } else if (this.dropTargetFrame !== null && this.mode?.kind === "row") {
      this.updateRowTarget(this.lastClientY);
    }
    const activeMode = this.mode;
    this.cleanupActiveVisuals();
    this.detachWindowListeners();
    window.removeEventListener("keydown", this.handleResizeKeyDown, true);
    this.mode = null;
    this.pointerId = null;

    if (!activeMode || this.destroyed) return;
    if (activeMode.kind === "row-resize") {
      if (activeMode.nextHeight !== activeMode.startHeight) {
        this.opts.onRowResize(activeMode.rowKey, activeMode.renderIndex, activeMode.nextHeight);
      }
      return;
    }
    if (activeMode.kind === "col" && activeMode.active && activeMode.targetColId) {
      this.opts.onColumnReorder(activeMode.sourceColId, activeMode.targetColId, activeMode.position);
      return;
    }
    if (activeMode.kind === "row" && activeMode.active && activeMode.targetKey !== null) {
      this.opts.onRowDrop(activeMode.sourceKey, activeMode.targetKey, activeMode.position);
    }
  };

  private showGhost(label: string, clientX: number, clientY: number): void {
    if (!this.ghostEl) {
      const g = document.createElement("div");
      g.className = "ut-drag-ghost";
      document.body.appendChild(g);
      this.ghostEl = g;
    }
    this.ghostEl.textContent = label;
    this.moveGhost(clientX, clientY);
  }

  private moveGhost(clientX: number, clientY: number): void {
    if (!this.ghostEl) return;
    this.ghostEl.style.transform = `translate3d(${Math.round(clientX + 12)}px, ${Math.round(clientY + 12)}px, 0)`;
  }

  /** 创建或移动行高辅助线
   * @param yInBody 辅助线在表体内的 Y 坐标
   * @param height 当前预览行高，用于徽标展示
   */
  private ensureRowResizeGuide(yInBody: number, height: number): void {
    if (!this.rowResizeGuideEl) {
      const el = document.createElement("div");
      el.className = "ut-row-resize-guide";
      const badge = document.createElement("span");
      badge.className = "ut-resize-badge";
      this.rowResizeBadgeText = document.createTextNode("");
      badge.appendChild(this.rowResizeBadgeText);
      el.appendChild(badge);
      this.opts.bodyEl.appendChild(el);
      this.rowResizeGuideEl = el;
    }
    this.rowResizeGuideEl.style.transform = `translate3d(0, ${Math.max(24, Math.round(yInBody))}px, 0)`;
    if (this.rowResizeBadgeText) this.rowResizeBadgeText.nodeValue = `${height}px`;
  }

  private clearInsideRowHighlight(): void {
    if (this.insideDropRowEl) {
      this.insideDropRowEl.classList.remove("is-drop-inside");
      this.insideDropRowEl = null;
    }
  }

  private cleanupActiveVisuals(): void {
    if (this.autoScrollRaf !== null) {
      cancelAnimationFrame(this.autoScrollRaf);
      this.autoScrollRaf = null;
    }
    if (this.rowResizeFrame !== null) {
      cancelAnimationFrame(this.rowResizeFrame);
      this.rowResizeFrame = null;
    }
    if (this.dropTargetFrame !== null) {
      cancelAnimationFrame(this.dropTargetFrame);
      this.dropTargetFrame = null;
    }
    document.body.classList.remove("ut-dragging-col", "ut-dragging-row", "ut-resizing-row");
    this.ghostEl?.remove();
    this.ghostEl = null;
    if (this.colIndicatorEl) this.colIndicatorEl.style.display = "none";
    if (this.rowIndicatorEl) this.rowIndicatorEl.style.display = "none";
    this.rowResizeGuideEl?.remove();
    this.rowResizeGuideEl = null;
    this.rowResizeBadgeText = null;
    this.clearInsideRowHighlight();
  }

  /** 销毁拖拽控制器 */
  destroy(): void {
    if (this.destroyed) return;
    this.destroyed = true;
    this.cleanupActiveVisuals();
    this.detachWindowListeners();
    window.removeEventListener("keydown", this.handleResizeKeyDown, true);
    this.opts.headerEl.removeEventListener("pointerdown", this.handleHeaderPointerDown);
    this.opts.bodyEl.removeEventListener("pointerdown", this.handleBodyPointerDown);
    this.colIndicatorEl?.remove();
    this.colIndicatorEl = null;
    this.rowIndicatorEl?.remove();
    this.rowIndicatorEl = null;
  }
}

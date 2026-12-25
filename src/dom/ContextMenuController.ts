import {
  isObject,
  type ContextMenuConfig,
  type ContextMenuContext,
  type ContextMenuItem,
  type ContextMenuZone,
  type GridInstance,
  type LayoutColumn,
  type RowKey,
} from "../core";
import { attachPopupLayer, type PopupLayerOptions } from "./popupLayer";

export interface ContextMenuControllerOptions<Row> {
  rootEl: HTMLElement;
  headerEl: HTMLElement;
  bodyEl: HTMLElement;
  pinnedBottomEl: HTMLElement;
  grid: GridInstance<Row>;
  getConfig: () => boolean | ContextMenuConfig<Row> | undefined;
  getPopupLayerOptions?: () => PopupLayerOptions;
  getColumn: (colId: string) => LayoutColumn<Row> | undefined;
  getDataByRenderIndex: (
    renderIndex: number,
  ) => { row: Row; rowKey: RowKey; dataIndex: number } | null;
  canUndo: () => boolean;
  canRedo: () => boolean;
  canExpandRow: (row: Row, dataIndex: number) => boolean;
  isRowExpanded: (rowKey: RowKey) => boolean;
  toggleSortColumn: (colId: string, order: "asc" | "desc" | null) => void;
  setColumnFixed: (colId: string, fixed: "left" | "right" | null) => void;
  hideColumn: (colId: string) => void;
  exportCsvData: () => void;
}

/**
 * 表头 / 表体 / 表尾一体化右键菜单控制器（按需挂载、自动视口防溢出）。
 */
export class ContextMenuController<Row = Record<string, unknown>> {
  private readonly opts: ContextMenuControllerOptions<Row>;
  private menuEl: HTMLDivElement | null = null;
  private currentItems: ContextMenuItem<Row>[] = [];
  private currentCtx: ContextMenuContext<Row> | null = null;
  private bound = false;
  private destroyed = false;

  constructor(options: ContextMenuControllerOptions<Row>) {
    this.opts = options;
    this.syncEnabled();
  }

  /** 根据配置动态绑定或卸载右键监听 */
  syncEnabled(): void {
    if (this.destroyed) return;
    const raw = this.opts.getConfig();
    const enabled = Boolean(raw && (raw === true || raw.enabled !== false));
    if (enabled && !this.bound) {
      this.opts.rootEl.addEventListener("contextmenu", this.handleContextMenu);
      document.addEventListener("pointerdown", this.handleDocumentPointerDown, true);
      document.addEventListener("keydown", this.handleDocumentKeyDown);
      window.addEventListener("resize", this.close);
      this.bound = true;
    } else if (!enabled && this.bound) {
      this.close();
      this.unbindListeners();
    }
  }

  private unbindListeners(): void {
    if (!this.bound) return;
    this.opts.rootEl.removeEventListener("contextmenu", this.handleContextMenu);
    document.removeEventListener("pointerdown", this.handleDocumentPointerDown, true);
    document.removeEventListener("keydown", this.handleDocumentKeyDown);
    window.removeEventListener("resize", this.close);
    this.bound = false;
  }

  private readonly handleContextMenu = (event: MouseEvent): void => {
    if (this.destroyed) return;
    const target = event.target as HTMLElement | null;
    if (!target || target.closest("[data-ut-grid-id]") !== this.opts.rootEl) return;

    const raw = this.opts.getConfig();
    if (!raw || (isObject(raw) && raw.enabled === false)) return;

    let zone: ContextMenuZone = "body";
    if (this.opts.headerEl.contains(target)) {
      zone = "header";
    } else if (this.opts.pinnedBottomEl.contains(target)) {
      zone = "footer";
    } else if (!this.opts.bodyEl.contains(target)) {
      return;
    }

    const colEl = target.closest<HTMLElement>("[data-col-id]");
    const colId = colEl?.dataset.colId ?? null;
    const layoutCol = colId ? this.opts.getColumn(colId) : undefined;

    let row: Row | null = null;
    let rowKey: RowKey | null = null;
    let rowIndex = -1;
    if (zone === "body") {
      const rowEl = target.closest<HTMLElement>(".ut-row");
      const rowIdxStr = rowEl
        ? rowEl.dataset.rowIndex
        : target.closest<HTMLElement>(".ut-span-cell[data-row-index]")?.dataset.rowIndex;
      if (rowIdxStr !== undefined) {
        const idx = Number(rowIdxStr);
        const item = this.opts.getDataByRenderIndex(idx);
        if (item) {
          row = item.row;
          rowKey = item.rowKey;
          rowIndex = item.dataIndex;
        }
      }
    }

    const ctx: ContextMenuContext<Row> = {
      zone,
      row,
      rowKey,
      rowIndex,
      column: layoutCol?.def ?? null,
      colId,
      grid: this.opts.grid,
    };

    const defaults = this.buildDefaultItems(ctx, layoutCol);
    const items = isObject(raw) && raw.items ? raw.items(ctx, defaults) : defaults;
    if (!items || items.length === 0) return;

    event.preventDefault();
    event.stopPropagation();
    this.openMenu(event.clientX, event.clientY, ctx, items);
  };

  private buildDefaultItems(
    ctx: ContextMenuContext<Row>,
    layoutCol: LayoutColumn<Row> | undefined,
  ): ContextMenuItem<Row>[] {
    const { zone, colId, row, rowKey, rowIndex } = ctx;
    const items: ContextMenuItem<Row>[] = [];

    if (zone === "header" && colId && layoutCol) {
      if (layoutCol.sortable) {
        items.push(
          {
            id: "sort-asc",
            label: "按此列升序",
            action: () => this.opts.toggleSortColumn(colId, "asc"),
          },
          {
            id: "sort-desc",
            label: "按此列降序",
            action: () => this.opts.toggleSortColumn(colId, "desc"),
          },
          {
            id: "sort-clear",
            label: "清除排序",
            action: () => this.opts.toggleSortColumn(colId, null),
          },
          { type: "separator" },
        );
      }
      if (!layoutCol.def.type) {
        items.push(
          {
            id: "pin-left",
            label: "固定在左侧",
            disabled: layoutCol.fixed === "left",
            action: () => this.opts.setColumnFixed(colId, "left"),
          },
          {
            id: "pin-none",
            label: "取消固定（随中间滚动）",
            disabled: layoutCol.fixed === null,
            action: () => this.opts.setColumnFixed(colId, null),
          },
          {
            id: "pin-right",
            label: "固定在右侧",
            disabled: layoutCol.fixed === "right",
            action: () => this.opts.setColumnFixed(colId, "right"),
          },
          { type: "separator" },
          {
            id: "hide-col",
            label: `隐藏列「${layoutCol.def.title || colId}」`,
            action: () => this.opts.hideColumn(colId),
          },
        );
      }
      return items;
    }

    if (zone === "footer") {
      items.push(
        {
          id: "copy-selected-footer",
          label: "复制当前选区",
          shortcut: "Ctrl+C",
          action: () => void this.opts.grid.copySelection(),
        },
        {
          id: "export-data",
          label: "触发全表数据读取（导出快照）",
          action: () => this.opts.exportCsvData(),
        },
      );
      return items;
    }

    items.push(
      {
        id: "copy-range",
        label: "复制选区内容",
        shortcut: "Ctrl+C",
        action: () => void this.opts.grid.copySelection(),
      },
      {
        id: "copy-with-header",
        label: "复制选区（含列标题）",
        action: () => void this.opts.grid.copySelection({ includeHeaders: true }),
      },
      { type: "separator" },
      {
        id: "undo",
        label: "撤销上一步修改",
        shortcut: "Ctrl+Z",
        disabled: !this.opts.canUndo(),
        action: () => {
          this.opts.grid.undo();
        },
      },
      {
        id: "redo",
        label: "重做修改",
        shortcut: "Ctrl+Y",
        disabled: !this.opts.canRedo(),
        action: () => {
          this.opts.grid.redo();
        },
      },
      {
        id: "search",
        label: "表内查找替换",
        shortcut: "Ctrl+F",
        action: () => this.opts.grid.openSearch(),
      },
    );

    if (row && rowKey !== null && this.opts.canExpandRow(row, rowIndex)) {
      items.push(
        { type: "separator" },
        {
          id: "toggle-expand",
          label: this.opts.isRowExpanded(rowKey) ? "收起当前行详情" : "展开当前行详情",
          action: () => this.opts.grid.toggleRowExpand(rowKey),
        },
      );
    }

    if (colId && layoutCol && !layoutCol.def.type) {
      items.push(
        { type: "separator" },
        {
          id: "col-pin-toggle",
          label: layoutCol.fixed === "left" ? "取消左侧固定" : "固定该列到左侧",
          action: () =>
            this.opts.setColumnFixed(colId, layoutCol.fixed === "left" ? null : "left"),
        },
      );
    }

    return items;
  }

  private openMenu(
    clientX: number,
    clientY: number,
    ctx: ContextMenuContext<Row>,
    items: ContextMenuItem<Row>[],
  ): void {
    if (!this.menuEl) {
      const el = document.createElement("div");
      el.className = "ut-context-menu";
      el.setAttribute("role", "menu");
      el.hidden = true;
      this.menuEl = el;
    }
    attachPopupLayer(
      this.menuEl,
      this.opts.rootEl,
      this.opts.getPopupLayerOptions?.(),
      10050,
      50,
    );

    this.currentCtx = ctx;
    this.currentItems = items;
    this.menuEl.dataset.theme = this.opts.rootEl.dataset.theme ?? "light";
    if (this.opts.rootEl.dataset.themeLocked === "1") {
      this.menuEl.dataset.themeLocked = "1";
    } else {
      delete this.menuEl.dataset.themeLocked;
    }
    this.menuEl.textContent = "";

    for (let i = 0; i < items.length; i++) {
      const item = items[i]!;
      if (item.type === "separator") {
        const sep = document.createElement("div");
        sep.className = "ut-context-sep";
        this.menuEl.appendChild(sep);
        continue;
      }

      const btn = document.createElement("button");
      btn.type = "button";
      btn.className = "ut-context-item";
      if (item.id) btn.dataset.menuItemId = item.id;
      if (item.danger) btn.classList.add("is-danger");
      if (item.disabled) btn.disabled = true;

      const labelSpan = document.createElement("span");
      labelSpan.className = "ut-context-label";
      labelSpan.textContent = item.label ?? "";
      btn.appendChild(labelSpan);

      if (item.shortcut) {
        const scSpan = document.createElement("span");
        scSpan.className = "ut-context-shortcut";
        scSpan.textContent = item.shortcut;
        btn.appendChild(scSpan);
      }

      btn.addEventListener("click", (e) => {
        e.stopPropagation();
        if (item.disabled) return;
        const capturedCtx = this.currentCtx;
        this.close();
        if (capturedCtx) item.action?.(capturedCtx);
      });
      this.menuEl.appendChild(btn);
    }

    this.menuEl.hidden = false;
    const menuW = this.menuEl.offsetWidth || 190;
    const menuH = this.menuEl.offsetHeight || 160;
    const left = Math.max(8, Math.min(window.innerWidth - menuW - 8, clientX));
    const top = Math.max(8, Math.min(window.innerHeight - menuH - 8, clientY));
    this.menuEl.style.left = `${Math.round(left)}px`;
    this.menuEl.style.top = `${Math.round(top)}px`;
  }

  private readonly handleDocumentPointerDown = (event: PointerEvent): void => {
    if (!this.menuEl || this.menuEl.hidden) return;
    const target = event.target as Node | null;
    if (target && this.menuEl.contains(target)) return;
    this.close();
  };

  private readonly handleDocumentKeyDown = (event: KeyboardEvent): void => {
    if (event.key === "Escape") {
      this.close();
    }
  };

  /** 关闭并隐藏右键菜单 */
  readonly close = (): void => {
    if (this.menuEl && !this.menuEl.hidden) {
      this.menuEl.hidden = true;
    }
    this.currentItems = [];
    this.currentCtx = null;
  };

  /** 销毁控制器并移除全局菜单节点 */
  destroy(): void {
    if (this.destroyed) return;
    this.destroyed = true;
    this.close();
    this.unbindListeners();
    this.menuEl?.remove();
    this.menuEl = null;
  }
}

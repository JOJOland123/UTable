import {
  isNumber,
  type ColumnStateSnapshot,
  type ContextMenuConfig,
  type FlashConfig,
  type GridInstance,
  type GridLayerSlot,
  type GridPlugin,
  type RowKey,
  type SearchConfig,
  type StatusBarConfig,
  type UndoRedoConfig,
} from "../core";
import { attachPopupLayer } from "../dom/popupLayer";

export type { GridPlugin, GridPluginContext } from "../core";

/** 插件注册表骨架 */
export interface BuiltinPluginRegistry<Row = Record<string, unknown>> {
  /** 已注册插件映射表（按插件名称索引） */
  plugins: Map<string, GridPlugin<Row>>;
}

/**
 * 创建空的插件注册表实例。
 */
export function createPluginRegistry<Row = Record<string, unknown>>(): BuiltinPluginRegistry<Row> {
  return {
    plugins: new Map(),
  };
}

/** 创建底部聚合状态栏插件：向 footer-after 图层挂载状态条并自动同步勾选/框选计数 */
export function createStatusBarPlugin<Row = Record<string, unknown>>(
  config?: StatusBarConfig,
): GridPlugin<Row> {
  return {
    name: "utable:status-bar",
    install(ctx) {
      if (config?.enabled === false) {
        return () => {};
      }
      const bar = document.createElement("div");
      bar.className = "ut-plugin-status-bar";
      if (isNumber(config?.height)) {
        bar.style.height = `${config.height}px`;
      }

      const syncText = (): void => {
        const total = ctx.grid.getDisplayData().length;
        const selected = ctx.grid.getSelectionState().selectedCount;
        const range = ctx.grid.getSelectedRange();
        const rangeCells = range
          ? (Math.abs(range.endRow - range.startRow) + 1)
          : 0;
        bar.textContent = `总行 ${total.toLocaleString("en-US")} · 已选 ${selected.toLocaleString("en-US")}${rangeCells > 0 ? ` · 选区行 ${rangeCells}` : ""}`;
      };

      const removeLayer = ctx.registerLayer("footer-after", bar);
      syncText();
      const unsubSelection = ctx.on("checkbox-change", syncText);
      const unsubRange = ctx.on("range-selection-change", syncText);
      const unsubFilter = ctx.on("filter-change", syncText);
      const unsubRow = ctx.on("row-change", syncText);

      return () => {
        unsubSelection();
        unsubRange();
        unsubFilter();
        unsubRow();
        removeLayer();
      };
    },
  };
}

/** 创建撤销/重做键盘桥接插件：未焦点在输入框时绑定 Ctrl/Cmd+Z 与 Ctrl/Cmd+Y */
export function createUndoRedoPlugin<Row = Record<string, unknown>>(
  config?: UndoRedoConfig,
): GridPlugin<Row> {
  return {
    name: "utable:undo-redo",
    install(ctx) {
      if (config?.enabled === false) {
        return () => {};
      }
      const onKeyDown = (event: KeyboardEvent): void => {
        if (!(event.ctrlKey || event.metaKey)) return;
        const target = event.target;
        if (
          target instanceof HTMLElement &&
          (target.tagName === "INPUT" ||
            target.tagName === "TEXTAREA" ||
            target.tagName === "SELECT" ||
            target.isContentEditable)
        ) {
          return;
        }
        const key = event.key.toLowerCase();
        if (key === "z" && !event.shiftKey) {
          if (ctx.grid.undo()) event.preventDefault();
        } else if (key === "y" || (key === "z" && event.shiftKey)) {
          if (ctx.grid.redo()) event.preventDefault();
        }
      };
      document.addEventListener("keydown", onKeyDown);
      return () => {
        document.removeEventListener("keydown", onKeyDown);
      };
    },
  };
}

/** 创建右键上下文菜单事件插件 */
export function createContextMenuPlugin<Row = Record<string, unknown>>(
  config?: ContextMenuConfig<Row> & {
    onCellInspect?: (payload: { row: Row; rowKey: RowKey; colId: string }) => void;
  },
): GridPlugin<Row> {
  return {
    name: "utable:context-menu",
    install(ctx) {
      if (config?.enabled === false) {
        return () => {};
      }
      const unsub = ctx.on("cell-click", (payload) => {
        config?.onCellInspect?.({
          row: payload.row,
          rowKey: payload.rowKey,
          colId: payload.colId,
        });
      });
      return unsub;
    },
  };
}

/** 创建表内 Ctrl/Cmd+F 查找快捷键桥接插件 */
export function createSearchPlugin<Row = Record<string, unknown>>(
  config?: SearchConfig,
): GridPlugin<Row> {
  return {
    name: "utable:search",
    install(ctx) {
      if (config?.enabled === false) {
        return () => {};
      }
      const onKeyDown = (event: KeyboardEvent): void => {
        if ((event.ctrlKey || event.metaKey) && event.key.toLowerCase() === "f") {
          ctx.grid.openSearch();
        }
      };
      document.addEventListener("keydown", onKeyDown);
      return () => {
        document.removeEventListener("keydown", onKeyDown);
      };
    },
  };
}

/** 创建单元格变更闪现提示插件：监听 row-change 并自动触发对应格闪烁 */
export function createFlashChangesPlugin<Row = Record<string, unknown>>(
  config?: FlashConfig,
): GridPlugin<Row> {
  return {
    name: "utable:flash-changes",
    install(ctx) {
      if (config?.enabled === false) {
        return () => {};
      }
      const unsub = ctx.on("row-change", ({ rowKey, changes }) => {
        const targets: Array<{ rowKey: RowKey; colId: string }> = [];
        for (let i = 0; i < changes.length; i++) {
          const colId = changes[i]!.colId;
          if (colId) {
            targets.push({ rowKey, colId });
          }
        }
        if (targets.length > 0) {
          ctx.grid.flashCells(targets);
        }
      });
      return unsub;
    },
  };
}

/** 创建自定义行过滤插件：通过 registerRowTransform("filter") 按业务谓词过滤行 */
export function createRowFilterPlugin<Row = Record<string, unknown>>(
  name: string,
  predicate: (row: Row, index: number) => boolean,
): GridPlugin<Row> {
  return {
    name,
    install(ctx) {
      return ctx.registerRowTransform("filter", (rows) =>
        rows.filter((item) => item.type !== "data" || predicate(item.row, item.rowIndex)),
      );
    },
  };
}

/** 创建自定义插槽图层插件：向 header-after / body-overlay / footer-after 注入自定义节点 */
export function createBannerLayerPlugin<Row = Record<string, unknown>>(
  name: string,
  slot: GridLayerSlot,
  render: (el: HTMLElement, grid: GridInstance<Row>) => void | (() => void),
): GridPlugin<Row> {
  return {
    name,
    install(ctx) {
      const container = document.createElement("div");
      const removeLayer = ctx.registerLayer(slot, container);
      const extraCleanup = render(container, ctx.grid);
      return () => {
        extraCleanup?.();
        removeLayer();
      };
    },
  };
}

/** 列设置面板插件配置 */
export interface ColumnSettingsPluginConfig {
  /** 面板左侧标题文案 */
  title?: string;
  /** 是否展示一键导出 CSV 按钮（默认 true） */
  allowExport?: boolean;
  /** 列设置按钮文案（默认 "列设置"） */
  settingsButtonText?: string;
  /** 导出按钮文案（默认 "导出 CSV"） */
  exportButtonText?: string;
}

/** 创建内置列设置工具栏插件：支持列显隐、左右固定、上下调整顺序、重置与导出 CSV */
export function createColumnSettingsPlugin<Row = Record<string, unknown>>(
  config?: ColumnSettingsPluginConfig,
): GridPlugin<Row> {
  return {
    name: "utable:column-settings",
    install(ctx) {
      const bar = document.createElement("div");
      bar.className = "ut-col-settings-bar";

      const titleEl = document.createElement("span");
      titleEl.textContent = config?.title ?? "";
      bar.appendChild(titleEl);

      const actionsEl = document.createElement("div");
      actionsEl.className = "ut-col-settings-actions";

      const settingsBtn = document.createElement("button");
      settingsBtn.type = "button";
      settingsBtn.className = "ut-col-settings-btn";
      settingsBtn.textContent = config?.settingsButtonText ?? "列设置";
      actionsEl.appendChild(settingsBtn);

      if (config?.allowExport !== false) {
        const exportBtn = document.createElement("button");
        exportBtn.type = "button";
        exportBtn.className = "ut-col-settings-btn";
        exportBtn.textContent = config?.exportButtonText ?? "导出 CSV";
        exportBtn.addEventListener("click", () => {
          const matrix = ctx.grid.getExportData();
          const esc = (v: string | number | boolean | null | undefined): string => {
            if (v === null || v === undefined) return "";
            const raw = String(v);
            return /[,"\r\n]/.test(raw) ? `"${raw.replace(/"/g, '""')}"` : raw;
          };
          const lines = [
            matrix.headers.map(esc).join(","),
            ...matrix.rows.map((r) => r.map(esc).join(",")),
          ];
          const blob = new Blob([`\uFEFF${lines.join("\r\n")}`], {
            type: "text/csv;charset=utf-8;",
          });
          const url = URL.createObjectURL(blob);
          const link = document.createElement("a");
          link.href = url;
          link.download = "utable-export.csv";
          document.body.appendChild(link);
          link.click();
          link.remove();
          URL.revokeObjectURL(url);
        });
        actionsEl.appendChild(exportBtn);
      }

      bar.appendChild(actionsEl);

      const initialSnapshot = ctx.grid.getColumnState().map((s) => ({ ...s }));
      let popoverEl: HTMLDivElement | null = null;
      let isOpen = false;

      const buildList = (): void => {
        if (!popoverEl) return;
        const listEl = popoverEl.querySelector<HTMLElement>(".ut-col-settings-list");
        if (!listEl) return;
        listEl.textContent = "";

        const state = ctx.grid
          .getColumnState()
          .slice()
          .sort((a, b) => a.order - b.order);

        const applyNextState = (next: ColumnStateSnapshot[]): void => {
          const reindexed = next.map((item, idx) => ({ ...item, order: idx }));
          ctx.grid.applyColumnState(reindexed);
          buildList();
        };

        for (let i = 0; i < state.length; i++) {
          const item = state[i]!;
          const row = document.createElement("div");
          row.className = "ut-col-settings-row";

          const checkLabel = document.createElement("label");
          checkLabel.className = "ut-col-settings-check";
          const checkbox = document.createElement("input");
          checkbox.type = "checkbox";
          checkbox.checked = item.visible !== false;
          checkbox.addEventListener("change", () => {
            const next = state.map((s) =>
              s.id === item.id ? { ...s, visible: checkbox.checked } : s,
            );
            applyNextState(next);
          });
          const nameSpan = document.createElement("span");
          nameSpan.className = "ut-col-settings-label";
          nameSpan.textContent = item.id;
          checkLabel.append(checkbox, nameSpan);

          const ops = document.createElement("div");
          ops.className = "ut-col-settings-row-ops";

          const fixLeftBtn = document.createElement("button");
          fixLeftBtn.type = "button";
          fixLeftBtn.className = `ut-col-settings-mini-btn${item.fixed === "left" ? " is-active" : ""}`;
          fixLeftBtn.title = "固定左侧";
          fixLeftBtn.textContent = "左";
          fixLeftBtn.addEventListener("click", () => {
            const nextFixed = item.fixed === "left" ? null : "left";
            applyNextState(state.map((s) => (s.id === item.id ? { ...s, fixed: nextFixed } : s)));
          });

          const fixRightBtn = document.createElement("button");
          fixRightBtn.type = "button";
          fixRightBtn.className = `ut-col-settings-mini-btn${item.fixed === "right" ? " is-active" : ""}`;
          fixRightBtn.title = "固定右侧";
          fixRightBtn.textContent = "右";
          fixRightBtn.addEventListener("click", () => {
            const nextFixed = item.fixed === "right" ? null : "right";
            applyNextState(state.map((s) => (s.id === item.id ? { ...s, fixed: nextFixed } : s)));
          });

          const upBtn = document.createElement("button");
          upBtn.type = "button";
          upBtn.className = "ut-col-settings-mini-btn";
          upBtn.title = "上移";
          upBtn.textContent = "↑";
          upBtn.disabled = i === 0;
          upBtn.addEventListener("click", () => {
            if (i === 0) return;
            const copy = state.slice();
            const tmp = copy[i - 1]!;
            copy[i - 1] = copy[i]!;
            copy[i] = tmp;
            applyNextState(copy);
          });

          const downBtn = document.createElement("button");
          downBtn.type = "button";
          downBtn.className = "ut-col-settings-mini-btn";
          downBtn.title = "下移";
          downBtn.textContent = "↓";
          downBtn.disabled = i === state.length - 1;
          downBtn.addEventListener("click", () => {
            if (i >= state.length - 1) return;
            const copy = state.slice();
            const tmp = copy[i + 1]!;
            copy[i + 1] = copy[i]!;
            copy[i] = tmp;
            applyNextState(copy);
          });

          ops.append(fixLeftBtn, fixRightBtn, upBtn, downBtn);
          row.append(checkLabel, ops);
          listEl.appendChild(row);
        }
      };

      const closePopover = (): void => {
        isOpen = false;
        if (popoverEl) popoverEl.hidden = true;
      };

      const openPopover = (): void => {
        if (!popoverEl) {
          popoverEl = document.createElement("div");
          popoverEl.className = "ut-col-settings-popover";

          const head = document.createElement("div");
          head.className = "ut-col-settings-head";
          const title = document.createElement("span");
          title.textContent = "列配置与固定";
          const resetBtn = document.createElement("button");
          resetBtn.type = "button";
          resetBtn.className = "ut-col-settings-reset";
          resetBtn.textContent = "重置";
          resetBtn.addEventListener("click", () => {
            ctx.grid.applyColumnState(initialSnapshot.map((s) => ({ ...s })));
            buildList();
          });
          head.append(title, resetBtn);

          const list = document.createElement("div");
          list.className = "ut-col-settings-list";
          popoverEl.append(head, list);
        }

        const hostRoot = bar.closest<HTMLElement>(".ut-root") ?? bar;
        attachPopupLayer(popoverEl, hostRoot, undefined, 10060, 60);
        popoverEl.dataset.theme = ctx.grid.getTheme();
        if (hostRoot.dataset.themeLocked === "1") {
          popoverEl.dataset.themeLocked = "1";
        } else {
          delete popoverEl.dataset.themeLocked;
        }
        buildList();
        popoverEl.hidden = false;
        const btnRect = settingsBtn.getBoundingClientRect();
        const top = Math.min(window.innerHeight - 368, Math.round(btnRect.bottom + 6));
        const left = Math.max(8, Math.min(Math.round(btnRect.right - 280), window.innerWidth - 288));
        popoverEl.style.top = `${Math.max(8, top)}px`;
        popoverEl.style.left = `${left}px`;
        isOpen = true;
      };

      settingsBtn.addEventListener("click", (e) => {
        e.stopPropagation();
        if (isOpen) closePopover();
        else openPopover();
      });

      const onDocPointerDown = (e: PointerEvent): void => {
        if (!isOpen) return;
        const target = e.target;
        if (
          target instanceof Node &&
          (settingsBtn.contains(target) || popoverEl?.contains(target))
        ) {
          return;
        }
        closePopover();
      };
      document.addEventListener("pointerdown", onDocPointerDown);

      const removeLayer = ctx.registerLayer("header-after", bar);
      return () => {
        document.removeEventListener("pointerdown", onDocPointerDown);
        popoverEl?.remove();
        popoverEl = null;
        removeLayer();
      };
    },
  };
}

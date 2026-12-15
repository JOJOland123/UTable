import {
  isNumber,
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
        const total = ctx.grid.getData().length;
        const selected = ctx.grid.getSelectionState().selectedCount;
        const range = ctx.grid.getSelectedRange();
        const rangeCells = range
          ? (Math.abs(range.endRow - range.startRow) + 1)
          : 0;
        bar.textContent = `总行 ${total.toLocaleString("en-US")} · 已选 ${selected.toLocaleString("en-US")}${rangeCells > 0 ? ` · 选区行 ${rangeCells}` : ""}`;
      };

      const removeLayer = ctx.registerLayer("footer-after", bar);
      syncText();
      const unsubSelection = ctx.on("selection-change", syncText);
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

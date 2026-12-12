import type {
  ContextMenuConfig,
  FlashConfig,
  GridPlugin,
  SearchConfig,
  StatusBarConfig,
  UndoRedoConfig,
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

/** 创建底部聚合状态栏插件（绑定键盘/事件观察钩子并返回规范化插件对象） */
export function createStatusBarPlugin<Row = Record<string, unknown>>(
  _config?: StatusBarConfig,
): GridPlugin<Row> {
  return {
    name: "utable:status-bar",
    install() {
      return () => {};
    },
  };
}

/** 创建撤销/重做与脏标记插件 */
export function createUndoRedoPlugin<Row = Record<string, unknown>>(
  _config?: UndoRedoConfig,
): GridPlugin<Row> {
  return {
    name: "utable:undo-redo",
    install() {
      return () => {};
    },
  };
}

/** 创建右键上下文菜单插件 */
export function createContextMenuPlugin<Row = Record<string, unknown>>(
  _config?: ContextMenuConfig<Row>,
): GridPlugin<Row> {
  return {
    name: "utable:context-menu",
    install() {
      return () => {};
    },
  };
}

/** 创建表内 Ctrl+F 查找与替换插件 */
export function createSearchPlugin<Row = Record<string, unknown>>(
  _config?: SearchConfig,
): GridPlugin<Row> {
  return {
    name: "utable:search",
    install() {
      return () => {};
    },
  };
}

/** 创建单元格变更闪现提示插件 */
export function createFlashChangesPlugin<Row = Record<string, unknown>>(
  _config?: FlashConfig,
): GridPlugin<Row> {
  return {
    name: "utable:flash-changes",
    install() {
      return () => {};
    },
  };
}

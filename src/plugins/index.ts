import type { GridPlugin } from "../core";

export type { GridPlugin, GridPluginContext } from "../core";

/** 插件注册表骨架（将在 P1/P2 阶段逐步填充标准插件） */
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

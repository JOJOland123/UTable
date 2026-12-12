import type { CustomMountAdapter } from "../core";

export type { CustomMountAdapter } from "../core";

/** Vue 胶水层挂载工厂参数（将在 P3 阶段基于 Teleport Portal 池实现） */
export interface VueAdapterFactoryOptions<TParams = unknown> {
  /** 挂载及参数更新时的渲染回调 */
  render: (container: HTMLElement, params: TParams) => void;
  /** 单元格或节点卸载时的清理回调 */
  cleanup?: (container: HTMLElement) => void;
}

/**
 * 创建框架无关的 CustomMountAdapter 桥接占位。
 * @param options Vue 挂载与清理回调
 */
export function createVueMountAdapter<TParams = unknown>(
  options: VueAdapterFactoryOptions<TParams>,
): CustomMountAdapter<TParams> {
  return {
    mount(container, params) {
      options.render(container, params);
    },
    update(container, params) {
      options.render(container, params);
    },
    unmount(container) {
      options.cleanup?.(container);
    },
  };
}

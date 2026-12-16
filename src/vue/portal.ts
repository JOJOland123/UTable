import {
  Teleport,
  defineComponent,
  h,
  shallowRef,
  type PropType,
  type ShallowRef,
  type VNode,
  type VNodeChild,
} from "vue";
import type { CustomMountAdapter } from "../core";

export type { CustomMountAdapter } from "../core";

/** Vue 胶水层挂载工厂参数 */
export interface VueAdapterFactoryOptions<TParams = unknown> {
  /** 挂载及参数更新时的渲染回调 */
  render: (container: HTMLElement, params: TParams) => void;
  /** 单元格或节点卸载时的清理回调 */
  cleanup?: (container: HTMLElement) => void;
}

/**
 * 创建框架无关的 CustomMountAdapter 桥接。
 * @param options 挂载与清理回调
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

interface PortalEntry {
  id: number;
  container: HTMLElement;
  targetEl: HTMLElement;
  paramsRef: ShallowRef<unknown>;
  renderFn: (params: unknown) => VNodeChild;
}

function attachPortalHost(container: HTMLElement): HTMLElement {
  if (typeof document === "undefined") {
    return container;
  }
  const el = document.createElement("div");
  el.className = "ut-vue-cell-portal";
  el.style.display = "contents";
  container.appendChild(el);
  return el;
}

const CellPortalView = defineComponent({
  name: "UTableCellPortalView",
  props: {
    /** 单格插槽参数浅响应式引用 */
    paramsRef: {
      type: Object as PropType<ShallowRef<unknown>>,
      required: true,
    },
    /** 对应的 Vue 插槽渲染函数 */
    renderFn: {
      type: Function as PropType<(params: unknown) => VNodeChild>,
      required: true,
    },
  },
  setup(props) {
    // 仅追踪单格自身的 paramsRef，池节点滚动复用更新时只重绘该格 VNode
    return () => props.renderFn(props.paramsRef.value);
  },
});

export interface VuePortalPool {
  createAdapter: <TParams>(
    renderFn: (params: TParams) => VNodeChild,
  ) => CustomMountAdapter<TParams>;
  renderPortals: () => VNode[];
  size: () => number;
  clear: () => void;
}

/**
 * 创建基于 Vue `<Teleport>` 的池化 Portal 桥接器：
 * - 配合 `reuseOnRecycle: true`，滚动复用单元格时直接刷新参数 ref 而不销毁重挂 `<Teleport>`；
 * - 真正离开池或卸载组件时才从 Portal 映射表中移除。
 */
export function createVuePortalPool(): VuePortalPool {
  const entries = new Map<HTMLElement, PortalEntry>();
  const version = shallowRef(0);
  let nextPortalId = 1;

  const createAdapter = <TParams>(
    renderFn: (params: TParams) => VNodeChild,
  ): CustomMountAdapter<TParams> => {
    const wrappedRender = (raw: unknown): VNodeChild => renderFn(raw as TParams);

    return {
      reuseOnRecycle: true,
      mount(container, params) {
        const existing = entries.get(container);
        if (existing) {
          existing.renderFn = wrappedRender;
          existing.paramsRef.value = params;
          if (existing.targetEl !== container && existing.targetEl.parentElement !== container) {
            container.appendChild(existing.targetEl);
          }
          return;
        }
        const targetEl = attachPortalHost(container);
        entries.set(container, {
          id: nextPortalId++,
          container,
          targetEl,
          paramsRef: shallowRef<unknown>(params),
          renderFn: wrappedRender,
        });
        version.value++;
      },
      update(container, params) {
        const existing = entries.get(container);
        if (!existing) {
          const targetEl = attachPortalHost(container);
          entries.set(container, {
            id: nextPortalId++,
            container,
            targetEl,
            paramsRef: shallowRef<unknown>(params),
            renderFn: wrappedRender,
          });
          version.value++;
          return;
        }
        existing.renderFn = wrappedRender;
        existing.paramsRef.value = params;
      },
      unmount(container) {
        const existing = entries.get(container);
        if (existing) {
          // 先将独立 Teleport 宿主从池格节点脱离（保留其内部锚点直至 Vue 微任务卸载完），避免池格同步 textContent="" 破坏锚点
          if (existing.targetEl !== container) {
            existing.targetEl.remove();
          }
          entries.delete(container);
          version.value++;
        }
      },
    };
  };

  const renderPortals = (): VNode[] => {
    // 订阅 version 变更，新增/移除 Portal 宿主时同步 Teleport 列表
    void version.value;
    if (entries.size === 0) return [];
    const nodes: VNode[] = [];
    for (const entry of entries.values()) {
      nodes.push(
        h(Teleport, { key: entry.id, to: entry.targetEl }, [
          h(CellPortalView, { paramsRef: entry.paramsRef, renderFn: entry.renderFn }),
        ]),
      );
    }
    return nodes;
  };

  const clear = (): void => {
    if (entries.size > 0) {
      for (const entry of entries.values()) {
        if (entry.targetEl !== entry.container) {
          entry.targetEl.remove();
        }
      }
      entries.clear();
      version.value++;
    }
  };

  return {
    createAdapter,
    renderPortals,
    size: () => entries.size,
    clear,
  };
}

/** 独立响应式 Portal 渲染层：将某类 Portal 池（如 Tooltip 与表体插槽）隔离开，互不触发整表重 Diff */
export const VuePortalLayer = defineComponent({
  name: "UTablePortalLayer",
  props: {
    /** 当前渲染层绑定的 Portal 实例池 */
    pool: {
      type: Object as PropType<VuePortalPool>,
      required: true,
    },
  },
  setup(props) {
    return () => props.pool.renderPortals();
  },
});

import {
  isRowKey,
  type DataRenderRow,
  type GridEventMap,
  GridInstance,
  GridLayerSlot,
  GridPlugin,
  GroupFlattenedHeader,
  RenderRow,
  RowKey,
  RowTransformStage,
} from "../core";
import type { RenderEntry } from "./RowPool";

export interface PluginRuntimeOptions<Row> {
  rootEl: HTMLElement;
  canvasEl: HTMLElement;
  pinnedTopEl: HTMLElement;
  bodyEl: HTMLElement;
  getGrid: () => GridInstance<Row>;
  subscribe: <K extends keyof GridEventMap<Row>>(
    event: K,
    handler: GridEventMap<Row>[K],
  ) => () => void;
  onLayerChanged: () => void;
  onTransformsChanged: () => void;
}

type RowTransformFn<Row> = (rows: RenderRow<Row>[]) => RenderRow<Row>[];

/**
 * 表格插件运行时：
 * - 真实接管 `registerLayer`（header-after / body-overlay / footer-after）与 `registerRowTransform`（filter / sort / flatten）；
 * - 跟踪单插件名下全部订阅/图层/变换清理函数，`destroy()` 时兜底零泄漏释放；
 * - 未注册任何变换时 O(1) 零分配短路，不拖累 50k×500 滚动与初始化主路径。
 */
export class PluginRuntime<Row> {
  private readonly opts: PluginRuntimeOptions<Row>;
  private readonly plugins = new Map<string, () => void>();
  private readonly transforms: Record<RowTransformStage, Array<RowTransformFn<Row>>> = {
    filter: [],
    sort: [],
    flatten: [],
  };
  private destroyed = false;

  constructor(options: PluginRuntimeOptions<Row>) {
    this.opts = options;
  }

  /** 安装插件并托管其全部清理钩子（同名插件仅注册一次） */
  use(plugin: GridPlugin<Row>): boolean {
    if (this.destroyed || this.plugins.has(plugin.name)) return false;

    const ownedCleanups: Array<() => void> = [];
    const registerLayer = (slot: GridLayerSlot, el: HTMLElement): (() => void) => {
      el.dataset.utPluginLayer = slot;
      if (slot === "header-after") {
        this.opts.canvasEl.insertBefore(el, this.opts.pinnedTopEl);
      } else if (slot === "body-overlay") {
        this.opts.bodyEl.appendChild(el);
      } else {
        this.opts.rootEl.appendChild(el);
      }
      this.opts.onLayerChanged();

      let removed = false;
      const removeLayer = (): void => {
        if (removed) return;
        removed = true;
        el.remove();
        this.opts.onLayerChanged();
      };
      ownedCleanups.push(removeLayer);
      return removeLayer;
    };

    const registerRowTransform = (stage: RowTransformStage, fn: RowTransformFn<Row>): (() => void) => {
      const list = this.transforms[stage];
      list.push(fn);
      this.opts.onTransformsChanged();

      let removed = false;
      const removeTransform = (): void => {
        if (removed) return;
        removed = true;
        const idx = list.indexOf(fn);
        if (idx >= 0) {
          list.splice(idx, 1);
          this.opts.onTransformsChanged();
        }
      };
      ownedCleanups.push(removeTransform);
      return removeTransform;
    };

    const userCleanup = plugin.install({
      grid: this.opts.getGrid(),
      registerRowTransform,
      registerLayer,
      on: (event, handler) => {
        const unsub = this.opts.subscribe(event, handler);
        ownedCleanups.push(unsub);
        return unsub;
      },
    });

    const compositeCleanup = (): void => {
      try {
        userCleanup?.();
      } finally {
        for (let i = ownedCleanups.length - 1; i >= 0; i--) {
          ownedCleanups[i]!();
        }
        ownedCleanups.length = 0;
      }
    };
    this.plugins.set(plugin.name, compositeCleanup);
    return true;
  }

  /** 检查指定阶段是否挂有插件变换 */
  hasStageTransforms(stage: RowTransformStage): boolean {
    return this.transforms[stage].length > 0;
  }

  /** 检查任意阶段是否挂有插件变换 */
  hasAnyTransforms(): boolean {
    return (
      this.transforms.filter.length > 0 ||
      this.transforms.sort.length > 0 ||
      this.transforms.flatten.length > 0
    );
  }

  /** 执行数据阶段变换（filter / sort） */
  applyDataStage(
    stage: "filter" | "sort",
    rows: Row[],
    getRowKey: (row: Row, index: number) => RowKey,
  ): Row[] {
    const fns = this.transforms[stage];
    if (fns.length === 0) return rows;

    let current: RenderRow<Row>[] = rows.map(
      (row, index): DataRenderRow<Row> => ({
        type: "data",
        rowKey: getRowKey(row, index),
        row,
        rowIndex: index,
      }),
    );

    for (let i = 0; i < fns.length; i++) {
      current = fns[i]!(current);
    }

    const nextRows: Row[] = [];
    for (let i = 0; i < current.length; i++) {
      const item = current[i]!;
      if (item.type === "data") {
        nextRows.push(item.row);
      }
    }
    return nextRows;
  }

  /** 执行展平渲染阶段变换（flatten），支持向表体注入通栏行或重组渲染行 */
  applyFlattenStage(
    entries: RenderEntry<Row>[],
    getRowKey: (row: Row, index: number) => RowKey,
  ): RenderEntry<Row>[] {
    const fns = this.transforms.flatten;
    if (fns.length === 0) return entries;

    const groupCache = new Map<RowKey, GroupFlattenedHeader<Row>>();
    let current: RenderRow<Row>[] = entries.map((entry, idx) => {
      if (entry.kind === "data") {
        return {
          type: "data",
          rowKey: entry.rowKey,
          row: entry.row,
          rowIndex: entry.dataIndex,
        };
      }
      if (entry.kind === "group") {
        groupCache.set(entry.item.groupKey, entry.item);
        return {
          type: "group",
          rowKey: entry.item.groupKey,
          rowIndex: idx,
          groupField: entry.item.field,
          groupValue: entry.item.value,
          level: entry.item.level,
          isExpanded: entry.item.isExpanded,
          children: entry.item.children,
          aggValues: entry.item.aggValues,
        };
      }
      return {
        type: entry.kind,
        rowKey: entry.renderKey,
        row: entry.row,
        rowIndex: entry.dataIndex,
        parentKey: entry.rowKey,
        fullWidthConfig: entry.config,
      };
    });

    for (let i = 0; i < fns.length; i++) {
      current = fns[i]!(current);
    }

    const nextEntries: RenderEntry<Row>[] = [];
    for (let i = 0; i < current.length; i++) {
      const item = current[i]!;
      if (item.type === "data") {
        const key = item.rowKey ?? getRowKey(item.row, item.rowIndex);
        nextEntries.push({
          kind: "data",
          row: item.row,
          rowKey: key,
          dataIndex: item.rowIndex,
        });
      } else if (item.type === "group") {
        const cached = groupCache.get(item.rowKey);
        if (cached) {
          nextEntries.push({ kind: "group", item: cached });
        } else {
          const normalizedAgg: Record<string, string | number> = {};
          if (item.aggValues) {
            for (const [k, v] of Object.entries(item.aggValues)) {
              if (isRowKey(v)) {
                normalizedAgg[k] = v;
              }
            }
          }
          nextEntries.push({
            kind: "group",
            item: {
              kind: "group",
              groupKey: item.rowKey,
              field: item.groupField,
              value: item.groupValue,
              level: item.level,
              count: item.children.length,
              isExpanded: item.isExpanded,
              label: String(item.groupValue ?? ""),
              aggValues: normalizedAgg,
              children: item.children,
            },
          });
        }
      } else {
        nextEntries.push({
          kind: item.type,
          row: item.row,
          rowKey: item.parentKey,
          renderKey: item.rowKey,
          dataIndex: item.rowIndex,
          config: item.fullWidthConfig,
        });
      }
    }
    return nextEntries;
  }

  /** 卸载全部已注册插件并清理图层与行变换 */
  destroy(): void {
    if (this.destroyed) return;
    this.destroyed = true;
    let firstError: unknown;
    let hasError = false;
    for (const cleanup of this.plugins.values()) {
      try {
        cleanup();
      } catch (err) {
        if (!hasError) {
          hasError = true;
          firstError = err;
        }
      }
    }
    this.plugins.clear();
    this.transforms.filter.length = 0;
    this.transforms.sort.length = 0;
    this.transforms.flatten.length = 0;
    if (hasError) throw firstError;
  }
}

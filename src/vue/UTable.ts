import {
  computed,
  defineComponent,
  h,
  inject,
  onBeforeUnmount,
  onMounted,
  provide,
  ref,
  toValue,
  watch,
  type InjectionKey,
  type PropType,
  type Slots,
  type VNodeChild,
} from "vue";
import {
  mergeLocale,
  type CellTooltipConfig,
  type CellTooltipRenderParams,
  type ColumnDef,
  type ExpandConfig,
  type FullWidthRenderParams,
  type FullWidthRowConfig,
  type GridDensity,
  type GridEventMap,
  type GridInstance,
  type GridLocale,
  type GridOptions,
  type GridThemeTokens,
  type GroupConfig,
  type OverflowMode,
  type RowKey,
} from "../core";
import { getValueByPath, isFunction, isObject, isRowKey, isString } from "../core/utils";
import { createGrid } from "../dom";
import { createVuePortalPool, VuePortalLayer, type VuePortalPool } from "./portal";
import { UTableApi } from "./tableApi";
import type { UTableProps, VueColumnDef } from "./types";

const UTABLE_CONTEXT_KEY: InjectionKey<UTableApi<Record<string, unknown>>> =
  Symbol("UTableContext");

/** 在子组件或自定义单元格组件中获取当前 UTable 的控制器实例 */
export function useTableContext<Row = Record<string, unknown>>(): UTableApi<Row> | undefined {
  return inject(UTABLE_CONTEXT_KEY, undefined) as UTableApi<Row> | undefined;
}

function resolveSlotFn<TParams>(
  slots: Slots,
  explicitSlot: string | ((params: TParams) => VNodeChild) | undefined,
  fallbackNames: string[],
): ((params: TParams) => VNodeChild) | undefined {
  if (isFunction(explicitSlot)) {
    return explicitSlot;
  }
  if (isString(explicitSlot)) {
    const matched = slots[explicitSlot];
    if (matched) {
      return (params) => matched(params as unknown as Record<string, unknown>);
    }
    return undefined;
  }
  for (let i = 0; i < fallbackNames.length; i++) {
    const matched = slots[fallbackNames[i]!];
    if (matched) {
      return (params) => matched(params as unknown as Record<string, unknown>);
    }
  }
  return undefined;
}

function convertVueColumns<Row>(
  cols: readonly VueColumnDef<Row>[],
  portalPool: VuePortalPool,
  slots: Slots,
  tooltipPortalPool: VuePortalPool,
): ColumnDef<Row>[] {
  const result: ColumnDef<Row>[] = [];
  for (let i = 0; i < cols.length; i++) {
    const raw = cols[i]!;
    const { slots: colSlots, children, ...rest } = raw;
    const next: ColumnDef<Row> = { ...rest };

    if (!next.cellRenderer) {
      const bodyKeys: string[] = [raw.id];
      if (raw.field && raw.field !== raw.id) bodyKeys.push(raw.field);
      const cellFn = resolveSlotFn(slots, colSlots?.default, bodyKeys);
      if (cellFn) {
        next.cellRenderer = portalPool.createAdapter(cellFn);
      }
    }

    if (!next.headerRenderer) {
      const hdrKeys: string[] = [`${raw.id}_header`];
      if (raw.field && raw.field !== raw.id) hdrKeys.push(`${raw.field}_header`);
      const headerFn = resolveSlotFn(slots, colSlots?.header, hdrKeys);
      if (headerFn) {
        next.headerRenderer = portalPool.createAdapter(headerFn);
      }
    }

    if (!next.tooltipRenderer) {
      const tipKeys: string[] = [`${raw.id}_tooltip`];
      if (raw.field && raw.field !== raw.id) tipKeys.push(`${raw.field}_tooltip`);
      const tooltipFn = resolveSlotFn(slots, colSlots?.tooltip, tipKeys);
      if (tooltipFn) {
        next.tooltipRenderer = tooltipPortalPool.createAdapter(tooltipFn);
      }
    }

    if (children && children.length > 0) {
      next.children = convertVueColumns(children, portalPool, slots, tooltipPortalPool);
    }
    result.push(next);
  }
  return result;
}

function buildRowKeyResolver<Row>(
  opts: UTableProps<Row>,
): (row: Row, index: number) => RowKey {
  if (opts.getRowKey) return opts.getRowKey;
  if (opts.rowKey) {
    const keyPath = opts.rowKey;
    return (row, index) => {
      const val = getValueByPath(row, keyPath);
      if (isRowKey(val)) return val;
      return index;
    };
  }
  return (_row, index) => index;
}

/**
 * UTable Vue 3 组件：
 * - 既可配合 `const [Table, tableApi] = useTable(options)` 使用，也可直接作为 `<UTable />` 组件使用；
 * - 通过 `<Teleport>` Portal 池桥接列插槽 / 展开行 / 附属行，兼容行/列对象池复用且零额外封装开销。
 */
export const UTable = defineComponent({
  name: "UTable",
  props: {
    tableApi: {
      type: Object as PropType<UTableApi<Record<string, unknown>>>,
      default: undefined,
    },
    data: {
      type: [Array, Object, Function] as PropType<UTableProps<Record<string, unknown>>["data"]>,
      default: undefined,
    },
    columns: {
      type: [Array, Object, Function] as PropType<UTableProps<Record<string, unknown>>["columns"]>,
      default: undefined,
    },
    rowKey: { type: String, default: undefined },
    getRowKey: {
      type: Function as PropType<UTableProps<Record<string, unknown>>["getRowKey"]>,
      default: undefined,
    },
    height: { type: [Number, String] as PropType<number | "auto">, default: undefined },
    theme: { type: String as PropType<"light" | "dark">, default: undefined },
    density: {
      type: String as PropType<GridDensity>,
      default: undefined,
    },
    themeTokens: {
      type: Object as PropType<GridThemeTokens>,
      default: undefined,
    },
    stripe: { type: Boolean, default: undefined },
    border: {
      type: String as PropType<"full" | "inner" | "outer" | "none">,
      default: undefined,
    },
    highlightCrosshair: { type: Boolean, default: undefined },
    scrollbarXPosition: { type: String as PropType<"bottom" | "top">, default: undefined },
    grouping: {
      type: Object as PropType<GroupConfig<Record<string, unknown>>>,
      default: undefined,
    },
    locale: {
      type: Object as PropType<Partial<GridLocale>>,
      default: undefined,
    },
    loading: { type: Boolean, default: undefined },
    showOverflow: {
      type: [Boolean, String] as PropType<OverflowMode>,
      default: undefined,
    },
    showHeaderOverflow: {
      type: [Boolean, String] as PropType<OverflowMode>,
      default: undefined,
    },
    tooltip: {
      type: [Boolean, Object] as PropType<boolean | CellTooltipConfig<Record<string, unknown>>>,
      default: undefined,
    },
    popupContainer: {
      type: [Object, Function] as PropType<GridOptions<Record<string, unknown>>["popupContainer"]>,
      default: undefined,
    },
    popupZIndex: { type: Number, default: undefined },
    pinnedTopRows: {
      type: Array as PropType<Record<string, unknown>[]>,
      default: undefined,
    },
    pinnedBottomRows: {
      type: Array as PropType<Record<string, unknown>[]>,
      default: undefined,
    },
  },
  emits: [
    "row-click",
    "cell-click",
    "selection-change",
    "radio-change",
    "row-change",
    "sort-change",
    "filter-change",
    "scroll",
    "range-selection-change",
    "copy",
    "paste",
    "tree-expand-change",
    "expand-change",
    "validation-change",
    "column-reorder",
    "row-drag-end",
    "row-resize",
    "group-expand-change",
    "history-change",
    "search-change",
    "destroy",
  ],
  setup(props, { attrs, emit, expose, slots }) {
    const hostEl = ref<HTMLDivElement | null>(null);
    const portalPool = createVuePortalPool();
    const tooltipPortalPool = createVuePortalPool();
    const activeApi = props.tableApi ?? new UTableApi<Record<string, unknown>>();
    provide(UTABLE_CONTEXT_KEY, activeApi);

    let grid: GridInstance<Record<string, unknown>> | null = null;
    const eventCleanups: Array<() => void> = [];

    const getMergedOptions = (): UTableProps<Record<string, unknown>> => {
      const apiState = activeApi.state.value;
      const merged: UTableProps<Record<string, unknown>> = {
        ...apiState,
        ...(attrs as Partial<UTableProps<Record<string, unknown>>>),
      };
      if (props.data !== undefined) merged.data = props.data;
      if (props.columns !== undefined) merged.columns = props.columns;
      if (props.rowKey !== undefined) merged.rowKey = props.rowKey;
      if (props.getRowKey !== undefined) merged.getRowKey = props.getRowKey;
      if (props.height !== undefined) merged.height = props.height;
      if (props.theme !== undefined) merged.theme = props.theme;
      if (props.density !== undefined) merged.density = props.density;
      if (props.themeTokens !== undefined) merged.themeTokens = props.themeTokens;
      if (props.stripe !== undefined) merged.stripe = props.stripe;
      if (props.border !== undefined) merged.border = props.border;
      if (props.highlightCrosshair !== undefined) merged.highlightCrosshair = props.highlightCrosshair;
      if (props.scrollbarXPosition !== undefined) merged.scrollbarXPosition = props.scrollbarXPosition;
      if (props.grouping !== undefined) merged.grouping = props.grouping;
      if (props.locale !== undefined) merged.locale = props.locale;
      if (props.loading !== undefined) merged.loading = props.loading;
      if (props.showOverflow !== undefined) merged.showOverflow = props.showOverflow;
      if (props.showHeaderOverflow !== undefined) merged.showHeaderOverflow = props.showHeaderOverflow;
      if (props.tooltip !== undefined) merged.tooltip = props.tooltip;
      if (props.popupContainer !== undefined) merged.popupContainer = props.popupContainer;
      if (props.popupZIndex !== undefined) merged.popupZIndex = props.popupZIndex;
      if (props.pinnedTopRows !== undefined) merged.pinnedTopRows = props.pinnedTopRows;
      if (props.pinnedBottomRows !== undefined) merged.pinnedBottomRows = props.pinnedBottomRows;
      return merged;
    };

    const resolveRows = (opts: UTableProps<Record<string, unknown>>): Record<string, unknown>[] => {
      if (opts.data !== undefined) return toValue(opts.data);
      return [];
    };

    const bindForwardEvent = <K extends keyof GridEventMap<Record<string, unknown>>>(
      instance: GridInstance<Record<string, unknown>>,
      eventName: K,
      extra?: (payload: Parameters<GridEventMap<Record<string, unknown>>[K]>[0]) => void,
    ): void => {
      const handler = ((
        payload: Parameters<GridEventMap<Record<string, unknown>>[K]>[0],
      ): void => {
        extra?.(payload);
        emit(eventName, payload);
      }) as GridEventMap<Record<string, unknown>>[K];
      const off = instance.on(eventName, handler);
      eventCleanups.push(off);
    };

    const buildGridOptions = (
      opts: UTableProps<Record<string, unknown>>,
    ): GridOptions<Record<string, unknown>> => {
      const {
        rowKey: _rk,
        getRowKey: _gk,
        columns: rawCols,
        data: _d,
        api: _api,
        immediate: _imm,
        searchInfo: _si,
        beforeFetch: _bf,
        afterFetch: _af,
        fetchField: _ff,
        loading: _ld,
        tableApi: _ta,
        ...restOpts
      } = opts;

      const vueCols = rawCols ? toValue(rawCols) : [];
      const columns = convertVueColumns(vueCols, portalPool, slots, tooltipPortalPool);

      const expandSlot = slots.expand ?? slots["expand-content"];
      let expandable = restOpts.expandable;
      if (expandSlot) {
        const baseExpand: Partial<ExpandConfig<Record<string, unknown>>> = isObject(expandable)
          ? expandable
          : {};
        expandable = {
          ...baseExpand,
          renderer:
            baseExpand.renderer ??
            portalPool.createAdapter<FullWidthRenderParams<Record<string, unknown>>>((p) =>
              expandSlot(p as unknown as Record<string, unknown>),
            ),
        };
      }

      const rowBeforeSlot = slots["row-before"];
      let getRowBefore = restOpts.getRowBefore;
      if (rowBeforeSlot) {
        const beforeAdapter = portalPool.createAdapter<
          FullWidthRenderParams<Record<string, unknown>>
        >((p) => rowBeforeSlot(p as unknown as Record<string, unknown>));
        if (!getRowBefore) {
          getRowBefore = (): FullWidthRowConfig<Record<string, unknown>> => ({
            height: "auto",
            renderer: beforeAdapter,
          });
        } else {
          const userBefore = getRowBefore;
          getRowBefore = (row, index) => {
            const cfg = userBefore(row, index);
            if (!cfg) return null;
            return cfg.renderer ? cfg : { ...cfg, renderer: beforeAdapter };
          };
        }
      }

      const rowAfterSlot = slots["row-after"];
      let getRowAfter = restOpts.getRowAfter;
      if (rowAfterSlot) {
        const afterAdapter = portalPool.createAdapter<
          FullWidthRenderParams<Record<string, unknown>>
        >((p) => rowAfterSlot(p as unknown as Record<string, unknown>));
        if (!getRowAfter) {
          getRowAfter = (): FullWidthRowConfig<Record<string, unknown>> => ({
            height: "auto",
            renderer: afterAdapter,
          });
        } else {
          const userAfter = getRowAfter;
          getRowAfter = (row, index) => {
            const cfg = userAfter(row, index);
            if (!cfg) return null;
            return cfg.renderer ? cfg : { ...cfg, renderer: afterAdapter };
          };
        }
      }

      const emptySlot = slots.empty;
      const emptyRenderer = emptySlot
        ? restOpts.emptyRenderer ??
          portalPool.createAdapter<{
            filtered: boolean;
            grid: GridInstance<Record<string, unknown>>;
          }>((p) => emptySlot(p as unknown as Record<string, unknown>))
        : restOpts.emptyRenderer;

      const tooltipSlot = slots.tooltip;
      let tooltip = restOpts.tooltip;
      if (tooltipSlot && tooltip !== false) {
        const baseTooltip: CellTooltipConfig<Record<string, unknown>> = isObject(tooltip)
          ? tooltip
          : {};
        if (!baseTooltip.renderer) {
          tooltip = {
            ...baseTooltip,
            renderer: tooltipPortalPool.createAdapter<CellTooltipRenderParams<Record<string, unknown>>>(
              (p) => tooltipSlot(p as unknown as Record<string, unknown>),
            ),
          };
        }
      }

      return {
        ...restOpts,
        columns,
        data: resolveRows(opts),
        getRowKey: buildRowKeyResolver(opts),
        loading: Boolean(opts.loading ?? activeApi.loading.value),
        expandable,
        emptyRenderer,
        tooltip,
        getRowBefore,
        getRowAfter,
      };
    };

    onMounted(() => {
      if (!hostEl.value) return;
      const merged = getMergedOptions();
      activeApi.setState(merged);
      const gridOpts = buildGridOptions(merged);
      const instance = createGrid(hostEl.value, gridOpts);
      grid = instance;

      bindForwardEvent(instance, "row-click");
      bindForwardEvent(instance, "cell-click");
      bindForwardEvent(instance, "selection-change", () => activeApi.syncSelectionFromGrid());
      bindForwardEvent(instance, "radio-change", () => activeApi.syncSelectionFromGrid());
      bindForwardEvent(instance, "row-change");
      bindForwardEvent(instance, "sort-change");
      bindForwardEvent(instance, "filter-change");
      bindForwardEvent(instance, "scroll");
      bindForwardEvent(instance, "range-selection-change");
      bindForwardEvent(instance, "copy");
      bindForwardEvent(instance, "paste");
      bindForwardEvent(instance, "tree-expand-change");
      bindForwardEvent(instance, "expand-change");
      bindForwardEvent(instance, "validation-change");
      bindForwardEvent(instance, "column-reorder");
      bindForwardEvent(instance, "row-drag-end");
      bindForwardEvent(instance, "row-resize");
      bindForwardEvent(instance, "group-expand-change");
      bindForwardEvent(instance, "history-change");
      bindForwardEvent(instance, "search-change");
      bindForwardEvent(instance, "destroy");

      activeApi.mount(instance, {
        applyProps(patch) {
          if (!grid) return;
          if (patch.columns !== undefined) {
            const cols = toValue(patch.columns);
            grid.setColumns(convertVueColumns(cols, portalPool, slots, tooltipPortalPool));
          }
          if (patch.data !== undefined) {
            grid.setData(toValue(patch.data));
          }
          if (patch.theme !== undefined) {
            grid.setTheme(patch.theme);
          }
          if (patch.density !== undefined) {
            grid.setDensity(patch.density);
          }
          if ("themeTokens" in patch) {
            grid.setThemeTokens(patch.themeTokens ?? null);
          }
          if (patch.loading !== undefined) {
            grid.setLoading(patch.loading);
          }
          if ("height" in patch) {
            grid.setHeight(patch.height);
          }
          if (patch.stripe !== undefined) {
            grid.setStripe(patch.stripe);
          }
          if (patch.border !== undefined) {
            grid.setBorder(patch.border);
          }
          if (patch.highlightCrosshair !== undefined) {
            grid.setHighlightCrosshair(patch.highlightCrosshair);
          }
          if (patch.scrollbarXPosition !== undefined) {
            grid.setScrollbarXPosition(patch.scrollbarXPosition);
          }
          if (patch.grouping !== undefined) {
            grid.setGrouping(patch.grouping);
          }
          if (patch.locale !== undefined) {
            grid.setLocale(patch.locale);
          }
          if (patch.pinnedTopRows !== undefined) {
            grid.setPinnedTopRows(patch.pinnedTopRows);
          }
          if (patch.pinnedBottomRows !== undefined) {
            grid.setPinnedBottomRows(patch.pinnedBottomRows);
          }
        },
        setColumns(cols) {
          grid?.setColumns(convertVueColumns(cols, portalPool, slots, tooltipPortalPool));
        },
      });

      if (merged.api && merged.immediate !== false) {
        void activeApi.reload();
      }
    });

    // 纯单向数据流：仅追踪数据数组引用或 getter 返回值（O(1)，无 deep 遍历），内部变更通过 tableApi / getRecordset 读取
    watch(
      () => {
        const d = props.data ?? activeApi.state.value.data;
        return d ? toValue(d) : undefined;
      },
      (nextRows) => {
        if (!grid || nextRows === undefined) return;
        grid.setData(nextRows);
      },
    );

    watch(
      () => {
        const c = props.columns ?? activeApi.state.value.columns;
        return c ? toValue(c) : undefined;
      },
      (nextCols) => {
        if (!grid || !nextCols) return;
        grid.setColumns(convertVueColumns(nextCols, portalPool, slots, tooltipPortalPool));
      },
    );

    watch(
      () => props.theme,
      (nextTheme) => {
        if (!grid || !nextTheme) return;
        grid.setTheme(nextTheme);
      },
    );

    watch(
      () => props.density,
      (nextDensity) => {
        if (!grid || !nextDensity) return;
        grid.setDensity(nextDensity);
      },
    );

    watch(
      () => props.themeTokens,
      (nextTokens) => {
        if (!grid) return;
        grid.setThemeTokens(nextTokens ?? null);
      },
    );

    watch(
      () => props.height,
      (nextHeight) => {
        if (!grid) return;
        grid.setHeight(nextHeight);
      },
    );

    watch(
      () => props.stripe,
      (nextStripe) => {
        if (!grid || nextStripe === undefined) return;
        grid.setStripe(nextStripe);
      },
    );

    watch(
      () => props.border,
      (nextBorder) => {
        if (!grid || !nextBorder) return;
        grid.setBorder(nextBorder);
      },
    );

    watch(
      () => props.highlightCrosshair,
      (nextCrosshair) => {
        if (!grid || nextCrosshair === undefined) return;
        grid.setHighlightCrosshair(nextCrosshair);
      },
    );

    watch(
      () => props.scrollbarXPosition,
      (nextPos) => {
        if (!grid || !nextPos) return;
        grid.setScrollbarXPosition(nextPos);
      },
    );

    watch(
      () => props.grouping,
      (nextGrouping) => {
        if (!grid) return;
        grid.setGrouping(nextGrouping ?? null);
      },
    );

    watch(
      () => props.locale,
      (nextLocale) => {
        if (!grid || !nextLocale) return;
        grid.setLocale(nextLocale);
      },
    );

    watch(
      () => props.pinnedTopRows,
      (rows) => {
        if (!grid || rows === undefined) return;
        grid.setPinnedTopRows(rows);
      },
    );

    watch(
      () => props.pinnedBottomRows,
      (rows) => {
        if (!grid || rows === undefined) return;
        grid.setPinnedBottomRows(rows);
      },
    );

    const isLoading = computed(() => Boolean(props.loading ?? activeApi.loading.value));

    watch(isLoading, (nextLoading) => {
      grid?.setLoading(nextLoading);
    });

    onBeforeUnmount(() => {
      for (let i = 0; i < eventCleanups.length; i++) {
        eventCleanups[i]!();
      }
      eventCleanups.length = 0;
      activeApi.unmount();
      grid?.destroy();
      grid = null;
      portalPool.clear();
      tooltipPortalPool.clear();
    });

    expose({
      tableApi: activeApi,
      getGrid: () => grid,
    });

    return () => {
      const mergedOpts = getMergedOptions();
      const fillHeight = mergedOpts.height === undefined;
      const themeVal = mergedOpts.theme ?? activeApi.state.value.theme ?? "light";
      return h(
        "div",
        {
          class: "ut-vue-wrapper",
          "data-theme": themeVal,
          style: fillHeight
            ? "position: relative; width: 100%; height: 100%;"
            : "position: relative; width: 100%;",
        },
        [
          h("div", {
            ref: hostEl,
            class: "ut-vue-host",
            style: fillHeight ? "width: 100%; height: 100%;" : "width: 100%;",
          }),
          isLoading.value
            ? h(
                "div",
                {
                  class: "ut-vue-loading",
                  style:
                    themeVal === "dark"
                      ? "position:absolute;inset:0;z-index:80;display:flex;align-items:center;justify-content:center;background:rgba(15,20,27,0.68);font-size:13px;color:#94a3b8;"
                      : "position:absolute;inset:0;z-index:80;display:flex;align-items:center;justify-content:center;background:rgba(255,255,255,0.62);font-size:13px;color:var(--ut-secondary-color,#5c6670);",
                },
                mergeLocale(mergedOpts.locale).loadingText,
              )
            : null,
          h(VuePortalLayer, { pool: portalPool }),
          h(VuePortalLayer, { pool: tooltipPortalPool }),
        ],
      );
    };
  },
});

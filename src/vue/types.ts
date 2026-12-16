import type {
  Component,
  DefineSetupFnComponent,
  MaybeRefOrGetter,
  SlotsType,
  VNodeChild,
} from "vue";
import type {
  CellRenderParams,
  CellTooltipRenderParams,
  ColumnDef,
  ColumnFilterMap,
  FullWidthRenderParams,
  GridEventMap,
  GridInstance,
  GridOptions,
  HeaderRenderParams,
  RowKey,
  SortItem,
} from "../core";
import type { UTableApi } from "./tableApi";

/** Vue 列级插槽配置：支持内联渲染函数或具名模板插槽名称 */
export interface VueColumnSlots<Row = Record<string, unknown>> {
  /** 单元格自定义渲染函数或模板插槽名 */
  default?: string | ((params: CellRenderParams<Row>) => VNodeChild);
  /** 表头自定义渲染函数或模板插槽名 */
  header?: string | ((params: HeaderRenderParams<Row>) => VNodeChild);
  /** Tooltip 气泡自定义渲染函数或模板插槽名 */
  tooltip?: string | ((params: CellTooltipRenderParams<Row>) => VNodeChild);
}

/** Vue 列定义（支持 slots 与树形表头 children） */
export interface VueColumnDef<Row = Record<string, unknown>>
  extends Omit<ColumnDef<Row>, "children"> {
  /** 列级 Vue 插槽配置 */
  slots?: VueColumnSlots<Row>;
  /** 多级分组表头子列 */
  children?: VueColumnDef<Row>[];
}

/** 表格远程取数入参 */
export interface UTableFetchParams {
  currentPage?: number;
  pageSize?: number;
  sorts?: SortItem[];
  filters?: ColumnFilterMap;
  [key: string]: unknown;
}

/** 远程取数函数签名 */
export type UTableFetchFn<Row = Record<string, unknown>> = (
  params: UTableFetchParams,
  ...rest: never[]
) => Promise<unknown> | unknown;

/** Vue 表格核心配置项（继承原生 GridOptions 并扩展响应式与请求钩子） */
export interface UTableProps<Row = Record<string, unknown>>
  extends Omit<GridOptions<Row>, "columns" | "data" | "getRowKey"> {
  /** 行主键字段名（支持点路径如 'meta.uid'；与 getRowKey 二选一） */
  rowKey?: string;
  /** 行主键提取函数（优先于 rowKey） */
  getRowKey?: (row: Row, index: number) => RowKey;
  /** 列定义（支持传普通数组或 ref/computed/getter） */
  columns?: MaybeRefOrGetter<VueColumnDef<Row>[]>;
  /** 单向数据源（支持传普通数组或 ref/computed/getter） */
  data?: MaybeRefOrGetter<Row[]>;
  /** 远程请求数据方法（配合 reload() 使用） */
  api?: UTableFetchFn<Row>;
  /** 配置了 api 时是否在挂载后立即请求（默认 true） */
  immediate?: boolean;
  /** 远程请求附加查询参数 */
  searchInfo?: Record<string, unknown>;
  /** 请求前置参数钩子 */
  beforeFetch?: (params: UTableFetchParams) => UTableFetchParams | Promise<UTableFetchParams>;
  /** 请求结果后置转换钩子 */
  afterFetch?: (result: unknown) => Row[] | Promise<Row[]>;
  /** 从接口返回对象中读取行数组的字段路径（如 'data.records'） */
  fetchField?: string;
  /** 加载中状态 */
  loading?: boolean;
  /** 由 useTable / UseTable 注入的控制器实例 */
  tableApi?: UTableApi<Row>;
}

type KebabToCamel<S extends string> = S extends `${infer Head}-${infer Tail}`
  ? `${Head}${Capitalize<KebabToCamel<Tail>>}`
  : S;

/** Vue 渲染组件回调 Props（自动将事件名转为 onXxx 保留 Row 类型推断） */
export type UTableEventProps<Row = Record<string, unknown>> = {
  [K in keyof UTableEventPayloadMap<Row> & string as `on${Capitalize<KebabToCamel<K>>}`]?:
    UTableEventPayloadMap<Row>[K];
};

/** 渲染组件的运行时 Props（支持事件监听与响应式参数增量覆盖） */
export type UTableRenderProps<Row = Record<string, unknown>> = Partial<UTableProps<Row>> &
  UTableEventProps<Row>;

/** Vue 事件映射表（完整保留 Row 泛型推断） */
export type UTableEventPayloadMap<Row = Record<string, unknown>> = GridEventMap<Row>;

/** 供 DefineSetupFnComponent 使用的事件签名集合 */
export type UTableRenderEmits<Row = Record<string, unknown>> = {
  [K in keyof UTableEventPayloadMap<Row>]: UTableEventPayloadMap<Row>[K];
};

/** Vue 表格模板插槽定义 */
export interface UTableSlots<Row = Record<string, unknown>> {
  /** 空数据状态自定义插槽 */
  empty?: (props: { filtered: boolean; grid: GridInstance<Row> }) => VNodeChild;
  /** 行展开内容插槽 */
  expand?: (props: FullWidthRenderParams<Row>) => VNodeChild;
  /** 行展开内容插槽别名（等价于 expand） */
  "expand-content"?: (props: FullWidthRenderParams<Row>) => VNodeChild;
  /** 附属前置行插槽 */
  "row-before"?: (props: FullWidthRenderParams<Row>) => VNodeChild;
  /** 附属后置行插槽 */
  "row-after"?: (props: FullWidthRenderParams<Row>) => VNodeChild;
  /** 全局默认 Tooltip 气泡内容自定义插槽 */
  tooltip?: (props: CellTooltipRenderParams<Row>) => VNodeChild;
  /** 按列名 / slotName / colId_header / colId_tooltip 动态匹配的列插槽 */
  [slotName: string]:
    | ((
        props: CellRenderParams<Row> &
          HeaderRenderParams<Row> &
          FullWidthRenderParams<Row> &
          CellTooltipRenderParams<Row> & { filtered: boolean },
      ) => VNodeChild)
    | undefined;
}

/** `useTable` / `UseTable` 的返回值元组：[表格组件, 表格控制 API] */
export type UseTableReturnType<Row = Record<string, unknown>> = [
  DefineSetupFnComponent<
    UTableRenderProps<Row>,
    UTableRenderEmits<Row>,
    SlotsType<UTableSlots<Row>>
  >,
  UTableApi<Row>,
];

/** `<UTable ref="tableRef" />` 对外暴露的实例结构 */
export interface UTableExposed<Row = Record<string, unknown>> {
  tableApi: UTableApi<Row>;
  getGrid: () => GridInstance<Row> | null;
}

/** `useTable` 回调桥接内部接口 */
export interface UTableApiCallbacks<Row = Record<string, unknown>> {
  applyProps: (patch: Partial<UTableProps<Row>>) => void;
  setColumns: (cols: VueColumnDef<Row>[]) => void;
}

/** 仅供内部组件类型引用的组件构造别名 */
export type UTableComponentType = Component;

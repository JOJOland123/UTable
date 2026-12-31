import type {
  Component,
  DefineSetupFnComponent,
  MaybeRef,
  MaybeRefOrGetter,
  SlotsType,
  VNodeChild,
} from "vue";
import type {
  CellRenderParams,
  CellTooltipConfig,
  CellTooltipRenderParams,
  ColumnDef,
  ColumnFilterMap,
  ExpandConfig,
  FullWidthRenderParams,
  FullWidthRowConfig,
  GridEventMap,
  GridInstance,
  GridOptions,
  HeaderRenderParams,
  PaginationConfig,
  PaginationState,
  RowKey,
  SortItem,
} from "../core";
import type { UTableApi } from "./tableApi";

/** Vue 列级插槽配置：支持渲染函数或模板插槽名称 */
export interface VueColumnSlots<Row = Record<string, unknown>> {
  /** 单元格自定义渲染函数或模板插槽名 */
  default?: string | ((params: CellRenderParams<Row>) => VNodeChild);
  /** 表头自定义渲染函数或模板插槽名 */
  header?: string | ((params: HeaderRenderParams<Row>) => VNodeChild);
  /** 悬停提示自定义渲染函数或模板插槽名 */
  tooltip?: string | ((params: CellTooltipRenderParams<Row>) => VNodeChild);
}

/** Vue 列定义（隐藏原生 DOM renderer，统一使用 slots 或模板插槽） */
export interface VueColumnDef<Row = Record<string, unknown>>
  extends Omit<
    ColumnDef<Row>,
    "children" | "cellRenderer" | "headerRenderer" | "tooltipRenderer"
  > {
  /** 列级 Vue 插槽配置 */
  slots?: VueColumnSlots<Row>;
  /** 多级分组表头子列 */
  children?: VueColumnDef<Row>[];
}

/** Vue 展开行配置（展开内容通过 #expand 或 #expand-content 模板插槽渲染） */
export type VueExpandConfig<Row = Record<string, unknown>> = Omit<ExpandConfig<Row>, "renderer">;

/** Vue 附属通栏行配置（内容通过 #row-before / #row-after 模板插槽渲染） */
export type VueFullWidthRowConfig<Row = Record<string, unknown>> = Omit<
  FullWidthRowConfig<Row>,
  "renderer"
>;

/** Vue 悬停提示配置（自定义富文本提示通过 #tooltip 或列级 slots.tooltip 渲染） */
export type VueTooltipConfig<Row = Record<string, unknown>> = Omit<
  CellTooltipConfig<Row>,
  "renderer"
>;

/** Vue 内置功能列快捷开关配置（传 true 开启默认列，或传对象微调标题/宽度/固定/序号起点等参数） */
export type VueUtilityColumnOption<Row = Record<string, unknown>> =
  | boolean
  | Omit<Partial<VueColumnDef<Row>>, "type" | "children">;

/** 表格远程取数入参 */
export interface UTableFetchParams {
  currentPage?: number;
  pageSize?: number;
  sorts?: SortItem[];
  filters?: ColumnFilterMap;
  [key: string]: unknown;
}

/** 远程取数函数签名 */
export type UTableFetchFn<_Row = Record<string, unknown>> = (
  params: UTableFetchParams,
  ...rest: never[]
) => Promise<unknown> | unknown;

/** Vue 表格核心配置项（隐藏底层原生 DOM 渲染器，统一配合模板插槽与响应式参数使用） */
export interface UTableProps<Row = Record<string, unknown>>
  extends Omit<
    GridOptions<Row>,
    | "columns"
    | "data"
    | "getRowKey"
    | "emptyRenderer"
    | "expandable"
    | "getRowBefore"
    | "getRowAfter"
    | "tooltip"
  > {
  /** 行主键字段名（支持点路径如 'meta.uid'；与 getRowKey 二选一） */
  rowKey?: string;
  /** 行主键提取函数（优先于 rowKey） */
  getRowKey?: (row: Row, index: number) => RowKey;
  /** 列定义（支持传普通数组或 ref/computed/getter） */
  columns?: MaybeRefOrGetter<VueColumnDef<Row>[]>;
  /** 快捷前置多选复选框列（true 或局部列配置；columns 已手写同 type 列时自动去重） */
  showCheckbox?: VueUtilityColumnOption<Row>;
  /** 快捷前置单选框列（true 或局部列配置；columns 已手写同 type 列时自动去重） */
  showRadio?: VueUtilityColumnOption<Row>;
  /** 快捷前置序号列（true 或局部列配置如 seqStartIndex；columns 已手写同 type 列时自动去重） */
  showSeq?: VueUtilityColumnOption<Row>;
  /** 快捷前置展开箭头列（true 或局部列配置；columns 已手写同 type 列时自动去重） */
  showExpand?: VueUtilityColumnOption<Row>;
  /** 快捷前置行拖拽手柄列（true 或局部列配置；columns 已手写同 type 列时自动去重） */
  showDrag?: VueUtilityColumnOption<Row>;
  /** 快捷后置操作列（true 或局部列配置，默认 field: 'action'、title: '操作'、width: 140、fixed: 'right'、align: 'center'，配合 #action 插槽使用；columns 已手写同 field 列时自动去重） */
  showAction?: VueUtilityColumnOption<Row>;
  /** 单向数据源（支持传普通数组或 ref/computed/getter） */
  data?: MaybeRefOrGetter<Row[]>;
  /** 行展开配置（内容通过 #expand 插槽渲染） */
  expandable?: VueExpandConfig<Row>;
  /** 数据行前方的自定义附属通栏行配置（内容通过 #row-before 插槽渲染） */
  getRowBefore?: (row: Row, rowIndex: number) => VueFullWidthRowConfig<Row> | null | undefined;
  /** 数据行后方的自定义附属通栏行配置（内容通过 #row-after 插槽渲染） */
  getRowAfter?: (row: Row, rowIndex: number) => VueFullWidthRowConfig<Row> | null | undefined;
  /** 全局溢出提示浮层开关或配置（富内容通过 #tooltip 插槽渲染） */
  tooltip?: boolean | VueTooltipConfig<Row>;
  /** 远程请求数据方法（配合 reload() 使用） */
  api?: UTableFetchFn<Row>;
  /** 配置了 api 时是否在挂载后立即请求（默认 true） */
  immediate?: boolean;
  /** 远程请求附加查询参数 */
  searchInfo?: Record<string, unknown>;
  /** 请求前置参数钩子 */
  beforeFetch?: (params: UTableFetchParams) => UTableFetchParams | Promise<UTableFetchParams>;
  /** 请求结果后置转换钩子（首参为原始响应，次参为已解包的行数组；返回数组则替换，返回 void/undefined 则保留已解包数组） */
  afterFetch?: (result: unknown, rows: Row[]) => Row[] | void | Promise<Row[] | void>;
  /** 从接口返回对象中读取行数组的字段路径（如 'data.records'） */
  fetchField?: string;
  /** 从接口返回对象中读取总条数的字段路径（如 'data.total'；不传时自动兼容 total / totalCount / count / data.total 等） */
  totalField?: string;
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

/** 远程请求结束事件载荷（按 ok 区分成功与失败分支，支持类型收窄） */
export type UTableFetchEndPayload<Row = Record<string, unknown>> =
  | {
      /** 本次请求成功 */
      ok: true;
      /** 实际发送给 api 的请求参数 */
      params: UTableFetchParams;
      /** 提取后的行数据 */
      rows: Row[];
      /** 接口原始返回值 */
      data: unknown;
    }
  | {
      /** 本次请求失败 */
      ok: false;
      /** 实际发送给 api 的请求参数 */
      params: UTableFetchParams;
      /** 捕获到的异常对象 */
      error: unknown;
    };

/** Vue 事件映射表（完整保留 Row 泛型推断） */
export type UTableEventPayloadMap<Row = Record<string, unknown>> = GridEventMap<Row> & {
  "fetch-end": (payload: UTableFetchEndPayload<Row>) => void;
};

/** 供 DefineSetupFnComponent 使用的事件签名集合 */
export type UTableRenderEmits<Row = Record<string, unknown>> = {
  [K in keyof UTableEventPayloadMap<Row>]: UTableEventPayloadMap<Row>[K];
};

/** Vue 自定义分页条插槽参数 */
export interface VuePaginationSlotProps extends PaginationState {
  /** 切换到指定页码 */
  setPage: (page: number) => void;
  /** 切换每页条数 */
  setPageSize: (size: number) => void;
}

/** Vue 表格模板插槽定义 */
export interface UTableSlots<Row = Record<string, unknown>> {
  /** 空数据状态自定义插槽 */
  empty?: (props: {
    filtered: boolean;
    grid: GridInstance<Row>;
    loading: boolean;
    loaded: boolean;
  }) => VNodeChild;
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
  /** 自定义分页条插槽（提供后自动隐藏内置分页条并继承吸底容器） */
  pagination?: (props: VuePaginationSlotProps) => VNodeChild;
  /** 快捷操作列单元格插槽（配合 showAction 使用） */
  action?: (props: CellRenderParams<Row>) => VNodeChild;
  /** 快捷操作列表头插槽（配合 showAction 使用） */
  action_header?: (props: HeaderRenderParams<Row>) => VNodeChild;
  /** 按列名 / slotName / colId_header / colId_tooltip 动态匹配的列插槽 */
  [slotName: string]:
    | ((
        props: CellRenderParams<Row> &
          HeaderRenderParams<Row> &
          FullWidthRenderParams<Row> &
          CellTooltipRenderParams<Row> &
          VuePaginationSlotProps & { filtered: boolean; loading: boolean; loaded: boolean },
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

/** `setProps` 接收的配置补丁（数据源与列定义请使用 `setData` / `setColumns`） */
export type UTablePropsPatch<Row = Record<string, unknown>> = Partial<
  Omit<UTableProps<Row>, "data" | "columns">
>;

/** `setData` 入参（支持数组、Ref、无参响应式 getter 或基于上次数据的函数式更新；函数式更新请声明必填形参，勿用默认参数或剩余参数以免 `fn.length === 0` 被视为 getter） */
export type UTableDataInput<Row = Record<string, unknown>> =
  | MaybeRef<Row[]>
  | ((prev: Row[]) => Row[]);

/** `setColumns` 入参（支持数组、Ref、无参响应式 getter 或基于上次列定义的函数式更新；函数式更新请声明必填形参，勿用默认参数或剩余参数以免 `fn.length === 0` 被视为 getter） */
export type UTableColumnsInput<Row = Record<string, unknown>> =
  | MaybeRef<VueColumnDef<Row>[]>
  | ((prev: VueColumnDef<Row>[]) => VueColumnDef<Row>[]);

/** `useTable` 回调桥接内部接口 */
export interface UTableApiCallbacks<Row = Record<string, unknown>> {
  updateProps: (patch: UTablePropsPatch<Row>) => void;
  setColumns: (cols: UTableProps<Row>["columns"]) => void;
  getColumns?: () => VueColumnDef<Row>[] | undefined;
  setData?: (data: UTableProps<Row>["data"]) => void;
  getFetchOptions?: () => Pick<
    UTableProps<Row>,
    | "api"
    | "searchInfo"
    | "beforeFetch"
    | "afterFetch"
    | "fetchField"
    | "totalField"
    | "selection"
    | "remoteSort"
    | "remoteFilter"
  >;
  setLoading?: (internalLoading: boolean) => void;
  setPagination?: (patch: boolean | Partial<PaginationConfig>) => void;
  onFetchEnd?: (payload: UTableFetchEndPayload<Row>) => void;
}

/** 仅供内部组件类型引用的组件构造别名 */
export type UTableComponentType = Component;

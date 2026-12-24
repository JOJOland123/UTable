import type { Slots, VNodeChild } from "vue";
import type { ColumnDef, PaginationConfig, RowKey } from "../core";
import {
  getOrCreateAutoRowKey,
  getValueByPath,
  isFunction,
  isObject,
  isRowKey,
  isString,
} from "../core/utils";
import type { VuePortalPool } from "./portal";
import type { UTableProps, VueColumnDef } from "./types";

/** 快捷功能列配置映射表（按前置渲染顺序排列） */
export const UTILITY_SHORTCUT_SPECS = [
  { key: "showDrag", type: "drag", defaultTitle: "" },
  { key: "showExpand", type: "expand", defaultTitle: "" },
  { key: "showCheckbox", type: "checkbox", defaultTitle: "" },
  { key: "showRadio", type: "radio", defaultTitle: "单选" },
  { key: "showSeq", type: "seq", defaultTitle: "#" },
] as const;

/** 支持列默认值继承的配置键清单 */
export const COLUMN_DEFAULT_KEYS = [
  "editIcon",
  "align",
  "resizable",
  "sortable",
  "minWidth",
  "filter",
] as const;

/**
 * 从显式插槽配置或组件具名插槽列表中按优先级拾取渲染函数
 * @param slots 组件的 Vue Slots 对象
 * @param explicitSlot 显式传入的插槽名或渲染函数
 * @param fallbackNames 按优先级回退匹配的具名插槽列表
 * @returns 命中的渲染函数，未命中返回 undefined
 */
export function pickSlotFn<TParams>(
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

/**
 * 递归将 Vue 列配置转换为底层 Grid 引擎所需的 ColumnDef，并将插槽桥接到 Portal 池
 * @param cols Vue 列配置数组
 * @param portalPool 单元格与表头复用的 Vue Portal 渲染池
 * @param slots 组件的 Vue Slots 对象
 * @param tooltipPortalPool Tooltip 专用的 Vue Portal 渲染池
 * @returns 转换后的原生引擎列配置数组
 */
export function convertVueColumns<Row>(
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

    const bodyKeys: string[] = [];
    if (raw.field) bodyKeys.push(raw.field);
    else if (raw.type) bodyKeys.push(raw.type);

    const cellFn = pickSlotFn(slots, colSlots?.default, bodyKeys);
    if (cellFn) {
      next.cellRenderer = portalPool.createAdapter(cellFn);
    }

    const hdrKeys: string[] = [];
    if (raw.field) hdrKeys.push(`${raw.field}_header`);
    else if (raw.type) hdrKeys.push(`${raw.type}_header`);

    const headerFn = pickSlotFn(slots, colSlots?.header, hdrKeys);
    if (headerFn) {
      next.headerRenderer = portalPool.createAdapter(headerFn);
    }

    const tipKeys: string[] = [];
    if (raw.field) tipKeys.push(`${raw.field}_tooltip`);
    else if (raw.type) tipKeys.push(`${raw.type}_tooltip`);

    const tooltipFn = pickSlotFn(slots, colSlots?.tooltip, tipKeys);
    if (tooltipFn) {
      next.tooltipRenderer = tooltipPortalPool.createAdapter(tooltipFn);
    }

    if (children && children.length > 0) {
      next.children = convertVueColumns(children, portalPool, slots, tooltipPortalPool);
    }
    result.push(next);
  }
  return result;
}

/**
 * 递归扫描列配置元信息，收集已声明的功能列类型与字段名并判断是否存在左固定列
 * @param cols 待扫描的 Vue 列配置列表
 * @param existingTypes 用于记录已存在的功能列 type 集合（防重复前置）
 * @param existingFields 用于记录已存在的列 field 集合（防重复追加操作列）
 * @returns 是否存在任意左固定列
 */
function scanColumnMeta<Row>(
  cols: readonly VueColumnDef<Row>[],
  existingTypes: Set<string>,
  existingFields: Set<string>,
): boolean {
  let hasLeftFixed = false;
  for (let i = 0; i < cols.length; i++) {
    const col = cols[i]!;
    if (col.fixed === "left") hasLeftFixed = true;
    if (col.type) existingTypes.add(col.type);
    if (col.field) existingFields.add(col.field);
    if (
      col.children &&
      col.children.length > 0 &&
      scanColumnMeta(col.children, existingTypes, existingFields)
    ) {
      hasLeftFixed = true;
    }
  }
  return hasLeftFixed;
}

/**
 * 合并前置快捷功能列（showDrag/showExpand/showCheckbox/showRadio/showSeq）与后置快捷操作列（showAction）
 * @param columns 业务传入的原始列配置列表
 * @param opts 合并后的 Vue 表格配置项
 * @returns 合并并去重后的最终列配置列表
 */
export function mergeUtilityColumns(
  columns: VueColumnDef<Record<string, unknown>>[],
  opts: UTableProps<Record<string, unknown>>,
): VueColumnDef<Record<string, unknown>>[] {
  let hasAnyShortcut = Boolean(opts.showAction);
  if (!hasAnyShortcut) {
    for (let i = 0; i < UTILITY_SHORTCUT_SPECS.length; i++) {
      if (opts[UTILITY_SHORTCUT_SPECS[i]!.key]) {
        hasAnyShortcut = true;
        break;
      }
    }
  }
  if (!hasAnyShortcut) return columns;

  /** 已手写的功能列 type 集合，用于自动跳过重复前置 */
  const existingTypes = new Set<string>();
  /** 已手写的业务列 field 集合，用于自动跳过重复追加操作列 */
  const existingFields = new Set<string>();
  const hasLeftFixed = scanColumnMeta(columns, existingTypes, existingFields);
  /** 待前置的功能列列表 */
  const prepended: VueColumnDef<Record<string, unknown>>[] = [];

  for (let i = 0; i < UTILITY_SHORTCUT_SPECS.length; i++) {
    const spec = UTILITY_SHORTCUT_SPECS[i]!;
    const opt = opts[spec.key];
    if (!opt || existingTypes.has(spec.type)) continue;
    const overrides = isObject(opt)
      ? (opt as Omit<Partial<VueColumnDef<Record<string, unknown>>>, "type" | "children">)
      : undefined;
    const col: VueColumnDef<Record<string, unknown>> = overrides
      ? { title: spec.defaultTitle, ...overrides, type: spec.type }
      : { type: spec.type, title: spec.defaultTitle };
    if (hasLeftFixed && !(overrides && "fixed" in overrides)) {
      col.fixed = "left";
    }
    prepended.push(col);
  }

  /** 待追加到最右侧的快捷操作列 */
  let appendedAction: VueColumnDef<Record<string, unknown>> | null = null;
  const actionOpt = opts.showAction;
  if (actionOpt) {
    const overrides = isObject(actionOpt)
      ? (actionOpt as Omit<Partial<VueColumnDef<Record<string, unknown>>>, "type" | "children">)
      : undefined;
    const targetField = overrides?.field ?? "action";
    if (!existingFields.has(targetField)) {
      const actionCol: VueColumnDef<Record<string, unknown>> = {
        field: targetField,
        title: "操作",
        width: 140,
        align: "center",
        sortable: false,
        filter: false,
        editIcon: false,
        rangeSelection: false,
        ...overrides,
      };
      if (!(overrides && "fixed" in overrides)) {
        actionCol.fixed = "right";
      }
      appendedAction = actionCol;
    }
  }

  if (prepended.length === 0 && !appendedAction) return columns;
  return appendedAction ? [...prepended, ...columns, appendedAction] : [...prepended, ...columns];
}

/**
 * 根据 getRowKey 或 rowKey 字段路径构造统一的行主键读取函数；缺失时回退 WeakMap 隐式稳定键
 * @param opts 合并后的 Vue 表格配置项
 * @returns 行主键提取函数
 */
export function buildRowKeyGetter<Row>(
  opts: UTableProps<Row>,
): (row: Row, index: number) => RowKey {
  if (opts.getRowKey) return opts.getRowKey;
  if (opts.rowKey) {
    const keyPath = opts.rowKey;
    return (row, index) => {
      const val = getValueByPath(row, keyPath);
      if (isRowKey(val)) return val;
      return getOrCreateAutoRowKey(row, index);
    };
  }
  return (row, index) => getOrCreateAutoRowKey(row, index);
}

/**
 * 当用户提供自定义 #pagination 插槽时自动附加 hideBuiltin 标志以隐藏内置分页控件
 * @param pg 原始分页配置
 * @param hasCustomSlot 是否存在自定义 #pagination 插槽
 * @returns 规范化后的分页配置
 */
export function withHideBuiltinPagination(
  pg: boolean | PaginationConfig | undefined,
  hasCustomSlot: boolean,
): boolean | PaginationConfig | undefined {
  if (!pg || !hasCustomSlot) return pg;
  if (pg === true) return { hideBuiltin: true };
  return { ...pg, hideBuiltin: true };
}

/**
 * 浅比较两个分页配置字段值是否等价（支持数组与一层普通对象）
 * @param a 前值
 * @param b 后值
 * @returns 是否等价
 */
export function arePaginationValuesEqual(a: unknown, b: unknown): boolean {
  if (Object.is(a, b)) return true;
  if (Array.isArray(a) && Array.isArray(b)) {
    if (a.length !== b.length) return false;
    for (let i = 0; i < a.length; i++) {
      if (!Object.is(a[i], b[i])) return false;
    }
    return true;
  }
  if (isObject(a) && isObject(b)) {
    const aKeys = Object.keys(a);
    const bKeys = Object.keys(b);
    if (aKeys.length !== bKeys.length) return false;
    for (let i = 0; i < aKeys.length; i++) {
      const k = aKeys[i]!;
      if (!Object.prototype.hasOwnProperty.call(b, k)) return false;
      if (!Object.is((a as Record<string, unknown>)[k], (b as Record<string, unknown>)[k])) {
        return false;
      }
    }
    return true;
  }
  return false;
}

/**
 * 浅拷贝分页配置快照，防止外部响应式对象原地修改影响前后 diff 比较
 * @param pg 原始分页配置
 * @returns 独立快照副本
 */
export function clonePaginationProp(
  pg: boolean | PaginationConfig | undefined,
): boolean | PaginationConfig | undefined {
  if (!isObject(pg)) return pg;
  const cloned: PaginationConfig = { ...pg };
  if (pg.pageSizes) cloned.pageSizes = pg.pageSizes.slice();
  if (pg.layout) cloned.layout = pg.layout.slice();
  if (isObject(pg.sticky)) cloned.sticky = { ...pg.sticky };
  if (isObject(pg.resetPage)) cloned.resetPage = { ...pg.resetPage };
  return cloned;
}

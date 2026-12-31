import type { RowKey } from "./types";

/** 判断值是否为字符串 */
export function isString(val: unknown): val is string {
  return typeof val === "string";
}

/** 判断值是否为数值类型 */
export function isNumber(val: unknown): val is number {
  return typeof val === "number";
}

/** 判断值是否为布尔值 */
export function isBoolean(val: unknown): val is boolean {
  return typeof val === "boolean";
}

/** 判断值是否为函数 */
export function isFunction(val: unknown): val is (...args: never[]) => unknown {
  return typeof val === "function";
}

/** 判断值是否为非 null 对象 */
export function isObject(val: unknown): val is object {
  return val !== null && typeof val === "object";
}

/** 判断值是否为数组 */
export function isArray(val: unknown): val is unknown[] {
  return Array.isArray(val);
}

/** 判断值是否为 null 或 undefined（0、false、空串、空数组均视为有值） */
export function isNil(val: unknown): val is null | undefined {
  return val === null || val === undefined;
}

/** 判断值是否为有限数值（自动排除 null、undefined、NaN 与 Infinity） */
export function isFiniteNumber(val: unknown): val is number {
  return isNumber(val) && Number.isFinite(val);
}

/** 行对象隐式稳定键弱引用表（零对象污染，随行对象自动 GC 释放） */
const autoRowKeyMap = new WeakMap<object, string>();
let autoRowKeySeq = 0;

/**
 * 沿 Vue 3 等响应式 Proxy 的 `__v_raw` 链解包至底层原始对象（零框架依赖，兼容 ref/reactive/readonly 多层代理）。
 * @param obj 可能是 Proxy 的对象引用
 * @returns 底层原始对象引用
 */
function unwrapRawObject(obj: object): object {
  let current: object = obj;
  // Vue 3 Proxy 的 has 拦截不暴露 __v_raw，需直接读取属性才能触发 get 拦截解包
  while (true) {
    const raw = (current as { __v_raw?: unknown }).__v_raw;
    if (!isObject(raw) || raw === current) break;
    current = raw;
  }
  return current;
}

/**
 * 判断值是否为合法行主键（非空 string 或有限 number，保留 0 合法并排除 NaN/Infinity）。
 * 空字符串 `""` 视为缺失，避免新建空白表单行彼此撞键。
 */
export function isRowKey(val: unknown): val is RowKey {
  return (isString(val) && val !== "") || isFiniteNumber(val);
}

/**
 * 为缺失业务主键的行对象惰性分配单调递增稳定键（非对象回退下标；自动解包 Proxy）。
 * @param row 目标行数据
 * @param fallbackIndex 非对象场景的回退下标
 * @returns 稳定行主键
 */
export function getOrCreateAutoRowKey(row: unknown, fallbackIndex: number): RowKey {
  if (!isObject(row)) return fallbackIndex;
  const raw = unwrapRawObject(row);
  let key = autoRowKeyMap.get(raw);
  if (isNil(key)) {
    key = `__ut_row_${++autoRowKeySeq}`;
    autoRowKeyMap.set(raw, key);
  }
  return key;
}

/**
 * 行级写时复制（CoW）或事务合并产生新行对象时，将旧对象的隐式稳定键继承给新对象（自动解包 Proxy）。
 * @param prevRow 变更前旧行对象
 * @param nextRow 变更后新行对象
 */
export function inheritAutoRowKey(prevRow: unknown, nextRow: unknown): void {
  if (!isObject(prevRow) || !isObject(nextRow)) return;
  const rawPrev = unwrapRawObject(prevRow);
  const rawNext = unwrapRawObject(nextRow);
  if (rawPrev === rawNext) return;
  const existing = autoRowKeyMap.get(rawPrev);
  if (!isNil(existing) && !autoRowKeyMap.has(rawNext)) {
    autoRowKeyMap.set(rawNext, existing);
  }
}

/**
 * 按点路径读取对象属性，兼容 'order.buyer.name' 嵌套路径。
 * @param target 目标对象
 * @param path 字段路径
 */
export function getValueByPath(target: unknown, path: string): unknown {
  if (!path || isNil(target)) return undefined;
  if (!path.includes(".")) {
    return (target as Record<string, unknown>)[path];
  }
  const segments = path.split(".");
  let current: unknown = target;
  for (let i = 0; i < segments.length; i++) {
    if (!isObject(current)) {
      return undefined;
    }
    const key = segments[i]!;
    current = (current as Record<string, unknown>)[key];
  }
  return current;
}

/**
 * 按点路径写入对象属性，中间缺失层级自动补建普通对象。
 * @param target 目标对象
 * @param path 字段路径
 * @param value 要写入的值
 */
export function setValueByPath(target: unknown, path: string, value: unknown): void {
  if (!path || !isObject(target)) return;
  const targetObj = target as Record<string, unknown>;
  if (!path.includes(".")) {
    targetObj[path] = value;
    return;
  }
  const segments = path.split(".");
  let current: Record<string, unknown> = targetObj;
  for (let i = 0; i < segments.length - 1; i++) {
    const key = segments[i]!;
    const next = current[key];
    if (!isObject(next)) {
      const created: Record<string, unknown> = {};
      current[key] = created;
      current = created;
    } else {
      current = next as Record<string, unknown>;
    }
  }
  const lastKey = segments[segments.length - 1];
  if (!isNil(lastKey)) {
    current[lastKey] = value;
  }
}

/**
 * 不可变地按点路径写入对象属性（行级写时复制 CoW：沿路径浅拷贝，不修改原对象及其嵌套引用）。
 * @param target 目标对象
 * @param path 字段路径
 * @param value 要写入的值
 */
export function setValueByPathImmutable<T>(target: T, path: string, value: unknown): T {
  if (!path || !isObject(target)) return target;
  if (!path.includes(".")) {
    const cloned = isArray(target) ? [...target] : { ...(target as Record<string, unknown>) };
    (cloned as Record<string, unknown>)[path] = value;
    return cloned as T;
  }
  const segments = path.split(".");
  const root = (
    isArray(target) ? [...target] : { ...(target as Record<string, unknown>) }
  ) as Record<string, unknown>;
  let current: Record<string, unknown> = root;
  for (let i = 0; i < segments.length - 1; i++) {
    const key = segments[i]!;
    const next = current[key];
    const clonedNext = (
      isObject(next)
        ? isArray(next)
          ? [...next]
          : { ...(next as Record<string, unknown>) }
        : {}
    ) as Record<string, unknown>;
    current[key] = clonedNext;
    current = clonedNext;
  }
  const lastKey = segments[segments.length - 1];
  if (!isNil(lastKey)) {
    current[lastKey] = value;
  }
  return root as T;
}

/**
 * 将数值裁剪到指定闭区间内。
 * @param value 输入数值
 * @param min 最小值
 * @param max 最大值
 */
export function clamp(value: number, min: number, max: number): number {
  if (value < min) return min;
  if (value > max) return max;
  return value;
}

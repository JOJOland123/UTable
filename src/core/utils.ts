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

/** 判断值是否为合法行主键（string | number） */
export function isRowKey(val: unknown): val is RowKey {
  return typeof val === "string" || typeof val === "number";
}

/**
 * 按点路径读取对象属性，兼容 'order.buyer.name' 嵌套路径。
 * @param target 目标对象
 * @param path 字段路径
 */
export function getValueByPath(target: unknown, path: string): unknown {
  if (!path || target === null || target === undefined) return undefined;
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
  if (lastKey !== undefined) {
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
  if (lastKey !== undefined) {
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

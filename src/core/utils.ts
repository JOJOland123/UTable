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
    if (current === null || current === undefined || typeof current !== "object") {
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
  if (!path || target === null || target === undefined || typeof target !== "object") return;
  if (!path.includes(".")) {
    (target as Record<string, unknown>)[path] = value;
    return;
  }
  const segments = path.split(".");
  let current = target as Record<string, unknown>;
  for (let i = 0; i < segments.length - 1; i++) {
    const key = segments[i]!;
    const next = current[key];
    if (next === null || next === undefined || typeof next !== "object") {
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

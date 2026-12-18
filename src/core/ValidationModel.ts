import type {
  ColumnDef,
  RowKey,
  RowValidator,
  ValidationErrorLocation,
  ValidationErrorMap,
} from "./types";
import { isFunction } from "./utils";

const EMPTY_ROW_ERRORS: Record<string, string> = Object.freeze({}) as Record<string, string>;

function normalizeRowErrors(raw: Record<string, string> | null | undefined): Record<string, string> | null {
  if (!raw) return null;
  const cleaned: Record<string, string> = {};
  let hasEntry = false;
  for (const [field, msg] of Object.entries(raw)) {
    if (msg !== undefined && msg !== null && String(msg).trim() !== "") {
      cleaned[field] = String(msg);
      hasEntry = true;
    }
  }
  return hasEntry ? cleaned : null;
}

function shallowEqualErrors(
  a: Record<string, string> | undefined,
  b: Record<string, string> | null,
): boolean {
  if (!a && !b) return true;
  if (!a || !b) return false;
  const keysA = Object.keys(a);
  const keysB = Object.keys(b);
  if (keysA.length !== keysB.length) return false;
  for (let i = 0; i < keysA.length; i++) {
    const k = keysA[i]!;
    if (a[k] !== b[k]) return false;
  }
  return true;
}

/**
 * 主线程全表字段级校验引擎：
 * 直接基于全量业务行运行（虚拟滚动屏外 100% 覆盖），兼容 Zod `safeParseAsync` 与自定义同步/异步校验函数。
 */
export class ValidationModel<Row = Record<string, unknown>> {
  private validator?: RowValidator<Row>;
  private readonly errorMap: ValidationErrorMap = new Map();

  constructor(validator?: RowValidator<Row>) {
    this.validator = validator;
  }

  /** 更新校验器定义 */
  setValidator(validator?: RowValidator<Row>): void {
    this.validator = validator;
  }

  /** 当前是否配置了行校验规则 */
  hasValidator(): boolean {
    return this.validator !== undefined;
  }

  /** 查询指定行当前是否存在任何校验错误 */
  hasRowErrors(rowKey: RowKey): boolean {
    return this.errorMap.has(rowKey);
  }

  /** 获取指定行的字段错误映射（无错误时返回共享空对象，避免 GC） */
  getRowErrors(rowKey: RowKey): Record<string, string> {
    return this.errorMap.get(rowKey) ?? EMPTY_ROW_ERRORS;
  }

  /** 获取全表校验错误映射快照 */
  getErrorMap(): ValidationErrorMap {
    return new Map(this.errorMap);
  }

  /** 获取当前存在错误的失效行数 */
  getErrorCount(): number {
    return this.errorMap.size;
  }

  /**
   * 清理指定行或全表的校验错误状态，返回实际发生变更的行主键列表。
   * @param rowKeys 指定清理的行主键列表，不传则清空全表
   */
  clear(rowKeys?: RowKey[]): RowKey[] {
    if (!rowKeys) {
      if (this.errorMap.size === 0) return [];
      const cleared = [...this.errorMap.keys()];
      this.errorMap.clear();
      return cleared;
    }
    const cleared: RowKey[] = [];
    for (let i = 0; i < rowKeys.length; i++) {
      const key = rowKeys[i]!;
      if (this.errorMap.delete(key)) {
        cleared.push(key);
      }
    }
    return cleared;
  }

  private runRowValidator(
    row: Row,
    rowIndex: number,
  ): Record<string, string> | null | Promise<Record<string, string> | null> {
    const validator = this.validator;
    if (!validator) return null;

    if (isFunction(validator)) {
      const res = validator(row, rowIndex);
      if (res instanceof Promise) {
        return res.then((rawErrors) => normalizeRowErrors(rawErrors));
      }
      return normalizeRowErrors(res);
    }

    return validator.safeParseAsync(row).then((parsed) => {
      const issues = parsed.error?.issues;
      if (parsed.success || !issues || issues.length === 0) return null;
      const errors: Record<string, string> = {};
      for (let i = 0; i < issues.length; i++) {
        const issue = issues[i]!;
        const field = issue.path.length > 0 ? issue.path.join(".") : "_row";
        if (!errors[field]) {
          errors[field] = issue.message;
        }
      }
      return normalizeRowErrors(errors);
    });
  }

  private applyRowResult(rowKey: RowKey, nextErrors: Record<string, string> | null): boolean {
    const prevErrors = this.errorMap.get(rowKey);
    if (shallowEqualErrors(prevErrors, nextErrors)) {
      return false;
    }
    if (nextErrors) {
      this.errorMap.set(rowKey, nextErrors);
    } else {
      this.errorMap.delete(rowKey);
    }
    return true;
  }

  /**
   * 对全表或指定主键集合执行校验，同步函数走零微任务快路径。
   * @param rows 当前全量展平数据行
   * @param getRowKey 行主键提取函数
   * @param targetKeys 可选目标主键列表，不传则全量重校
   */
  async validateRows(
    rows: readonly Row[],
    getRowKey: (row: Row, index: number) => RowKey,
    targetKeys?: RowKey[],
  ): Promise<{ errors: ValidationErrorMap | null; changedKeys: RowKey[] }> {
    const changedKeys: RowKey[] = [];
    if (!this.validator) {
      const cleared = this.clear(targetKeys);
      return {
        errors: this.errorMap.size > 0 ? this.getErrorMap() : null,
        changedKeys: cleared,
      };
    }

    const targetSet = targetKeys ? new Set<RowKey>(targetKeys) : null;
    if (!targetSet && this.errorMap.size > 0) {
      // 若全量校验时部分历史错误行已被删除，需先行移除失效主键
      const liveKeys = new Set<RowKey>();
      for (let i = 0; i < rows.length; i++) {
        liveKeys.add(getRowKey(rows[i]!, i));
      }
      for (const existingKey of this.errorMap.keys()) {
        if (!liveKeys.has(existingKey)) {
          this.errorMap.delete(existingKey);
          changedKeys.push(existingKey);
        }
      }
    }

    const asyncTasks: Promise<void>[] = [];
    for (let i = 0; i < rows.length; i++) {
      const row = rows[i]!;
      const rowKey = getRowKey(row, i);
      if (targetSet && !targetSet.has(rowKey)) continue;

      const rawResult = this.runRowValidator(row, i);
      if (rawResult instanceof Promise) {
        asyncTasks.push(
          rawResult.then((rawErrors) => {
            if (this.applyRowResult(rowKey, rawErrors)) {
              changedKeys.push(rowKey);
            }
          }),
        );
      } else if (this.applyRowResult(rowKey, rawResult)) {
        changedKeys.push(rowKey);
      }
    }

    if (asyncTasks.length > 0) {
      await Promise.all(asyncTasks);
    }

    return {
      errors: this.errorMap.size > 0 ? this.getErrorMap() : null,
      changedKeys,
    };
  }

  /**
   * 复检单行（常用于带错字段修改后的自动消红），返回该行错误态是否发生变化。
   * @param row 目标行数据
   * @param rowIndex 行在数据数组中的下标
   * @param rowKey 行唯一主键
   */
  async validateSingleRow(row: Row, rowIndex: number, rowKey: RowKey): Promise<boolean> {
    if (!this.validator) {
      return this.errorMap.delete(rowKey);
    }
    const result = await this.runRowValidator(row, rowIndex);
    return this.applyRowResult(rowKey, result);
  }

  /**
   * 按行序定位首个存在错误的单元格位置（匹配 `col.field` 或 `col.fields`），供 `scrollToCell` 跳转。
   * @param rows 当前数据行列表
   * @param getRowKey 行主键提取函数
   * @param columns 当前列定义列表或已解析列对象列表
   * @param targetKeys 可选目标主键列表；传入时仅在指定行范围内查找首个报错
   */
  findFirstError(
    rows: readonly Row[],
    getRowKey: (row: Row, index: number) => RowKey,
    columns: readonly (ColumnDef<Row> | { colId: string; def: ColumnDef<Row> })[],
    targetKeys?: readonly RowKey[],
  ): ValidationErrorLocation | null {
    if (this.errorMap.size === 0) return null;
    const targetSet = targetKeys && targetKeys.length > 0 ? new Set<RowKey>(targetKeys) : null;

    for (let i = 0; i < rows.length; i++) {
      const row = rows[i]!;
      const rowKey = getRowKey(row, i);
      if (targetSet && !targetSet.has(rowKey)) continue;
      const rowErrs = this.errorMap.get(rowKey);
      if (!rowErrs) continue;

      const firstEntry = Object.entries(rowErrs)[0];
      if (!firstEntry) continue;
      const [firstField, firstMsg] = firstEntry;

      let matchedColId: string | null = null;
      for (let c = 0; c < columns.length; c++) {
        const entry = columns[c]!;
        const def = "def" in entry ? entry.def : entry;
        if (def.field === firstField || def.fields?.includes(firstField)) {
          matchedColId =
            "colId" in entry ? entry.colId : def.field || def.type || def.title || null;
          break;
        }
      }

      return {
        rowKey,
        rowIndex: i,
        field: firstField,
        colId: matchedColId,
        message: firstMsg,
      };
    }

    return null;
  }
}

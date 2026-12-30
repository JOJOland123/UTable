import type {
  ColumnDef,
  RowKey,
  RowValidator,
  ValidationErrorLocation,
  ValidationErrorMap,
} from "./types";
import { isFunction, isObject } from "./utils";

/** 批量改键后校验模型的迁移结果 */
export interface ValidationRekeyResult {
  changed: boolean;
  pendingKeys: RowKey[];
}

function isPromiseLike<T>(val: unknown): val is PromiseLike<T> {
  return (isObject(val) || isFunction(val)) && isFunction((val as { then?: unknown }).then);
}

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

/** 进行中的批量校验会话，用于追踪改键或单行复检产生的新异步任务 */
interface ActiveValidationSession {
  readonly epoch: number;
  readonly trackedKeys: Set<RowKey>;
  readonly pendingTasks: Set<Promise<void>>;
  readonly changedKeys: Set<RowKey>;
}

/**
 * 主线程全表字段级校验引擎：
 * 直接基于全量业务行运行（虚拟滚动屏外 100% 覆盖），兼容 Zod `safeParseAsync` 与自定义同步/异步校验函数。
 */
export class ValidationModel<Row = Record<string, unknown>> {
  private validator?: RowValidator<Row>;
  private readonly errorMap: ValidationErrorMap = new Map();
  /** 全表级校验代际号，在更换校验器或全表清空时递增，淘汰旧代际在途异步校验 */
  private validationEpoch = 0;
  /** 全局单调递增行校验令牌，确保删除/复用主键后旧任务绝不会与新任务碰撞 */
  private nextRowVersion = 0;
  /** 仅记录当前活跃在途异步校验的行令牌，任务结算或行清理后立即释放 */
  private readonly rowVersions: Map<RowKey, number> = new Map();
  /** 记录当前仍有未完成异步校验的行主键、令牌与行引用，供改键或字段变更时触发复检并去重 */
  private readonly pendingRowVersions: Map<RowKey, number> = new Map();
  private readonly pendingRows: Map<RowKey, Row> = new Map();
  /** 当前进行中的 validateRows 会话集合 */
  private readonly activeSessions: Set<ActiveValidationSession> = new Set();

  constructor(validator?: RowValidator<Row>) {
    this.validator = validator;
  }

  private bumpRowVersion(rowKey: RowKey): number {
    const next = ++this.nextRowVersion;
    this.rowVersions.set(rowKey, next);
    return next;
  }

  private isTaskCurrent(rowKey: RowKey, startEpoch: number, startRowVersion: number): boolean {
    return (
      startEpoch === this.validationEpoch &&
      startRowVersion === this.rowVersions.get(rowKey)
    );
  }

  private clearPendingIfCurrent(
    rowKey: RowKey,
    startEpoch: number,
    startRowVersion: number,
  ): void {
    if (startEpoch !== this.validationEpoch) return;
    if (this.pendingRowVersions.get(rowKey) === startRowVersion) {
      this.pendingRowVersions.delete(rowKey);
      this.pendingRows.delete(rowKey);
    }
    if (this.rowVersions.get(rowKey) === startRowVersion) {
      this.rowVersions.delete(rowKey);
    }
  }

  /** 更新校验器定义 */
  setValidator(validator?: RowValidator<Row>): void {
    this.validator = validator;
    this.validationEpoch += 1;
    this.rowVersions.clear();
    this.pendingRowVersions.clear();
    this.pendingRows.clear();
    this.activeSessions.clear();
  }

  /** 当前是否配置了行校验规则 */
  hasValidator(): boolean {
    return this.validator !== undefined;
  }

  /** 查询指定行当前是否存在任何校验错误 */
  hasRowErrors(rowKey: RowKey): boolean {
    return this.errorMap.has(rowKey);
  }

  /** 查询指定行当前是否存在未完成的在途异步校验 */
  hasPendingRow(rowKey: RowKey): boolean {
    return this.pendingRowVersions.has(rowKey);
  }

  /** 判断指定行对象是否已有完全相同的在途异步校验 */
  isPendingForRow(rowKey: RowKey, row: Row): boolean {
    return this.pendingRowVersions.has(rowKey) && this.pendingRows.get(rowKey) === row;
  }

  /** 判断指定行是否被当前代际任意进行中的校验会话覆盖 */
  isTrackedByActiveSession(rowKey: RowKey): boolean {
    if (this.activeSessions.size === 0) return false;
    for (const session of this.activeSessions) {
      if (session.epoch === this.validationEpoch && session.trackedKeys.has(rowKey)) {
        return true;
      }
    }
    return false;
  }

  private markSessionsChanged(startEpoch: number, rowKey: RowKey): void {
    if (this.activeSessions.size === 0) return;
    for (const session of this.activeSessions) {
      if (session.epoch === startEpoch && session.trackedKeys.has(rowKey)) {
        session.changedKeys.add(rowKey);
      }
    }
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
   * 批量原子迁移校验错误映射中的行主键（单次快照，安全支持互换与链式改键且防止旧键残留错误），
   * 同时使涉及键上的在途异步校验失效并返回需按最新数据重跑校验的新主键列表。
   * @param pairs 主键变更映射列表
   * @returns 错误映射是否发生迁移以及改键前处于在途异步校验的新主键列表
   */
  rekeyBatch(pairs: ReadonlyArray<{ prevKey: RowKey; nextKey: RowKey }>): ValidationRekeyResult {
    if (pairs.length === 0) {
      return { changed: false, pendingKeys: [] };
    }
    const migratedErrors: Array<{ nextKey: RowKey; errors: Record<string, string> }> = [];
    const pendingKeySet = new Set<RowKey>();
    const effectivePairs: Array<{ prevKey: RowKey; nextKey: RowKey }> = [];

    for (let i = 0; i < pairs.length; i++) {
      const { prevKey, nextKey } = pairs[i]!;
      if (prevKey === nextKey) continue;
      effectivePairs.push({ prevKey, nextKey });
      const existing = this.errorMap.get(prevKey);
      if (existing) {
        migratedErrors.push({ nextKey, errors: existing });
      }
      if (this.pendingRowVersions.has(prevKey)) {
        pendingKeySet.add(nextKey);
      }
    }

    if (effectivePairs.length === 0) {
      return { changed: false, pendingKeys: [] };
    }

    for (let i = 0; i < effectivePairs.length; i++) {
      const { prevKey, nextKey } = effectivePairs[i]!;
      this.rowVersions.delete(prevKey);
      this.rowVersions.delete(nextKey);
      this.pendingRowVersions.delete(prevKey);
      this.pendingRowVersions.delete(nextKey);
      this.pendingRows.delete(prevKey);
      this.pendingRows.delete(nextKey);
      this.errorMap.delete(prevKey);
    }

    for (let i = 0; i < migratedErrors.length; i++) {
      const { nextKey, errors } = migratedErrors[i]!;
      this.errorMap.set(nextKey, errors);
    }

    if (this.activeSessions.size > 0) {
      for (const session of this.activeSessions) {
        if (session.epoch !== this.validationEpoch) continue;
        const addedKeys: RowKey[] = [];
        for (let i = 0; i < effectivePairs.length; i++) {
          const { prevKey, nextKey } = effectivePairs[i]!;
          if (session.trackedKeys.has(prevKey)) {
            addedKeys.push(nextKey);
          }
        }
        if (addedKeys.length === 0) continue;
        for (let i = 0; i < effectivePairs.length; i++) {
          session.trackedKeys.delete(effectivePairs[i]!.prevKey);
        }
        for (let i = 0; i < addedKeys.length; i++) {
          session.trackedKeys.add(addedKeys[i]!);
        }
      }
    }

    return {
      changed: migratedErrors.length > 0,
      pendingKeys: [...pendingKeySet],
    };
  }

  /**
   * 清理指定行或全表的校验错误状态，返回实际发生变更的行主键列表。
   * @param rowKeys 指定清理的行主键列表，不传则清空全表
   */
  clear(rowKeys?: RowKey[]): RowKey[] {
    if (!rowKeys) {
      this.validationEpoch += 1;
      this.rowVersions.clear();
      this.pendingRowVersions.clear();
      this.pendingRows.clear();
      this.activeSessions.clear();
      if (this.errorMap.size === 0) return [];
      const cleared = [...this.errorMap.keys()];
      this.errorMap.clear();
      return cleared;
    }
    const cleared: RowKey[] = [];
    for (let i = 0; i < rowKeys.length; i++) {
      const key = rowKeys[i]!;
      this.rowVersions.delete(key);
      this.pendingRowVersions.delete(key);
      this.pendingRows.delete(key);
      if (this.activeSessions.size > 0) {
        for (const session of this.activeSessions) {
          session.trackedKeys.delete(key);
        }
      }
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
      if (isPromiseLike<Record<string, string> | null | undefined>(res)) {
        return Promise.resolve(res).then((rawErrors) => normalizeRowErrors(rawErrors));
      }
      return normalizeRowErrors(res);
    }

    return Promise.resolve(validator.safeParseAsync(row)).then((parsed) => {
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
  ): Promise<{ errors: ValidationErrorMap | null; changedKeys: RowKey[]; stale?: boolean }> {
    const changedKeys: RowKey[] = [];
    if (!this.validator) {
      const cleared = this.clear(targetKeys);
      return {
        errors: this.errorMap.size > 0 ? this.getErrorMap() : null,
        changedKeys: cleared,
      };
    }

    const startEpoch = this.validationEpoch;
    const session: ActiveValidationSession = {
      epoch: startEpoch,
      trackedKeys: new Set<RowKey>(),
      pendingTasks: new Set<Promise<void>>(),
      changedKeys: new Set<RowKey>(),
    };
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
          this.rowVersions.delete(existingKey);
          this.pendingRowVersions.delete(existingKey);
          this.pendingRows.delete(existingKey);
          session.changedKeys.add(existingKey);
        }
      }
    }

    this.activeSessions.add(session);
    try {
      for (let i = 0; i < rows.length; i++) {
        const row = rows[i]!;
        const rowKey = getRowKey(row, i);
        if (targetSet && !targetSet.has(rowKey)) continue;

        session.trackedKeys.add(rowKey);
        const startRowVersion = this.bumpRowVersion(rowKey);
        let rawResult: Record<string, string> | null | Promise<Record<string, string> | null>;
        try {
          rawResult = this.runRowValidator(row, i);
        } catch (err) {
          this.clearPendingIfCurrent(rowKey, startEpoch, startRowVersion);
          throw err;
        }
        if (startEpoch !== this.validationEpoch) {
          if (isPromiseLike<Record<string, string> | null>(rawResult)) {
            Promise.resolve(rawResult).catch(() => {});
          }
          break;
        }
        if (isPromiseLike<Record<string, string> | null>(rawResult)) {
          this.pendingRowVersions.set(rowKey, startRowVersion);
          this.pendingRows.set(rowKey, row);
          let task!: Promise<void>;
          task = Promise.resolve(rawResult).then(
            (rawErrors) => {
              session.pendingTasks.delete(task);
              const isCurrent = this.isTaskCurrent(rowKey, startEpoch, startRowVersion);
              this.clearPendingIfCurrent(rowKey, startEpoch, startRowVersion);
              if (!isCurrent) {
                return;
              }
              if (this.applyRowResult(rowKey, rawErrors)) {
                this.markSessionsChanged(startEpoch, rowKey);
              }
            },
            (err) => {
              session.pendingTasks.delete(task);
              const isCurrent = this.isTaskCurrent(rowKey, startEpoch, startRowVersion);
              this.clearPendingIfCurrent(rowKey, startEpoch, startRowVersion);
              if (!isCurrent) {
                return;
              }
              throw err;
            },
          );
          session.pendingTasks.add(task);
          if (this.activeSessions.size > 1) {
            for (const other of this.activeSessions) {
              if (
                other !== session &&
                other.epoch === startEpoch &&
                other.trackedKeys.has(rowKey)
              ) {
                let otherTask!: Promise<void>;
                otherTask = task.then(
                  () => {
                    other.pendingTasks.delete(otherTask);
                  },
                  (err) => {
                    other.pendingTasks.delete(otherTask);
                    throw err;
                  },
                );
                other.pendingTasks.add(otherTask);
              }
            }
          }
        } else {
          if (startEpoch !== this.validationEpoch) break;
          this.rowVersions.delete(rowKey);
          this.pendingRowVersions.delete(rowKey);
          this.pendingRows.delete(rowKey);
          if (this.applyRowResult(rowKey, rawResult)) {
            this.markSessionsChanged(startEpoch, rowKey);
          }
        }
      }

      while (session.pendingTasks.size > 0 && startEpoch === this.validationEpoch) {
        await Promise.all(session.pendingTasks);
      }
    } finally {
      for (const pending of session.pendingTasks) {
        pending.catch(() => {});
      }
      session.pendingTasks.clear();
      this.activeSessions.delete(session);
    }

    if (startEpoch !== this.validationEpoch) {
      return { errors: null, changedKeys: [], stale: true };
    }

    for (let i = 0; i < changedKeys.length; i++) {
      session.changedKeys.add(changedKeys[i]!);
    }

    return {
      errors: this.errorMap.size > 0 ? this.getErrorMap() : null,
      changedKeys: [...session.changedKeys],
    };
  }

  /**
   * 同步优先复检单行：同步校验器零微任务直接写回并返回 boolean，异步校验器返回 Promise<boolean>。
   * @param row 目标行数据
   * @param rowIndex 行在数据数组中的下标
   * @param rowKey 行唯一主键
   */
  validateSingleRowFast(row: Row, rowIndex: number, rowKey: RowKey): boolean | Promise<boolean> {
    const startEpoch = this.validationEpoch;
    const startRowVersion = this.bumpRowVersion(rowKey);
    if (!this.validator) {
      this.rowVersions.delete(rowKey);
      this.pendingRowVersions.delete(rowKey);
      this.pendingRows.delete(rowKey);
      return this.errorMap.delete(rowKey);
    }

    let rawResult: Record<string, string> | null | Promise<Record<string, string> | null>;
    try {
      rawResult = this.runRowValidator(row, rowIndex);
    } catch (err) {
      this.clearPendingIfCurrent(rowKey, startEpoch, startRowVersion);
      throw err;
    }
    if (startEpoch !== this.validationEpoch) {
      if (isPromiseLike<Record<string, string> | null>(rawResult)) {
        Promise.resolve(rawResult).catch(() => {});
      }
      return false;
    }
    if (isPromiseLike<Record<string, string> | null>(rawResult)) {
      this.pendingRowVersions.set(rowKey, startRowVersion);
      this.pendingRows.set(rowKey, row);
      const resultPromise = Promise.resolve(rawResult).then(
        (nextErrors) => {
          const isCurrent = this.isTaskCurrent(rowKey, startEpoch, startRowVersion);
          this.clearPendingIfCurrent(rowKey, startEpoch, startRowVersion);
          if (!isCurrent) {
            return false;
          }
          const changed = this.applyRowResult(rowKey, nextErrors);
          if (changed) {
            this.markSessionsChanged(startEpoch, rowKey);
          }
          return changed;
        },
        (err) => {
          const isCurrent = this.isTaskCurrent(rowKey, startEpoch, startRowVersion);
          this.clearPendingIfCurrent(rowKey, startEpoch, startRowVersion);
          if (!isCurrent) {
            return false;
          }
          throw err;
        },
      );
      if (this.activeSessions.size > 0) {
        for (const session of this.activeSessions) {
          if (session.epoch === startEpoch && session.trackedKeys.has(rowKey)) {
            let trackedTask!: Promise<void>;
            trackedTask = resultPromise.then(
              () => {
                session.pendingTasks.delete(trackedTask);
              },
              (err) => {
                session.pendingTasks.delete(trackedTask);
                throw err;
              },
            );
            session.pendingTasks.add(trackedTask);
          }
        }
      }
      return resultPromise;
    }

    if (startEpoch !== this.validationEpoch) return false;
    this.rowVersions.delete(rowKey);
    this.pendingRowVersions.delete(rowKey);
    this.pendingRows.delete(rowKey);
    const changed = this.applyRowResult(rowKey, rawResult);
    if (changed) {
      this.markSessionsChanged(startEpoch, rowKey);
    }
    return changed;
  }

  /**
   * 复检单行（常用于带错字段修改后的自动消红），返回该行错误态是否发生变化。
   * @param row 目标行数据
   * @param rowIndex 行在数据数组中的下标
   * @param rowKey 行唯一主键
   */
  validateSingleRow(row: Row, rowIndex: number, rowKey: RowKey): Promise<boolean> {
    const result = this.validateSingleRowFast(row, rowIndex, rowKey);
    return isPromiseLike<boolean>(result) ? result : Promise.resolve(result);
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

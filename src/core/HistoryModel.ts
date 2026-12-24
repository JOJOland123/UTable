import type { HistoryFieldChange, HistorySnapshot, RowKey } from "./types";

const makeCellKey = (rowKey: RowKey, colId: string): string => `${String(rowKey)}:${colId}`;

/**
 * 撤销 / 重做历史栈与脏单元格追踪器：
 * - 每次用户输入、粘贴或批量替换作为一个原子批次入栈；
 * - 同步追踪每格首次修改前的原始值，撤销至原值时自动消除脏标。
 */
export class HistoryModel {
  private maxHistory: number;
  private enabled: boolean;
  private readonly undoStack: HistoryFieldChange[][] = [];
  private readonly redoStack: HistoryFieldChange[][] = [];
  private readonly originalValues = new Map<string, unknown>();
  private readonly dirtyCells = new Set<string>();

  constructor(enabled = false, maxHistory = 100) {
    this.enabled = enabled;
    this.maxHistory = Math.max(1, maxHistory);
  }

  /** 更新启用态或最大栈深度 */
  configure(enabled: boolean, maxHistory = 100): void {
    this.enabled = enabled;
    this.maxHistory = Math.max(1, maxHistory);
    if (!enabled) {
      this.clear();
      return;
    }
    while (this.undoStack.length > this.maxHistory) {
      this.undoStack.shift();
    }
  }

  /** 记录一次字段变更批次（空数组忽略） */
  record(batch: HistoryFieldChange[]): void {
    if (!this.enabled || batch.length === 0) return;
    for (let i = 0; i < batch.length; i++) {
      const c = batch[i]!;
      const cellKey = makeCellKey(c.rowKey, c.colId);
      if (!this.originalValues.has(cellKey)) {
        this.originalValues.set(cellKey, c.oldValue);
      }
      const orig = this.originalValues.get(cellKey);
      if (Object.is(c.newValue, orig)) {
        this.dirtyCells.delete(cellKey);
      } else {
        this.dirtyCells.add(cellKey);
      }
    }
    this.undoStack.push(batch);
    if (this.undoStack.length > this.maxHistory) {
      this.undoStack.shift();
    }
    this.redoStack.length = 0;
  }

  /** 弹出一批待撤销变更并推进 redo 栈 */
  undo(): HistoryFieldChange[] | null {
    if (!this.enabled || this.undoStack.length === 0) return null;
    const batch = this.undoStack.pop()!;
    for (let i = 0; i < batch.length; i++) {
      const c = batch[i]!;
      const cellKey = makeCellKey(c.rowKey, c.colId);
      if (this.originalValues.has(cellKey) && Object.is(c.oldValue, this.originalValues.get(cellKey))) {
        this.dirtyCells.delete(cellKey);
      } else {
        this.dirtyCells.add(cellKey);
      }
    }
    this.redoStack.push(batch);
    return batch;
  }

  /** 弹出一批待重做变更并放回 undo 栈 */
  redo(): HistoryFieldChange[] | null {
    if (!this.enabled || this.redoStack.length === 0) return null;
    const batch = this.redoStack.pop()!;
    for (let i = 0; i < batch.length; i++) {
      const c = batch[i]!;
      const cellKey = makeCellKey(c.rowKey, c.colId);
      if (this.originalValues.has(cellKey) && Object.is(c.newValue, this.originalValues.get(cellKey))) {
        this.dirtyCells.delete(cellKey);
      } else {
        this.dirtyCells.add(cellKey);
      }
    }
    this.undoStack.push(batch);
    return batch;
  }

  /** 是否存在任意未还原的脏单元格（热路径 O(1) 短路） */
  hasDirtyCells(): boolean {
    return this.dirtyCells.size > 0;
  }

  /** 查询指定单元格是否处于脏态 */
  isCellDirty(rowKey: RowKey, colId: string): boolean {
    return this.dirtyCells.size > 0 && this.dirtyCells.has(makeCellKey(rowKey, colId));
  }

  /**
   * 移除指定行集合关联的历史批次、原始值与脏格标记（用于单行 revertData 联动清理）。
   * @param rowKeys 需要清理历史记录的行主键列表
   * @returns 是否实际移除了任意历史或脏格记录
   */
  clearRows(rowKeys: readonly RowKey[]): boolean {
    if (rowKeys.length === 0) return false;
    const keySet = new Set<RowKey>(rowKeys);
    let changed = false;

    const filterStack = (stack: HistoryFieldChange[][]): void => {
      let writeIdx = 0;
      for (let i = 0; i < stack.length; i++) {
        const batch = stack[i]!;
        let nextBatch: HistoryFieldChange[] | null = null;
        for (let j = 0; j < batch.length; j++) {
          const item = batch[j]!;
          if (keySet.has(item.rowKey)) {
            if (!nextBatch) nextBatch = batch.slice(0, j);
            changed = true;
          } else if (nextBatch) {
            nextBatch.push(item);
          }
        }
        const finalBatch = nextBatch ?? batch;
        if (finalBatch.length > 0) {
          stack[writeIdx++] = finalBatch;
        }
      }
      stack.length = writeIdx;
    };

    filterStack(this.undoStack);
    filterStack(this.redoStack);

    const prefixes: string[] = [];
    for (let i = 0; i < rowKeys.length; i++) {
      prefixes.push(`${String(rowKeys[i]!)}:`);
    }
    for (const cellKey of this.originalValues.keys()) {
      for (let i = 0; i < prefixes.length; i++) {
        if (cellKey.startsWith(prefixes[i]!)) {
          this.originalValues.delete(cellKey);
          changed = true;
          break;
        }
      }
    }
    for (const cellKey of this.dirtyCells) {
      for (let i = 0; i < prefixes.length; i++) {
        if (cellKey.startsWith(prefixes[i]!)) {
          this.dirtyCells.delete(cellKey);
          changed = true;
          break;
        }
      }
    }
    return changed;
  }

  /** 清空全部历史栈与脏格记录 */
  clear(): void {
    this.undoStack.length = 0;
    this.redoStack.length = 0;
    this.originalValues.clear();
    this.dirtyCells.clear();
  }

  /** 获取当前历史栈快照 */
  getSnapshot(): HistorySnapshot {
    return {
      canUndo: this.enabled && this.undoStack.length > 0,
      canRedo: this.enabled && this.redoStack.length > 0,
      undoCount: this.undoStack.length,
      redoCount: this.redoStack.length,
      dirtyCount: this.dirtyCells.size,
    };
  }
}

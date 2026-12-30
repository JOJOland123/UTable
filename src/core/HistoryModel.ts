import type { HistoryFieldChange, HistorySnapshot, RowKey } from "./types";

/** 长度前缀编码主键（区分 number/string 且免疫 `:` / `|` 等分隔符碰撞） */
function encodeHistoryKeyPart(key: RowKey): string {
  const str = String(key);
  return `${key === str ? "s" : "n"}${str.length}:${str}`;
}

/**
 * 为历史记录生成无碰撞的字段追踪键：
 * - 普通路径直接返回 `item.field`（零额外开销）；
 * - 树形嵌套锚点路径按 `(segmentIndex, nodeKey)` 与非锚点段编码，隔离删除/移位后同路径的不同子节点。
 */
function getHistoryFieldTrackKey(item: HistoryFieldChange, side: "before" | "after" = "after"): string {
  const anchors = item.pathAnchors;
  if (!anchors || anchors.length === 0) return item.field;
  const segments = item.field.split(".");
  let anchorPos = 0;
  let out = "";
  for (let i = 0; i < segments.length; i++) {
    const anchor = anchorPos < anchors.length ? anchors[anchorPos] : undefined;
    if (anchor && anchor.segmentIndex === i) {
      const nodeKey = side === "before" ? anchor.beforeKey : anchor.afterKey;
      out += `#${i}:${encodeHistoryKeyPart(nodeKey)}/`;
      anchorPos++;
    } else {
      const seg = segments[i]!;
      out += `.${seg.length}:${seg}/`;
    }
  }
  return out;
}

/**
 * 撤销 / 重做历史栈与脏单元格追踪器：
 * - 每次用户输入、粘贴或批量替换作为一个原子批次入栈；
 * - 按 (rowKey, colId, field) 三级索引追踪各字段首次修改前的原始值，避免同列多字段编辑互相覆盖原值；
 * - 仅当某单元格 (rowKey, colId) 下所有受改字段均回到原始值时才消除该格脏标，dirtyCount 始终按脏单元格数统计。
 */
export class HistoryModel {
  private maxHistory: number;
  private enabled: boolean;
  private readonly undoStack: HistoryFieldChange[][] = [];
  private readonly redoStack: HistoryFieldChange[][] = [];
  private readonly originalValues = new Map<RowKey, Map<string, Map<string, unknown>>>();
  private readonly dirtyCells = new Map<RowKey, Map<string, Set<string>>>();
  private dirtyCount = 0;

  constructor(enabled = false, maxHistory = 100) {
    this.enabled = enabled;
    this.maxHistory = Math.max(1, maxHistory);
  }

  /**
   * 更新指定单元格内单个字段的脏标记，并按单元格维度同步维护 dirtyCount
   * @param rowKey 目标行主键
   * @param colId 目标列 ID
   * @param field 目标字段路径
   * @param dirty 该字段是否偏离原始值
   */
  private setFieldDirty(rowKey: RowKey, colId: string, field: string, dirty: boolean): void {
    if (dirty) {
      let cols = this.dirtyCells.get(rowKey);
      if (!cols) {
        cols = new Map<string, Set<string>>();
        this.dirtyCells.set(rowKey, cols);
      }
      let fields = cols.get(colId);
      if (!fields) {
        fields = new Set<string>();
        cols.set(colId, fields);
        this.dirtyCount++;
      }
      fields.add(field);
      return;
    }
    const cols = this.dirtyCells.get(rowKey);
    if (!cols) return;
    const fields = cols.get(colId);
    if (fields && fields.delete(field) && fields.size === 0) {
      cols.delete(colId);
      this.dirtyCount--;
      if (cols.size === 0) {
        this.dirtyCells.delete(rowKey);
      }
    }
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

  /**
   * 登记变更条目的首次原值与当前脏格标记
   * @param changes 字段变更条目列表
   */
  private trackChanges(changes: readonly HistoryFieldChange[]): void {
    for (let i = 0; i < changes.length; i++) {
      const c = changes[i]!;
      const trackKey = getHistoryFieldTrackKey(c, "after");
      let origCols = this.originalValues.get(c.rowKey);
      if (!origCols) {
        origCols = new Map<string, Map<string, unknown>>();
        this.originalValues.set(c.rowKey, origCols);
      }
      let origFields = origCols.get(c.colId);
      if (!origFields) {
        origFields = new Map<string, unknown>();
        origCols.set(c.colId, origFields);
      }
      if (!origFields.has(trackKey)) {
        origFields.set(trackKey, c.oldValue);
      }
      const orig = origFields.get(trackKey);
      this.setFieldDirty(c.rowKey, c.colId, trackKey, !Object.is(c.newValue, orig));
    }
  }

  /** 记录一次字段变更批次（空数组忽略） */
  record(batch: HistoryFieldChange[]): void {
    if (!this.enabled || batch.length === 0) return;
    this.trackChanges(batch);
    this.undoStack.push(batch);
    if (this.undoStack.length > this.maxHistory) {
      this.undoStack.shift();
    }
    this.redoStack.length = 0;
  }

  /**
   * 向目标历史批次增量追加字段变更（用于逐行落盘且需要实时响应回调删行/改键的粘贴场景）：
   * - 按与 record 相同的规则登记原值与脏格标记；
   * - 若目标批次尚未在 undoStack 中（首次追加或此前被 clearRows 删空移出），压入 undoStack；
   * - 清空 redoStack 并将 changes 推入 targetBatch。
   * @param targetBatch 目标历史批次数组引用
   * @param changes 本次追加的字段变更列表
   */
  appendToBatch(targetBatch: HistoryFieldChange[], changes: HistoryFieldChange[]): void {
    if (!this.enabled || changes.length === 0) return;
    this.trackChanges(changes);
    if (!this.undoStack.includes(targetBatch)) {
      this.undoStack.push(targetBatch);
      if (this.undoStack.length > this.maxHistory) {
        this.undoStack.shift();
      }
    }
    this.redoStack.length = 0;
    for (let i = 0; i < changes.length; i++) {
      targetBatch.push(changes[i]!);
    }
  }

  /** 弹出一批待撤销变更并推进 redo 栈 */
  undo(): HistoryFieldChange[] | null {
    if (!this.enabled || this.undoStack.length === 0) return null;
    const batch = this.undoStack.pop()!;
    for (let i = batch.length - 1; i >= 0; i--) {
      const c = batch[i]!;
      const trackKey = getHistoryFieldTrackKey(c, "after");
      const origFields = this.originalValues.get(c.rowKey)?.get(c.colId);
      const isReverted =
        origFields !== undefined &&
        origFields.has(trackKey) &&
        Object.is(c.oldValue, origFields.get(trackKey));
      this.setFieldDirty(c.rowKey, c.colId, trackKey, !isReverted);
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
      const trackKey = getHistoryFieldTrackKey(c, "before");
      const origFields = this.originalValues.get(c.rowKey)?.get(c.colId);
      const isReverted =
        origFields !== undefined &&
        origFields.has(trackKey) &&
        Object.is(c.newValue, origFields.get(trackKey));
      this.setFieldDirty(c.rowKey, c.colId, trackKey, !isReverted);
    }
    this.undoStack.push(batch);
    return batch;
  }

  /** 是否存在任意未还原的脏单元格（热路径 O(1) 短路） */
  hasDirtyCells(): boolean {
    return this.dirtyCount > 0;
  }

  /** 查询指定单元格是否处于脏态 */
  isCellDirty(rowKey: RowKey, colId: string): boolean {
    if (this.dirtyCount === 0) return false;
    const cols = this.dirtyCells.get(rowKey);
    return cols !== undefined && cols.has(colId);
  }

  /**
   * 批量原子迁移历史栈、原值表与脏格集合中的行主键（支持重叠 `[1, 2] -> [2, 3]` 与互换 `[1, 2] -> [2, 1]`）：
   * - 同步更新 undoStack / redoStack 中所有历史条目的 rowKey，避免局部回滚残留中间主键历史；
   * - 两阶段迁移 originalValues 与 dirtyCells，O(pairs.length) 零字符串拆分，彻底隔离含冒号主键与数字/字符串主键。
   * @param pairs 主键变更映射列表
   */
  rekeyBatch(pairs: ReadonlyArray<{ prevKey: RowKey; nextKey: RowKey }>): void {
    if (pairs.length === 0) return;
    const keyMap = new Map<RowKey, RowKey>();
    for (let i = 0; i < pairs.length; i++) {
      const { prevKey, nextKey } = pairs[i]!;
      if (prevKey !== nextKey) {
        keyMap.set(prevKey, nextKey);
      }
    }
    if (keyMap.size === 0) return;

    const trackKeyRenames = new Map<
      RowKey,
      Map<string, Map<string, string>>
    >();
    const recordTrackRename = (
      rowKey: RowKey,
      colId: string,
      oldTrackKey: string,
      newTrackKey: string,
    ): void => {
      if (oldTrackKey === newTrackKey) return;
      let cols = trackKeyRenames.get(rowKey);
      if (!cols) {
        cols = new Map();
        trackKeyRenames.set(rowKey, cols);
      }
      let fields = cols.get(colId);
      if (!fields) {
        fields = new Map();
        cols.set(colId, fields);
      }
      fields.set(oldTrackKey, newTrackKey);
    };

    const migrateStack = (stack: HistoryFieldChange[][], side: "undo" | "redo"): void => {
      for (let i = 0; i < stack.length; i++) {
        const batch = stack[i]!;
        for (let j = 0; j < batch.length; j++) {
          const entry = batch[j]!;
          const nextKey = keyMap.get(entry.rowKey);
          if (nextKey !== undefined) {
            entry.rowKey = nextKey;
          }
          if (entry.pathAnchors) {
            const liveSide: "before" | "after" = side === "undo" ? "after" : "before";
            const oldTrackKey = getHistoryFieldTrackKey(entry, liveSide);
            let anchorChanged = false;
            for (let k = 0; k < entry.pathAnchors.length; k++) {
              const anchor = entry.pathAnchors[k]!;
              const sameKey = anchor.beforeKey === anchor.afterKey;
              if (side === "undo") {
                const mappedAfter = keyMap.get(anchor.afterKey);
                if (mappedAfter !== undefined && mappedAfter !== anchor.afterKey) {
                  anchor.afterKey = mappedAfter;
                  if (sameKey) anchor.beforeKey = mappedAfter;
                  anchorChanged = true;
                }
              } else {
                const mappedBefore = keyMap.get(anchor.beforeKey);
                if (mappedBefore !== undefined && mappedBefore !== anchor.beforeKey) {
                  anchor.beforeKey = mappedBefore;
                  if (sameKey) anchor.afterKey = mappedBefore;
                  anchorChanged = true;
                }
              }
            }
            if (anchorChanged) {
              const newTrackKey = getHistoryFieldTrackKey(entry, liveSide);
              recordTrackRename(entry.rowKey, entry.colId, oldTrackKey, newTrackKey);
            }
          }
        }
      }
    };
    migrateStack(this.undoStack, "undo");
    migrateStack(this.redoStack, "redo");

    if (this.originalValues.size > 0) {
      const movedOrig: Array<{
        prevKey: RowKey;
        nextKey: RowKey;
        cols: Map<string, Map<string, unknown>>;
      }> = [];
      for (const [prevKey, nextKey] of keyMap) {
        const cols = this.originalValues.get(prevKey);
        if (cols !== undefined) {
          movedOrig.push({ prevKey, nextKey, cols });
        }
      }
      if (movedOrig.length > 0) {
        for (let i = 0; i < movedOrig.length; i++) {
          this.originalValues.delete(movedOrig[i]!.prevKey);
        }
        for (let i = 0; i < movedOrig.length; i++) {
          const item = movedOrig[i]!;
          this.originalValues.set(item.nextKey, item.cols);
        }
      }
    }

    if (this.dirtyCells.size > 0) {
      const movedDirty: Array<{
        prevKey: RowKey;
        nextKey: RowKey;
        cols: Map<string, Set<string>>;
      }> = [];
      for (const [prevKey, nextKey] of keyMap) {
        const cols = this.dirtyCells.get(prevKey);
        if (cols !== undefined) {
          movedDirty.push({ prevKey, nextKey, cols });
        }
      }
      if (movedDirty.length > 0) {
        for (let i = 0; i < movedDirty.length; i++) {
          this.dirtyCells.delete(movedDirty[i]!.prevKey);
        }
        for (let i = 0; i < movedDirty.length; i++) {
          const item = movedDirty[i]!;
          const existing = this.dirtyCells.get(item.nextKey);
          if (existing !== undefined) {
            this.dirtyCount -= existing.size;
          }
          this.dirtyCells.set(item.nextKey, item.cols);
        }
      }
    }

    if (trackKeyRenames.size > 0) {
      for (const [rowKey, colsMap] of trackKeyRenames) {
        const origCols = this.originalValues.get(rowKey);
        const dirtyCols = this.dirtyCells.get(rowKey);
        for (const [colId, fieldRenames] of colsMap) {
          if (origCols) {
            const origFields = origCols.get(colId);
            if (origFields) {
              const moved: Array<[string, unknown]> = [];
              for (const [oldTk, newTk] of fieldRenames) {
                if (origFields.has(oldTk)) {
                  moved.push([newTk, origFields.get(oldTk)]);
                  origFields.delete(oldTk);
                }
              }
              for (let i = 0; i < moved.length; i++) {
                const [newTk, val] = moved[i]!;
                if (!origFields.has(newTk)) origFields.set(newTk, val);
              }
            }
          }
          if (dirtyCols) {
            const dirtyFields = dirtyCols.get(colId);
            if (dirtyFields) {
              const moved: string[] = [];
              for (const [oldTk, newTk] of fieldRenames) {
                if (dirtyFields.delete(oldTk)) moved.push(newTk);
              }
              for (let i = 0; i < moved.length; i++) {
                dirtyFields.add(moved[i]!);
              }
            }
          }
        }
      }
    }
  }

  /**
   * 移除指定行集合关联的历史批次、原始值与脏格标记（用于单行 revertData 联动清理或行删除清理）。
   * @param rowKeys 需要清理历史记录的行主键列表
   * @returns 是否实际移除了任意历史或脏格记录
   */
  clearRows(rowKeys: readonly RowKey[]): boolean {
    if (rowKeys.length === 0) return false;
    const keySet = new Set<RowKey>(rowKeys);
    let changed = false;

    const hasRemovedAnchor = (item: HistoryFieldChange): boolean => {
      if (!item.pathAnchors) return false;
      for (let k = 0; k < item.pathAnchors.length; k++) {
        const anchor = item.pathAnchors[k]!;
        if (keySet.has(anchor.beforeKey) || keySet.has(anchor.afterKey)) {
          return true;
        }
      }
      return false;
    };

    const removeAnchoredFieldTracking = (
      item: HistoryFieldChange,
      liveSide: "before" | "after",
    ): void => {
      const trackKey = getHistoryFieldTrackKey(item, liveSide);
      const origCols = this.originalValues.get(item.rowKey);
      if (origCols) {
        const origFields = origCols.get(item.colId);
        if (origFields && origFields.delete(trackKey) && origFields.size === 0) {
          origCols.delete(item.colId);
          if (origCols.size === 0) {
            this.originalValues.delete(item.rowKey);
          }
        }
      }
      const dirtyCols = this.dirtyCells.get(item.rowKey);
      if (dirtyCols) {
        const dirtyFields = dirtyCols.get(item.colId);
        if (dirtyFields && dirtyFields.delete(trackKey) && dirtyFields.size === 0) {
          dirtyCols.delete(item.colId);
          this.dirtyCount--;
          if (dirtyCols.size === 0) {
            this.dirtyCells.delete(item.rowKey);
          }
        }
      }
    };

    const filterStack = (stack: HistoryFieldChange[][], liveSide: "before" | "after"): void => {
      let writeIdx = 0;
      for (let i = 0; i < stack.length; i++) {
        const batch = stack[i]!;
        let batchWriteIdx = 0;
        for (let j = 0; j < batch.length; j++) {
          const item = batch[j]!;
          if (keySet.has(item.rowKey)) {
            changed = true;
          } else if (hasRemovedAnchor(item)) {
            removeAnchoredFieldTracking(item, liveSide);
            changed = true;
          } else {
            batch[batchWriteIdx++] = item;
          }
        }
        batch.length = batchWriteIdx;
        if (batchWriteIdx > 0) {
          stack[writeIdx++] = batch;
        }
      }
      stack.length = writeIdx;
    };

    filterStack(this.undoStack, "after");
    filterStack(this.redoStack, "before");

    for (const rowKey of keySet) {
      if (this.originalValues.delete(rowKey)) {
        changed = true;
      }
      const dirtyCols = this.dirtyCells.get(rowKey);
      if (dirtyCols !== undefined) {
        this.dirtyCount -= dirtyCols.size;
        this.dirtyCells.delete(rowKey);
        changed = true;
      }
    }
    return changed;
  }

  /** 清空全部历史栈与脏格记录（原地清空旧批次引用，防止外部残留批次追加时复活旧条目） */
  clear(): void {
    for (let i = 0; i < this.undoStack.length; i++) {
      this.undoStack[i]!.length = 0;
    }
    for (let i = 0; i < this.redoStack.length; i++) {
      this.redoStack[i]!.length = 0;
    }
    this.undoStack.length = 0;
    this.redoStack.length = 0;
    this.originalValues.clear();
    this.dirtyCells.clear();
    this.dirtyCount = 0;
  }

  /** 获取当前历史栈快照 */
  getSnapshot(): HistorySnapshot {
    return {
      canUndo: this.enabled && this.undoStack.length > 0,
      canRedo: this.enabled && this.redoStack.length > 0,
      undoCount: this.undoStack.length,
      redoCount: this.redoStack.length,
      dirtyCount: this.dirtyCount,
    };
  }
}

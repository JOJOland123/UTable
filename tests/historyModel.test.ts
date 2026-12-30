import { describe, expect, it } from "vitest";
import { HistoryModel } from "../src/core";

describe("HistoryModel", () => {
  it("records batches, toggles dirty state, and clears dirty flag when reverted to original", () => {
    const model = new HistoryModel(true, 10);

    expect(model.hasDirtyCells()).toBe(false);
    expect(model.getSnapshot()).toEqual({
      canUndo: false,
      canRedo: false,
      undoCount: 0,
      redoCount: 0,
      dirtyCount: 0,
    });

    model.record([
      { rowKey: 1, colId: "fullName", field: "fullName", oldValue: "张三", newValue: "李四" },
    ]);
    model.record([
      { rowKey: 1, colId: "fullName", field: "fullName", oldValue: "李四", newValue: "王五" },
    ]);

    expect(model.hasDirtyCells()).toBe(true);
    expect(model.isCellDirty(1, "fullName")).toBe(true);
    expect(model.getSnapshot().undoCount).toBe(2);

    const firstUndo = model.undo();
    expect(firstUndo?.[0]?.oldValue).toBe("李四");
    expect(model.isCellDirty(1, "fullName")).toBe(true);
    expect(model.getSnapshot().canRedo).toBe(true);

    const secondUndo = model.undo();
    expect(secondUndo?.[0]?.oldValue).toBe("张三");
    expect(model.isCellDirty(1, "fullName")).toBe(false);
    expect(model.hasDirtyCells()).toBe(false);
    expect(model.undo()).toBeNull();

    const firstRedo = model.redo();
    expect(firstRedo?.[0]?.newValue).toBe("李四");
    expect(model.isCellDirty(1, "fullName")).toBe(true);
  });

  it("evicts oldest entries beyond maxHistory and handles atomic multi-cell batches", () => {
    const model = new HistoryModel(true, 2);
    model.record([{ rowKey: 1, colId: "a", field: "a", oldValue: 1, newValue: 2 }]);
    model.record([
      { rowKey: 2, colId: "b", field: "b", oldValue: 10, newValue: 20 },
      { rowKey: 3, colId: "c", field: "c", oldValue: 30, newValue: 40 },
    ]);
    model.record([{ rowKey: 4, colId: "d", field: "d", oldValue: 5, newValue: 6 }]);

    expect(model.getSnapshot().undoCount).toBe(2);
    expect(model.undo()?.[0]?.rowKey).toBe(4);
    const atomic = model.undo();
    expect(atomic).toHaveLength(2);
    expect(model.undo()).toBeNull();

    model.clear();
    expect(model.hasDirtyCells()).toBe(false);
    expect(model.getSnapshot().redoCount).toBe(0);
  });

  it("R23/R24: rekeyBatch keeps dirtyCount=1 across chained ID edits 1->3->4 and clearRows removes all chained history while keeping other rows", () => {
    const model = new HistoryModel(true, 20);

    // 1. A: id 1 -> 3
    model.rekeyBatch([{ prevKey: 1, nextKey: 3 }]);
    model.record([{ rowKey: 3, colId: "id", field: "id", oldValue: 1, newValue: 3 }]);
    expect(model.getSnapshot()).toMatchObject({ undoCount: 1, dirtyCount: 1 });
    expect(model.isCellDirty(3, "id")).toBe(true);

    // 2. B: name "B" -> "B2"（穿插另一行编辑）
    model.record([{ rowKey: 2, colId: "name", field: "name", oldValue: "B", newValue: "B2" }]);
    expect(model.getSnapshot()).toMatchObject({ undoCount: 2, dirtyCount: 2 });

    // 3. A: id 3 -> 4（先迁移已有历史与原值，再入栈新批次）
    model.rekeyBatch([{ prevKey: 3, nextKey: 4 }]);
    model.record([{ rowKey: 4, colId: "id", field: "id", oldValue: 3, newValue: 4 }]);
    expect(model.getSnapshot()).toMatchObject({ undoCount: 3, dirtyCount: 2 });
    expect(model.isCellDirty(4, "id")).toBe(true);
    expect(model.isCellDirty(3, "id")).toBe(false);

    // 4. 局部回滚 A(4)：一次性清空 1->3 与 3->4 全部历史，不残留中间键 3，且保留 B(2) 的历史
    expect(model.clearRows([4])).toBe(true);
    expect(model.getSnapshot()).toMatchObject({
      undoCount: 1,
      redoCount: 0,
      dirtyCount: 1,
    });
    expect(model.isCellDirty(4, "id")).toBe(false);
    expect(model.isCellDirty(2, "name")).toBe(true);

    const remaining = model.undo();
    expect(remaining).toEqual([
      { rowKey: 2, colId: "name", field: "name", oldValue: "B", newValue: "B2" },
    ]);
    expect(model.getSnapshot()).toMatchObject({ undoCount: 0, redoCount: 1, dirtyCount: 0 });
  });

  it("R24: toggles dirtyCount 1->0->1->0 across two consecutive undo/redo cycles after ID change", () => {
    const model = new HistoryModel(true, 20);

    // 初始改键 1 -> 3
    model.rekeyBatch([{ prevKey: 1, nextKey: 3 }]);
    model.record([{ rowKey: 3, colId: "id", field: "id", oldValue: 1, newValue: 3 }]);
    expect(model.getSnapshot().dirtyCount).toBe(1);
    expect(model.isCellDirty(3, "id")).toBe(true);

    // 第 1 次撤销：3 -> 1
    const undo1 = model.undo();
    expect(undo1?.[0]).toMatchObject({ rowKey: 3, oldValue: 1, newValue: 3 });
    model.rekeyBatch([{ prevKey: 3, nextKey: 1 }]);
    expect(model.getSnapshot().dirtyCount).toBe(0);
    expect(model.isCellDirty(1, "id")).toBe(false);

    // 第 1 次重做：1 -> 3
    const redo1 = model.redo();
    expect(redo1?.[0]).toMatchObject({ rowKey: 1, oldValue: 1, newValue: 3 });
    model.rekeyBatch([{ prevKey: 1, nextKey: 3 }]);
    expect(model.getSnapshot().dirtyCount).toBe(1);
    expect(model.isCellDirty(3, "id")).toBe(true);

    // 第 2 次撤销：3 -> 1（不得残留 dirtyCount = 1）
    const undo2 = model.undo();
    expect(undo2?.[0]).toMatchObject({ rowKey: 3, oldValue: 1, newValue: 3 });
    model.rekeyBatch([{ prevKey: 3, nextKey: 1 }]);
    expect(model.getSnapshot().dirtyCount).toBe(0);
    expect(model.isCellDirty(1, "id")).toBe(false);

    // 第 2 次重做：1 -> 3
    const redo2 = model.redo();
    expect(redo2?.[0]).toMatchObject({ rowKey: 1, oldValue: 1, newValue: 3 });
    model.rekeyBatch([{ prevKey: 1, nextKey: 3 }]);
    expect(model.getSnapshot().dirtyCount).toBe(1);
    expect(model.isCellDirty(3, "id")).toBe(true);
  });

  it("R22: rekeyBatch atomically migrates overlapping [1,2]->[2,3] and swapped [2,3]->[3,2] entries without clobbering originalValues", () => {
    const model = new HistoryModel(true, 20);

    model.record([
      { rowKey: 1, colId: "name", field: "name", oldValue: "A", newValue: "A1" },
      { rowKey: 2, colId: "name", field: "name", oldValue: "B", newValue: "B1" },
    ]);
    expect(model.getSnapshot().dirtyCount).toBe(2);

    // 重叠迁移 [1, 2] -> [2, 3]
    model.rekeyBatch([
      { prevKey: 1, nextKey: 2 },
      { prevKey: 2, nextKey: 3 },
    ]);
    expect(model.isCellDirty(1, "name")).toBe(false);
    expect(model.isCellDirty(2, "name")).toBe(true);
    expect(model.isCellDirty(3, "name")).toBe(true);
    expect(model.getSnapshot().dirtyCount).toBe(2);

    // 互换迁移 [2, 3] -> [3, 2]
    model.rekeyBatch([
      { prevKey: 2, nextKey: 3 },
      { prevKey: 3, nextKey: 2 },
    ]);
    expect(model.isCellDirty(2, "name")).toBe(true);
    expect(model.isCellDirty(3, "name")).toBe(true);

    // 撤销后两条记录分别按各自迁移后的主键与原值消除脏标（A 在 3，B 在 2）
    const undone = model.undo();
    expect(undone).toEqual([
      { rowKey: 3, colId: "name", field: "name", oldValue: "A", newValue: "A1" },
      { rowKey: 2, colId: "name", field: "name", oldValue: "B", newValue: "B1" },
    ]);
    expect(model.getSnapshot().dirtyCount).toBe(0);
    expect(model.hasDirtyCells()).toBe(false);
  });

  it("R32: isolates colon-prefixed keys ('a' vs 'a:b'), colon colIds, and number 1 vs string '1' across record/rekeyBatch/clearRows/undo/redo", () => {
    const model = new HistoryModel(true, 20);

    // 1. 冒号前缀主键 "a" 与 "a:b" 共存，且包含带冒号的 colId "meta:name"
    model.record([
      { rowKey: "a", colId: "meta:name", field: "meta:name", oldValue: "Alpha", newValue: "X" },
      { rowKey: "a:b", colId: "meta:name", field: "meta:name", oldValue: "Beta", newValue: "Y" },
    ]);
    expect(model.getSnapshot().dirtyCount).toBe(2);
    expect(model.isCellDirty("a", "meta:name")).toBe(true);
    expect(model.isCellDirty("a:b", "meta:name")).toBe(true);

    // 将 "a" 改键为 "c" 时不得误迁 "a:b"
    model.rekeyBatch([{ prevKey: "a", nextKey: "c" }]);
    model.record([{ rowKey: "c", colId: "id", field: "id", oldValue: "a", newValue: "c" }]);
    expect(model.getSnapshot().dirtyCount).toBe(3);
    expect(model.isCellDirty("a", "meta:name")).toBe(false);
    expect(model.isCellDirty("c", "meta:name")).toBe(true);
    expect(model.isCellDirty("c", "id")).toBe(true);
    expect(model.isCellDirty("a:b", "meta:name")).toBe(true);

    // 清理 "c" 与未改键场景下的 "a" 均不得误伤 "a:b"
    expect(model.clearRows(["c"])).toBe(true);
    expect(model.getSnapshot()).toMatchObject({ undoCount: 1, redoCount: 0, dirtyCount: 1 });
    expect(model.isCellDirty("a:b", "meta:name")).toBe(true);
    expect(model.clearRows(["a"])).toBe(false);
    expect(model.getSnapshot().dirtyCount).toBe(1);

    // 撤销剩余 "a:b" 后脏格归零，重做恢复为 1
    const undoneColon = model.undo();
    expect(undoneColon).toEqual([
      { rowKey: "a:b", colId: "meta:name", field: "meta:name", oldValue: "Beta", newValue: "Y" },
    ]);
    expect(model.getSnapshot().dirtyCount).toBe(0);
    expect(model.hasDirtyCells()).toBe(false);

    const redoneColon = model.redo();
    expect(redoneColon).toEqual([
      { rowKey: "a:b", colId: "meta:name", field: "meta:name", oldValue: "Beta", newValue: "Y" },
    ]);
    expect(model.getSnapshot().dirtyCount).toBe(1);
    expect(model.isCellDirty("a:b", "meta:name")).toBe(true);

    // 2. 数字 1 与字符串 "1" 绝对隔离
    model.record([
      { rowKey: 1, colId: "val", field: "val", oldValue: "num-old", newValue: "num-new" },
      { rowKey: "1", colId: "val", field: "val", oldValue: "str-old", newValue: "str-new" },
    ]);
    expect(model.getSnapshot().dirtyCount).toBe(3);
    expect(model.isCellDirty(1, "val")).toBe(true);
    expect(model.isCellDirty("1", "val")).toBe(true);

    // 仅迁移数字 1 -> 10，字符串 "1" 保持不动
    model.rekeyBatch([{ prevKey: 1, nextKey: 10 }]);
    expect(model.isCellDirty(1, "val")).toBe(false);
    expect(model.isCellDirty(10, "val")).toBe(true);
    expect(model.isCellDirty("1", "val")).toBe(true);
    expect(model.getSnapshot().dirtyCount).toBe(3);

    // 仅清理字符串 "1"，数字 10 与 "a:b" 均保留
    expect(model.clearRows(["1"])).toBe(true);
    expect(model.isCellDirty("1", "val")).toBe(false);
    expect(model.isCellDirty(10, "val")).toBe(true);
    expect(model.isCellDirty("a:b", "meta:name")).toBe(true);
    expect(model.getSnapshot().dirtyCount).toBe(2);

    // 撤销数字 10 后仅剩 "a:b" 脏格
    const undoneNum = model.undo();
    expect(undoneNum).toEqual([
      { rowKey: 10, colId: "val", field: "val", oldValue: "num-old", newValue: "num-new" },
    ]);
    expect(model.isCellDirty(10, "val")).toBe(false);
    expect(model.getSnapshot().dirtyCount).toBe(1);
  });

  it("R37: appendToBatch appends incrementally to a single batch, handles clearRows/rekeyBatch mid-batch, and respects maxHistory", () => {
    const model = new HistoryModel(true, 2);

    // 预置一条历史与 redo 栈
    model.record([{ rowKey: 99, colId: "name", field: "name", oldValue: "Z", newValue: "Z1" }]);
    model.record([{ rowKey: 98, colId: "name", field: "name", oldValue: "W", newValue: "W1" }]);
    model.undo();
    expect(model.getSnapshot()).toMatchObject({ undoCount: 1, redoCount: 1, dirtyCount: 1 });

    // 空 changes 直接忽略，不清空 redoStack 也不入栈
    const batch: Array<{
      rowKey: number;
      colId: string;
      field: string;
      oldValue: unknown;
      newValue: unknown;
    }> = [];
    model.appendToBatch(batch, []);
    expect(model.getSnapshot()).toMatchObject({ undoCount: 1, redoCount: 1, dirtyCount: 1 });

    // 首次追加：压入 undoStack 并清空 redoStack
    model.appendToBatch(batch, [
      { rowKey: 1, colId: "name", field: "name", oldValue: "A", newValue: "X" },
    ]);
    expect(model.getSnapshot()).toMatchObject({ undoCount: 2, redoCount: 0, dirtyCount: 2 });
    expect(model.isCellDirty(1, "name")).toBe(true);

    // 模拟粘贴第 1 行回调删除第 1 行：batch 被就地删空并从 undoStack 移出
    expect(model.clearRows([1])).toBe(true);
    expect(batch).toHaveLength(0);
    expect(model.getSnapshot()).toMatchObject({ undoCount: 1, dirtyCount: 1 });
    expect(model.isCellDirty(1, "name")).toBe(false);

    // 粘贴第 2 行再次向同一 batch 追加：重新入栈且不复活第 1 行记录
    model.appendToBatch(batch, [
      { rowKey: 2, colId: "name", field: "name", oldValue: "B", newValue: "Y" },
    ]);
    expect(model.getSnapshot()).toMatchObject({ undoCount: 2, dirtyCount: 2 });

    // 模拟回调将第 2 行改键 2 -> 20，再追加第 3 行到同一 batch
    model.rekeyBatch([{ prevKey: 2, nextKey: 20 }]);
    model.appendToBatch(batch, [
      { rowKey: 3, colId: "name", field: "name", oldValue: "C", newValue: "Z" },
    ]);
    expect(model.getSnapshot()).toMatchObject({ undoCount: 2, dirtyCount: 3 });
    expect(model.isCellDirty(20, "name")).toBe(true);
    expect(model.isCellDirty(3, "name")).toBe(true);

    // 一次 undo 原子撤销改键后的 20 与第 3 行，且不重复建栈
    const undone = model.undo();
    expect(undone).toEqual([
      { rowKey: 20, colId: "name", field: "name", oldValue: "B", newValue: "Y" },
      { rowKey: 3, colId: "name", field: "name", oldValue: "C", newValue: "Z" },
    ]);
    expect(model.isCellDirty(20, "name")).toBe(false);
    expect(model.isCellDirty(3, "name")).toBe(false);
    expect(model.getSnapshot()).toMatchObject({ undoCount: 1, redoCount: 1, dirtyCount: 1 });

    // 超出 maxHistory(2) 时淘汰队首
    const batch2: typeof batch = [];
    const batch3: typeof batch = [];
    model.appendToBatch(batch2, [
      { rowKey: 4, colId: "name", field: "name", oldValue: "D", newValue: "D1" },
    ]);
    model.appendToBatch(batch3, [
      { rowKey: 5, colId: "name", field: "name", oldValue: "E", newValue: "E1" },
    ]);
    expect(model.getSnapshot().undoCount).toBe(2);
    expect(model.undo()?.[0]?.rowKey).toBe(5);
    expect(model.undo()?.[0]?.rowKey).toBe(4);
    expect(model.undo()).toBeNull();
  });

  it("R41: clear() empties existing batches in-place so appendToBatch on an old batch reference cannot resurrect cleared entries", () => {
    const model = new HistoryModel(true, 10);
    const activeBatch: Array<{
      rowKey: number;
      colId: string;
      field: string;
      oldValue: unknown;
      newValue: unknown;
    }> = [];
    const redoBatch: typeof activeBatch = [
      { rowKey: 9, colId: "name", field: "name", oldValue: "R0", newValue: "R1" },
    ];

    model.appendToBatch(activeBatch, [
      { rowKey: 1, colId: "name", field: "name", oldValue: "A", newValue: "X" },
    ]);
    model.record(redoBatch);
    model.undo();
    expect(activeBatch).toHaveLength(1);
    expect(redoBatch).toHaveLength(1);
    expect(model.getSnapshot()).toMatchObject({ undoCount: 1, redoCount: 1, dirtyCount: 1 });

    // 模拟粘贴中途全量清空历史（如 revertData / clearHistory / setData）
    model.clear();
    expect(activeBatch).toHaveLength(0);
    expect(redoBatch).toHaveLength(0);
    expect(model.getSnapshot()).toEqual({
      canUndo: false,
      canRedo: false,
      undoCount: 0,
      redoCount: 0,
      dirtyCount: 0,
    });

    // 即使外部仍持有旧批次引用并继续 appendToBatch，也不得复活已清空的第 1 行记录
    model.appendToBatch(activeBatch, [
      { rowKey: 2, colId: "name", field: "name", oldValue: "B", newValue: "Y" },
    ]);
    expect(model.getSnapshot()).toMatchObject({ undoCount: 1, redoCount: 0, dirtyCount: 1 });
    expect(model.isCellDirty(1, "name")).toBe(false);
    expect(model.isCellDirty(2, "name")).toBe(true);

    const undone = model.undo();
    expect(undone).toEqual([
      { rowKey: 2, colId: "name", field: "name", oldValue: "B", newValue: "Y" },
    ]);
    expect(model.getSnapshot()).toMatchObject({ undoCount: 0, redoCount: 1, dirtyCount: 0 });
    expect(model.hasDirtyCells()).toBe(false);

    const redone = model.redo();
    expect(redone).toEqual([
      { rowKey: 2, colId: "name", field: "name", oldValue: "B", newValue: "Y" },
    ]);
    expect(model.getSnapshot()).toMatchObject({ undoCount: 1, redoCount: 0, dirtyCount: 1 });
  });

  it("R61: tracks original values per (rowKey, colId, field) across multi-field edits sharing the same colId regardless of field order", () => {
    const verifyOrder = (reversed: boolean): void => {
      const model = new HistoryModel(true, 20);
      const changes = reversed
        ? [
            { rowKey: 1, colId: "name", field: "flag", oldValue: 0, newValue: 1 },
            { rowKey: 1, colId: "name", field: "name", oldValue: "A", newValue: "X" },
          ]
        : [
            { rowKey: 1, colId: "name", field: "name", oldValue: "A", newValue: "X" },
            { rowKey: 1, colId: "name", field: "flag", oldValue: 0, newValue: 1 },
          ];

      model.record(changes);
      expect(model.getSnapshot()).toMatchObject({ undoCount: 1, redoCount: 0, dirtyCount: 1 });
      expect(model.isCellDirty(1, "name")).toBe(true);
      expect(model.hasDirtyCells()).toBe(true);

      // 第 1 次撤销：两字段均回到原值，脏格数归零
      expect(model.undo()).toEqual(changes);
      expect(model.getSnapshot()).toMatchObject({ undoCount: 0, redoCount: 1, dirtyCount: 0 });
      expect(model.isCellDirty(1, "name")).toBe(false);
      expect(model.hasDirtyCells()).toBe(false);

      // 第 1 次重做：脏格数恢复 1（按单元格计而非按字段计）
      expect(model.redo()).toEqual(changes);
      expect(model.getSnapshot()).toMatchObject({ undoCount: 1, redoCount: 0, dirtyCount: 1 });
      expect(model.isCellDirty(1, "name")).toBe(true);

      // 第 2 次撤销：脏格数再次归零
      expect(model.undo()).toEqual(changes);
      expect(model.getSnapshot()).toMatchObject({ undoCount: 0, redoCount: 1, dirtyCount: 0 });
      expect(model.isCellDirty(1, "name")).toBe(false);
      expect(model.hasDirtyCells()).toBe(false);
    };

    verifyOrder(false);
    verifyOrder(true);
  });

  it("R61: keeps cell dirty until all modified fields under the same colId revert to their original values", () => {
    const model = new HistoryModel(true, 20);

    // 同一 colId 下分两次修改两个字段
    model.record([{ rowKey: 1, colId: "name", field: "name", oldValue: "A", newValue: "X" }]);
    model.record([{ rowKey: 1, colId: "name", field: "flag", oldValue: 0, newValue: 1 }]);
    expect(model.getSnapshot()).toMatchObject({ undoCount: 2, dirtyCount: 1 });
    expect(model.isCellDirty(1, "name")).toBe(true);

    // 仅撤销 flag：name 仍为脏，单元格保持 dirtyCount = 1
    model.undo();
    expect(model.getSnapshot()).toMatchObject({ undoCount: 1, redoCount: 1, dirtyCount: 1 });
    expect(model.isCellDirty(1, "name")).toBe(true);

    // 再撤销 name：该格全部字段回归原值，dirtyCount 归零
    model.undo();
    expect(model.getSnapshot()).toMatchObject({ undoCount: 0, redoCount: 2, dirtyCount: 0 });
    expect(model.isCellDirty(1, "name")).toBe(false);
    expect(model.hasDirtyCells()).toBe(false);

    // 逐次重做后手动只将其中一个字段改回原值，直到另一字段也改回原值才清除脏标
    model.redo();
    model.redo();
    expect(model.getSnapshot().dirtyCount).toBe(1);

    model.record([{ rowKey: 1, colId: "name", field: "flag", oldValue: 1, newValue: 0 }]);
    expect(model.getSnapshot().dirtyCount).toBe(1);
    expect(model.isCellDirty(1, "name")).toBe(true);

    model.record([{ rowKey: 1, colId: "name", field: "name", oldValue: "X", newValue: "A" }]);
    expect(model.getSnapshot().dirtyCount).toBe(0);
    expect(model.isCellDirty(1, "name")).toBe(false);
  });

  it("A4: clears dirtyCount to 0 after nested children.0.id cycle 2->20->2->undo->redo and handles child key swap on redoStack", () => {
    const model = new HistoryModel(true, 20);

    // 1. children.0.id: 2 -> 20
    const batch1 = [
      {
        rowKey: 1,
        colId: "childId",
        field: "children.0.id",
        oldValue: 2,
        newValue: 20,
        pathAnchors: [{ segmentIndex: 1, beforeKey: 2, afterKey: 20 }],
      },
    ];
    model.record(batch1);
    expect(model.getSnapshot()).toMatchObject({ undoCount: 1, redoCount: 0, dirtyCount: 1 });
    expect(model.isCellDirty(1, "childId")).toBe(true);

    // 2. children.0.id: 20 -> 2（先迁移历史锚点 20 -> 2，再入栈回到原值）
    model.rekeyBatch([{ prevKey: 20, nextKey: 2 }]);
    const batch2 = [
      {
        rowKey: 1,
        colId: "childId",
        field: "children.0.id",
        oldValue: 20,
        newValue: 2,
        pathAnchors: [{ segmentIndex: 1, beforeKey: 20, afterKey: 2 }],
      },
    ];
    model.record(batch2);
    expect(model.getSnapshot()).toMatchObject({ undoCount: 2, redoCount: 0, dirtyCount: 0 });
    expect(model.isCellDirty(1, "childId")).toBe(false);

    // 3. undo batch2（2 -> 20）：变为脏
    const undone2 = model.undo();
    expect(undone2).toHaveLength(1);
    model.rekeyBatch([{ prevKey: 2, nextKey: 20 }]);
    expect(model.getSnapshot()).toMatchObject({ undoCount: 1, redoCount: 1, dirtyCount: 1 });
    expect(model.isCellDirty(1, "childId")).toBe(true);

    // 4. redo batch2（20 -> 2）：dirtyCount 必须归零
    const redone2 = model.redo();
    expect(redone2).toHaveLength(1);
    model.rekeyBatch([{ prevKey: 20, nextKey: 2 }]);
    expect(model.getSnapshot()).toMatchObject({ undoCount: 2, redoCount: 0, dirtyCount: 0 });
    expect(model.isCellDirty(1, "childId")).toBe(false);

    // 5. 连续双次 undo 后再双次 redo，脏标全程一致
    model.undo();
    model.rekeyBatch([{ prevKey: 2, nextKey: 20 }]);
    expect(model.getSnapshot().dirtyCount).toBe(1);
    model.undo();
    model.rekeyBatch([{ prevKey: 20, nextKey: 2 }]);
    expect(model.getSnapshot().dirtyCount).toBe(0);
    model.redo();
    model.rekeyBatch([{ prevKey: 2, nextKey: 20 }]);
    expect(model.getSnapshot().dirtyCount).toBe(1);
    model.redo();
    model.rekeyBatch([{ prevKey: 20, nextKey: 2 }]);
    expect(model.getSnapshot().dirtyCount).toBe(0);

    // 6. redoStack 含未改键子行编辑时执行子行主键互换 2 <-> 3，再 redo 仍正确切换脏标
    model.clear();
    model.record([
      {
        rowKey: 1,
        colId: "childName",
        field: "children.0.name",
        oldValue: "A",
        newValue: "A1",
        pathAnchors: [{ segmentIndex: 1, beforeKey: 2, afterKey: 2 }],
      },
    ]);
    model.undo();
    expect(model.getSnapshot()).toMatchObject({ undoCount: 0, redoCount: 1, dirtyCount: 0 });
    model.rekeyBatch([
      { prevKey: 2, nextKey: 3 },
      { prevKey: 3, nextKey: 2 },
    ]);
    const redoneSwap = model.redo();
    expect(redoneSwap?.[0]?.pathAnchors).toEqual([
      { segmentIndex: 1, beforeKey: 3, afterKey: 3 },
    ]);
    expect(model.getSnapshot()).toMatchObject({ undoCount: 1, redoCount: 0, dirtyCount: 1 });
    expect(model.isCellDirty(1, "childName")).toBe(true);
    model.undo();
    expect(model.getSnapshot()).toMatchObject({ undoCount: 0, redoCount: 1, dirtyCount: 0 });
    expect(model.isCellDirty(1, "childName")).toBe(false);
  });
});

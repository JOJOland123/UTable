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
});

import { describe, expect, it } from "vitest";
import { SelectionModel } from "../src/core";

interface DemoRow {
  id: number;
  disabled?: boolean;
}

describe("SelectionModel", () => {
  it("handles 50,000-row O(1) toggleAll, inversion, indeterminate, and back to none", () => {
    const rows: DemoRow[] = Array.from({ length: 50_000 }, (_, i) => ({ id: i + 1 }));
    const model = new SelectionModel<DemoRow>();
    model.syncRows(rows, (r) => r.id);

    const start = performance.now();
    expect(model.toggleAll()).toBe(true);
    const elapsedMs = performance.now() - start;
    expect(elapsedMs).toBeLessThan(10);

    let state = model.getState();
    expect(state.selectAllMode).toBe(true);
    expect(state.selectedCount).toBe(50_000);
    expect(state.headerState).toBe("all");
    expect(model.isSelected(1)).toBe(true);
    expect(model.isSelected(50_000)).toBe(true);

    expect(model.toggleRow(1)).toBe(true);
    state = model.getState();
    expect(state.selectedCount).toBe(49_999);
    expect(state.headerState).toBe("indeterminate");
    expect(model.isSelected(1)).toBe(false);
    expect(model.isSelected(2)).toBe(true);

    expect(model.toggleRow(1, true)).toBe(true);
    expect(model.getState().headerState).toBe("all");

    expect(model.clearSelection()).toBe(true);
    state = model.getState();
    expect(state.selectAllMode).toBe(false);
    expect(state.selectedCount).toBe(0);
    expect(state.headerState).toBe("none");
  });

  it("respects checkable predicate, radio selection, and pruneKeys on row removal", () => {
    const rows: DemoRow[] = [
      { id: 1 },
      { id: 2, disabled: true },
      { id: 3 },
    ];
    const model = new SelectionModel<DemoRow>({
      checkable: (row) => !row.disabled,
    });
    model.syncRows(rows, (r) => r.id);

    expect(model.isKeyCheckable(2)).toBe(false);
    expect(model.toggleRow(2, true)).toBe(false);
    expect(model.setRadioKey(2)).toBe(false);

    expect(model.toggleAll(true)).toBe(true);
    expect(model.getState().selectedCount).toBe(2);
    expect(model.isSelected(2)).toBe(false);
    expect(model.isSelected(1)).toBe(true);

    expect(model.toggleRow(1, false)).toBe(true);
    expect(model.toggleRow(3, false)).toBe(true);
    expect(model.getState().headerState).toBe("none");
    expect(model.getState().selectAllMode).toBe(false);

    expect(model.setRadioKey(3)).toBe(true);
    expect(model.getRadioKey()).toBe(3);

    expect(model.toggleRow(1, true)).toBe(true);
    const pruned = model.pruneKeys([1, 3]);
    expect(pruned.selectionChanged).toBe(true);
    expect(pruned.radioChanged).toBe(true);
    expect(model.getRadioKey()).toBeNull();
    expect(model.getState().selectedCount).toBe(0);
  });
});

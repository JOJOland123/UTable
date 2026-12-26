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

  it("retains surviving keys and resets selectAllMode on data replace when reserveSelection is false", () => {
    const page1: DemoRow[] = [{ id: 1 }, { id: 2 }, { id: 3 }];
    const model = new SelectionModel<DemoRow>();
    model.syncRows(page1, (r) => r.id);

    // 勾选 id=1, 2 并选中单选 id=1
    model.toggleRow(1, true);
    model.toggleRow(2, true);
    model.setRadioKey(1);

    // 刷新数据后 id=2 保留、id=1 移除，不应出现幽灵 selectedCount=2 或误全选
    const page2: DemoRow[] = [{ id: 2 }, { id: 4 }];
    model.reconcileOnDataReplace(page1, page2, (r) => r.id);
    model.syncRows(page2, (r) => r.id);

    expect(model.isSelected(2)).toBe(true);
    expect(model.isSelected(1)).toBe(false);
    expect(model.getRadioKey()).toBeNull();
    expect(model.getState()).toMatchObject({
      selectedCount: 1,
      headerState: "indeterminate",
      selectAllMode: false,
    });

    // 若点过全选再替换全新数据，不应自动把新数据全部选中
    model.toggleAll(true);
    expect(model.getState().selectAllMode).toBe(true);
    const page3: DemoRow[] = [{ id: 10 }, { id: 11 }];
    model.reconcileOnDataReplace(page2, page3, (r) => r.id);
    model.syncRows(page3, (r) => r.id);
    expect(model.getState()).toMatchObject({
      selectedCount: 0,
      headerState: "none",
      selectAllMode: false,
    });
    expect(model.isSelected(10)).toBe(false);
  });

  it("supports cross-page retention and per-page headerState when reserveSelection is true", () => {
    const page1: DemoRow[] = [{ id: 1 }, { id: 2 }, { id: 3 }];
    const model = new SelectionModel<DemoRow>({ reserveSelection: true });
    model.syncRows(page1, (r) => r.id);

    model.toggleRow(1, true);
    model.toggleRow(2, true);
    expect(model.getState().headerState).toBe("indeterminate");

    // 翻至第 2 页：保留第 1 页的 id=1,2，但第 2 页自身表头三态应为 none（非错误全选）
    const page2: DemoRow[] = [{ id: 4 }, { id: 5 }];
    model.reconcileOnDataReplace(page1, page2, (r) => r.id);
    model.syncRows(page2, (r) => r.id);

    expect(model.getState()).toMatchObject({
      selectedCount: 2,
      headerState: "none",
      selectAllMode: false,
    });
    expect(model.getState().selectedKeys).toEqual([1, 2]);

    // 在第 2 页点全选，只选中第 2 页并保留第 1 页
    model.toggleAll(true);
    expect(model.getState()).toMatchObject({
      selectedCount: 4,
      headerState: "all",
    });
    expect(model.getState().selectedKeys).toEqual([1, 2, 4, 5]);

    // 取消第 2 页全选，第 1 页 id=1,2 依然保留
    model.toggleAll(false);
    expect(model.getState()).toMatchObject({
      selectedCount: 2,
      headerState: "none",
    });
    expect(model.getState().selectedKeys).toEqual([1, 2]);
  });

  it("ignores unknown ghost keys and emits selectionChanged when pruning in selectAllMode", () => {
    const rows: DemoRow[] = [{ id: 1 }, { id: 2 }];
    const model = new SelectionModel<DemoRow>();
    model.syncRows(rows, (r) => r.id);

    // 传入不存在的幽灵键不得写入 selectedKeys，也不得假晋升 selectAllMode
    expect(model.toggleRow(999, true)).toBe(false);
    expect(model.setRadioKey(999)).toBe(false);
    expect(model.getState()).toMatchObject({
      selectedCount: 0,
      selectAllMode: false,
      headerState: "none",
    });
    expect(model.toggleRow(1, true)).toBe(true);
    expect(model.getState()).toMatchObject({
      selectedCount: 1,
      selectAllMode: false,
      headerState: "indeterminate",
    });

    // 全选态下删除已选行应返回 selectionChanged: true 并同步递减计数
    expect(model.toggleAll(true)).toBe(true);
    expect(model.pruneKeys([1]).selectionChanged).toBe(true);
    expect(model.getState()).toMatchObject({
      selectedCount: 1,
      selectAllMode: true,
      headerState: "all",
    });
    expect(model.pruneKeys([2]).selectionChanged).toBe(true);
    expect(model.getState()).toMatchObject({
      selectedCount: 0,
      selectAllMode: false,
      headerState: "none",
    });
  });

  it("syncRowCheckable updates single row in O(1), ignores out-of-view keys, keeps selectAll exclusions, and handles reserveSelection", () => {
    interface CheckableRow {
      id: number;
      locked?: boolean;
    }
    const rows: CheckableRow[] = [
      { id: 1, locked: false },
      { id: 2, locked: false },
    ];
    const model = new SelectionModel<CheckableRow>({
      checkable: (row) => !row.locked,
    });
    model.syncRows(rows, (r) => r.id);

    // 1. 更新不在当前视图内的隐藏行键：必须忽略，不得污染 selectableCount
    expect(model.syncRowCheckable(999, { id: 999, locked: true })).toEqual({
      changed: false,
      selectionChanged: false,
    });
    expect(model.getSelectableCount()).toBe(2);

    // 2. 全选态下禁用已选行 -> selectionChanged=true；再恢复可选 -> 不自动勾选，进入 indeterminate
    model.toggleAll(true);
    expect(model.syncRowCheckable(1, { id: 1, locked: true })).toEqual({
      changed: true,
      selectionChanged: true,
    });
    expect(model.getSelectableCount()).toBe(1);
    expect(model.getState()).toMatchObject({ selectedCount: 1, headerState: "all" });

    expect(model.syncRowCheckable(1, { id: 1, locked: false })).toEqual({
      changed: true,
      selectionChanged: false,
    });
    expect(model.isSelected(1)).toBe(false);
    expect(model.getState()).toMatchObject({ selectedCount: 1, headerState: "indeterminate" });

    // 3. reserveSelection 跨页场景：禁用第 2 页已选行不影响第 1 页已选，忽略非当前页键
    const page1: CheckableRow[] = [{ id: 1 }, { id: 2 }];
    const page2: CheckableRow[] = [
      { id: 3, locked: false },
      { id: 4, locked: false },
    ];
    const rModel = new SelectionModel<CheckableRow>({
      reserveSelection: true,
      checkable: (row) => !row.locked,
    });
    rModel.syncRows(page1, (r) => r.id);
    rModel.toggleAll(true);
    rModel.reconcileOnDataReplace(page1, page2, (r) => r.id);
    rModel.syncRows(page2, (r) => r.id);
    rModel.toggleRow(3, true);
    expect(rModel.getState()).toMatchObject({ selectedCount: 3, headerState: "indeterminate" });

    // 忽略第 1 页（非当前页）的 id=1
    expect(rModel.syncRowCheckable(1, { id: 1, locked: true })).toEqual({
      changed: false,
      selectionChanged: false,
    });
    expect(rModel.getState().selectedCount).toBe(3);

    // 禁用第 2 页的 id=3：第 1 页 [1, 2] 保留，当前页 headerState 降为 none
    expect(rModel.syncRowCheckable(3, { id: 3, locked: true })).toEqual({
      changed: true,
      selectionChanged: true,
    });
    expect(rModel.getState()).toMatchObject({ selectedCount: 2, headerState: "none" });
  });
});

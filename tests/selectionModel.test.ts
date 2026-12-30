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

  it("getSelectedRowKeys returns O(K) keys in normal mode and preserves real row indices in selectAllMode with disabled/excluded rows", () => {
    const rows: DemoRow[] = [
      { id: 10 },
      { id: 20, disabled: true },
      { id: 30 },
      { id: 40 },
    ];
    let getRowKeyCalls = 0;
    const getRowKey = (row: DemoRow, index: number): string => {
      getRowKeyCalls += 1;
      return `${row.id}@${index}`;
    };

    const model = new SelectionModel<DemoRow>({
      checkable: (row) => !row.disabled,
    });
    model.syncRows(rows, getRowKey);

    // 普通勾选模式：直接 O(K) 返回，不遍历 rows、不调用 getRowKey
    expect(model.toggleRow("10@0", true)).toBe(true);
    expect(model.toggleRow("40@3", true)).toBe(true);
    getRowKeyCalls = 0;
    expect(model.getSelectedRowKeys(rows, getRowKey)).toEqual(["10@0", "40@3"]);
    expect(getRowKeyCalls).toBe(0);

    // 全选 + 禁用行(index=1) + 排除行(index=2)：单次遍历传入真实下标，避免下标错位
    expect(model.toggleAll(true)).toBe(true);
    expect(model.toggleRow("30@2", false)).toBe(true);
    expect(model.getState().selectAllMode).toBe(true);
    expect(model.getSelectedCount()).toBe(2);
    getRowKeyCalls = 0;
    expect(model.getSelectedRowKeys(rows, getRowKey)).toEqual(["10@0", "40@3"]);
    expect(getRowKeyCalls).toBe(rows.length);

    // reserveSelection 跨页场景：getSelectedCount 与 getSelectedRowKeys 均覆盖跨页保留主键
    const reserveModel = new SelectionModel<DemoRow>({ reserveSelection: true });
    const page1: DemoRow[] = [{ id: 1 }, { id: 2 }];
    const page2: DemoRow[] = [{ id: 3 }, { id: 4 }];
    reserveModel.syncRows(page1, (r) => r.id);
    reserveModel.toggleRow(1, true);
    reserveModel.syncRows(page2, (r) => r.id);
    reserveModel.toggleRow(3, true);
    expect(reserveModel.getSelectedCount()).toBe(2);
    expect(reserveModel.getSelectedRowKeys(page2, (r) => r.id)).toEqual([1, 3]);
  });

  it("getSelectedRows runs in O(K) with zero getRowKey calls in non-selectAll mode, tracks latest row refs, and handles reserveSelection and selectAllMode", () => {
    interface TrackedRow {
      id: number;
      name: string;
      locked?: boolean;
    }

    const rows: TrackedRow[] = [
      { id: 1, name: "r1", locked: false },
      { id: 2, name: "r2", locked: true },
      { id: 3, name: "r3", locked: false },
      { id: 4, name: "r4", locked: false },
    ];
    let getRowKeyCalls = 0;
    const getRowKey = (row: TrackedRow): number => {
      getRowKeyCalls += 1;
      return row.id;
    };

    const model = new SelectionModel<TrackedRow>({
      checkable: (row) => !row.locked,
    });
    model.syncRows(rows, getRowKey);

    // 1. 非全选态：勾选后 getSelectedRows 仅 O(K) 查表，0 次调用 getRowKey
    expect(model.toggleRow(4, true)).toBe(true);
    expect(model.toggleRow(1, true)).toBe(true);
    getRowKeyCalls = 0;
    const selected = model.getSelectedRows(rows, getRowKey);
    expect(selected).toEqual([rows[3], rows[0]]);
    expect(selected[0]).toBe(rows[3]);
    expect(selected[1]).toBe(rows[0]);
    expect(getRowKeyCalls).toBe(0);

    // 2. 原地行引用更新 + syncRowCheckable：getSelectedRows 返回最新行对象引用；被禁用后立即排除
    const nextRow1: TrackedRow = { id: 1, name: "r1-updated", locked: false };
    rows[0] = nextRow1;
    expect(model.syncRowCheckable(1, nextRow1)).toEqual({ changed: false, selectionChanged: false });
    getRowKeyCalls = 0;
    const afterUpdate = model.getSelectedRows(rows, getRowKey);
    expect(afterUpdate).toEqual([rows[3], nextRow1]);
    expect(afterUpdate[1]).toBe(nextRow1);
    expect(getRowKeyCalls).toBe(0);

    const lockedRow1: TrackedRow = { id: 1, name: "r1-locked", locked: true };
    rows[0] = lockedRow1;
    expect(model.syncRowCheckable(1, lockedRow1)).toEqual({ changed: true, selectionChanged: true });
    getRowKeyCalls = 0;
    expect(model.getSelectedRows(rows, getRowKey)).toEqual([rows[3]]);
    expect(getRowKeyCalls).toBe(0);

    // 3. 全选态：保持单次遍历 O(N)，跳过禁用行与排除行
    expect(model.toggleAll(true)).toBe(true);
    expect(model.toggleRow(3, false)).toBe(true);
    expect(model.getState().selectAllMode).toBe(true);
    getRowKeyCalls = 0;
    expect(model.getSelectedRows(rows, getRowKey)).toEqual([rows[3]]);
    expect(getRowKeyCalls).toBe(rows.length);

    // 4. reserveSelection 跨页场景：非全选态仅返回当前页已选行，且 0 次调用 getRowKey
    const page1: TrackedRow[] = [
      { id: 10, name: "p1-1" },
      { id: 11, name: "p1-2" },
    ];
    const page2: TrackedRow[] = [
      { id: 20, name: "p2-1" },
      { id: 21, name: "p2-2" },
    ];
    const reserveModel = new SelectionModel<TrackedRow>({ reserveSelection: true });
    reserveModel.syncRows(page1, getRowKey);
    reserveModel.toggleRow(10, true);
    reserveModel.reconcileOnDataReplace(page1, page2, getRowKey);
    reserveModel.syncRows(page2, getRowKey);
    reserveModel.toggleRow(21, true);

    const nextPage2Row: TrackedRow = { id: 21, name: "p2-2-updated" };
    page2[1] = nextPage2Row;
    getRowKeyCalls = 0;
    const page2Selected = reserveModel.getSelectedRows(page2, getRowKey);
    expect(page2Selected).toEqual([nextPage2Row]);
    expect(page2Selected[0]).toBe(nextPage2Row);
    expect(getRowKeyCalls).toBe(0);
    expect(reserveModel.getSelectedRowKeys(page2, getRowKey)).toEqual([10, 21]);

    // 5. reserveSelection + checkable 下 toggleAll(true/false) 不误选禁用行，且 headerState / selectedCount 准确
    const reserveCheckable = new SelectionModel<TrackedRow>({
      reserveSelection: true,
      checkable: (row) => !row.locked,
    });
    const mixedPage: TrackedRow[] = [
      { id: 30, name: "ok-1", locked: false },
      { id: 31, name: "disabled-1", locked: true },
      { id: 32, name: "ok-2", locked: false },
    ];
    reserveCheckable.syncRows(mixedPage, getRowKey);
    expect(reserveCheckable.toggleAll(true)).toBe(true);
    expect(reserveCheckable.getState()).toMatchObject({ selectedCount: 2, headerState: "all" });
    expect(reserveCheckable.getSelectedRows(mixedPage, getRowKey)).toEqual([
      mixedPage[0],
      mixedPage[2],
    ]);
    expect(reserveCheckable.toggleAll(false)).toBe(true);
    expect(reserveCheckable.getState()).toMatchObject({ selectedCount: 0, headerState: "none" });
  });

  it("clears selectAllMode when replaceSelectedKeys([]) is called on an empty filtered view", () => {
    const allRows: DemoRow[] = [{ id: 1 }, { id: 2 }];
    const getRowKey = (row: DemoRow): number => row.id;
    const model = new SelectionModel<DemoRow>();
    model.syncRows(allRows, getRowKey);

    expect(model.toggleAll(true)).toBe(true);
    expect(model.getState().selectAllMode).toBe(true);

    // 筛选至空视图后用空数组覆盖：必须退出全选模式并清空状态
    model.syncRows([], getRowKey);
    expect(model.replaceSelectedKeys([])).toBe(true);
    expect(model.getState()).toMatchObject({
      selectAllMode: false,
      selectedCount: 0,
      headerState: "none",
    });

    // 重复空数组清空应短路返回 false
    expect(model.replaceSelectedKeys([])).toBe(false);

    // 恢复全量视图后，原先全选不得复活
    model.syncRows(allRows, getRowKey);
    expect(model.getSelectedRowKeys(allRows, getRowKey)).toEqual([]);
    expect(model.getState()).toMatchObject({
      selectAllMode: false,
      selectedCount: 0,
      headerState: "none",
    });

    // 增量追加空数组保持原选择不变
    expect(model.toggleRow(1, true)).toBe(true);
    expect(model.setKeysSelected([], true)).toEqual([]);
    expect(model.getSelectedRowKeys(allRows, getRowKey)).toEqual([1]);
  });

  it("tracks activeExcludedCount in selectAllMode so hidden exclusions do not corrupt selectedCount, headerState, or exit logic", () => {
    const allRows: DemoRow[] = [{ id: 1 }, { id: 2 }, { id: 3 }, { id: 4 }];
    const getRowKey = (row: DemoRow): number => row.id;
    const model = new SelectionModel<DemoRow>();
    model.syncRows(allRows, getRowKey);

    // 1. 全选后排除主键 1，再筛选仅剩主键 2：selectedCount=1、headerState=all、getSelectedRowKeys=[2]
    expect(model.toggleAll(true)).toBe(true);
    expect(model.toggleRow(1, false)).toBe(true);
    const onlyRow2 = [allRows[1]!];
    model.syncRows(onlyRow2, getRowKey);
    expect(model.getSelectedCount()).toBe(1);
    expect(model.getState().headerState).toBe("all");
    expect(model.getSelectedRowKeys(onlyRow2, getRowKey)).toEqual([2]);

    // 2. 清除筛选恢复全量视图：主键 1 依然保持未选中
    model.syncRows(allRows, getRowKey);
    expect(model.isSelected(1)).toBe(false);
    expect(model.getSelectedCount()).toBe(3);
    expect(model.getState().headerState).toBe("indeterminate");
    expect(model.getSelectedRowKeys(allRows, getRowKey)).toEqual([2, 3, 4]);

    // 3. 隐藏排除项数量 >= 当前可见行数时，取消勾选当前可见的其中一行不得误退出全选模式
    expect(model.toggleRow(2, false)).toBe(true);
    const rows34 = [allRows[2]!, allRows[3]!];
    model.syncRows(rows34, getRowKey);
    expect(model.getSelectedCount()).toBe(2);
    expect(model.getState().headerState).toBe("all");

    expect(model.toggleRow(3, false)).toBe(true);
    expect(model.getState()).toMatchObject({
      selectAllMode: true,
      selectedCount: 1,
      headerState: "indeterminate",
    });
    expect(model.isSelected(4)).toBe(true);

    // 取消勾选当前视图最后一行可选行后，才退出全选模式
    expect(model.toggleRow(4, false)).toBe(true);
    expect(model.getState()).toMatchObject({
      selectAllMode: false,
      selectedCount: 0,
      headerState: "none",
    });
  });

  it("R1: does not auto-promote selectAllMode on replaceSelectedKeys/toggleRow and excludes hidden keys from headerState", () => {
    const allRows: DemoRow[] = [{ id: 1 }, { id: 2 }, { id: 3 }];
    const getRowKey = (row: DemoRow): number => row.id;
    const model = new SelectionModel<DemoRow>();
    model.syncRows(allRows, getRowKey);

    // 1. 勾选 id=1 -> 筛选仅剩 id=2：隐藏主键 1 不计入当前视图 headerState（应为 none）
    expect(model.replaceSelectedKeys([1])).toBe(true);
    const onlyRow2 = [allRows[1]!];
    model.syncRows(onlyRow2, getRowKey);
    expect(model.getState()).toMatchObject({
      selectAllMode: false,
      selectedCount: 1,
      headerState: "none",
    });

    // 2. 在筛选视图中覆盖指定 [2]：勾满当前视图但不得晋升 selectAllMode，清除筛选后仅勾选 [2]
    expect(model.replaceSelectedKeys([2])).toBe(true);
    expect(model.getState()).toMatchObject({
      selectAllMode: false,
      selectedCount: 1,
      headerState: "all",
    });
    model.syncRows(allRows, getRowKey);
    expect(model.getSelectedRowKeys(allRows, getRowKey)).toEqual([2]);
    expect(model.getState()).toMatchObject({
      selectAllMode: false,
      selectedCount: 1,
      headerState: "indeterminate",
    });

    // 3. 筛选前选 [1]，筛选仅剩 [2] 后通过 toggleRow(2, true) 勾满当前视图，清除筛选后不得误选未指定的 [3]
    expect(model.replaceSelectedKeys([1])).toBe(true);
    model.syncRows(onlyRow2, getRowKey);
    expect(model.getState().headerState).toBe("none");
    expect(model.toggleRow(2, true)).toBe(true);
    expect(model.getState()).toMatchObject({
      selectAllMode: false,
      selectedCount: 2,
      headerState: "all",
    });
    model.syncRows(allRows, getRowKey);
    expect(model.getSelectedRowKeys(allRows, getRowKey)).toEqual([1, 2]);
    expect(model.isSelected(3)).toBe(false);
    expect(model.getState().headerState).toBe("indeterminate");

    // 4. 全选态下筛选仅剩 [2] 后显式 replaceSelectedKeys([2])，必须退出 selectAllMode，清筛选后仅留 [2]
    expect(model.toggleAll(true)).toBe(true);
    model.syncRows(onlyRow2, getRowKey);
    expect(model.replaceSelectedKeys([2])).toBe(true);
    expect(model.getState()).toMatchObject({
      selectAllMode: false,
      selectedCount: 1,
      headerState: "all",
    });
    model.syncRows(allRows, getRowKey);
    expect(model.getSelectedRowKeys(allRows, getRowKey)).toEqual([2]);

    // 5. 非全选态逐行勾满全部可选行后，toggleAll() 不传参应走取消全选并清空选中
    expect(model.toggleRow(1, true)).toBe(true);
    expect(model.toggleRow(3, true)).toBe(true);
    expect(model.getState()).toMatchObject({
      selectAllMode: false,
      selectedCount: 3,
      headerState: "all",
    });
    expect(model.toggleAll()).toBe(true);
    expect(model.getState()).toMatchObject({
      selectAllMode: false,
      selectedCount: 0,
      headerState: "none",
    });
  });

  it("R2: preserves remaining selection when pruning a hidden excluded row regardless of whether lastRowIndexMap is built", () => {
    const getRowKey = (row: DemoRow): number => row.id;

    const runScenario = (prebuildIndexMap: boolean) => {
      const allRows: DemoRow[] = [{ id: 1 }, { id: 2 }, { id: 3 }];
      const model = new SelectionModel<DemoRow>();
      model.syncRows(allRows, getRowKey);

      expect(model.toggleAll(true)).toBe(true);
      expect(model.toggleRow(1, false)).toBe(true);

      // 筛选仅剩 id=2（syncRows 会重置 lastRowIndexMap = null）
      const onlyRow2 = [allRows[1]!];
      model.syncRows(onlyRow2, getRowKey);
      if (prebuildIndexMap) {
        // 触发 ensureLastRowIndexMap() 提前构建索引
        expect(model.getSyncedRowByKey(2)).toBe(allRows[1]);
      }

      // 删除被筛选隐藏的排除行 id=1：不得扣减当前视图 totalCount，不得退出全选模式
      const pruned = model.pruneKeys([1]);
      expect(pruned).toEqual({ selectionChanged: true, radioChanged: false });
      expect(model.getState()).toMatchObject({
        selectAllMode: true,
        excludedKeys: [],
        selectedCount: 1,
        headerState: "all",
      });
      expect(model.getSelectedRowKeys(onlyRow2, getRowKey)).toEqual([2]);

      // 清除筛选后（原 id=1 已删，剩 id=2,3）：均保持勾选
      const remainingRows = [allRows[1]!, allRows[2]!];
      model.syncRows(remainingRows, getRowKey);
      expect(model.getState()).toMatchObject({
        selectAllMode: true,
        selectedCount: 2,
        headerState: "all",
      });
      expect(model.getSelectedRowKeys(remainingRows, getRowKey)).toEqual([2, 3]);
    };

    runScenario(false);
    runScenario(true);
  });

  it("R16: rekeyRow migrates selectedKeys, excludedKeys, disabledKeys, radioRowKey, and lastRowIndexMap", () => {
    const getRowKey = (row: DemoRow): number => row.id;

    // 1. 部分勾选 + 单选：保持选中顺序与 currentSelectedCount、radioRowKey、索引映射一致
    const rows1: DemoRow[] = [{ id: 1 }, { id: 2 }, { id: 3 }];
    const model1 = new SelectionModel<DemoRow>();
    model1.syncRows(rows1, getRowKey);
    expect(model1.toggleRow(1, true)).toBe(true);
    expect(model1.toggleRow(2, true)).toBe(true);
    expect(model1.setRadioKey(1)).toBe(true);
    // 触发惰性构建 lastRowIndexMap
    expect(model1.getSyncedRowByKey(1)).toBe(rows1[0]);

    // 相同主键短路返回 false
    expect(model1.rekeyRow(1, 1)).toBe(false);

    // 模拟第一行 id 由 1 改为 10
    rows1[0] = { id: 10 };
    expect(model1.rekeyRow(1, 10)).toBe(true);
    expect(model1.isSelected(1)).toBe(false);
    expect(model1.isSelected(10)).toBe(true);
    expect(model1.getRadioKey()).toBe(10);
    expect(model1.getSyncedRowByKey(1)).toBeUndefined();
    expect(model1.getSyncedRowByKey(10)).toBe(rows1[0]);
    expect(model1.getSelectedRowKeys(rows1, getRowKey)).toEqual([10, 2]);
    expect(model1.getSelectedRows(rows1, getRowKey)).toEqual([rows1[0], rows1[1]]);
    expect(model1.getState()).toMatchObject({
      selectAllMode: false,
      selectedKeys: [10, 2],
      selectedCount: 2,
      headerState: "indeterminate",
    });

    // 2. 全选态 + 排除项 + 禁用项：rekeyRow 迁移 excludedKeys / disabledKeys 并保持计数准确
    const rows2: DemoRow[] = [
      { id: 1 },
      { id: 2 },
      { id: 3, disabled: true },
    ];
    const model2 = new SelectionModel<DemoRow>({
      checkable: (row) => !row.disabled,
    });
    model2.syncRows(rows2, getRowKey);
    expect(model2.toggleAll(true)).toBe(true);
    expect(model2.toggleRow(1, false)).toBe(true);
    expect(model2.getState()).toMatchObject({
      selectAllMode: true,
      excludedKeys: [1],
      selectedCount: 1,
      headerState: "indeterminate",
    });

    // 排除项 id=1 -> 11，禁用项 id=3 -> 33
    rows2[0] = { id: 11 };
    rows2[2] = { id: 33, disabled: true };
    expect(model2.rekeyRow(1, 11)).toBe(true);
    expect(model2.rekeyRow(3, 33)).toBe(true);
    expect(model2.isSelected(11)).toBe(false);
    expect(model2.isSelected(2)).toBe(true);
    expect(model2.isKeyCheckable(33)).toBe(false);
    expect(model2.getSelectedRowKeys(rows2, getRowKey)).toEqual([2]);
    expect(model2.getState()).toMatchObject({
      selectAllMode: true,
      excludedKeys: [11],
      selectedCount: 1,
      headerState: "indeterminate",
    });

    // 未命中的无关主键返回 false
    expect(model2.rekeyRow(999, 1000)).toBe(false);
  });

  it("R22: rekeyBatch atomically migrates overlapping [1,2]->[2,3] and swapped [1,2]->[2,1] keys without cross-row drift", () => {
    const getRowKey = (row: DemoRow): number => row.id;

    // 1. 重叠主键 [1, 2] -> [2, 3]：仅 A(1) 勾选且单选，迁移后仍指向 A(2) 而非 B(3)
    const rowsOverlap: DemoRow[] = [{ id: 1 }, { id: 2 }];
    const modelOverlap = new SelectionModel<DemoRow>();
    modelOverlap.syncRows(rowsOverlap, getRowKey);
    expect(modelOverlap.toggleRow(1, true)).toBe(true);
    expect(modelOverlap.setRadioKey(1)).toBe(true);
    expect(modelOverlap.getSyncedRowByKey(1)).toBe(rowsOverlap[0]);

    expect(modelOverlap.rekeyBatch([])).toBe(false);
    expect(modelOverlap.rekeyBatch([{ prevKey: 1, nextKey: 1 }])).toBe(false);

    rowsOverlap[0] = { id: 2 };
    rowsOverlap[1] = { id: 3 };
    expect(
      modelOverlap.rekeyBatch([
        { prevKey: 1, nextKey: 2 },
        { prevKey: 2, nextKey: 3 },
      ]),
    ).toBe(true);
    expect(modelOverlap.isSelected(1)).toBe(false);
    expect(modelOverlap.isSelected(2)).toBe(true);
    expect(modelOverlap.isSelected(3)).toBe(false);
    expect(modelOverlap.getRadioKey()).toBe(2);
    expect(modelOverlap.getSyncedRowByKey(2)).toBe(rowsOverlap[0]);
    expect(modelOverlap.getSyncedRowByKey(3)).toBe(rowsOverlap[1]);
    expect(modelOverlap.getSelectedRowKeys(rowsOverlap, getRowKey)).toEqual([2]);
    expect(modelOverlap.getState()).toMatchObject({
      selectAllMode: false,
      selectedKeys: [2],
      selectedCount: 1,
      headerState: "indeterminate",
    });

    // 2. 互换主键 [1, 2] -> [2, 1]：单选与多选保持原记录归属，多选顺序同步保留
    const rowsSwap: DemoRow[] = [{ id: 1 }, { id: 2 }];
    const modelSwap = new SelectionModel<DemoRow>();
    modelSwap.syncRows(rowsSwap, getRowKey);
    expect(modelSwap.toggleRow(1, true)).toBe(true);
    expect(modelSwap.setRadioKey(1)).toBe(true);

    rowsSwap[0] = { id: 2 };
    rowsSwap[1] = { id: 1 };
    expect(
      modelSwap.rekeyBatch([
        { prevKey: 1, nextKey: 2 },
        { prevKey: 2, nextKey: 1 },
      ]),
    ).toBe(true);
    expect(modelSwap.isSelected(2)).toBe(true);
    expect(modelSwap.isSelected(1)).toBe(false);
    expect(modelSwap.getRadioKey()).toBe(2);
    expect(modelSwap.getState()).toMatchObject({
      selectedKeys: [2],
      selectedCount: 1,
      headerState: "indeterminate",
    });

    // 两行均勾选后再次互换 [2, 1] -> [1, 2]，保持相对顺序 [2, 1] -> [1, 2]
    expect(modelSwap.toggleRow(1, true)).toBe(true);
    expect(modelSwap.getState().selectedKeys).toEqual([2, 1]);
    rowsSwap[0] = { id: 1 };
    rowsSwap[1] = { id: 2 };
    expect(
      modelSwap.rekeyBatch([
        { prevKey: 2, nextKey: 1 },
        { prevKey: 1, nextKey: 2 },
      ]),
    ).toBe(true);
    expect(modelSwap.getState()).toMatchObject({
      selectedKeys: [1, 2],
      selectedCount: 2,
      headerState: "all",
    });

    // 3. 全选态 + 排除项 + 禁用项重叠迁移 [1, 2, 3] -> [2, 3, 4]
    const rowsAll: DemoRow[] = [{ id: 1 }, { id: 2 }, { id: 3, disabled: true }];
    const modelAll = new SelectionModel<DemoRow>({
      checkable: (row) => !row.disabled,
    });
    modelAll.syncRows(rowsAll, getRowKey);
    expect(modelAll.toggleAll(true)).toBe(true);
    expect(modelAll.toggleRow(1, false)).toBe(true);

    rowsAll[0] = { id: 2 };
    rowsAll[1] = { id: 3 };
    rowsAll[2] = { id: 4, disabled: true };
    expect(
      modelAll.rekeyBatch([
        { prevKey: 1, nextKey: 2 },
        { prevKey: 2, nextKey: 3 },
        { prevKey: 3, nextKey: 4 },
      ]),
    ).toBe(true);
    expect(modelAll.isSelected(2)).toBe(false);
    expect(modelAll.isSelected(3)).toBe(true);
    expect(modelAll.isKeyCheckable(4)).toBe(false);
    expect(modelAll.isKeyCheckable(3)).toBe(true);
    expect(modelAll.getSelectedRowKeys(rowsAll, getRowKey)).toEqual([3]);
    expect(modelAll.getState()).toMatchObject({
      selectAllMode: true,
      excludedKeys: [2],
      selectedCount: 1,
      headerState: "indeterminate",
    });
  });

  it("B5/B6/B8: preserves selectAllMode under filtered uncheck, exits when activeExcludedCount >= selectableCount, and avoids duplicate disabled events or silent unlock selection", () => {
    const getRowKey = (row: DemoRow): number => row.id;

    // B5: 筛选视图中取消勾选最后一行可见可选行时，不退出 selectAllMode，保留隐藏行选中状态
    const rowsB5: DemoRow[] = [{ id: 1 }, { id: 2 }];
    const modelB5 = new SelectionModel<DemoRow>();
    modelB5.syncRows(rowsB5, getRowKey, { isFiltered: false });
    expect(modelB5.toggleAll(true)).toBe(true);
    modelB5.syncRows([rowsB5[0]!], getRowKey, { isFiltered: true });
    expect(modelB5.toggleRow(1, false)).toBe(true);
    expect(modelB5.getState()).toMatchObject({
      selectAllMode: true,
      excludedKeys: [1],
      selectedCount: 0,
      headerState: "none",
    });
    modelB5.syncRows(rowsB5, getRowKey, { isFiltered: false });
    expect(modelB5.isSelected(1)).toBe(false);
    expect(modelB5.isSelected(2)).toBe(true);
    expect(modelB5.getState()).toMatchObject({
      selectAllMode: true,
      selectedCount: 1,
      headerState: "indeterminate",
    });

    // B6: pruneKeys / syncRowCheckable / syncRows 在 activeExcludedCount >= selectableCount 时均应退出 selectAllMode
    const modelB6Prune = new SelectionModel<DemoRow>();
    modelB6Prune.syncRows([{ id: 1 }, { id: 2 }], getRowKey, { isFiltered: false });
    modelB6Prune.toggleAll(true);
    modelB6Prune.toggleRow(1, false);
    modelB6Prune.pruneKeys([2]);
    expect(modelB6Prune.getState()).toMatchObject({
      selectAllMode: false,
      excludedKeys: [],
      selectedCount: 0,
      headerState: "none",
    });
    modelB6Prune.syncRows([{ id: 1 }, { id: 3 }], getRowKey, { isFiltered: false });
    expect(modelB6Prune.isSelected(3)).toBe(false);

    const modelB6Checkable = new SelectionModel<DemoRow>({
      checkable: (row) => !row.disabled,
    });
    modelB6Checkable.syncRows([{ id: 1 }, { id: 2 }], getRowKey, { isFiltered: false });
    modelB6Checkable.toggleAll(true);
    modelB6Checkable.toggleRow(1, false);
    expect(modelB6Checkable.syncRowCheckable(2, { id: 2, disabled: true })).toEqual({
      changed: true,
      selectionChanged: true,
    });
    expect(modelB6Checkable.getState()).toMatchObject({
      selectAllMode: false,
      excludedKeys: [],
      selectedCount: 0,
      headerState: "none",
    });

    const modelB6Sync = new SelectionModel<DemoRow>({
      checkable: (row) => !row.disabled,
    });
    modelB6Sync.syncRows([{ id: 1 }, { id: 2 }], getRowKey, { isFiltered: false });
    modelB6Sync.toggleAll(true);
    modelB6Sync.toggleRow(1, false);
    expect(
      modelB6Sync.syncRows([{ id: 1 }, { id: 2, disabled: true }], getRowKey, {
        isFiltered: false,
      }),
    ).toEqual({ selectionChanged: true, radioChanged: false });
    expect(modelB6Sync.getState()).toMatchObject({
      selectAllMode: false,
      excludedKeys: [],
      selectedCount: 0,
      headerState: "none",
    });

    // B8: 全选态下重复 syncRows 存在既有禁用行不重复返回 selectionChanged；解锁禁用行保持未选中
    const rowsB8: DemoRow[] = [{ id: 1 }, { id: 2, disabled: true }];
    const modelB8 = new SelectionModel<DemoRow>({
      checkable: (row) => !row.disabled,
    });
    modelB8.syncRows(rowsB8, getRowKey, { isFiltered: false });
    modelB8.toggleAll(true);
    expect(modelB8.syncRows(rowsB8, getRowKey, { isFiltered: false })).toEqual({
      selectionChanged: false,
      radioChanged: false,
    });
    const unlockedRowsB8: DemoRow[] = [{ id: 1 }, { id: 2, disabled: false }];
    expect(modelB8.syncRows(unlockedRowsB8, getRowKey, { isFiltered: false })).toEqual({
      selectionChanged: false,
      radioChanged: false,
    });
    expect(modelB8.isSelected(1)).toBe(true);
    expect(modelB8.isSelected(2)).toBe(false);
    expect(modelB8.getState()).toMatchObject({
      selectAllMode: true,
      excludedKeys: [2],
      selectedCount: 1,
      headerState: "indeterminate",
    });
  });
});

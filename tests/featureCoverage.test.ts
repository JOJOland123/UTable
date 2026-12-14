import { describe, expect, it } from "vitest";
import {
  clamp,
  ColumnModel,
  GroupModel,
  SelectionModel,
  TreeModel,
  VirtualEngine,
} from "../src/core";

interface BizRow {
  id: number;
  parentId?: number | null;
  dept: string;
  role: string;
  salary: number;
  disabled?: boolean;
  children?: BizRow[];
}

describe("Core feature coverage across all modules", () => {
  it("clamps numbers and applies column state snapshots + cross-zone preservation", () => {
    expect(clamp(-5, 0, 10)).toBe(0);
    expect(clamp(15, 0, 10)).toBe(10);
    expect(clamp(5, 0, 10)).toBe(5);

    const model = new ColumnModel<BizRow>();
    model.setColumns(
      [
        { id: "id", field: "id", title: "#", width: 60, fixed: "left" },
        { id: "dept", field: "dept", title: "部门", width: 140 },
        { id: "role", field: "role", title: "角色", width: 120 },
        { id: "salary", field: "salary", title: "月薪", width: 120, fixed: "right" },
      ],
      1000,
    );

    const state = model.getColumnState();
    expect(state).toHaveLength(4);
    model.reorderColumn("role", "dept", "before");
    expect(model.getCenterColumns().map((c) => c.colId)).toEqual(["role", "dept"]);

    model.applyColumnState([
      { id: "dept", width: 220, visible: true, fixed: null, order: 0 },
      { id: "role", width: 150, visible: false, fixed: null, order: 1 },
    ]);
    expect(model.getColumn("dept")?.width).toBe(220);
    expect(model.getColumn("role")).toBeUndefined();
  });

  it("supports checkable gating, radio selection, tree flatten/expand, and multi-level grouping", () => {
    const rows: BizRow[] = [
      { id: 1, dept: "架构组", role: "TL", salary: 35000 },
      { id: 2, dept: "架构组", role: "IC", salary: 25000, disabled: true },
      { id: 3, dept: "数据组", role: "IC", salary: 28000 },
    ];

    const selection = new SelectionModel<BizRow>({
      checkable: (row) => !row.disabled,
    });
    selection.syncRows(rows, (r) => r.id);
    selection.toggleAll(true);
    expect(selection.getState().selectedCount).toBe(2);
    selection.setRadioKey(3);
    expect(selection.getRadioKey()).toBe(3);

    const nestedTreeRows: BizRow[] = [
      {
        id: 10,
        dept: "总部",
        role: "VP",
        salary: 50000,
        children: [{ id: 11, dept: "架构", role: "TL", salary: 35000 }],
      },
    ];
    const tree = new TreeModel<BizRow>();
    tree.init(nestedTreeRows, (r) => r.id, {
      childrenField: "children",
      defaultExpandAll: false,
    });
    const collapsedRes = tree.rebuild(nestedTreeRows, (r) => r.id);
    expect(collapsedRes.displayRows).toHaveLength(1);
    tree.expandAll();
    const expandedRes = tree.rebuild(nestedTreeRows, (r) => r.id);
    expect(expandedRes.displayRows).toHaveLength(2);

    const colModel = new ColumnModel<BizRow>();
    colModel.setColumns(
      [
        { id: "dept", field: "dept", title: "部门", width: 140 },
        { id: "role", field: "role", title: "角色", width: 120 },
        { id: "salary", field: "salary", title: "月薪", width: 120 },
      ],
      600,
    );
    const group = new GroupModel<BizRow>();
    group.init({
      fields: ["dept", "role"],
      defaultExpandAll: true,
      stickyGroupHeader: true,
    });
    const items = group.rebuild(rows, (r) => r.id, colModel.getDisplayColumns());
    expect(items.length).toBe(8);
    const sticky = group.findActiveStickyGroup(2);
    expect(sticky?.header.value).toBe("TL");
  });

  it("preserves scroll anchor during async dynamic height measurement", () => {
    const engine = new VirtualEngine<BizRow>();
    const rows: BizRow[] = Array.from({ length: 100 }, (_, i) => ({
      id: i + 1,
      dept: "D",
      role: "R",
      salary: 10000,
    }));
    engine.reset(rows, "auto");
    const result = engine.applyMeasuredHeight(0, 80, 5, true);
    expect(result.delta).toBe(40);
    expect(result.scrollDelta).toBe(40);
    expect(engine.getRowHeight(0)).toBe(80);
  });
});

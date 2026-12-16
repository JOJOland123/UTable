import { describe, expect, it } from "vitest";
import { ColumnModel } from "../src/core";
import type { ColumnDef } from "../src/core";

describe("ColumnModel", () => {
  it("distributes extra viewport width to flexible columns without explicit width", () => {
    const model = new ColumnModel();
    const columns: ColumnDef[] = [
      { id: "id", field: "id", title: "ID", width: 100 },
      { id: "name", field: "name", title: "名称", flex: 1 },
      { id: "remark", field: "remark", title: "备注", flex: 2 },
    ];
    model.setColumns(columns, 1000);

    expect(model.totalWidth).toBe(1000);
    expect(model.getColumn("id")?.width).toBe(100);
    expect(model.getColumn("name")?.width).toBe(340);
    expect(model.getColumn("remark")?.width).toBe(560);
  });

  it("computes horizontal binary search range and spacers for 500 columns", () => {
    const model = new ColumnModel();
    const cols: ColumnDef[] = [
      { id: "l1", title: "L1", width: 100, fixed: "left" },
      { id: "l2", title: "L2", width: 100, fixed: "left" },
    ];
    for (let i = 0; i < 497; i++) {
      cols.push({ id: `c_${i}`, title: `Col ${i}`, width: 120 });
    }
    cols.push({ id: "r1", title: "R1", width: 120, fixed: "right" });

    model.setColumns(cols, 1200);

    expect(model.getLeftColumns()).toHaveLength(2);
    expect(model.getCenterColumns()).toHaveLength(497);
    expect(model.getRightColumns()).toHaveLength(1);
    expect(model.leftTotalWidth).toBe(200);
    expect(model.rightTotalWidth).toBe(120);
    expect(model.totalWidth).toBe(200 + 497 * 120 + 120);

    // 滚动到中间第 200 列附近（200 * 120 = 24000px）
    const range = model.getVisibleCenterRange(24000, 1200, 2);
    expect(range.startIndex).toBe(198);
    expect(range.endIndex).toBeGreaterThanOrEqual(209);
    expect(range.endIndex).toBeLessThanOrEqual(212);
    expect(range.leftSpacerWidth).toBe(198 * 120);
    expect(
      range.leftSpacerWidth +
        (range.endIndex - range.startIndex + 1) * 120 +
        range.rightSpacerWidth,
    ).toBe(model.centerTotalWidth);
  });

  it("degrades fixed columns automatically on narrow viewports", () => {
    const model = new ColumnModel();
    model.setColumns(
      [
        { id: "l1", title: "L1", width: 200, fixed: "left" },
        { id: "c1", title: "C1", width: 200 },
        { id: "r1", title: "R1", width: 200, fixed: "right" },
      ],
      450,
    );

    expect(model.getLeftColumns()).toHaveLength(0);
    expect(model.getRightColumns()).toHaveLength(0);
    expect(model.getCenterColumns()).toHaveLength(3);
    // 列状态快照仍保留用户配置的 fixed 意图
    expect(model.getColumnState()[0]?.fixed).toBe("left");
  });

  it("supports column resizing and getColumnState/applyColumnState roundtrip", () => {
    const model = new ColumnModel();
    model.setColumns(
      [
        { id: "a", title: "A", width: 100, minWidth: 60 },
        { id: "b", title: "B", width: 150 },
      ],
      800,
    );

    const clamped = model.resizeColumn("a", 30);
    expect(clamped).toBe(60);

    const state = model.getColumnState();
    const reordered = [
      { ...state[1]!, order: 0, width: 220 },
      { ...state[0]!, order: 1, visible: false },
    ];
    model.applyColumnState(reordered);

    expect(model.getVisibleColumns()).toHaveLength(1);
    expect(model.getVisibleColumns()[0]?.colId).toBe("b");
    expect(model.getVisibleColumns()[0]?.width).toBe(220);
  });

  it("computes visual display columns order and viewport X hit index", () => {
    const model = new ColumnModel();
    model.setColumns(
      [
        { id: "l1", title: "L1", width: 80, fixed: "left" },
        { id: "c1", title: "C1", width: 100 },
        { id: "c2", title: "C2", width: 120 },
        { id: "r1", title: "R1", width: 90, fixed: "right" },
      ],
      600,
    );

    expect(model.getDisplayColumns().map((c) => c.colId)).toEqual(["l1", "c1", "c2", "r1"]);
    expect(model.getDisplayColumnIndexAtViewportX(20, 0, 600)).toBe(0);
    expect(model.getDisplayColumnIndexAtViewportX(90, 0, 600)).toBe(1);
    expect(model.getDisplayColumnIndexAtViewportX(220, 0, 600)).toBe(2);
    expect(model.getDisplayColumnIndexAtViewportX(550, 0, 600)).toBe(3);

    // 将中间列 c2 动态固定到左侧后，视觉列序应同步反映在前移后的左固定区
    const snap = model.getColumnState();
    model.applyColumnState(
      snap.map((s) => (s.id === "c2" ? { ...s, fixed: "left" as const } : s)),
    );
    expect(model.getDisplayColumns().map((c) => c.colId)).toEqual(["l1", "c2", "c1", "r1"]);
    expect(model.getDisplayColumnIndexAtViewportX(100, 0, 600)).toBe(1);
  });

  it("builds multi-level header groups across left/center/right zones and clamps to horizontal slice", () => {
    const model = new ColumnModel();
    model.setColumns(
      [
        { id: "select", type: "checkbox", title: "", width: 40, fixed: "left" },
        {
          id: "gLeft",
          title: "左固定组",
          fixed: "left",
          children: [
            { id: "id", field: "id", title: "ID", width: 60 },
            { id: "no", field: "no", title: "单号", width: 120 },
          ],
        },
        {
          id: "gTop",
          title: "核心业务分组",
          children: [
            { id: "c1", title: "C1", width: 100 },
            { id: "c2", title: "C2", width: 110 },
            {
              id: "gSub",
              title: "二级子组",
              children: [
                { id: "c3", title: "C3", width: 90 },
                { id: "c4", title: "C4", width: 80 },
              ],
            },
          ],
        },
        { id: "op", title: "操作", width: 90, fixed: "right" },
      ],
      900,
    );

    expect(model.maxHeaderDepth).toBe(3);

    const leftGroups = model.getHeaderGroups("left");
    expect(leftGroups).toHaveLength(1);
    expect(leftGroups[0]).toMatchObject({
      id: "gLeft",
      level: 0,
      startIndex: 1,
      endIndex: 2,
      colSpan: 2,
      width: 180,
    });

    // 全量中间区应得到 level 0 (gTop span=4) 与 level 1 (gSub span=2)
    const fullCenter = model.getHeaderGroups("center", 0, 3);
    expect(fullCenter).toHaveLength(2);
    expect(fullCenter[0]).toMatchObject({ id: "gTop", level: 0, startIndex: 0, colSpan: 4, width: 380 });
    expect(fullCenter[1]).toMatchObject({ id: "gSub", level: 1, startIndex: 2, colSpan: 2, width: 170 });

    // 横向虚拟切片仅截取 center[1..2] (c2, c3) 时，分组跨度与宽度应精确裁剪
    const slicedCenter = model.getHeaderGroups("center", 1, 2);
    expect(slicedCenter[0]).toMatchObject({ id: "gTop", level: 0, startIndex: 0, colSpan: 2, width: 200 });
    expect(slicedCenter[1]).toMatchObject({ id: "gSub", level: 1, startIndex: 1, colSpan: 1, width: 90 });

    expect(model.getHeaderGroups("right")).toHaveLength(0);
  });

  it("reorders columns within same fixed zone and rejects cross-zone or utility column moves", () => {
    const model = new ColumnModel();
    model.setColumns(
      [
        { id: "select", type: "checkbox", title: "", width: 40, fixed: "left" },
        { id: "l1", title: "L1", width: 80, fixed: "left" },
        { id: "c1", title: "C1", width: 100 },
        { id: "c2", title: "C2", width: 100 },
        { id: "c3", title: "C3", width: 100 },
        { id: "r1", title: "R1", width: 90, fixed: "right" },
      ],
      800,
    );

    expect(model.reorderColumn("c1", "c3", "after")).toBe(true);
    expect(model.getCenterColumns().map((c) => c.colId)).toEqual(["c2", "c3", "c1"]);

    // 禁止跨区拖放与移动系统功能列
    expect(model.reorderColumn("l1", "c2", "before")).toBe(false);
    expect(model.reorderColumn("select", "l1", "after")).toBe(false);
  });

  it("fits explicit-width business columns evenly into remaining viewport width while preserving utility, fixed, and manually resized columns", () => {
    const model = new ColumnModel({ fit: true });
    model.setColumns(
      [
        { id: "drag", type: "drag", title: "", width: 56 },
        { id: "cb", type: "checkbox", title: "", width: 48 },
        { id: "l1", title: "工号", field: "no", width: 100, fixed: "left" },
        { id: "c1", title: "节点", field: "name", width: 200 },
        { id: "c2", title: "备注", field: "remark", width: 200 },
        { id: "r1", title: "城市", field: "city", width: 96, fixed: "right" },
      ],
      1000,
    );

    // 1000 - (56 + 48 + 100 + 200 + 200 + 96) = 300 extra -> 150 each to non-fixed business cols c1/c2
    expect(model.totalWidth).toBe(1000);
    expect(model.getColumn("drag")?.width).toBe(56);
    expect(model.getColumn("cb")?.width).toBe(48);
    expect(model.getColumn("l1")?.width).toBe(100);
    expect(model.getColumn("r1")?.width).toBe(96);
    expect(model.getColumn("c1")?.width).toBe(350);
    expect(model.getColumn("c2")?.width).toBe(350);

    // Manually resizing c1 keeps c1 at 260 while c2 absorbs remaining space
    model.resizeColumn("c1", 260);
    expect(model.getColumn("c1")?.width).toBe(260);
    expect(model.getColumn("c2")?.width).toBe(440);
    expect(model.totalWidth).toBe(1000);

    // Disabling fit reverts to strict configured widths
    const strictModel = new ColumnModel({ fit: false });
    strictModel.setColumns(
      [
        { id: "drag", type: "drag", title: "", width: 56 },
        { id: "c1", title: "节点", field: "name", width: 200 },
      ],
      1000,
    );
    expect(strictModel.totalWidth).toBe(256);
    expect(strictModel.getColumn("c1")?.width).toBe(200);
  });
});

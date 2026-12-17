import { describe, expect, it } from "vitest";
import { ColumnModel } from "../src/core";
import type { ColumnDef } from "../src/core";

describe("ColumnModel", () => {
  it("distributes extra viewport width to flexible columns without explicit width", () => {
    const model = new ColumnModel();
    const columns: ColumnDef[] = [
      { field: "id", title: "ID", width: 100 },
      { field: "name", title: "名称", flex: 1 },
      { field: "remark", title: "备注", flex: 2 },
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
      { title: "L1", width: 100, fixed: "left" },
      { title: "L2", width: 100, fixed: "left" },
    ];
    for (let i = 0; i < 497; i++) {
      cols.push({ title: `Col ${i}`, width: 120 });
    }
    cols.push({ title: "R1", width: 120, fixed: "right" });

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
        { title: "L1", width: 200, fixed: "left" },
        { title: "C1", width: 200 },
        { title: "R1", width: 200, fixed: "right" },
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
        { title: "A", width: 100, minWidth: 60 },
        { title: "B", width: 150 },
      ],
      800,
    );

    const clamped = model.resizeColumn("A", 30);
    expect(clamped).toBe(60);

    const state = model.getColumnState();
    const reordered = [
      { ...state[1]!, order: 0, width: 220 },
      { ...state[0]!, order: 1, visible: false },
    ];
    model.applyColumnState(reordered);

    expect(model.getVisibleColumns()).toHaveLength(1);
    expect(model.getVisibleColumns()[0]?.colId).toBe("B");
    expect(model.getVisibleColumns()[0]?.width).toBe(220);
  });

  it("computes visual display columns order and viewport X hit index", () => {
    const model = new ColumnModel();
    model.setColumns(
      [
        { title: "L1", width: 80, fixed: "left" },
        { title: "C1", width: 100 },
        { title: "C2", width: 120 },
        { title: "R1", width: 90, fixed: "right" },
      ],
      600,
    );

    expect(model.getDisplayColumns().map((c) => c.colId)).toEqual(["L1", "C1", "C2", "R1"]);
    expect(model.getDisplayColumnIndexAtViewportX(20, 0, 600)).toBe(0);
    expect(model.getDisplayColumnIndexAtViewportX(90, 0, 600)).toBe(1);
    expect(model.getDisplayColumnIndexAtViewportX(220, 0, 600)).toBe(2);
    expect(model.getDisplayColumnIndexAtViewportX(550, 0, 600)).toBe(3);

    // 将中间列 C2 动态固定到左侧后，视觉列序应同步反映在前移后的左固定区
    const snap = model.getColumnState();
    model.applyColumnState(
      snap.map((s) => (s.id === "C2" ? { ...s, fixed: "left" as const } : s)),
    );
    expect(model.getDisplayColumns().map((c) => c.colId)).toEqual(["L1", "C2", "C1", "R1"]);
    expect(model.getDisplayColumnIndexAtViewportX(100, 0, 600)).toBe(1);
  });

  it("builds multi-level header groups across left/center/right zones and clamps to horizontal slice", () => {
    const model = new ColumnModel();
    model.setColumns(
      [
        { type: "checkbox", title: "", width: 40, fixed: "left" },
        {
          title: "左固定组",
          fixed: "left",
          children: [
            { field: "id", title: "ID", width: 60 },
            { field: "no", title: "单号", width: 120 },
          ],
        },
        {
          title: "核心业务分组",
          children: [
            { title: "C1", width: 100 },
            { title: "C2", width: 110 },
            {
              title: "二级子组",
              children: [
                { title: "C3", width: 90 },
                { title: "C4", width: 80 },
              ],
            },
          ],
        },
        { title: "操作", width: 90, fixed: "right" },
      ],
      900,
    );

    expect(model.maxHeaderDepth).toBe(3);

    const leftGroups = model.getHeaderGroups("left");
    expect(leftGroups).toHaveLength(1);
    expect(leftGroups[0]).toMatchObject({
      id: "左固定组",
      level: 0,
      startIndex: 1,
      endIndex: 2,
      colSpan: 2,
      width: 180,
    });

    // 全量中间区应得到 level 0 (核心业务分组 span=4) 与 level 1 (二级子组 span=2)
    const fullCenter = model.getHeaderGroups("center", 0, 3);
    expect(fullCenter).toHaveLength(2);
    expect(fullCenter[0]).toMatchObject({ id: "核心业务分组", level: 0, startIndex: 0, colSpan: 4, width: 380 });
    expect(fullCenter[1]).toMatchObject({ id: "二级子组", level: 1, startIndex: 2, colSpan: 2, width: 170 });

    // 横向虚拟切片仅截取 center[1..2] (C2, C3) 时，分组跨度与宽度应精确裁剪
    const slicedCenter = model.getHeaderGroups("center", 1, 2);
    expect(slicedCenter[0]).toMatchObject({ id: "核心业务分组", level: 0, startIndex: 0, colSpan: 2, width: 200 });
    expect(slicedCenter[1]).toMatchObject({ id: "二级子组", level: 1, startIndex: 1, colSpan: 1, width: 90 });

    expect(model.getHeaderGroups("right")).toHaveLength(0);
  });

  it("reorders columns within same fixed zone and rejects cross-zone or utility column moves", () => {
    const model = new ColumnModel();
    model.setColumns(
      [
        { type: "checkbox", title: "", width: 40, fixed: "left" },
        { title: "L1", width: 80, fixed: "left" },
        { title: "C1", width: 100 },
        { title: "C2", width: 100 },
        { title: "C3", width: 100 },
        { title: "R1", width: 90, fixed: "right" },
      ],
      800,
    );

    expect(model.reorderColumn("C1", "C3", "after")).toBe(true);
    expect(model.getCenterColumns().map((c) => c.colId)).toEqual(["C2", "C3", "C1"]);

    // 禁止跨区拖放与移动系统功能列
    expect(model.reorderColumn("L1", "C2", "before")).toBe(false);
    expect(model.reorderColumn("checkbox", "L1", "after")).toBe(false);
  });

  it("fits explicit-width business columns evenly into remaining viewport width while preserving utility, fixed, and manually resized columns", () => {
    const model = new ColumnModel({ fit: true });
    model.setColumns(
      [
        { type: "drag", title: "", width: 56 },
        { type: "checkbox", title: "", width: 48 },
        { title: "工号", field: "no", width: 100, fixed: "left" },
        { title: "节点", field: "name", width: 200 },
        { title: "备注", field: "remark", width: 200 },
        { title: "城市", field: "city", width: 96, fixed: "right" },
      ],
      1000,
    );

    // 1000 - (56 + 48 + 100 + 200 + 200 + 96) = 300 extra -> 150 each to non-fixed business cols name/remark
    expect(model.totalWidth).toBe(1000);
    expect(model.getColumn("drag")?.width).toBe(56);
    expect(model.getColumn("checkbox")?.width).toBe(48);
    expect(model.getColumn("no")?.width).toBe(100);
    expect(model.getColumn("city")?.width).toBe(96);
    expect(model.getColumn("name")?.width).toBe(350);
    expect(model.getColumn("remark")?.width).toBe(350);

    // Manually resizing name keeps name at 260 while remark absorbs remaining space
    model.resizeColumn("name", 260);
    expect(model.getColumn("name")?.width).toBe(260);
    expect(model.getColumn("remark")?.width).toBe(440);
    expect(model.totalWidth).toBe(1000);

    // Disabling fit reverts to strict configured widths
    const strictModel = new ColumnModel({ fit: false });
    strictModel.setColumns(
      [
        { type: "drag", title: "", width: 56 },
        { title: "节点", field: "name", width: 200 },
      ],
      1000,
    );
    expect(strictModel.totalWidth).toBe(256);
    expect(strictModel.getColumn("name")?.width).toBe(200);
  });

  it("resolves table-level column defaults with per-column overrides and utility exemptions", () => {
    const model = new ColumnModel({
      fit: false,
      defaults: {
        align: "center",
        resizable: false,
        sortable: true,
        minWidth: 90,
        filter: true,
        editIcon: true,
      },
    });

    model.setColumns(
      [
        { type: "seq", title: "#" },
        { title: "工号", field: "no", align: "left", resizable: true, sortable: false, editIcon: false },
        { title: "姓名", field: "name", minWidth: 120 },
        { title: "月薪", field: "salary", align: "right", filter: false },
        { title: "操作" },
      ],
      1000,
    );

    const seq = model.getColumn("seq")!;
    const no = model.getColumn("no")!;
    const name = model.getColumn("name")!;
    const salary = model.getColumn("salary")!;
    const ops = model.getColumn("操作")!;

    // 内置功能列与无字段操作列豁免 sortable / filter / editIcon
    expect(seq.align).toBeUndefined();
    expect(seq.sortable).toBe(false);
    expect(seq.filter).toBe(false);
    expect(seq.editIcon).toBe(false);
    expect(seq.resizable).toBe(false);

    expect(ops.align).toBe("center");
    expect(ops.sortable).toBe(false);
    expect(ops.filter).toBe(false);
    expect(ops.editIcon).toBe(false);

    // 单列配置优先于全局默认值
    expect(no.align).toBe("left");
    expect(no.resizable).toBe(true);
    expect(no.sortable).toBe(false);
    expect(no.editIcon).toBe(false);
    expect(no.minWidth).toBe(90);

    // 未配置单列项继承全局默认值
    expect(name.align).toBe("center");
    expect(name.resizable).toBe(false);
    expect(name.sortable).toBe(true);
    expect(name.minWidth).toBe(120);
    expect(name.filter).toBe(true);
    expect(name.editIcon).toBe(true);

    expect(salary.align).toBe("right");
    expect(salary.filter).toBe(false);
    expect(salary.editIcon).toBe(true);

    // 表格级 editIcon: false 强制关闭全部编辑图标；minWidth 更新立即约束现有列宽
    expect(model.setDefaults({ editIcon: false, minWidth: 110 })).toBe(true);
    expect(model.getColumn("name")?.editIcon).toBe(false);
    expect(model.getColumn("salary")?.editIcon).toBe(false);
    expect(model.getColumn("no")?.minWidth).toBe(110);
    expect(model.getColumn("no")?.width).toBeGreaterThanOrEqual(110);
  });
});

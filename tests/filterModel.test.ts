import { describe, expect, it } from "vitest";
import { ColumnModel, FilterModel } from "../src/core";
import type { ColumnDef } from "../src/core";

interface MemberRow {
  id: number;
  empNo: string;
  dept: string;
  status: string;
  salary: number;
  children?: MemberRow[];
}

describe("FilterModel", () => {
  it("supports text, multi-select, number range, and custom predicate filtering", () => {
    const rows: MemberRow[] = [
      { id: 1, empNo: "EMP001", dept: "平台架构部", status: "ACTIVE", salary: 22000 },
      { id: 2, empNo: "EMP002", dept: "数据智能部", status: "PROBATION", salary: 15000 },
      { id: 3, empNo: "EMP010", dept: "平台质量组", status: "ACTIVE", salary: 18500 },
    ];

    const colModel = new ColumnModel<MemberRow>();
    const defs: ColumnDef<MemberRow>[] = [
      { id: "empNo", field: "empNo", fields: ["empNo", "dept"], title: "工号/部门", width: 140 },
      { id: "status", field: "status", title: "状态", width: 100 },
      { id: "salary", field: "salary", title: "月薪", width: 120 },
    ];
    colModel.setColumns(defs, 1000);
    const getCol = (id: string) => colModel.getColumn(id);

    const model = new FilterModel<MemberRow>();
    expect(model.filterRows(rows, getCol)).toBe(rows);

    model.setFilter("empNo", { type: "text", text: "平台", textMode: "contains" });
    expect(model.filterRows(rows, getCol).map((r) => r.id)).toEqual([1, 3]);

    model.setFilter("empNo", { type: "text", text: "EMP002", textMode: "equals" });
    expect(model.filterRows(rows, getCol).map((r) => r.id)).toEqual([2]);

    model.setFilter("empNo", { type: "text", text: "EMP01", textMode: "startsWith" });
    expect(model.filterRows(rows, getCol).map((r) => r.id)).toEqual([3]);

    model.clear("empNo");
    model.setFilter("status", { type: "select", selectedValues: ["ACTIVE"] });
    model.setFilter("salary", { type: "number", min: 20000, max: 30000 });
    expect(model.filterRows(rows, getCol).map((r) => r.id)).toEqual([1]);

    const distinct = model.collectDistinctOptions(rows, getCol("status")!);
    expect(distinct.map((o) => o.value)).toEqual(["ACTIVE", "PROBATION"]);

    expect(model.clear()).toBe(true);
    expect(model.hasActiveFilters()).toBe(false);
    expect(model.filterRows(rows, getCol)).toBe(rows);

    // 自定义列级谓词 + 批量 setFilters
    const customCols = new ColumnModel<MemberRow>();
    customCols.setColumns(
      [
        {
          id: "salary",
          field: "salary",
          title: "高薪筛选",
          filter: {
            type: "number",
            predicate: (row, val) => row.salary >= (val.min ?? 0) && row.status === "ACTIVE",
          },
        },
      ],
      800,
    );
    model.setFilters({ salary: { type: "number", min: 19000 } });
    expect(model.getFilters().salary?.min).toBe(19000);
    expect(model.filterRows(rows, (id) => customCols.getColumn(id)).map((r) => r.id)).toEqual([1]);
  });

  it("preserves matching ancestor chains in filterTreeRows", () => {
    const tree: MemberRow[] = [
      {
        id: 1,
        empNo: "ROOT-1",
        dept: "总经办",
        status: "ACTIVE",
        salary: 40000,
        children: [
          { id: 11, empNo: "SUB-A", dept: "架构研发", status: "ACTIVE", salary: 28000 },
          { id: 12, empNo: "SUB-B", dept: "财务部", status: "PROBATION", salary: 12000 },
        ],
      },
      {
        id: 2,
        empNo: "ROOT-2",
        dept: "法务部",
        status: "ACTIVE",
        salary: 21000,
      },
    ];

    const colModel = new ColumnModel<MemberRow>();
    colModel.setColumns([{ id: "dept", field: "dept", title: "部门", width: 160 }], 800);
    const model = new FilterModel<MemberRow>();
    model.setFilter("dept", { type: "text", text: "财务" });

    const out = model.filterTreeRows(tree, "children", (id) => colModel.getColumn(id));
    expect(out).toHaveLength(1);
    expect(out[0]?.id).toBe(1);
    expect(out[0]?.children?.map((c) => c.id)).toEqual([12]);
  });
});

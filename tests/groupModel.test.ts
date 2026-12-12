import { describe, expect, it } from "vitest";
import { ColumnModel, GroupModel } from "../src/core";

interface MemberRow {
  id: number;
  dept: string;
  status: string;
  budget: number;
}

describe("GroupModel", () => {
  const sampleRows: MemberRow[] = [
    { id: 1, dept: "研发中心", status: "在职", budget: 1000 },
    { id: 2, dept: "研发中心", status: "试用期", budget: 2000 },
    { id: 3, dept: "研发中心", status: "在职", budget: 1500 },
    { id: 4, dept: "产品体验", status: "在职", budget: 3000 },
  ];

  const colModel = new ColumnModel<MemberRow>();
  colModel.setColumns(
    [
      { id: "id", field: "id", title: "ID", width: 80 },
      { id: "dept", field: "dept", title: "部门", width: 120 },
      { id: "status", field: "status", title: "状态", width: 100 },
      { id: "budget", field: "budget", title: "预算", width: 120 },
    ],
    600,
  );
  const cols = colModel.getDisplayColumns();

  it("groups rows across multiple levels and computes built-in and custom aggregations", () => {
    const groupModel = new GroupModel<MemberRow>();
    groupModel.init({
      fields: ["dept", "status"],
      aggregators: {
        budget: "sum",
        avgBudget: (rows) => {
          let total = 0;
          for (let i = 0; i < rows.length; i++) total += rows[i]!.budget;
          return Math.round(total / rows.length);
        },
        count: "count",
      },
    });

    const items = groupModel.rebuild(sampleRows, (r) => r.id, cols);
    expect(groupModel.isActive()).toBe(true);
    // 2 个一级组 + 3 个二级组 + 4 条成员记录 = 9 项
    expect(items).toHaveLength(9);

    const rndGroup = items[0]!;
    expect(rndGroup.kind).toBe("group");
    if (rndGroup.kind === "group") {
      expect(rndGroup.count).toBe(3);
      expect(rndGroup.aggValues.budget).toBe("4,500");
      expect(rndGroup.aggValues.avgBudget).toBe(1500);
      expect(rndGroup.aggValues.count).toBe(3);
    }

    // O(log G) 二分吸顶分组定位：滚到第 2 条研发中心明细时应吸顶二级组或所属分组
    const stickyAt3 = groupModel.findActiveStickyGroup(3);
    expect(stickyAt3).not.toBeNull();
    expect(stickyAt3?.renderIndex).toBe(1);
  });

  it("supports toggling, collapsing all and expanding all groups cleanly", () => {
    const groupModel = new GroupModel<MemberRow>();
    groupModel.init({ fields: ["dept"] });

    let items = groupModel.rebuild(sampleRows, (r) => r.id, cols);
    expect(items).toHaveLength(6); // 2 组 + 4 数据行

    const firstKey = items[0]!.kind === "group" ? items[0]!.groupKey : "";
    expect(groupModel.toggle(firstKey, false)).toBe(true);
    items = groupModel.rebuild(sampleRows, (r) => r.id, cols);
    expect(items).toHaveLength(3); // 研发中心收起(3行隐藏)，剩 2 组 + 1 产品体验行

    expect(groupModel.collapseAll()).toBe(true);
    items = groupModel.rebuild(sampleRows, (r) => r.id, cols);
    expect(items).toHaveLength(2);

    expect(groupModel.expandAll()).toBe(true);
    items = groupModel.rebuild(sampleRows, (r) => r.id, cols);
    expect(items).toHaveLength(6);
  });
});

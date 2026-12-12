import { describe, expect, it } from "vitest";
import { ColumnModel, SearchModel } from "../src/core";
import type { ColumnDef } from "../src/core";

interface SamplePerson {
  id: number;
  employeeNo: string;
  fullName: string;
  department: string;
  phone?: string;
}

describe("SearchModel", () => {
  it("finds matches across primary and multi-fields with case-sensitive toggle and wrap navigation", () => {
    const rows: SamplePerson[] = [
      { id: 1, employeeNo: "EMP001", fullName: "林晓峰", department: "平台架构部", phone: "13800001111" },
      { id: 2, employeeNo: "EMP002", fullName: "周雨彤", department: "数据智能部", phone: "13900002222" },
      { id: 3, employeeNo: "emp003", fullName: "陈思远", department: "架构演进组", phone: "13800003333" },
    ];
    const colModel = new ColumnModel<SamplePerson>();
    const defs: ColumnDef<SamplePerson>[] = [
      { id: "employeeNo", field: "employeeNo", title: "工号", width: 120 },
      {
        id: "profile",
        field: "fullName",
        fields: ["fullName", "phone"],
        title: "姓名与电话",
        width: 220,
      },
      { id: "department", field: "department", title: "部门", width: 180 },
    ];
    colModel.setColumns(defs, 1000);

    const search = new SearchModel<SamplePerson>();
    const insensitive = search.search({
      query: "EMP",
      caseSensitive: false,
      getRowCount: () => rows.length,
      getItemAtRenderIndex: (r) => ({ row: rows[r]!, rowKey: rows[r]!.id, dataIndex: r }),
      columns: colModel.getDisplayColumns(),
    });
    expect(insensitive.total).toBe(3);
    expect(insensitive.activeIndex).toBe(0);
    expect(search.getMatchState(1, "employeeNo")).toBe(2);
    expect(search.getMatchState(2, "employeeNo")).toBe(1);

    const prevWrap = search.prev();
    expect(prevWrap.activeIndex).toBe(2);
    expect(prevWrap.activeMatch?.rowKey).toBe(3);

    const nextWrap = search.next();
    expect(nextWrap.activeIndex).toBe(0);

    const sensitive = search.search({
      query: "EMP",
      caseSensitive: true,
      getRowCount: () => rows.length,
      getItemAtRenderIndex: (r) => ({ row: rows[r]!, rowKey: rows[r]!.id, dataIndex: r }),
      columns: colModel.getDisplayColumns(),
    });
    expect(sensitive.total).toBe(2);

    const extraFieldRes = search.search({
      query: "13800003333",
      getRowCount: () => rows.length,
      getItemAtRenderIndex: (r) => ({ row: rows[r]!, rowKey: rows[r]!.id, dataIndex: r }),
      columns: colModel.getDisplayColumns(),
    });
    expect(extraFieldRes.total).toBe(1);
    expect(extraFieldRes.activeMatch?.field).toBe("phone");
  });

  it("caps matches at maxMatches and skips formatter-only synthetic columns on >60-col wide tables", () => {
    const rows = Array.from({ length: 10 }, (_, i) => ({
      id: i + 1,
      name: `Member_${i}`,
    }));
    const colModel = new ColumnModel<{ id: number; name: string }>();
    const cols: ColumnDef<{ id: number; name: string }>[] = [
      { id: "name", field: "name", title: "Name", width: 120 },
    ];
    let formatterInvoked = 0;
    for (let c = 0; c < 65; c++) {
      cols.push({
        id: `ext_${c}`,
        title: `Ext ${c}`,
        width: 100,
        formatter: () => {
          formatterInvoked += 1;
          return "SYNTHETIC_TOKEN";
        },
      });
    }
    colModel.setColumns(cols, 1200);

    const search = new SearchModel<{ id: number; name: string }>();
    const skippedRes = search.search({
      query: "SYNTHETIC_TOKEN",
      getRowCount: () => rows.length,
      getItemAtRenderIndex: (r) => ({ row: rows[r]!, rowKey: rows[r]!.id, dataIndex: r }),
      columns: colModel.getDisplayColumns(),
    });
    expect(skippedRes.total).toBe(0);
    expect(formatterInvoked).toBe(0);

    const cappedRes = search.search({
      query: "Member_",
      maxMatches: 4,
      getRowCount: () => rows.length,
      getItemAtRenderIndex: (r) => ({ row: rows[r]!, rowKey: rows[r]!.id, dataIndex: r }),
      columns: colModel.getDisplayColumns(),
    });
    expect(cappedRes.total).toBe(4);
    expect(cappedRes.truncated).toBe(true);

    const cleared = search.clear();
    expect(cleared.total).toBe(0);
    expect(search.hasMatches()).toBe(false);
  });
});

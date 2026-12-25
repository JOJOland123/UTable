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
      { field: "employeeNo", title: "工号", width: 120 },
      {
        field: "fullName",
        fields: ["fullName", "phone"],
        title: "姓名与电话",
        width: 220,
      },
      { field: "department", title: "部门", width: 180 },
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
      { field: "name", title: "Name", width: 120 },
    ];
    let formatterInvoked = 0;
    for (let c = 0; c < 65; c++) {
      cols.push({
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

  it("supports column-level searchValue for slot/custom columns with highest priority, even on >60-col wide tables", () => {
    interface OrderRow {
      id: number;
      pnr: string;
      status: number;
      overdueDays: number;
    }
    const statusMap: Record<number, string> = { 1: "未出票", 2: "已出票" };
    const rows: OrderRow[] = [
      { id: 1, pnr: "ABC123", status: 1, overdueDays: 57 },
      { id: 2, pnr: "XYZ999", status: 2, overdueDays: 0 },
    ];
    const colModel = new ColumnModel<OrderRow>();
    const cols: ColumnDef<OrderRow>[] = [
      // 1. 纯插槽列（无 field/fields），通过 searchValue 暴露多字段与派生标签
      {
        title: "订单综合",
        width: 240,
        searchValue: ({ row }) =>
          `${row.pnr} ${row.overdueDays > 0 ? `超${row.overdueDays}天` : ""}`.trim(),
      },
      // 2. 有 field 但插槽做了字典翻译：searchValue 优先级高于原始 field，不误命中数字编码
      {
        field: "status",
        title: "状态",
        width: 120,
        searchValue: ({ value }) => statusMap[value as number] ?? "",
      },
      // 3. 返回 null/空串可显式排除该列参与搜索
      {
        field: "pnr",
        title: "忽略列",
        width: 100,
        searchValue: () => null,
      },
    ];
    // 追加 65 列构造 >60 列宽表，验证显式声明的 searchValue 不会被宽表优化跳过
    for (let i = 0; i < 65; i++) {
      cols.push({ field: `extra_${i}`, title: `Extra ${i}`, width: 90 });
    }
    colModel.setColumns(cols, 1200);

    const search = new SearchModel<OrderRow>();

    // 命中纯插槽列派生文案
    const overdueRes = search.search({
      query: "超57天",
      getRowCount: () => rows.length,
      getItemAtRenderIndex: (r) => ({ row: rows[r]!, rowKey: rows[r]!.id, dataIndex: r }),
      columns: colModel.getDisplayColumns(),
    });
    expect(overdueRes.total).toBe(1);
    expect(overdueRes.activeMatch?.rowKey).toBe(1);
    expect(overdueRes.activeMatch?.colId).toBe(colModel.getDisplayColumns()[0]!.colId);

    // 命中字典翻译中文，不误命中原始数字编码 "1"
    const statusTextRes = search.search({
      query: "未出票",
      getRowCount: () => rows.length,
      getItemAtRenderIndex: (r) => ({ row: rows[r]!, rowKey: rows[r]!.id, dataIndex: r }),
      columns: colModel.getDisplayColumns(),
    });
    expect(statusTextRes.total).toBe(1);
    expect(statusTextRes.activeMatch?.colId).toBe("status");

    const rawCodeRes = search.search({
      query: "1",
      getRowCount: () => rows.length,
      getItemAtRenderIndex: (r) => ({ row: rows[r]!, rowKey: rows[r]!.id, dataIndex: r }),
      columns: colModel.getDisplayColumns(),
    });
    // 只应命中第 1 列 ABC123 中的 "1"，不命中 status=1 也不命中被 searchValue:()=>null 排除的第 3 列
    expect(rawCodeRes.total).toBe(1);
    expect(rawCodeRes.activeMatch?.colId).toBe(colModel.getDisplayColumns()[0]!.colId);
  });

  it("supports array return values in searchValue with mixed types, nullish filtering, cross-item isolation, empty arrays, and case sensitivity", () => {
    interface ArraySearchRow {
      id: number;
      code: string;
      status: number;
      retryCount: number;
      segmentA: string;
      segmentB: string;
      excludedEmpty: string;
      excludedAllNullish: string;
    }
    const statusMap: Record<number, string> = { 1: "待支付", 2: "已出票" };
    const rows: ArraySearchRow[] = [
      {
        id: 1,
        code: "KeY-11",
        status: 1,
        retryCount: 0,
        segmentA: "AB",
        segmentB: "CD",
        excludedEmpty: "HIDE_EMPTY_TOKEN",
        excludedAllNullish: "HIDE_NULLISH_TOKEN",
      },
      {
        id: 2,
        code: "val-22",
        status: 2,
        retryCount: 3,
        segmentA: "EF",
        segmentB: "GH",
        excludedEmpty: "HIDE_EMPTY_TOKEN",
        excludedAllNullish: "HIDE_NULLISH_TOKEN",
      },
    ];
    const colModel = new ColumnModel<ArraySearchRow>();
    const cols: ColumnDef<ArraySearchRow>[] = [
      // 混合多字段、中文翻译、数字 0、null、undefined、""
      {
        title: "混合数组列",
        width: 240,
        searchValue: ({ row }) => [
          row.code,
          statusMap[row.status],
          row.retryCount,
          null,
          undefined,
          "",
        ],
      },
      // 跨项隔离验证列：["AB", "CD"]
      {
        title: "跨项隔离列",
        width: 160,
        searchValue: ({ row }) => [row.segmentA, row.segmentB],
      },
      // 空数组 [] 显式排除（即便绑定了 field 也不应回退命中原始值）
      {
        field: "excludedEmpty",
        title: "空数组排除列",
        width: 120,
        searchValue: () => [],
      },
      // 全空数组 [null, undefined, ""] 显式排除
      {
        field: "excludedAllNullish",
        title: "全空数组排除列",
        width: 120,
        searchValue: () => [null, undefined, ""],
      },
    ];
    colModel.setColumns(cols, 1000);
    const displayCols = colModel.getDisplayColumns();
    const search = new SearchModel<ArraySearchRow>();
    const runSearch = (query: string, caseSensitive = false) =>
      search.search({
        query,
        caseSensitive,
        getRowCount: () => rows.length,
        getItemAtRenderIndex: (r) => ({ row: rows[r]!, rowKey: rows[r]!.id, dataIndex: r }),
        columns: displayCols,
      });

    // 数字 0 与中文翻译、文本均可命中（仅 row 1 的 retryCount 为 0，确保命中来自数字 0 而非其他字段）
    const zeroRes = runSearch("0");
    expect(zeroRes.total).toBe(1);
    expect(zeroRes.activeMatch?.rowKey).toBe(1);
    expect(zeroRes.activeMatch?.colId).toBe(displayCols[0]!.colId);

    const zhRes = runSearch("已出票");
    expect(zhRes.total).toBe(1);
    expect(zhRes.activeMatch?.rowKey).toBe(2);
    expect(zhRes.activeMatch?.colId).toBe(displayCols[0]!.colId);

    // 不会把 null / undefined 转成字符串误命中
    expect(runSearch("null").total).toBe(0);
    expect(runSearch("undefined").total).toBe(0);

    // 跨项隔离：["AB", "CD"] 搜 "BC" 或 "B C" 均不命中，但单项仍可命中
    expect(runSearch("BC").total).toBe(0);
    expect(runSearch("B C").total).toBe(0);
    expect(runSearch("AB").total).toBe(1);
    expect(runSearch("CD").total).toBe(1);

    // 空数组 [] 与全空数组 [null, undefined, ""] 显式排除
    expect(runSearch("HIDE_EMPTY_TOKEN").total).toBe(0);
    expect(runSearch("HIDE_NULLISH_TOKEN").total).toBe(0);

    // caseSensitive: true 区分大小写
    expect(runSearch("key-11", false).total).toBe(1);
    expect(runSearch("key-11", true).total).toBe(0);
    expect(runSearch("KeY-11", true).total).toBe(1);
  });

  it("supports array return values in searchValue on >60-col wide tables and with searchAsync", async () => {
    interface WideRow {
      id: number;
      pnr: string;
      label: string;
      count: number;
    }
    const rows: WideRow[] = Array.from({ length: 600 }, (_, i) => ({
      id: i + 1,
      pnr: i === 512 ? "WIDE_PNR_512" : `PNR_${i}`,
      label: i === 512 ? "加急工单" : "普通工单",
      count: i === 512 ? 0 : i + 1,
    }));
    const colModel = new ColumnModel<WideRow>();
    const cols: ColumnDef<WideRow>[] = [
      {
        title: "宽表数组检索列",
        width: 220,
        searchValue: ({ row }) => [row.pnr, row.label, row.count, null, undefined, ""],
      },
    ];
    for (let i = 0; i < 65; i++) {
      cols.push({ field: `extra_${i}`, title: `Extra ${i}`, width: 90 });
    }
    colModel.setColumns(cols, 1200);
    const displayCols = colModel.getDisplayColumns();
    expect(displayCols.length).toBeGreaterThan(60);

    const search = new SearchModel<WideRow>();

    // 同步检索：>60 列宽表下 searchValue 返回数组依然参与检索
    const syncRes = search.search({
      query: "加急工单",
      getRowCount: () => rows.length,
      getItemAtRenderIndex: (r) => ({ row: rows[r]!, rowKey: rows[r]!.id, dataIndex: r }),
      columns: displayCols,
    });
    expect(syncRes.total).toBe(1);
    expect(syncRes.activeMatch?.rowKey).toBe(513);
    expect(syncRes.activeMatch?.colId).toBe(displayCols[0]!.colId);

    // 异步分片扫描 searchAsync：数组返回值、数字 0、大小写敏感及空值过滤均生效
    const runAsync = (query: string, caseSensitive = false) =>
      new Promise<ReturnType<SearchModel<WideRow>["getResult"]>>((resolve) => {
        search.searchAsync(
          {
            query,
            caseSensitive,
            getRowCount: () => rows.length,
            getItemAtRenderIndex: (r) => ({ row: rows[r]!, rowKey: rows[r]!.id, dataIndex: r }),
            columns: displayCols,
          },
          {
            chunkBudgetMs: 2,
            onComplete: (res) => resolve(res),
          },
        );
      });

    const asyncHit = await runAsync("WIDE_PNR_512", true);
    expect(asyncHit.total).toBe(1);
    expect(asyncHit.activeMatch?.rowKey).toBe(513);

    const asyncCaseMiss = await runAsync("wide_pnr_512", true);
    expect(asyncCaseMiss.total).toBe(0);

    const asyncNullMiss = await runAsync("null");
    expect(asyncNullMiss.total).toBe(0);

    const asyncZeroHit = await runAsync("0");
    expect(asyncZeroHit.total).toBeGreaterThan(0);
    expect(search.getMatches().some((m) => m.rowKey === 513)).toBe(true);
  });
});

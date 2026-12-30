import { describe, expect, it } from "vitest";
import { ValidationModel } from "../src/core";
import type { ColumnDef } from "../src/core";

interface SampleRow {
  id: number;
  name: string;
  amount: number;
  cost: number;
}

describe("ValidationModel", () => {
  it("validates sync functions across off-screen rows and auto-clears single rows", async () => {
    const rows: SampleRow[] = [
      { id: 1, name: "A", amount: 100, cost: 80 },
      { id: 2, name: "", amount: 50, cost: 90 },
      { id: 3, name: "C", amount: -10, cost: 0 },
    ];
    const model = new ValidationModel<SampleRow>((row) => {
      const errs: Record<string, string> = {};
      if (!row.name.trim()) errs.name = "姓名必填";
      if (row.amount <= 0) errs.amount = "金额必须大于 0";
      else if (row.amount < row.cost) errs.amount = "售价不可低于成本";
      return Object.keys(errs).length > 0 ? errs : null;
    });

    const res = await model.validateRows(rows, (r) => r.id);
    expect(res.changedKeys).toEqual([2, 3]);
    expect(model.getErrorCount()).toBe(2);
    expect(model.getRowErrors(1)).toEqual({});
    expect(model.getRowErrors(2)).toEqual({ name: "姓名必填", amount: "售价不可低于成本" });
    expect(model.getRowErrors(3)).toEqual({ amount: "金额必须大于 0" });

    // 精确查定位首个错误格（支持 col.field 与 col.fields）
    const cols: ColumnDef<SampleRow>[] = [
      { field: "id", title: "ID" },
      { fields: ["name", "code"], title: "信息" },
      { fields: ["amount", "cost"], title: "定价" },
    ];
    const loc = model.findFirstError(rows, (r) => r.id, cols);
    expect(loc).toEqual({
      rowKey: 2,
      rowIndex: 1,
      field: "name",
      colId: "信息",
      message: "姓名必填",
    });

    // 修改第 2 行使其合法后，单行复检自动消红
    rows[1] = { id: 2, name: "B", amount: 120, cost: 90 };
    const changed = await model.validateSingleRow(rows[1]!, 1, 2);
    expect(changed).toBe(true);
    expect(model.hasRowErrors(2)).toBe(false);
    expect(model.getErrorCount()).toBe(1);

    // 清理指定行与全表
    expect(model.clear([3])).toEqual([3]);
    expect(model.getErrorCount()).toBe(0);
  });

  it("supports Zod/Standard-Schema safeParseAsync and targeted rowKeys validation", async () => {
    const rows: SampleRow[] = [
      { id: 10, name: "OK", amount: 200, cost: 100 },
      { id: 20, name: "", amount: 0, cost: 10 },
    ];
    const zodLike = {
      async safeParseAsync(data: SampleRow) {
        const issues: Array<{ path: (string | number)[]; message: string }> = [];
        if (!data.name) issues.push({ path: ["name"], message: "必填" });
        if (data.amount <= 0) issues.push({ path: ["amount"], message: "需为正数" });
        return issues.length === 0 ? { success: true } : { success: false, error: { issues } };
      },
    };

    const model = new ValidationModel<SampleRow>(zodLike);
    const targeted = await model.validateRows(rows, (r) => r.id, [10]);
    expect(targeted.errors).toBeNull();

    const full = await model.validateRows(rows, (r) => r.id);
    expect(full.errors?.size).toBe(1);
    expect(full.errors?.get(20)).toEqual({ name: "必填", amount: "需为正数" });
  });

  it("B1/B2/B3: cleans rowVersions on sync throw, aborts stale async validator on epoch bump, and marks validateRows result stale", async () => {
    const rows: SampleRow[] = [
      { id: 1, name: "A", amount: 10, cost: 5 },
      { id: 2, name: "B", amount: 20, cost: 5 },
    ];

    // B3: 校验器同步抛错时应清理 rowVersions，不留永久泄漏
    const throwingModel = new ValidationModel<SampleRow>((row) => {
      if (row.id === 1) throw new Error("boom");
      return null;
    });
    expect(() => throwingModel.validateSingleRowFast(rows[0]!, 0, 1)).toThrow("boom");
    expect((throwingModel as unknown as { rowVersions: Map<number, number> }).rowVersions.size).toBe(0);
    await expect(throwingModel.validateRows(rows, (r) => r.id)).rejects.toThrow("boom");
    expect((throwingModel as unknown as { rowVersions: Map<number, number> }).rowVersions.size).toBe(0);

    // B1 + B2: 校验器内部同步触发 clear() 推进代际时，不污染 pending 表、立刻中断循环并返回 stale: true
    let calls = 0;
    let rejectStale!: (reason?: unknown) => void;
    const staleModel = new ValidationModel<SampleRow>((row) => {
      calls += 1;
      if (row.id === 1) {
        staleModel.clear();
        return new Promise((_res, rej) => {
          rejectStale = rej;
        });
      }
      return { name: "should not run" };
    });

    const staleRes = await staleModel.validateRows(rows, (r) => r.id);
    expect(calls).toBe(1);
    expect(staleRes).toEqual({ errors: null, changedKeys: [], stale: true });
    expect(staleModel.hasPendingRow(1)).toBe(false);
    expect(staleModel.hasRowErrors(2)).toBe(false);
    // 确认已附着 catch 防止未处理的 rejection
    rejectStale(new Error("late stale error"));
    await Promise.resolve();

    // B1: validateSingleRowFast 同步推进代际时不写入新代际 pending 表也不清掉新代际数据
    let rejectFastStale!: (reason?: unknown) => void;
    const fastStaleModel = new ValidationModel<SampleRow>(() => {
      fastStaleModel.clear();
      return new Promise((_res, rej) => {
        rejectFastStale = rej;
      });
    });
    expect(fastStaleModel.validateSingleRowFast(rows[0]!, 0, 1)).toBe(false);
    expect(fastStaleModel.hasPendingRow(1)).toBe(false);
    rejectFastStale(new Error("late fast stale error"));
    await Promise.resolve();
  });
});

import { describe, expect, it } from "vitest";
import {
  DEFAULT_LOCALE,
  EN_US_LOCALE,
  mergeLocale,
  ZH_CN_LOCALE,
  type GridInstance,
  type GridLocale,
} from "../src/core";
import { UTableApi } from "../src/vue";
import { getTableApiInternal } from "../src/vue/tableApi";

interface SampleRow {
  id: number;
  name: string;
}

describe("Locale presets & Batch 1 Vue UTableApi enhancements", () => {
  it("merges partial locale overrides cleanly while preserving built-in presets", () => {
    expect(DEFAULT_LOCALE).toBe(ZH_CN_LOCALE);
    expect(EN_US_LOCALE.emptyText).toBe("No data");
    expect(ZH_CN_LOCALE.emptyText).toBe("暂无数据");

    const custom = mergeLocale({ emptyText: "空空如也", replaceAll: "全部替换" });
    expect(custom.emptyText).toBe("空空如也");
    expect(custom.replaceAll).toBe("全部替换");
    expect(custom.loadingText).toBe("加载中...");
  });

  it("only forwards sorts/filters on api.reload() when remoteSort/remoteFilter is enabled and delegates dynamic style/locale methods", async () => {
    const receivedCalls: Array<Record<string, unknown>> = [];
    const calls: string[] = [];
    let currentLocale: GridLocale = mergeLocale();

    const [api] = [
      new UTableApi<SampleRow>({
        rowKey: "id",
        searchInfo: { tenantId: "t-1" },
        api: async (params) => {
          receivedCalls.push(params);
          return [{ id: 1, name: "Alice" }];
        },
      }),
    ];

    const stubGrid = {
      getSorts: () => [{ colId: "name", order: "asc" as const }],
      getFilters: () => ({ name: { type: "text" as const, text: "Ali" } }),
      getSelectionState: () => ({
        selectAllMode: false,
        selectedKeys: [],
        excludedKeys: [],
        selectedCount: 0,
        headerState: "none" as const,
      }),
      getSelectedRows: () => [],
      getRadioRowKey: () => null,
      getRadioRow: () => null,
      setData: () => calls.push("setData"),
      setHeight: (h: number | "auto" | undefined) => calls.push(`setHeight:${String(h)}`),
      setStripe: (v: boolean) => calls.push(`setStripe:${String(v)}`),
      setBorder: (b: string) => calls.push(`setBorder:${b}`),
      setHighlightCrosshair: (v: boolean) => calls.push(`setCrosshair:${String(v)}`),
      setScrollbarXPosition: (p: string) => calls.push(`setScrollbarX:${p}`),
      setGrouping: () => calls.push("setGrouping"),
      setLocale: (loc: Partial<GridLocale>) => {
        currentLocale = mergeLocale({ ...currentLocale, ...loc });
        calls.push(`setLocale:${currentLocale.emptyText}`);
      },
    } as unknown as GridInstance<SampleRow>;

    getTableApiInternal(api).mount(stubGrid);
    await api.reload({ pageSize: 50 });

    expect(receivedCalls).toHaveLength(1);
    expect(receivedCalls[0]!.tenantId).toBe("t-1");
    expect(receivedCalls[0]!.pageSize).toBe(50);
    expect("sorts" in receivedCalls[0]!).toBe(false);
    expect("filters" in receivedCalls[0]!).toBe(false);

    api.setProps({ remoteSort: true, remoteFilter: true });
    await api.reload({ pageSize: 50 });

    expect(receivedCalls).toHaveLength(2);
    expect(receivedCalls[1]!.sorts).toEqual([{ colId: "name", order: "asc" }]);
    expect(receivedCalls[1]!.filters).toEqual({ name: { type: "text", text: "Ali" } });

    api.setProps({
      height: 520,
      stripe: false,
      border: "inner",
      highlightCrosshair: true,
      scrollbarXPosition: "top",
      locale: EN_US_LOCALE,
    });

    expect(calls).toContain("setHeight:520");
    expect(calls).toContain("setStripe:false");
    expect(calls).toContain("setBorder:inner");
    expect(calls).toContain("setCrosshair:true");
    expect(calls).toContain("setScrollbarX:top");
    expect(calls).toContain("setLocale:No data");
    expect(api.getSorts()).toEqual([{ colId: "name", order: "asc" }]);
  });
});

// @vitest-environment happy-dom
import { afterEach, describe, expect, it } from "vitest";
import { createApp, h, nextTick, ref, type App } from "vue";
import { EN_US_LOCALE, type ColumnFilterMap, type SortItem } from "../src/core";
import { useTable, type VueColumnDef } from "../src/vue";

interface EmployeeRow {
  id: number;
  name: string;
  role: string;
}

const mountedApps: Array<{ app: App<Element>; host: HTMLElement }> = [];

function mountVue(appFactory: () => App<Element>): { app: App<Element>; host: HTMLElement } {
  const host = document.createElement("div");
  document.body.appendChild(host);
  const app = appFactory();
  app.mount(host);
  const entry = { app, host };
  mountedApps.push(entry);
  return entry;
}

afterEach(() => {
  while (mountedApps.length > 0) {
    const { app, host } = mountedApps.pop()!;
    app.unmount();
    host.remove();
  }
  document.body.innerHTML = "";
});

describe("Vue 3 mounted component & Teleport integration (happy-dom)", () => {
  it("renders Teleport column slots, header slots, #empty slot, and #expand slot", async () => {
    const columns: VueColumnDef<EmployeeRow>[] = [
      { id: "expand", type: "expand", title: "展开", width: 48 },
      {
        id: "name",
        field: "name",
        title: "姓名",
        width: 140,
        slots: {
          header: () => h("span", { class: "vue-hdr-custom" }, "自定义表头"),
          default: ({ row }) => h("span", { class: "vue-cell-custom" }, `员工:${row.name}`),
        },
      },
      { id: "role", field: "role", title: "角色", width: 120 },
    ];

    const dataRef = ref<EmployeeRow[]>([
      { id: 1, name: "张伟", role: "架构师" },
      { id: 2, name: "李娜", role: "设计师" },
    ]);

    const [Table, tableApi] = useTable<EmployeeRow>({
      rowKey: "id",
      rowHeight: 44,
      columns,
      data: dataRef,
    });

    const { app, host } = mountVue(() =>
      createApp({
        render: () =>
          h(Table, null, {
            empty: ({ filtered }: { filtered: boolean }) =>
              h("div", { class: "vue-empty-custom" }, filtered ? "筛选无果" : "Vue暂无数据"),
            expand: ({ row }: { row: EmployeeRow }) =>
              h("div", { class: "vue-expand-custom" }, `详情:${row.role}`),
          }),
      }),
    );

    await nextTick();
    await nextTick();

    expect(host.querySelector(".vue-hdr-custom")?.textContent).toBe("自定义表头");
    const renderedCells = host.querySelectorAll(".vue-cell-custom");
    expect(renderedCells).toHaveLength(2);
    expect(renderedCells[0]?.textContent).toBe("员工:张伟");

    // Expand row 1 via tableApi -> #expand Teleport renders
    tableApi.toggleRowExpand(1, true);
    await nextTick();
    expect(host.querySelector(".vue-expand-custom")?.textContent).toBe("详情:架构师");

    // Replacing unidirectional dataRef updates visible DOM rows without v-model overhead
    dataRef.value = [{ id: 10, name: "陈思雨", role: "负责人" }];
    await nextTick();
    await nextTick();
    const visibleCustomCells = [...host.querySelectorAll<HTMLElement>(".ut-body .ut-row")]
      .filter((r) => r.style.display !== "none")
      .flatMap((r) => [...r.querySelectorAll<HTMLElement>(".vue-cell-custom")]);
    expect(visibleCustomCells).toHaveLength(1);
    expect(visibleCustomCells[0]?.textContent).toBe("员工:陈思雨");

    // Empty data triggers #empty slot
    dataRef.value = [];
    await nextTick();
    await nextTick();
    const emptySlot = host.querySelector(".vue-empty-custom");
    expect(emptySlot?.textContent).toBe("Vue暂无数据");

    // Unmount cleans DOM completely
    app.unmount();
    mountedApps.pop();
    expect(host.querySelector(".ut-root")).toBeNull();
  });

  it("forwards active sorts/filters on tableApi.reload and syncs dynamic appearance + validation", async () => {
    const capturedParams: Array<{ sorts?: SortItem[]; filters?: ColumnFilterMap }> = [];
    const [Table, tableApi] = useTable<EmployeeRow>({
      rowKey: "id",
      rowHeight: 42,
      columns: [
        { id: "name", field: "name", title: "姓名", width: 140, sortable: true, filter: true },
        { id: "role", field: "role", title: "角色", width: 120 },
      ],
      data: [{ id: 1, name: "", role: "IC" }],
      rowSchema: (row) => (row.name.trim() ? null : { name: "姓名不可为空" }),
      api: async (params) => {
        capturedParams.push({ sorts: params.sorts, filters: params.filters });
        return [{ id: 2, name: "王浩然", role: "TL" }];
      },
      immediate: false,
    });

    const { host } = mountVue(() => createApp({ render: () => h(Table) }));
    await nextTick();

    // Active sort + filter forwarded cleanly to api()
    const sortBtn = host.querySelector<HTMLElement>(".ut-header-cell[data-col-id='name'] [data-ut-sort]");
    sortBtn?.click();
    tableApi.setFilter("name", { type: "text", text: "王" });

    await tableApi.reload();
    await nextTick();
    expect(capturedParams).toHaveLength(1);
    expect(capturedParams[0]?.sorts).toEqual([{ colId: "name", order: "asc" }]);
    expect(capturedParams[0]?.filters?.name?.text).toBe("王");
    expect(tableApi.loading.value).toBe(false);
    expect(host.querySelectorAll(".ut-body .ut-row")).toHaveLength(1);

    // Clear filter so newly inserted row (name: "") is rendered and odd-row stripe applies
    tableApi.clearFilters();
    tableApi.insert({ id: 3, name: "", role: "Intern" });
    tableApi.setTheme("dark");
    tableApi.setLocale(EN_US_LOCALE);
    tableApi.setStripe(true);
    tableApi.setBorder("outer");

    const rootEl = host.querySelector<HTMLElement>(".ut-root")!;
    expect(rootEl.dataset.theme).toBe("dark");
    expect(
      host.querySelector(".ut-body .ut-row[data-row-index='1']")?.classList.contains("ut-row--stripe"),
    ).toBe(true);
    expect(rootEl.classList.contains("ut-border-outer")).toBe(true);

    const err = await tableApi.validate();
    expect(err?.get(3)?.name).toBe("姓名不可为空");

    // Built-in loading overlay & style customization (density + themeTokens) via tableApi
    tableApi.setLoading(true);
    await nextTick();
    expect(rootEl.querySelector<HTMLElement>(".ut-loading-overlay")?.hidden).toBe(false);
    tableApi.setLoading(false);
    await nextTick();
    expect(rootEl.querySelector<HTMLElement>(".ut-loading-overlay")?.hidden).toBe(true);

    tableApi.setDensity("compact");
    tableApi.setThemeTokens({ primaryColor: "#0d9488", radius: 12 });
    expect(rootEl.classList.contains("ut-density-compact")).toBe(true);
    expect(rootEl.style.getPropertyValue("--ut-primary-color")).toBe("#0d9488");
    expect(rootEl.style.getPropertyValue("--ut-radius")).toBe("12px");
  });
});

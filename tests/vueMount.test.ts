// @vitest-environment happy-dom
import { afterEach, describe, expect, it, vi } from "vitest";
import {
  createApp,
  defineComponent,
  effectScope,
  h,
  nextTick,
  onMounted,
  reactive,
  ref,
  toRaw,
  watch,
  type App,
} from "vue";
import { EN_US_LOCALE, type GridBorderMode } from "../src/core";
import {
  UTable,
  UTableApi,
  extractFetchedRows,
  extractFetchedTotal,
  useTable,
  type UTableFetchEndPayload,
  type UTableFetchParams,
  type VueColumnDef,
} from "../src/vue";

interface EmployeeRow {
  id: number;
  name: string;
  role: string;
}

const mountedApps: Array<{ app: App<Element>; host: HTMLElement }> = [];

const flushMicrotasks = async (): Promise<void> => {
  await Promise.resolve();
  await nextTick();
};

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
      { type: "expand", title: "展开", width: 48 },
      {
        field: "name",
        title: "姓名",
        width: 140,
        slots: {
          header: () => h("span", { class: "vue-hdr-custom" }, "自定义表头"),
          default: ({ row }) => h("span", { class: "vue-cell-custom" }, `员工:${row.name}`),
        },
      },
      { field: "role", title: "角色", width: 120 },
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

  it("only forwards sorts/filters on tableApi.reload when remoteSort/remoteFilter is enabled and non-empty", async () => {
    // 1. 默认未开启 remoteSort/remoteFilter：即使本地排序与筛选后 reload() 也不向 api 注入 sorts/filters
    const defaultCaptured: UTableFetchParams[] = [];
    const [DefaultTable, defaultApi] = useTable<EmployeeRow>({
      rowKey: "id",
      rowHeight: 42,
      columns: [
        { field: "name", title: "姓名", width: 140, sortable: true, filter: true },
        { field: "role", title: "角色", width: 120 },
      ],
      data: [{ id: 1, name: "张三", role: "IC" }],
      api: async (params) => {
        defaultCaptured.push({ ...params });
        return [{ id: 2, name: "王浩然", role: "TL" }];
      },
      immediate: false,
    });
    const { host: defaultHost } = mountVue(() => createApp({ render: () => h(DefaultTable) }));
    await nextTick();

    defaultHost
      .querySelector<HTMLElement>(".ut-header-cell[data-col-id='name'] [data-ut-sort]")
      ?.click();
    defaultApi.setFilter("name", { type: "text", text: "王" });
    await defaultApi.reload();
    expect(defaultCaptured).toHaveLength(1);
    expect("sorts" in defaultCaptured[0]!).toBe(false);
    expect("filters" in defaultCaptured[0]!).toBe(false);

    // 2. 开启 remoteSort + remoteFilter：空态不传空数组/空对象，有值时才携带，清空后不再携带
    const capturedParams: UTableFetchParams[] = [];
    const [Table, tableApi] = useTable<EmployeeRow>({
      rowKey: "id",
      rowHeight: 42,
      remoteSort: true,
      remoteFilter: true,
      columns: [
        { field: "name", title: "姓名", width: 140, sortable: true, filter: true },
        { field: "role", title: "角色", width: 120 },
      ],
      data: [{ id: 1, name: "", role: "IC" }],
      rowSchema: (row) => (row.name.trim() ? null : { name: "姓名不可为空" }),
      api: async (params) => {
        capturedParams.push({ ...params });
        return [{ id: 2, name: "王浩然", role: "TL" }];
      },
      immediate: false,
    });

    const { host } = mountVue(() => createApp({ render: () => h(Table) }));
    await nextTick();

    // 初次无排序/无筛选调用 reload()：不传空的 sorts / filters
    await tableApi.reload();
    expect(capturedParams).toHaveLength(1);
    expect("sorts" in capturedParams[0]!).toBe(false);
    expect("filters" in capturedParams[0]!).toBe(false);

    // 触发排序图标自动 reload()（第 2 次请求）：仅携带 sorts
    const sortBtn = host.querySelector<HTMLElement>(".ut-header-cell[data-col-id='name'] [data-ut-sort]");
    sortBtn?.click();
    await flushMicrotasks();
    expect(capturedParams).toHaveLength(2);
    expect(capturedParams[1]!.sorts).toEqual([{ colId: "name", order: "asc" }]);
    expect("filters" in capturedParams[1]!).toBe(false);

    // 触发筛选自动 reload()（第 3 次请求）：同时携带 sorts 与 filters
    tableApi.setFilter("name", { type: "text", text: "王" });
    await flushMicrotasks();
    expect(capturedParams).toHaveLength(3);
    expect(capturedParams[2]!.sorts).toEqual([{ colId: "name", order: "asc" }]);
    expect(capturedParams[2]!.filters?.name?.text).toBe("王");

    // 手动 reload()（第 4 次请求）：同样携带当前 sorts 与 filters
    await tableApi.reload();
    await nextTick();
    expect(capturedParams).toHaveLength(4);
    expect(capturedParams[3]!.sorts).toEqual([{ colId: "name", order: "asc" }]);
    expect(capturedParams[3]!.filters?.name?.text).toBe("王");
    expect(tableApi.loading.value).toBe(false);
    expect(host.querySelectorAll(".ut-body .ut-row")).toHaveLength(1);

    // 清空筛选自动 reload()（第 5 次请求）：不再携带 filters，保留 sorts
    tableApi.clearFilters();
    await flushMicrotasks();
    expect(capturedParams).toHaveLength(5);
    expect("filters" in capturedParams[4]!).toBe(false);
    expect(capturedParams[4]!.sorts).toEqual([{ colId: "name", order: "asc" }]);

    // 连续点击两次排序图标（desc -> 清空），共触发第 6、7 次请求；清空后不再携带 sorts
    sortBtn?.click();
    sortBtn?.click();
    await flushMicrotasks();
    expect(capturedParams).toHaveLength(7);
    expect(capturedParams[5]!.sorts).toEqual([{ colId: "name", order: "desc" }]);
    expect("sorts" in capturedParams[6]!).toBe(false);
    expect("filters" in capturedParams[6]!).toBe(false);

    tableApi.insert({ id: 3, name: "", role: "Intern" });
    tableApi.setProps({
      theme: "dark",
      locale: EN_US_LOCALE,
      stripe: true,
      border: "outer",
    });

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
    expect(host.querySelector(".ut-vue-loading")).toBeNull();
    tableApi.setLoading(false);
    await nextTick();
    expect(rootEl.querySelector<HTMLElement>(".ut-loading-overlay")?.hidden).toBe(true);

    tableApi.setProps({
      density: "compact",
      themeTokens: { primaryColor: "#0d9488", radius: 12 },
    });
    expect(rootEl.classList.contains("ut-density-compact")).toBe(true);
    expect(rootEl.style.getPropertyValue("--ut-primary-color")).toBe("#0d9488");
    expect(rootEl.style.getPropertyValue("--ut-radius")).toBe("12px");
  });

  it("handles single remote flag, prop precedence over setProps, undefined fallback, and reload param override", async () => {
    // 1. 单开 remoteSort：仅排序自动触发 reload 且携带 sorts，筛选不自动触发也不携带 filters
    const sortOnlyCalls: UTableFetchParams[] = [];
    const [SortOnlyTable, sortOnlyApi] = useTable<EmployeeRow>({
      rowKey: "id",
      rowHeight: 42,
      remoteSort: true,
      columns: [{ field: "name", title: "姓名", width: 140, sortable: true, filter: true }],
      data: [
        { id: 1, name: "乙", role: "IC" },
        { id: 2, name: "甲", role: "IC" },
      ],
      api: async (params) => {
        sortOnlyCalls.push({ ...params });
        return [
          { id: 1, name: "乙", role: "IC" },
          { id: 2, name: "甲", role: "IC" },
        ];
      },
      immediate: false,
    });
    const { host: sortOnlyHost } = mountVue(() => createApp({ render: () => h(SortOnlyTable) }));
    await nextTick();

    sortOnlyHost
      .querySelector<HTMLElement>(".ut-header-cell[data-col-id='name'] [data-ut-sort]")
      ?.click();
    await flushMicrotasks();
    expect(sortOnlyCalls).toHaveLength(1);
    expect(sortOnlyCalls[0]!.sorts).toEqual([{ colId: "name", order: "asc" }]);
    expect("filters" in sortOnlyCalls[0]!).toBe(false);
    expect(sortOnlyApi.getDisplayData().map((r) => r.name)).toEqual(["乙", "甲"]);

    sortOnlyApi.setFilter("name", { type: "text", text: "乙" });
    await flushMicrotasks();
    // 筛选未开启 remoteFilter：不自动触发请求，显式 reload 也不携带 filters
    expect(sortOnlyCalls).toHaveLength(1);
    await sortOnlyApi.reload();
    expect(sortOnlyCalls).toHaveLength(2);
    expect("filters" in sortOnlyCalls[1]!).toBe(false);
    expect(sortOnlyCalls[1]!.sorts).toEqual([{ colId: "name", order: "asc" }]);

    // reload(params) 可显式覆盖 sorts，searchInfo 也可覆盖自动注入的 remoteParams
    await sortOnlyApi.reload({ sorts: [] });
    expect(sortOnlyCalls).toHaveLength(3);
    expect(sortOnlyCalls[2]!.sorts).toEqual([]);
    sortOnlyApi.setProps({ searchInfo: { sorts: [{ colId: "role", order: "desc" }] } });
    await sortOnlyApi.reload();
    expect(sortOnlyCalls).toHaveLength(4);
    expect(sortOnlyCalls[3]!.sorts).toEqual([{ colId: "role", order: "desc" }]);
    sortOnlyApi.setProps({ searchInfo: undefined });

    // 无模板 prop 时可通过 setProps 显式传 false / undefined 动态关闭远程排序
    sortOnlyApi.setProps({ remoteSort: false });
    await nextTick();
    expect(sortOnlyApi.getDisplayData().map((r) => r.name)).toEqual(["乙"]);
    sortOnlyApi.clearFilters();
    expect(sortOnlyApi.getDisplayData().map((r) => r.name)).toEqual(["甲", "乙"]);
    await sortOnlyApi.reload();
    expect(sortOnlyCalls).toHaveLength(5);
    expect("sorts" in sortOnlyCalls[4]!).toBe(false);

    sortOnlyApi.setProps({ remoteSort: true });
    await nextTick();
    expect(sortOnlyApi.getDisplayData().map((r) => r.name)).toEqual(["乙", "甲"]);
    sortOnlyApi.setProps({ remoteSort: undefined });
    await nextTick();
    expect(sortOnlyApi.getDisplayData().map((r) => r.name)).toEqual(["甲", "乙"]);
    await sortOnlyApi.reload();
    expect(sortOnlyCalls).toHaveLength(6);
    expect("sorts" in sortOnlyCalls[5]!).toBe(false);

    // 2. 单开 remoteFilter：仅筛选自动触发 reload 且不执行本地过滤；排序保持本地且不携带 sorts
    const filterOnlyCalls: UTableFetchParams[] = [];
    const [FilterOnlyTable, filterOnlyApi] = useTable<EmployeeRow>({
      rowKey: "id",
      rowHeight: 42,
      remoteFilter: true,
      columns: [{ field: "name", title: "姓名", width: 140, sortable: true, filter: true }],
      data: [
        { id: 1, name: "张三", role: "IC" },
        { id: 2, name: "李四", role: "IC" },
      ],
      api: async (params) => {
        filterOnlyCalls.push({ ...params });
        // 故意返回 2 行乱序且均不匹配筛选词 "不存在" 的数据，同时验证未做本地过滤与后续仍做本地排序
        return [
          { id: 1, name: "B", role: "IC" },
          { id: 2, name: "A", role: "IC" },
        ];
      },
      immediate: false,
    });
    const { host: filterOnlyHost } = mountVue(() => createApp({ render: () => h(FilterOnlyTable) }));
    await nextTick();

    filterOnlyApi.setFilter("name", { type: "text", text: "不存在" });
    await flushMicrotasks();
    expect(filterOnlyCalls).toHaveLength(1);
    expect(filterOnlyCalls[0]!.filters?.name?.text).toBe("不存在");
    expect("sorts" in filterOnlyCalls[0]!).toBe(false);
    expect(filterOnlyApi.getDisplayData().map((r) => r.name)).toEqual(["B", "A"]);

    filterOnlyHost
      .querySelector<HTMLElement>(".ut-header-cell[data-col-id='name'] [data-ut-sort]")
      ?.click();
    await flushMicrotasks();
    // 排序未开启 remoteSort：不自动触发请求，仍执行本地排序，显式 reload 也不携带 sorts
    expect(filterOnlyCalls).toHaveLength(1);
    expect(filterOnlyApi.getDisplayData().map((r) => r.name)).toEqual(["A", "B"]);
    await filterOnlyApi.reload();
    expect(filterOnlyCalls).toHaveLength(2);
    expect("sorts" in filterOnlyCalls[1]!).toBe(false);
    expect(filterOnlyCalls[1]!.filters?.name?.text).toBe("不存在");

    // reload(params) 可显式覆盖 filters
    await filterOnlyApi.reload({ filters: {} });
    expect(filterOnlyCalls).toHaveLength(3);
    expect(filterOnlyCalls[2]!.filters).toEqual({});

    // 3. 模板 prop 与 setProps 统一遵循「最后写入生效」，且 prop 切回 undefined 时同步回退（覆盖 remoteSort 与 remoteFilter）
    const propCalls: UTableFetchParams[] = [];
    const propRemoteSort = ref<boolean | undefined>(false);
    const propRemoteFilter = ref<boolean | undefined>(false);
    const propApi = new UTableApi<Record<string, unknown>>();
    const initialRows: Record<string, unknown>[] = [
      { id: 1, name: "B", role: "IC" },
      { id: 2, name: "A", role: "IC" },
    ];
    const { host: propHost } = mountVue(() =>
      createApp({
        render: () =>
          h(UTable, {
            tableApi: propApi,
            rowKey: "id",
            rowHeight: 42,
            remoteSort: propRemoteSort.value,
            remoteFilter: propRemoteFilter.value,
            columns: [{ field: "name", title: "姓名", width: 140, sortable: true, filter: true }],
            data: initialRows,
            api: async (params: UTableFetchParams) => {
              propCalls.push({ ...params });
              return initialRows;
            },
            immediate: false,
          }),
      }),
    );
    await nextTick();

    // 模板显式传 :remote-sort="false" / :remote-filter="false" 后调用 setProps({ remoteSort: true, remoteFilter: true })：最后写入立刻生效
    propApi.setProps({ remoteSort: true, remoteFilter: true });
    await nextTick();
    const propSortBtn = propHost.querySelector<HTMLElement>(
      ".ut-header-cell[data-col-id='name'] [data-ut-sort]",
    )!;
    propSortBtn.click();
    await flushMicrotasks();
    expect(propCalls).toHaveLength(1);
    expect(propApi.getDisplayData().map((r) => r.name)).toEqual(["B", "A"]);

    // 模板 prop 再次变化覆盖 setProps；切回 undefined 时同步恢复本地过滤
    propRemoteFilter.value = true;
    await nextTick();
    propApi.setFilter("name", { type: "text", text: "A" });
    await flushMicrotasks();
    expect(propCalls).toHaveLength(2);
    expect(propCalls[1]!.filters?.name?.text).toBe("A");
    expect(propApi.getDisplayData().map((r) => r.name)).toEqual(["B", "A"]);

    propRemoteFilter.value = undefined;
    await nextTick();
    expect(propApi.getDisplayData().map((r) => r.name)).toEqual(["A"]);
    propApi.clearFilters();
    await flushMicrotasks();
    expect(propCalls).toHaveLength(2);

    // remoteSort 同样遵循最后写入生效：setProps({ remoteSort: false }) 立刻切回本地排序且 reload 不再携带 sorts
    propApi.setProps({ remoteSort: false });
    await nextTick();
    expect(propApi.getDisplayData().map((r) => r.name)).toEqual(["A", "B"]);
    await propApi.reload();
    expect(propCalls).toHaveLength(3);
    expect("sorts" in propCalls[2]!).toBe(false);

    // 模板 prop remoteSort 切为 true -> 覆盖 setProps 切为远程模式（不主动发请求，停止本地重排）；显式 reload 携带 sorts
    propRemoteSort.value = true;
    await nextTick();
    expect(propCalls).toHaveLength(3);
    expect(propApi.getDisplayData().map((r) => r.name)).toEqual(["B", "A"]);
    await propApi.reload();
    expect(propCalls).toHaveLength(4);
    expect(propCalls[3]!.sorts).toEqual([{ colId: "name", order: "asc" }]);
    expect(propApi.getDisplayData().map((r) => r.name)).toEqual(["B", "A"]);

    // remoteSort 切回 undefined -> 同步回退关闭（立即恢复本地排序；reload 不再携带 sorts；再次点击排序不发请求）
    propRemoteSort.value = undefined;
    await nextTick();
    expect(propApi.getDisplayData().map((r) => r.name)).toEqual(["A", "B"]);
    await propApi.reload();
    expect(propCalls).toHaveLength(5);
    expect("sorts" in propCalls[4]!).toBe(false);
    expect(propApi.getDisplayData().map((r) => r.name)).toEqual(["A", "B"]);
    propSortBtn.click();
    await flushMicrotasks();
    expect(propCalls).toHaveLength(5);
    expect(propApi.getDisplayData().map((r) => r.name)).toEqual(["B", "A"]);

    // 4. 客户端分页下动态切换 remoteFilter：tableApi.pagination 响应式状态同步更新 total / pageCount / currentPage
    const clientPgRemoteFilter = ref<boolean | undefined>(true);
    const clientPgApi = new UTableApi<Record<string, unknown>>();
    mountVue(() =>
      createApp({
        render: () =>
          h(UTable, {
            tableApi: clientPgApi,
            rowKey: "id",
            rowHeight: 42,
            remoteFilter: clientPgRemoteFilter.value,
            pagination: { mode: "client", pageSize: 1 },
            columns: [{ field: "name", title: "姓名", width: 140, filter: true }],
            data: [
              { id: 1, name: "A", role: "IC" },
              { id: 2, name: "B", role: "IC" },
              { id: 3, name: "C", role: "IC" },
            ],
          }),
      }),
    );
    await nextTick();

    clientPgApi.setPagination({ currentPage: 3 });
    clientPgApi.setFilter("name", { type: "text", text: "A" });
    await nextTick();
    expect(clientPgApi.pagination.value).toMatchObject({ total: 3, pageCount: 3, currentPage: 1 });

    // 关闭远程筛选 -> 立即应用本地过滤，响应式分页同步为 total=1, pageCount=1, currentPage=1
    clientPgApi.setPagination({ currentPage: 3 });
    clientPgRemoteFilter.value = false;
    await nextTick();
    expect(clientPgApi.pagination.value).toMatchObject({ total: 1, pageCount: 1, currentPage: 1 });

    // 重新开启远程筛选 -> 恢复全量 3 行，响应式分页同步为 total=3, pageCount=3
    clientPgRemoteFilter.value = true;
    await nextTick();
    expect(clientPgApi.pagination.value).toMatchObject({ total: 3, pageCount: 3, currentPage: 1 });
  });

  it("mounts Vue column slots.tooltip and table-level #tooltip via isolated Teleport layer without re-rendering body cell portals", async () => {
    let bodyCellSlotCalls = 0;
    const columns: VueColumnDef<EmployeeRow>[] = [
      {
        field: "name",
        title: "姓名",
        width: 100,
        slots: {
          default: ({ row }) => {
            bodyCellSlotCalls++;
            return h("span", { class: "vue-slot-val" }, row.name);
          },
          tooltip: ({ row }) => h("div", { class: "vue-col-tooltip" }, `列自定义:${row?.name}`),
        },
      },
      { field: "role", title: "角色", width: 100 },
    ];

    const [Table] = useTable<EmployeeRow>({
      rowKey: "id",
      rowHeight: 40,
      popupZIndex: 42000,
      tooltip: { showDelay: 0, enterable: true },
      columns,
      data: [{ id: 1, name: "长姓名测试文案", role: "超长角色描述测试" }],
    });

    const { host } = mountVue(() =>
      createApp({
        render: () =>
          h(Table, null, {
            tooltip: ({ defaultText }: { defaultText: string }) =>
              h("div", { class: "vue-global-tooltip" }, `全局插槽:${defaultText}`),
          }),
      }),
    );

    await nextTick();
    await nextTick();
    const initialBodyRenderCount = bodyCellSlotCalls;
    expect(initialBodyRenderCount).toBe(1);

    // 1. Column-level slots.tooltip overrides table-level #tooltip WITHOUT triggering body slot re-renders
    const nameCell = host.querySelector<HTMLElement>(
      ".ut-row[data-row-index='0'] .ut-cell[data-col-id='name']",
    )!;
    Object.defineProperty(nameCell, "clientWidth", { value: 50, configurable: true });
    Object.defineProperty(nameCell, "scrollWidth", { value: 180, configurable: true });
    nameCell.dispatchEvent(new PointerEvent("pointerover", { bubbles: true }));
    await nextTick();
    await nextTick();

    const tipEl = document.body.querySelector<HTMLElement>(".ut-cell-tooltip")!;
    expect(tipEl.hidden).toBe(false);
    expect(tipEl.style.zIndex).toBe("42075");
    expect(tipEl.querySelector(".vue-col-tooltip")?.textContent).toBe("列自定义:长姓名测试文案");
    expect(bodyCellSlotCalls).toBe(initialBodyRenderCount);

    // 2. Switching to normal column activates table-level #tooltip fallback (still 0 body slot re-renders)
    const roleCell = host.querySelector<HTMLElement>(
      ".ut-row[data-row-index='0'] .ut-cell[data-col-id='role']",
    )!;
    Object.defineProperty(roleCell, "clientWidth", { value: 50, configurable: true });
    Object.defineProperty(roleCell, "scrollWidth", { value: 180, configurable: true });
    roleCell.dispatchEvent(new PointerEvent("pointerover", { bubbles: true }));
    await nextTick();
    await nextTick();
    expect(tipEl.querySelector(".vue-global-tooltip")?.textContent).toBe("全局插槽:超长角色描述测试");
    expect(bodyCellSlotCalls).toBe(initialBodyRenderCount);
  });

  it("supports built-in type: seq with default rendering and custom Vue slot receiving seqStartIndex value", async () => {
    const columns: VueColumnDef<EmployeeRow>[] = [
      { type: "seq", title: "" },
      {
        type: "seq",
        title: "序号",
        seqStartIndex: 11,
        width: 72,
        slots: {
          default: ({ value }) => h("span", { class: "vue-seq-badge" }, `NO.${String(value ?? "")}`),
        },
      },
      { field: "name", title: "姓名", width: 120 },
    ];

    const [Table] = useTable<EmployeeRow>({
      rowKey: "id",
      rowHeight: 40,
      columns,
      data: [
        { id: 1, name: "张伟", role: "架构师" },
        { id: 2, name: "李娜", role: "前端" },
      ],
    });

    const { host } = mountVue(() => createApp({ render: () => h(Table) }));
    await nextTick();
    await nextTick();

    const seqHeader = host.querySelector<HTMLElement>(".ut-header-cell[data-col-id='seq']")!;
    expect(seqHeader.textContent?.trim()).toBe("#");

    const row0Default = host.querySelector<HTMLElement>(
      ".ut-body .ut-row[data-row-index='0'] .ut-cell[data-col-id='seq']",
    )!;
    const row1Default = host.querySelector<HTMLElement>(
      ".ut-body .ut-row[data-row-index='1'] .ut-cell[data-col-id='seq']",
    )!;
    const row0Custom = host.querySelector<HTMLElement>(
      ".ut-body .ut-row[data-row-index='0'] .ut-cell[data-col-id='seq_2'] .vue-seq-badge",
    )!;
    const row1Custom = host.querySelector<HTMLElement>(
      ".ut-body .ut-row[data-row-index='1'] .ut-cell[data-col-id='seq_2'] .vue-seq-badge",
    )!;

    expect(row0Default.textContent?.trim()).toBe("1");
    expect(row1Default.textContent?.trim()).toBe("2");
    expect(row0Custom.textContent?.trim()).toBe("NO.11");
    expect(row1Custom.textContent?.trim()).toBe("NO.12");
  });

  it("supports height: 'auto' expansion and reactive showHeader / setProps({ showHeader }) in Vue useTable", async () => {
    const columns: VueColumnDef<EmployeeRow>[] = [
      { type: "seq", title: "#", width: 50 },
      { field: "name", title: "姓名", width: 120 },
      { field: "role", title: "角色", width: 120 },
    ];

    const [Table, tableApi] = useTable<EmployeeRow>({
      rowKey: "id",
      rowHeight: 42,
      height: "auto",
      showHeader: false,
      columns,
      data: [
        { id: 1, name: "张伟", role: "架构师" },
        { id: 2, name: "李娜", role: "前端" },
        { id: 3, name: "王五", role: "全栈" },
      ],
    });

    const { host } = mountVue(() => createApp({ render: () => h(Table) }));
    await nextTick();
    await nextTick();

    const rootEl = host.querySelector<HTMLElement>(".ut-root")!;
    const headerEl = host.querySelector<HTMLElement>(".ut-header")!;
    const bodyEl = host.querySelector<HTMLElement>(".ut-body")!;
    expect(rootEl.classList.contains("ut-auto-height")).toBe(true);
    expect(headerEl.style.display).toBe("none");
    expect(bodyEl.style.height).toBe("126px");

    tableApi.setProps({ showHeader: true });
    await nextTick();
    expect(headerEl.style.display).toBe("");
    expect(rootEl.classList.contains("ut-no-header")).toBe(false);
  });

  it("reconciles selection quietly on reload/setData without emitting checkbox-change", async () => {
    const payloads: Array<{ checked?: boolean; rowKey?: unknown; name?: string; isAll?: boolean }> = [];
    let page = 1;
    const columns: VueColumnDef<EmployeeRow>[] = [
      { type: "checkbox", title: "", width: 44 },
      { field: "name", title: "姓名", width: 120 },
      { field: "role", title: "角色", width: 120 },
    ];

    const [Table, tableApi] = useTable<EmployeeRow>({
      rowKey: "id",
      rowHeight: 40,
      height: 220,
      columns,
      immediate: false,
      data: [
        { id: 1, name: "张伟", role: "架构师" },
        { id: 2, name: "李娜", role: "前端" },
      ],
      api: async () => {
        if (page === 1) {
          return [
            { id: 2, name: "李娜-更新后", role: "资深前端" },
            { id: 3, name: "王五", role: "全栈" },
          ];
        }
        return [{ id: 10, name: "新成员", role: "研发" }];
      },
    });

    mountVue(() =>
      createApp({
        render: () =>
          h(Table, {
            onCheckboxChange: (payload) => {
              payloads.push({
                checked: payload.checked,
                rowKey: payload.rowKey,
                name: payload.row?.name,
                isAll: payload.isAll,
              });
            },
          }),
      }),
    );
    await nextTick();
    await nextTick();

    // 单行勾选 id=1, 2 -> 触发 2 次 checkbox-change 并附带行级上下文
    tableApi.getGrid()?.toggleRowSelection(1, true);
    tableApi.getGrid()?.toggleRowSelection(2, true);
    expect(payloads).toEqual([
      { checked: true, rowKey: 1, name: "张伟", isAll: undefined },
      { checked: true, rowKey: 2, name: "李娜", isAll: undefined },
    ]);
    expect(tableApi.getSelectedRowKeys()).toEqual([1, 2]);

    // setData 返回 [2(更新字段), 3]：静默交集保留，不额外触发 checkbox-change，id=2 保留且 selectedRows 镜像更新为新数据，已消失的 id=1 自动踢除
    tableApi.setData([
      { id: 2, name: "李娜-更新后", role: "资深前端" },
      { id: 3, name: "王强", role: "后端" },
    ]);
    expect(payloads.length).toBe(2);
    expect(tableApi.getSelectedRowKeys()).toEqual([2]);
    expect(tableApi.selectedRows.value[0]?.name).toBe("李娜-更新后");
    expect(tableApi.getSelectedRows()[0]?.name).toBe("李娜-更新后");

    // 之前全选后执行 reload()（默认未开启 reserveSelection）：无论新旧主键是否重叠，均清空选中并稳定派发一次 checkbox-change
    tableApi.toggleAllSelection(true);
    expect(payloads.length).toBe(3);
    expect(payloads[2]).toEqual({ checked: true, rowKey: undefined, name: undefined, isAll: true });
    page = 2;
    await tableApi.reload();
    expect(payloads.length).toBe(4);
    expect(tableApi.getSelectedRowKeys()).toEqual([]);
    expect(tableApi.selectedRows.value).toEqual([]);

    // tableApi.setData 在无选中时同样静默同步且不额外抛 checkbox-change
    tableApi.setData([{ id: 10, name: "新成员-二改", role: "研发" }]);
    expect(payloads.length).toBe(4);
    expect(tableApi.getSelectedRowKeys()).toEqual([]);

    // 单选响应式镜像 radioRowKey / radioRow 与 clearRadio
    tableApi.setRadioRowKey(10);
    expect(tableApi.radioRowKey.value).toBe(10);
    expect(tableApi.radioRow.value?.name).toBe("新成员-二改");
    tableApi.clearRadio();
    expect(tableApi.radioRowKey.value).toBeNull();
    expect(tableApi.radioRow.value).toBeNull();
  });

  it("synchronizes batched appearance & layout prop updates through unified config watcher", async () => {
    const themeRef = ref<"light" | "dark">("light");
    const densityRef = ref<"default" | "compact" | "comfortable">("default");
    const stripeRef = ref(false);
    const borderRef = ref<"full" | "inner" | "outer" | "none">("full");
    const showHeaderRef = ref(true);
    const editIconRef = ref<boolean | string | undefined>(true);
    const alignRef = ref<"left" | "center" | "right">("left");
    const sortableRef = ref(false);
    const resizableRef = ref(true);

    const [Table, tableApi] = useTable<EmployeeRow>({
      columns: [
        { field: "name", title: "姓名", width: 120 },
        { field: "role", title: "角色", width: 140 },
      ],
      data: [{ id: 1, name: "张伟", role: "架构师" }],
      rowKey: "id",
    });

    const { host } = mountVue(() =>
      createApp({
        render: () =>
          h(Table, {
            theme: themeRef.value,
            density: densityRef.value,
            stripe: stripeRef.value,
            border: borderRef.value,
            showHeader: showHeaderRef.value,
            editIcon: editIconRef.value,
            align: alignRef.value,
            sortable: sortableRef.value,
            resizable: resizableRef.value,
          }),
      }),
    );
    await nextTick();
    await nextTick();

    const rootEl = host.querySelector<HTMLElement>(".ut-root")!;
    expect(rootEl.dataset.theme).toBe("light");
    const nameHeader = host.querySelector<HTMLElement>('.ut-header-cell[data-col-id="name"]')!;
    const editIconEl = nameHeader.querySelector<HTMLElement>(".ut-header-edit-icon");
    expect(editIconEl).not.toBeNull();
    expect(editIconEl?.style.display).toBe("");

    // 同一帧同时切换多个配置 prop，全部一次性生效
    themeRef.value = "dark";
    densityRef.value = "compact";
    stripeRef.value = true;
    borderRef.value = "inner";
    showHeaderRef.value = false;
    editIconRef.value = false;
    alignRef.value = "center";
    sortableRef.value = true;
    resizableRef.value = false;
    await nextTick();
    await nextTick();

    expect(rootEl.dataset.theme).toBe("dark");
    expect(rootEl.classList.contains("ut-density-compact")).toBe(true);
    expect(rootEl.classList.contains("ut-border-inner")).toBe(true);
    expect(rootEl.classList.contains("ut-no-header")).toBe(true);
    expect(host.querySelector<HTMLElement>(".ut-header")?.style.display).toBe("none");

    // 恢复表头后，先前批量更新的 editIcon / align / sortable / resizable 同步生效
    showHeaderRef.value = true;
    await nextTick();
    await nextTick();
    expect(editIconEl?.style.display).toBe("none");
    expect(nameHeader.classList.contains("is-align-center")).toBe(true);
    expect(nameHeader.querySelector<HTMLElement>("[data-ut-sort]")?.style.display).toBe("");
    expect(nameHeader.querySelector<HTMLElement>("[data-ut-resizer]")?.style.display).toBe("none");

    // 通过 tableApi.setProps 重新开启 editIcon 与 resizable
    tableApi.setProps({ editIcon: true, resizable: true });
    expect(editIconEl?.style.display).toBe("");
    expect(nameHeader.querySelector<HTMLElement>("[data-ut-resizer]")?.style.display).toBe("");
  });

  it("supports showCheckbox/showRadio/showSeq/showExpand/showDrag shortcut props with fixed inheritance, deduplication, and reactive toggling", async () => {
    const showCheckboxRef = ref<boolean>(true);
    const [Table, tableApi] = useTable<EmployeeRow>({
      rowKey: "id",
      rowDrag: true,
      showDrag: true,
      showExpand: true,
      showRadio: { title: "单选列", fixed: undefined },
      showSeq: { title: "序号", seqStartIndex: 11 },
      columns: [
        { field: "name", title: "姓名", width: 120, fixed: "left" },
        { field: "role", title: "角色", width: 140 },
      ],
      data: [
        { id: 1, name: "张伟", role: "架构师" },
        { id: 2, name: "李娜", role: "前端" },
      ],
    });

    const { host } = mountVue(() =>
      createApp({
        render: () =>
          h(Table, {
            showCheckbox: showCheckboxRef.value,
          }),
      }),
    );
    await nextTick();
    await nextTick();

    const getVisibleColOrder = () =>
      Array.from(host.querySelectorAll<HTMLElement>(".ut-header-cell"))
        .filter((el) => el.style.display !== "none")
        .map((el) => el.dataset.colId!);

    // 1. 按固定顺序前置；其中显式 fixed: undefined 的 radio 留在中间区（排在左固定的 name 之后）
    expect(getVisibleColOrder()).toEqual([
      "drag",
      "expand",
      "checkbox",
      "seq",
      "name",
      "radio",
      "role",
    ]);

    // 验证序号起始值与标题覆盖生效
    const seqHeader = host.querySelector<HTMLElement>('.ut-header-cell[data-col-id="seq"]')!;
    expect(seqHeader.querySelector(".ut-header-title")?.textContent).toBe("序号");
    expect(
      host
        .querySelector('.ut-body .ut-row[data-row-index="0"] .ut-cell[data-col-id="seq"]')
        ?.textContent?.trim(),
    ).toBe("11");

    // 2. 前置快捷列默认左固定；显式 fixed:undefined 的 radio 不固定
    expect(seqHeader.classList.contains("is-fixed-left")).toBe(true);
    expect(seqHeader.classList.contains("ut-header-cell--seq")).toBe(true);
    expect(
      host.querySelector<HTMLElement>('.ut-header-cell[data-col-id="checkbox"]')?.classList.contains("is-fixed-left"),
    ).toBe(true);
    expect(
      host.querySelector<HTMLElement>('.ut-header-cell[data-col-id="radio"]')?.classList.contains("is-fixed-left"),
    ).toBe(false);

    const flushFrame = () => new Promise<void>((r) => setTimeout(r, 32));

    // 3. 响应式关闭 <Table :show-checkbox="false" /> 与 tableApi.setProps({ showSeq: false })
    showCheckboxRef.value = false;
    await nextTick();
    await nextTick();
    await flushFrame();
    expect(getVisibleColOrder()).toEqual(["drag", "expand", "seq", "name", "radio", "role"]);

    tableApi.setProps({ showSeq: false });
    await nextTick();
    await flushFrame();
    expect(getVisibleColOrder()).toEqual(["drag", "expand", "name", "radio", "role"]);

    // 4. 恢复 showCheckbox + showSeq，并通过 setColumns 更新为含分组手写 checkbox 且无 left 固定的列：自动去重且快捷列仍默认左固定（显式 fixed: undefined 的 radio 保持中间区）
    showCheckboxRef.value = true;
    await nextTick();
    await nextTick();
    tableApi.setProps({ showSeq: true });
    tableApi.setColumns([
      {
        title: "选择组",
        children: [{ type: "checkbox", title: "手动多选", width: 80 }],
      },
      { field: "name", title: "姓名", width: 120 },
    ]);
    await nextTick();
    await flushFrame();
    const afterSetColsOrder = getVisibleColOrder();
    expect(afterSetColsOrder).toEqual(["drag", "expand", "seq", "radio", "checkbox", "name"]);
    expect(host.querySelectorAll('.ut-header-cell[data-col-id="checkbox"]').length).toBe(1);
    expect(
      host.querySelector<HTMLElement>('.ut-header-cell[data-col-id="seq"]')?.classList.contains("is-fixed-left"),
    ).toBe(true);
    expect(
      host.querySelector<HTMLElement>('.ut-header-cell[data-col-id="radio"]')?.classList.contains("is-fixed-left"),
    ).toBe(false);

    // 5. showRadio: true 时默认表头为空串且默认左固定
    tableApi.setProps({ showRadio: true });
    await nextTick();
    await flushFrame();
    const radioHeader = host.querySelector<HTMLElement>('.ut-header-cell[data-col-id="radio"]')!;
    expect(radioHeader.classList.contains("is-fixed-left")).toBe(true);
    expect(radioHeader.querySelector(".ut-header-title")?.textContent ?? "").toBe("");
  });

  it("supports showAction shortcut prop with #action slot, default right-fixed, deduplication, and reactive toggling", async () => {
    const showActionRef = ref<boolean | Record<string, unknown>>(true);
    const [Table, tableApi] = useTable<EmployeeRow>({
      rowKey: "id",
      sortable: true,
      editIcon: true,
      columns: [
        { field: "name", title: "姓名", width: 120 },
        { field: "role", title: "角色", width: 140 },
      ],
      data: [
        { id: 1, name: "张伟", role: "架构师" },
        { id: 2, name: "李娜", role: "前端" },
      ],
    });

    const { host } = mountVue(() =>
      createApp({
        render: () =>
          h(
            Table,
            {
              showAction: showActionRef.value,
            },
            {
              action: ({ row }: { row: EmployeeRow }) =>
                h("button", { class: "action-btn" }, `编辑:${row.name}`),
            },
          ),
      }),
    );
    await nextTick();
    await nextTick();

    const getVisibleColOrder = () =>
      Array.from(host.querySelectorAll<HTMLElement>(".ut-header-cell"))
        .filter((el) => el.style.display !== "none")
        .map((el) => el.dataset.colId!);

    // 1. 默认追加在最右侧、右固定、标题为「操作」、渲染 #action 插槽，且不继承表级 sortable / editIcon
    expect(getVisibleColOrder()).toEqual(["name", "role", "action"]);
    const actionHeader = host.querySelector<HTMLElement>('.ut-header-cell[data-col-id="action"]')!;
    expect(actionHeader.querySelector(".ut-header-title")?.textContent).toBe("操作");
    expect(actionHeader.classList.contains("is-fixed-right")).toBe(true);
    expect(actionHeader.classList.contains("is-sortable")).toBe(false);
    expect(actionHeader.classList.contains("is-editable")).toBe(false);
    expect(
      host.querySelector('.ut-body .ut-row[data-row-index="0"] .action-btn')?.textContent,
    ).toBe("编辑:张伟");

    const flushFrame = () => new Promise<void>((r) => setTimeout(r, 32));

    // 2. 支持对象覆写标题/宽度并显式 fixed: undefined 取消右固定
    showActionRef.value = { title: "管理", width: 180, fixed: undefined };
    await nextTick();
    await nextTick();
    await flushFrame();
    const updatedHeader = host.querySelector<HTMLElement>('.ut-header-cell[data-col-id="action"]')!;
    expect(updatedHeader.querySelector(".ut-header-title")?.textContent).toBe("管理");
    expect(updatedHeader.classList.contains("is-fixed-right")).toBe(false);

    // 3. 响应式关闭与 tableApi.setProps 重新开启
    showActionRef.value = false;
    await nextTick();
    await nextTick();
    await flushFrame();
    expect(getVisibleColOrder()).toEqual(["name", "role"]);

    showActionRef.value = true;
    await nextTick();
    await nextTick();
    await flushFrame();
    expect(getVisibleColOrder()).toEqual(["name", "role", "action"]);

    // 4. columns 已手写同 field 操作列时自动去重，不重复追加
    tableApi.setColumns([
      { field: "name", title: "姓名", width: 120 },
      { field: "action", title: "自定义操作", width: 160 },
    ]);
    await nextTick();
    await flushFrame();
    const visibleActionHeaders = Array.from(
      host.querySelectorAll<HTMLElement>('.ut-header-cell[data-col-id="action"]'),
    ).filter((el) => el.style.display !== "none");
    expect(visibleActionHeaders.length).toBe(1);
    expect(visibleActionHeaders[0]?.querySelector(".ut-header-title")?.textContent).toBe(
      "自定义操作",
    );
  });

  it("supports showErrorTooltip prop and tableApi.setProps({ showErrorTooltip }) in Vue useTable", async () => {
    const showErrorTooltipRef = ref(true);
    const [Table, tableApi] = useTable<EmployeeRow>({
      rowKey: "id",
      columns: [
        { field: "name", title: "姓名", width: 120 },
        { field: "role", title: "角色", width: 120 },
      ],
      data: [{ id: 1, name: "", role: "研发" }],
      rowSchema: (row) => (row.name.trim() ? null : { name: "请输入姓名" }),
    });

    mountVue(() =>
      createApp({
        render: () =>
          h(Table, {
            showErrorTooltip: showErrorTooltipRef.value,
          }),
      }),
    );
    await nextTick();
    await nextTick();

    await tableApi.validate();
    const tipEl = document.querySelector<HTMLElement>(".ut-error-tooltip");
    expect(tipEl?.hidden).toBe(false);
    expect(tipEl?.textContent).toBe("请输入姓名");

    // 响应式 prop 关闭时自动隐藏，并阻止后续 validate 弹窗
    showErrorTooltipRef.value = false;
    await nextTick();
    expect(tipEl?.hidden).toBe(true);
    await tableApi.validate();
    expect(tipEl?.hidden).toBe(true);

    // 通过 tableApi.setProps({ showErrorTooltip: true }) 重新启用
    tableApi.setProps({ showErrorTooltip: true });
    await tableApi.validate();
    expect(tipEl?.hidden).toBe(false);
    expect(tipEl?.textContent).toBe("请输入姓名");
  });

  it("unwraps Vue ref/reactive Proxy keys consistently and avoids double setData on reload()", async () => {
    interface DraftRow {
      name: string;
      amount: number;
    }
    const rawA: DraftRow = { name: "Alpha", amount: 10 };
    const rawB: DraftRow = { name: "Beta", amount: 20 };
    const dataRef = ref<DraftRow[]>([rawA, rawB]);
    const reactiveArr = reactive<DraftRow[]>([{ name: "Gamma", amount: 30 }]);

    const [Table1, api1] = useTable<DraftRow>({
      columns: [
        { type: "checkbox", title: "", width: 44 },
        { field: "name", title: "名称", width: 120 },
      ],
      data: dataRef,
      height: 220,
    });
    mountVue(() => createApp({ render: () => h(Table1) }));
    await nextTick();
    await nextTick();

    const kProxy = api1.getRowKey(dataRef.value[0]!);
    const kRaw = api1.getRowKey(rawA);
    const kToRaw = api1.getRowKey(toRaw(dataRef.value[0]!));
    expect(kProxy).toBe(kRaw);
    expect(kRaw).toBe(kToRaw);

    const kReactiveProxy = api1.getRowKey(reactiveArr[0]!);
    const kReactiveRaw = api1.getRowKey(toRaw(reactiveArr[0]!));
    expect(kReactiveProxy).toBe(kReactiveRaw);

    // 通过原始对象键也能正常选中与删除，且全选态删除会同步更新 selectedKeys
    api1.toggleAllSelection(true);
    expect(api1.selectedKeys.value.length).toBe(2);
    api1.applyTransaction({ remove: [kRaw] });
    await nextTick();
    expect(api1.selectedKeys.value.length).toBe(1);
    expect(api1.selectedKeys.value).not.toContain(kRaw);

    // B4: 无 props.data 时单次 reload() 仅调用 1 次 grid.setData
    const [Table2, api2] = useTable<DraftRow>({
      columns: [{ field: "name", title: "名称", width: 120 }],
      api: async () => [{ name: "Fetched", amount: 99 }],
      immediate: false,
      height: 200,
    });
    mountVue(() => createApp({ render: () => h(Table2) }));
    await nextTick();
    await nextTick();

    const grid = api2.getGrid()!;
    let setDataCalls = 0;
    const origSetData = grid.setData.bind(grid);
    grid.setData = (rows) => {
      setDataCalls += 1;
      origSetData(rows);
    };
    await api2.reload();
    await nextTick();
    expect(setDataCalls).toBe(1);
  });

  it('supports <UTable border="horizontal" /> prop and tableApi.setProps({ border: "horizontal" })', async () => {
    const borderRef = ref<GridBorderMode>("horizontal");
    const columns: VueColumnDef<EmployeeRow>[] = [
      { field: "name", title: "姓名", width: 120 },
      { field: "role", title: "角色", width: 120 },
    ];
    const data: EmployeeRow[] = [
      { id: 1, name: "张伟", role: "架构师" },
      { id: 2, name: "李娜", role: "前端" },
    ];

    const directColumns: VueColumnDef<Record<string, unknown>>[] = [
      { field: "name", title: "姓名", width: 120 },
      { field: "role", title: "角色", width: 120 },
    ];
    const directData: Record<string, unknown>[] = [
      { id: 1, name: "张伟", role: "架构师" },
      { id: 2, name: "李娜", role: "前端" },
    ];

    // 1. 直接使用 <UTable border="horizontal" /> 并动态切换 border prop
    const { host: directHost } = mountVue(() =>
      createApp({
        render: () =>
          h(UTable, {
            rowKey: "id",
            columns: directColumns,
            data: directData,
            border: borderRef.value,
          }),
      }),
    );
    await nextTick();
    await nextTick();

    const directRoot = directHost.querySelector<HTMLElement>(".ut-root")!;
    expect(directRoot.classList.contains("ut-border-horizontal")).toBe(true);
    expect(directRoot.classList.contains("ut-border-full")).toBe(false);

    borderRef.value = "full";
    await nextTick();
    expect(directRoot.classList.contains("ut-border-full")).toBe(true);
    expect(directRoot.classList.contains("ut-border-horizontal")).toBe(false);

    borderRef.value = "horizontal";
    await nextTick();
    expect(directRoot.classList.contains("ut-border-horizontal")).toBe(true);

    // 2. 通过 useTable + tableApi.setProps({ border: "horizontal" })
    const [Table, tableApi] = useTable<EmployeeRow>({
      rowKey: "id",
      columns,
      data,
      border: "none",
    });
    const { host: apiHost } = mountVue(() => createApp({ render: () => h(Table) }));
    await nextTick();
    await nextTick();

    const apiRoot = apiHost.querySelector<HTMLElement>(".ut-root")!;
    expect(apiRoot.classList.contains("ut-border-none")).toBe(true);

    tableApi.setProps({ border: "horizontal" });
    await nextTick();
    expect(apiRoot.classList.contains("ut-border-horizontal")).toBe(true);
    expect(apiRoot.classList.contains("ut-border-none")).toBe(false);

    tableApi.setProps({ border: "outer" });
    await nextTick();
    expect(apiRoot.classList.contains("ut-border-outer")).toBe(true);
    tableApi.setProps({ border: "horizontal" });
    await nextTick();
    expect(apiRoot.classList.contains("ut-border-horizontal")).toBe(true);
  });

  it("emits @fetch-end on success/error and suppresses stale events during concurrent reload()", async () => {
    const events: UTableFetchEndPayload<EmployeeRow>[] = [];
    type Deferred<T> = {
      promise: Promise<T>;
      resolve: (value: T) => void;
      reject: (reason?: unknown) => void;
    };
    const createDeferred = <T>(): Deferred<T> => {
      let resolve!: (value: T) => void;
      let reject!: (reason?: unknown) => void;
      const promise = new Promise<T>((res, rej) => {
        resolve = res;
        reject = rej;
      });
      return { promise, resolve, reject };
    };

    const queue: Deferred<unknown>[] = [];
    const [Table, tableApi] = useTable<EmployeeRow>({
      rowKey: "id",
      columns: [
        { field: "name", title: "姓名", width: 120 },
        { field: "role", title: "角色", width: 120 },
      ],
      searchInfo: { dept: "core" },
      immediate: false,
      api: async () => {
        const d = createDeferred<unknown>();
        queue.push(d);
        return d.promise;
      },
    });

    mountVue(() =>
      createApp({
        render: () =>
          h(Table, {
            onFetchEnd: (payload) => {
              events.push(payload);
            },
          }),
      }),
    );
    await nextTick();
    await nextTick();

    // 1. 请求成功：触发 { ok: true, params, rows, data }
    const rawOk = {
      records: [{ id: 1, name: "张伟", role: "架构师" }],
      total: 1,
    };
    const okPromise = tableApi.reload({ tag: "ok-1" });
    queue.shift()!.resolve(rawOk);
    const okRows = await okPromise;
    expect(okRows).toEqual(rawOk.records);
    expect(events).toHaveLength(1);
    const ev0 = events[0]!;
    expect(ev0.ok).toBe(true);
    expect(ev0.params).toMatchObject({ dept: "core", tag: "ok-1" });
    if (ev0.ok) {
      expect(ev0.rows).toEqual(rawOk.records);
      expect(ev0.data).toBe(rawOk);
    }
    expect(tableApi.loading.value).toBe(false);

    // 2. 请求抛错：触发 { ok: false, params, error } 且 reload() 正常 reject
    const boom = new Error("fetch failed");
    const errPromise = tableApi.reload({ tag: "err-1" });
    queue.shift()!.reject(boom);
    await expect(errPromise).rejects.toThrow("fetch failed");
    expect(events).toHaveLength(2);
    const ev1 = events[1]!;
    expect(ev1.ok).toBe(false);
    expect(ev1.params).toMatchObject({ dept: "core", tag: "err-1" });
    if (!ev1.ok) {
      expect(ev1.error).toBe(boom);
    }
    expect(tableApi.loading.value).toBe(false);

    // 3. 并发 reload()：过期成功请求不触发过时的 fetch-end
    const staleOkPromise = tableApi.reload({ tag: "stale-ok" });
    const latestOkPromise = tableApi.reload({ tag: "latest-ok" });
    const dStaleOk = queue.shift()!;
    const dLatestOk = queue.shift()!;

    const latestRaw = [{ id: 20, name: "最新数据", role: "TL" }];
    dLatestOk.resolve(latestRaw);
    await latestOkPromise;
    expect(events).toHaveLength(3);
    const ev2 = events[2]!;
    expect(ev2.ok).toBe(true);
    expect(ev2.params).toMatchObject({ tag: "latest-ok" });
    if (ev2.ok) {
      expect(ev2.rows).toEqual(latestRaw);
    }

    dStaleOk.resolve([{ id: 10, name: "过期数据", role: "Old" }]);
    await staleOkPromise;
    expect(events).toHaveLength(3);
    expect(tableApi.getData()).toEqual(latestRaw);

    // 4. 并发 reload()：过期失败请求不触发过时的 fetch-end，但对应 promise 仍正常 reject
    const staleErrPromise = tableApi.reload({ tag: "stale-err" });
    const latestOk2Promise = tableApi.reload({ tag: "latest-ok-2" });
    const dStaleErr = queue.shift()!;
    const dLatestOk2 = queue.shift()!;

    const latestRaw2 = [{ id: 30, name: "二次最新", role: "IC" }];
    dLatestOk2.resolve(latestRaw2);
    await latestOk2Promise;
    expect(events).toHaveLength(4);
    expect(events[3]?.ok).toBe(true);
    expect(events[3]?.params).toMatchObject({ tag: "latest-ok-2" });

    dStaleErr.reject(new Error("stale failure"));
    await expect(staleErrPromise).rejects.toThrow("stale failure");
    expect(events).toHaveLength(4);
    expect(tableApi.loading.value).toBe(false);
    expect(tableApi.getData()).toEqual(latestRaw2);

    // 5. @fetch-end 触发时 loading 已复位为 false，且监听器抛错不会导致二次派发 { ok: false }
    let loadingInsideCallback: boolean | null = null;
    let shouldThrowInListener = false;
    const events2: UTableFetchEndPayload<EmployeeRow>[] = [];
    const [Table2, api2] = useTable<EmployeeRow>({
      rowKey: "id",
      columns: [
        { field: "name", title: "姓名", width: 120 },
        { field: "role", title: "角色", width: 120 },
      ],
      immediate: false,
      api: async () => [{ id: 99, name: "回调测试", role: "QA" }],
    });
    const mounted2 = mountVue(() =>
      createApp({
        render: () =>
          h(Table2, {
            onFetchEnd: (payload: UTableFetchEndPayload<EmployeeRow>) => {
              loadingInsideCallback = api2.loading.value;
              events2.push(payload);
              if (shouldThrowInListener) {
                throw new Error("listener boom");
              }
            },
          }),
      }),
    );
    await nextTick();
    await nextTick();

    await api2.reload();
    expect(loadingInsideCallback).toBe(false);
    expect(events2).toHaveLength(1);
    expect(events2[0]?.ok).toBe(true);

    shouldThrowInListener = true;
    await expect(api2.reload()).rejects.toThrow("listener boom");
    // 只派发了 1 次 { ok: true }，绝不会进入 catch 再派发一次 { ok: false }
    expect(events2).toHaveLength(2);
    expect(events2[1]?.ok).toBe(true);
    expect(api2.loading.value).toBe(false);

    // 组件卸载后，飞行中的请求不再派发 fetch-end
    shouldThrowInListener = false;
    mounted2.app.unmount();
    await api2.reload();
    expect(events2).toHaveLength(2);
  });

  it("syncs .ut-auto-height and bodyEl.style.height when toggling stickyHeader and height in Vue useTable", async () => {
    const stickyRef = ref<boolean | { offsetTop?: number }>(true);
    const heightRef = ref<number | "auto" | undefined>(undefined);
    const columns: VueColumnDef<EmployeeRow>[] = [
      { field: "name", title: "姓名", width: 120 },
      { field: "role", title: "角色", width: 120 },
    ];
    const data: EmployeeRow[] = [
      { id: 1, name: "张伟", role: "架构师" },
      { id: 2, name: "李娜", role: "前端" },
      { id: 3, name: "王五", role: "全栈" },
    ];

    const [Table, tableApi] = useTable<EmployeeRow>({
      rowKey: "id",
      rowHeight: 40,
      columns,
      data,
    });

    const { host } = mountVue(() =>
      createApp({
        render: () =>
          h(Table, {
            stickyHeader: stickyRef.value,
            height: heightRef.value,
          }),
      }),
    );
    await nextTick();
    await nextTick();

    const wrapperEl = host.querySelector<HTMLElement>(".ut-vue-wrapper")!;
    const vueHostEl = host.querySelector<HTMLElement>(".ut-vue-host")!;
    const rootEl = host.querySelector<HTMLElement>(".ut-root")!;
    const bodyEl = host.querySelector<HTMLElement>(".ut-body")!;

    // 1. 初始 stickyHeader: true + height: undefined -> 自动进入 auto-height，外层 wrapper/host 不带 height: 100%
    expect(rootEl.classList.contains("ut-auto-height")).toBe(true);
    expect(bodyEl.style.height).toBe("120px");
    expect(wrapperEl.style.height).toBe("");
    expect(vueHostEl.style.height).toBe("");

    // 2. 动态切换 stickyHeader: false -> 退出 auto-height，外层 wrapper/host 恢复 height: 100%
    stickyRef.value = false;
    await nextTick();
    await nextTick();
    expect(rootEl.classList.contains("ut-auto-height")).toBe(false);
    expect(bodyEl.style.height).toBe("");
    expect(wrapperEl.style.height).toBe("100%");
    expect(vueHostEl.style.height).toBe("100%");

    // 3. 动态切换 stickyHeader: { offsetTop: 48 } -> 重新进入 auto-height 并恢复 bodyEl.style.height
    stickyRef.value = { offsetTop: 48 };
    await nextTick();
    await nextTick();
    expect(rootEl.classList.contains("ut-auto-height")).toBe(true);
    expect(bodyEl.style.height).toBe("120px");
    expect(wrapperEl.style.height).toBe("");

    // 4. 组合显式 height: 240 -> 显式 height 优先，退出 auto-height 且清理 bodyEl.style.height
    heightRef.value = 240;
    await nextTick();
    await nextTick();
    expect(rootEl.classList.contains("ut-auto-height")).toBe(false);
    expect(rootEl.style.height).toBe("240px");
    expect(bodyEl.style.height).toBe("");
    expect(wrapperEl.style.height).toBe("");

    // 5. 恢复 height: undefined（此时 stickyHeader 仍为 { offsetTop: 48 }）-> 重新进入 auto-height
    heightRef.value = undefined;
    await nextTick();
    await nextTick();
    expect(rootEl.classList.contains("ut-auto-height")).toBe(true);
    expect(bodyEl.style.height).toBe("120px");
    expect(wrapperEl.style.height).toBe("");

    // 6. 通过 tableApi.setProps({ stickyHeader: false }) 命令式关闭 -> 即使 prop 仍为 { offsetTop: 48 }，外层 wrapper/host 也同步恢复 height: 100%
    tableApi.setProps({ stickyHeader: false });
    await nextTick();
    expect(rootEl.classList.contains("ut-auto-height")).toBe(false);
    expect(bodyEl.style.height).toBe("");
    expect(wrapperEl.style.height).toBe("100%");
    expect(vueHostEl.style.height).toBe("100%");
  });

  it("defaults alwaysShowScrollbar to false and syncs reactive prop & tableApi", async () => {
    const alwaysProp = ref<boolean | undefined>(undefined);
    const [TableComp, tableApi] = useTable<{ id: number; name: string }>({
      rowKey: "id",
      columns: [
        { field: "id", title: "ID", width: 80 },
        { field: "name", title: "姓名", width: 120 },
      ],
      data: [{ id: 1, name: "张三" }],
    });

    const { host } = mountVue(() =>
      createApp({
        render: () =>
          h(TableComp, {
            alwaysShowScrollbar: alwaysProp.value,
          }),
      }),
    );
    await nextTick();
    await nextTick();

    const rootEl = host.querySelector<HTMLElement>(".ut-root")!;
    // 默认不常驻显示滚动条
    expect(rootEl.classList.contains("ut-scrollbar-always")).toBe(false);

    // 响应式 prop 切换 true -> false
    alwaysProp.value = true;
    await nextTick();
    await nextTick();
    expect(rootEl.classList.contains("ut-scrollbar-always")).toBe(true);

    alwaysProp.value = false;
    await nextTick();
    await nextTick();
    expect(rootEl.classList.contains("ut-scrollbar-always")).toBe(false);

    // tableApi.setProps 命令式切换 alwaysShowScrollbar
    tableApi.setProps({ alwaysShowScrollbar: true });
    await nextTick();
    expect(rootEl.classList.contains("ut-scrollbar-always")).toBe(true);

    tableApi.setProps({ alwaysShowScrollbar: false });
    await nextTick();
    expect(rootEl.classList.contains("ut-scrollbar-always")).toBe(false);
  });

  it("A1: tracks tableApi.loaded (false on error, true on success) and exposes loading/loaded in #empty slot", async () => {
    let shouldFail = true;
    const [TableComp, tableApi] = useTable<EmployeeRow>({
      rowKey: "id",
      columns: [{ field: "name", title: "姓名", width: 120 }],
      immediate: false,
      api: async () => {
        if (shouldFail) throw new Error("network error");
        return { records: [] };
      },
    });

    const { host } = mountVue(() =>
      createApp({
        render: () =>
          h(TableComp, null, {
            empty: ({
              filtered,
              loading,
              loaded,
            }: {
              filtered: boolean;
              loading: boolean;
              loaded: boolean;
            }) =>
              h(
                "div",
                { class: "empty-state-probe" },
                `filtered=${filtered},loading=${loading},loaded=${loaded}`,
              ),
          }),
      }),
    );

    await nextTick();
    await nextTick();

    expect(tableApi.loaded.value).toBe(false);
    expect(host.querySelector(".empty-state-probe")?.textContent).toBe(
      "filtered=false,loading=false,loaded=false",
    );

    // 首次请求失败：loaded 保持 false
    await expect(tableApi.reload()).rejects.toThrow("network error");
    await nextTick();
    expect(tableApi.loaded.value).toBe(false);
    expect(host.querySelector(".empty-state-probe")?.textContent).toBe(
      "filtered=false,loading=false,loaded=false",
    );

    // 二次请求成功：loaded 置为 true 且 #empty 同步刷新
    shouldFail = false;
    await tableApi.reload();
    await nextTick();
    expect(tableApi.loaded.value).toBe(true);
    expect(host.querySelector(".empty-state-probe")?.textContent).toBe(
      "filtered=false,loading=false,loaded=true",
    );
  });

  it("A3: exports extractFetchedRows/extractFetchedTotal and supports afterFetch(rawRes, rows) returning array or void", async () => {
    const rawPayload = { data: { list: [{ id: 1, name: "A", role: "R1" }], total: 42 } };
    expect(extractFetchedRows<EmployeeRow>(rawPayload)).toEqual([{ id: 1, name: "A", role: "R1" }]);
    expect(extractFetchedTotal(rawPayload)).toBe(42);
    expect(extractFetchedRows<EmployeeRow>({ custom: { items: [{ id: 9 }] } }, "custom.items")).toEqual([
      { id: 9 },
    ]);
    expect(extractFetchedTotal({ meta: { count: 18 } }, "meta.count")).toBe(18);

    // afterFetch 返回新数组时替换 rows
    const seenArgs: Array<{ raw: unknown; rows: EmployeeRow[] }> = [];
    const [TableReplace, apiReplace] = useTable<EmployeeRow>({
      rowKey: "id",
      columns: [{ field: "name", title: "姓名", width: 120 }],
      immediate: false,
      api: async () => rawPayload,
      afterFetch: (raw, rows) => {
        seenArgs.push({ raw, rows });
        return rows.map((item) => ({ ...item, name: `${item.name}-transformed` }));
      },
    });
    mountVue(() => createApp({ render: () => h(TableReplace) }));
    await nextTick();

    const replaced = await apiReplace.reload();
    expect(seenArgs).toHaveLength(1);
    expect(seenArgs[0]?.raw).toBe(rawPayload);
    expect(seenArgs[0]?.rows).toEqual([{ id: 1, name: "A", role: "R1" }]);
    expect(replaced[0]?.name).toBe("A-transformed");

    // afterFetch 返回 void 时保留已解包 rows
    let voidSideEffect = 0;
    const [TableVoid, apiVoid] = useTable<EmployeeRow>({
      rowKey: "id",
      columns: [{ field: "name", title: "姓名", width: 120 }],
      immediate: false,
      api: async () => rawPayload,
      afterFetch: (_raw, rows) => {
        voidSideEffect = rows.length;
      },
    });
    mountVue(() => createApp({ render: () => h(TableVoid) }));
    await nextTick();

    const kept = await apiVoid.reload();
    expect(voidSideEffect).toBe(1);
    expect(kept).toEqual([{ id: 1, name: "A", role: "R1" }]);
  });

  it("clears checkbox and radio selection on reload() by default, while preserving selection when reserveSelection is true", async () => {
    const mockRows: EmployeeRow[] = [
      { id: 1, name: "张伟", role: "架构师" },
      { id: 2, name: "李娜", role: "前端" },
    ];
    let shouldFail = false;

    // 1. 默认（reserveSelection 未开启）：reload() 返回相同 rowKey 时清空多选/单选并稳定触发事件；请求失败时保留现场
    const checkboxEvents: number[] = [];
    const radioEvents: Array<unknown> = [];
    const [TableDefault, apiDefault] = useTable<EmployeeRow>({
      rowKey: "id",
      showCheckbox: true,
      showRadio: true,
      columns: [{ field: "name", title: "姓名", width: 120 }],
      immediate: false,
      api: async () => {
        if (shouldFail) throw new Error("network error");
        return mockRows.map((r) => ({ ...r }));
      },
    });
    mountVue(() =>
      createApp({
        render: () =>
          h(TableDefault, {
            onCheckboxChange: (p) => checkboxEvents.push(p.state.selectedCount),
            onRadioChange: (p) => radioEvents.push(p.rowKey),
          }),
      }),
    );
    await nextTick();

    await apiDefault.reload();
    apiDefault.setSelectedRowKeys([1]);
    apiDefault.setRadioRowKey(2);
    expect(apiDefault.selectedKeys.value).toEqual([1]);
    expect(apiDefault.radioRowKey.value).toBe(2);

    // 请求失败不清空已有选中
    shouldFail = true;
    await expect(apiDefault.reload()).rejects.toThrow("network error");
    expect(apiDefault.selectedKeys.value).toEqual([1]);
    expect(apiDefault.radioRowKey.value).toBe(2);

    // 恢复成功后 reload() 返回相同 rowKey：清空多选与单选并派发清空事件
    shouldFail = false;
    await apiDefault.reload();
    expect(apiDefault.selectedKeys.value).toEqual([]);
    expect(apiDefault.selectedRows.value).toEqual([]);
    expect(apiDefault.radioRowKey.value).toBeNull();
    expect(apiDefault.radioRow.value).toBeNull();
    expect(checkboxEvents[checkboxEvents.length - 1]).toBe(0);
    expect(radioEvents[radioEvents.length - 1]).toBeNull();

    // 2. 模板透传 :selection="{ reserveSelection: true }"：reload() 保留多选与单选并更新行对象
    let version = 1;
    const [TableReserve, apiReserve] = useTable<EmployeeRow>({
      rowKey: "id",
      showCheckbox: true,
      showRadio: true,
      columns: [{ field: "name", title: "姓名", width: 120 }],
      immediate: false,
      api: async () => mockRows.map((r) => ({ ...r, name: `${r.name}-v${version}` })),
    });
    mountVue(() =>
      createApp({
        render: () => h(TableReserve, { selection: { reserveSelection: true } }),
      }),
    );
    await nextTick();

    await apiReserve.reload();
    apiReserve.setSelectedRowKeys([1]);
    apiReserve.setRadioRowKey(2);
    expect(apiReserve.selectedKeys.value).toEqual([1]);
    expect(apiReserve.radioRowKey.value).toBe(2);

    version = 2;
    await apiReserve.reload();
    expect(apiReserve.selectedKeys.value).toEqual([1]);
    expect(apiReserve.selectedRows.value[0]?.name).toBe("张伟-v2");
    expect(apiReserve.radioRowKey.value).toBe(2);
    expect(apiReserve.radioRow.value?.name).toBe("李娜-v2");
  });

  it("replaces selection via setSelectedRowKeys and batches incremental updates via toggleRowsSelection", async () => {
    const events: Array<{ selectedCount: number; checked?: boolean }> = [];
    const [Table, tableApi] = useTable<EmployeeRow>({
      rowKey: "id",
      showCheckbox: true,
      columns: [{ field: "name", title: "姓名", width: 120 }],
      data: [
        { id: 1, name: "张伟", role: "架构师" },
        { id: 2, name: "李娜", role: "前端" },
        { id: 3, name: "王强", role: "后端" },
      ],
    });
    mountVue(() =>
      createApp({
        render: () =>
          h(Table, {
            onCheckboxChange: (p) =>
              events.push({ selectedCount: p.state.selectedCount, checked: p.checked }),
          }),
      }),
    );
    await nextTick();

    // 全量覆盖设置 [1, 2]：仅触发 1 次事件
    tableApi.setSelectedRowKeys([1, 2]);
    expect(tableApi.getSelectedRowKeys()).toEqual([1, 2]);
    expect(events).toHaveLength(1);

    // 重复设置相同集合 [2, 1]：无变化短路，不触发多余事件
    tableApi.setSelectedRowKeys([2, 1]);
    expect(tableApi.getSelectedRowKeys()).toEqual([1, 2]);
    expect(events).toHaveLength(1);

    // 覆盖设置为 [2, 3]：自动取消 1 并勾选 3，仅触发 1 次事件
    tableApi.setSelectedRowKeys([2, 3]);
    expect(tableApi.getSelectedRowKeys()).toEqual([2, 3]);
    expect(events).toHaveLength(2);

    // 增量追加选中（clearSelection: false）：保留 2、3 并追加 1，不误晋升 selectAllMode，仅触发 1 次事件
    tableApi.setSelectedRowKeys([1], { clearSelection: false });
    expect(tableApi.getSelectedRowKeys()).toEqual([2, 3, 1]);
    expect(tableApi.getSelectionState()).toMatchObject({
      selectAllMode: false,
      headerState: "all",
    });
    expect(events).toHaveLength(3);

    // 批量增量取消 [1, 2]
    tableApi.toggleRowsSelection([1, 2], false);
    expect(tableApi.getSelectedRowKeys()).toEqual([3]);
    expect(events).toHaveLength(4);
    expect(events[3]).toEqual({ selectedCount: 1, checked: false });

    // 不传 checked 时逐行取反（1 勾选、3 取消），仅触发 1 次事件
    tableApi.toggleRowsSelection([1, 3]);
    expect(tableApi.getSelectedRowKeys()).toEqual([1]);
    expect(events).toHaveLength(5);
    expect(events[4]).toEqual({ selectedCount: 1, checked: undefined });

    // clearSelection() 清空全部多选
    tableApi.clearSelection();
    expect(tableApi.getSelectedRowKeys()).toEqual([]);
    expect(events).toHaveLength(6);

    // 再次勾选后传空数组清空选中
    tableApi.setSelectedRowKeys([2]);
    tableApi.setSelectedRowKeys([]);
    expect(tableApi.getSelectedRowKeys()).toEqual([]);
    expect(events).toHaveLength(8);
  });

  it("keeps select-all O(1) lazily for selectedCount and reads selectedKeys via getSelectedRowKeys without invoking getSelectedRows", async () => {
    const [Table, tableApi] = useTable<EmployeeRow>({
      rowKey: "id",
      showCheckbox: true,
      columns: [{ field: "name", title: "姓名", width: 120 }],
      data: [
        { id: 1, name: "张伟", role: "架构师" },
        { id: 2, name: "李娜", role: "前端" },
        { id: 3, name: "王强", role: "后端" },
      ],
    });
    mountVue(() => createApp({ render: () => h(Table) }));
    await nextTick();

    const grid = tableApi.getGrid()!;
    let getSelectedRowsCalls = 0;
    let getSelectedRowKeysCalls = 0;
    const origGetSelectedRows = grid.getSelectedRows.bind(grid);
    const origGetSelectedRowKeys = grid.getSelectedRowKeys.bind(grid);
    grid.getSelectedRows = () => {
      getSelectedRowsCalls += 1;
      return origGetSelectedRows();
    };
    grid.getSelectedRowKeys = () => {
      getSelectedRowKeysCalls += 1;
      return origGetSelectedRowKeys();
    };

    // 全选后读取 selectedCount：始终 O(1)，getSelectedRows 与 getSelectedRowKeys 均 0 次调用
    tableApi.toggleAllSelection(true);
    expect(tableApi.selectedCount.value).toBe(3);
    expect(getSelectedRowsCalls).toBe(0);
    expect(getSelectedRowKeysCalls).toBe(0);
    expect(tableApi.getSelectionState()?.selectAllMode).toBe(true);

    // 首次读取 selectedKeys.value 仅调用一次 getSelectedRowKeys（命中 computed 缓存）且不调用 getSelectedRows
    expect(tableApi.selectedKeys.value).toEqual([1, 2, 3]);
    expect(getSelectedRowKeysCalls).toBe(1);
    expect(getSelectedRowsCalls).toBe(0);
    expect(tableApi.getSelectedRowKeys()).toEqual([1, 2, 3]);
    expect(getSelectedRowKeysCalls).toBe(1);
    expect(getSelectedRowsCalls).toBe(0);

    // 首次读取 selectedRows.value 触发一次 getSelectedRows，重复读取命中 computed 缓存
    expect(tableApi.selectedRows.value).toHaveLength(3);
    expect(getSelectedRowsCalls).toBe(1);
    expect(tableApi.selectedRows.value).toHaveLength(3);
    expect(getSelectedRowsCalls).toBe(1);

    // 筛选 / 行更新 / 全选态新增行 均会失效选区缓存，保证 selectedCount / selectedKeys / selectedRows / radioRow 实时准确
    tableApi.setRadioRowKey(1);
    tableApi.updateRow(1, { name: "张伟-已改" });
    expect(tableApi.selectedRows.value.find((r) => r.id === 1)?.name).toBe("张伟-已改");
    expect(tableApi.radioRow.value?.name).toBe("张伟-已改");

    // 非全选态下 updateRow：getSelectedRows() 与 selectedRows.value 均返回更新后的最新行对象
    tableApi.clearSelection();
    tableApi.toggleRowsSelection([2], true);
    expect(tableApi.getSelectionState()?.selectAllMode).toBe(false);
    tableApi.updateRow(2, { name: "李娜-非全选已改" });
    expect(tableApi.getSelectedRows()).toHaveLength(1);
    expect(tableApi.getSelectedRows()[0]?.name).toBe("李娜-非全选已改");
    expect(tableApi.selectedRows.value[0]?.name).toBe("李娜-非全选已改");
    tableApi.toggleAllSelection(true);

    tableApi.insert({ id: 4, name: "赵六", role: "测试" });
    expect(tableApi.selectedCount.value).toBe(4);
    expect(tableApi.selectedKeys.value).toEqual([1, 2, 3, 4]);

    tableApi.setFilter("name", { type: "text", text: "李娜-非全选已改" });
    expect(tableApi.selectedCount.value).toBe(1);
    expect(tableApi.selectedKeys.value).toEqual([2]);
    expect(tableApi.selectedRows.value.map((r) => r.name)).toEqual(["李娜-非全选已改"]);
    tableApi.clearFilters();
    expect(tableApi.selectedCount.value).toBe(4);
  });

  it("includes collapsed tree children consistently in selectedCount, getSelectedRowKeys, and getSelectedRows", async () => {
    interface TreeRow {
      id: number;
      name: string;
      children?: TreeRow[];
    }
    const [TreeTable, treeApi] = useTable<TreeRow>({
      rowKey: "id",
      showCheckbox: true,
      tree: { childrenField: "children", defaultExpandAll: false },
      columns: [{ field: "name", title: "名称", width: 160 }],
      data: [
        {
          id: 1,
          name: "研发部",
          children: [
            { id: 11, name: "前端组" },
            { id: 12, name: "后端组" },
          ],
        },
        { id: 2, name: "产品部" },
      ],
    });
    // 未挂载前归零
    expect(treeApi.selectedCount.value).toBe(0);
    expect(treeApi.selectedKeys.value).toEqual([]);

    const mounted = mountVue(() => createApp({ render: () => h(TreeTable) }));
    await nextTick();

    // 折叠状态下全选：应包含折叠子节点 11、12，三者完全一致
    treeApi.toggleAllSelection(true);
    expect(treeApi.selectedCount.value).toBe(4);
    expect(treeApi.selectedKeys.value).toEqual([1, 11, 12, 2]);
    expect(treeApi.selectedRows.value.map((r) => r.id)).toEqual([1, 11, 12, 2]);

    // 树形非全选态下 updateRow 根节点：getSelectedRows 与 selectedRows 均返回最新行对象
    treeApi.clearSelection();
    treeApi.toggleRowsSelection([2], true);
    treeApi.updateRow(2, { name: "产品部-已改" });
    expect(treeApi.getSelectedRows()[0]?.name).toBe("产品部-已改");
    expect(treeApi.selectedRows.value[0]?.name).toBe("产品部-已改");

    // 卸载后安全归零
    mounted.app.unmount();
    mountedApps.pop();
    expect(treeApi.selectedCount.value).toBe(0);
    expect(treeApi.selectedKeys.value).toEqual([]);
    expect(treeApi.selectedRows.value).toEqual([]);
  });

  it("invalidates Vue selection computed caches on remoteFilter toggle, raw grid.setData, client pagination flip, and tree expandAll", async () => {
    interface SimpleRow {
      id: number;
      name: string;
    }

    // 1. 全选后本地筛选仅保留 A，先读取建立 computed 缓存，再 setProps({ remoteFilter: true })
    const [FilterTable, filterApi] = useTable<SimpleRow>({
      rowKey: "id",
      showCheckbox: true,
      columns: [{ field: "name", title: "名称", filter: true }],
      data: [
        { id: 1, name: "B" },
        { id: 2, name: "A" },
      ],
    });
    mountVue(() => createApp({ render: () => h(FilterTable) }));
    await nextTick();

    filterApi.toggleAllSelection(true);
    filterApi.setFilter("name", { type: "text", text: "A" });
    // 先读取以建立 computed 缓存
    expect(filterApi.selectedCount.value).toBe(1);
    expect(filterApi.selectedKeys.value).toEqual([2]);
    expect(filterApi.selectedRows.value.map((r) => r.id)).toEqual([2]);

    filterApi.setProps({ remoteFilter: true });
    await nextTick();
    const filterGrid = filterApi.getGrid()!;
    expect(filterApi.selectedCount.value).toBe(filterGrid.getSelectedCount());
    expect(filterApi.selectedKeys.value).toEqual(filterGrid.getSelectedRowKeys());
    expect(filterApi.selectedRows.value).toEqual(filterGrid.getSelectedRows());
    expect(filterApi.selectedKeys.value).toEqual([1, 2]);
    expect(filterApi.selectedRows.value).toHaveLength(2);

    // 2. 勾选主键 1，先读取建立 computed 缓存，再直接调用原生 getGrid()?.setData(...)
    const [DataTable, dataApi] = useTable<SimpleRow>({
      rowKey: "id",
      showCheckbox: true,
      columns: [{ field: "name", title: "名称" }],
      data: [
        { id: 1, name: "B" },
        { id: 2, name: "A" },
      ],
    });
    mountVue(() => createApp({ render: () => h(DataTable) }));
    await nextTick();

    dataApi.setSelectedRowKeys([1]);
    expect(dataApi.selectedCount.value).toBe(1);
    expect(dataApi.selectedKeys.value).toEqual([1]);
    expect(dataApi.selectedRows.value.map((r) => r.id)).toEqual([1]);

    const dataGrid = dataApi.getGrid()!;
    dataGrid.setData([{ id: 3, name: "Z" }]);
    await nextTick();
    expect(dataApi.selectedCount.value).toBe(dataGrid.getSelectedCount());
    expect(dataApi.selectedKeys.value).toEqual(dataGrid.getSelectedRowKeys());
    expect(dataApi.selectedRows.value).toEqual(dataGrid.getSelectedRows());
    expect(dataApi.selectedCount.value).toBe(0);
    expect(dataApi.selectedKeys.value).toEqual([]);
    expect(dataApi.selectedRows.value).toEqual([]);

    // 3. 客户端分页每页 1 行，在第 1 页设置单选主键 2，先读取建立缓存，再翻页至第 2 页
    const [PageTable, pageApi] = useTable<SimpleRow>({
      rowKey: "id",
      showRadio: true,
      pagination: { mode: "client", pageSize: 1, currentPage: 1 },
      columns: [{ field: "name", title: "名称" }],
      data: [
        { id: 1, name: "B" },
        { id: 2, name: "A" },
      ],
    });
    mountVue(() => createApp({ render: () => h(PageTable) }));
    await nextTick();

    pageApi.setRadioRowKey(2);
    expect(pageApi.radioRowKey.value).toBe(2);
    expect(pageApi.radioRow.value).toBeNull();
    expect(pageApi.getRadioRow()).toBeNull();

    pageApi.setPagination({ currentPage: 2 });
    await nextTick();
    const pageGrid = pageApi.getGrid()!;
    expect(pageApi.radioRow.value).toEqual(pageGrid.getRadioRow());
    expect(pageApi.getRadioRow()).toEqual(pageGrid.getRadioRow());
    expect(pageApi.getRadioRow()?.id).toBe(2);

    // 4. 树默认折叠，设置单选子节点 11，先读取建立缓存，再 expandAllTreeNodes()
    interface SimpleTreeRow {
      id: number;
      name: string;
      children?: SimpleTreeRow[];
    }
    const [TreeTable, treeApi] = useTable<SimpleTreeRow>({
      rowKey: "id",
      showRadio: true,
      tree: { childrenField: "children", defaultExpandAll: false },
      columns: [{ field: "name", title: "名称" }],
      data: [
        {
          id: 1,
          name: "父节点",
          children: [{ id: 11, name: "子节点11" }],
        },
      ],
    });
    mountVue(() => createApp({ render: () => h(TreeTable) }));
    await nextTick();

    treeApi.setRadioRowKey(11);
    expect(treeApi.radioRowKey.value).toBe(11);
    expect(treeApi.radioRow.value).toBeNull();
    expect(treeApi.getRadioRow()).toBeNull();

    treeApi.expandAllTreeNodes();
    await nextTick();
    const treeGrid = treeApi.getGrid()!;
    expect(treeApi.radioRow.value).toEqual(treeGrid.getRadioRow());
    expect(treeApi.getRadioRow()).toEqual(treeGrid.getRadioRow());
    expect(treeApi.getRadioRow()?.id).toBe(11);
  });

  it("guards legacy boolean second argument in setSelectedRowKeys against silent selection inversion", async () => {
    const warnSpy = vi.spyOn(console, "warn").mockImplementation(() => {});
    try {
      const [Table, tableApi] = useTable<EmployeeRow>({
        rowKey: "id",
        showCheckbox: true,
        columns: [{ field: "name", title: "姓名", width: 120 }],
        data: [
          { id: 1, name: "张伟", role: "架构师" },
          { id: 2, name: "李娜", role: "前端" },
          { id: 3, name: "王强", role: "后端" },
        ],
      });
      mountVue(() => createApp({ render: () => h(Table) }));
      await nextTick();

      // 默认全量覆盖
      tableApi.setSelectedRowKeys([1, 2]);
      expect(tableApi.getSelectedRowKeys()).toEqual([1, 2]);
      expect(warnSpy).toHaveBeenCalledTimes(0);

      // 旧版 JS 调用 setSelectedRowKeys([1], false)：取消勾选 1 而非覆盖选中 1，并给出迁移警告
      tableApi.setSelectedRowKeys([1], false as never);
      expect(tableApi.getSelectedRowKeys()).toEqual([2]);
      expect(warnSpy).toHaveBeenCalledTimes(1);
      expect(String(warnSpy.mock.calls[0]?.[0] ?? "")).toContain("toggleRowsSelection");

      // 旧版 JS 调用 setSelectedRowKeys([3], true)：保留 2 并追加勾选 3
      tableApi.setSelectedRowKeys([3], true as never);
      expect(tableApi.getSelectedRowKeys()).toEqual([2, 3]);
      expect(warnSpy).toHaveBeenCalledTimes(2);

      // 新 API：增量追加 { clearSelection: false } 与批量取消 toggleRowsSelection
      tableApi.setSelectedRowKeys([1], { clearSelection: false });
      expect(tableApi.getSelectedRowKeys()).toEqual([2, 3, 1]);
      tableApi.toggleRowsSelection([2, 3], false);
      expect(tableApi.getSelectedRowKeys()).toEqual([1]);
      // 新 API 默认覆盖
      tableApi.setSelectedRowKeys([3]);
      expect(tableApi.getSelectedRowKeys()).toEqual([3]);
      expect(warnSpy).toHaveBeenCalledTimes(2);
    } finally {
      warnSpy.mockRestore();
    }
  });

  it("invalidates Vue radioRow cache consistently on collapseAllGroups, expandAllGroups, and toggleGroup (R3)", async () => {
    interface SimpleRow {
      id: number;
      name: string;
    }

    // 1. defaultExpandAll: true -> 预先读取缓存，再验证 collapseAllGroups / expandAllGroups / toggleGroup
    const expandAllEvents: Array<{
      expanded: boolean;
      expandedGroupKeys: ReadonlyArray<string | number>;
      radioRowIdInCallback: number | null;
    }> = [];
    const [ExpandedTable, expandedApi] = useTable<SimpleRow>({
      rowKey: "id",
      showRadio: true,
      grouping: { fields: ["name"], defaultExpandAll: true },
      columns: [{ field: "name", title: "名称" }],
      data: [
        { id: 1, name: "B" },
        { id: 2, name: "A" },
      ],
    });
    mountVue(() =>
      createApp({
        render: () =>
          h(ExpandedTable, {
            onGroupExpandChange: (payload) => {
              expandAllEvents.push({
                expanded: payload.expanded,
                expandedGroupKeys: payload.expandedGroupKeys,
                radioRowIdInCallback: expandedApi.radioRow.value?.id ?? null,
              });
            },
          }),
      }),
    );
    await nextTick();

    const expandedGrid = expandedApi.getGrid()!;
    expandedApi.setRadioRowKey(1);
    // 预先读取建立 computed 缓存
    expect(expandedApi.radioRowKey.value).toBe(1);
    expect(expandedApi.radioRow.value?.id).toBe(1);
    expect(expandedApi.getRadioRow()?.id).toBe(1);

    // 全部折叠后，radioRowKey 保持不变，radioRow.value / getRadioRow() 同步更新为 null
    expandedGrid.collapseAllGroups();
    await nextTick();
    expect(expandedApi.radioRowKey.value).toBe(1);
    expect(expandedApi.radioRow.value).toBeNull();
    expect(expandedApi.getRadioRow()).toBeNull();
    expect(expandedApi.radioRow.value).toEqual(expandedGrid.getRadioRow());
    expect(expandAllEvents).toHaveLength(1);
    expect(expandAllEvents[0]?.radioRowIdInCallback).toBeNull();

    // 全部展开后，radioRow.value / getRadioRow() 同步恢复为行 1
    expandedGrid.expandAllGroups();
    await nextTick();
    expect(expandedApi.radioRowKey.value).toBe(1);
    expect(expandedApi.radioRow.value).toEqual(expandedGrid.getRadioRow());
    expect(expandedApi.getRadioRow()).toEqual(expandedGrid.getRadioRow());
    expect(expandedApi.getRadioRow()?.id).toBe(1);
    expect(expandAllEvents).toHaveLength(2);
    expect(expandAllEvents[1]?.radioRowIdInCallback).toBe(1);

    // 单组切换：折叠包含主键 1 的分组 B，再展开分组 B
    const groupKeyB = expandAllEvents[1]!.expandedGroupKeys.find((k) => String(k).endsWith("B"));
    expect(groupKeyB).toBeDefined();
    expandedGrid.toggleGroup(groupKeyB!, false);
    await nextTick();
    expect(expandedApi.radioRowKey.value).toBe(1);
    expect(expandedApi.radioRow.value).toBeNull();
    expect(expandedApi.getRadioRow()).toBeNull();
    expect(expandedApi.radioRow.value).toEqual(expandedGrid.getRadioRow());
    expect(expandAllEvents).toHaveLength(3);
    expect(expandAllEvents[2]?.radioRowIdInCallback).toBeNull();

    expandedGrid.toggleGroup(groupKeyB!, true);
    await nextTick();
    expect(expandedApi.radioRowKey.value).toBe(1);
    expect(expandedApi.radioRow.value).toEqual(expandedGrid.getRadioRow());
    expect(expandedApi.getRadioRow()).toEqual(expandedGrid.getRadioRow());
    expect(expandedApi.getRadioRow()?.id).toBe(1);
    expect(expandAllEvents).toHaveLength(4);
    expect(expandAllEvents[3]?.radioRowIdInCallback).toBe(1);

    // 2. defaultExpandAll: false -> 预先读取 null 缓存，再 expandAllGroups 恢复为行 1
    const [CollapsedTable, collapsedApi] = useTable<SimpleRow>({
      rowKey: "id",
      showRadio: true,
      grouping: { fields: ["name"], defaultExpandAll: false },
      columns: [{ field: "name", title: "名称" }],
      data: [
        { id: 1, name: "B" },
        { id: 2, name: "A" },
      ],
    });
    mountVue(() => createApp({ render: () => h(CollapsedTable) }));
    await nextTick();

    const collapsedGrid = collapsedApi.getGrid()!;
    collapsedApi.setRadioRowKey(1);
    expect(collapsedApi.radioRowKey.value).toBe(1);
    expect(collapsedApi.radioRow.value).toBeNull();
    expect(collapsedApi.getRadioRow()).toBeNull();

    collapsedGrid.expandAllGroups();
    await nextTick();
    expect(collapsedApi.radioRowKey.value).toBe(1);
    expect(collapsedApi.radioRow.value).toEqual(collapsedGrid.getRadioRow());
    expect(collapsedApi.getRadioRow()).toEqual(collapsedGrid.getRadioRow());
    expect(collapsedApi.getRadioRow()?.id).toBe(1);
  });

  it("fires sync and default watchers exactly once on effective selection change and zero times on no-op repeat (R4)", async () => {
    interface SimpleRow {
      id: number;
      name: string;
    }

    const checkboxSnapshots: Array<{
      keys: ReadonlyArray<string | number>;
      count: number;
      rowIds: number[];
    }> = [];
    const [Table, tableApi] = useTable<SimpleRow>({
      rowKey: "id",
      showCheckbox: true,
      columns: [{ field: "name", title: "名称", filter: true }],
      data: [
        { id: 1, name: "B" },
        { id: 2, name: "A" },
      ],
    });

    mountVue(() =>
      createApp({
        render: () =>
          h(Table, {
            onCheckboxChange: () => {
              checkboxSnapshots.push({
                keys: [...tableApi.selectedKeys.value],
                count: tableApi.selectedCount.value,
                rowIds: tableApi.selectedRows.value.map((r) => r.id),
              });
            },
          }),
      }),
    );
    await nextTick();

    let syncWatchCalls = 0;
    let defaultWatchCalls = 0;
    const stopSync = watch(
      () => tableApi.selectedKeys.value,
      () => {
        syncWatchCalls += 1;
      },
      { flush: "sync" },
    );
    const stopDefault = watch(
      () => tableApi.selectedKeys.value,
      () => {
        defaultWatchCalls += 1;
      },
    );

    try {
      // 首次勾选 [1]：同步 watch 精确 1 次、默认 watch 精确 1 次、checkbox-change 精确 1 次且回调内立即可读最新值
      tableApi.setSelectedRowKeys([1]);
      await nextTick();
      expect(syncWatchCalls).toBe(1);
      expect(defaultWatchCalls).toBe(1);
      expect(checkboxSnapshots).toEqual([{ keys: [1], count: 1, rowIds: [1] }]);

      // 重复设置相同集合 [1]：同步 watch 0 次、默认 watch 0 次、checkbox-change 0 次，且缓存引用保持不变
      const prevKeysRef = tableApi.selectedKeys.value;
      tableApi.setSelectedRowKeys([1]);
      await nextTick();
      expect(syncWatchCalls).toBe(1);
      expect(defaultWatchCalls).toBe(1);
      expect(checkboxSnapshots).toHaveLength(1);
      expect(Object.is(tableApi.selectedKeys.value, prevKeysRef)).toBe(true);
    } finally {
      stopSync();
      stopDefault();
    }
  });

  it("keeps Vue and Grid selected/radio rows synchronized inside row-change, paste, and after nextTick (R5)", async () => {
    interface SimpleRow {
      id: number;
      name: string;
    }

    const dispatchPaste = (rootEl: HTMLElement, text: string): void => {
      rootEl.focus();
      const pasteEvent = new Event("paste", { bubbles: true, cancelable: true });
      Object.defineProperty(pasteEvent, "clipboardData", {
        value: {
          getData: (type: string) => (type === "text/plain" ? text : ""),
        },
      });
      document.dispatchEvent(pasteEvent);
    };

    // 1. 单行粘贴：先预热 Vue computed 缓存，再粘贴 NEW，验证 row-change / paste 回调内与 nextTick 后两端一致
    const singleRowChangeSnapshots: Array<{
      payloadName: string;
      vueSelectedName: string | undefined;
      gridSelectedName: string | undefined;
      vueRadioName: string | undefined;
      gridRadioName: string | undefined;
    }> = [];
    const singlePasteSnapshots: Array<{
      vueSelectedName: string | undefined;
      gridSelectedName: string | undefined;
      vueRadioName: string | undefined;
      gridRadioName: string | undefined;
    }> = [];

    const [SingleTable, singleApi] = useTable<SimpleRow>({
      rowKey: "id",
      height: 320,
      columns: [{ field: "name", title: "Name", width: 160, sortable: true, filter: true }],
      data: [
        { id: 1, name: "B" },
        { id: 2, name: "A" },
      ],
      rangeSelection: true,
      clipboard: true,
      undoRedo: true,
      showCheckbox: true,
      showRadio: true,
    });

    const { host: singleHost } = mountVue(() =>
      createApp({
        render: () =>
          h(SingleTable, {
            onRowChange: (payload) => {
              const g = singleApi.getGrid()!;
              singleRowChangeSnapshots.push({
                payloadName: payload.row.name,
                vueSelectedName: singleApi.getSelectedRows()[0]?.name,
                gridSelectedName: g.getSelectedRows()[0]?.name,
                vueRadioName: singleApi.getRadioRow()?.name,
                gridRadioName: g.getRadioRow()?.name,
              });
            },
            onPaste: () => {
              const g = singleApi.getGrid()!;
              singlePasteSnapshots.push({
                vueSelectedName: singleApi.getSelectedRows()[0]?.name,
                gridSelectedName: g.getSelectedRows()[0]?.name,
                vueRadioName: singleApi.getRadioRow()?.name,
                gridRadioName: g.getRadioRow()?.name,
              });
            },
          }),
      }),
    );
    await nextTick();

    const singleGrid = singleApi.getGrid()!;
    singleApi.setSelectedRowKeys([1]);
    singleApi.setRadioRowKey(1);
    // 必须先读取两个 Vue getter，建立旧行 computed 缓存
    expect(singleApi.getSelectedRows()[0]?.name).toBe("B");
    expect(singleApi.getRadioRow()?.name).toBe("B");

    singleGrid.setSelectedRange({ startRow: 0, endRow: 0, startColId: "name", endColId: "name" });
    dispatchPaste(singleHost.querySelector<HTMLElement>(".ut-root")!, "NEW");

    expect(singleRowChangeSnapshots).toEqual([
      {
        payloadName: "NEW",
        vueSelectedName: "NEW",
        gridSelectedName: "NEW",
        vueRadioName: "NEW",
        gridRadioName: "NEW",
      },
    ]);
    expect(singlePasteSnapshots).toEqual([
      {
        vueSelectedName: "NEW",
        gridSelectedName: "NEW",
        vueRadioName: "NEW",
        gridRadioName: "NEW",
      },
    ]);

    await nextTick();
    expect(singleApi.getSelectedRowKeys()).toEqual([1]);
    expect(singleApi.getRadioRowKey()).toBe(1);
    expect(singleApi.getSelectedRows()[0]?.name).toBe("NEW");
    expect(singleGrid.getSelectedRows()[0]?.name).toBe("NEW");
    expect(singleApi.getRadioRow()?.name).toBe("NEW");
    expect(singleGrid.getRadioRow()?.name).toBe("NEW");

    // 2. 多行粘贴：每次 row-change 均能读到当前已写入行，paste 中能读到全部更新，且主键保持不变
    const multiRowChangeSnapshots: Array<{
      rowId: number;
      payloadName: string;
      vueSelectedNames: string[];
      gridSelectedNames: string[];
      vueRadioName: string | undefined;
      gridRadioName: string | undefined;
    }> = [];
    const multiPasteSnapshots: Array<{
      vueSelectedNames: string[];
      gridSelectedNames: string[];
      vueRadioName: string | undefined;
      gridRadioName: string | undefined;
    }> = [];

    const [MultiTable, multiApi] = useTable<SimpleRow>({
      rowKey: "id",
      height: 320,
      columns: [{ field: "name", title: "Name", width: 160, sortable: true, filter: true }],
      data: [
        { id: 1, name: "B" },
        { id: 2, name: "A" },
      ],
      rangeSelection: true,
      clipboard: true,
      undoRedo: true,
      showCheckbox: true,
      showRadio: true,
    });

    const { host: multiHost } = mountVue(() =>
      createApp({
        render: () =>
          h(MultiTable, {
            onRowChange: (payload) => {
              const g = multiApi.getGrid()!;
              multiRowChangeSnapshots.push({
                rowId: payload.row.id,
                payloadName: payload.row.name,
                vueSelectedNames: multiApi.getSelectedRows().map((r) => r.name),
                gridSelectedNames: g.getSelectedRows().map((r) => r.name),
                vueRadioName: multiApi.getRadioRow()?.name,
                gridRadioName: g.getRadioRow()?.name,
              });
            },
            onPaste: () => {
              const g = multiApi.getGrid()!;
              multiPasteSnapshots.push({
                vueSelectedNames: multiApi.getSelectedRows().map((r) => r.name),
                gridSelectedNames: g.getSelectedRows().map((r) => r.name),
                vueRadioName: multiApi.getRadioRow()?.name,
                gridRadioName: g.getRadioRow()?.name,
              });
            },
          }),
      }),
    );
    await nextTick();

    const multiGrid = multiApi.getGrid()!;
    multiApi.setSelectedRowKeys([1, 2]);
    multiApi.setRadioRowKey(2);
    expect(multiApi.getSelectedRows().map((r) => r.name)).toEqual(["B", "A"]);
    expect(multiApi.getRadioRow()?.name).toBe("A");

    multiGrid.setSelectedRange({ startRow: 0, endRow: 0, startColId: "name", endColId: "name" });
    dispatchPaste(multiHost.querySelector<HTMLElement>(".ut-root")!, "NEW1\nNEW2");

    expect(multiRowChangeSnapshots).toEqual([
      {
        rowId: 1,
        payloadName: "NEW1",
        vueSelectedNames: ["NEW1", "A"],
        gridSelectedNames: ["NEW1", "A"],
        vueRadioName: "A",
        gridRadioName: "A",
      },
      {
        rowId: 2,
        payloadName: "NEW2",
        vueSelectedNames: ["NEW1", "NEW2"],
        gridSelectedNames: ["NEW1", "NEW2"],
        vueRadioName: "NEW2",
        gridRadioName: "NEW2",
      },
    ]);
    expect(multiPasteSnapshots).toEqual([
      {
        vueSelectedNames: ["NEW1", "NEW2"],
        gridSelectedNames: ["NEW1", "NEW2"],
        vueRadioName: "NEW2",
        gridRadioName: "NEW2",
      },
    ]);

    await nextTick();
    expect(multiApi.getSelectedRowKeys()).toEqual([1, 2]);
    expect(multiApi.getRadioRowKey()).toBe(2);
    expect(multiApi.getSelectedRows().map((r) => r.name)).toEqual(["NEW1", "NEW2"]);
    expect(multiGrid.getSelectedRows().map((r) => r.name)).toEqual(["NEW1", "NEW2"]);
    expect(multiApi.getRadioRow()?.name).toBe("NEW2");
    expect(multiGrid.getRadioRow()?.name).toBe("NEW2");
  });

  it("keeps Vue and Grid selected/radio rows fresh inside row-change during undo/redo and search replace without extra full renders (R6)", async () => {
    interface SimpleRow {
      id: number;
      name: string;
    }

    const dispatchPaste = (rootEl: HTMLElement, text: string): void => {
      rootEl.focus();
      const pasteEvent = new Event("paste", { bubbles: true, cancelable: true });
      Object.defineProperty(pasteEvent, "clipboardData", {
        value: {
          getData: (type: string) => (type === "text/plain" ? text : ""),
        },
      });
      document.dispatchEvent(pasteEvent);
    };

    // 1. 撤销 -> 重做 -> 再次撤销：每次 row-change 回调内 payload、Grid 与 Vue 单选/多选值完全一致
    const historySnapshots: Array<{
      payloadName: string;
      vueSelectedName: string | undefined;
      gridSelectedName: string | undefined;
      vueRadioName: string | undefined;
      gridRadioName: string | undefined;
    }> = [];

    const [HistoryTable, historyApi] = useTable<SimpleRow>({
      rowKey: "id",
      height: 320,
      columns: [{ field: "name", title: "Name", width: 160, sortable: true, filter: true }],
      data: [
        { id: 1, name: "B" },
        { id: 2, name: "A" },
      ],
      rangeSelection: true,
      clipboard: true,
      undoRedo: true,
      showCheckbox: true,
      showRadio: true,
    });

    const { host: historyHost } = mountVue(() =>
      createApp({
        render: () =>
          h(HistoryTable, {
            onRowChange: (payload) => {
              const g = historyApi.getGrid()!;
              historySnapshots.push({
                payloadName: payload.row.name,
                vueSelectedName: historyApi.getSelectedRows()[0]?.name,
                gridSelectedName: g.getSelectedRows()[0]?.name,
                vueRadioName: historyApi.getRadioRow()?.name,
                gridRadioName: g.getRadioRow()?.name,
              });
            },
          }),
      }),
    );
    await nextTick();

    const historyGrid = historyApi.getGrid()!;
    historyApi.setSelectedRowKeys([1]);
    historyApi.setRadioRowKey(1);
    expect(historyApi.getSelectedRows()[0]?.name).toBe("B");
    expect(historyApi.getRadioRow()?.name).toBe("B");

    historyGrid.setSelectedRange({ startRow: 0, endRow: 0, startColId: "name", endColId: "name" });
    dispatchPaste(historyHost.querySelector<HTMLElement>(".ut-root")!, "NEW");
    historySnapshots.length = 0;

    // 撤销前预读缓存
    expect(historyApi.getSelectedRows()[0]?.name).toBe("NEW");
    expect(historyApi.getRadioRow()?.name).toBe("NEW");
    expect(historyApi.undo()).toBe(true);
    expect(historySnapshots).toEqual([
      {
        payloadName: "B",
        vueSelectedName: "B",
        gridSelectedName: "B",
        vueRadioName: "B",
        gridRadioName: "B",
      },
    ]);

    // 重做前预读缓存
    historySnapshots.length = 0;
    expect(historyApi.getSelectedRows()[0]?.name).toBe("B");
    expect(historyApi.getRadioRow()?.name).toBe("B");
    expect(historyApi.redo()).toBe(true);
    expect(historySnapshots).toEqual([
      {
        payloadName: "NEW",
        vueSelectedName: "NEW",
        gridSelectedName: "NEW",
        vueRadioName: "NEW",
        gridRadioName: "NEW",
      },
    ]);

    // 再次撤销前预读缓存
    historySnapshots.length = 0;
    expect(historyApi.getSelectedRows()[0]?.name).toBe("NEW");
    expect(historyApi.getRadioRow()?.name).toBe("NEW");
    expect(historyApi.undo()).toBe(true);
    expect(historySnapshots).toEqual([
      {
        payloadName: "B",
        vueSelectedName: "B",
        gridSelectedName: "B",
        vueRadioName: "B",
        gridRadioName: "B",
      },
    ]);

    // 2. search: true 单行 replaceActive 与多行 replaceAll：每次 row-change 均读到最新行，且批量替换不重复触发中途整表渲染
    const replaceSnapshots: Array<{
      rowId: number;
      payloadName: string;
      vueSelectedNames: string[];
      gridSelectedNames: string[];
      vueRadioName: string | undefined;
      gridRadioName: string | undefined;
      row0DomTextInCallback: string | undefined;
    }> = [];

    const [SearchTable, searchApi] = useTable<SimpleRow>({
      rowKey: "id",
      height: 320,
      columns: [{ field: "name", title: "Name", width: 160, sortable: true, filter: true }],
      data: [
        { id: 1, name: "B" },
        { id: 2, name: "B" },
        { id: 3, name: "A" },
      ],
      search: true,
      undoRedo: true,
      showCheckbox: true,
      showRadio: true,
    });

    const { host: searchHost } = mountVue(() =>
      createApp({
        render: () =>
          h(SearchTable, {
            onRowChange: (payload) => {
              const g = searchApi.getGrid()!;
              replaceSnapshots.push({
                rowId: payload.row.id,
                payloadName: payload.row.name,
                vueSelectedNames: searchApi.getSelectedRows().map((r) => r.name),
                gridSelectedNames: g.getSelectedRows().map((r) => r.name),
                vueRadioName: searchApi.getRadioRow()?.name,
                gridRadioName: g.getRadioRow()?.name,
                row0DomTextInCallback: searchHost
                  .querySelector<HTMLElement>(
                    ".ut-body .ut-row[data-row-index='0'] .ut-cell[data-col-id='name']",
                  )
                  ?.textContent?.trim(),
              });
            },
          }),
      }),
    );
    await nextTick();

    const searchGrid = searchApi.getGrid()!;
    searchApi.setSelectedRowKeys([1, 2]);
    searchApi.setRadioRowKey(1);
    expect(searchApi.getSelectedRows().map((r) => r.name)).toEqual(["B", "B"]);
    expect(searchApi.getRadioRow()?.name).toBe("B");

    // 2a. 单行替换 replaceActive
    searchGrid.find("B");
    expect(searchGrid.replaceActive("SINGLE")).toBe(true);
    expect(replaceSnapshots).toEqual([
      {
        rowId: 1,
        payloadName: "SINGLE",
        vueSelectedNames: ["SINGLE", "B"],
        gridSelectedNames: ["SINGLE", "B"],
        vueRadioName: "SINGLE",
        gridRadioName: "SINGLE",
        row0DomTextInCallback: "B",
      },
    ]);
    await nextTick();
    expect(searchApi.getSelectedRows().map((r) => r.name)).toEqual(["SINGLE", "B"]);
    expect(searchApi.getRadioRow()?.name).toBe("SINGLE");
    expect(
      searchHost
        .querySelector<HTMLElement>(
          ".ut-body .ut-row[data-row-index='0'] .ut-cell[data-col-id='name']",
        )
        ?.textContent?.trim(),
    ).toBe("SINGLE");

    // 2b. 多行替换 replaceAll（撤销回 B/B 后再整批替换为 NEW）
    expect(searchApi.undo()).toBe(true);
    await nextTick();
    replaceSnapshots.length = 0;
    searchApi.setRadioRowKey(2);
    expect(searchApi.getSelectedRows().map((r) => r.name)).toEqual(["B", "B"]);
    expect(searchApi.getRadioRow()?.name).toBe("B");

    searchGrid.find("B");
    expect(searchGrid.replaceAll("NEW")).toBe(2);
    expect(replaceSnapshots).toEqual([
      {
        rowId: 1,
        payloadName: "NEW",
        vueSelectedNames: ["NEW", "NEW"],
        gridSelectedNames: ["NEW", "NEW"],
        vueRadioName: "NEW",
        gridRadioName: "NEW",
        // 批量替换期间不中途同步重绘整表 DOM
        row0DomTextInCallback: "B",
      },
      {
        rowId: 2,
        payloadName: "NEW",
        vueSelectedNames: ["NEW", "NEW"],
        gridSelectedNames: ["NEW", "NEW"],
        vueRadioName: "NEW",
        gridRadioName: "NEW",
        row0DomTextInCallback: "B",
      },
    ]);
    await nextTick();
    expect(searchApi.getSelectedRows().map((r) => r.name)).toEqual(["NEW", "NEW"]);
    expect(searchGrid.getSelectedRows().map((r) => r.name)).toEqual(["NEW", "NEW"]);
    expect(searchApi.getRadioRow()?.name).toBe("NEW");
    expect(searchGrid.getRadioRow()?.name).toBe("NEW");
    expect(
      searchHost
        .querySelector<HTMLElement>(
          ".ut-body .ut-row[data-row-index='0'] .ut-cell[data-col-id='name']",
        )
        ?.textContent?.trim(),
    ).toBe("NEW");
    expect(
      searchHost
        .querySelector<HTMLElement>(
          ".ut-body .ut-row[data-row-index='1'] .ut-cell[data-col-id='name']",
        )
        ?.textContent?.trim(),
    ).toBe("NEW");
  });

  it("dispatches data and columns updates exactly once without duplicate watcher calls or unrelated setColumns triggers (R7)", async () => {
    interface SimpleRow {
      id: number;
      name: string;
    }

    const runSingleEntryCheck = async (
      trigger: (api: UTableApi<SimpleRow>, rows: SimpleRow[]) => void,
    ): Promise<void> => {
      const [Table, tableApi] = useTable<SimpleRow>({
        rowKey: "id",
        height: 320,
        columns: [{ field: "name", title: "Name", width: 160 }],
        data: [
          { id: 1, name: "B" },
          { id: 2, name: "A" },
        ],
        showCheckbox: true,
        showRadio: true,
      });

      mountVue(() => createApp({ render: () => h(Table) }));
      await nextTick();

      const grid = tableApi.getGrid()!;
      tableApi.setSelectedRowKeys([1]);
      await nextTick();

      let setDataCalls = 0;
      const origSetData = grid.setData.bind(grid);
      grid.setData = (rows) => {
        setDataCalls += 1;
        origSetData(rows);
      };

      let syncWatchCalls = 0;
      let defaultWatchCalls = 0;
      const stopSync = watch(
        () => tableApi.selectedKeys.value,
        () => {
          syncWatchCalls += 1;
        },
        { flush: "sync" },
      );
      const stopDefault = watch(
        () => tableApi.selectedKeys.value,
        () => {
          defaultWatchCalls += 1;
        },
      );

      try {
        trigger(tableApi, [{ id: 1, name: "Z" }]);
        await nextTick();

        expect(setDataCalls).toBe(1);
        expect(syncWatchCalls).toBeLessThanOrEqual(1);
        expect(defaultWatchCalls).toBeLessThanOrEqual(1);
        expect(tableApi.getSelectedRowKeys()).toEqual([1]);
        expect(grid.getSelectedRowKeys()).toEqual([1]);
        expect(tableApi.getSelectedRows()[0]?.name).toBe("Z");
        expect(grid.getSelectedRows()[0]?.name).toBe("Z");
      } finally {
        stopSync();
        stopDefault();
      }
    };

    // 1. 独立实例分别验证 tableApi.setData(rows) 与 tableApi.setData((prev) => rows)
    await runSingleEntryCheck((api, rows) => api.setData(rows));
    await runSingleEntryCheck((api, rows) => api.setData(() => rows));

    // 2. 验证 setColumns / setColumns((prev) => ...) 仅调用 1 次 grid.setColumns，且无关更新 0 次误触发
    const [ColTable, colApi] = useTable<SimpleRow>({
      rowKey: "id",
      height: 240,
      columns: [{ field: "name", title: "Name", width: 160 }],
      data: [{ id: 1, name: "B" }],
    });
    mountVue(() => createApp({ render: () => h(ColTable) }));
    await nextTick();

    const colGrid = colApi.getGrid()!;
    let setColumnsCalls = 0;
    const origSetColumns = colGrid.setColumns.bind(colGrid);
    colGrid.setColumns = (cols) => {
      setColumnsCalls += 1;
      origSetColumns(cols);
    };
    let colGridSetDataCalls = 0;
    const origColSetData = colGrid.setData.bind(colGrid);
    colGrid.setData = (rows) => {
      colGridSetDataCalls += 1;
      origColSetData(rows);
    };

    colApi.setColumns([{ field: "name", title: "姓名-1", width: 180 }]);
    await nextTick();
    expect(setColumnsCalls).toBe(1);

    colApi.setColumns((prev) => prev.map((c) => ({ ...c, title: "姓名-2", width: 200 })));
    await nextTick();
    expect(setColumnsCalls).toBe(2);

    // 无关的 setProps / setData（含函数式更新）不得误触发 grid.setColumns
    colApi.setProps({ stripe: true });
    colApi.setData([{ id: 1, name: "B2" }]);
    colApi.setProps((prev) => ({ theme: prev.theme === "dark" ? "light" : "dark" }));
    await nextTick();
    expect(setColumnsCalls).toBe(2);
    expect(colGridSetDataCalls).toBe(1);

    // 函数式 setData / setColumns 保持响应式同步且各仅下发 1 次
    colApi.setData((prev) => prev.map((r) => ({ ...r, name: "B3" })));
    colApi.setColumns((prev) => prev.map((c) => ({ ...c, title: "姓名-3", width: 220 })));
    await nextTick();
    expect(colGridSetDataCalls).toBe(2);
    expect(setColumnsCalls).toBe(3);
    expect(colApi.getData()[0]?.name).toBe("B3");

    // 3. 模板 :data 响应式更新、连续同 tick setData(A); setData(B)、setData(refRows) 与 reload()
    const templateRows = ref<SimpleRow[]>([{ id: 1, name: "Init" }]);
    const [TplTable, tplApi] = useTable<SimpleRow>({
      rowKey: "id",
      height: 220,
      columns: [{ field: "name", title: "Name", width: 160 }],
    });
    mountVue(() => createApp({ render: () => h(TplTable, { data: templateRows.value }) }));
    await nextTick();

    const tplGrid = tplApi.getGrid()!;
    let tplSetDataCalls = 0;
    const origTplSetData = tplGrid.setData.bind(tplGrid);
    tplGrid.setData = (rows) => {
      tplSetDataCalls += 1;
      origTplSetData(rows);
    };

    templateRows.value = [{ id: 1, name: "FromProp" }];
    await nextTick();
    expect(tplSetDataCalls).toBe(1);
    expect(tplApi.getData()[0]?.name).toBe("FromProp");

    // 连续同 tick setData(A); setData(B) + setData(refRows) + reload()
    let reloadCount = 0;
    const [FlowTable, flowApi] = useTable<SimpleRow>({
      rowKey: "id",
      height: 220,
      columns: [{ field: "name", title: "Name", width: 160 }],
      data: [{ id: 1, name: "Start" }],
      api: async () => {
        reloadCount += 1;
        return [{ id: 9, name: `Reload-${reloadCount}` }];
      },
      immediate: false,
    });
    mountVue(() => createApp({ render: () => h(FlowTable) }));
    await nextTick();

    const flowGrid = flowApi.getGrid()!;
    let flowSetDataCalls = 0;
    const origFlowSetData = flowGrid.setData.bind(flowGrid);
    flowGrid.setData = (rows) => {
      flowSetDataCalls += 1;
      origFlowSetData(rows);
    };

    flowApi.setData([{ id: 1, name: "A" }]);
    flowApi.setData([{ id: 1, name: "B" }]);
    await nextTick();
    expect(flowSetDataCalls).toBe(2);
    expect(flowApi.getData()[0]?.name).toBe("B");

    const refRows = ref<SimpleRow[]>([{ id: 2, name: "Ref-1" }]);
    flowApi.setData(refRows);
    await nextTick();
    expect(flowSetDataCalls).toBe(3);
    expect(flowApi.getData()[0]?.name).toBe("Ref-1");

    refRows.value = [{ id: 2, name: "Ref-2" }];
    await nextTick();
    expect(flowSetDataCalls).toBe(4);
    expect(flowApi.getData()[0]?.name).toBe("Ref-2");

    await flowApi.reload();
    await nextTick();
    expect(flowSetDataCalls).toBe(5);
    expect(flowApi.getData()[0]?.name).toBe("Reload-1");
  });

  it("restores latest API data immediately when template data prop is removed (R8)", async () => {
    interface SimpleRow {
      id: number;
      name: string;
    }
    const rows = (name: string): SimpleRow[] => [{ id: 1, name }];

    // 1. Ref 数据源：完整重放 5 步表格
    const refApiRows = ref<SimpleRow[]>(rows("A"));
    const refTplRows = ref<SimpleRow[] | undefined>(undefined);
    const [RefTable, refTableApi] = useTable<SimpleRow>({
      rowKey: "id",
      height: 240,
      columns: [{ field: "name", title: "Name", width: 120 }],
      data: refApiRows,
      showCheckbox: true,
    });
    mountVue(() =>
      createApp({
        render: () => h(RefTable, { data: refTplRows.value }),
      }),
    );
    await nextTick();
    expect(refTableApi.getData().map((r) => r.name)).toEqual(["A"]);

    // 步骤 2：模板传入 B
    refTplRows.value = rows("B");
    await nextTick();
    expect(refTableApi.getData().map((r) => r.name)).toEqual(["B"]);

    // 步骤 3：模板生效期间 API 改为 C，表格仍显示 B
    refApiRows.value = rows("C");
    await nextTick();
    expect(refTableApi.getData().map((r) => r.name)).toEqual(["B"]);

    // 步骤 4：撤掉模板 data，立刻显示 C 且底层 setData 仅调用 1 次
    const refGrid = refTableApi.getGrid()!;
    let refSetDataCalls = 0;
    const origRefSetData = refGrid.setData.bind(refGrid);
    refGrid.setData = (nextRows) => {
      refSetDataCalls += 1;
      origRefSetData(nextRows);
    };

    refTplRows.value = undefined;
    await nextTick();
    expect(refTableApi.getData().map((r) => r.name)).toEqual(["C"]);
    expect(refSetDataCalls).toBe(1);

    // 步骤 5：API 改为 D，后续响应式更新仍正常生效
    refApiRows.value = rows("D");
    await nextTick();
    expect(refTableApi.getData().map((r) => r.name)).toEqual(["D"]);
    expect(refSetDataCalls).toBe(2);

    // 2. Getter 数据源：完整重放 5 步
    const getterRaw = ref<SimpleRow[]>(rows("A"));
    const getterTplRows = ref<SimpleRow[] | undefined>(undefined);
    const [GetterTable, getterTableApi] = useTable<SimpleRow>({
      rowKey: "id",
      height: 240,
      columns: [{ field: "name", title: "Name", width: 120 }],
      data: () => getterRaw.value,
      showCheckbox: true,
    });
    mountVue(() =>
      createApp({
        render: () => h(GetterTable, { data: getterTplRows.value }),
      }),
    );
    await nextTick();
    expect(getterTableApi.getData().map((r) => r.name)).toEqual(["A"]);

    getterTplRows.value = rows("B");
    await nextTick();
    expect(getterTableApi.getData().map((r) => r.name)).toEqual(["B"]);

    getterRaw.value = rows("C");
    await nextTick();
    expect(getterTableApi.getData().map((r) => r.name)).toEqual(["B"]);

    const getterGrid = getterTableApi.getGrid()!;
    let getterSetDataCalls = 0;
    const origGetterSetData = getterGrid.setData.bind(getterGrid);
    getterGrid.setData = (nextRows) => {
      getterSetDataCalls += 1;
      origGetterSetData(nextRows);
    };

    getterTplRows.value = undefined;
    await nextTick();
    expect(getterTableApi.getData().map((r) => r.name)).toEqual(["C"]);
    expect(getterSetDataCalls).toBe(1);

    getterRaw.value = rows("D");
    await nextTick();
    expect(getterTableApi.getData().map((r) => r.name)).toEqual(["D"]);
    expect(getterSetDataCalls).toBe(2);

    // 3. 普通数组数据源 + 模板 columns 撤回恢复 API 最新列
    const plainTplRows = ref<SimpleRow[] | undefined>(undefined);
    const plainTplCols = ref<VueColumnDef<SimpleRow>[] | undefined>(undefined);
    const apiColsRef = ref<VueColumnDef<SimpleRow>[]>([{ field: "name", title: "ColA", width: 120 }]);
    const [PlainTable, plainTableApi] = useTable<SimpleRow>({
      rowKey: "id",
      height: 240,
      columns: apiColsRef,
      data: rows("A"),
      showCheckbox: true,
    });
    mountVue(() =>
      createApp({
        render: () =>
          h(PlainTable, {
            data: plainTplRows.value,
            columns: plainTplCols.value,
          }),
      }),
    );
    await nextTick();
    expect(plainTableApi.getData().map((r) => r.name)).toEqual(["A"]);

    plainTplRows.value = rows("B");
    plainTplCols.value = [{ field: "name", title: "ColB", width: 140 }];
    await nextTick();
    expect(plainTableApi.getData().map((r) => r.name)).toEqual(["B"]);

    plainTableApi.setData(rows("C"));
    apiColsRef.value = [{ field: "name", title: "ColC", width: 160 }];
    await nextTick();
    // 最后写入生效：setData("C") 立即覆盖模板 B；列仍保持模板 ColB
    expect(plainTableApi.getData().map((r) => r.name)).toEqual(["C"]);

    // 模板再次传入新值后重新覆盖为 B2
    plainTplRows.value = rows("B2");
    await nextTick();
    expect(plainTableApi.getData().map((r) => r.name)).toEqual(["B2"]);

    const plainGrid = plainTableApi.getGrid()!;
    let plainSetDataCalls = 0;
    const origPlainSetData = plainGrid.setData.bind(plainGrid);
    plainGrid.setData = (nextRows) => {
      plainSetDataCalls += 1;
      origPlainSetData(nextRows);
    };
    let lastPlainColTitle: string | undefined;
    const origPlainSetCols = plainGrid.setColumns.bind(plainGrid);
    plainGrid.setColumns = (nextCols) => {
      lastPlainColTitle = nextCols.find((c) => c.field === "name")?.title;
      origPlainSetCols(nextCols);
    };

    plainTplRows.value = undefined;
    plainTplCols.value = undefined;
    await nextTick();
    expect(plainTableApi.getData().map((r) => r.name)).toEqual(["C"]);
    expect(plainSetDataCalls).toBe(1);
    expect(lastPlainColTitle).toBe("ColC");

    plainTableApi.setData(rows("D"));
    await nextTick();
    expect(plainTableApi.getData().map((r) => r.name)).toEqual(["D"]);
    expect(plainSetDataCalls).toBe(2);
  });

  it("keeps data and columns watchers alive after caller child component unmounts and cleans them up on table unmount (R9)", async () => {
    interface SimpleRow {
      id: number;
      name: string;
    }
    const rows = (name: string): SimpleRow[] => [{ id: 1, name }];

    // 1. 数据 Ref：独立可卸载子组件在 onMounted 绑定，子组件卸载后仍更新，表格卸载后停止
    const dataSource = ref<SimpleRow[]>(rows("FromChild"));
    const showDataChild = ref(true);
    const [DataTable, dataApi] = useTable<SimpleRow>({
      rowKey: "id",
      height: 240,
      columns: [{ field: "name", title: "Name", width: 120 }],
      data: rows("Init"),
    });

    const DataChildBinder = defineComponent({
      name: "DataChildBinder",
      setup() {
        onMounted(() => {
          dataApi.setData(dataSource);
        });
        return () => h("span", { class: "data-child" }, "child");
      },
    });

    const { app: dataApp } = mountVue(() =>
      createApp({
        render: () =>
          h("div", [h(DataTable), showDataChild.value ? h(DataChildBinder) : null]),
      }),
    );
    await nextTick();
    expect(dataApi.getData().map((r) => r.name)).toEqual(["FromChild"]);

    const dataGrid = dataApi.getGrid()!;
    let dataSetCalls = 0;
    const origDataSet = dataGrid.setData.bind(dataGrid);
    dataGrid.setData = (nextRows) => {
      dataSetCalls += 1;
      origDataSet(nextRows);
    };

    // 仅卸载子组件，保持表格挂载
    showDataChild.value = false;
    await nextTick();

    dataSource.value = rows("AfterChildUnmount");
    await nextTick();
    expect(dataApi.getData().map((r) => r.name)).toEqual(["AfterChildUnmount"]);
    expect(dataSetCalls).toBe(1);

    // 表格卸载后再更新 Ref，原 grid.setData 调用次数为 0
    dataApp.unmount();
    mountedApps.pop();
    dataSetCalls = 0;
    dataSource.value = rows("AfterTableUnmount");
    await nextTick();
    expect(dataSetCalls).toBe(0);

    // 2. 列 Ref：子组件卸载与外部 effectScope 停止后均持续有效，表格卸载后停止
    const colSource = ref<VueColumnDef<SimpleRow>[]>([
      { field: "name", title: "FromChildCol", width: 120 },
    ]);
    const showColChild = ref(true);
    const [ColTable, colApi] = useTable<SimpleRow>({
      rowKey: "id",
      height: 240,
      columns: [{ field: "id", title: "InitCol", width: 120 }],
      data: rows("Row1"),
    });

    const ColChildBinder = defineComponent({
      name: "ColChildBinder",
      setup() {
        onMounted(() => {
          colApi.setColumns(colSource);
        });
        return () => h("span", { class: "col-child" }, "col-child");
      },
    });

    const { app: colApp } = mountVue(() =>
      createApp({
        render: () =>
          h("div", [h(ColTable), showColChild.value ? h(ColChildBinder) : null]),
      }),
    );
    await nextTick();
    const colGrid = colApi.getGrid()!;
    expect(colGrid.getColumnState().map((c) => c.id)).toEqual(["name"]);

    let colSetCalls = 0;
    let lastColTitle: string | undefined;
    const origColSet = colGrid.setColumns.bind(colGrid);
    colGrid.setColumns = (nextCols) => {
      colSetCalls += 1;
      lastColTitle = nextCols.find((c) => c.field === "name")?.title;
      origColSet(nextCols);
    };

    showColChild.value = false;
    await nextTick();

    colSource.value = [{ field: "name", title: "AfterChildCol", width: 140 }];
    await nextTick();
    expect(colSetCalls).toBe(1);
    expect(lastColTitle).toBe("AfterChildCol");

    // 独立 effectScope 绑定并在停止后继续更新
    const scopedColSource = ref<VueColumnDef<SimpleRow>[]>([
      { field: "name", title: "FromScopeCol", width: 150 },
    ]);
    const extScope = effectScope(true);
    extScope.run(() => {
      colApi.setColumns(scopedColSource);
    });
    await nextTick();
    extScope.stop();
    colSetCalls = 0;

    scopedColSource.value = [{ field: "name", title: "AfterScopeStopCol", width: 160 }];
    await nextTick();
    expect(colSetCalls).toBe(1);
    expect(lastColTitle).toBe("AfterScopeStopCol");

    // 表格卸载后再更新列 Ref，原 grid.setColumns 调用次数为 0
    colApp.unmount();
    mountedApps.pop();
    colSetCalls = 0;
    scopedColSource.value = [{ field: "name", title: "AfterTableUnmountCol", width: 170 }];
    await nextTick();
    expect(colSetCalls).toBe(0);
  });

  it("unbinds old data and columns watchers when explicitly cleared via setData/setColumns undefined (R10)", async () => {
    interface SimpleRow {
      id: number;
      name: string;
    }
    const rows = (name: string): SimpleRow[] => [{ id: 1, name }];

    const oldDataRef = ref<SimpleRow[]>(rows("InitData"));
    const oldColsRef = ref<VueColumnDef<SimpleRow>[]>([
      { field: "name", title: "InitCol", width: 120 },
    ]);
    const [Table, tableApi] = useTable<SimpleRow>({
      rowKey: "id",
      height: 240,
      columns: oldColsRef,
      data: oldDataRef,
    });
    mountVue(() => createApp({ render: () => h(Table) }));
    await nextTick();

    const grid = tableApi.getGrid()!;
    let setDataCalls = 0;
    const origSetData = grid.setData.bind(grid);
    grid.setData = (nextRows) => {
      setDataCalls += 1;
      origSetData(nextRows);
    };
    let setColumnsCalls = 0;
    let lastColTitle: string | undefined;
    const origSetColumns = grid.setColumns.bind(grid);
    grid.setColumns = (nextCols) => {
      setColumnsCalls += 1;
      lastColTitle = nextCols.find((c) => c.field === "name")?.title;
      origSetColumns(nextCols);
    };

    // 1. 仅修改主题等无关配置时，原数据与列监听继续生效
    tableApi.setProps({ theme: "dark" });
    await nextTick();
    oldDataRef.value = rows("StillActiveData");
    oldColsRef.value = [{ field: "name", title: "StillActiveCol", width: 130 }];
    await nextTick();
    expect(setDataCalls).toBe(1);
    expect(setColumnsCalls).toBe(1);
    expect(tableApi.getData().map((r) => r.name)).toEqual(["StillActiveData"]);
    expect(lastColTitle).toBe("StillActiveCol");

    // 2. 显式清除 data / columns 为 undefined 后，修改旧 Ref 底层调用次数为 0
    tableApi.setData(undefined);
    tableApi.setColumns(undefined);
    await nextTick();
    setDataCalls = 0;
    setColumnsCalls = 0;

    oldDataRef.value = rows("ObsoleteData");
    oldColsRef.value = [{ field: "name", title: "ObsoleteCol", width: 140 }];
    await nextTick();
    expect(setDataCalls).toBe(0);
    expect(setColumnsCalls).toBe(0);
    expect(tableApi.getData().map((r) => r.name)).toEqual(["StillActiveData"]);
    expect(lastColTitle).toBe("StillActiveCol");

    // 3. 重新绑定新 Ref 后，只有新来源能更新表格
    const newDataRef = ref<SimpleRow[]>(rows("NewData-1"));
    const newColsRef = ref<VueColumnDef<SimpleRow>[]>([
      { field: "name", title: "NewCol-1", width: 150 },
    ]);
    tableApi.setData(newDataRef);
    tableApi.setColumns(newColsRef);
    await nextTick();
    setDataCalls = 0;
    setColumnsCalls = 0;

    oldDataRef.value = rows("OldAgain");
    oldColsRef.value = [{ field: "name", title: "OldColAgain", width: 160 }];
    await nextTick();
    expect(setDataCalls).toBe(0);
    expect(setColumnsCalls).toBe(0);

    newDataRef.value = rows("NewData-2");
    newColsRef.value = [{ field: "name", title: "NewCol-2", width: 170 }];
    await nextTick();
    expect(setDataCalls).toBe(1);
    expect(setColumnsCalls).toBe(1);
    expect(tableApi.getData().map((r) => r.name)).toEqual(["NewData-2"]);
    expect(lastColTitle).toBe("NewCol-2");
  });

  it("avoids redundant selectedKeys sync notifications on bulk paste when keys stay unchanged, and notifies when checkable changes (R11)", async () => {
    const dispatchPaste = (rootEl: HTMLElement, text: string): void => {
      rootEl.focus();
      const pasteEvent = new Event("paste", { bubbles: true, cancelable: true });
      Object.defineProperty(pasteEvent, "clipboardData", {
        value: {
          getData: (type: string) => (type === "text/plain" ? text : ""),
        },
      });
      document.dispatchEvent(pasteEvent);
    };

    // 1. 50 行全选 + 同步监听 selectedKeys + 粘贴 50 行新名称（主键与 checkable 不变）
    interface BulkRow {
      id: number;
      name: string;
    }
    const initialRows: BulkRow[] = Array.from({ length: 50 }, (_, idx) => ({
      id: idx + 1,
      name: `Row-${idx + 1}`,
    }));
    const rowChangeChecks: boolean[] = [];
    let pasteSelectedNames: string[] = [];

    const [BulkTable, bulkApi] = useTable<BulkRow>({
      rowKey: "id",
      height: 360,
      columns: [{ field: "name", title: "Name", width: 160 }],
      data: initialRows,
      rangeSelection: true,
      clipboard: true,
      showCheckbox: true,
    });

    const { host: bulkHost } = mountVue(() =>
      createApp({
        render: () =>
          h(BulkTable, {
            onRowChange: (payload) => {
              const g = bulkApi.getGrid()!;
              const vueRow = bulkApi.getSelectedRows().find((r) => r.id === payload.row.id);
              const gridRow = g.getSelectedRows().find((r) => r.id === payload.row.id);
              rowChangeChecks.push(
                vueRow?.name === payload.row.name && gridRow?.name === payload.row.name,
              );
            },
            onPaste: () => {
              pasteSelectedNames = bulkApi.getSelectedRows().map((r) => r.name);
            },
          }),
      }),
    );
    await nextTick();

    const bulkGrid = bulkApi.getGrid()!;
    bulkApi.toggleAllSelection(true);
    await nextTick();
    // 预热 selectedKeys 与 selectedRows 缓存
    expect(bulkApi.selectedKeys.value).toHaveLength(50);
    expect(bulkApi.getSelectedRows()).toHaveLength(50);

    let syncKeyWatchCalls = 0;
    const stopBulkWatch = watch(
      bulkApi.selectedKeys,
      () => {
        syncKeyWatchCalls += 1;
      },
      { flush: "sync" },
    );

    try {
      const pastedNames = Array.from({ length: 50 }, (_, idx) => `Pasted-${idx + 1}`);
      bulkGrid.setSelectedRange({
        startRow: 0,
        endRow: 0,
        startColId: "name",
        endColId: "name",
      });
      dispatchPaste(bulkHost.querySelector<HTMLElement>(".ut-root")!, pastedNames.join("\n"));

      expect(syncKeyWatchCalls).toBe(0);
      expect(rowChangeChecks).toHaveLength(50);
      expect(rowChangeChecks.every(Boolean)).toBe(true);
      expect(pasteSelectedNames).toEqual(pastedNames);
      expect(bulkApi.selectedKeys.value).toEqual(
        Array.from({ length: 50 }, (_, idx) => idx + 1),
      );
    } finally {
      stopBulkWatch();
    }

    // 2. 修改影响 checkable 的字段：使某行变为不可选并取消勾选，selectedKeys 同步监听正常触发
    interface CheckableRow {
      id: number;
      name: string;
      status: string;
    }
    const [CheckTable, checkApi] = useTable<CheckableRow>({
      rowKey: "id",
      height: 240,
      columns: [
        { field: "name", title: "Name", width: 120 },
        { field: "status", title: "Status", width: 120 },
      ],
      data: [
        { id: 1, name: "A", status: "open" },
        { id: 2, name: "B", status: "open" },
        { id: 3, name: "C", status: "open" },
      ],
      selection: {
        checkable: (row) => row.status !== "locked",
      },
      rangeSelection: true,
      clipboard: true,
      showCheckbox: true,
    });

    const { host: checkHost } = mountVue(() => createApp({ render: () => h(CheckTable) }));
    await nextTick();

    const checkGrid = checkApi.getGrid()!;
    checkApi.toggleAllSelection(true);
    await nextTick();
    expect(checkApi.selectedKeys.value).toEqual([1, 2, 3]);

    const notifiedKeys: Array<Array<string | number>> = [];
    const stopCheckWatch = watch(
      checkApi.selectedKeys,
      (keys) => {
        notifiedKeys.push([...keys]);
      },
      { flush: "sync" },
    );

    try {
      checkGrid.setSelectedRange({
        startRow: 1,
        endRow: 1,
        startColId: "status",
        endColId: "status",
      });
      dispatchPaste(checkHost.querySelector<HTMLElement>(".ut-root")!, "locked");

      expect(notifiedKeys.length).toBeGreaterThanOrEqual(1);
      expect(notifiedKeys[notifiedKeys.length - 1]).toEqual([1, 3]);
      expect(checkApi.selectedKeys.value).toEqual([1, 3]);
      expect(checkApi.getSelectedRowKeys()).toEqual([1, 3]);
      expect(checkApi.getSelectedRows().map((r) => r.id)).toEqual([1, 3]);
    } finally {
      stopCheckWatch();
    }
  });

  it("keeps selectedKeys/radioRowKey and selectedRows/radioRow consistent inside flush: sync watchers (R12)", async () => {
    interface SimpleRow {
      id: number;
      name: string;
    }

    const createTwoRowTable = () => {
      const [Table, tableApi] = useTable<SimpleRow>({
        rowKey: "id",
        height: 240,
        columns: [{ field: "name", title: "Name", width: 120 }],
        data: [
          { id: 1, name: "Row-1" },
          { id: 2, name: "Row-2" },
        ],
        showCheckbox: true,
        showRadio: true,
        rangeSelection: true,
        clipboard: true,
      });
      const mounted = mountVue(() => createApp({ render: () => h(Table) }));
      return { tableApi, host: mounted.host };
    };

    // 1. 多选从 1 切到 2：sync 回调内 Vue 行、Grid 行与监听主键一致
    {
      const { tableApi } = createTwoRowTable();
      await nextTick();
      const grid = tableApi.getGrid()!;
      tableApi.setSelectedRowKeys([1]);
      expect(tableApi.getSelectedRows().map((r) => r.id)).toEqual([1]);

      const snapshots: Array<{
        keys: Array<string | number>;
        vueIds: number[];
        gridIds: number[];
      }> = [];
      const stop = watch(
        tableApi.selectedKeys,
        (keys) => {
          snapshots.push({
            keys: [...keys],
            vueIds: tableApi.getSelectedRows().map((r) => r.id),
            gridIds: grid.getSelectedRows().map((r) => r.id),
          });
        },
        { flush: "sync" },
      );
      try {
        tableApi.setSelectedRowKeys([2]);
      } finally {
        stop();
      }
      expect(snapshots).toEqual([{ keys: [2], vueIds: [2], gridIds: [2] }]);
    }

    // 2. 清空多选：sync 回调内三者均为 []
    {
      const { tableApi } = createTwoRowTable();
      await nextTick();
      const grid = tableApi.getGrid()!;
      tableApi.setSelectedRowKeys([1]);
      expect(tableApi.getSelectedRows().map((r) => r.id)).toEqual([1]);

      const snapshots: Array<{
        keys: Array<string | number>;
        vueIds: number[];
        gridIds: number[];
      }> = [];
      const stop = watch(
        tableApi.selectedKeys,
        (keys) => {
          snapshots.push({
            keys: [...keys],
            vueIds: tableApi.getSelectedRows().map((r) => r.id),
            gridIds: grid.getSelectedRows().map((r) => r.id),
          });
        },
        { flush: "sync" },
      );
      try {
        tableApi.clearSelection();
      } finally {
        stop();
      }
      expect(snapshots).toEqual([{ keys: [], vueIds: [], gridIds: [] }]);
    }

    // 3. 单选从 1 切到 2（监听 radioRowKey）：sync 回调内 Vue 行、Grid 行与监听主键一致
    {
      const { tableApi } = createTwoRowTable();
      await nextTick();
      const grid = tableApi.getGrid()!;
      tableApi.setRadioRowKey(1);
      expect(tableApi.getRadioRow()?.id).toBe(1);

      const snapshots: Array<{
        key: string | number | null;
        vueId: number | null;
        gridId: number | null;
      }> = [];
      const stop = watch(
        tableApi.radioRowKey,
        (key) => {
          snapshots.push({
            key,
            vueId: tableApi.getRadioRow()?.id ?? null,
            gridId: grid.getRadioRow()?.id ?? null,
          });
        },
        { flush: "sync" },
      );
      try {
        tableApi.setRadioRowKey(2);
      } finally {
        stop();
      }
      expect(snapshots).toEqual([{ key: 2, vueId: 2, gridId: 2 }]);
    }

    // 4. 反向监听 selectedRows / radioRow（flush: "sync"）读取主键也一致，且改普通字段保持 R11（selectedKeys 0 触发）
    {
      const { tableApi, host } = createTwoRowTable();
      await nextTick();
      const grid = tableApi.getGrid()!;
      tableApi.setSelectedRowKeys([1]);
      expect(tableApi.selectedKeys.value).toEqual([1]);
      expect(tableApi.getSelectedRowKeys()).toEqual([1]);

      const multiReverse: Array<{
        rowIds: number[];
        vueKeys: Array<string | number>;
        getterKeys: Array<string | number>;
        gridKeys: Array<string | number>;
      }> = [];
      const stopMultiReverse = watch(
        tableApi.selectedRows,
        (rows) => {
          multiReverse.push({
            rowIds: rows.map((r) => r.id),
            vueKeys: [...tableApi.selectedKeys.value],
            getterKeys: [...tableApi.getSelectedRowKeys()],
            gridKeys: [...grid.getSelectedRowKeys()],
          });
        },
        { flush: "sync" },
      );
      try {
        tableApi.setSelectedRowKeys([2]);
        tableApi.clearSelection();
      } finally {
        stopMultiReverse();
      }
      expect(multiReverse).toEqual([
        { rowIds: [2], vueKeys: [2], getterKeys: [2], gridKeys: [2] },
        { rowIds: [], vueKeys: [], getterKeys: [], gridKeys: [] },
      ]);

      tableApi.setRadioRowKey(1);
      expect(tableApi.radioRowKey.value).toBe(1);
      const radioReverse: Array<{
        rowId: number | null;
        vueKey: string | number | null;
        gridKey: string | number | null;
      }> = [];
      const stopRadioReverse = watch(
        tableApi.radioRow,
        (row) => {
          radioReverse.push({
            rowId: row?.id ?? null,
            vueKey: tableApi.radioRowKey.value,
            gridKey: grid.getRadioRowKey(),
          });
        },
        { flush: "sync" },
      );
      try {
        tableApi.setRadioRowKey(2);
        tableApi.clearRadio();
      } finally {
        stopRadioReverse();
      }
      expect(radioReverse).toEqual([
        { rowId: 2, vueKey: 2, gridKey: 2 },
        { rowId: null, vueKey: null, gridKey: null },
      ]);

      // 修改普通字段 name 时，selectedKeys 同步监听仍为 0 触发（保留 R11）
      tableApi.setSelectedRowKeys([1]);
      expect(tableApi.selectedKeys.value).toEqual([1]);
      expect(tableApi.getSelectedRows().map((r) => r.name)).toEqual(["Row-1"]);
      let keyWatchCalls = 0;
      const stopKeyWatch = watch(
        tableApi.selectedKeys,
        () => {
          keyWatchCalls += 1;
        },
        { flush: "sync" },
      );
      try {
        grid.setSelectedRange({
          startRow: 0,
          endRow: 0,
          startColId: "name",
          endColId: "name",
        });
        const rootEl = host.querySelector<HTMLElement>(".ut-root")!;
        rootEl.focus();
        const pasteEvent = new Event("paste", { bubbles: true, cancelable: true });
        Object.defineProperty(pasteEvent, "clipboardData", {
          value: { getData: (type: string) => (type === "text/plain" ? "Row-1-Edited" : "") },
        });
        document.dispatchEvent(pasteEvent);
        expect(keyWatchCalls).toBe(0);
        expect(tableApi.getSelectedRows().map((r) => r.name)).toEqual(["Row-1-Edited"]);
      } finally {
        stopKeyWatch();
      }
    }
  });

  it("preserves initial API data and columns sources when template props are passed on initial mount (R13)", async () => {
    interface SimpleRow {
      id: number;
      name: string;
    }
    const rows = (name: string): SimpleRow[] => [{ id: 1, name }];
    const cols = (title: string): VueColumnDef<SimpleRow>[] => [
      { field: "name", title, width: 120 },
    ];
    const getHeaderTitle = (host: HTMLElement): string =>
      host
        .querySelector<HTMLElement>('.ut-header-cell[data-col-id="name"] .ut-header-title')
        ?.textContent?.trim() ?? "";
    const flushFrame = (): Promise<void> => new Promise((r) => setTimeout(r, 32));

    // 1. 首次挂载同时传入模板 B/ColB 与 API A/ColA，更新 API 到 C/ColC，撤掉模板后立即显示 C/ColC，再更新到 D/ColD
    const apiRows = ref<SimpleRow[]>(rows("A"));
    const apiCols = ref<VueColumnDef<SimpleRow>[]>(cols("ColA"));
    const tplRows = ref<SimpleRow[] | undefined>(rows("B"));
    const tplCols = ref<VueColumnDef<SimpleRow>[] | undefined>(cols("ColB"));

    const [Table, tableApi] = useTable<SimpleRow>({
      rowKey: "id",
      height: 240,
      columns: apiCols,
      data: apiRows,
    });
    const { host } = mountVue(() =>
      createApp({
        render: () => h(Table, { data: tplRows.value, columns: tplCols.value }),
      }),
    );
    await nextTick();
    await flushFrame();
    expect(tableApi.getData().map((r) => r.name)).toEqual(["B"]);
    expect(getHeaderTitle(host)).toBe("ColB");

    apiRows.value = rows("C");
    apiCols.value = cols("ColC");
    await nextTick();
    await flushFrame();
    expect(tableApi.getData().map((r) => r.name)).toEqual(["B"]);
    expect(getHeaderTitle(host)).toBe("ColB");

    tplRows.value = undefined;
    tplCols.value = undefined;
    await nextTick();
    await flushFrame();
    expect(tableApi.getData().map((r) => r.name)).toEqual(["C"]);
    expect(getHeaderTitle(host)).toBe("ColC");

    apiRows.value = rows("D");
    apiCols.value = cols("ColD");
    await nextTick();
    await flushFrame();
    expect(tableApi.getData().map((r) => r.name)).toEqual(["D"]);
    expect(getHeaderTitle(host)).toBe("ColD");

    // 2. 分别只撤掉 data 或只撤掉 columns，另一项仍保持模板值
    const apiRows2 = ref<SimpleRow[]>(rows("A"));
    const apiCols2 = ref<VueColumnDef<SimpleRow>[]>(cols("ColA"));
    const tplRows2 = ref<SimpleRow[] | undefined>(rows("B"));
    const tplCols2 = ref<VueColumnDef<SimpleRow>[] | undefined>(cols("ColB"));

    const [Table2, tableApi2] = useTable<SimpleRow>({
      rowKey: "id",
      height: 240,
      columns: apiCols2,
      data: apiRows2,
    });
    const { host: host2 } = mountVue(() =>
      createApp({
        render: () => h(Table2, { data: tplRows2.value, columns: tplCols2.value }),
      }),
    );
    await nextTick();
    await flushFrame();

    apiRows2.value = rows("C");
    apiCols2.value = cols("ColC");
    await nextTick();

    // 仅撤掉 data：数据恢复为 C，列保持 ColB
    tplRows2.value = undefined;
    await nextTick();
    await flushFrame();
    expect(tableApi2.getData().map((r) => r.name)).toEqual(["C"]);
    expect(getHeaderTitle(host2)).toBe("ColB");

    // 重新启用模板 data 为 B2 并仅撤掉 columns：列恢复为 ColC，数据保持 B2
    tplRows2.value = rows("B2");
    tplCols2.value = undefined;
    await nextTick();
    await flushFrame();
    expect(tableApi2.getData().map((r) => r.name)).toEqual(["B2"]);
    expect(getHeaderTitle(host2)).toBe("ColC");

    apiCols2.value = cols("ColD");
    await nextTick();
    await flushFrame();
    expect(tableApi2.getData().map((r) => r.name)).toEqual(["B2"]);
    expect(getHeaderTitle(host2)).toBe("ColD");
  });

  it("deduplicates data and columns updates when template removal and API ref mutation happen in the same tick (R14)", async () => {
    interface SimpleRow {
      id: number;
      name: string;
    }
    const rows = (name: string, id = 1): SimpleRow[] => [{ id, name }];
    const cols = (title: string): VueColumnDef<SimpleRow>[] => [
      { field: "name", title, width: 120 },
    ];
    const getHeaderTitle = (host: HTMLElement): string =>
      host
        .querySelector<HTMLElement>('.ut-header-cell[data-col-id="name"] .ut-header-title')
        ?.textContent?.trim() ?? "";
    const flushFrame = (): Promise<void> => new Promise((r) => setTimeout(r, 32));

    const runSameTickCase = async (order: "template-first" | "api-first") => {
      const apiRows = ref<SimpleRow[]>(rows("A", 1));
      const apiCols = ref<VueColumnDef<SimpleRow>[]>(cols("ColA"));
      const tplRows = ref<SimpleRow[] | undefined>(undefined);
      const tplCols = ref<VueColumnDef<SimpleRow>[] | undefined>(undefined);

      const [Table, tableApi] = useTable<SimpleRow>({
        rowKey: "id",
        height: 240,
        columns: apiCols,
        data: apiRows,
        showCheckbox: true,
      });
      const { host } = mountVue(() =>
        createApp({
          render: () => h(Table, { data: tplRows.value, columns: tplCols.value }),
        }),
      );
      await nextTick();

      tplRows.value = rows("B", 1);
      tplCols.value = cols("ColB");
      await nextTick();
      await nextTick();
      tableApi.setSelectedRowKeys([1]);
      expect(tableApi.selectedKeys.value).toEqual([1]);

      const grid = tableApi.getGrid()!;
      let setDataCalls = 0;
      const origSetData = grid.setData.bind(grid);
      grid.setData = (nextRows) => {
        setDataCalls += 1;
        origSetData(nextRows);
      };
      let setColumnsCalls = 0;
      const origSetColumns = grid.setColumns.bind(grid);
      grid.setColumns = (nextCols) => {
        setColumnsCalls += 1;
        origSetColumns(nextCols);
      };
      let keyWatchCalls = 0;
      const stopKeyWatch = watch(
        tableApi.selectedKeys,
        () => {
          keyWatchCalls += 1;
        },
        { flush: "sync" },
      );

      try {
        if (order === "template-first") {
          tplRows.value = undefined;
          tplCols.value = undefined;
          apiRows.value = rows("C", 2);
          apiCols.value = cols("ColC");
        } else {
          apiRows.value = rows("C", 2);
          apiCols.value = cols("ColC");
          tplRows.value = undefined;
          tplCols.value = undefined;
        }
        await nextTick();
        await flushFrame();

        expect(setDataCalls).toBe(1);
        expect(setColumnsCalls).toBe(1);
        expect(keyWatchCalls).toBeLessThanOrEqual(1);
        expect(tableApi.getData().map((r) => r.name)).toEqual(["C"]);
        expect(getHeaderTitle(host)).toBe("ColC");
      } finally {
        stopKeyWatch();
      }

      // 分轮操作与连续命令式 setData 不丢失
      tplRows.value = rows("B2", 2);
      await nextTick();
      apiRows.value = rows("C2", 2);
      await nextTick();
      expect(tableApi.getData().map((r) => r.name)).toEqual(["B2"]);
      tplRows.value = undefined;
      await nextTick();
      expect(tableApi.getData().map((r) => r.name)).toEqual(["C2"]);

      setDataCalls = 0;
      tableApi.setData(rows("Imperative-1", 3));
      tableApi.setData(rows("Imperative-2", 4));
      await nextTick();
      expect(setDataCalls).toBe(2);
      expect(tableApi.getData().map((r) => r.name)).toEqual(["Imperative-2"]);
    };

    await runSameTickCase("template-first");
    await runSameTickCase("api-first");
  });

  it("applies last-write-wins consistently for both data and columns in setData/setColumns and restores API source on template removal (R15)", async () => {
    interface SimpleRow {
      id: number;
      name: string;
    }
    const rows = (name: string): SimpleRow[] => [{ id: 1, name }];
    const cols = (title: string): VueColumnDef<SimpleRow>[] => [
      { field: "name", title, width: 120 },
    ];
    const getHeaderTitle = (host: HTMLElement): string =>
      host
        .querySelector<HTMLElement>('.ut-header-cell[data-col-id="name"] .ut-header-title')
        ?.textContent?.trim() ?? "";
    const flushFrame = (): Promise<void> => new Promise((r) => setTimeout(r, 32));

    const modes = ["plain", "ref", "getter"] as const;
    for (const mode of modes) {
      const tplRows = ref<SimpleRow[] | undefined>(undefined);
      const tplCols = ref<VueColumnDef<SimpleRow>[] | undefined>(undefined);

      const [Table, tableApi] = useTable<SimpleRow>({
        rowKey: "id",
        height: 240,
        columns: cols("ColA"),
        data: rows("A"),
      });
      const { host } = mountVue(() =>
        createApp({
          render: () => h(Table, { data: tplRows.value, columns: tplCols.value }),
        }),
      );
      await nextTick();
      await flushFrame();
      expect(tableApi.getData().map((r) => r.name)).toEqual(["A"]);
      expect(getHeaderTitle(host)).toBe("ColA");

      // 启用模板 B / ColB
      tplRows.value = rows("B");
      tplCols.value = cols("ColB");
      await nextTick();
      await flushFrame();
      expect(tableApi.getData().map((r) => r.name)).toEqual(["B"]);
      expect(getHeaderTitle(host)).toBe("ColB");

      // 模板生效期间调用 setData / setColumns：最后写入立刻生效为 C / ColC
      const dynamicRowsRef = ref<SimpleRow[]>(rows("C"));
      const dynamicColsRef = ref<VueColumnDef<SimpleRow>[]>(cols("ColC"));
      if (mode === "plain") {
        tableApi.setData(rows("C"));
        tableApi.setColumns(cols("ColC"));
      } else if (mode === "ref") {
        tableApi.setData(dynamicRowsRef);
        tableApi.setColumns(dynamicColsRef);
      } else {
        tableApi.setData(() => dynamicRowsRef.value);
        tableApi.setColumns(() => dynamicColsRef.value);
      }
      await nextTick();
      await flushFrame();
      expect(tableApi.getData().map((r) => r.name)).toEqual(["C"]);
      expect(getHeaderTitle(host)).toBe("ColC");

      // 模板再次更新时按最新写入切换回 B2 / ColB2
      tplRows.value = rows("B2");
      tplCols.value = cols("ColB2");
      await nextTick();
      await flushFrame();
      expect(tableApi.getData().map((r) => r.name)).toEqual(["B2"]);
      expect(getHeaderTitle(host)).toBe("ColB2");

      // 撤掉模板后恢复 API 源 C / ColC
      tplRows.value = undefined;
      tplCols.value = undefined;
      await nextTick();
      await flushFrame();
      expect(tableApi.getData().map((r) => r.name)).toEqual(["C"]);
      expect(getHeaderTitle(host)).toBe("ColC");

      // Ref 与 getter 撤掉模板后的后续更新继续生效
      if (mode !== "plain") {
        dynamicRowsRef.value = rows("D");
        dynamicColsRef.value = cols("ColD");
        await nextTick();
        await flushFrame();
        expect(tableApi.getData().map((r) => r.name)).toEqual(["D"]);
        expect(getHeaderTitle(host)).toBe("ColD");
      }
    }
  });

  it("synchronizes Vue selectedKeys, Grid keys, and selectedRows when paste modifies primary key and across undo/redo (R16)", async () => {
    interface KeyEditableRow {
      id: number;
      name: string;
    }
    const dispatchPaste = (rootEl: HTMLElement, text: string): void => {
      rootEl.focus();
      const pasteEvent = new Event("paste", { bubbles: true, cancelable: true });
      Object.defineProperty(pasteEvent, "clipboardData", {
        value: {
          getData: (type: string) => (type === "text/plain" ? text : ""),
        },
      });
      document.dispatchEvent(pasteEvent);
    };

    const mountKeyTable = (customGetRowKey?: (row: KeyEditableRow) => string | number) => {
      const [Table, tableApi] = useTable<KeyEditableRow>({
        ...(customGetRowKey ? { getRowKey: customGetRowKey } : { rowKey: "id" }),
        height: 240,
        columns: [
          { field: "id", title: "ID", width: 80 },
          { field: "name", title: "Name", width: 120 },
        ],
        data: [
          { id: 1, name: "A" },
          { id: 2, name: "B" },
        ],
        rangeSelection: true,
        clipboard: true,
        undoRedo: true,
        showCheckbox: true,
        showRadio: true,
      });
      const { host } = mountVue(() => createApp({ render: () => h(Table) }));
      return { tableApi, host };
    };

    // 1. 全选两行 + 读取 getSelectedRowKeys 建立缓存 + 粘贴修改第一行 id 为 3 + undo/redo
    {
      const { tableApi, host } = mountKeyTable();
      await nextTick();
      const grid = tableApi.getGrid()!;
      const rootEl = host.querySelector<HTMLElement>(".ut-root")!;

      tableApi.toggleAllSelection(true);
      await nextTick();
      expect(tableApi.getSelectedRowKeys()).toEqual([1, 2]);
      expect(tableApi.selectedKeys.value).toEqual([1, 2]);

      grid.setSelectedRange({ startRow: 0, endRow: 0, startColId: "id", endColId: "id" });
      dispatchPaste(rootEl, "3");
      await nextTick();

      expect(tableApi.getSelectedRowKeys()).toEqual([3, 2]);
      expect(tableApi.selectedKeys.value).toEqual([3, 2]);
      expect(grid.getSelectedRowKeys()).toEqual([3, 2]);
      expect(tableApi.getSelectedRows().map((r) => r.id)).toEqual([3, 2]);

      grid.undo();
      await nextTick();
      expect(tableApi.getSelectedRowKeys()).toEqual([1, 2]);
      expect(grid.getSelectedRowKeys()).toEqual([1, 2]);
      expect(tableApi.getSelectedRows().map((r) => r.id)).toEqual([1, 2]);

      grid.redo();
      await nextTick();
      expect(tableApi.getSelectedRowKeys()).toEqual([3, 2]);
      expect(grid.getSelectedRowKeys()).toEqual([3, 2]);
      expect(tableApi.getSelectedRows().map((r) => r.id)).toEqual([3, 2]);
    }

    // 2. 部分勾选 + 粘贴修改 id + undo/redo
    {
      const { tableApi, host } = mountKeyTable();
      await nextTick();
      const grid = tableApi.getGrid()!;
      const rootEl = host.querySelector<HTMLElement>(".ut-root")!;

      tableApi.setSelectedRowKeys([1]);
      await nextTick();
      expect(tableApi.getSelectedRowKeys()).toEqual([1]);

      grid.setSelectedRange({ startRow: 0, endRow: 0, startColId: "id", endColId: "id" });
      dispatchPaste(rootEl, "3");
      await nextTick();

      expect(tableApi.getSelectedRowKeys()).toEqual([3]);
      expect(grid.getSelectedRowKeys()).toEqual([3]);
      expect(tableApi.getSelectedRows().map((r) => r.id)).toEqual([3]);

      grid.undo();
      await nextTick();
      expect(tableApi.getSelectedRowKeys()).toEqual([1]);
      expect(grid.getSelectedRowKeys()).toEqual([1]);
      expect(tableApi.getSelectedRows().map((r) => r.id)).toEqual([1]);

      grid.redo();
      await nextTick();
      expect(tableApi.getSelectedRowKeys()).toEqual([3]);
      expect(grid.getSelectedRowKeys()).toEqual([3]);
      expect(tableApi.getSelectedRows().map((r) => r.id)).toEqual([3]);
    }

    // 3. 单选 + 粘贴修改 id + undo/redo
    {
      const { tableApi, host } = mountKeyTable();
      await nextTick();
      const grid = tableApi.getGrid()!;
      const rootEl = host.querySelector<HTMLElement>(".ut-root")!;

      tableApi.setRadioRowKey(1);
      await nextTick();
      expect(tableApi.radioRowKey.value).toBe(1);
      expect(tableApi.getRadioRow()?.id).toBe(1);

      grid.setSelectedRange({ startRow: 0, endRow: 0, startColId: "id", endColId: "id" });
      dispatchPaste(rootEl, "3");
      await nextTick();

      expect(tableApi.radioRowKey.value).toBe(3);
      expect(grid.getRadioRowKey()).toBe(3);
      expect(tableApi.getRadioRow()?.id).toBe(3);

      grid.undo();
      await nextTick();
      expect(tableApi.radioRowKey.value).toBe(1);
      expect(grid.getRadioRowKey()).toBe(1);
      expect(tableApi.getRadioRow()?.id).toBe(1);

      grid.redo();
      await nextTick();
      expect(tableApi.radioRowKey.value).toBe(3);
      expect(grid.getRadioRowKey()).toBe(3);
      expect(tableApi.getRadioRow()?.id).toBe(3);
    }

    // 4. 自定义 getRowKey + 全选 + 粘贴修改 id + undo/redo
    {
      const { tableApi, host } = mountKeyTable((row) => `k-${row.id}`);
      await nextTick();
      const grid = tableApi.getGrid()!;
      const rootEl = host.querySelector<HTMLElement>(".ut-root")!;

      tableApi.toggleAllSelection(true);
      await nextTick();
      expect(tableApi.getSelectedRowKeys()).toEqual(["k-1", "k-2"]);

      grid.setSelectedRange({ startRow: 0, endRow: 0, startColId: "id", endColId: "id" });
      dispatchPaste(rootEl, "3");
      await nextTick();

      expect(tableApi.getSelectedRowKeys()).toEqual(["k-3", "k-2"]);
      expect(grid.getSelectedRowKeys()).toEqual(["k-3", "k-2"]);
      expect(tableApi.getSelectedRows().map((r) => `k-${r.id}`)).toEqual(["k-3", "k-2"]);

      grid.undo();
      await nextTick();
      expect(tableApi.getSelectedRowKeys()).toEqual(["k-1", "k-2"]);
      expect(grid.getSelectedRowKeys()).toEqual(["k-1", "k-2"]);
      expect(tableApi.getSelectedRows().map((r) => `k-${r.id}`)).toEqual(["k-1", "k-2"]);

      grid.redo();
      await nextTick();
      expect(tableApi.getSelectedRowKeys()).toEqual(["k-3", "k-2"]);
      expect(grid.getSelectedRowKeys()).toEqual(["k-3", "k-2"]);
      expect(tableApi.getSelectedRows().map((r) => `k-${r.id}`)).toEqual(["k-3", "k-2"]);
    }
  });

  it("pastes multi-row primary keys in original visual order under asc/desc sort and active filter, with clean undo/redo (R17)", async () => {
    interface SortPasteRow {
      id: number;
      name: string;
    }
    const dispatchPaste = (rootEl: HTMLElement, text: string): void => {
      rootEl.focus();
      const pasteEvent = new Event("paste", { bubbles: true, cancelable: true });
      Object.defineProperty(pasteEvent, "clipboardData", {
        value: {
          getData: (type: string) => (type === "text/plain" ? text : ""),
        },
      });
      document.dispatchEvent(pasteEvent);
    };

    const byName = (rows: SortPasteRow[]): Record<string, number> =>
      Object.fromEntries(rows.map((r) => [r.name, r.id]));

    // 1. 升序与降序下粘贴两行 3\n4
    for (const order of ["asc", "desc"] as const) {
      const rowChanges: Array<{ name: string; rowKey: string | number }> = [];
      const [Table, tableApi] = useTable<SortPasteRow>({
        rowKey: "id",
        height: 240,
        columns: [
          { field: "id", title: "ID", width: 80, sortable: true },
          { field: "name", title: "Name", width: 120 },
        ],
        data: [
          { id: 1, name: "A" },
          { id: 2, name: "B" },
        ],
        rangeSelection: true,
        clipboard: true,
        undoRedo: true,
        showCheckbox: true,
        showRadio: true,
      });
      const { host } = mountVue(() =>
        createApp({
          render: () =>
            h(Table, {
              onRowChange: (payload) => {
                rowChanges.push({ name: payload.row.name, rowKey: payload.rowKey });
              },
            }),
        }),
      );
      await nextTick();
      const grid = tableApi.getGrid()!;
      const rootEl = host.querySelector<HTMLElement>(".ut-root")!;
      const sortBtn = host.querySelector<HTMLElement>(
        '.ut-header-cell[data-col-id="id"] [data-ut-sort]',
      )!;

      // 点击排序按钮：1 次 asc，2 次 desc
      sortBtn.click();
      if (order === "desc") {
        sortBtn.click();
      }
      await nextTick();

      grid.setSelectedRange({ startRow: 0, endRow: 0, startColId: "id", endColId: "id" });
      dispatchPaste(rootEl, "3\n4");
      await nextTick();

      const expectedAfterPaste = order === "asc" ? { A: 3, B: 4 } : { B: 3, A: 4 };
      const expectedEvents =
        order === "asc"
          ? [
              { name: "A", rowKey: 3 },
              { name: "B", rowKey: 4 },
            ]
          : [
              { name: "B", rowKey: 3 },
              { name: "A", rowKey: 4 },
            ];
      expect(byName(grid.getData())).toEqual(expectedAfterPaste);
      expect(rowChanges).toEqual(expectedEvents);

      grid.undo();
      await nextTick();
      expect(byName(grid.getData())).toEqual({ A: 1, B: 2 });

      grid.redo();
      await nextTick();
      expect(byName(grid.getData())).toEqual(expectedAfterPaste);
    }

    // 2. 筛选导致首行写入后离开视图：第二行仍精准写入，undo/redo 完整恢复
    {
      const rowChanges: Array<{ name: string; rowKey: string | number }> = [];
      const [Table, tableApi] = useTable<SortPasteRow>({
        rowKey: "id",
        height: 240,
        columns: [
          { field: "id", title: "ID", width: 80, filter: true },
          { field: "name", title: "Name", width: 120 },
        ],
        data: [
          { id: 1, name: "A" },
          { id: 2, name: "B" },
        ],
        rangeSelection: true,
        clipboard: true,
        undoRedo: true,
        showCheckbox: true,
        showRadio: true,
      });
      const { host } = mountVue(() =>
        createApp({
          render: () =>
            h(Table, {
              onRowChange: (payload) => {
                rowChanges.push({ name: payload.row.name, rowKey: payload.rowKey });
              },
            }),
        }),
      );
      await nextTick();
      const grid = tableApi.getGrid()!;
      const rootEl = host.querySelector<HTMLElement>(".ut-root")!;

      tableApi.setFilter("id", { type: "number", max: 2 });
      await nextTick();
      expect(tableApi.getDisplayData().map((r) => r.name)).toEqual(["A", "B"]);

      grid.setSelectedRange({ startRow: 0, endRow: 0, startColId: "id", endColId: "id" });
      dispatchPaste(rootEl, "3\n4");
      await nextTick();

      expect(byName(grid.getData())).toEqual({ A: 3, B: 4 });
      expect(rowChanges).toEqual([
        { name: "A", rowKey: 3 },
        { name: "B", rowKey: 4 },
      ]);

      grid.undo();
      await nextTick();
      expect(byName(grid.getData())).toEqual({ A: 1, B: 2 });
      expect(tableApi.getDisplayData().map((r) => r.name)).toEqual(["A", "B"]);

      grid.redo();
      await nextTick();
      expect(byName(grid.getData())).toEqual({ A: 3, B: 4 });
    }
  });

  it("restores all fields across multiple undo/redo rounds regardless of primary key column position and multi-row paste (R18)", async () => {
    interface MultiColRow {
      id: number;
      name: string;
      role: string;
    }
    const dispatchPaste = (rootEl: HTMLElement, text: string): void => {
      rootEl.focus();
      const pasteEvent = new Event("paste", { bubbles: true, cancelable: true });
      Object.defineProperty(pasteEvent, "clipboardData", {
        value: {
          getData: (type: string) => (type === "text/plain" ? text : ""),
        },
      });
      document.dispatchEvent(pasteEvent);
    };

    const columnConfigs: Array<{
      label: string;
      columns: VueColumnDef<MultiColRow>[];
      startColId: string;
      pasteText: string;
    }> = [
      {
        label: "id-first",
        columns: [
          { field: "id", title: "ID", width: 80 },
          { field: "name", title: "Name", width: 120 },
          { field: "role", title: "Role", width: 120 },
        ],
        startColId: "id",
        pasteText: "3\tZ\tTL",
      },
      {
        label: "id-middle",
        columns: [
          { field: "name", title: "Name", width: 120 },
          { field: "id", title: "ID", width: 80 },
          { field: "role", title: "Role", width: 120 },
        ],
        startColId: "name",
        pasteText: "Z\t3\tTL",
      },
      {
        label: "id-last",
        columns: [
          { field: "name", title: "Name", width: 120 },
          { field: "role", title: "Role", width: 120 },
          { field: "id", title: "ID", width: 80 },
        ],
        startColId: "name",
        pasteText: "Z\tTL\t3",
      },
    ];

    for (const cfg of columnConfigs) {
      const [Table, tableApi] = useTable<MultiColRow>({
        rowKey: "id",
        height: 240,
        columns: cfg.columns,
        data: [
          { id: 1, name: "A", role: "IC" },
          { id: 2, name: "B", role: "PM" },
        ],
        rangeSelection: true,
        clipboard: true,
        undoRedo: true,
      });
      const { host } = mountVue(() => createApp({ render: () => h(Table) }));
      await nextTick();
      const grid = tableApi.getGrid()!;
      const rootEl = host.querySelector<HTMLElement>(".ut-root")!;

      grid.setSelectedRange({
        startRow: 0,
        endRow: 0,
        startColId: cfg.startColId,
        endColId: cfg.startColId,
      });
      dispatchPaste(rootEl, cfg.pasteText);
      await nextTick();

      expect(grid.getData()[0]).toEqual({ id: 3, name: "Z", role: "TL" });

      // 连续两轮 undo / redo 均完整还原全部字段
      for (let round = 0; round < 2; round++) {
        grid.undo();
        await nextTick();
        expect(grid.getData()[0]).toEqual({ id: 1, name: "A", role: "IC" });

        grid.redo();
        await nextTick();
        expect(grid.getData()[0]).toEqual({ id: 3, name: "Z", role: "TL" });
      }
    }

    // 批量修改多行（主键在末列）：各行事件载荷与历史互不影响
    {
      const rowChanges: Array<{ rowKey: string | number; row: MultiColRow }> = [];
      const [Table, tableApi] = useTable<MultiColRow>({
        rowKey: "id",
        height: 240,
        columns: [
          { field: "name", title: "Name", width: 120 },
          { field: "role", title: "Role", width: 120 },
          { field: "id", title: "ID", width: 80 },
        ],
        data: [
          { id: 1, name: "A", role: "IC" },
          { id: 2, name: "B", role: "PM" },
        ],
        rangeSelection: true,
        clipboard: true,
        undoRedo: true,
      });
      const { host } = mountVue(() =>
        createApp({
          render: () =>
            h(Table, {
              onRowChange: (payload) => {
                rowChanges.push({ rowKey: payload.rowKey, row: { ...payload.row } });
              },
            }),
        }),
      );
      await nextTick();
      const grid = tableApi.getGrid()!;
      const rootEl = host.querySelector<HTMLElement>(".ut-root")!;

      grid.setSelectedRange({ startRow: 0, endRow: 0, startColId: "name", endColId: "name" });
      dispatchPaste(rootEl, "Z\tTL\t3\nY\tVP\t4");
      await nextTick();

      expect(grid.getData()).toEqual([
        { id: 3, name: "Z", role: "TL" },
        { id: 4, name: "Y", role: "VP" },
      ]);
      expect(rowChanges).toEqual([
        { rowKey: 3, row: { id: 3, name: "Z", role: "TL" } },
        { rowKey: 4, row: { id: 4, name: "Y", role: "VP" } },
      ]);

      for (let round = 0; round < 2; round++) {
        grid.undo();
        await nextTick();
        expect(grid.getData()).toEqual([
          { id: 1, name: "A", role: "IC" },
          { id: 2, name: "B", role: "PM" },
        ]);

        grid.redo();
        await nextTick();
        expect(grid.getData()).toEqual([
          { id: 3, name: "Z", role: "TL" },
          { id: 4, name: "Y", role: "VP" },
        ]);
      }
    }
  });

  it("restores selection keys, radio key, and row index on revertData([3]) and revertData() after primary key edit (R19)", async () => {
    interface RevertKeyRow {
      id: number;
      name: string;
    }
    const dispatchPaste = (rootEl: HTMLElement, text: string): void => {
      rootEl.focus();
      const pasteEvent = new Event("paste", { bubbles: true, cancelable: true });
      Object.defineProperty(pasteEvent, "clipboardData", {
        value: {
          getData: (type: string) => (type === "text/plain" ? text : ""),
        },
      });
      document.dispatchEvent(pasteEvent);
    };

    for (const mode of ["targeted", "all"] as const) {
      const rowChanges: Array<{ rowKey: string | number; name: string }> = [];
      const [Table, tableApi] = useTable<RevertKeyRow>({
        rowKey: "id",
        height: 240,
        columns: [
          { field: "id", title: "ID", width: 80 },
          { field: "name", title: "Name", width: 120 },
        ],
        data: [
          { id: 1, name: "A" },
          { id: 2, name: "B" },
        ],
        rangeSelection: true,
        clipboard: true,
        undoRedo: true,
        showCheckbox: true,
        showRadio: true,
      });
      const { host } = mountVue(() =>
        createApp({
          render: () =>
            h(Table, {
              onRowChange: (payload) => {
                rowChanges.push({ rowKey: payload.rowKey, name: payload.row.name });
              },
            }),
        }),
      );
      await nextTick();
      const grid = tableApi.getGrid()!;
      const rootEl = host.querySelector<HTMLElement>(".ut-root")!;

      tableApi.setSelectedRowKeys([1]);
      tableApi.setRadioRowKey(1);
      await nextTick();

      grid.setSelectedRange({ startRow: 0, endRow: 0, startColId: "id", endColId: "id" });
      dispatchPaste(rootEl, "3");
      await nextTick();
      expect(tableApi.getSelectedRowKeys()).toEqual([3]);
      expect(tableApi.radioRowKey.value).toBe(3);

      rowChanges.length = 0;
      if (mode === "targeted") {
        grid.revertData([3]);
      } else {
        grid.revertData();
      }
      await nextTick();

      // Vue 与 Grid 的多选/单选主键与行对象均恢复为 1
      expect(tableApi.selectedKeys.value).toEqual([1]);
      expect(tableApi.getSelectedRowKeys()).toEqual([1]);
      expect(grid.getSelectedRowKeys()).toEqual([1]);
      expect(tableApi.getSelectedRows().map((r) => r.id)).toEqual([1]);
      expect(grid.getSelectedRows().map((r) => r.id)).toEqual([1]);
      expect(tableApi.radioRowKey.value).toBe(1);
      expect(grid.getRadioRowKey()).toBe(1);
      expect(tableApi.getRadioRow()?.id).toBe(1);
      expect(grid.getRadioRow()?.id).toBe(1);
      expect(grid.getRecordset().updateRecords).toHaveLength(0);

      // 按旧主键 3 调用 updateRow 不误改 A
      tableApi.updateRow(3, { name: "Wrong" });
      await nextTick();
      expect(grid.getData().find((r) => r.id === 1)?.name).toBe("A");
      expect(rowChanges).toHaveLength(0);

      // 按恢复后的主键 1 调用 updateRow 成功
      tableApi.updateRow(1, { name: "Changed" });
      await nextTick();
      expect(grid.getData().find((r) => r.id === 1)?.name).toBe("Changed");
      expect(rowChanges).toEqual([{ rowKey: 1, name: "Changed" }]);
    }
  });

  it("emits updated rowKey and supports undo/redo across setValue, setValues, replaceActive, and replaceAll primary key edits (R20)", async () => {
    interface StringKeyRow {
      id: string;
      name: string;
    }

    // 1. 单字段编辑 setValue
    {
      const rowChanges: Array<{ rowKey: string | number; id: string; name: string }> = [];
      let triggerSetValue: ((field: string, value: unknown) => void) | undefined;
      const [Table, tableApi] = useTable<StringKeyRow>({
        rowKey: "id",
        height: 240,
        columns: [
          {
            field: "id",
            title: "ID",
            width: 100,
            slots: {
              default: (params) => {
                if (params.rowIndex === 0) {
                  triggerSetValue = params.setValue;
                }
                return h("span", String(params.value ?? ""));
              },
            },
          },
          { field: "name", title: "Name", width: 120 },
        ],
        data: [
          { id: "key1", name: "A" },
          { id: "key2", name: "B" },
        ],
        undoRedo: true,
      });
      mountVue(() =>
        createApp({
          render: () =>
            h(Table, {
              onRowChange: (payload) => {
                rowChanges.push({
                  rowKey: payload.rowKey,
                  id: payload.row.id,
                  name: payload.row.name,
                });
              },
            }),
        }),
      );
      await nextTick();
      await nextTick();
      const grid = tableApi.getGrid()!;
      expect(triggerSetValue).toBeTypeOf("function");

      triggerSetValue!("id", "key3");
      await nextTick();
      expect(rowChanges).toEqual([{ rowKey: "key3", id: "key3", name: "A" }]);
      expect(grid.getData()[0]).toEqual({ id: "key3", name: "A" });

      expect(grid.undo()).toBe(true);
      await nextTick();
      expect(grid.getData()[0]).toEqual({ id: "key1", name: "A" });
      expect(rowChanges[rowChanges.length - 1]).toEqual({
        rowKey: "key1",
        id: "key1",
        name: "A",
      });

      expect(grid.redo()).toBe(true);
      await nextTick();
      expect(grid.getData()[0]).toEqual({ id: "key3", name: "A" });
      expect(rowChanges[rowChanges.length - 1]).toEqual({
        rowKey: "key3",
        id: "key3",
        name: "A",
      });
    }

    // 2. 多字段编辑 setValues
    {
      const rowChanges: Array<{ rowKey: string | number; id: string; name: string }> = [];
      let triggerSetValues: ((patch: Partial<StringKeyRow>) => void) | undefined;
      const [Table, tableApi] = useTable<StringKeyRow>({
        rowKey: "id",
        height: 240,
        columns: [
          {
            field: "id",
            title: "ID",
            width: 100,
            slots: {
              default: (params) => {
                if (params.rowIndex === 0) {
                  triggerSetValues = params.setValues;
                }
                return h("span", String(params.value ?? ""));
              },
            },
          },
          { field: "name", title: "Name", width: 120 },
        ],
        data: [
          { id: "key1", name: "A" },
          { id: "key2", name: "B" },
        ],
        undoRedo: true,
      });
      mountVue(() =>
        createApp({
          render: () =>
            h(Table, {
              onRowChange: (payload) => {
                rowChanges.push({
                  rowKey: payload.rowKey,
                  id: payload.row.id,
                  name: payload.row.name,
                });
              },
            }),
        }),
      );
      await nextTick();
      await nextTick();
      const grid = tableApi.getGrid()!;
      expect(triggerSetValues).toBeTypeOf("function");

      triggerSetValues!({ id: "key3", name: "Z" });
      await nextTick();
      expect(rowChanges).toEqual([{ rowKey: "key3", id: "key3", name: "Z" }]);
      expect(grid.getData()[0]).toEqual({ id: "key3", name: "Z" });

      expect(grid.undo()).toBe(true);
      await nextTick();
      expect(grid.getData()[0]).toEqual({ id: "key1", name: "A" });
      expect(rowChanges[rowChanges.length - 1]).toEqual({
        rowKey: "key1",
        id: "key1",
        name: "A",
      });

      expect(grid.redo()).toBe(true);
      await nextTick();
      expect(grid.getData()[0]).toEqual({ id: "key3", name: "Z" });
      expect(rowChanges[rowChanges.length - 1]).toEqual({
        rowKey: "key3",
        id: "key3",
        name: "Z",
      });
    }

    // 3. 查找替换 replaceActive 与 replaceAll
    for (const replaceMode of ["replaceActive", "replaceAll"] as const) {
      const rowChanges: Array<{ rowKey: string | number; id: string; name: string }> = [];
      const [Table, tableApi] = useTable<StringKeyRow>({
        rowKey: "id",
        height: 240,
        columns: [
          { field: "id", title: "ID", width: 100 },
          { field: "name", title: "Name", width: 120 },
        ],
        data: [
          { id: "key1", name: "A" },
          { id: "key2", name: "B" },
        ],
        search: true,
        undoRedo: true,
      });
      mountVue(() =>
        createApp({
          render: () =>
            h(Table, {
              onRowChange: (payload) => {
                rowChanges.push({
                  rowKey: payload.rowKey,
                  id: payload.row.id,
                  name: payload.row.name,
                });
              },
            }),
        }),
      );
      await nextTick();
      const grid = tableApi.getGrid()!;

      grid.find("key1");
      if (replaceMode === "replaceActive") {
        expect(grid.replaceActive("key3")).toBe(true);
      } else {
        expect(grid.replaceAll("key3")).toBe(1);
      }
      await nextTick();
      expect(rowChanges).toEqual([{ rowKey: "key3", id: "key3", name: "A" }]);
      expect(grid.getData()[0]).toEqual({ id: "key3", name: "A" });

      expect(grid.undo()).toBe(true);
      await nextTick();
      expect(grid.getData()[0]).toEqual({ id: "key1", name: "A" });
      expect(rowChanges[rowChanges.length - 1]).toEqual({
        rowKey: "key1",
        id: "key1",
        name: "A",
      });

      expect(grid.redo()).toBe(true);
      await nextTick();
      expect(grid.getData()[0]).toEqual({ id: "key3", name: "A" });
      expect(rowChanges[rowChanges.length - 1]).toEqual({
        rowKey: "key3",
        id: "key3",
        name: "A",
      });
    }
  });

  it("shares computed evaluation for new-array getters across setData/setColumns and preserves same-tick edits (R21)", async () => {
    interface GetterRow {
      id: number;
      name: string;
    }

    const [Table, tableApi] = useTable<GetterRow>({
      rowKey: "id",
      height: 240,
    });
    mountVue(() => createApp({ render: () => h(Table) }));
    await nextTick();

    const grid = tableApi.getGrid()!;
    let setDataCalls = 0;
    const origSetData = grid.setData.bind(grid);
    grid.setData = (nextRows) => {
      setDataCalls += 1;
      origSetData(nextRows);
    };
    let setColumnsCalls = 0;
    const origSetColumns = grid.setColumns.bind(grid);
    grid.setColumns = (nextCols) => {
      setColumnsCalls += 1;
      origSetColumns(nextCols);
    };

    const source = ref<GetterRow[]>([{ id: 1, name: "foo" }]);
    const colTitle = ref("Name");

    tableApi.setData(() => source.value.map((row) => ({ ...row })));
    tableApi.setColumns(() => [{ field: "name", title: colTitle.value, width: 120 }]);
    tableApi.updateRow(1, { name: "edited" });

    expect(setDataCalls).toBe(1);
    expect(setColumnsCalls).toBe(1);
    expect(tableApi.getData()[0]?.name).toBe("edited");
    expect(tableApi.getRecordset().updateRecords).toHaveLength(1);

    await nextTick();

    // 未改变依赖时，微任务不重复下发，同一轮编辑与变更记录完好保留
    expect(setDataCalls).toBe(1);
    expect(setColumnsCalls).toBe(1);
    expect(tableApi.getData()[0]?.name).toBe("edited");
    expect(tableApi.getRecordset().updateRecords).toHaveLength(1);

    // 修改 getter 依赖后，正常下发 1 次
    source.value = [{ id: 1, name: "bar" }];
    colTitle.value = "FullName";
    await nextTick();
    expect(setDataCalls).toBe(2);
    expect(setColumnsCalls).toBe(2);
    expect(tableApi.getData()[0]?.name).toBe("bar");
  });

  it("atomically migrates overlapping and swapped primary keys on batch paste and rejects duplicate final keys (R22)", async () => {
    interface OverlapRow {
      id: number;
      name: string;
    }
    const dispatchPaste = (rootEl: HTMLElement, text: string): void => {
      rootEl.focus();
      const pasteEvent = new Event("paste", { bubbles: true, cancelable: true });
      Object.defineProperty(pasteEvent, "clipboardData", {
        value: {
          getData: (type: string) => (type === "text/plain" ? text : ""),
        },
      });
      document.dispatchEvent(pasteEvent);
    };

    for (const [nextA, nextB] of [
      [2, 3],
      [2, 1],
      [3, 1],
    ] as const) {
      const [Table, tableApi] = useTable<OverlapRow>({
        rowKey: "id",
        height: 240,
        columns: [
          { field: "id", title: "ID", width: 100 },
          { field: "name", title: "Name", width: 120 },
        ],
        data: [
          { id: 1, name: "A" },
          { id: 2, name: "B" },
        ],
        rangeSelection: true,
        clipboard: true,
        undoRedo: true,
        showCheckbox: true,
        showRadio: true,
      });
      const { host } = mountVue(() => createApp({ render: () => h(Table) }));
      await nextTick();
      const grid = tableApi.getGrid()!;
      const rootEl = host.querySelector<HTMLElement>(".ut-root")!;

      tableApi.setSelectedRowKeys([1]);
      tableApi.setRadioRowKey(1);

      grid.setSelectedRange({ startRow: 0, endRow: 0, startColId: "id", endColId: "id" });
      dispatchPaste(rootEl, `${nextA}\n${nextB}`);
      await nextTick();

      expect(grid.getData()).toEqual([
        { id: nextA, name: "A" },
        { id: nextB, name: "B" },
      ]);
      expect(tableApi.getSelectedRowKeys()).toEqual([nextA]);
      expect(tableApi.getSelectedRows()).toEqual([{ id: nextA, name: "A" }]);
      expect(tableApi.getRadioRowKey()).toBe(nextA);
      expect(tableApi.getRadioRow()).toEqual({ id: nextA, name: "A" });
      expect(
        grid
          .getRecordset()
          .updateRecords.map((r) => r.name)
          .sort(),
      ).toEqual(["A", "B"]);

      // 撤销与重做均保留原记录身份与选区绑定
      expect(grid.undo()).toBe(true);
      await nextTick();
      expect(grid.getData()).toEqual([
        { id: 1, name: "A" },
        { id: 2, name: "B" },
      ]);
      expect(tableApi.getSelectedRowKeys()).toEqual([1]);
      expect(tableApi.getSelectedRows()).toEqual([{ id: 1, name: "A" }]);
      expect(tableApi.getRadioRowKey()).toBe(1);
      expect(tableApi.getRadioRow()).toEqual({ id: 1, name: "A" });

      expect(grid.redo()).toBe(true);
      await nextTick();
      expect(grid.getData()).toEqual([
        { id: nextA, name: "A" },
        { id: nextB, name: "B" },
      ]);
      expect(tableApi.getSelectedRowKeys()).toEqual([nextA]);
      expect(tableApi.getRadioRowKey()).toBe(nextA);

      // 全量回滚精准还原 A 与 B，选区归位至 A
      grid.revertData();
      await nextTick();
      expect(grid.getData()).toEqual([
        { id: 1, name: "A" },
        { id: 2, name: "B" },
      ]);
      expect(tableApi.getSelectedRowKeys()).toEqual([1]);
      expect(tableApi.getSelectedRows()).toEqual([{ id: 1, name: "A" }]);
      expect(tableApi.getRadioRowKey()).toBe(1);
      expect(grid.getRecordset().updateRecords).toHaveLength(0);
    }

    // 最终主键重复（批次内重复 [2, 2] 或与未修改行冲突 [3, 4]）整批拒绝，不留半写入或损坏快照
    for (const pasteText of ["2\n2", "3\n4"]) {
      const rowChanges: unknown[] = [];
      const [Table, tableApi] = useTable<OverlapRow>({
        rowKey: "id",
        height: 240,
        columns: [
          { field: "id", title: "ID", width: 100 },
          { field: "name", title: "Name", width: 120 },
        ],
        data: [
          { id: 1, name: "A" },
          { id: 2, name: "B" },
          { id: 3, name: "C" },
        ],
        rangeSelection: true,
        clipboard: true,
        undoRedo: true,
      });
      const { host } = mountVue(() =>
        createApp({
          render: () =>
            h(Table, {
              onRowChange: (p) => rowChanges.push(p),
            }),
        }),
      );
      await nextTick();
      const grid = tableApi.getGrid()!;
      const rootEl = host.querySelector<HTMLElement>(".ut-root")!;

      grid.setSelectedRange({ startRow: 0, endRow: 0, startColId: "id", endColId: "id" });
      dispatchPaste(rootEl, pasteText);
      await nextTick();

      expect(grid.getData()).toEqual([
        { id: 1, name: "A" },
        { id: 2, name: "B" },
        { id: 3, name: "C" },
      ]);
      expect(rowChanges).toHaveLength(0);
      expect(grid.getRecordset().updateRecords).toHaveLength(0);
      expect(grid.getHistoryState().undoCount).toBe(0);
    }
  });

  it("clears all intermediate primary key history on partial revertData without affecting other rows or newly inserted rows (R23)", async () => {
    interface KeyRow {
      id: number;
      name: string;
    }
    const dispatchPaste = (rootEl: HTMLElement, text: string): void => {
      rootEl.focus();
      const pasteEvent = new Event("paste", { bubbles: true, cancelable: true });
      Object.defineProperty(pasteEvent, "clipboardData", {
        value: {
          getData: (type: string) => (type === "text/plain" ? text : ""),
        },
      });
      document.dispatchEvent(pasteEvent);
    };

    // 场景 1：仅 A 连续改键 1 -> 3 -> 4 后局部回滚 [4]，历史栈与脏格归零，复用中间 ID 3 后 undo 不误改
    {
      const [Table, tableApi] = useTable<KeyRow>({
        rowKey: "id",
        height: 240,
        columns: [
          { field: "id", title: "ID", width: 100 },
          { field: "name", title: "Name", width: 120 },
        ],
        data: [
          { id: 1, name: "A" },
          { id: 2, name: "B" },
        ],
        rangeSelection: true,
        clipboard: true,
        undoRedo: true,
      });
      const { host } = mountVue(() => createApp({ render: () => h(Table) }));
      await nextTick();
      const grid = tableApi.getGrid()!;
      const rootEl = host.querySelector<HTMLElement>(".ut-root")!;

      grid.setSelectedRange({ startRow: 0, endRow: 0, startColId: "id", endColId: "id" });
      dispatchPaste(rootEl, "3");
      grid.setSelectedRange({ startRow: 0, endRow: 0, startColId: "id", endColId: "id" });
      dispatchPaste(rootEl, "4");
      await nextTick();
      expect(grid.getData()[0]).toEqual({ id: 4, name: "A" });

      grid.revertData([4]);
      await nextTick();
      expect(grid.getData()).toEqual([
        { id: 1, name: "A" },
        { id: 2, name: "B" },
      ]);
      expect(grid.getHistoryState()).toMatchObject({
        canUndo: false,
        canRedo: false,
        undoCount: 0,
        redoCount: 0,
        dirtyCount: 0,
      });

      tableApi.insert({ id: 3, name: "other" });
      await nextTick();
      expect(grid.undo()).toBe(false);
      expect(grid.getData()).toEqual([
        { id: 1, name: "A" },
        { id: 2, name: "B" },
        { id: 3, name: "other" },
      ]);
    }

    // 场景 2：A 改键 1 -> 3、B 编辑 name -> B2、A 改键 3 -> 4，局部回滚 A 后仍可单独撤销 B 而不误改复用 ID 3 的新行
    {
      const [Table, tableApi] = useTable<KeyRow>({
        rowKey: "id",
        height: 240,
        columns: [
          { field: "id", title: "ID", width: 100 },
          { field: "name", title: "Name", width: 120 },
        ],
        data: [
          { id: 1, name: "A" },
          { id: 2, name: "B" },
        ],
        rangeSelection: true,
        clipboard: true,
        undoRedo: true,
      });
      const { host } = mountVue(() => createApp({ render: () => h(Table) }));
      await nextTick();
      const grid = tableApi.getGrid()!;
      const rootEl = host.querySelector<HTMLElement>(".ut-root")!;

      grid.setSelectedRange({ startRow: 0, endRow: 0, startColId: "id", endColId: "id" });
      dispatchPaste(rootEl, "3");
      grid.setSelectedRange({ startRow: 1, endRow: 1, startColId: "name", endColId: "name" });
      dispatchPaste(rootEl, "B2");
      grid.setSelectedRange({ startRow: 0, endRow: 0, startColId: "id", endColId: "id" });
      dispatchPaste(rootEl, "4");
      await nextTick();

      grid.revertData([4]);
      await nextTick();
      expect(grid.getData()).toEqual([
        { id: 1, name: "A" },
        { id: 2, name: "B2" },
      ]);
      expect(grid.getHistoryState()).toMatchObject({
        canUndo: true,
        undoCount: 1,
        dirtyCount: 1,
      });

      tableApi.insert({ id: 3, name: "other" });
      await nextTick();

      expect(grid.undo()).toBe(true);
      await nextTick();
      expect(grid.getData()).toEqual([
        { id: 1, name: "A" },
        { id: 2, name: "B" },
        { id: 3, name: "other" },
      ]);
      expect(grid.getHistoryState()).toMatchObject({
        canUndo: false,
        undoCount: 0,
        dirtyCount: 0,
      });
    }
  });

  it("keeps dirtyCount accurate across repeated undo/redo rounds and consecutive edits on primary key cell (R24)", async () => {
    interface DirtyRow {
      id: number;
      name: string;
    }
    const dispatchPaste = (rootEl: HTMLElement, text: string): void => {
      rootEl.focus();
      const pasteEvent = new Event("paste", { bubbles: true, cancelable: true });
      Object.defineProperty(pasteEvent, "clipboardData", {
        value: {
          getData: (type: string) => (type === "text/plain" ? text : ""),
        },
      });
      document.dispatchEvent(pasteEvent);
    };

    const [Table, tableApi] = useTable<DirtyRow>({
      rowKey: "id",
      height: 240,
      columns: [
        { field: "id", title: "ID", width: 100 },
        { field: "name", title: "Name", width: 120 },
      ],
      data: [
        { id: 1, name: "A" },
        { id: 2, name: "B" },
      ],
      rangeSelection: true,
      clipboard: true,
      undoRedo: true,
    });
    const { host } = mountVue(() => createApp({ render: () => h(Table) }));
    await nextTick();
    const grid = tableApi.getGrid()!;
    const rootEl = host.querySelector<HTMLElement>(".ut-root")!;

    // 1 -> 3 后连续两轮 undo / redo：dirtyCount 精确 1 -> 0 -> 1 -> 0
    grid.setSelectedRange({ startRow: 0, endRow: 0, startColId: "id", endColId: "id" });
    dispatchPaste(rootEl, "3");
    expect(grid.getHistoryState().dirtyCount).toBe(1);

    expect(grid.undo()).toBe(true);
    expect(grid.getData()[0]?.id).toBe(1);
    expect(grid.getHistoryState().dirtyCount).toBe(0);

    expect(grid.redo()).toBe(true);
    expect(grid.getData()[0]?.id).toBe(3);
    expect(grid.getHistoryState().dirtyCount).toBe(1);

    expect(grid.undo()).toBe(true);
    expect(grid.getData()[0]?.id).toBe(1);
    expect(grid.getHistoryState().dirtyCount).toBe(0);

    // 连续改键 1 -> 3 -> 4 始终仅计 1 个脏格；再改 name 列计 2 个脏格
    grid.setSelectedRange({ startRow: 0, endRow: 0, startColId: "id", endColId: "id" });
    dispatchPaste(rootEl, "3");
    expect(grid.getHistoryState().dirtyCount).toBe(1);
    grid.setSelectedRange({ startRow: 0, endRow: 0, startColId: "id", endColId: "id" });
    dispatchPaste(rootEl, "4");
    expect(grid.getData()[0]?.id).toBe(4);
    expect(grid.getHistoryState().dirtyCount).toBe(1);

    grid.setSelectedRange({ startRow: 0, endRow: 0, startColId: "name", endColId: "name" });
    dispatchPaste(rootEl, "A2");
    expect(grid.getHistoryState().dirtyCount).toBe(2);

    expect(grid.undo()).toBe(true);
    expect(grid.getHistoryState().dirtyCount).toBe(1);
    expect(grid.undo()).toBe(true);
    expect(grid.getHistoryState().dirtyCount).toBe(1);
    expect(grid.undo()).toBe(true);
    expect(grid.getData()[0]).toEqual({ id: 1, name: "A" });
    expect(grid.getHistoryState().dirtyCount).toBe(0);
  });

  it("restores collapsed tree child rows on undo/redo for normal fields, primary keys, and mixed parent-child batches (R25)", async () => {
    interface TreeRow {
      id: number;
      name: string;
      children?: TreeRow[];
    }
    const dispatchPaste = (rootEl: HTMLElement, text: string): void => {
      rootEl.focus();
      const pasteEvent = new Event("paste", { bubbles: true, cancelable: true });
      Object.defineProperty(pasteEvent, "clipboardData", {
        value: {
          getData: (type: string) => (type === "text/plain" ? text : ""),
        },
      });
      document.dispatchEvent(pasteEvent);
    };

    // 1. 折叠后单独撤销/重做子行普通字段与子行主键
    for (const mode of ["name", "id"] as const) {
      const rowChanges: Array<{ rowKey: string | number; source: string; id: number; name: string }> =
        [];
      const [Table, tableApi] = useTable<TreeRow>({
        rowKey: "id",
        height: 240,
        columns: [
          { field: "id", title: "ID", width: 100 },
          { field: "name", title: "Name", width: 120 },
        ],
        data: [{ id: 1, name: "A", children: [{ id: 2, name: "B" }] }],
        tree: { childrenField: "children", defaultExpandAll: true },
        rangeSelection: true,
        clipboard: true,
        undoRedo: true,
      });
      const { host } = mountVue(() =>
        createApp({
          render: () =>
            h(Table, {
              onRowChange: (payload) => {
                rowChanges.push({
                  rowKey: payload.rowKey,
                  source: payload.source,
                  id: payload.row.id,
                  name: payload.row.name,
                });
              },
            }),
        }),
      );
      await nextTick();
      const grid = tableApi.getGrid()!;
      const rootEl = host.querySelector<HTMLElement>(".ut-root")!;

      grid.setSelectedRange({ startRow: 1, endRow: 1, startColId: mode, endColId: mode });
      dispatchPaste(rootEl, mode === "name" ? "New" : "3");
      await nextTick();

      grid.collapseAllTreeNodes();
      await nextTick();
      rowChanges.length = 0;

      expect(grid.undo()).toBe(true);
      await nextTick();
      expect(rowChanges).toEqual([{ rowKey: 2, source: "undo", id: 2, name: "B" }]);
      expect(grid.getHistoryState().dirtyCount).toBe(0);

      grid.expandAllTreeNodes();
      await nextTick();
      expect(grid.getDisplayData().map((r) => ({ id: r.id, name: r.name }))).toEqual([
        { id: 1, name: "A" },
        { id: 2, name: "B" },
      ]);

      // 折叠态下重做同样生效
      grid.collapseAllTreeNodes();
      await nextTick();
      expect(grid.redo()).toBe(true);
      await nextTick();
      expect(grid.getHistoryState().dirtyCount).toBe(1);

      grid.expandAllTreeNodes();
      await nextTick();
      expect(grid.getDisplayData().map((r) => ({ id: r.id, name: r.name }))).toEqual([
        { id: 1, name: "A" },
        mode === "name" ? { id: 2, name: "New" } : { id: 3, name: "B" },
      ]);
    }

    // 2. 同批包含可见父行与折叠子行的撤销与重做
    {
      const [Table, tableApi] = useTable<TreeRow>({
        rowKey: "id",
        height: 240,
        columns: [
          { field: "id", title: "ID", width: 100 },
          { field: "name", title: "Name", width: 120 },
        ],
        data: [{ id: 1, name: "A", children: [{ id: 2, name: "B" }] }],
        tree: { childrenField: "children", defaultExpandAll: true },
        rangeSelection: true,
        clipboard: true,
        undoRedo: true,
      });
      const { host } = mountVue(() => createApp({ render: () => h(Table) }));
      await nextTick();
      const grid = tableApi.getGrid()!;
      const rootEl = host.querySelector<HTMLElement>(".ut-root")!;

      grid.setSelectedRange({ startRow: 0, endRow: 0, startColId: "id", endColId: "id" });
      dispatchPaste(rootEl, "10\tA2\n20\tB2");
      await nextTick();

      grid.collapseAllTreeNodes();
      await nextTick();

      expect(grid.undo()).toBe(true);
      await nextTick();
      expect(grid.getHistoryState().dirtyCount).toBe(0);

      grid.expandAllTreeNodes();
      await nextTick();
      expect(grid.getDisplayData().map((r) => ({ id: r.id, name: r.name }))).toEqual([
        { id: 1, name: "A" },
        { id: 2, name: "B" },
      ]);

      grid.collapseAllTreeNodes();
      await nextTick();
      expect(grid.redo()).toBe(true);
      await nextTick();

      grid.expandAllTreeNodes();
      await nextTick();
      expect(grid.getDisplayData().map((r) => ({ id: r.id, name: r.name }))).toEqual([
        { id: 10, name: "A2" },
        { id: 20, name: "B2" },
      ]);
    }
  });

  it("avoids O(N^2) getRowKey rebuilds during 80-row batch primary key paste and undo (R26)", async () => {
    interface PerfKeyRow {
      id: number;
      name: string;
    }
    const dispatchPaste = (rootEl: HTMLElement, text: string): void => {
      rootEl.focus();
      const pasteEvent = new Event("paste", { bubbles: true, cancelable: true });
      Object.defineProperty(pasteEvent, "clipboardData", {
        value: {
          getData: (type: string) => (type === "text/plain" ? text : ""),
        },
      });
      document.dispatchEvent(pasteEvent);
    };

    const rowCount = 80;
    let getRowKeyCalls = 0;
    const rows: PerfKeyRow[] = Array.from({ length: rowCount }, (_, i) => ({
      id: i + 1,
      name: `Row-${i + 1}`,
    }));
    const rowChangeKeys: Array<string | number> = [];
    let selectedKeysSeenInEvent: Array<string | number> = [];

    const [Table, tableApi] = useTable<PerfKeyRow>({
      getRowKey: (row) => {
        getRowKeyCalls += 1;
        return row.id;
      },
      height: 240,
      columns: [
        { field: "id", title: "ID", width: 100, sortable: true },
        { field: "name", title: "Name", width: 120 },
      ],
      data: rows,
      rangeSelection: true,
      clipboard: true,
      undoRedo: true,
      showCheckbox: true,
      showRadio: true,
    });
    const { host } = mountVue(() =>
      createApp({
        render: () =>
          h(Table, {
            onRowChange: (payload) => {
              rowChangeKeys.push(payload.rowKey);
              if (rowChangeKeys.length === 1) {
                selectedKeysSeenInEvent = tableApi.getSelectedRowKeys();
              }
            },
          }),
      }),
    );
    await nextTick();
    const grid = tableApi.getGrid()!;
    const rootEl = host.querySelector<HTMLElement>(".ut-root")!;

    tableApi.setSelectedRowKeys([1]);
    tableApi.setRadioRowKey(2);
    grid.setSelectedRange({ startRow: 0, endRow: 0, startColId: "id", endColId: "id" });

    // 统计 80 行批量粘贴主键的 getRowKey 调用次数
    getRowKeyCalls = 0;
    const pastedIds = Array.from({ length: rowCount }, (_, i) => String(1001 + i)).join("\n");
    dispatchPaste(rootEl, pastedIds);
    const pasteGetRowKeyCalls = getRowKeyCalls;
    await nextTick();

    expect(pasteGetRowKeyCalls).toBeLessThan(2000);
    expect(rowChangeKeys).toHaveLength(rowCount);
    expect(selectedKeysSeenInEvent).toEqual([1001]);
    expect(tableApi.getSelectedRowKeys()).toEqual([1001]);
    expect(tableApi.getRadioRowKey()).toBe(1002);
    expect(grid.getData()[0]).toEqual({ id: 1001, name: "Row-1" });
    expect(grid.getData()[rowCount - 1]).toEqual({ id: 1080, name: "Row-80" });

    // 统计 80 行批量撤销主键的 getRowKey 调用次数
    getRowKeyCalls = 0;
    expect(grid.undo()).toBe(true);
    const undoGetRowKeyCalls = getRowKeyCalls;
    await nextTick();

    expect(undoGetRowKeyCalls).toBeLessThan(2000);
    expect(tableApi.getSelectedRowKeys()).toEqual([1]);
    expect(tableApi.getRadioRowKey()).toBe(2);
    expect(grid.getData()[0]).toEqual({ id: 1, name: "Row-1" });
    expect(grid.getData()[rowCount - 1]).toEqual({ id: 80, name: "Row-80" });
  });

  it("reads latest row state during sequential normal-field paste when row-change updates or removes subsequent rows (R27)", async () => {
    interface FlagRow {
      id: number;
      name: string;
      flag: number;
    }
    const dispatchPaste = (rootEl: HTMLElement, text: string): void => {
      rootEl.focus();
      const pasteEvent = new Event("paste", { bubbles: true, cancelable: true });
      Object.defineProperty(pasteEvent, "clipboardData", {
        value: {
          getData: (type: string) => (type === "text/plain" ? text : ""),
        },
      });
      document.dispatchEvent(pasteEvent);
    };

    // 场景 1：第 1 行 paste 回调修改第 2 行 flag，源数据/显示数据/updateRecords/row-change 均保留两次写入，撤销后仅恢复 name
    {
      const row2PasteEvents: FlagRow[] = [];
      const [Table, tableApi] = useTable<FlagRow>({
        rowKey: "id",
        height: 240,
        columns: [
          { field: "id", title: "ID", width: 80 },
          { field: "name", title: "Name", width: 120 },
          { field: "flag", title: "Flag", width: 80 },
        ],
        data: [
          { id: 1, name: "A", flag: 0 },
          { id: 2, name: "B", flag: 0 },
        ],
        rangeSelection: true,
        clipboard: true,
        undoRedo: true,
      });
      const { host } = mountVue(() => createApp({ render: () => h(Table) }));
      await nextTick();
      const grid = tableApi.getGrid()!;
      const rootEl = host.querySelector<HTMLElement>(".ut-root")!;

      grid.on("row-change", ({ source, rowKey, row }) => {
        if (source === "paste" && rowKey === 1) {
          grid.updateRow(2, { flag: 1 });
        } else if (source === "paste" && rowKey === 2) {
          row2PasteEvents.push({ ...row });
        }
      });

      grid.setSelectedRange({ startRow: 0, endRow: 0, startColId: "name", endColId: "name" });
      dispatchPaste(rootEl, "X\nY");
      await nextTick();

      const expectedRow2: FlagRow = { id: 2, name: "Y", flag: 1 };
      expect(grid.getData()[1]).toEqual(expectedRow2);
      expect(grid.getDisplayData()[1]).toEqual(expectedRow2);
      expect(grid.getRecordset().updateRecords.find((r) => r.id === 2)).toEqual(expectedRow2);
      expect(row2PasteEvents).toEqual([expectedRow2]);

      expect(grid.undo()).toBe(true);
      await nextTick();
      expect(grid.getData()).toEqual([
        { id: 1, name: "A", flag: 0 },
        { id: 2, name: "B", flag: 1 },
      ]);
    }

    // 场景 2：第 1 行 paste 回调删除第 2 行，不生成孤儿更新记录或第 2 行事件
    {
      const pasteEventKeys: Array<string | number> = [];
      const [Table, tableApi] = useTable<FlagRow>({
        rowKey: "id",
        height: 240,
        columns: [
          { field: "id", title: "ID", width: 80 },
          { field: "name", title: "Name", width: 120 },
          { field: "flag", title: "Flag", width: 80 },
        ],
        data: [
          { id: 1, name: "A", flag: 0 },
          { id: 2, name: "B", flag: 0 },
        ],
        rangeSelection: true,
        clipboard: true,
        undoRedo: true,
      });
      const { host } = mountVue(() => createApp({ render: () => h(Table) }));
      await nextTick();
      const grid = tableApi.getGrid()!;
      const rootEl = host.querySelector<HTMLElement>(".ut-root")!;

      grid.on("row-change", ({ source, rowKey }) => {
        if (source === "paste") {
          pasteEventKeys.push(rowKey);
          if (rowKey === 1) {
            tableApi.remove(2);
          }
        }
      });

      grid.setSelectedRange({ startRow: 0, endRow: 0, startColId: "name", endColId: "name" });
      dispatchPaste(rootEl, "X\nY");
      await nextTick();

      expect(grid.getData()).toEqual([{ id: 1, name: "X", flag: 0 }]);
      expect(grid.getRecordset().updateRecords).toEqual([{ id: 1, name: "X", flag: 0 }]);
      expect(pasteEventKeys).toEqual([1]);
    }
  });

  it("rejects partial and full revertData when restored primary keys collide and preserves valid reverts (R28)", async () => {
    interface KeyRow {
      id: number;
      name: string;
    }
    const dispatchPaste = (rootEl: HTMLElement, text: string): void => {
      rootEl.focus();
      const pasteEvent = new Event("paste", { bubbles: true, cancelable: true });
      Object.defineProperty(pasteEvent, "clipboardData", {
        value: {
          getData: (type: string) => (type === "text/plain" ? text : ""),
        },
      });
      document.dispatchEvent(pasteEvent);
    };

    // 场景 1：局部回滚冲突拒绝，随后整批回滚 [2, 3] 成功
    {
      const [Table, tableApi] = useTable<KeyRow>({
        rowKey: "id",
        height: 240,
        columns: [
          { field: "id", title: "ID", width: 100 },
          { field: "name", title: "Name", width: 120 },
        ],
        data: [
          { id: 1, name: "A" },
          { id: 2, name: "B" },
        ],
        rangeSelection: true,
        clipboard: true,
        undoRedo: true,
        showCheckbox: true,
        showRadio: true,
      });
      const { host } = mountVue(() => createApp({ render: () => h(Table) }));
      await nextTick();
      const grid = tableApi.getGrid()!;
      const rootEl = host.querySelector<HTMLElement>(".ut-root")!;

      tableApi.setSelectedRowKeys([1]);
      tableApi.setRadioRowKey(1);

      grid.setSelectedRange({ startRow: 0, endRow: 0, startColId: "id", endColId: "id" });
      dispatchPaste(rootEl, "2\n3");
      await nextTick();

      const historyBefore = grid.getHistoryState();
      grid.revertData([3]);
      await nextTick();

      // 冲突被拒绝：ID 唯一，选中行 A、更新集与历史均保持原状
      expect(grid.getData()).toEqual([
        { id: 2, name: "A" },
        { id: 3, name: "B" },
      ]);
      expect(tableApi.getSelectedRowKeys()).toEqual([2]);
      expect(tableApi.getSelectedRows()).toEqual([{ id: 2, name: "A" }]);
      expect(tableApi.getRadioRowKey()).toBe(2);
      expect(tableApi.getRadioRow()).toEqual({ id: 2, name: "A" });
      expect(grid.getRecordset().updateRecords).toHaveLength(2);
      expect(grid.getHistoryState()).toEqual(historyBefore);

      // 同时回滚 [2, 3] 正常恢复两行
      grid.revertData([2, 3]);
      await nextTick();
      expect(grid.getData()).toEqual([
        { id: 1, name: "A" },
        { id: 2, name: "B" },
      ]);
      expect(tableApi.getSelectedRowKeys()).toEqual([1]);
      expect(tableApi.getSelectedRows()).toEqual([{ id: 1, name: "A" }]);
      expect(grid.getRecordset().updateRecords).toHaveLength(0);
      expect(grid.getHistoryState().dirtyCount).toBe(0);
    }

    // 场景 2：仅回滚不冲突的 [2] 及合法交换主键后整批回滚均正常
    {
      const [Table, tableApi] = useTable<KeyRow>({
        rowKey: "id",
        height: 240,
        columns: [
          { field: "id", title: "ID", width: 100 },
          { field: "name", title: "Name", width: 120 },
        ],
        data: [
          { id: 1, name: "A" },
          { id: 2, name: "B" },
        ],
        rangeSelection: true,
        clipboard: true,
        undoRedo: true,
      });
      const { host } = mountVue(() => createApp({ render: () => h(Table) }));
      await nextTick();
      const grid = tableApi.getGrid()!;
      const rootEl = host.querySelector<HTMLElement>(".ut-root")!;

      grid.setSelectedRange({ startRow: 0, endRow: 0, startColId: "id", endColId: "id" });
      dispatchPaste(rootEl, "2\n3");
      await nextTick();

      grid.revertData([2]);
      await nextTick();
      expect(grid.getData()).toEqual([
        { id: 1, name: "A" },
        { id: 3, name: "B" },
      ]);
      expect(grid.getHistoryState().dirtyCount).toBe(1);

      grid.revertData([3]);
      await nextTick();
      expect(grid.getData()).toEqual([
        { id: 1, name: "A" },
        { id: 2, name: "B" },
      ]);

      // 合法交换主键后同时回滚
      grid.setSelectedRange({ startRow: 0, endRow: 0, startColId: "id", endColId: "id" });
      dispatchPaste(rootEl, "2\n1");
      await nextTick();
      grid.revertData([2, 1]);
      await nextTick();
      expect(grid.getData()).toEqual([
        { id: 1, name: "A" },
        { id: 2, name: "B" },
      ]);
      expect(grid.getHistoryState().dirtyCount).toBe(0);
    }

    // 场景 3：全量回滚冲突（1 -> 3 后插入 id: 1）整批拒绝，不产生重复主键 [1, 2, 1]
    {
      const [Table, tableApi] = useTable<KeyRow>({
        rowKey: "id",
        height: 240,
        columns: [
          { field: "id", title: "ID", width: 100 },
          { field: "name", title: "Name", width: 120 },
        ],
        data: [
          { id: 1, name: "A" },
          { id: 2, name: "B" },
        ],
        rangeSelection: true,
        clipboard: true,
        undoRedo: true,
      });
      const { host } = mountVue(() => createApp({ render: () => h(Table) }));
      await nextTick();
      const grid = tableApi.getGrid()!;
      const rootEl = host.querySelector<HTMLElement>(".ut-root")!;

      grid.setSelectedRange({ startRow: 0, endRow: 0, startColId: "id", endColId: "id" });
      dispatchPaste(rootEl, "3");
      tableApi.insert({ id: 1, name: "other" });
      await nextTick();

      const historyBefore = grid.getHistoryState();
      expect(grid.undo()).toBe(false);
      grid.revertData();
      await nextTick();

      expect(grid.getData()).toEqual([
        { id: 3, name: "A" },
        { id: 2, name: "B" },
        { id: 1, name: "other" },
      ]);
      expect(grid.getRecordset().updateRecords).toEqual([{ id: 3, name: "A" }]);
      expect(grid.getHistoryState()).toEqual(historyBefore);
    }
  });

  it("clears removed rows from history so reusing deleted IDs cannot mutate new rows while keeping surviving batch edits (R29)", async () => {
    interface KeyRow {
      id: number;
      name: string;
    }
    const dispatchPaste = (rootEl: HTMLElement, text: string): void => {
      rootEl.focus();
      const pasteEvent = new Event("paste", { bubbles: true, cancelable: true });
      Object.defineProperty(pasteEvent, "clipboardData", {
        value: {
          getData: (type: string) => (type === "text/plain" ? text : ""),
        },
      });
      document.dispatchEvent(pasteEvent);
    };

    // 场景 1：改主键 1 -> 3 后删除 3 并插入新行 3，undo/redo 不影响新行
    {
      const [Table, tableApi] = useTable<KeyRow>({
        rowKey: "id",
        height: 240,
        columns: [
          { field: "id", title: "ID", width: 100 },
          { field: "name", title: "Name", width: 120 },
        ],
        data: [
          { id: 1, name: "A" },
          { id: 2, name: "B" },
        ],
        rangeSelection: true,
        clipboard: true,
        undoRedo: true,
      });
      const { host } = mountVue(() => createApp({ render: () => h(Table) }));
      await nextTick();
      const grid = tableApi.getGrid()!;
      const rootEl = host.querySelector<HTMLElement>(".ut-root")!;

      grid.setSelectedRange({ startRow: 0, endRow: 0, startColId: "id", endColId: "id" });
      dispatchPaste(rootEl, "3");
      tableApi.remove(3);
      tableApi.insert({ id: 3, name: "other" });
      await nextTick();

      expect(grid.undo()).toBe(false);
      expect(grid.redo()).toBe(false);
      expect(grid.getData()).toEqual([
        { id: 2, name: "B" },
        { id: 3, name: "other" },
      ]);
      expect(grid.getHistoryState().dirtyCount).toBe(0);
    }

    // 场景 2：改普通字段后删除 1 并插入新行 1，undo 不影响新行
    {
      const [Table, tableApi] = useTable<KeyRow>({
        rowKey: "id",
        height: 240,
        columns: [
          { field: "id", title: "ID", width: 100 },
          { field: "name", title: "Name", width: 120 },
        ],
        data: [
          { id: 1, name: "A" },
          { id: 2, name: "B" },
        ],
        rangeSelection: true,
        clipboard: true,
        undoRedo: true,
      });
      const { host } = mountVue(() => createApp({ render: () => h(Table) }));
      await nextTick();
      const grid = tableApi.getGrid()!;
      const rootEl = host.querySelector<HTMLElement>(".ut-root")!;

      grid.setSelectedRange({ startRow: 0, endRow: 0, startColId: "name", endColId: "name" });
      dispatchPaste(rootEl, "New");
      tableApi.remove(1);
      tableApi.insert({ id: 1, name: "other" });
      await nextTick();

      expect(grid.undo()).toBe(false);
      expect(grid.getData()).toEqual([
        { id: 2, name: "B" },
        { id: 1, name: "other" },
      ]);
      expect(grid.getHistoryState().dirtyCount).toBe(0);
    }

    // 场景 3：同批修改 A 和 B 后只删除 A，B 的历史仍可独立 undo / redo
    {
      const [Table, tableApi] = useTable<KeyRow>({
        rowKey: "id",
        height: 240,
        columns: [
          { field: "id", title: "ID", width: 100 },
          { field: "name", title: "Name", width: 120 },
        ],
        data: [
          { id: 1, name: "A" },
          { id: 2, name: "B" },
        ],
        rangeSelection: true,
        clipboard: true,
        undoRedo: true,
      });
      const { host } = mountVue(() => createApp({ render: () => h(Table) }));
      await nextTick();
      const grid = tableApi.getGrid()!;
      const rootEl = host.querySelector<HTMLElement>(".ut-root")!;

      grid.setSelectedRange({ startRow: 0, endRow: 0, startColId: "name", endColId: "name" });
      dispatchPaste(rootEl, "A2\nB2");
      tableApi.remove(1);
      await nextTick();

      expect(grid.undo()).toBe(true);
      await nextTick();
      expect(grid.getData()).toEqual([{ id: 2, name: "B" }]);
      expect(grid.getHistoryState().dirtyCount).toBe(0);

      expect(grid.redo()).toBe(true);
      await nextTick();
      expect(grid.getData()).toEqual([{ id: 2, name: "B2" }]);
      expect(grid.getHistoryState().dirtyCount).toBe(1);
    }
  });

  it("detects hidden tree node key collisions under active filter and fully undoes/redoes filtered parent-child batches (R30)", async () => {
    interface TreeRow {
      id: number;
      name: string;
      children?: TreeRow[];
    }
    const dispatchPaste = (rootEl: HTMLElement, text: string): void => {
      rootEl.focus();
      const pasteEvent = new Event("paste", { bubbles: true, cancelable: true });
      Object.defineProperty(pasteEvent, "clipboardData", {
        value: {
          getData: (type: string) => (type === "text/plain" ? text : ""),
        },
      });
      document.dispatchEvent(pasteEvent);
    };

    // 场景 1：筛选隐藏根行与子行后，向可见行粘贴隐藏子行 ID 2 与隐藏根行 ID 1 均拒绝冲突
    {
      const [Table, tableApi] = useTable<TreeRow>({
        rowKey: "id",
        height: 240,
        columns: [
          { field: "id", title: "ID", width: 100 },
          { field: "name", title: "Name", width: 120, filter: true },
        ],
        data: [
          { id: 1, name: "AA", children: [{ id: 2, name: "BB" }] },
          { id: 3, name: "CC" },
        ],
        tree: { childrenField: "children", defaultExpandAll: true },
        rangeSelection: true,
        clipboard: true,
        undoRedo: true,
      });
      const { host } = mountVue(() => createApp({ render: () => h(Table) }));
      await nextTick();
      const grid = tableApi.getGrid()!;
      const rootEl = host.querySelector<HTMLElement>(".ut-root")!;

      grid.setFilter("name", { type: "text", text: "CC" });
      await nextTick();
      expect(grid.getDisplayData().map((r) => r.id)).toEqual([3]);

      grid.setSelectedRange({ startRow: 0, endRow: 0, startColId: "id", endColId: "id" });
      dispatchPaste(rootEl, "2");
      grid.setSelectedRange({ startRow: 0, endRow: 0, startColId: "id", endColId: "id" });
      dispatchPaste(rootEl, "1");
      await nextTick();

      grid.clearFilters();
      await nextTick();
      expect(grid.getDisplayData().map((r) => ({ id: r.id, name: r.name }))).toEqual([
        { id: 1, name: "AA" },
        { id: 2, name: "BB" },
        { id: 3, name: "CC" },
      ]);
      expect(grid.getHistoryState().undoCount).toBe(0);
    }

    // 场景 2：展开树将父子名称同批粘贴为 XP/XC，筛选 CC 后 undo/redo 完整还原父子行
    {
      const undoEvents: Array<{ rowKey: string | number; name: string }> = [];
      const [Table, tableApi] = useTable<TreeRow>({
        rowKey: "id",
        height: 240,
        columns: [
          { field: "id", title: "ID", width: 100 },
          { field: "name", title: "Name", width: 120, filter: true },
        ],
        data: [
          { id: 1, name: "AA", children: [{ id: 2, name: "BB" }] },
          { id: 3, name: "CC" },
        ],
        tree: { childrenField: "children", defaultExpandAll: true },
        rangeSelection: true,
        clipboard: true,
        undoRedo: true,
      });
      const { host } = mountVue(() =>
        createApp({
          render: () =>
            h(Table, {
              onRowChange: (payload) => {
                if (payload.source === "undo") {
                  undoEvents.push({ rowKey: payload.rowKey, name: payload.row.name });
                }
              },
            }),
        }),
      );
      await nextTick();
      const grid = tableApi.getGrid()!;
      const rootEl = host.querySelector<HTMLElement>(".ut-root")!;

      grid.setSelectedRange({ startRow: 0, endRow: 0, startColId: "name", endColId: "name" });
      dispatchPaste(rootEl, "XP\nXC");
      await nextTick();
      expect(grid.getHistoryState().dirtyCount).toBe(2);

      grid.setFilter("name", { type: "text", text: "CC" });
      await nextTick();

      expect(grid.undo()).toBe(true);
      await nextTick();
      expect(undoEvents).toEqual([
        { rowKey: 1, name: "AA" },
        { rowKey: 2, name: "BB" },
      ]);
      expect(grid.getHistoryState().dirtyCount).toBe(0);

      grid.clearFilters();
      await nextTick();
      expect(grid.getDisplayData().map((r) => ({ id: r.id, name: r.name }))).toEqual([
        { id: 1, name: "AA" },
        { id: 2, name: "BB" },
        { id: 3, name: "CC" },
      ]);

      grid.setFilter("name", { type: "text", text: "CC" });
      await nextTick();
      expect(grid.redo()).toBe(true);
      await nextTick();
      expect(grid.getHistoryState().dirtyCount).toBe(2);

      grid.clearFilters();
      await nextTick();
      expect(grid.getDisplayData().map((r) => ({ id: r.id, name: r.name }))).toEqual([
        { id: 1, name: "XP" },
        { id: 2, name: "XC" },
        { id: 3, name: "CC" },
      ]);
    }
  });

  it("rejects duplicate primary keys across all single-row write entrypoints while preserving valid key updates (R31)", async () => {
    interface StrKeyRow {
      id: string;
      name: string;
    }

    // 1. tableApi.updateRow("a", { id: "b" })
    {
      const rowChanges: unknown[] = [];
      const [Table, tableApi] = useTable<StrKeyRow>({
        rowKey: "id",
        height: 200,
        columns: [
          { field: "id", title: "ID", width: 100 },
          { field: "name", title: "Name", width: 120 },
        ],
        data: [
          { id: "a", name: "A" },
          { id: "b", name: "B" },
        ],
        undoRedo: true,
      });
      mountVue(() =>
        createApp({
          render: () => h(Table, { onRowChange: (p) => rowChanges.push(p) }),
        }),
      );
      await nextTick();
      const grid = tableApi.getGrid()!;

      tableApi.updateRow("a", { id: "b" });
      await nextTick();
      expect(grid.getData()).toEqual([
        { id: "a", name: "A" },
        { id: "b", name: "B" },
      ]);
      expect(rowChanges).toHaveLength(0);
      expect(grid.getRecordset().updateRecords).toHaveLength(0);
      expect(grid.getHistoryState().undoCount).toBe(0);

      // 合法新主键正常更新
      tableApi.updateRow("a", { id: "c" });
      await nextTick();
      expect(grid.getData()[0]).toEqual({ id: "c", name: "A" });
      expect(rowChanges).toHaveLength(1);
    }

    // 2. 渲染器 params.setValue("id", "b") 与 params.setValues({ id: "b" })
    for (const mode of ["setValue", "setValues"] as const) {
      const rowChanges: unknown[] = [];
      let triggerConflict: (() => void) | null = null;
      let triggerValid: (() => void) | null = null;
      const [Table, tableApi] = useTable<StrKeyRow>({
        rowKey: "id",
        height: 200,
        columns: [
          {
            field: "id",
            title: "ID",
            width: 100,
            slots: {
              default: (params) => {
                if (params.rowKey === "a") {
                  triggerConflict = () => {
                    if (mode === "setValue") {
                      params.setValue("id", "b");
                    } else {
                      params.setValues({ id: "b", name: "A2" });
                    }
                  };
                  triggerValid = () => {
                    if (mode === "setValue") {
                      params.setValue("id", "c");
                    } else {
                      params.setValues({ id: "c", name: "A2" });
                    }
                  };
                }
                return h("span", String(params.value));
              },
            },
          },
          { field: "name", title: "Name", width: 120 },
        ],
        data: [
          { id: "a", name: "A" },
          { id: "b", name: "B" },
        ],
        undoRedo: true,
      });
      mountVue(() =>
        createApp({
          render: () => h(Table, { onRowChange: (p) => rowChanges.push(p) }),
        }),
      );
      await nextTick();
      const grid = tableApi.getGrid()!;

      expect(triggerConflict).not.toBeNull();
      triggerConflict!();
      await nextTick();
      expect(grid.getData()).toEqual([
        { id: "a", name: "A" },
        { id: "b", name: "B" },
      ]);
      expect(rowChanges).toHaveLength(0);
      expect(grid.getRecordset().updateRecords).toHaveLength(0);
      expect(grid.getHistoryState().undoCount).toBe(0);
      expect(grid.getHistoryState().dirtyCount).toBe(0);

      triggerValid!();
      await nextTick();
      expect(grid.getData()[0]).toEqual(
        mode === "setValue" ? { id: "c", name: "A" } : { id: "c", name: "A2" },
      );
      expect(rowChanges).toHaveLength(1);
      expect(grid.getHistoryState().undoCount).toBe(1);
    }

    // 3. grid.find("a") + grid.replaceActive("b")
    {
      const rowChanges: unknown[] = [];
      const [Table, tableApi] = useTable<StrKeyRow>({
        rowKey: "id",
        height: 200,
        columns: [
          { field: "id", title: "ID", width: 100 },
          { field: "name", title: "Name", width: 120 },
        ],
        data: [
          { id: "a", name: "A" },
          { id: "b", name: "B" },
        ],
        search: true,
        undoRedo: true,
      });
      mountVue(() =>
        createApp({
          render: () => h(Table, { onRowChange: (p) => rowChanges.push(p) }),
        }),
      );
      await nextTick();
      const grid = tableApi.getGrid()!;

      grid.find("a", { caseSensitive: true });
      expect(grid.replaceActive("b")).toBe(false);
      await nextTick();
      expect(grid.getData()).toEqual([
        { id: "a", name: "A" },
        { id: "b", name: "B" },
      ]);
      expect(rowChanges).toHaveLength(0);
      expect(grid.getRecordset().updateRecords).toHaveLength(0);
      expect(grid.getHistoryState().undoCount).toBe(0);

      // 合法替换成功
      expect(grid.replaceActive("c")).toBe(true);
      await nextTick();
      expect(grid.getData()[0]).toEqual({ id: "c", name: "A" });
    }

    // 4. 数字 0 与自定义 getRowKey 合法更新与冲突拦截
    {
      interface NumRow {
        id: number;
        name: string;
      }
      const [NumTable, numApi] = useTable<NumRow>({
        rowKey: "id",
        height: 200,
        columns: [
          { field: "id", title: "ID", width: 100 },
          { field: "name", title: "Name", width: 120 },
        ],
        data: [
          { id: 1, name: "A" },
          { id: 2, name: "B" },
        ],
      });
      mountVue(() => createApp({ render: () => h(NumTable) }));
      await nextTick();
      numApi.updateRow(1, { id: 0 });
      await nextTick();
      expect(numApi.getData()).toEqual([
        { id: 0, name: "A" },
        { id: 2, name: "B" },
      ]);
      numApi.updateRow(2, { id: 0 });
      await nextTick();
      expect(numApi.getData()).toEqual([
        { id: 0, name: "A" },
        { id: 2, name: "B" },
      ]);

      interface CustomKeyRow {
        group: string;
        code: string;
      }
      const [CustomTable, customApi] = useTable<CustomKeyRow>({
        getRowKey: (row) => `${row.group}-${row.code}`,
        height: 200,
        columns: [
          { field: "group", title: "Group", width: 100 },
          { field: "code", title: "Code", width: 100 },
        ],
        data: [
          { group: "g1", code: "1" },
          { group: "g1", code: "2" },
        ],
      });
      mountVue(() => createApp({ render: () => h(CustomTable) }));
      await nextTick();
      customApi.updateRow("g1-1", { code: "2" });
      await nextTick();
      expect(customApi.getData()).toEqual([
        { group: "g1", code: "1" },
        { group: "g1", code: "2" },
      ]);
      customApi.updateRow("g1-1", { code: "3" });
      await nextTick();
      expect(customApi.getData()).toEqual([
        { group: "g1", code: "3" },
        { group: "g1", code: "2" },
      ]);
    }
  });

  it("keeps dirtyCount isolated for colon-prefixed string keys when reverting one row and undoing another (R32)", async () => {
    interface ColonRow {
      id: string;
      name: string;
    }
    const dispatchPaste = (rootEl: HTMLElement, text: string): void => {
      rootEl.focus();
      const pasteEvent = new Event("paste", { bubbles: true, cancelable: true });
      Object.defineProperty(pasteEvent, "clipboardData", {
        value: {
          getData: (type: string) => (type === "text/plain" ? text : ""),
        },
      });
      document.dispatchEvent(pasteEvent);
    };

    const [Table, tableApi] = useTable<ColonRow>({
      rowKey: "id",
      height: 240,
      columns: [
        { field: "id", title: "ID", width: 100 },
        { field: "name", title: "Name", width: 120 },
      ],
      data: [
        { id: "a", name: "Alpha" },
        { id: "a:b", name: "Beta" },
      ],
      rangeSelection: true,
      clipboard: true,
      undoRedo: true,
    });
    const { host } = mountVue(() => createApp({ render: () => h(Table) }));
    await nextTick();
    const grid = tableApi.getGrid()!;
    const rootEl = host.querySelector<HTMLElement>(".ut-root")!;

    grid.setSelectedRange({ startRow: 0, endRow: 0, startColId: "name", endColId: "name" });
    dispatchPaste(rootEl, "X\nY");
    grid.setSelectedRange({ startRow: 0, endRow: 0, startColId: "id", endColId: "id" });
    dispatchPaste(rootEl, "c");
    await nextTick();

    grid.revertData(["c"]);
    await nextTick();
    expect(grid.getData()).toEqual([
      { id: "a", name: "Alpha" },
      { id: "a:b", name: "Y" },
    ]);
    expect(grid.getHistoryState().dirtyCount).toBe(1);

    expect(grid.undo()).toBe(true);
    await nextTick();
    expect(grid.getData()).toEqual([
      { id: "a", name: "Alpha" },
      { id: "a:b", name: "Beta" },
    ]);
    expect(grid.getHistoryState().dirtyCount).toBe(0);
  });

  it("registers batch updates before emitting row-change during undo/redo so listener mutations or removals are preserved (R33)", async () => {
    interface FlagRow {
      id: number;
      name: string;
      flag: number;
    }
    const dispatchPaste = (rootEl: HTMLElement, text: string): void => {
      rootEl.focus();
      const pasteEvent = new Event("paste", { bubbles: true, cancelable: true });
      Object.defineProperty(pasteEvent, "clipboardData", {
        value: {
          getData: (type: string) => (type === "text/plain" ? text : ""),
        },
      });
      document.dispatchEvent(pasteEvent);
    };

    // 1. undo 回调中更新第 2 行 flag
    {
      const [Table, tableApi] = useTable<FlagRow>({
        rowKey: "id",
        height: 240,
        columns: [
          { field: "id", title: "ID", width: 80 },
          { field: "name", title: "Name", width: 120 },
          { field: "flag", title: "Flag", width: 80 },
        ],
        data: [
          { id: 1, name: "A", flag: 0 },
          { id: 2, name: "B", flag: 0 },
        ],
        rangeSelection: true,
        clipboard: true,
        undoRedo: true,
      });
      const { host } = mountVue(() => createApp({ render: () => h(Table) }));
      await nextTick();
      const grid = tableApi.getGrid()!;
      const rootEl = host.querySelector<HTMLElement>(".ut-root")!;

      grid.setSelectedRange({ startRow: 0, endRow: 0, startColId: "name", endColId: "name" });
      dispatchPaste(rootEl, "X\nY");
      await nextTick();

      grid.on("row-change", ({ source, rowKey }) => {
        if (source === "undo" && rowKey === 1) {
          grid.updateRow(2, { flag: 1 });
        }
      });

      expect(grid.undo()).toBe(true);
      await nextTick();

      const expectedRow2: FlagRow = { id: 2, name: "B", flag: 1 };
      expect(grid.getData()[1]).toEqual(expectedRow2);
      expect(grid.getDisplayData()[1]).toEqual(expectedRow2);
      expect(grid.getRecordset().updateRecords.find((r) => r.id === 2)).toEqual(expectedRow2);
    }

    // 2. redo 回调中更新第 2 行 flag
    {
      const [Table, tableApi] = useTable<FlagRow>({
        rowKey: "id",
        height: 240,
        columns: [
          { field: "id", title: "ID", width: 80 },
          { field: "name", title: "Name", width: 120 },
          { field: "flag", title: "Flag", width: 80 },
        ],
        data: [
          { id: 1, name: "A", flag: 0 },
          { id: 2, name: "B", flag: 0 },
        ],
        rangeSelection: true,
        clipboard: true,
        undoRedo: true,
      });
      const { host } = mountVue(() => createApp({ render: () => h(Table) }));
      await nextTick();
      const grid = tableApi.getGrid()!;
      const rootEl = host.querySelector<HTMLElement>(".ut-root")!;

      grid.setSelectedRange({ startRow: 0, endRow: 0, startColId: "name", endColId: "name" });
      dispatchPaste(rootEl, "X\nY");
      expect(grid.undo()).toBe(true);
      await nextTick();

      grid.on("row-change", ({ source, rowKey }) => {
        if (source === "redo" && rowKey === 1) {
          grid.updateRow(2, { flag: 1 });
        }
      });

      expect(grid.redo()).toBe(true);
      await nextTick();

      const expectedRow2: FlagRow = { id: 2, name: "Y", flag: 1 };
      expect(grid.getData()[1]).toEqual(expectedRow2);
      expect(grid.getDisplayData()[1]).toEqual(expectedRow2);
      expect(grid.getRecordset().updateRecords.find((r) => r.id === 2)).toEqual(expectedRow2);
    }

    // 3. undo 回调中删除第 2 行，updateRecords 不得再次包含第 2 行
    {
      const undoEventKeys: Array<string | number> = [];
      const [Table, tableApi] = useTable<FlagRow>({
        rowKey: "id",
        height: 240,
        columns: [
          { field: "id", title: "ID", width: 80 },
          { field: "name", title: "Name", width: 120 },
          { field: "flag", title: "Flag", width: 80 },
        ],
        data: [
          { id: 1, name: "A", flag: 0 },
          { id: 2, name: "B", flag: 0 },
        ],
        rangeSelection: true,
        clipboard: true,
        undoRedo: true,
      });
      const { host } = mountVue(() => createApp({ render: () => h(Table) }));
      await nextTick();
      const grid = tableApi.getGrid()!;
      const rootEl = host.querySelector<HTMLElement>(".ut-root")!;

      grid.setSelectedRange({ startRow: 0, endRow: 0, startColId: "name", endColId: "name" });
      dispatchPaste(rootEl, "X\nY");
      await nextTick();

      grid.on("row-change", ({ source, rowKey }) => {
        if (source === "undo") {
          undoEventKeys.push(rowKey);
          if (rowKey === 1) {
            tableApi.remove(2);
          }
        }
      });

      expect(grid.undo()).toBe(true);
      await nextTick();

      expect(grid.getData()).toEqual([{ id: 1, name: "A", flag: 0 }]);
      expect(grid.getRecordset().updateRecords.some((r) => r.id === 2)).toBe(false);
      expect(grid.getRecordset().removeRecords.some((r) => r.id === 2)).toBe(true);
      expect(undoEventKeys).toEqual([1]);
    }
  });

  it("evaluates normal paste cells against latest row state without pre-skipping initially equal values (R34)", async () => {
    interface FlagRow {
      id: number;
      name: string;
      flag: number;
    }
    const dispatchPaste = (rootEl: HTMLElement, text: string): void => {
      rootEl.focus();
      const pasteEvent = new Event("paste", { bubbles: true, cancelable: true });
      Object.defineProperty(pasteEvent, "clipboardData", {
        value: {
          getData: (type: string) => (type === "text/plain" ? text : ""),
        },
      });
      document.dispatchEvent(pasteEvent);
    };

    // 1. 回调将第 2 行改为 linked 后粘贴 X\nB，粘贴后为 X/B（2 脏格），撤销恢复 A/linked，重做恢复 X/B
    {
      const [Table, tableApi] = useTable<FlagRow>({
        rowKey: "id",
        height: 240,
        columns: [
          { field: "id", title: "ID", width: 80 },
          { field: "name", title: "Name", width: 120 },
          { field: "flag", title: "Flag", width: 80 },
        ],
        data: [
          { id: 1, name: "A", flag: 0 },
          { id: 2, name: "B", flag: 0 },
        ],
        rangeSelection: true,
        clipboard: true,
        undoRedo: true,
      });
      const { host } = mountVue(() => createApp({ render: () => h(Table) }));
      await nextTick();
      const grid = tableApi.getGrid()!;
      const rootEl = host.querySelector<HTMLElement>(".ut-root")!;

      grid.on("row-change", ({ source, rowKey }) => {
        if (source === "paste" && rowKey === 1) {
          grid.updateRow(2, { name: "linked" });
        }
      });

      grid.setSelectedRange({ startRow: 0, endRow: 0, startColId: "name", endColId: "name" });
      dispatchPaste(rootEl, "X\nB");
      await nextTick();

      expect(grid.getData().map((r) => r.name)).toEqual(["X", "B"]);
      expect(grid.getHistoryState().dirtyCount).toBe(2);

      expect(grid.undo()).toBe(true);
      await nextTick();
      expect(grid.getData().map((r) => r.name)).toEqual(["A", "linked"]);

      expect(grid.redo()).toBe(true);
      await nextTick();
      expect(grid.getData().map((r) => r.name)).toEqual(["X", "B"]);
    }

    // 2. 多列粘贴按最新值判断；无回调且无变化时不产生多余事件
    {
      const pasteEvents: Array<string | number> = [];
      const [Table, tableApi] = useTable<FlagRow>({
        rowKey: "id",
        height: 240,
        columns: [
          { field: "id", title: "ID", width: 80 },
          { field: "name", title: "Name", width: 120 },
          { field: "flag", title: "Flag", width: 80 },
        ],
        data: [
          { id: 1, name: "A", flag: 0 },
          { id: 2, name: "B", flag: 0 },
        ],
        rangeSelection: true,
        clipboard: true,
        undoRedo: true,
      });
      const { host } = mountVue(() => createApp({ render: () => h(Table) }));
      await nextTick();
      const grid = tableApi.getGrid()!;
      const rootEl = host.querySelector<HTMLElement>(".ut-root")!;

      // 无回调、与原值完全相同时不产生事件与历史
      grid.on("row-change", ({ source, rowKey }) => {
        if (source === "paste") pasteEvents.push(rowKey);
      });
      grid.setSelectedRange({ startRow: 0, endRow: 0, startColId: "name", endColId: "name" });
      dispatchPaste(rootEl, "A\t0\nB\t0");
      await nextTick();
      expect(pasteEvents).toEqual([]);
      expect(grid.getHistoryState().undoCount).toBe(0);

      // 多列粘贴时回调修改第 2 行两列，第 2 行粘贴 B\t1（其中 B 与初值相同）按最新值判断写入
      grid.on("row-change", ({ source, rowKey }) => {
        if (source === "paste" && rowKey === 1) {
          grid.updateRow(2, { name: "linked", flag: 9 });
        }
      });
      grid.setSelectedRange({ startRow: 0, endRow: 0, startColId: "name", endColId: "name" });
      dispatchPaste(rootEl, "X\t5\nB\t1");
      await nextTick();
      expect(grid.getData()).toEqual([
        { id: 1, name: "X", flag: 5 },
        { id: 2, name: "B", flag: 1 },
      ]);
      expect(pasteEvents).toEqual([1, 2]);
    }
  });

  it("writes to full source tree nodes under partial tree filter and preserves hidden siblings (R35)", async () => {
    interface TreeRow {
      id: number;
      name: string;
      children?: TreeRow[];
    }
    const dispatchPaste = (rootEl: HTMLElement, text: string): void => {
      rootEl.focus();
      const pasteEvent = new Event("paste", { bubbles: true, cancelable: true });
      Object.defineProperty(pasteEvent, "clipboardData", {
        value: {
          getData: (type: string) => (type === "text/plain" ? text : ""),
        },
      });
      document.dispatchEvent(pasteEvent);
    };
    const makeTreeData = (): TreeRow[] => [
      {
        id: 1,
        name: "AA",
        children: [
          { id: 2, name: "BB" },
          { id: 4, name: "DD" },
        ],
      },
      { id: 3, name: "CC" },
    ];

    // 1. 筛选 BB 后向 ID 列粘贴 2\n1 交换父子 ID，清除筛选为 2, 1 且 DD 仍在，撤销恢复 1, 2
    {
      const [Table, tableApi] = useTable<TreeRow>({
        rowKey: "id",
        height: 240,
        columns: [
          { field: "id", title: "ID", width: 100 },
          { field: "name", title: "Name", width: 120, filter: true },
        ],
        data: makeTreeData(),
        tree: { childrenField: "children", defaultExpandAll: true },
        rangeSelection: true,
        clipboard: true,
        undoRedo: true,
      });
      const { host } = mountVue(() => createApp({ render: () => h(Table) }));
      await nextTick();
      const grid = tableApi.getGrid()!;
      const rootEl = host.querySelector<HTMLElement>(".ut-root")!;

      grid.setFilter("name", { type: "text", text: "BB" });
      await nextTick();
      expect(grid.getDisplayData().map((r) => r.id)).toEqual([1, 2]);

      grid.setSelectedRange({ startRow: 0, endRow: 0, startColId: "id", endColId: "id" });
      dispatchPaste(rootEl, "2\n1");
      await nextTick();

      grid.clearFilters();
      await nextTick();
      expect(grid.getDisplayData().map((r) => ({ id: r.id, name: r.name }))).toEqual([
        { id: 2, name: "AA" },
        { id: 1, name: "BB" },
        { id: 4, name: "DD" },
        { id: 3, name: "CC" },
      ]);
      expect(grid.getData()[0]!.id).toBe(2);
      expect(grid.getData()[0]!.children?.map((c) => c.id)).toEqual([1, 4]);

      expect(grid.undo()).toBe(true);
      await nextTick();
      expect(grid.getData()[0]!.id).toBe(1);
      expect(grid.getData()[0]!.children?.map((c) => c.id)).toEqual([2, 4]);
    }

    // 2. 筛选 BB 下 updateRow / 粘贴 / undo / revertData 均写回源树且更新记录保留完整子树
    {
      const [Table, tableApi] = useTable<TreeRow>({
        rowKey: "id",
        height: 240,
        columns: [
          { field: "id", title: "ID", width: 100 },
          { field: "name", title: "Name", width: 120, filter: true },
        ],
        data: makeTreeData(),
        tree: { childrenField: "children", defaultExpandAll: true },
        rangeSelection: true,
        clipboard: true,
        undoRedo: true,
      });
      const { host } = mountVue(() => createApp({ render: () => h(Table) }));
      await nextTick();
      const grid = tableApi.getGrid()!;
      const rootEl = host.querySelector<HTMLElement>(".ut-root")!;

      grid.setFilter("name", { type: "text", text: "BB" });
      await nextTick();

      grid.updateRow(1, { name: "changed" });
      await nextTick();
      const updatedParent = grid.getRecordset().updateRecords.find((r) => r.id === 1);
      expect(updatedParent?.name).toBe("changed");
      expect(updatedParent?.children?.map((c) => c.id)).toEqual([2, 4]);

      grid.clearFilters();
      await nextTick();
      expect(grid.getData()[0]!.name).toBe("changed");
      expect(grid.getData()[0]!.children?.map((c) => c.id)).toEqual([2, 4]);

      // 筛选下向父行粘贴 XP，再 undo 还原
      grid.setFilter("name", { type: "text", text: "BB" });
      await nextTick();
      grid.setSelectedRange({ startRow: 0, endRow: 0, startColId: "name", endColId: "name" });
      dispatchPaste(rootEl, "XP");
      await nextTick();
      expect(grid.getData()[0]!.name).toBe("XP");
      expect(grid.getData()[0]!.children?.map((c) => c.id)).toEqual([2, 4]);

      expect(grid.undo()).toBe(true);
      await nextTick();
      grid.clearFilters();
      await nextTick();
      expect(grid.getData()[0]!.name).toBe("changed");
      expect(grid.getData()[0]!.children?.map((c) => c.id)).toEqual([2, 4]);

      // 筛选下 revertData([1]) 还原到原始 AA 且保留完整子树
      grid.setFilter("name", { type: "text", text: "BB" });
      await nextTick();
      grid.revertData([1]);
      await nextTick();
      grid.clearFilters();
      await nextTick();
      expect(grid.getData()[0]!.name).toBe("AA");
      expect(grid.getData()[0]!.children?.map((c) => c.id)).toEqual([2, 4]);
      expect(grid.getRecordset().updateRecords).toHaveLength(0);
    }
  });

  it("clears descendant history, dirty cells, and updateRecords when removing a parent tree node (R36)", async () => {
    interface TreeRow {
      id: number;
      name: string;
      children?: TreeRow[];
    }
    const dispatchPaste = (rootEl: HTMLElement, text: string): void => {
      rootEl.focus();
      const pasteEvent = new Event("paste", { bubbles: true, cancelable: true });
      Object.defineProperty(pasteEvent, "clipboardData", {
        value: {
          getData: (type: string) => (type === "text/plain" ? text : ""),
        },
      });
      document.dispatchEvent(pasteEvent);
    };
    const makeTreeData = (): TreeRow[] => [
      {
        id: 1,
        name: "AA",
        children: [
          { id: 2, name: "BB" },
          { id: 4, name: "DD" },
        ],
      },
      { id: 3, name: "CC" },
    ];

    // 1. 删除父行后子行不在 updateRecords / dirtyCount / history 中，复用 ID 后 undo 不影响新行
    {
      const [Table, tableApi] = useTable<TreeRow>({
        rowKey: "id",
        height: 240,
        columns: [
          { field: "id", title: "ID", width: 100 },
          { field: "name", title: "Name", width: 120 },
        ],
        data: makeTreeData(),
        tree: { childrenField: "children", defaultExpandAll: true },
        rangeSelection: true,
        clipboard: true,
        undoRedo: true,
      });
      const { host } = mountVue(() => createApp({ render: () => h(Table) }));
      await nextTick();
      const grid = tableApi.getGrid()!;
      const rootEl = host.querySelector<HTMLElement>(".ut-root")!;

      grid.setSelectedRange({ startRow: 0, endRow: 0, startColId: "name", endColId: "name" });
      dispatchPaste(rootEl, "XP\nXC");
      await nextTick();
      expect(grid.getHistoryState().dirtyCount).toBe(2);

      tableApi.remove(1);
      await nextTick();
      expect(grid.getRecordset().updateRecords.some((r) => r.id === 2)).toBe(false);
      expect(grid.getHistoryState().dirtyCount).toBe(0);

      tableApi.insert({ id: 2, name: "OTHER" });
      await nextTick();
      expect(grid.undo()).toBe(false);
      expect(grid.redo()).toBe(false);
      expect(grid.getData().find((r) => r.id === 2)).toEqual({ id: 2, name: "OTHER" });
    }

    // 2. 同批修改父子分支与独立分支 CC，删除父行后独立分支仍可正常 undo / redo
    {
      const [Table, tableApi] = useTable<TreeRow>({
        rowKey: "id",
        height: 240,
        columns: [
          { field: "id", title: "ID", width: 100 },
          { field: "name", title: "Name", width: 120 },
        ],
        data: makeTreeData(),
        tree: { childrenField: "children", defaultExpandAll: true },
        rangeSelection: true,
        clipboard: true,
        undoRedo: true,
      });
      const { host } = mountVue(() => createApp({ render: () => h(Table) }));
      await nextTick();
      const grid = tableApi.getGrid()!;
      const rootEl = host.querySelector<HTMLElement>(".ut-root")!;

      grid.setSelectedRange({ startRow: 0, endRow: 0, startColId: "name", endColId: "name" });
      dispatchPaste(rootEl, "XP\nXC\nXD\nXZ");
      await nextTick();

      tableApi.remove(1);
      await nextTick();
      expect(grid.getHistoryState().dirtyCount).toBe(1);

      expect(grid.undo()).toBe(true);
      await nextTick();
      expect(grid.getData()).toEqual([{ id: 3, name: "CC" }]);
      expect(grid.getHistoryState().dirtyCount).toBe(0);

      expect(grid.redo()).toBe(true);
      await nextTick();
      expect(grid.getData()).toEqual([{ id: 3, name: "XZ" }]);
      expect(grid.getHistoryState().dirtyCount).toBe(1);
    }
  });

  it("synchronizes in-flight paste history and pending targets when row-change removes, rekeys, or replaces rows (R37)", async () => {
    interface KeyRow {
      id: number;
      name: string;
    }
    const dispatchPaste = (rootEl: HTMLElement, text: string): void => {
      rootEl.focus();
      const pasteEvent = new Event("paste", { bubbles: true, cancelable: true });
      Object.defineProperty(pasteEvent, "clipboardData", {
        value: {
          getData: (type: string) => (type === "text/plain" ? text : ""),
        },
      });
      document.dispatchEvent(pasteEvent);
    };

    // 1. 首行回调 api.remove(1)，之后插入 { id: 1, name: "other" } 并 undo 不影响新行
    {
      const [Table, tableApi] = useTable<KeyRow>({
        rowKey: "id",
        height: 240,
        columns: [
          { field: "id", title: "ID", width: 100 },
          { field: "name", title: "Name", width: 120 },
        ],
        data: [
          { id: 1, name: "A" },
          { id: 2, name: "B" },
        ],
        rangeSelection: true,
        clipboard: true,
        undoRedo: true,
      });
      const { host } = mountVue(() => createApp({ render: () => h(Table) }));
      await nextTick();
      const grid = tableApi.getGrid()!;
      const rootEl = host.querySelector<HTMLElement>(".ut-root")!;

      grid.on("row-change", ({ source, rowKey }) => {
        if (source === "paste" && rowKey === 1) {
          tableApi.remove(1);
        }
      });

      grid.setSelectedRange({ startRow: 0, endRow: 0, startColId: "name", endColId: "name" });
      dispatchPaste(rootEl, "X\nY");
      await nextTick();
      expect(grid.getHistoryState().dirtyCount).toBe(1);

      tableApi.insert({ id: 1, name: "other" });
      await nextTick();

      expect(grid.undo()).toBe(true);
      await nextTick();
      expect(grid.getData()).toEqual([
        { id: 2, name: "B" },
        { id: 1, name: "other" },
      ]);
      expect(grid.getHistoryState().dirtyCount).toBe(0);

      expect(grid.redo()).toBe(true);
      await nextTick();
      expect(grid.getData()).toEqual([
        { id: 2, name: "Y" },
        { id: 1, name: "other" },
      ]);
      expect(grid.getHistoryState().dirtyCount).toBe(1);
    }

    // 2. 首行回调 api.updateRow(1, { id: 3 })，undo 在 ID 3 上恢复 A 并保留 ID 3
    {
      const [Table, tableApi] = useTable<KeyRow>({
        rowKey: "id",
        height: 240,
        columns: [
          { field: "id", title: "ID", width: 100 },
          { field: "name", title: "Name", width: 120 },
        ],
        data: [
          { id: 1, name: "A" },
          { id: 2, name: "B" },
        ],
        rangeSelection: true,
        clipboard: true,
        undoRedo: true,
      });
      const { host } = mountVue(() => createApp({ render: () => h(Table) }));
      await nextTick();
      const grid = tableApi.getGrid()!;
      const rootEl = host.querySelector<HTMLElement>(".ut-root")!;

      grid.on("row-change", ({ source, rowKey }) => {
        if (source === "paste" && rowKey === 1) {
          tableApi.updateRow(1, { id: 3 });
        }
      });

      grid.setSelectedRange({ startRow: 0, endRow: 0, startColId: "name", endColId: "name" });
      dispatchPaste(rootEl, "X\nY");
      await nextTick();

      expect(grid.undo()).toBe(true);
      await nextTick();
      expect(grid.getData()).toEqual([
        { id: 3, name: "A" },
        { id: 2, name: "B" },
      ]);
      expect(grid.getHistoryState().dirtyCount).toBe(0);
    }

    // 3. 首行回调 api.remove(2) + api.insert({ id: 2, name: "other" })，下一轮不误写替代行
    {
      const [Table, tableApi] = useTable<KeyRow>({
        rowKey: "id",
        height: 240,
        columns: [
          { field: "id", title: "ID", width: 100 },
          { field: "name", title: "Name", width: 120 },
        ],
        data: [
          { id: 1, name: "A" },
          { id: 2, name: "B" },
        ],
        rangeSelection: true,
        clipboard: true,
        undoRedo: true,
      });
      const { host } = mountVue(() => createApp({ render: () => h(Table) }));
      await nextTick();
      const grid = tableApi.getGrid()!;
      const rootEl = host.querySelector<HTMLElement>(".ut-root")!;

      grid.on("row-change", ({ source, rowKey }) => {
        if (source === "paste" && rowKey === 1) {
          tableApi.remove(2);
          tableApi.insert({ id: 2, name: "other" });
        }
      });

      grid.setSelectedRange({ startRow: 0, endRow: 0, startColId: "name", endColId: "name" });
      dispatchPaste(rootEl, "X\nY");
      await nextTick();

      expect(grid.getData()).toEqual([
        { id: 1, name: "X" },
        { id: 2, name: "other" },
      ]);
      expect(grid.getHistoryState().dirtyCount).toBe(1);

      expect(grid.undo()).toBe(true);
      await nextTick();
      expect(grid.getData()).toEqual([
        { id: 1, name: "A" },
        { id: 2, name: "other" },
      ]);

      expect(grid.redo()).toBe(true);
      await nextTick();
      expect(grid.getData()).toEqual([
        { id: 1, name: "X" },
        { id: 2, name: "other" },
      ]);
    }
  });

  it("deduplicates replaceAll targets by typed RowKey and field name without string concatenation collisions (R38)", async () => {
    // 1. 数字 1 与字符串 "1" 共存时 replaceAll 覆盖两行，undo/redo 均覆盖两行
    {
      interface MixedKeyRow {
        id: number | string;
        name: string;
      }
      const [Table, tableApi] = useTable<MixedKeyRow>({
        rowKey: "id",
        height: 240,
        columns: [
          { field: "id", title: "ID", width: 100 },
          { field: "name", title: "Name", width: 120 },
        ],
        data: [
          { id: 1, name: "X" },
          { id: "1", name: "X" },
        ],
        search: true,
        undoRedo: true,
      });
      mountVue(() => createApp({ render: () => h(Table) }));
      await nextTick();
      const grid = tableApi.getGrid()!;

      expect(grid.find("X").total).toBe(2);
      expect(grid.replaceAll("Y")).toBe(2);
      await nextTick();

      expect(grid.getData()).toEqual([
        { id: 1, name: "Y" },
        { id: "1", name: "Y" },
      ]);
      expect(grid.getHistoryState().dirtyCount).toBe(2);

      expect(grid.undo()).toBe(true);
      await nextTick();
      expect(grid.getData()).toEqual([
        { id: 1, name: "X" },
        { id: "1", name: "X" },
      ]);
      expect(grid.getHistoryState().dirtyCount).toBe(0);

      expect(grid.redo()).toBe(true);
      await nextTick();
      expect(grid.getData()).toEqual([
        { id: 1, name: "Y" },
        { id: "1", name: "Y" },
      ]);
      expect(grid.getHistoryState().dirtyCount).toBe(2);
    }

    // 2. 含冒号 rowKey/field 互不干扰，且同一行同一字段被多列引用时只替换一次
    {
      interface ColonFieldRow {
        id: string;
        "b:c"?: string;
        c?: string;
        name: string;
      }
      const [Table, tableApi] = useTable<ColonFieldRow>({
        rowKey: "id",
        height: 240,
        columns: [
          { field: "b:c", title: "BC", width: 100 },
          { field: "c", title: "C", width: 100 },
          { field: "name", title: "Name 1", width: 100 },
          { field: "name", title: "Name 2", width: 100 },
        ],
        data: [
          { id: "a", "b:c": "X", name: "X" },
          { id: "a:b", c: "X", name: "Z" },
        ],
        search: true,
        undoRedo: true,
      });
      mountVue(() => createApp({ render: () => h(Table) }));
      await nextTick();
      const grid = tableApi.getGrid()!;

      grid.find("X");
      expect(grid.replaceAll("Y")).toBe(3);
      await nextTick();
      expect(grid.getData()).toEqual([
        { id: "a", "b:c": "Y", name: "Y" },
        { id: "a:b", c: "Y", name: "Z" },
      ]);
    }
  });

  it("scales linearly in getRowKey calls when undoing/redoing a filtered-out tree branch (R39)", async () => {
    interface TreeRow {
      id: number;
      name: string;
      children?: TreeRow[];
    }
    const dispatchPaste = (rootEl: HTMLElement, text: string): void => {
      rootEl.focus();
      const pasteEvent = new Event("paste", { bubbles: true, cancelable: true });
      Object.defineProperty(pasteEvent, "clipboardData", {
        value: {
          getData: (type: string) => (type === "text/plain" ? text : ""),
        },
      });
      document.dispatchEvent(pasteEvent);
    };

    const runBranchUndoCase = async (childCount: number): Promise<number> => {
      let getRowKeyCalls = 0;
      const children: TreeRow[] = [];
      for (let i = 1; i <= childCount; i++) {
        children.push({ id: i + 1, name: `Child-${i}` });
      }
      const [Table, tableApi] = useTable<TreeRow>({
        getRowKey: (row) => {
          getRowKeyCalls++;
          return row.id;
        },
        height: 240,
        columns: [
          { field: "id", title: "ID", width: 100 },
          { field: "name", title: "Name", width: 140, filter: true },
        ],
        data: [
          { id: 1, name: "Parent", children },
          { id: childCount + 10, name: "CC" },
        ],
        tree: { childrenField: "children", defaultExpandAll: true },
        rangeSelection: true,
        clipboard: true,
        undoRedo: true,
      });
      const { host } = mountVue(() => createApp({ render: () => h(Table) }));
      await nextTick();
      const grid = tableApi.getGrid()!;
      const rootEl = host.querySelector<HTMLElement>(".ut-root")!;

      const pasteLines = ["P-Edited", ...children.map((_, idx) => `C-Edited-${idx + 1}`)];
      grid.setSelectedRange({ startRow: 0, endRow: 0, startColId: "name", endColId: "name" });
      dispatchPaste(rootEl, pasteLines.join("\n"));
      await nextTick();
      expect(grid.getHistoryState().dirtyCount).toBe(childCount + 1);

      grid.setFilter("name", { type: "text", text: "CC" });
      await nextTick();

      let undoEventCount = 0;
      let redoEventCount = 0;
      grid.on("row-change", ({ source }) => {
        if (source === "undo") undoEventCount++;
        if (source === "redo") redoEventCount++;
      });

      getRowKeyCalls = 0;
      expect(grid.undo()).toBe(true);
      const undoCalls = getRowKeyCalls;
      await nextTick();
      expect(undoEventCount).toBe(childCount + 1);

      grid.clearFilters();
      await nextTick();
      const restoredParent = grid.getData()[0]!;
      expect(restoredParent.name).toBe("Parent");
      expect(restoredParent.children).toHaveLength(childCount);
      expect(restoredParent.children![0]!.name).toBe("Child-1");
      expect(restoredParent.children![childCount - 1]!.name).toBe(`Child-${childCount}`);
      expect(grid.getHistoryState().dirtyCount).toBe(0);

      grid.setFilter("name", { type: "text", text: "CC" });
      await nextTick();
      expect(grid.redo()).toBe(true);
      await nextTick();
      expect(redoEventCount).toBe(childCount + 1);
      grid.clearFilters();
      await nextTick();
      const redoneParent = grid.getData()[0]!;
      expect(redoneParent.name).toBe("P-Edited");
      expect(redoneParent.children![0]!.name).toBe("C-Edited-1");
      expect(redoneParent.children![childCount - 1]!.name).toBe(`C-Edited-${childCount}`);
      expect(grid.getHistoryState().dirtyCount).toBe(childCount + 1);

      return undoCalls;
    };

    const calls40 = await runBranchUndoCase(40);
    const calls80 = await runBranchUndoCase(80);
    const calls160 = await runBranchUndoCase(160);

    expect(calls160).toBeLessThan(1500);
    expect(calls160 / Math.max(1, calls40)).toBeLessThan(6);
    expect(calls80).toBeLessThan(calls160);
  });

  it("migrates pending paste targets when next row is rekeyed during sequential paste (R40)", async () => {
    const dispatchPaste = (rootEl: HTMLElement, text: string) => {
      rootEl.focus();
      const event = new Event("paste", { bubbles: true, cancelable: true }) as ClipboardEvent;
      Object.defineProperty(event, "clipboardData", {
        value: { getData: (type: string) => (type === "text/plain" ? text : "") },
      });
      document.dispatchEvent(event);
    };

    interface RowItem {
      id: number | string;
      name: string;
    }

    // 1. 改键并复用旧 ID：ID 3 写入 Y，新插入的 ID 2 保持 other；撤销后 ID 3 恢复 B，重做恢复 Y
    {
      const [Table, tableApi] = useTable<RowItem>({
        rowKey: "id",
        height: 240,
        columns: [
          { field: "id", title: "ID", width: 100 },
          { field: "name", title: "Name", width: 140 },
        ],
        data: [
          { id: 1, name: "A" },
          { id: 2, name: "B" },
        ],
        rangeSelection: true,
        clipboard: true,
        undoRedo: true,
      });
      const { host } = mountVue(() => createApp({ render: () => h(Table) }));
      await nextTick();
      const grid = tableApi.getGrid()!;
      const rootEl = host.querySelector<HTMLElement>(".ut-root")!;

      grid.on("row-change", ({ source, rowKey }) => {
        if (source === "paste" && rowKey === 1) {
          grid.updateRow(2, { id: 3 });
          tableApi.insert({ id: 2, name: "other" });
        }
      });

      grid.setSelectedRange({ startRow: 0, endRow: 0, startColId: "name", endColId: "name" });
      dispatchPaste(rootEl, "X\nY");
      await nextTick();

      expect(grid.getData()).toEqual([
        { id: 1, name: "X" },
        { id: 3, name: "Y" },
        { id: 2, name: "other" },
      ]);

      expect(grid.undo()).toBe(true);
      await nextTick();
      expect(grid.getData()).toEqual([
        { id: 1, name: "A" },
        { id: 3, name: "B" },
        { id: 2, name: "other" },
      ]);

      expect(grid.redo()).toBe(true);
      await nextTick();
      expect(grid.getData()).toEqual([
        { id: 1, name: "X" },
        { id: 3, name: "Y" },
        { id: 2, name: "other" },
      ]);
    }

    // 2. 只改键（含改到 0 与超长数字字符串）不插入：目标行均正常写入 Y 且脏格数为 2
    for (const nextId of [3, 0, "90071992547409931234"] as Array<number | string>) {
      const [Table, tableApi] = useTable<RowItem>({
        rowKey: "id",
        height: 240,
        columns: [
          { field: "id", title: "ID", width: 100 },
          { field: "name", title: "Name", width: 140 },
        ],
        data: [
          { id: 1, name: "A" },
          { id: 2, name: "B" },
        ],
        rangeSelection: true,
        clipboard: true,
        undoRedo: true,
      });
      const { host } = mountVue(() => createApp({ render: () => h(Table) }));
      await nextTick();
      const grid = tableApi.getGrid()!;
      const rootEl = host.querySelector<HTMLElement>(".ut-root")!;

      grid.on("row-change", ({ source, rowKey }) => {
        if (source === "paste" && rowKey === 1) {
          grid.updateRow(2, { id: nextId });
        }
      });

      grid.setSelectedRange({ startRow: 0, endRow: 0, startColId: "name", endColId: "name" });
      dispatchPaste(rootEl, "X\nY");
      await nextTick();

      expect(grid.getData()).toEqual([
        { id: 1, name: "X" },
        { id: nextId, name: "Y" },
      ]);
      expect(grid.getHistoryState().dirtyCount).toBe(2);

      expect(grid.undo()).toBe(true);
      await nextTick();
      expect(grid.getData()).toEqual([
        { id: 1, name: "A" },
        { id: nextId, name: "B" },
      ]);

      expect(grid.redo()).toBe(true);
      await nextTick();
      expect(grid.getData()).toEqual([
        { id: 1, name: "X" },
        { id: nextId, name: "Y" },
      ]);
    }
  });

  it("isolates cleared history and aborts stale paste on revertData/clearHistory/setData (R41)", async () => {
    const dispatchPaste = (rootEl: HTMLElement, text: string) => {
      rootEl.focus();
      const event = new Event("paste", { bubbles: true, cancelable: true }) as ClipboardEvent;
      Object.defineProperty(event, "clipboardData", {
        value: { getData: (type: string) => (type === "text/plain" ? text : "") },
      });
      document.dispatchEvent(event);
    };

    interface RowItem {
      id: number;
      name: string;
    }

    // 1. 粘贴回调中全量 revertData()：第一行不再回到历史栈，撤销第二行后脏格归零
    {
      const [Table, tableApi] = useTable<RowItem>({
        rowKey: "id",
        height: 240,
        columns: [
          { field: "id", title: "ID", width: 100 },
          { field: "name", title: "Name", width: 140 },
        ],
        data: [
          { id: 1, name: "A" },
          { id: 2, name: "B" },
        ],
        rangeSelection: true,
        clipboard: true,
        undoRedo: true,
      });
      const { host } = mountVue(() => createApp({ render: () => h(Table) }));
      await nextTick();
      const grid = tableApi.getGrid()!;
      const rootEl = host.querySelector<HTMLElement>(".ut-root")!;

      grid.on("row-change", ({ source, rowKey }) => {
        if (source === "paste" && rowKey === 1) {
          grid.revertData();
        }
      });

      grid.setSelectedRange({ startRow: 0, endRow: 0, startColId: "name", endColId: "name" });
      dispatchPaste(rootEl, "X\nY");
      await nextTick();
      expect(grid.getData()).toEqual([
        { id: 1, name: "A" },
        { id: 2, name: "Y" },
      ]);
      expect(grid.getHistoryState().dirtyCount).toBe(1);

      expect(grid.undo()).toBe(true);
      await nextTick();
      expect(grid.getData()).toEqual([
        { id: 1, name: "A" },
        { id: 2, name: "B" },
      ]);
      expect(grid.getHistoryState().dirtyCount).toBe(0);

      expect(grid.redo()).toBe(true);
      await nextTick();
      expect(grid.getData()).toEqual([
        { id: 1, name: "A" },
        { id: 2, name: "Y" },
      ]);
    }

    // 2. 粘贴回调中 clearHistory()：第一行 X 不再被撤销，撤销只回退第二行
    {
      const [Table, tableApi] = useTable<RowItem>({
        rowKey: "id",
        height: 240,
        columns: [
          { field: "id", title: "ID", width: 100 },
          { field: "name", title: "Name", width: 140 },
        ],
        data: [
          { id: 1, name: "A" },
          { id: 2, name: "B" },
        ],
        rangeSelection: true,
        clipboard: true,
        undoRedo: true,
      });
      const { host } = mountVue(() => createApp({ render: () => h(Table) }));
      await nextTick();
      const grid = tableApi.getGrid()!;
      const rootEl = host.querySelector<HTMLElement>(".ut-root")!;

      grid.on("row-change", ({ source, rowKey }) => {
        if (source === "paste" && rowKey === 1) {
          grid.clearHistory();
        }
      });

      grid.setSelectedRange({ startRow: 0, endRow: 0, startColId: "name", endColId: "name" });
      dispatchPaste(rootEl, "X\nY");
      await nextTick();
      expect(grid.getData()).toEqual([
        { id: 1, name: "X" },
        { id: 2, name: "Y" },
      ]);
      expect(grid.getHistoryState().dirtyCount).toBe(1);

      expect(grid.undo()).toBe(true);
      await nextTick();
      expect(grid.getData()).toEqual([
        { id: 1, name: "X" },
        { id: 2, name: "B" },
      ]);
      expect(grid.getHistoryState().dirtyCount).toBe(0);
    }

    // 3. 粘贴回调中 setData() 换源：立即中止旧粘贴，新数据保持 otherA / otherB 且历史为空
    {
      const [Table, tableApi] = useTable<RowItem>({
        rowKey: "id",
        height: 240,
        columns: [
          { field: "id", title: "ID", width: 100 },
          { field: "name", title: "Name", width: 140 },
        ],
        data: [
          { id: 1, name: "A" },
          { id: 2, name: "B" },
        ],
        rangeSelection: true,
        clipboard: true,
        undoRedo: true,
      });
      const { host } = mountVue(() => createApp({ render: () => h(Table) }));
      await nextTick();
      const grid = tableApi.getGrid()!;
      const rootEl = host.querySelector<HTMLElement>(".ut-root")!;

      grid.on("row-change", ({ source, rowKey }) => {
        if (source === "paste" && rowKey === 1) {
          grid.setData([
            { id: 1, name: "otherA" },
            { id: 2, name: "otherB" },
          ]);
        }
      });

      grid.setSelectedRange({ startRow: 0, endRow: 0, startColId: "name", endColId: "name" });
      dispatchPaste(rootEl, "X\nY");
      await nextTick();
      expect(grid.getData()).toEqual([
        { id: 1, name: "otherA" },
        { id: 2, name: "otherB" },
      ]);
      expect(grid.undo()).toBe(false);
      expect(grid.redo()).toBe(false);
      expect(grid.getData()).toEqual([
        { id: 1, name: "otherA" },
        { id: 2, name: "otherB" },
      ]);
    }
  });

  it("rebuilds tree view/index and enforces key uniqueness when replacing children directly (R42)", async () => {
    interface TreeRow {
      id: number;
      name: string;
      children?: TreeRow[];
    }
    const [Table, tableApi] = useTable<TreeRow>({
      rowKey: "id",
      height: 260,
      columns: [
        { field: "id", title: "ID", width: 100 },
        { field: "name", title: "Name", width: 140, filter: true },
      ],
      data: [
        {
          id: 1,
          name: "AA",
          children: [
            { id: 2, name: "BB" },
            { id: 4, name: "DD" },
          ],
        },
        { id: 3, name: "CC" },
      ],
      tree: { childrenField: "children", defaultExpandAll: true },
      undoRedo: true,
    });
    mountVue(() => createApp({ render: () => h(Table) }));
    await nextTick();
    const grid = tableApi.getGrid()!;

    // 替换子数组后展平行立即变为 1, 5, 3
    grid.updateRow(1, { children: [{ id: 5, name: "new" }] });
    await nextTick();
    expect(grid.getDisplayData().map((r) => r.id)).toEqual([1, 5, 3]);

    // ID 5 可正常编辑；已不存在的 ID 2 不再生成更新记录
    grid.updateRow(5, { name: "updated" });
    grid.updateRow(2, { name: "ghost" });
    await nextTick();
    expect(grid.getDisplayData().find((r) => r.id === 5)?.name).toBe("updated");
    expect(grid.getRecordset().updateRecords.map((r) => r.id)).not.toContain(2);

    // 将 ID 3 改为 5 时拒绝写入，源数据、差量与事件保持一致
    let rowChangeCount = 0;
    grid.on("row-change", () => {
      rowChangeCount++;
    });
    const prevUpdateIds = grid.getRecordset().updateRecords.map((r) => r.id);
    grid.updateRow(3, { id: 5 });
    await nextTick();
    expect(rowChangeCount).toBe(0);
    expect(grid.getDisplayData().map((r) => r.id)).toEqual([1, 5, 3]);
    expect(grid.getData().map((r) => r.id)).toEqual([1, 3]);
    expect(grid.getRecordset().updateRecords.map((r) => r.id)).toEqual(prevUpdateIds);
  });

  it("reverts directly replaced children while preserving independent child removals (R43)", async () => {
    interface TreeRow {
      id: number;
      name: string;
      children?: TreeRow[];
    }

    const createTreeGrid = async () => {
      const [Table, tableApi] = useTable<TreeRow>({
        rowKey: "id",
        height: 260,
        columns: [
          { field: "id", title: "ID", width: 100 },
          { field: "name", title: "Name", width: 140, filter: true },
        ],
        data: [
          {
            id: 1,
            name: "AA",
            children: [
              { id: 2, name: "BB" },
              { id: 4, name: "DD" },
            ],
          },
          { id: 3, name: "CC" },
        ],
        tree: { childrenField: "children", defaultExpandAll: true },
        undoRedo: true,
      });
      mountVue(() => createApp({ render: () => h(Table) }));
      await nextTick();
      return { api: tableApi, grid: tableApi.getGrid()! };
    };

    // 1. updateRow 直接替换子数组 -> 局部回滚 revertData([1]) 恢复 2、4
    {
      const { grid } = await createTreeGrid();
      grid.updateRow(1, { children: [{ id: 5, name: "new" }] });
      await nextTick();
      expect(grid.getDisplayData().map((r) => r.id)).toEqual([1, 5, 3]);

      grid.revertData([1]);
      await nextTick();
      expect(grid.getData()[0]!.children?.map((c) => c.id)).toEqual([2, 4]);
      expect(grid.getDisplayData().map((r) => r.id)).toEqual([1, 2, 4, 3]);
      expect(grid.getRecordset().updateRecords).toHaveLength(0);
    }

    // 2. applyTransaction({ update }) 替换子数组 -> 全量 revertData() 恢复 2、4
    {
      const { grid } = await createTreeGrid();
      grid.applyTransaction({
        update: [{ id: 1, name: "AA", children: [{ id: 5, name: "new" }] }],
      });
      await nextTick();
      expect(grid.getDisplayData().map((r) => r.id)).toEqual([1, 5, 3]);

      grid.revertData();
      await nextTick();
      expect(grid.getData()[0]!.children?.map((c) => c.id)).toEqual([2, 4]);
      expect(grid.getDisplayData().map((r) => r.id)).toEqual([1, 2, 4, 3]);
      expect(grid.getRecordset().updateRecords).toHaveLength(0);
    }

    // 3. 只编辑父行名称后另行删除子行 2，回滚父行名称仍保留删除
    {
      const { api, grid } = await createTreeGrid();
      grid.updateRow(1, { name: "AA-mod" });
      api.remove(2);
      await nextTick();
      expect(grid.getData()[0]!.children?.map((c) => c.id)).toEqual([4]);

      grid.revertData([1]);
      await nextTick();
      expect(grid.getData()[0]!.name).toBe("AA");
      expect(grid.getData()[0]!.children?.map((c) => c.id)).toEqual([4]);
      expect(grid.getDisplayData().map((r) => r.id)).toEqual([1, 4, 3]);
    }
  });

  it("keeps ancestor updateRecords in sync with source tree after removing descendant rows (R44)", async () => {
    interface TreeRow {
      id: number;
      name: string;
      children?: TreeRow[];
    }
    const [Table, tableApi] = useTable<TreeRow>({
      rowKey: "id",
      height: 260,
      columns: [
        { field: "id", title: "ID", width: 100 },
        { field: "name", title: "Name", width: 140 },
      ],
      data: [
        {
          id: 1,
          name: "Root",
          children: [
            {
              id: 2,
              name: "Mid",
              children: [
                { id: 5, name: "LeafA" },
                { id: 6, name: "LeafB" },
              ],
            },
            { id: 4, name: "Sibling" },
          ],
        },
        { id: 3, name: "CC" },
      ],
      tree: { childrenField: "children", defaultExpandAll: true },
    });
    mountVue(() => createApp({ render: () => h(Table) }));
    await nextTick();
    const grid = tableApi.getGrid()!;

    // 编辑顶层节点 1（不编辑中间节点 2），删除叶子节点 5
    grid.updateRow(1, { name: "Root-changed" });
    tableApi.remove(5);
    await nextTick();

    const rs = grid.getRecordset();
    expect(rs.removeRecords.map((r) => r.id)).toEqual([5]);
    // 未修改的中间节点 2 不应被额外记为更新
    expect(rs.updateRecords.map((r) => r.id)).toEqual([1]);
    // 顶层更新记录内的深层子树与源树一致（不再包含 5）
    const updatedRoot = rs.updateRecords[0]!;
    expect(updatedRoot.children![0]!.children!.map((c) => c.id)).toEqual([6]);
    expect(grid.getData()[0]!.children![0]!.children!.map((c) => c.id)).toEqual([6]);

    // 再直接删除节点 2，顶层更新记录与源树都只剩 4
    tableApi.remove(2);
    await nextTick();
    const rs2 = grid.getRecordset();
    expect(rs2.updateRecords.map((r) => r.id)).toEqual([1]);
    expect(rs2.updateRecords[0]!.children!.map((c) => c.id)).toEqual([4]);
    expect(grid.getData()[0]!.children!.map((c) => c.id)).toEqual([4]);
  });

  it("isolates external caller children arrays including frozen arrays via copy-on-write (R45)", async () => {
    interface TreeRow {
      id: number;
      name: string;
      children?: TreeRow[];
    }
    const initialChildren: TreeRow[] = Object.freeze([
      Object.freeze({ id: 2, name: "BB" }),
      Object.freeze({ id: 4, name: "DD" }),
    ]) as unknown as TreeRow[];
    const initialData: TreeRow[] = [
      Object.freeze({ id: 1, name: "AA", children: initialChildren }) as TreeRow,
      Object.freeze({ id: 3, name: "CC" }) as TreeRow,
    ];

    const [Table, tableApi] = useTable<TreeRow>({
      rowKey: "id",
      height: 260,
      columns: [
        { field: "id", title: "ID", width: 100 },
        { field: "name", title: "Name", width: 140 },
      ],
      data: initialData,
      tree: { childrenField: "children", defaultExpandAll: true },
      rangeSelection: true,
      clipboard: true,
      undoRedo: true,
    });
    const { host } = mountVue(() => createApp({ render: () => h(Table) }));
    await nextTick();
    const grid = tableApi.getGrid()!;
    const rootEl = host.querySelector<HTMLElement>(".ut-root")!;
    const dispatchPaste = (text: string) => {
      rootEl.focus();
      const event = new Event("paste", { bubbles: true, cancelable: true }) as ClipboardEvent;
      Object.defineProperty(event, "clipboardData", {
        value: { getData: (type: string) => (type === "text/plain" ? text : "") },
      });
      document.dispatchEvent(event);
    };

    expect(() => grid.updateRow(2, { name: "External" })).not.toThrow();
    await nextTick();
    expect(grid.getData()[0]!.children![0]!.name).toBe("External");
    expect(initialData[0]!.children![0]!.name).toBe("BB");

    expect(() => grid.revertData()).not.toThrow();
    await nextTick();
    expect(grid.getData()[0]!.children![0]!.name).toBe("BB");

    // 通过粘贴修改冻结子数组中的子行，验证 undo / redo 均不抛错且不污染外部引用
    grid.setSelectedRange({ startRow: 1, endRow: 1, startColId: "name", endColId: "name" });
    expect(() => dispatchPaste("Pasted")).not.toThrow();
    await nextTick();
    expect(grid.getData()[0]!.children![0]!.name).toBe("Pasted");
    expect(initialData[0]!.children![0]!.name).toBe("BB");

    expect(() => grid.undo()).not.toThrow();
    await nextTick();
    expect(grid.getData()[0]!.children![0]!.name).toBe("BB");

    expect(() => grid.redo()).not.toThrow();
    await nextTick();
    expect(grid.getData()[0]!.children![0]!.name).toBe("Pasted");

    expect(() => grid.revertData()).not.toThrow();
    await nextTick();
    expect(grid.getData()[0]!.children![0]!.name).toBe("BB");

    // 通过 setData 换入新的冻结子数组，编辑同样不抛错且不污染外部引用
    const nextChildren: TreeRow[] = Object.freeze([
      Object.freeze({ id: 20, name: "B2" }),
    ]) as unknown as TreeRow[];
    const nextData: TreeRow[] = [
      Object.freeze({ id: 10, name: "A2", children: nextChildren }) as TreeRow,
    ];
    grid.setData(nextData);
    await nextTick();
    expect(() => grid.updateRow(20, { name: "B2-mod" })).not.toThrow();
    await nextTick();
    expect(grid.getData()[0]!.children![0]!.name).toBe("B2-mod");
    expect(nextData[0]!.children![0]!.name).toBe("B2");
  });

  it("skips emitting stale undo/redo row-change events to replacement rows reusing a deleted ID (R46)", async () => {
    const dispatchPaste = (rootEl: HTMLElement, text: string) => {
      rootEl.focus();
      const event = new Event("paste", { bubbles: true, cancelable: true }) as ClipboardEvent;
      Object.defineProperty(event, "clipboardData", {
        value: { getData: (type: string) => (type === "text/plain" ? text : "") },
      });
      document.dispatchEvent(event);
    };

    interface RowItem {
      id: number;
      name: string;
      flag?: number;
    }

    const [Table, tableApi] = useTable<RowItem>({
      rowKey: "id",
      height: 240,
      columns: [
        { field: "id", title: "ID", width: 100 },
        { field: "name", title: "Name", width: 140 },
      ],
      data: [
        { id: 1, name: "A", flag: 0 },
        { id: 2, name: "B", flag: 0 },
      ],
      rangeSelection: true,
      clipboard: true,
      undoRedo: true,
    });
    const { host } = mountVue(() => createApp({ render: () => h(Table) }));
    await nextTick();
    const grid = tableApi.getGrid()!;
    const rootEl = host.querySelector<HTMLElement>(".ut-root")!;

    grid.setSelectedRange({ startRow: 0, endRow: 0, startColId: "name", endColId: "name" });
    dispatchPaste(rootEl, "X\nY");
    await nextTick();

    const replayEvents: Array<{ source: string; rowKey: number | string; name: string }> = [];
    let replaced = false;
    grid.on("row-change", ({ source, rowKey, row }) => {
      if (source === "undo" || source === "redo") {
        replayEvents.push({ source, rowKey, name: row.name });
      }
      if (source === "undo" && rowKey === 1 && !replaced) {
        replaced = true;
        tableApi.remove(2);
        tableApi.insert({ id: 2, name: "replacement", flag: 0 });
      }
    });

    expect(grid.undo()).toBe(true);
    await nextTick();
    expect(grid.getData()).toEqual([
      { id: 1, name: "A", flag: 0 },
      { id: 2, name: "replacement", flag: 0 },
    ]);
    // 复用 ID 2 的新行绝不能收到旧记录的 undo 事件
    expect(replayEvents).toEqual([{ source: "undo", rowKey: 1, name: "A" }]);

    // 重做也不应向 replacement 派发旧记录的 redo 事件
    replayEvents.length = 0;
    expect(grid.redo()).toBe(true);
    await nextTick();
    expect(grid.getData()).toEqual([
      { id: 1, name: "X", flag: 0 },
      { id: 2, name: "replacement", flag: 0 },
    ]);
    expect(replayEvents).toEqual([{ source: "redo", rowKey: 1, name: "X" }]);
  });

  it("synchronizes filtered parent embedded children with flat display row and source tree (R47)", async () => {
    interface TreeRow {
      id: number;
      name: string;
      children?: TreeRow[];
    }
    const [Table, tableApi] = useTable<TreeRow>({
      rowKey: "id",
      height: 260,
      columns: [
        { field: "id", title: "ID", width: 100 },
        { field: "name", title: "Name", width: 140, filter: true },
      ],
      data: [
        {
          id: 1,
          name: "AA",
          children: [
            { id: 2, name: "BB" },
            { id: 4, name: "DD" },
          ],
        },
        { id: 3, name: "CC" },
      ],
      tree: { childrenField: "children", defaultExpandAll: true },
      rangeSelection: true,
      clipboard: true,
      undoRedo: true,
    });
    const { host } = mountVue(() => createApp({ render: () => h(Table) }));
    await nextTick();
    const grid = tableApi.getGrid()!;
    const rootEl = host.querySelector<HTMLElement>(".ut-root")!;
    const dispatchPaste = (text: string) => {
      rootEl.focus();
      const event = new Event("paste", { bubbles: true, cancelable: true }) as ClipboardEvent;
      Object.defineProperty(event, "clipboardData", {
        value: { getData: (type: string) => (type === "text/plain" ? text : "") },
      });
      document.dispatchEvent(event);
    };

    grid.setFilter("name", { type: "text", text: "BB" });
    await nextTick();

    const checkSynced = (expectedName: string) => {
      const display = grid.getDisplayData();
      expect(display.map((r) => r.id)).toEqual([1, 2]);
      expect(display[0]!.children).toHaveLength(1);
      expect(display[0]!.children![0]!.name).toBe(expectedName);
      expect(display[1]!.name).toBe(expectedName);
      expect(grid.getData()[0]!.children![0]!.name).toBe(expectedName);
      expect(grid.getData()[0]!.children![1]!.name).toBe("DD");
    };

    // 1. 直接 updateRow 更新筛选中的子行
    grid.updateRow(2, { name: "BB edit" });
    await nextTick();
    checkSynced("BB edit");

    // 2. 通过粘贴写入并验证 undo / redo 时三处数据（筛选父行内嵌子行、展平行、源树）保持同步
    grid.setSelectedRange({ startRow: 1, endRow: 1, startColId: "name", endColId: "name" });
    dispatchPaste("BB paste");
    await nextTick();
    checkSynced("BB paste");

    expect(grid.undo()).toBe(true);
    await nextTick();
    checkSynced("BB edit");

    expect(grid.redo()).toBe(true);
    await nextTick();
    checkSynced("BB paste");

    grid.clearFilters();
    await nextTick();
    expect(grid.getDisplayData().map((r) => r.id)).toEqual([1, 2, 4, 3]);
    expect(grid.getData()[0]!.children!.map((c) => c.name)).toEqual(["BB paste", "DD"]);
  });

  it("records fresh parent row in updateRecords and row-change during batch parent+child writes (R48)", async () => {
    interface TreeRow {
      id: number;
      name: string;
      children?: TreeRow[];
    }
    const dispatchPaste = (rootEl: HTMLElement, text: string) => {
      rootEl.focus();
      const event = new Event("paste", { bubbles: true, cancelable: true }) as ClipboardEvent;
      Object.defineProperty(event, "clipboardData", {
        value: { getData: (type: string) => (type === "text/plain" ? text : "") },
      });
      document.dispatchEvent(event);
    };

    // 1. 首次在 ID 列粘贴 2\n1 交换父子主键：源树、父行差量、父行事件均含子键 [1, 4]，外部数组不变
    {
      const callerChildren: TreeRow[] = [
        { id: 2, name: "BB" },
        { id: 4, name: "DD" },
      ];
      const callerData: TreeRow[] = [
        { id: 1, name: "AA", children: callerChildren },
        { id: 3, name: "CC" },
      ];
      const [Table, tableApi] = useTable<TreeRow>({
        rowKey: "id",
        height: 260,
        columns: [
          { field: "id", title: "ID", width: 100 },
          { field: "name", title: "Name", width: 140 },
        ],
        data: callerData,
        tree: { childrenField: "children", defaultExpandAll: true },
        rangeSelection: true,
        clipboard: true,
        undoRedo: true,
      });
      const { host } = mountVue(() => createApp({ render: () => h(Table) }));
      await nextTick();
      const grid = tableApi.getGrid()!;
      const rootEl = host.querySelector<HTMLElement>(".ut-root")!;

      const pasteParentEvents: Array<{ rowKey: number | string; childIds: number[] }> = [];
      grid.on("row-change", ({ source, rowKey, row }) => {
        if (source === "paste" && row.children) {
          pasteParentEvents.push({ rowKey, childIds: row.children.map((c) => c.id) });
        }
      });

      grid.setSelectedRange({ startRow: 0, endRow: 0, startColId: "id", endColId: "id" });
      dispatchPaste(rootEl, "2\n1");
      await nextTick();

      expect(grid.getData()[0]!.id).toBe(2);
      expect(grid.getData()[0]!.children!.map((c) => c.id)).toEqual([1, 4]);
      const updatedParent = grid.getRecordset().updateRecords.find((r) => r.id === 2);
      expect(updatedParent?.children?.map((c) => c.id)).toEqual([1, 4]);
      expect(pasteParentEvents).toEqual([{ rowKey: 2, childIds: [1, 4] }]);
      expect(callerChildren.map((c) => c.id)).toEqual([2, 4]);
    }

    // 2. 父子同时命中 replaceAll：父行内嵌子行与独立子行差量均为 XX，undo/redo 一致
    {
      const [Table, tableApi] = useTable<TreeRow>({
        rowKey: "id",
        height: 260,
        columns: [
          { field: "id", title: "ID", width: 100 },
          { field: "name", title: "Name", width: 140 },
        ],
        data: [
          {
            id: 1,
            name: "BA",
            children: [
              { id: 2, name: "BB" },
              { id: 4, name: "DD" },
            ],
          },
          { id: 3, name: "CC" },
        ],
        tree: { childrenField: "children", defaultExpandAll: true },
        search: true,
        undoRedo: true,
      });
      mountVue(() => createApp({ render: () => h(Table) }));
      await nextTick();
      const grid = tableApi.getGrid()!;

      grid.find("B");
      expect(grid.replaceAll("X")).toBe(2);
      await nextTick();

      const checkState = (parentName: string, childName: string) => {
        expect(grid.getData()[0]!.name).toBe(parentName);
        expect(grid.getData()[0]!.children![0]!.name).toBe(childName);
        const rs = grid.getRecordset().updateRecords;
        const pRec = rs.find((r) => r.id === 1);
        const cRec = rs.find((r) => r.id === 2);
        if (pRec) expect(pRec.children![0]!.name).toBe(childName);
        if (cRec) expect(cRec.name).toBe(childName);
      };

      checkState("XA", "XX");
      expect(grid.undo()).toBe(true);
      await nextTick();
      checkState("BA", "BB");
      expect(grid.redo()).toBe(true);
      await nextTick();
      checkState("XA", "XX");
    }
  });

  it("validates tree transactions on a unified working tree and preserves state on cross-parent moves (R49)", async () => {
    interface TreeRow {
      id: number;
      name: string;
      children?: TreeRow[];
    }
    const dispatchPaste = (rootEl: HTMLElement, text: string) => {
      rootEl.focus();
      const event = new Event("paste", { bubbles: true, cancelable: true }) as ClipboardEvent;
      Object.defineProperty(event, "clipboardData", {
        value: { getData: (type: string) => (type === "text/plain" ? text : "") },
      });
      document.dispatchEvent(event);
    };

    const makeTree = async () => {
      const [Table, tableApi] = useTable<TreeRow>({
        rowKey: "id",
        height: 260,
        columns: [
          { type: "checkbox", title: "", width: 40 },
          { field: "id", title: "ID", width: 100 },
          { field: "name", title: "Name", width: 140 },
        ],
        data: [
          {
            id: 1,
            name: "AA",
            children: [
              { id: 2, name: "BB" },
              { id: 4, name: "DD" },
            ],
          },
          { id: 3, name: "CC" },
        ],
        tree: { childrenField: "children", defaultExpandAll: true },
        rangeSelection: true,
        clipboard: true,
        undoRedo: true,
      });
      const { host } = mountVue(() => createApp({ render: () => h(Table) }));
      await nextTick();
      return { api: tableApi, grid: tableApi.getGrid()!, rootEl: host.querySelector<HTMLElement>(".ut-root")! };
    };

    // 1. 同一事务新增节点 5 后再挂重复键 3：整批拒绝；改为未占用键 6 后正常写入
    {
      const { api, grid } = await makeTree();
      api.setSelectedRowKeys([2]);
      await nextTick();

      grid.applyTransaction({
        update: [
          { id: 1, name: "AA", children: [{ id: 5, name: "child" }] },
          { id: 5, name: "child", children: [{ id: 3, name: "duplicate" }] },
        ],
      });
      await nextTick();
      expect(grid.getDisplayData().map((r) => r.id)).toEqual([1, 2, 4, 3]);
      expect(grid.getRecordset().updateRecords).toHaveLength(0);
      expect(api.getSelectedRowKeys()).toEqual([2]);

      grid.applyTransaction({
        update: [
          { id: 1, name: "AA", children: [{ id: 5, name: "child" }] },
          { id: 5, name: "child", children: [{ id: 6, name: "valid" }] },
        ],
      });
      await nextTick();
      expect(grid.getData()[0]!.children![0]!.children!.map((c) => c.id)).toEqual([6]);
      grid.expandAllTreeNodes();
      await nextTick();
      expect(grid.getDisplayData().map((r) => r.id)).toEqual([1, 5, 6, 3]);
    }

    // 2. 跨父移动 ID 2（从 1 移至 3）：两种更新顺序结果一致，且保留选中与粘贴撤销历史
    for (const order of ["remove-first", "attach-first"] as const) {
      const { api, grid, rootEl } = await makeTree();
      api.setSelectedRowKeys([2]);
      grid.setSelectedRange({ startRow: 1, endRow: 1, startColId: "name", endColId: "name" });
      dispatchPaste(rootEl, "BB-pasted");
      await nextTick();
      expect(grid.getData()[0]!.children![0]!.name).toBe("BB-pasted");

      const movedChild: TreeRow = { id: 2, name: "BB-pasted" };
      const updateParent1: TreeRow = { id: 1, name: "AA", children: [{ id: 4, name: "DD" }] };
      const updateParent3: TreeRow = { id: 3, name: "CC", children: [movedChild] };

      grid.applyTransaction({
        update: order === "remove-first" ? [updateParent1, updateParent3] : [updateParent3, updateParent1],
      });
      await nextTick();

      expect(grid.getData()[0]!.children!.map((c) => c.id)).toEqual([4]);
      expect(grid.getData()[1]!.children!.map((c) => c.id)).toEqual([2]);
      expect(api.getSelectedRowKeys()).toEqual([2]);
      expect(grid.undo()).toBe(true);
      await nextTick();
      expect(grid.getData()[1]!.children![0]!.name).toBe("BB");
    }
  });

  it("reverts parent and child rows consistently regardless of argument order or child rekey (R50)", async () => {
    interface TreeRow {
      id: number;
      name: string;
      children?: TreeRow[];
    }
    const makeTree = async () => {
      const [Table, tableApi] = useTable<TreeRow>({
        rowKey: "id",
        height: 260,
        columns: [
          { field: "id", title: "ID", width: 100 },
          { field: "name", title: "Name", width: 140 },
        ],
        data: [
          {
            id: 1,
            name: "AA",
            children: [
              { id: 2, name: "BB" },
              { id: 4, name: "DD" },
            ],
          },
          { id: 3, name: "CC" },
        ],
        tree: { childrenField: "children", defaultExpandAll: true },
      });
      mountVue(() => createApp({ render: () => h(Table) }));
      await nextTick();
      return tableApi.getGrid()!;
    };

    // 1. 全量回滚与两种传参顺序均恢复 BB、DD 且清空更新记录
    for (const mode of ["full", "2-then-1", "1-then-2"] as const) {
      const grid = await makeTree();
      grid.updateRow(2, { name: "edited" });
      grid.updateRow(1, { children: [{ id: 2, name: "replacement" }] });
      await nextTick();

      if (mode === "full") grid.revertData();
      else if (mode === "2-then-1") grid.revertData([2, 1]);
      else grid.revertData([1, 2]);
      await nextTick();

      expect(grid.getData()[0]!.children).toEqual([
        { id: 2, name: "BB" },
        { id: 4, name: "DD" },
      ]);
      expect(grid.getDisplayData().map((r) => r.id)).toEqual([1, 2, 4, 3]);
      expect(grid.getRecordset().updateRecords).toHaveLength(0);
    }

    // 2. 子行改键为 5 后整批回滚（全量与 [1, 5]）均恢复 2、4
    for (const mode of ["full", "partial"] as const) {
      const grid = await makeTree();
      grid.updateRow(1, { children: [{ id: 2, name: "BB" }] });
      grid.updateRow(2, { id: 5 });
      await nextTick();

      if (mode === "full") grid.revertData();
      else grid.revertData([1, 5]);
      await nextTick();

      expect(grid.getData()[0]!.children!.map((c) => c.id)).toEqual([2, 4]);
      expect(grid.getDisplayData().map((r) => r.id)).toEqual([1, 2, 4, 3]);
      expect(grid.getRecordset().updateRecords).toHaveLength(0);
    }

    // 3. 真实外部键冲突（根行 3 改为 4）应阻止局部回滚父行 1 且不清空更新记录
    {
      const grid = await makeTree();
      grid.updateRow(1, { children: [{ id: 2, name: "BB" }] });
      grid.updateRow(3, { id: 4 });
      await nextTick();

      grid.revertData([1]);
      await nextTick();
      expect(grid.getData()[0]!.children!.map((c) => c.id)).toEqual([2]);
      expect(grid.getRecordset().updateRecords.map((r) => r.id)).toContain(1);
    }
  });

  it("synchronizes retained descendant updateRecords when replacing or reverting children (R51)", async () => {
    interface TreeRow {
      id: number;
      name: string;
      children?: TreeRow[];
    }
    const makeTree = async () => {
      const [Table, tableApi] = useTable<TreeRow>({
        rowKey: "id",
        height: 260,
        columns: [
          { field: "id", title: "ID", width: 100 },
          { field: "name", title: "Name", width: 140 },
        ],
        data: [
          {
            id: 1,
            name: "AA",
            children: [
              { id: 2, name: "BB" },
              { id: 4, name: "DD" },
            ],
          },
          { id: 3, name: "CC" },
        ],
        tree: { childrenField: "children", defaultExpandAll: true },
      });
      mountVue(() => createApp({ render: () => h(Table) }));
      await nextTick();
      return tableApi.getGrid()!;
    };

    // 1. 先改子行 2，再替换父行 children 保留同 ID 2：独立子行差量同步为 replacement
    {
      const grid = await makeTree();
      grid.updateRow(2, { name: "edited" });
      grid.updateRow(1, { children: [{ id: 2, name: "replacement" }] });
      await nextTick();

      expect(grid.getData()[0]!.children![0]!.name).toBe("replacement");
      const rs = grid.getRecordset().updateRecords;
      expect(rs.find((r) => r.id === 1)?.children![0]!.name).toBe("replacement");
      expect(rs.find((r) => r.id === 2)?.name).toBe("replacement");
    }

    // 2. 先替换子数组再改子行 2，最后仅回滚父行 1：源树与差量一致，且未修改的 4 不被计入更新记录
    {
      const grid = await makeTree();
      grid.updateRow(1, { children: [{ id: 2, name: "replacement" }] });
      grid.updateRow(2, { name: "edited" });
      grid.revertData([1]);
      await nextTick();

      expect(grid.getData()[0]!.children![0]!.name).toBe("BB");
      const rs = grid.getRecordset().updateRecords;
      expect(rs.find((r) => r.id === 2)).toBeUndefined();
      expect(rs.find((r) => r.id === 4)).toBeUndefined();
    }
  });

  it("enforces tree key uniqueness and rebuilds view on cell setValue/setValues children writes (R52)", async () => {
    interface TreeRow {
      id: number;
      name: string;
      children?: TreeRow[];
    }
    let capturedParentParams: {
      setValue: (field: string, value: unknown) => void;
      setValues: (patch: Partial<TreeRow>) => void;
    } | null = null;

    const [Table, tableApi] = useTable<TreeRow>({
      rowKey: "id",
      height: 260,
      columns: [
        { field: "id", title: "ID", width: 100 },
        {
          field: "name",
          title: "Name",
          width: 140,
          slots: {
            default: (params) => {
              if (params.row.id === 1) {
                capturedParentParams = {
                  setValue: params.setValue,
                  setValues: params.setValues,
                };
              }
              return h("span", String(params.value ?? ""));
            },
          },
        },
      ],
      data: [
        {
          id: 1,
          name: "AA",
          children: [
            { id: 2, name: "BB" },
            { id: 4, name: "DD" },
          ],
        },
        { id: 3, name: "CC" },
      ],
      tree: { childrenField: "children", defaultExpandAll: true },
      undoRedo: true,
    });
    mountVue(() => createApp({ render: () => h(Table) }));
    await nextTick();
    const grid = tableApi.getGrid()!;
    expect(capturedParentParams).not.toBeNull();

    // 1. setValue / setValues 写入重复子键 3 均被拒绝，不产生历史、差量或事件
    let changeEvents = 0;
    grid.on("row-change", () => {
      changeEvents++;
    });

    capturedParentParams!.setValue("children", [{ id: 3, name: "duplicate" }]);
    capturedParentParams!.setValues({ children: [{ id: 3, name: "duplicate" }] });
    await nextTick();

    expect(changeEvents).toBe(0);
    expect(grid.getDisplayData().map((r) => r.id)).toEqual([1, 2, 4, 3]);
    expect(grid.getRecordset().updateRecords).toHaveLength(0);
    expect(grid.getHistoryState().canUndo).toBe(false);

    // 2. 合法替换后新节点 5 可编辑，旧节点 2 不再命中，undo/redo 同步源树与视图
    capturedParentParams!.setValues({ children: [{ id: 5, name: "new" }] });
    await nextTick();
    expect(grid.getDisplayData().map((r) => r.id)).toEqual([1, 5, 3]);

    grid.updateRow(5, { name: "new-edited" });
    grid.updateRow(2, { name: "ghost" });
    await nextTick();
    expect(grid.getData()[0]!.children![0]!.name).toBe("new-edited");
    expect(grid.getRecordset().updateRecords.map((r) => r.id)).not.toContain(2);

    expect(grid.undo()).toBe(true);
    await nextTick();
    expect(grid.getDisplayData().map((r) => r.id)).toEqual([1, 2, 4, 3]);

    expect(grid.redo()).toBe(true);
    await nextTick();
    expect(grid.getDisplayData().map((r) => r.id)).toEqual([1, 5, 3]);
  });

  it("resets copy-on-write ownership when getData() output is passed back into setData() (R53)", async () => {
    interface TreeRow {
      id: number;
      name: string;
      children?: TreeRow[];
    }
    const [Table, tableApi] = useTable<TreeRow>({
      rowKey: "id",
      height: 260,
      columns: [
        { field: "id", title: "ID", width: 100 },
        { field: "name", title: "Name", width: 140 },
      ],
      data: [
        {
          id: 1,
          name: "AA",
          children: [
            { id: 2, name: "BB" },
            { id: 4, name: "DD" },
          ],
        },
        { id: 3, name: "CC" },
      ],
      tree: { childrenField: "children", defaultExpandAll: true },
      rangeSelection: true,
      clipboard: true,
      undoRedo: true,
    });
    const { host } = mountVue(() => createApp({ render: () => h(Table) }));
    await nextTick();
    const grid = tableApi.getGrid()!;
    const rootEl = host.querySelector<HTMLElement>(".ut-root")!;

    grid.updateRow(2, { name: "first" });
    await nextTick();

    const rows = grid.getData();
    Object.freeze(rows[0]!.children);
    grid.setData(rows);
    await nextTick();

    expect(() => grid.updateRow(2, { name: "second" })).not.toThrow();
    await nextTick();
    expect(grid.getData()[0]!.children![0]!.name).toBe("second");
    expect(rows[0]!.children![0]!.name).toBe("first");

    // 验证换源后的冻结数组也支持粘贴、撤销、重做与回滚
    grid.setSelectedRange({ startRow: 1, endRow: 1, startColId: "name", endColId: "name" });
    rootEl.focus();
    const pasteEvent = new Event("paste", { bubbles: true, cancelable: true }) as ClipboardEvent;
    Object.defineProperty(pasteEvent, "clipboardData", {
      value: { getData: (type: string) => (type === "text/plain" ? "third" : "") },
    });
    expect(() => document.dispatchEvent(pasteEvent)).not.toThrow();
    await nextTick();
    expect(grid.getData()[0]!.children![0]!.name).toBe("third");
    expect(rows[0]!.children![0]!.name).toBe("first");

    expect(() => grid.undo()).not.toThrow();
    await nextTick();
    expect(grid.getData()[0]!.children![0]!.name).toBe("second");

    expect(() => grid.revertData()).not.toThrow();
    await nextTick();
    expect(grid.getData()[0]!.children![0]!.name).toBe("first");
  });

  it("tracks rekeyed targets and aborts stale replay events on setData during undo/redo (R54)", async () => {
    interface RowItem {
      id: number;
      name: string;
    }
    const dispatchPaste = (rootEl: HTMLElement, text: string) => {
      rootEl.focus();
      const event = new Event("paste", { bubbles: true, cancelable: true }) as ClipboardEvent;
      Object.defineProperty(event, "clipboardData", {
        value: { getData: (type: string) => (type === "text/plain" ? text : "") },
      });
      document.dispatchEvent(event);
    };

    // 1. 撤销回调将第 2 行改键为 3 并复用 ID 2 插入新行：新行不收到旧事件，原行事件使用 ID 3
    {
      const [Table, tableApi] = useTable<RowItem>({
        rowKey: "id",
        height: 240,
        columns: [
          { field: "id", title: "ID", width: 100 },
          { field: "name", title: "Name", width: 140 },
        ],
        data: [
          { id: 1, name: "A" },
          { id: 2, name: "B" },
        ],
        rangeSelection: true,
        clipboard: true,
        undoRedo: true,
      });
      const { host } = mountVue(() => createApp({ render: () => h(Table) }));
      await nextTick();
      const grid = tableApi.getGrid()!;
      const rootEl = host.querySelector<HTMLElement>(".ut-root")!;

      grid.setSelectedRange({ startRow: 0, endRow: 0, startColId: "name", endColId: "name" });
      dispatchPaste(rootEl, "X\nY");
      await nextTick();

      const undoEvents: Array<{ rowKey: number | string; name: string }> = [];
      let triggered = false;
      grid.on("row-change", ({ source, rowKey, row }) => {
        if (source === "undo") {
          undoEvents.push({ rowKey, name: row.name });
          if (rowKey === 1 && !triggered) {
            triggered = true;
            grid.updateRow(2, { id: 3 });
            tableApi.insert({ id: 2, name: "replacement" });
          }
        }
      });

      expect(grid.undo()).toBe(true);
      await nextTick();
      expect(undoEvents).toEqual([
        { rowKey: 1, name: "A" },
        { rowKey: 3, name: "B" },
      ]);
    }

    // 2. 撤销回调中执行 setData 换源：立即中止，不再向新数据派发旧批次事件
    {
      const [Table, tableApi] = useTable<RowItem>({
        rowKey: "id",
        height: 240,
        columns: [
          { field: "id", title: "ID", width: 100 },
          { field: "name", title: "Name", width: 140 },
        ],
        data: [
          { id: 1, name: "A" },
          { id: 2, name: "B" },
        ],
        rangeSelection: true,
        clipboard: true,
        undoRedo: true,
      });
      const { host } = mountVue(() => createApp({ render: () => h(Table) }));
      await nextTick();
      const grid = tableApi.getGrid()!;
      const rootEl = host.querySelector<HTMLElement>(".ut-root")!;

      grid.setSelectedRange({ startRow: 0, endRow: 0, startColId: "name", endColId: "name" });
      dispatchPaste(rootEl, "X\nY");
      await nextTick();

      const undoEvents: Array<{ rowKey: number | string; name: string }> = [];
      let replaced = false;
      grid.on("row-change", ({ source, rowKey, row }) => {
        if (source === "undo") {
          undoEvents.push({ rowKey, name: row.name });
          if (rowKey === 1 && !replaced) {
            replaced = true;
            grid.setData([
              { id: 1, name: "newA" },
              { id: 2, name: "newB" },
            ]);
          }
        }
      });

      expect(grid.undo()).toBe(true);
      await nextTick();
      expect(undoEvents).toEqual([{ rowKey: 1, name: "A" }]);
      expect(grid.getData()).toEqual([
        { id: 1, name: "newA" },
        { id: 2, name: "newB" },
      ]);
    }
  });

  it("detaches in-flight paste history batch when paste callback invokes undo (R55)", async () => {
    interface RowItem {
      id: number;
      name: string;
    }
    const [Table, tableApi] = useTable<RowItem>({
      rowKey: "id",
      height: 240,
      columns: [
        { field: "id", title: "ID", width: 100 },
        { field: "name", title: "Name", width: 140 },
      ],
      data: [
        { id: 1, name: "A" },
        { id: 2, name: "B" },
      ],
      rangeSelection: true,
      clipboard: true,
      undoRedo: true,
    });
    const { host } = mountVue(() => createApp({ render: () => h(Table) }));
    await nextTick();
    const grid = tableApi.getGrid()!;
    const rootEl = host.querySelector<HTMLElement>(".ut-root")!;

    let undone = false;
    grid.on("row-change", ({ source, rowKey }) => {
      if (source === "paste" && rowKey === 1 && !undone) {
        undone = true;
        grid.undo();
      }
    });

    grid.setSelectedRange({ startRow: 0, endRow: 0, startColId: "name", endColId: "name" });
    rootEl.focus();
    const event = new Event("paste", { bubbles: true, cancelable: true }) as ClipboardEvent;
    Object.defineProperty(event, "clipboardData", {
      value: { getData: (type: string) => (type === "text/plain" ? "X\nY" : "") },
    });
    document.dispatchEvent(event);
    await nextTick();

    expect(grid.getData()).toEqual([
      { id: 1, name: "A" },
      { id: 2, name: "Y" },
    ]);
    expect(grid.getHistoryState().dirtyCount).toBe(1);

    expect(grid.undo()).toBe(true);
    await nextTick();
    expect(grid.getData()).toEqual([
      { id: 1, name: "A" },
      { id: 2, name: "B" },
    ]);
    expect(grid.getHistoryState().dirtyCount).toBe(0);

    expect(grid.redo()).toBe(true);
    await nextTick();
    expect(grid.getData()).toEqual([
      { id: 1, name: "A" },
      { id: 2, name: "Y" },
    ]);
    expect(grid.getHistoryState().dirtyCount).toBe(1);
  });

  it("restores true original subtree when reverting parent and post-replacement child edits together (R56)", async () => {
    interface TreeRow {
      id: number;
      name: string;
      children?: TreeRow[];
    }
    const makeTree = async () => {
      const [Table, tableApi] = useTable<TreeRow>({
        rowKey: "id",
        height: 260,
        columns: [
          { field: "id", title: "ID", width: 100 },
          { field: "name", title: "Name", width: 140 },
        ],
        data: [
          {
            id: 1,
            name: "AA",
            children: [
              { id: 2, name: "BB" },
              { id: 4, name: "DD" },
            ],
          },
          { id: 3, name: "CC" },
        ],
        tree: { childrenField: "children", defaultExpandAll: true },
      });
      mountVue(() => createApp({ render: () => h(Table) }));
      await nextTick();
      return tableApi.getGrid()!;
    };

    // 1. 先替换父行子树，再编辑同键子行：全量及两种参数顺序均恢复 BB、DD，清空差量
    for (const mode of ["full", "1-2", "2-1"] as const) {
      const grid = await makeTree();
      grid.updateRow(1, { children: [{ id: 2, name: "replacement" }] });
      grid.updateRow(2, { name: "edited" });
      await nextTick();

      if (mode === "full") grid.revertData();
      else if (mode === "1-2") grid.revertData([1, 2]);
      else grid.revertData([2, 1]);
      await nextTick();

      expect(grid.getData()[0]!.children).toEqual([
        { id: 2, name: "BB" },
        { id: 4, name: "DD" },
      ]);
      expect(grid.getDisplayData().map((r) => r.name)).toEqual(["AA", "BB", "DD", "CC"]);
      expect(grid.getRecordset().updateRecords).toHaveLength(0);
    }

    // 2. 仅回滚子行 2 时，仍恢复至父行替换后的值 replacement
    {
      const grid = await makeTree();
      grid.updateRow(1, { children: [{ id: 2, name: "replacement" }] });
      grid.updateRow(2, { name: "edited" });
      grid.revertData([2]);
      await nextTick();
      expect(grid.getData()[0]!.children).toEqual([{ id: 2, name: "replacement" }]);
    }

    // 3. 替换后子行改键为 5，全量回滚恢复 ID 2、名称 BB 与 ID 4
    {
      const grid = await makeTree();
      grid.updateRow(1, { children: [{ id: 2, name: "replacement" }] });
      grid.updateRow(2, { id: 5 });
      grid.revertData();
      await nextTick();
      expect(grid.getData()[0]!.children).toEqual([
        { id: 2, name: "BB" },
        { id: 4, name: "DD" },
      ]);
    }

    // 4. 替换时增加临时孙节点 6 再改为 7，全量回滚后临时孙节点完全消失
    {
      const grid = await makeTree();
      grid.updateRow(1, {
        children: [{ id: 2, name: "replacement", children: [{ id: 6, name: "G6" }] }],
      });
      grid.updateRow(2, { children: [{ id: 7, name: "G7" }] });
      grid.revertData();
      await nextTick();
      expect(grid.getData()[0]!.children).toEqual([
        { id: 2, name: "BB" },
        { id: 4, name: "DD" },
      ]);
      expect(grid.getDisplayData().map((r) => r.id)).toEqual([1, 2, 4, 3]);
    }
  });

  it("clears old history, selection, and diff when a tree transaction explicitly removes and re-adds the same ID (R57)", async () => {
    interface TreeRow {
      id: number;
      name: string;
      children?: TreeRow[];
    }
    const dispatchPaste = (rootEl: HTMLElement, text: string) => {
      rootEl.focus();
      const event = new Event("paste", { bubbles: true, cancelable: true }) as ClipboardEvent;
      Object.defineProperty(event, "clipboardData", {
        value: { getData: (type: string) => (type === "text/plain" ? text : "") },
      });
      document.dispatchEvent(event);
    };

    const makeTree = async () => {
      const [Table, tableApi] = useTable<TreeRow>({
        rowKey: "id",
        height: 260,
        columns: [
          { type: "checkbox", title: "", width: 40 },
          { type: "radio", title: "", width: 40 },
          { field: "id", title: "ID", width: 100 },
          { field: "name", title: "Name", width: 140 },
        ],
        data: [
          {
            id: 1,
            name: "AA",
            children: [
              { id: 2, name: "BB" },
              { id: 4, name: "DD" },
            ],
          },
          { id: 3, name: "CC" },
        ],
        tree: { childrenField: "children", defaultExpandAll: true },
        rangeSelection: true,
        clipboard: true,
        undoRedo: true,
      });
      const { host } = mountVue(() => createApp({ render: () => h(Table) }));
      await nextTick();
      return { api: tableApi, grid: tableApi.getGrid()!, rootEl: host.querySelector<HTMLElement>(".ut-root")! };
    };

    // 1. 同一事务删除 ID 2 并新增 ID 2：旧选区与旧历史均清理，undo 不改写新行
    {
      const { api, grid, rootEl } = await makeTree();
      api.setSelectedRowKeys([2]);
      grid.setRadioRowKey(2);
      grid.setSelectedRange({ startRow: 0, endRow: 0, startColId: "name", endColId: "name" });
      dispatchPaste(rootEl, "AA\nedited");
      await nextTick();
      expect(grid.getHistoryState().dirtyCount).toBe(1);

      grid.applyTransaction({ remove: [2], add: [{ id: 2, name: "other" }] });
      await nextTick();
      expect(api.getSelectedRowKeys()).toEqual([]);
      expect(grid.getRadioRowKey()).toBeNull();
      expect(grid.getHistoryState().dirtyCount).toBe(0);
      expect(grid.undo()).toBe(false);
      expect(grid.getData().find((r) => r.id === 2)?.name).toBe("other");
      const rs = grid.getRecordset();
      expect(rs.insertRecords.map((r) => r.id)).toEqual([2]);
      expect(rs.updateRecords.map((r) => r.id)).not.toContain(2);
    }

    // 2. 先撤销再同事务删除并新增 ID 2，redo 不改写新行
    {
      const { grid, rootEl } = await makeTree();
      grid.setSelectedRange({ startRow: 0, endRow: 0, startColId: "name", endColId: "name" });
      dispatchPaste(rootEl, "AA\nedited");
      await nextTick();
      expect(grid.undo()).toBe(true);
      await nextTick();

      grid.applyTransaction({ remove: [2], add: [{ id: 2, name: "other" }] });
      await nextTick();
      expect(grid.redo()).toBe(false);
      expect(grid.getData().find((r) => r.id === 2)?.name).toBe("other");
    }

    // 3. 删除父行 1 同批新增 ID 2：新行仅计入 insertRecords，不在 updateRecords
    {
      const { grid } = await makeTree();
      grid.updateRow(2, { name: "edited" });
      grid.applyTransaction({ remove: [1], add: [{ id: 2, name: "other" }] });
      await nextTick();
      const rs = grid.getRecordset();
      expect(rs.insertRecords.map((r) => r.id)).toEqual([2]);
      expect(rs.updateRecords.map((r) => r.id)).not.toContain(2);
    }
  });

  it("rejects conflicting subtree undo/redo atomically without consuming history so retry succeeds (R58)", async () => {
    interface TreeRow {
      id: number;
      name: string;
      children?: TreeRow[];
    }
    let capturedParams: {
      setValue: (field: string, value: unknown) => void;
    } | null = null;

    const [Table, tableApi] = useTable<TreeRow>({
      rowKey: "id",
      height: 260,
      columns: [
        { field: "id", title: "ID", width: 100 },
        {
          field: "name",
          title: "Name",
          width: 140,
          slots: {
            default: (params) => {
              if (params.row.id === 1) {
                capturedParams = { setValue: params.setValue };
              }
              return h("span", String(params.value ?? ""));
            },
          },
        },
      ],
      data: [
        {
          id: 1,
          name: "AA",
          children: [
            { id: 2, name: "BB" },
            { id: 4, name: "DD" },
          ],
        },
        { id: 3, name: "CC" },
      ],
      tree: { childrenField: "children", defaultExpandAll: true },
      undoRedo: true,
    });
    mountVue(() => createApp({ render: () => h(Table) }));
    await nextTick();
    const grid = tableApi.getGrid()!;

    capturedParams!.setValue("children", [{ id: 5, name: "new" }]);
    await nextTick();
    expect(grid.getHistoryState().dirtyCount).toBe(1);

    // 1. 插入冲突根行 2 后 undo 必须返回 false、无事件、不消耗历史；移除冲突后可重试成功
    tableApi.insert({ id: 2, name: "conflict-2" });
    await nextTick();
    let replayEvents = 0;
    grid.on("row-change", ({ source }) => {
      if (source === "undo" || source === "redo") replayEvents++;
    });

    expect(grid.undo()).toBe(false);
    await nextTick();
    expect(replayEvents).toBe(0);
    expect(grid.getData()[0]!.children!.map((c) => c.id)).toEqual([5]);
    expect(grid.getHistoryState().dirtyCount).toBe(1);
    expect(grid.getHistoryState().canUndo).toBe(true);

    tableApi.remove(2);
    await nextTick();
    expect(grid.undo()).toBe(true);
    await nextTick();
    expect(grid.getData()[0]!.children!.map((c) => c.id)).toEqual([2, 4]);
    expect(grid.getHistoryState().dirtyCount).toBe(0);

    // 2. 插入冲突根行 5 后 redo 必须返回 false、无事件、不消耗历史；移除冲突后可重试成功
    tableApi.insert({ id: 5, name: "conflict-5" });
    await nextTick();
    replayEvents = 0;
    expect(grid.redo()).toBe(false);
    await nextTick();
    expect(replayEvents).toBe(0);
    expect(grid.getData()[0]!.children!.map((c) => c.id)).toEqual([2, 4]);
    expect(grid.getHistoryState().dirtyCount).toBe(0);
    expect(grid.getHistoryState().canRedo).toBe(true);

    tableApi.remove(5);
    await nextTick();
    expect(grid.redo()).toBe(true);
    await nextTick();
    expect(grid.getData()[0]!.children!.map((c) => c.id)).toEqual([5]);
    expect(grid.getHistoryState().dirtyCount).toBe(1);
  });

  it("clears invalidated child history on local parent revert while preserving unrelated row history (R59)", async () => {
    interface TreeRow {
      id: number;
      name: string;
      children?: TreeRow[];
    }
    const dispatchPaste = (rootEl: HTMLElement, text: string) => {
      rootEl.focus();
      const event = new Event("paste", { bubbles: true, cancelable: true }) as ClipboardEvent;
      Object.defineProperty(event, "clipboardData", {
        value: { getData: (type: string) => (type === "text/plain" ? text : "") },
      });
      document.dispatchEvent(event);
    };

    const makeTree = async () => {
      const [Table, tableApi] = useTable<TreeRow>({
        rowKey: "id",
        height: 260,
        columns: [
          { field: "id", title: "ID", width: 100 },
          { field: "name", title: "Name", width: 140 },
        ],
        data: [
          {
            id: 1,
            name: "AA",
            children: [
              { id: 2, name: "BB" },
              { id: 4, name: "DD" },
            ],
          },
          { id: 3, name: "CC" },
        ],
        tree: { childrenField: "children", defaultExpandAll: true },
        rangeSelection: true,
        clipboard: true,
        undoRedo: true,
      });
      const { host } = mountVue(() => createApp({ render: () => h(Table) }));
      await nextTick();
      return { grid: tableApi.getGrid()!, rootEl: host.querySelector<HTMLElement>(".ut-root")! };
    };

    // 1. 仅子行变化时，回滚父行后脏格和撤销数归零，无法重放中间版本 replacement
    {
      const { grid, rootEl } = await makeTree();
      grid.updateRow(1, { children: [{ id: 2, name: "replacement" }] });
      await nextTick();
      grid.setSelectedRange({ startRow: 0, endRow: 0, startColId: "name", endColId: "name" });
      dispatchPaste(rootEl, "AA\nedited");
      await nextTick();

      grid.revertData([1]);
      await nextTick();
      expect(grid.getData()[0]!.children![0]!.name).toBe("BB");
      expect(grid.getHistoryState().dirtyCount).toBe(0);
      expect(grid.getHistoryState().canUndo).toBe(false);
      expect(grid.undo()).toBe(false);
      expect(grid.getData()[0]!.children![0]!.name).toBe("BB");
    }

    // 2. 混合批次（子行 2 + 独立根行 3）：回滚父行 1 后仅保留根行 3 的 1 个脏格，undo/redo 只影响 3
    {
      const { grid, rootEl } = await makeTree();
      grid.updateRow(1, { children: [{ id: 2, name: "replacement" }] });
      await nextTick();
      grid.setSelectedRange({ startRow: 0, endRow: 0, startColId: "name", endColId: "name" });
      dispatchPaste(rootEl, "AA\nedited\nCCC");
      await nextTick();

      grid.revertData([1]);
      await nextTick();
      expect(grid.getHistoryState().dirtyCount).toBe(1);
      expect(grid.undo()).toBe(true);
      await nextTick();
      expect(grid.getData()[0]!.children![0]!.name).toBe("BB");
      expect(grid.getData()[1]!.name).toBe("CC");
      expect(grid.redo()).toBe(true);
      await nextTick();
      expect(grid.getData()[0]!.children![0]!.name).toBe("BB");
      expect(grid.getData()[1]!.name).toBe("CCC");
    }
  });

  it("does not resurrect independently removed children when reverting parent children array (R60)", async () => {
    interface TreeRow {
      id: number;
      name: string;
      children?: TreeRow[];
    }
    const makeTree = async () => {
      const [Table, tableApi] = useTable<TreeRow>({
        rowKey: "id",
        height: 260,
        columns: [
          { field: "id", title: "ID", width: 100 },
          { field: "name", title: "Name", width: 140 },
        ],
        data: [
          {
            id: 1,
            name: "AA",
            children: [
              { id: 2, name: "BB" },
              { id: 4, name: "DD" },
            ],
          },
          { id: 3, name: "CC" },
        ],
        tree: { childrenField: "children", defaultExpandAll: true },
      });
      mountVue(() => createApp({ render: () => h(Table) }));
      await nextTick();
      return { api: tableApi, grid: tableApi.getGrid()! };
    };

    for (const mode of ["partial", "full"] as const) {
      const { api, grid } = await makeTree();
      grid.updateRow(1, { children: [{ id: 2, name: "BB" }] });
      api.remove(2);
      await nextTick();

      if (mode === "partial") grid.revertData([1]);
      else grid.revertData();
      await nextTick();

      expect(grid.getData()[0]!.children!.map((c) => c.id)).toEqual([4]);
      expect(grid.getDisplayData().map((r) => r.id)).toEqual([1, 4, 3]);
      expect(grid.getRecordset().removeRecords.map((r) => r.id)).toEqual([2]);
    }
  });

  it("tracks dirtyCount accurately across undo/redo for multi-field cell setValues edits (R61)", async () => {
    interface FlatRow {
      id: number;
      name: string;
      flag: number;
    }

    // 1. 平表同一单元格写入两个字段（两种字段顺序），undo/redo/undo 脏格依次为 1 -> 0 -> 1 -> 0
    for (const reversed of [false, true]) {
      let capturedSetValues: ((patch: Partial<FlatRow>) => void) | null = null;
      const [Table, tableApi] = useTable<FlatRow>({
        rowKey: "id",
        height: 220,
        columns: [
          { field: "id", title: "ID", width: 80 },
          {
            field: "name",
            title: "Name",
            width: 140,
            slots: {
              default: (params) => {
                if (params.row.id === 1) capturedSetValues = params.setValues;
                return h("span", String(params.value ?? ""));
              },
            },
          },
        ],
        data: [{ id: 1, name: "A", flag: 0 }],
        undoRedo: true,
      });
      mountVue(() => createApp({ render: () => h(Table) }));
      await nextTick();
      const grid = tableApi.getGrid()!;

      capturedSetValues!(reversed ? { flag: 1, name: "X" } : { name: "X", flag: 1 });
      await nextTick();
      expect(grid.getHistoryState().dirtyCount).toBe(1);

      expect(grid.undo()).toBe(true);
      await nextTick();
      expect(grid.getData()[0]).toEqual({ id: 1, name: "A", flag: 0 });
      expect(grid.getHistoryState().dirtyCount).toBe(0);

      expect(grid.redo()).toBe(true);
      await nextTick();
      expect(grid.getData()[0]).toEqual({ id: 1, name: "X", flag: 1 });
      expect(grid.getHistoryState().dirtyCount).toBe(1);

      expect(grid.undo()).toBe(true);
      await nextTick();
      expect(grid.getHistoryState().dirtyCount).toBe(0);
    }

    // 2. 树形表同时修改父行名称与子数组，撤销后脏格归零
    {
      interface TreeRow {
        id: number;
        name: string;
        children?: TreeRow[];
      }
      let capturedSetValues: ((patch: Partial<TreeRow>) => void) | null = null;
      const [Table, tableApi] = useTable<TreeRow>({
        rowKey: "id",
        height: 240,
        columns: [
          { field: "id", title: "ID", width: 80 },
          {
            field: "name",
            title: "Name",
            width: 140,
            slots: {
              default: (params) => {
                if (params.row.id === 1) capturedSetValues = params.setValues;
                return h("span", String(params.value ?? ""));
              },
            },
          },
        ],
        data: [
          { id: 1, name: "AA", children: [{ id: 2, name: "BB" }] },
          { id: 3, name: "CC" },
        ],
        tree: { childrenField: "children", defaultExpandAll: true },
        undoRedo: true,
      });
      mountVue(() => createApp({ render: () => h(Table) }));
      await nextTick();
      const grid = tableApi.getGrid()!;

      capturedSetValues!({ name: "AA-mod", children: [{ id: 5, name: "new" }] });
      await nextTick();
      expect(grid.getHistoryState().dirtyCount).toBe(1);

      expect(grid.undo()).toBe(true);
      await nextTick();
      expect(grid.getHistoryState().dirtyCount).toBe(0);
      expect(grid.getData()[0]!.name).toBe("AA");
      expect(grid.getData()[0]!.children!.map((c) => c.id)).toEqual([2]);
    }
  });

  it("scales linearly in getRowKey calls for batch multi-parent children replacement and revert (R62)", async () => {
    interface TreeRow {
      id: number;
      name: string;
      children?: TreeRow[];
    }

    const measure = async (parentCount: number): Promise<{ updateCalls: number; revertCalls: number }> => {
      let keyCalls = 0;
      const data: TreeRow[] = Array.from({ length: parentCount }, (_, i) => ({
        id: i + 1,
        name: `P-${i + 1}`,
        children: [{ id: parentCount + i + 1, name: "c" }],
      }));
      const [Table, tableApi] = useTable<TreeRow>({
        getRowKey: (row) => {
          keyCalls++;
          return row.id;
        },
        height: 260,
        columns: [
          { field: "id", title: "ID", width: 100 },
          { field: "name", title: "Name", width: 140 },
        ],
        data,
        tree: { childrenField: "children", defaultExpandAll: true },
      });
      mountVue(() => createApp({ render: () => h(Table) }));
      await nextTick();
      const grid = tableApi.getGrid()!;

      const updates: TreeRow[] = Array.from({ length: parentCount }, (_, i) => ({
        id: i + 1,
        name: `P-${i + 1}`,
        children: [{ id: parentCount + i + 1, name: "d" }],
      }));

      keyCalls = 0;
      grid.applyTransaction({ update: updates });
      const updateCalls = keyCalls;
      await nextTick();
      expect(grid.getData()[0]!.children![0]!.name).toBe("d");
      expect(grid.getData()[parentCount - 1]!.children![0]!.name).toBe("d");

      keyCalls = 0;
      grid.revertData();
      const revertCalls = keyCalls;
      await nextTick();
      expect(grid.getData()[0]!.children![0]!.name).toBe("c");
      expect(grid.getData()[parentCount - 1]!.children![0]!.name).toBe("c");

      return { updateCalls, revertCalls };
    };

    const m40 = await measure(40);
    const m80 = await measure(80);
    const m160 = await measure(160);

    // 规模翻倍时取键次数保持线性增长，不再接近四倍
    expect(m160.updateCalls).toBeLessThan(6000);
    expect(m160.revertCalls).toBeLessThan(6000);
    expect(m160.updateCalls / Math.max(1, m40.updateCalls)).toBeLessThan(6);
    expect(m160.revertCalls / Math.max(1, m40.revertCalls)).toBeLessThan(6);
    expect(m80.updateCalls).toBeLessThan(m160.updateCalls);
    expect(m80.revertCalls).toBeLessThan(m160.revertCalls);
  });

  it("validates tree rekey+children paste atomically and supports valid key migration (Review-01)", async () => {
    interface TreeRow {
      id: number;
      children?: TreeRow[];
    }
    const dispatchPaste = (rootEl: HTMLElement, text: string) => {
      rootEl.focus();
      const event = new Event("paste", { bubbles: true, cancelable: true }) as ClipboardEvent;
      Object.defineProperty(event, "clipboardData", {
        value: { getData: (type: string) => (type === "text/plain" ? text : "") },
      });
      document.dispatchEvent(event);
    };

    const mountTree = async (data: TreeRow[]) => {
      const [Table, tableApi] = useTable<TreeRow>({
        rowKey: "id",
        height: 240,
        columns: [
          { field: "id", title: "ID", width: 80 },
          { field: "children", title: "Children", width: 160 },
        ],
        data,
        tree: { childrenField: "children", defaultExpandAll: true },
        rangeSelection: true,
        clipboard: {
          enabled: true,
          allowPaste: true,
          parseCellValue: ({ text }) => JSON.parse(text),
        },
        undoRedo: true,
      });
      const { host } = mountVue(() => createApp({ render: () => h(Table) }));
      await nextTick();
      return { grid: tableApi.getGrid()!, rootEl: host.querySelector<HTMLElement>(".ut-root")! };
    };

    // 1. 冲突批次 '2\n3\t[{"id":4}]'：整批拒绝，根键保持 [1, 2, 4]，无成功事件、无差量、无历史
    {
      const { grid, rootEl } = await mountTree([{ id: 1 }, { id: 2 }, { id: 4 }]);
      let rowChanges = 0;
      let pasteEvents = 0;
      grid.on("row-change", () => {
        rowChanges++;
      });
      grid.on("paste", () => {
        pasteEvents++;
      });
      grid.setSelectedRange({ startRow: 0, endRow: 0, startColId: "id", endColId: "id" });
      dispatchPaste(rootEl, '2\n3\t[{"id":4}]');
      await nextTick();
      expect(grid.getData().map((r) => r.id)).toEqual([1, 2, 4]);
      expect(rowChanges).toBe(0);
      expect(pasteEvents).toBe(0);
      expect(grid.getHistoryState().dirtyCount).toBe(0);
      expect(grid.getRecordset().updateRecords).toHaveLength(0);
    }

    // 2. 单行冲突 '10\t[{"id":3}]'：拒绝且无事件/无脏格
    {
      const { grid, rootEl } = await mountTree([{ id: 1 }, { id: 3 }]);
      let rowChanges = 0;
      grid.on("row-change", () => {
        rowChanges++;
      });
      grid.setSelectedRange({ startRow: 0, endRow: 0, startColId: "id", endColId: "id" });
      dispatchPaste(rootEl, '10\t[{"id":3}]');
      await nextTick();
      expect(grid.getData().map((r) => r.id)).toEqual([1, 3]);
      expect(rowChanges).toBe(0);
      expect(grid.getHistoryState().dirtyCount).toBe(0);
    }

    // 3. 合法迁移 '2\t[]\n3\t[{"id":1}]'：根键变为 [2, 3]、节点 3 下有子键 1，且支持整批撤销/重做
    {
      const { grid, rootEl } = await mountTree([{ id: 1 }, { id: 2 }]);
      grid.setSelectedRange({ startRow: 0, endRow: 0, startColId: "id", endColId: "id" });
      dispatchPaste(rootEl, '2\t[]\n3\t[{"id":1}]');
      await nextTick();
      expect(grid.getData().map((r) => r.id)).toEqual([2, 3]);
      expect(grid.getData()[1]!.children?.map((c) => c.id)).toEqual([1]);

      expect(grid.undo()).toBe(true);
      await nextTick();
      expect(grid.getData().map((r) => r.id)).toEqual([1, 2]);
      expect(grid.getData()[1]!.children).toBeUndefined();

      expect(grid.redo()).toBe(true);
      await nextTick();
      expect(grid.getData().map((r) => r.id)).toEqual([2, 3]);
      expect(grid.getData()[1]!.children?.map((c) => c.id)).toEqual([1]);
    }
  });

  it("keeps source, display, and selected rows synchronized after collapsed-group undo and subsequent edit (Review-02)", async () => {
    interface GroupRow {
      id: number;
      dept: string;
      name: string;
    }
    const dispatchPaste = (rootEl: HTMLElement, text: string) => {
      rootEl.focus();
      const event = new Event("paste", { bubbles: true, cancelable: true }) as ClipboardEvent;
      Object.defineProperty(event, "clipboardData", {
        value: { getData: (type: string) => (type === "text/plain" ? text : "") },
      });
      document.dispatchEvent(event);
    };

    for (const withClientPagination of [false, true]) {
      const [Table, tableApi] = useTable<GroupRow>({
        rowKey: "id",
        height: 260,
        columns: [
          { type: "checkbox", title: "", width: 40 },
          { field: "id", title: "ID", width: 80 },
          { field: "dept", title: "Dept", width: 100 },
          { field: "name", title: "Name", width: 140 },
        ],
        data: [
          { id: 1, dept: "D1", name: "A" },
          { id: 2, dept: "D1", name: "B" },
        ],
        grouping: { fields: ["dept"], defaultExpandAll: true },
        pagination: withClientPagination ? { mode: "client", pageSize: 10 } : false,
        rangeSelection: true,
        clipboard: true,
        undoRedo: true,
      });
      const { host } = mountVue(() => createApp({ render: () => h(Table) }));
      await nextTick();
      const grid = tableApi.getGrid()!;
      const rootEl = host.querySelector<HTMLElement>(".ut-root")!;

      tableApi.setSelectedRowKeys([1]);
      // 分组模式下第 0 行为分组头，首条数据行位于 renderIndex 1
      grid.setSelectedRange({ startRow: 1, endRow: 1, startColId: "name", endColId: "name" });
      dispatchPaste(rootEl, "edit");
      await nextTick();
      expect(grid.getData()[0]!.name).toBe("edit");

      grid.collapseAllGroups();
      await nextTick();
      expect(grid.undo()).toBe(true);
      grid.expandAllGroups();
      await nextTick();

      expect(grid.getData()[0]!.name).toBe("A");
      expect(grid.getDisplayData()[0]!.name).toBe("A");
      expect(tableApi.getSelectedRows()[0]!.name).toBe("A");

      grid.updateRow(1, { name: "latest" });
      await nextTick();
      expect(grid.getData()[0]!.name).toBe("latest");
      expect(grid.getDisplayData()[0]!.name).toBe("latest");
      expect(tableApi.getSelectedRows()[0]!.name).toBe("latest");
    }
  });

  it("preserves unrelated branch child diff and history when locally reverting another root row (Review-03)", async () => {
    interface TreeRow {
      id: number;
      name: string;
      children?: TreeRow[];
    }
    const [Table, tableApi] = useTable<TreeRow>({
      rowKey: "id",
      height: 260,
      columns: [
        { field: "id", title: "ID", width: 100 },
        { field: "name", title: "Name", width: 140 },
      ],
      data: [
        { id: 1, name: "AA", children: [{ id: 2, name: "BB" }] },
        { id: 3, name: "CC" },
      ],
      tree: { childrenField: "children", defaultExpandAll: true },
      rangeSelection: true,
      clipboard: true,
      undoRedo: true,
    });
    const { host } = mountVue(() => createApp({ render: () => h(Table) }));
    await nextTick();
    const grid = tableApi.getGrid()!;
    const rootEl = host.querySelector<HTMLElement>(".ut-root")!;

    grid.updateRow(1, { children: [{ id: 2, name: "replacement" }] });
    await nextTick();

    grid.setSelectedRange({ startRow: 1, endRow: 1, startColId: "name", endColId: "name" });
    rootEl.focus();
    const pasteEvent = new Event("paste", { bubbles: true, cancelable: true }) as ClipboardEvent;
    Object.defineProperty(pasteEvent, "clipboardData", {
      value: { getData: (type: string) => (type === "text/plain" ? "edited\nother" : "") },
    });
    document.dispatchEvent(pasteEvent);
    await nextTick();

    grid.revertData([3]);
    await nextTick();

    expect(grid.getData()[1]!.name).toBe("CC");
    expect(grid.getData()[0]!.children![0]!.name).toBe("edited");
    expect(grid.getRecordset().updateRecords.map((r) => r.id)).toEqual(expect.arrayContaining([1, 2]));
    expect(grid.getRecordset().updateRecords.map((r) => r.id)).not.toContain(3);
    expect(grid.getHistoryState().dirtyCount).toBe(1);
    expect(grid.undo()).toBe(true);
    await nextTick();
    expect(grid.getData()[0]!.children![0]!.name).toBe("replacement");
    expect(grid.getData()[1]!.name).toBe("CC");
  });

  it("clears deleted child selection and history before parent reuses that child key (Review-04)", async () => {
    interface TreeRow {
      id: number;
      name: string;
      children?: TreeRow[];
    }
    const [Table, tableApi] = useTable<TreeRow>({
      rowKey: "id",
      height: 260,
      columns: [
        { type: "checkbox", title: "", width: 40 },
        { field: "id", title: "ID", width: 100 },
        { field: "name", title: "Name", width: 140 },
      ],
      data: [
        { id: 1, name: "A", children: [{ id: 2, name: "B" }] },
        { id: 3, name: "C" },
      ],
      tree: { childrenField: "children", defaultExpandAll: true },
      rangeSelection: true,
      clipboard: true,
      undoRedo: true,
    });
    const { host } = mountVue(() => createApp({ render: () => h(Table) }));
    await nextTick();
    const grid = tableApi.getGrid()!;
    const rootEl = host.querySelector<HTMLElement>(".ut-root")!;

    tableApi.setSelectedRowKeys([2]);
    grid.setSelectedRange({ startRow: 1, endRow: 1, startColId: "name", endColId: "name" });
    rootEl.focus();
    const pasteEvent = new Event("paste", { bubbles: true, cancelable: true }) as ClipboardEvent;
    Object.defineProperty(pasteEvent, "clipboardData", {
      value: { getData: (type: string) => (type === "text/plain" ? "B-edit" : "") },
    });
    document.dispatchEvent(pasteEvent);
    await nextTick();

    grid.updateRow(1, { id: 2, children: [] });
    await nextTick();

    // 父行不得继承已删子行 2 的勾选与历史
    expect(tableApi.getSelectedRowKeys()).toEqual([]);
    expect(grid.undo()).toBe(false);
    expect(grid.getData()[0]!.id).toBe(2);
    expect(grid.getData()[0]!.name).toBe("A");
  });

  it("syncs final reactive data and columns when source switches and reverts in the same tick (Review-05)", async () => {
    interface SimpleRow {
      id: number;
      name: string;
    }
    const rows = ref<SimpleRow[]>([{ id: 1, name: "old" }]);
    const other = ref<SimpleRow[]>([{ id: 1, name: "other" }]);
    const twoCols = ref([
      { field: "id", title: "ID", width: 80 },
      { field: "name", title: "Name", width: 120 },
    ]);
    const oneCol = ref([{ field: "name", title: "Name", width: 120 }]);

    const [Table, tableApi] = useTable<SimpleRow>({
      rowKey: "id",
      height: 220,
      columns: twoCols,
      data: rows,
    });
    mountVue(() => createApp({ render: () => h(Table) }));
    await nextTick();
    const grid = tableApi.getGrid()!;

    // 同轮切换 data 来源再将新 ref 写回原数组引用
    tableApi.setData(other);
    other.value = rows.value;
    await nextTick();
    expect(grid.getData()).toEqual([{ id: 1, name: "old" }]);

    // 同轮切换 columns 来源再切回原两列数组引用
    tableApi.setColumns(oneCol);
    oneCol.value = twoCols.value;
    await nextTick();
    expect(grid.getColumnState().map((c) => c.id)).toEqual(["id", "name"]);
  });

  it("guards in-flight rekey paste and replaceAll events against row replacement and setData (Review-06)", async () => {
    interface RowItem {
      id: number;
      name: string;
    }

    // 1. 改键粘贴回调中删除 4、复用 ID 4 插入新行并勾选：不得收到旧行事件且新行勾选保留
    {
      const [Table, tableApi] = useTable<RowItem>({
        rowKey: "id",
        height: 240,
        columns: [
          { type: "checkbox", title: "", width: 40 },
          { field: "id", title: "ID", width: 80 },
          { field: "name", title: "Name", width: 120 },
        ],
        data: [
          { id: 1, name: "A" },
          { id: 2, name: "B" },
        ],
        selection: { checkable: (row) => row.name !== "B" },
        rangeSelection: true,
        clipboard: true,
        undoRedo: true,
      });
      const { host } = mountVue(() => createApp({ render: () => h(Table) }));
      await nextTick();
      const grid = tableApi.getGrid()!;
      const rootEl = host.querySelector<HTMLElement>(".ut-root")!;

      const seenNames: string[] = [];
      let handled = false;
      grid.on("row-change", ({ source, row }) => {
        if (source === "paste") {
          seenNames.push(row.name);
          if (!handled) {
            handled = true;
            tableApi.remove(4);
            tableApi.insert({ id: 4, name: "replacement" });
            tableApi.setSelectedRowKeys([4]);
          }
        }
      });

      grid.setSelectedRange({ startRow: 0, endRow: 0, startColId: "id", endColId: "id" });
      rootEl.focus();
      const pasteEvent = new Event("paste", { bubbles: true, cancelable: true }) as ClipboardEvent;
      Object.defineProperty(pasteEvent, "clipboardData", {
        value: { getData: (type: string) => (type === "text/plain" ? "3\n4" : "") },
      });
      document.dispatchEvent(pasteEvent);
      await nextTick();

      expect(seenNames).toEqual(["A"]);
      expect(tableApi.getSelectedRowKeys()).toEqual([4]);
    }

    // 2. replaceAll 回调中调用 setData 换源并勾选新行 2：中止旧批次事件且保留新行勾选
    {
      const [Table, tableApi] = useTable<RowItem>({
        rowKey: "id",
        height: 240,
        columns: [
          { type: "checkbox", title: "", width: 40 },
          { field: "id", title: "ID", width: 80 },
          { field: "name", title: "Name", width: 120 },
        ],
        data: [
          { id: 1, name: "A0" },
          { id: 2, name: "B0" },
        ],
        selection: { checkable: (row) => row.name !== "B1" },
        search: true,
        undoRedo: true,
      });
      mountVue(() => createApp({ render: () => h(Table) }));
      await nextTick();
      const grid = tableApi.getGrid()!;

      const seenNames: string[] = [];
      let replaced = false;
      grid.on("row-change", ({ row }) => {
        seenNames.push(row.name);
        if (!replaced) {
          replaced = true;
          grid.setData([{ id: 2, name: "replacement" }]);
          tableApi.setSelectedRowKeys([2]);
        }
      });

      grid.find("0");
      grid.replaceAll("1");
      await nextTick();

      expect(seenNames).toEqual(["A1"]);
      expect(tableApi.getSelectedRowKeys()).toEqual([2]);
    }
  });

  it("migrates validation errors and detail-row expandedRowKeys across rekey and key swap (Review-07)", async () => {
    interface RowItem {
      id: number;
      name: string;
    }

    // 1. 校验错误随主键迁移（1 -> 4）
    {
      const [Table, tableApi] = useTable<RowItem>({
        rowKey: "id",
        height: 240,
        columns: [
          { field: "id", title: "ID", width: 80 },
          { field: "name", title: "Name", width: 120 },
        ],
        data: [{ id: 1, name: "" }],
        rowSchema: (row) => (row.name === "" ? { name: "required" } : null),
        rangeSelection: true,
        clipboard: true,
        undoRedo: true,
      });
      const { host } = mountVue(() => createApp({ render: () => h(Table) }));
      await nextTick();
      const grid = tableApi.getGrid()!;
      const rootEl = host.querySelector<HTMLElement>(".ut-root")!;

      await grid.validate();
      expect(Array.from(grid.getValidationErrors().keys())).toEqual([1]);

      grid.setSelectedRange({ startRow: 0, endRow: 0, startColId: "id", endColId: "id" });
      rootEl.focus();
      const pasteEvent = new Event("paste", { bubbles: true, cancelable: true }) as ClipboardEvent;
      Object.defineProperty(pasteEvent, "clipboardData", {
        value: { getData: (type: string) => (type === "text/plain" ? "4" : "") },
      });
      document.dispatchEvent(pasteEvent);
      await nextTick();

      expect(Array.from(grid.getValidationErrors().keys())).toEqual([4]);
      expect(grid.undo()).toBe(true);
      await nextTick();
      expect(Array.from(grid.getValidationErrors().keys())).toEqual([1]);
    }

    // 2. 详情行展开态在主键对调（1 <-> 2）后跟随原业务行 A
    {
      const [Table, tableApi] = useTable<RowItem>({
        rowKey: "id",
        height: 240,
        columns: [
          { type: "expand", title: "", width: 40 },
          { field: "id", title: "ID", width: 80 },
          { field: "name", title: "Name", width: 120 },
        ],
        data: [
          { id: 1, name: "A" },
          { id: 2, name: "B" },
        ],
        expandable: { height: 40 },
        rangeSelection: true,
        clipboard: true,
        undoRedo: true,
      });
      const { host } = mountVue(() => createApp({ render: () => h(Table) }));
      await nextTick();
      const grid = tableApi.getGrid()!;
      const rootEl = host.querySelector<HTMLElement>(".ut-root")!;

      grid.toggleRowExpand(1, true);
      expect(grid.getExpandedRowKeys()).toEqual([1]);

      grid.setSelectedRange({ startRow: 0, endRow: 0, startColId: "id", endColId: "id" });
      rootEl.focus();
      const pasteEvent = new Event("paste", { bubbles: true, cancelable: true }) as ClipboardEvent;
      Object.defineProperty(pasteEvent, "clipboardData", {
        value: { getData: (type: string) => (type === "text/plain" ? "2\n1" : "") },
      });
      document.dispatchEvent(pasteEvent);
      await nextTick();

      expect(grid.getExpandedRowKeys()).toEqual([2]);
      expect(grid.undo()).toBe(true);
      await nextTick();
      expect(grid.getExpandedRowKeys()).toEqual([1]);
    }
  });

  it("returns fresh Vue selectedRows and radioRow inside history-change callbacks (Review-08)", async () => {
    interface RowItem {
      id: number;
      name: string;
    }
    const [Table, tableApi] = useTable<RowItem>({
      rowKey: "id",
      height: 220,
      columns: [
        { type: "checkbox", title: "", width: 40 },
        { type: "radio", title: "", width: 40 },
        { field: "id", title: "ID", width: 80 },
        { field: "name", title: "Name", width: 120 },
      ],
      data: [{ id: 1, name: "A" }],
      search: true,
      undoRedo: true,
    });
    mountVue(() => createApp({ render: () => h(Table) }));
    await nextTick();
    const grid = tableApi.getGrid()!;

    tableApi.setSelectedRowKeys([1]);
    grid.setRadioRowKey(1);
    await nextTick();
    // 预热缓存
    expect(tableApi.getSelectedRows()[0]!.name).toBe("A");
    expect(tableApi.getRadioRow()?.name).toBe("A");

    let selectedNameInHistoryChange = "";
    let radioNameInHistoryChange = "";
    let keyWatchCount = 0;
    watch(
      () => tableApi.selectedKeys.value,
      () => {
        keyWatchCount++;
      },
      { flush: "sync" },
    );

    grid.on("history-change", () => {
      selectedNameInHistoryChange = tableApi.getSelectedRows()[0]?.name ?? "";
      radioNameInHistoryChange = tableApi.getRadioRow()?.name ?? "";
    });

    grid.find("A");
    grid.replaceActive("edited");
    await nextTick();

    expect(selectedNameInHistoryChange).toBe("edited");
    expect(radioNameInHistoryChange).toBe("edited");
    expect(keyWatchCount).toBe(0);
  });

  it("avoids quadratic indexOf scanning when batch-editing tree root rows (Review-09)", async () => {
    interface TreeRow {
      id: number;
      name: string;
      children?: TreeRow[];
    }
    const count = 200;
    const data: TreeRow[] = Array.from({ length: count }, (_, i) => ({
      id: i + 1,
      name: `R-${i + 1}`,
    }));
    const [Table, tableApi] = useTable<TreeRow>({
      rowKey: "id",
      height: 260,
      columns: [
        { field: "id", title: "ID", width: 80 },
        { field: "name", title: "Name", width: 140 },
      ],
      data,
      tree: { childrenField: "children", defaultExpandAll: true },
      rangeSelection: true,
      clipboard: true,
      undoRedo: true,
    });
    const { host } = mountVue(() => createApp({ render: () => h(Table) }));
    await nextTick();
    const grid = tableApi.getGrid()!;
    const rootEl = host.querySelector<HTMLElement>(".ut-root")!;

    let scanned = 0;
    const origIndexOf = Array.prototype.indexOf;
    Array.prototype.indexOf = function <T>(this: T[], searchElement: T, fromIndex?: number): number {
      const idx = origIndexOf.call(this, searchElement, fromIndex);
      if (this.length === count && idx >= 0) {
        scanned += idx + 1;
      }
      return idx;
    };
    try {
      grid.setSelectedRange({ startRow: 0, endRow: 0, startColId: "name", endColId: "name" });
      rootEl.focus();
      const pasteEvent = new Event("paste", { bubbles: true, cancelable: true }) as ClipboardEvent;
      const lines = Array.from({ length: count }, (_, i) => `Edited-${i + 1}`).join("\n");
      Object.defineProperty(pasteEvent, "clipboardData", {
        value: { getData: (type: string) => (type === "text/plain" ? lines : "") },
      });
      document.dispatchEvent(pasteEvent);
      await nextTick();
    } finally {
      Array.prototype.indexOf = origIndexOf;
    }

    expect(scanned).toBe(0);
    expect(grid.getData()[0]!.name).toBe("Edited-1");
    expect(grid.getData()[count - 1]!.name).toBe(`Edited-${count}`);
  });

  it("returns accurate replaceAll count even when row-change callback clears history (Review-10)", async () => {
    interface RowItem {
      id: number;
      name: string;
    }
    const [Table, tableApi] = useTable<RowItem>({
      rowKey: "id",
      height: 220,
      columns: [
        { field: "id", title: "ID", width: 80 },
        { field: "name", title: "Name", width: 120 },
      ],
      data: [
        { id: 1, name: "A0" },
        { id: 2, name: "B0" },
      ],
      search: true,
      undoRedo: true,
    });
    mountVue(() => createApp({ render: () => h(Table) }));
    await nextTick();
    const grid = tableApi.getGrid()!;

    let cleared = false;
    grid.on("row-change", () => {
      if (!cleared) {
        cleared = true;
        grid.clearHistory();
      }
    });

    grid.find("0");
    expect(grid.replaceAll("1")).toBe(2);
    await nextTick();
    expect(grid.getData()).toEqual([
      { id: 1, name: "A1" },
      { id: 2, name: "B1" },
    ]);
    expect(grid.undo()).toBe(false);
  });

  it("returns defensive shallow copies from Vue getSelectedRows and getSelectedRowKeys (Review-11)", async () => {
    interface RowItem {
      id: number;
      name: string;
    }
    const [Table, tableApi] = useTable<RowItem>({
      rowKey: "id",
      height: 220,
      columns: [
        { type: "checkbox", title: "", width: 40 },
        { field: "id", title: "ID", width: 80 },
        { field: "name", title: "Name", width: 120 },
      ],
      data: [
        { id: 1, name: "A" },
        { id: 2, name: "B" },
      ],
    });
    mountVue(() => createApp({ render: () => h(Table) }));
    await nextTick();
    const grid = tableApi.getGrid()!;

    tableApi.setSelectedRowKeys([1, 2]);
    await nextTick();

    const rows = tableApi.getSelectedRows();
    rows.pop();
    rows.sort((a, b) => b.id - a.id);
    const keys = tableApi.getSelectedRowKeys();
    keys.splice(0, 1);

    expect(tableApi.getSelectedRows().map((r) => r.id)).toEqual([1, 2]);
    expect(tableApi.getSelectedRowKeys()).toEqual([1, 2]);
    expect(grid.getSelectedRowKeys()).toEqual([1, 2]);
  });

  it("clears child dirty flag and obsolete history when parent children replacement restores original value (Review-12)", async () => {
    interface TreeRow {
      id: number;
      name: string;
      children?: TreeRow[];
    }
    const [Table, tableApi] = useTable<TreeRow>({
      rowKey: "id",
      height: 240,
      columns: [
        { field: "id", title: "ID", width: 80 },
        { field: "name", title: "Name", width: 120 },
      ],
      data: [{ id: 1, name: "A", children: [{ id: 2, name: "B" }] }],
      tree: { childrenField: "children", defaultExpandAll: true },
      rangeSelection: true,
      clipboard: true,
      undoRedo: true,
    });
    const { host } = mountVue(() => createApp({ render: () => h(Table) }));
    await nextTick();
    const grid = tableApi.getGrid()!;
    const rootEl = host.querySelector<HTMLElement>(".ut-root")!;

    grid.setSelectedRange({ startRow: 1, endRow: 1, startColId: "name", endColId: "name" });
    rootEl.focus();
    const pasteEvent = new Event("paste", { bubbles: true, cancelable: true }) as ClipboardEvent;
    Object.defineProperty(pasteEvent, "clipboardData", {
      value: { getData: (type: string) => (type === "text/plain" ? "B-1" : "") },
    });
    document.dispatchEvent(pasteEvent);
    await nextTick();
    expect(grid.getHistoryState().dirtyCount).toBe(1);

    grid.updateRow(1, { children: [{ id: 2, name: "B" }] });
    await nextTick();

    expect(grid.getData()[0]!.children![0]!.name).toBe("B");
    expect(grid.getRecordset().updateRecords.map((r) => r.id)).toEqual([1]);
    expect(grid.getHistoryState().dirtyCount).toBe(0);
    expect(grid.undo()).toBe(false);
  });

  it("uses full source rows for filtered tree children paste validation and undo (Recheck-01)", async () => {
    interface TreeRow {
      id: number;
      name: string;
      children?: TreeRow[];
    }
    const dispatchPaste = (rootEl: HTMLElement, text: string) => {
      rootEl.focus();
      const event = new Event("paste", { bubbles: true, cancelable: true }) as ClipboardEvent;
      Object.defineProperty(event, "clipboardData", {
        value: { getData: (type: string) => (type === "text/plain" ? text : "") },
      });
      document.dispatchEvent(event);
    };

    // 复现 A：筛选后隐藏子行 4 仍应被预检识别，冲突批次整批拒绝
    {
      const [Table, tableApi] = useTable<TreeRow>({
        rowKey: "id",
        height: 260,
        columns: [
          { field: "name", title: "Name", width: 120, filter: true },
          { field: "children", title: "Children", width: 160 },
        ],
        data: [
          { id: 1, name: "keepA" },
          {
            id: 2,
            name: "B",
            children: [
              { id: 3, name: "keepC" },
              { id: 4, name: "hide" },
            ],
          },
        ],
        tree: { childrenField: "children", defaultExpandAll: true },
        rangeSelection: true,
        clipboard: {
          enabled: true,
          allowPaste: true,
          parseCellValue: ({ colId, text }) => (colId === "children" ? JSON.parse(text) : text),
        },
        undoRedo: true,
      });
      const { host } = mountVue(() => createApp({ render: () => h(Table) }));
      await nextTick();
      const grid = tableApi.getGrid()!;
      const rootEl = host.querySelector<HTMLElement>(".ut-root")!;

      grid.setFilter("name", { type: "text", text: "keep" });
      await nextTick();

      let rowChangeCount = 0;
      grid.on("row-change", () => {
        rowChangeCount++;
      });

      grid.setSelectedRange({ startRow: 0, endRow: 0, startColId: "name", endColId: "name" });
      dispatchPaste(rootEl, 'keepA1\t[{"id":4,"name":"D"}]\nkeepB1');
      await nextTick();

      expect(rowChangeCount).toBe(0);
      expect(grid.getHistoryState().dirtyCount).toBe(0);
      expect(grid.getRecordset().updateRecords).toHaveLength(0);
      grid.clearFilters();
      await nextTick();
      expect(grid.getData()[0]!.name).toBe("keepA");
      expect(grid.getData()[0]!.children).toBeUndefined();
      expect(grid.getData()[1]!.children!.map((c) => c.id)).toEqual([3, 4]);
    }

    // 复现 B：筛选状态下粘贴替换父行 children，撤销恢复两条原始子行 [3, 4]，重做再应用 [3]
    {
      const [Table, tableApi] = useTable<TreeRow>({
        rowKey: "id",
        height: 260,
        columns: [
          { field: "name", title: "Name", width: 120, filter: true },
          { field: "children", title: "Children", width: 160 },
        ],
        data: [
          {
            id: 2,
            name: "B",
            children: [
              { id: 3, name: "keepC" },
              { id: 4, name: "hide" },
            ],
          },
        ],
        tree: { childrenField: "children", defaultExpandAll: true },
        rangeSelection: true,
        clipboard: {
          enabled: true,
          allowPaste: true,
          parseCellValue: ({ colId, text }) => (colId === "children" ? JSON.parse(text) : text),
        },
        undoRedo: true,
      });
      const { host } = mountVue(() => createApp({ render: () => h(Table) }));
      await nextTick();
      const grid = tableApi.getGrid()!;
      const rootEl = host.querySelector<HTMLElement>(".ut-root")!;

      grid.setFilter("name", { type: "text", text: "keep" });
      await nextTick();
      grid.setSelectedRange({ startRow: 0, endRow: 0, startColId: "children", endColId: "children" });
      dispatchPaste(rootEl, '[{"id":3,"name":"keepC2"}]');
      await nextTick();

      expect(grid.undo()).toBe(true);
      grid.clearFilters();
      await nextTick();
      expect(grid.getData()[0]!.children!.map((c) => c.id)).toEqual([3, 4]);
      expect(grid.getHistoryState().dirtyCount).toBe(0);

      expect(grid.redo()).toBe(true);
      await nextTick();
      expect(grid.getData()[0]!.children!.map((c) => c.id)).toEqual([3]);
      expect(grid.getData()[0]!.children![0]!.name).toBe("keepC2");
    }
  });

  it("refreshes tree location index immediately after swapping subtrees without parent rekey (Recheck-02)", async () => {
    interface TreeRow {
      id: number;
      name: string;
      children?: TreeRow[];
    }
    const [Table, tableApi] = useTable<TreeRow>({
      rowKey: "id",
      height: 260,
      columns: [
        { field: "children", title: "Children", width: 200 },
        { field: "name", title: "Name", width: 120 },
      ],
      data: [
        { id: 1, name: "P1", children: [{ id: 3, name: "C" }] },
        { id: 2, name: "P2", children: [{ id: 4, name: "D" }] },
      ],
      tree: { childrenField: "children", defaultExpandAll: false },
      rangeSelection: true,
      clipboard: {
        enabled: true,
        allowPaste: true,
        parseCellValue: ({ colId, text }) => (colId === "children" ? JSON.parse(text) : text),
      },
      undoRedo: true,
    });
    const { host } = mountVue(() => createApp({ render: () => h(Table) }));
    await nextTick();
    const grid = tableApi.getGrid()!;
    const rootEl = host.querySelector<HTMLElement>(".ut-root")!;

    grid.setSelectedRange({ startRow: 0, endRow: 0, startColId: "children", endColId: "children" });
    rootEl.focus();
    const pasteEvent = new Event("paste", { bubbles: true, cancelable: true }) as ClipboardEvent;
    Object.defineProperty(pasteEvent, "clipboardData", {
      value: {
        getData: (type: string) =>
          type === "text/plain" ? '[{"id":4,"name":"D"}]\n[{"id":3,"name":"C"}]' : "",
      },
    });
    document.dispatchEvent(pasteEvent);
    await nextTick();

    grid.updateRow(3, { name: "newC" });
    grid.updateRow(4, { name: "newD" });
    grid.expandAllTreeNodes();
    await nextTick();

    expect(grid.getData()[0]!.children).toEqual([{ id: 4, name: "newD" }]);
    expect(grid.getData()[1]!.children).toEqual([{ id: 3, name: "newC" }]);

    expect(grid.undo()).toBe(true);
    await nextTick();
    expect(grid.getData()[0]!.children!.map((c) => c.id)).toEqual([3]);
    expect(grid.getData()[1]!.children!.map((c) => c.id)).toEqual([4]);

    expect(grid.redo()).toBe(true);
    await nextTick();
    expect(grid.getData()[0]!.children!.map((c) => c.id)).toEqual([4]);
    expect(grid.getData()[1]!.children!.map((c) => c.id)).toEqual([3]);
  });

  it("preserves child replacement values and supports undo/redo for same-batch parent+child paste (Recheck-03)", async () => {
    interface TreeRow {
      id: number;
      name: string;
      children?: TreeRow[];
    }
    const dispatchPaste = (rootEl: HTMLElement, text: string) => {
      rootEl.focus();
      const event = new Event("paste", { bubbles: true, cancelable: true }) as ClipboardEvent;
      Object.defineProperty(event, "clipboardData", {
        value: { getData: (type: string) => (type === "text/plain" ? text : "") },
      });
      document.dispatchEvent(event);
    };

    for (const nextParentId of [10, 1]) {
      const [Table, tableApi] = useTable<TreeRow>({
        rowKey: "id",
        height: 260,
        columns: [
          { field: "id", title: "ID", width: 80 },
          { field: "children", title: "Children", width: 200 },
        ],
        data: [
          { id: 1, name: "A", children: [{ id: 2, name: "B" }] },
          { id: 3, name: "C" },
        ],
        tree: { childrenField: "children", defaultExpandAll: true },
        rangeSelection: true,
        clipboard: {
          enabled: true,
          allowPaste: true,
          parseCellValue: ({ text }) => JSON.parse(text),
        },
        undoRedo: true,
      });
      const { host } = mountVue(() => createApp({ render: () => h(Table) }));
      await nextTick();
      const grid = tableApi.getGrid()!;
      const rootEl = host.querySelector<HTMLElement>(".ut-root")!;

      grid.setSelectedRange({ startRow: 0, endRow: 0, startColId: "id", endColId: "id" });
      dispatchPaste(rootEl, `${nextParentId}\t[{"id":2,"name":"replacement"}]\n20`);
      await nextTick();

      expect(grid.getData()[0]!.id).toBe(nextParentId);
      expect(grid.getData()[0]!.children).toEqual([{ id: 20, name: "replacement" }]);

      expect(grid.undo()).toBe(true);
      await nextTick();
      expect(grid.getData()[0]!.id).toBe(1);
      expect(grid.getData()[0]!.children).toEqual([{ id: 2, name: "B" }]);

      expect(grid.redo()).toBe(true);
      await nextTick();
      expect(grid.getData()[0]!.id).toBe(nextParentId);
      expect(grid.getData()[0]!.children).toEqual([{ id: 20, name: "replacement" }]);
    }
  });

  it("refreshes modified ancestor updateRecords when reverting a descendant row (Recheck-04)", async () => {
    interface TreeRow {
      id: number;
      name: string;
      children?: TreeRow[];
    }
    const [Table, tableApi] = useTable<TreeRow>({
      rowKey: "id",
      height: 260,
      columns: [
        { field: "id", title: "ID", width: 80 },
        { field: "name", title: "Name", width: 120 },
      ],
      data: [
        {
          id: 1,
          name: "Root",
          children: [{ id: 2, name: "Mid", children: [{ id: 5, name: "Leaf" }] }],
        },
        { id: 3, name: "Other" },
      ],
      tree: { childrenField: "children", defaultExpandAll: true },
    });
    mountVue(() => createApp({ render: () => h(Table) }));
    await nextTick();
    const grid = tableApi.getGrid()!;

    grid.updateRow(1, { name: "Root-edit" });
    grid.updateRow(5, { name: "Leaf-edit" });
    grid.revertData([5]);
    await nextTick();

    expect(grid.getData()[0]!.name).toBe("Root-edit");
    expect(grid.getData()[0]!.children![0]!.children![0]!.name).toBe("Leaf");
    const rs = grid.getRecordset().updateRecords;
    expect(rs.map((r) => r.id)).toEqual([1]);
    expect(rs[0]!.children![0]!.children![0]!.name).toBe("Leaf");
  });

  it("preserves selection, child diff, and prior undo history when paste moves child across parents (Recheck-05)", async () => {
    interface TreeRow {
      id: number;
      name: string;
      children?: TreeRow[];
    }
    const dispatchPaste = (rootEl: HTMLElement, text: string) => {
      rootEl.focus();
      const event = new Event("paste", { bubbles: true, cancelable: true }) as ClipboardEvent;
      Object.defineProperty(event, "clipboardData", {
        value: { getData: (type: string) => (type === "text/plain" ? text : "") },
      });
      document.dispatchEvent(event);
    };

    for (const order of ["attach-first", "remove-first"] as const) {
      const initialData: TreeRow[] =
        order === "attach-first"
          ? [
              { id: 1, name: "P1" },
              { id: 2, name: "P2", children: [{ id: 3, name: "D" }] },
            ]
          : [
              { id: 1, name: "P1", children: [{ id: 3, name: "D" }] },
              { id: 2, name: "P2" },
            ];

      const [Table, tableApi] = useTable<TreeRow>({
        rowKey: "id",
        height: 260,
        columns: [
          { type: "checkbox", title: "", width: 40 },
          { type: "radio", title: "", width: 40 },
          { field: "children", title: "Children", width: 180 },
          { field: "name", title: "Name", width: 120 },
        ],
        data: initialData,
        tree: { childrenField: "children", defaultExpandAll: true },
        rangeSelection: true,
        clipboard: {
          enabled: true,
          allowPaste: true,
          parseCellValue: ({ colId, text }) => (colId === "children" ? JSON.parse(text) : text),
        },
        undoRedo: true,
      });
      const { host } = mountVue(() => createApp({ render: () => h(Table) }));
      await nextTick();
      const grid = tableApi.getGrid()!;
      const rootEl = host.querySelector<HTMLElement>(".ut-root")!;

      tableApi.setSelectedRowKeys([3]);
      grid.setRadioRowKey(3);
      const childRowIdx = order === "attach-first" ? 2 : 1;
      grid.setSelectedRange({ startRow: childRowIdx, endRow: childRowIdx, startColId: "name", endColId: "name" });
      dispatchPaste(rootEl, "D-edit");
      await nextTick();

      grid.collapseAllTreeNodes();
      await nextTick();
      grid.setSelectedRange({ startRow: 0, endRow: 0, startColId: "children", endColId: "children" });
      dispatchPaste(
        rootEl,
        order === "attach-first"
          ? '[{"id":3,"name":"D-edit"}]\n[]'
          : '[]\n[{"id":3,"name":"D-edit"}]',
      );
      await nextTick();

      expect(tableApi.getSelectedRowKeys()).toEqual([3]);
      expect(grid.getRadioRowKey()).toBe(3);
      expect(grid.getRecordset().updateRecords.map((r) => r.id)).toContain(3);

      // 第一次撤销移回原父行，第二次撤销恢复 D
      expect(grid.undo()).toBe(true);
      await nextTick();
      expect(grid.undo()).toBe(true);
      await nextTick();
      const origParent = order === "attach-first" ? grid.getData()[1]! : grid.getData()[0]!;
      expect(origParent.children).toEqual([{ id: 3, name: "D" }]);
    }
  });

  it("discards stale in-flight validation on consecutive rekey, immediate undo, and async key reuse (Recheck-06)", async () => {
    interface RowItem {
      id: number;
      name: string;
    }

    // 1. 同步校验：await validate() 后连续改键 1 -> 4 -> 5，仅保留键 5
    {
      const [Table, tableApi] = useTable<RowItem>({
        rowKey: "id",
        height: 220,
        columns: [
          { field: "id", title: "ID", width: 80 },
          { field: "name", title: "Name", width: 120 },
        ],
        data: [
          { id: 1, name: "A" },
          { id: 2, name: "B" },
        ],
        rowSchema: (row) => (row.name === "A" ? { name: "bad-A" } : null),
      });
      mountVue(() => createApp({ render: () => h(Table) }));
      await nextTick();
      const grid = tableApi.getGrid()!;

      await grid.validate();
      grid.updateRow(1, { id: 4 });
      grid.updateRow(4, { id: 5 });
      await nextTick();
      expect(Array.from(grid.getValidationErrors().keys())).toEqual([5]);
    }

    // 2. 同步校验：粘贴改键 1 -> 4 后立即 undo()，仅保留键 1
    {
      const [Table, tableApi] = useTable<RowItem>({
        rowKey: "id",
        height: 220,
        columns: [
          { field: "id", title: "ID", width: 80 },
          { field: "name", title: "Name", width: 120 },
        ],
        data: [
          { id: 1, name: "A" },
          { id: 2, name: "B" },
        ],
        rowSchema: (row) => (row.name === "A" ? { name: "bad-A" } : null),
        rangeSelection: true,
        clipboard: true,
        undoRedo: true,
      });
      const { host } = mountVue(() => createApp({ render: () => h(Table) }));
      await nextTick();
      const grid = tableApi.getGrid()!;
      const rootEl = host.querySelector<HTMLElement>(".ut-root")!;

      await grid.validate();
      grid.setSelectedRange({ startRow: 0, endRow: 0, startColId: "id", endColId: "id" });
      rootEl.focus();
      const pasteEvent = new Event("paste", { bubbles: true, cancelable: true }) as ClipboardEvent;
      Object.defineProperty(pasteEvent, "clipboardData", {
        value: { getData: (type: string) => (type === "text/plain" ? "4" : "") },
      });
      document.dispatchEvent(pasteEvent);
      expect(grid.undo()).toBe(true);
      await nextTick();
      expect(Array.from(grid.getValidationErrors().keys())).toEqual([1]);
    }

    // 3. 暂停 A 的异步校验，执行 1 -> 4、2 -> 1 后再 resolve A 的旧校验：B(键 1) 不得继承错误，A(键 4) 复检出错误
    {
      const deferredA: { resolve?: (res: Record<string, string> | null) => void } = {};
      let aCalls = 0;
      const [Table, tableApi] = useTable<RowItem>({
        rowKey: "id",
        height: 220,
        columns: [
          { field: "id", title: "ID", width: 80 },
          { field: "name", title: "Name", width: 120 },
        ],
        data: [
          { id: 1, name: "A" },
          { id: 2, name: "B" },
        ],
        rowSchema: (row) => {
          if (row.name === "A") {
            aCalls++;
            if (aCalls === 1) {
              return new Promise((resolve) => {
                deferredA.resolve = resolve;
              });
            }
            return { name: "bad-A" };
          }
          return null;
        },
      });
      mountVue(() => createApp({ render: () => h(Table) }));
      await nextTick();
      const grid = tableApi.getGrid()!;

      const validatePromise = grid.validate();
      grid.updateRow(1, { id: 4 });
      grid.updateRow(2, { id: 1 });
      deferredA.resolve?.({ name: "stale-A" });
      await validatePromise;
      await nextTick();

      expect(Array.from(grid.getValidationErrors().keys())).toEqual([4]);
      expect(grid.getValidationErrors().get(1)).toBeUndefined();
    }
  });

  it("emits validation-change when migrated error keys change even with identical message (Recheck-07)", async () => {
    interface RowItem {
      id: number;
      name: string;
    }
    const [Table, tableApi] = useTable<RowItem>({
      rowKey: "id",
      height: 220,
      columns: [
        { field: "id", title: "ID", width: 80 },
        { field: "name", title: "Name", width: 120 },
      ],
      data: [
        { id: 1, name: "A" },
        { id: 2, name: "B" },
      ],
      rowSchema: (row) => (row.name === "A" ? { name: "bad-A" } : null),
      rangeSelection: true,
      clipboard: true,
      undoRedo: true,
    });
    const { host } = mountVue(() => createApp({ render: () => h(Table) }));
    await nextTick();
    const grid = tableApi.getGrid()!;
    const rootEl = host.querySelector<HTMLElement>(".ut-root")!;

    const emittedKeyLists: Array<Array<number | string>> = [];
    grid.on("validation-change", ({ errors }) => {
      emittedKeyLists.push(Array.from(errors.keys()));
    });

    await grid.validate();
    expect(emittedKeyLists[emittedKeyLists.length - 1]).toEqual([1]);

    // 改键 1 -> 4，错误文案不变仍应发出含键 4 的通知
    grid.setSelectedRange({ startRow: 0, endRow: 0, startColId: "id", endColId: "id" });
    rootEl.focus();
    const pasteEvent = new Event("paste", { bubbles: true, cancelable: true }) as ClipboardEvent;
    Object.defineProperty(pasteEvent, "clipboardData", {
      value: { getData: (type: string) => (type === "text/plain" ? "4" : "") },
    });
    document.dispatchEvent(pasteEvent);
    await nextTick();
    expect(emittedKeyLists[emittedKeyLists.length - 1]).toEqual([4]);

    // 撤销后应发出含键 1 的通知
    expect(grid.undo()).toBe(true);
    await nextTick();
    expect(emittedKeyLists[emittedKeyLists.length - 1]).toEqual([1]);

    // 无错误行（2 -> 6）改键不应多发 validation-change
    const countBeforeValidRekey = emittedKeyLists.length;
    grid.updateRow(2, { id: 6 });
    await nextTick();
    expect(emittedKeyLists.length).toBe(countBeforeValidRekey);
  });

  it("avoids quadratic displayRows.indexOf scanning on paginated tree batch edits (Recheck-08)", async () => {
    interface TreeRow {
      id: number;
      name: string;
      children?: TreeRow[];
    }
    const count = 200;
    const data: TreeRow[] = Array.from({ length: count }, (_, i) => ({
      id: i + 1,
      name: `R-${i + 1}`,
    }));
    const [Table, tableApi] = useTable<TreeRow>({
      rowKey: "id",
      height: 260,
      columns: [
        { field: "id", title: "ID", width: 80 },
        { field: "name", title: "Name", width: 140 },
      ],
      data,
      tree: { childrenField: "children", defaultExpandAll: true },
      pagination: { mode: "client", pageSize: count },
      rangeSelection: true,
      clipboard: true,
      undoRedo: true,
    });
    const { host } = mountVue(() => createApp({ render: () => h(Table) }));
    await nextTick();
    const grid = tableApi.getGrid()!;
    const rootEl = host.querySelector<HTMLElement>(".ut-root")!;

    let scanned = 0;
    const origIndexOf = Array.prototype.indexOf;
    Array.prototype.indexOf = function <T>(this: T[], searchElement: T, fromIndex?: number): number {
      const idx = origIndexOf.call(this, searchElement, fromIndex);
      if (this.length === count && idx >= 0) {
        scanned += idx + 1;
      }
      return idx;
    };
    try {
      grid.setSelectedRange({ startRow: 0, endRow: 0, startColId: "name", endColId: "name" });
      rootEl.focus();
      const pasteEvent = new Event("paste", { bubbles: true, cancelable: true }) as ClipboardEvent;
      const lines = Array.from({ length: count }, (_, i) => `Paged-${i + 1}`).join("\n");
      Object.defineProperty(pasteEvent, "clipboardData", {
        value: { getData: (type: string) => (type === "text/plain" ? lines : "") },
      });
      document.dispatchEvent(pasteEvent);
      await nextTick();
    } finally {
      Array.prototype.indexOf = origIndexOf;
    }

    expect(scanned).toBe(0);
    expect(grid.getData()[0]!.name).toBe("Paged-1");
    expect(grid.getData()[count - 1]!.name).toBe(`Paged-${count}`);
  });

  it("freezes selectedKeys/selectedRows mirrors and keeps getter copies mutable (C1)", async () => {
    const [Table, tableApi] = useTable<EmployeeRow>({
      rowKey: "id",
      showCheckbox: true,
      columns: [{ field: "name", title: "姓名", width: 120 }],
      data: [
        { id: 1, name: "甲", role: "A" },
        { id: 2, name: "乙", role: "B" },
      ],
    });
    mountVue(() => createApp({ render: () => h(Table) }));
    await nextTick();

    tableApi.setSelectedRowKeys([1, 2]);
    expect(Object.isFrozen(tableApi.selectedKeys.value)).toBe(true);
    expect(Object.isFrozen(tableApi.selectedRows.value)).toBe(true);
    expect(() => {
      (tableApi.selectedKeys.value as Array<string | number>).pop();
    }).toThrow(TypeError);
    expect(() => {
      (tableApi.selectedRows.value as EmployeeRow[]).pop();
    }).toThrow(TypeError);
    expect(tableApi.selectedKeys.value).toEqual([1, 2]);
    expect(tableApi.getSelectedRowKeys()).toEqual([1, 2]);
    expect(tableApi.getSelectedRows().map((r) => r.id)).toEqual([1, 2]);

    const keysCopy = tableApi.getSelectedRowKeys();
    const rowsCopy = tableApi.getSelectedRows();
    keysCopy.pop();
    rowsCopy.pop();
    expect(tableApi.selectedKeys.value).toEqual([1, 2]);
    expect(tableApi.selectedRows.value).toHaveLength(2);
  });

  it("invalidates in-flight reload() and resets loading when manual setData() runs (C5)", async () => {
    const deferred: { done: ((rows: EmployeeRow[]) => void) | null } = { done: null };
    const [Table, tableApi] = useTable<EmployeeRow>({
      rowKey: "id",
      showCheckbox: true,
      immediate: false,
      columns: [{ field: "name", title: "姓名", width: 120 }],
      data: [{ id: 1, name: "初始", role: "A" }],
      api: () =>
        new Promise<EmployeeRow[]>((done) => {
          deferred.done = done;
        }),
    });
    mountVue(() => createApp({ render: () => h(Table) }));
    await nextTick();

    const pendingReload = tableApi.reload();
    expect(tableApi.loading.value).toBe(true);
    expect(tableApi.getGrid()?.isLoading()).toBe(true);

    tableApi.setData([
      { id: 10, name: "手动数据", role: "M" },
      { id: 11, name: "手动数据2", role: "M" },
    ]);
    tableApi.setSelectedRowKeys([10]);
    expect(tableApi.loading.value).toBe(false);
    expect(tableApi.getGrid()?.isLoading()).toBe(false);

    deferred.done?.([{ id: 99, name: "过期响应", role: "OLD" }]);
    const reloadResult = await pendingReload;
    expect(reloadResult.map((r) => r.id)).toEqual([10, 11]);
    expect(tableApi.getData().map((r) => r.id)).toEqual([10, 11]);
    expect(tableApi.getSelectedRowKeys()).toEqual([10]);
    expect(tableApi.loaded.value).toBe(false);
  });

  it("applies last-write-wins for loading prop and setProps({ loading }) (C6)", async () => {
    const loadingProp = ref<boolean | undefined>(true);
    const [Table, tableApi] = useTable<EmployeeRow>({
      rowKey: "id",
      columns: [{ field: "name", title: "姓名", width: 120 }],
      data: [{ id: 1, name: "甲", role: "A" }],
    });
    mountVue(() => createApp({ render: () => h(Table, { loading: loadingProp.value }) }));
    await nextTick();

    expect(tableApi.getGrid()?.isLoading()).toBe(true);
    tableApi.setProps({ loading: false });
    expect(tableApi.getGrid()?.isLoading()).toBe(false);

    // 模板 prop 再次变化覆盖 setProps
    loadingProp.value = true;
    await nextTick();
    // 同值不触发，切到 false 再切回 true 触发覆盖
    loadingProp.value = false;
    await nextTick();
    tableApi.setProps({ loading: true });
    expect(tableApi.getGrid()?.isLoading()).toBe(true);
    loadingProp.value = true;
    await nextTick();
    expect(tableApi.getGrid()?.isLoading()).toBe(true);

    loadingProp.value = undefined;
    await nextTick();
    tableApi.setProps({ loading: false });
    expect(tableApi.getGrid()?.isLoading()).toBe(false);
    tableApi.setProps({ loading: true });
    expect(tableApi.getGrid()?.isLoading()).toBe(true);
  });

  it("applies last-write-wins across reload with initial :data, shortcut columns, searchInfo, and theme wrapper", async () => {
    const captured: UTableFetchParams[] = [];
    const showCheckboxProp = ref(false);
    const searchInfoProp = ref<Record<string, unknown>>({ tab: "initial" });
    const themeProp = ref<"light" | "dark">("light");
    const [Table, tableApi] = useTable<EmployeeRow>({
      rowKey: "id",
      height: 220,
      columns: [{ field: "name", title: "姓名", width: 120 }],
      immediate: false,
      api: async (params) => {
        captured.push({ ...params });
        return [{ id: 9, name: "来自接口", role: "API" }];
      },
    });
    const tplInitialRows: EmployeeRow[] = [{ id: 1, name: "模板初始行", role: "TPL" }];
    const { host } = mountVue(() =>
      createApp({
        render: () =>
          h(Table, {
            data: tplInitialRows,
            showCheckbox: showCheckboxProp.value,
            showAction: false,
            searchInfo: searchInfoProp.value,
            theme: themeProp.value,
          }),
      }),
    );
    await nextTick();
    expect(tableApi.getData().map((r) => r.name)).toEqual(["模板初始行"]);

    // 1. reload() 在传了初始 :data 的情况下仍能写入新数据
    await tableApi.reload();
    await nextTick();
    expect(tableApi.getData().map((r) => r.name)).toEqual(["来自接口"]);
    expect(captured[0]?.tab).toBe("initial");

    // 2. setProps({ searchInfo }) 覆盖初始 searchInfo prop；模板 searchInfo 变更后再次生效
    tableApi.setProps({ searchInfo: { tab: "fromApi" } });
    await tableApi.reload();
    expect(captured[1]?.tab).toBe("fromApi");
    searchInfoProp.value = { tab: "fromProp" };
    await nextTick();
    await tableApi.reload();
    expect(captured[2]?.tab).toBe("fromProp");

    // 3. setProps({ showCheckbox, showAction }) 覆盖初始 false prop，模板变更后再次生效
    const flushFrame = (): Promise<void> => new Promise((r) => setTimeout(r, 32));
    tableApi.setProps({ showCheckbox: true, showAction: true });
    await nextTick();
    await flushFrame();
    expect(tableApi.getGrid()?.getColumnState().map((c) => c.id)).toEqual([
      "checkbox",
      "name",
      "action",
    ]);
    showCheckboxProp.value = true;
    await nextTick();
    showCheckboxProp.value = false;
    await nextTick();
    await flushFrame();
    expect(tableApi.getGrid()?.getColumnState().map((c) => c.id)).toEqual(["name", "action"]);

    // 4. 外层 wrapper data-theme 与 setProps({ theme }) / 模板 :theme 同步
    const wrapper = host.querySelector<HTMLElement>(".ut-vue-wrapper")!;
    expect(wrapper.dataset.theme).toBe("light");
    tableApi.setProps({ theme: "dark" });
    await nextTick();
    expect(wrapper.dataset.theme).toBe("dark");
    themeProp.value = "dark";
    await nextTick();
    themeProp.value = "light";
    await nextTick();
    expect(wrapper.dataset.theme).toBe("light");
  });

  it("supports functional updaters for setColumns and setData before/after mount without aliasing", async () => {
    interface UpdaterRow {
      id: number;
      name: string;
    }

    const baseColsRef = ref<VueColumnDef<UpdaterRow>[]>([
      { field: "id", title: "ID", width: 80 },
      { field: "name", title: "Name", width: 120 },
    ]);
    const [Table, tableApi] = useTable<UpdaterRow>({
      rowKey: "id",
      height: 240,
      columns: baseColsRef,
      data: [{ id: 1, name: "Init" }],
    });

    // 挂载前函数式更新列定义（原地 push 到 prev 不应污染原 Ref）
    tableApi.setColumns((prev) => {
      prev.push({ field: "extra", title: "Extra", width: 100 });
      return prev;
    });
    expect(baseColsRef.value.map((c) => c.field)).toEqual(["id", "name"]);

    const { host } = mountVue(() => createApp({ render: () => h(Table) }));
    await nextTick();
    expect(tableApi.getGrid()?.getColumnState().map((c) => c.id)).toEqual(["id", "name", "extra"]);

    // 挂载后先绑定 Ref，更新 Ref 后再通过函数式 updater 基于最新列追加/修改
    const dynamicCols = ref<VueColumnDef<UpdaterRow>[]>([
      { field: "id", title: "ID", width: 80 },
      { field: "name", title: "Name-v1", width: 120 },
    ]);
    tableApi.setColumns(dynamicCols);
    await nextTick();
    dynamicCols.value = [{ field: "name", title: "Name-v2", width: 140 }];
    await nextTick();

    // 同一 tick 链式调用两次 setColumns((prev) => ...)
    tableApi.setColumns((prev) => prev.map((c) => ({ ...c, title: `${c.title}-A` })));
    tableApi.setColumns((prev) => [...prev, { field: "id", title: "ID-Added", width: 90 }]);
    await nextTick();
    await new Promise((r) => setTimeout(r, 32));
    expect(tableApi.getGrid()?.getColumnState().map((c) => c.id)).toEqual(["name", "id"]);
    expect(
      host
        .querySelector<HTMLElement>('.ut-header-cell[data-col-id="name"] .ut-header-title')
        ?.textContent?.trim(),
    ).toBe("Name-v2-A");
    expect(dynamicCols.value.map((c) => c.field)).toEqual(["name"]);

    // setData((prev) => ...) 读取当前已编辑行并支持同 tick 链式追加
    tableApi.updateRow(1, { name: "Edited" });
    tableApi.setData((prev) => prev.map((r) => ({ ...r, name: `${r.name}!` })));
    tableApi.setData((prev) => [...prev, { id: 2, name: "Second" }]);
    await nextTick();
    expect(tableApi.getData()).toEqual([
      { id: 1, name: "Edited!" },
      { id: 2, name: "Second" },
    ]);

    // 函数式 setData 同样作废在途 reload 并复位 loading
    const deferred: { done: ((rows: UpdaterRow[]) => void) | null } = { done: null };
    const [AsyncTable, asyncApi] = useTable<UpdaterRow>({
      rowKey: "id",
      height: 200,
      columns: [{ field: "name", title: "Name", width: 120 }],
      data: [{ id: 1, name: "Base" }],
      immediate: false,
      api: () =>
        new Promise<UpdaterRow[]>((r) => {
          deferred.done = r;
        }),
    });
    mountVue(() => createApp({ render: () => h(AsyncTable) }));
    await nextTick();

    const pendingReload = asyncApi.reload();
    expect(asyncApi.loading.value).toBe(true);
    asyncApi.setData((prev) => [...prev, { id: 2, name: "Manual" }]);
    expect(asyncApi.loading.value).toBe(false);
    deferred.done?.([{ id: 99, name: "Stale" }]);
    const result = await pendingReload;
    expect(result).toEqual([
      { id: 1, name: "Base" },
      { id: 2, name: "Manual" },
    ]);
  });

  it("emits Vue @destroy on unmount and guards detachHost against duplicate mount clobber", async () => {
    let destroyCount = 0;
    const [Table, tableApi] = useTable<EmployeeRow>({
      rowKey: "id",
      columns: [{ field: "name", title: "姓名", width: 120 }],
      data: [{ id: 1, name: "甲", role: "A" }],
    });
    const first = mountVue(() =>
      createApp({
        render: () =>
          h(Table, {
            onDestroy: () => {
              destroyCount += 1;
            },
          }),
      }),
    );
    await nextTick();
    const firstGrid = tableApi.getGrid();
    expect(firstGrid).not.toBeNull();

    const second = mountVue(() => createApp({ render: () => h(Table) }));
    await nextTick();
    const secondGrid = tableApi.getGrid();
    expect(secondGrid).not.toBe(firstGrid);

    first.app.unmount();
    expect(destroyCount).toBe(1);
    expect(tableApi.getGrid()).toBe(secondGrid);

    second.app.unmount();
    expect(tableApi.getGrid()).toBeNull();
  });
});

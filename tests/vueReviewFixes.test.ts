// @vitest-environment happy-dom
import { afterEach, describe, expect, it, vi } from "vitest";
import { createApp, h, nextTick, ref, shallowRef, type App } from "vue";
import type { GridBorderMode, GridDensity } from "../src/core";
import { createGrid } from "../src/dom";
import {
  UTable,
  useTable,
  type UTableExposed,
  type UTableFetchEndPayload,
  type UTableFetchParams,
  type VueColumnDef,
  type VuePaginationSlotProps,
} from "../src/vue";

interface DemoRow {
  id: number;
  code: string;
  name: string;
}

const mountedApps: Array<{ app: App<Element>; host: HTMLElement }> = [];
const mountedGrids: Array<{ destroy: () => void; host: HTMLElement }> = [];

const flushMicrotasks = async (): Promise<void> => {
  await Promise.resolve();
  await nextTick();
  await Promise.resolve();
  await nextTick();
};

const flushFrame = (): Promise<void> => new Promise((r) => setTimeout(r, 32));

function createHost(width = 800, height = 320): HTMLElement {
  const host = document.createElement("div");
  Object.defineProperty(host, "clientWidth", { configurable: true, value: width });
  Object.defineProperty(host, "clientHeight", { configurable: true, value: height });
  document.body.appendChild(host);
  return host;
}

function mountVue(appFactory: () => App<Element>, width = 800, height = 320) {
  const host = createHost(width, height);
  const app = appFactory();
  app.mount(host);
  mountedApps.push({ app, host });
  return { app, host };
}

afterEach(() => {
  while (mountedApps.length > 0) {
    const { app, host } = mountedApps.pop()!;
    app.unmount();
    host.remove();
  }
  while (mountedGrids.length > 0) {
    const { destroy, host } = mountedGrids.pop()!;
    destroy();
    host.remove();
  }
});

describe("UTable 审查问题回归测试", () => {
  it("P1-2: remoteFilter 下 { silent: true } 筛选 API 不触发 filter-change / 自动 reload / 页码重置，默认行为保持不变", async () => {
    const calls: UTableFetchParams[] = [];
    const filterEvents: number[] = [];

    const [Table, tableApi] = useTable<DemoRow>({
      rowKey: "id",
      height: 260,
      remoteFilter: true,
      pagination: { mode: "server", currentPage: 1, pageSize: 10 },
      columns: [
        { field: "code", title: "编码", filter: true },
        { field: "name", title: "名称" },
      ],
      api: async (params) => {
        calls.push({ ...params });
        return {
          records: [{ id: 1, code: "A-1", name: "Alpha" }],
          total: 50,
        };
      },
    });

    mountVue(() =>
      createApp({
        render: () =>
          h(Table, {
            onFilterChange: () => {
              filterEvents.push(1);
            },
          }),
      }),
    );

    await flushMicrotasks();
    expect(calls).toHaveLength(1);

    // 切到第 2 页后使用 silent 方式设置/批量替换/清除筛选，均不触发事件、不重置页码、不自动发请求
    tableApi.setPagination({ currentPage: 2 });
    tableApi.setFilter("code", { type: "text", text: "A" }, { silent: true });
    expect(tableApi.getFilters().code).toEqual({ type: "text", text: "A" });
    expect(tableApi.getPagination().currentPage).toBe(2);
    expect(filterEvents).toHaveLength(0);
    expect(calls).toHaveLength(1);

    tableApi.setFilters({ code: { type: "text", text: "B" } }, { silent: true });
    expect(tableApi.getFilters().code).toEqual({ type: "text", text: "B" });
    expect(tableApi.getPagination().currentPage).toBe(2);
    expect(filterEvents).toHaveLength(0);
    expect(calls).toHaveLength(1);

    tableApi.clearFilters(undefined, { silent: true });
    await tableApi.reload(undefined, { resetPage: true });
    await flushMicrotasks();
    expect(tableApi.getFilters()).toEqual({});
    expect(filterEvents).toHaveLength(0);
    expect(calls).toHaveLength(2);
    expect(calls[1]?.currentPage).toBe(1);
    expect(calls[1]?.filters).toBeUndefined();

    // 不传 silent 时保持原行为：触发 filter-change 并自动 reload
    tableApi.setPagination({ currentPage: 2 });
    tableApi.setFilter("code", { type: "text", text: "C" });
    await flushMicrotasks();
    expect(filterEvents).toHaveLength(1);
    expect(calls).toHaveLength(3);
    expect(calls[2]?.filters?.code?.text).toBe("C");
  });

  it("P2-1: props 动态变更全量同步 tableApi.getProps()，且 fit 在 prop 与 setProps 下实时更新列宽布局", async () => {
    const density = ref<GridDensity>("compact");
    const border = ref<GridBorderMode>("horizontal");
    const stripe = ref(false);
    const align = ref<"left" | "center" | "right">("left");
    const stickyHeader = ref(false);
    const fit = ref(true);

    const [Table, tableApi] = useTable<DemoRow>({
      rowKey: "id",
      height: 240,
      columns: [
        { field: "code", title: "编码", width: 120 },
        { field: "name", title: "名称", width: 120 },
      ],
      data: [{ id: 1, code: "A", name: "Alpha" }],
    });

    const { host } = mountVue(() =>
      createApp({
        render: () =>
          h(Table, {
            density: density.value,
            border: border.value,
            stripe: stripe.value,
            align: align.value,
            stickyHeader: stickyHeader.value,
            fit: fit.value,
          }),
      }),
    );

    await flushMicrotasks();
    await flushFrame();

    // fit=true 时两列总宽应撑满 800px 容器（或大于原始 240px）
    const fitTrueWidth = tableApi
      .getColumnState()
      .reduce((sum, col) => sum + (col.width ?? 0), 0);
    expect(fitTrueWidth).toBeGreaterThan(240);

    // 批量变更多个 props，state 应同步为最新值
    density.value = "comfortable";
    border.value = "full";
    stripe.value = true;
    align.value = "right";
    stickyHeader.value = true;
    fit.value = false;
    await nextTick();
    await flushFrame();

    const apiPropsSnap = tableApi.getProps();
    expect(Object.isFrozen(apiPropsSnap)).toBe(true);
    expect(apiPropsSnap.density).toBe("comfortable");
    expect(apiPropsSnap.border).toBe("full");
    expect(apiPropsSnap.stripe).toBe(true);
    expect(apiPropsSnap.align).toBe("right");
    expect(apiPropsSnap.stickyHeader).toBe(true);
    expect(apiPropsSnap.fit).toBe(false);

    // fit=false 后回落到列定义原始固定宽总和 240px
    const fitFalseWidth = tableApi
      .getColumnState()
      .reduce((sum, col) => sum + (col.width ?? 0), 0);
    expect(fitFalseWidth).toBe(240);

    // setProps({ fit: true }) 也能实时重新撑满
    tableApi.setProps({ fit: true });
    await nextTick();
    await flushFrame();
    const fitRestoredWidth = tableApi
      .getColumnState()
      .reduce((sum, col) => sum + (col.width ?? 0), 0);
    expect(fitRestoredWidth).toBeGreaterThan(240);

    // 确认函数式 setProps 能读到同步后的最新 state
    let capturedDensity: GridDensity | undefined;
    tableApi.setProps((prev) => {
      expect(Object.isFrozen(prev)).toBe(true);
      capturedDensity = prev.density;
      return { density: "compact" };
    });
    expect(capturedDensity).toBe("comfortable");
    expect(host.querySelector(".ut-root")).not.toBeNull();
  });

  it("P2-2: 存在外部 :data / :columns prop 时，setData(undefined) / setColumns(undefined) 解绑回退至 prop", async () => {
    const propData: DemoRow[] = [{ id: 1, code: "P-1", name: "PropRow" }];
    const propCols: VueColumnDef<DemoRow>[] = [
      { field: "code", title: "Prop编码", width: 120 },
    ];
    const apiData: DemoRow[] = [{ id: 2, code: "A-2", name: "ApiRow" }];
    const apiCols: VueColumnDef<DemoRow>[] = [
      { field: "name", title: "Api名称", width: 140 },
    ];

    const [Table, tableApi] = useTable<DemoRow>({
      rowKey: "id",
      height: 240,
    });

    mountVue(() =>
      createApp({
        render: () =>
          h(Table, {
            data: propData,
            columns: propCols,
          }),
      }),
    );

    await flushMicrotasks();
    expect(tableApi.getData().map((r) => r.code)).toEqual(["P-1"]);
    expect(tableApi.getColumnState().map((c) => c.id)).toEqual(["code"]);

    // 命令式覆盖
    tableApi.setData(apiData);
    tableApi.setColumns(apiCols);
    await flushMicrotasks();
    expect(tableApi.getData().map((r) => r.code)).toEqual(["A-2"]);
    expect(tableApi.getColumnState().map((c) => c.id)).toEqual(["name"]);

    // 传 undefined 解绑后应立即回退到外部 prop
    tableApi.setData(undefined);
    tableApi.setColumns(undefined);
    await flushMicrotasks();
    expect(tableApi.getData().map((r) => r.code)).toEqual(["P-1"]);
    expect(tableApi.getColumnState().map((c) => c.id)).toEqual(["code"]);
  });

  it("P2-4 (DOM): HeaderRenderer 隐藏中心列与固定列后清理 data-col-id 并设 aria-hidden='true'，恢复显示后还原", async () => {
    const host = createHost(800, 300);
    const grid = createGrid<DemoRow>(host, {
      data: [{ id: 1, code: "C-1", name: "N-1" }],
      columns: [
        { field: "id", title: "ID", width: 80, fixed: "left" },
        { field: "code", title: "编码", width: 160 },
        { field: "name", title: "名称", width: 160 },
      ],
      getRowKey: (row) => row.id,
      height: 260,
    });
    mountedGrids.push({ destroy: () => grid.destroy(), host });

    await flushFrame();
    expect(host.querySelector('.ut-header-cell[data-col-id="id"]')).not.toBeNull();
    expect(host.querySelector('.ut-header-cell[data-col-id="name"]')).not.toBeNull();

    // 移除左固定列与一个中心列
    grid.setColumns([{ field: "code", title: "编码", width: 160 }]);
    await flushFrame();

    expect(host.querySelector('.ut-header-cell[data-col-id="id"]')).toBeNull();
    expect(host.querySelector('.ut-header-cell[data-col-id="name"]')).toBeNull();
    const hiddenCells = [...host.querySelectorAll<HTMLElement>(".ut-header-cell")].filter(
      (el) => el.style.display === "none",
    );
    expect(hiddenCells.length).toBeGreaterThanOrEqual(2);
    for (const cell of hiddenCells) {
      expect(cell.getAttribute("aria-hidden")).toBe("true");
      expect(cell.dataset.colId).toBeUndefined();
    }

    // 恢复列后，可见槽位清除 aria-hidden 并还原 data-col-id
    grid.setColumns([
      { field: "id", title: "ID", width: 80, fixed: "left" },
      { field: "code", title: "编码", width: 160 },
      { field: "name", title: "名称", width: 160 },
    ]);
    await flushFrame();

    const restoredId = host.querySelector<HTMLElement>('.ut-header-cell[data-col-id="id"]');
    const restoredName = host.querySelector<HTMLElement>('.ut-header-cell[data-col-id="name"]');
    expect(restoredId).not.toBeNull();
    expect(restoredName).not.toBeNull();
    expect(restoredId?.getAttribute("aria-hidden")).toBeNull();
    expect(restoredName?.getAttribute("aria-hidden")).toBeNull();
  });

  it("P2-4 (reload): resetPage 失败时回滚至 prevPage，stale 失败不覆盖新请求页码", async () => {
    const deferreds: Array<{
      resolve: (val: unknown) => void;
      reject: (err: unknown) => void;
    }> = [];

    const api = vi.fn(
      () =>
        new Promise((resolve, reject) => {
          deferreds.push({ resolve, reject });
        }),
    );

    const [Table, tableApi] = useTable<DemoRow>({
      rowKey: "id",
      height: 240,
      immediate: false,
      pagination: { mode: "server", currentPage: 3, pageSize: 10, total: 100 },
      columns: [{ field: "code", title: "编码" }],
      api,
    });

    mountVue(() =>
      createApp({
        render: () => h(Table),
      }),
    );

    await flushMicrotasks();
    expect(tableApi.getPagination().currentPage).toBe(3);

    // 1. resetPage 请求失败 -> 页码从 1 回滚到 3
    const failPromise = tableApi.reload(undefined, { resetPage: true });
    expect(tableApi.getPagination().currentPage).toBe(1);
    deferreds[0]!.reject(new Error("network fail"));
    await expect(failPromise).rejects.toThrow("network fail");
    expect(tableApi.getPagination().currentPage).toBe(3);

    // 2. 请求 #2 重置到 1，请求 #3 切到 2 并先成功；请求 #2 随后失败属于 stale，不得回滚页码 2
    const stalePromise = tableApi.reload(undefined, { resetPage: true });
    expect(tableApi.getPagination().currentPage).toBe(1);
    tableApi.setPagination({ currentPage: 2 });
    const latestPromise = tableApi.reload(undefined, { resetPage: false });
    deferreds[2]!.resolve({ records: [{ id: 2, code: "OK", name: "Ok" }], total: 100 });
    await latestPromise;
    expect(tableApi.getPagination().currentPage).toBe(2);

    deferreds[1]!.reject(new Error("stale fail"));
    await expect(stalePromise).rejects.toThrow("stale fail");
    expect(tableApi.getPagination().currentPage).toBe(2);
  });

  it("P0-1: PaginationConfig.beforeChange 支持同步/异步/reject 拦截翻页与切页大小，且不拦截编程 setPagination", async () => {
    const calls: UTableFetchParams[] = [];
    const pageEvents: number[] = [];
    let allowChange: boolean | "async-false" | "async-reject" = false;

    const [Table, tableApi] = useTable<DemoRow>({
      rowKey: "id",
      height: 260,
      pagination: {
        mode: "server",
        currentPage: 1,
        pageSize: 10,
        total: 100,
        beforeChange: () => {
          if (allowChange === "async-false") return Promise.resolve(false);
          if (allowChange === "async-reject") return Promise.reject(new Error("cancelled"));
          return allowChange;
        },
      },
      columns: [{ field: "code", title: "编码" }],
      api: async (params) => {
        calls.push({ ...params });
        return {
          records: [{ id: 1, code: "R-1", name: "Row1" }],
          total: 100,
        };
      },
    });

    const { host } = mountVue(() =>
      createApp({
        render: () =>
          h(Table, {
            onPageChange: () => {
              pageEvents.push(1);
            },
          }),
      }),
    );

    await flushMicrotasks();
    await flushFrame();
    expect(calls).toHaveLength(1);

    const clickPage2 = () => {
      const btn = [...host.querySelectorAll<HTMLButtonElement>(".ut-pagination-pager button")].find(
        (el) => el.textContent?.trim() === "2",
      );
      if (!btn) throw new Error("未找到页码 2 按钮");
      btn.click();
    };

    // 1. 同步返回 false：拦截翻页
    clickPage2();
    await flushMicrotasks();
    expect(tableApi.getPagination().currentPage).toBe(1);
    expect(pageEvents).toHaveLength(0);
    expect(calls).toHaveLength(1);

    // 2. 异步返回 false：拦截翻页
    allowChange = "async-false";
    clickPage2();
    await flushMicrotasks();
    expect(tableApi.getPagination().currentPage).toBe(1);
    expect(pageEvents).toHaveLength(0);
    expect(calls).toHaveLength(1);

    // 3. 异步 reject：拦截翻页
    allowChange = "async-reject";
    clickPage2();
    await flushMicrotasks();
    expect(tableApi.getPagination().currentPage).toBe(1);
    expect(pageEvents).toHaveLength(0);
    expect(calls).toHaveLength(1);

    // 4. 编程调用 setPagination 不受 beforeChange 拦截
    tableApi.setPagination({ currentPage: 3 });
    expect(tableApi.getPagination().currentPage).toBe(3);

    // 5. 返回 true：放行翻页并触发请求
    allowChange = true;
    clickPage2();
    await flushMicrotasks();
    expect(tableApi.getPagination().currentPage).toBe(2);
    expect(pageEvents).toHaveLength(1);
    expect(calls).toHaveLength(2);
    expect(calls[1]?.currentPage).toBe(2);
  });

  it("P1-1: UTable 支持 kebab-case 与布尔简写 props，且不将配置属性泄漏至根 DOM 或将 class/style 混入 state", async () => {
    const tableRef = shallowRef<UTableExposed<Record<string, unknown>> | null>(null);
    const { host } = mountVue(() =>
      createApp({
        render: () =>
          h(
            UTable,
            {
              ref: tableRef,
              "row-key": "id",
              height: 280,
              "row-height": 52,
              "show-summary": "",
              "range-selection": "",
              search: "",
              class: "custom-table-cls",
              style: "margin-top: 4px;",
              "get-row-before": (row: Record<string, unknown>) =>
                row.id === 2 ? { height: 28 } : null,
              selection: { selectOnRowClick: true },
              columns: [
                { field: "code", title: "编码", width: 120 },
                { field: "name", title: "名称", width: 120 },
              ],
              data: [
                { id: 1, code: "A", name: "Alpha" },
                { id: 2, code: "B", name: "Beta" },
              ],
            } as unknown as Record<string, unknown>,
            {
              "row-before": ({ row }: { row: Record<string, unknown> }) =>
                h("div", { class: "before-banner" }, `BEFORE:${String(row.code)}`),
            },
          ),
      }),
    );

    await flushMicrotasks();
    await flushFrame();

    const wrapper = host.querySelector<HTMLElement>(".ut-vue-wrapper")!;
    expect(wrapper.classList.contains("custom-table-cls")).toBe(true);
    expect(wrapper.style.marginTop).toBe("4px");
    expect(wrapper.hasAttribute("selection")).toBe(false);
    expect(wrapper.hasAttribute("get-row-before")).toBe(false);
    expect(wrapper.hasAttribute("row-height")).toBe(false);
    expect(wrapper.hasAttribute("show-summary")).toBe(false);
    expect(wrapper.hasAttribute("range-selection")).toBe(false);
    expect(wrapper.hasAttribute("search")).toBe(false);

    const apiState = tableRef.value!.tableApi.getProps() as Record<string, unknown>;
    expect("class" in apiState).toBe(false);
    expect("style" in apiState).toBe(false);
    expect(apiState.rowHeight).toBe(52);
    expect(apiState.showSummary).toBe(true);
    expect(apiState.rangeSelection).toBe(true);
    expect(apiState.search).toBe(true);

    // 校验 :get-row-before 按条件仅给 id=2 渲染 #row-before
    const banners = [...host.querySelectorAll<HTMLElement>(".before-banner")];
    expect(banners).toHaveLength(1);
    expect(banners[0]?.textContent).toBe("BEFORE:B");

    // 校验 show-summary 生效（底部汇总行挂载）
    expect(host.querySelector(".ut-pinned-bottom")).not.toBeNull();
  });

  it("P1-2 (unhandledrejection): 自动 reload()（immediate/远程排序/翻页）失败时不产生未捕获拒绝", async () => {
    const unhandled: unknown[] = [];
    const onUnhandled = (reason: unknown) => {
      unhandled.push(reason);
    };
    process.on("unhandledRejection", onUnhandled);

    const fetchEvents: Array<UTableFetchEndPayload<DemoRow>> = [];
    try {
      const [Table, tableApi] = useTable<DemoRow>({
        rowKey: "id",
        height: 240,
        remoteSort: true,
        pagination: { mode: "server", currentPage: 1, pageSize: 10, total: 50 },
        columns: [{ field: "code", title: "编码", sortable: true }],
        api: async () => {
          throw new Error("boom-auto-reload");
        },
      });

      const { host } = mountVue(() =>
        createApp({
          render: () =>
            h(Table, {
              onFetchEnd: (payload: UTableFetchEndPayload<DemoRow>) => {
                fetchEvents.push(payload);
              },
            }),
        }),
      );

      // 1. immediate: true 挂载自动请求失败
      await flushMicrotasks();
      await flushFrame();
      expect(fetchEvents).toHaveLength(1);
      expect(fetchEvents[0]?.ok).toBe(false);
      expect(tableApi.loading.value).toBe(false);

      // 2. 远程排序触发自动请求失败
      host
        .querySelector<HTMLElement>(".ut-header-cell[data-col-id='code'] [data-ut-sort]")
        ?.click();
      await flushMicrotasks();
      await flushFrame();
      expect(fetchEvents).toHaveLength(2);
      expect(fetchEvents[1]?.ok).toBe(false);
      expect(tableApi.loading.value).toBe(false);

      // 3. 翻页触发自动请求失败
      const page2 = [
        ...host.querySelectorAll<HTMLButtonElement>(".ut-pagination-pager button"),
      ].find((el) => el.textContent?.trim() === "2");
      page2?.click();
      await flushMicrotasks();
      await flushFrame();
      expect(fetchEvents).toHaveLength(3);
      expect(fetchEvents[2]?.ok).toBe(false);
      expect(tableApi.loading.value).toBe(false);
      expect(unhandled).toHaveLength(0);
    } finally {
      process.off("unhandledRejection", onUnhandled);
    }
  });

  it("P1-3: 初始禁用分页 + #pagination 隐藏空容器，动态 setPagination 开启后仅显示自定义插槽", async () => {
    const [Table, tableApi] = useTable<DemoRow>({
      rowKey: "id",
      height: 240,
      pagination: false,
      columns: [{ field: "code", title: "编码" }],
      data: [{ id: 1, code: "A", name: "Alpha" }],
    });

    const { host } = mountVue(() =>
      createApp({
        render: () =>
          h(Table, null, {
            pagination: (p: VuePaginationSlotProps) =>
              h("div", { class: "custom-pg-bar" }, `P${p.currentPage}/T${p.total}`),
          }),
      }),
    );

    await flushMicrotasks();
    // 初始禁用分页时零分页 DOM / 零 ResizeObserver
    expect(host.querySelector(".ut-pagination-wrap")).toBeNull();

    tableApi.setPagination({ pageSize: 10, total: 50 });
    await flushMicrotasks();

    const activeWrap = host.querySelector<HTMLElement>(".ut-pagination-wrap")!;
    const builtinBar = host.querySelector<HTMLElement>(".ut-pagination")!;
    const customBar = host.querySelector<HTMLElement>(".ut-pagination-custom")!;
    expect(activeWrap.style.display).toBe("");
    expect(builtinBar.style.display).toBe("none");
    expect(customBar.style.display).toBe("");
    expect(host.querySelector(".custom-pg-bar")?.textContent).toBe("P1/T50");
  });

  it("P1-4: 异步 beforeChange 期间关闭/跳页作废旧回调，#pagination 拒绝 NaN，且移除 beforeChange 字段即时生效", async () => {
    let pendingResolve: ((allow: boolean) => void) | null = null;
    const pgProp = ref<{
      mode: "server";
      currentPage: number;
      pageSize: number;
      total: number;
      beforeChange?: () => Promise<boolean>;
    }>({
      mode: "server",
      currentPage: 1,
      pageSize: 10,
      total: 100,
      beforeChange: () =>
        new Promise<boolean>((resolve) => {
          pendingResolve = resolve;
        }),
    });
    let slotActions: VuePaginationSlotProps | null = null;

    const [Table, tableApi] = useTable<DemoRow>({
      rowKey: "id",
      height: 240,
      columns: [{ field: "code", title: "编码" }],
      data: [{ id: 1, code: "A", name: "Alpha" }],
    });

    mountVue(() =>
      createApp({
        render: () =>
          h(
            Table,
            { pagination: pgProp.value },
            {
              pagination: (p: VuePaginationSlotProps) => {
                slotActions = p;
                return h("div", { class: "pg-hook-slot" }, `${p.currentPage}`);
              },
            },
          ),
      }),
    );

    await flushMicrotasks();

    // NaN 入参无副作用
    slotActions!.setPage(Number.NaN);
    slotActions!.setPageSize(Number.NaN);
    expect(tableApi.getPagination().currentPage).toBe(1);
    expect(tableApi.getPagination().pageSize).toBe(10);

    // 异步 beforeChange 挂起期间编程跳页 -> 旧回调 resolve(true) 不得覆写页码 4
    slotActions!.setPage(2);
    expect(pendingResolve).not.toBeNull();
    tableApi.setPagination({ currentPage: 4 });
    pendingResolve!(true);
    await flushMicrotasks();
    expect(tableApi.getPagination().currentPage).toBe(4);

    // 直接通过 prop 移除 beforeChange（不经 setPagination(false/true)）-> 立即放行翻页
    pgProp.value = { mode: "server", currentPage: 1, pageSize: 10, total: 100 };
    await flushMicrotasks();
    slotActions!.setPage(2);
    await flushMicrotasks();
    expect(tableApi.getPagination().currentPage).toBe(2);

    // 异步 beforeChange 挂起期间关闭分页 -> 旧回调 resolve(true) 不得重开分页
    pendingResolve = null;
    pgProp.value = {
      mode: "server",
      currentPage: 1,
      pageSize: 10,
      total: 100,
      beforeChange: () =>
        new Promise<boolean>((resolve) => {
          pendingResolve = resolve;
        }),
    };
    await flushMicrotasks();
    slotActions!.setPage(3);
    expect(pendingResolve).not.toBeNull();
    tableApi.setPagination(false);
    pendingResolve!(true);
    await flushMicrotasks();
    expect(tableApi.getPagination().enabled).toBe(false);
  });

  it("R2-P1-1: beforeChange 拦截后内置分页条 jumper 输入框立即复原，失焦不再二次触发", async () => {
    let allow: boolean | "reject" = false;
    const beforeChange = vi.fn(() => {
      if (allow === "reject") return Promise.reject(new Error("deny"));
      return allow;
    });

    const [Table, tableApi] = useTable<DemoRow>({
      rowKey: "id",
      height: 240,
      pagination: {
        mode: "server",
        currentPage: 1,
        pageSize: 10,
        total: 100,
        beforeChange,
      },
      columns: [{ field: "code", title: "编码" }],
      data: [{ id: 1, code: "A", name: "Alpha" }],
    });

    const { host } = mountVue(() => createApp({ render: () => h(Table) }));
    await flushMicrotasks();
    await flushFrame();

    const input = host.querySelector<HTMLInputElement>(".ut-pagination-jumper-input")!;
    expect(input.value).toBe("1");

    // 同步返回 false
    input.value = "3";
    input.dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", bubbles: true }));
    await flushMicrotasks();
    expect(beforeChange).toHaveBeenCalledTimes(1);
    expect(tableApi.getPagination().currentPage).toBe(1);
    expect(input.value).toBe("1");
    input.dispatchEvent(new FocusEvent("blur"));
    await flushMicrotasks();
    expect(beforeChange).toHaveBeenCalledTimes(1);

    // 异步 reject
    allow = "reject";
    input.value = "4";
    input.dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", bubbles: true }));
    await flushMicrotasks();
    expect(beforeChange).toHaveBeenCalledTimes(2);
    expect(tableApi.getPagination().currentPage).toBe(1);
    expect(input.value).toBe("1");
    input.dispatchEvent(new FocusEvent("blur"));
    await flushMicrotasks();
    expect(beforeChange).toHaveBeenCalledTimes(2);
  });

  it("R2-P1-2: #pagination 插槽与内置条共用状态机，setPagination(false -> true) 保留 beforeChange 与 resetPage", async () => {
    let allow = false;
    const beforeChange = vi.fn(() => allow);
    let slotActions: VuePaginationSlotProps | null = null;

    const [Table, tableApi] = useTable<DemoRow>({
      rowKey: "id",
      height: 240,
      pagination: {
        mode: "server",
        currentPage: 2,
        pageSize: 10,
        total: 100,
        resetPage: { pageSize: false },
        beforeChange,
      },
      columns: [{ field: "code", title: "编码" }],
      data: [{ id: 1, code: "A", name: "Alpha" }],
    });

    mountVue(() =>
      createApp({
        render: () =>
          h(Table, null, {
            pagination: (p: VuePaginationSlotProps) => {
              slotActions = p;
              return h("div", { class: "shared-sm-slot" }, `${p.currentPage}/${p.pageSize}`);
            },
          }),
      }),
    );
    await flushMicrotasks();

    // 关闭后再开启：#pagination 插槽仍受 beforeChange 与 resetPage.pageSize: false 约束
    tableApi.setPagination(false);
    await flushMicrotasks();
    tableApi.setPagination(true);
    await flushMicrotasks();

    slotActions!.setPage(3);
    expect(beforeChange).toHaveBeenCalledTimes(1);
    expect(tableApi.getPagination().currentPage).toBe(2);

    allow = true;
    slotActions!.setPageSize(20);
    await flushMicrotasks();
    expect(beforeChange).toHaveBeenCalledTimes(2);
    expect(tableApi.getPagination().pageSize).toBe(20);
    expect(tableApi.getPagination().currentPage).toBe(2);
  });

  it("R2-P2-2: 未挂载 buildInitialPaginationState 拦截 NaN 并回落默认值", () => {
    const [, unmountedApi] = useTable<DemoRow>({
      rowKey: "id",
      pagination: {
        mode: "server",
        currentPage: Number.NaN,
        pageSize: Number.NaN,
        total: Number.NaN,
      },
    });
    expect(unmountedApi.getPagination()).toEqual({
      enabled: true,
      mode: "server",
      currentPage: 1,
      pageSize: 20,
      total: 0,
      pageCount: 1,
    });

    unmountedApi.setPagination({
      currentPage: Number.NaN,
      pageSize: Number.NaN,
      total: Number.NaN,
    });
    expect(unmountedApi.getPagination()).toEqual({
      enabled: true,
      mode: "server",
      currentPage: 1,
      pageSize: 20,
      total: 0,
      pageCount: 1,
    });
  });

  it("P2-1: 卸载作废在途 reload() 且不污染重挂实例；onDestroy 抛错时仍完整解绑资源", async () => {
    let resolvePending: ((val: unknown) => void) | null = null;
    const fetchEvents: Array<UTableFetchEndPayload<DemoRow>> = [];

    const [Table, tableApi] = useTable<DemoRow>({
      rowKey: "id",
      height: 240,
      immediate: false,
      columns: [{ field: "code", title: "编码" }],
      data: [{ id: 1, code: "INIT", name: "Init" }],
      api: () =>
        new Promise((resolve) => {
          resolvePending = resolve;
        }),
    });

    const first = mountVue(() =>
      createApp({
        render: () =>
          h(Table, {
            onFetchEnd: (payload: UTableFetchEndPayload<DemoRow>) => {
              fetchEvents.push(payload);
            },
          }),
      }),
    );
    await flushMicrotasks();

    const oldReq = tableApi.reload();
    expect(tableApi.loading.value).toBe(true);
    first.app.unmount();
    mountedApps.pop();
    expect(tableApi.loading.value).toBe(false);

    mountVue(() =>
      createApp({
        render: () =>
          h(Table, {
            onFetchEnd: (payload: UTableFetchEndPayload<DemoRow>) => {
              fetchEvents.push(payload);
            },
          }),
      }),
    );
    await flushMicrotasks();
    expect(tableApi.loading.value).toBe(false);

    resolvePending!({ records: [{ id: 9, code: "STALE", name: "Stale" }] });
    await oldReq;
    await flushMicrotasks();
    expect(tableApi.getData().map((r) => r.code)).toEqual(["INIT"]);
    expect(fetchEvents).toHaveLength(0);

    // onDestroy 抛错时仍能完整清空 tableApi.getGrid()
    const [ThrowTable, throwApi] = useTable<DemoRow>({
      rowKey: "id",
      height: 240,
      columns: [{ field: "code", title: "编码" }],
      data: [{ id: 1, code: "T", name: "T" }],
    });
    const mountedThrow = mountVue(() =>
      createApp({
        render: () =>
          h(ThrowTable, {
            onDestroy: () => {
              throw new Error("destroy-boom");
            },
          }),
      }),
    );
    await flushMicrotasks();
    expect(throwApi.getGrid()).not.toBeNull();
    expect(() => mountedThrow.app.unmount()).toThrow("destroy-boom");
    mountedApps.pop();
    expect(throwApi.getGrid()).toBeNull();
  });

  it("P2-2: 初始 loading prop 同步至 tableApi.loading，且 #empty 插槽遵守 LWW", async () => {
    const [Table, tableApi] = useTable<DemoRow>({
      rowKey: "id",
      height: 240,
      columns: [{ field: "code", title: "编码" }],
      data: [],
    });

    const { host } = mountVue(() =>
      createApp({
        render: () =>
          h(
            Table,
            { loading: true },
            {
              empty: ({ loading }: { loading: boolean }) =>
                h("div", { class: "empty-loading-flag" }, String(loading)),
            },
          ),
      }),
    );
    await flushMicrotasks();
    expect(tableApi.loading.value).toBe(true);
    expect(host.querySelector(".empty-loading-flag")?.textContent).toBe("true");

    const [Table2, tableApi2] = useTable<DemoRow>({
      rowKey: "id",
      height: 240,
      columns: [{ field: "code", title: "编码" }],
      data: [],
    });
    const { host: host2 } = mountVue(() =>
      createApp({
        render: () =>
          h(
            Table2,
            { loading: false },
            {
              empty: ({ loading }: { loading: boolean }) =>
                h("div", { class: "empty-loading-flag-2" }, String(loading)),
            },
          ),
      }),
    );
    await flushMicrotasks();
    expect(host2.querySelector(".empty-loading-flag-2")?.textContent).toBe("false");

    tableApi2.setLoading(true);
    tableApi2.refreshRows();
    await flushMicrotasks();
    await flushFrame();
    expect(host2.querySelector(".empty-loading-flag-2")?.textContent).toBe("true");
  });

  it("P2-3: setProps 增量合并 pagination、未挂载 reload 更新页码与 total、部分 prop 切回 undefined 恢复默认", async () => {
    const beforeChange = vi.fn(() => true);
    const [, unmountedApi] = useTable<DemoRow>({
      rowKey: "id",
      pagination: { mode: "server", currentPage: 3, pageSize: 10, total: 100, beforeChange },
      api: async () => ({ records: [{ id: 1, code: "U", name: "U" }], total: 42 }),
    });

    unmountedApi.setProps({ pagination: { pageSize: 50 } });
    const pgCfg = unmountedApi.getProps().pagination;
    expect(typeof pgCfg === "object" && pgCfg.pageSize).toBe(50);
    expect(typeof pgCfg === "object" && pgCfg.beforeChange).toBe(beforeChange);
    expect(unmountedApi.getPagination().pageSize).toBe(50);

    await unmountedApi.reload(undefined, { resetPage: true });
    expect(unmountedApi.getPagination().currentPage).toBe(1);
    expect(unmountedApi.getPagination().total).toBe(42);

    // 挂载后 theme / pinnedTopRows / fit 切回 undefined 恢复默认
    const themeRef = ref<"light" | "dark" | undefined>("dark");
    const pinnedTopRef = ref<DemoRow[] | undefined>([{ id: 99, code: "TOP", name: "Top" }]);
    const fitRef = ref<boolean | undefined>(false);

    const [Table, tableApi] = useTable<DemoRow>({
      rowKey: "id",
      height: 240,
      columns: [
        { field: "code", title: "编码", width: 120 },
        { field: "name", title: "名称", width: 120 },
      ],
      data: [{ id: 1, code: "A", name: "Alpha" }],
    });

    const { host } = mountVue(() =>
      createApp({
        render: () =>
          h(Table, {
            theme: themeRef.value,
            pinnedTopRows: pinnedTopRef.value,
            fit: fitRef.value,
          }),
      }),
    );
    await flushMicrotasks();
    await flushFrame();

    expect(host.querySelector<HTMLElement>(".ut-root")?.dataset.theme).toBe("dark");
    expect(host.querySelectorAll(".ut-pinned-top .ut-row")).toHaveLength(1);
    expect(tableApi.getColumnState().reduce((s, c) => s + (c.width ?? 0), 0)).toBe(240);

    themeRef.value = undefined;
    pinnedTopRef.value = undefined;
    fitRef.value = undefined;
    await flushMicrotasks();
    await flushFrame();

    expect(host.querySelector<HTMLElement>(".ut-root")?.dataset.theme).toBe("light");
    expect(host.querySelectorAll(".ut-pinned-top .ut-row")).toHaveLength(0);
    expect(tableApi.getColumnState().reduce((s, c) => s + (c.width ?? 0), 0)).toBeGreaterThan(240);
  });

  it("R3-P2-1: 异步 beforeChange 挂起期间触发筛选重置页码后，旧回调 resolve(true) 不覆盖新页码", async () => {
    let resolvePending: ((allow: boolean) => void) | null = null;
    const rows: DemoRow[] = Array.from({ length: 30 }, (_, i) => ({
      id: i + 1,
      code: i < 15 ? `A-${i + 1}` : `B-${i + 1}`,
      name: `Row-${i + 1}`,
    }));

    const [Table, tableApi] = useTable<DemoRow>({
      rowKey: "id",
      height: 240,
      pagination: {
        mode: "client",
        currentPage: 2,
        pageSize: 10,
        beforeChange: () =>
          new Promise<boolean>((resolve) => {
            resolvePending = resolve;
          }),
      },
      columns: [
        { field: "code", title: "编码", filter: true },
        { field: "name", title: "名称" },
      ],
      data: rows,
    });

    const { host } = mountVue(() => createApp({ render: () => h(Table) }));
    await flushMicrotasks();
    await flushFrame();

    expect(tableApi.getPagination().currentPage).toBe(2);

    const page3Btn = [
      ...host.querySelectorAll<HTMLButtonElement>(".ut-pagination-pager button"),
    ].find((el) => el.textContent?.trim() === "3");
    page3Btn?.click();
    expect(resolvePending).not.toBeNull();

    // 挂起期间筛选触发 resetPageIfNeeded("filter") -> 重置回第 1 页
    tableApi.setFilter("code", { type: "text", text: "A-" });
    expect(tableApi.getPagination().currentPage).toBe(1);

    // 旧弹窗随后 resolve(true) 不得切回第 3 页
    resolvePending!(true);
    await flushMicrotasks();
    expect(tableApi.getPagination().currentPage).toBe(1);
  });
});

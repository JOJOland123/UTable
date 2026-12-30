// @vitest-environment happy-dom
import { afterEach, describe, expect, it, vi } from "vitest";
import { createApp, h, nextTick, ref, type App } from "vue";
import type { GridBorderMode, GridDensity } from "../src/core";
import { createGrid } from "../src/dom";
import {
  useTable,
  type UTableFetchParams,
  type VueColumnDef,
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

  it("P2-1: props 动态变更全量同步 tableApi.state，且 fit 在 prop 与 setProps 下实时更新列宽布局", async () => {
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

    expect(tableApi.state.value.density).toBe("comfortable");
    expect(tableApi.state.value.border).toBe("full");
    expect(tableApi.state.value.stripe).toBe(true);
    expect(tableApi.state.value.align).toBe("right");
    expect(tableApi.state.value.stickyHeader).toBe(true);
    expect(tableApi.state.value.fit).toBe(false);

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
});

// @vitest-environment happy-dom
import { describe, expect, it, vi } from "vitest";
import { defineComponent, h, nextTick, ref, shallowRef } from "vue";
import { createApp } from "vue";
import { createGrid, type ColumnDef } from "../src";
import { UTable, useTable, type UTableFetchParams } from "../src/vue";

interface ItemRow {
  id: number;
  name: string;
  group: string;
}

function makeRows(count: number): ItemRow[] {
  return Array.from({ length: count }, (_, i) => ({
    id: i + 1,
    name: `Row-${i + 1}`,
    group: i % 2 === 0 ? "A" : "B",
  }));
}

function createHost(width = 640, height = 360): HTMLDivElement {
  const host = document.createElement("div");
  Object.defineProperty(host, "clientWidth", { configurable: true, value: width });
  Object.defineProperty(host, "clientHeight", { configurable: true, value: height });
  document.body.appendChild(host);
  return host;
}

const flush = async (): Promise<void> => {
  await nextTick();
  await Promise.resolve();
  await new Promise((r) => setTimeout(r, 0));
  await nextTick();
};

describe("Pagination (Core DOM + Sticky + Vue)", () => {
  it("mounts zero pagination DOM when pagination is omitted or false, and defaults to server mode when true", () => {
    const host1 = createHost();
    const g1 = createGrid<ItemRow>(host1, {
      rowKey: "id",
      height: 300,
      columns: [{ field: "name", title: "Name", width: 200 }],
      data: makeRows(15),
    });
    expect(host1.querySelector(".ut-pagination-wrap")).toBeNull();
    expect(g1.getPagination().enabled).toBe(false);
    g1.destroy();
    host1.remove();

    const host2 = createHost();
    const g2 = createGrid<ItemRow>(host2, {
      rowKey: "id",
      height: 300,
      pagination: true,
      columns: [{ field: "name", title: "Name", width: 200 }],
      data: makeRows(15),
    });
    const snap = g2.getPagination();
    expect(snap.enabled).toBe(true);
    expect(snap.mode).toBe("server");
    expect(snap.currentPage).toBe(1);
    expect(snap.pageSize).toBe(20);
    expect(host2.querySelector(".ut-pagination-wrap")).not.toBeNull();
    g2.destroy();
    host2.remove();
  });

  it("slices rendered rows in client mode while keeping getData/getDisplayData full, autoSeq continuous, and resetPage configurable", () => {
    const host = createHost();
    const columns: ColumnDef<ItemRow>[] = [
      { type: "seq", title: "#", width: 60 },
      { field: "name", title: "Name", width: 200, sortable: true, filter: { type: "text" } },
      { field: "group", title: "Group", width: 120, filter: { type: "select" } },
    ];
    const events: Array<{ currentPage: number; pageSize: number; reason: string }> = [];
    const grid = createGrid<ItemRow>(host, {
      rowKey: "id",
      height: 320,
      contextMenu: true,
      pagination: {
        mode: "client",
        pageSize: 5,
        pageSizes: [5, 10, 20],
      },
      columns,
      data: makeRows(12),
    });
    grid.on("page-change", (p) => {
      events.push({ currentPage: p.currentPage, pageSize: p.pageSize, reason: p.reason });
    });

    // Page 1: 5 rendered rows, full 12 in getData/getDisplayData
    expect(grid.getData().length).toBe(12);
    expect(grid.getDisplayData().length).toBe(12);
    expect(grid.getPagination()).toMatchObject({
      enabled: true,
      mode: "client",
      currentPage: 1,
      pageSize: 5,
      total: 12,
      pageCount: 3,
    });
    expect(host.querySelectorAll(".ut-body .ut-row").length).toBe(5);

    // Click next page -> page 2, seq starts at 6
    const nextBtn = host.querySelector<HTMLButtonElement>(".ut-pagination-next")!;
    nextBtn.click();
    expect(grid.getPagination().currentPage).toBe(2);
    expect(events[0]).toEqual({ currentPage: 2, pageSize: 5, reason: "page" });

    const seqCells = Array.from(host.querySelectorAll<HTMLElement>(".ut-body .ut-row"))
      .sort((a, b) => Number(a.dataset.rowIndex) - Number(b.dataset.rowIndex))
      .map((rowEl) => rowEl.querySelector(".ut-cell--seq")?.textContent?.trim());
    expect(seqCells).toEqual(["6", "7", "8", "9", "10"]);

    // Filter resets back to page 1 by default (resetPage.filter = true)
    grid.setFilter("group", { type: "select", selectedValues: ["A"] });
    expect(grid.getDisplayData().length).toBe(6);
    expect(grid.getPagination()).toMatchObject({
      currentPage: 1,
      total: 6,
      pageCount: 2,
    });

    // Go to page 2, then test custom resetPage: { filter: false }
    grid.setPagination({ currentPage: 2, resetPage: { filter: false } });
    expect(grid.getPagination().currentPage).toBe(2);
    grid.clearFilters();
    // Stays on page 2 because resetPage.filter is false
    expect(grid.getPagination().currentPage).toBe(2);
    expect(grid.getDisplayData().length).toBe(12);

    // Context-menu sort (toggleSortColumn) also honors resetPage.sort = true
    grid.setPagination({ currentPage: 2, resetPage: { sort: true } });
    expect(grid.getPagination().currentPage).toBe(2);
    const headerCell = host.querySelector<HTMLElement>(".ut-header-cell[data-col-id='name']")!;
    headerCell.dispatchEvent(new MouseEvent("contextmenu", { bubbles: true, cancelable: true }));
    const sortAscItem = document.querySelector<HTMLElement>(
      ".ut-context-item[data-menu-item-id='sort-asc']",
    );
    expect(sortAscItem).not.toBeNull();
    sortAscItem!.click();
    expect(grid.getPagination().currentPage).toBe(1);
    expect(events[events.length - 1]).toEqual({ currentPage: 1, pageSize: 5, reason: "reset" });

    // Clicking the same sort direction again is a no-op (no spurious page reset or event)
    grid.setPagination({ currentPage: 2 });
    const prevEventCount = events.length;
    headerCell.dispatchEvent(new MouseEvent("contextmenu", { bubbles: true, cancelable: true }));
    document
      .querySelector<HTMLElement>(".ut-context-item[data-menu-item-id='sort-asc']")!
      .click();
    expect(grid.getPagination().currentPage).toBe(2);
    expect(events.length).toBe(prevEventCount);

    // Server pagination mode: local sort/filter (without remoteSort/remoteFilter) must NOT reset currentPage
    // because no server reload happens; enabling remoteSort allows resetPage.sort to reset back to page 1.
    grid.setPagination({ mode: "server", currentPage: 2, total: 20, resetPage: { sort: true, filter: true } });
    headerCell.dispatchEvent(new MouseEvent("contextmenu", { bubbles: true, cancelable: true }));
    document
      .querySelector<HTMLElement>(".ut-context-item[data-menu-item-id='sort-desc']")!
      .click();
    expect(grid.getPagination().currentPage).toBe(2);

    grid.setFilter("group", { type: "select", selectedValues: ["A"] });
    expect(grid.getPagination().currentPage).toBe(2);

    grid.setRemoteMode?.({ remoteSort: true });
    headerCell.dispatchEvent(new MouseEvent("contextmenu", { bubbles: true, cancelable: true }));
    document
      .querySelector<HTMLElement>(".ut-context-item[data-menu-item-id='sort-asc']")!
      .click();
    expect(grid.getPagination().currentPage).toBe(1);
    expect(events[events.length - 1]).toEqual({ currentPage: 1, pageSize: 5, reason: "reset" });

    grid.destroy();
    host.remove();
  });

  it("applies GPU sticky-bottom offset to pagination wrap and lifts sticky X-scrollbar above it", () => {
    const host = createHost(400, 500);
    const grid = createGrid<ItemRow>(host, {
      rowKey: "id",
      height: "auto",
      stickyHeader: true,
      pagination: {
        mode: "client",
        pageSize: 10,
        sticky: { offsetBottom: 12 },
      },
      columns: [
        { field: "id", title: "ID", width: 500 },
        { field: "name", title: "Name", width: 600 },
        { field: "group", title: "Group", width: 500 },
      ],
      data: makeRows(10),
    });

    const rootEl = host.querySelector<HTMLElement>(".ut-root")!;
    const wrapEl = host.querySelector<HTMLElement>(".ut-pagination-wrap")!;
    const scrollbarXEl = host.querySelector<HTMLElement>(".ut-scrollbar--x")!;

    // Mock geometry: window.innerHeight = 600, rootEl extends from top=100 to bottom=800 (overflows by 200 + 12 = 212px)
    Object.defineProperty(window, "innerHeight", { configurable: true, value: 600 });
    Object.defineProperty(rootEl, "offsetWidth", { configurable: true, value: 400 });
    Object.defineProperty(rootEl, "offsetHeight", { configurable: true, value: 700 });
    Object.defineProperty(rootEl, "clientHeight", { configurable: true, value: 700 });
    Object.defineProperty(rootEl, "clientTop", { configurable: true, value: 0 });
    rootEl.getBoundingClientRect = () =>
      ({
        top: 100,
        bottom: 800,
        left: 0,
        right: 400,
        width: 400,
        height: 700,
        x: 0,
        y: 100,
        toJSON: () => ({}),
      }) as DOMRect;

    window.dispatchEvent(new Event("scroll"));

    expect(wrapEl.classList.contains("is-sticky")).toBe(true);
    expect(wrapEl.classList.contains("is-native-sticky")).toBe(true);
    expect(wrapEl.style.transform).toBe("");
    expect(wrapEl.style.getPropertyValue("--ut-pg-sticky-bottom")).toBe("12px");
    expect(scrollbarXEl.classList.contains("is-sticky")).toBe(true);
    const xBottomPx = parseFloat(scrollbarXEl.style.bottom || "0");
    expect(xBottomPx).toBeGreaterThanOrEqual(212 + 40);

    grid.destroy();
    host.remove();
  });

  it("supports Vue props-driven api + lazy searchInfo read on reload + loading sync + totalField + requestSeq race guard + #pagination slot", async () => {
    const mountHost = createHost(640, 360);
    const receivedParams: UTableFetchParams[] = [];

    const deferred: { resolve: ((val: unknown) => void) | null } = { resolve: null };
    let callIdx = 0;

    const api = vi.fn((params: UTableFetchParams) => {
      receivedParams.push({ ...params });
      callIdx += 1;
      const myCall = callIdx;
      // Call #2 is intentionally slow to test loading sync and race-condition guard against Call #3
      if (myCall === 2) {
        return new Promise((resolve) => {
          deferred.resolve = resolve;
        });
      }
      const page = params.currentPage ?? 1;
      const size = params.pageSize ?? 5;
      return Promise.resolve({
        data: {
          records: makeRows(size).map((r) => ({
            ...r,
            id: (page - 1) * size + r.id,
            name: `P${page}-${params.keyword ?? ""}-${r.id}`,
          })),
        },
        meta: { total: 30 },
      });
    });

    const searchInfo = ref<{ keyword: string }>({ keyword: "init" });
    const tableRef = shallowRef<{ tableApi: ReturnType<typeof useTable<ItemRow>>[1] } | null>(null);

    const App = defineComponent({
      setup() {
        return () =>
          h(
            UTable,
            {
              ref: tableRef,
              rowKey: "id",
              height: 300,
              api,
              searchInfo: searchInfo.value,
              totalField: "meta.total",
              pagination: { pageSize: 5 },
              columns: [{ field: "name", title: "Name", width: 200 }],
            },
            {
              pagination: (slotProps: {
                currentPage: number;
                total: number;
                setPage: (p: number) => void;
              }) =>
                h("div", { class: "custom-pg-slot" }, [
                  h("span", { class: "custom-pg-info" }, `${slotProps.currentPage}/${slotProps.total}`),
                  h(
                    "button",
                    {
                      class: "custom-pg-go2",
                      onClick: () => slotProps.setPage(2),
                    },
                    "Go 2",
                  ),
                ]),
            },
          );
      },
    });

    const app = createApp(App);
    app.mount(mountHost);
    await flush();

    // Built-in bar hidden, custom slot teleported into .ut-pagination-custom
    const builtinBar = mountHost.querySelector<HTMLElement>(".ut-pagination");
    expect(builtinBar?.style.display).toBe("none");
    expect(mountHost.querySelector(".ut-pagination-custom .custom-pg-info")?.textContent).toBe(
      "1/30",
    );
    expect(receivedParams[0]).toMatchObject({ currentPage: 1, pageSize: 5, keyword: "init" });
    expect(tableRef.value?.tableApi.loading.value).toBe(false);
    expect(tableRef.value?.tableApi.getGrid()?.isLoading()).toBe(false);

    // Trigger page 2 via custom slot (call #2 -> slow pending promise)
    mountHost.querySelector<HTMLButtonElement>(".custom-pg-go2")!.click();
    await flush();
    expect(receivedParams[1]).toMatchObject({ currentPage: 2, pageSize: 5, keyword: "init" });
    expect(tableRef.value?.tableApi.loading.value).toBe(true);
    expect(tableRef.value?.tableApi.getGrid()?.isLoading()).toBe(true);

    // Mutating searchInfo alone must NOT trigger an automatic request (no deep watch)
    searchInfo.value = { keyword: "fresh" };
    await flush();
    expect(receivedParams.length).toBe(2);

    // Explicitly call reload({ resetPage: true }) -> lazily reads latest props.searchInfo
    const reloadPromise = tableRef.value?.tableApi.reload(undefined, { resetPage: true });
    await reloadPromise;
    expect(receivedParams[2]).toMatchObject({ currentPage: 1, pageSize: 5, keyword: "fresh" });
    expect(tableRef.value?.tableApi.getData()[0]?.name).toBe("P1-fresh-1");
    expect(tableRef.value?.tableApi.loading.value).toBe(false);
    expect(tableRef.value?.tableApi.getGrid()?.isLoading()).toBe(false);

    // Now resolve the stale call #2 -> must be ignored by requestSeq guard!
    deferred.resolve?.({
      data: { records: [{ id: 999, name: "STALE-DATA", group: "Z" }] },
      meta: { total: 999 },
    });
    await flush();
    expect(tableRef.value?.tableApi.getData()[0]?.name).toBe("P1-fresh-1");
    expect(tableRef.value?.tableApi.getPagination().total).toBe(30);

    // Test reload() default (resetPage.reload = false) vs explicit { resetPage: true }
    tableRef.value?.tableApi.setPagination({ currentPage: 3 });
    await tableRef.value?.tableApi.reload();
    expect(receivedParams[3]).toMatchObject({ currentPage: 3, pageSize: 5 });

    await tableRef.value?.tableApi.reload(undefined, { resetPage: true });
    expect(receivedParams[4]).toMatchObject({ currentPage: 1, pageSize: 5 });

    app.unmount();
    mountHost.remove();
  });

  it("preserves user-selected pageSize/currentPage across parent re-renders with inline pagination prop", async () => {
    const mountHost = createHost(640, 360);
    const parentTick = ref(0);
    const pageSizeProp = ref(5);
    const tableRef = shallowRef<{ tableApi: ReturnType<typeof useTable<ItemRow>>[1] } | null>(null);

    const App = defineComponent({
      setup() {
        return () =>
          h("div", { "data-tick": String(parentTick.value) }, [
            h(UTable, {
              ref: tableRef,
              rowKey: "id",
              height: 300,
              data: makeRows(20) as unknown as Record<string, unknown>[],
              pagination: { mode: "client", pageSize: pageSizeProp.value, sticky: true },
              columns: [{ field: "name", title: "Name", width: 200 }],
            }),
          ]);
      },
    });

    const app = createApp(App);
    app.mount(mountHost);
    await flush();

    // User switches to pageSize=10 and page=2
    tableRef.value?.tableApi.setPagination({ pageSize: 10, currentPage: 2 });
    expect(tableRef.value?.tableApi.getPagination()).toMatchObject({
      pageSize: 10,
      currentPage: 2,
    });

    // Parent re-renders creating a fresh inline pagination object with identical values
    parentTick.value += 1;
    await flush();
    expect(tableRef.value?.tableApi.getPagination()).toMatchObject({
      pageSize: 10,
      currentPage: 2,
    });

    // Parent explicitly changes pageSize prop -> applies only the changed field
    pageSizeProp.value = 20;
    await flush();
    expect(tableRef.value?.tableApi.getPagination().pageSize).toBe(20);

    app.unmount();
    mountHost.remove();
  });

  it("auto-switches to the failing page in client pagination mode during validate() and shows error tooltip", async () => {
    const host = createHost(640, 360);
    const rows = makeRows(10);
    rows[7]!.name = "";
    const pageEvents: number[] = [];

    const grid = createGrid<ItemRow>(host, {
      rowKey: "id",
      height: 320,
      pagination: { mode: "client", pageSize: 5 },
      rowSchema: (row) => (row.name ? null : { name: "名称必填" }),
      columns: [{ field: "name", title: "Name", width: 200 }],
      data: rows,
    });
    grid.on("page-change", (p) => pageEvents.push(p.currentPage));

    expect(grid.getPagination().currentPage).toBe(1);
    const errs = await grid.validate(undefined, { scrollToError: true, showTooltip: true });
    expect(errs).not.toBeNull();
    expect(grid.getPagination().currentPage).toBe(2);
    expect(pageEvents).toContain(2);
    expect(document.body.querySelector(".ut-error-tooltip")?.textContent).toContain("名称必填");

    grid.destroy();
    host.remove();
  });

  it("lifts statusBar and sticky X-scrollbar synchronously above sticky pagination wrap", () => {
    const host = createHost(400, 500);
    const grid = createGrid<ItemRow>(host, {
      rowKey: "id",
      height: "auto",
      stickyHeader: true,
      statusBar: true,
      pagination: {
        mode: "client",
        pageSize: 10,
        sticky: { offsetBottom: 12 },
      },
      columns: [
        { field: "id", title: "ID", width: 500 },
        { field: "name", title: "Name", width: 600 },
      ],
      data: makeRows(10),
    });

    const rootEl = host.querySelector<HTMLElement>(".ut-root")!;
    const wrapEl = host.querySelector<HTMLElement>(".ut-pagination-wrap")!;
    const statusEl = host.querySelector<HTMLElement>(".ut-status-bar")!;
    const scrollbarXEl = host.querySelector<HTMLElement>(".ut-scrollbar--x")!;

    Object.defineProperty(window, "innerHeight", { configurable: true, value: 600 });
    Object.defineProperty(rootEl, "offsetWidth", { configurable: true, value: 400 });
    Object.defineProperty(rootEl, "offsetHeight", { configurable: true, value: 700 });
    Object.defineProperty(rootEl, "clientHeight", { configurable: true, value: 700 });
    Object.defineProperty(rootEl, "clientTop", { configurable: true, value: 0 });
    rootEl.getBoundingClientRect = () =>
      ({
        top: 100,
        bottom: 800,
        left: 0,
        right: 400,
        width: 400,
        height: 700,
        x: 0,
        y: 100,
        toJSON: () => ({}),
      }) as DOMRect;

    window.dispatchEvent(new Event("scroll"));

    expect(wrapEl.classList.contains("is-sticky")).toBe(true);
    expect(statusEl.classList.contains("is-sticky")).toBe(true);
    expect(wrapEl.style.transform).toBe("translate3d(0, -212px, 0)");
    expect(statusEl.style.transform).toBe("translate3d(0, -212px, 0)");
    const xBottomPx = parseFloat(scrollbarXEl.style.bottom || "0");
    expect(xBottomPx).toBeGreaterThanOrEqual(212 + 40 + 32);

    grid.destroy();
    host.remove();
  });

  it("syncs dynamic stickyHeader and rebinds nested scroll host when toggling sticky mode in Vue", async () => {
    const outerHost = document.createElement("div");
    outerHost.className = "outer-scroll";
    outerHost.style.cssText = "width:640px;height:600px;overflow-y:auto;";
    document.body.appendChild(outerHost);

    const wrapRef = shallowRef<HTMLDivElement | null>(null);
    const stickyMode = ref(false);
    const rows = makeRows(20);

    const App = defineComponent({
      setup() {
        return () =>
          h(
            "div",
            {
              ref: wrapRef,
              class: "inner-scroll",
              style: stickyMode.value ? "overflow:auto;height:360px;" : "height:360px;",
            },
            [
              h(UTable, {
                rowKey: "id",
                rowHeight: 42,
                height: stickyMode.value ? "auto" : undefined,
                stickyHeader: stickyMode.value
                  ? { scrollContainer: () => wrapRef.value }
                  : undefined,
                data: rows as unknown as Record<string, unknown>[],
                pagination: { mode: "client", pageSize: 15, sticky: stickyMode.value },
                columns: [
                  { field: "id", title: "ID", width: 500 },
                  { field: "name", title: "Name", width: 600 },
                ],
              }),
            ],
          );
      },
    });

    const app = createApp(App);
    app.mount(outerHost);
    await flush();

    // Toggle stickyMode ON (mirrors VuePaginationScene button click)
    stickyMode.value = true;
    await flush();

    const wrapEl = wrapRef.value!;
    const rootEl = wrapEl.querySelector<HTMLElement>(".ut-root")!;
    const headerEl = wrapEl.querySelector<HTMLElement>(".ut-header")!;
    const pgWrapEl = wrapEl.querySelector<HTMLElement>(".ut-pagination-wrap")!;

    Object.defineProperty(window, "innerHeight", { configurable: true, value: 800 });
    Object.defineProperty(outerHost, "clientHeight", { configurable: true, value: 600 });
    Object.defineProperty(outerHost, "clientTop", { configurable: true, value: 0 });
    outerHost.getBoundingClientRect = () =>
      ({
        top: 50,
        bottom: 650,
        left: 0,
        right: 640,
        width: 640,
        height: 600,
        x: 0,
        y: 50,
        toJSON: () => ({}),
      }) as DOMRect;

    Object.defineProperty(wrapEl, "clientHeight", { configurable: true, value: 360 });
    Object.defineProperty(wrapEl, "clientTop", { configurable: true, value: 0 });
    wrapEl.getBoundingClientRect = () =>
      ({
        top: 100,
        bottom: 460,
        left: 0,
        right: 640,
        width: 640,
        height: 360,
        x: 0,
        y: 100,
        toJSON: () => ({}),
      }) as DOMRect;

    Object.defineProperty(rootEl, "offsetWidth", { configurable: true, value: 640 });
    Object.defineProperty(rootEl, "offsetHeight", { configurable: true, value: 722 });
    Object.defineProperty(rootEl, "clientHeight", { configurable: true, value: 720 });
    Object.defineProperty(rootEl, "clientTop", { configurable: true, value: 1 });
    // Simulates wrapEl scrolled down by 120px: root starts at 100 - 120 = -20 (innerTop = -19), ends at 702 (innerBottom = 701)
    rootEl.getBoundingClientRect = () =>
      ({
        top: -20,
        bottom: 702,
        left: 0,
        right: 640,
        width: 640,
        height: 722,
        x: 0,
        y: -20,
        toJSON: () => ({}),
      }) as DOMRect;

    wrapEl.dispatchEvent(new Event("scroll"));

    // Header should stick flush to wrapEl top without 1px border gap: 100 - (-20 + 1) = 119px
    expect(headerEl.classList.contains("is-page-sticky")).toBe(true);
    expect(headerEl.style.transform).toBe("translate3d(0, 119px, 0)");
    // Pagination wrap uses native position: sticky when no statusBar or intermediate overflow:hidden ancestor exists
    expect(pgWrapEl.classList.contains("is-sticky")).toBe(true);
    expect(pgWrapEl.classList.contains("is-native-sticky")).toBe(true);
    expect(pgWrapEl.style.transform).toBe("");

    // Switching page while scrolled down in height: "auto" mode must auto-scroll wrapEl back to top
    wrapEl.scrollTop = 120;
    const page2Btn = Array.from(wrapEl.querySelectorAll<HTMLButtonElement>(".ut-pagination-btn")).find(
      (b) => b.textContent?.trim() === "2",
    );
    expect(page2Btn).toBeTruthy();
    page2Btn!.click();
    await flush();
    expect(wrapEl.scrollTop).toBe(0);

    // At the very bottom (paginationBottomInset === 0), X-scrollbar should release .is-sticky along with pagination
    const scrollbarXEl = wrapEl.querySelector<HTMLElement>(".ut-scrollbar--x")!;
    expect(scrollbarXEl.classList.contains("is-sticky")).toBe(true);
    rootEl.getBoundingClientRect = () =>
      ({
        top: -262,
        bottom: 460,
        left: 0,
        right: 640,
        width: 640,
        height: 722,
        x: 0,
        y: -262,
        toJSON: () => ({}),
      }) as DOMRect;
    wrapEl.dispatchEvent(new Event("scroll"));
    expect(pgWrapEl.classList.contains("is-sticky")).toBe(false);
    expect(scrollbarXEl.classList.contains("is-sticky")).toBe(false);

    // Toggle stickyMode OFF -> transforms and sticky classes must be cleared
    stickyMode.value = false;
    await flush();

    expect(headerEl.classList.contains("is-page-sticky")).toBe(false);
    expect(headerEl.style.transform).toBe("");
    expect(pgWrapEl.classList.contains("is-sticky")).toBe(false);
    expect(pgWrapEl.classList.contains("is-native-sticky")).toBe(false);
    expect(pgWrapEl.style.transform).toBe("");
    expect(pgWrapEl.style.getPropertyValue("--ut-pg-sticky-bottom")).toBe("");
    expect(scrollbarXEl.classList.contains("is-sticky")).toBe(false);

    app.unmount();
    outerHost.remove();
  });

  it("leaves data-theme-locked unset when theme is omitted and propagates lock to size menu on explicit theme", () => {
    const host1 = createHost();
    const g1 = createGrid(host1, {
      columns: [
        { field: "id", title: "ID", width: 80 },
        { field: "name", title: "Name", width: 140 },
      ],
      data: makeRows(30),
      rowKey: "id",
      pagination: { mode: "client", pageSize: 10 },
    });
    const root1 = host1.querySelector<HTMLElement>(".ut-root")!;
    expect(root1.dataset.theme).toBe("light");
    expect(root1.dataset.themeLocked).toBeUndefined();

    // 打开每页条数下拉菜单：未显式锁定主题时不带 data-theme-locked，允许 html.dark 自动生效
    const trigger1 = host1.querySelector<HTMLButtonElement>(".ut-pagination-sizes")!;
    trigger1.click();
    const menu1 = document.querySelector<HTMLElement>(".ut-pagination-size-menu")!;
    expect(menu1).toBeTruthy();
    expect(menu1.dataset.themeLocked).toBeUndefined();
    trigger1.click();

    // 显式调用 setTheme("light") 后锁定主题，并透传到下拉菜单
    g1.setTheme("light");
    expect(root1.dataset.themeLocked).toBe("1");
    trigger1.click();
    const menu2 = document.querySelector<HTMLElement>(".ut-pagination-size-menu")!;
    expect(menu2.dataset.themeLocked).toBe("1");
    g1.destroy();
    host1.remove();
  });

  it("syncs sticky pagination in the same scroll tick before viewport render and re-syncs when onExternalViewportChange changes auto body height (deltaH !== 0)", () => {
    const observedRowCallbacks = new Map<Element, ResizeObserverCallback>();
    const OriginalResizeObserver = globalThis.ResizeObserver;

    class MockResizeObserver {
      private cb: ResizeObserverCallback;
      constructor(cb: ResizeObserverCallback) {
        this.cb = cb;
      }
      observe(target: Element) {
        observedRowCallbacks.set(target, this.cb);
      }
      unobserve(target: Element) {
        observedRowCallbacks.delete(target);
      }
      disconnect() {
        for (const [el, cb] of observedRowCallbacks.entries()) {
          if (cb === this.cb) observedRowCallbacks.delete(el);
        }
      }
    }

    globalThis.ResizeObserver = MockResizeObserver as unknown as typeof ResizeObserver;
    const scrollHost = document.createElement("div");
    scrollHost.style.cssText = "width:640px;height:300px;overflow-y:auto;";
    Object.defineProperty(scrollHost, "clientHeight", { configurable: true, value: 300 });
    Object.defineProperty(scrollHost, "clientTop", { configurable: true, value: 0 });
    scrollHost.getBoundingClientRect = () =>
      ({
        top: 100,
        bottom: 400,
        left: 0,
        right: 640,
        width: 640,
        height: 300,
        x: 0,
        y: 100,
        toJSON: () => ({}),
      }) as DOMRect;
    // 包裹一层中间 overflow: hidden 祖先，以在 translate3d 降级路径上验证同帧同步与 deltaH 增量补偿
    const clipWrap = document.createElement("div");
    clipWrap.style.cssText = "overflow-x:hidden;overflow-y:hidden;";
    Object.defineProperty(clipWrap, "clientHeight", { configurable: true, value: 300 });
    Object.defineProperty(clipWrap, "clientTop", { configurable: true, value: 0 });
    clipWrap.getBoundingClientRect = () =>
      ({
        top: 100,
        bottom: 400,
        left: 0,
        right: 640,
        width: 640,
        height: 300,
        x: 0,
        y: 100,
        toJSON: () => ({}),
      }) as DOMRect;
    const host = document.createElement("div");
    clipWrap.appendChild(host);
    scrollHost.appendChild(clipWrap);
    document.body.appendChild(scrollHost);

    try {
      let headerTransformDuringRender = "";
      let pgTransformDuringRender = "";
      let captureDuringRender = false;
      let headerElRef: HTMLElement | null = null;
      let pgWrapElRef: HTMLElement | null = null;

      const grid = createGrid<ItemRow>(host, {
        rowKey: "id",
        height: "auto",
        rowHeight: "auto",
        stickyHeader: { scrollContainer: scrollHost },
        pagination: {
          mode: "client",
          pageSize: 30,
          sticky: { offsetBottom: 10 },
        },
        columns: [
          {
            field: "name",
            title: "Name",
            width: 300,
            cellRenderer: {
              mount(el, params) {
                el.textContent = String(params.value ?? "");
                if (captureDuringRender && headerElRef && pgWrapElRef) {
                  headerTransformDuringRender = headerElRef.style.transform;
                  pgTransformDuringRender = pgWrapElRef.style.transform;
                }
              },
              update(el, params) {
                el.textContent = String(params.value ?? "");
                if (captureDuringRender && headerElRef && pgWrapElRef) {
                  headerTransformDuringRender = headerElRef.style.transform;
                  pgTransformDuringRender = pgWrapElRef.style.transform;
                }
              },
              reuseOnRecycle: true,
            },
          },
          { field: "group", title: "Group", width: 300 },
        ],
        data: makeRows(30),
      });

      const rootEl = host.querySelector<HTMLElement>(".ut-root")!;
      const bodyEl = host.querySelector<HTMLElement>(".ut-body")!;
      const headerEl = host.querySelector<HTMLElement>(".ut-header")!;
      const pgWrapEl = host.querySelector<HTMLElement>(".ut-pagination-wrap")!;
      headerElRef = headerEl;
      pgWrapElRef = pgWrapEl;

      Object.defineProperty(rootEl, "offsetWidth", { configurable: true, value: 640 });
      Object.defineProperty(rootEl, "offsetHeight", { configurable: true, value: 1280 });
      Object.defineProperty(rootEl, "clientHeight", { configurable: true, value: 1280 });
      Object.defineProperty(rootEl, "clientTop", { configurable: true, value: 0 });
      Object.defineProperty(bodyEl, "offsetHeight", { configurable: true, value: 1200 });

      let rootTop = 100;
      const syncMockRects = () => {
        rootEl.getBoundingClientRect = () =>
          ({
            top: rootTop,
            bottom: rootTop + 1280,
            left: 0,
            right: 640,
            width: 640,
            height: 1280,
            x: 0,
            y: rootTop,
            toJSON: () => ({}),
          }) as DOMRect;
        bodyEl.getBoundingClientRect = () =>
          ({
            top: rootTop + 40,
            bottom: rootTop + 1240,
            left: 0,
            right: 640,
            width: 640,
            height: 1200,
            x: 0,
            y: rootTop + 40,
            toJSON: () => ({}),
          }) as DOMRect;
      };

      // 初始同步一次（rootTop = 100 -> stickyTop = 0, pgInset = (1380 - (400 - 10)) = 990）
      syncMockRects();
      scrollHost.dispatchEvent(new Event("scroll"));
      expect(headerEl.style.transform).toBe("");
      expect(pgWrapEl.style.transform).toBe("translate3d(0, -990px, 0)");

      // 1. 同帧优先同步验证：常规滚速向下滚 120px（rootTop = -20 -> stickyTop = 120, pgInset = 870）
      //    在 onExternalViewportChange 驱动行渲染执行时，吸顶表头与吸底分页均已同帧更新到位
      rootTop = -20;
      syncMockRects();
      captureDuringRender = true;
      scrollHost.dispatchEvent(new Event("scroll"));
      captureDuringRender = false;

      expect(headerTransformDuringRender).toBe("translate3d(0, 120px, 0)");
      expect(pgTransformDuringRender).toBe("translate3d(0, -870px, 0)");
      expect(headerEl.style.transform).toBe("translate3d(0, 120px, 0)");
      expect(pgWrapEl.style.transform).toBe("translate3d(0, -870px, 0)");

      // 2. deltaH !== 0 场景：动态行高测量使 virtualHeight 增加 +60px（scheduleRender 尚未执行 rAF），
      //    紧接着触发 scroll 产生 onExternalViewportChange -> renderSync() 发生 deltaH = +60，
      //    验证吸底分页不会因 stickyBarsSyncedInTick 漏掉二次同步，立即叠加 +60px 偏移
      const visibleRow = Array.from(host.querySelectorAll<HTMLElement>(".ut-body .ut-row")).find(
        (el) => el.style.display !== "none",
      )!;
      expect(visibleRow).toBeDefined();
      const rowCb = observedRowCallbacks.get(visibleRow);
      expect(rowCb).toBeDefined();
      rowCb!(
        [
          {
            target: visibleRow,
            borderBoxSize: [{ blockSize: 100, inlineSize: 640 }],
            contentBoxSize: [{ blockSize: 100, inlineSize: 640 }],
            devicePixelContentBoxSize: [{ blockSize: 100, inlineSize: 640 }],
            contentRect: {
              width: 640,
              height: 100,
              top: 0,
              left: 0,
              right: 640,
              bottom: 100,
              x: 0,
              y: 0,
              toJSON: () => ({}),
            },
          } as unknown as ResizeObserverEntry,
        ],
        {} as ResizeObserver,
      );

      // 在下一次 scroll 事件中（rootTop = -140 -> 基础 pgInset = 750，加上 deltaH = +60 -> 最终应为 810px）
      rootTop = -140;
      syncMockRects();
      scrollHost.dispatchEvent(new Event("scroll"));

      expect(bodyEl.style.height).toBe("1260px");
      expect(headerEl.style.transform).toBe("translate3d(0, 240px, 0)");
      expect(pgWrapEl.style.transform).toBe("translate3d(0, -810px, 0)");

      grid.destroy();
    } finally {
      globalThis.ResizeObserver = OriginalResizeObserver;
      scrollHost.remove();
    }
  });

  it("enables native CSS position: sticky pagination with offsetBottom var, falls back to translate3d on overflow:hidden / statusBar / scaleY!==1, and cleans up on exit", () => {
    const origInnerHeight = window.innerHeight;
    Object.defineProperty(window, "innerHeight", { configurable: true, value: 600 });

    const mockRootRect = (
      rootEl: HTMLElement,
      opts: { top: number; height: number; offsetHeight?: number; width?: number },
    ) => {
      const w = opts.width ?? 400;
      const offH = opts.offsetHeight ?? opts.height;
      Object.defineProperty(rootEl, "offsetWidth", { configurable: true, value: w });
      Object.defineProperty(rootEl, "offsetHeight", { configurable: true, value: offH });
      Object.defineProperty(rootEl, "clientHeight", { configurable: true, value: offH });
      Object.defineProperty(rootEl, "clientTop", { configurable: true, value: 0 });
      rootEl.getBoundingClientRect = () =>
        ({
          top: opts.top,
          bottom: opts.top + opts.height,
          left: 0,
          right: w,
          width: w,
          height: opts.height,
          x: 0,
          y: opts.top,
          toJSON: () => ({}),
        }) as DOMRect;
    };

    try {
      // 1. 满足条件（支持 overflow: clip、无中间 overflow: hidden 祖先、无 statusBar、scaleY === 1）
      //    -> 启用原生 .is-native-sticky，transform === ""，写入 --ut-pg-sticky-bottom
      const host1 = createHost(400, 500);
      const g1 = createGrid<ItemRow>(host1, {
        rowKey: "id",
        height: "auto",
        stickyHeader: true,
        pagination: {
          mode: "client",
          pageSize: 10,
          sticky: { offsetBottom: 16 },
        },
        columns: [
          { field: "id", title: "ID", width: 200 },
          { field: "name", title: "Name", width: 200 },
        ],
        data: makeRows(20),
      });
      const root1 = host1.querySelector<HTMLElement>(".ut-root")!;
      const wrap1 = host1.querySelector<HTMLElement>(".ut-pagination-wrap")!;
      mockRootRect(root1, { top: 100, height: 700 });
      window.dispatchEvent(new Event("scroll"));

      expect(wrap1.classList.contains("is-native-sticky")).toBe(true);
      expect(wrap1.classList.contains("is-sticky")).toBe(true);
      expect(wrap1.style.transform).toBe("");
      expect(wrap1.style.getPropertyValue("--ut-pg-sticky-bottom")).toBe("16px");

      // 滚动至表格底部不再溢出视口 -> 退出吸底阴影态，仍保持零 transform
      mockRootRect(root1, { top: -200, height: 700 });
      window.dispatchEvent(new Event("scroll"));
      expect(wrap1.classList.contains("is-sticky")).toBe(false);
      expect(wrap1.style.transform).toBe("");

      // 再次吸底后通过 hideOnSinglePage 隐藏分页条 -> 彻底清理类名与 CSS 变量
      mockRootRect(root1, { top: 100, height: 700 });
      window.dispatchEvent(new Event("scroll"));
      expect(wrap1.classList.contains("is-sticky")).toBe(true);
      g1.setPagination({ hideOnSinglePage: true, pageSize: 50 });
      expect(wrap1.style.display).toBe("none");
      expect(wrap1.classList.contains("is-sticky")).toBe(false);
      expect(wrap1.classList.contains("is-native-sticky")).toBe(false);
      expect(wrap1.style.transform).toBe("");
      expect(wrap1.style.getPropertyValue("--ut-pg-sticky-bottom")).toBe("");

      // 恢复分页后显式关闭 sticky -> 同样彻底清理类名与样式
      g1.setPagination({ hideOnSinglePage: false, pageSize: 10, sticky: { offsetBottom: 16 } });
      window.dispatchEvent(new Event("scroll"));
      expect(wrap1.classList.contains("is-native-sticky")).toBe(true);
      g1.setPagination({ sticky: false });
      expect(wrap1.classList.contains("is-sticky")).toBe(false);
      expect(wrap1.classList.contains("is-native-sticky")).toBe(false);
      expect(wrap1.style.transform).toBe("");
      expect(wrap1.style.getPropertyValue("--ut-pg-sticky-bottom")).toBe("");
      g1.destroy();
      host1.remove();

      // 2. 存在中间 overflow: hidden 祖先 -> 自动降级为 translate3d
      const scrollHost = document.createElement("div");
      scrollHost.style.cssText = "width:400px;height:400px;overflow-y:auto;";
      Object.defineProperty(scrollHost, "clientHeight", { configurable: true, value: 400 });
      Object.defineProperty(scrollHost, "clientTop", { configurable: true, value: 0 });
      scrollHost.getBoundingClientRect = () => new DOMRect(0, 0, 400, 400);

      const hiddenAncestor = document.createElement("div");
      hiddenAncestor.style.cssText = "overflow-x:hidden;overflow-y:hidden;";
      Object.defineProperty(hiddenAncestor, "clientHeight", { configurable: true, value: 400 });
      Object.defineProperty(hiddenAncestor, "clientTop", { configurable: true, value: 0 });
      hiddenAncestor.getBoundingClientRect = () => new DOMRect(0, 0, 400, 400);

      const host2 = document.createElement("div");
      hiddenAncestor.appendChild(host2);
      scrollHost.appendChild(hiddenAncestor);
      document.body.appendChild(scrollHost);

      const g2 = createGrid<ItemRow>(host2, {
        rowKey: "id",
        height: "auto",
        stickyHeader: { scrollContainer: scrollHost },
        pagination: { mode: "client", pageSize: 10, sticky: { offsetBottom: 10 } },
        columns: [{ field: "name", title: "Name", width: 200 }],
        data: makeRows(20),
      });
      const root2 = host2.querySelector<HTMLElement>(".ut-root")!;
      const wrap2 = host2.querySelector<HTMLElement>(".ut-pagination-wrap")!;
      mockRootRect(root2, { top: 0, height: 600 });
      scrollHost.dispatchEvent(new Event("scroll"));

      expect(wrap2.classList.contains("is-native-sticky")).toBe(false);
      expect(wrap2.classList.contains("is-sticky")).toBe(true);
      expect(wrap2.style.transform).toBe("translate3d(0, -210px, 0)");
      expect(wrap2.style.getPropertyValue("--ut-pg-sticky-bottom")).toBe("");
      g2.destroy();
      scrollHost.remove();

      // 3. 存在 statusBar -> 自动降级为 translate3d（保持与 statusBar 同步抬升）
      const host3 = createHost(400, 500);
      const g3 = createGrid<ItemRow>(host3, {
        rowKey: "id",
        height: "auto",
        stickyHeader: true,
        statusBar: true,
        pagination: { mode: "client", pageSize: 10, sticky: { offsetBottom: 12 } },
        columns: [{ field: "name", title: "Name", width: 200 }],
        data: makeRows(20),
      });
      const root3 = host3.querySelector<HTMLElement>(".ut-root")!;
      const wrap3 = host3.querySelector<HTMLElement>(".ut-pagination-wrap")!;
      mockRootRect(root3, { top: 100, height: 700 });
      window.dispatchEvent(new Event("scroll"));

      expect(wrap3.classList.contains("is-native-sticky")).toBe(false);
      expect(wrap3.classList.contains("is-sticky")).toBe(true);
      expect(wrap3.style.transform).toBe("translate3d(0, -212px, 0)");
      expect(wrap3.style.getPropertyValue("--ut-pg-sticky-bottom")).toBe("");
      g3.destroy();
      host3.remove();

      // 4. CSS 缩放 scaleY !== 1（rect.height !== offsetHeight）-> 自动降级为 translate3d
      const host4 = createHost(400, 500);
      const g4 = createGrid<ItemRow>(host4, {
        rowKey: "id",
        height: "auto",
        stickyHeader: true,
        pagination: { mode: "client", pageSize: 10, sticky: { offsetBottom: 8 } },
        columns: [{ field: "name", title: "Name", width: 200 }],
        data: makeRows(20),
      });
      const root4 = host4.querySelector<HTMLElement>(".ut-root")!;
      const wrap4 = host4.querySelector<HTMLElement>(".ut-pagination-wrap")!;
      // offsetHeight = 700, bounding rect height = 560 => scaleY = 0.8 !== 1
      mockRootRect(root4, { top: 100, height: 560, offsetHeight: 700 });
      window.dispatchEvent(new Event("scroll"));

      expect(wrap4.classList.contains("is-native-sticky")).toBe(false);
      expect(wrap4.classList.contains("is-sticky")).toBe(true);
      expect(wrap4.style.transform).toMatch(/^translate3d\(0, -\d+px, 0\)$/);
      expect(wrap4.style.getPropertyValue("--ut-pg-sticky-bottom")).toBe("");
      g4.destroy();
      host4.remove();
    } finally {
      Object.defineProperty(window, "innerHeight", { configurable: true, value: origInnerHeight });
    }
  });
});

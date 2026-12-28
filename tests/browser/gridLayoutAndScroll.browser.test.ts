import { afterEach, describe, expect, it } from "vitest";
import { createGrid } from "../../src/dom";
import type { ColumnDef, GridInstance } from "../../src/core";

interface DemoRow {
  id: number;
  code: string;
  name: string;
  dept: string;
  note: string;
  score: number;
  salary: number;
  children?: DemoRow[];
}

const activeCleanups: Array<() => void> = [];

function createHost(width = 960, height?: number): HTMLDivElement {
  const host = document.createElement("div");
  host.style.width = `${width}px`;
  if (height !== undefined) {
    host.style.height = `${height}px`;
  }
  host.style.margin = "0";
  host.style.padding = "0";
  host.style.boxSizing = "border-box";
  document.body.style.margin = "0";
  document.body.appendChild(host);
  activeCleanups.push(() => {
    host.remove();
  });
  return host;
}

function registerGrid<T>(grid: GridInstance<T>): GridInstance<T> {
  activeCleanups.push(() => {
    grid.destroy();
  });
  return grid;
}

function nextFrames(count = 2): Promise<void> {
  return new Promise((resolve) => {
    let left = count;
    const tick = (): void => {
      left -= 1;
      if (left <= 0) resolve();
      else requestAnimationFrame(tick);
    };
    requestAnimationFrame(tick);
  });
}

function makeRows(count: number): DemoRow[] {
  const depts = ["平台架构", "前端体验", "数据智能", "风控合规"];
  return Array.from({ length: count }, (_, i) => ({
    id: i + 1,
    code: `EMP-${String(i + 1).padStart(4, "0")}`,
    name: `员工 ${i + 1}`,
    dept: depts[i % depts.length]!,
    note:
      i % 4 === 0
        ? `第 ${i + 1} 行长文本自适应换行测试：验证真实 ResizeObserver 测量高度与动态行高锚点稳定性，确保滚屏与重排零跳动。`
        : `常规摘要 ${i + 1}`,
    score: 60 + ((i * 7) % 41),
    salary: 12000 + (i % 15) * 1500,
  }));
}

afterEach(() => {
  while (activeCleanups.length > 0) {
    activeCleanups.pop()!();
  }
  document.body.innerHTML = "";
});

describe("UTable real-browser layout, virtualization & interaction (Chromium)", () => {
  it("aligns left/center/right fixed columns to 0px and keeps sticky zones pinned during horizontal scroll", async () => {
    const host = createHost(760);
    const cols: ColumnDef<DemoRow>[] = [
      { field: "code", title: "工号", width: 120, fixed: "left" },
      { field: "name", title: "姓名", width: 120, fixed: "left" },
      ...Array.from({ length: 12 }, (_, idx) => ({
        field: idx % 2 === 0 ? "dept" : "note",
        title: `滚动列 ${idx + 1}`,
        width: 140,
      })),
      { field: "salary", title: "月薪", width: 110, fixed: "right" },
    ];

    const grid = registerGrid(
      createGrid(host, {
        rowKey: "id",
        height: 360,
        rowHeight: 38,
        columns: cols,
        data: makeRows(80),
      }),
    );

    await nextFrames(3);

    const root = host.querySelector<HTMLElement>(".ut-root")!;
    const viewport = host.querySelector<HTMLElement>(".ut-viewport")!;
    const row0 = host.querySelector<HTMLElement>('.ut-body .ut-row[data-row-index="0"]')!;
    expect(row0).toBeTruthy();

    const headerCode = host.querySelector<HTMLElement>('.ut-header-cell[data-col-id="code"]')!;
    const bodyCode = row0.querySelector<HTMLElement>('.ut-cell[data-col-id="code"]')!;
    const headerSalary = host.querySelector<HTMLElement>('.ut-header-cell[data-col-id="salary"]')!;
    const bodySalary = row0.querySelector<HTMLElement>('.ut-cell[data-col-id="salary"]')!;

    const vpRect = viewport.getBoundingClientRect();
    expect(Math.abs(Math.round(headerCode.getBoundingClientRect().left) - Math.round(bodyCode.getBoundingClientRect().left))).toBe(0);
    expect(Math.abs(Math.round(headerCode.getBoundingClientRect().width) - Math.round(bodyCode.getBoundingClientRect().width))).toBe(0);
    expect(Math.abs(Math.round(headerSalary.getBoundingClientRect().right) - Math.round(bodySalary.getBoundingClientRect().right))).toBe(0);
    expect(Math.abs(Math.round(bodySalary.getBoundingClientRect().right) - Math.round(vpRect.right))).toBeLessThanOrEqual(1);

    // Scroll horizontally and verify fixed left/right columns stay pinned to viewport edges
    grid.setScrollPosition({ scrollLeft: 620 });
    await nextFrames(3);

    expect(root.classList.contains("is-scrolled-left")).toBe(true);
    const bodyCodeAfter = row0.querySelector<HTMLElement>('.ut-cell[data-col-id="code"]')!;
    const bodySalaryAfter = row0.querySelector<HTMLElement>('.ut-cell[data-col-id="salary"]')!;
    expect(Math.abs(Math.round(bodyCodeAfter.getBoundingClientRect().left) - Math.round(vpRect.left))).toBeLessThanOrEqual(1);
    expect(Math.abs(Math.round(bodySalaryAfter.getBoundingClientRect().right) - Math.round(vpRect.right))).toBeLessThanOrEqual(1);
  });

  it("measures dynamic row heights via real ResizeObserver and preserves anchor stability on expand/collapse", async () => {
    const host = createHost(640);
    const rows = makeRows(120);
    const grid = registerGrid(
      createGrid(host, {
        rowKey: "id",
        height: 360,
        rowHeight: "auto",
        fit: false,
        columns: [
          { type: "expand", title: "", width: 44 },
          { field: "code", title: "工号", width: 110 },
          { field: "note", title: "说明", width: 180, showOverflow: false },
          { field: "score", title: "评分", width: 90 },
        ],
        data: rows,
        expandable: {
          height: 84,
          renderer: {
            mount(el, { row }) {
              el.textContent = `展开详情：${row.name} - ${row.dept}`;
            },
          },
        },
      }),
    );

    await nextFrames(5);

    const row0 = host.querySelector<HTMLElement>('.ut-body .ut-row[data-row-index="0"]')!;
    const row1 = host.querySelector<HTMLElement>('.ut-body .ut-row[data-row-index="1"]')!;
    expect(row0.getBoundingClientRect().height).toBeGreaterThan(row1.getBoundingClientRect().height);

    // Scroll to middle, record target row's screen Y, expand it and verify anchor stays stationary
    grid.scrollToCell(40);
    await nextFrames(5);
    const rowBefore = host.querySelector<HTMLElement>('.ut-body .ut-row[data-row-key="40"]')!;
    expect(rowBefore).toBeTruthy();
    const topBefore = Math.round(rowBefore.getBoundingClientRect().top);

    grid.toggleRowExpand(40, true);
    await nextFrames(4);
    const rowAfter = host.querySelector<HTMLElement>('.ut-body .ut-row[data-row-key="40"]')!;
    expect(rowAfter).toBeTruthy();
    expect(Math.abs(Math.round(rowAfter.getBoundingClientRect().top) - topBefore)).toBeLessThanOrEqual(2);
    expect(host.querySelector(".ut-row--expand")).toBeTruthy();

    grid.toggleRowExpand(40, false);
    await nextFrames(4);
    expect(host.querySelector(".ut-row--expand")).toBeNull();
  });

  it("applies sticky header & sticky pagination in height:'auto' external scroll container", async () => {
    const scroller = createHost(820, 420);
    scroller.style.overflowY = "auto";
    scroller.style.position = "relative";

    const topSpacer = document.createElement("div");
    topSpacer.style.height = "180px";
    scroller.appendChild(topSpacer);

    const mountEl = document.createElement("div");
    scroller.appendChild(mountEl);

    const bottomSpacer = document.createElement("div");
    bottomSpacer.style.height = "300px";
    scroller.appendChild(bottomSpacer);

    registerGrid(
      createGrid(mountEl, {
        rowKey: "id",
        height: "auto",
        rowHeight: 40,
        stickyHeader: true,
        pagination: {
          mode: "client",
          pageSize: 40,
          sticky: true,
        },
        columns: [
          { field: "code", title: "工号", width: 140 },
          { field: "name", title: "姓名", width: 160 },
          { field: "dept", title: "部门", width: 180 },
          { field: "salary", title: "月薪", width: 140 },
        ],
        data: makeRows(120),
      }),
    );

    await nextFrames(4);

    // Scroll external container past the top spacer so table header must stick to top of scroller
    scroller.scrollTop = 420;
    scroller.dispatchEvent(new Event("scroll"));
    await nextFrames(4);

    const scrollerRect = scroller.getBoundingClientRect();
    const headerRect = mountEl.querySelector<HTMLElement>(".ut-header")!.getBoundingClientRect();
    const paginationRect = mountEl.querySelector<HTMLElement>(".ut-pagination")!.getBoundingClientRect();

    expect(Math.abs(Math.round(headerRect.top) - Math.round(scrollerRect.top))).toBeLessThanOrEqual(2);
    expect(Math.abs(Math.round(paginationRect.bottom) - Math.round(scrollerRect.bottom))).toBeLessThanOrEqual(2);
  });

  it("renders 3-zone merged span cells with 0px geometry alignment and range highlight", async () => {
    const host = createHost(820);
    registerGrid(
      createGrid(host, {
        rowKey: "id",
        height: 360,
        rowHeight: 38,
        rangeSelection: true,
        columns: [
          { field: "code", title: "工号", width: 120, fixed: "left" },
          { field: "name", title: "姓名", width: 140 },
          { field: "dept", title: "部门", width: 160 },
          { field: "score", title: "评分", width: 140 },
          { field: "salary", title: "月薪", width: 120, fixed: "right" },
        ],
        data: makeRows(30),
        spanMethod: ({ rowIndex, colId }) => {
          if (colId === "code" || colId === "dept" || colId === "salary") {
            if (rowIndex % 2 === 0) return { rowspan: 2, colspan: 1 };
            return { rowspan: 0, colspan: 0 };
          }
          return undefined;
        },
      }),
    );

    await nextFrames(3);

    const row0 = host.querySelector<HTMLElement>('.ut-body .ut-row[data-row-index="0"]')!;
    const spanLeft = host.querySelector<HTMLElement>('.ut-span-zone--left .ut-span-cell[data-row-index="0"]')!;
    const spanCenter = host.querySelector<HTMLElement>('.ut-span-zone--center .ut-span-cell[data-row-index="0"]')!;
    const spanRight = host.querySelector<HTMLElement>('.ut-span-zone--right .ut-span-cell[data-row-index="0"]')!;

    const fixedLeft = row0.querySelector<HTMLElement>(".ut-row-fixed-left")!;
    const fixedRight = row0.querySelector<HTMLElement>(".ut-row-fixed-right")!;
    const deptHeader = host.querySelector<HTMLElement>('.ut-header-cell[data-col-id="dept"]')!;

    expect(Math.round(spanLeft.getBoundingClientRect().height)).toBe(76);
    expect(Math.abs(Math.round(spanLeft.getBoundingClientRect().right) - Math.round(fixedLeft.getBoundingClientRect().right))).toBe(0);
    expect(Math.abs(Math.round(spanCenter.getBoundingClientRect().left) - Math.round(deptHeader.getBoundingClientRect().left))).toBe(0);
    expect(Math.abs(Math.round(spanCenter.getBoundingClientRect().width) - Math.round(deptHeader.getBoundingClientRect().width))).toBe(0);
    expect(Math.abs(Math.round(spanRight.getBoundingClientRect().left) - Math.round(fixedRight.getBoundingClientRect().left))).toBe(0);

    spanCenter.dispatchEvent(new MouseEvent("pointerdown", { bubbles: true, button: 0 }));
    window.dispatchEvent(new MouseEvent("pointerup", { bubbles: true }));
    await nextFrames(2);
    expect(spanCenter.classList.contains("is-in-range")).toBe(true);
  });

  it("supports appearance mutations, sorting/filtering/grouping/validation/undo-redo, and clean destroy", async () => {
    const host = createHost(820);
    const grid = registerGrid(
      createGrid(host, {
        rowKey: "id",
        height: 360,
        rowHeight: 38,
        stripe: false,
        border: "full",
        undoRedo: true,
        search: true,
        statusBar: true,
        selection: { defaultSelectedRowKeys: [1] },
        rowSchema: (row) => (row.score < 70 ? { score: "评分过低" } : null),
        columns: [
          { type: "checkbox", title: "", width: 44 },
          { field: "code", title: "工号", width: 120, sortable: true },
          { field: "dept", title: "部门", width: 140, filter: true },
          { field: "score", title: "评分", width: 110, sortable: true },
          {
            field: "salary",
            title: "月薪",
            width: 120,
            summary: (rows) => rows.reduce((acc, r) => acc + r.salary, 0),
          },
        ],
        showSummary: true,
        data: makeRows(40),
      }),
    );

    await nextFrames(3);
    const root = host.querySelector<HTMLElement>(".ut-root")!;

    // Appearance mutations
    grid.setTheme("dark");
    grid.setDensity("compact");
    grid.setStripe(true);
    grid.setBorder("none");
    grid.setShowHeader(false);
    await nextFrames(2);
    expect(root.dataset.theme).toBe("dark");
    expect(root.classList.contains("ut-density-compact")).toBe(true);
    expect(root.classList.contains("ut-border-none")).toBe(true);
    expect(root.classList.contains("ut-no-header")).toBe(true);
    grid.setShowHeader(true);

    // Filter + Sort + Grouping + Sticky Group Bar
    grid.setFilter("dept", { type: "select", selectedValues: ["平台架构", "前端体验"] });
    await nextFrames(2);
    expect(grid.getDisplayData().length).toBe(20);
    grid.clearFilters();
    await nextFrames(2);

    const scoreSortBtn = host.querySelector<HTMLElement>(
      ".ut-header-cell[data-col-id='score'] [data-ut-sort]",
    )!;
    expect(scoreSortBtn).not.toBeNull();
    scoreSortBtn.click();
    await nextFrames(2);
    expect(grid.getSorts()).toEqual([{ colId: "score", order: "asc" }]);
    const sortedAsc = grid.getDisplayData();
    expect(sortedAsc[0]!.score).toBeLessThanOrEqual(sortedAsc[sortedAsc.length - 1]!.score);
    // 连续点击两次恢复默认顺序（asc -> desc -> none）
    scoreSortBtn.click();
    scoreSortBtn.click();
    await nextFrames(2);
    expect(grid.getSorts()).toEqual([]);

    grid.setGrouping({ fields: ["dept"], stickyGroupHeader: true, defaultExpandAll: true });
    await nextFrames(3);
    expect(host.querySelectorAll(".ut-body .ut-group-bar").length).toBeGreaterThan(0);
    grid.setScrollPosition({ scrollTop: 120 });
    await nextFrames(2);
    expect(host.querySelector<HTMLElement>(".ut-sticky-group-bar")!.style.display).not.toBe("none");
    grid.setGrouping(null);
    await nextFrames(2);

    // Validation + Search + Replace + Undo/Redo
    const errors = await grid.validate();
    expect(errors).not.toBeNull();
    expect(errors!.get(1)).toEqual({ score: "评分过低" });
    await nextFrames(2);
    expect(
      host.querySelector(".ut-row[data-row-index='0'] .ut-cell[data-col-id='score'].is-invalid"),
    ).not.toBeNull();

    const searchRes = grid.find("EMP-0005");
    expect(searchRes.total).toBe(1);
    expect(grid.replaceActive("EMP-EDITED")).toBe(true);
    expect(grid.getDisplayData().find((r) => r.id === 5)?.code).toBe("EMP-EDITED");
    expect(grid.undo()).toBe(true);
    expect(grid.getDisplayData().find((r) => r.id === 5)?.code).toBe("EMP-0005");
    expect(grid.redo()).toBe(true);
    expect(grid.getDisplayData().find((r) => r.id === 5)?.code).toBe("EMP-EDITED");
    grid.closeSearch();

    // Maximize toggle + Destroy cleans root DOM
    grid.toggleMaximize(true);
    await nextFrames(2);
    expect(root.classList.contains("is-maximized")).toBe(true);
    grid.toggleMaximize(false);

    grid.destroy();
    expect(host.querySelector(".ut-root")).toBeNull();
  });

  it("provides populated grid handle during initial synchronous mount and suppresses external sticky offsets while maximized", async () => {
    const scroller = createHost(820, 420);
    scroller.style.overflowY = "auto";
    scroller.style.position = "relative";
    scroller.style.marginTop = "20px";

    const topSpacer = document.createElement("div");
    topSpacer.style.height = "180px";
    scroller.appendChild(topSpacer);

    const mountEl = document.createElement("div");
    scroller.appendChild(mountEl);

    let cellMountSawGridOn = false;
    let cellMountTheme: string | null = null;

    const grid = registerGrid(
      createGrid(mountEl, {
        rowKey: "id",
        height: "auto",
        rowHeight: 40,
        stickyHeader: true,
        pagination: { mode: "client", pageSize: 30, sticky: true },
        columns: [
          {
            field: "code",
            title: "工号",
            width: 140,
            cellRenderer: {
              mount(el, params) {
                cellMountSawGridOn = typeof params.grid.on === "function";
                cellMountTheme = params.grid.getTheme();
                el.textContent = String(params.value ?? "");
              },
            },
          },
          { field: "name", title: "姓名", width: 160 },
        ],
        data: makeRows(60),
      }),
    );

    expect(cellMountSawGridOn).toBe(true);
    expect(cellMountTheme).toBe("light");

    await nextFrames(3);
    scroller.scrollTop = 360;
    scroller.dispatchEvent(new Event("scroll"));
    await nextFrames(3);

    grid.toggleMaximize(true);
    await nextFrames(3);

    const headerRect = mountEl.querySelector<HTMLElement>(".ut-header")!.getBoundingClientRect();
    const pgRect = mountEl.querySelector<HTMLElement>(".ut-pagination")!.getBoundingClientRect();
    expect(Math.round(headerRect.top)).toBeLessThanOrEqual(2);
    expect(Math.abs(Math.round(pgRect.bottom) - window.innerHeight)).toBeLessThanOrEqual(4);

    grid.toggleMaximize(false);
    await nextFrames(2);
    grid.destroy();
    // Post-destroy setData must not throw or re-mount detached pagination DOM
    grid.setData(makeRows(5));
    expect(mountEl.querySelector(".ut-pagination-wrap")).toBeNull();
  });

  it("keeps API-pinned error tooltip across non-error pointerout/focusout, handles re-entrant mount mutations, and completes teardown if destroy listener throws", async () => {
    const host = createHost(760);

    // 1. Re-entrant headerRenderer.mount -> setData(smaller) with custom getRowKey (no crash, no ghost rows)
    let shrunkOnce = false;
    const g1 = registerGrid(
      createGrid(host, {
        getRowKey: (r) => r.id,
        height: 260,
        rowHeight: 36,
        columns: [
          {
            field: "code",
            title: "工号",
            width: 140,
            headerRenderer: {
              mount(el, { grid }) {
                el.textContent = "工号";
                if (!shrunkOnce) {
                  shrunkOnce = true;
                  grid.setData(makeRows(1));
                }
              },
            },
          },
          { field: "name", title: "姓名", width: 160 },
        ],
        data: makeRows(15),
      }),
    );
    await nextFrames(2);
    expect(g1.getData().length).toBe(1);
    expect(host.querySelectorAll(".ut-body .ut-row").length).toBe(1);
    g1.destroy();

    // 2. API-pinned ErrorTooltip survives pointerout between non-error cells & focusout,
    //    and throwing destroy listener still tears down root DOM cleanly
    const host2 = createHost(760);
    const g2 = registerGrid(
      createGrid(host2, {
        rowKey: "id",
        height: 300,
        rowHeight: 38,
        showErrorTooltip: true,
        rowSchema: (row) => (row.id === 1 ? { score: "首行评分异常" } : null),
        columns: [
          { field: "code", title: "工号", width: 140 },
          { field: "name", title: "姓名", width: 160 },
          { field: "score", title: "评分", width: 120 },
        ],
        data: makeRows(8),
      }),
    );
    await nextFrames(2);
    await g2.validate(undefined, { scrollToError: true, showTooltip: true });
    await nextFrames(2);

    const tip = document.querySelector<HTMLElement>(".ut-error-tooltip")!;
    expect(tip).toBeTruthy();
    expect(tip.hidden).toBe(false);

    const safeCellA = host2.querySelector<HTMLElement>('.ut-body .ut-row[data-row-index="1"] .ut-cell[data-col-id="code"]')!;
    const safeCellB = host2.querySelector<HTMLElement>('.ut-body .ut-row[data-row-index="2"] .ut-cell[data-col-id="code"]')!;
    safeCellA.dispatchEvent(new PointerEvent("pointerover", { bubbles: true }));
    safeCellA.dispatchEvent(new PointerEvent("pointerout", { bubbles: true, relatedTarget: safeCellB }));
    safeCellB.dispatchEvent(new FocusEvent("focusout", { bubbles: true, relatedTarget: safeCellA }));
    expect(tip.hidden).toBe(false);

    g2.on("destroy", () => {
      throw new Error("user destroy listener boom");
    });
    expect(() => g2.destroy()).toThrow("user destroy listener boom");
    expect(host2.querySelector(".ut-root")).toBeNull();
  });

  it("preserves pinned/summary rows across re-entrant header mount, isolates throwing unmount hooks, and keeps focused invalid input tooltip until blur or theme change", async () => {
    // 1. Re-entrant headerRenderer.mount -> setDensity("compact") must not drop pinnedTop or summary rows
    const host1 = createHost(760);
    let densified = false;
    const g1 = registerGrid(
      createGrid(host1, {
        rowKey: "id",
        height: 300,
        rowHeight: 38,
        showSummary: true,
        pinnedTopRows: [
          { id: 999, code: "PIN-1", name: "置顶项", dept: "平台架构", salary: 1000, score: 99, note: "" },
        ],
        columns: [
          {
            field: "code",
            title: "工号",
            width: 140,
            headerRenderer: {
              mount(el, { grid }) {
                el.textContent = "工号";
                if (!densified) {
                  densified = true;
                  grid.setDensity("compact");
                }
              },
              unmount() {
                throw new Error("header unmount boom");
              },
            },
          },
          { field: "name", title: "姓名", width: 160 },
          {
            field: "salary",
            title: "月薪",
            width: 140,
            summary: (rows) => rows.reduce((acc, r) => acc + r.salary, 0),
          },
        ],
        data: makeRows(10),
      }),
    );
    await nextFrames(2);
    expect(host1.querySelectorAll(".ut-pinned-top .ut-row--pinned-top").length).toBe(1);
    expect(host1.querySelectorAll(".ut-pinned-bottom .ut-row--summary").length).toBe(1);
    expect(host1.querySelectorAll(".ut-body .ut-row").length).toBeGreaterThan(0);

    // Throwing headerRenderer.unmount() must still complete full teardown & detach .ut-root
    expect(() => g1.destroy()).toThrow("header unmount boom");
    expect(host1.querySelector(".ut-root")).toBeNull();

    // 2. Focusing an <input> inside an invalid cell must keep ErrorTooltip visible across pointerout,
    //    and setTheme() must hide stale ErrorTooltip
    const host2 = createHost(760);
    const g2 = registerGrid(
      createGrid(host2, {
        rowKey: "id",
        height: 280,
        rowHeight: 40,
        showErrorTooltip: true,
        rowSchema: (row) => (row.id === 1 ? { name: "姓名不能为空" } : null),
        columns: [
          { field: "code", title: "工号", width: 120 },
          {
            field: "name",
            title: "姓名",
            width: 180,
            cellRenderer: {
              mount(el, params) {
                const input = document.createElement("input");
                input.className = "test-invalid-input";
                input.value = String(params.value ?? "");
                el.appendChild(input);
              },
            },
          },
        ],
        data: makeRows(6),
      }),
    );
    await nextFrames(2);
    await g2.validate(undefined, { scrollToError: false, showTooltip: true });
    await nextFrames(2);

    const input = host2.querySelector<HTMLInputElement>('.ut-body .ut-row[data-row-index="0"] .test-invalid-input')!;
    const otherCell = host2.querySelector<HTMLElement>('.ut-body .ut-row[data-row-index="1"] .ut-cell[data-col-id="code"]')!;
    input.focus();
    input.dispatchEvent(new FocusEvent("focusin", { bubbles: true }));
    // Moving pointer out of invalid cell while <input> stays focused must NOT hide the tooltip
    input.dispatchEvent(new PointerEvent("pointerout", { bubbles: true, relatedTarget: otherCell }));
    otherCell.dispatchEvent(new PointerEvent("pointerover", { bubbles: true }));

    const tip = document.querySelector<HTMLElement>(".ut-error-tooltip")!;
    expect(tip).toBeTruthy();
    expect(tip.hidden).toBe(false);

    // Switching theme hides the tooltip so its data-theme cannot remain stale
    g2.setTheme("dark");
    expect(tip.hidden).toBe(true);
    g2.destroy();
  });
});

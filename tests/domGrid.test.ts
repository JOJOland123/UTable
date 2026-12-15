// @vitest-environment happy-dom
import { afterEach, describe, expect, it } from "vitest";
import {
  createBannerLayerPlugin,
  createColumnSettingsPlugin,
  createGrid,
  createRowFilterPlugin,
  createStatusBarPlugin,
  type ColumnDef,
  type GridInstance,
  type GridPlugin,
} from "../src";
import { EN_US_LOCALE } from "../src/core";

interface Employee {
  id: number;
  name: string;
  dept: string;
  salary: number;
}

const activeGrids: Array<GridInstance<Employee>> = [];

function createContainer(): HTMLDivElement {
  const el = document.createElement("div");
  document.body.appendChild(el);
  return el;
}

function getVisibleRows(container: HTMLElement): HTMLElement[] {
  return [...container.querySelectorAll<HTMLElement>(".ut-body .ut-row")].filter(
    (el) => el.style.display !== "none",
  );
}

function makeRows(count = 5): Employee[] {
  return Array.from({ length: count }, (_, i) => ({
    id: i + 1,
    name: i === 1 ? "" : `员工-${i + 1}`,
    dept: i % 2 === 0 ? "架构组" : "交互组",
    salary: 15000 + i * 1000,
  }));
}

const columns: ColumnDef<Employee>[] = [
  { id: "select", type: "checkbox", title: "", width: 42, fixed: "left" },
  {
    id: "name",
    field: "name",
    title: "姓名",
    width: 140,
    cellRenderer: {
      mount(host, params) {
        const input = document.createElement("input");
        input.dataset.field = "name";
        input.value = params.row.name;
        input.addEventListener("input", () => {
          params.setValue("name", input.value);
        });
        host.appendChild(input);
      },
      update(host, params) {
        const input = host.querySelector("input");
        if (input) input.value = params.row.name;
      },
      reuseOnRecycle: true,
    },
  },
  { id: "dept", field: "dept", title: "部门", width: 140, filter: true },
  { id: "salary", field: "salary", title: "月薪", width: 120 },
];

afterEach(() => {
  while (activeGrids.length > 0) {
    activeGrids.pop()!.destroy();
  }
  document.body.innerHTML = "";
});

describe("createGrid DOM mount integration (happy-dom)", () => {
  it("renders rows, empty state, locale switch, and custom emptyRenderer", () => {
    const container = createContainer();
    const grid = createGrid<Employee>(container, {
      columns,
      data: makeRows(4),
      rowHeight: 44,
      getRowKey: (r) => r.id,
      statusBar: true,
    });
    activeGrids.push(grid);

    expect(container.querySelectorAll(".ut-body .ut-row")).toHaveLength(4);
    expect(container.querySelector(".ut-header-cell[data-col-id='name']")?.textContent).toContain("姓名");

    // 空数据展示默认文案，并响应 EN_US_LOCALE 切换
    grid.setData([]);
    const emptyEl = container.querySelector<HTMLElement>(".ut-empty");
    expect(emptyEl?.hidden).toBe(false);
    expect(emptyEl?.textContent).toContain("暂无数据");

    grid.setLocale(EN_US_LOCALE);
    expect(emptyEl?.textContent).toContain(EN_US_LOCALE.emptyText);
    expect(container.querySelector(".ut-status-bar")?.textContent).toContain("Total");

    // 筛选零结果时提示 filtered emptyText
    grid.setData(makeRows(3));
    expect(emptyEl?.hidden).toBe(true);
    grid.setFilter("dept", { type: "text", text: "不存在部门" });
    expect(emptyEl?.hidden).toBe(false);
    expect(emptyEl?.textContent).toContain(EN_US_LOCALE.emptyFilteredText);
  });

  it("wires use(plugin) registerLayer + registerRowTransform and cleans up on destroy", () => {
    const container = createContainer();
    const grid = createGrid<Employee>(container, {
      columns,
      data: makeRows(5),
      rowHeight: 40,
      getRowKey: (r) => r.id,
    });
    activeGrids.push(grid);

    // 1. registerLayer("header-after")
    grid.use(
      createBannerLayerPlugin("test:banner", "header-after", (el) => {
        el.className = "test-top-banner";
        el.textContent = "顶部公告条";
      }),
    );
    expect(container.querySelector(".test-top-banner")?.textContent).toBe("顶部公告条");

    // 2. Built-in status bar plugin mounts footer-after layer & syncs selection
    grid.use(createStatusBarPlugin());
    const pluginBar = container.querySelector(".ut-plugin-status-bar");
    expect(pluginBar?.textContent).toContain("总行 5");
    grid.toggleRowSelection(1, true);
    expect(pluginBar?.textContent).toContain("已选 1");

    // 3. registerRowTransform("filter") filters rendered rows live
    grid.use(createRowFilterPlugin("test:arch-only", (row) => row.dept === "架构组"));
    expect(grid.getData().every((r) => r.dept === "架构组")).toBe(true);
    expect(getVisibleRows(container)).toHaveLength(3);

    // 4. registerRowTransform("flatten") injects full-width banner row
    const injectPlugin: GridPlugin<Employee> = {
      name: "test:flatten-inject",
      install(ctx) {
        return ctx.registerRowTransform("flatten", (rows) => {
          const out = [...rows];
          if (rows[0] && rows[0].type === "data") {
            out.unshift({
              type: "full-width",
              rowKey: "__custom_fw__",
              row: rows[0].row,
              rowIndex: 0,
              parentKey: rows[0].rowKey,
              fullWidthConfig: {
                height: 36,
                className: "plugin-fw-row",
                renderer: {
                  mount(el) {
                    el.textContent = "插件通栏提示行";
                  },
                },
              },
            });
          }
          return out;
        });
      },
    };
    grid.use(injectPlugin);
    expect(container.querySelector(".plugin-fw-row")?.textContent).toContain("插件通栏提示行");

    // Duplicate plugin name must be ignored
    let secondInstallCount = 0;
    grid.use({
      name: "test:banner",
      install() {
        secondInstallCount++;
        return () => {};
      },
    });
    expect(secondInstallCount).toBe(0);

    grid.destroy();
    activeGrids.pop();
    expect(container.querySelector(".ut-root")).toBeNull();
  });

  it("validates fields and manages singleton .ut-error-tooltip anchored to cell without native title", async () => {
    const container = createContainer();
    const grid = createGrid<Employee>(container, {
      columns,
      data: makeRows(3),
      rowHeight: 44,
      getRowKey: (r) => r.id,
      rowSchema: (row) => {
        const errs: Record<string, string> = {};
        if (!row.name.trim()) errs.name = "姓名必填";
        return errs;
      },
    });
    activeGrids.push(grid);

    const errMap = await grid.validate();
    expect(errMap?.size).toBe(1);

    const invalidCell = container.querySelector<HTMLElement>(
      ".ut-row[data-row-index='1'] .ut-cell[data-col-id='name']",
    );
    const invalidInput = invalidCell?.querySelector<HTMLInputElement>("input[data-field='name']");
    expect(invalidCell?.classList.contains("is-invalid")).toBe(true);
    expect(invalidCell?.getAttribute("title")).toBeNull();
    expect(invalidCell?.dataset.errorMsg).toBe("姓名必填");
    expect(invalidInput?.classList.contains("is-field-invalid")).toBe(true);
    expect(invalidInput?.dataset.errorMsg).toBe("姓名必填");

    // Hover outer cell -> singleton tooltip mounts on document.body
    invalidCell?.dispatchEvent(new PointerEvent("pointerover", { bubbles: true }));
    const tipsAfterHover = document.body.querySelectorAll<HTMLElement>(".ut-error-tooltip");
    expect(tipsAfterHover).toHaveLength(1);
    expect(tipsAfterHover[0]?.hidden).toBe(false);
    expect(tipsAfterHover[0]?.textContent).toBe("姓名必填");

    // Move to inner input inside same cell -> singleton stays visible and still 1 node
    invalidInput?.dispatchEvent(new PointerEvent("pointerover", { bubbles: true }));
    expect(document.body.querySelectorAll(".ut-error-tooltip")).toHaveLength(1);
    expect(tipsAfterHover[0]?.hidden).toBe(false);

    // destroy() removes tooltip from document.body
    grid.destroy();
    activeGrids.pop();
    expect(document.body.querySelector(".ut-error-tooltip")).toBeNull();
  });

  it("defers column resize until pointerup and cancels cleanly on Escape", () => {
    const container = createContainer();
    const grid = createGrid<Employee>(container, {
      columns,
      data: makeRows(2),
      rowHeight: 44,
      getRowKey: (r) => r.id,
    });
    activeGrids.push(grid);

    const rootEl = container.querySelector<HTMLElement>(".ut-root")!;
    const nameHeader = container.querySelector<HTMLElement>(".ut-header-cell[data-col-id='name']")!;
    const resizer = nameHeader.querySelector<HTMLElement>("[data-ut-resizer]")!;

    Object.defineProperty(rootEl, "clientWidth", { value: 1000, configurable: true });
    rootEl.getBoundingClientRect = () => new DOMRect(0, 0, 1000, 500);
    nameHeader.getBoundingClientRect = () => new DOMRect(42, 0, 140, 44);

    // 1. Drag +60px then press Escape -> width must remain 140
    resizer.dispatchEvent(
      new PointerEvent("pointerdown", { bubbles: true, button: 0, clientX: 182 }),
    );
    document.dispatchEvent(
      new PointerEvent("pointermove", { bubbles: true, clientX: 242 }),
    );
    expect(rootEl.querySelector(".ut-resize-guide")).not.toBeNull();
    expect(grid.getColumnState().find((c) => c.id === "name")?.width).toBe(140);

    document.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true }));
    document.dispatchEvent(new PointerEvent("pointerup", { bubbles: true, clientX: 242 }));
    expect(rootEl.querySelector(".ut-resize-guide")).toBeNull();
    expect(grid.getColumnState().find((c) => c.id === "name")?.width).toBe(140);

    // 2. Drag +60px and release -> commits width=200 once
    resizer.dispatchEvent(
      new PointerEvent("pointerdown", { bubbles: true, button: 0, clientX: 182 }),
    );
    document.dispatchEvent(
      new PointerEvent("pointermove", { bubbles: true, clientX: 242 }),
    );
    expect(grid.getColumnState().find((c) => c.id === "name")?.width).toBe(140);
    document.dispatchEvent(new PointerEvent("pointerup", { bubbles: true, clientX: 242 }));
    expect(rootEl.querySelector(".ut-resize-guide")).toBeNull();
    expect(grid.getColumnState().find((c) => c.id === "name")?.width).toBe(200);
  });

  it("supports CRUD, undo/redo, search/replace, and dynamic theme/stripe/border/height", () => {
    const container = createContainer();
    const grid = createGrid<Employee>(container, {
      columns,
      data: makeRows(3),
      rowHeight: 40,
      getRowKey: (r) => r.id,
      undoRedo: true,
      search: true,
    });
    activeGrids.push(grid);

    grid.updateRow(1, { dept: "核心平台" });
    grid.applyTransaction({
      add: [{ id: 99, name: "新成员", dept: "数据组", salary: 22000 }],
      remove: [3],
    });
    const rec = grid.getRecordset();
    expect(rec.insertRecords).toHaveLength(1);
    expect(rec.updateRecords).toHaveLength(1);
    expect(rec.removeRecords).toHaveLength(1);

    // Search & replace
    const found = grid.find("核心平台");
    expect(found.total).toBe(1);
    expect(grid.replaceActive("基础平台")).toBe(true);
    expect(grid.getData().find((r) => r.id === 1)?.dept).toBe("基础平台");

    // Undo restores previous value (from updateRow history or replaceActive history)
    expect(grid.undo()).toBe(true);
    expect(grid.getData().find((r) => r.id === 1)?.dept).toBe("核心平台");

    // Dynamic appearance setters
    grid.setTheme("dark");
    grid.setStripe(true);
    grid.setBorder("inner");
    grid.setHeight(520);
    const rootEl = container.querySelector<HTMLElement>(".ut-root")!;
    expect(rootEl.dataset.theme).toBe("dark");
    expect(
      container.querySelector(".ut-body .ut-row[data-row-index='1']")?.classList.contains("ut-row--stripe"),
    ).toBe(true);
    expect(rootEl.classList.contains("ut-border-inner")).toBe(true);
    expect(rootEl.style.height).toBe("520px");
  });

  it("supports optional rowKey/getRowKey, built-in loading overlay, density/themeTokens, overflow tooltip, and column settings plugin", () => {
    const container = createContainer();
    // 1. rowKey: "id" AND omitted key fallback
    const grid = createGrid<Employee>(container, {
      columns,
      data: makeRows(2),
      rowKey: "id",
      rowHeight: 40,
      loading: true,
      density: "compact",
      themeTokens: { primaryColor: "#e11d48", customVars: { "--ut-custom-flag": "1" } },
      tooltip: { showDelay: 0 },
    });
    activeGrids.push(grid);

    const rootEl = container.querySelector<HTMLElement>(".ut-root")!;
    const overlay = rootEl.querySelector<HTMLElement>(".ut-loading-overlay")!;
    expect(overlay.hidden).toBe(false);
    expect(grid.isLoading()).toBe(true);
    expect(rootEl.classList.contains("ut-density-compact")).toBe(true);
    expect(rootEl.style.getPropertyValue("--ut-primary-color")).toBe("#e11d48");
    expect(rootEl.style.getPropertyValue("--ut-custom-flag")).toBe("1");

    grid.setLocale(EN_US_LOCALE);
    expect(overlay.textContent).toContain(EN_US_LOCALE.loadingText);
    grid.setLoading(false);
    expect(overlay.hidden).toBe(true);

    grid.setDensity("comfortable");
    expect(rootEl.classList.contains("ut-density-compact")).toBe(false);
    expect(rootEl.classList.contains("ut-density-comfortable")).toBe(true);

    grid.setThemeTokens(null);
    expect(rootEl.style.getPropertyValue("--ut-primary-color")).toBe("");

    // 2. Overflow tooltip shows on truncated text cell and cleans up on destroy
    const deptCell = container.querySelector<HTMLElement>(
      ".ut-row[data-row-index='0'] .ut-cell[data-col-id='dept']",
    )!;
    Object.defineProperty(deptCell, "clientWidth", { value: 60, configurable: true });
    Object.defineProperty(deptCell, "scrollWidth", { value: 180, configurable: true });
    deptCell.dispatchEvent(new PointerEvent("pointerover", { bubbles: true }));
    const cellTip = document.body.querySelector<HTMLElement>(".ut-cell-tooltip");
    expect(cellTip?.hidden).toBe(false);
    expect(cellTip?.textContent).toBe("架构组");

    // 3. ColumnSettingsPlugin toggles visibility & resets
    grid.use(createColumnSettingsPlugin({ title: "员工明细", allowExport: false }));
    const bar = container.querySelector(".ut-col-settings-bar");
    expect(bar?.textContent).toContain("员工明细");
    const btn = bar?.querySelector<HTMLButtonElement>(".ut-col-settings-btn");
    btn?.click();
    const pop = document.body.querySelector<HTMLElement>(".ut-col-settings-popover")!;
    expect(pop.hidden).toBe(false);
    const deptCheck = [...pop.querySelectorAll<HTMLElement>(".ut-col-settings-row")]
      .find((r) => r.textContent?.includes("dept"))
      ?.querySelector<HTMLInputElement>("input[type='checkbox']")!;
    deptCheck.checked = false;
    deptCheck.dispatchEvent(new Event("change", { bubbles: true }));
    expect(grid.getColumnState().find((c) => c.id === "dept")?.visible).toBe(false);
    pop.querySelector<HTMLButtonElement>(".ut-col-settings-reset")?.click();
    expect(grid.getColumnState().find((c) => c.id === "dept")?.visible).toBe(true);

    // 4. Completely omitted rowKey & getRowKey falls back to row index
    const c2 = createContainer();
    const noKeyGrid = createGrid<Employee>(c2, { columns, data: makeRows(2) });
    activeGrids.push(noKeyGrid);
    noKeyGrid.toggleRowSelection(0, true);
    expect(noKeyGrid.getSelectionState().selectedCount).toBe(1);

    grid.destroy();
    activeGrids.pop();
    expect(document.body.querySelector(".ut-cell-tooltip")).toBeNull();
    expect(document.body.querySelector(".ut-col-settings-popover")).toBeNull();
  });
});

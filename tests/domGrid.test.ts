// @vitest-environment happy-dom
import { afterEach, describe, expect, it, vi } from "vitest";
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
import { ColumnModel, EN_US_LOCALE, FilterModel, SearchModel } from "../src/core";
import { canDescendantScrollY, setBlockAlignContentSupportForTest } from "../src/dom/gridHelpers";

interface Employee {
  id: number;
  name: string;
  dept: string;
  salary: number;
}

const activeGrids: Array<{ destroy: () => void }> = [];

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
  { type: "checkbox", title: "", width: 42, fixed: "left" },
  {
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
  { field: "dept", title: "部门", width: 140, filter: true },
  { field: "salary", title: "月薪", width: 120 },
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
    expect(grid.getDisplayData().every((r) => r.dept === "架构组")).toBe(true);
    expect(grid.getData()).toHaveLength(5);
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
      fit: false,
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

    // 4. Completely omitted rowKey & getRowKey allocates stable WeakMap keys (no index fallback)
    const c2 = createContainer();
    const noKeyRows = makeRows(2);
    const noKeyGrid = createGrid<Employee>(c2, { columns, data: noKeyRows });
    activeGrids.push(noKeyGrid);
    const firstKey = noKeyGrid.getRowKey(noKeyRows[0]!);
    expect(String(firstKey).startsWith("__ut_row_")).toBe(true);
    noKeyGrid.toggleRowSelection(firstKey, true);
    expect(noKeyGrid.getSelectionState().selectedCount).toBe(1);

    grid.destroy();
    activeGrids.pop();
    expect(document.body.querySelector(".ut-cell-tooltip")).toBeNull();
    expect(document.body.querySelector(".ut-col-settings-popover")).toBeNull();
  });

  it("supports showOverflow / showHeaderOverflow modes, zero-extra-DOM .ut-cell--text, enterable tooltip, and 4-tier custom priority", async () => {
    const container = createContainer();
    const grid = createGrid<{
      id: number;
      plain: string;
      ellipsisOnly: string;
      wrapped: string;
      formatted: string;
      customTip: string;
      suppressed: string;
    }>(container, {
      columns: [
        { field: "plain", title: "默认溢出且可超长截断的表头标题文本", width: 110 },
        {
          field: "ellipsisOnly",
          title: "仅省略号",
          width: 110,
          showOverflow: "ellipsis",
        },
        { field: "wrapped", title: "折行表头", width: 110, showOverflow: false, showHeaderOverflow: false },
        {
          field: "formatted",
          title: "格式化提示",
          width: 110,
          tooltipFormatter: ({ row, defaultText }) =>
            row?.id === 2 ? null : `[详情] ${defaultText}`,
        },
        {
          field: "customTip",
          title: "自定义气泡",
          width: 110,
          cellRenderer: {
            mount(el, params) {
              el.innerHTML = `<span data-ut-tooltip="DOM覆盖:${String(params.value)}">${String(params.value)}</span><button type="button">操作</button>`;
            },
          },
          tooltipRenderer: {
            mount(el, params) {
              const card = document.createElement("div");
              card.className = "custom-dom-tip";
              card.textContent = `渲染器:${params.defaultText}`;
              el.appendChild(card);
            },
            unmount(el) {
              el.textContent = "";
            },
          },
        },
        {
          field: "suppressed",
          title: "DOM抑制",
          width: 110,
          cellRenderer: {
            mount(el, params) {
              el.innerHTML = `<span data-ut-tooltip="">${String(params.value)}</span>`;
            },
          },
        },
      ],
      data: [
        {
          id: 1,
          plain: "一段用于触发省略号和 Tooltip 的超长描述文案",
          ellipsisOnly: "仅展示省略号不弹出气泡的长文本",
          wrapped: "折行显示文本",
          formatted: "原始描述 A",
          customTip: "插槽业务值",
          suppressed: "带空 data-ut-tooltip 抑制弹窗",
        },
        {
          id: 2,
          plain: "第二行超长描述",
          ellipsisOnly: "第二行",
          wrapped: "第二行折行",
          formatted: "应被抑制",
          customTip: "第二行插槽",
          suppressed: "抑制2",
        },
      ],
      rowKey: "id",
      rowHeight: 40,
      showOverflow: "tooltip",
      tooltip: { showDelay: 0, hideDelay: 40, enterable: true },
    });
    activeGrids.push(grid);

    // 1. Zero-extra-DOM .ut-cell--text applies directly to plain text cells, and wrap class applies cleanly
    const plainCell = container.querySelector<HTMLElement>(
      ".ut-row[data-row-index='0'] .ut-cell[data-col-id='plain']",
    )!;
    expect(plainCell.classList.contains("ut-cell--text")).toBe(true);
    expect(plainCell.firstElementChild).toBeNull();
    expect(plainCell.textContent).toBe("一段用于触发省略号和 Tooltip 的超长描述文案");
    expect(
      container
        .querySelector(".ut-row[data-row-index='0'] .ut-cell[data-col-id='wrapped']")
        ?.classList.contains("ut-cell--wrap"),
    ).toBe(true);
    expect(
      container
        .querySelector(".ut-header-cell[data-col-id='wrapped']")
        ?.classList.contains("ut-header-cell--wrap"),
    ).toBe(true);

    // 2. showOverflow: "ellipsis" must NOT show tooltip even if overflowing
    const ellipsisCell = container.querySelector<HTMLElement>(
      ".ut-row[data-row-index='0'] .ut-cell[data-col-id='ellipsisOnly']",
    )!;
    Object.defineProperty(ellipsisCell, "clientWidth", { value: 60, configurable: true });
    Object.defineProperty(ellipsisCell, "scrollWidth", { value: 180, configurable: true });
    ellipsisCell.dispatchEvent(new PointerEvent("pointerover", { bubbles: true }));
    expect(document.body.querySelector(".ut-cell-tooltip")).toBeNull();

    // 3. Enterable tooltip stays visible when pointer enters tooltip within hideDelay, then closes on leave
    Object.defineProperty(plainCell, "clientWidth", { value: 70, configurable: true });
    Object.defineProperty(plainCell, "scrollWidth", { value: 240, configurable: true });
    plainCell.dispatchEvent(new PointerEvent("pointerover", { bubbles: true }));
    const tip = document.body.querySelector<HTMLElement>(".ut-cell-tooltip")!;
    expect(tip.hidden).toBe(false);
    expect(tip.classList.contains("is-enterable")).toBe(true);
    expect(tip.textContent).toBe("一段用于触发省略号和 Tooltip 的超长描述文案");

    plainCell.dispatchEvent(new PointerEvent("pointerout", { bubbles: true, relatedTarget: document.body }));
    await new Promise((r) => setTimeout(r, 15));
    expect(tip.hidden).toBe(false);
    tip.dispatchEvent(new PointerEvent("pointerenter", { bubbles: false }));
    await new Promise((r) => setTimeout(r, 60));
    expect(tip.hidden).toBe(false);
    tip.dispatchEvent(new PointerEvent("pointerleave", { bubbles: false, relatedTarget: document.body }));
    await new Promise((r) => setTimeout(r, 70));
    expect(tip.hidden).toBe(true);

    // 4. Header overflow tooltip respects showHeaderOverflow
    const plainHeader = container.querySelector<HTMLElement>(".ut-header-cell[data-col-id='plain']")!;
    const hdrTitle = plainHeader.querySelector<HTMLElement>(".ut-header-title")!;
    Object.defineProperty(hdrTitle, "clientWidth", { value: 60, configurable: true });
    Object.defineProperty(hdrTitle, "scrollWidth", { value: 200, configurable: true });
    plainHeader.dispatchEvent(new PointerEvent("pointerover", { bubbles: true }));
    expect(tip.hidden).toBe(false);
    expect(tip.textContent).toBe("默认溢出且可超长截断的表头标题文本");

    // 5. tooltipFormatter formats row 1 and suppresses row 2 when returning null
    const fmtCell1 = container.querySelector<HTMLElement>(
      ".ut-row[data-row-index='0'] .ut-cell[data-col-id='formatted']",
    )!;
    Object.defineProperty(fmtCell1, "clientWidth", { value: 50, configurable: true });
    Object.defineProperty(fmtCell1, "scrollWidth", { value: 180, configurable: true });
    fmtCell1.dispatchEvent(new PointerEvent("pointerover", { bubbles: true }));
    expect(tip.hidden).toBe(false);
    expect(tip.textContent).toBe("[详情] 原始描述 A");

    const fmtCell2 = container.querySelector<HTMLElement>(
      ".ut-row[data-row-index='1'] .ut-cell[data-col-id='formatted']",
    )!;
    Object.defineProperty(fmtCell2, "clientWidth", { value: 50, configurable: true });
    Object.defineProperty(fmtCell2, "scrollWidth", { value: 180, configurable: true });
    fmtCell2.dispatchEvent(new PointerEvent("pointerover", { bubbles: true }));
    await new Promise((r) => setTimeout(r, 60));
    expect(tip.hidden).toBe(true);

    // 6. tooltipRenderer receives data-ut-tooltip as defaultText and mounts custom content
    const customCell = container.querySelector<HTMLElement>(
      ".ut-row[data-row-index='0'] .ut-cell[data-col-id='customTip']",
    )!;
    Object.defineProperty(customCell, "clientWidth", { value: 50, configurable: true });
    Object.defineProperty(customCell, "scrollWidth", { value: 190, configurable: true });
    customCell.dispatchEvent(new PointerEvent("pointerover", { bubbles: true }));
    expect(tip.hidden).toBe(false);
    expect(tip.querySelector(".custom-dom-tip")?.textContent).toBe("渲染器:DOM覆盖:插槽业务值");

    // 7. Empty data-ut-tooltip="" suppresses tooltip
    const supCell = container.querySelector<HTMLElement>(
      ".ut-row[data-row-index='0'] .ut-cell[data-col-id='suppressed']",
    )!;
    Object.defineProperty(supCell, "clientWidth", { value: 50, configurable: true });
    Object.defineProperty(supCell, "scrollWidth", { value: 190, configurable: true });
    supCell.dispatchEvent(new PointerEvent("pointerover", { bubbles: true }));
    await new Promise((r) => setTimeout(r, 60));
    expect(tip.hidden).toBe(true);
  });

  it("auto-elevates popups above high z-index modals, mounts inside <dialog open>, and honors custom popupContainer/popupZIndex", () => {
    // 1. High z-index modal container
    const modal = document.createElement("div");
    modal.style.position = "fixed";
    modal.style.zIndex = "30000";
    const container = document.createElement("div");
    container.style.width = "600px";
    container.style.height = "300px";
    modal.appendChild(container);
    document.body.appendChild(modal);

    const grid = createGrid<Employee>(container, {
      columns,
      data: makeRows(2),
      rowHeight: 40,
      getRowKey: (r) => r.id,
      contextMenu: true,
      tooltip: { showDelay: 0 },
    });
    activeGrids.push(grid);

    const deptCell = container.querySelector<HTMLElement>(
      ".ut-row[data-row-index='0'] .ut-cell[data-col-id='dept']",
    )!;
    Object.defineProperty(deptCell, "clientWidth", { value: 40, configurable: true });
    Object.defineProperty(deptCell, "scrollWidth", { value: 180, configurable: true });
    deptCell.dispatchEvent(new PointerEvent("pointerover", { bubbles: true }));

    const tip = document.body.querySelector<HTMLElement>(".ut-cell-tooltip")!;
    expect(Number(tip.style.zIndex)).toBeGreaterThanOrEqual(30075);

    deptCell.dispatchEvent(new MouseEvent("contextmenu", { bubbles: true, clientX: 50, clientY: 50 }));
    const menu = document.body.querySelector<HTMLElement>(".ut-context-menu")!;
    expect(Number(menu.style.zIndex)).toBeGreaterThanOrEqual(30050);

    grid.destroy();
    activeGrids.pop();
    modal.remove();

    // 2. Native <dialog open> mounts popups inside dialog so Top Layer never occludes
    const nativeDialog = document.createElement("dialog");
    nativeDialog.setAttribute("open", "");
    const dlgHost = document.createElement("div");
    nativeDialog.appendChild(dlgHost);
    document.body.appendChild(nativeDialog);

    const dlgGrid = createGrid<Employee>(dlgHost, {
      columns,
      data: makeRows(2),
      rowHeight: 40,
      getRowKey: (r) => r.id,
      tooltip: { showDelay: 0 },
    });
    activeGrids.push(dlgGrid);
    const dlgCell = dlgHost.querySelector<HTMLElement>(
      ".ut-row[data-row-index='0'] .ut-cell[data-col-id='dept']",
    )!;
    Object.defineProperty(dlgCell, "clientWidth", { value: 40, configurable: true });
    Object.defineProperty(dlgCell, "scrollWidth", { value: 180, configurable: true });
    dlgCell.dispatchEvent(new PointerEvent("pointerover", { bubbles: true }));
    expect(nativeDialog.querySelector(".ut-cell-tooltip")).not.toBeNull();
    dlgGrid.destroy();
    activeGrids.pop();
    nativeDialog.remove();

    // 3. Explicit popupContainer & popupZIndex
    const customHost = document.createElement("div");
    document.body.appendChild(customHost);
    const c3 = createContainer();
    const customGrid = createGrid<Employee>(c3, {
      columns,
      data: makeRows(2),
      rowHeight: 40,
      getRowKey: (r) => r.id,
      popupContainer: customHost,
      popupZIndex: 55000,
      tooltip: { showDelay: 0 },
    });
    activeGrids.push(customGrid);
    const c3Cell = c3.querySelector<HTMLElement>(
      ".ut-row[data-row-index='0'] .ut-cell[data-col-id='dept']",
    )!;
    Object.defineProperty(c3Cell, "clientWidth", { value: 40, configurable: true });
    Object.defineProperty(c3Cell, "scrollWidth", { value: 180, configurable: true });
    c3Cell.dispatchEvent(new PointerEvent("pointerover", { bubbles: true }));
    const mountedTip = customHost.querySelector<HTMLElement>(".ut-cell-tooltip")!;
    expect(mountedTip).not.toBeNull();
    expect(mountedTip.style.zIndex).toBe("55075");
  });

  it("defers layout geometry reads until showDelay elapses (zero sync reflow on fast sweep)", async () => {
    const container = createContainer();
    const grid = createGrid<Employee>(container, {
      columns,
      data: makeRows(2),
      rowHeight: 40,
      getRowKey: (r) => r.id,
      tooltip: { showDelay: 40, hideDelay: 30 },
    });
    activeGrids.push(grid);

    const deptCell = container.querySelector<HTMLElement>(
      ".ut-row[data-row-index='0'] .ut-cell[data-col-id='dept']",
    )!;
    let scrollWidthReads = 0;
    Object.defineProperty(deptCell, "clientWidth", { get: () => 40, configurable: true });
    Object.defineProperty(deptCell, "scrollWidth", {
      get: () => {
        scrollWidthReads++;
        return 180;
      },
      configurable: true,
    });

    // Quick sweep: pointerover + pointerout before showDelay -> 0 scrollWidth reads
    deptCell.dispatchEvent(new PointerEvent("pointerover", { bubbles: true }));
    deptCell.dispatchEvent(new PointerEvent("pointerout", { bubbles: true, relatedTarget: document.body }));
    expect(scrollWidthReads).toBe(0);
    await new Promise((r) => setTimeout(r, 60));
    expect(scrollWidthReads).toBe(0);

    // Dwelling >= showDelay reads once and opens tooltip
    deptCell.dispatchEvent(new PointerEvent("pointerover", { bubbles: true }));
    expect(scrollWidthReads).toBe(0);
    await new Promise((r) => setTimeout(r, 60));
    expect(scrollWidthReads).toBe(1);
    expect(document.body.querySelector<HTMLElement>(".ut-cell-tooltip")?.hidden).toBe(false);
  });

  it("falls back cleanly to pooled .ut-cell-text wrapper on legacy browsers without block align-content support", () => {
    setBlockAlignContentSupportForTest(false);
    try {
      const container = createContainer();
      const grid = createGrid<Employee>(container, {
        columns,
        data: makeRows(2),
        rowHeight: 40,
        getRowKey: (r) => r.id,
        tooltip: { showDelay: 0 },
      });
      activeGrids.push(grid);

      const deptCell = container.querySelector<HTMLElement>(
        ".ut-row[data-row-index='0'] .ut-cell[data-col-id='dept']",
      )!;
      const legacySpan = deptCell.querySelector<HTMLElement>(".ut-cell-text");
      expect(deptCell.classList.contains("ut-cell--text")).toBe(false);
      expect(legacySpan).not.toBeNull();
      expect(legacySpan?.textContent).toBe("架构组");

      Object.defineProperty(legacySpan!, "clientWidth", { value: 40, configurable: true });
      Object.defineProperty(legacySpan!, "scrollWidth", { value: 180, configurable: true });
      deptCell.dispatchEvent(new PointerEvent("pointerover", { bubbles: true }));
      const tip = document.body.querySelector<HTMLElement>(".ut-cell-tooltip");
      expect(tip?.hidden).toBe(false);
      expect(tip?.textContent).toBe("架构组");
    } finally {
      setBlockAlignContentSupportForTest(null);
    }
  });

  it("keeps tooltip visible on left-click of plain cell while hiding on right-click, interactive controls, edit focus, and outside clicks", () => {
    const container = createContainer();
    const grid = createGrid<Employee>(container, {
      columns: [
        { field: "dept", title: "部门", width: 80, showOverflow: true },
        { field: "name", title: "姓名", width: 120 },
      ],
      data: makeRows(2),
      rowHeight: 40,
      getRowKey: (r) => r.id,
      tooltip: { showDelay: 0 },
    });
    activeGrids.push(grid);

    const deptCell = container.querySelector<HTMLElement>(
      ".ut-row[data-row-index='0'] .ut-cell[data-col-id='dept']",
    )!;
    Object.defineProperty(deptCell, "clientWidth", { value: 40, configurable: true });
    Object.defineProperty(deptCell, "scrollWidth", { value: 180, configurable: true });

    const showTipOnDept = (): HTMLElement => {
      deptCell.dispatchEvent(new PointerEvent("pointerover", { bubbles: true }));
      return document.body.querySelector<HTMLElement>(".ut-cell-tooltip")!;
    };

    // 1. 左键点击当前纯展示单元格：保持 Tooltip 显示
    const tip = showTipOnDept();
    expect(tip.hidden).toBe(false);
    deptCell.dispatchEvent(new PointerEvent("pointerdown", { bubbles: true, button: 0 }));
    expect(tip.hidden).toBe(false);

    // 2. 右键点击当前单元格：隐藏 Tooltip
    deptCell.dispatchEvent(new PointerEvent("pointerdown", { bubbles: true, button: 2 }));
    expect(tip.hidden).toBe(true);

    // 3. 点击其他单元格：隐藏 Tooltip
    showTipOnDept();
    expect(tip.hidden).toBe(false);
    const otherCell = container.querySelector<HTMLElement>(
      ".ut-row[data-row-index='1'] .ut-cell[data-col-id='dept']",
    )!;
    otherCell.dispatchEvent(new PointerEvent("pointerdown", { bubbles: true, button: 0 }));
    expect(tip.hidden).toBe(true);

    // 4. 左键点击单元格内按钮等交互控件：隐藏 Tooltip
    showTipOnDept();
    const innerBtn = document.createElement("button");
    deptCell.appendChild(innerBtn);
    innerBtn.dispatchEvent(new PointerEvent("pointerdown", { bubbles: true, button: 0 }));
    expect(tip.hidden).toBe(true);
    innerBtn.remove();

    // 5. 单元格内出现编辑输入框并触发 focusin：隐藏 Tooltip
    showTipOnDept();
    const editorInput = document.createElement("input");
    deptCell.appendChild(editorInput);
    editorInput.dispatchEvent(new FocusEvent("focusin", { bubbles: true }));
    expect(tip.hidden).toBe(true);
    editorInput.remove();
  });

  it("applies seamless border boundary classes for fixed columns, span cells, and grouped headers", () => {
    const container = createContainer();
    const rows = [
      { id: 1, name: "张三", dept: "架构组", city: "杭州", salary: 18000 },
      { id: 2, name: "李四", dept: "架构组", city: "杭州", salary: 20000 },
    ];
    const grid = createGrid<(typeof rows)[number]>(container, {
      columns: [
        {
          title: "基础信息",
          children: [{ field: "id", title: "ID", width: 70, fixed: "left" }],
        },
        {
          title: "核心指标",
          children: [
            { field: "name", title: "姓名", width: 100 },
            { field: "dept", title: "部门", width: 120 },
          ],
        },
        {
          title: "薪资操作",
          children: [
            { field: "city", title: "城市", width: 90, fixed: "right" },
            { field: "salary", title: "薪资", width: 100, fixed: "right" },
          ],
        },
      ],
      data: rows,
      rowHeight: 40,
      rangeSelection: true,
      getRowKey: (r) => r.id,
      spanMethod: ({ rowIndex, colId }) => {
        if (rowIndex === 0 && (colId === "id" || colId === "dept" || colId === "city")) {
          return { rowspan: 2, colspan: 1 };
        }
        if (rowIndex === 1 && (colId === "id" || colId === "dept" || colId === "city")) {
          return { rowspan: 0, colspan: 0 };
        }
        return undefined;
      },
    });
    activeGrids.push(grid);

    // 1. 普通行中间最末列紧邻右固定区：带 is-before-fixed-right
    const centerLastCell = container.querySelector<HTMLElement>(
      ".ut-row[data-row-index='0'] .ut-cell[data-col-id='dept']",
    )!;
    expect(centerLastCell.classList.contains("is-before-fixed-right")).toBe(true);

    // 2. 合并单元格在左固定末列、中间末列、右固定首列分别带上无缝边界类
    const leftSpanCell = container.querySelector<HTMLElement>(
      ".ut-span-zone--left .ut-span-cell[data-col-id='id']",
    )!;
    expect(leftSpanCell.classList.contains("is-fixed-left-last")).toBe(true);

    const centerSpanCell = container.querySelector<HTMLElement>(
      ".ut-span-zone--center .ut-span-cell[data-col-id='dept']",
    )!;
    expect(centerSpanCell.classList.contains("is-before-fixed-right")).toBe(true);

    const rightSpanCell = container.querySelector<HTMLElement>(
      ".ut-span-zone--right .ut-span-cell[data-col-id='city']",
    )!;
    expect(rightSpanCell.classList.contains("is-fixed-right-first")).toBe(true);
    expect(rightSpanCell.classList.contains("is-fixed-right-last")).toBe(false);

    // 3. 分组表头固定区分界类：左末组 is-left-zone-last、中末列/组 is-before-fixed-right / is-zone-last、右首组 is-right-zone-first 且末组 is-zone-last
    expect(
      container
        .querySelector(".ut-header-center .ut-header-cell[data-col-id='dept']")
        ?.classList.contains("is-before-fixed-right"),
    ).toBe(true);
    expect(
      container
        .querySelector(".ut-header-fixed-left .ut-header-group-cell")
        ?.classList.contains("is-left-zone-last"),
    ).toBe(true);
    expect(
      container
        .querySelector(".ut-header-center .ut-header-group-cell")
        ?.classList.contains("is-zone-last"),
    ).toBe(true);
    const rightGroupEl = container.querySelector(".ut-header-fixed-right .ut-header-group-cell");
    expect(rightGroupEl?.classList.contains("is-right-zone-first")).toBe(true);
    expect(rightGroupEl?.classList.contains("is-zone-last")).toBe(true);
  });

  it("supports range selection and copy on merged (.ut-span-cell) cells", async () => {
    const container = createContainer();
    const rows = [
      { id: 1, name: "张三", dept: "研发中心 - 基础架构组", city: "杭州", salary: 18000 },
      { id: 2, name: "李四", dept: "研发中心 - 基础架构组", city: "杭州", salary: 20000 },
    ];
    let copiedText = "";
    const grid = createGrid<(typeof rows)[number]>(container, {
      columns: [
        { field: "name", title: "姓名", width: 100 },
        { field: "dept", title: "部门", width: 160 },
        { field: "city", title: "城市", width: 100 },
        { field: "salary", title: "薪资", width: 100, fixed: "right" },
      ],
      data: rows,
      rowHeight: 40,
      rangeSelection: true,
      getRowKey: (r) => r.id,
      spanMethod: ({ rowIndex, colId }) => {
        if (rowIndex === 0 && colId === "dept") return { rowspan: 2, colspan: 2 };
        if ((rowIndex === 0 || rowIndex === 1) && (colId === "dept" || colId === "city")) {
          return { rowspan: 0, colspan: 0 };
        }
        return undefined;
      },
    });
    grid.on("copy", ({ text }) => {
      copiedText = text;
    });
    activeGrids.push(grid);

    const mergedCell = container.querySelector<HTMLElement>(
      ".ut-span-zone--center .ut-span-cell[data-col-id='dept']",
    )!;
    // 1. 左键点击合并单元格即可选中并点亮四边蓝框
    mergedCell.dispatchEvent(new PointerEvent("pointerdown", { bubbles: true, button: 0 }));
    window.dispatchEvent(new PointerEvent("pointerup", { bubbles: true, button: 0 }));

    expect(mergedCell.classList.contains("is-in-range")).toBe(true);
    expect(mergedCell.classList.contains("is-range-focus")).toBe(true);
    expect(mergedCell.classList.contains("is-range-top")).toBe(true);
    expect(mergedCell.classList.contains("is-range-right")).toBe(true);
    expect(mergedCell.classList.contains("is-range-bottom")).toBe(true);
    expect(mergedCell.classList.contains("is-range-left")).toBe(true);
    expect(grid.getSelectedRange()).toEqual({
      startRow: 0,
      endRow: 0,
      startColId: "dept",
      endColId: "dept",
    });

    // 2. 复制选中合并单元格
    const tsv = await grid.copySelection();
    expect(tsv).toBe("研发中心 - 基础架构组");
    expect(copiedText).toBe("研发中心 - 基础架构组");
    expect(mergedCell.classList.contains("is-copied-flash")).toBe(true);

    // 3. 从普通列拖选跨越合并单元格至右侧列，普通格与合并格同步高亮
    const nameCell = container.querySelector<HTMLElement>(
      ".ut-row[data-row-index='0'] .ut-cell[data-col-id='name']",
    )!;
    const salaryCell = container.querySelector<HTMLElement>(
      ".ut-row[data-row-index='1'] .ut-cell[data-col-id='salary']",
    )!;
    nameCell.dispatchEvent(new PointerEvent("pointerdown", { bubbles: true, button: 0 }));
    salaryCell.dispatchEvent(new PointerEvent("pointermove", { bubbles: true }));
    await new Promise((r) => setTimeout(r, 32));
    window.dispatchEvent(new PointerEvent("pointerup", { bubbles: true, button: 0 }));

    expect(nameCell.classList.contains("is-in-range")).toBe(true);
    expect(mergedCell.classList.contains("is-in-range")).toBe(true);
    expect(salaryCell.classList.contains("is-in-range")).toBe(true);

    // 4. 跨合并区多格复制去重：仅主格输出文本，被合并遮罩格输出空字符串
    const multiTsv = await grid.copySelection();
    expect(multiTsv).toBe("张三\t研发中心 - 基础架构组\t\t18000\n李四\t\t\t20000");
  });

  it("supports click events, contextMenu, validation/search highlights, and >35-row lookback on merged cells", async () => {
    const container = createContainer();
    container.style.height = "220px";
    const rows = Array.from({ length: 45 }, (_, i) => ({
      id: i + 1,
      group: "超大分组",
      name: i === 0 ? "" : `成员-${i + 1}`,
    }));
    const rowClicks: number[] = [];
    const cellClicks: string[] = [];
    let ctxRowKey: unknown = null;

    const grid = createGrid<(typeof rows)[number]>(container, {
      columns: [
        { field: "group", title: "分组", width: 120 },
        { field: "name", title: "成员", width: 140 },
      ],
      data: rows,
      rowHeight: 36,
      height: 220,
      getRowKey: (r) => r.id,
      highlightCurrentRow: true,
      search: true,
      spanMethod: ({ rowIndex, colId }) => {
        if (colId === "group") {
          return rowIndex === 0 ? { rowspan: 40, colspan: 1 } : rowIndex < 40 ? { rowspan: 0, colspan: 0 } : undefined;
        }
        return undefined;
      },
      rowSchema: (row) => {
        const errs: Record<string, string> = {};
        if (!row.name) errs.group = "需要成员";
        return errs;
      },
      contextMenu: {
        items: (ctx, defaults) => {
          ctxRowKey = ctx.rowKey;
          return defaults;
        },
      },
    });
    grid.on("row-click", ({ rowIndex }) => rowClicks.push(rowIndex));
    grid.on("cell-click", ({ colId }) => cellClicks.push(colId));
    activeGrids.push(grid);

    const spanCell = container.querySelector<HTMLElement>(
      ".ut-span-zone--center .ut-span-cell[data-col-id='group']",
    )!;
    spanCell.dispatchEvent(new MouseEvent("click", { bubbles: true }));
    expect(rowClicks).toEqual([0]);
    expect(cellClicks).toEqual(["group"]);

    spanCell.dispatchEvent(
      new MouseEvent("contextmenu", { bubbles: true, cancelable: true, clientX: 20, clientY: 20 }),
    );
    expect(ctxRowKey).toBe(1);

    await grid.validate();
    expect(spanCell.classList.contains("is-invalid")).toBe(true);
    expect(spanCell.dataset.errorMsg).toBe("需要成员");

    grid.find("超大分组");
    expect(spanCell.classList.contains("is-search-match")).toBe(true);

    // 滚动超过 35 行（1260px）后，40 行超大合并源仍可回溯命中不消失
    grid.setScrollPosition({ scrollTop: 35 * 36 });
    const scrolledSpan = container.querySelector<HTMLElement>(
      ".ut-span-zone--center .ut-span-cell[data-col-id='group']",
    );
    expect(scrolledSpan).not.toBeNull();
    expect(scrolledSpan?.dataset.rowIndex).toBe("0");
  });

  it("exposes ARIA grid semantics and supports keyboard header sort, Space row selection, and Arrow skip over merged cells", () => {
    const container = createContainer();
    const rows = [
      { id: 1, dept: "A组", score: 10 },
      { id: 2, dept: "A组", score: 30 },
      { id: 3, dept: "B组", score: 20 },
    ];
    const grid = createGrid<(typeof rows)[number]>(container, {
      columns: [
        { type: "checkbox", title: "" },
        { field: "dept", title: "部门", width: 120 },
        { field: "score", title: "分数", width: 100, sortable: true },
      ],
      data: rows,
      rowHeight: 36,
      rangeSelection: true,
      getRowKey: (r) => r.id,
      spanMethod: ({ rowIndex, colId }) => {
        if (colId === "dept") {
          if (rowIndex === 0) return { rowspan: 2, colspan: 1 };
          if (rowIndex === 1) return { rowspan: 0, colspan: 0 };
        }
        return undefined;
      },
    });
    activeGrids.push(grid);

    const rootEl = container.querySelector<HTMLElement>(".ut-root")!;
    expect(rootEl.getAttribute("aria-rowcount")).toBe("4");
    expect(rootEl.getAttribute("aria-colcount")).toBe("3");

    const row0 = container.querySelector<HTMLElement>(".ut-row[data-row-index='0']")!;
    expect(row0.getAttribute("aria-rowindex")).toBe("2");
    expect(row0.getAttribute("aria-selected")).toBe("false");

    const deptSpan = container.querySelector<HTMLElement>(
      ".ut-span-zone--center .ut-span-cell[data-col-id='dept']",
    )!;
    expect(deptSpan.getAttribute("aria-colindex")).toBe("2");

    // 1. 聚焦可排序表头按 Enter / Space 排序并同步 aria-sort
    const scoreHeader = container.querySelector<HTMLElement>(
      ".ut-header-cell[data-col-id='score']",
    )!;
    expect(scoreHeader.getAttribute("aria-colindex")).toBe("3");
    expect(scoreHeader.getAttribute("aria-sort")).toBe("none");
    expect(scoreHeader.getAttribute("tabindex")).toBe("0");

    scoreHeader.focus();
    document.dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", bubbles: true }));
    expect(scoreHeader.getAttribute("aria-sort")).toBe("ascending");
    expect(grid.getDisplayData().map((r) => r.id)).toEqual([1, 3, 2]);
    expect(grid.getData().map((r) => r.id)).toEqual([1, 2, 3]);

    document.dispatchEvent(new KeyboardEvent("keydown", { key: " ", bubbles: true }));
    expect(scoreHeader.getAttribute("aria-sort")).toBe("descending");

    // 清除排序以便测试按原序 0..1 行合并导航
    document.dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", bubbles: true }));
    expect(scoreHeader.getAttribute("aria-sort")).toBe("none");

    // 2. 点击合并格并按 Space 切换行勾选与 aria-selected
    deptSpan.dispatchEvent(new PointerEvent("pointerdown", { bubbles: true, button: 0 }));
    window.dispatchEvent(new PointerEvent("pointerup", { bubbles: true, button: 0 }));
    rootEl.focus();
    document.dispatchEvent(new KeyboardEvent("keydown", { key: " ", bubbles: true }));
    expect(grid.getSelectedRows().map((r) => r.id)).toEqual([1]);
    expect(
      container.querySelector<HTMLElement>(".ut-row[data-row-index='0']")?.getAttribute("aria-selected"),
    ).toBe("true");

    // 3. ArrowDown 跳过行 1（被 row 0 合并遮罩）直达行 2；ArrowUp 回退至行 0
    document.dispatchEvent(new KeyboardEvent("keydown", { key: "ArrowDown", bubbles: true }));
    expect(grid.getSelectedRange()).toEqual({
      startRow: 2,
      endRow: 2,
      startColId: "dept",
      endColId: "dept",
    });
    document.dispatchEvent(new KeyboardEvent("keydown", { key: "ArrowUp", bubbles: true }));
    expect(grid.getSelectedRange()).toEqual({
      startRow: 0,
      endRow: 0,
      startColId: "dept",
      endColId: "dept",
    });
  });

  it("short-circuits canDescendantScrollY without reading layout on normal cells and skips redundant idle re-render in fixed rowHeight mode", async () => {
    const vp = document.createElement("div");
    const row = document.createElement("div");
    row.className = "ut-row";
    const textCell = document.createElement("div");
    textCell.className = "ut-cell ut-cell--text";
    row.appendChild(textCell);
    vp.appendChild(row);
    document.body.appendChild(vp);

    let scrollHeightReads = 0;
    Object.defineProperty(textCell, "scrollHeight", {
      get: () => {
        scrollHeightReads++;
        return 100;
      },
      configurable: true,
    });
    expect(canDescendantScrollY(textCell, vp, 40)).toBe(false);
    expect(scrollHeightReads).toBe(0);

    // Fixed rowHeight: fast wheel delta >= 150 must NOT trigger post-idle forceRender
    let fmtCalls = 0;
    const container = createContainer();
    const grid = createGrid<Employee>(container, {
      columns: [
        {
          field: "dept",
          title: "部门",
          width: 140,
          formatter: ({ value }) => {
            fmtCalls++;
            return String(value ?? "");
          },
        },
      ],
      data: makeRows(60),
      rowHeight: 40,
      height: 200,
      getRowKey: (r) => r.id,
    });
    activeGrids.push(grid);
    const fmtAfterMount = fmtCalls;
    const vpEl = container.querySelector<HTMLElement>(".ut-viewport")!;
    vpEl.dispatchEvent(new WheelEvent("wheel", { deltaY: 200, bubbles: true, cancelable: true }));
    await new Promise((r) => setTimeout(r, 40));
    const fmtAfterScroll = fmtCalls;
    expect(fmtAfterScroll).toBeGreaterThanOrEqual(fmtAfterMount);
    await new Promise((r) => setTimeout(r, 170));
    expect(fmtCalls).toBe(fmtAfterScroll);
  });

  it("caches enum filter distinct options by dataVersion and supports chunked SearchModel.searchAsync + cancellation", async () => {
    const collectSpy = vi.spyOn(FilterModel.prototype, "collectDistinctOptions");
    const container = createContainer();
    const grid = createGrid<Employee>(container, {
      columns: [
        { field: "name", title: "姓名", width: 120 },
        { field: "dept", title: "部门", width: 120, filter: { type: "select" } },
      ],
      data: makeRows(5),
      rowHeight: 40,
      getRowKey: (r) => r.id,
    });
    activeGrids.push(grid);

    const filterBtn = container.querySelector<HTMLElement>(".ut-header-cell[data-col-id='dept'] [data-ut-filter]")!;
    // Open filter twice without changing dataVersion -> only 1 collectDistinctOptions call
    filterBtn.click();
    filterBtn.click();
    filterBtn.click();
    expect(collectSpy).toHaveBeenCalledTimes(1);

    // Mutate data -> dataVersion bumps -> opening filter refreshes cache
    grid.updateRow(1, { dept: "新部门" });
    filterBtn.click();
    filterBtn.click();
    expect(collectSpy).toHaveBeenCalledTimes(2);
    collectSpy.mockRestore();

    // Chunked SearchModel.searchAsync completes and finds all matches, and cancel stops early
    const colModel = new ColumnModel<Employee>();
    colModel.setColumns([
      { field: "name", title: "姓名", width: 120 },
      { field: "dept", title: "部门", width: 120 },
    ]);
    colModel.layout(400);
    const rows5k = makeRows(3000);
    const searchModel = new SearchModel<Employee>();

    const completed = await new Promise<number>((resolve) => {
      searchModel.searchAsync(
        {
          query: "架构组",
          getRowCount: () => rows5k.length,
          getItemAtRenderIndex: (idx) => ({
            row: rows5k[idx]!,
            rowKey: rows5k[idx]!.id,
            dataIndex: idx,
          }),
          columns: colModel.getDisplayColumns(),
        },
        {
          chunkBudgetMs: 2,
          onComplete: (res) => resolve(res.total),
        },
      );
    });
    expect(completed).toBe(1500);

    const rows25k = makeRows(25000);
    let cancelledCompleted = false;
    const cancel = searchModel.searchAsync(
      {
        query: "员工",
        getRowCount: () => rows25k.length,
        getItemAtRenderIndex: (idx) => ({
          row: rows25k[idx]!,
          rowKey: rows25k[idx]!.id,
          dataIndex: idx,
        }),
        columns: colModel.getDisplayColumns(),
      },
      {
        chunkBudgetMs: 2,
        onComplete: () => {
          cancelledCompleted = true;
        },
      },
    );
    cancel();
    await new Promise((r) => setTimeout(r, 30));
    expect(cancelledCompleted).toBe(false);
  });

  it("supports built-in type: seq column (compact width, default # title, seqStartIndex, formatter, summary/pinned empty, paste skip)", async () => {
    const container = createContainer();
    container.style.width = "800px";
    const grid = createGrid<Employee>(container, {
      columns: [
        { type: "seq", title: "", fixed: "left" },
        {
          type: "seq",
          title: "条目",
          seqStartIndex: 21,
          width: 72,
          formatter: ({ value }) => `#${String(value ?? "")}`,
        },
        { field: "name", title: "姓名", width: 120 },
        {
          field: "salary",
          title: "薪资",
          width: 120,
          summary: (rows) => rows.reduce((s, r) => s + r.salary, 0),
        },
      ],
      data: makeRows(3),
      pinnedTopRows: [{ id: 999, name: "置顶", dept: "总控", salary: 100 }],
      showSummary: true,
      rowHeight: 40,
      height: 280,
      getRowKey: (r) => r.id,
    });
    activeGrids.push(grid);

    const colModel = new ColumnModel<Employee>();
    colModel.setColumns([
      { type: "checkbox", title: "" },
      { type: "seq", title: "" },
      { field: "name", title: "姓名" },
    ]);
    colModel.layout(800);
    expect(colModel.getColumn("checkbox")?.width).toBe(40);
    expect(colModel.getColumn("seq")?.width).toBe(48);
    expect(colModel.getColumn("name")?.width).toBe(712);

    const seqHeader = container.querySelector<HTMLElement>(".ut-header-cell[data-col-id='seq']")!;
    expect(seqHeader.textContent?.trim()).toBe("#");
    expect(seqHeader.classList.contains("is-align-center")).toBe(true);

    const row0Seq = container.querySelector<HTMLElement>(
      ".ut-body .ut-row[data-row-index='0'] .ut-cell[data-col-id='seq']",
    )!;
    const row1Seq = container.querySelector<HTMLElement>(
      ".ut-body .ut-row[data-row-index='1'] .ut-cell[data-col-id='seq']",
    )!;
    const row0SeqCustom = container.querySelector<HTMLElement>(
      ".ut-body .ut-row[data-row-index='0'] .ut-cell[data-col-id='seq_2']",
    )!;
    expect(row0Seq.textContent?.trim()).toBe("1");
    expect(row1Seq.textContent?.trim()).toBe("2");
    expect(row0Seq.classList.contains("ut-cell--seq")).toBe(true);
    expect(row0Seq.classList.contains("is-align-center")).toBe(true);
    expect(row0SeqCustom.textContent?.trim()).toBe("#21");

    const pinnedTopSeq = container.querySelector<HTMLElement>(
      ".ut-pinned-top .ut-cell[data-col-id='seq']",
    )!;
    const summarySeq = container.querySelector<HTMLElement>(
      ".ut-row--summary .ut-cell[data-col-id='seq']",
    )!;
    expect(pinnedTopSeq.textContent?.trim()).toBe("");
    expect(summarySeq.textContent?.trim()).toBe("");
  });

  it("keeps FocusExpand open across body-teleported Element Plus / AntD dropdown clicks (pointerdown -> focusout null) and auto-elevates modal z-index", () => {
    const dialog = document.createElement("div");
    dialog.className = "el-dialog";
    dialog.style.position = "fixed";
    dialog.style.zIndex = "2000";
    document.body.appendChild(dialog);

    const container = document.createElement("div");
    container.style.width = "480px";
    container.style.height = "220px";
    dialog.appendChild(container);

    const grid = createGrid<Employee>(container, {
      columns: [
        { type: "seq", title: "#" },
        {
          field: "dept",
          title: "部门",
          width: 110,
          cellRenderer: {
            mount: (host, params) => {
              const wrap = document.createElement("div");
              wrap.className = "el-select";
              const input = document.createElement("input");
              input.setAttribute("role", "combobox");
              input.readOnly = true;
              input.value = String(params.value ?? "");
              wrap.appendChild(input);
              host.appendChild(wrap);
            },
          },
        },
        { field: "name", title: "姓名", width: 100 },
      ],
      data: makeRows(2),
      focusExpand: { minWidth: 260, onlyWhenOverflow: false },
      tooltip: { showDelay: 0 },
      getRowKey: (r) => r.id,
    });
    activeGrids.push({
      destroy: () => {
        grid.destroy();
        dialog.remove();
      },
    });

    const rootEl = container.querySelector<HTMLElement>(".ut-root")!;
    const bodyEl = container.querySelector<HTMLElement>(".ut-body")!;
    Object.defineProperty(rootEl, "getBoundingClientRect", {
      value: () => ({ left: 0, top: 0, right: 480, bottom: 220, width: 480, height: 220 }),
      configurable: true,
    });
    Object.defineProperty(bodyEl, "getBoundingClientRect", {
      value: () => ({ left: 0, top: 40, right: 480, bottom: 220, width: 480, height: 180 }),
      configurable: true,
    });

    const deptCell = container.querySelector<HTMLElement>(
      ".ut-body .ut-row[data-row-index='0'] .ut-cell[data-col-id='dept']",
    )!;
    Object.defineProperty(deptCell, "offsetWidth", { value: 110, configurable: true });
    Object.defineProperty(deptCell, "offsetHeight", { value: 40, configurable: true });
    Object.defineProperty(deptCell, "getBoundingClientRect", {
      value: () => ({ left: 60, top: 40, right: 170, bottom: 80, width: 110, height: 40 }),
      configurable: true,
    });
    const combobox = deptCell.querySelector<HTMLInputElement>("input[role='combobox']")!;
    combobox.dispatchEvent(new FocusEvent("focusin", { bubbles: true }));
    expect(deptCell.dataset.utFocusExpanded).toBe("1");

    // 模拟 Element Plus 挂载至 body 的下拉选项被点击（pointerdown 后紧接 focusout relatedTarget=null）
    const elPopper = document.createElement("div");
    elPopper.className = "el-popper el-select-dropdown";
    const elItem = document.createElement("li");
    elItem.className = "el-select-dropdown__item";
    elItem.textContent = "新部门";
    elPopper.appendChild(elItem);
    document.body.appendChild(elPopper);

    elItem.dispatchEvent(new PointerEvent("pointerdown", { bubbles: true, button: 0 }));
    combobox.dispatchEvent(new FocusEvent("focusout", { bubbles: true, relatedTarget: null }));
    grid.updateRow(1, { dept: "新部门" });
    expect(deptCell.dataset.utFocusExpanded).toBe("1");

    // 模拟 Ant Design Vue 下拉选项点击
    const antPopper = document.createElement("div");
    antPopper.className = "ant-select-dropdown";
    const antItem = document.createElement("div");
    antItem.className = "ant-select-item";
    antPopper.appendChild(antItem);
    document.body.appendChild(antPopper);

    antItem.dispatchEvent(new PointerEvent("pointerdown", { bubbles: true, button: 0 }));
    combobox.dispatchEvent(new FocusEvent("focusout", { bubbles: true, relatedTarget: null }));
    expect(deptCell.dataset.utFocusExpanded).toBe("1");

    // 点击外部非受保护节点应正常收起
    const outsideBtn = document.createElement("button");
    document.body.appendChild(outsideBtn);
    outsideBtn.dispatchEvent(new PointerEvent("pointerdown", { bubbles: true, button: 0 }));
    expect(deptCell.dataset.utFocusExpanded).toBeUndefined();

    // 高层级弹框内 Tooltip 自动抬升 z-index > 2000
    const nameCell = container.querySelector<HTMLElement>(
      ".ut-body .ut-row[data-row-index='0'] .ut-cell[data-col-id='name']",
    )!;
    Object.defineProperty(nameCell, "clientWidth", { value: 40, configurable: true });
    Object.defineProperty(nameCell, "scrollWidth", { value: 180, configurable: true });
    nameCell.dispatchEvent(new PointerEvent("pointerover", { bubbles: true }));
    const tip = document.body.querySelector<HTMLElement>(".ut-cell-tooltip")!;
    expect(tip.hidden).toBe(false);
    expect(Number(tip.style.zIndex)).toBeGreaterThan(2000);

    elPopper.remove();
    antPopper.remove();
    outsideBtn.remove();
  });

  it("supports showHeader toggle (showHeader: false / setShowHeader) and height: 'auto' content expansion", () => {
    const container = createContainer();
    const grid = createGrid<Employee>(container, {
      columns,
      data: makeRows(5),
      rowHeight: 40,
      height: "auto",
      showHeader: false,
      getRowKey: (r) => r.id,
    });
    activeGrids.push(grid);

    const rootEl = container.querySelector<HTMLElement>(".ut-root")!;
    const headerEl = container.querySelector<HTMLElement>(".ut-header")!;
    const bodyEl = container.querySelector<HTMLElement>(".ut-body")!;
    const yScrollbar = container.querySelector<HTMLElement>(".ut-scrollbar--y")!;

    expect(rootEl.classList.contains("ut-auto-height")).toBe(true);
    expect(rootEl.classList.contains("ut-no-header")).toBe(true);
    expect(headerEl.style.display).toBe("none");
    expect(bodyEl.style.height).toBe("200px");
    expect(bodyEl.querySelectorAll(".ut-row")).toHaveLength(5);
    expect(yScrollbar.classList.contains("is-hidden")).toBe(true);

    // Appending rows grows bodyEl.style.height automatically
    grid.applyTransaction({
      add: [
        { id: 100, name: "新成员A", dept: "基础架构", salary: 18000 },
        { id: 101, name: "新成员B", dept: "交互设计", salary: 19000 },
      ],
    });
    expect(bodyEl.style.height).toBe("280px");

    // Re-showing header restores display and layout cleanly
    grid.setShowHeader(true);
    expect(rootEl.classList.contains("ut-no-header")).toBe(false);
    expect(headerEl.style.display).toBe("");
    expect(headerEl.querySelectorAll(".ut-header-cell")).toHaveLength(columns.length);

    // Switching back to fixed height clears inline auto height on .ut-body
    grid.setHeight(320);
    expect(rootEl.classList.contains("ut-auto-height")).toBe(false);
    expect(rootEl.style.height).toBe("320px");
    expect(bodyEl.style.height).toBe("");
  });

  it("virtually culls offscreen rows in height: 'auto' mode (both initial & scrolled outer container)", () => {
    const outer = document.createElement("div");
    outer.style.height = "500px";
    outer.style.overflowY = "auto";
    outer.getBoundingClientRect = () =>
      ({ top: 0, bottom: 500, left: 0, right: 900, width: 900, height: 500, x: 0, y: 0, toJSON() {} }) as DOMRect;
    Object.defineProperty(outer, "clientHeight", { configurable: true, value: 500 });

    const container = document.createElement("div");
    outer.appendChild(container);
    document.body.appendChild(outer);

    const grid = createGrid<Employee>(container, {
      columns,
      data: makeRows(1000),
      rowHeight: 40,
      height: "auto",
      getRowKey: (r) => r.id,
    });
    activeGrids.push(grid);

    const bodyEl = container.querySelector<HTMLElement>(".ut-body")!;
    expect(bodyEl.style.height).toBe("40000px");

    // 即使 height: "auto"，初始 DOM 行数也被视口裁剪锁定在二十余行，而非全量 1000 行
    const initialRows = bodyEl.querySelectorAll<HTMLElement>(".ut-row");
    expect(initialRows.length).toBeGreaterThan(0);
    expect(initialRows.length).toBeLessThan(35);

    // 模拟外层容器向下滚动 12,000px（bodyRect.top = -12000）
    bodyEl.getBoundingClientRect = () =>
      ({
        top: -12000,
        bottom: 28000,
        left: 0,
        right: 900,
        width: 900,
        height: 40000,
        x: 0,
        y: -12000,
        toJSON() {},
      }) as DOMRect;
    outer.dispatchEvent(new Event("scroll"));

    const midRows = Array.from(bodyEl.querySelectorAll<HTMLElement>(".ut-row")).filter(
      (r) => r.style.display !== "none",
    );
    expect(midRows.length).toBeGreaterThan(0);
    expect(midRows.length).toBeLessThan(35);
    const hasMidOffset = midRows.some((r) => {
      const m = r.style.transform.match(/translate3d\([^,]+,\s*([-\d.]+)px/);
      return m ? Number(m[1]) >= 11500 && Number(m[1]) <= 12800 : false;
    });
    expect(hasMidOffset).toBe(true);

    // 当整张表格完全位于可视区之外（低于视口 bottom + 500px 缓冲）时，活跃行数为 0
    bodyEl.getBoundingClientRect = () =>
      ({
        top: 1500,
        bottom: 41500,
        left: 0,
        right: 900,
        width: 900,
        height: 40000,
        x: 0,
        y: 1500,
        toJSON() {},
      }) as DOMRect;
    outer.dispatchEvent(new Event("scroll"));
    const offscreenAllRows = bodyEl.querySelectorAll<HTMLElement>(".ut-row");
    const offscreenVisibleRows = Array.from(offscreenAllRows).filter(
      (r) => r.style.display !== "none",
    );
    expect(offscreenVisibleRows).toHaveLength(0);
    expect(offscreenAllRows.length).toBeLessThanOrEqual(8);

    grid.destroy();
    outer.remove();
  });

  it("supports multi-line ellipsis via showOverflow: number | { lines, tooltip } and cleans up clamp styles when switching columns", () => {
    const container = createContainer();
    const grid = createGrid<{
      id: number;
      twoLines: string;
      customTwoLines: string;
      threeNoTip: string;
      oneLine: string;
    }>(
      container,
      {
        columns: [
          { field: "twoLines", title: "两行省略含提示", width: 120, showOverflow: 2, showHeaderOverflow: 2 },
          {
            field: "customTwoLines",
            title: "自定义两行省略",
            width: 120,
            showOverflow: 2,
            cellRenderer: {
              mount(el, { value }) {
                el.textContent = String(value ?? "");
              },
              update(el, { value }) {
                el.textContent = String(value ?? "");
              },
            },
          },
          {
            field: "threeNoTip",
            title: "三行省略无提示",
            width: 120,
            showOverflow: { lines: 3, tooltip: false },
          },
          { field: "oneLine", title: "单行默认", width: 120 },
        ],
        data: [
          {
            id: 1,
            twoLines: "这是一段非常长用于测试两行之后再显示省略号并且支持悬停弹出完整内容提示的测试文案",
            customTwoLines: "超级管理员,数据字典专用,测试角色A,测试角色B,测试角色C",
            threeNoTip: "这是一段三行省略号但禁用悬停提示气泡的长文本测试内容",
            oneLine: "单行溢出内容",
          },
        ],
        rowHeight: 68,
        height: 220,
        tooltip: { showDelay: 0 },
        rowKey: "id",
      },
    );
    activeGrids.push(grid);

    const twoHeader = container.querySelector<HTMLElement>(".ut-header-cell[data-col-id='twoLines']")!;
    expect(twoHeader.classList.contains("ut-header-cell--clamp")).toBe(true);
    expect(twoHeader.style.getPropertyValue("--ut-line-clamp")).toBe("2");

    const twoCell = container.querySelector<HTMLElement>(".ut-body .ut-cell[data-col-id='twoLines']")!;
    const threeCell = container.querySelector<HTMLElement>(".ut-body .ut-cell[data-col-id='threeNoTip']")!;
    const oneCell = container.querySelector<HTMLElement>(".ut-body .ut-cell[data-col-id='oneLine']")!;

    expect(twoCell.classList.contains("ut-cell--clamp")).toBe(true);
    expect(twoCell.style.getPropertyValue("--ut-line-clamp")).toBe("2");
    expect(twoCell.querySelector(".ut-cell-text")?.textContent).toContain("这是一段非常长");

    const customTwoCell = container.querySelector<HTMLElement>(
      ".ut-body .ut-cell[data-col-id='customTwoLines']",
    )!;
    expect(customTwoCell.classList.contains("ut-cell--clamp")).toBe(true);
    expect(customTwoCell.style.getPropertyValue("--ut-line-clamp")).toBe("2");
    expect(customTwoCell.querySelector(".ut-cell-content")?.textContent).toContain("超级管理员");

    expect(threeCell.classList.contains("ut-cell--clamp")).toBe(true);
    expect(threeCell.style.getPropertyValue("--ut-line-clamp")).toBe("3");
    expect(oneCell.classList.contains("ut-cell--clamp")).toBe(false);
    expect(oneCell.style.getPropertyValue("--ut-line-clamp")).toBe("");

    // threeNoTip 配置 tooltip: false，即使纵向溢出也不弹出 Tooltip
    const threeText = threeCell.querySelector<HTMLElement>(".ut-cell-text")!;
    Object.defineProperty(threeText, "clientWidth", { value: 100, configurable: true });
    Object.defineProperty(threeText, "clientHeight", { value: 54, configurable: true });
    Object.defineProperty(threeText, "scrollHeight", { value: 96, configurable: true });
    threeCell.dispatchEvent(new PointerEvent("pointerover", { bubbles: true }));
    expect(document.body.querySelector(".ut-cell-tooltip")).toBeNull();

    // twoLines 开启 tooltip 提示：纵向溢出时悬停弹出完整内容 Tooltip
    const twoText = twoCell.querySelector<HTMLElement>(".ut-cell-text")!;
    Object.defineProperty(twoText, "clientWidth", { value: 100, configurable: true });
    Object.defineProperty(twoText, "clientHeight", { value: 38, configurable: true });
    Object.defineProperty(twoText, "scrollHeight", { value: 78, configurable: true });
    twoCell.dispatchEvent(new PointerEvent("pointerover", { bubbles: true }));
    const tipEl = document.body.querySelector<HTMLElement>(".ut-cell-tooltip")!;
    expect(tipEl.hidden).toBe(false);
    expect(tipEl.textContent).toContain("支持悬停弹出完整内容提示");

    // 动态切换表级 showOverflow: false -> 2 应实时切换 CSS 类与省略行数
    grid.setShowOverflow(false);
    const wrappedOneCell = container.querySelector<HTMLElement>(
      '.ut-row[data-row-index="0"] .ut-cell[data-col-id="oneLine"]',
    )!;
    expect(wrappedOneCell.classList.contains("ut-cell--wrap")).toBe(true);
    expect(wrappedOneCell.classList.contains("ut-cell--clamp")).toBe(false);

    grid.setShowOverflow(2);
    const clampedOneCell = container.querySelector<HTMLElement>(
      '.ut-row[data-row-index="0"] .ut-cell[data-col-id="oneLine"]',
    )!;
    expect(clampedOneCell.classList.contains("ut-cell--clamp")).toBe(true);
    expect(clampedOneCell.style.getPropertyValue("--ut-line-clamp")).toBe("2");
  });

  it("applies disabled state and .ut-selector-hit.is-disabled to uncheckable checkbox and radio rows", () => {
    const container = createContainer();
    const grid = createGrid<{ id: number; name: string; locked?: boolean }>(container, {
      columns: [
        { type: "checkbox", title: "", width: 44 },
        { type: "radio", title: "单选", width: 52 },
        { field: "name", title: "姓名", width: 120 },
      ],
      data: [
        { id: 1, name: "可选行" },
        { id: 2, name: "禁用未选" , locked: true },
        { id: 3, name: "锁定已选", locked: true },
      ],
      rowKey: "id",
      selection: {
        checkable: (row) => !row.locked,
        defaultSelectedRowKeys: [1, 3],
        defaultRadioRowKey: 3,
      },
      height: 220,
    });
    activeGrids.push(grid);

    const checkRow = (rowIdx: number) => {
      const row = container.querySelector<HTMLElement>(`.ut-row[data-row-index="${rowIdx}"]`)!;
      const cbHit = row.querySelector<HTMLElement>('.ut-cell[data-col-id="checkbox"] .ut-selector-hit')!;
      const cbInput = cbHit.querySelector<HTMLInputElement>(".ut-checkbox-input")!;
      const rdHit = row.querySelector<HTMLElement>('.ut-cell[data-col-id="radio"] .ut-selector-hit')!;
      const rdInput = rdHit.querySelector<HTMLInputElement>(".ut-radio-input")!;
      return { cbHit, cbInput, rdHit, rdInput };
    };

    const r0 = checkRow(0);
    expect(r0.cbInput.disabled).toBe(false);
    expect(r0.cbInput.checked).toBe(true);
    expect(r0.cbHit.classList.contains("is-disabled")).toBe(false);
    expect(r0.rdInput.disabled).toBe(false);
    expect(r0.rdHit.classList.contains("is-disabled")).toBe(false);

    const r1 = checkRow(1);
    expect(r1.cbInput.disabled).toBe(true);
    expect(r1.cbInput.checked).toBe(false);
    expect(r1.cbHit.classList.contains("is-disabled")).toBe(true);
    expect(r1.rdInput.disabled).toBe(true);
    expect(r1.rdInput.checked).toBe(false);
    expect(r1.rdHit.classList.contains("is-disabled")).toBe(true);

    // checkable=false 的行多选态会被 syncRows 自动过滤，单选则保留禁用+选中样式
    const r2 = checkRow(2);
    expect(r2.cbInput.disabled).toBe(true);
    expect(r2.cbInput.checked).toBe(false);
    expect(r2.cbHit.classList.contains("is-disabled")).toBe(true);
    expect(r2.rdInput.disabled).toBe(true);
    expect(r2.rdInput.checked).toBe(true);
    expect(r2.rdHit.classList.contains("is-disabled")).toBe(true);

    const checkboxPayloads: Array<{ checked?: boolean; rowKey?: unknown; isAll?: boolean; count: number }> = [];
    grid.on("checkbox-change", (p) => {
      checkboxPayloads.push({
        checked: p.checked,
        rowKey: p.rowKey,
        isAll: p.isAll,
        count: p.state.selectedCount,
      });
    });

    // 尝试点击禁用复选框/单选框或通过 API 切换禁用行，状态不可改变
    r1.cbInput.click();
    r1.rdInput.click();
    grid.toggleRowSelection(2, true);
    expect(grid.getSelectionState().selectedKeys).toEqual([1]);
    expect(grid.getRadioRowKey()).toBe(3);

    // 验证 checkbox-change 上下文及 grid.clearRadio
    grid.toggleRowSelection(1, false);
    grid.toggleAllSelection(true);
    grid.clearSelection();
    expect(checkboxPayloads).toEqual([
      { checked: false, rowKey: 1, isAll: undefined, count: 0 },
      { checked: true, rowKey: undefined, isAll: true, count: 1 },
      { checked: false, rowKey: undefined, isAll: undefined, count: 0 },
    ]);
    grid.clearRadio();
    expect(grid.getRadioRowKey()).toBeNull();
  });

  it("renders unified 3-state editIcon across table and columns with localization support", () => {
    const container = createContainer();
    const grid = createGrid<Employee>(container, {
      columns: [
        { field: "name", title: "姓名", width: 140, editIcon: true },
        { field: "dept", title: "部门", width: 140, editIcon: "点击修改部门" },
        { field: "salary", title: "月薪", width: 120 },
      ],
      data: [{ id: 1, name: "张伟", dept: "研发", salary: 12000 }],
      rowKey: "id",
      editIcon: false,
      height: 200,
    });
    activeGrids.push(grid);

    const nameHeader = container.querySelector<HTMLElement>('.ut-header-cell[data-col-id="name"]')!;
    const deptHeader = container.querySelector<HTMLElement>('.ut-header-cell[data-col-id="dept"]')!;
    const salaryHeader = container.querySelector<HTMLElement>('.ut-header-cell[data-col-id="salary"]')!;

    // 初始化 editIcon=false 时强制全表隐藏
    expect(nameHeader.classList.contains("is-editable")).toBe(false);
    expect(nameHeader.querySelector(".ut-header-edit-icon")).toBeNull();

    // 传入 undefined 恢复为按单列配置展示（name / dept 显示，salary 不显示）
    grid.setEditIcon(undefined);
    const nameIcon = nameHeader.querySelector<HTMLElement>(".ut-header-edit-icon");
    const deptIcon = deptHeader.querySelector<HTMLElement>(".ut-header-edit-icon");
    expect(nameHeader.classList.contains("is-editable")).toBe(true);
    expect(nameIcon?.style.display).toBe("");
    expect(nameIcon?.title).toBe("可编辑");
    expect(deptIcon?.title).toBe("点击修改部门");
    expect(salaryHeader.querySelector(".ut-header-edit-icon")).toBeNull();

    // 表格级传入 true 后，未显式关闭的数据列 salary 也自动继承展示
    grid.setEditIcon(true);
    const salaryIcon = salaryHeader.querySelector<HTMLElement>(".ut-header-edit-icon");
    expect(salaryIcon?.style.display).toBe("");
    expect(salaryIcon?.title).toBe("可编辑");

    // 切换语言后默认文案同步刷新，自定义文案保持不变
    grid.setLocale(EN_US_LOCALE);
    expect(nameIcon?.title).toBe("Editable");
    expect(salaryIcon?.title).toBe("Editable");
    expect(deptIcon?.title).toBe("点击修改部门");

    // 再次传 false 后，所有已池化编辑图标隐藏
    grid.setEditIcon(false);
    expect(nameHeader.classList.contains("is-editable")).toBe(false);
    expect(nameIcon?.style.display).toBe("none");
    expect(deptIcon?.style.display).toBe("none");
    expect(salaryIcon?.style.display).toBe("none");
  });

  it("supports table-level align, resizable, sortable, minWidth, and filter with per-column overrides", () => {
    const container = createContainer();
    const grid = createGrid<Employee>(container, {
      columns: [
        { type: "seq", title: "#" },
        { field: "name", title: "姓名" },
        { field: "dept", title: "部门", align: "left", filter: false },
        { field: "salary", title: "月薪", align: "right", resizable: true, sortable: false },
      ],
      data: [
        { id: 1, name: "张伟", dept: "研发", salary: 18000 },
        { id: 2, name: "李娜", dept: "产品", salary: 12000 },
      ],
      rowKey: "id",
      align: "center",
      resizable: false,
      sortable: true,
      minWidth: 96,
      filter: true,
      height: 220,
    });
    activeGrids.push(grid);

    const seqHeader = container.querySelector<HTMLElement>('.ut-header-cell[data-col-id="seq"]')!;
    const nameHeader = container.querySelector<HTMLElement>('.ut-header-cell[data-col-id="name"]')!;
    const deptHeader = container.querySelector<HTMLElement>('.ut-header-cell[data-col-id="dept"]')!;
    const salaryHeader = container.querySelector<HTMLElement>('.ut-header-cell[data-col-id="salary"]')!;
    const firstRowNameCell = container.querySelector<HTMLElement>(
      '.ut-body .ut-row[data-row-index="0"] .ut-cell[data-col-id="name"]',
    )!;
    const firstRowSalaryCell = container.querySelector<HTMLElement>(
      '.ut-body .ut-row[data-row-index="0"] .ut-cell[data-col-id="salary"]',
    )!;

    // 1. 表级默认 + 单列覆盖 + 功能列豁免
    expect(seqHeader.querySelector("[data-ut-sort]")).toBeNull();
    expect(seqHeader.querySelector("[data-ut-filter]")).toBeNull();
    expect(nameHeader.classList.contains("is-align-center")).toBe(true);
    expect(firstRowNameCell.classList.contains("is-align-center")).toBe(true);
    expect(nameHeader.querySelector("[data-ut-sort]")).not.toBeNull();
    expect(nameHeader.querySelector("[data-ut-filter]")).not.toBeNull();
    expect(nameHeader.querySelector("[data-ut-resizer]")).toBeNull();

    expect(deptHeader.classList.contains("is-align-center")).toBe(false);
    expect(deptHeader.querySelector("[data-ut-filter]")).toBeNull();

    expect(salaryHeader.classList.contains("is-align-right")).toBe(true);
    expect(firstRowSalaryCell.classList.contains("is-align-right")).toBe(true);
    expect(salaryHeader.querySelector("[data-ut-sort]")).toBeNull();
    expect(salaryHeader.querySelector("[data-ut-resizer]")).not.toBeNull();

    // 2. 点击继承来的排序图标可正常排序
    nameHeader.querySelector<HTMLElement>("[data-ut-sort]")!.click();
    expect(grid.getSorts()).toEqual([{ colId: "name", order: "asc" }]);

    // 3. 运行时批量切换 setColumnDefaults
    grid.setColumnDefaults({ align: "left", resizable: true, sortable: false, filter: false });
    expect(nameHeader.classList.contains("is-align-center")).toBe(false);
    expect(firstRowNameCell.classList.contains("is-align-center")).toBe(false);
    expect(nameHeader.querySelector<HTMLElement>("[data-ut-sort]")?.style.display).toBe("none");
    expect(nameHeader.querySelector<HTMLElement>("[data-ut-filter]")?.style.display).toBe("none");
    expect(nameHeader.querySelector<HTMLElement>("[data-ut-resizer]")?.style.display).toBe("");
    // 单列显式设置仍不受影响
    expect(salaryHeader.classList.contains("is-align-right")).toBe(true);
  });

  it("auto-shows first validation error tooltip after validate() when showErrorTooltip or validate showTooltip is enabled", async () => {
    const container = createContainer();
    const grid = createGrid<Employee>(container, {
      columns: [
        { field: "name", title: "姓名", width: 120 },
        { field: "salary", title: "月薪", width: 120 },
      ],
      data: [
        { id: 1, name: "张伟", dept: "研发", salary: 8000 },
        { id: 2, name: "", dept: "研发", salary: 2000 },
      ],
      rowKey: "id",
      showErrorTooltip: true,
      rowSchema: (row) => {
        const errs: Record<string, string> = {};
        if (!row.name.trim()) errs.name = "姓名不能为空";
        if (row.salary < 5000) errs.salary = "月薪不能低于 5000";
        return Object.keys(errs).length > 0 ? errs : null;
      },
      height: 220,
    });
    activeGrids.push(grid);

    // 1. validate() 失败时自动在首个报错格弹出气泡
    await grid.validate();
    const tipEl = document.querySelector<HTMLElement>(".ut-error-tooltip");
    expect(tipEl).not.toBeNull();
    expect(tipEl?.hidden).toBe(false);
    expect(tipEl?.textContent).toBe("姓名不能为空");

    // 2. 点击网格外部自动关闭气泡
    document.body.dispatchEvent(new PointerEvent("pointerdown", { bubbles: true }));
    expect(tipEl?.hidden).toBe(true);

    // 3. 单次传入 showTooltip: false 可覆盖全局开关
    await grid.validate(undefined, { showTooltip: false });
    expect(tipEl?.hidden).toBe(true);

    // 4. 关闭全局开关但单次传入 showTooltip: true 仍会弹出，并在 clearValidation 后收起
    grid.setShowErrorTooltip(false);
    await grid.validate(undefined, { showTooltip: true });
    expect(tipEl?.hidden).toBe(false);
    expect(tipEl?.textContent).toBe("姓名不能为空");

    grid.clearValidation([2]);
    expect(tipEl?.hidden).toBe(true);

    // 5. setShowErrorTooltip(false) 会立即收起已显示的气泡；修复数据重新校验通过也不会弹出
    grid.setShowErrorTooltip(true);
    await grid.validate();
    expect(tipEl?.hidden).toBe(false);
    grid.setShowErrorTooltip(false);
    expect(tipEl?.hidden).toBe(true);

    grid.updateRow(2, { name: "李娜", salary: 6000 });
    grid.setShowErrorTooltip(true);
    const passed = await grid.validate();
    expect(passed).toBeNull();
    expect(tipEl?.hidden).toBe(true);

    // 6. 指定 rowKeys 单行校验时，仅聚焦并弹出目标行错误，不跳到其他已有报错行
    grid.updateRow(1, { name: "", salary: 8000 });
    grid.updateRow(2, { name: "李娜", salary: 3000 });
    await grid.validate([2]);
    expect(tipEl?.hidden).toBe(false);
    expect(tipEl?.textContent).toBe("月薪不能低于 5000");

    // 仅修正第 2 行并重新单行校验后，气泡应直接收起而不跳到第 1 行
    grid.updateRow(2, { name: "李娜", salary: 7000 });
    await grid.validate([2]);
    expect(tipEl?.hidden).toBe(true);
  });

  it("行级写时复制（CoW）不污染外部原对象，且 getData 与 getDisplayData 语义分离", () => {
    interface NestedRow {
      id: number;
      dept: string;
      salary: number;
      profile: { city: string };
    }
    const rawRows: NestedRow[] = [
      { id: 1, dept: "架构组", salary: 30000, profile: { city: "深圳" } },
      { id: 2, dept: "平台组", salary: 20000, profile: { city: "上海" } },
      { id: 3, dept: "架构组", salary: 10000, profile: { city: "北京" } },
    ];
    const origRow0 = rawRows[0]!;
    const origProfile0 = origRow0.profile;
    const container = createContainer();

    const grid = createGrid<NestedRow>(container, {
      rowKey: "id",
      rowHeight: 40,
      undoRedo: true,
      columns: [
        { field: "dept", title: "部门", width: 120, filter: true },
        { field: "salary", title: "月薪", width: 120, sortable: true },
        { field: "profile.city", title: "城市", width: 120 },
      ],
      data: rawRows,
    });

    // 1. 筛选 + 排序后，getDisplayData 返回视图数据，getData 仍返回完整全量数据
    grid.setFilter("dept", { type: "text", text: "架构组" });
    const salaryHeader = container.querySelector<HTMLElement>(".ut-header-cell[data-col-id='salary']")!;
    salaryHeader.focus();
    document.dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", bubbles: true }));
    expect(grid.getDisplayData().map((r) => r.id)).toEqual([3, 1]);
    expect(grid.getData().map((r) => r.id)).toEqual([1, 2, 3]);

    // 2. updateRow 修改顶层字段与嵌套路径，外部原对象与原嵌套对象均保持不可变
    grid.updateRow(1, { salary: 35000, "profile.city": "杭州" } as unknown as Partial<NestedRow>, "user");
    expect(origRow0.salary).toBe(30000);
    expect(origProfile0.city).toBe("深圳");
    const updatedRow1 = grid.getData().find((r) => r.id === 1)!;
    expect(updatedRow1).not.toBe(origRow0);
    expect(updatedRow1.profile).not.toBe(origProfile0);
    expect(updatedRow1.salary).toBe(35000);
    expect(updatedRow1.profile.city).toBe("杭州");
    expect(grid.getDisplayData().find((r) => r.id === 1)).toBe(updatedRow1);

    // 3. 被筛选隐藏的行（id=2）也能被 updateRow 更新且不污染外部对象
    const origRow1 = rawRows[1]!;
    grid.updateRow(2, { salary: 26000 }, "api");
    expect(origRow1.salary).toBe(20000);
    expect(grid.getData().find((r) => r.id === 2)?.salary).toBe(26000);

    // 4. applyTransaction update 同样不修改外部原对象
    grid.applyTransaction({ update: [{ id: 1, dept: "架构组", salary: 38000, profile: { city: "成都" } }] });
    expect(origRow0.salary).toBe(30000);
    expect(grid.getData().find((r) => r.id === 1)?.salary).toBe(38000);

    // 5. revertData 回滚后恢复原始行对象引用，且差量集清空
    grid.revertData();
    expect(grid.getData().find((r) => r.id === 1)).toBe(origRow0);
    expect(grid.getData().find((r) => r.id === 2)).toBe(origRow1);
    expect(grid.getRecordset().updateRecords).toHaveLength(0);

    // 6. 先编辑再删除的行调用 revertData 不会复活或残留原始快照
    grid.updateRow(1, { salary: 41000 }, "user");
    grid.applyTransaction({ remove: [1] });
    expect(grid.getData().find((r) => r.id === 1)).toBeUndefined();
    grid.revertData();
    expect(grid.getData().find((r) => r.id === 1)).toBeUndefined();
    expect(grid.getRecordset().updateRecords).toHaveLength(0);

    grid.destroy();
  });

  it("anchors scroll position and preserves unchanged row heights across setData() insertions", () => {
    const container = createContainer();
    const initialRows = Array.from({ length: 40 }, (_, i) => ({
      id: i + 1,
      name: `Row-${i + 1}`,
    }));
    const grid = createGrid<{ id: number; name: string }>(container, {
      columns: [{ field: "name", title: "名称", width: 200 }],
      data: initialRows,
      rowKey: "id",
      rowHeight: 40,
      height: 240,
    });
    activeGrids.push(grid);

    // Scroll down to row 15 (scrollTop = 560 -> row index 14 at top)
    grid.setScrollPosition({ scrollTop: 560 });
    expect(grid.getScrollPosition().scrollTop).toBe(560);

    // Prepend 3 new rows above the current viewport via setData() while keeping existing row references
    const prepended = [
      { id: 1001, name: "New-1" },
      { id: 1002, name: "New-2" },
      { id: 1003, name: "New-3" },
    ];
    grid.setData([...prepended, ...initialRows]);

    // Scroll position should shift by +120px (3 * 40px) so row 15 stays anchored at the exact same viewport Y
    expect(grid.getScrollPosition().scrollTop).toBe(680);

    // Replacing with a completely disjoint dataset must not anchor to a missing key
    const freshRows = Array.from({ length: 5 }, (_, i) => ({
      id: 2000 + i,
      name: `Fresh-${i}`,
    }));
    grid.setData(freshRows);
    expect(grid.getScrollPosition().scrollTop).toBe(0);

    grid.destroy();
  });

  it("allows native double-click text selection inside a focused cell when rangeSelection is enabled", () => {
    const container = createContainer();
    const grid = createGrid<{ id: number; code: string }>(container, {
      columns: [{ field: "code", title: "编码", width: 200 }],
      data: [{ id: 1, code: "ORD-2026-8899" }],
      rowKey: "id",
      rangeSelection: true,
      height: 180,
    });
    activeGrids.push(grid);

    const cellEl = container.querySelector<HTMLElement>('.ut-cell[data-col-id="code"]')!;
    const rootEl = container.querySelector<HTMLElement>(".ut-root")!;

    // 1st pointerdown (detail=0, matching real browsers) selects the cell
    const firstDown = new PointerEvent("pointerdown", {
      bubbles: true,
      cancelable: true,
      button: 0,
      clientX: 40,
      clientY: 60,
    });
    cellEl.dispatchEvent(firstDown);
    expect(firstDown.defaultPrevented).toBe(true);
    expect(cellEl.classList.contains("is-in-range")).toBe(true);
    window.dispatchEvent(new PointerEvent("pointerup", { bubbles: true }));
    expect(rootEl.classList.contains("is-range-dragging")).toBe(false);

    // 2nd rapid pointerdown at same position (double-click, detail still 0) must NOT preventDefault
    const secondDown = new PointerEvent("pointerdown", {
      bubbles: true,
      cancelable: true,
      button: 0,
      clientX: 41,
      clientY: 61,
    });
    cellEl.dispatchEvent(secondDown);
    expect(secondDown.defaultPrevented).toBe(false);
    expect(rootEl.classList.contains("is-range-dragging")).toBe(false);

    grid.destroy();
  });

  it("defaults rangeSelection to false and supports per-column rangeSelection override", () => {
    // 1. Default table (rangeSelection omitted -> false) with one column opting in
    const container1 = createContainer();
    const grid1 = createGrid<{ id: number; orderNo: string; amount: number }>(container1, {
      columns: [
        { field: "orderNo", title: "单号", width: 160 },
        { field: "amount", title: "金额", width: 120, rangeSelection: true },
      ],
      data: [{ id: 1, orderNo: "ORD-1001", amount: 520 }],
      rowKey: "id",
      height: 180,
    });
    activeGrids.push(grid1);

    const orderCell1 = container1.querySelector<HTMLElement>('.ut-cell[data-col-id="orderNo"]')!;
    const amountCell1 = container1.querySelector<HTMLElement>('.ut-cell[data-col-id="amount"]')!;

    const downOrder1 = new PointerEvent("pointerdown", { bubbles: true, cancelable: true, button: 0 });
    orderCell1.dispatchEvent(downOrder1);
    expect(downOrder1.defaultPrevented).toBe(false);
    expect(orderCell1.classList.contains("is-in-range")).toBe(false);

    const downAmount1 = new PointerEvent("pointerdown", { bubbles: true, cancelable: true, button: 0 });
    amountCell1.dispatchEvent(downAmount1);
    window.dispatchEvent(new PointerEvent("pointerup", { bubbles: true }));
    expect(downAmount1.defaultPrevented).toBe(true);
    expect(amountCell1.classList.contains("is-in-range")).toBe(true);

    // 2. Table rangeSelection: true with one column opting out (rangeSelection: false)
    const container2 = createContainer();
    const grid2 = createGrid<{ id: number; orderNo: string; amount: number }>(container2, {
      columns: [
        { field: "orderNo", title: "单号", width: 160, rangeSelection: false },
        { field: "amount", title: "金额", width: 120 },
      ],
      data: [{ id: 1, orderNo: "ORD-1001", amount: 520 }],
      rowKey: "id",
      rangeSelection: true,
      height: 180,
    });
    activeGrids.push(grid2);

    const orderCell2 = container2.querySelector<HTMLElement>('.ut-cell[data-col-id="orderNo"]')!;
    const amountCell2 = container2.querySelector<HTMLElement>('.ut-cell[data-col-id="amount"]')!;

    const downOrder2 = new PointerEvent("pointerdown", { bubbles: true, cancelable: true, button: 0 });
    orderCell2.dispatchEvent(downOrder2);
    expect(downOrder2.defaultPrevented).toBe(false);
    expect(orderCell2.classList.contains("is-in-range")).toBe(false);

    const downAmount2 = new PointerEvent("pointerdown", { bubbles: true, cancelable: true, button: 0 });
    amountCell2.dispatchEvent(downAmount2);
    window.dispatchEvent(new PointerEvent("pointerup", { bubbles: true }));
    expect(downAmount2.defaultPrevented).toBe(true);
    expect(amountCell2.classList.contains("is-in-range")).toBe(true);

    grid1.destroy();
    grid2.destroy();
  });

  it("scopes .ut-dragging-scrollbar to .ut-root without mutating document.body", () => {
    const container = createContainer();
    const rows = Array.from({ length: 40 }, (_, i) => ({
      id: i + 1,
      name: `Row-${i + 1}`,
    }));
    const grid = createGrid<{ id: number; name: string }>(container, {
      columns: [
        { field: "id", title: "ID", width: 80 },
        { field: "name", title: "名称", width: 200 },
      ],
      data: rows,
      rowKey: "id",
      rowHeight: 40,
      height: 240,
    });
    activeGrids.push(grid);

    const rootEl = container.querySelector<HTMLElement>(".ut-root")!;
    const thumbEl = container.querySelector<HTMLElement>(".ut-scrollbar--y .ut-scrollbar-thumb")!;
    expect(thumbEl).not.toBeNull();

    thumbEl.dispatchEvent(
      new PointerEvent("pointerdown", {
        pointerId: 1,
        clientY: 20,
        button: 0,
        bubbles: true,
        cancelable: true,
      }),
    );
    expect(rootEl.classList.contains("ut-dragging-scrollbar")).toBe(true);
    expect(document.body.classList.contains("ut-dragging-scrollbar")).toBe(false);

    thumbEl.dispatchEvent(
      new PointerEvent("pointerup", {
        pointerId: 1,
        clientY: 80,
        button: 0,
        bubbles: true,
      }),
    );
    expect(rootEl.classList.contains("ut-dragging-scrollbar")).toBe(false);
    expect(document.body.classList.contains("ut-dragging-scrollbar")).toBe(false);

    grid.destroy();
  });

  it("reuses isomorphic row slots for tree branch and leaf rows during scrolling", () => {
    interface TreeRow {
      id: string;
      name: string;
      isBranch?: boolean;
      children?: TreeRow[];
    }
    const container = createContainer();
    const data: TreeRow[] = Array.from({ length: 20 }, (_, i) => ({
      id: `dept-${i}`,
      name: `Dept ${i}`,
      isBranch: true,
      children: [
        { id: `user-${i}-a`, name: `User ${i}A` },
        { id: `user-${i}-b`, name: `User ${i}B` },
        { id: `user-${i}-c`, name: `User ${i}C` },
      ],
    }));

    const shapeSwaps: number[] = [];
    const slotKindMap = new WeakMap<HTMLElement, boolean>();
    const grid = createGrid<TreeRow>(container, {
      columns: [
        {
          field: "name",
          title: "名称",
          width: 240,
          cellRenderer: {
            reuseOnRecycle: true,
            mount(el, { row }) {
              slotKindMap.set(el, Boolean(row.isBranch));
              el.textContent = row.name;
            },
            update(el, { row }) {
              const prev = slotKindMap.get(el);
              const next = Boolean(row.isBranch);
              if (prev !== undefined && prev !== next) {
                shapeSwaps.push(1);
              }
              slotKindMap.set(el, next);
              el.textContent = row.name;
            },
          },
        },
      ],
      data,
      rowKey: "id",
      rowHeight: 40,
      height: 240,
      tree: {
        childrenField: "children",
        treeColId: "name",
        defaultExpandAll: true,
      },
    });
    activeGrids.push(grid);

    // 记录首屏分支行与叶节点行所在的 DOM 槽位引用
    const branchRowEl = container.querySelector<HTMLElement>('.ut-row[data-row-key="dept-0"]')!;
    const leafRowEl = container.querySelector<HTMLElement>('.ut-row[data-row-key="user-0-a"]')!;
    expect(branchRowEl).not.toBeNull();
    expect(leafRowEl).not.toBeNull();

    // 滚动 640px（4 个完整部门块 / 16 行），使首屏分支行与叶节点行离屏并被后续同形态行复用
    grid.setScrollPosition({ scrollTop: 640 });

    expect(branchRowEl.dataset.rowKey?.startsWith("dept-")).toBe(true);
    expect(branchRowEl.dataset.rowKey).not.toBe("dept-0");
    expect(shapeSwaps.length).toBe(0);

    grid.destroy();
  });

  it("assigns stable WeakMap row keys without mutating rows and preserves keys across delete/CoW update", () => {
    interface DraftRow {
      name: string;
      amount: number;
    }
    const rowA: DraftRow = { name: "新增项A", amount: 100 };
    const rowB: DraftRow = { name: "新增项B", amount: 200 };
    const rowC: DraftRow = { name: "新增项C", amount: 300 };

    const container = createContainer();
    const grid = createGrid<DraftRow>(container, {
      columns: [
        { type: "checkbox", title: "", width: 44 },
        { field: "name", title: "名称", width: 160 },
        { field: "amount", title: "金额", width: 100 },
      ],
      data: [rowA, rowB, rowC],
      height: 240,
    });
    activeGrids.push(grid);

    const keyA = grid.getRowKey(rowA);
    const keyB = grid.getRowKey(rowB);
    const keyC = grid.getRowKey(rowC);
    expect(String(keyA).startsWith("__ut_row_")).toBe(true);
    expect(new Set([keyA, keyB, keyC]).size).toBe(3);
    expect(Object.keys(rowA)).toEqual(["name", "amount"]);
    expect(Object.keys(rowC)).toEqual(["name", "amount"]);

    // 勾选第 3 行后删除第 1 行，主键与选中态不得因下标前移而串行
    grid.toggleRowSelection(keyC, true);
    grid.applyTransaction({ remove: [keyA] });
    expect(grid.getRowKey(rowC)).toBe(keyC);
    expect(grid.isRowSelected(keyC)).toBe(true);
    expect(grid.isRowSelected(keyB)).toBe(false);
    expect(grid.getSelectedRows()).toEqual([rowC]);

    // CoW 更新无 id 行后，新行对象继承同一隐式主键，脏记录集与回滚均准确
    grid.updateRow(keyC, { amount: 350 });
    const updatedRowC = grid.getData().find((r) => r.name === "新增项C")!;
    expect(updatedRowC).not.toBe(rowC);
    expect(rowC.amount).toBe(300);
    expect(grid.getRowKey(updatedRowC)).toBe(keyC);
    expect(grid.getRecordset().updateRecords.length).toBe(1);
    expect(grid.getRecordset().updateRecords[0]).toBe(updatedRowC);

    grid.revertData([keyC]);
    expect(grid.getData().find((r) => r.name === "新增项C")?.amount).toBe(300);
    expect(grid.getRecordset().updateRecords.length).toBe(0);

    grid.destroy();
  });

  it("keeps real rowKey values while giving missing or empty-string keys unique WeakMap keys", () => {
    interface MixedRow {
      id?: string | number;
      name: string;
    }
    const existing: MixedRow = { id: 101, name: "老数据" };
    const draftNoId: MixedRow = { name: "无id新行" };
    const draftEmptyId: MixedRow = { id: "", name: "空串id新行" };

    const container = createContainer();
    const grid = createGrid<MixedRow>(container, {
      columns: [{ field: "name", title: "名称", width: 160 }],
      data: [existing, draftNoId, draftEmptyId],
      rowKey: "id",
      height: 200,
    });
    activeGrids.push(grid);

    const k1 = grid.getRowKey(existing);
    const k2 = grid.getRowKey(draftNoId);
    const k3 = grid.getRowKey(draftEmptyId);
    expect(k1).toBe(101);
    expect(String(k2).startsWith("__ut_row_")).toBe(true);
    expect(String(k3).startsWith("__ut_row_")).toBe(true);
    expect(new Set([k1, k2, k3]).size).toBe(3);

    grid.destroy();
  });

  it("rekeys tracking on draft id backfill, supports tree child tx/revert, and clears single-row history", () => {
    interface DraftNode {
      id?: string | number;
      name: string;
      amount: number;
      children?: DraftNode[];
    }
    const container1 = createContainer();
    const grid1 = createGrid<DraftNode>(container1, {
      columns: [
        { field: "name", title: "名称", width: 140 },
        { field: "amount", title: "金额", width: 100 },
      ],
      data: [{ name: "老行", amount: 10, id: 1 }],
      rowKey: "id",
      undoRedo: true,
      height: 220,
    });
    activeGrids.push(grid1);

    // S2.2: 草稿行原地回填真实 id 时迁移脏追踪，getRecordset 不归零
    const draft: DraftNode = { name: "草稿", amount: 20 };
    grid1.applyTransaction({ add: [draft] });
    const oldDraftKey = grid1.getRowKey(draft);
    grid1.updateRow(oldDraftKey, { id: 999 });
    expect(grid1.getRecordset().insertRecords.length).toBe(1);
    expect(grid1.getRecordset().insertRecords[0]?.id).toBe(999);
    expect(grid1.getRecordset().updateRecords.length).toBe(0);

    // S1.4: 单行 revertData([rowKey]) 同步清理 HistoryModel 中对应批次
    const cellEl = container1.querySelector<HTMLElement>(
      '.ut-row[data-row-key="1"] .ut-cell[data-col-id="amount"]',
    );
    expect(cellEl).not.toBeNull();
    grid1.updateRow(1, { amount: 50 });
    grid1.revertData([1]);
    expect(grid1.getData().find((r) => r.id === 1)?.amount).toBe(10);
    expect(grid1.getHistoryState().canUndo).toBe(false);
    grid1.destroy();

    // S3.4 + S4.2: 树形模式支持子节点事务更新，以及收起后 revertData 回滚子节点
    const container2 = createContainer();
    const child: DraftNode = { name: "子行", amount: 10 };
    const parent: DraftNode = { name: "父行", amount: 0, children: [child] };
    const grid2 = createGrid<DraftNode>(container2, {
      columns: [
        { field: "name", title: "名称", width: 160 },
        { field: "amount", title: "金额", width: 100 },
      ],
      data: [parent],
      tree: { childrenField: "children", treeColId: "name", defaultExpandAll: true },
      height: 220,
    });
    activeGrids.push(grid2);

    const parentKey = grid2.getRowKey(parent);
    const childKey = grid2.getRowKey(child);
    // 事务更新嵌套子节点（同引用）
    child.amount = 333;
    grid2.applyTransaction({ update: [child] });
    const updatedChild = grid2.getDisplayData().find((r) => r.name === "子行")!;
    expect(updatedChild.amount).toBe(333);

    // 编辑后收起父行再回滚子节点，重新展开后应恢复至 updateRow 之前的快照值 333
    grid2.updateRow(childKey, { amount: 888 });
    grid2.toggleTreeNode(parentKey, false);
    grid2.revertData([childKey]);
    grid2.toggleTreeNode(parentKey, true);
    expect(grid2.getDisplayData().find((r) => r.name === "子行")?.amount).toBe(333);
    expect(grid2.getRecordset().updateRecords.length).toBe(0);

    grid2.destroy();
  });

  it("enables implicit auto-height for stickyHeader without explicit height and respects explicit height", () => {
    const rows = makeRows(5);

    // 1. stickyHeader: true（未传 height）自动进入 ut-auto-height 并撑开 bodyEl 高度
    const c1 = createContainer();
    const g1 = createGrid<Employee>(c1, {
      columns,
      data: rows,
      rowHeight: 40,
      getRowKey: (r) => r.id,
      stickyHeader: true,
    });
    activeGrids.push(g1);
    const root1 = c1.querySelector<HTMLElement>(".ut-root")!;
    const body1 = c1.querySelector<HTMLElement>(".ut-body")!;
    expect(root1.classList.contains("ut-auto-height")).toBe(true);
    expect(root1.style.height).toBe("auto");
    expect(body1.style.height).toBe("200px");

    // 2. stickyHeader: { offsetTop: 48 }（未传 height）同样自动进入 ut-auto-height
    const c2 = createContainer();
    const g2 = createGrid<Employee>(c2, {
      columns,
      data: rows,
      rowHeight: 40,
      getRowKey: (r) => r.id,
      stickyHeader: { offsetTop: 48 },
    });
    activeGrids.push(g2);
    const root2 = c2.querySelector<HTMLElement>(".ut-root")!;
    const body2 = c2.querySelector<HTMLElement>(".ut-body")!;
    expect(root2.classList.contains("ut-auto-height")).toBe(true);
    expect(root2.style.height).toBe("auto");
    expect(body2.style.height).toBe("200px");

    // 3. stickyHeader: false（未传 height）不应进入 ut-auto-height
    const c3 = createContainer();
    const g3 = createGrid<Employee>(c3, {
      columns,
      data: rows,
      rowHeight: 40,
      getRowKey: (r) => r.id,
      stickyHeader: false,
    });
    activeGrids.push(g3);
    const root3 = c3.querySelector<HTMLElement>(".ut-root")!;
    const body3 = c3.querySelector<HTMLElement>(".ut-body")!;
    expect(root3.classList.contains("ut-auto-height")).toBe(false);
    expect(root3.style.height).toBe("100%");
    expect(body3.style.height).toBe("");

    // 4. 显式传 height: 300 + stickyHeader: true 保持固定 300px
    const c4 = createContainer();
    const g4 = createGrid<Employee>(c4, {
      columns,
      data: rows,
      rowHeight: 40,
      getRowKey: (r) => r.id,
      height: 300,
      stickyHeader: true,
    });
    activeGrids.push(g4);
    const root4 = c4.querySelector<HTMLElement>(".ut-root")!;
    const body4 = c4.querySelector<HTMLElement>(".ut-body")!;
    expect(root4.classList.contains("ut-auto-height")).toBe(false);
    expect(root4.style.height).toBe("300px");
    expect(body4.style.height).toBe("");
  });

  it("toggles auto-height cleanly across setStickyHeader(true) -> false -> true without residual body height", () => {
    const container = createContainer();
    const grid = createGrid<Employee>(container, {
      columns,
      data: makeRows(5),
      rowHeight: 40,
      getRowKey: (r) => r.id,
    });
    activeGrids.push(grid);

    const rootEl = container.querySelector<HTMLElement>(".ut-root")!;
    const bodyEl = container.querySelector<HTMLElement>(".ut-body")!;

    expect(rootEl.classList.contains("ut-auto-height")).toBe(false);
    expect(rootEl.style.height).toBe("100%");
    expect(bodyEl.style.height).toBe("");

    // 开启 stickyHeader -> 自动切入 auto 高度并撑开 body
    grid.setStickyHeader(true);
    expect(rootEl.classList.contains("ut-auto-height")).toBe(true);
    expect(rootEl.style.height).toBe("auto");
    expect(bodyEl.style.height).toBe("200px");
    expect(getVisibleRows(container)).toHaveLength(5);

    // 关闭 stickyHeader -> 移除 ut-auto-height 且清空 bodyEl.style.height
    grid.setStickyHeader(false);
    expect(rootEl.classList.contains("ut-auto-height")).toBe(false);
    expect(rootEl.style.height).toBe("100%");
    expect(bodyEl.style.height).toBe("");

    // 再次开启 stickyHeader（带配置对象）-> 恢复 auto 高度并正常渲染
    grid.setStickyHeader({ offsetTop: 56 });
    expect(rootEl.classList.contains("ut-auto-height")).toBe(true);
    expect(rootEl.style.height).toBe("auto");
    expect(bodyEl.style.height).toBe("200px");
    expect(getVisibleRows(container)).toHaveLength(5);
  });

  it("supports border: 'horizontal' on init and dynamic setBorder('horizontal') transitions", () => {
    // 1. 初始化 border: "horizontal"
    const c1 = createContainer();
    const g1 = createGrid<Employee>(c1, {
      columns,
      data: makeRows(3),
      rowHeight: 40,
      getRowKey: (r) => r.id,
      border: "horizontal",
    });
    activeGrids.push(g1);
    const root1 = c1.querySelector<HTMLElement>(".ut-root")!;
    expect(root1.classList.contains("ut-border-horizontal")).toBe(true);
    expect(root1.classList.contains("ut-border-full")).toBe(false);

    // 2. 动态切换 setBorder("horizontal") 与其他边框模式互斥
    const c2 = createContainer();
    const g2 = createGrid<Employee>(c2, {
      columns,
      data: makeRows(3),
      rowHeight: 40,
      getRowKey: (r) => r.id,
    });
    activeGrids.push(g2);
    const root2 = c2.querySelector<HTMLElement>(".ut-root")!;
    expect(root2.classList.contains("ut-border-full")).toBe(true);
    expect(root2.classList.contains("ut-border-horizontal")).toBe(false);

    g2.setBorder("horizontal");
    expect(root2.classList.contains("ut-border-horizontal")).toBe(true);
    expect(root2.classList.contains("ut-border-full")).toBe(false);

    g2.setBorder("none");
    expect(root2.classList.contains("ut-border-none")).toBe(true);
    expect(root2.classList.contains("ut-border-horizontal")).toBe(false);

    g2.setBorder("horizontal");
    expect(root2.classList.contains("ut-border-horizontal")).toBe(true);
    expect(root2.classList.contains("ut-border-none")).toBe(false);

    g2.setBorder("vertical");
    expect(root2.classList.contains("ut-border-vertical")).toBe(true);
    expect(root2.classList.contains("ut-border-horizontal")).toBe(false);

    // 3. 初始化 border: "vertical"
    const c3 = createContainer();
    const g3 = createGrid<Employee>(c3, {
      columns,
      data: makeRows(2),
      rowHeight: 40,
      getRowKey: (r) => r.id,
      border: "vertical",
    });
    activeGrids.push(g3);
    const root3 = c3.querySelector<HTMLElement>(".ut-root")!;
    expect(root3.classList.contains("ut-border-vertical")).toBe(true);
    expect(root3.classList.contains("ut-border-full")).toBe(false);
  });

  it("aligns loading overlay to visible viewport intersection in auto-height mode and resets on exit", () => {
    // 1. 固定高度模式不写入内联定位，保持默认 inset: 0 居中
    const fixedContainer = createContainer();
    const fixedGrid = createGrid<Employee>(fixedContainer, {
      columns,
      data: makeRows(10),
      rowHeight: 40,
      height: 300,
      loading: true,
      getRowKey: (r) => r.id,
    });
    activeGrids.push(fixedGrid);
    const fixedOverlay = fixedContainer.querySelector<HTMLElement>(".ut-loading-overlay")!;
    expect(fixedOverlay.hidden).toBe(false);
    expect(fixedOverlay.style.bottom).toBe("");
    expect(fixedOverlay.style.height).toBe("");
    expect(fixedOverlay.style.transform).toBe("");

    // 2. 自定义局部滚动容器（高度 300px，小于 window）下的 auto-height 长表
    const scrollHost = document.createElement("div");
    scrollHost.style.overflowY = "auto";
    scrollHost.style.height = "300px";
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
    const autoHost = document.createElement("div");
    scrollHost.appendChild(autoHost);
    document.body.appendChild(scrollHost);

    const autoGrid = createGrid<Employee>(autoHost, {
      columns,
      data: makeRows(50),
      rowHeight: 40,
      stickyHeader: { scrollContainer: scrollHost },
      getRowKey: (r) => r.id,
    });
    activeGrids.push(autoGrid);

    const rootEl = autoHost.querySelector<HTMLElement>(".ut-root")!;
    const overlayEl = autoHost.querySelector<HTMLElement>(".ut-loading-overlay")!;
    Object.defineProperty(rootEl, "offsetWidth", { configurable: true, value: 640 });
    Object.defineProperty(rootEl, "offsetHeight", { configurable: true, value: 2040 });
    Object.defineProperty(rootEl, "clientHeight", { configurable: true, value: 2040 });
    Object.defineProperty(rootEl, "clientTop", { configurable: true, value: 0 });

    let rootTop = 100;
    rootEl.getBoundingClientRect = () =>
      ({
        top: rootTop,
        bottom: rootTop + 2040,
        left: 0,
        right: 640,
        width: 640,
        height: 2040,
        x: 0,
        y: rootTop,
        toJSON: () => ({}),
      }) as DOMRect;

    // 2a. 滚动到中段（rootTop = -500 -> 可视交集为 [600, 900]，高 300px）后开启 loading
    rootTop = -500;
    autoGrid.setLoading(true);
    expect(overlayEl.hidden).toBe(false);
    expect(overlayEl.style.bottom).toBe("auto");
    expect(overlayEl.style.height).toBe("300px");
    expect(overlayEl.style.transform).toBe("translate3d(0, 600px, 0)");

    // 2b. 继续滚到底部附近（rootTop = -1790 -> 底部仅露出 150px，交集 [1890, 2040]）
    rootTop = -1790;
    scrollHost.dispatchEvent(new Event("scroll"));
    expect(overlayEl.style.height).toBe("150px");
    expect(overlayEl.style.transform).toBe("translate3d(0, 1890px, 0)");

    // 2c. 表格完全滚出可视区 -> 交集高度为 0，不产生多余模糊区域
    rootTop = -2500;
    scrollHost.dispatchEvent(new Event("scroll"));
    expect(overlayEl.style.height).toBe("0px");

    // 2d. 回到中段并切换全屏 -> 立即清空内联定位；退出全屏 -> 重新贴合交集
    rootTop = -500;
    scrollHost.dispatchEvent(new Event("scroll"));
    expect(overlayEl.style.height).toBe("300px");

    autoGrid.toggleMaximize(true);
    expect(overlayEl.style.bottom).toBe("");
    expect(overlayEl.style.height).toBe("");
    expect(overlayEl.style.transform).toBe("");

    autoGrid.toggleMaximize(false);
    expect(overlayEl.style.bottom).toBe("auto");
    expect(overlayEl.style.height).toBe("300px");
    expect(overlayEl.style.transform).toBe("translate3d(0, 600px, 0)");

    // 2e. 切回固定高度 -> 立即清空内联定位；恢复 auto -> 重新贴合
    autoGrid.setHeight(280);
    expect(overlayEl.style.bottom).toBe("");
    expect(overlayEl.style.height).toBe("");
    expect(overlayEl.style.transform).toBe("");

    autoGrid.setHeight("auto");
    expect(overlayEl.style.bottom).toBe("auto");
    expect(overlayEl.style.height).toBe("300px");
    expect(overlayEl.style.transform).toBe("translate3d(0, 600px, 0)");

    // 2f. 短表/空表完全处于可视区内（高 120px，top = 140）-> 占满表格高度且 transform 清空居中
    Object.defineProperty(rootEl, "offsetHeight", { configurable: true, value: 120 });
    Object.defineProperty(rootEl, "clientHeight", { configurable: true, value: 120 });
    rootEl.getBoundingClientRect = () =>
      ({
        top: 140,
        bottom: 260,
        left: 0,
        right: 640,
        width: 640,
        height: 120,
        x: 0,
        y: 140,
        toJSON: () => ({}),
      }) as DOMRect;
    scrollHost.dispatchEvent(new Event("scroll"));
    expect(overlayEl.style.height).toBe("120px");
    expect(overlayEl.style.transform).toBe("");

    // 2g. 关闭 loading -> 清空全部内联定位
    autoGrid.setLoading(false);
    expect(overlayEl.hidden).toBe(true);
    expect(overlayEl.style.bottom).toBe("");
    expect(overlayEl.style.height).toBe("");
    expect(overlayEl.style.transform).toBe("");

    scrollHost.remove();
  });

  it("defaults alwaysShowScrollbar to false and toggles .ut-scrollbar-always dynamically", () => {
    const c1 = createContainer();
    const g1 = createGrid<Employee>(c1, {
      columns,
      data: makeRows(3),
      rowHeight: 40,
      getRowKey: (r) => r.id,
    });
    activeGrids.push(g1);
    const root1 = c1.querySelector<HTMLElement>(".ut-root")!;
    expect(root1.classList.contains("ut-scrollbar-always")).toBe(false);

    g1.setAlwaysShowScrollbar(true);
    expect(root1.classList.contains("ut-scrollbar-always")).toBe(true);

    g1.setAlwaysShowScrollbar(false);
    expect(root1.classList.contains("ut-scrollbar-always")).toBe(false);

    const c2 = createContainer();
    const g2 = createGrid<Employee>(c2, {
      columns,
      data: makeRows(3),
      rowHeight: 40,
      alwaysShowScrollbar: true,
      getRowKey: (r) => r.id,
    });
    activeGrids.push(g2);
    const root2 = c2.querySelector<HTMLElement>(".ut-root")!;
    expect(root2.classList.contains("ut-scrollbar-always")).toBe(true);
  });

  it("activates .ut-fast-scrolling and narrows overscan during rapid external auto-height scroll, then restores after idle", async () => {
    const scrollHost = document.createElement("div");
    scrollHost.style.overflowY = "auto";
    scrollHost.style.height = "200px";
    Object.defineProperty(scrollHost, "clientHeight", { configurable: true, value: 200 });
    Object.defineProperty(scrollHost, "clientTop", { configurable: true, value: 0 });
    scrollHost.getBoundingClientRect = () =>
      ({
        top: 0,
        bottom: 200,
        left: 0,
        right: 640,
        width: 640,
        height: 200,
        x: 0,
        y: 0,
        toJSON: () => ({}),
      }) as DOMRect;

    const autoHost = document.createElement("div");
    scrollHost.appendChild(autoHost);
    document.body.appendChild(scrollHost);

    const grid = createGrid<Employee>(autoHost, {
      columns,
      data: makeRows(80),
      rowHeight: 40,
      stickyHeader: { scrollContainer: scrollHost },
      getRowKey: (r) => r.id,
    });
    activeGrids.push(grid);

    const rootEl = autoHost.querySelector<HTMLElement>(".ut-root")!;
    const bodyEl = autoHost.querySelector<HTMLElement>(".ut-body")!;
    Object.defineProperty(rootEl, "offsetWidth", { configurable: true, value: 640 });
    Object.defineProperty(rootEl, "offsetHeight", { configurable: true, value: 3240 });
    Object.defineProperty(rootEl, "clientHeight", { configurable: true, value: 3240 });
    Object.defineProperty(rootEl, "clientTop", { configurable: true, value: 0 });
    Object.defineProperty(bodyEl, "offsetHeight", { configurable: true, value: 3200 });

    let bodyTop = 40;
    const mockRects = () => {
      rootEl.getBoundingClientRect = () =>
        ({
          top: bodyTop - 40,
          bottom: bodyTop + 3200,
          left: 0,
          right: 640,
          width: 640,
          height: 3240,
          x: 0,
          y: bodyTop - 40,
          toJSON: () => ({}),
        }) as DOMRect;
      bodyEl.getBoundingClientRect = () =>
        ({
          top: bodyTop,
          bottom: bodyTop + 3200,
          left: 0,
          right: 640,
          width: 640,
          height: 3200,
          x: 0,
          y: bodyTop,
          toJSON: () => ({}),
        }) as DOMRect;
    };

    mockRects();
    scrollHost.dispatchEvent(new Event("scroll"));
    expect(rootEl.classList.contains("ut-fast-scrolling")).toBe(false);

    // 常规慢速滚轮（deltaY = 80 < 200）不误触发 .ut-fast-scrolling
    bodyTop = -40;
    mockRects();
    scrollHost.dispatchEvent(new Event("scroll"));
    expect(rootEl.classList.contains("ut-fast-scrolling")).toBe(false);

    // 模拟外层滚动条快速拖动跳转 1000px（deltaY >= 200）
    bodyTop = -1040;
    mockRects();
    scrollHost.dispatchEvent(new Event("scroll"));
    expect(rootEl.classList.contains("ut-fast-scrolling")).toBe(true);
    // 200px 视口 / 40px 行高 = 5 行 + overscan=1 上下各 1 行 -> 至多 8 行（远少于常规 overscan=5 时的 15 行）
    const fastRowCount = getVisibleRows(autoHost).length;
    expect(fastRowCount).toBeLessThanOrEqual(8);

    // 快滚态下切入全屏 -> 立即清理 .ut-fast-scrolling，不残留到固定高度模式
    grid.toggleMaximize(true);
    expect(rootEl.classList.contains("ut-fast-scrolling")).toBe(false);
    grid.toggleMaximize(false);

    // 再次快速跳转并等待 100ms 空闲自动恢复正常态与常规 overscan
    bodyTop = -1800;
    mockRects();
    scrollHost.dispatchEvent(new Event("scroll"));
    expect(rootEl.classList.contains("ut-fast-scrolling")).toBe(true);

    await new Promise((r) => setTimeout(r, 150));
    await new Promise((r) => requestAnimationFrame(r));
    expect(rootEl.classList.contains("ut-fast-scrolling")).toBe(false);
    expect(getVisibleRows(autoHost).length).toBeGreaterThan(fastRowCount);

    scrollHost.remove();
  });

  it("locks .ut-header-row minHeight across horizontal virtualization scroll and clears lock on setColumns/setDensity/setShowHeaderOverflow", async () => {
    type WideRow = Record<string, string | number>;
    const observedCallbacks = new Map<Element, ResizeObserverCallback>();
    const OriginalResizeObserver = globalThis.ResizeObserver;

    class MockResizeObserver {
      private cb: ResizeObserverCallback;
      constructor(cb: ResizeObserverCallback) {
        this.cb = cb;
      }
      observe(target: Element) {
        observedCallbacks.set(target, this.cb);
      }
      unobserve(target: Element) {
        observedCallbacks.delete(target);
      }
      disconnect() {
        for (const [el, cb] of observedCallbacks.entries()) {
          if (cb === this.cb) observedCallbacks.delete(el);
        }
      }
    }

    const triggerRowResize = (el: HTMLElement, height: number) => {
      const cb = observedCallbacks.get(el);
      expect(cb).toBeDefined();
      cb!(
        [
          {
            target: el,
            borderBoxSize: [{ blockSize: height, inlineSize: 400 }],
            contentBoxSize: [{ blockSize: height, inlineSize: 400 }],
            devicePixelContentBoxSize: [{ blockSize: height, inlineSize: 400 }],
            contentRect: {
              width: 400,
              height,
              top: 0,
              left: 0,
              right: 400,
              bottom: height,
              x: 0,
              y: 0,
              toJSON: () => ({}),
            },
          } as unknown as ResizeObserverEntry,
        ],
        {} as ResizeObserver,
      );
    };

    const flushFrame = () => new Promise<void>((r) => requestAnimationFrame(() => r()));

    globalThis.ResizeObserver = MockResizeObserver as unknown as typeof ResizeObserver;
    try {
      const wideCols: ColumnDef<WideRow>[] = Array.from({ length: 24 }, (_, idx) => ({
        field: `col_${idx}`,
        title: idx === 0 ? "多行自动换行的高表头列标题内容很长会撑高表头" : `列 ${idx}`,
        width: 140,
        showHeaderOverflow: idx === 0 ? false : "tooltip",
      }));
      const wideRows: WideRow[] = [
        Object.fromEntries([
          ["id", 1],
          ...wideCols.map((c, idx) => [c.field!, `V-${idx}`]),
        ]),
      ];

      const container = createContainer();
      const grid = createGrid<WideRow>(container, {
        columns: wideCols,
        data: wideRows,
        rowHeight: 40,
        height: 240,
        rowKey: "id",
        fit: false,
      });
      activeGrids.push(grid);

      const rootEl = container.querySelector<HTMLElement>(".ut-root")!;
      const viewportEl = container.querySelector<HTMLElement>(".ut-viewport")!;
      const headerRowEl = container.querySelector<HTMLElement>(".ut-header-row")!;

      Object.defineProperty(rootEl, "clientWidth", { configurable: true, value: 400 });
      Object.defineProperty(viewportEl, "clientWidth", { configurable: true, value: 400 });
      // 触发一次 viewport ResizeObserver 并等待渲染帧完成，使 400px 列虚拟化布局稳定
      const vpCb = observedCallbacks.get(viewportEl);
      vpCb?.([], {} as ResizeObserver);
      await flushFrame();

      // 1. 高表头列 col_0 位于初始视口，测得 76px 后单调锁定 minHeight
      expect(container.querySelector(".ut-header-cell[data-col-id='col_0']")).not.toBeNull();
      triggerRowResize(headerRowEl, 76);
      expect(headerRowEl.style.minHeight).toBe("76px");

      // 2. 横向滚动使 xRangeChanged 把高表头列 col_0 移出视口（列池隐藏 display: none），minHeight 仍保持 76px 不塌陷
      viewportEl.scrollLeft = 2400;
      viewportEl.dispatchEvent(new Event("scroll"));
      const col0AfterScroll = container.querySelector<HTMLElement>(".ut-header-cell[data-col-id='col_0']");
      expect(col0AfterScroll === null || col0AfterScroll.style.display === "none").toBe(true);
      expect(headerRowEl.style.minHeight).toBe("76px");
      // 即使此时 ResizeObserver 上报更小的高度（如 40px），单调锁也不会让表头塌陷
      triggerRowResize(headerRowEl, 40);
      expect(headerRowEl.style.minHeight).toBe("76px");

      // 3. setColumns 在新列渲染帧清除 minHeight 锁，允许重新自适应更矮的表头高度
      grid.setColumns(wideCols.slice(1, 6));
      await flushFrame();
      expect(headerRowEl.style.minHeight).toBe("");
      triggerRowResize(headerRowEl, 44);
      expect(headerRowEl.style.minHeight).toBe("44px");

      // 4. setDensity 清除旧锁并允许按新密度重新自适应
      triggerRowResize(headerRowEl, 68);
      expect(headerRowEl.style.minHeight).toBe("68px");
      grid.setDensity("compact");
      expect(headerRowEl.style.minHeight).toBe("");
      triggerRowResize(headerRowEl, 36);
      expect(headerRowEl.style.minHeight).toBe("36px");

      // 5. setShowHeaderOverflow 在重绘帧清除旧锁，允许重新自适应
      triggerRowResize(headerRowEl, 64);
      expect(headerRowEl.style.minHeight).toBe("64px");
      grid.setShowHeaderOverflow("tooltip");
      await flushFrame();
      expect(headerRowEl.style.minHeight).toBe("");
      triggerRowResize(headerRowEl, 40);
      expect(headerRowEl.style.minHeight).toBe("40px");

      // 6. 回归防线：外层 .ut-header 含 1px border-bottom（headerEl.offsetHeight === headerRowEl.offsetHeight + 1）
      //    多次触发 viewport/header ResizeObserver 同步指标时，同源测写 rowEl 绝不会把 minHeight 越锁越高
      const headerEl = container.querySelector<HTMLElement>(".ut-header")!;
      Object.defineProperty(headerRowEl, "offsetHeight", {
        configurable: true,
        get: () => Math.max(40, parseInt(headerRowEl.style.minHeight || "0", 10)),
      });
      Object.defineProperty(headerEl, "offsetHeight", {
        configurable: true,
        get: () => headerRowEl.offsetHeight + 1,
      });
      const headerRoCb = observedCallbacks.get(headerEl);
      for (let i = 0; i < 3; i++) {
        headerRoCb?.([], {} as ResizeObserver);
      }
      expect(headerRowEl.style.minHeight).toBe("40px");
    } finally {
      globalThis.ResizeObserver = OriginalResizeObserver;
    }
  });

  it("rechecks element under stationary cursor after wheel scroll and shows overflow tooltip without moving mouse out and back in", async () => {
    const container = createContainer();
    const longRows = makeRows(40).map((r) => ({
      ...r,
      dept: `超长溢出文本_第${r.id}行_用于验证滚轮滑动后停留在溢出单元格上方自动展示气泡`,
    }));
    const grid = createGrid<Employee>(container, {
      columns,
      data: longRows,
      rowHeight: 40,
      height: 200,
      showOverflow: "tooltip",
      tooltip: { showDelay: 40 },
      getRowKey: (r) => r.id,
    });
    activeGrids.push(grid);

    const rootEl = container.querySelector<HTMLElement>(".ut-root")!;
    // 模拟鼠标在表格内滚动滚轮（记录指针坐标，随后不再触发 pointerover）
    const wheelEvt = new WheelEvent("wheel", { deltaY: 200, bubbles: true });
    Object.defineProperty(wheelEvt, "clientX", { value: 120 });
    Object.defineProperty(wheelEvt, "clientY", { value: 100 });
    rootEl.dispatchEvent(wheelEvt);
    grid.setScrollPosition({ scrollTop: 200 });

    // 滚轮停下后模拟当前指针下方落在一个文本溢出的可见单元格上
    const targetCell = getVisibleRows(container)[0]!.querySelector<HTMLElement>(
      '.ut-cell[data-col-id="dept"]',
    )!;
    expect(targetCell).toBeTruthy();
    Object.defineProperty(targetCell, "clientWidth", { configurable: true, value: 80 });
    Object.defineProperty(targetCell, "scrollWidth", { configurable: true, value: 260 });

    const origElementFromPoint = document.elementFromPoint;
    Object.defineProperty(document, "elementFromPoint", {
      configurable: true,
      writable: true,
      value: (x: number, y: number) => (x === 120 && y === 100 ? targetCell : null),
    });

    try {
      await new Promise((r) => setTimeout(r, 180));
      const tip = document.querySelector<HTMLElement>(".ut-cell-tooltip");
      expect(tip).toBeTruthy();
      expect(tip!.hidden).toBe(false);
      expect(tip!.textContent).toContain("超长溢出文本_");
    } finally {
      Object.defineProperty(document, "elementFromPoint", {
        configurable: true,
        writable: true,
        value: origElementFromPoint,
      });
    }
  });

  it("cancels post-wheel tooltip recheck when pointer leaves rootEl before recheck delay elapses", async () => {
    const container = createContainer();
    const longRows = makeRows(40).map((r) => ({
      ...r,
      dept: `超长溢出文本_第${r.id}行_用于验证指针移出表格后取消滚轮复检`,
    }));
    const grid = createGrid<Employee>(container, {
      columns,
      data: longRows,
      rowHeight: 40,
      height: 200,
      showOverflow: "tooltip",
      tooltip: { showDelay: 40 },
      getRowKey: (r) => r.id,
    });
    activeGrids.push(grid);

    const rootEl = container.querySelector<HTMLElement>(".ut-root")!;
    const wheelEvt = new WheelEvent("wheel", { deltaY: 200, bubbles: true });
    Object.defineProperty(wheelEvt, "clientX", { value: 120 });
    Object.defineProperty(wheelEvt, "clientY", { value: 100 });
    rootEl.dispatchEvent(wheelEvt);
    grid.setScrollPosition({ scrollTop: 200 });

    const targetCell = getVisibleRows(container)[0]!.querySelector<HTMLElement>(
      '.ut-cell[data-col-id="dept"]',
    )!;
    expect(targetCell).toBeTruthy();
    Object.defineProperty(targetCell, "clientWidth", { configurable: true, value: 80 });
    Object.defineProperty(targetCell, "scrollWidth", { configurable: true, value: 260 });

    const origElementFromPoint = document.elementFromPoint;
    const elementFromPointSpy = vi.fn((x: number, y: number) =>
      x === 120 && y === 100 ? targetCell : null,
    );
    Object.defineProperty(document, "elementFromPoint", {
      configurable: true,
      writable: true,
      value: elementFromPointSpy,
    });

    try {
      // 在复检延迟（120ms）到达前鼠标移出表格根节点 -> 取消待执行的复检定时器
      await new Promise((r) => setTimeout(r, 30));
      rootEl.dispatchEvent(new PointerEvent("pointerleave", { bubbles: false }));

      await new Promise((r) => setTimeout(r, 160));
      expect(elementFromPointSpy).not.toHaveBeenCalled();
      const tip = document.querySelector<HTMLElement>(".ut-cell-tooltip");
      expect(!tip || tip.hidden).toBe(true);
    } finally {
      Object.defineProperty(document, "elementFromPoint", {
        configurable: true,
        writable: true,
        value: origElementFromPoint,
      });
    }
  });

  it("flips tooltip placement to bottom when top space is insufficient and clamps top >= 8px in ultra-short viewports", () => {
    const container = createContainer();
    const grid = createGrid<Employee>(container, {
      columns,
      data: makeRows(3),
      rowHeight: 40,
      showOverflow: "tooltip",
      tooltip: { showDelay: 0, enterable: false },
      getRowKey: (r) => r.id,
    });
    activeGrids.push(grid);

    const cell = container.querySelector<HTMLElement>(
      '.ut-row[data-row-index="0"] .ut-cell[data-col-id="dept"]',
    )!;
    Object.defineProperty(cell, "clientWidth", { configurable: true, value: 60 });
    Object.defineProperty(cell, "scrollWidth", { configurable: true, value: 240 });

    const origInnerHeight = window.innerHeight;
    const origInnerWidth = window.innerWidth;

    const setViewport = (width: number, height: number): void => {
      Object.defineProperty(window, "innerWidth", { configurable: true, value: width });
      Object.defineProperty(window, "innerHeight", { configurable: true, value: height });
    };

    try {
      setViewport(1024, 600);
      // 首次触发挂载单例 Tooltip DOM
      cell.dispatchEvent(new PointerEvent("pointerover", { bubbles: true }));
      const tip = document.body.querySelector<HTMLElement>(".ut-cell-tooltip")!;
      expect(tip).toBeTruthy();

      const reopenTooltip = (): void => {
        cell.dispatchEvent(
          new PointerEvent("pointerout", { bubbles: true, relatedTarget: document.body }),
        );
        cell.dispatchEvent(new PointerEvent("pointerover", { bubbles: true }));
      };

      // 1. 上方空间充足 -> 默认保持在上方（data-placement="top"）
      cell.getBoundingClientRect = () => new DOMRect(100, 200, 120, 40);
      tip.getBoundingClientRect = () => new DOMRect(0, 0, 160, 60);
      reopenTooltip();
      expect(tip.hidden).toBe(false);
      expect(tip.dataset.placement).toBe("top");
      expect(parseFloat(tip.style.top)).toBe(136);

      // 2. 上方空间不足且下方空间充足 -> 自动翻到下方（data-placement="bottom"）
      cell.getBoundingClientRect = () => new DOMRect(100, 20, 120, 40);
      tip.getBoundingClientRect = () => new DOMRect(0, 0, 160, 80);
      reopenTooltip();
      expect(tip.hidden).toBe(false);
      expect(tip.dataset.placement).toBe("bottom");
      expect(parseFloat(tip.style.top)).toBe(64);

      // 3. 极矮视口（下方空间相对更大，但 tip 高度超过整个视口）-> 翻到下方且 top 夹紧至 8px，绝不为负
      setViewport(1024, 100);
      cell.getBoundingClientRect = () => new DOMRect(100, 10, 120, 30);
      tip.getBoundingClientRect = () => new DOMRect(0, 0, 160, 120);
      reopenTooltip();
      expect(tip.hidden).toBe(false);
      expect(tip.dataset.placement).toBe("bottom");
      expect(parseFloat(tip.style.top)).toBe(8);

      // 4. 极矮视口（上方空间相对更大，但仍放不下完整 tip）-> 留在上方且 top 夹紧至 8px，绝不为负
      setViewport(1024, 100);
      cell.getBoundingClientRect = () => new DOMRect(100, 60, 120, 30);
      tip.getBoundingClientRect = () => new DOMRect(0, 0, 160, 120);
      reopenTooltip();
      expect(tip.hidden).toBe(false);
      expect(tip.dataset.placement).toBe("top");
      expect(parseFloat(tip.style.top)).toBe(8);
    } finally {
      Object.defineProperty(window, "innerWidth", { configurable: true, value: origInnerWidth });
      Object.defineProperty(window, "innerHeight", { configurable: true, value: origInnerHeight });
    }
  });

  it("measures unmeasured dynamic-height rows immediately on slow scroll without scrollIdleTimer blocking, while deferring measurement during fast scroll (deltaY >= 200)", async () => {
    const OriginalResizeObserver = globalThis.ResizeObserver;
    class NoopResizeObserver {
      observe() {}
      unobserve() {}
      disconnect() {}
    }
    globalThis.ResizeObserver = NoopResizeObserver as unknown as typeof ResizeObserver;

    const origGetBoundingClientRect = HTMLElement.prototype.getBoundingClientRect;
    const scrollHost = document.createElement("div");
    scrollHost.style.cssText = "width:640px;height:200px;overflow-y:auto;";
    Object.defineProperty(scrollHost, "clientHeight", { configurable: true, value: 200 });
    Object.defineProperty(scrollHost, "clientTop", { configurable: true, value: 0 });
    scrollHost.getBoundingClientRect = () => new DOMRect(0, 0, 640, 200);

    const autoHost = document.createElement("div");
    scrollHost.appendChild(autoHost);
    document.body.appendChild(scrollHost);

    try {
      // 按行号分段返回自然高度：首屏与缓冲区内行（0..21）保持 40px，慢滚新入视口行（22..39）为 100px，快滚目标行（>=40）为 120px
      HTMLElement.prototype.getBoundingClientRect = function (this: HTMLElement) {
        if (this.classList.contains("ut-row")) {
          const idx = Number(this.dataset.rowIndex);
          const h = idx >= 40 ? 120 : idx >= 22 ? 100 : 40;
          return new DOMRect(0, 0, 640, h);
        }
        return origGetBoundingClientRect.call(this);
      };

      const grid = createGrid<Employee>(autoHost, {
        columns,
        data: makeRows(80),
        rowHeight: "auto",
        stickyHeader: { scrollContainer: scrollHost },
        getRowKey: (r) => r.id,
      });
      activeGrids.push(grid);

      const rootEl = autoHost.querySelector<HTMLElement>(".ut-root")!;
      const bodyEl = autoHost.querySelector<HTMLElement>(".ut-body")!;
      Object.defineProperty(rootEl, "offsetWidth", { configurable: true, value: 640 });
      Object.defineProperty(rootEl, "offsetHeight", { configurable: true, value: 3240 });
      Object.defineProperty(rootEl, "clientHeight", { configurable: true, value: 3240 });
      Object.defineProperty(rootEl, "clientTop", { configurable: true, value: 0 });
      Object.defineProperty(bodyEl, "offsetHeight", { configurable: true, value: 3200 });

      let bodyTop = 40;
      const syncRects = () => {
        const curBodyH = parseFloat(bodyEl.style.height) || 3200;
        rootEl.getBoundingClientRect = () => new DOMRect(0, bodyTop - 40, 640, curBodyH + 40);
        bodyEl.getBoundingClientRect = () => new DOMRect(0, bodyTop, 640, curBodyH);
      };

      syncRects();
      scrollHost.dispatchEvent(new Event("scroll"));
      // 等待首屏挂载后的首帧测量收敛
      await new Promise((r) => requestAnimationFrame(r));
      await new Promise((r) => requestAnimationFrame(r));
      const heightAfterInit = parseFloat(bodyEl.style.height);
      expect(heightAfterInit).toBe(3200);

      // 1. 普通慢速滚轮（每步 deltaY = 80 < 200，连续推进进入 22..39 行区间）：
      //    不触发 .ut-fast-scrolling，也不受 scrollIdleTimer(100ms) 阻塞，单帧 rAF 即完成新行测高
      for (let step = 0; step < 8; step++) {
        bodyTop -= 80;
        syncRects();
        scrollHost.dispatchEvent(new Event("scroll"));
      }
      expect(rootEl.classList.contains("ut-fast-scrolling")).toBe(false);

      await new Promise((r) => requestAnimationFrame(r));
      const heightAfterSlowScroll = parseFloat(bodyEl.style.height);
      expect(heightAfterSlowScroll).toBeGreaterThan(heightAfterInit);

      // 2. 快速滚动跳转（deltaY = 1600 >= 200，直接跳入 >=40 行区间）：
      //    进入 .ut-fast-scrolling 保护期，单帧 rAF 内延后测量（总高度暂不变动），避免快滚掉帧
      bodyTop -= 1600;
      syncRects();
      scrollHost.dispatchEvent(new Event("scroll"));
      expect(rootEl.classList.contains("ut-fast-scrolling")).toBe(true);

      await new Promise((r) => requestAnimationFrame(r));
      expect(parseFloat(bodyEl.style.height)).toBe(heightAfterSlowScroll);

      // 3. 等待 100ms+ 空闲退出快滚态后，handleScrollIdle 自动触发补测并修正总高度
      await new Promise((r) => setTimeout(r, 150));
      await new Promise((r) => requestAnimationFrame(r));
      await new Promise((r) => requestAnimationFrame(r));
      expect(rootEl.classList.contains("ut-fast-scrolling")).toBe(false);
      expect(parseFloat(bodyEl.style.height)).toBeGreaterThan(heightAfterSlowScroll);
    } finally {
      HTMLElement.prototype.getBoundingClientRect = origGetBoundingClientRect;
      globalThis.ResizeObserver = OriginalResizeObserver;
      scrollHost.remove();
    }
  });

  it("syncs .ut-search-bar transform with stickyHeader when opened mid-scroll and during subsequent scrolling", () => {
    const scrollHost = document.createElement("div");
    scrollHost.style.cssText = "height: 400px; overflow-y: auto;";
    const autoHost = document.createElement("div");
    autoHost.style.cssText = "width: 640px;";
    scrollHost.appendChild(autoHost);
    document.body.appendChild(scrollHost);

    try {
      Object.defineProperty(scrollHost, "clientHeight", { configurable: true, value: 400 });
      Object.defineProperty(scrollHost, "clientWidth", { configurable: true, value: 640 });
      scrollHost.getBoundingClientRect = () => new DOMRect(0, 0, 640, 400);

      const grid = createGrid<Employee>(autoHost, {
        columns,
        data: makeRows(40),
        height: "auto",
        rowHeight: 40,
        search: true,
        stickyHeader: { scrollContainer: scrollHost },
        getRowKey: (r) => r.id,
      });
      activeGrids.push(grid);

      const rootEl = autoHost.querySelector<HTMLElement>(".ut-root")!;
      const headerEl = autoHost.querySelector<HTMLElement>(".ut-header")!;
      const bodyEl = autoHost.querySelector<HTMLElement>(".ut-body")!;
      Object.defineProperty(rootEl, "offsetWidth", { configurable: true, value: 640 });
      Object.defineProperty(rootEl, "offsetHeight", { configurable: true, value: 1640 });
      Object.defineProperty(rootEl, "clientHeight", { configurable: true, value: 1640 });
      Object.defineProperty(rootEl, "clientTop", { configurable: true, value: 0 });
      Object.defineProperty(headerEl, "offsetHeight", { configurable: true, value: 40 });
      Object.defineProperty(bodyEl, "offsetHeight", { configurable: true, value: 1600 });

      let rootTop = -240;
      const syncRects = () => {
        rootEl.getBoundingClientRect = () => new DOMRect(0, rootTop, 640, 1640);
        bodyEl.getBoundingClientRect = () => new DOMRect(0, rootTop + 40, 640, 1600);
      };

      // 1. 先滚到中间再打开查找浮条：创建瞬间即对齐当前粘性表头偏移
      syncRects();
      scrollHost.dispatchEvent(new Event("scroll"));
      expect(headerEl.style.transform).toBe("translate3d(0, 240px, 0)");

      grid.openSearch();
      const searchBar = autoHost.querySelector<HTMLElement>(".ut-search-bar")!;
      expect(searchBar).toBeTruthy();
      expect(searchBar.hidden).toBe(false);
      expect(searchBar.style.transform).toBe("translate3d(0, 240px, 0)");

      // 2. 继续向下滚动：查找浮条与粘性表头保持同帧一致
      rootTop = -520;
      syncRects();
      scrollHost.dispatchEvent(new Event("scroll"));
      expect(headerEl.style.transform).toBe("translate3d(0, 520px, 0)");
      expect(searchBar.style.transform).toBe("translate3d(0, 520px, 0)");

      // 3. 滚回顶部：两者同步清空 transform
      rootTop = 0;
      syncRects();
      scrollHost.dispatchEvent(new Event("scroll"));
      expect(headerEl.style.transform).toBe("");
      expect(searchBar.style.transform).toBe("");
    } finally {
      scrollHost.remove();
    }
  });

  it("skips replaceActive / replaceAll on searchValue columns without mutating underlying field values", () => {
    interface ReplaceRow {
      id: number;
      status: number | null;
      note: string;
    }
    const container = createContainer();
    const grid = createGrid<ReplaceRow>(container, {
      columns: [
        {
          field: "status",
          title: "状态",
          width: 120,
          searchValue: ({ row }) => (row.status === null ? "待处理" : `状态-${row.status}`),
        },
        { field: "note", title: "备注", width: 160 },
      ],
      data: [
        { id: 1, status: null, note: "待处理订单" },
        { id: 2, status: 1, note: "正常" },
      ],
      search: true,
      getRowKey: (r) => r.id,
    });
    activeGrids.push(grid);

    const found = grid.find("待处理");
    expect(found.total).toBe(2);
    expect(found.activeMatch?.colId).toBe("status");

    // 1. 当前激活命中为 searchValue 列：replaceActive 应返回 false 且不把 null 篡改为 ""
    expect(grid.replaceActive("已完成")).toBe(false);
    expect(grid.getDisplayData()[0]?.status).toBeNull();

    // 2. replaceAll 仅替换普通 note 列，跳过 searchValue 列
    expect(grid.replaceAll("已完成")).toBe(1);
    expect(grid.getDisplayData()[0]?.status).toBeNull();
    expect(grid.getDisplayData()[0]?.note).toBe("已完成订单");
  });

  it("highlights matched keyword text via CSS Custom Highlight API across both/text/cell modes and multi-grid coexistence", () => {
    const fakeRegistry = new Map<string, { ranges: AbstractRange[]; size: number }>();
    class FakeHighlight {
      readonly ranges: AbstractRange[];
      readonly size: number;
      constructor(...ranges: AbstractRange[]) {
        this.ranges = ranges;
        this.size = ranges.length;
      }
    }
    const origCss = globalThis.CSS;
    const origHighlight = (globalThis as unknown as { Highlight?: unknown }).Highlight;
    const fakeCss = Object.assign(Object.create(origCss ?? {}), {
      supports: origCss?.supports?.bind(origCss) ?? (() => true),
      highlights: fakeRegistry,
    });
    Object.defineProperty(globalThis, "CSS", { configurable: true, value: fakeCss });
    Object.defineProperty(globalThis, "Highlight", { configurable: true, value: FakeHighlight });

    try {
      // 1. 默认 highlightMode: "both" 同时支持纯文本列与嵌套 DOM 自定义单元格
      const c1 = createContainer();
      const g1 = createGrid<{ id: number; name: string; tag: string }>(c1, {
        columns: [
          { field: "name", title: "名称", width: 160 },
          {
            field: "tag",
            title: "标签插槽",
            width: 180,
            cellRenderer: {
              mount(cellHost, { row }) {
                const wrap = document.createElement("div");
                const span = document.createElement("span");
                span.textContent = `航司-${row.tag}`;
                wrap.appendChild(span);
                cellHost.appendChild(wrap);
              },
            },
          },
        ],
        data: [
          { id: 1, name: "CA101", tag: "CA" },
          { id: 2, name: "MU202", tag: "CA" },
        ],
        search: true,
        getRowKey: (r) => r.id,
      });
      activeGrids.push(g1);
      const root1 = c1.querySelector<HTMLElement>(".ut-root")!;
      expect(root1.dataset.searchHighlight).toBeUndefined();

      g1.find("ca");
      // 命中 3 个格：row1.name (active: 1 range), row1.tag (match: 1 range), row2.tag (match: 1 range)
      expect(fakeRegistry.get("ut-search-active")?.size).toBe(1);
      expect(fakeRegistry.get("ut-search-match")?.size).toBe(2);

      // 2. highlightMode: "text" 设置 data-search-highlight="text" 且多实例共存互不覆盖
      const c2 = createContainer();
      const g2 = createGrid<{ id: number; name: string }>(c2, {
        columns: [{ field: "name", title: "名称", width: 160 }],
        data: [{ id: 10, name: "CA999" }],
        search: { highlightMode: "text" },
        getRowKey: (r) => r.id,
      });
      activeGrids.push(g2);
      const root2 = c2.querySelector<HTMLElement>(".ut-root")!;
      expect(root2.dataset.searchHighlight).toBe("text");

      g2.find("CA");
      expect(fakeRegistry.get("ut-search-active")?.size).toBe(2);
      expect(fakeRegistry.get("ut-search-match")?.size).toBe(2);

      // 关闭 g2 不影响 g1 的高亮
      g2.closeSearch();
      expect(fakeRegistry.get("ut-search-active")?.size).toBe(1);
      expect(fakeRegistry.get("ut-search-match")?.size).toBe(2);

      // 关闭 g1 后全部清空
      g1.closeSearch();
      expect(fakeRegistry.has("ut-search-active")).toBe(false);
      expect(fakeRegistry.has("ut-search-match")).toBe(false);

      // 3. highlightMode: "cell" 不写入 CSS.highlights
      const c3 = createContainer();
      const g3 = createGrid<{ id: number; name: string }>(c3, {
        columns: [{ field: "name", title: "名称", width: 160 }],
        data: [{ id: 20, name: "CA888" }],
        search: { highlightMode: "cell" },
        getRowKey: (r) => r.id,
      });
      activeGrids.push(g3);
      g3.find("CA");
      expect(fakeRegistry.has("ut-search-active")).toBe(false);
      expect(fakeRegistry.has("ut-search-match")).toBe(false);

      // 4. 同文本节点多次命中、findNext/findPrev 激活切换、caseSensitive、Unicode İ 不抛 IndexSizeError、setData/destroy 清理
      const c4 = createContainer();
      const g4 = createGrid<{ id: number; text: string }>(c4, {
        columns: [{ field: "text", title: "文本", width: 220 }],
        data: [
          { id: 1, text: "ca-CA-ca" },
          { id: 2, text: "İSTANBUL-ca" },
        ],
        search: { highlightMode: "both" },
        getRowKey: (r) => r.id,
      });
      activeGrids.push(g4);

      g4.find("ca");
      // row1 激活格内有 3 处命中，row2 普通命中格内有 1 处命中（且含 İ 不抛 IndexSizeError）
      expect(fakeRegistry.get("ut-search-active")?.size).toBe(3);
      expect(fakeRegistry.get("ut-search-match")?.size).toBe(1);

      // findNext 切换至 row2 激活：active 变为 1，match 变为 3
      g4.findNext();
      expect(fakeRegistry.get("ut-search-active")?.size).toBe(1);
      expect(fakeRegistry.get("ut-search-match")?.size).toBe(3);

      // 区分大小写：仅命中 row1 中 1 处大写 "CA"
      g4.find("CA", { caseSensitive: true });
      expect(fakeRegistry.get("ut-search-active")?.size).toBe(1);
      expect(fakeRegistry.has("ut-search-match")).toBe(false);

      // setData (clearOnDataReset) 清空高亮
      g4.setData([{ id: 3, text: "ca-new" }]);
      expect(fakeRegistry.has("ut-search-active")).toBe(false);
      expect(fakeRegistry.has("ut-search-match")).toBe(false);

      // 命中后直接 destroy 清理且不残留
      g4.find("ca");
      expect(fakeRegistry.get("ut-search-active")?.size).toBe(1);
      g4.destroy();
      expect(fakeRegistry.has("ut-search-active")).toBe(false);
      expect(fakeRegistry.has("ut-search-match")).toBe(false);
    } finally {
      Object.defineProperty(globalThis, "CSS", { configurable: true, value: origCss });
      Object.defineProperty(globalThis, "Highlight", { configurable: true, value: origHighlight });
    }

    // 5. 运行时不支持 CSS.highlights 时，highlightMode: "text" 自动回退单元格高亮且不抛错
    const origCssNoHl = globalThis.CSS;
    const origHlNoHl = (globalThis as unknown as { Highlight?: unknown }).Highlight;
    Object.defineProperty(globalThis, "CSS", {
      configurable: true,
      value: { supports: origCssNoHl?.supports?.bind(origCssNoHl) ?? (() => true) },
    });
    Object.defineProperty(globalThis, "Highlight", { configurable: true, value: undefined });
    try {
      const c5 = createContainer();
      const g5 = createGrid<{ id: number; name: string }>(c5, {
        columns: [{ field: "name", title: "名称", width: 160 }],
        data: [{ id: 1, name: "FALLBACK" }],
        search: { highlightMode: "text" },
        getRowKey: (r) => r.id,
      });
      activeGrids.push(g5);
      const root5 = c5.querySelector<HTMLElement>(".ut-root")!;
      expect(root5.dataset.searchHighlight).toBeUndefined();
      expect(g5.find("FALLBACK").total).toBe(1);
    } finally {
      Object.defineProperty(globalThis, "CSS", { configurable: true, value: origCssNoHl });
      Object.defineProperty(globalThis, "Highlight", { configurable: true, value: origHlNoHl });
    }
  });

  it("defers search during IME composition until compositionend and preserves open search query across setData reload", () => {
    const container = createContainer();
    let searchChangeCount = 0;
    let lastTotal = 0;
    const grid = createGrid<{ id: number; name: string }>(container, {
      columns: [{ field: "name", title: "名称", width: 180 }],
      data: [
        { id: 1, name: "北京首都" },
        { id: 2, name: "上海虹桥" },
      ],
      search: true,
      getRowKey: (r) => r.id,
    });
    activeGrids.push(grid);
    grid.on("search-change", (res) => {
      searchChangeCount += 1;
      lastTotal = res.total;
    });

    grid.openSearch();
    const input = container.querySelector<HTMLInputElement>(".ut-search-input")!;
    const counter = container.querySelector<HTMLElement>(".ut-search-count")!;

    // 1. IME 组合输入期间不触发搜索，Enter 不误跳，Escape 也不误关查找面板
    input.dispatchEvent(new Event("compositionstart"));
    input.value = "beij";
    input.dispatchEvent(new Event("input"));
    input.dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", cancelable: true }));
    input.dispatchEvent(
      new KeyboardEvent("keydown", { key: "Escape", bubbles: true, cancelable: true }),
    );
    expect(searchChangeCount).toBe(0);
    expect(counter.textContent).toBe("0 / 0");
    expect(container.querySelector<HTMLElement>(".ut-search-bar")!.hidden).toBe(false);

    // 选词上屏触发 compositionend 后立即执行搜索；紧随其后的 Safari 风格同步 input 不重复触发
    input.value = "北京";
    input.dispatchEvent(new Event("compositionend"));
    input.dispatchEvent(new Event("input"));
    expect(searchChangeCount).toBe(1);
    expect(lastTotal).toBe(1);
    expect(counter.textContent).toBe("1 / 1");

    // 2. 失焦后模拟 loading + setData 刷新数据：保留输入框中的关键词、自动重搜且不发虚假 0 事件
    input.blur();
    grid.setLoading(true);
    grid.setData([
      { id: 10, name: "北京大兴" },
      { id: 11, name: "北京首都" },
      { id: 12, name: "广州白云" },
    ]);
    grid.setLoading(false);

    expect(input.value).toBe("北京");
    expect(counter.textContent).toBe("1 / 2");
    expect(searchChangeCount).toBe(2);
    expect(lastTotal).toBe(2);
    expect(document.activeElement).not.toBe(input);

    // 3. 组合输入中途关闭面板再重开：isComposing 必须复位，后续普通输入正常触发搜索
    input.dispatchEvent(new Event("compositionstart"));
    grid.closeSearch();
    grid.openSearch();
    input.value = "广州";
    input.dispatchEvent(new Event("input"));
    expect(counter.textContent).toBe("1 / 1");
    expect(lastTotal).toBe(1);
  });

  it("disables header select-all checkbox when data is empty or all rows are uncheckable, and re-enables once selectable rows arrive", async () => {
    const container = createContainer();
    const grid = createGrid<{ id: number; name: string; disabled?: boolean }>(container, {
      columns: [
        { type: "checkbox", title: "" },
        { field: "name", title: "名称", width: 160 },
      ],
      data: [],
      selection: { checkable: (row) => !row.disabled },
      getRowKey: (r) => r.id,
    });
    activeGrids.push(grid);

    const headerCheckbox = container.querySelector<HTMLInputElement>(
      ".ut-header .ut-checkbox-input",
    )!;
    const headerHit = container.querySelector<HTMLElement>(".ut-header .ut-selector-hit")!;

    // 1. 空数据：表头全选框禁用且不可勾选
    expect(headerCheckbox.disabled).toBe(true);
    expect(headerHit.classList.contains("is-disabled")).toBe(true);
    expect(headerCheckbox.checked).toBe(false);

    // 2. 有数据但全部行被 checkable 禁用：依然保持禁用态
    grid.setData([{ id: 1, name: "禁用行", disabled: true }]);
    expect(headerCheckbox.disabled).toBe(true);
    expect(headerHit.classList.contains("is-disabled")).toBe(true);
    expect(headerCheckbox.checked).toBe(false);

    // 3. 注入可选行后自动恢复可点击全选
    grid.setData([
      { id: 1, name: "可选行A" },
      { id: 2, name: "可选行B" },
    ]);
    expect(headerCheckbox.disabled).toBe(false);
    expect(headerHit.classList.contains("is-disabled")).toBe(false);

    grid.toggleAllSelection(true);
    expect(headerCheckbox.checked).toBe(true);
    expect(grid.getSelectedRows().length).toBe(2);

    // 4. 半选态 -> updateRow 禁用唯一剩余可选行 / 筛选为空 / applyTransaction 删光行均自动禁用并清掉 checked & indeterminate
    grid.toggleRowSelection(2, false);
    expect(headerCheckbox.indeterminate).toBe(true);
    grid.updateRow(1, { disabled: true });
    await new Promise((r) => requestAnimationFrame(r));
    expect(headerCheckbox.disabled).toBe(false);
    grid.updateRow(2, { disabled: true });
    await new Promise((r) => requestAnimationFrame(r));
    expect(headerCheckbox.disabled).toBe(true);
    expect(headerCheckbox.checked).toBe(false);
    expect(headerCheckbox.indeterminate).toBe(false);

    // 恢复可选后筛选为空 -> 禁用；清空筛选 -> 恢复
    grid.updateRow(1, { disabled: false });
    await new Promise((r) => requestAnimationFrame(r));
    expect(headerCheckbox.disabled).toBe(false);
    grid.setFilter("name", { type: "text", text: "不存在" });
    expect(headerCheckbox.disabled).toBe(true);
    grid.clearFilters();
    expect(headerCheckbox.disabled).toBe(false);

    // applyTransaction 删光可选行 -> 禁用
    grid.applyTransaction({ remove: [1] });
    expect(headerCheckbox.disabled).toBe(true);

    // 5. 清空数据后自动恢复禁用与未勾选
    grid.setData([]);
    expect(headerCheckbox.disabled).toBe(true);
    expect(headerCheckbox.checked).toBe(false);
  });

  it("does not apply .ut-cell--wrap to selector columns (checkbox/radio/expand/drag) when showOverflow is false", () => {
    const container = createContainer();
    const grid = createGrid<{ id: number; name: string }>(container, {
      columns: [
        { type: "drag", title: "", width: 40 },
        { type: "expand", title: "", width: 40 },
        { type: "radio", title: "", width: 40 },
        {
          type: "checkbox",
          title: "",
          width: 72,
          align: "center",
          cellRenderer: {
            mount(el) {
              el.textContent = "X";
            },
          },
        },
        { field: "name", title: "名称", width: 200 },
      ],
      data: [{ id: 1, name: "长文本测试" }],
      rowKey: "id",
      showOverflow: false,
      expandable: {
        renderer: {
          mount(el) {
            el.textContent = "详情";
          },
        },
      },
    });
    activeGrids.push(grid);

    const selectorCells = container.querySelectorAll<HTMLElement>(
      ".ut-row[data-row-index='0'] .ut-cell--selector",
    );
    expect(selectorCells.length).toBe(4);
    selectorCells.forEach((cell) => {
      expect(cell.classList.contains("ut-cell--wrap")).toBe(false);
    });

    const checkboxCell = container.querySelector<HTMLElement>(
      ".ut-row[data-row-index='0'] .ut-cell--selector-slot",
    )!;
    expect(checkboxCell).not.toBeNull();
    expect(checkboxCell.classList.contains("ut-cell--wrap")).toBe(false);
    expect(checkboxCell.classList.contains("is-align-center")).toBe(true);
    expect(checkboxCell.querySelector(".ut-selector-slot")?.textContent).toBe("X");

    // 普通数据列在 showOverflow: false 下依然正常获得 .ut-cell--wrap
    const nameCell = container.querySelector<HTMLElement>(
      ".ut-row[data-row-index='0'] .ut-cell[data-col-id='name']",
    )!;
    expect(nameCell.classList.contains("ut-cell--wrap")).toBe(true);
  });

  it("preserves RowPool dirty markers written during reentrant cellRenderer.mount so pass 2 renders latest data", () => {
    const container = createContainer();
    let triggered = false;
    const grid = createGrid<{ id: number; name: string }>(container, {
      columns: [
        {
          field: "name",
          title: "名称",
          width: 180,
          cellRenderer: {
            mount(el, { row, grid: g }) {
              el.textContent = row.name;
              if (!triggered && row.id === 1) {
                triggered = true;
                // 在 rowPool.renderRange 渲染中途同步重入更新同主键数据
                g.setData([
                  { id: 1, name: "重入后新值-1" },
                  { id: 2, name: "重入后新值-2" },
                ]);
              }
            },
            update(el, { row }) {
              el.textContent = row.name;
            },
          },
        },
      ],
      data: [
        { id: 1, name: "初始值-1" },
        { id: 2, name: "初始值-2" },
      ],
      rowKey: "id",
      rowHeight: 40,
    });
    activeGrids.push(grid);

    const row0Cell = container.querySelector<HTMLElement>(
      ".ut-row[data-row-index='0'] .ut-cell[data-col-id='name']",
    )!;
    const row1Cell = container.querySelector<HTMLElement>(
      ".ut-row[data-row-index='1'] .ut-cell[data-col-id='name']",
    )!;
    expect(row0Cell.textContent).toBe("重入后新值-1");
    expect(row1Cell.textContent).toBe("重入后新值-2");
  });

  it("guards destroy() triggered inside cellRenderer/headerRenderer unmount without crashing or mounting after destroy", async () => {
    const container = createContainer();
    let mountedAfterDestroy = 0;
    let gridRef: GridInstance<{ id: number; a: string; b: string }> | null = null;
    let destroyedOnUnmount = false;

    const grid = createGrid<{ id: number; a: string; b: string }>(container, {
      columns: [
        {
          field: "a",
          title: "A",
          width: 120,
          fixed: "left",
          cellRenderer: {
            mount(el, { row }) {
              if (destroyedOnUnmount) mountedAfterDestroy += 1;
              el.textContent = row.a;
            },
          },
        },
        {
          field: "b",
          title: "B",
          width: 120,
          fixed: "left",
          cellRenderer: {
            mount(el, { row }) {
              el.textContent = row.b;
            },
            unmount() {
              if (!destroyedOnUnmount) {
                destroyedOnUnmount = true;
                gridRef?.destroy();
              }
            },
          },
        },
      ],
      data: [{ id: 1, a: "A1", b: "B1" }],
      rowKey: "id",
      rowHeight: 40,
    });
    gridRef = grid;
    activeGrids.push(grid);

    // 左固定列由 2 列缩为 1 列触发 setColumns -> rAF -> syncFixedSlots -> unmountSlot -> grid.destroy()
    grid.setColumns([{ field: "a", title: "A", width: 120, fixed: "left" }]);
    await new Promise((r) => setTimeout(r, 30));
    expect(destroyedOnUnmount).toBe(true);
    expect(mountedAfterDestroy).toBe(0);
    expect(container.querySelector(".ut-root")).toBeNull();
  });

  it("runs plugin ownedCleanups even when plugin userCleanup throws during destroy()", () => {
    const container = createContainer();
    const layerEl = document.createElement("div");
    layerEl.className = "ut-test-plugin-layer";

    const grid = createGrid<{ id: number; name: string }>(container, {
      columns: [{ field: "name", title: "名称", width: 160 }],
      data: [{ id: 1, name: "Row1" }],
      rowKey: "id",
      rowHeight: 40,
    });
    activeGrids.push(grid);

    grid.use({
      name: "throwing-cleanup-plugin",
      install(api) {
        api.registerLayer("header-after", layerEl);
        return () => {
          throw new Error("plugin cleanup boom");
        };
      },
    });
    expect(layerEl.isConnected).toBe(true);

    expect(() => grid.destroy()).toThrow("plugin cleanup boom");
    expect(layerEl.isConnected).toBe(false);
    expect(container.querySelector(".ut-root")).toBeNull();
  });

  it("clears validation model when destroy() occurs during async revalidateRowIfNeeded()", async () => {
    const container = createContainer();
    const deferred: { resolve: ((val: Record<string, string> | null) => void) | null } = {
      resolve: null,
    };
    let callCount = 0;

    const grid = createGrid<{ id: number; score: number }>(container, {
      columns: [{ field: "score", title: "评分", width: 120 }],
      data: [{ id: 1, score: 50 }],
      rowKey: "id",
      rowHeight: 40,
      rowSchema: (row) => {
        callCount += 1;
        if (callCount === 1) {
          return row.score < 60 ? { score: "不合格" } : null;
        }
        return new Promise((resolve) => {
          deferred.resolve = resolve;
        });
      },
    });
    activeGrids.push(grid);

    const firstErrors = await grid.validate();
    expect(firstErrors?.get(1)).toEqual({ score: "不合格" });

    // 触发异步复检，但在 Promise resolve 前销毁表格
    grid.updateRow(1, { score: 55 });
    grid.destroy();
    deferred.resolve?.({ score: "销毁后延迟返回错误" });
    await new Promise((r) => setTimeout(r, 0));

    expect(grid.getValidationErrors().size).toBe(0);
  });

  it("clears selectAllMode via setSelectedRowKeys([]) on empty filter and keeps hidden exclusions consistent", () => {
    const container = createContainer();
    const grid = createGrid<{ id: number; name: string }>(container, {
      columns: [
        { type: "checkbox", title: "", width: 42 },
        { field: "name", title: "名称", width: 160, filter: true },
      ],
      data: [
        { id: 1, name: "B" },
        { id: 2, name: "A" },
      ],
      rowKey: "id",
      rowHeight: 40,
    });
    activeGrids.push(grid);

    // 问题 02：全选 -> 筛选至 0 行 -> setSelectedRowKeys([]) -> 清除筛选，不得复活勾选
    grid.toggleAllSelection(true);
    grid.setFilter("name", { type: "text", text: "Z" });
    grid.setSelectedRowKeys([]);
    grid.clearFilters();
    expect(grid.getSelectedRowKeys()).toEqual([]);
    expect(grid.getSelectionState()).toMatchObject({
      selectAllMode: false,
      selectedCount: 0,
      headerState: "none",
    });

    // 增量模式传空数组保持原选择且不触发 checkbox-change
    grid.toggleRowSelection(1, true);
    let changeEvents = 0;
    grid.on("checkbox-change", () => {
      changeEvents += 1;
    });
    grid.setSelectedRowKeys([], { clearSelection: false });
    expect(changeEvents).toBe(0);
    expect(grid.getSelectedRowKeys()).toEqual([1]);

    // 问题 04：全选 -> 排除 1 -> 筛选仅剩 2：计数与表头三态一致，清筛选后 1 仍未选中
    grid.toggleAllSelection(true);
    grid.toggleRowsSelection([1], false);
    grid.setFilter("name", { type: "text", text: "A" });
    expect(grid.getSelectedRowKeys()).toEqual([2]);
    expect(grid.getSelectionState()).toMatchObject({
      selectedCount: 1,
      headerState: "all",
    });

    grid.clearFilters();
    expect(grid.getSelectedRowKeys()).toEqual([2]);
    expect(grid.getSelectionState()).toMatchObject({
      selectedCount: 1,
      headerState: "indeterminate",
    });
  });

  it("keeps tree cascade toggleRowsSelection order-independent, deduplicates keys, skips disabled children, and emits checkbox-change once", () => {
    interface TreeNode {
      id: number;
      name: string;
      disabled?: boolean;
      children?: TreeNode[];
    }
    const makeTreeGrid = () => {
      const container = createContainer();
      const grid = createGrid<TreeNode>(container, {
        columns: [
          { type: "checkbox", title: "", width: 42 },
          { field: "name", title: "名称", width: 180 },
        ],
        data: [
          {
            id: 1,
            name: "父节点 1",
            children: [
              { id: 11, name: "子节点 11" },
              { id: 12, name: "子节点 12" },
              { id: 13, name: "禁用子节点 13", disabled: true },
            ],
          },
          { id: 2, name: "独立节点 2" },
        ],
        rowKey: "id",
        rowHeight: 40,
        tree: { defaultExpandAll: true, cascadeSelection: true },
        selection: { checkable: (row) => !row.disabled },
      });
      activeGrids.push(grid);
      return grid;
    };

    const sortedKeys = (g: GridInstance<TreeNode>): number[] =>
      (g.getSelectedRowKeys() as number[]).slice().sort((a, b) => a - b);

    // 1. 全未选：[1, 11] 与 [11, 1] 均得到 {1, 11, 12}（跳过禁用子节点 13），各派发 1 次 checkbox-change
    const g1 = makeTreeGrid();
    let emitCount1 = 0;
    g1.on("checkbox-change", () => {
      emitCount1 += 1;
    });
    g1.toggleRowsSelection([1, 11]);
    expect(sortedKeys(g1)).toEqual([1, 11, 12]);
    expect(emitCount1).toBe(1);

    const g2 = makeTreeGrid();
    let emitCount2 = 0;
    g2.on("checkbox-change", () => {
      emitCount2 += 1;
    });
    g2.toggleRowsSelection([11, 1]);
    expect(sortedKeys(g2)).toEqual([1, 11, 12]);
    expect(emitCount2).toBe(1);

    // 2. 全已选：[1, 11] 与 [11, 1] 均取消为 {}，各派发 1 次 checkbox-change
    emitCount1 = 0;
    g1.toggleRowsSelection([1, 11]);
    expect(sortedKeys(g1)).toEqual([]);
    expect(emitCount1).toBe(1);

    emitCount2 = 0;
    g2.toggleRowsSelection([11, 1]);
    expect(sortedKeys(g2)).toEqual([]);
    expect(emitCount2).toBe(1);

    // 3. 混合初始态（仅勾选 11）：[1, 11] 与 [11, 1] 结果完全一致
    g1.toggleRowSelection(11, true);
    g2.toggleRowSelection(11, true);
    g1.toggleRowsSelection([1, 11]);
    g2.toggleRowsSelection([11, 1]);
    expect(sortedKeys(g1)).toEqual(sortedKeys(g2));
    expect(sortedKeys(g1)).toEqual([1, 12]);

    // 4. 重复主键 [1, 1] 只翻转一次，仅派发 1 次 checkbox-change
    const g3 = makeTreeGrid();
    let emitCount3 = 0;
    g3.on("checkbox-change", () => {
      emitCount3 += 1;
    });
    g3.toggleRowsSelection([1, 1]);
    expect(sortedKeys(g3)).toEqual([1, 11, 12]);
    expect(emitCount3).toBe(1);
  });

  it("R1: keeps explicit selection after filtering and clearing filters without auto-selecting hidden rows", () => {
    const container = createContainer();
    const grid = createGrid<{ id: number; name: string }>(container, {
      columns: [
        { type: "checkbox", title: "", width: 42 },
        { field: "name", title: "名称", width: 160, filter: true },
      ],
      data: [
        { id: 1, name: "B" },
        { id: 2, name: "A" },
        { id: 3, name: "C" },
      ],
      rowKey: "id",
      rowHeight: 40,
    });
    activeGrids.push(grid);

    // 1. 覆盖指定主键：先选 [1]，筛选仅剩 id=2 后覆盖指定 [2]，清除筛选后仍只勾选 [2]
    grid.setSelectedRowKeys([1]);
    grid.setFilter("name", { type: "text", text: "A" });
    grid.setSelectedRowKeys([2]);
    expect(grid.getSelectedRowKeys()).toEqual([2]);
    expect(grid.getSelectionState()).toMatchObject({
      selectAllMode: false,
      selectedCount: 1,
      headerState: "all",
    });

    grid.clearFilters();
    expect(grid.getSelectedRowKeys()).toEqual([2]);
    expect(grid.getSelectionState()).toMatchObject({
      selectAllMode: false,
      selectedCount: 1,
      headerState: "indeterminate",
    });

    // 2. 追加勾选：先选 [1]，筛选仅剩 id=2 时追加勾选 [2]，清除筛选后仅勾选 [1, 2]，未指定行 3 不被自动选中
    grid.setSelectedRowKeys([1]);
    grid.setFilter("name", { type: "text", text: "A" });
    expect(grid.getSelectionState().headerState).toBe("none");
    grid.setSelectedRowKeys([2], { clearSelection: false });
    expect(grid.getSelectionState()).toMatchObject({
      selectAllMode: false,
      selectedCount: 2,
      headerState: "all",
    });

    grid.clearFilters();
    expect(grid.getSelectedRowKeys()).toEqual([1, 2]);
    expect(grid.isRowSelected(3)).toBe(false);
    expect(grid.getSelectionState()).toMatchObject({
      selectAllMode: false,
      selectedCount: 2,
      headerState: "indeterminate",
    });
  });

  it("R2: preserves visible selection when removing a hidden excluded row in selectAllMode", () => {
    const runRemoveHiddenTest = (prebuildIndexMap: boolean) => {
      const container = createContainer();
      const grid = createGrid<{ id: number; name: string }>(container, {
        columns: [
          { type: "checkbox", title: "", width: 42 },
          { field: "name", title: "名称", width: 160, filter: true },
        ],
        data: [
          { id: 1, name: "B" },
          { id: 2, name: "A" },
        ],
        rowKey: "id",
        rowHeight: 40,
      });
      activeGrids.push(grid);

      grid.toggleAllSelection(true);
      grid.toggleRowsSelection([1], false);
      grid.setFilter("name", { type: "text", text: "A" });
      if (prebuildIndexMap) {
        // 触发索引查询以覆盖 lastRowIndexMap 已构建路径
        grid.toggleRowSelection(999, true);
      }

      grid.applyTransaction({ remove: [1] });
      expect(grid.getSelectedRowKeys()).toEqual([2]);
      expect(grid.getSelectionState()).toMatchObject({
        selectAllMode: true,
        selectedCount: 1,
        headerState: "all",
      });
    };

    runRemoveHiddenTest(false);
    runRemoveHiddenTest(true);
  });

  it("R17: multi-row paste on primary key preserves original targets under asc/desc sort and filter", () => {
    const dispatchPaste = (rootEl: HTMLElement, cellEl: HTMLElement, text: string) => {
      rootEl.focus();
      cellEl.dispatchEvent(
        new PointerEvent("pointerdown", { bubbles: true, cancelable: true, button: 0 }),
      );
      window.dispatchEvent(new PointerEvent("pointerup", { bubbles: true }));
      const evt = new Event("paste", { bubbles: true, cancelable: true }) as ClipboardEvent;
      Object.defineProperty(evt, "clipboardData", {
        value: { getData: (type: string) => (type === "text/plain" ? text : "") },
      });
      document.dispatchEvent(evt);
    };

    // 1. 升序排序下多行粘贴主键，每个原始目标仅写入一次，撤销/重做完整还原
    const cAsc = createContainer();
    const gAsc = createGrid<{ id: number; name: string }>(cAsc, {
      columns: [
        { field: "id", title: "ID", width: 80, sortable: true },
        { field: "name", title: "名称", width: 120 },
      ],
      data: [
        { id: 1, name: "A" },
        { id: 2, name: "B" },
      ],
      rowKey: "id",
      rangeSelection: true,
      clipboard: true,
      undoRedo: true,
      height: 200,
    });
    activeGrids.push(gAsc);

    const sortBtnAsc = cAsc.querySelector<HTMLElement>('.ut-header-cell[data-col-id="id"] [data-ut-sort]')!;
    sortBtnAsc.click();
    expect(gAsc.getSorts()).toEqual([{ colId: "id", order: "asc" }]);

    const ascEvents: Array<{ name: string; rowKey: unknown; source: string }> = [];
    gAsc.on("row-change", (p) => {
      ascEvents.push({ name: p.row.name, rowKey: p.rowKey, source: p.source });
    });

    const firstIdCellAsc = cAsc.querySelector<HTMLElement>(
      '.ut-row[data-row-index="0"] .ut-cell[data-col-id="id"]',
    )!;
    dispatchPaste(cAsc.querySelector<HTMLElement>(".ut-root")!, firstIdCellAsc, "3\n4");

    expect(ascEvents).toEqual([
      { name: "A", rowKey: 3, source: "paste" },
      { name: "B", rowKey: 4, source: "paste" },
    ]);
    expect(gAsc.getData().find((r) => r.name === "A")?.id).toBe(3);
    expect(gAsc.getData().find((r) => r.name === "B")?.id).toBe(4);

    expect(gAsc.undo()).toBe(true);
    expect(gAsc.getData().find((r) => r.name === "A")?.id).toBe(1);
    expect(gAsc.getData().find((r) => r.name === "B")?.id).toBe(2);

    expect(gAsc.redo()).toBe(true);
    expect(gAsc.getData().find((r) => r.name === "A")?.id).toBe(3);
    expect(gAsc.getData().find((r) => r.name === "B")?.id).toBe(4);

    // 2. 降序排序下多行粘贴主键（首行为 B=2，次行为 A=1）
    const cDesc = createContainer();
    const gDesc = createGrid<{ id: number; name: string }>(cDesc, {
      columns: [
        { field: "id", title: "ID", width: 80, sortable: true },
        { field: "name", title: "名称", width: 120 },
      ],
      data: [
        { id: 1, name: "A" },
        { id: 2, name: "B" },
      ],
      rowKey: "id",
      rangeSelection: true,
      clipboard: true,
      undoRedo: true,
      height: 200,
    });
    activeGrids.push(gDesc);

    const sortBtnDesc = cDesc.querySelector<HTMLElement>('.ut-header-cell[data-col-id="id"] [data-ut-sort]')!;
    sortBtnDesc.click(); // asc
    sortBtnDesc.click(); // desc
    expect(gDesc.getSorts()).toEqual([{ colId: "id", order: "desc" }]);
    expect(gDesc.getDisplayData().map((r) => r.name)).toEqual(["B", "A"]);

    const descEvents: Array<{ name: string; rowKey: unknown }> = [];
    gDesc.on("row-change", (p) => {
      descEvents.push({ name: p.row.name, rowKey: p.rowKey });
    });
    const firstIdCellDesc = cDesc.querySelector<HTMLElement>(
      '.ut-row[data-row-index="0"] .ut-cell[data-col-id="id"]',
    )!;
    dispatchPaste(cDesc.querySelector<HTMLElement>(".ut-root")!, firstIdCellDesc, "0\n5");

    expect(descEvents).toEqual([
      { name: "B", rowKey: 0 },
      { name: "A", rowKey: 5 },
    ]);
    expect(gDesc.getData().find((r) => r.name === "B")?.id).toBe(0);
    expect(gDesc.getData().find((r) => r.name === "A")?.id).toBe(5);
    expect(gDesc.undo()).toBe(true);
    expect(gDesc.getData().find((r) => r.name === "B")?.id).toBe(2);
    expect(gDesc.getData().find((r) => r.name === "A")?.id).toBe(1);
    expect(gDesc.redo()).toBe(true);
    expect(gDesc.getData().find((r) => r.name === "B")?.id).toBe(0);
    expect(gDesc.getData().find((r) => r.name === "A")?.id).toBe(5);

    // 3. 筛选条件下首行写入后离开视图，次行仍被正确写入且撤销/重做可还原视图
    const cFilter = createContainer();
    const gFilter = createGrid<{ id: number; name: string }>(cFilter, {
      columns: [
        { field: "id", title: "ID", width: 80, filter: true },
        { field: "name", title: "名称", width: 120 },
      ],
      data: [
        { id: 1, name: "A" },
        { id: 2, name: "B" },
      ],
      rowKey: "id",
      rangeSelection: true,
      clipboard: true,
      undoRedo: true,
      height: 200,
    });
    activeGrids.push(gFilter);

    gFilter.setFilter("id", { type: "number", max: 2 });
    expect(gFilter.getDisplayData().map((r) => r.id)).toEqual([1, 2]);

    const firstIdCellFilter = cFilter.querySelector<HTMLElement>(
      '.ut-row[data-row-index="0"] .ut-cell[data-col-id="id"]',
    )!;
    dispatchPaste(cFilter.querySelector<HTMLElement>(".ut-root")!, firstIdCellFilter, "3\n4");

    expect(gFilter.getData().find((r) => r.name === "A")?.id).toBe(3);
    expect(gFilter.getData().find((r) => r.name === "B")?.id).toBe(4);
    expect(gFilter.getDisplayData()).toHaveLength(0);

    expect(gFilter.undo()).toBe(true);
    expect(gFilter.getData().find((r) => r.name === "A")?.id).toBe(1);
    expect(gFilter.getData().find((r) => r.name === "B")?.id).toBe(2);
    expect(gFilter.getDisplayData().map((r) => r.id)).toEqual([1, 2]);

    expect(gFilter.redo()).toBe(true);
    expect(gFilter.getData().find((r) => r.name === "A")?.id).toBe(3);
    expect(gFilter.getData().find((r) => r.name === "B")?.id).toBe(4);
    expect(gFilter.getDisplayData()).toHaveLength(0);
  });

  it("R18: undo/redo restores all fields regardless of primary key column position or multi-row batches", () => {
    const dispatchPaste = (rootEl: HTMLElement, cellEl: HTMLElement, text: string) => {
      rootEl.focus();
      cellEl.dispatchEvent(
        new PointerEvent("pointerdown", { bubbles: true, cancelable: true, button: 0 }),
      );
      window.dispatchEvent(new PointerEvent("pointerup", { bubbles: true }));
      const evt = new Event("paste", { bubbles: true, cancelable: true }) as ClipboardEvent;
      Object.defineProperty(evt, "clipboardData", {
        value: { getData: (type: string) => (type === "text/plain" ? text : "") },
      });
      document.dispatchEvent(evt);
    };

    const cases: Array<{
      label: string;
      cols: Array<{ field: "id" | "name" | "dept"; title: string; width: number }>;
      pasteText: string;
    }> = [
      {
        label: "pk-last",
        cols: [
          { field: "name", title: "名称", width: 100 },
          { field: "dept", title: "部门", width: 100 },
          { field: "id", title: "ID", width: 80 },
        ],
        pasteText: "Z\tOps\t3",
      },
      {
        label: "pk-middle",
        cols: [
          { field: "name", title: "名称", width: 100 },
          { field: "id", title: "ID", width: 80 },
          { field: "dept", title: "部门", width: 100 },
        ],
        pasteText: "Z\t3\tOps",
      },
      {
        label: "pk-first",
        cols: [
          { field: "id", title: "ID", width: 80 },
          { field: "name", title: "名称", width: 100 },
          { field: "dept", title: "部门", width: 100 },
        ],
        pasteText: "3\tZ\tOps",
      },
    ];

    for (const testCase of cases) {
      const container = createContainer();
      const grid = createGrid<{ id: number; name: string; dept: string }>(container, {
        columns: testCase.cols,
        data: [
          { id: 1, name: "A", dept: "Dev" },
          { id: 2, name: "B", dept: "QA" },
        ],
        rowKey: "id",
        rangeSelection: true,
        clipboard: true,
        undoRedo: true,
        height: 200,
      });
      activeGrids.push(grid);

      const firstColId = testCase.cols[0]!.field;
      const startCell = container.querySelector<HTMLElement>(
        `.ut-row[data-row-index="0"] .ut-cell[data-col-id="${firstColId}"]`,
      )!;
      dispatchPaste(container.querySelector<HTMLElement>(".ut-root")!, startCell, testCase.pasteText);

      expect(grid.getData()[0]).toEqual({ id: 3, name: "Z", dept: "Ops" });

      // 连续两轮撤销、重做均完整还原全部字段
      for (let round = 0; round < 2; round++) {
        expect(grid.undo()).toBe(true);
        expect(grid.getData()[0]).toEqual({ id: 1, name: "A", dept: "Dev" });
        expect(grid.redo()).toBe(true);
        expect(grid.getData()[0]).toEqual({ id: 3, name: "Z", dept: "Ops" });
      }
    }

    // 批量修改多行（主键列在末列），核对各行数据与事件互不干扰
    const cMulti = createContainer();
    const gMulti = createGrid<{ id: number; name: string }>(cMulti, {
      columns: [
        { field: "name", title: "名称", width: 100 },
        { field: "id", title: "ID", width: 80 },
      ],
      data: [
        { id: 1, name: "A" },
        { id: 2, name: "B" },
      ],
      rowKey: "id",
      rangeSelection: true,
      clipboard: true,
      undoRedo: true,
      height: 200,
    });
    activeGrids.push(gMulti);

    const startCellMulti = cMulti.querySelector<HTMLElement>(
      '.ut-row[data-row-index="0"] .ut-cell[data-col-id="name"]',
    )!;
    dispatchPaste(cMulti.querySelector<HTMLElement>(".ut-root")!, startCellMulti, "Z\t3\nY\t4");
    expect(gMulti.getData()).toEqual([
      { id: 3, name: "Z" },
      { id: 4, name: "Y" },
    ]);

    const replayEvents: Array<{ rowKey: unknown; row: { id: number; name: string }; source: string }> =
      [];
    gMulti.on("row-change", (p) => {
      replayEvents.push({ rowKey: p.rowKey, row: { ...p.row }, source: p.source });
    });

    expect(gMulti.undo()).toBe(true);
    expect(gMulti.getData()).toEqual([
      { id: 1, name: "A" },
      { id: 2, name: "B" },
    ]);
    expect(gMulti.redo()).toBe(true);
    expect(gMulti.getData()).toEqual([
      { id: 3, name: "Z" },
      { id: 4, name: "Y" },
    ]);
    expect(replayEvents).toEqual([
      { rowKey: 1, row: { id: 1, name: "A" }, source: "undo" },
      { rowKey: 2, row: { id: 2, name: "B" }, source: "undo" },
      { rowKey: 3, row: { id: 3, name: "Z" }, source: "redo" },
      { rowKey: 4, row: { id: 4, name: "Y" }, source: "redo" },
    ]);
  });

  it("R19: revertData([key]) and revertData() restore selection keys, radio key, and row index after primary key change", () => {
    const runRevertCase = (mode: "single" | "full") => {
      const container = createContainer();
      const grid = createGrid<{ id: number; name: string }>(container, {
        columns: [
          { type: "checkbox", title: "", width: 42 },
          { type: "radio", title: "", width: 42 },
          { field: "id", title: "ID", width: 80 },
          { field: "name", title: "名称", width: 120 },
        ],
        data: [
          { id: 1, name: "A" },
          { id: 2, name: "B" },
        ],
        rowKey: "id",
        rangeSelection: true,
        clipboard: true,
        undoRedo: true,
        height: 200,
      });
      activeGrids.push(grid);

      grid.setSelectedRowKeys([1]);
      grid.setRadioRowKey(1);

      const rootEl = container.querySelector<HTMLElement>(".ut-root")!;
      const idCell = container.querySelector<HTMLElement>(
        '.ut-row[data-row-index="0"] .ut-cell[data-col-id="id"]',
      )!;
      rootEl.focus();
      idCell.dispatchEvent(
        new PointerEvent("pointerdown", { bubbles: true, cancelable: true, button: 0 }),
      );
      window.dispatchEvent(new PointerEvent("pointerup", { bubbles: true }));
      const evt = new Event("paste", { bubbles: true, cancelable: true }) as ClipboardEvent;
      Object.defineProperty(evt, "clipboardData", {
        value: { getData: (type: string) => (type === "text/plain" ? "3" : "") },
      });
      document.dispatchEvent(evt);

      expect(grid.getSelectedRowKeys()).toEqual([3]);
      expect(grid.getRadioRowKey()).toBe(3);

      if (mode === "single") {
        grid.revertData([3]);
      } else {
        grid.revertData();
      }

      expect(grid.getData().find((r) => r.name === "A")?.id).toBe(1);
      expect(grid.getSelectedRowKeys()).toEqual([1]);
      expect(grid.getRadioRowKey()).toBe(1);
      expect(grid.getSelectedRows().map((r) => r.id)).toEqual([1]);
      expect(grid.getRadioRow()?.id).toBe(1);
      expect(grid.getRecordset().updateRecords).toHaveLength(0);
      expect(grid.getHistoryState().canUndo).toBe(false);

      const updateEvents: Array<{ rowKey: unknown; name: string }> = [];
      grid.on("row-change", (p) => {
        updateEvents.push({ rowKey: p.rowKey, name: p.row.name });
      });

      // 按旧修改后主键 3 更新不得误改 A
      grid.updateRow(3, { name: "Wrong" });
      expect(grid.getData().find((r) => r.id === 1)?.name).toBe("A");
      expect(updateEvents).toHaveLength(0);

      // 按恢复后的主键 1 更新成功
      grid.updateRow(1, { name: "Changed" });
      expect(grid.getData().find((r) => r.id === 1)?.name).toBe("Changed");
      expect(updateEvents).toEqual([{ rowKey: 1, name: "Changed" }]);
    };

    runRevertCase("single");
    runRevertCase("full");
  });

  it("R20: setValue, setValues, replaceActive, and replaceAll emit updated rowKey and support full undo/redo", () => {
    // 1. 单字段编辑 params.setValue
    {
      let capturedSetValue: ((field: string, value: unknown) => void) | null = null;
      const container = createContainer();
      const grid = createGrid<{ id: string; name: string }>(container, {
        columns: [
          {
            field: "id",
            title: "ID",
            width: 100,
            cellRenderer: {
              mount(el, params) {
                if (params.rowIndex === 0) capturedSetValue = params.setValue;
                el.textContent = params.row.id;
              },
            },
          },
          { field: "name", title: "名称", width: 120 },
        ],
        data: [
          { id: "key1", name: "A" },
          { id: "key2", name: "B" },
        ],
        rowKey: "id",
        undoRedo: true,
        height: 200,
      });
      activeGrids.push(grid);

      const events: Array<{ rowKey: unknown; id: string; name: string; source: string }> = [];
      grid.on("row-change", (p) => {
        events.push({ rowKey: p.rowKey, id: p.row.id, name: p.row.name, source: p.source });
      });

      capturedSetValue!("id", "key3");
      expect(events[0]).toEqual({ rowKey: "key3", id: "key3", name: "A", source: "user" });
      expect(grid.getData()[0]).toEqual({ id: "key3", name: "A" });

      expect(grid.undo()).toBe(true);
      expect(grid.getData()[0]).toEqual({ id: "key1", name: "A" });
      expect(events[1]).toEqual({ rowKey: "key1", id: "key1", name: "A", source: "undo" });

      expect(grid.redo()).toBe(true);
      expect(grid.getData()[0]).toEqual({ id: "key3", name: "A" });
      expect(events[2]).toEqual({ rowKey: "key3", id: "key3", name: "A", source: "redo" });
    }

    // 2. 多字段编辑 params.setValues
    {
      let capturedSetValues: ((patch: Partial<{ id: string; name: string }>) => void) | null = null;
      const container = createContainer();
      const grid = createGrid<{ id: string; name: string }>(container, {
        columns: [
          {
            field: "id",
            title: "ID",
            width: 100,
            cellRenderer: {
              mount(el, params) {
                if (params.rowIndex === 0) capturedSetValues = params.setValues;
                el.textContent = params.row.id;
              },
            },
          },
          { field: "name", title: "名称", width: 120 },
        ],
        data: [
          { id: "key1", name: "A" },
          { id: "key2", name: "B" },
        ],
        rowKey: "id",
        undoRedo: true,
        height: 200,
      });
      activeGrids.push(grid);

      const events: Array<{ rowKey: unknown; id: string; name: string; source: string }> = [];
      grid.on("row-change", (p) => {
        events.push({ rowKey: p.rowKey, id: p.row.id, name: p.row.name, source: p.source });
      });

      capturedSetValues!({ id: "key3", name: "Z" });
      expect(events[0]).toEqual({ rowKey: "key3", id: "key3", name: "Z", source: "user" });
      expect(grid.getData()[0]).toEqual({ id: "key3", name: "Z" });

      expect(grid.undo()).toBe(true);
      expect(grid.getData()[0]).toEqual({ id: "key1", name: "A" });
      expect(events[1]).toEqual({ rowKey: "key1", id: "key1", name: "A", source: "undo" });

      expect(grid.redo()).toBe(true);
      expect(grid.getData()[0]).toEqual({ id: "key3", name: "Z" });
      expect(events[2]).toEqual({ rowKey: "key3", id: "key3", name: "Z", source: "redo" });
    }

    // 3. 查找替换当前匹配 replaceActive & 4. 查找替换全部 replaceAll
    for (const mode of ["active", "all"] as const) {
      const container = createContainer();
      const grid = createGrid<{ id: string; name: string }>(container, {
        columns: [
          { field: "id", title: "ID", width: 100 },
          { field: "name", title: "名称", width: 120 },
        ],
        data: [
          { id: "key1", name: "A" },
          { id: "key2", name: "B" },
        ],
        rowKey: "id",
        search: true,
        undoRedo: true,
        height: 200,
      });
      activeGrids.push(grid);

      const events: Array<{ rowKey: unknown; id: string; name: string; source: string }> = [];
      grid.on("row-change", (p) => {
        events.push({ rowKey: p.rowKey, id: p.row.id, name: p.row.name, source: p.source });
      });

      grid.find("key1");
      if (mode === "active") {
        expect(grid.replaceActive("key3")).toBe(true);
      } else {
        expect(grid.replaceAll("key3")).toBe(1);
      }

      expect(events[0]).toEqual({ rowKey: "key3", id: "key3", name: "A", source: "api" });
      expect(grid.getData()[0]).toEqual({ id: "key3", name: "A" });

      expect(grid.undo()).toBe(true);
      expect(grid.getData()[0]).toEqual({ id: "key1", name: "A" });
      expect(events[1]).toEqual({ rowKey: "key1", id: "key1", name: "A", source: "undo" });

      expect(grid.redo()).toBe(true);
      expect(grid.getData()[0]).toEqual({ id: "key3", name: "A" });
      expect(events[2]).toEqual({ rowKey: "key3", id: "key3", name: "A", source: "redo" });
    }
  });
});

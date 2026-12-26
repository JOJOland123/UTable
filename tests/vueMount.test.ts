// @vitest-environment happy-dom
import { afterEach, describe, expect, it } from "vitest";
import { createApp, h, nextTick, reactive, ref, toRaw, type App } from "vue";
import { EN_US_LOCALE, type ColumnFilterMap, type GridBorderMode, type SortItem } from "../src/core";
import {
  UTable,
  extractFetchedRows,
  extractFetchedTotal,
  useTable,
  type UTableFetchEndPayload,
  type VueColumnDef,
} from "../src/vue";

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

  it("forwards active sorts/filters on tableApi.reload and syncs dynamic appearance + validation", async () => {
    const capturedParams: Array<{ sorts?: SortItem[]; filters?: ColumnFilterMap }> = [];
    const [Table, tableApi] = useTable<EmployeeRow>({
      rowKey: "id",
      rowHeight: 42,
      columns: [
        { field: "name", title: "姓名", width: 140, sortable: true, filter: true },
        { field: "role", title: "角色", width: 120 },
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
    expect(host.querySelector(".ut-vue-loading")).toBeNull();
    tableApi.setLoading(false);
    await nextTick();
    expect(rootEl.querySelector<HTMLElement>(".ut-loading-overlay")?.hidden).toBe(true);

    tableApi.setDensity("compact");
    tableApi.setThemeTokens({ primaryColor: "#0d9488", radius: 12 });
    expect(rootEl.classList.contains("ut-density-compact")).toBe(true);
    expect(rootEl.style.getPropertyValue("--ut-primary-color")).toBe("#0d9488");
    expect(rootEl.style.getPropertyValue("--ut-radius")).toBe("12px");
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

  it("supports height: 'auto' expansion and reactive showHeader / setShowHeader in Vue useTable", async () => {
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

    tableApi.setShowHeader(true);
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

    // 勾选 id=1, 2 -> 触发 2 次 checkbox-change 并附带行级上下文
    tableApi.setSelectedRowKeys([1, 2], true);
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

    // 通过 tableApi.setEditIcon 与 setColumnDefaults 重新开启
    tableApi.setEditIcon(true);
    tableApi.setColumnDefaults({ resizable: true });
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

    // 4. 恢复 showCheckbox + showSeq，并通过 setTableColumns 更新为含分组手写 checkbox 且无 left 固定的列：自动去重且快捷列仍默认左固定（显式 fixed: undefined 的 radio 保持中间区）
    showCheckboxRef.value = true;
    await nextTick();
    await nextTick();
    tableApi.setProps({ showSeq: true });
    tableApi.setTableColumns([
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
    tableApi.setTableColumns([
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

  it("supports showErrorTooltip prop and tableApi.setShowErrorTooltip in Vue useTable", async () => {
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

    // 通过 tableApi.setShowErrorTooltip 重新启用
    tableApi.setShowErrorTooltip(true);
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

  it('supports <UTable border="horizontal" /> prop and tableApi.setBorder("horizontal")', async () => {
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

    // 2. 通过 useTable + tableApi.setBorder("horizontal") / setProps({ border: "horizontal" })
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

    tableApi.setBorder("horizontal");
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

    // 6. 通过 tableApi.setStickyHeader(false) 命令式关闭 -> 即使 prop 仍为 { offsetTop: 48 }，外层 wrapper/host 也同步恢复 height: 100%
    tableApi.setStickyHeader(false);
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

    // tableApi.setProps 与 tableApi.setAlwaysShowScrollbar 命令式切换
    tableApi.setProps({ alwaysShowScrollbar: true });
    await nextTick();
    expect(rootEl.classList.contains("ut-scrollbar-always")).toBe(true);

    tableApi.setAlwaysShowScrollbar(false);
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
    apiDefault.setSelectedRowKeys([1], true);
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
    apiReserve.setSelectedRowKeys([1], true);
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
});

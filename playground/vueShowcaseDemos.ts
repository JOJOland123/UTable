import {
  defineComponent,
  h,
  nextTick,
  onMounted,
  onUnmounted,
  ref,
  Teleport,
  type PropType,
  type VNodeChild,
} from "vue";
import { EN_US_LOCALE, ZH_CN_LOCALE } from "../src/core";
import {
  getPopupHost,
  type CellTooltipRenderParams,
  type GridTheme,
  type RowKey,
} from "../src";
import { UseTable, useTable, type VueColumnDef } from "../src/vue";
import {
  buildPersonRows,
  createManualPersonRow,
  MEMBER_STATUS_META,
  salaryFormatter,
  type MemberStatus,
  type PersonProfileRow,
} from "./mockData";
import {
  useMountedMetrics,
  vBtn,
  vStatusPill,
  type VueDemoMetrics,
  type VueShowcaseCategory,
  type VueShowcaseDemoMeta,
} from "./vueDemoUiHelpers";
import { VUE_SPLIT_FEATURE_DEMOS } from "./vueFeatureDemos";

export type {
  VueDemoMetrics,
  VueShowcaseCategory,
  VueShowcaseDemoMeta,
};

export const VUE_SHOWCASE_CATEGORIES: ReadonlyArray<{
  id: VueShowcaseCategory;
  label: string;
}> = [
  { id: "vue-core", label: "核心 · 选择 · 列与表头" },
  { id: "vue-edit", label: "点击激活 · 表单 · 历史闪烁" },
  { id: "vue-slots", label: "插槽 · 弹窗 · 空态加载" },
  { id: "vue-data", label: "置顶 · 附属 · 树形 · 合并" },
  { id: "vue-interaction", label: "排序 · 筛选 · 查找 · 框选吸顶" },
  { id: "vue-theme", label: "主题 · 国际化 · 插件扩展" },
];

export interface VuePerfReport {
  mountMs: number;
  switch50kMs: number;
  scrollYAvgMs: number;
  scrollYFps: number;
  scrollXAvgMs: number;
  scrollXFps: number;
  domNodes: number;
  rowCount: number;
  colCount: number;
}

declare global {
  interface Window {
    __vuePerfReport?: VuePerfReport;
  }
}

const DEPARTMENTS = [
  "基础架构组",
  "交互设计部",
  "数据可视化组",
  "工程效能部",
  "核心研发组",
];

const nextFrame = () =>
  new Promise<void>((resolve) => requestAnimationFrame(() => resolve()));

function validatePersonProfile(row: PersonProfileRow): Record<string, string> | null {
  const errs: Record<string, string> = {};
  if (!String(row.fullName ?? "").trim()) errs.fullName = "姓名不能为空";
  if (Number(row.monthlySalary) < 5000) errs.monthlySalary = "月薪需 ≥ ¥5,000";
  if (!String(row.joinDate ?? "").trim()) errs.joinDate = "请选择入职日期";
  return Object.keys(errs).length > 0 ? errs : null;
}

// ---------------------------------------------------------------------------
// 1. vue-basic-perf: UseTable + 1k / 50k×500 + reload + empty
// ---------------------------------------------------------------------------
const VueBasicPerfScene = defineComponent({
  name: "VueBasicPerfScene",
  props: { theme: { type: String as PropType<GridTheme>, default: "light" } },
  emits: ["log", "metrics"],
  setup(props, { emit }) {
    const t0 = performance.now();
    let mountElapsed = 0;
    const scale = ref<"1000x20" | "50000x500">("1000x20");
    const isEn = ref(false);
    const isLoading = ref(false);
    const perfBanner = ref("");
    const currentRows = ref<PersonProfileRow[]>(buildPersonRows(1000));

    const buildCols = (extraCols: number): VueColumnDef<PersonProfileRow>[] => {
      const cols: VueColumnDef<PersonProfileRow>[] = [
        { type: "seq", title: "#", width: 54, fixed: "left", align: "center" },
        { title: "工号", field: "employeeNo", width: 110, fixed: "left", sortable: true },
        { title: "姓名 (Vue 槽)", field: "fullName", width: 120, sortable: true, filter: true },
        { title: "部门", field: "department", width: 145, filter: true },
        {
          title: "状态",
          field: "memberStatus",
          width: 108,
          slots: { default: "status" },
        },
        {
          title: "月薪",
          field: "monthlySalary",
          width: 120,
          align: "right",
          sortable: true,
          formatter: ({ value }) => salaryFormatter.format(Number(value ?? 0)),
        },
        { title: "常驻城市", field: "city", width: 110 },
        { title: "入职日期", field: "joinDate", width: 118 },
      ];
      for (let i = 0; i < extraCols; i++) {
        const colIdx = i;
        const groupTag = (colIdx % 9) + 1;
        cols.push({
          title: `拓展指标 ${colIdx + 1}`,
          width: 110,
          formatter: ({ rowIndex }) => `指标-${groupTag}:${(rowIndex + colIdx) % 100}`,
        });
      }
      cols.push({ title: "操作", width: 110, fixed: "right", align: "center", slots: { default: "ops" } });
      return cols;
    };

    const currentCols = ref<VueColumnDef<PersonProfileRow>[]>(buildCols(12));

    const [Table, tableApi] = UseTable<PersonProfileRow>({
      rowKey: "id",
      data: currentRows.value,
      columns: currentCols.value,
      rowHeight: 40,
      border: "full",
      stripe: true,
      showOverflow: true,
      api: async (params) => {
        const count = Number(params.rowCount ?? 1000);
        return buildPersonRows(count);
      },
    });

    const switchScale = async (count: number, extra: number, label: "1000x20" | "50000x500") => {
      const s0 = performance.now();
      scale.value = label;
      const cols = buildCols(extra);
      currentCols.value = cols;
      tableApi.setColumns(cols);
      const rows = await tableApi.reload({ rowCount: count, extraCols: extra });
      await nextFrame();
      const dt = Math.round((performance.now() - s0) * 10) / 10;
      emit("metrics", { rows: rows.length, cols: cols.length, initMs: dt });
      emit("log", `已切换规模 ${rows.length.toLocaleString()} × ${cols.length}（耗时 ${dt}ms）`);
    };

    const runPerfBenchmark = async () => {
      perfBanner.value = "正在执行 Vue 50,000 × 500 渲染与滚动压测...";
      const cols500 = buildCols(500 - 9);
      const rows50k = buildPersonRows(50000);
      await nextFrame();
      const s0 = performance.now();
      scale.value = "50000x500";
      currentCols.value = cols500;
      tableApi.setColumns(cols500);
      tableApi.setData(rows50k);
      await nextFrame();
      await nextFrame();
      const switch50kMs = Math.round((performance.now() - s0) * 10) / 10;

      const grid = tableApi.getGrid();
      const yTimes: number[] = [];
      for (let i = 1; i <= 20; i++) {
        const f0 = performance.now();
        grid?.setScrollPosition({ scrollTop: i * 9500 });
        await nextFrame();
        yTimes.push(performance.now() - f0);
      }
      const xTimes: number[] = [];
      for (let i = 1; i <= 15; i++) {
        const f0 = performance.now();
        grid?.setScrollPosition({ scrollLeft: i * 2400 });
        await nextFrame();
        xTimes.push(performance.now() - f0);
      }
      grid?.setScrollPosition({ scrollTop: 0, scrollLeft: 0 });
      await nextFrame();

      const avg = (arr: number[]) => arr.reduce((a, b) => a + b, 0) / Math.max(1, arr.length);
      const scrollYAvgMs = Math.round(avg(yTimes) * 100) / 100;
      const scrollXAvgMs = Math.round(avg(xTimes) * 100) / 100;
      const domNodes = document.querySelectorAll(".ut-root *").length;

      const report: VuePerfReport = {
        mountMs: mountElapsed,
        switch50kMs,
        scrollYAvgMs,
        scrollYFps: Math.min(120, Math.round(1000 / Math.max(1, scrollYAvgMs))),
        scrollXAvgMs,
        scrollXFps: Math.min(120, Math.round(1000 / Math.max(1, scrollXAvgMs))),
        domNodes,
        rowCount: 50000,
        colCount: cols500.length,
      };
      window.__vuePerfReport = report;
      perfBanner.value =
        `50k×500 压测完成：切换 ${report.switch50kMs}ms | ` +
        `纵滚 ${report.scrollYAvgMs}ms (~${report.scrollYFps}fps) | ` +
        `横滚 ${report.scrollXAvgMs}ms (~${report.scrollXFps}fps) | 常驻 DOM ${report.domNodes}`;
      emit("metrics", { rows: 50000, cols: cols500.length, initMs: switch50kMs });
      emit("log", perfBanner.value);
    };

    onMounted(() => {
      mountElapsed = Math.round((performance.now() - t0) * 10) / 10;
    });

    useMountedMetrics(
      emit,
      () => currentRows.value.length,
      () => currentCols.value.length,
      t0,
    );

    return () =>
      h("div", { class: "vue-scene-stack" }, [
        h("div", { class: "gal-toolbar" }, [
          vBtn("1,000 × 21", () => switchScale(1000, 12, "1000x20"), {
            id: "btn-scale-1k",
            active: scale.value === "1000x20",
          }),
          vBtn("50,000 × 500", () => switchScale(50000, 500 - 9, "50000x500"), {
            id: "btn-scale-50k",
            active: scale.value === "50000x500",
          }),
          vBtn("运行 Vue 50k×500 压测", runPerfBenchmark, {
            id: "btn-vue-perf",
            primary: true,
          }),
          vBtn("api.reload()", async () => {
            await tableApi.reload({
              rowCount: scale.value === "50000x500" ? 50000 : 1000,
              extraCols: scale.value === "50000x500" ? 491 : 12,
            });
            emit("log", "api.reload() 异步数据源刷新完成");
          }),
          vBtn("空数据 (#empty)", () => {
            tableApi.setData([]);
            emit("log", "已清空数据展示 Vue #empty 插槽");
          }),
          vBtn("恢复数据", () => switchScale(1000, 12, "1000x20")),
          vBtn("Loading 切换", () => {
            isLoading.value = !isLoading.value;
            tableApi.setLoading(isLoading.value);
            emit("log", `Loading：${isLoading.value ? "开启" : "关闭"}`);
          }),
          vBtn(isEn.value ? "中文 Locale" : "English Locale", () => {
            isEn.value = !isEn.value;
            tableApi.setProps({ locale: isEn.value ? EN_US_LOCALE : ZH_CN_LOCALE });
            emit("log", `切换语言包：${isEn.value ? "en-US" : "zh-CN"}`);
          }),
        ]),
        perfBanner.value
          ? h("div", { class: "vue-perf-pill", id: "vue-perf-banner" }, perfBanner.value)
          : null,
        h("div", { class: "vue-table-host" }, [
          h(
            Table,
            { theme: props.theme },
            {
              status: ({ value }: { value: unknown }) =>
                vStatusPill((value as MemberStatus) ?? "ACTIVE"),
              ops: ({ row, rowKey }: { row: PersonProfileRow; rowKey: RowKey }) =>
                h("div", { style: "display:flex;gap:4px;justify-content:center;" }, [
                  vBtn("晋升", () => {
                    tableApi.updateRow(rowKey, {
                      memberStatus: "REVIEWING",
                      monthlySalary: row.monthlySalary + 2000,
                    });
                    emit("log", `${row.fullName} 已调整薪资 +¥2,000`);
                  }),
                ]),
              empty: () =>
                h("div", { style: "text-align:center;" }, [
                  h("div", { style: "font-weight:600;margin-bottom:6px;" }, "Vue #empty 自定义空态插槽"),
                  vBtn("重新载入 1,000 条人员数据", () => switchScale(1000, 12, "1000x20"), {
                    primary: true,
                  }),
                ]),
            },
          ),
        ]),
      ]);
  },
});

// ---------------------------------------------------------------------------
// 2. vue-click-edit: Click / DblClick / Row edit mode (0 idle inputs)
// ---------------------------------------------------------------------------
const VueClickEditScene = defineComponent({
  name: "VueClickEditScene",
  props: { theme: { type: String as PropType<GridTheme>, default: "light" } },
  emits: ["log", "metrics"],
  setup(props, { emit }) {
    const t0 = performance.now();
    type TriggerMode = "click" | "dblclick" | "row";
    const triggerMode = ref<TriggerMode>("click");
    const showEditIcon = ref(true);
    const editingCell = ref<{ rowKey: RowKey; colId: string } | null>(null);
    const editingRows = ref(new Set<RowKey>());
    const stageWrapRef = ref<HTMLElement | null>(null);
    const inputCountBadge = ref(0);
    const editableCols = ["fullName", "department", "monthlySalary", "joinDate", "memberStatus"];

    const isEditing = (rowKey: RowKey, colId: string) =>
      (triggerMode.value === "row" && editingRows.value.has(rowKey)) ||
      (triggerMode.value !== "row" &&
        editingCell.value?.rowKey === rowKey &&
        editingCell.value.colId === colId);

    const syncDomInputCount = () => {
      nextTick(() => {
        const root = stageWrapRef.value;
        inputCountBadge.value = root
          ? root.querySelectorAll(".ut-body input, .ut-body select").length
          : 0;
      });
    };

    const cols: VueColumnDef<PersonProfileRow>[] = [
      { title: "工号", field: "employeeNo", width: 108, fixed: "left", editIcon: false },
      { title: "姓名 (文本)", field: "fullName", width: 144 },
      { title: "部门 (下拉)", field: "department", width: 148 },
      { title: "月薪 (数值)", field: "monthlySalary", width: 130, align: "right" },
      { title: "入职日期", field: "joinDate", width: 142, editIcon: "点击修改入职日期" },
      { title: "状态", field: "memberStatus", width: 124 },
      { title: "操作", width: 146, fixed: "right", align: "center", slots: { default: "ops" } },
    ];

    const initialRows = buildPersonRows(60);
    const [Table, tableApi] = useTable<PersonProfileRow>({
      rowKey: "id",
      data: initialRows,
      columns: cols,
      showSeq: true,
      rowHeight: 40,
      border: "full",
      stripe: true,
      editIcon: true,
      showErrorTooltip: true,
      rowSchema: validatePersonProfile,
    });

    const activateCell = (rowKey: RowKey, colId: string) => {
      if (triggerMode.value === "row") return;
      editingCell.value = { rowKey, colId };
      tableApi.refreshRows();
      nextTick(() => {
        const el = stageWrapRef.value?.querySelector<HTMLInputElement | HTMLSelectElement>(
          `[data-vue-edit="${String(rowKey)}:${colId}"]`,
        );
        if (el) {
          el.focus();
          if ("select" in el) el.select();
        }
        syncDomInputCount();
      });
    };

    const nextEditableCell = (rowKey: RowKey, colId: string, back: boolean) => {
      const ci = editableCols.indexOf(colId);
      const rows = tableApi.getData();
      const ri = rows.findIndex((r) => r.id === rowKey);
      if (ci < 0 || ri < 0) return null;
      if (!back) {
        if (ci + 1 < editableCols.length) return { rowKey, colId: editableCols[ci + 1]! };
        if (ri + 1 < rows.length) return { rowKey: rows[ri + 1]!.id, colId: editableCols[0]! };
        return null;
      }
      if (ci > 0) return { rowKey, colId: editableCols[ci - 1]! };
      if (ri > 0) return { rowKey: rows[ri - 1]!.id, colId: editableCols[editableCols.length - 1]! };
      return null;
    };

    const renderDisplay = (
      text: string,
      rowKey: RowKey,
      colId: string,
      badgeStatus?: MemberStatus,
    ) => {
      const mode = triggerMode.value;
      return h(
        "div",
        {
          class: "vue-editable-display",
          title: mode === "click" ? "单击编辑" : mode === "dblclick" ? "双击编辑" : "点击操作列「编辑」",
          onClick:
            mode === "click"
              ? (e: MouseEvent) => {
                  e.stopPropagation();
                  activateCell(rowKey, colId);
                }
              : undefined,
          onDblclick:
            mode === "dblclick"
              ? (e: MouseEvent) => {
                  e.stopPropagation();
                  activateCell(rowKey, colId);
                }
              : undefined,
        },
        [badgeStatus ? vStatusPill(badgeStatus) : h("span", text)],
      );
    };

    const commitInput = (
      rowKey: RowKey,
      colId: string,
      nextVal: string | number,
      prevVal: unknown,
      setValue: (field: keyof PersonProfileRow, val: unknown) => void,
      empNo: string,
      nextTarget?: { rowKey: RowKey; colId: string } | null,
    ) => {
      if (triggerMode.value !== "row") {
        editingCell.value = nextTarget ?? null;
      }
      if (nextVal !== prevVal) {
        setValue(colId as keyof PersonProfileRow, nextVal);
        void tableApi.validate([rowKey]);
        emit("log", `Vue 提交编辑：${empNo} ${colId} → ${String(nextVal)}`);
      } else {
        tableApi.refreshRows();
      }
      if (nextTarget) {
        nextTick(() => {
          stageWrapRef.value
            ?.querySelector<HTMLInputElement | HTMLSelectElement>(
              `[data-vue-edit="${String(nextTarget.rowKey)}:${nextTarget.colId}"]`,
            )
            ?.focus();
          syncDomInputCount();
        });
      } else {
        syncDomInputCount();
      }
    };

    const renderInputSlot = (
      p: {
        row: PersonProfileRow;
        rowKey: RowKey;
        value: unknown;
        errors?: Record<string, string>;
        setValue: (field: keyof PersonProfileRow, val: unknown) => void;
      },
      colId: string,
      type: "text" | "number" | "date",
    ) => {
      if (!isEditing(p.rowKey, colId)) {
        const display =
          type === "number"
            ? salaryFormatter.format(Number(p.value ?? 0))
            : String(p.value ?? "");
        return renderDisplay(display, p.rowKey, colId);
      }
      let cancelled = false;
      const parseVal = (raw: string) => (type === "number" ? Number(raw) : raw.trim());
      return h("input", {
        type,
        class: ["vue-slot-input", p.errors?.[colId] ? "is-field-invalid" : ""],
        "data-field": colId,
        "data-vue-edit": `${String(p.rowKey)}:${colId}`,
        value: String(p.value ?? ""),
        onClick: (e: MouseEvent) => e.stopPropagation(),
        onKeydown: (e: KeyboardEvent) => {
          const el = e.currentTarget as HTMLInputElement;
          if (e.key === "Enter") {
            e.preventDefault();
            commitInput(p.rowKey, colId, parseVal(el.value), p.value, p.setValue, p.row.employeeNo);
          } else if (e.key === "Escape") {
            cancelled = true;
            if (triggerMode.value !== "row") editingCell.value = null;
            tableApi.refreshRows();
            syncDomInputCount();
          } else if (e.key === "Tab" && triggerMode.value !== "row") {
            e.preventDefault();
            commitInput(
              p.rowKey,
              colId,
              parseVal(el.value),
              p.value,
              p.setValue,
              p.row.employeeNo,
              nextEditableCell(p.rowKey, colId, e.shiftKey),
            );
          }
        },
        onInput: (e: Event) => {
          if (triggerMode.value === "row") {
            const el = e.currentTarget as HTMLInputElement;
            const nextVal = type === "number" ? Number(el.value) : el.value;
            p.setValue(colId as keyof PersonProfileRow, nextVal);
            void tableApi.validate([p.rowKey]);
          }
        },
        onBlur: (e: FocusEvent) => {
          if (cancelled || triggerMode.value === "row") return;
          if (editingCell.value?.rowKey === p.rowKey && editingCell.value.colId === colId) {
            const el = e.currentTarget as HTMLInputElement;
            commitInput(p.rowKey, colId, parseVal(el.value), p.value, p.setValue, p.row.employeeNo);
          }
        },
      });
    };

    const renderSelectSlot = (
      p: {
        row: PersonProfileRow;
        rowKey: RowKey;
        value: unknown;
        setValue: (field: keyof PersonProfileRow, val: unknown) => void;
      },
      colId: "department" | "memberStatus",
      options: Array<{ value: string; label: string }>,
    ) => {
      if (!isEditing(p.rowKey, colId)) {
        return colId === "memberStatus"
          ? renderDisplay("", p.rowKey, colId, (p.value as MemberStatus) ?? "ACTIVE")
          : renderDisplay(String(p.value ?? ""), p.rowKey, colId);
      }
      return h(
        "select",
        {
          class: "vue-slot-input",
          "data-vue-edit": `${String(p.rowKey)}:${colId}`,
          value: String(p.value ?? options[0]?.value ?? ""),
          onClick: (e: MouseEvent) => e.stopPropagation(),
          onChange: (e: Event) => {
            const val = (e.currentTarget as HTMLSelectElement).value;
            commitInput(p.rowKey, colId, val, p.value, p.setValue, p.row.employeeNo);
          },
          onKeydown: (e: KeyboardEvent) => {
            if (e.key === "Escape") {
              if (triggerMode.value !== "row") editingCell.value = null;
              tableApi.refreshRows();
              syncDomInputCount();
            } else if (e.key === "Tab" && triggerMode.value !== "row") {
              e.preventDefault();
              const val = (e.currentTarget as HTMLSelectElement).value;
              commitInput(
                p.rowKey,
                colId,
                val,
                p.value,
                p.setValue,
                p.row.employeeNo,
                nextEditableCell(p.rowKey, colId, e.shiftKey),
              );
            }
          },
          onBlur: () => {
            if (
              triggerMode.value !== "row" &&
              editingCell.value?.rowKey === p.rowKey &&
              editingCell.value.colId === colId
            ) {
              editingCell.value = null;
              tableApi.refreshRows();
              syncDomInputCount();
            }
          },
        },
        options.map((o) => h("option", { value: o.value }, o.label)),
      );
    };

    const setMode = (mode: TriggerMode) => {
      triggerMode.value = mode;
      editingCell.value = null;
      editingRows.value.clear();
      tableApi.refreshRows();
      syncDomInputCount();
      emit("log", `切换编辑触发方式：${mode}`);
    };

    useMountedMetrics(
      emit,
      () => initialRows.length,
      () => cols.length,
      t0,
    );
    onMounted(syncDomInputCount);

    return () =>
      h("div", { class: "vue-scene-stack", ref: stageWrapRef }, [
        h("div", { class: "gal-toolbar" }, [
          vBtn("单击编辑 (click)", () => setMode("click"), {
            id: "btn-vue-mode-click",
            active: triggerMode.value === "click",
          }),
          vBtn("双击编辑 (dblclick)", () => setMode("dblclick"), {
            id: "btn-vue-mode-dblclick",
            active: triggerMode.value === "dblclick",
          }),
          vBtn("整行编辑 (row)", () => setMode("row"), {
            id: "btn-vue-mode-row",
            active: triggerMode.value === "row",
          }),
          vBtn("表头编辑图标", () => {
            showEditIcon.value = !showEditIcon.value;
            tableApi.setProps({ editIcon: showEditIcon.value });
            emit("log", showEditIcon.value ? "显示表头可编辑图标" : "只读态隐藏表头编辑图标");
          }, {
            id: "btn-vue-toggle-edit-icon",
            active: showEditIcon.value,
          }),
          vBtn("Undo", () => {
            editingCell.value = null;
            tableApi.undo();
            syncDomInputCount();
            emit("log", "执行 Undo");
          }),
          vBtn("Redo", () => {
            editingCell.value = null;
            tableApi.redo();
            syncDomInputCount();
            emit("log", "执行 Redo");
          }),
          vBtn("全表校验", async () => {
            const errs = await tableApi.validate();
            emit("log", errs && errs.size > 0 ? `校验存在 ${errs.size} 行错误` : "全表校验通过");
          }),
          vBtn("统计当前控件 DOM", syncDomInputCount, {
            id: "btn-vue-count-inputs",
            primary: true,
          }),
          h(
            "span",
            { class: "vue-badge", id: "vue-idle-input-badge", style: "margin-left:auto;" },
            `表体内表单 DOM：${inputCountBadge.value} 个`,
          ),
        ]),
        h("div", { class: "vue-table-host" }, [
          h(
            Table,
            { theme: props.theme },
            {
              fullName: (p: {
                row: PersonProfileRow;
                rowKey: RowKey;
                value: unknown;
                errors?: Record<string, string>;
                setValue: (field: keyof PersonProfileRow, val: unknown) => void;
              }) => renderInputSlot(p, "fullName", "text"),
              department: (p: {
                row: PersonProfileRow;
                rowKey: RowKey;
                value: unknown;
                setValue: (field: keyof PersonProfileRow, val: unknown) => void;
              }) =>
                renderSelectSlot(
                  p,
                  "department",
                  DEPARTMENTS.map((d) => ({ value: d, label: d })),
                ),
              monthlySalary: (p: {
                row: PersonProfileRow;
                rowKey: RowKey;
                value: unknown;
                errors?: Record<string, string>;
                setValue: (field: keyof PersonProfileRow, val: unknown) => void;
              }) => renderInputSlot(p, "monthlySalary", "number"),
              joinDate: (p: {
                row: PersonProfileRow;
                rowKey: RowKey;
                value: unknown;
                errors?: Record<string, string>;
                setValue: (field: keyof PersonProfileRow, val: unknown) => void;
              }) => renderInputSlot(p, "joinDate", "date"),
              memberStatus: (p: {
                row: PersonProfileRow;
                rowKey: RowKey;
                value: unknown;
                setValue: (field: keyof PersonProfileRow, val: unknown) => void;
              }) =>
                renderSelectSlot(
                  p,
                  "memberStatus",
                  Object.entries(MEMBER_STATUS_META).map(([value, meta]) => ({
                    value,
                    label: meta.label,
                  })),
                ),
              ops: ({ row, rowKey }: { row: PersonProfileRow; rowKey: RowKey }) => {
                if (triggerMode.value !== "row") {
                  return vBtn("还原", () => {
                    editingCell.value = null;
                    tableApi.revertData([rowKey]);
                    tableApi.clearValidation([rowKey]);
                    syncDomInputCount();
                    emit("log", `已还原 ${row.employeeNo}`);
                  });
                }
                if (editingRows.value.has(rowKey)) {
                  return h("div", { style: "display:flex;gap:4px;justify-content:center;" }, [
                    vBtn(
                      "保存",
                      async () => {
                        const errs = await tableApi.validate([rowKey]);
                        if (errs && errs.size > 0) {
                          emit("log", `校验未通过：${row.employeeNo}`);
                          return;
                        }
                        editingRows.value.delete(rowKey);
                        tableApi.refreshRows();
                        syncDomInputCount();
                        emit("log", `整行保存成功：${row.employeeNo} (${row.fullName})`);
                      },
                      { primary: true },
                    ),
                    vBtn("取消", () => {
                      editingRows.value.delete(rowKey);
                      tableApi.revertData([rowKey]);
                      tableApi.clearValidation([rowKey]);
                      tableApi.refreshRows();
                      syncDomInputCount();
                      emit("log", `整行取消编辑：${row.employeeNo}`);
                    }),
                  ]);
                }
                return vBtn("编辑", () => {
                  editingRows.value.add(rowKey);
                  tableApi.refreshRows();
                  nextTick(() => {
                    stageWrapRef.value
                      ?.querySelector<HTMLInputElement>(`[data-vue-edit="${String(rowKey)}:fullName"]`)
                      ?.focus();
                    syncDomInputCount();
                  });
                });
              },
            },
          ),
        ]),
      ]);
  },
});

// ---------------------------------------------------------------------------
// 3. vue-inline-validation: Always-mounted inputs + validation + recordset
// ---------------------------------------------------------------------------
const VueInlineValidationScene = defineComponent({
  name: "VueInlineValidationScene",
  props: { theme: { type: String as PropType<GridTheme>, default: "light" } },
  emits: ["log", "metrics"],
  setup(props, { emit }) {
    const t0 = performance.now();
    const rows = buildPersonRows(50);
    const showErrorTooltip = ref(true);
    const cols: VueColumnDef<PersonProfileRow>[] = [
      { type: "seq", title: "#", width: 50, align: "center" },
      { title: "工号", field: "employeeNo", width: 108 },
      { title: "姓名 (常驻表单)", field: "fullName", width: 150, editIcon: true },
      { title: "月薪 (校验 ≥ 6000)", field: "monthlySalary", width: 150, editIcon: true },
      { title: "部门", field: "department", width: 140 },
      { title: "操作", width: 110, align: "center", slots: { default: "ops" } },
    ];

    const [Table, tableApi] = useTable<PersonProfileRow>({
      rowKey: "id",
      data: rows,
      columns: cols,
      rowHeight: 40,
      border: "full",
      showErrorTooltip: true,
      rowSchema: (row) => {
        const errs: Record<string, string> = {};
        if (String(row.fullName ?? "").trim().length < 2) errs.fullName = "姓名至少 2 个字符";
        if (Number(row.monthlySalary) < 6000) errs.monthlySalary = "月薪不能低于 ¥6,000";
        return Object.keys(errs).length > 0 ? errs : null;
      },
    });

    useMountedMetrics(
      emit,
      () => rows.length,
      () => cols.length,
      t0,
    );

    return () =>
      h("div", { class: "vue-scene-stack" }, [
        h("div", { class: "gal-toolbar" }, [
          vBtn(
            "全表校验 (滚动至错误)",
            async () => {
              const errs = await tableApi.validate(undefined, { scrollToError: true });
              emit("log", errs && errs.size > 0 ? `校验不通过：${errs.size} 行` : "全部校验通过");
            },
            { primary: true },
          ),
          vBtn("制造错误 (第 3 行清零)", () => {
            tableApi.updateRow(rows[2]!.id, { fullName: "", monthlySalary: 2000 });
            tableApi.validate([rows[2]!.id]);
          }),
          vBtn("新增人员", () => {
            const newRow = createManualPersonRow(9000 + Math.floor(Math.random() * 900));
            tableApi.insert(newRow);
            emit("log", `新增人员：${newRow.employeeNo}`);
          }),
          vBtn("查看差量集", () => {
            const rs = tableApi.getRecordset();
            emit(
              "log",
              `差量集：新增 ${rs.insertRecords.length} / 修改 ${rs.updateRecords.length} / 删除 ${rs.removeRecords.length}`,
            );
          }),
          vBtn("清空校验", () => tableApi.clearValidation()),
          vBtn("自动弹首个错误", () => {
            showErrorTooltip.value = !showErrorTooltip.value;
            tableApi.setProps({ showErrorTooltip: showErrorTooltip.value });
            emit(
              "log",
              showErrorTooltip.value ? "开启校验后自动弹出首个错误气泡" : "关闭校验后自动弹出首个错误气泡",
            );
          }, {
            id: "btn-vue-toggle-error-tooltip",
            active: showErrorTooltip.value,
          }),
          vBtn("全表还原", () => {
            tableApi.revertData();
            tableApi.clearValidation();
          }),
        ]),
        h("div", { class: "vue-table-host" }, [
          h(
            Table,
            { theme: props.theme },
            {
              fullName: (p: {
                rowKey: RowKey;
                value: unknown;
                errors: Record<string, string>;
                setValue: (f: keyof PersonProfileRow, v: unknown) => void;
              }) =>
                h("input", {
                  class: ["vue-slot-input", p.errors.fullName ? "is-field-invalid" : ""],
                  "data-field": "fullName",
                  value: String(p.value ?? ""),
                  onInput: (e: Event) => {
                    p.setValue("fullName", (e.currentTarget as HTMLInputElement).value);
                    void tableApi.validate([p.rowKey]);
                  },
                }),
              monthlySalary: (p: {
                rowKey: RowKey;
                value: unknown;
                errors: Record<string, string>;
                setValue: (f: keyof PersonProfileRow, v: unknown) => void;
              }) =>
                h("input", {
                  type: "number",
                  class: ["vue-slot-input", p.errors.monthlySalary ? "is-field-invalid" : ""],
                  "data-field": "monthlySalary",
                  value: String(p.value ?? 0),
                  onInput: (e: Event) => {
                    p.setValue("monthlySalary", Number((e.currentTarget as HTMLInputElement).value));
                    void tableApi.validate([p.rowKey]);
                  },
                }),
              ops: ({ rowKey }: { rowKey: RowKey }) =>
                vBtn("删除", () => tableApi.remove(rowKey)),
            },
          ),
        ]),
      ]);
  },
});

// ---------------------------------------------------------------------------
// 4. vue-slots-tooltip: Header slot + Row slot + Empty slot + Enterable Tooltip
// ---------------------------------------------------------------------------
const VueSlotsTooltipScene = defineComponent({
  name: "VueSlotsTooltipScene",
  props: { theme: { type: String as PropType<GridTheme>, default: "light" } },
  emits: ["log", "metrics"],
  setup(props, { emit }) {
    const t0 = performance.now();
    const overflowMode = ref<true | 2 | false>(true);
    const rows = buildPersonRows(40);
    const cols: VueColumnDef<PersonProfileRow>[] = [
      { type: "seq", title: "#", width: 52, align: "center" },
      { title: "工号", field: "employeeNo", width: 108 },
      { title: "姓名 (自定义头)", field: "fullName", width: 150 },
      { title: "所属部门", field: "department", width: 136 },
      { title: "项目履历与个人定位 (悬停气泡)", field: "bio", width: 170 },
      { title: "操作列", width: 120, fixed: "right", align: "center", slots: { default: "ops" } },
    ];

    const [Table, tableApi] = useTable<PersonProfileRow>({
      rowKey: "id",
      data: rows,
      columns: cols,
      rowHeight: 58,
      border: "full",
      showOverflow: true,
      showHeaderOverflow: true,
      tooltip: { enterable: true, showDelay: 120, hideDelay: 160 },
    });

    useMountedMetrics(
      emit,
      () => rows.length,
      () => cols.length,
      t0,
    );

    return () =>
      h("div", { class: "vue-scene-stack" }, [
        h("div", { class: "gal-toolbar" }, [
          vBtn(
            `省略模式: ${overflowMode.value === true ? "单行省略+提示" : overflowMode.value === 2 ? "超过 2 行再省略" : "全部换行不省略"}`,
            () => {
              overflowMode.value =
                overflowMode.value === true ? 2 : overflowMode.value === 2 ? false : true;
              tableApi.setProps({
                showOverflow: overflowMode.value,
                showHeaderOverflow: overflowMode.value === false ? false : true,
              });
              emit("log", `showOverflow = ${String(overflowMode.value)}`);
            },
            { primary: true },
          ),
          vBtn("演示 #empty 插槽", () => tableApi.setData([])),
          vBtn("恢复数据", () => tableApi.setData(rows)),
        ]),
        h("div", { class: "vue-table-host" }, [
          h(
            Table,
            { theme: props.theme },
            {
              fullName_header: () =>
                h("span", { style: "display:inline-flex;align-items:center;gap:4px;" }, [
                  h("span", "姓名"),
                  h(
                    "span",
                    { class: "vue-badge", style: "background:#eff6ff;color:#1d4ed8;" },
                    "Vue 头",
                  ),
                ]),
              ops: ({ row }: { row: PersonProfileRow }) =>
                vBtn("档案卡", () => emit("log", `打开 ${row.fullName} (${row.employeeNo}) 档案卡`)),
              tooltip: ({ row, colId, defaultText }: CellTooltipRenderParams<PersonProfileRow>) =>
                h("div", { style: "max-width:260px;display:flex;flex-direction:column;gap:6px;" }, [
                  h(
                    "div",
                    { style: "font-weight:600;font-size:12px;" },
                    row ? `${row.fullName} · ${colId}` : `表头 · ${colId}`,
                  ),
                  h("div", { style: "font-size:12px;line-height:1.45;" }, defaultText),
                  vBtn("复制该段内容", async () => {
                    await navigator.clipboard?.writeText(defaultText).catch(() => undefined);
                    emit("log", `已在 Vue #tooltip 气泡内复制：${colId}`);
                  }),
                ]),
              empty: () =>
                h("div", { style: "text-align:center;" }, [
                  h("div", { style: "font-weight:600;margin-bottom:6px;" }, "Vue #empty 空状态插槽"),
                  vBtn("点击恢复人员名单", () => tableApi.setData(rows), { primary: true }),
                ]),
            },
          ),
        ]),
      ]);
  },
});

// ---------------------------------------------------------------------------
// 5. vue-modal-ui-lib: High-z-index modal + <dialog> + Teleport .el-popper
// ---------------------------------------------------------------------------
const ModalInnerTable = defineComponent({
  name: "ModalInnerTable",
  props: {
    theme: { type: String as PropType<GridTheme>, default: "light" },
    onOpenPopper: {
      type: Function as PropType<
        (payload: {
          rect: DOMRect;
          hostEl: HTMLElement;
          currentVal: string;
          setValue: (field: keyof PersonProfileRow, v: unknown) => void;
        }) => void
      >,
      required: true,
    },
  },
  emits: ["log"],
  setup(props, { emit }) {
    const modalRows = buildPersonRows(20);
    const modalCols: VueColumnDef<PersonProfileRow>[] = [
      { title: "工号", field: "employeeNo", width: 104 },
      { title: "姓名", field: "fullName", width: 100 },
      { title: "部门 (Teleport 下拉)", field: "department", width: 185, editIcon: true },
      {
        title: "状态",
        field: "memberStatus",
        width: 100,
        slots: { default: "status" },
      },
    ];
    const [ModalTable] = useTable<PersonProfileRow>({
      rowKey: "id",
      data: modalRows,
      columns: modalCols,
      height: 300,
      border: "full",
      popupZIndex: 30010,
      showOverflow: true,
    });
    return () =>
      h(
        ModalTable,
        { theme: props.theme },
        {
          department: ({
            value,
            setValue,
          }: {
            value: unknown;
            setValue: (f: keyof PersonProfileRow, v: unknown) => void;
          }) =>
            h(
              "div",
              {
                class: "el-select modal-el-select-input",
                style:
                  "display:flex;align-items:center;justify-content:space-between;padding:0 8px;height:26px;border:1px solid #cbd5e1;border-radius:4px;cursor:pointer;font-size:12px;",
                onClick: (e: MouseEvent) => {
                  e.stopPropagation();
                  const triggerEl = e.currentTarget as HTMLElement;
                  const rect = triggerEl.getBoundingClientRect();
                  props.onOpenPopper({
                    rect,
                    hostEl: getPopupHost(triggerEl),
                    currentVal: String(value ?? ""),
                    setValue: (f, v) => {
                      setValue(f, v);
                      emit("log", `Teleport 下拉修改部门 → ${String(v)}`);
                    },
                  });
                },
              },
              [h("span", String(value ?? "")), h("span", { style: "opacity:0.6;" }, "▾")],
            ),
          status: ({ value }: { value: unknown }) =>
            vStatusPill((value as MemberStatus) ?? "ACTIVE"),
        },
      );
  },
});

const VueModalUiLibScene = defineComponent({
  name: "VueModalUiLibScene",
  props: { theme: { type: String as PropType<GridTheme>, default: "light" } },
  emits: ["log", "metrics"],
  setup(props, { emit }) {
    const t0 = performance.now();
    const modalOpen = ref(false);
    const nativeDialogRef = ref<HTMLDialogElement | null>(null);
    const popperState = ref<{
      open: boolean;
      top: number;
      left: number;
      hostEl: HTMLElement;
      currentVal: string;
      setValue: ((field: keyof PersonProfileRow, v: unknown) => void) | null;
    }>({ open: false, top: 0, left: 0, hostEl: document.body, currentVal: "", setValue: null });

    const closePopper = () => {
      if (popperState.value.open) {
        popperState.value = { ...popperState.value, open: false };
      }
    };

    const handleOutsidePopperPointerDown = (event: PointerEvent) => {
      if (!popperState.value.open) return;
      const target = event.target as HTMLElement | null;
      if (!target) return;
      if (target.closest("#demo-el-popper, .modal-el-select-input")) return;
      closePopper();
    };

    onMounted(() => {
      document.addEventListener("pointerdown", handleOutsidePopperPointerDown, true);
    });
    onUnmounted(() => {
      document.removeEventListener("pointerdown", handleOutsidePopperPointerDown, true);
    });

    const outerRows = buildPersonRows(30);
    const [OuterTable] = useTable<PersonProfileRow>({
      rowKey: "id",
      data: outerRows,
      columns: [
        { type: "seq", title: "#", width: 50, align: "center" },
        { title: "工号", field: "employeeNo", width: 108 },
        { title: "姓名", field: "fullName", width: 112 },
        { title: "部门", field: "department", width: 150 },
        { title: "备注 (高层级弹窗上下文)", field: "bio", width: 220 },
      ],
      border: "full",
      showOverflow: true,
    });

    const openPopper = (payload: {
      rect: DOMRect;
      hostEl: HTMLElement;
      currentVal: string;
      setValue: (field: keyof PersonProfileRow, v: unknown) => void;
    }) => {
      popperState.value = {
        open: true,
        top: Math.round(payload.rect.bottom + 4),
        left: Math.round(payload.rect.left),
        hostEl: payload.hostEl,
        currentVal: payload.currentVal,
        setValue: payload.setValue,
      };
    };

    useMountedMetrics(
      emit,
      () => outerRows.length,
      () => 5,
      t0,
    );

    return () =>
      h("div", { class: "vue-scene-stack" }, [
        h("div", { class: "gal-toolbar" }, [
          vBtn(
            "打开高层级弹窗表格 (z-index: 30000)",
            () => {
              modalOpen.value = true;
              emit("log", "打开高层级 Vue Modal + Teleport .el-popper 测试窗");
            },
            { primary: true },
          ),
          vBtn("打开原生 Top-Layer <dialog>", () => {
            nativeDialogRef.value?.showModal();
            emit("log", "打开原生 HTML5 <dialog showModal()>");
          }),
        ]),
        h("div", { class: "vue-table-host" }, [h(OuterTable, { theme: props.theme })]),
        modalOpen.value
          ? h(
              "div",
              {
                id: "vue-modal-overlay",
                style:
                  "position:fixed;inset:0;z-index:30000;background:rgba(15,23,42,0.52);display:flex;align-items:center;justify-content:center;",
                onClick: (e: MouseEvent) => {
                  if (e.target === e.currentTarget) {
                    modalOpen.value = false;
                    popperState.value = { ...popperState.value, open: false };
                  }
                },
              },
              [
                h(
                  "div",
                  {
                    id: "vue-modal-dialog",
                    style:
                      "width:580px;max-width:92vw;border-radius:10px;padding:16px;background:var(--ut-bg,#fff);color:var(--ut-text-color,#181d1f);box-shadow:0 20px 50px rgba(0,0,0,0.35);",
                  },
                  [
                    h(
                      "div",
                      {
                        style:
                          "display:flex;align-items:center;justify-content:space-between;margin-bottom:10px;",
                      },
                      [
                        h("strong", { style: "font-size:14px;" }, "高层级弹框内嵌 UTable (z-index: 30000)"),
                        vBtn(
                          "关闭",
                          () => {
                            modalOpen.value = false;
                            popperState.value = { ...popperState.value, open: false };
                          },
                          { id: "btn-vue-modal-close" },
                        ),
                      ],
                    ),
                    h(ModalInnerTable, {
                      theme: props.theme,
                      onOpenPopper: openPopper,
                      onLog: (m: string) => emit("log", m),
                    }),
                  ],
                ),
              ],
            )
          : null,
        h(
          "dialog",
          {
            class: "ut-native-dialog",
            ref: nativeDialogRef,
            onClose: closePopper,
            onClick: (e: MouseEvent) => {
              if (e.target === e.currentTarget) {
                nativeDialogRef.value?.close();
              }
            },
          },
          [
            h("div", { class: "ut-dialog-head" }, [
              h("strong", "原生 Top-Layer <dialog> 挂载测试"),
              vBtn("关闭", () => nativeDialogRef.value?.close()),
            ]),
            h("div", { class: "ut-dialog-body" }, [
              h(ModalInnerTable, {
                theme: props.theme,
                onOpenPopper: openPopper,
                onLog: (m: string) => emit("log", m),
              }),
            ]),
          ],
        ),
        h(Teleport, { to: popperState.value.hostEl }, [
          popperState.value.open
            ? h(
                "div",
                {
                  id: "demo-el-popper",
                  class: "el-popper el-select-dropdown",
                  style: `position:fixed;top:${popperState.value.top}px;left:${popperState.value.left}px;z-index:30020;min-width:150px;padding:4px;border-radius:6px;background:var(--ut-bg,#fff);color:var(--ut-text-color,#181d1f);border:1px solid rgba(148,163,184,0.35);box-shadow:0 8px 24px rgba(15,23,42,0.22);`,
                },
                DEPARTMENTS.map((opt) =>
                  h(
                    "div",
                    {
                      class: "el-select-dropdown__item",
                      "data-opt": opt,
                      style: `padding:6px 10px;font-size:12px;border-radius:4px;cursor:pointer;${
                        opt === popperState.value.currentVal
                          ? "color:#2196f3;font-weight:600;background:rgba(33,150,243,0.1);"
                          : ""
                      }`,
                      onClick: () => {
                        popperState.value.setValue?.("department", opt);
                        popperState.value = { ...popperState.value, open: false };
                      },
                    },
                    opt,
                  ),
                ),
              )
            : null,
        ]),
      ]);
  },
});

const VUE_BASE_DEMOS: ReadonlyArray<VueShowcaseDemoMeta> = [
  {
    id: "vue-basic-perf",
    category: "vue-core",
    badge: "核心 + 50k×500",
    title: "UseTable 核心挂载 · 5万×500 压测 · reload 与空态",
    description:
      "演示 UseTable / useTable 组合式调用：支持 1k/50k×500 秒切、虚拟滚动帧率实测 (window.__vuePerfReport)、api.reload() 异步加载、英文 Locale 与 #empty 插槽。",
    tips: [
      "点击「运行 Vue 50k×500 压测」可在 Vue 挂载模式下实测 2,500 万格纵横帧率与常驻 DOM 数",
      "点击「空数据 (#empty)」展示自定义 Vue 插槽按钮，点击即可重新拉取数据",
    ],
    code: `<script setup lang="ts">
import { UseTable } from "utable-grid/vue";

const [Table, tableApi] = UseTable({
  rowKey: "id",
  data: rows,
  columns,
  api: async (params) => fetchEmployees(params),
});
</script>

<template>
  <Table>
    <template #ops="{ row, rowKey }">
      <button @click="tableApi.updateRow(rowKey, { monthlySalary: row.monthlySalary + 2000 })">晋升</button>
    </template>
    <template #empty>
      <button @click="tableApi.reload()">重新载入</button>
    </template>
  </Table>
</template>`,
    component: VueBasicPerfScene,
  },
  {
    id: "vue-click-edit",
    category: "vue-edit",
    badge: "按需编辑",
    title: "Vue 点击激活编辑 (Click / DblClick / 整行编辑)",
    description:
      "默认只渲染纯文本（零 <input> DOM），仅在单击、双击或点操作列「编辑」时才临时渲染对应行的 Vue 输入框，支持回车/失焦保存、Esc 取消与整行校验。",
    tips: [
      "刚进入页面点击「统计当前控件 DOM」可见表格体内表单控件数为 0，比常驻 <input> 轻 95%+",
      "支持在「单击 / 双击 / 整行编辑」三种模式间切换，整行模式下带保存（validate）与取消（revertData）",
    ],
    code: `<script setup lang="ts">
const editingCell = ref<{ rowKey: RowKey; colId: string } | null>(null);
const [Table, tableApi] = useTable({ rowKey: "id", data, columns, rowSchema });
</script>

<template>
  <Table>
    <template #fullName="{ rowKey, value, setValue }">
      <input
        v-if="editingCell?.rowKey === rowKey && editingCell.colId === 'fullName'"
        :value="value"
        @keydown.enter="commit(rowKey, setValue)"
      />
      <span v-else @click="activate(rowKey, 'fullName')">{{ value }}</span>
    </template>
  </Table>
</template>`,
    component: VueClickEditScene,
  },
  {
    id: "vue-inline-validation",
    category: "vue-edit",
    badge: "常驻表单",
    title: "常驻编辑输入框 · 全表校验与增删改记录",
    description:
      "适合高频批量录入场景：单元格一直展示表单控件，支持提交时全表校验并自动滚到第一个报错格，同时可通过 getRecordset() 一键拿到新增、修改、删除的三类记录。",
    tips: [
      "点击「制造错误」再点「全表校验 (滚动至错误)」，可定位到出错单元格并高亮红色错误提示",
      "随时点击「查看差量集」读取 insertRecords / updateRecords / removeRecords",
    ],
    code: `const [Table, tableApi] = useTable({
  rowKey: "id",
  data: rows,
  columns: [
    { title: "姓名", field: "fullName" },
    { title: "月薪", field: "monthlySalary" },
  ],
  showErrorTooltip: true,
  rowSchema: (row) => ({
    ...(row.fullName ? {} : { fullName: "必填" }),
    ...(row.monthlySalary >= 6000 ? {} : { monthlySalary: "≥6000" }),
  }),
});
// 单元格 @input 实时提交并主动触发当前行校验，即时更新错误高亮与首个错误气泡
const onFieldInput = (rowKey, field, val, setValue) => {
  setValue(field, val);
  tableApi.validate([rowKey]);
};
const errs = await tableApi.validate(undefined, { scrollToError: true });`,
    component: VueInlineValidationScene,
  },
  {
    id: "vue-slots-tooltip",
    category: "vue-slots",
    badge: "插槽 + Tooltip",
    title: "自定义表头插槽 · #tooltip 可交互气泡 · #empty",
    description:
      "展示 Vue 插槽用法：<field>_header 自定义表头徽章、slots: { default: 'ops' } 自定义操作列、showOverflow 配合 #tooltip（支持 2 行以上再省略及鼠标移入气泡点按钮复制）。",
    tips: [
      "点击工具栏切换「单行省略 / 超过 2 行再省略 / 全部换行」效果",
      "鼠标悬停在省略截断的「项目履历」单元格上，移入气泡可点击按钮复制整段文本",
      "点击「演示 #empty 插槽」测试无数据时通过模板恢复数据",
    ],
    code: `<Table :showOverflow="2" :tooltip="{ enterable: true }">
  <template #fullName_header>姓名 <span class="badge">Vue 头</span></template>
  <template #tooltip="{ row, defaultText }">
    <div>{{ row?.fullName }}：{{ defaultText }}</div>
    <button @click="copy(defaultText)">复制</button>
  </template>
</Table>`,
    component: VueSlotsTooltipScene,
  },
  {
    id: "vue-modal-ui-lib",
    category: "vue-slots",
    badge: "弹窗 + Teleport",
    title: "高层级弹框 & 原生 <dialog> & Teleport 下拉混用",
    description:
      "实测把 UTable 放进 z-index: 30000 的高层级弹框或原生 <dialog> 弹窗时，气泡与下拉正常显示不遮挡；单元格内嵌下拉面板挂载到 body 也不会误触发失焦收起。",
    tips: [
      "点击「打开高层级弹窗表格」，再点击表格内「部门」列触发 #demo-el-popper 下拉修改部门",
      "也可打开原生 HTML5 <dialog showModal()> 验证 Top-Layer 层级下弹层挂载表现",
    ],
    code: `import { getPopupHost } from "utable-grid";

const [ModalTable] = useTable({
  rowKey: "id",
  data: modalRows,
  columns,
  popupZIndex: 30010,
});
// 第三方下拉在原生 <dialog showModal()> 内需挂载到 getPopupHost(triggerEl)
// 避免落到 backdrop 下方被遮挡`,
    component: VueModalUiLibScene,
  },
];

export const VUE_SHOWCASE_DEMOS: ReadonlyArray<VueShowcaseDemoMeta> = [
  ...VUE_BASE_DEMOS,
  ...VUE_SPLIT_FEATURE_DEMOS,
];

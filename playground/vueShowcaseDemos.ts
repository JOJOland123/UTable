import {
  defineComponent,
  h,
  nextTick,
  onMounted,
  ref,
  Teleport,
  type Component,
  type PropType,
  type VNodeChild,
} from "vue";
import { EN_US_LOCALE, ZH_CN_LOCALE } from "../src/core";
import {
  createBannerLayerPlugin,
  createColumnSettingsPlugin,
  createRowFilterPlugin,
  createStatusBarPlugin,
  type CellTooltipRenderParams,
  type GridTheme,
  type RowKey,
} from "../src";
import { UseTable, useTable, type VueColumnDef } from "../src/vue";
import {
  buildOrgTreeRows,
  buildPersonRows,
  createManualPersonRow,
  MEMBER_STATUS_META,
  salaryFormatter,
  type MemberStatus,
  type OrgTreeRow,
  type PersonProfileRow,
} from "./mockData";

export type VueShowcaseCategory =
  | "vue-core"
  | "vue-edit"
  | "vue-slots"
  | "vue-data"
  | "vue-theme";

export interface VueDemoMetrics {
  rows: number;
  cols: number;
  initMs: number;
}

export interface VueShowcaseDemoMeta {
  id: string;
  category: VueShowcaseCategory;
  title: string;
  badge: string;
  description: string;
  tips: string[];
  code: string;
  component: Component;
}

export const VUE_SHOWCASE_CATEGORIES: ReadonlyArray<{
  id: VueShowcaseCategory;
  label: string;
}> = [
  { id: "vue-core", label: "Vue3 核心 · 高并发" },
  { id: "vue-edit", label: "点击激活 · 表单校验" },
  { id: "vue-slots", label: "插槽 · 弹窗 · 功能列" },
  { id: "vue-data", label: "树形 · 分组 · 置顶附行" },
  { id: "vue-theme", label: "交互 · 主题 · 插件" },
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

const TONE_STYLE_MAP: Record<string, { bg: string; color: string }> = {
  green: { bg: "#ecfdf5", color: "#047857" },
  blue: { bg: "#eff6ff", color: "#1d4ed8" },
  purple: { bg: "#f5f3ff", color: "#6d28d9" },
  amber: { bg: "#fff7ed", color: "#c2410c" },
  red: { bg: "#fef2f2", color: "#b91c1c" },
};

const nextFrame = () =>
  new Promise<void>((resolve) => requestAnimationFrame(() => resolve()));

function vBtn(
  label: string,
  onClick: () => void,
  opts?: { id?: string; primary?: boolean; active?: boolean },
) {
  return h(
    "button",
    {
      id: opts?.id,
      type: "button",
      class: `gal-btn${opts?.primary ? " is-primary" : ""}${opts?.active ? " is-active" : ""}`,
      onClick,
    },
    label,
  );
}

function vStatusPill(status: MemberStatus) {
  const meta = MEMBER_STATUS_META[status] ?? MEMBER_STATUS_META.ACTIVE;
  const tone = TONE_STYLE_MAP[meta.tone] ?? TONE_STYLE_MAP.green!;
  return h(
    "span",
    {
      class: "vue-badge",
      style: { background: tone.bg, color: tone.color },
    },
    meta.label,
  );
}

function useMountedMetrics(
  emit: (e: "metrics", val: VueDemoMetrics) => void,
  rows: () => number,
  cols: () => number,
  t0: number,
) {
  onMounted(() => {
    emit("metrics", {
      rows: rows(),
      cols: cols(),
      initMs: Math.round((performance.now() - t0) * 10) / 10,
    });
  });
}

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
        { id: "seq", type: "seq", title: "#", width: 54, fixed: "left", align: "center" },
        { id: "employeeNo", title: "工号", field: "employeeNo", width: 110, fixed: "left", sortable: true },
        { id: "fullName", title: "姓名 (Vue 槽)", field: "fullName", width: 120, sortable: true, filter: true },
        { id: "department", title: "部门", field: "department", width: 145, filter: true },
        {
          id: "memberStatus",
          title: "状态",
          field: "memberStatus",
          width: 108,
          slots: { default: "status" },
        },
        {
          id: "monthlySalary",
          title: "月薪",
          field: "monthlySalary",
          width: 120,
          align: "right",
          sortable: true,
          formatter: ({ value }) => salaryFormatter.format(Number(value ?? 0)),
        },
        { id: "city", title: "常驻城市", field: "city", width: 110 },
        { id: "joinDate", title: "入职日期", field: "joinDate", width: 118 },
      ];
      for (let i = 0; i < extraCols; i++) {
        const colIdx = i;
        const groupTag = (colIdx % 9) + 1;
        cols.push({
          id: `metric_${colIdx}`,
          title: `拓展指标 ${colIdx + 1}`,
          width: 110,
          formatter: ({ rowIndex }) => `指标-${groupTag}:${(rowIndex + colIdx) % 100}`,
        });
      }
      cols.push({ id: "ops", title: "操作", width: 110, fixed: "right", align: "center" });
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
      tableApi.setTableColumns(cols);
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
      tableApi.setTableColumns(cols500);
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
            tableApi.setLocale(isEn.value ? EN_US_LOCALE : ZH_CN_LOCALE);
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
      { id: "seq", type: "seq", title: "#", width: 52, fixed: "left", align: "center" },
      { id: "employeeNo", title: "工号", field: "employeeNo", width: 108, fixed: "left" },
      { id: "fullName", title: "姓名 (文本)", field: "fullName", width: 144 },
      { id: "department", title: "部门 (下拉)", field: "department", width: 148 },
      { id: "monthlySalary", title: "月薪 (数值)", field: "monthlySalary", width: 130, align: "right" },
      { id: "joinDate", title: "入职日期", field: "joinDate", width: 142 },
      { id: "memberStatus", title: "状态", field: "memberStatus", width: 124 },
      { id: "ops", title: "操作", width: 146, fixed: "right", align: "center" },
    ];

    const initialRows = buildPersonRows(60);
    const [Table, tableApi] = useTable<PersonProfileRow>({
      rowKey: "id",
      data: initialRows,
      columns: cols,
      rowHeight: 40,
      border: "full",
      stripe: true,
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
      const rows = tableApi.getDataSource();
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
        class: "vue-slot-input",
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
        onChange: (e: Event) => {
          if (triggerMode.value === "row") {
            const el = e.currentTarget as HTMLInputElement;
            p.setValue(colId as keyof PersonProfileRow, parseVal(el.value));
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
                setValue: (field: keyof PersonProfileRow, val: unknown) => void;
              }) => renderInputSlot(p, "monthlySalary", "number"),
              joinDate: (p: {
                row: PersonProfileRow;
                rowKey: RowKey;
                value: unknown;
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
    const cols: VueColumnDef<PersonProfileRow>[] = [
      { id: "seq", type: "seq", title: "#", width: 50, align: "center" },
      { id: "employeeNo", title: "工号", field: "employeeNo", width: 108 },
      { id: "fullName", title: "姓名 (常驻表单)", field: "fullName", width: 150 },
      { id: "monthlySalary", title: "月薪 (校验 ≥ 6000)", field: "monthlySalary", width: 150 },
      { id: "department", title: "部门", field: "department", width: 140 },
      { id: "ops", title: "操作", width: 110, align: "center" },
    ];

    const [Table, tableApi] = useTable<PersonProfileRow>({
      rowKey: "id",
      data: rows,
      columns: cols,
      rowHeight: 40,
      border: "full",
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
                value: unknown;
                setValue: (f: keyof PersonProfileRow, v: unknown) => void;
              }) =>
                h("input", {
                  class: "vue-slot-input",
                  value: String(p.value ?? ""),
                  onChange: (e: Event) =>
                    p.setValue("fullName", (e.currentTarget as HTMLInputElement).value),
                }),
              monthlySalary: (p: {
                value: unknown;
                setValue: (f: keyof PersonProfileRow, v: unknown) => void;
              }) =>
                h("input", {
                  type: "number",
                  class: "vue-slot-input",
                  value: String(p.value ?? 0),
                  onChange: (e: Event) =>
                    p.setValue("monthlySalary", Number((e.currentTarget as HTMLInputElement).value)),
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
    const showOverflow = ref(true);
    const rows = buildPersonRows(40);
    const cols: VueColumnDef<PersonProfileRow>[] = [
      { id: "seq", type: "seq", title: "#", width: 52, align: "center" },
      { id: "employeeNo", title: "工号", field: "employeeNo", width: 108 },
      { id: "fullName", title: "姓名 (自定义头)", field: "fullName", width: 150 },
      { id: "department", title: "所属部门", field: "department", width: 136 },
      { id: "bio", title: "项目履历与个人定位 (悬停气泡)", field: "bio", width: 170 },
      { id: "ops", title: "操作列", width: 120, fixed: "right", align: "center" },
    ];

    const [Table, tableApi] = useTable<PersonProfileRow>({
      rowKey: "id",
      data: rows,
      columns: cols,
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
            `溢出省略 + 可进入 Tooltip (${showOverflow.value ? "开" : "关"})`,
            () => {
              showOverflow.value = !showOverflow.value;
              tableApi.setProps({
                showOverflow: showOverflow.value,
                showHeaderOverflow: showOverflow.value,
              });
              emit("log", `showOverflow / showHeaderOverflow = ${showOverflow.value}`);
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
      { id: "employeeNo", title: "工号", field: "employeeNo", width: 104 },
      { id: "fullName", title: "姓名", field: "fullName", width: 100 },
      { id: "department", title: "部门 (Teleport 下拉)", field: "department", width: 185 },
      {
        id: "memberStatus",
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
                  const rect = (e.currentTarget as HTMLElement).getBoundingClientRect();
                  props.onOpenPopper({
                    rect,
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
      currentVal: string;
      setValue: ((field: keyof PersonProfileRow, v: unknown) => void) | null;
    }>({ open: false, top: 0, left: 0, currentVal: "", setValue: null });

    const outerRows = buildPersonRows(30);
    const [OuterTable] = useTable<PersonProfileRow>({
      rowKey: "id",
      data: outerRows,
      columns: [
        { id: "seq", type: "seq", title: "#", width: 50, align: "center" },
        { id: "employeeNo", title: "工号", field: "employeeNo", width: 108 },
        { id: "fullName", title: "姓名", field: "fullName", width: 112 },
        { id: "department", title: "部门", field: "department", width: 150 },
        { id: "bio", title: "备注 (高层级弹窗上下文)", field: "bio", width: 220 },
      ],
      border: "full",
      showOverflow: true,
    });

    const openPopper = (payload: {
      rect: DOMRect;
      currentVal: string;
      setValue: (field: keyof PersonProfileRow, v: unknown) => void;
    }) => {
      popperState.value = {
        open: true,
        top: Math.round(payload.rect.bottom + 4),
        left: Math.round(payload.rect.left),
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
            { id: "btn-vue-modal", primary: true },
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
        h("dialog", { class: "ut-native-dialog", ref: nativeDialogRef }, [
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
        ]),
        h(Teleport, { to: "body" }, [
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

// ---------------------------------------------------------------------------
// 6. vue-utility-cols: seq + checkbox + radio + expand-content
// ---------------------------------------------------------------------------
const VueUtilityColsScene = defineComponent({
  name: "VueUtilityColsScene",
  props: { theme: { type: String as PropType<GridTheme>, default: "light" } },
  emits: ["log", "metrics"],
  setup(props, { emit }) {
    const t0 = performance.now();
    const seqStart = ref(1);
    const rows = buildPersonRows(60);

    const buildCols = (startIdx: number): VueColumnDef<PersonProfileRow>[] => [
      { id: "cb", type: "checkbox", title: "", width: 46, fixed: "left", align: "center" },
      { id: "rd", type: "radio", title: "主选", width: 52, fixed: "left", align: "center" },
      { id: "seq", type: "seq", title: "序号", width: 64, fixed: "left", align: "center", seqStartIndex: startIdx },
      { id: "exp", type: "expand", title: "档案", width: 56, fixed: "left", align: "center" },
      { id: "employeeNo", title: "工号", field: "employeeNo", width: 108 },
      { id: "fullName", title: "姓名", field: "fullName", width: 108 },
      { id: "department", title: "部门", field: "department", width: 140 },
      { id: "jobTitle", title: "岗位角色", field: "jobTitle", width: 150 },
      { id: "memberStatus", title: "状态", field: "memberStatus", width: 105, slots: { default: "status" } },
    ];

    const [Table, tableApi] = useTable<PersonProfileRow>({
      rowKey: "id",
      data: rows,
      columns: buildCols(seqStart.value),
      border: "full",
    });

    useMountedMetrics(
      emit,
      () => rows.length,
      () => 9,
      t0,
    );

    return () =>
      h("div", { class: "vue-scene-stack" }, [
        h("div", { class: "gal-toolbar" }, [
          vBtn(
            `切换序号起始值 (seqStartIndex: ${seqStart.value})`,
            () => {
              seqStart.value = seqStart.value === 1 ? 101 : 1;
              tableApi.setTableColumns(buildCols(seqStart.value));
              emit("log", `seqStartIndex 更新为 ${seqStart.value}`);
            },
            { primary: true },
          ),
          vBtn("全选 / 反选", () => {
            tableApi.toggleAllSelection();
            emit("log", `已勾选 ${tableApi.selectedKeys.value.length} 行`);
          }),
          vBtn("读取单选行", () => {
            const radio = tableApi.getRadioRow();
            emit("log", radio ? `当前单选：${radio.fullName} (${radio.employeeNo})` : "尚未单选");
          }),
          vBtn("展开全部详情", () => tableApi.expandAllRows()),
          vBtn("收起全部详情", () => tableApi.collapseAllRows()),
        ]),
        h("div", { class: "vue-table-host" }, [
          h(
            Table,
            { theme: props.theme },
            {
              status: ({ value }: { value: unknown }) =>
                vStatusPill((value as MemberStatus) ?? "ACTIVE"),
              "expand-content": ({ row }: { row: PersonProfileRow }) =>
                h(
                  "div",
                  {
                    style:
                      "display:flex;align-items:center;justify-content:space-between;gap:12px;padding:10px 14px;",
                  },
                  [
                    h("div", [
                      h(
                        "div",
                        { style: "font-weight:600;margin-bottom:4px;" },
                        `${row.fullName} (${row.employeeNo}) — ${row.department} · ${row.jobTitle}`,
                      ),
                      h("div", { style: "font-size:12px;opacity:0.8;" }, row.bio),
                    ]),
                    vBtn("设为单选主角", () => {
                      tableApi.setRadioRowKey(row.id);
                      emit("log", `已单选高亮：${row.fullName}`);
                    }),
                  ],
                ),
            },
          ),
        ]),
      ]);
  },
});

// ---------------------------------------------------------------------------
// 7. vue-tree-drag: Tree hierarchy + Drag handle reorder
// ---------------------------------------------------------------------------
const VueTreeDragScene = defineComponent({
  name: "VueTreeDragScene",
  props: { theme: { type: String as PropType<GridTheme>, default: "light" } },
  emits: ["log", "metrics"],
  setup(props, { emit }) {
    const t0 = performance.now();
    const treeRows = buildOrgTreeRows();
    const cols: VueColumnDef<OrgTreeRow>[] = [
      { id: "drag", type: "drag", title: "排序", width: 56, align: "center" },
      { id: "cb", type: "checkbox", title: "", width: 46, align: "center" },
      { id: "name", title: "组织架构节点", field: "name", width: 250 },
      { id: "owner", title: "负责人", field: "owner", width: 120 },
      {
        id: "amount",
        title: "年度预算",
        field: "amount",
        width: 130,
        align: "right",
        formatter: ({ value }) => salaryFormatter.format(Number(value ?? 0)),
      },
      {
        id: "settledAmount",
        title: "已使用金额",
        field: "settledAmount",
        width: 130,
        align: "right",
        formatter: ({ value }) => salaryFormatter.format(Number(value ?? 0)),
      },
      { id: "remark", title: "职责备注", field: "remark", width: 180 },
    ];

    const [Table, tableApi] = useTable<OrgTreeRow>({
      rowKey: "id",
      data: treeRows,
      columns: cols,
      border: "full",
      tree: { childrenField: "children", treeColId: "name", indentSize: 22, defaultExpandAll: true },
      rowDrag: true,
    });

    useMountedMetrics(
      emit,
      () => treeRows.length,
      () => cols.length,
      t0,
    );

    return () =>
      h("div", { class: "vue-scene-stack" }, [
        h("div", { class: "gal-toolbar" }, [
          vBtn(
            "展开全部组织",
            () => {
              tableApi.expandAllTreeNodes();
              emit("log", "树节点已全部展开");
            },
            { primary: true },
          ),
          vBtn("收起全部组织", () => {
            tableApi.collapseAllTreeNodes();
            emit("log", "树节点已全部收起");
          }),
          vBtn("只看负责人「张」", () => {
            tableApi.setFilter("owner", { type: "text", text: "张" });
            emit("log", "按负责人筛选完成");
          }),
          vBtn("清除筛选", () => tableApi.clearFilters()),
        ]),
        h("div", { class: "vue-table-host" }, [h(Table, { theme: props.theme })]),
      ]);
  },
});

// ---------------------------------------------------------------------------
// 8. vue-grouping-span: Multi-level grouping vs 3-region span
// ---------------------------------------------------------------------------
const VueGroupingSpanScene = defineComponent({
  name: "VueGroupingSpanScene",
  props: { theme: { type: String as PropType<GridTheme>, default: "light" } },
  emits: ["log", "metrics"],
  setup(props, { emit }) {
    const t0 = performance.now();
    const groupingEnabled = ref(true);
    const rows = buildPersonRows(60);
    const cols: VueColumnDef<PersonProfileRow>[] = [
      { id: "seq", type: "seq", title: "#", width: 50, align: "center" },
      { id: "department", title: "部门", field: "department", width: 150 },
      { id: "city", title: "城市", field: "city", width: 110 },
      { id: "employeeNo", title: "工号", field: "employeeNo", width: 110 },
      { id: "fullName", title: "姓名", field: "fullName", width: 112 },
      {
        id: "monthlySalary",
        title: "月薪",
        field: "monthlySalary",
        width: 120,
        align: "right",
        formatter: ({ value }) => salaryFormatter.format(Number(value ?? 0)),
      },
      { id: "memberStatus", title: "状态", field: "memberStatus", width: 105, slots: { default: "status" } },
    ];

    const [Table, tableApi] = useTable<PersonProfileRow>({
      rowKey: "id",
      data: rows,
      columns: cols,
      border: "full",
      grouping: {
        fields: ["department", "city"],
        defaultExpandAll: true,
        aggregators: { monthlySalary: "avg" },
      },
      spanMethod: ({ rowIndex, colId }) => {
        if (groupingEnabled.value) return;
        if (colId === "department" && rowIndex % 3 === 0) {
          return { rowspan: 3, colspan: 1 };
        }
        return;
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
            groupingEnabled.value ? "切换到单元格合并 (Span)" : "切换到多级分组聚合",
            () => {
              groupingEnabled.value = !groupingEnabled.value;
              tableApi.setGrouping(
                groupingEnabled.value
                  ? {
                      fields: ["department", "city"],
                      defaultExpandAll: true,
                      aggregators: { monthlySalary: "avg" },
                    }
                  : null,
              );
              emit("log", groupingEnabled.value ? "开启二级分组聚合" : "开启同部门 3 行合并 (spanMethod)");
            },
            { primary: true },
          ),
          vBtn("展开全部分组", () => tableApi.getGrid()?.expandAllGroups()),
          vBtn("收起全部分组", () => tableApi.getGrid()?.collapseAllGroups()),
        ]),
        h("div", { class: "vue-table-host" }, [
          h(
            Table,
            { theme: props.theme },
            {
              status: ({ value }: { value: unknown }) =>
                vStatusPill((value as MemberStatus) ?? "ACTIVE"),
            },
          ),
        ]),
      ]);
  },
});

// ---------------------------------------------------------------------------
// 9. vue-pinned-attached: Pinned top/bottom rows + #row-after attached rows
// ---------------------------------------------------------------------------
const VuePinnedAttachedScene = defineComponent({
  name: "VuePinnedAttachedScene",
  props: { theme: { type: String as PropType<GridTheme>, default: "light" } },
  emits: ["log", "metrics"],
  setup(props, { emit }) {
    const t0 = performance.now();
    const showAttached = ref(true);
    const showPinned = ref(true);
    const rows = buildPersonRows(50);
    const topPinned: PersonProfileRow[] = [
      { ...rows[0]!, id: -101, employeeNo: "TOP-01", fullName: "【置顶】部门负责人" },
    ];
    const bottomPinned: PersonProfileRow[] = [
      { ...rows[1]!, id: -102, employeeNo: "SUM-01", fullName: "【汇总】平均月薪基线", monthlySalary: 24800 },
    ];

    const [Table, tableApi] = useTable<PersonProfileRow>({
      rowKey: "id",
      data: rows,
      columns: [
        { id: "employeeNo", title: "工号", field: "employeeNo", width: 112, fixed: "left" },
        { id: "fullName", title: "姓名", field: "fullName", width: 150, fixed: "left" },
        { id: "department", title: "部门", field: "department", width: 150 },
        { id: "jobTitle", title: "岗位角色", field: "jobTitle", width: 160 },
        {
          id: "monthlySalary",
          title: "月薪",
          field: "monthlySalary",
          width: 130,
          align: "right",
          formatter: ({ value }) => salaryFormatter.format(Number(value ?? 0)),
        },
        { id: "city", title: "城市", field: "city", width: 110, fixed: "right" },
      ],
      border: "full",
      pinnedTopRows: topPinned,
      pinnedBottomRows: bottomPinned,
      getRowAfter: (_row, index) => (showAttached.value && index % 6 === 0 ? { height: 34 } : null),
    });

    useMountedMetrics(
      emit,
      () => rows.length,
      () => 6,
      t0,
    );

    return () =>
      h("div", { class: "vue-scene-stack" }, [
        h("div", { class: "gal-toolbar" }, [
          vBtn(
            `置顶 / 置底行 (${showPinned.value ? "显示" : "隐藏"})`,
            () => {
              showPinned.value = !showPinned.value;
              tableApi.setPinnedTopRows(showPinned.value ? topPinned : []);
              tableApi.setPinnedBottomRows(showPinned.value ? bottomPinned : []);
            },
            { primary: true },
          ),
          vBtn(`依附插入行 #row-after (${showAttached.value ? "开" : "关"})`, () => {
            showAttached.value = !showAttached.value;
            tableApi.refreshRows();
          }),
        ]),
        h("div", { class: "vue-table-host" }, [
          h(
            Table,
            { theme: props.theme },
            {
              "row-after": ({ row, rowIndex }: { row: PersonProfileRow; rowIndex: number }): VNodeChild => {
                if (!showAttached.value || rowIndex < 0 || rowIndex % 6 !== 0) return null;
                return h(
                  "div",
                  {
                    style:
                      "flex:1;height:100%;display:flex;align-items:center;padding:0 12px;font-size:12px;color:#0369a1;background:rgba(14,165,233,0.08);",
                  },
                  `[依附里程碑行] ${row.fullName} · ${row.department} 季度关键指标跟进中`,
                );
              },
            },
          ),
        ]),
      ]);
  },
});

// ---------------------------------------------------------------------------
// 10. vue-sort-filter-search: Sort + Filter icon + Ctrl+F Search + Export
// ---------------------------------------------------------------------------
const VueSortFilterSearchScene = defineComponent({
  name: "VueSortFilterSearchScene",
  props: { theme: { type: String as PropType<GridTheme>, default: "light" } },
  emits: ["log", "metrics"],
  setup(props, { emit }) {
    const t0 = performance.now();
    const crosshair = ref(true);
    const rows = buildPersonRows(200);
    const cols: VueColumnDef<PersonProfileRow>[] = [
      { id: "seq", type: "seq", title: "#", width: 52, align: "center" },
      { id: "employeeNo", title: "工号", field: "employeeNo", width: 112, sortable: true },
      { id: "fullName", title: "姓名", field: "fullName", width: 120, sortable: true, filter: true },
      { id: "department", title: "部门 (点击漏斗筛选)", field: "department", width: 170, filter: true },
      { id: "city", title: "城市", field: "city", width: 110, filter: true },
      {
        id: "monthlySalary",
        title: "月薪 (点击排序)",
        field: "monthlySalary",
        width: 135,
        align: "right",
        sortable: true,
        formatter: ({ value }) => salaryFormatter.format(Number(value ?? 0)),
      },
    ];

    const [Table, tableApi] = useTable<PersonProfileRow>({
      rowKey: "id",
      data: rows,
      columns: cols,
      border: "full",
      highlightCrosshair: true,
      search: { enabled: true },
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
          vBtn("打开查找替换 (Ctrl+F)", () => tableApi.openSearch("基础架构"), { primary: true }),
          vBtn("筛选「基础架构组」", () =>
            tableApi.setFilter("department", { type: "text", text: "基础架构组" }),
          ),
          vBtn("清除所有筛选", () => tableApi.clearFilters()),
          vBtn(`十字高亮 (${crosshair.value ? "开" : "关"})`, () => {
            crosshair.value = !crosshair.value;
            tableApi.setHighlightCrosshair(crosshair.value);
          }),
          vBtn("读取导出矩阵行数", () => {
            const exp = tableApi.getExportData();
            emit("log", `导出矩阵：${exp?.rows.length ?? 0} 行 × ${exp?.headers.length ?? 0} 列`);
          }),
        ]),
        h("div", { class: "vue-table-host" }, [h(Table, { theme: props.theme })]),
      ]);
  },
});

// ---------------------------------------------------------------------------
// 11. vue-range-undo-menu: Range selection + Copy + Flash + Undo/Redo + ContextMenu
// ---------------------------------------------------------------------------
const VueRangeUndoMenuScene = defineComponent({
  name: "VueRangeUndoMenuScene",
  props: { theme: { type: String as PropType<GridTheme>, default: "light" } },
  emits: ["log", "metrics"],
  setup(props, { emit }) {
    const t0 = performance.now();
    const scrollXTop = ref(false);
    const rows = buildPersonRows(80);
    const cols: VueColumnDef<PersonProfileRow>[] = [
      { id: "seq", type: "seq", title: "#", width: 52, align: "center" },
      { id: "employeeNo", title: "工号", field: "employeeNo", width: 112 },
      { id: "fullName", title: "姓名", field: "fullName", width: 120 },
      { id: "department", title: "部门", field: "department", width: 150 },
      { id: "jobTitle", title: "岗位角色", field: "jobTitle", width: 160 },
      { id: "city", title: "城市", field: "city", width: 120 },
      {
        id: "monthlySalary",
        title: "月薪",
        field: "monthlySalary",
        width: 125,
        align: "right",
        formatter: ({ value }) => salaryFormatter.format(Number(value ?? 0)),
      },
      { id: "joinDate", title: "入职日期", field: "joinDate", width: 130 },
    ];

    const [Table, tableApi] = useTable<PersonProfileRow>({
      rowKey: "id",
      data: rows,
      columns: cols,
      border: "full",
      rangeSelection: true,
      contextMenu: true,
      clipboard: { copyMode: "auto", includeHeaders: true },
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
            "框选前 4 行 × 3 列",
            () => {
              tableApi.getGrid()?.setSelectedRange({
                startRow: 0,
                endRow: 3,
                startColId: "employeeNo",
                endColId: "department",
              });
              emit("log", "已编程式框选 (0..3, col 1..3)");
            },
            { primary: true },
          ),
          vBtn("复制当前选区 TSV", async () => {
            const text = await tableApi.getGrid()?.copySelection({ includeHeaders: true });
            emit("log", `复制选区 ${text ? text.split("\n").length : 0} 行 TSV 到剪贴板`);
          }),
          vBtn("闪烁前 3 行月薪", () => {
            tableApi.getGrid()?.flashCells([
              { rowKey: rows[0]!.id, colId: "monthlySalary" },
              { rowKey: rows[1]!.id, colId: "monthlySalary" },
              { rowKey: rows[2]!.id, colId: "monthlySalary" },
            ]);
          }),
          vBtn(`横滚条 (${scrollXTop.value ? "顶部" : "底部"})`, () => {
            scrollXTop.value = !scrollXTop.value;
            tableApi.setScrollbarXPosition(scrollXTop.value ? "top" : "bottom");
          }),
        ]),
        h("div", { class: "vue-table-host" }, [h(Table, { theme: props.theme })]),
      ]);
  },
});

// ---------------------------------------------------------------------------
// 12. vue-theme-plugins: Theme Tokens + Density + Border + Builtin Plugins
// ---------------------------------------------------------------------------
const VueThemePluginsScene = defineComponent({
  name: "VueThemePluginsScene",
  props: { theme: { type: String as PropType<GridTheme>, default: "light" } },
  emits: ["log", "metrics"],
  setup(props, { emit }) {
    const t0 = performance.now();
    const density = ref<"compact" | "default" | "comfortable">("default");
    const customAccent = ref(false);
    const highPayOnly = ref(false);
    let removeFilterPlugin: (() => void) | null = null;
    const rows = buildPersonRows(60);
    const cols: VueColumnDef<PersonProfileRow>[] = [
      { id: "cb", type: "checkbox", title: "", width: 46, align: "center" },
      { id: "employeeNo", title: "工号", field: "employeeNo", width: 110 },
      { id: "fullName", title: "姓名", field: "fullName", width: 112 },
      { id: "department", title: "部门", field: "department", width: 145 },
      {
        id: "monthlySalary",
        title: "月薪",
        field: "monthlySalary",
        width: 130,
        align: "right",
        formatter: ({ value }) => salaryFormatter.format(Number(value ?? 0)),
      },
      { id: "memberStatus", title: "状态", field: "memberStatus", width: 110, slots: { default: "status" } },
    ];

    const [Table, tableApi] = useTable<PersonProfileRow>({
      rowKey: "id",
      data: rows,
      columns: cols,
      border: "full",
      stripe: true,
    });

    onMounted(() => {
      const grid = tableApi.getGrid();
      if (grid) {
        grid.use(
          createColumnSettingsPlugin<PersonProfileRow>({
            title: "Vue 插件列配置栏",
            allowExport: true,
          }),
        );
        grid.use(
          createBannerLayerPlugin<PersonProfileRow>("vue-banner", "header-after", (el) => {
            el.style.cssText =
              "padding:6px 12px;font-size:12px;background:rgba(33,150,243,0.08);color:var(--ut-primary-color,#2196f3);";
            el.textContent = "Plugin Layer (header-after): 已挂载列设置 / 底部状态栏插件";
          }),
        );
        grid.use(createStatusBarPlugin<PersonProfileRow>({ height: 32 }));
      }
      emit("metrics", {
        rows: rows.length,
        cols: cols.length,
        initMs: Math.round((performance.now() - t0) * 10) / 10,
      });
    });

    const toggleDensity = (next: "compact" | "default" | "comfortable") => {
      density.value = next;
      tableApi.setDensity(next);
      emit("log", `密度切换为 ${next}`);
    };

    return () =>
      h("div", { class: "vue-scene-stack" }, [
        h("div", { class: "gal-toolbar" }, [
          vBtn("紧凑", () => toggleDensity("compact"), { active: density.value === "compact" }),
          vBtn("标准", () => toggleDensity("default"), { active: density.value === "default" }),
          vBtn("宽松", () => toggleDensity("comfortable"), { active: density.value === "comfortable" }),
          vBtn(
            customAccent.value ? "恢复默认 Token" : "注入翡翠绿 Token",
            () => {
              customAccent.value = !customAccent.value;
              tableApi.setThemeTokens(
                customAccent.value
                  ? {
                      primaryColor: "#059669",
                      rowSelectedBg: "rgba(5, 150, 105, 0.08)",
                      headerBg: "#ecfdf5",
                    }
                  : null,
              );
              emit("log", customAccent.value ? "已注入翡翠绿 CSS Token" : "已重置默认 Token");
            },
            { primary: true },
          ),
          vBtn(
            highPayOnly.value ? "关闭高薪插件过滤" : "只看月薪 ≥ 25k (RowFilterPlugin)",
            () => {
              highPayOnly.value = !highPayOnly.value;
              if (highPayOnly.value) {
                const plugin = createRowFilterPlugin<PersonProfileRow>(
                  "high-pay-filter",
                  (r) => r.monthlySalary >= 25000,
                );
                const grid = tableApi.getGrid();
                if (grid) {
                  grid.use(plugin);
                  removeFilterPlugin = () => {
                    grid.use(createRowFilterPlugin<PersonProfileRow>("high-pay-filter", () => true));
                  };
                }
              } else {
                removeFilterPlugin?.();
                removeFilterPlugin = null;
              }
              emit("log", highPayOnly.value ? "RowFilterPlugin 已过滤月薪 ≥ 25,000" : "RowFilterPlugin 已重置");
            },
          ),
        ]),
        h("div", { class: "vue-table-host" }, [
          h(
            Table,
            { theme: props.theme },
            {
              status: ({ value }: { value: unknown }) =>
                vStatusPill((value as MemberStatus) ?? "ACTIVE"),
            },
          ),
        ]),
      ]);
  },
});

// ---------------------------------------------------------------------------
// 13. vue-sticky-noheader: height: "auto" + stickyHeader + showHeader toggle
// ---------------------------------------------------------------------------
const VueStickyNoHeaderScene = defineComponent({
  name: "VueStickyNoHeaderScene",
  props: { theme: { type: String as PropType<GridTheme>, default: "light" } },
  emits: ["log", "metrics"],
  setup(props, { emit }) {
    const t0 = performance.now();
    const showHeader = ref(true);
    const autoHeight = ref(true);
    const stickyHostRef = ref<HTMLElement | null>(null);
    const rowList = ref<PersonProfileRow[]>(buildPersonRows(40));

    const cols: VueColumnDef<PersonProfileRow>[] = [
      { id: "seq", type: "seq", title: "#", width: 54, fixed: "left", align: "center" },
      { id: "employeeNo", title: "工号", field: "employeeNo", width: 112, fixed: "left" },
      { id: "fullName", title: "姓名", field: "fullName", width: 120 },
      { id: "department", title: "所属部门", field: "department", width: 170 },
      { id: "jobTitle", title: "岗位角色", field: "jobTitle", width: 175 },
      { id: "city", title: "常驻城市", field: "city", width: 120 },
      { id: "workMode", title: "办公模式", field: "workMode", width: 130 },
      { id: "email", title: "工作邮箱", field: "email", width: 220 },
      {
        id: "monthlySalary",
        title: "月薪",
        field: "monthlySalary",
        width: 128,
        fixed: "right",
        align: "right",
        formatter: ({ value }) => salaryFormatter.format(Number(value ?? 0)),
      },
    ];

    const [Table, tableApi] = useTable<PersonProfileRow>({
      rowKey: "id",
      data: rowList.value,
      columns: cols,
      height: "auto",
      showHeader: true,
      stickyHeader: {
        scrollContainer: () => stickyHostRef.value,
        rememberScrollKey: "vue-sticky-noheader",
      },
      rowHeight: 42,
      border: "full",
      stripe: true,
    });

    const toggleHeader = () => {
      showHeader.value = !showHeader.value;
      tableApi.setShowHeader(showHeader.value);
      emit("log", `showHeader 已切换为：${showHeader.value ? "显示表头" : "隐藏表头"}`);
    };

    const toggleHeightMode = () => {
      autoHeight.value = !autoHeight.value;
      tableApi.setHeight(autoHeight.value ? "auto" : 360);
      emit("log", `height 已切换为：${autoHeight.value ? '"auto"（随内容撑大）' : "360px（定高）"}`);
    };

    const appendRows = () => {
      const startId = 8000 + rowList.value.length;
      const extra = buildPersonRows(20).map((r, i) => ({
        ...r,
        id: startId + i,
        employeeNo: `EMP${startId + i}`,
      }));
      rowList.value = [...rowList.value, ...extra];
      tableApi.insert(extra);
      emit("metrics", { rows: rowList.value.length, cols: cols.length, initMs: 0 });
      emit("log", `追加 20 行（共 ${rowList.value.length} 行），自适应高度已撑开`);
    };

    const runOuterStickyBench = async () => {
      const host = stickyHostRef.value;
      if (!host) return;
      host.scrollTop = 0;
      await nextFrame();
      const times: number[] = [];
      const maxScroll = Math.max(200, host.scrollHeight - host.clientHeight);
      for (let i = 1; i <= 30; i++) {
        const f0 = performance.now();
        host.scrollTop = Math.round((maxScroll * i) / 30);
        await nextFrame();
        times.push(performance.now() - f0);
      }
      host.scrollTop = 0;
      const avg = times.reduce((a, b) => a + b, 0) / Math.max(1, times.length);
      const fps = Math.min(120, Math.round(1000 / Math.max(1, avg)));
      emit(
        "log",
        `自适应高度 + 吸顶 30 帧外层滚动压测：均帧 ${Math.round(avg * 100) / 100}ms (~${fps}fps) · 行数 ${rowList.value.length}`,
      );
    };

    useMountedMetrics(
      emit,
      () => rowList.value.length,
      () => cols.length,
      t0,
    );

    return () =>
      h("div", { class: "vue-scene-stack" }, [
        h("div", { class: "gal-toolbar" }, [
          vBtn(
            showHeader.value ? "隐藏表头 (showHeader: false)" : "显示表头 (showHeader: true)",
            toggleHeader,
            { id: "btn-vue-toggle-header", primary: true },
          ),
          vBtn(
            autoHeight.value ? "当前：自适应撑大 (height: auto)" : "当前：固定高 360px",
            toggleHeightMode,
            { id: "btn-vue-toggle-autoheight", active: autoHeight.value },
          ),
          vBtn("+ 追加 20 行", appendRows, { id: "btn-vue-sticky-append" }),
          vBtn("滚动到中部验证吸顶", () => {
            stickyHostRef.value?.scrollTo({ top: 360, behavior: "smooth" });
          }, { id: "btn-vue-sticky-mid" }),
          vBtn("外层吸顶 30 帧压测", runOuterStickyBench, { id: "btn-vue-sticky-bench" }),
          vBtn("回到顶部", () => {
            stickyHostRef.value?.scrollTo({ top: 0, behavior: "smooth" });
          }),
        ]),
        h("div", { class: "gal-sticky-host", id: "vue-sticky-host", ref: stickyHostRef }, [
          h(
            "div",
            { class: "gal-sticky-banner" },
            "外层可滚动宿主（height: 'auto' + stickyHeader）：表格高度不固定，随行内容自动撑开；向下滚动此容器，表头吸顶、宽表横滚条贴底。",
          ),
          h(Table, { theme: props.theme }),
        ]),
      ]);
  },
});

export const VUE_SHOWCASE_DEMOS: ReadonlyArray<VueShowcaseDemoMeta> = [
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
      "静态态零 <input> DOM：单元格默认以文本/状态徽章渲染，仅在单击、双击或点击操作列「编辑」时通过 Vue 作用域插槽动态挂载表单控件，支持 Enter/失焦提交、Esc 撤销、Tab 顺次跳转与整行校验保存。",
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
    title: "常驻编辑输入框 · 全表校验与 CRUD 差量集",
    description:
      "适合高频录入台账场景：通过 Vue 作用域插槽常驻表单控件，结合 rowSchema、validate({ scrollToError: true })、insert/remove 与 getRecordset() 获取新增/修改/删除差量记录集。",
    tips: [
      "点击「制造错误」再点「全表校验 (滚动至错误)」，可定位到出错单元格并高亮红色错误提示",
      "随时点击「查看差量集」读取 insertRecords / updateRecords / removeRecords",
    ],
    code: `const [Table, tableApi] = useTable({
  rowKey: "id",
  data: rows,
  columns: [
    { id: "fullName", title: "姓名", field: "fullName" },
    { id: "monthlySalary", title: "月薪", field: "monthlySalary" },
  ],
  rowSchema: (row) => ({
    ...(row.fullName ? {} : { fullName: "必填" }),
    ...(row.monthlySalary >= 6000 ? {} : { monthlySalary: "≥6000" }),
  }),
});
const errs = await tableApi.validate(undefined, { scrollToError: true });`,
    component: VueInlineValidationScene,
  },
  {
    id: "vue-slots-tooltip",
    category: "vue-slots",
    badge: "插槽 + Tooltip",
    title: "自定义表头插槽 · #tooltip 可交互气泡 · #empty",
    description:
      "展示 Vue 完整插槽体系：colId_header 自定义表头徽章、ops 作用域操作列、showOverflow 配合可进入式 #tooltip Vue 插槽（支持气泡内点击按钮复制）。",
    tips: [
      "鼠标悬停在省略截断的「项目履历」单元格上，移入气泡可点击内部按钮复制整段文本",
      "可点击「演示 #empty 插槽」测试无数据时通过 Vue 模板恢复数据",
    ],
    code: `<Table :showOverflow="true" :tooltip="{ enterable: true }">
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
      "实测 UTable 放入 z-index: 30000 弹窗或原生 Top-Layer <dialog> 时，列中嵌入 Teleport 到 body 的 .el-select-dropdown 下拉菜单点击不会触发表格失焦收起。",
    tips: [
      "点击「打开高层级弹窗表格」，再点击表格内「部门」列触发 #demo-el-popper 下拉修改部门",
      "也可打开原生 HTML5 <dialog showModal()> 验证 Top-Layer 层级下弹层挂载表现",
    ],
    code: `const [ModalTable] = useTable({
  rowKey: "id",
  data: modalRows,
  columns,
  popupZIndex: 30010,
});
// body 下 Teleport 出的 .el-popper / .ant-select-dropdown 点击受保护`,
    component: VueModalUiLibScene,
  },
  {
    id: "vue-utility-cols",
    category: "vue-slots",
    badge: "四大功能列",
    title: "Checkbox / Radio / Seq 序号 / Expand #expand-content",
    description:
      "集成四大内置功能列：多选 Shift 连选、单选联动、seqStartIndex 序号列，以及配合 #expand-content Vue 插槽的展开详情区。",
    tips: [
      "勾选支持 Shift+点击连续勾选，单选行可从顶部按钮或展开区「设为单选主角」联动",
      "点击「切换序号起始值」可实时切换 seqStartIndex 为 1 或 101",
    ],
    code: `const [Table, tableApi] = useTable({
  rowKey: "id",
  columns: [
    { id: "cb", type: "checkbox", title: "" },
    { id: "rd", type: "radio", title: "主选" },
    { id: "seq", type: "seq", title: "序号", seqStartIndex: 1 },
    { id: "exp", type: "expand", title: "档案" },
  ],
});`,
    component: VueUtilityColsScene,
  },
  {
    id: "vue-tree-drag",
    category: "vue-data",
    badge: "树形 + 拖拽",
    title: "组织架构树 (tree) · 手柄拖拽排序与树筛选",
    description:
      "在 Vue 中启用树形缩进展开与 type: 'drag' 行排序手柄，支持 API 一键展开/收起树节点与树形条件过滤。",
    tips: [
      "按住左侧「排序」拖拽手柄可调整同级树节点或数据行顺序",
      "通过 tableApi.expandAllTreeNodes() / collapseAllTreeNodes() 控制全树折叠态",
    ],
    code: `const [Table, tableApi] = useTable({
  rowKey: "id",
  data: treeRows,
  tree: { childrenField: "children", treeColId: "name", indentSize: 22, defaultExpandAll: true },
  rowDrag: true,
});`,
    component: VueTreeDragScene,
  },
  {
    id: "vue-grouping-span",
    category: "vue-data",
    badge: "分组 + 合并",
    title: "多级分组聚合 (grouping) 与三区单元格合并 (spanMethod)",
    description:
      "支持一键在「按部门+城市二级分组聚合（带平均月薪摘要）」与「spanMethod 三区同部门 3 行合并」之间动态切换。",
    tips: [
      "分组模式下可点击组头箭头或顶部按钮批量展开/收起全部分组",
      "切换到单元格合并后，每 3 行同部门单元格自动纵向合并显示",
    ],
    code: `const [Table, tableApi] = useTable({
  rowKey: "id",
  grouping: { fields: ["department", "city"], defaultExpandAll: true, aggregators: { monthlySalary: "avg" } },
  spanMethod: ({ rowIndex, colId }) =>
    !groupingEnabled && colId === "department" && rowIndex % 3 === 0
      ? { rowspan: 3, colspan: 1 }
      : null,
});`,
    component: VueGroupingSpanScene,
  },
  {
    id: "vue-pinned-attached",
    category: "vue-data",
    badge: "置顶 + 附行",
    title: "置顶行 (pinnedTop) · 置底汇总行 · #row-after 依附行",
    description:
      "同时演示左/右固定列、顶部/底部固定数据行（api.setPinnedTopRows / setPinnedBottomRows）以及每 6 行按条件插入的 #row-after 依附里程碑插槽。",
    tips: [
      "上下滚动数据时，置顶行与置底汇总行始终锁定在视口上下边缘",
      "可随时通过工具栏开关置顶/置底行与 #row-after 依附行",
    ],
    code: `<Table :getRowAfter="(_row, i) => (i % 6 === 0 ? { height: 34 } : null)">
  <template #row-after="{ row }">
    <div class="milestone-row">{{ row.fullName }} 季度跟进中</div>
  </template>
</Table>`,
    component: VuePinnedAttachedScene,
  },
  {
    id: "vue-sort-filter-search",
    category: "vue-theme",
    badge: "查找 + 筛选",
    title: "多列排序 · 表头漏斗筛选 · Ctrl+F 查找替换 · 导出矩阵",
    description:
      "点击列头排序箭头支持排序、点击漏斗图标过滤部门/城市，支持 Ctrl+F（或按钮）拉起表内查找替换面板以及导出可见矩阵数据。",
    tips: [
      "按住 Shift 点击多个可排序列头可触发多列组合排序",
      "点击「打开查找替换 (Ctrl+F)」可直接在表内定位高亮并批量替换文本",
    ],
    code: `tableApi.openSearch("基础架构");
tableApi.setFilter("department", { type: "text", text: "基础架构组" });
const matrix = tableApi.getExportData();`,
    component: VueSortFilterSearchScene,
  },
  {
    id: "vue-range-undo-menu",
    category: "vue-theme",
    badge: "框选 + 右键",
    title: "Excel 单元格框选 · TSV 剪贴板 · 单元格闪烁 · 顶部滚动条",
    description:
      "鼠标拖拽框选或编程式 setSelectedRange()，一键复制含表头的 TSV 数据，支持 flashCells 变更高亮闪烁、右键上下文菜单以及横滚条顶部停靠。",
    tips: [
      "点击「框选前 4 行 × 3 列」后，再点「复制当前选区 TSV」可直接粘贴到 Excel",
      "支持右键单元格触发内建上下文菜单，横滚条可一键切换置顶显示",
    ],
    code: `const grid = tableApi.getGrid();
grid?.setSelectedRange({ startRow: 0, endRow: 3, startCol: 1, endCol: 3 });
await grid?.copySelection({ includeHeaders: true });
grid?.flashCells([{ rowKey: rows[0].id, colId: "monthlySalary" }]);`,
    component: VueRangeUndoMenuScene,
  },
  {
    id: "vue-theme-plugins",
    category: "vue-theme",
    badge: "主题 + 插件",
    title: "CSS Token 主题定制 · 密度切换 · 内置插件组合挂载",
    description:
      "演示 setDensity (compact/default/comfortable)、setThemeTokens 运行时注入主题色，并在 Vue 挂载后通过 api.getGrid().use(...) 挂载列配置、横幅图层与底部状态栏插件。",
    tips: [
      "点击「注入翡翠绿 Token」可实时热替换表格主题强调色与表头底色",
      "表头下方与表格底部已挂载 ColumnSettingsPlugin 与 StatusBarPlugin",
    ],
    code: `onMounted(() => {
  const grid = tableApi.getGrid();
  grid?.use(createColumnSettingsPlugin({ title: "列配置", allowExport: true }));
  grid?.use(createStatusBarPlugin({ height: 32 }));
});
tableApi.setDensity("compact");
tableApi.setThemeTokens({ primaryColor: "#059669" });`,
    component: VueThemePluginsScene,
  },
  {
    id: "vue-sticky-noheader",
    category: "vue-theme",
    badge: "粘性头 + 无表头",
    title: "自适应高度粘性表头 (stickyHeader) · 隐藏表头 (showHeader)",
    description:
      "不设固定容器高度（height: 'auto'），表格随行数自动撑大并由外层滚动容器驱动表头吸顶与横滚条吸底；同时支持 showHeader: false 与 tableApi.setShowHeader() 动态隐藏/显示表头。",
    tips: [
      "height: 'auto' 下无内部竖滚条，追加行自动撑开表格总高，外层滚动表头丝滑吸顶",
      "点击「隐藏表头」验证无表头紧凑展示，点击「外层吸顶 30 帧压测」查看真实帧率",
    ],
    code: `<script setup lang="ts">
const [Table, tableApi] = useTable({
  rowKey: "id",
  data: rows,
  columns,
  height: "auto",
  showHeader: true,
  stickyHeader: { scrollContainer: () => stickyHostRef.value },
});
</script>`,
    component: VueStickyNoHeaderScene,
  },
];

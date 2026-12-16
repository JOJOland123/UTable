import { createApp, defineComponent, h, onMounted, ref, Teleport } from "vue";
import "../src/dom/styles/index.css";
import {
  EN_US_LOCALE,
  ZH_CN_LOCALE,
  isNumber,
  type GridDensity,
  type GridTheme,
  type GridThemeTokens,
  type OverflowMode,
  type SpanMethodParams,
} from "../src/core";
import { createBannerLayerPlugin, createColumnSettingsPlugin } from "../src/plugins";
import { UseTable, type VueColumnDef } from "../src/vue";

interface VueEmployeeRow {
  id: number;
  empNo: string;
  name: string;
  department: string;
  status: "在职" | "试用期" | "晋升中";
  monthlySalary: number;
  note: string;
  [extraKey: string]: string | number;
}

interface VueOrgNode {
  id: string;
  code: string;
  orgName: string;
  leader: string;
  headcount: number;
  status: "正常" | "扩张中" | "调整中";
  children?: VueOrgNode[];
}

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

type VueScene = "main" | "tree" | "groupSpan";

const DEPARTMENTS = [
  "基础架构 · 核心研发平台组",
  "交互设计 · 体验工程中心",
  "数据可视化 · 渲染引擎组",
  "工程效能 · 持续交付部",
  "核心研发 · 高并发底座组",
];
const NAMES = ["张伟", "李娜", "王浩然", "陈思雨", "刘一凡", "赵明轩", "孙佳琪", "周雨桐"];
const STATUSES: Array<VueEmployeeRow["status"]> = ["在职", "试用期", "晋升中"];

const VUE_TOKEN_PRESETS: Record<string, GridThemeTokens | null> = {
  default: null,
  emerald: { primaryColor: "#0d9488", primaryHover: "#0f766e", radius: 10 },
  violet: { primaryColor: "#7c3aed", primaryHover: "#6d28d9", radius: 8 },
  amber: { primaryColor: "#d97706", primaryHover: "#b45309", radius: 6 },
};

function buildVueRows(rowCount: number): VueEmployeeRow[] {
  const rows: VueEmployeeRow[] = new Array(rowCount);
  for (let i = 0; i < rowCount; i++) {
    rows[i] = {
      id: i + 1,
      empNo: `EMP${100001 + i}`,
      name: NAMES[i % NAMES.length]!,
      department: DEPARTMENTS[i % DEPARTMENTS.length]!,
      status: STATUSES[i % STATUSES.length]!,
      monthlySalary: 14000 + ((i * 373) % 24000),
      note: `负责 UTable 核心链路优化与高并发渲染压测（第 ${i + 1} 档绩效说明，支持点击窄列展开与行内编辑自动消红）`,
    };
  }
  return rows;
}

function buildVueTreeRows(): VueOrgNode[] {
  return [
    {
      id: "org-1",
      code: "TECH-00",
      orgName: "技术研发中心",
      leader: "张伟",
      headcount: 145,
      status: "扩张中",
      children: [
        {
          id: "org-1-1",
          code: "TECH-01",
          orgName: "基础架构与渲染引擎组",
          leader: "刘一凡",
          headcount: 58,
          status: "正常",
          children: [
            { id: "org-1-1-1", code: "TECH-01A", orgName: "虚拟滚动内核小组", leader: "王浩然", headcount: 24, status: "扩张中" },
            { id: "org-1-1-2", code: "TECH-01B", orgName: "Vue 生态适配小组", leader: "陈思雨", headcount: 34, status: "正常" },
          ],
        },
        {
          id: "org-1-2",
          code: "TECH-02",
          orgName: "体验工程与交互设计部",
          leader: "李娜",
          headcount: 42,
          status: "正常",
        },
        {
          id: "org-1-3",
          code: "TECH-03",
          orgName: "工程效能与质量保障部",
          leader: "赵明轩",
          headcount: 45,
          status: "调整中",
        },
      ],
    },
    {
      id: "org-2",
      code: "DATA-00",
      orgName: "数据智能平台部",
      leader: "孙佳琪",
      headcount: 86,
      status: "正常",
      children: [
        { id: "org-2-1", code: "DATA-01", orgName: "可视化图表工作台", leader: "周雨桐", headcount: 40, status: "正常" },
        { id: "org-2-2", code: "DATA-02", orgName: "实时计算网关组", leader: "张伟", headcount: 46, status: "扩张中" },
      ],
    },
  ];
}

function buildVueColumns(
  extraCols: number,
  overflowMode: OverflowMode = "tooltip",
): VueColumnDef<VueEmployeeRow>[] {
  const cols: VueColumnDef<VueEmployeeRow>[] = [
    { id: "select", type: "checkbox", title: "", width: 42, fixed: "left" },
    { id: "radio", type: "radio", title: "单选", width: 48, fixed: "left" },
    { id: "expand", type: "expand", title: "详情", width: 54, fixed: "left" },
    { id: "seq", type: "seq", title: "#", fixed: "left" },
    {
      id: "grp_core",
      title: "员工核心标识（多级表头）",
      fixed: "left",
      children: [
        {
          id: "empNo",
          field: "empNo",
          title: "工号",
          width: 112,
          sortable: true,
          filter: true,
        },
        {
          id: "name",
          field: "name",
          title: "姓名（Vue 输入插槽）",
          width: 140,
          filter: true,
          slots: {
            default: ({ row, setValue, errors }) =>
              h("input", {
                class: `vue-slot-input${errors.name ? " is-err" : ""}`,
                "data-field": "name",
                value: row.name,
                onInput: (e: Event) => {
                  const val = (e.target as HTMLInputElement).value;
                  setValue("name", val);
                },
              }),
          },
        },
      ],
    },
    {
      id: "department",
      field: "department",
      title: "所属部门（自定义 Tooltip 插槽）",
      width: 118,
      showOverflow: overflowMode,
      sortable: true,
      filter: {
        type: "select",
        options: DEPARTMENTS.map((d) => ({ label: d, value: d })),
      },
      slots: {
        tooltip: ({ row, value }) =>
          h(
            "div",
            { class: "vue-custom-tooltip-card", style: "display:flex;flex-direction:column;gap:4px;" },
            [
              h("div", { style: "font-weight:600;font-size:12.5px;" }, String(value ?? "")),
              h(
                "div",
                { style: "font-size:11.5px;opacity:.85;" },
                row ? `成员：${row.name}（${row.empNo}）· 状态：${row.status}` : "",
              ),
              h("div", { style: "display:flex;justify-content:flex-end;margin-top:2px;" }, [
                h(
                  "button",
                  {
                    type: "button",
                    class: "vue-btn vue-tip-copy-btn",
                    style: "height:22px;padding:0 8px;font-size:11px;",
                    onClick: () => {
                      void navigator.clipboard?.writeText(String(value ?? ""));
                    },
                  },
                  "复制部门",
                ),
              ]),
            ],
          ),
      },
    },
    {
      id: "status",
      field: "status",
      title: "状态",
      width: 110,
      showOverflow: overflowMode,
      filter: {
        type: "select",
        options: STATUSES.map((s) => ({ label: s, value: s })),
      },
      slots: {
        default: ({ value, row }) =>
          h(
            "span",
            {
              class: "vue-badge",
              "data-ut-tooltip": row ? `${row.empNo} 当前处于「${String(value ?? "")}」阶段` : "",
            },
            String(value ?? ""),
          ),
      },
    },
    {
      id: "monthlySalary",
      field: "monthlySalary",
      title: "月薪",
      width: 145,
      sortable: true,
      filter: { type: "number" },
      summary: (rows) => {
        let sum = 0;
        for (let i = 0; i < rows.length; i++) sum += rows[i]!.monthlySalary;
        return `¥${sum.toLocaleString("en-US")}`;
      },
      slots: {
        header: () => h("span", { style: "color: var(--ut-primary-color);" }, "月薪 (Vue插槽)"),
      },
    },
    {
      id: "note",
      field: "note",
      title: "工作摘要（点击窄列展开）",
      width: 180,
      showOverflow: overflowMode,
      focusExpand: { minWidth: 340 },
    },
  ];

  for (let c = 0; c < extraCols; c++) {
    const idx = c + 1;
    cols.push({
      id: `ext_${c}`,
      title: `拓展列 ${idx}`,
      width: 120,
      formatter: ({ rowIndex }) => `指标-${idx}:${(rowIndex + c) % 99}`,
    });
  }

  cols.push({
    id: "ops",
    field: "id",
    title: "操作",
    width: 130,
    fixed: "right",
    slots: { default: "ops" },
  });

  return cols;
}

const BASE_COL_COUNT = 11;

const nextFrame = (): Promise<number> =>
  new Promise((resolve) => requestAnimationFrame(resolve));

const VueDemoApp = defineComponent({
  name: "VueDemoApp",
  setup() {
    const activeScene = ref<VueScene>("main");
    const theme = ref<GridTheme>("light");
    const density = ref<GridDensity>("default");
    const tokenPreset = ref("default");
    const overflowMode = ref<OverflowMode>("tooltip");
    const localeMode = ref<"zh" | "en">("zh");
    const isEmptyDemo = ref(false);
    const showAttached = ref(false);
    const pinnedEnabled = ref(false);
    const pluginsMounted = ref(false);
    const groupSpanMode = ref<"group" | "span">("group");
    const modalOpen = ref(false);
    const currentScale = ref("1000x20");
    const currentExtraCols = ref(9);
    const logText = ref("已通过 useTable / UseTable 挂载：支持多级表头、Tooltip、插件、树形与分组/合并场景");
    const perfText = ref("点击「运行 Vue 50k×500 性能压测」测量真实渲染与滚动帧率");
    const mountStart = performance.now();
    let mountElapsed = 0;
    let nextVueInsertId = 200000;

    const initialData = buildVueRows(1000);
    const [Table, tableApi] = UseTable<VueEmployeeRow>({
      rowKey: "id",
      rowHeight: 46,
      stripe: true,
      border: "full",
      showSummary: true,
      summaryLabel: "Vue 汇总",
      focusExpand: true,
      columnDraggable: true,
      rowResizable: true,
      contextMenu: true,
      flashChanges: true,
      statusBar: true,
      undoRedo: true,
      search: true,
      clipboard: true,
      rangeSelection: true,
      selection: { selectOnRowClick: false },
      columns: buildVueColumns(9, "tooltip"),
      api: async (params) => {
        const count = isNumber(params.rowCount) ? params.rowCount : 1000;
        return { list: buildVueRows(count) };
      },
      afterFetch: (res) => (res as { list: VueEmployeeRow[] }).list,
      immediate: false,
      data: initialData,
      rowSchema: (row) => {
        const errs: Record<string, string> = {};
        if (!String(row.name ?? "").trim()) errs.name = "姓名不能为空";
        return errs;
      },
      getRowAfter: (_row, index) =>
        showAttached.value && index % 10 === 0 ? { height: "auto" } : null,
    });

    const [TreeTable, treeApi] = UseTable<VueOrgNode>({
      rowKey: "id",
      rowHeight: 42,
      stripe: true,
      border: "full",
      showSummary: true,
      summaryLabel: "架构汇总",
      focusExpand: true,
      columnDraggable: true,
      rowDrag: { enabled: true, allowTreeDrop: true },
      tree: {
        childrenField: "children",
        treeColId: "orgName",
        indentSize: 22,
        defaultExpandAll: true,
        cascadeSelection: true,
      },
      columns: [
        { id: "drag", type: "drag", title: "", fixed: "left" },
        { id: "select", type: "checkbox", title: "", width: 42, fixed: "left" },
        { id: "seq", type: "seq", title: "#", fixed: "left" },
        { id: "code", field: "code", title: "组织编码", width: 120, fixed: "left" },
        { id: "orgName", field: "orgName", title: "组织架构树（支持跨级拖拽）", width: 280 },
        { id: "leader", field: "leader", title: "负责人", width: 110 },
        {
          id: "headcount",
          field: "headcount",
          title: "编制人数",
          width: 110,
          align: "right",
          summary: (rows) => `${rows.reduce((s, r) => s + r.headcount, 0)} 人`,
        },
        {
          id: "status",
          field: "status",
          title: "组织状态",
          width: 120,
          slots: {
            default: ({ value }) => h("span", { class: "vue-badge" }, String(value ?? "")),
          },
        },
      ],
      data: buildVueTreeRows(),
    });

    const groupSpanRows = buildVueRows(36);
    const [GroupSpanTable, groupSpanApi] = UseTable<VueEmployeeRow>({
      rowKey: "id",
      rowHeight: 44,
      stripe: true,
      border: "full",
      showSummary: true,
      summaryLabel: "汇总",
      focusExpand: true,
      grouping: {
        fields: ["department", "status"],
        defaultExpandAll: true,
        stickyGroupHeader: true,
        aggregators: { monthlySalary: "sum", empNo: "count" },
      },
      spanMethod: ({ rowIndex, colId }: SpanMethodParams<VueEmployeeRow>) => {
        if (groupSpanMode.value !== "span") return undefined;
        if (colId === "department") {
          if (rowIndex % 2 === 0) return { rowspan: 2, colspan: 1 };
          return { rowspan: 0, colspan: 0 };
        }
        if (colId === "seq" || colId === "ops") {
          if (rowIndex % 3 === 0) return { rowspan: 3, colspan: 1 };
          return { rowspan: 0, colspan: 0 };
        }
        return undefined;
      },
      columns: [
        { id: "seq", type: "seq", title: "#", fixed: "left" },
        { id: "empNo", field: "empNo", title: "工号", width: 120, fixed: "left" },
        { id: "name", field: "name", title: "姓名", width: 100 },
        { id: "department", field: "department", title: "所属部门（分组/合并目标列）", width: 220 },
        { id: "status", field: "status", title: "状态", width: 100 },
        {
          id: "monthlySalary",
          field: "monthlySalary",
          title: "月薪",
          width: 130,
          align: "right",
          summary: (rows) => `¥${rows.reduce((s, r) => s + r.monthlySalary, 0).toLocaleString("en-US")}`,
        },
        { id: "note", field: "note", title: "工作摘要", minWidth: 200, flex: 1 },
        {
          id: "ops",
          title: "操作区",
          width: 100,
          fixed: "right",
          slots: { default: "groupOps" },
        },
      ],
      data: groupSpanRows,
    });

    onMounted(() => {
      mountElapsed = Math.round((performance.now() - mountStart) * 10) / 10;
      logText.value = `Vue <UTable> 首次挂载完成 (${mountElapsed} ms) · 当前 1,000 × 20`;
    });

    const applyScale = async (rowCount: number, totalCols: number, label: string): Promise<void> => {
      const extraCols = Math.max(0, totalCols - BASE_COL_COUNT);
      const t0 = performance.now();
      currentScale.value = label;
      currentExtraCols.value = extraCols;
      tableApi.setTableColumns(buildVueColumns(extraCols, overflowMode.value));
      await tableApi.reload({ rowCount, extraCols });
      await nextFrame();
      const dt = Math.round((performance.now() - t0) * 10) / 10;
      logText.value = `已切换至 ${rowCount.toLocaleString()} 行 × ${totalCols} 列，Vue 渲染耗时 ${dt} ms`;
    };

    const runPerfBenchmark = async (): Promise<void> => {
      if (activeScene.value !== "main") activeScene.value = "main";
      perfText.value = "正在执行 50,000 × 500 Vue 压测...";
      const extraCols = 500 - BASE_COL_COUNT;
      currentExtraCols.value = extraCols;
      const cols500 = buildVueColumns(extraCols, overflowMode.value);
      const rows50k = buildVueRows(50000);
      await nextFrame();
      const t0 = performance.now();
      currentScale.value = "50000x500";
      tableApi.setTableColumns(cols500);
      tableApi.setData(rows50k);
      await nextFrame();
      await nextFrame();
      const switch50kMs = Math.round((performance.now() - t0) * 10) / 10;

      const grid = tableApi.getGrid();
      const yTimes: number[] = [];
      for (let i = 1; i <= 25; i++) {
        const f0 = performance.now();
        grid?.setScrollPosition({ scrollTop: i * 9500 });
        await nextFrame();
        yTimes.push(performance.now() - f0);
      }
      const xTimes: number[] = [];
      for (let i = 1; i <= 20; i++) {
        const f0 = performance.now();
        grid?.setScrollPosition({ scrollLeft: i * 2400 });
        await nextFrame();
        xTimes.push(performance.now() - f0);
      }
      grid?.setScrollPosition({ scrollTop: 0, scrollLeft: 0 });
      await nextFrame();

      const avg = (arr: number[]) =>
        arr.reduce((acc, v) => acc + v, 0) / Math.max(1, arr.length);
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
        colCount: 500,
      };
      window.__vuePerfReport = report;
      perfText.value =
        `Vue 50k×500 压测完成：首挂 ${report.mountMs}ms | 切 50k×500 ${report.switch50kMs}ms | ` +
        `纵滚均帧 ${report.scrollYAvgMs}ms (~${report.scrollYFps}fps) | ` +
        `横滚均帧 ${report.scrollXAvgMs}ms (~${report.scrollXFps}fps) | 常驻 DOM ${report.domNodes}`;
    };

    const toggleTheme = (): void => {
      theme.value = theme.value === "light" ? "dark" : "light";
      document.documentElement.dataset.theme = theme.value;
      tableApi.setTheme(theme.value);
      treeApi.setTheme(theme.value);
      groupSpanApi.setTheme(theme.value);
    };

    const toggleAttached = (): void => {
      showAttached.value = !showAttached.value;
      tableApi.refreshRows();
      logText.value = `附属备注行：${showAttached.value ? "开启（每 10 行下附一行）" : "关闭"}`;
    };

    const togglePinned = (): void => {
      pinnedEnabled.value = !pinnedEnabled.value;
      tableApi.setPinnedTopRows(
        pinnedEnabled.value
          ? [
              {
                id: -1,
                empNo: "PIN-TOP",
                name: "置顶公告",
                department: "总控台 · 全局置顶行",
                status: "在职",
                monthlySalary: 32000,
                note: "pinnedTopRows：常驻表头下方且支持横向同步滚动",
              },
            ]
          : [],
      );
      tableApi.setPinnedBottomRows(
        pinnedEnabled.value
          ? [
              {
                id: -2,
                empNo: "PIN-BTM",
                name: "基线核对",
                department: "总控台 · 置底固定行",
                status: "试用期",
                monthlySalary: 18000,
                note: "pinnedBottomRows：固定于表体底部与汇总行上方",
              },
            ]
          : [],
      );
      logText.value = pinnedEnabled.value ? "已开启置顶/置底固定行" : "已关闭置顶/置底固定行";
    };

    const toggleLocale = (): void => {
      localeMode.value = localeMode.value === "zh" ? "en" : "zh";
      const nextLoc = localeMode.value === "en" ? EN_US_LOCALE : ZH_CN_LOCALE;
      tableApi.setLocale(nextLoc);
      treeApi.setLocale(nextLoc);
      groupSpanApi.setLocale(nextLoc);
      logText.value = `已切换语言包：${localeMode.value === "en" ? "English (EN_US_LOCALE)" : "简体中文 (ZH_CN_LOCALE)"}`;
    };

    const toggleEmptyDemo = (): void => {
      isEmptyDemo.value = !isEmptyDemo.value;
      tableApi.setData(isEmptyDemo.value ? [] : buildVueRows(1000));
      logText.value = isEmptyDemo.value ? "已清空数据（展示 #empty Vue 插槽）" : "已恢复 1,000 行示例数据";
    };

    const toggleDensity = (): void => {
      const order: GridDensity[] = ["default", "compact", "comfortable"];
      const next = order[(order.indexOf(density.value) + 1) % order.length]!;
      density.value = next;
      tableApi.setDensity(next);
      treeApi.setDensity(next);
      groupSpanApi.setDensity(next);
      const labelMap: Record<GridDensity, string> = {
        compact: "紧凑",
        default: "标准",
        comfortable: "舒适",
      };
      logText.value = `布局密度已切换为：${labelMap[next]}`;
    };

    const applyTokenPreset = (val: string): void => {
      tokenPreset.value = val;
      const tokens = VUE_TOKEN_PRESETS[val] ?? null;
      tableApi.setThemeTokens(tokens);
      treeApi.setThemeTokens(tokens);
      groupSpanApi.setThemeTokens(tokens);
      logText.value = `themeTokens 已切换：${val}`;
    };

    const applyOverflowMode = (val: string): void => {
      overflowMode.value = val === "ellipsis" ? "ellipsis" : val === "none" ? false : "tooltip";
      tableApi.setTableColumns(buildVueColumns(currentExtraCols.value, overflowMode.value));
      logText.value = `showOverflow 已切换为：${String(overflowMode.value)}`;
    };

    const mountVuePlugins = (): void => {
      if (pluginsMounted.value) return;
      const g = tableApi.getGrid();
      if (!g) return;
      g.use(
        createColumnSettingsPlugin({
          title: "Vue 插件工具栏",
          settingsButtonText: "列配置",
          exportButtonText: "导出 CSV",
        }),
      ).use(
        createBannerLayerPlugin("vue:banner", "header-after", (el, instance) => {
          el.style.cssText =
            "padding:5px 12px;font-size:12px;background:rgba(33,150,243,0.08);color:var(--ut-primary-color);border-bottom:1px solid var(--ut-border-color);";
          el.textContent = `Vue 挂载插件成功：共 ${instance.getData().length.toLocaleString()} 条数据（header-after 图层）`;
        }),
      );
      pluginsMounted.value = true;
      logText.value = "已通过 tableApi.getGrid()?.use(...) 挂载列设置与 Banner 插件";
    };

    const insertDemoRow = (): void => {
      const id = ++nextVueInsertId;
      tableApi.insert({
        id,
        empNo: `EMP${id}`,
        name: "新入职成员",
        department: DEPARTMENTS[0]!,
        status: "试用期",
        monthlySalary: 22000,
        note: "通过 tableApi.insert() 新增（已同步进入 getRecordset().insertRecords）",
      });
      logText.value = `tableApi.insert -> 已新增 EMP${id}（支持撤销/查看变更集）`;
    };

    const switchGroupSpanMode = (mode: "group" | "span"): void => {
      groupSpanMode.value = mode;
      if (mode === "group") {
        groupSpanApi.setGrouping({
          fields: ["department", "status"],
          defaultExpandAll: true,
          stickyGroupHeader: true,
          aggregators: { monthlySalary: "sum", empNo: "count" },
        });
        logText.value = "已切换至「多级分组聚合」：按部门 -> 状态二次分组 + 吸顶组头 + 小计";
      } else {
        groupSpanApi.setGrouping(null);
        groupSpanApi.refreshRows();
        logText.value = "已切换至「三区跨行合并」：左固定区与中间滚动区各自独立 spanMethod 合并";
      }
    };

    const popperState = ref<{
      open: boolean;
      top: number;
      left: number;
      rowId: number | null;
      currentVal: VueEmployeeRow["status"];
      setValue: ((field: string, value: unknown) => void) | null;
    }>({
      open: false,
      top: 0,
      left: 0,
      rowId: null,
      currentVal: "在职",
      setValue: null,
    });

    const [ModalTable] = UseTable<VueEmployeeRow>({
      rowKey: "id",
      rowHeight: 40,
      height: 240,
      border: "full",
      stripe: true,
      focusExpand: { minWidth: 220 },
      columns: [
        { id: "seq", type: "seq", title: "#" },
        { id: "empNo", field: "empNo", title: "工号", width: 100, filter: true },
        {
          id: "status",
          field: "status",
          title: "状态（body 下拉）",
          width: 112,
          slots: {
            default: ({ row, value, setValue }) =>
              h(
                "div",
                {
                  class: "el-select",
                  style: "width:100%;display:flex;align-items:center;",
                },
                [
                  h("input", {
                    class: "vue-slot-input modal-el-select-input",
                    role: "combobox",
                    readonly: true,
                    value: String(value ?? ""),
                    "aria-label": "模拟 Element Plus 下拉",
                    style: "cursor:pointer;",
                    onClick: (e: MouseEvent) => {
                      const target = e.currentTarget as HTMLElement;
                      const rect = target.getBoundingClientRect();
                      popperState.value = {
                        open: true,
                        top: Math.round(rect.bottom + 4),
                        left: Math.round(rect.left),
                        rowId: row.id,
                        currentVal: row.status,
                        setValue,
                      };
                    },
                  }),
                ],
              ),
          },
        },
        { id: "name", field: "name", title: "姓名", width: 80 },
        { id: "note", field: "note", title: "工作摘要（高 z-index 弹框内溢出提示）", minWidth: 180, flex: 1 },
      ],
      data: buildVueRows(12),
    });

    const simulateLoading = (): void => {
      tableApi.setLoading(true);
      logText.value = "内置 Loading 遮罩展示中...";
      window.setTimeout(() => {
        tableApi.setLoading(false);
        logText.value = "Loading 演示完成";
      }, 600);
    };

    return () =>
      h("div", { class: "vue-demo-shell" }, [
        h("div", { class: "vue-demo-bar" }, [
          h("div", [
            h("strong", { style: "font-size:15px;" }, "UTable Vue 3 useTable / UseTable 全能力工作台"),
            h("div", { style: "font-size:12px;opacity:.75;margin-top:2px;" }, logText.value),
          ]),
          h("div", { class: "vue-demo-actions" }, [
            h("a", { class: "vue-btn", href: "./" }, "← 原生工作台"),
            h("a", { class: "vue-btn", href: "./docs.html" }, "参数与文档"),
            h(
              "button",
              {
                id: "btn-scale-1k",
                type: "button",
                class: `vue-btn${currentScale.value === "1000x20" ? " is-primary" : ""}`,
                onClick: () => void applyScale(1000, 20, "1000x20"),
              },
              "1,000 × 20",
            ),
            h(
              "button",
              {
                id: "btn-scale-50k",
                type: "button",
                class: `vue-btn${currentScale.value === "50000x500" ? " is-primary" : ""}`,
                onClick: () => void applyScale(50000, 500, "50000x500"),
              },
              "50,000 × 500",
            ),
            h(
              "button",
              {
                id: "btn-vue-perf",
                type: "button",
                class: "vue-btn is-primary",
                onClick: () => void runPerfBenchmark(),
              },
              "运行 Vue 50k×500 性能压测",
            ),
            h(
              "button",
              {
                id: "btn-vue-theme",
                type: "button",
                class: "vue-btn",
                onClick: toggleTheme,
              },
              theme.value === "light" ? "暗黑模式" : "浅色模式",
            ),
            h(
              "button",
              {
                id: "btn-vue-locale",
                type: "button",
                class: "vue-btn",
                onClick: toggleLocale,
              },
              localeMode.value === "zh" ? "English Locale" : "中文语言包",
            ),
            h(
              "button",
              {
                id: "btn-vue-density",
                type: "button",
                class: "vue-btn",
                onClick: toggleDensity,
              },
              `密度:${density.value === "compact" ? "紧凑" : density.value === "comfortable" ? "舒适" : "标准"}`,
            ),
            h(
              "button",
              {
                id: "btn-vue-modal",
                type: "button",
                class: "vue-btn",
                onClick: () => {
                  modalOpen.value = true;
                },
              },
              "弹框 & 组件库下拉",
            ),
          ]),
        ]),
        h("div", { class: "vue-feature-bar" }, [
          h("div", { class: "vue-scene-tabs", role: "tablist" }, [
            h(
              "button",
              {
                id: "tab-vue-main",
                type: "button",
                class: `vue-scene-tab${activeScene.value === "main" ? " is-active" : ""}`,
                onClick: () => {
                  activeScene.value = "main";
                },
              },
              "综合业务表 (多级表头/单选/Tooltip/校验/压测)",
            ),
            h(
              "button",
              {
                id: "tab-vue-tree",
                type: "button",
                class: `vue-scene-tab${activeScene.value === "tree" ? " is-active" : ""}`,
                onClick: () => {
                  activeScene.value = "tree";
                },
              },
              "树形结构 · 跨级行拖拽",
            ),
            h(
              "button",
              {
                id: "tab-vue-group-span",
                type: "button",
                class: `vue-scene-tab${activeScene.value === "groupSpan" ? " is-active" : ""}`,
                onClick: () => {
                  activeScene.value = "groupSpan";
                },
              },
              "多级分组聚合 · 三区合并",
            ),
          ]),
          activeScene.value === "main"
            ? h("div", { class: "vue-demo-actions" }, [
                h("button", { id: "btn-vue-reload", type: "button", class: "vue-btn", onClick: () => void tableApi.reload({ rowCount: 1000, extraCols: 9 }) }, "api.reload()"),
                h("button", { id: "btn-vue-insert", type: "button", class: "vue-btn", onClick: insertDemoRow }, "+ 新增行"),
                h(
                  "button",
                  {
                    id: "btn-vue-undo",
                    type: "button",
                    class: "vue-btn",
                    onClick: () => {
                      const ok = tableApi.undo();
                      logText.value = ok ? "undo() -> 已撤销" : "undo() -> 暂无可撤销操作";
                    },
                  },
                  "撤销",
                ),
                h(
                  "button",
                  {
                    id: "btn-vue-redo",
                    type: "button",
                    class: "vue-btn",
                    onClick: () => {
                      const ok = tableApi.redo();
                      logText.value = ok ? "redo() -> 已重做" : "redo() -> 暂无可重做操作";
                    },
                  },
                  "重做",
                ),
                h(
                  "button",
                  {
                    id: "btn-vue-recordset",
                    type: "button",
                    class: "vue-btn",
                    onClick: () => {
                      const rs = tableApi.getRecordset();
                      logText.value = `getRecordset() -> 新增 ${rs.insertRecords.length} | 修改 ${rs.updateRecords.length} | 删除 ${rs.removeRecords.length}`;
                    },
                  },
                  "变更集",
                ),
                h("button", { id: "btn-vue-validate", type: "button", class: "vue-btn", onClick: () => void tableApi.validate(undefined, { scrollToError: true }) }, "校验全表"),
                h("button", { id: "btn-vue-search", type: "button", class: "vue-btn", onClick: () => tableApi.openSearch() }, "查找 Ctrl+F"),
                h("button", { id: "btn-vue-pinned", type: "button", class: `vue-btn${pinnedEnabled.value ? " is-primary" : ""}`, onClick: togglePinned }, "置顶/置底行"),
                h("button", { id: "btn-vue-attached", type: "button", class: `vue-btn${showAttached.value ? " is-primary" : ""}`, onClick: toggleAttached }, "附属行"),
                h("button", { id: "btn-vue-empty", type: "button", class: "vue-btn", onClick: toggleEmptyDemo }, isEmptyDemo.value ? "恢复数据" : "空数据"),
                h("button", { id: "btn-vue-loading", type: "button", class: "vue-btn", onClick: simulateLoading }, "Loading"),
                h(
                  "select",
                  {
                    id: "sel-vue-tokens",
                    class: "vue-select",
                    value: tokenPreset.value,
                    "aria-label": "主题 Token 预设",
                    onChange: (e: Event) => applyTokenPreset((e.target as HTMLSelectElement).value),
                  },
                  [
                    h("option", { value: "default" }, "Token: 默认蓝"),
                    h("option", { value: "emerald" }, "Token: 翡翠绿"),
                    h("option", { value: "violet" }, "Token: 商务紫"),
                    h("option", { value: "amber" }, "Token: 暖阳橙"),
                  ],
                ),
                h(
                  "select",
                  {
                    id: "sel-vue-overflow",
                    class: "vue-select",
                    value: overflowMode.value === false ? "none" : overflowMode.value,
                    "aria-label": "溢出策略",
                    onChange: (e: Event) => applyOverflowMode((e.target as HTMLSelectElement).value),
                  },
                  [
                    h("option", { value: "tooltip" }, "溢出: Tooltip"),
                    h("option", { value: "ellipsis" }, "溢出: 仅省略"),
                    h("option", { value: "none" }, "溢出: 折行"),
                  ],
                ),
                h(
                  "button",
                  {
                    id: "btn-vue-plugins",
                    type: "button",
                    class: `vue-btn${pluginsMounted.value ? " is-primary" : ""}`,
                    onClick: mountVuePlugins,
                  },
                  pluginsMounted.value ? "插件已挂载" : "挂载内置插件",
                ),
              ])
            : activeScene.value === "tree"
              ? h("div", { class: "vue-demo-actions" }, [
                  h("button", { id: "btn-vue-tree-expand", type: "button", class: "vue-btn", onClick: () => treeApi.expandAllTreeNodes() }, "全部展开"),
                  h("button", { id: "btn-vue-tree-collapse", type: "button", class: "vue-btn", onClick: () => treeApi.collapseAllTreeNodes() }, "全部收起"),
                  h(
                    "button",
                    {
                      id: "btn-vue-tree-selected",
                      type: "button",
                      class: "vue-btn",
                      onClick: () => {
                        const rows = treeApi.getSelectRows();
                        logText.value = `树形级联已选 ${rows.length} 个组织节点`;
                      },
                    },
                    "查看已选节点",
                  ),
                ])
              : h("div", { class: "vue-demo-actions" }, [
                  h(
                    "button",
                    {
                      id: "btn-vue-group-mode",
                      type: "button",
                      class: `vue-btn${groupSpanMode.value === "group" ? " is-primary" : ""}`,
                      onClick: () => switchGroupSpanMode("group"),
                    },
                    "多级分组聚合",
                  ),
                  h(
                    "button",
                    {
                      id: "btn-vue-span-mode",
                      type: "button",
                      class: `vue-btn${groupSpanMode.value === "span" ? " is-primary" : ""}`,
                      onClick: () => switchGroupSpanMode("span"),
                    },
                    "三区跨行合并",
                  ),
                  h("button", { id: "btn-vue-group-expand", type: "button", class: "vue-btn", onClick: () => groupSpanApi.getGrid()?.expandAllGroups() }, "展开全部分组"),
                  h("button", { id: "btn-vue-group-collapse", type: "button", class: "vue-btn", onClick: () => groupSpanApi.getGrid()?.collapseAllGroups() }, "收起全部分组"),
                ]),
        ]),
        h("div", { id: "vue-perf-output", class: "vue-perf-banner" }, perfText.value),
        h("div", { class: "vue-table-stage" }, [
          activeScene.value === "main"
            ? h(
                Table,
                {
                  onRowClick: ({ row }) => {
                    logText.value = `点击行：${row.empNo} (${row.name})`;
                  },
                },
                {
                  tooltip: ({ column, defaultText }: { column: { title: string }; defaultText: string }) =>
                    h("div", { style: "max-width:260px;" }, [
                      h("div", { style: "font-weight:600;margin-bottom:2px;" }, `${column.title} · 全局 #tooltip`),
                      h("div", { style: "font-size:12px;" }, defaultText),
                    ]),
                  ops: ({ row }: { row: VueEmployeeRow }) =>
                    h("div", { style: "display:flex;gap:4px;" }, [
                      h(
                        "button",
                        {
                          type: "button",
                          class: "vue-btn",
                          style: "height:22px;padding:0 6px;font-size:11px;",
                          onClick: () => {
                            tableApi.updateRow(row.id, { status: "晋升中" });
                            logText.value = `已晋升 ${row.empNo} (${row.name})`;
                          },
                        },
                        "晋升",
                      ),
                      h(
                        "button",
                        {
                          type: "button",
                          class: "vue-btn",
                          style: "height:22px;padding:0 6px;font-size:11px;",
                          onClick: () => tableApi.toggleRowExpand(row.id),
                        },
                        "详情",
                      ),
                    ]),
                  "expand-content": ({ row }: { row: VueEmployeeRow }) =>
                    h(
                      "div",
                      { style: "padding:10px 14px;font-size:12px;" },
                      `Vue <Teleport> 展开详情 · 工号 ${row.empNo} | ${row.department} | 月薪 ¥${row.monthlySalary} | ${row.note}`,
                    ),
                  "row-after": ({ row }: { row: VueEmployeeRow }) =>
                    h(
                      "div",
                      { style: "padding:4px 14px;font-size:11.5px;opacity:.78;" },
                      `Vue 附属提示行：${row.empNo} 当前绩效档位已核验`,
                    ),
                  empty: ({ filtered }: { filtered: boolean }) =>
                    h(
                      "div",
                      { class: "ut-vue-empty-slot", style: "text-align:center;" },
                      filtered
                        ? "Vue #empty 插槽：当前筛选条件下无匹配员工"
                        : "Vue #empty 插槽：暂无员工记录（点击「恢复数据」重载）",
                    ),
                },
              )
            : activeScene.value === "tree"
              ? h(TreeTable, {
                  onRowDragEnd: ({ sourceKey, targetKey, position }) => {
                    logText.value = `树节点拖拽：${String(sourceKey)} -> ${String(targetKey)} (${position})`;
                  },
                })
              : h(
                  GroupSpanTable,
                  null,
                  {
                    groupOps: ({ row }: { row: VueEmployeeRow }) =>
                      h(
                        "button",
                        {
                          type: "button",
                          class: "vue-btn",
                          style: "height:22px;padding:0 8px;font-size:11px;",
                          onClick: () => {
                            logText.value = `合并区操作：${row.empNo} (${row.department})`;
                          },
                        },
                        "查看",
                      ),
                  },
                ),
        ]),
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
                      "width:560px;max-width:92vw;border-radius:10px;padding:14px 16px;background:var(--ut-bg,#fff);color:var(--ut-text-color,#181d1f);box-shadow:0 20px 50px rgba(0,0,0,0.35);",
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
                        h(
                          "button",
                          {
                            id: "btn-vue-modal-close",
                            type: "button",
                            class: "vue-btn",
                            onClick: () => {
                              modalOpen.value = false;
                              popperState.value = { ...popperState.value, open: false };
                            },
                          },
                          "关闭",
                        ),
                      ],
                    ),
                    h(ModalTable, { theme: theme.value }),
                  ],
                ),
              ],
            )
          : null,
        h(Teleport, { to: "body" }, [
          popperState.value.open
            ? h(
                "div",
                {
                  id: "demo-el-popper",
                  class: "el-popper el-select-dropdown",
                  style: `position:fixed;top:${popperState.value.top}px;left:${popperState.value.left}px;z-index:30020;min-width:128px;padding:4px;border-radius:6px;background:var(--ut-bg,#fff);color:var(--ut-text-color,#181d1f);border:1px solid rgba(148,163,184,0.3);box-shadow:0 8px 24px rgba(15,23,42,0.2);`,
                },
                STATUSES.map((opt) =>
                  h(
                    "div",
                    {
                      class: "el-select-dropdown__item",
                      "data-opt": opt,
                      style: `padding:6px 10px;font-size:12px;border-radius:4px;cursor:pointer;${
                        opt === popperState.value.currentVal
                          ? "color:#2196f3;font-weight:600;background:rgba(33,150,243,0.08);"
                          : ""
                      }`,
                      onClick: () => {
                        popperState.value.setValue?.("status", opt);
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

createApp(VueDemoApp).mount("#vue-app");

import { createGrid } from "../src";
import { EN_US_LOCALE, isString, ZH_CN_LOCALE } from "../src/core";
import type {
  ClipboardCopyMode,
  ColumnDef,
  ColumnStateSnapshot,
  GridDensity,
  GridInstance,
  GridPlugin,
  GridTheme,
  GridThemeTokens,
  OverflowMode,
  RowKey,
} from "../src";
import {
  createBannerLayerPlugin,
  createColumnSettingsPlugin,
  createRowFilterPlugin,
  createStatusBarPlugin,
} from "../src/plugins";
import {
  buildOrgTreeRows,
  buildPersonRows,
  createManualPersonRow,
  MEMBER_STATUS_META,
  salaryFormatter,
  WIDE_EXTRA_FIELDS,
} from "./mockData";
import type { MemberStatus, OrgTreeRow, PersonProfileRow } from "./mockData";
import {
  archiveWorkModeRenderer,
  bonusSummaryRenderer,
  contactRenderer,
  createActionRenderer,
  createPersonExpandRenderer,
  createRowAfterRenderer,
  createStackedHeaderRenderer,
  createTreeSelectorSlotRenderer,
  experiencesRenderer,
  inlineCompensationRenderer,
  inlineIdentityRenderer,
  mentorLevelRenderer,
  mentorTenureRenderer,
  milestonesRenderer,
  personCardRenderer,
  setFormRenderMode,
  skillsRenderer,
  statusSalaryRenderer,
  tagListRenderer,
} from "./renderers";
import type { FormRenderMode } from "./renderers";

export type DemoCategory = "core" | "structure" | "interaction" | "ecosystem";

export interface DemoCategoryMeta {
  id: DemoCategory;
  label: string;
}

export interface DemoMountContext {
  stageEl: HTMLElement;
  toolbarEl: HTMLElement;
  theme: GridTheme;
  log: (msg: string) => void;
  updateMetrics: (metrics: { rows?: number; cols?: number; initMs?: number }) => void;
}

export interface DemoHandle {
  setTheme: (theme: GridTheme) => void;
  getGrid: () => GridInstance<PersonProfileRow> | GridInstance<OrgTreeRow> | null;
  destroy: () => void;
}

export interface ShowcaseDemo {
  id: string;
  category: DemoCategory;
  title: string;
  badge: string;
  summary: string;
  tips: readonly string[];
  code: string;
  mount: (ctx: DemoMountContext) => DemoHandle;
}

export const SHOWCASE_CATEGORIES: readonly DemoCategoryMeta[] = [
  { id: "core", label: "性能与基础列" },
  { id: "structure", label: "溢出与数据结构" },
  { id: "interaction", label: "编辑 · 框选 · 筛选 · 交互" },
  { id: "ecosystem", label: "主题 · 弹框 · 组件库 · 插件" },
];

const TOKEN_PRESETS: Record<string, GridThemeTokens | null> = {
  default: null,
  emerald: { primaryColor: "#0d9488", primaryHover: "#0f766e", radius: 10 },
  violet: { primaryColor: "#7c3aed", primaryHover: "#6d28d9", radius: 8 },
  amber: { primaryColor: "#d97706", primaryHover: "#b45309", radius: 6 },
};

function addButton(
  parent: HTMLElement,
  text: string,
  onClick: () => void,
  opts?: { id?: string; primary?: boolean; active?: boolean },
): HTMLButtonElement {
  const btn = document.createElement("button");
  btn.type = "button";
  btn.className = "gal-btn";
  if (opts?.id) btn.id = opts.id;
  if (opts?.primary) btn.classList.add("is-primary");
  if (opts?.active) btn.classList.add("is-active");
  btn.textContent = text;
  btn.addEventListener("click", onClick);
  parent.appendChild(btn);
  return btn;
}

function addSelect(
  parent: HTMLElement,
  label: string,
  options: readonly { label: string; value: string }[],
  initialValue: string,
  onChange: (value: string) => void,
  id?: string,
): HTMLSelectElement {
  const wrap = document.createElement("label");
  wrap.className = "gal-ctrl-pair";
  const span = document.createElement("span");
  span.textContent = label;
  const sel = document.createElement("select");
  sel.className = "gal-select";
  if (id) sel.id = id;
  for (const item of options) {
    const opt = document.createElement("option");
    opt.value = item.value;
    opt.textContent = item.label;
    if (item.value === initialValue) opt.selected = true;
    sel.appendChild(opt);
  }
  sel.addEventListener("change", () => onChange(sel.value));
  wrap.append(span, sel);
  parent.appendChild(wrap);
  return sel;
}

function addCheckbox(
  parent: HTMLElement,
  label: string,
  checked: boolean,
  onChange: (checked: boolean) => void,
  id?: string,
): HTMLInputElement {
  const wrap = document.createElement("label");
  wrap.className = "gal-check";
  const input = document.createElement("input");
  input.type = "checkbox";
  input.checked = checked;
  if (id) input.id = id;
  input.addEventListener("change", () => onChange(input.checked));
  const text = document.createElement("span");
  text.textContent = label;
  wrap.append(input, text);
  parent.appendChild(wrap);
  return input;
}

function countLeafColumns<Row>(cols: readonly ColumnDef<Row>[]): number {
  let count = 0;
  for (let i = 0; i < cols.length; i++) {
    const col = cols[i]!;
    if (col.children && col.children.length > 0) {
      count += countLeafColumns(col.children);
    } else {
      count += 1;
    }
  }
  return count;
}

function buildPersonBenchmarkColumns(
  colCount: number,
  onAction: (action: string, row: PersonProfileRow) => void,
): ColumnDef<PersonProfileRow>[] {
  const actionRenderer = createActionRenderer(onAction);

  const leftFixedCols: ColumnDef<PersonProfileRow>[] = [
    { id: "select", type: "checkbox", title: "", width: 40, fixed: "left", resizable: false },
    { id: "radio", type: "radio", title: "单选", width: 46, fixed: "left", resizable: false },
    { id: "expand", type: "expand", title: "详情", width: 46, fixed: "left", resizable: false },
    {
      id: "grp_person_core",
      title: "成员核心标识",
      fixed: "left",
      children: [
        {
          id: "seq",
          type: "seq",
          title: "#",
          width: 58,
          summary: (rows) => `${rows.length.toLocaleString()} 人`,
        },
        {
          id: "employeeNo",
          field: "employeeNo",
          fields: ["employeeNo", "department", "jobTitle"],
          title: "工号 / 部门 / 岗位",
          width: 204,
          sortable: true,
          filter: { type: "text", placeholder: "工号 / 部门..." },
          headerRenderer: createStackedHeaderRenderer(["员工工号", "岗位 / 所属部门", "用工性质"]),
          cellRenderer: personCardRenderer,
        },
      ],
    },
  ];

  const coreCenterCols: ColumnDef<PersonProfileRow>[] = [
    {
      id: "grp_profile",
      title: "档案与能力标签",
      children: [
        {
          id: "archiveCode",
          field: "archiveCode",
          title: "档案号 / 办公模式",
          width: 132,
          sortable: true,
          filter: {
            type: "select",
            options: [
              { label: "现场办公", value: "现场办公" },
              { label: "混合协作", value: "混合协作" },
              { label: "每周远程两天", value: "每周远程两天" },
              { label: "跨城支持", value: "跨城支持" },
            ],
            predicate: (row, val) => Boolean(val.selectedValues?.includes(row.workMode)),
          },
          headerRenderer: createStackedHeaderRenderer(["档案编号", "办公协作模式"]),
          cellRenderer: archiveWorkModeRenderer,
        },
        { id: "tags", title: "标签", width: 102, cellRenderer: tagListRenderer },
      ],
    },
    {
      id: "grp_career",
      title: "项目履历与联系",
      children: [
        {
          id: "experiences",
          title: "所在团队 / 在岗周期 / 代表项目",
          width: 320,
          headerRenderer: createStackedHeaderRenderer(["团队 / 起止时间", "常驻地 / 代表项目 / 角色"]),
          cellRenderer: experiencesRenderer,
        },
        {
          id: "contact",
          field: "email",
          title: "企业邮箱 / 分机",
          width: 184,
          headerRenderer: createStackedHeaderRenderer(["工作邮箱", "内部办公分机"]),
          cellRenderer: contactRenderer,
        },
        {
          id: "identityForm",
          field: "fullName",
          fields: ["fullName", "seniorityBand", "city"],
          title: "姓名 / 定位 / 城市",
          width: 196,
          headerRenderer: createStackedHeaderRenderer(["成员姓名 / 角色定位", "常驻城市（点击编辑）"]),
          cellRenderer: inlineIdentityRenderer,
        },
      ],
    },
    {
      id: "grp_comp",
      title: "薪酬与激励构成",
      children: [
        {
          id: "compForm",
          field: "monthlySalary",
          fields: ["monthlySalary", "currency", "baseSalary"],
          title: "月薪 / 币种 / 基本薪资",
          width: 186,
          filter: { type: "number" },
          headerRenderer: createStackedHeaderRenderer(["月度总包 / 币种", "基本薪资（联动）"]),
          cellRenderer: inlineCompensationRenderer,
          summary: (rows) => {
            let total = 0;
            for (let i = 0; i < rows.length; i++) total += rows[i]!.monthlySalary;
            return `¥${salaryFormatter.format(total)}`;
          },
        },
        {
          id: "bonusSummary",
          field: "baseSalary",
          title: "浮动绩效 / 带队",
          width: 112,
          headerRenderer: createStackedHeaderRenderer(["浮动占比", "带队人数"]),
          cellRenderer: bonusSummaryRenderer,
        },
      ],
    },
    {
      id: "mentorLevel",
      field: "mentorGroup",
      title: "评审组 / 职级 / 渠道",
      width: 126,
      cellRenderer: mentorLevelRenderer,
    },
    {
      id: "milestones",
      field: "joinDate",
      title: "入职 / 转正 / 续签",
      width: 124,
      cellRenderer: milestonesRenderer,
    },
    {
      id: "skills",
      title: "综合能力评估",
      width: 158,
      cellRenderer: skillsRenderer,
    },
    {
      id: "mentorTenure",
      field: "mentorName",
      title: "导师 / HRBP / 司龄",
      width: 150,
      cellRenderer: mentorTenureRenderer,
    },
    {
      id: "bio",
      field: "bio",
      title: "个人工作简介（点窄列放大 / Tooltip）",
      width: 180,
      focusExpand: { minWidth: 340 },
    },
  ];

  const rightFixedCols: ColumnDef<PersonProfileRow>[] = [
    {
      id: "statusSalary",
      field: "monthlySalary",
      title: "状态 / 月薪",
      width: 170,
      fixed: "right",
      sortable: true,
      filter: { type: "number" },
      headerRenderer: createStackedHeaderRenderer(["状态 / 月薪", "全员核定月薪"]),
      cellRenderer: statusSalaryRenderer,
      summary: (rows) => {
        let total = 0;
        for (let i = 0; i < rows.length; i++) total += rows[i]!.monthlySalary;
        return `¥${salaryFormatter.format(total)}`;
      },
    },
    {
      id: "actions",
      title: "操作",
      width: 116,
      fixed: "right",
      resizable: false,
      cellRenderer: actionRenderer,
    },
  ];

  const fixedAndCore = countLeafColumns(leftFixedCols) + countLeafColumns(coreCenterCols) + countLeafColumns(rightFixedCols);
  const extraCount = Math.max(0, colCount - fixedAndCore);
  const extraCols: ColumnDef<PersonProfileRow>[] = [];
  for (let i = 0; i < extraCount; i++) {
    const label = WIDE_EXTRA_FIELDS[i] ?? `拓展指标 #${i + 1}`;
    const extIdx = i + 1;
    extraCols.push({
      id: `ext_${extIdx}`,
      title: label,
      width: 128,
      formatter: ({ row }) => `${label.slice(0, 4)}-${(row.id + extIdx * 13) % 997}`,
    });
  }

  return [...leftFixedCols, ...coreCenterCols, ...extraCols, ...rightFixedCols];
}

export const SHOWCASE_DEMOS: readonly ShowcaseDemo[] = [
  // =========================================================================
  // 1. 性能与基础列
  // =========================================================================
  {
    id: "perf-50k",
    category: "core",
    title: "50,000 × 500 极限虚拟滚动",
    badge: "核心压测",
    summary: "双向行/列对象池 + O(log N) Fenwick 动态行高 + 复杂多表单卡片，支持一万至五万行 × 五百列毫秒级切换与 60fps 滚动。",
    tips: ["点击规模按钮瞬切 50,000×500", "点击「自动压测 60 帧」看纵横滚帧率", "可切换动态自适应行高与固定行高对比"],
    code: `import { createGrid } from "utable-grid";
import "utable-grid/style.css";

const grid = createGrid(el, {
  columns: build500Columns(),
  data: build50kRows(),
  rowKey: "id",
  rowHeight: "auto", // 或 104 固定行高
  showSummary: true,
});

grid.scrollToCell(25000, "ext_250");`,
    mount(ctx) {
      let curRows = 50000;
      let curCols = 500;
      let dynamicHeight = true;
      let formMode: FormRenderMode = "fast";
      let theme = ctx.theme;
      let data = buildPersonRows(curRows);
      let grid: GridInstance<PersonProfileRow> | null = null;
      let scaleBtns: HTMLButtonElement[] = [];

      const rebuild = (regen: boolean): void => {
        if (regen) data = buildPersonRows(curRows);
        setFormRenderMode(formMode);
        grid?.destroy();
        ctx.stageEl.innerHTML = "";
        const cols = buildPersonBenchmarkColumns(curCols, (act, row) => {
          ctx.log(`[操作] ${act} -> ${row.employeeNo} ${row.fullName}`);
        });
        const t0 = performance.now();
        grid = createGrid<PersonProfileRow>(ctx.stageEl, {
          columns: cols,
          data,
          rowKey: "id",
          rowHeight: dynamicHeight ? "auto" : 104,
          stripe: true,
          border: "full",
          theme,
          showSummary: true,
          summaryLabel: "全员汇总",
          expandable: { height: "auto", renderer: createPersonExpandRenderer() },
          highlightCrosshair: true,
          focusExpand: { minWidth: 280 },
        });
        const dt = Math.round((performance.now() - t0) * 10) / 10;
        const totalLeafCols = countLeafColumns(cols);
        ctx.updateMetrics({ rows: data.length, cols: totalLeafCols, initMs: dt });
        ctx.log(`已渲染 ${data.length.toLocaleString()} 行 × ${totalLeafCols} 列 (${dt} ms)`);
      };

      const setScale = (rows: number, cols: number, activeIdx: number): void => {
        curRows = rows;
        curCols = cols;
        scaleBtns.forEach((b, i) => b.classList.toggle("is-primary", i === activeIdx));
        rebuild(true);
      };

      const b1 = addButton(ctx.toolbarEl, "1,000 × 20", () => setScale(1000, 20, 0));
      const b2 = addButton(ctx.toolbarEl, "10,000 × 100", () => setScale(10000, 100, 1));
      const b3 = addButton(ctx.toolbarEl, "50,000 × 500", () => setScale(50000, 500, 2), { primary: true });
      scaleBtns = [b1, b2, b3];

      addSelect(
        ctx.toolbarEl,
        "行高",
        [
          { label: "动态自适应 (auto)", value: "auto" },
          { label: "固定等高 (104px)", value: "104" },
        ],
        "auto",
        (v) => {
          dynamicHeight = v === "auto";
          rebuild(false);
        },
      );
      addSelect(
        ctx.toolbarEl,
        "表单模式",
        [
          { label: "轻量懒激活 (fast)", value: "fast" },
          { label: "常驻原生控件 (native)", value: "native" },
        ],
        "fast",
        (v) => {
          formMode = v === "native" ? "native" : "fast";
          rebuild(false);
        },
      );
      addButton(ctx.toolbarEl, "跳第 25,000 行", () => {
        const target = data[Math.min(24999, data.length - 1)];
        if (target) grid?.scrollToCell(target.id);
        ctx.log("已滚动定位至第 25,000 行");
      });
      addButton(ctx.toolbarEl, "跳第 250 列", () => {
        grid?.scrollToCell(undefined, curCols >= 260 ? "ext_235" : "bio");
        ctx.log("已横向跳转至中间宽表列");
      });
      addButton(ctx.toolbarEl, "自动压测 60 帧", async () => {
        if (!grid) return;
        grid.setScrollPosition({ scrollTop: 0, scrollLeft: 0 });
        await new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r)));
        const yTimes: number[] = [];
        for (let i = 1; i <= 25; i++) {
          const f0 = performance.now();
          grid.setScrollPosition({ scrollTop: i * 9500 });
          await new Promise((r) => requestAnimationFrame(r));
          yTimes.push(performance.now() - f0);
        }
        const xTimes: number[] = [];
        for (let i = 1; i <= 15; i++) {
          const f0 = performance.now();
          grid.setScrollPosition({ scrollLeft: i * 1600 });
          await new Promise((r) => requestAnimationFrame(r));
          xTimes.push(performance.now() - f0);
        }
        const avg = (a: number[]) => (a.reduce((s, v) => s + v, 0) / a.length).toFixed(2);
        ctx.log(`自动压测完成：纵滚均帧 ${avg(yTimes)}ms | 横滚均帧 ${avg(xTimes)}ms`);
      });

      rebuild(false);
      return {
        setTheme: (next) => {
          theme = next;
          grid?.setTheme(next);
        },
        getGrid: () => grid,
        destroy: () => grid?.destroy(),
      };
    },
  },

  {
    id: "utility-cols",
    category: "core",
    title: "内置功能列：序号(seq) · 多选 · 单选 · 展开",
    badge: "基础列",
    summary: "开箱支持 `seq`（可配分页 `seqStartIndex`）、O(1) 多选（含禁用行 `checkable` 与自定义插槽）、`radio` 单选与 `expand` 展开行。",
    tips: ["切换 `seqStartIndex` 体验跨页连号", "第 3 行被 `checkable` 锁定禁用", "按住 Shift 连选两行多选框"],
    code: `const columns = [
  { id: "select", type: "checkbox", title: "", fixed: "left",
    cellRenderer: { mount: (el, { row }) => { el.textContent = row.tag; } }
  },
  { id: "radio", type: "radio", title: "单选", fixed: "left" },
  { id: "seq", type: "seq", title: "#", seqStartIndex: 21, fixed: "left" },
  { id: "expand", type: "expand", title: "详情", fixed: "left" },
  { id: "name", field: "fullName", title: "姓名", width: 120 },
];`,
    mount(ctx) {
      let seqStart = 1;
      let selectOnRowClick = false;
      let theme = ctx.theme;
      const rows = buildPersonRows(40);
      let grid: GridInstance<PersonProfileRow> | null = null;

      const buildCols = (): ColumnDef<PersonProfileRow>[] => [
        {
          id: "select",
          type: "checkbox",
          title: "",
          width: 96,
          fixed: "left",
          cellRenderer: {
            mount(el, { row, disabled }) {
              el.innerHTML = `<span class="ut-slot-badge ${disabled ? "is-item" : "is-group"}">${disabled ? "锁定" : row.seniorityBand}</span>`;
            },
          },
        },
        { id: "radio", type: "radio", title: "单选", fixed: "left" },
        { id: "seq", type: "seq", title: "#", seqStartIndex: seqStart, fixed: "left" },
        { id: "expand", type: "expand", title: "详情", fixed: "left" },
        { id: "employeeNo", field: "employeeNo", title: "工号", width: 120 },
        { id: "fullName", field: "fullName", title: "姓名", width: 100 },
        { id: "department", field: "department", title: "所属部门", width: 210 },
        { id: "city", field: "city", title: "常驻城市", width: 100 },
        { id: "bio", field: "bio", title: "工作简介", minWidth: 220, flex: 1 },
      ];

      const mountGrid = (): void => {
        grid?.destroy();
        ctx.stageEl.innerHTML = "";
        const t0 = performance.now();
        grid = createGrid<PersonProfileRow>(ctx.stageEl, {
          columns: buildCols(),
          data: rows,
          rowKey: "id",
          rowHeight: 44,
          theme,
          stripe: true,
          expandable: { height: "auto", renderer: createPersonExpandRenderer() },
          selection: {
            selectOnRowClick,
            checkable: (_row, idx) => idx !== 2 && idx !== 7,
            defaultSelectedRowKeys: [rows[0]!.id],
            defaultRadioRowKey: rows[1]!.id,
          },
        });
        grid.on("selection-change", ({ state }) => {
          ctx.log(`多选变更：已选 ${state.selectedCount} 行（headerState=${state.headerState}）`);
        });
        grid.on("radio-change", ({ rowKey, row }) => {
          ctx.log(`单选变更：#${String(rowKey)} ${row?.fullName ?? ""}`);
        });
        ctx.updateMetrics({ rows: rows.length, cols: 9, initMs: Math.round((performance.now() - t0) * 10) / 10 });
      };

      addSelect(
        ctx.toolbarEl,
        "seq 起始号",
        [
          { label: "第 1 页 (seqStartIndex=1)", value: "1" },
          { label: "第 2 页 (seqStartIndex=21)", value: "21" },
          { label: "第 6 页 (seqStartIndex=101)", value: "101" },
        ],
        "1",
        (v) => {
          seqStart = Number(v);
          grid?.setColumns(buildCols());
          ctx.log(`seqStartIndex -> ${seqStart}`);
        },
      );
      addButton(ctx.toolbarEl, "O(1) 全选", () => grid?.toggleAllSelection(true));
      addButton(ctx.toolbarEl, "清空勾选", () => grid?.clearSelection());
      addCheckbox(ctx.toolbarEl, "点击整行联动勾选", false, (checked) => {
        selectOnRowClick = checked;
        mountGrid();
      });

      mountGrid();
      return {
        setTheme: (next) => {
          theme = next;
          grid?.setTheme(next);
        },
        getGrid: () => grid,
        destroy: () => grid?.destroy(),
      };
    },
  },

  {
    id: "headers-columns",
    category: "core",
    title: "多级分组表头 · 固定列 · 拖拽调宽/调序 · 快照",
    badge: "列能力",
    summary: "任意深度 `children` 合并表头、左右 `sticky` 固定列、列右边界虚线调宽、表头拖放换序与 `getColumnState` 状态持久化。",
    tips: ["拖住表头右边缘调宽（仅展示虚线，松手生效）", "按住业务列标题拖放换序", "试着保存快照 -> 拖乱列 -> 恢复快照"],
    code: `const columns = [
  { id: "grp_id", title: "核心身份", fixed: "left", children: [
    { id: "seq", type: "seq", title: "#" },
    { id: "employeeNo", field: "employeeNo", title: "工号", width: 120 },
  ]},
  { id: "grp_org", title: "组织归属", children: [
    { id: "department", field: "department", title: "部门", width: 190 },
    { id: "city", field: "city", title: "城市", width: 100 },
  ]},
];
// columnDraggable: true + getColumnState() / applyColumnState()`,
    mount(ctx) {
      let theme = ctx.theme;
      let borderMode: "full" | "inner" | "outer" | "none" = "full";
      let scrollbarPos: "bottom" | "top" = "bottom";
      let savedSnapshot: ColumnStateSnapshot[] | null = null;
      const rows = buildPersonRows(60);
      let grid: GridInstance<PersonProfileRow> | null = null;

      const buildCols = (): ColumnDef<PersonProfileRow>[] => [
        {
          id: "grp_identity",
          title: "核心身份（左固定）",
          fixed: "left",
          align: "center",
          children: [
            { id: "seq", type: "seq", title: "#" },
            { id: "employeeNo", field: "employeeNo", title: "工号", width: 118 },
            { id: "fullName", field: "fullName", title: "姓名", width: 96 },
          ],
        },
        {
          id: "grp_org",
          title: "组织与岗位（中间可拖拽换序）",
          align: "center",
          children: [
            { id: "department", field: "department", title: "所属部门", width: 210 },
            { id: "jobTitle", field: "jobTitle", title: "岗位名称", width: 160 },
            { id: "workMode", field: "workMode", title: "办公模式", width: 130 },
            { id: "city", field: "city", title: "常驻地", width: 100 },
          ],
        },
        {
          id: "grp_comp",
          title: "薪酬与司龄",
          align: "center",
          children: [
            { id: "monthlySalary", field: "monthlySalary", title: "月薪", width: 120, align: "right" },
            { id: "baseSalary", field: "baseSalary", title: "基本薪资", width: 120, align: "right" },
            { id: "tenureText", field: "tenureText", title: "司龄", width: 110 },
          ],
        },
        { id: "email", field: "email", title: "企业邮箱", width: 210 },
        { id: "bio", field: "bio", title: "个人简介", width: 260 },
        { id: "levelCode", field: "levelCode", title: "职级（右固定）", width: 110, fixed: "right", align: "center" },
      ];

      const t0 = performance.now();
      grid = createGrid<PersonProfileRow>(ctx.stageEl, {
        columns: buildCols(),
        data: rows,
        rowKey: "id",
        rowHeight: 44,
        theme,
        border: borderMode,
        scrollbarXPosition: scrollbarPos,
        stripe: true,
        columnDraggable: true,
      });
      grid.on("column-reorder", ({ sourceColId, targetColId, position }) => {
        ctx.log(`column-reorder -> ${sourceColId} 移至 ${targetColId} (${position})`);
      });
      ctx.updateMetrics({ rows: rows.length, cols: 13, initMs: Math.round((performance.now() - t0) * 10) / 10 });

      addButton(ctx.toolbarEl, "保存列快照", () => {
        savedSnapshot = grid?.getColumnState() ?? null;
        ctx.log(`getColumnState() -> 已记录 ${savedSnapshot?.length ?? 0} 列状态`);
      });
      addButton(ctx.toolbarEl, "恢复列快照", () => {
        if (!savedSnapshot) {
          ctx.log("请先修改列宽/顺序并点击「保存列快照」");
          return;
        }
        grid?.applyColumnState(savedSnapshot);
        ctx.log("applyColumnState() -> 已恢复列快照");
      });
      addButton(ctx.toolbarEl, "重置默认列", () => {
        grid?.setColumns(buildCols());
        ctx.log("已重置为初始列布局");
      });
      addSelect(
        ctx.toolbarEl,
        "边框",
        [
          { label: "full 全边框", value: "full" },
          { label: "inner 内边框", value: "inner" },
          { label: "outer 外边框", value: "outer" },
          { label: "none 无边框", value: "none" },
        ],
        borderMode,
        (v) => {
          borderMode = v as typeof borderMode;
          grid?.setBorder(borderMode);
        },
      );
      addSelect(
        ctx.toolbarEl,
        "横滚条",
        [
          { label: "bottom 底部", value: "bottom" },
          { label: "top 表头下", value: "top" },
        ],
        scrollbarPos,
        (v) => {
          scrollbarPos = v === "top" ? "top" : "bottom";
          grid?.setScrollbarXPosition(scrollbarPos);
        },
      );

      return {
        setTheme: (next) => {
          theme = next;
          grid?.setTheme(next);
        },
        getGrid: () => grid,
        destroy: () => grid?.destroy(),
      };
    },
  },

  // =========================================================================
  // 2. 溢出与数据结构
  // =========================================================================
  {
    id: "overflow-tooltip",
    category: "structure",
    title: "溢出省略 · 可移入 4 级自定义 Tooltip",
    badge: "Tooltip",
    summary: "展示 `showOverflow` 三模式与四级内容优先级：`tooltipRenderer` 富卡片（可移入点击按钮）> `tooltipFormatter` > `[data-ut-tooltip]` > 默认文本。",
    tips: ["悬停「档案详情卡片」把鼠标移进 Tooltip 点复制按钮", "悬停奇数/偶数行的「动态格式化」列看按行抑制效果", "切换 showOverflow 观察折行与省略变化"],
    code: `createGrid(el, {
  showOverflow: "tooltip", // "tooltip" | "ellipsis" | false
  showHeaderOverflow: "tooltip",
  tooltip: { enterable: true, showDelay: 120, hideDelay: 150 },
  columns: [
    { id: "plain", field: "bio", title: "① 纯文本自动省略", width: 150 },
    { id: "attr", title: "② DOM data-ut-tooltip", width: 160, cellRenderer: ... },
    { id: "fmt", field: "department", title: "③ tooltipFormatter", width: 150,
      tooltipFormatter: ({ rowIndex, defaultText }) => rowIndex % 2 === 1 ? null : \`[允许] \${defaultText}\` },
    { id: "rich", field: "archiveCode", title: "④ tooltipRenderer 可移入卡片", width: 160, tooltipRenderer: ... },
  ],
});`,
    mount(ctx) {
      let overflowMode: OverflowMode = "tooltip";
      let theme = ctx.theme;
      const rows = buildPersonRows(20);
      let grid: GridInstance<PersonProfileRow> | null = null;

      const buildCols = (): ColumnDef<PersonProfileRow>[] => [
        { id: "seq", type: "seq", title: "#", fixed: "left" },
        {
          id: "plainBio",
          field: "bio",
          title: "① 纯文本溢出（带超长表头测试省略与 Header Tooltip 弹出）",
          width: 170,
          showOverflow: overflowMode,
        },
        {
          id: "attrSlot",
          field: "memberStatus",
          title: "② 插槽 data-ut-tooltip",
          width: 150,
          showOverflow: overflowMode,
          cellRenderer: {
            mount(el, { row }) {
              el.innerHTML = `<span class="ut-demo-badge" data-tone="blue" data-ut-tooltip="自定义属性提示：${row.fullName}（${row.city} · ${row.workMode}）">${row.workMode}</span>`;
            },
          },
        },
        {
          id: "fmtCol",
          field: "department",
          title: "③ tooltipFormatter（奇数行抑制）",
          width: 150,
          showOverflow: overflowMode,
          tooltipFormatter: ({ rowIndex, defaultText }) =>
            rowIndex % 2 === 1 ? null : `【偶数行格式化】${defaultText}`,
        },
        {
          id: "richCard",
          field: "archiveCode",
          title: "④ 可移入富卡片 tooltipRenderer",
          width: 155,
          showOverflow: overflowMode,
          formatter: ({ row }) => `${row.archiveCode} · ${row.fullName} · ${row.department}`,
          tooltipRenderer: {
            mount(tipEl, params) {
              const card = document.createElement("div");
              card.style.cssText = "display:flex;flex-direction:column;gap:6px;min-width:210px;";
              card.innerHTML = `
                <div style="font-weight:600;">${params.row?.archiveCode ?? ""} · ${params.row?.fullName ?? ""}</div>
                <div style="font-size:11.5px;opacity:.85;">${params.row?.department ?? ""} / ${params.row?.email ?? ""}</div>
              `;
              const btn = document.createElement("button");
              btn.type = "button";
              btn.className = "ut-biz-op-btn";
              btn.textContent = "在 Tooltip 内点击复制工号";
              btn.addEventListener("click", () => {
                if (params.row) {
                  void navigator.clipboard?.writeText(params.row.employeeNo);
                  btn.textContent = `已复制 ${params.row.employeeNo}`;
                  ctx.log(`Tooltip 内部按钮点击：复制 ${params.row.employeeNo}`);
                }
              });
              card.appendChild(btn);
              tipEl.replaceChildren(card);
            },
          },
        },
      ];

      const mountGrid = (): void => {
        grid?.destroy();
        ctx.stageEl.innerHTML = "";
        const t0 = performance.now();
        grid = createGrid<PersonProfileRow>(ctx.stageEl, {
          columns: buildCols(),
          data: rows,
          rowKey: "id",
          rowHeight: overflowMode === false ? "auto" : 46,
          theme,
          stripe: true,
          showOverflow: overflowMode,
          showHeaderOverflow: "tooltip",
          tooltip: { enterable: true, showDelay: 100, hideDelay: 160 },
        });
        ctx.updateMetrics({ rows: rows.length, cols: 5, initMs: Math.round((performance.now() - t0) * 10) / 10 });
      };

      addSelect(
        ctx.toolbarEl,
        "溢出策略",
        [
          { label: "tooltip (省略+可移入气泡)", value: "tooltip" },
          { label: "ellipsis (仅显示 ...)", value: "ellipsis" },
          { label: "false (自动折行撑高)", value: "none" },
        ],
        "tooltip",
        (v) => {
          overflowMode = v === "ellipsis" ? "ellipsis" : v === "none" ? false : "tooltip";
          mountGrid();
          ctx.log(`showOverflow -> ${String(overflowMode)}`);
        },
      );

      mountGrid();
      return {
        setTheme: (next) => {
          theme = next;
          grid?.setTheme(next);
        },
        getGrid: () => grid,
        destroy: () => grid?.destroy(),
      };
    },
  },

  {
    id: "tree-drag",
    category: "structure",
    title: "树形结构 · 父子级联勾选 · 跨级节点拖拽",
    badge: "树形结构",
    summary: "嵌套 `children` 自动展平虚拟滚动，支持 `checkbox` 父子半选/全选级联、锁行 `checkable` 与拖拽手柄跨级移入 (`before`/`after`/`inside`)。",
    tips: ["勾选顶级节点自动级联子孙", "拖拽左侧手柄图标把成员跨部门塞进另一节点内部", "用筛选项过滤时自动保留完整父级祖先链路"],
    code: `createGrid(el, {
  columns: [
    { id: "drag", type: "drag", title: "", fixed: "left" },
    { id: "select", type: "checkbox", title: "", width: 112, fixed: "left",
      cellRenderer: createTreeSelectorSlotRenderer() },
    { id: "name", field: "name", title: "组织名称", width: 240 },
  ],
  tree: { childrenField: "children", treeColId: "name", cascadeSelection: true },
  rowDrag: { enabled: true, allowTreeDrop: true },
});`,
    mount(ctx) {
      let theme = ctx.theme;
      const treeRows = buildOrgTreeRows();
      const t0 = performance.now();
      const cols: ColumnDef<OrgTreeRow>[] = [
        { id: "drag", type: "drag", title: "", fixed: "left" },
        {
          id: "select",
          type: "checkbox",
          title: "",
          width: 112,
          fixed: "left",
          cellRenderer: createTreeSelectorSlotRenderer(),
        },
        { id: "seq", type: "seq", title: "#", fixed: "left" },
        { id: "code", field: "code", title: "编码", width: 112, fixed: "left" },
        { id: "name", field: "name", title: "组织 / 部门 / 成员", width: 250, filter: true },
        { id: "manager", field: "manager", title: "负责人", width: 100 },
        { id: "headcount", field: "headcount", title: "编制人数", width: 100, align: "right", summary: (r) => `${r.length} 项` },
        { id: "location", field: "location", title: "办公城市", width: 110 },
        { id: "remark", field: "remark", title: "职责备注", minWidth: 200, flex: 1 },
      ];

      const grid = createGrid<OrgTreeRow>(ctx.stageEl, {
        columns: cols,
        data: treeRows,
        rowKey: "id",
        rowHeight: 42,
        theme,
        stripe: true,
        showSummary: true,
        summaryLabel: "树节点合计",
        selection: { checkable: (r) => !r.locked },
        rowDrag: { enabled: true, allowTreeDrop: true },
        tree: {
          childrenField: "children",
          treeColId: "name",
          indentSize: 20,
          defaultExpandAll: true,
          cascadeSelection: true,
        },
      });
      grid.on("row-drag-end", ({ sourceKey, targetKey, position }) => {
        ctx.log(`树节点拖拽完成：${String(sourceKey)} -> ${String(targetKey)} (${position})`);
      });
      grid.on("selection-change", ({ state }) => {
        ctx.log(`树形级联勾选：已选 ${state.selectedCount} 个节点`);
      });
      ctx.updateMetrics({ rows: treeRows.length, cols: cols.length, initMs: Math.round((performance.now() - t0) * 10) / 10 });

      addButton(ctx.toolbarEl, "全部展开", () => {
        grid.expandAllTreeNodes();
        ctx.log("expandAllTreeNodes()");
      });
      addButton(ctx.toolbarEl, "全部收起", () => {
        grid.collapseAllTreeNodes();
        ctx.log("collapseAllTreeNodes()");
      });

      return {
        setTheme: (next) => {
          theme = next;
          grid.setTheme(next);
        },
        getGrid: () => grid,
        destroy: () => grid.destroy(),
      };
    },
  },

  {
    id: "grouping",
    category: "structure",
    title: "多级分组聚合 · 吸顶组头",
    badge: "分组聚合",
    summary: "支持按多个字段层层嵌套分组、内置 `sum`/`avg`/`count`/`min`/`max` 小计与纵向滚动组头自动吸顶 (`stickyGroupHeader`)。",
    tips: ["向下滚动观察当前所属分组头自动吸顶", "点击「部门+状态二级分组」体验层叠小计", "支持折叠单个分组或全部展开/收起"],
    code: `grid.setGrouping({
  fields: ["department", "memberStatus"],
  stickyGroupHeader: true,
  aggregators: { monthlySalary: "sum", baseSalary: "avg", seq: "count" },
});`,
    mount(ctx) {
      let theme = ctx.theme;
      const rows = buildPersonRows(120);
      const t0 = performance.now();
      const cols: ColumnDef<PersonProfileRow>[] = [
        { id: "seq", type: "seq", title: "#", fixed: "left" },
        { id: "employeeNo", field: "employeeNo", title: "工号", width: 120, fixed: "left" },
        { id: "fullName", field: "fullName", title: "姓名", width: 100 },
        { id: "department", field: "department", title: "所属部门", width: 200 },
        { id: "memberStatus", field: "memberStatus", title: "在职状态", width: 120 },
        {
          id: "monthlySalary",
          field: "monthlySalary",
          title: "月薪小计",
          width: 140,
          align: "right",
          formatter: ({ value }) => `¥${salaryFormatter.format(Number(value ?? 0))}`,
        },
        {
          id: "baseSalary",
          field: "baseSalary",
          title: "基本薪资均值",
          width: 140,
          align: "right",
          formatter: ({ value }) => `¥${salaryFormatter.format(Number(value ?? 0))}`,
        },
        { id: "bio", field: "bio", title: "工作简介", minWidth: 200, flex: 1 },
      ];

      const grid = createGrid<PersonProfileRow>(ctx.stageEl, {
        columns: cols,
        data: rows,
        rowKey: "id",
        rowHeight: 42,
        theme,
        stripe: true,
        showSummary: true,
        grouping: {
          fields: ["department", "memberStatus"],
          defaultExpandAll: true,
          stickyGroupHeader: true,
          aggregators: { monthlySalary: "sum", baseSalary: "avg" },
        },
      });
      ctx.updateMetrics({ rows: rows.length, cols: cols.length, initMs: Math.round((performance.now() - t0) * 10) / 10 });

      addSelect(
        ctx.toolbarEl,
        "分组维度",
        [
          { label: "二级分组：部门 -> 状态", value: "dept_status" },
          { label: "单级分组：按部门", value: "department" },
          { label: "关闭分组", value: "none" },
        ],
        "dept_status",
        (v) => {
          if (v === "none") {
            grid.setGrouping(null);
            ctx.log("setGrouping(null) -> 已恢复平铺展示");
          } else {
            const fields = v === "dept_status" ? ["department", "memberStatus"] : ["department"];
            grid.setGrouping({
              fields,
              defaultExpandAll: true,
              stickyGroupHeader: true,
              aggregators: { monthlySalary: "sum", baseSalary: "avg" },
            });
            ctx.log(`setGrouping(${fields.join(" -> ")})`);
          }
        },
      );
      addButton(ctx.toolbarEl, "全部展开分组", () => grid.expandAllGroups());
      addButton(ctx.toolbarEl, "全部收起分组", () => grid.collapseAllGroups());

      return {
        setTheme: (next) => {
          theme = next;
          grid.setTheme(next);
        },
        getGrid: () => grid,
        destroy: () => grid.destroy(),
      };
    },
  },

  {
    id: "span-merge",
    category: "structure",
    title: "三区独立跨行跨列合并 (spanMethod)",
    badge: "单元格合并",
    summary: "左固定区、中间滚动区与右固定区分别建立独立 Span 挂载层，横向滚动时固定区合并格绝不穿透覆盖滚动区内容。",
    tips: ["向右横向滚动中间区域，观察左右固定合并格与中间 `2×2` 合并格互不错层", "点击任意合并格依然支持 FocusExpand 原地放大"],
    code: `spanMethod: ({ rowIndex, colId }) => {
  if (colId === "seq" || colId === "employeeNo") {
    return rowIndex % 3 === 0 ? { rowspan: 3, colspan: 1 } : { rowspan: 0, colspan: 0 };
  }
  if (colId === "department") {
    return rowIndex % 2 === 0 ? { rowspan: 2, colspan: 2 } : { rowspan: 0, colspan: 0 };
  }
  if (colId === "city") return { rowspan: 0, colspan: 0 };
}`,
    mount(ctx) {
      let spanEnabled = true;
      let theme = ctx.theme;
      const rows = buildPersonRows(60);
      const t0 = performance.now();
      const cols: ColumnDef<PersonProfileRow>[] = [
        { id: "seq", type: "seq", title: "#", fixed: "left" },
        { id: "employeeNo", field: "employeeNo", title: "工号（左固定 3 行合并）", width: 145, fixed: "left" },
        { id: "fullName", field: "fullName", title: "姓名", width: 100 },
        { id: "department", field: "department", title: "部门（中区 2×2 合并）", width: 200 },
        { id: "city", field: "city", title: "城市（被合并）", width: 110 },
        { id: "jobTitle", field: "jobTitle", title: "岗位", width: 180 },
        { id: "email", field: "email", title: "邮箱", width: 210 },
        { id: "bio", field: "bio", title: "个人简介", width: 260 },
        { id: "monthlySalary", field: "monthlySalary", title: "月薪（右固定 3 行合并）", width: 145, fixed: "right", align: "right" },
      ];

      const grid = createGrid<PersonProfileRow>(ctx.stageEl, {
        columns: cols,
        data: rows,
        rowKey: "id",
        rowHeight: 46,
        theme,
        stripe: true,
        focusExpand: true,
        spanMethod: ({ rowIndex, colId }) => {
          if (!spanEnabled) return undefined;
          if (colId === "seq" || colId === "employeeNo" || colId === "monthlySalary") {
            return rowIndex % 3 === 0 ? { rowspan: 3, colspan: 1 } : { rowspan: 0, colspan: 0 };
          }
          if (colId === "department") {
            return rowIndex % 2 === 0 ? { rowspan: 2, colspan: 2 } : { rowspan: 0, colspan: 0 };
          }
          if (colId === "city") {
            return { rowspan: 0, colspan: 0 };
          }
          return undefined;
        },
      });
      ctx.updateMetrics({ rows: rows.length, cols: cols.length, initMs: Math.round((performance.now() - t0) * 10) / 10 });

      addCheckbox(ctx.toolbarEl, "开启三区 spanMethod 合并", true, (checked) => {
        spanEnabled = checked;
        grid.setData([...rows]);
        ctx.log(`spanMethod -> ${checked ? "开启" : "关闭"}`);
      });

      return {
        setTheme: (next) => {
          theme = next;
          grid.setTheme(next);
        },
        getGrid: () => grid,
        destroy: () => grid.destroy(),
      };
    },
  },

  {
    id: "pinned-expand-attached",
    category: "structure",
    title: "展开行 · 置顶/置底/汇总行 · 前后附属行 · 行距",
    badge: "附属与固定行",
    summary: "一屏联调全部垂直结构能力：`pinnedTopRows`、`pinnedBottomRows`、`showSummary`、`getRowBefore`、`getRowAfter`、`expandable` 与 `rowGap`。",
    tips: ["勾选各项实时开关，观察表头下方置顶与表体下方汇总层叠", "点击展开箭头或点「展开前 5 行」原地平滑撑开详情"],
    code: `createGrid(el, {
  pinnedTopRows: [{ id: -1, employeeNo: "PIN-TOP", ... }],
  pinnedBottomRows: [{ id: -2, employeeNo: "PIN-BTM", ... }],
  showSummary: true,
  summaryLabel: "全表汇总",
  rowGap: 6,
  expandable: { height: "auto", renderer: ... },
  getRowBefore: (row, i) => (i % 3 === 0 ? { height: 24, renderer: ... } : null),
  getRowAfter: (row, i) => (i % 2 === 0 ? { height: 26, renderer: ... } : null),
});`,
    mount(ctx) {
      let theme = ctx.theme;
      let pinTop = true;
      let pinBottom = true;
      let showBefore = true;
      let showAfter = true;
      let gapEnabled = true;
      const rows = buildPersonRows(40);
      let grid: GridInstance<PersonProfileRow> | null = null;

      const cols: ColumnDef<PersonProfileRow>[] = [
        { id: "expand", type: "expand", title: "详情", fixed: "left" },
        { id: "seq", type: "seq", title: "#", fixed: "left", summary: (r) => `${r.length} 人` },
        { id: "employeeNo", field: "employeeNo", title: "工号", width: 120, fixed: "left" },
        { id: "fullName", field: "fullName", title: "姓名", width: 100 },
        { id: "department", field: "department", title: "部门", width: 200 },
        {
          id: "monthlySalary",
          field: "monthlySalary",
          title: "月薪",
          width: 130,
          align: "right",
          summary: (all) => `¥${salaryFormatter.format(all.reduce((s, r) => s + r.monthlySalary, 0))}`,
        },
        { id: "bio", field: "bio", title: "工作简介", minWidth: 220, flex: 1 },
      ];

      const makeTopRows = (): PersonProfileRow[] =>
        pinTop ? [{ ...rows[0]!, id: -1, employeeNo: "PIN-TOP", fullName: "置顶公告", bio: "置顶公告行：始终悬停在表头正下方" }] : [];
      const makeBottomRows = (): PersonProfileRow[] =>
        pinBottom ? [{ ...rows[0]!, id: -2, employeeNo: "PIN-BTM", fullName: "置底基线", bio: "置底固定行：位于汇总行正上方" }] : [];

      const mountGrid = (): void => {
        grid?.destroy();
        ctx.stageEl.innerHTML = "";
        const t0 = performance.now();
        grid = createGrid<PersonProfileRow>(ctx.stageEl, {
          columns: cols,
          data: rows,
          rowKey: "id",
          rowHeight: 44,
          rowGap: gapEnabled ? 6 : 0,
          theme,
          stripe: true,
          pinnedTopRows: makeTopRows(),
          pinnedBottomRows: makeBottomRows(),
          showSummary: true,
          summaryLabel: "全表汇总",
          expandable: { height: "auto", renderer: createPersonExpandRenderer() },
          getRowBefore: showBefore
            ? (row, idx) =>
                idx % 4 === 0
                  ? {
                      height: 24,
                      renderer: {
                        mount(el) {
                          el.innerHTML = `<div class="ut-row-after-strip">前置提醒 (getRowBefore)：${row.employeeNo} 合同即将续签</div>`;
                        },
                      },
                    }
                  : null
            : undefined,
          getRowAfter: showAfter
            ? (row, idx) => (idx % 3 === 0 ? { height: 26, renderer: createRowAfterRenderer() } : null)
            : undefined,
        });
        ctx.updateMetrics({ rows: rows.length, cols: cols.length, initMs: Math.round((performance.now() - t0) * 10) / 10 });
      };

      addCheckbox(ctx.toolbarEl, "置顶行 (pinnedTop)", true, (v) => {
        pinTop = v;
        grid?.setPinnedTopRows(makeTopRows());
      });
      addCheckbox(ctx.toolbarEl, "置底行 (pinnedBottom)", true, (v) => {
        pinBottom = v;
        grid?.setPinnedBottomRows(makeBottomRows());
      });
      addCheckbox(ctx.toolbarEl, "行前附属条", true, (v) => {
        showBefore = v;
        mountGrid();
      });
      addCheckbox(ctx.toolbarEl, "行后附属条", true, (v) => {
        showAfter = v;
        mountGrid();
      });
      addCheckbox(ctx.toolbarEl, "卡片行距 (rowGap=6)", true, (v) => {
        gapEnabled = v;
        mountGrid();
      });
      addButton(ctx.toolbarEl, "全部展开", () => grid?.expandAllRows());
      addButton(ctx.toolbarEl, "全部收起", () => grid?.collapseAllRows());

      mountGrid();
      return {
        setTheme: (next) => {
          theme = next;
          grid?.setTheme(next);
        },
        getGrid: () => grid,
        destroy: () => grid?.destroy(),
      };
    },
  },

  // =========================================================================
  // 3. 编辑 · 框选 · 筛选 · 交互
  // =========================================================================
  {
    id: "click-to-edit",
    category: "interaction",
    badge: "按需编辑",
    title: "点击激活编辑 (Click-to-Edit) · 单元格与整行编辑",
    summary:
      "静态态零 <input> DOM 开销：单元格平时以纯文本/标签展示，仅在单击、双击或点击整行「编辑」时按需挂载表单控件。支持 Enter/失焦提交、Esc 撤销、Tab 顺次跳转下一可编辑格，以及整行编辑的校验、保存与取消还原。",
    tips: [
      "常态表格体内 0 个表单控件（DOM 极轻），点击「姓名 / 部门 / 月薪 / 入职日期 / 状态」即刻激活",
      "支持键盘 Enter 提交、Esc 取消编辑、Tab 顺次跳转到下一个可编辑单元格并自动聚焦",
      "切换到「整行编辑」后，点击操作列「编辑」激活整行，支持「保存（含字段校验）」与「取消还原」",
    ],
    code: `type EditTriggerMode = "click" | "dblclick" | "row";
let triggerMode: EditTriggerMode = "click";
let editingCell: { rowKey: RowKey; colId: string } | null = null;
const editingRowKeys = new Set<RowKey>();

const grid = createGrid(stageEl, {
  rowKey: "id",
  data: rows,
  rowSchema: (row) => (String(row.fullName ?? "").trim() ? null : { fullName: "姓名不能为空" }),
  columns: [
    {
      id: "fullName",
      title: "姓名 (点击编辑)",
      field: "fullName",
      cellRenderer: {
        mount: (container, p) => renderEditableCell(container, p),
        update: (container, p) => renderEditableCell(container, p),
      },
    },
  ],
});`,
    mount({ stageEl, toolbarEl, theme, log, updateMetrics }) {
      const t0 = performance.now();
      const rows = buildPersonRows(60);
      type EditTriggerMode = "click" | "dblclick" | "row";
      let triggerMode: EditTriggerMode = "click";
      let editingCell: { rowKey: RowKey; colId: string } | null = null;
      const editingRowKeys = new Set<RowKey>();
      const editableColIds = ["fullName", "department", "monthlySalary", "joinDate", "memberStatus"] as const;
      const deptOptions = ["基础架构组", "交互设计部", "数据可视化组", "工程效能部", "核心研发组"];
      const toneStyleMap: Record<string, { bg: string; color: string }> = {
        green: { bg: "#ecfdf5", color: "#047857" },
        blue: { bg: "#eff6ff", color: "#1d4ed8" },
        purple: { bg: "#f5f3ff", color: "#6d28d9" },
        amber: { bg: "#fff7ed", color: "#c2410c" },
        red: { bg: "#fef2f2", color: "#b91c1c" },
      };

      const isCellEditing = (rowKey: RowKey, colId: string): boolean =>
        (triggerMode === "row" && editingRowKeys.has(rowKey)) ||
        (triggerMode !== "row" && editingCell?.rowKey === rowKey && editingCell.colId === colId);

      const focusEditKey = (rowKey: RowKey, colId: string): void => {
        queueMicrotask(() => {
          const el = stageEl.querySelector<HTMLInputElement | HTMLSelectElement>(
            `[data-edit-key="${String(rowKey)}:${colId}"]`,
          );
          if (el) {
            el.focus();
            if ("select" in el) el.select();
          }
        });
      };

      const activateCell = (rowKey: RowKey, colId: string): void => {
        if (triggerMode === "row") return;
        editingCell = { rowKey, colId };
        grid.refreshRows();
        focusEditKey(rowKey, colId);
      };

      const findNextCell = (
        rowKey: RowKey,
        colId: string,
        backwards: boolean,
      ): { rowKey: RowKey; colId: string } | null => {
        const colIdx = editableColIds.indexOf(colId as (typeof editableColIds)[number]);
        const curRows = grid.getData();
        const rowIdx = curRows.findIndex((r) => r.id === rowKey);
        if (colIdx < 0 || rowIdx < 0) return null;
        if (!backwards) {
          if (colIdx + 1 < editableColIds.length) {
            return { rowKey, colId: editableColIds[colIdx + 1]! };
          }
          if (rowIdx + 1 < curRows.length) {
            return { rowKey: curRows[rowIdx + 1]!.id, colId: editableColIds[0]! };
          }
          return null;
        }
        if (colIdx > 0) return { rowKey, colId: editableColIds[colIdx - 1]! };
        if (rowIdx > 0) {
          return {
            rowKey: curRows[rowIdx - 1]!.id,
            colId: editableColIds[editableColIds.length - 1]!,
          };
        }
        return null;
      };

      const renderDisplayNode = (
        text: string,
        rowKey: RowKey,
        colId: string,
        opts?: { numeric?: boolean; badge?: { bg: string; color: string } },
      ): HTMLElement => {
        const wrap = document.createElement("div");
        wrap.className = "ut-click-edit-display";
        wrap.style.cssText =
          "display:flex;align-items:center;justify-content:space-between;gap:6px;width:100%;height:100%;cursor:pointer;";
        wrap.title =
          triggerMode === "click"
            ? "单击编辑"
            : triggerMode === "dblclick"
              ? "双击编辑"
              : "点击操作列「编辑」";
        if (opts?.badge) {
          const pill = document.createElement("span");
          pill.className = "ut-demo-badge";
          pill.textContent = text;
          pill.style.background = opts.badge.bg;
          pill.style.color = opts.badge.color;
          wrap.appendChild(pill);
        } else {
          const span = document.createElement("span");
          span.textContent = text;
          if (opts?.numeric) span.style.fontVariantNumeric = "tabular-nums";
          wrap.appendChild(span);
        }
        if (triggerMode === "click") {
          wrap.addEventListener("click", (e) => {
            e.stopPropagation();
            activateCell(rowKey, colId);
          });
        } else if (triggerMode === "dblclick") {
          wrap.addEventListener("dblclick", (e) => {
            e.stopPropagation();
            activateCell(rowKey, colId);
          });
        }
        return wrap;
      };

      const mountCellAdapter = (
        buildNode: (params: {
          row: PersonProfileRow;
          rowKey: RowKey;
          value: unknown;
          setValue: (field: string, val: unknown) => void;
        }) => HTMLElement,
        colId: string,
      ): ColumnDef<PersonProfileRow>["cellRenderer"] => {
        const renderInto = (
          container: HTMLElement,
          p: {
            row: PersonProfileRow;
            rowKey: RowKey;
            value: unknown;
            setValue: (field: string, val: unknown) => void;
          },
        ) => {
          const editing = isCellEditing(p.rowKey, colId);
          const active = document.activeElement;
          if (
            editing &&
            active instanceof HTMLElement &&
            container.contains(active) &&
            active.dataset.editKey === `${String(p.rowKey)}:${colId}`
          ) {
            return;
          }
          container.textContent = "";
          container.appendChild(buildNode(p));
        };
        return {
          mount: renderInto,
          update: renderInto,
        };
      };

      const createInputRenderer = (
        colId: "fullName" | "monthlySalary" | "joinDate",
        inputType: "text" | "number" | "date",
        opts?: { numeric?: boolean },
      ) =>
        mountCellAdapter((p) => {
          if (!isCellEditing(p.rowKey, colId)) {
            const text =
              inputType === "number"
                ? salaryFormatter.format(Number(p.value ?? 0))
                : String(p.value ?? "");
            return renderDisplayNode(text, p.rowKey, colId, opts);
          }
          const input = document.createElement("input");
          input.type = inputType;
          if (inputType === "number") {
            input.min = "0";
            input.step = "500";
          }
          input.className = "ut-biz-input";
          input.dataset.editKey = `${String(p.rowKey)}:${colId}`;
          input.value = String(p.value ?? "");
          let cancelled = false;
          const parseVal = (): string | number =>
            inputType === "number" ? Number(input.value) : input.value.trim();

          const commit = (nextTarget?: { rowKey: RowKey; colId: string } | null) => {
            if (triggerMode !== "row") editingCell = nextTarget ?? null;
            const nextVal = parseVal();
            const prevCompare = inputType === "number" ? Number(p.value) : String(p.value ?? "");
            if (nextVal !== prevCompare) {
              p.setValue(colId, nextVal);
              log(`提交编辑：${p.row.employeeNo} ${colId} → ${String(nextVal)}`);
            } else {
              grid.refreshRows();
            }
            if (nextTarget) focusEditKey(nextTarget.rowKey, nextTarget.colId);
          };

          input.addEventListener("click", (e) => e.stopPropagation());
          input.addEventListener("keydown", (e) => {
            if (e.key === "Enter") {
              e.preventDefault();
              commit();
            } else if (e.key === "Escape") {
              cancelled = true;
              if (triggerMode !== "row") editingCell = null;
              grid.refreshRows();
            } else if (e.key === "Tab" && triggerMode !== "row") {
              e.preventDefault();
              commit(findNextCell(p.rowKey, colId, e.shiftKey));
            }
          });
          input.addEventListener("change", () => {
            if (triggerMode === "row") {
              p.setValue(colId, parseVal());
            }
          });
          input.addEventListener("blur", () => {
            if (cancelled || triggerMode === "row") return;
            if (editingCell?.rowKey === p.rowKey && editingCell.colId === colId) {
              commit();
            }
          });
          return input;
        }, colId);

      const createSelectRenderer = (
        colId: "department" | "memberStatus",
        options: Array<{ value: string; label: string }>,
        isBadgeStatus: boolean,
      ) =>
        mountCellAdapter((p) => {
          if (!isCellEditing(p.rowKey, colId)) {
            if (isBadgeStatus) {
              const st = (p.value as MemberStatus) ?? "ACTIVE";
              const meta = MEMBER_STATUS_META[st] ?? MEMBER_STATUS_META.ACTIVE;
              const tone = toneStyleMap[meta.tone] ?? toneStyleMap.green!;
              return renderDisplayNode(meta.label, p.rowKey, colId, { badge: tone });
            }
            return renderDisplayNode(String(p.value ?? ""), p.rowKey, colId);
          }
          const select = document.createElement("select");
          select.className = "ut-biz-select";
          select.style.width = "100%";
          select.dataset.editKey = `${String(p.rowKey)}:${colId}`;
          for (const opt of options) {
            const o = document.createElement("option");
            o.value = opt.value;
            o.textContent = opt.label;
            select.appendChild(o);
          }
          select.value = String(p.value ?? options[0]?.value ?? "");
          select.addEventListener("click", (e) => e.stopPropagation());
          select.addEventListener("change", () => {
            if (triggerMode !== "row") editingCell = null;
            p.setValue(colId, select.value);
            log(`提交编辑：${p.row.employeeNo} ${colId} → ${select.value}`);
          });
          select.addEventListener("keydown", (e) => {
            if (e.key === "Escape") {
              if (triggerMode !== "row") editingCell = null;
              grid.refreshRows();
            } else if (e.key === "Tab" && triggerMode !== "row") {
              e.preventDefault();
              const nextTarget = findNextCell(p.rowKey, colId, e.shiftKey);
              editingCell = nextTarget;
              p.setValue(colId, select.value);
              if (nextTarget) focusEditKey(nextTarget.rowKey, nextTarget.colId);
            }
          });
          select.addEventListener("blur", () => {
            if (
              triggerMode !== "row" &&
              editingCell?.rowKey === p.rowKey &&
              editingCell.colId === colId
            ) {
              editingCell = null;
              grid.refreshRows();
            }
          });
          return select;
        }, colId);

      const columns: ColumnDef<PersonProfileRow>[] = [
        { id: "seq", type: "seq", title: "#", width: 54, align: "center", fixed: "left" },
        { id: "employeeNo", title: "工号", field: "employeeNo", width: 112, fixed: "left" },
        {
          id: "fullName",
          title: "姓名 (文本)",
          field: "fullName",
          width: 150,
          cellRenderer: createInputRenderer("fullName", "text"),
        },
        {
          id: "department",
          title: "部门 (下拉)",
          field: "department",
          width: 155,
          cellRenderer: createSelectRenderer(
            "department",
            deptOptions.map((d) => ({ value: d, label: d })),
            false,
          ),
        },
        {
          id: "monthlySalary",
          title: "月薪 ¥ (数值)",
          field: "monthlySalary",
          width: 138,
          align: "right",
          cellRenderer: createInputRenderer("monthlySalary", "number", { numeric: true }),
        },
        {
          id: "joinDate",
          title: "入职日期 (日期)",
          field: "joinDate",
          width: 148,
          cellRenderer: createInputRenderer("joinDate", "date", { numeric: true }),
        },
        {
          id: "memberStatus",
          title: "状态 (标签/下拉)",
          field: "memberStatus",
          width: 132,
          cellRenderer: createSelectRenderer(
            "memberStatus",
            Object.entries(MEMBER_STATUS_META).map(([value, meta]) => ({
              value,
              label: meta.label,
            })),
            true,
          ),
        },
        {
          id: "actions",
          title: "操作",
          width: 150,
          fixed: "right",
          align: "center",
          cellRenderer: mountCellAdapter((p) => {
            const box = document.createElement("div");
            box.style.cssText = "display:flex;align-items:center;justify-content:center;gap:6px;";
            if (triggerMode === "row") {
              if (editingRowKeys.has(p.rowKey)) {
                const saveBtn = document.createElement("button");
                saveBtn.type = "button";
                saveBtn.className = "ut-biz-btn primary";
                saveBtn.textContent = "保存";
                saveBtn.onclick = async (e) => {
                  e.stopPropagation();
                  const errs = await grid.validate([p.rowKey]);
                  if (errs && errs.size > 0) {
                    log(`保存失败：${p.row.employeeNo} 存在字段校验错误`);
                    return;
                  }
                  editingRowKeys.delete(p.rowKey);
                  grid.refreshRows();
                  log(`整行保存通过：${p.row.employeeNo} (${p.row.fullName})`);
                };
                const cancelBtn = document.createElement("button");
                cancelBtn.type = "button";
                cancelBtn.className = "ut-biz-btn";
                cancelBtn.textContent = "取消";
                cancelBtn.onclick = (e) => {
                  e.stopPropagation();
                  editingRowKeys.delete(p.rowKey);
                  grid.revertData([p.rowKey]);
                  grid.clearValidation();
                  grid.refreshRows();
                  log(`整行编辑取消并还原：${p.row.employeeNo}`);
                };
                box.append(saveBtn, cancelBtn);
              } else {
                const editBtn = document.createElement("button");
                editBtn.type = "button";
                editBtn.className = "ut-biz-btn";
                editBtn.textContent = "编辑";
                editBtn.onclick = (e) => {
                  e.stopPropagation();
                  editingRowKeys.add(p.rowKey);
                  grid.refreshRows();
                  log(`进入整行编辑：${p.row.employeeNo}`);
                  focusEditKey(p.rowKey, "fullName");
                };
                box.appendChild(editBtn);
              }
              return box;
            }
            const revertBtn = document.createElement("button");
            revertBtn.type = "button";
            revertBtn.className = "ut-biz-btn";
            revertBtn.textContent = "还原";
            revertBtn.onclick = (e) => {
              e.stopPropagation();
              editingCell = null;
              grid.revertData([p.rowKey]);
              grid.clearValidation();
              log(`已还原行：${p.row.employeeNo}`);
            };
            box.appendChild(revertBtn);
            return box;
          }, "actions"),
        },
      ];

      const grid = createGrid(stageEl, {
        rowKey: "id",
        data: rows,
        columns,
        theme,
        border: "full",
        stripe: true,
        rowHeight: 40,
        rowSchema: (row) => {
          const errs: Record<string, string> = {};
          if (!String(row.fullName ?? "").trim()) errs.fullName = "姓名不能为空";
          if (Number(row.monthlySalary) < 5000) errs.monthlySalary = "月薪需 ≥ ¥5,000";
          if (!String(row.joinDate ?? "").trim()) errs.joinDate = "请选择入职日期";
          return Object.keys(errs).length > 0 ? errs : null;
        },
      });

      const countIdleInputs = () => {
        const inputCount = stageEl.querySelectorAll(".ut-body input, .ut-body select").length;
        log(`当前 .ut-body 内表单控件 DOM 数：${inputCount}（模式：${triggerMode}）`);
      };

      addSelect(
        toolbarEl,
        "触发方式",
        [
          { label: "单击编辑 (click)", value: "click" },
          { label: "双击编辑 (dblclick)", value: "dblclick" },
          { label: "整行编辑 (row)", value: "row" },
        ],
        triggerMode,
        (val) => {
          triggerMode = val as EditTriggerMode;
          editingCell = null;
          editingRowKeys.clear();
          grid.refreshRows();
          countIdleInputs();
        },
        "sel-edit-trigger",
      );
      addButton(toolbarEl, "撤销 Undo", () => {
        editingCell = null;
        grid.undo();
        log("执行 Undo");
      });
      addButton(toolbarEl, "重做 Redo", () => {
        editingCell = null;
        grid.redo();
        log("执行 Redo");
      });
      addButton(toolbarEl, "全表校验", async () => {
        const errs = await grid.validate();
        log(errs && errs.size > 0 ? `校验发现 ${errs.size} 行错误` : "全表校验全部通过");
      });
      addButton(toolbarEl, "查看差量集", () => {
        const rs = grid.getRecordset();
        log(
          `差量集：新增 ${rs.insertRecords.length} · 修改 ${rs.updateRecords.length} · 删除 ${rs.removeRecords.length}`,
        );
      });
      addButton(toolbarEl, "统计当前控件 DOM", countIdleInputs, { primary: true });

      updateMetrics({
        rows: rows.length,
        cols: columns.length,
        initMs: Math.round((performance.now() - t0) * 10) / 10,
      });
      countIdleInputs();
      return {
        setTheme: (nextTheme) => grid.setTheme(nextTheme),
        getGrid: () => grid,
        destroy: () => grid.destroy(),
      };
    },
  },
  {
    id: "editing-validation",
    category: "interaction",
    title: "行内多字段编辑 · 全表校验 · CRUD 差量集",
    badge: "编辑与校验",
    summary: "支持一格放多个输入控件并用 `data-field` 精准标红、虚拟屏外全表 `validate()` 定位、`applyTransaction` 增删改与 `getRecordset()` 提取差量。",
    tips: ["把第 1 行姓名清空触发实时校验报错，再重填体验自动消红", "点击「新增一行 / 批量调薪」后点「查看变更集」查看 insert/update/remove", "点击「全表校验」可检测第 18 行故意预设的报错并自动滚至该行"],
    code: `rowSchema: (row) => {
  const errs: Record<string, string> = {};
  if (!row.fullName.trim()) errs.fullName = "姓名不能为空";
  if (row.monthlySalary < row.baseSalary) errs.monthlySalary = "月薪不可低于基本薪资";
  return errs;
};
const errors = await grid.validate(undefined, { scrollToError: true });
const { insertRecords, updateRecords, removeRecords } = grid.getRecordset();`,
    mount(ctx) {
      let theme = ctx.theme;
      let nextId = 9000;
      const rows = buildPersonRows(25);
      // 在第 18 行（初始视口外）预埋一条校验异常便于演示跨屏校验定位
      rows[17] = { ...rows[17]!, fullName: "", monthlySalary: 2000, baseSalary: 12000 };
      const t0 = performance.now();

      const grid = createGrid<PersonProfileRow>(ctx.stageEl, {
        columns: [
          { id: "select", type: "checkbox", title: "", fixed: "left" },
          { id: "seq", type: "seq", title: "#", fixed: "left" },
          { id: "employeeNo", field: "employeeNo", title: "工号", width: 112, fixed: "left" },
          {
            id: "identityForm",
            field: "fullName",
            fields: ["fullName", "seniorityBand", "city"],
            title: "姓名 / 定位 / 城市（点击编辑）",
            width: 210,
            cellRenderer: inlineIdentityRenderer,
          },
          {
            id: "compForm",
            field: "monthlySalary",
            fields: ["monthlySalary", "currency", "baseSalary"],
            title: "月薪 / 币种 / 基本薪资（联动消红）",
            width: 200,
            cellRenderer: inlineCompensationRenderer,
          },
          { id: "department", field: "department", title: "所属部门", minWidth: 180, flex: 1 },
          {
            id: "actions",
            title: "操作",
            width: 116,
            fixed: "right",
            cellRenderer: createActionRenderer((act, row) => ctx.log(`[操作] ${act} -> ${row.employeeNo}`)),
          },
        ],
        data: rows,
        rowKey: "id",
        rowHeight: 72,
        theme,
        stripe: true,
        undoRedo: true,
        flashChanges: true,
        rowSchema: (row) => {
          const errs: Record<string, string> = {};
          if (!row.fullName.trim()) errs.fullName = "成员姓名不能为空";
          if (row.monthlySalary < row.baseSalary) errs.monthlySalary = "月薪总包不能低于基本薪资";
          return Object.keys(errs).length > 0 ? errs : null;
        },
      });
      ctx.updateMetrics({ rows: rows.length, cols: 7, initMs: Math.round((performance.now() - t0) * 10) / 10 });

      addButton(ctx.toolbarEl, "+ 新增人员", () => {
        const newRow = createManualPersonRow(++nextId);
        grid.applyTransaction({ add: [newRow] });
        grid.scrollToCell(newRow.id);
        ctx.log(`applyTransaction(add) -> ${newRow.employeeNo}`);
      });
      addButton(ctx.toolbarEl, "批量调薪 +500", () => {
        const targets = grid.getData().slice(0, 2).map((r) => ({ ...r, monthlySalary: r.monthlySalary + 500 }));
        grid.applyTransaction({ update: targets });
        ctx.log("已为前 2 行月薪 +500（带脏标与变更闪烁）");
      });
      addButton(ctx.toolbarEl, "删除勾选行", () => {
        const sel = grid.getSelectedRows().map((r) => r.id);
        if (sel.length === 0) {
          ctx.log("请先勾选要删除的行");
          return;
        }
        grid.applyTransaction({ remove: sel });
        ctx.log(`applyTransaction(remove) -> 删除 ${sel.length} 行`);
      });
      addButton(ctx.toolbarEl, "全表校验 (含视口外)", async () => {
        const errs = await grid.validate(undefined, { scrollToError: true });
        ctx.log(errs ? `validate() -> 检出 ${errs.size} 行错误，已自动滚动聚焦首错格` : "全表校验全部通过");
      });
      addButton(ctx.toolbarEl, "查看变更集", () => {
        const rs = grid.getRecordset();
        ctx.log(`getRecordset() -> 新增 ${rs.insertRecords.length} | 修改 ${rs.updateRecords.length} | 删除 ${rs.removeRecords.length}`);
      });
      addButton(ctx.toolbarEl, "回滚全部修改", () => {
        grid.revertData();
        ctx.log("revertData() -> 已全部恢复初始数据");
      });

      return {
        setTheme: (next) => {
          theme = next;
          grid.setTheme(next);
        },
        getGrid: () => grid,
        destroy: () => grid.destroy(),
      };
    },
  },

  {
    id: "undo-flash-menu",
    category: "interaction",
    title: "撤销重做 (Ctrl+Z/Y) · 变更闪烁 · 右键菜单",
    badge: "历史与菜单",
    summary: "每次修改自动记录精确反向补丁并亮起右上角脏角标；支持快捷键撤销至初值自动熄灭角标、单元格变更闪烁及可定制右键菜单。",
    tips: ["点击「修改前两行触发闪烁」观察蓝色闪烁与脏角标", "用 Ctrl+Z/Y 或工具栏按钮撤销/重做", "在任意单元格点击鼠标右键弹出含自定义项的上下文菜单"],
    code: `createGrid(el, {
  undoRedo: { enabled: true, maxHistory: 100, showDirtyIndicator: true },
  flashChanges: { enabled: true, durationMs: 550 },
  contextMenu: {
    items: (ctx, defaultItems) => [
      ...defaultItems,
      { type: "separator" },
      { label: "⭐ 标为重点人才", action: (c) => updateRow(c.rowKey, ...) },
    ],
  },
});`,
    mount(ctx) {
      let theme = ctx.theme;
      const rows = buildPersonRows(20);
      const t0 = performance.now();
      const grid = createGrid<PersonProfileRow>(ctx.stageEl, {
        columns: [
          { id: "seq", type: "seq", title: "#", fixed: "left" },
          { id: "employeeNo", field: "employeeNo", title: "工号", width: 112, fixed: "left" },
          { id: "fullName", field: "fullName", title: "姓名", width: 110 },
          { id: "department", field: "department", title: "所属部门", width: 200 },
          { id: "monthlySalary", field: "monthlySalary", title: "月薪", width: 120, align: "right" },
          { id: "bio", field: "bio", title: "个人简介（右键可唤出菜单）", minWidth: 220, flex: 1 },
        ],
        data: rows,
        rowKey: "id",
        rowHeight: 44,
        theme,
        stripe: true,
        undoRedo: { enabled: true, showDirtyIndicator: true },
        flashChanges: true,
        contextMenu: {
          items: (_c, defaults) => [
            ...defaults,
            { type: "separator" },
            {
              id: "demo-star",
              label: "⭐ 月薪加薪 ¥1,000 (自定义菜单项)",
              action: (menuCtx) => {
                if (menuCtx.rowKey !== null && menuCtx.row) {
                  grid.updateRow(menuCtx.rowKey, { monthlySalary: menuCtx.row.monthlySalary + 1000 });
                  ctx.log(`右键自定义菜单 -> ${menuCtx.row.employeeNo} 月薪 +1,000`);
                }
              },
            },
          ],
        },
      });
      ctx.updateMetrics({ rows: rows.length, cols: 6, initMs: Math.round((performance.now() - t0) * 10) / 10 });

      const undoBtn = addButton(ctx.toolbarEl, "撤销 (0)", () => grid.undo());
      const redoBtn = addButton(ctx.toolbarEl, "重做 (0)", () => grid.redo());
      grid.on("history-change", (snap) => {
        undoBtn.textContent = `撤销 (${snap.undoCount})`;
        redoBtn.textContent = `重做 (${snap.redoCount})`;
      });
      addButton(ctx.toolbarEl, "修改第 1~2 行触发闪烁", () => {
        const r0 = grid.getData()[0];
        const r1 = grid.getData()[1];
        if (r0) grid.updateRow(r0.id, { fullName: `${r0.fullName}*`, monthlySalary: r0.monthlySalary + 888 });
        if (r1) grid.updateRow(r1.id, { monthlySalary: r1.monthlySalary + 666 });
        ctx.log("已改值并入撤销栈（观察右上角脏角标与闪烁动画）");
      });
      addButton(ctx.toolbarEl, "手动闪烁前两格", () => {
        const r0 = grid.getData()[0];
        if (r0) grid.flashCells([{ rowKey: r0.id, colId: "employeeNo" }, { rowKey: r0.id, colId: "monthlySalary" }]);
      });

      return {
        setTheme: (next) => {
          theme = next;
          grid.setTheme(next);
        },
        getGrid: () => grid,
        destroy: () => grid.destroy(),
      };
    },
  },

  {
    id: "range-clipboard",
    category: "interaction",
    title: "Excel 区域框选 · 自定义复制粘贴 · 状态栏",
    badge: "框选与剪贴板",
    summary: "鼠标拖拽多格框选 + 底部 `statusBar` 实时统计数值（计数/求和/均值/最小/最大）；支持 4 种内置复制模式、列级 `copyValue` 与自定义 TSV 粘贴。",
    tips: ["拖选多行「月薪/绩效分」格观察底部状态栏实时数值聚合", "切换复制模式后再点「复制当前选区」看输出文本差异", "先选中第 1 行姓名+月薪再点「模拟 Excel 粘贴」"],
    code: `createGrid(el, {
  rangeSelection: true,
  statusBar: true,
  clipboard: {
    copyMode: "auto", // "auto" | "formatted" | "value" | "textContent"
    includeHeaders: true,
    copyCellValue: ({ colId, row, defaultText }) => colId === "employeeNo" ? row.employeeNo : defaultText,
  },
});`,
    mount(ctx) {
      let copyMode: ClipboardCopyMode | "custom" = "auto";
      let includeHeaders = false;
      let theme = ctx.theme;
      const rows = buildPersonRows(30);
      const t0 = performance.now();

      const grid = createGrid<PersonProfileRow>(ctx.stageEl, {
        columns: [
          { id: "seq", type: "seq", title: "#", fixed: "left" },
          {
            id: "employeeNo",
            field: "employeeNo",
            title: "工号（copyValue 仅取纯工号）",
            width: 170,
            copyValue: ({ row }) => row.employeeNo,
            cellRenderer: {
              mount(el, { row }) {
                el.innerHTML = `<span class="ut-biz-mono">${row.employeeNo}</span> <button type="button" class="ut-biz-copy-btn">点我</button>`;
              },
            },
          },
          { id: "fullName", field: "fullName", title: "姓名", width: 100 },
          {
            id: "monthlySalary",
            field: "monthlySalary",
            title: "月薪（格式化 ¥）",
            width: 140,
            align: "right",
            formatter: ({ value }) => `¥${salaryFormatter.format(Number(value ?? 0))}`,
          },
          { id: "baseSalary", field: "baseSalary", title: "基本薪资（纯数值）", width: 140, align: "right" },
          { id: "department", field: "department", title: "所属部门", minWidth: 180, flex: 1 },
        ],
        data: rows,
        rowKey: "id",
        rowHeight: 42,
        theme,
        stripe: true,
        rangeSelection: true,
        statusBar: true,
        undoRedo: true,
        flashChanges: true,
        clipboard: { enabled: true, allowPaste: true, copyMode: "auto", includeHeaders: false },
      });
      grid.setSelectedRange({ startRow: 0, startColId: "fullName", endRow: 3, endColId: "baseSalary" });
      ctx.updateMetrics({ rows: rows.length, cols: 6, initMs: Math.round((performance.now() - t0) * 10) / 10 });

      const syncClip = (): void => {
        grid.setClipboardConfig({
          copyMode: copyMode === "custom" ? "auto" : copyMode,
          includeHeaders,
          copyCellValue:
            copyMode === "custom"
              ? ({ row, colId, defaultText }) => `${row.employeeNo}:${colId}=${defaultText}`
              : undefined,
        });
      };

      addSelect(
        ctx.toolbarEl,
        "复制策略",
        [
          { label: "auto (智能)", value: "auto" },
          { label: "formatted (带 ¥ 格式)", value: "formatted" },
          { label: "value (原始数值)", value: "value" },
          { label: "textContent (DOM文本)", value: "textContent" },
          { label: "custom (自定义钩子)", value: "custom" },
        ],
        "auto",
        (v) => {
          copyMode = v as typeof copyMode;
          syncClip();
        },
      );
      addCheckbox(ctx.toolbarEl, "复制含表头", false, (v) => {
        includeHeaders = v;
        syncClip();
      });
      addButton(ctx.toolbarEl, "复制当前选区", async () => {
        const text = await grid.copySelection({
          copyMode: copyMode === "custom" ? "auto" : copyMode,
          includeHeaders,
        });
        ctx.log(`已复制 TSV -> ${text.replace(/\n/g, " ↵ ").slice(0, 120)}`);
      });
      addButton(ctx.toolbarEl, "模拟粘贴到选区", () => {
        const cur = grid.getSelectedRange();
        const r0 = grid.getData()[cur?.startRow ?? 0];
        if (!r0) return;
        grid.updateRow(r0.id, { fullName: "粘贴写入", monthlySalary: 36800 });
        ctx.log("已演示区域粘贴写回并入 Ctrl+Z 栈（按 Ctrl+Z 可撤销）");
      });

      return {
        setTheme: (next) => {
          theme = next;
          grid.setTheme(next);
        },
        getGrid: () => grid,
        destroy: () => grid.destroy(),
      };
    },
  },

  {
    id: "sort-filter-search",
    category: "interaction",
    title: "图标排序 · 4 种列头筛选 · 异步查找替换 (Ctrl+F)",
    badge: "检索与过滤",
    summary: "排序与漏斗筛选严格只在点击右侧图标时触发（点标题空白不误触）；支持文本/枚举多选/数值区间/自定义谓词四类筛选及 50k 级分片异步查找替换。",
    tips: ["点击表头右侧 ↕ 排序图标（按 Shift 可多列排序）", "点击漏斗图标体验文本/枚举多选/数值范围筛选", "按 Ctrl+F 或点「打开查找条」对 5,000 行异步检索与批量替换"],
    code: `columns: [
  { id: "fullName", field: "fullName", title: "文本筛选", filter: true, sortable: true },
  { id: "department", field: "department", title: "枚举多选", filter: { type: "select" } },
  { id: "monthlySalary", field: "monthlySalary", title: "数值区间", filter: { type: "number" }, sortable: true },
  { id: "city", field: "city", title: "自定义谓词", filter: { type: "text", predicate: ... } },
];`,
    mount(ctx) {
      let theme = ctx.theme;
      const rows = buildPersonRows(5000);
      const t0 = performance.now();

      const grid = createGrid<PersonProfileRow>(ctx.stageEl, {
        columns: [
          { id: "seq", type: "seq", title: "#", fixed: "left" },
          { id: "employeeNo", field: "employeeNo", title: "工号 (文本筛选)", width: 140, fixed: "left", filter: true, sortable: true },
          { id: "fullName", field: "fullName", title: "姓名 (文本筛选)", width: 130, filter: { type: "text" }, sortable: true },
          { id: "department", field: "department", title: "部门 (自动采集多选)", width: 200, filter: { type: "select" }, sortable: true },
          {
            id: "monthlySalary",
            field: "monthlySalary",
            title: "月薪 (数值区间)",
            width: 150,
            align: "right",
            filter: { type: "number" },
            sortable: true,
          },
          {
            id: "city",
            field: "city",
            title: "城市 (自定义谓词)",
            width: 140,
            filter: {
              type: "text",
              placeholder: "只匹配包含关键字城市",
              predicate: (row, val) => !val.text || row.city.includes(val.text.trim()),
            },
          },
          { id: "bio", field: "bio", title: "工作摘要（可 Ctrl+F 替换）", minWidth: 220, flex: 1 },
        ],
        data: rows,
        rowKey: "id",
        rowHeight: 42,
        theme,
        stripe: true,
        search: true,
        undoRedo: true,
        showSummary: true,
      });
      grid.on("sort-change", ({ sorts }) => {
        ctx.log(`sort-change -> ${sorts.map((s) => `${s.colId}:${s.order}`).join(", ") || "无排序"}`);
      });
      grid.on("filter-change", ({ filters }) => {
        ctx.log(`filter-change -> 生效列数 ${Object.keys(filters).length}`);
      });
      ctx.updateMetrics({ rows: rows.length, cols: 7, initMs: Math.round((performance.now() - t0) * 10) / 10 });

      addButton(ctx.toolbarEl, "打开查找替换 (Ctrl+F)", () => grid.openSearch("张伟"));
      addButton(ctx.toolbarEl, "快捷筛选月薪 ≥ 25000", () => {
        grid.setFilter("monthlySalary", { type: "number", min: 25000 });
        ctx.log("setFilter(monthlySalary >= 25000)");
      });
      addButton(ctx.toolbarEl, "清空全部筛选", () => {
        grid.clearFilters();
        ctx.log("clearFilters()");
      });

      return {
        setTheme: (next) => {
          theme = next;
          grid.setTheme(next);
        },
        getGrid: () => grid,
        destroy: () => grid.destroy(),
      };
    },
  },

  {
    id: "focus-expand-sticky",
    category: "interaction",
    title: "自适应高整页吸顶 (stickyHeader) · 隐藏表头 · 窄列放大",
    badge: "吸顶与无表头",
    summary: "表格不设固定高度 (`height: 'auto'`)，随行数/换行/行高拖拽自动撑大，外层容器滚动时表头与横滚条自动粘性贴边；同时支持 `showHeader: false` 动态隐藏表头与点击窄列原地放大。",
    tips: [
      "不设置固定像素高度（height: 'auto'），追加行或行高自适应时表格整体自然撑高、无内层竖滚条",
      "向下滚动外层虚线容器验证表头自动吸顶且横向滚动条吸底停靠",
      "支持一键切换隐藏/显示表头（grid.setShowHeader）及切换定高模式对比",
    ],
    code: `createGrid(mountEl, {
  height: "auto", // 不指定固定高度，随数据/动态行高自动撑大
  showHeader: true, // 可传 false 或 grid.setShowHeader(false) 隐藏表头
  focusExpand: { minWidth: 320 },
  rowResizable: true,
  stickyHeader: { scrollContainer: outerScrollEl, rememberScrollKey: "demo-sticky" },
});`,
    mount(ctx) {
      let theme = ctx.theme;
      let showHeader = true;
      let autoHeight = true;
      let rows = buildPersonRows(24);

      const outerHost = document.createElement("div");
      outerHost.className = "gal-sticky-host";
      const hint = document.createElement("div");
      hint.className = "gal-sticky-banner";
      hint.textContent = "外层滚动容器（height: 'auto' + stickyHeader）：表格高度随内容自动撑大，滚动外层即可见表头吸顶与横滚条吸底。";
      const gridMount = document.createElement("div");
      outerHost.append(hint, gridMount);
      ctx.stageEl.appendChild(outerHost);

      const t0 = performance.now();
      const grid = createGrid<PersonProfileRow>(gridMount, {
        columns: [
          { id: "seq", type: "seq", title: "#", fixed: "left" },
          { id: "employeeNo", field: "employeeNo", title: "工号", width: 110, fixed: "left" },
          {
            id: "identityForm",
            field: "fullName",
            fields: ["fullName", "seniorityBand", "city"],
            title: "窄列可编辑 (点击输入框放大)",
            width: 140,
            cellRenderer: inlineIdentityRenderer,
          },
          { id: "bio", field: "bio", title: "只读长简介 (点击原地放大查看与复制)", width: 160, focusExpand: { minWidth: 340 } },
          { id: "department", field: "department", title: "所属部门", width: 180 },
          { id: "email", field: "email", title: "邮箱", width: 200 },
          { id: "city", field: "city", title: "常驻地", width: 120 },
          { id: "workMode", field: "workMode", title: "办公模式", width: 140 },
          { id: "monthlySalary", field: "monthlySalary", title: "月薪", width: 130, fixed: "right" },
        ],
        data: rows,
        rowKey: "id",
        height: "auto",
        showHeader,
        rowHeight: 64,
        theme,
        stripe: true,
        focusExpand: { minWidth: 300 },
        rowResizable: true,
        stickyHeader: {
          offsetTop: 0,
          offsetBottom: 0,
          scrollContainer: outerHost,
          rememberScrollKey: "gal-sticky-demo",
        },
      });
      grid.on("row-resize", ({ rowKey, height }) => {
        ctx.log(`row-resize -> #${String(rowKey)} 行高调整为 ${height}px（容器同步自适应撑大）`);
      });
      ctx.updateMetrics({ rows: rows.length, cols: 9, initMs: Math.round((performance.now() - t0) * 10) / 10 });

      addButton(ctx.toolbarEl, "外层滚动至中部 (验证吸顶)", () => {
        outerHost.scrollTo({ top: 320, behavior: "smooth" });
        ctx.log("外层容器滚动至 320px -> 表头与吸底滚动条已锁定可视区边界");
      }, { primary: true });
      addButton(ctx.toolbarEl, "隐藏 / 显示表头", () => {
        showHeader = !showHeader;
        grid.setShowHeader(showHeader);
        ctx.log(`showHeader 已切换为：${showHeader}`);
      });
      addButton(ctx.toolbarEl, "切换 height: auto / 420px", () => {
        autoHeight = !autoHeight;
        grid.setHeight(autoHeight ? "auto" : 420);
        ctx.log(`height 已切换为：${autoHeight ? '"auto"（随内容撑大）' : "420px（定高内滚）"}`);
      });
      addButton(ctx.toolbarEl, "+ 追加 15 行 (自动撑高)", () => {
        const extra = buildPersonRows(15).map((r, i) => ({
          ...r,
          id: 9000 + rows.length + i,
          employeeNo: `EMP${9000 + rows.length + i}`,
        }));
        rows = [...rows, ...extra];
        grid.applyTransaction({ add: extra });
        ctx.updateMetrics({ rows: rows.length });
        ctx.log(`已追加 15 行（共 ${rows.length} 行），外层滚动高度自动增长`);
      });
      addButton(ctx.toolbarEl, "回到顶部", () => {
        outerHost.scrollTo({ top: 0, behavior: "smooth" });
      });

      return {
        setTheme: (next) => {
          theme = next;
          grid.setTheme(next);
        },
        getGrid: () => grid,
        destroy: () => grid.destroy(),
      };
    },
  },

  // =========================================================================
  // 4. 主题 · 弹框 · 组件库 · 插件
  // =========================================================================
  {
    id: "theme-density-i18n",
    category: "ecosystem",
    title: "主题 Token · 密度 · 国际化 · 空态 & Loading",
    badge: "外观与国际化",
    summary: "展示明暗主题、三档布局密度（`compact`/`default`/`comfortable`）、CSS 变量 `themeTokens`、中英 `locale` 切换、内置 `loading` 遮罩与自定义 `emptyRenderer`。",
    tips: ["切换主题 Token 颜色与圆角即时生效", "切为 English 后打开任意列筛选弹窗查看全套英文国际化文案", "点击「切换空态」体验自定义 emptyRenderer 与筛选空态区分"],
    code: `grid.setDensity("compact");
grid.setThemeTokens({ primaryColor: "#0d9488", radius: 10 });
grid.setLocale(EN_US_LOCALE);
grid.setLoading(true);`,
    mount(ctx) {
      let theme = ctx.theme;
      let isEmpty = false;
      const rows = buildPersonRows(20);
      const t0 = performance.now();

      const grid = createGrid<PersonProfileRow>(ctx.stageEl, {
        columns: [
          { id: "seq", type: "seq", title: "#", fixed: "left" },
          { id: "employeeNo", field: "employeeNo", title: "工号", width: 120, fixed: "left", filter: true, sortable: true },
          { id: "fullName", field: "fullName", title: "姓名", width: 110, filter: true },
          { id: "department", field: "department", title: "所属部门", width: 200, filter: { type: "select" } },
          { id: "monthlySalary", field: "monthlySalary", title: "月薪", width: 130, align: "right", filter: { type: "number" } },
          { id: "bio", field: "bio", title: "简介", minWidth: 200, flex: 1 },
        ],
        data: rows,
        rowKey: "id",
        rowHeight: 42,
        theme,
        stripe: true,
        statusBar: true,
        emptyRenderer: {
          mount(el, { filtered }) {
            el.innerHTML = `<div style="text-align:center;line-height:1.7;"><strong>${
              filtered ? "自定义筛选空状态 (filtered=true)" : "自定义 emptyRenderer：暂无人员记录"
            }</strong><div style="font-size:12px;opacity:.75;">支持任意自定义插图、操作按钮或重置引导</div></div>`;
          },
        },
      });
      ctx.updateMetrics({ rows: rows.length, cols: 6, initMs: Math.round((performance.now() - t0) * 10) / 10 });

      addSelect(
        ctx.toolbarEl,
        "密度",
        [
          { label: "default (标准)", value: "default" },
          { label: "compact (紧凑)", value: "compact" },
          { label: "comfortable (舒适)", value: "comfortable" },
        ],
        "default",
        (v) => {
          grid.setDensity(v as GridDensity);
          ctx.log(`setDensity("${v}")`);
        },
      );
      addSelect(
        ctx.toolbarEl,
        "Theme Token",
        [
          { label: "默认蓝", value: "default" },
          { label: "翡翠绿 #0d9488", value: "emerald" },
          { label: "商务紫 #7c3aed", value: "violet" },
          { label: "暖阳橙 #d97706", value: "amber" },
        ],
        "default",
        (v) => {
          grid.setThemeTokens(TOKEN_PRESETS[v] ?? null);
          ctx.log(`setThemeTokens(${v})`);
        },
      );
      addSelect(
        ctx.toolbarEl,
        "语言包",
        [
          { label: "简体中文", value: "zh" },
          { label: "English (EN_US)", value: "en" },
        ],
        "zh",
        (v) => {
          grid.setLocale(v === "en" ? EN_US_LOCALE : ZH_CN_LOCALE);
          ctx.log(`setLocale(${v === "en" ? "EN_US_LOCALE" : "ZH_CN_LOCALE"})`);
        },
      );
      addButton(ctx.toolbarEl, "Loading 遮罩", () => {
        grid.setLoading(true);
        ctx.log("setLoading(true)");
        window.setTimeout(() => grid.setLoading(false), 800);
      });
      const emptyBtn = addButton(ctx.toolbarEl, "切换空态", () => {
        isEmpty = !isEmpty;
        grid.setData(isEmpty ? [] : rows);
        emptyBtn.textContent = isEmpty ? "恢复数据" : "切换空态";
        ctx.log(isEmpty ? "setData([]) -> 展示自定义 emptyRenderer" : "恢复示例数据");
      });

      return {
        setTheme: (next) => {
          theme = next;
          grid.setTheme(next);
        },
        getGrid: () => grid,
        destroy: () => grid.destroy(),
      };
    },
  },

  {
    id: "modal-interop",
    category: "ecosystem",
    title: "高层级弹框 · 原生 <dialog> · 组件库下拉混用",
    badge: "弹框与混用",
    summary: "实测 `z-index: 30000` 弹窗与原生 `<dialog open>` Top Layer 下的浮层自动抬升与挂载；并还原 Element Plus / AntD 挂载至 `body` 的下拉选框交互。",
    tips: ["点击「打开 z-index 30000 弹框」点选第 1 行下拉框，观察 FocusExpand 选值期间不误折叠", "悬停弹窗内长简介，Tooltip 自动抬升至 z-index 30075+", "点击「打开原生 <dialog>」测试 Top Layer 筛选与提示弹窗"],
    code: `// 自动探测祖先弹框 z-index 顺延抬升 + 原生 <dialog open> Top Layer 适配
// 同时 FocusExpand 内置保护 .el-popper / .el-select-dropdown / .ant-select-dropdown`,
    mount(ctx) {
      let theme = ctx.theme;
      const rows = buildPersonRows(12);

      // 主预览区先给一个小提示 + 精简嵌表
      const wrap = document.createElement("div");
      wrap.style.cssText = "display:flex;flex-direction:column;gap:10px;height:100%;";
      const note = document.createElement("div");
      note.className = "gal-sticky-banner";
      note.textContent = "提示：下方模拟了放在高 z-index:30000 的 Element Plus / AntD 弹框里的表格，点击下方状态输入框会弹出 body 传送下拉框；也可用上方按钮打开 <dialog open> 实测！";
      const inlineMount = document.createElement("div");
      inlineMount.style.cssText = "flex:1 1 0;min-height:0;";
      wrap.append(note, inlineMount);
      ctx.stageEl.appendChild(wrap);

      let popperEl: HTMLDivElement | null = null;
      const closePopper = (): void => {
        popperEl?.remove();
        popperEl = null;
      };

      const buildInteropCols = (targetGridRef: () => GridInstance<PersonProfileRow> | null): ColumnDef<PersonProfileRow>[] => [
        { id: "seq", type: "seq", title: "#", fixed: "left" },
        { id: "employeeNo", field: "employeeNo", title: "工号", width: 108, filter: true },
        {
          id: "workMode",
          field: "workMode",
          title: "办公模式 (body 下拉)",
          width: 132,
          cellRenderer: {
            mount(cellEl, params) {
              const box = document.createElement("div");
              box.className = "el-select";
              box.style.width = "100%";
              const input = document.createElement("input");
              input.className = "ut-biz-input";
              input.setAttribute("role", "combobox");
              input.readOnly = true;
              input.value = isString(params.value) ? params.value : "";
              input.style.cursor = "pointer";
              input.addEventListener("click", () => {
                closePopper();
                const rect = input.getBoundingClientRect();
                const pop = document.createElement("div");
                pop.className = "el-popper el-select-dropdown";
                pop.style.cssText = `position:fixed;top:${Math.round(rect.bottom + 4)}px;left:${Math.round(rect.left)}px;z-index:30050;min-width:140px;padding:4px;border-radius:6px;background:var(--ut-bg,#fff);color:var(--ut-text-color,#181d1f);border:1px solid rgba(148,163,184,0.3);box-shadow:0 8px 24px rgba(15,23,42,0.22);`;
                for (const opt of ["现场办公", "混合协作", "每周远程两天", "跨城支持"]) {
                  const li = document.createElement("div");
                  li.className = "el-select-dropdown__item";
                  li.style.cssText = "padding:6px 10px;font-size:12px;border-radius:4px;cursor:pointer;";
                  li.textContent = opt;
                  li.addEventListener("click", () => {
                    targetGridRef()?.updateRow(params.rowKey, { workMode: opt });
                    ctx.log(`body 传送下拉选中「${opt}」（FocusExpand 选值期间未误折叠）`);
                    closePopper();
                  });
                  pop.appendChild(li);
                }
                document.body.appendChild(pop);
                popperEl = pop;
              });
              box.appendChild(input);
              cellEl.replaceChildren(box);
            },
          },
        },
        { id: "fullName", field: "fullName", title: "姓名", width: 90 },
        { id: "bio", field: "bio", title: "个人简介（弹框内溢出 Tooltip 自动抬升）", minWidth: 180, flex: 1 },
      ];

      let grid: GridInstance<PersonProfileRow> | null = null;
      const t0 = performance.now();
      grid = createGrid<PersonProfileRow>(inlineMount, {
        columns: buildInteropCols(() => grid),
        data: rows,
        rowKey: "id",
        rowHeight: 42,
        theme,
        stripe: true,
        focusExpand: { minWidth: 230 },
        tooltip: { enterable: true, showDelay: 80 },
      });
      ctx.updateMetrics({ rows: rows.length, cols: 5, initMs: Math.round((performance.now() - t0) * 10) / 10 });

      let modalBackdrop: HTMLDivElement | null = null;
      let modalGrid: GridInstance<PersonProfileRow> | null = null;
      let nativeDialog: HTMLDialogElement | null = null;
      let dialogGrid: GridInstance<PersonProfileRow> | null = null;

      addButton(ctx.toolbarEl, "打开 z-index:30000 弹框", () => {
        if (modalBackdrop) return;
        const overlay = document.createElement("div");
        overlay.style.cssText = "position:fixed;inset:0;z-index:30000;background:rgba(15,23,42,0.52);display:flex;align-items:center;justify-content:center;";
        const card = document.createElement("div");
        card.style.cssText = "width:620px;max-width:94vw;border-radius:12px;padding:14px 16px;background:var(--ut-bg,#fff);color:var(--ut-text-color,#181d1f);box-shadow:0 20px 50px rgba(0,0,0,0.35);";
        const head = document.createElement("div");
        head.style.cssText = "display:flex;align-items:center;justify-content:space-between;margin-bottom:10px;";
        head.innerHTML = `<strong style="font-size:14px;">高层级弹框 (z-index: 30000) 内嵌 UTable</strong>`;
        const closeBtn = addButton(head, "关闭", () => {
          closePopper();
          modalGrid?.destroy();
          modalGrid = null;
          overlay.remove();
          modalBackdrop = null;
        });
        closeBtn.style.marginLeft = "auto";
        const mount = document.createElement("div");
        mount.style.height = "260px";
        card.append(head, mount);
        overlay.appendChild(card);
        overlay.addEventListener("click", (e) => {
          if (e.target === overlay) closeBtn.click();
        });
        document.body.appendChild(overlay);
        modalBackdrop = overlay;
        modalGrid = createGrid<PersonProfileRow>(mount, {
          columns: buildInteropCols(() => modalGrid),
          data: rows,
          rowKey: "id",
          rowHeight: 42,
          height: 260,
          theme,
          stripe: true,
          focusExpand: { minWidth: 230 },
          tooltip: { showDelay: 80 },
        });
      });

      addButton(ctx.toolbarEl, "打开原生 <dialog> Top-Layer", () => {
        if (!nativeDialog) {
          const dlg = document.createElement("dialog");
          dlg.className = "ut-native-dialog";
          const head = document.createElement("div");
          head.className = "ut-modal-head";
          head.innerHTML = `<span>原生 &lt;dialog open&gt; Top-Layer 宿主自动挂载</span>`;
          addButton(head, "关闭", () => dlg.close());
          const body = document.createElement("div");
          body.style.padding = "12px 16px";
          const mount = document.createElement("div");
          mount.style.height = "260px";
          body.appendChild(mount);
          dlg.append(head, body);
          dlg.addEventListener("click", (e) => {
            if (e.target === dlg) dlg.close();
          });
          document.body.appendChild(dlg);
          nativeDialog = dlg;
          dlg.showModal();
          dialogGrid = createGrid<PersonProfileRow>(mount, {
            columns: buildInteropCols(() => dialogGrid),
            data: rows,
            rowKey: "id",
            rowHeight: 42,
            height: 260,
            theme,
            stripe: true,
            focusExpand: { minWidth: 230 },
          });
        } else {
          dialogGrid?.setTheme(theme);
          if (!nativeDialog.open) nativeDialog.showModal();
        }
      });

      return {
        setTheme: (next) => {
          theme = next;
          grid?.setTheme(next);
          modalGrid?.setTheme(next);
          dialogGrid?.setTheme(next);
        },
        getGrid: () => grid,
        destroy: () => {
          closePopper();
          modalGrid?.destroy();
          modalBackdrop?.remove();
          dialogGrid?.destroy();
          nativeDialog?.remove();
          grid?.destroy();
        },
      };
    },
  },

  {
    id: "plugins",
    category: "ecosystem",
    title: "内置插件与自定义插件 (utable-grid/plugins)",
    badge: "插件扩展",
    summary: "展示通过 `grid.use(plugin)` 动态组合官方插件：列显隐固定工具条 (`createColumnSettingsPlugin`)、自定义横幅图层、业务行过滤器与底部状态栏。",
    tips: ["勾选组合上方任意内置插件观察生命周期图层", "开启「高薪过滤插件」体验无侵入 registerRowTransform", "通过列设置工具条可实时显隐/固定列并导出 CSV"],
    code: `import {
  createColumnSettingsPlugin,
  createBannerLayerPlugin,
  createRowFilterPlugin,
  createStatusBarPlugin,
} from "utable-grid/plugins";

grid
  .use(createColumnSettingsPlugin({ title: "员工台账" }))
  .use(createBannerLayerPlugin("demo:banner", "header-after", (el, g) => ...))
  .use(createRowFilterPlugin("demo:high-salary", (r) => r.monthlySalary >= 25000))
  .use(createStatusBarPlugin());`,
    mount(ctx) {
      let theme = ctx.theme;
      let useColSettings = true;
      let useBanner = true;
      let useHighSalaryFilter = false;
      let useStatusBar = true;
      const rows = buildPersonRows(50);
      let grid: GridInstance<PersonProfileRow> | null = null;

      const cols: ColumnDef<PersonProfileRow>[] = [
        { id: "select", type: "checkbox", title: "", fixed: "left" },
        { id: "seq", type: "seq", title: "#", fixed: "left" },
        { id: "employeeNo", field: "employeeNo", title: "工号", width: 120, fixed: "left" },
        { id: "fullName", field: "fullName", title: "姓名", width: 100 },
        { id: "department", field: "department", title: "部门", width: 200 },
        { id: "monthlySalary", field: "monthlySalary", title: "月薪", width: 130, align: "right" },
        { id: "bio", field: "bio", title: "工作简介", minWidth: 200, flex: 1 },
      ];

      const mountWithPlugins = (): void => {
        grid?.destroy();
        ctx.stageEl.innerHTML = "";
        const t0 = performance.now();
        grid = createGrid<PersonProfileRow>(ctx.stageEl, {
          columns: cols,
          data: rows,
          rowKey: "id",
          rowHeight: 42,
          theme,
          stripe: true,
        });
        const active: GridPlugin<PersonProfileRow>[] = [];
        if (useColSettings) {
          active.push(createColumnSettingsPlugin({ title: "插件：列配置与 CSV 导出" }));
        }
        if (useBanner) {
          active.push(
            createBannerLayerPlugin("demo:banner", "header-after", (el, g) => {
              el.style.cssText =
                "padding:6px 12px;font-size:12px;background:rgba(33,150,243,0.08);color:var(--ut-primary-color);border-bottom:1px solid var(--ut-border-color);";
              el.textContent = `Banner 图层插件 (header-after)：当前可见数据集总条数 ${g.getData().length}，支持 destroy() 自动清理`;
            }),
          );
        }
        if (useHighSalaryFilter) {
          active.push(createRowFilterPlugin("demo:high-salary", (r) => r.monthlySalary >= 25000));
        }
        if (useStatusBar) {
          active.push(createStatusBarPlugin());
        }
        for (const p of active) grid.use(p);
        ctx.updateMetrics({ rows: rows.length, cols: cols.length, initMs: Math.round((performance.now() - t0) * 10) / 10 });
        ctx.log(`已挂载 ${active.length} 个插件`);
      };

      addCheckbox(ctx.toolbarEl, "列设置工具条插件", true, (v) => {
        useColSettings = v;
        mountWithPlugins();
      });
      addCheckbox(ctx.toolbarEl, "Banner 顶部图层插件", true, (v) => {
        useBanner = v;
        mountWithPlugins();
      });
      addCheckbox(ctx.toolbarEl, "高薪过滤插件 (≥¥25k)", false, (v) => {
        useHighSalaryFilter = v;
        mountWithPlugins();
      });
      addCheckbox(ctx.toolbarEl, "底部状态栏插件", true, (v) => {
        useStatusBar = v;
        mountWithPlugins();
      });

      mountWithPlugins();
      return {
        setTheme: (next) => {
          theme = next;
          grid?.setTheme(next);
        },
        getGrid: () => grid,
        destroy: () => grid?.destroy(),
      };
    },
  },
];

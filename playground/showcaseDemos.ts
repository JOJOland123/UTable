import { createGrid, getPopupHost } from "../src";
import { isString } from "../src/core";
import type {
  ClipboardCopyMode,
  ColumnDef,
  GridInstance,
  GridPlugin,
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
  addButton,
  addCheckbox,
  addSelect,
  type DemoCategory,
  type DemoCategoryMeta,
  type DemoHandle,
  type DemoMountContext,
  type ShowcaseDemo,
} from "./demoUiHelpers";
import {
  buildPersonRows,
  createManualPersonRow,
  MEMBER_STATUS_META,
  salaryFormatter,
  WIDE_EXTRA_FIELDS,
} from "./mockData";
import type { MemberStatus, PersonProfileRow } from "./mockData";
import {
  NATIVE_CORE_SPLIT_DEMOS,
  NATIVE_ECOSYSTEM_SPLIT_DEMOS,
  NATIVE_INTERACTION_SPLIT_DEMOS,
  NATIVE_STRUCTURE_SPLIT_DEMOS,
} from "./nativeFeatureDemos";
import {
  archiveWorkModeRenderer,
  bonusSummaryRenderer,
  contactRenderer,
  createActionRenderer,
  createPersonExpandRenderer,
  createStackedHeaderRenderer,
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

export type {
  DemoCategory,
  DemoCategoryMeta,
  DemoHandle,
  DemoMountContext,
  ShowcaseDemo,
};

export const SHOWCASE_CATEGORIES: readonly DemoCategoryMeta[] = [
  { id: "core", label: "性能 · 选择列 · 表头与列能力" },
  { id: "structure", label: "溢出 · 固定行 · 树形 · 合并" },
  { id: "interaction", label: "编辑 · 历史 · 检索 · 吸顶" },
  { id: "ecosystem", label: "主题 · 国际化 · 弹框 · 插件" },
];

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
    { type: "checkbox", title: "", width: 40, fixed: "left", resizable: false },
    { type: "radio", title: "单选", width: 46, fixed: "left", resizable: false },
    { type: "expand", title: "详情", width: 46, fixed: "left", resizable: false },
    {
      title: "成员核心标识",
      fixed: "left",
      children: [
        {
          type: "seq",
          title: "#",
          width: 58,
          summary: (rows) => `${rows.length.toLocaleString()} 人`,
        },
        {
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
      title: "档案与能力标签",
      children: [
        {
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
        { title: "标签", width: 102, cellRenderer: tagListRenderer },
      ],
    },
    {
      title: "项目履历与联系",
      children: [
        {
          title: "所在团队 / 在岗周期 / 代表项目",
          width: 320,
          headerRenderer: createStackedHeaderRenderer(["团队 / 起止时间", "常驻地 / 代表项目 / 角色"]),
          cellRenderer: experiencesRenderer,
        },
        {
          field: "email",
          title: "企业邮箱 / 分机",
          width: 184,
          headerRenderer: createStackedHeaderRenderer(["工作邮箱", "内部办公分机"]),
          cellRenderer: contactRenderer,
        },
        {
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
      title: "薪酬与激励构成",
      children: [
        {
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
          field: "baseSalary",
          title: "浮动绩效 / 带队",
          width: 112,
          headerRenderer: createStackedHeaderRenderer(["浮动占比", "带队人数"]),
          cellRenderer: bonusSummaryRenderer,
        },
      ],
    },
    {
      field: "mentorGroup",
      title: "评审组 / 职级 / 渠道",
      width: 126,
      cellRenderer: mentorLevelRenderer,
    },
    {
      field: "joinDate",
      title: "入职 / 转正 / 续签",
      width: 124,
      cellRenderer: milestonesRenderer,
    },
    {
      title: "综合能力评估",
      width: 158,
      cellRenderer: skillsRenderer,
    },
    {
      field: "mentorName",
      title: "导师 / HRBP / 司龄",
      width: 150,
      cellRenderer: mentorTenureRenderer,
    },
    {
      field: "bio",
      title: "个人工作简介（点窄列放大 / Tooltip）",
      width: 180,
      focusExpand: { minWidth: 340 },
    },
  ];

  const rightFixedCols: ColumnDef<PersonProfileRow>[] = [
    {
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
      title: label,
      width: 128,
      formatter: ({ row }) => `${label.slice(0, 4)}-${(row.id + extIdx * 13) % 997}`,
    });
  }

  return [...leftFixedCols, ...coreCenterCols, ...extraCols, ...rightFixedCols];
}

const BASE_SHOWCASE_DEMOS: readonly ShowcaseDemo[] = [
  // =========================================================================
  // 1. 性能与基础列
  // =========================================================================
  {
    id: "perf-50k",
    category: "core",
    title: "50,000 × 500 极限虚拟滚动",
    badge: "核心压测",
    summary: "只渲染当前屏幕看得到的行和列，搭配自适应行高与复杂多字段单元格，支持 5 万行 × 500 列秒切与 60fps 流畅滚动。",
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

  // =========================================================================
  // 2. 溢出与数据结构
  // =========================================================================
  {
    id: "overflow-tooltip",
    category: "structure",
    title: "溢出省略（支持指定行数）· 可移入 4 级自定义 Tooltip",
    badge: "Tooltip",
    summary: "展示 `showOverflow` 全模式（单行省略、超过 N 行再省略、自动换行）与四级提示优先级：`tooltipRenderer` 自定义卡片（可移入点按钮）> `tooltipFormatter` > `[data-ut-tooltip]` > 默认文本。",
    tips: ["下拉选择「超过 2 行才省略 (showOverflow: 2)」看多行截断与悬停提示", "悬停「档案详情卡片」把鼠标移进 Tooltip 点复制按钮", "悬停奇数/偶数行的「动态格式化」列看按行过滤提示"],
    code: `createGrid(el, {
  showOverflow: "tooltip", // "tooltip" | "ellipsis" | 2 (超2行再省略) | { lines: 2, tooltip: false } | false
  showHeaderOverflow: "tooltip",
  tooltip: { enterable: true, showDelay: 120, hideDelay: 150 },
  columns: [
    { field: "bio", title: "① 纯文本自动省略", width: 150 },
    { field: "memberStatus", title: "② DOM data-ut-tooltip", width: 160, cellRenderer: ... },
    { field: "department", title: "③ tooltipFormatter", width: 150,
      tooltipFormatter: ({ rowIndex, defaultText }) => rowIndex % 2 === 1 ? null : \`[允许] \${defaultText}\` },
    { field: "archiveCode", title: "④ tooltipRenderer 可移入卡片", width: 160, tooltipRenderer: ... },
  ],
});`,
    mount(ctx) {
      let overflowMode: OverflowMode = "tooltip";
      let theme = ctx.theme;
      const rows = buildPersonRows(20);
      let grid: GridInstance<PersonProfileRow> | null = null;

      const buildCols = (): ColumnDef<PersonProfileRow>[] => [
        { type: "seq", title: "#", fixed: "left" },
        {
          field: "bio",
          title: "① 纯文本溢出（带超长表头测试省略与 Header Tooltip 弹出）",
          width: 170,
          showOverflow: overflowMode,
        },
        {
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
          field: "department",
          title: "③ tooltipFormatter（奇数行抑制）",
          width: 150,
          showOverflow: overflowMode,
          tooltipFormatter: ({ rowIndex, defaultText }) =>
            rowIndex % 2 === 1 ? null : `【偶数行格式化】${defaultText}`,
        },
        {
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
          rowHeight: overflowMode === false ? "auto" : overflowMode === 2 ? 62 : 46,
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
          { label: "tooltip (单行省略+可移入气泡)", value: "tooltip" },
          { label: "2 (超过 2 行才省略+气泡)", value: "clamp2" },
          { label: "ellipsis (仅单行显示 ...)", value: "ellipsis" },
          { label: "false (不限制行数自动换行)", value: "none" },
        ],
        "tooltip",
        (v) => {
          overflowMode =
            v === "ellipsis" ? "ellipsis" : v === "none" ? false : v === "clamp2" ? 2 : "tooltip";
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
        { type: "seq", title: "#", fixed: "left" },
        { field: "employeeNo", title: "工号", width: 120, fixed: "left" },
        { field: "fullName", title: "姓名", width: 100 },
        { field: "department", title: "所属部门", width: 200 },
        { field: "memberStatus", title: "在职状态", width: 120 },
        {
          field: "monthlySalary",
          title: "月薪小计",
          width: 140,
          align: "right",
          formatter: ({ value }) => `¥${salaryFormatter.format(Number(value ?? 0))}`,
        },
        {
          field: "baseSalary",
          title: "基本薪资均值",
          width: 140,
          align: "right",
          formatter: ({ value }) => `¥${salaryFormatter.format(Number(value ?? 0))}`,
        },
        { field: "bio", title: "工作简介", minWidth: 200, flex: 1 },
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
        { type: "seq", title: "#", fixed: "left" },
        { field: "employeeNo", title: "工号（左固定 3 行合并）", width: 145, fixed: "left" },
        { field: "fullName", title: "姓名", width: 100 },
        { field: "department", title: "部门（中区 2×2 合并）", width: 200 },
        { field: "city", title: "城市（被合并）", width: 110 },
        { field: "jobTitle", title: "岗位", width: 180 },
        { field: "email", title: "邮箱", width: 210 },
        { field: "bio", title: "个人简介", width: 260 },
        { field: "monthlySalary", title: "月薪（右固定 3 行合并）", width: 145, fixed: "right", align: "right" },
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
  editIcon: true,
  showErrorTooltip: true,
  rowSchema: (row) => (String(row.fullName ?? "").trim() ? null : { fullName: "姓名不能为空" }),
  columns: [
    {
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
          input.dataset.field = colId;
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
              void grid.validate([p.rowKey]);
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
          input.addEventListener("input", () => {
            if (triggerMode === "row") {
              const nextVal = inputType === "number" ? Number(input.value) : input.value;
              p.setValue(colId, nextVal);
              void grid.validate([p.rowKey]);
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
            void grid.validate([p.rowKey]);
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
              void grid.validate([p.rowKey]);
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
        { type: "seq", title: "#", width: 54, align: "center", fixed: "left" },
        { title: "工号", field: "employeeNo", width: 112, fixed: "left", editIcon: false },
        {
          title: "姓名 (文本)",
          field: "fullName",
          width: 150,
          cellRenderer: createInputRenderer("fullName", "text"),
        },
        {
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
          title: "月薪 ¥ (数值)",
          field: "monthlySalary",
          width: 138,
          align: "right",
          cellRenderer: createInputRenderer("monthlySalary", "number", { numeric: true }),
        },
        {
          title: "入职日期 (日期)",
          field: "joinDate",
          width: 148,
          cellRenderer: createInputRenderer("joinDate", "date", { numeric: true }),
        },
        {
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
        editIcon: true,
        showErrorTooltip: true,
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
const grid = createGrid(el, { columns, data, showErrorTooltip: true, rowSchema });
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
          { type: "checkbox", title: "", fixed: "left" },
          { type: "seq", title: "#", fixed: "left" },
          { field: "employeeNo", title: "工号", width: 112, fixed: "left" },
          {
            field: "fullName",
            fields: ["fullName", "seniorityBand", "city"],
            title: "姓名 / 定位 / 城市（点击编辑）",
            width: 210,
            editIcon: true,
            cellRenderer: inlineIdentityRenderer,
          },
          {
            field: "monthlySalary",
            fields: ["monthlySalary", "currency", "baseSalary"],
            title: "月薪 / 币种 / 基本薪资（联动消红）",
            width: 200,
            editIcon: true,
            cellRenderer: inlineCompensationRenderer,
          },
          { field: "department", title: "所属部门", minWidth: 180, flex: 1 },
          {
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
        showErrorTooltip: true,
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
          { type: "seq", title: "#", fixed: "left" },
          {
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
          { field: "fullName", title: "姓名", width: 100 },
          {
            field: "monthlySalary",
            title: "月薪（格式化 ¥）",
            width: 140,
            align: "right",
            formatter: ({ value }) => `¥${salaryFormatter.format(Number(value ?? 0))}`,
          },
          { field: "baseSalary", title: "基本薪资（纯数值）", width: 140, align: "right" },
          { field: "department", title: "所属部门", minWidth: 180, flex: 1 },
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

  // =========================================================================
  // 4. 主题 · 弹框 · 组件库 · 插件
  // =========================================================================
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
      const handleOutsidePopperPointerDown = (event: PointerEvent): void => {
        if (!popperEl) return;
        const target = event.target as HTMLElement | null;
        if (!target) return;
        if (target.closest(".el-popper, .el-select")) return;
        closePopper();
      };
      document.addEventListener("pointerdown", handleOutsidePopperPointerDown, true);

      const buildInteropCols = (targetGridRef: () => GridInstance<PersonProfileRow> | null): ColumnDef<PersonProfileRow>[] => [
        { type: "seq", title: "#", fixed: "left" },
        { field: "employeeNo", title: "工号", width: 108, filter: true },
        {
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
                getPopupHost(input).appendChild(pop);
                popperEl = pop;
              });
              box.appendChild(input);
              cellEl.replaceChildren(box);
            },
          },
        },
        { field: "fullName", title: "姓名", width: 90 },
        { field: "bio", title: "个人简介（弹框内溢出 Tooltip 自动抬升）", minWidth: 180, flex: 1 },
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
          dlg.addEventListener("close", closePopper);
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
          document.removeEventListener("pointerdown", handleOutsidePopperPointerDown, true);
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
        { type: "checkbox", title: "", fixed: "left" },
        { type: "seq", title: "#", fixed: "left" },
        { field: "employeeNo", title: "工号", width: 120, fixed: "left" },
        { field: "fullName", title: "姓名", width: 100 },
        { field: "department", title: "部门", width: 200 },
        { field: "monthlySalary", title: "月薪", width: 130, align: "right" },
        { field: "bio", title: "工作简介", minWidth: 200, flex: 1 },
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

const BASE_DEMO_BY_ID = new Map<string, ShowcaseDemo>(BASE_SHOWCASE_DEMOS.map((d) => [d.id, d]));

export const SHOWCASE_DEMOS: readonly ShowcaseDemo[] = [
  BASE_DEMO_BY_ID.get("perf-50k")!,
  ...NATIVE_CORE_SPLIT_DEMOS,
  BASE_DEMO_BY_ID.get("overflow-tooltip")!,
  ...NATIVE_STRUCTURE_SPLIT_DEMOS,
  BASE_DEMO_BY_ID.get("grouping")!,
  BASE_DEMO_BY_ID.get("span-merge")!,
  BASE_DEMO_BY_ID.get("click-to-edit")!,
  BASE_DEMO_BY_ID.get("editing-validation")!,
  BASE_DEMO_BY_ID.get("range-clipboard")!,
  ...NATIVE_INTERACTION_SPLIT_DEMOS,
  BASE_DEMO_BY_ID.get("modal-interop")!,
  BASE_DEMO_BY_ID.get("plugins")!,
  ...NATIVE_ECOSYSTEM_SPLIT_DEMOS,
];

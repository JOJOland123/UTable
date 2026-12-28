import { createGrid } from "../src";
import { EN_US_LOCALE, ZH_CN_LOCALE } from "../src/core";
import type {
  ColumnDef,
  ColumnStateSnapshot,
  GridDensity,
  GridInstance,
  GridThemeTokens,
  SearchHighlightMode,
} from "../src";
import { addButton, addCheckbox, addSelect, type ShowcaseDemo } from "./demoUiHelpers";
import {
  buildOrgTreeRows,
  buildPersonRows,
  MEMBER_STATUS_META,
  salaryFormatter,
  type OrgTreeRow,
  type PersonProfileRow,
} from "./mockData";
import {
  createPersonExpandRenderer,
  createRowAfterRenderer,
  createTreeSelectorSlotRenderer,
  inlineIdentityRenderer,
} from "./renderers";

const TOKEN_PRESETS: Record<string, GridThemeTokens | null> = {
  default: null,
  emerald: { primaryColor: "#0d9488", primaryHover: "#0f766e", radius: 10 },
  violet: { primaryColor: "#7c3aed", primaryHover: "#6d28d9", radius: 8 },
  amber: { primaryColor: "#d97706", primaryHover: "#b45309", radius: 6 },
};

export const NATIVE_CORE_SPLIT_DEMOS: readonly ShowcaseDemo[] = [
  {
    id: "checkbox-selection",
    category: "core",
    title: "多选列与不可选行禁用态",
    badge: "多选禁用",
    summary:
      "支持 5 万行瞬间全选、`checkable` 按行禁用多选框（禁用置灰与禁点手势）、`Shift` 连选与 `reserveSelection` 跨页保留勾选。",
    tips: [
      "第 3、5、8 行被 `checkable` 禁用：复选框置灰且鼠标悬停不显示蓝色高亮",
      "按住 Shift 点击两行普通复选框可批量连选",
      "开启「跨页保留勾选」后切换数据源，已消失的主键会在切回时恢复选中",
    ],
    code: `createGrid(el, {
  columns: [{ type: "checkbox", title: "", fixed: "left" }, ...],
  selection: {
    checkable: (_row, idx) => idx !== 2 && idx !== 4 && idx !== 7,
    defaultSelectedRowKeys: [rows[0].id, rows[3].id],
    reserveSelection: true,
  },
});`,
    mount(ctx) {
      let theme = ctx.theme;
      let page = 1;
      let selectOnRowClick = false;
      let reserveSelection = true;
      const allRows = buildPersonRows(40);
      const page1Rows = allRows.slice(0, 20);
      const page2Rows = allRows.slice(20, 40);
      const getPageRows = () => (page === 1 ? page1Rows : page2Rows);
      let grid: GridInstance<PersonProfileRow> | null = null;

      const cols: ColumnDef<PersonProfileRow>[] = [
        {
          type: "checkbox",
          title: "",
          width: 96,
          fixed: "left",
          cellRenderer: {
            mount(el, { row, disabled }) {
              el.innerHTML = `<span class="ut-slot-badge ${disabled ? "is-item" : "is-group"}">${disabled ? "不可选" : row.seniorityBand}</span>`;
            },
          },
        },
        { type: "seq", title: "#", fixed: "left" },
        { field: "employeeNo", title: "工号", width: 120, fixed: "left" },
        { field: "fullName", title: "姓名", width: 100 },
        { field: "department", title: "所属部门", width: 200 },
        { field: "city", title: "城市", width: 100 },
        { field: "bio", title: "工作简介", minWidth: 220, flex: 1 },
      ];

      const mountGrid = (): void => {
        grid?.destroy();
        ctx.stageEl.innerHTML = "";
        const rows = getPageRows();
        const t0 = performance.now();
        grid = createGrid<PersonProfileRow>(ctx.stageEl, {
          columns: cols,
          data: rows,
          rowKey: "id",
          rowHeight: 44,
          theme,
          stripe: true,
          selection: {
            selectOnRowClick,
            reserveSelection,
            checkable: (_row, idx) => idx !== 2 && idx !== 4 && idx !== 7,
            defaultSelectedRowKeys: [rows[0]!.id, rows[3]!.id],
          },
        });
        grid.on("checkbox-change", ({ state }) => {
          ctx.log(
            `多选变更：已选 ${state.selectedCount} 行（表头态=${state.headerState}）`,
          );
        });
        ctx.updateMetrics({
          rows: rows.length,
          cols: cols.length,
          initMs: Math.round((performance.now() - t0) * 10) / 10,
        });
      };

      addButton(ctx.toolbarEl, "秒级全选当前页", () => grid?.toggleAllSelection(true));
      addButton(ctx.toolbarEl, "清空当前勾选", () => grid?.clearSelection());
      const pageBtn = addButton(ctx.toolbarEl, "切至第 2 页数据", () => {
        page = page === 1 ? 2 : 1;
        pageBtn.textContent = page === 1 ? "切至第 2 页数据" : "切回第 1 页数据";
        grid?.setData(getPageRows());
        const keys = grid?.getSelectionState().selectedKeys.length ?? 0;
        ctx.log(`切换至第 ${page} 页（当前记住总勾选数=${keys}）`);
      });
      addCheckbox(ctx.toolbarEl, "跨页保留勾选 (reserveSelection)", true, (v) => {
        reserveSelection = v;
        mountGrid();
      });
      addCheckbox(ctx.toolbarEl, "点击整行联动勾选", false, (v) => {
        selectOnRowClick = v;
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
    id: "radio-selection",
    category: "core",
    title: "单选列与不可选行禁用态",
    badge: "单选禁用",
    summary:
      "内置 `type: \"radio\"` 居中圆点单选列，支持 `checkable` 按行禁用（不可选未选中与锁定已选中均呈现清晰禁用圆环）及 `setRadioRowKey` 控制。",
    tips: [
      "第 2 行默认已单选，第 4 行禁用未选，第 6 行锁定已选（可在上方验证禁用圆点）",
      "支持点击普通行单选框或点击工具栏按钮切换单选对象",
    ],
    code: `createGrid(el, {
  columns: [{ type: "radio", title: "单选", fixed: "left" }, ...],
  selection: {
    checkable: (_row, idx) => idx !== 3 && idx !== 5,
    defaultRadioRowKey: rows[1].id,
  },
});`,
    mount(ctx) {
      let theme = ctx.theme;
      let lockCheckedRow = false;
      const rows = buildPersonRows(25);
      let grid: GridInstance<PersonProfileRow> | null = null;

      const cols: ColumnDef<PersonProfileRow>[] = [
        { type: "radio", title: "单选", width: 64, fixed: "left" },
        { type: "seq", title: "#", fixed: "left" },
        { field: "employeeNo", title: "工号", width: 120, fixed: "left" },
        { field: "fullName", title: "姓名", width: 110 },
        { field: "department", title: "所属部门", width: 200 },
        { field: "monthlySalary", title: "月薪", width: 120, align: "right" },
        { field: "bio", title: "工作简介", minWidth: 200, flex: 1 },
      ];

      const mountGrid = (): void => {
        grid?.destroy();
        ctx.stageEl.innerHTML = "";
        const t0 = performance.now();
        const defaultId = lockCheckedRow ? rows[5]!.id : rows[1]!.id;
        grid = createGrid<PersonProfileRow>(ctx.stageEl, {
          columns: cols,
          data: rows,
          rowKey: "id",
          rowHeight: 44,
          theme,
          stripe: true,
          selection: {
            checkable: (_row, idx) => idx !== 3 && idx !== 5,
            defaultRadioRowKey: defaultId,
          },
        });
        grid.on("radio-change", ({ rowKey, row }) => {
          ctx.log(`单选切换 -> #${String(rowKey)} ${row?.fullName ?? ""}`);
        });
        ctx.updateMetrics({
          rows: rows.length,
          cols: cols.length,
          initMs: Math.round((performance.now() - t0) * 10) / 10,
        });
      };

      addButton(ctx.toolbarEl, "选中第 1 行", () => grid?.setRadioRowKey(rows[0]!.id));
      addButton(ctx.toolbarEl, "选中第 3 行", () => grid?.setRadioRowKey(rows[2]!.id));
      addCheckbox(ctx.toolbarEl, "演示「已选且禁用」锁定状态", false, (v) => {
        lockCheckedRow = v;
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
    id: "seq-column",
    category: "core",
    title: "内置序号列 (seq) 与跨页连续编号",
    badge: "序号列",
    summary:
      "配置 `{ type: \"seq\" }` 即可渲染内置序号列，默认自动采用 `48px` 紧凑宽度、居中与等宽数字展示，配合 `seqStartIndex` 实现服务端分页连续序号。",
    tips: ["切换页码下拉框查看 `seqStartIndex` 实时连续编号", "序号列不随空白列拉伸，保持紧凑对齐"],
    code: `{ type: "seq", title: "#", fixed: "left", seqStartIndex: 21 }`,
    mount(ctx) {
      let theme = ctx.theme;
      let seqStart = 1;
      const allRows = buildPersonRows(60);
      let grid: GridInstance<PersonProfileRow> | null = null;

      const buildCols = (): ColumnDef<PersonProfileRow>[] => [
        { type: "seq", title: "#", seqStartIndex: seqStart, fixed: "left" },
        { field: "employeeNo", title: "工号", width: 120 },
        { field: "fullName", title: "姓名", width: 110 },
        { field: "department", title: "部门", width: 200 },
        { field: "city", title: "城市", width: 110 },
        { field: "bio", title: "个人简介", minWidth: 220, flex: 1 },
      ];

      const t0 = performance.now();
      grid = createGrid<PersonProfileRow>(ctx.stageEl, {
        columns: buildCols(),
        data: allRows.slice(0, 20),
        rowKey: "id",
        rowHeight: 42,
        theme,
        stripe: true,
      });
      ctx.updateMetrics({
        rows: 20,
        cols: 6,
        initMs: Math.round((performance.now() - t0) * 10) / 10,
      });

      addSelect(
        ctx.toolbarEl,
        "分页起始序号",
        [
          { label: "第 1 页 (从 1 开始)", value: "1" },
          { label: "第 2 页 (从 21 开始)", value: "21" },
          { label: "第 6 页 (从 101 开始)", value: "101" },
        ],
        "1",
        (v) => {
          seqStart = Number(v);
          const pageIdx = seqStart === 1 ? 0 : seqStart === 21 ? 1 : 2;
          grid?.setColumns(buildCols());
          grid?.setData(allRows.slice(pageIdx * 20, pageIdx * 20 + 20));
          ctx.log(`seqStartIndex 已切换为 ${seqStart}`);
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

  {
    id: "fixed-columns",
    category: "core",
    title: "左右固定列与超宽横滚阴影",
    badge: "固定列",
    summary:
      "给任意列配置 `fixed: \"left\"` 或 `fixed: \"right\"`，在超宽表横向滚动时自动保持左右关键列贴边固定并显示边缘阴影；左侧默认选中行同步演示左固定列首列蓝色高亮条在横滚与缩放下的稳定表现。",
    tips: [
      "向右横向滚动中间信息列，观察左右固定列贴边、投影与选中行左侧 3px 蓝色高亮条",
      "支持勾选多行及动态切换右侧操作列固定与否",
    ],
    code: `[
  { type: "checkbox", title: "", fixed: "left" },
  { field: "employeeNo", title: "工号", width: 120, fixed: "left" },
  ...中间滚动列...,
  { field: "levelCode", title: "职级", width: 110, fixed: "right" },
]`,
    mount(ctx) {
      let theme = ctx.theme;
      let rightPinned = true;
      const rows = buildPersonRows(40);
      let grid: GridInstance<PersonProfileRow> | null = null;

      const buildCols = (): ColumnDef<PersonProfileRow>[] => [
        { type: "checkbox", title: "", fixed: "left" },
        { type: "seq", title: "#", fixed: "left" },
        { field: "employeeNo", title: "工号（左固定）", width: 130, fixed: "left" },
        { field: "fullName", title: "姓名（左固定）", width: 120, fixed: "left" },
        { field: "department", title: "所属部门", width: 220 },
        { field: "jobTitle", title: "岗位职责", width: 180 },
        { field: "workMode", title: "办公方式", width: 140 },
        { field: "city", title: "常驻城市", width: 120 },
        { field: "email", title: "企业邮箱", width: 220 },
        { field: "monthlySalary", title: "月薪", width: 130, align: "right" },
        { field: "baseSalary", title: "基本薪资", width: 130, align: "right" },
        { field: "tenureText", title: "司龄", width: 120 },
        { field: "bio", title: "简介", width: 320 },
        {
          field: "levelCode",
          title: rightPinned ? "职级（右固定）" : "职级（随滚动）",
          width: 130,
          align: "center",
          fixed: rightPinned ? "right" : undefined,
        },
      ];

      const t0 = performance.now();
      grid = createGrid<PersonProfileRow>(ctx.stageEl, {
        columns: buildCols(),
        data: rows,
        rowKey: "id",
        rowHeight: 44,
        theme,
        stripe: true,
        selection: {
          defaultSelectedRowKeys: [rows[0]!.id, rows[2]!.id, rows[5]!.id],
        },
      });
      ctx.updateMetrics({
        rows: rows.length,
        cols: 14,
        initMs: Math.round((performance.now() - t0) * 10) / 10,
      });

      addButton(ctx.toolbarEl, "横滚到中间", () => grid?.setScrollPosition({ scrollLeft: 420 }));
      addButton(ctx.toolbarEl, "回到最左侧", () => grid?.setScrollPosition({ scrollLeft: 0 }));
      addCheckbox(ctx.toolbarEl, "右侧职级列固定", true, (v) => {
        rightPinned = v;
        grid?.setColumns(buildCols());
        ctx.log(`右侧固定状态 -> ${rightPinned}`);
      });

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
    id: "multi-header",
    category: "core",
    title: "多级分组表头与表头问号提示",
    badge: "多级表头",
    summary:
      "通过列嵌套 `children` 构建两层或多层合并表头，并支持在任意表头列添加 `titleHelp` 问号说明提示。",
    tips: ["悬停表头右侧的 ? 问号图标查看字段解释", "支持分组内列固定继承"],
    code: `{
  title: "薪酬与激励",
  align: "center",
  children: [
    { field: "monthlySalary", title: "月薪", width: 130, titleHelp: "税前月度基本薪酬" },
    { field: "baseSalary", title: "基本薪资", width: 130 },
  ],
}`,
    mount(ctx) {
      let theme = ctx.theme;
      const rows = buildPersonRows(40);
      const t0 = performance.now();

      const cols: ColumnDef<PersonProfileRow>[] = [
        {
          title: "基础身份",
          fixed: "left",
          align: "center",
          children: [
            { type: "seq", title: "#" },
            { field: "employeeNo", title: "工号", width: 120 },
            { field: "fullName", title: "姓名", width: 100 },
          ],
        },
        {
          title: "组织信息",
          align: "center",
          children: [
            { field: "department", title: "部门", width: 200 },
            {
              title: "岗位细节",
              align: "center",
              children: [
                { field: "jobTitle", title: "岗位", width: 160 },
                { field: "workMode", title: "办公模式", width: 130 },
              ],
            },
          ],
        },
        {
          title: "薪酬结构",
          align: "center",
          children: [
            {
              field: "monthlySalary",
              title: "月薪",
              width: 130,
              align: "right",
              titleHelp: "包含基本工资与月度岗位津贴的税前合计",
            },
            { field: "baseSalary", title: "基本薪资", width: 130, align: "right" },
            { field: "tenureText", title: "司龄", width: 110, align: "center" },
          ],
        },
        { field: "bio", title: "备注", minWidth: 220, flex: 1 },
      ];

      const grid = createGrid<PersonProfileRow>(ctx.stageEl, {
        columns: cols,
        data: rows,
        rowKey: "id",
        rowHeight: 44,
        theme,
        stripe: true,
        border: "full",
      });
      ctx.updateMetrics({
        rows: rows.length,
        cols: 10,
        initMs: Math.round((performance.now() - t0) * 10) / 10,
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
    id: "column-resize-reorder",
    category: "core",
    title: "列宽拖拽 · 表头调序 · 状态快照",
    badge: "列状态",
    summary:
      "拖动列右边界先展示虚线，松手一次性提交新列宽（不卡顿）；按住列标题可左右调序，并随时导出/恢复列宽与顺序快照。",
    tips: ["拖动任意表头右边缘调宽（仅预览虚线，松手刷新）", "保存快照后拖乱列宽或列序，再点击恢复"],
    code: `const snap = grid.getColumnState();
grid.applyColumnState(snap);`,
    mount(ctx) {
      let theme = ctx.theme;
      let savedSnapshot: ColumnStateSnapshot[] | null = null;
      const rows = buildPersonRows(40);
      const t0 = performance.now();

      const buildCols = (): ColumnDef<PersonProfileRow>[] => [
        { type: "seq", title: "#", fixed: "left" },
        { field: "employeeNo", title: "工号", width: 120, fixed: "left" },
        { field: "fullName", title: "姓名", width: 110 },
        { field: "department", title: "所属部门", width: 200 },
        { field: "jobTitle", title: "岗位名称", width: 160 },
        { field: "city", title: "城市", width: 110 },
        { field: "monthlySalary", title: "月薪", width: 130, align: "right" },
        { field: "bio", title: "个人简介", minWidth: 220, flex: 1 },
      ];

      const grid = createGrid<PersonProfileRow>(ctx.stageEl, {
        columns: buildCols(),
        data: rows,
        rowKey: "id",
        rowHeight: 44,
        theme,
        stripe: true,
        columnDraggable: true,
      });
      grid.on("column-reorder", ({ sourceColId, targetColId, position }) => {
        ctx.log(`列调序完成：${sourceColId} -> ${targetColId} (${position})`);
      });
      ctx.updateMetrics({
        rows: rows.length,
        cols: 8,
        initMs: Math.round((performance.now() - t0) * 10) / 10,
      });

      addButton(
        ctx.toolbarEl,
        "保存当前列快照",
        () => {
          savedSnapshot = grid.getColumnState();
          ctx.log(`已保存 ${savedSnapshot.length} 列宽度与顺序快照`);
        },
        { primary: true },
      );
      addButton(ctx.toolbarEl, "恢复列快照", () => {
        if (!savedSnapshot) {
          ctx.log("请先调整列并点击「保存当前列快照」");
          return;
        }
        grid.applyColumnState(savedSnapshot);
        ctx.log("已恢复保存的列快照");
      });
      addButton(ctx.toolbarEl, "重置默认列", () => {
        grid.setColumns(buildCols());
        ctx.log("已重置为初始列布局");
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
];

export const NATIVE_STRUCTURE_SPLIT_DEMOS: readonly ShowcaseDemo[] = [
  {
    id: "expand-row",
    category: "structure",
    title: "展开行详情与手风琴模式",
    badge: "展开行",
    summary:
      "通过 `{ type: \"expand\" }` 展开行详情通道展示自适应高度卡片，支持全表展开/收起、`rowExpandable` 条件禁用与手风琴模式（同时只展开一行）。",
    tips: ["点击行左侧箭头展开详细信息", "开启「手风琴模式」后每次仅保留一个展开项"],
    code: `{ type: "expand", title: "详情", fixed: "left" }
expandable: { height: "auto", accordion: true, renderer: ... }`,
    mount(ctx) {
      let theme = ctx.theme;
      let accordion = false;
      const rows = buildPersonRows(30);
      let grid: GridInstance<PersonProfileRow> | null = null;

      const cols: ColumnDef<PersonProfileRow>[] = [
        { type: "expand", title: "详情", fixed: "left" },
        { type: "seq", title: "#", fixed: "left" },
        { field: "employeeNo", title: "工号", width: 120, fixed: "left" },
        { field: "fullName", title: "姓名", width: 110 },
        { field: "department", title: "所属部门", width: 200 },
        { field: "jobTitle", title: "岗位", width: 160 },
        { field: "bio", title: "个人简介", minWidth: 220, flex: 1 },
      ];

      const mountGrid = (): void => {
        grid?.destroy();
        ctx.stageEl.innerHTML = "";
        const t0 = performance.now();
        grid = createGrid<PersonProfileRow>(ctx.stageEl, {
          columns: cols,
          data: rows,
          rowKey: "id",
          rowHeight: 44,
          theme,
          stripe: true,
          expandable: {
            height: "auto",
            accordion,
            rowExpandable: (_r, idx) => idx !== 2,
            renderer: createPersonExpandRenderer(),
          },
        });
        grid.on("expand-change", ({ rowKey, expanded }) => {
          ctx.log(`行 #${String(rowKey)} ${expanded ? "已展开" : "已收起"}`);
        });
        ctx.updateMetrics({
          rows: rows.length,
          cols: cols.length,
          initMs: Math.round((performance.now() - t0) * 10) / 10,
        });
      };

      addButton(ctx.toolbarEl, "全部展开", () => grid?.expandAllRows());
      addButton(ctx.toolbarEl, "全部收起", () => grid?.collapseAllRows());
      addCheckbox(ctx.toolbarEl, "手风琴模式 (accordion)", false, (v) => {
        accordion = v;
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
    id: "pinned-summary",
    category: "structure",
    title: "置顶行 · 置底行 · 自动汇总行",
    badge: "固定与汇总",
    summary:
      "支持表体上方 `pinnedTopRows`、下方 `pinnedBottomRows` 始终固定不随数据滚动，并可叠加 `showSummary` 自动计算并对齐每列汇总结果。",
    tips: ["纵向滚动列表时，置顶行与置底汇总行始终停靠可见区边界", "支持实时开启或关闭置顶/置底固定行"],
    code: `createGrid(el, {
  pinnedTopRows: [{ ... }],
  pinnedBottomRows: [{ ... }],
  showSummary: true,
  summaryLabel: "全员合计",
});`,
    mount(ctx) {
      let theme = ctx.theme;
      let pinTop = true;
      let pinBottom = true;
      const rows = buildPersonRows(50);

      const cols: ColumnDef<PersonProfileRow>[] = [
        { type: "seq", title: "#", fixed: "left", summary: (all) => `${all.length} 人` },
        { field: "employeeNo", title: "工号", width: 120, fixed: "left" },
        { field: "fullName", title: "姓名", width: 110 },
        { field: "department", title: "所属部门", width: 200 },
        {
          field: "monthlySalary",
          title: "月薪",
          width: 140,
          align: "right",
          summary: (all) => `¥${salaryFormatter.format(all.reduce((s, r) => s + r.monthlySalary, 0))}`,
        },
        { field: "bio", title: "备注说明", minWidth: 220, flex: 1 },
      ];

      const makeTop = (): PersonProfileRow[] =>
        pinTop ? [{ ...rows[0]!, id: -1, employeeNo: "PIN-TOP", fullName: "置顶公告", bio: "置顶行：始终停靠表头正下方" }] : [];
      const makeBottom = (): PersonProfileRow[] =>
        pinBottom ? [{ ...rows[0]!, id: -2, employeeNo: "PIN-BTM", fullName: "置底基线", bio: "置底行：始终位于表尾汇总行上方" }] : [];

      const t0 = performance.now();
      const grid = createGrid<PersonProfileRow>(ctx.stageEl, {
        columns: cols,
        data: rows,
        rowKey: "id",
        rowHeight: 44,
        theme,
        stripe: true,
        pinnedTopRows: makeTop(),
        pinnedBottomRows: makeBottom(),
        showSummary: true,
        summaryLabel: "全表汇总",
      });
      ctx.updateMetrics({
        rows: rows.length,
        cols: cols.length,
        initMs: Math.round((performance.now() - t0) * 10) / 10,
      });

      addCheckbox(ctx.toolbarEl, "显示置顶行", true, (v) => {
        pinTop = v;
        grid.setPinnedTopRows(makeTop());
      });
      addCheckbox(ctx.toolbarEl, "显示置底行", true, (v) => {
        pinBottom = v;
        grid.setPinnedBottomRows(makeBottom());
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
    id: "attached-gap",
    category: "structure",
    title: "前后附属通栏行与卡片行距",
    badge: "附属行与行距",
    summary:
      "通过 `getRowBefore` / `getRowAfter` 在任意数据行上下方插入全宽提示条或子摘要条，结合 `rowGap` 卡片式行间距无需额外拼装布局。",
    tips: ["开关行前提醒条、行后摘要条与卡片行距即时对比渲染效果"],
    code: `createGrid(el, {
  rowGap: 6,
  getRowBefore: (row, i) => (i % 4 === 0 ? { height: 24, renderer } : null),
  getRowAfter: (row, i) => (i % 3 === 0 ? { height: 26, renderer } : null),
});`,
    mount(ctx) {
      let theme = ctx.theme;
      let showBefore = true;
      let showAfter = true;
      let gapEnabled = true;
      const rows = buildPersonRows(30);
      let grid: GridInstance<PersonProfileRow> | null = null;

      const cols: ColumnDef<PersonProfileRow>[] = [
        { type: "seq", title: "#", fixed: "left" },
        { field: "employeeNo", title: "工号", width: 120, fixed: "left" },
        { field: "fullName", title: "姓名", width: 110 },
        { field: "department", title: "所属部门", width: 200 },
        { field: "monthlySalary", title: "月薪", width: 120, align: "right" },
        { field: "bio", title: "简介", minWidth: 220, flex: 1 },
      ];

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
          getRowBefore: showBefore
            ? (row, idx) =>
                idx % 4 === 0
                  ? {
                      height: 24,
                      renderer: {
                        mount(el) {
                          el.innerHTML = `<div class="ut-row-after-strip">前置提醒：${row.employeeNo} 合同即将到期</div>`;
                        },
                      },
                    }
                  : null
            : undefined,
          getRowAfter: showAfter
            ? (_row, idx) => (idx % 3 === 0 ? { height: 26, renderer: createRowAfterRenderer() } : null)
            : undefined,
        });
        ctx.updateMetrics({
          rows: rows.length,
          cols: cols.length,
          initMs: Math.round((performance.now() - t0) * 10) / 10,
        });
      };

      addCheckbox(ctx.toolbarEl, "行前提示条 (getRowBefore)", true, (v) => {
        showBefore = v;
        mountGrid();
      });
      addCheckbox(ctx.toolbarEl, "行后备注条 (getRowAfter)", true, (v) => {
        showAfter = v;
        mountGrid();
      });
      addCheckbox(ctx.toolbarEl, "卡片行间距 (rowGap=6)", true, (v) => {
        gapEnabled = v;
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
    id: "tree-table",
    category: "structure",
    title: "树形结构与父子级联勾选",
    badge: "树形结构",
    summary:
      "自动展平嵌套 `children` 数据实现虚拟滚动，支持节点折叠/展开、筛选时自动保留父级链路与父子节点级联勾选。",
    tips: ["点击节点前三角展开或收起子部门", "勾选父节点自动级联子孙并显示半选态", "锁定节点不可被级联或手动选中"],
    code: `tree: {
  childrenField: "children",
  treeColId: "name",
  indentSize: 20,
  cascadeSelection: true,
}`,
    mount(ctx) {
      let theme = ctx.theme;
      const treeRows = buildOrgTreeRows();
      const t0 = performance.now();

      const cols: ColumnDef<OrgTreeRow>[] = [
        {
          type: "checkbox",
          title: "",
          width: 112,
          fixed: "left",
          cellRenderer: createTreeSelectorSlotRenderer(),
        },
        { type: "seq", title: "#", fixed: "left" },
        { field: "code", title: "编码", width: 112, fixed: "left" },
        { field: "name", title: "组织 / 部门 / 成员", width: 260, filter: true },
        { field: "manager", title: "负责人", width: 100 },
        { field: "headcount", title: "编制", width: 90, align: "right" },
        { field: "location", title: "城市", width: 110 },
        { field: "remark", title: "职责备注", minWidth: 200, flex: 1 },
      ];

      const grid = createGrid<OrgTreeRow>(ctx.stageEl, {
        columns: cols,
        data: treeRows,
        rowKey: "id",
        rowHeight: 42,
        theme,
        stripe: true,
        selection: { checkable: (r) => !r.locked },
        tree: {
          childrenField: "children",
          treeColId: "name",
          indentSize: 20,
          defaultExpandAll: true,
          cascadeSelection: true,
        },
      });
      grid.on("checkbox-change", ({ state }) => {
        ctx.log(`树形级联勾选：已选 ${state.selectedCount} 个节点`);
      });
      ctx.updateMetrics({
        rows: treeRows.length,
        cols: cols.length,
        initMs: Math.round((performance.now() - t0) * 10) / 10,
      });

      addButton(ctx.toolbarEl, "全部展开", () => grid.expandAllTreeNodes());
      addButton(ctx.toolbarEl, "全部收起", () => grid.collapseAllTreeNodes());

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
    id: "row-drag",
    category: "structure",
    title: "行手柄拖拽排序与树跨级拖入",
    badge: "行拖拽",
    summary:
      "配置 `{ type: \"drag\" }` 手柄列开启行顺序拖拽；支持普通平铺表格上下调序，以及树形模式下拖入其它节点内部调整层级。",
    tips: ["按住左侧 ⋮⋮ 手柄拖放调整行位置或拖进其他组织节点内", "可切换「平铺列表 / 树形组织」体验两种拖拽形态"],
    code: `columns: [{ type: "drag", title: "", fixed: "left" }, ...],
rowDrag: { enabled: true, allowTreeDrop: true }`,
    mount(ctx) {
      let theme = ctx.theme;
      let isTree = true;
      const flatRows = buildPersonRows(20);
      const treeRows = buildOrgTreeRows();
      let grid: GridInstance<PersonProfileRow> | GridInstance<OrgTreeRow> | null = null;

      const mountGrid = (): void => {
        grid?.destroy();
        ctx.stageEl.innerHTML = "";
        const t0 = performance.now();
        if (isTree) {
          const cols: ColumnDef<OrgTreeRow>[] = [
            { type: "drag", title: "", fixed: "left" },
            { field: "code", title: "编码", width: 110, fixed: "left" },
            { field: "name", title: "组织节点（支持跨级拖入）", width: 260 },
            { field: "manager", title: "负责人", width: 110 },
            { field: "remark", title: "职责备注", minWidth: 220, flex: 1 },
          ];
          const treeGrid = createGrid<OrgTreeRow>(ctx.stageEl, {
            columns: cols,
            data: treeRows,
            rowKey: "id",
            rowHeight: 42,
            theme,
            stripe: true,
            rowDrag: { enabled: true, allowTreeDrop: true },
            tree: { childrenField: "children", treeColId: "name", indentSize: 20, defaultExpandAll: true },
          });
          treeGrid.on("row-drag-end", ({ sourceKey, targetKey, position }) => {
            ctx.log(`树节点拖拽完成：${String(sourceKey)} -> ${String(targetKey)} (${position})`);
          });
          grid = treeGrid;
          ctx.updateMetrics({
            rows: treeRows.length,
            cols: cols.length,
            initMs: Math.round((performance.now() - t0) * 10) / 10,
          });
        } else {
          const cols: ColumnDef<PersonProfileRow>[] = [
            { type: "drag", title: "", fixed: "left" },
            { type: "seq", title: "#", fixed: "left" },
            { field: "employeeNo", title: "工号", width: 120 },
            { field: "fullName", title: "姓名", width: 110 },
            { field: "department", title: "部门", width: 200 },
            { field: "bio", title: "工作简介", minWidth: 220, flex: 1 },
          ];
          const flatGrid = createGrid<PersonProfileRow>(ctx.stageEl, {
            columns: cols,
            data: flatRows,
            rowKey: "id",
            rowHeight: 42,
            theme,
            stripe: true,
            rowDrag: true,
          });
          flatGrid.on("row-drag-end", ({ sourceKey, targetKey, position }) => {
            ctx.log(`平铺行拖拽完成：${String(sourceKey)} -> ${String(targetKey)} (${position})`);
          });
          grid = flatGrid;
          ctx.updateMetrics({
            rows: flatRows.length,
            cols: cols.length,
            initMs: Math.round((performance.now() - t0) * 10) / 10,
          });
        }
      };

      const modeBtn = addButton(ctx.toolbarEl, "切换为平铺行拖拽", () => {
        isTree = !isTree;
        modeBtn.textContent = isTree ? "切换为平铺行拖拽" : "切换为树形跨级拖拽";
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
];

export const NATIVE_INTERACTION_SPLIT_DEMOS: readonly ShowcaseDemo[] = [
  {
    id: "undo-redo",
    category: "interaction",
    title: "撤销重做 (Ctrl+Z/Y) 与脏格角标",
    badge: "撤销重做",
    summary:
      "开启 `undoRedo` 后，每次数据改动或粘贴都会记入历史并显示右上角红色修改角标；支持撤销至初始值自动清除角标。",
    tips: ["点击「修改数据」后观察右上角修改角标", "点击撤销或按 Ctrl+Z 可一步步撤回至无修改状态"],
    code: `undoRedo: { enabled: true, maxHistory: 100, showDirtyIndicator: true }
grid.undo();
grid.redo();`,
    mount(ctx) {
      let theme = ctx.theme;
      const rows = buildPersonRows(20);
      const t0 = performance.now();

      const grid = createGrid<PersonProfileRow>(ctx.stageEl, {
        columns: [
          { type: "seq", title: "#", fixed: "left" },
          { field: "employeeNo", title: "工号", width: 120, fixed: "left" },
          { field: "fullName", title: "姓名", width: 120 },
          { field: "department", title: "部门", width: 200 },
          { field: "monthlySalary", title: "月薪", width: 130, align: "right" },
          { field: "bio", title: "简介", minWidth: 200, flex: 1 },
        ],
        data: rows,
        rowKey: "id",
        rowHeight: 44,
        theme,
        stripe: true,
        undoRedo: { enabled: true, showDirtyIndicator: true },
      });
      ctx.updateMetrics({
        rows: rows.length,
        cols: 6,
        initMs: Math.round((performance.now() - t0) * 10) / 10,
      });

      const undoBtn = addButton(ctx.toolbarEl, "撤销 (0)", () => grid.undo());
      const redoBtn = addButton(ctx.toolbarEl, "重做 (0)", () => grid.redo());
      grid.on("history-change", (snap) => {
        undoBtn.textContent = `撤销 (${snap.undoCount})`;
        redoBtn.textContent = `重做 (${snap.redoCount})`;
      });
      addButton(
        ctx.toolbarEl,
        "修改前两行并记录修改状态",
        () => {
          const r0 = grid.getData()[0];
          const r1 = grid.getData()[1];
          if (r0) grid.updateRow(r0.id, { fullName: `${r0.fullName}*`, monthlySalary: r0.monthlySalary + 800 });
          if (r1) grid.updateRow(r1.id, { monthlySalary: r1.monthlySalary + 500 });
          ctx.log("已修改前两行（右上角亮起脏角标，可按 Ctrl+Z 撤销）");
        },
        { primary: true },
      );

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
    id: "flash-changes",
    category: "interaction",
    title: "数据变更单元格高亮闪烁",
    badge: "变更闪烁",
    summary:
      "开启 `flashChanges` 后，数据通过 `updateRow` 或增量更新改动时自动短暂高亮闪烁；也可随时主动调用 `flashCells` 提醒指定单元格。",
    tips: ["点击工具栏按钮观察单元格蓝色闪烁提醒动画"],
    code: `flashChanges: { enabled: true, durationMs: 550 }
grid.flashCells([{ rowKey, colId: "monthlySalary" }]);`,
    mount(ctx) {
      let theme = ctx.theme;
      const rows = buildPersonRows(20);
      const t0 = performance.now();

      const grid = createGrid<PersonProfileRow>(ctx.stageEl, {
        columns: [
          { type: "seq", title: "#", fixed: "left" },
          { field: "employeeNo", title: "工号", width: 120, fixed: "left" },
          { field: "fullName", title: "姓名", width: 110 },
          { field: "department", title: "部门", width: 200 },
          { field: "monthlySalary", title: "月薪", width: 130, align: "right" },
          { field: "bio", title: "简介", minWidth: 200, flex: 1 },
        ],
        data: rows,
        rowKey: "id",
        rowHeight: 44,
        theme,
        stripe: true,
        flashChanges: { enabled: true, durationMs: 600 },
      });
      ctx.updateMetrics({
        rows: rows.length,
        cols: 6,
        initMs: Math.round((performance.now() - t0) * 10) / 10,
      });

      addButton(
        ctx.toolbarEl,
        "调薪触发自动闪烁",
        () => {
          const r0 = grid.getData()[0];
          const r2 = grid.getData()[2];
          if (r0) grid.updateRow(r0.id, { monthlySalary: r0.monthlySalary + 1200 });
          if (r2) grid.updateRow(r2.id, { monthlySalary: r2.monthlySalary + 900 });
          ctx.log("月薪已更新并自动闪烁提醒");
        },
        { primary: true },
      );
      addButton(ctx.toolbarEl, "主动闪烁指定单元格", () => {
        const list = grid.getData();
        if (list[0] && list[1]) {
          grid.flashCells([
            { rowKey: list[0].id, colId: "employeeNo" },
            { rowKey: list[1].id, colId: "fullName" },
          ]);
          ctx.log("已主动触发前两行指定格闪烁");
        }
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
    id: "context-menu",
    category: "interaction",
    title: "右键菜单与业务菜单扩展",
    badge: "右键菜单",
    summary:
      "内置表头与表体右键菜单（支持固定列、隐藏列、复制选区、撤销重做），并支持通过 `items(ctx, defaults)` 追加自定义业务操作。",
    tips: ["在表体单元格点鼠标右键试看自定义「加薪」菜单项", "在列头点鼠标右键可快捷固定或隐藏该列"],
    code: `contextMenu: {
  items: (ctx, defaults) => [
    ...defaults,
    { type: "separator" },
    { label: "⭐ 月薪 +¥1,000", action: (c) => grid.updateRow(c.rowKey, ...) },
  ],
}`,
    mount(ctx) {
      let theme = ctx.theme;
      const rows = buildPersonRows(20);
      const t0 = performance.now();

      const grid = createGrid<PersonProfileRow>(ctx.stageEl, {
        columns: [
          { type: "seq", title: "#", fixed: "left" },
          { field: "employeeNo", title: "工号", width: 120, fixed: "left" },
          { field: "fullName", title: "姓名", width: 110, sortable: true },
          { field: "department", title: "所属部门", width: 200 },
          { field: "monthlySalary", title: "月薪", width: 130, align: "right", sortable: true },
          { field: "bio", title: "简介（右键试一试）", minWidth: 220, flex: 1 },
        ],
        data: rows,
        rowKey: "id",
        rowHeight: 44,
        theme,
        stripe: true,
        undoRedo: true,
        contextMenu: {
          items: (_c, defaults) => [
            ...defaults,
            { type: "separator" },
            {
              id: "demo-raise",
              label: "⭐ 月薪加薪 ¥1,000 (自定义菜单项)",
              action: (menuCtx) => {
                if (menuCtx.rowKey !== null && menuCtx.row) {
                  grid.updateRow(menuCtx.rowKey, { monthlySalary: menuCtx.row.monthlySalary + 1000 });
                  ctx.log(`已通过右键菜单给 ${menuCtx.row.fullName} 加薪 ¥1,000`);
                }
              },
            },
          ],
        },
      });
      ctx.updateMetrics({
        rows: rows.length,
        cols: 6,
        initMs: Math.round((performance.now() - t0) * 10) / 10,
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
    id: "column-sort",
    category: "interaction",
    title: "表头图标排序与多列 Shift 排序",
    badge: "列排序",
    summary:
      "点击列头标题文字不会误触发排序，只有点击右侧双箭头排序图标（↕）才按升序/降序/取消循环切换；按住 Shift 点击可多列组合排序。",
    tips: ["点击列头右侧 ↕ 图标按升序/降序切换", "按住 Shift 依次点击两列可进行组合排序"],
    code: `{ field: "monthlySalary", title: "月薪", width: 140, sortable: true }`,
    mount(ctx) {
      let theme = ctx.theme;
      const rows = buildPersonRows(80);
      const t0 = performance.now();

      const grid = createGrid<PersonProfileRow>(ctx.stageEl, {
        columns: [
          { type: "seq", title: "#", fixed: "left" },
          { field: "employeeNo", title: "工号", width: 130, fixed: "left", sortable: true },
          { field: "fullName", title: "姓名", width: 120, sortable: true },
          { field: "department", title: "部门", width: 200, sortable: true },
          { field: "city", title: "城市", width: 110, sortable: true },
          { field: "monthlySalary", title: "月薪", width: 140, align: "right", sortable: true },
          { field: "bio", title: "简介", minWidth: 220, flex: 1 },
        ],
        data: rows,
        rowKey: "id",
        rowHeight: 42,
        theme,
        stripe: true,
      });
      grid.on("sort-change", ({ sorts }) => {
        ctx.log(`当前排序：${sorts.map((s) => `${s.colId}:${s.order}`).join(", ") || "无"}`);
      });
      ctx.updateMetrics({
        rows: rows.length,
        cols: 7,
        initMs: Math.round((performance.now() - t0) * 10) / 10,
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
    id: "column-filter",
    category: "interaction",
    title: "4 种列头筛选（文本/枚举/数值/自定义）",
    badge: "列头筛选",
    summary:
      "内置文本包含/前缀/精确筛选、自动去重枚举多选、数值区间范围筛选与自定义过滤函数 4 种能力，大表重复打开面板不重复统计。",
    tips: ["点击表头右侧漏斗图标打开筛选弹窗", "也可点工具栏快捷筛选或一键清空"],
    code: `columns: [
  { field: "fullName", title: "姓名", filter: true },
  { field: "department", title: "部门", filter: { type: "select" } },
  { field: "monthlySalary", title: "月薪", filter: { type: "number" } },
  { field: "city", title: "城市", filter: { type: "text", predicate: ... } },
]`,
    mount(ctx) {
      let theme = ctx.theme;
      const rows = buildPersonRows(500);
      const t0 = performance.now();

      const grid = createGrid<PersonProfileRow>(ctx.stageEl, {
        columns: [
          { type: "seq", title: "#", fixed: "left" },
          { field: "employeeNo", title: "工号 (文本)", width: 130, fixed: "left", filter: true },
          { field: "fullName", title: "姓名 (文本)", width: 120, filter: { type: "text" } },
          { field: "department", title: "部门 (多选枚举)", width: 200, filter: { type: "select" } },
          { field: "monthlySalary", title: "月薪 (数值区间)", width: 150, align: "right", filter: { type: "number" } },
          {
            field: "city",
            title: "城市 (自定义规则)",
            width: 150,
            filter: {
              type: "text",
              placeholder: "输入城市关键字",
              predicate: (row, val) => !val.text || row.city.includes(val.text.trim()),
            },
          },
          { field: "bio", title: "简介", minWidth: 200, flex: 1 },
        ],
        data: rows,
        rowKey: "id",
        rowHeight: 42,
        theme,
        stripe: true,
        showSummary: true,
      });
      grid.on("filter-change", ({ activeCount }) => {
        ctx.log(`当前激活筛选列数：${activeCount}`);
      });
      ctx.updateMetrics({
        rows: rows.length,
        cols: 7,
        initMs: Math.round((performance.now() - t0) * 10) / 10,
      });

      addButton(ctx.toolbarEl, "筛选月薪 ≥ ¥25,000", () => {
        grid.setFilter("monthlySalary", { type: "number", min: 25000 });
        ctx.log("已筛选月薪 >= 25000");
      });
      addButton(ctx.toolbarEl, "清空全部筛选", () => {
        grid.clearFilters();
        ctx.log("已清空全部筛选");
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
    id: "search-replace",
    category: "interaction",
    title: "表内 Ctrl+F 查找与批量替换",
    badge: "查找替换",
    summary:
      "内置悬浮查找替换条，支持 `search.highlightMode`（`both` / `text` / `cell`）精准文本高亮、列级 `searchValue`（单值或数组）搜索自定义渲染/枚举中文文案，以及返回 `null` 排除操作列。",
    tips: [
      "点击「搜中文状态」可命中原始值为英文枚举的状态徽章列（数组 searchValue 同时支持搜状态与城市）",
      "切换高亮模式可对比 both（单元格+文字）/ text（仅文字）/ cell（仅单元格）效果",
      "右侧操作列配置 `searchValue: () => null`，搜索「详情」不会被误命中",
    ],
    code: `search: { enabled: true, allowReplace: true, highlightMode: "both" }
// 枚举/插槽列支持返回数组多值搜索，操作列返回 null 跳过搜索
{ field: "memberStatus", searchValue: ({ row }) => [MEMBER_STATUS_META[row.memberStatus].label, row.city] }
{ field: "action", searchValue: () => null }`,
    mount(ctx) {
      let theme = ctx.theme;
      let highlightMode: SearchHighlightMode = "both";
      let lastQuery = "晋升评审";
      const rows = buildPersonRows(2000);
      let grid: GridInstance<PersonProfileRow> | null = null;

      const cols: ColumnDef<PersonProfileRow>[] = [
        { type: "seq", title: "#", fixed: "left" },
        { field: "employeeNo", title: "工号", width: 120, fixed: "left" },
        { field: "fullName", title: "姓名", width: 110 },
        {
          field: "memberStatus",
          title: "状态·城市（数组 searchValue）",
          width: 170,
          searchValue: ({ row }) => [MEMBER_STATUS_META[row.memberStatus].label, row.city],
          cellRenderer: {
            mount(el, { row }) {
              const span = document.createElement("span");
              span.className = "ut-slot-badge is-group";
              span.textContent = `${MEMBER_STATUS_META[row.memberStatus].label} · ${row.city}`;
              el.appendChild(span);
            },
            update(el, { row }) {
              const span = el.firstElementChild;
              if (span) {
                span.textContent = `${MEMBER_STATUS_META[row.memberStatus].label} · ${row.city}`;
              }
            },
          },
        },
        { field: "department", title: "所属部门", width: 190 },
        { field: "bio", title: "工作简介（可查找替换）", minWidth: 220, flex: 1 },
        {
          field: "action",
          title: "操作（排除搜索）",
          width: 110,
          align: "center",
          searchValue: () => null,
          cellRenderer: {
            mount(el) {
              const span = document.createElement("span");
              span.className = "ut-slot-badge is-item";
              span.textContent = "详情";
              el.appendChild(span);
            },
          },
        },
      ];

      const mountGrid = (reopenQuery?: string): void => {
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
          search: { enabled: true, allowReplace: true, highlightMode },
          undoRedo: true,
        });
        grid.on("search-change", (res) => {
          if (res.query) lastQuery = res.query;
          ctx.log(
            `[${highlightMode}] 查找到 ${res.total} 处匹配（当前第 ${res.activeIndex + 1} 处）`,
          );
        });
        ctx.updateMetrics({
          rows: rows.length,
          cols: cols.length,
          initMs: Math.round((performance.now() - t0) * 10) / 10,
        });
        if (reopenQuery) {
          grid.openSearch(reopenQuery);
        }
      };

      addButton(
        ctx.toolbarEl,
        "搜中文状态「晋升评审」",
        () => {
          lastQuery = "晋升评审";
          grid?.openSearch("晋升评审");
        },
        { primary: true },
      );
      addButton(ctx.toolbarEl, "搜姓名「张伟」", () => {
        lastQuery = "张伟";
        grid?.openSearch("张伟");
      });
      addButton(ctx.toolbarEl, "下一处", () => grid?.findNext());
      addButton(ctx.toolbarEl, "关闭查找条", () => grid?.closeSearch());
      addSelect(
        ctx.toolbarEl,
        "高亮模式",
        [
          { label: "both（单元格+文本）", value: "both" },
          { label: "text（仅文本高亮）", value: "text" },
          { label: "cell（仅单元格底色）", value: "cell" },
        ],
        highlightMode,
        (v) => {
          highlightMode = v as SearchHighlightMode;
          mountGrid(lastQuery);
          ctx.log(`已切换 highlightMode -> ${highlightMode}`);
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
    id: "focus-expand",
    category: "interaction",
    title: "窄列点击与输入原地放大",
    badge: "原地放大",
    summary:
      "超窄列下点击只读长文本格子或聚焦输入表单时，原单元格平滑扩宽方便阅读、划词复制与输入，失去焦点或点外部自动缩回。",
    tips: ["点击只读长文本格子原地放大查看全文并划词复制", "点击输入框单元格会自动扩宽编辑空间"],
    code: `focusExpand: { minWidth: 320 }
{ field: "bio", title: "只读长文本", width: 150, focusExpand: { minWidth: 360 } }`,
    mount(ctx) {
      let theme = ctx.theme;
      const rows = buildPersonRows(20);
      const t0 = performance.now();

      const grid = createGrid<PersonProfileRow>(ctx.stageEl, {
        columns: [
          { type: "seq", title: "#", fixed: "left" },
          { field: "employeeNo", title: "工号", width: 110, fixed: "left" },
          {
            field: "fullName",
            fields: ["fullName", "seniorityBand", "city"],
            title: "窄列可编辑 (点输入框放大)",
            width: 150,
            editIcon: true,
            cellRenderer: inlineIdentityRenderer,
          },
          { field: "bio", title: "窄列只读长简介 (点击原地放大)", width: 160, focusExpand: { minWidth: 360 } },
          { field: "department", title: "所属部门", width: 190 },
          { field: "email", title: "企业邮箱", width: 200 },
          { field: "monthlySalary", title: "月薪", width: 120, align: "right" },
        ],
        data: rows,
        rowKey: "id",
        rowHeight: 64,
        theme,
        stripe: true,
        focusExpand: { minWidth: 320 },
      });
      ctx.updateMetrics({
        rows: rows.length,
        cols: 7,
        initMs: Math.round((performance.now() - t0) * 10) / 10,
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
    id: "sticky-header",
    category: "interaction",
    title: "自适应高度整页吸顶表头",
    badge: "整页吸顶",
    summary:
      "表格设置 `height: \"auto\"` 时不出现内部竖向滚动条，而是随行数与行高自动撑高；外层容器向下滚动时，表头自动吸顶、横向滚动条自动吸底。",
    tips: ["滚动虚线外层容器查看表头吸顶与横滚条吸底停靠效果", "追加行后整体容器自然增长"],
    code: `createGrid(el, {
  height: "auto",
  stickyHeader: { scrollContainer: outerScrollEl, rememberScrollKey: "demo-sticky" },
});`,
    mount(ctx) {
      let theme = ctx.theme;
      let autoHeight = true;
      let rows = buildPersonRows(24);

      const outerHost = document.createElement("div");
      outerHost.className = "gal-sticky-host";
      const hint = document.createElement("div");
      hint.className = "gal-sticky-banner";
      hint.textContent = "外层滚动区：向下滚动即可见表头自动吸顶、横向滚动条自动停靠底部。";
      const gridMount = document.createElement("div");
      outerHost.append(hint, gridMount);
      ctx.stageEl.appendChild(outerHost);

      const t0 = performance.now();
      const grid = createGrid<PersonProfileRow>(gridMount, {
        columns: [
          { type: "seq", title: "#", fixed: "left" },
          { field: "employeeNo", title: "工号", width: 120, fixed: "left" },
          { field: "fullName", title: "姓名", width: 110 },
          { field: "department", title: "所属部门", width: 200 },
          { field: "email", title: "企业邮箱", width: 220 },
          { field: "city", title: "城市", width: 110 },
          { field: "workMode", title: "办公方式", width: 130 },
          { field: "bio", title: "简介", width: 280 },
          { field: "monthlySalary", title: "月薪", width: 130, fixed: "right" },
        ],
        data: rows,
        rowKey: "id",
        height: "auto",
        rowHeight: 46,
        theme,
        stripe: true,
        stickyHeader: {
          scrollContainer: outerHost,
          rememberScrollKey: "gal-sticky-split",
        },
      });
      ctx.updateMetrics({
        rows: rows.length,
        cols: 9,
        initMs: Math.round((performance.now() - t0) * 10) / 10,
      });

      addButton(
        ctx.toolbarEl,
        "滚至中部看吸顶",
        () => outerHost.scrollTo({ top: 320, behavior: "smooth" }),
        { primary: true },
      );
      addButton(ctx.toolbarEl, "切换 auto / 定高 400px", () => {
        autoHeight = !autoHeight;
        grid.setHeight(autoHeight ? "auto" : 400);
        ctx.log(`height -> ${autoHeight ? '"auto"' : "400px"}`);
      });
      addButton(ctx.toolbarEl, "+ 追加 12 行", () => {
        const extra = buildPersonRows(12).map((r, i) => ({
          ...r,
          id: 9500 + rows.length + i,
          employeeNo: `EMP${9500 + rows.length + i}`,
        }));
        rows = [...rows, ...extra];
        grid.applyTransaction({ add: extra });
        ctx.updateMetrics({ rows: rows.length });
      });
      addButton(ctx.toolbarEl, "回到顶部", () => outerHost.scrollTo({ top: 0, behavior: "smooth" }));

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
    id: "hide-header",
    category: "interaction",
    title: "无表头模式与动态显隐 (showHeader)",
    badge: "隐藏表头",
    summary:
      "传入 `showHeader: false` 可隐藏表头行并自动扣减表头占位高度（适合卡片列表或嵌入式明细），并可随时调用 `grid.setShowHeader` 动态恢复。",
    tips: ["点击按钮实时隐藏或恢复表头，观察表体顶部零多余留白"],
    code: `createGrid(el, { showHeader: false, ... });
grid.setShowHeader(true);`,
    mount(ctx) {
      let theme = ctx.theme;
      let showHeader = false;
      const rows = buildPersonRows(20);
      const t0 = performance.now();

      const grid = createGrid<PersonProfileRow>(ctx.stageEl, {
        columns: [
          { type: "seq", title: "#", fixed: "left" },
          { field: "employeeNo", title: "工号", width: 120, fixed: "left" },
          { field: "fullName", title: "姓名", width: 110 },
          { field: "department", title: "部门", width: 200 },
          { field: "monthlySalary", title: "月薪", width: 130, align: "right" },
          { field: "bio", title: "工作简介", minWidth: 220, flex: 1 },
        ],
        data: rows,
        rowKey: "id",
        rowHeight: 44,
        showHeader,
        theme,
        stripe: true,
      });
      ctx.updateMetrics({
        rows: rows.length,
        cols: 6,
        initMs: Math.round((performance.now() - t0) * 10) / 10,
      });

      const btn = addButton(
        ctx.toolbarEl,
        "显示表头 (当前隐藏)",
        () => {
          showHeader = !showHeader;
          grid.setShowHeader(showHeader);
          btn.textContent = showHeader ? "隐藏表头 (当前显示)" : "显示表头 (当前隐藏)";
          ctx.log(`showHeader 已切换为：${showHeader}`);
        },
        { primary: true },
      );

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
];

export const NATIVE_ECOSYSTEM_SPLIT_DEMOS: readonly ShowcaseDemo[] = [
  {
    id: "theme-tokens",
    category: "ecosystem",
    title: "主题配色 Token 与暗黑模式",
    badge: "主题配色",
    summary:
      "支持浅色与暗黑主题切换，并通过 `themeTokens` / `setThemeTokens` 一键定制品牌主色、悬浮色与圆角等 CSS 变量 Token。",
    tips: ["下拉切换不同品牌色主题即时生效", "可配合顶部暗黑模式按钮一起观察明暗适配"],
    code: `grid.setThemeTokens({ primaryColor: "#0d9488", primaryHover: "#0f766e", radius: 10 });`,
    mount(ctx) {
      let theme = ctx.theme;
      const rows = buildPersonRows(20);
      const t0 = performance.now();

      const grid = createGrid<PersonProfileRow>(ctx.stageEl, {
        columns: [
          { type: "checkbox", title: "", fixed: "left" },
          { type: "seq", title: "#", fixed: "left" },
          { field: "employeeNo", title: "工号", width: 120, fixed: "left" },
          { field: "fullName", title: "姓名", width: 110, sortable: true },
          { field: "department", title: "部门", width: 200, filter: { type: "select" } },
          { field: "monthlySalary", title: "月薪", width: 130, align: "right" },
          { field: "bio", title: "简介", minWidth: 200, flex: 1 },
        ],
        data: rows,
        rowKey: "id",
        rowHeight: 42,
        theme,
        stripe: true,
        selection: { defaultSelectedRowKeys: [rows[0]!.id] },
      });
      ctx.updateMetrics({
        rows: rows.length,
        cols: 7,
        initMs: Math.round((performance.now() - t0) * 10) / 10,
      });

      addSelect(
        ctx.toolbarEl,
        "配色预设",
        [
          { label: "默认蓝", value: "default" },
          { label: "翡翠绿 #0d9488", value: "emerald" },
          { label: "商务紫 #7c3aed", value: "violet" },
          { label: "暖阳橙 #d97706", value: "amber" },
        ],
        "default",
        (v) => {
          grid.setThemeTokens(TOKEN_PRESETS[v] ?? null);
          ctx.log(`已切换 Theme Token：${v}`);
        },
      );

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
    id: "density-border",
    category: "ecosystem",
    title: "密度 · 边框 · 斑马纹 · 十字高亮与调高",
    badge: "外观排版",
    summary:
      "支持 `compact`/`default`/`comfortable` 三档布局密度、四种边框预设、斑马纹、宽表行列十字高亮以及鼠标拖动行底边调整单行行高。",
    tips: ["将鼠标放到行下边框线处可上下拖拽调整行高", "开启十字高亮后移动鼠标体验行列交叉定位"],
    code: `grid.setDensity("compact");
grid.setBorder("inner");
grid.setHighlightCrosshair(true);`,
    mount(ctx) {
      let theme = ctx.theme;
      let stripe = true;
      let crosshair = true;
      const rows = buildPersonRows(30);
      const t0 = performance.now();

      const grid = createGrid<PersonProfileRow>(ctx.stageEl, {
        columns: [
          { type: "seq", title: "#", fixed: "left" },
          { field: "employeeNo", title: "工号", width: 120, fixed: "left" },
          { field: "fullName", title: "姓名", width: 110 },
          { field: "department", title: "部门", width: 200 },
          { field: "jobTitle", title: "岗位", width: 160 },
          { field: "monthlySalary", title: "月薪", width: 130, align: "right" },
          { field: "bio", title: "个人简介", minWidth: 220, flex: 1 },
        ],
        data: rows,
        rowKey: "id",
        rowHeight: 44,
        theme,
        stripe,
        highlightCrosshair: crosshair,
        rowResizable: true,
      });
      grid.on("row-resize", ({ rowKey, height }) => {
        ctx.log(`行 #${String(rowKey)} 高度已调整为 ${height}px`);
      });
      ctx.updateMetrics({
        rows: rows.length,
        cols: 7,
        initMs: Math.round((performance.now() - t0) * 10) / 10,
      });

      addSelect(
        ctx.toolbarEl,
        "密度",
        [
          { label: "default 标准", value: "default" },
          { label: "compact 紧凑", value: "compact" },
          { label: "comfortable 舒适", value: "comfortable" },
        ],
        "default",
        (v) => grid.setDensity(v as GridDensity),
      );
      addSelect(
        ctx.toolbarEl,
        "边框",
        [
          { label: "full 全边框", value: "full" },
          { label: "inner 内边框", value: "inner" },
          { label: "outer 外边框", value: "outer" },
          { label: "none 无边框", value: "none" },
        ],
        "full",
        (v) => grid.setBorder(v as "full" | "inner" | "outer" | "none"),
      );
      addCheckbox(ctx.toolbarEl, "斑马纹", true, (v) => {
        stripe = v;
        grid.setStripe(stripe);
      });
      addCheckbox(ctx.toolbarEl, "行列十字高亮", true, (v) => {
        crosshair = v;
        grid.setHighlightCrosshair(crosshair);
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
    id: "i18n-locale",
    category: "ecosystem",
    title: "中英文国际化切换 (locale)",
    badge: "国际化",
    summary:
      "内置导出 `ZH_CN_LOCALE` 与 `EN_US_LOCALE`，涵盖筛选弹窗、排序提示、查找条与底部状态栏全部内置文案，支持运行时动态切换。",
    tips: ["切换为 English 后，打开任意列的筛选漏斗图标或按 Ctrl+F 查看全套英文界面"],
    code: `import { EN_US_LOCALE, ZH_CN_LOCALE } from "utable-grid";
grid.setLocale(EN_US_LOCALE);`,
    mount(ctx) {
      let theme = ctx.theme;
      const rows = buildPersonRows(20);
      const t0 = performance.now();

      const grid = createGrid<PersonProfileRow>(ctx.stageEl, {
        columns: [
          { type: "seq", title: "#", fixed: "left" },
          { field: "employeeNo", title: "Employee No", width: 130, fixed: "left", filter: true, sortable: true },
          { field: "fullName", title: "Name", width: 120, filter: true },
          { field: "department", title: "Department", width: 200, filter: { type: "select" } },
          { field: "monthlySalary", title: "Salary", width: 130, align: "right", filter: { type: "number" } },
          { field: "bio", title: "Bio", minWidth: 200, flex: 1 },
        ],
        data: rows,
        rowKey: "id",
        rowHeight: 42,
        theme,
        stripe: true,
        statusBar: true,
        search: true,
        locale: EN_US_LOCALE,
      });
      ctx.updateMetrics({
        rows: rows.length,
        cols: 6,
        initMs: Math.round((performance.now() - t0) * 10) / 10,
      });

      addSelect(
        ctx.toolbarEl,
        "语言包",
        [
          { label: "English (EN_US)", value: "en" },
          { label: "简体中文 (ZH_CN)", value: "zh" },
        ],
        "en",
        (v) => {
          grid.setLocale(v === "en" ? EN_US_LOCALE : ZH_CN_LOCALE);
          ctx.log(`已切换语言包：${v}`);
        },
      );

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
    id: "empty-loading",
    category: "ecosystem",
    title: "自定义空状态与加载中遮罩",
    badge: "空态与加载",
    summary:
      "数据为空或筛选无结果时自动居中显示空状态（支持自定义 `emptyRenderer` 区分 `filtered` 状态），并内置不阻塞销毁的半透明 `loading` 加载遮罩。",
    tips: ["点击「清空数据」查看居中自定义空态，点击「Loading 遮罩」测试 1 秒加载动画"],
    code: `grid.setLoading(true);
grid.setData([]); // 自动触发 emptyRenderer({ filtered: false })`,
    mount(ctx) {
      let theme = ctx.theme;
      let isEmpty = true;
      const rows = buildPersonRows(20);
      const t0 = performance.now();

      const grid = createGrid<PersonProfileRow>(ctx.stageEl, {
        columns: [
          { type: "seq", title: "#", fixed: "left" },
          { field: "employeeNo", title: "工号", width: 120, fixed: "left" },
          { field: "fullName", title: "姓名", width: 110 },
          { field: "department", title: "部门", width: 200 },
          { field: "monthlySalary", title: "月薪", width: 130, align: "right" },
          { field: "bio", title: "简介", minWidth: 200, flex: 1 },
        ],
        data: [],
        rowKey: "id",
        rowHeight: 42,
        theme,
        stripe: true,
        emptyRenderer: {
          mount(el, { filtered }) {
            el.innerHTML = `<div style="text-align:center;line-height:1.8;"><strong>${
              filtered ? "未找到符合筛选条件的员工" : "自定义空状态：暂无人员记录"
            }</strong><div style="font-size:12px;opacity:.75;">支持插入插图、文案引导或重试按钮</div></div>`;
          },
        },
      });
      ctx.updateMetrics({
        rows: 0,
        cols: 6,
        initMs: Math.round((performance.now() - t0) * 10) / 10,
      });

      const emptyBtn = addButton(ctx.toolbarEl, "加载示例数据", () => {
        isEmpty = !isEmpty;
        grid.setData(isEmpty ? [] : rows);
        emptyBtn.textContent = isEmpty ? "加载示例数据" : "清空数据 (看空态)";
        ctx.updateMetrics({ rows: isEmpty ? 0 : rows.length });
      });
      addButton(ctx.toolbarEl, "展示 Loading 遮罩", () => {
        grid.setLoading(true);
        window.setTimeout(() => grid.setLoading(false), 1000);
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
    id: "pagination",
    category: "interaction",
    title: "分页与吸底置底 (pagination)",
    badge: "分页",
    summary:
      "一套 `pagination` 配置同时覆盖后端分页（默认 `mode: 'server'`）与前端切片分页（`mode: 'client'`），支持跨页连续序号、可配置 `resetPage` 与复用 `ScrollController` 的 GPU 吸底置底。",
    tips: [
      "切到「后端分页」体验模拟异步拉取；切到「前端切片」查看 120 条数据过滤排序后自动切片且序号跨页连续",
      "勾选「吸底置底 (sticky)」后滚动外层容器，可见表头吸顶、分页条置底且横向滚动条自动抬升防重叠",
    ],
    code: `createGrid(el, {
  columns: [{ type: "seq", title: "#", fixed: "left" }, ...cols],
  data: rows,
  pagination: {
    mode: "server", // 或 "client"
    pageSize: 15,
    total: 120,
    sticky: true,
    resetPage: { filter: true, sort: false, pageSize: true },
  },
});`,
    mount(ctx) {
      let theme = ctx.theme;
      let mode: "server" | "client" = "server";
      let stickyMode = false;
      const allRows = buildPersonRows(120);
      let reqTimer: number | null = null;
      const t0 = performance.now();

      const scrollWrap = document.createElement("div");
      scrollWrap.style.cssText = "width:100%;height:100%;overflow:hidden;";
      const gridHost = document.createElement("div");
      gridHost.style.cssText = "width:100%;height:100%;";
      scrollWrap.appendChild(gridHost);
      ctx.stageEl.appendChild(scrollWrap);

      const columns = [
        { type: "seq" as const, title: "#", width: 56, fixed: "left" as const },
        { field: "employeeNo", title: "工号", width: 120, fixed: "left" as const, sortable: true },
        { field: "fullName", title: "姓名", width: 110, filter: true },
        { field: "department", title: "部门", width: 190, filter: { type: "select" as const } },
        { field: "city", title: "城市", width: 120, filter: { type: "select" as const } },
        { field: "jobTitle", title: "岗位", width: 170 },
        { field: "monthlySalary", title: "月薪", width: 130, align: "right" as const, sortable: true },
        { field: "bio", title: "工作简介", width: 320 },
      ];

      const loadServerPage = (page: number, pageSize: number, gridInst: ReturnType<typeof createGrid<PersonProfileRow>>): void => {
        if (reqTimer !== null) window.clearTimeout(reqTimer);
        gridInst.setLoading(true);
        reqTimer = window.setTimeout(() => {
          reqTimer = null;
          const start = (page - 1) * pageSize;
          const slice = allRows.slice(start, start + pageSize);
          gridInst.setData(slice);
          gridInst.setPagination({ total: allRows.length, currentPage: page, pageSize });
          gridInst.setLoading(false);
          ctx.updateMetrics({ rows: slice.length, cols: columns.length });
        }, 180);
      };

      const grid = createGrid<PersonProfileRow>(gridHost, {
        columns,
        data: allRows.slice(0, 15),
        rowKey: "id",
        rowHeight: 42,
        theme,
        stripe: true,
        stickyHeader: { scrollContainer: () => scrollWrap },
        pagination: {
          mode: "server",
          currentPage: 1,
          pageSize: 15,
          total: allRows.length,
          pageSizes: [10, 15, 30, 50],
          sticky: false,
        },
      });

      grid.on("page-change", (p) => {
        ctx.log(`page-change (${p.reason}) -> 第 ${p.currentPage}/${p.pageCount} 页，每页 ${p.pageSize} 条，共 ${p.total} 条`);
        if (mode === "server" && (p.reason === "page" || p.reason === "page-size")) {
          loadServerPage(p.currentPage, p.pageSize, grid);
        }
      });

      ctx.updateMetrics({
        rows: 15,
        cols: columns.length,
        initMs: Math.round((performance.now() - t0) * 10) / 10,
      });

      addSelect(
        ctx.toolbarEl,
        "模式",
        [
          { label: "后端分页 (server)", value: "server" },
          { label: "前端切片 (client)", value: "client" },
        ],
        "server",
        (v) => {
          mode = v as "server" | "client";
          if (mode === "client") {
            grid.setPagination({ mode: "client", currentPage: 1, pageSize: 15, sticky: stickyMode });
            grid.setData(allRows);
            ctx.updateMetrics({ rows: allRows.length });
            ctx.log("已切换为前端切片分页（120 条全量数据本地筛选排序后切片）");
          } else {
            grid.setPagination({ mode: "server", currentPage: 1, pageSize: 15, total: allRows.length, sticky: stickyMode });
            loadServerPage(1, 15, grid);
            ctx.log("已切换为后端分页（翻页时模拟异步接口请求）");
          }
        },
      );

      addCheckbox(ctx.toolbarEl, "吸底置底 (sticky + auto)", false, (checked) => {
        stickyMode = checked;
        if (checked) {
          scrollWrap.style.overflow = "auto";
          gridHost.style.height = "auto";
          grid.setHeight("auto");
          grid.setPagination({ sticky: true });
          ctx.log("已开启外层滚动 + 吸底置底分页，请向下滚动查看分页条与横向滚动条防重叠效果");
        } else {
          scrollWrap.scrollTop = 0;
          scrollWrap.style.overflow = "hidden";
          gridHost.style.height = "100%";
          grid.setHeight(undefined);
          grid.setPagination({ sticky: false });
          ctx.log("已切回固定容器高度模式");
        }
      });

      addButton(ctx.toolbarEl, "跳到第 3 页", () => {
        if (mode === "server") {
          loadServerPage(3, grid.getPagination().pageSize, grid);
        } else {
          grid.setPagination({ currentPage: 3 });
        }
      });

      return {
        setTheme: (next) => {
          theme = next;
          grid.setTheme(next);
        },
        getGrid: () => grid,
        destroy: () => {
          if (reqTimer !== null) window.clearTimeout(reqTimer);
          grid.destroy();
          scrollWrap.remove();
        },
      };
    },
  },
];

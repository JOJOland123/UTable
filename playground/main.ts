import { UTABLE_VERSION, createGrid } from "../src";
import type {
  CellRange,
  ClipboardConfig,
  ClipboardCopyMode,
  ColumnDef,
  ColumnStateSnapshot,
  GridDensity,
  GridInstance,
  GridTheme,
  GridThemeTokens,
  HistorySnapshot,
  OverflowMode,
  RowKey,
} from "../src";
import { EN_US_LOCALE, ZH_CN_LOCALE } from "../src/core";
import type { GridRenderDiagnostics, RowPositionMode } from "../src/dom";
import { createBannerLayerPlugin, createColumnSettingsPlugin } from "../src/plugins";
import {
  CURRENCY_SYMBOL_MAP,
  WIDE_EXTRA_FIELDS,
  buildOrgTreeRows,
  buildPersonRows,
  createManualPersonRow,
  salaryFormatter,
} from "./mockData";
import type { OrgTreeRow, PersonProfileRow } from "./mockData";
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

const COL_STATE_STORAGE_KEY = "utable-demo-col-state-v2";

const container = document.getElementById("grid-app");
const statusLine = document.getElementById("status-line");
const fpsEl = document.getElementById("m-fps");
const domEl = document.getElementById("m-dom");
const poolEl = document.getElementById("m-pool");
const headerEl = document.getElementById("m-header");
const initEl = document.getElementById("m-init");
const eventLogEl = document.getElementById("event-log");
const recInsEl = document.getElementById("rec-ins");
const recUpdEl = document.getElementById("rec-upd");
const recDelEl = document.getElementById("rec-del");
const recSelEl = document.getElementById("rec-sel");
const recRadioEl = document.getElementById("rec-radio");
const btnJumpRow = document.getElementById("btn-jump-row");
const btnJumpCol = document.getElementById("btn-jump-col");

const inputSearch = document.getElementById("input-search") as HTMLInputElement | null;
const btnClearSearch = document.getElementById("btn-clear-search");
const btnViewPopover = document.getElementById("btn-view-popover");
const panelView = document.getElementById("panel-view");
const btnColPopover = document.getElementById("btn-col-popover");
const panelCol = document.getElementById("panel-col");
const colConfigList = document.getElementById("col-config-list");

const optRowHeight = document.getElementById("opt-row-height") as HTMLSelectElement | null;
const optPosMode = document.getElementById("opt-pos-mode") as HTMLSelectElement | null;
const optFormMode = document.getElementById("opt-form-mode") as HTMLSelectElement | null;
const optBorder = document.getElementById("opt-border") as HTMLSelectElement | null;
const optStripe = document.getElementById("opt-stripe") as HTMLInputElement | null;
const optRowGap = document.getElementById("opt-row-gap") as HTMLInputElement | null;
const optSelectOnRow = document.getElementById("opt-select-on-row") as HTMLInputElement | null;
const optPinnedTop = document.getElementById("opt-pinned-top") as HTMLInputElement | null;
const optPinnedBottom = document.getElementById("opt-pinned-bottom") as HTMLInputElement | null;
const optRowBefore = document.getElementById("opt-row-before") as HTMLInputElement | null;
const optRowAfter = document.getElementById("opt-row-after") as HTMLInputElement | null;
const optScrollbarXPos = document.getElementById("opt-scrollbar-x-pos") as HTMLSelectElement | null;
const optPeopleGrouping = document.getElementById("opt-people-grouping") as HTMLSelectElement | null;
const optCrosshair = document.getElementById("opt-crosshair") as HTMLInputElement | null;
const optDensity = document.getElementById("opt-density") as HTMLSelectElement | null;
const optThemeTokens = document.getElementById("opt-theme-tokens") as HTMLSelectElement | null;
const optOverflowMode = document.getElementById("opt-overflow-mode") as HTMLSelectElement | null;
const optLocale = document.getElementById("opt-locale") as HTMLSelectElement | null;
const optPluginsDemo = document.getElementById("opt-plugins-demo") as HTMLInputElement | null;
const btnThemeToggle = document.getElementById("btn-theme-toggle") as HTMLButtonElement | null;
const btnValidate = document.getElementById("btn-validate");
const btnUndo = document.getElementById("btn-undo") as HTMLButtonElement | null;
const btnRedo = document.getElementById("btn-redo") as HTMLButtonElement | null;
const btnSearchOpen = document.getElementById("btn-search-open") as HTMLButtonElement | null;
const btnLoadingDemo = document.getElementById("btn-loading-demo") as HTMLButtonElement | null;
const btnEmptyDemo = document.getElementById("btn-empty-demo") as HTMLButtonElement | null;
const btnDialogModal = document.getElementById("btn-dialog-modal") as HTMLButtonElement | null;
const nativeDemoDialog = document.getElementById("native-demo-dialog") as HTMLDialogElement | null;
const nativeDialogGridMount = document.getElementById("native-dialog-grid");

const recordsetModal = document.getElementById("recordset-modal");
const recordsetPreview = document.getElementById("recordset-preview");

type DemoScene = "people" | "tree" | "showcase";
type DemoCopyMode = ClipboardCopyMode | "custom";
type DiagnosticGrid<Row> = GridInstance<Row> & {
  getDiagnostics?: () => GridRenderDiagnostics;
  setRowPositionMode?: (mode: RowPositionMode) => void;
};

let currentScene: DemoScene = "people";
let copyModeOption: DemoCopyMode = "auto";
let includeCopyHeaders = false;
let currentRows = 50000;
let currentCols = 500;
let masterRows: PersonProfileRow[] = [];
let treeMasterRows: OrgTreeRow[] = [];
let showcaseRows: PersonProfileRow[] = [];
let showcaseMode: "span" | "group" = "span";
let currentColumnIds: string[] = [];
let dynamicHeight = true;
let positionMode: RowPositionMode = "transform";
let formRenderMode: FormRenderMode = "fast";
let borderMode: "full" | "inner" | "outer" | "none" = "full";
let scrollbarXPosOption: "bottom" | "top" = "bottom";
let peopleGroupingField: "" | "department" | "memberStatus" = "";
let stripeEnabled = true;
let rowGapEnabled = false;
let selectOnRowClick = false;
let pinnedTopEnabled = false;
let pinnedBottomEnabled = false;
let rowBeforeEnabled = false;
let rowAfterEnabled = false;
let crosshairEnabled = true;
let currentTheme: GridTheme = "light";
let densityMode: GridDensity = "default";
let themeTokenPreset = "default";
let overflowMode: OverflowMode = "tooltip";
let localeMode: "zh" | "en" = "zh";
let pluginsEnabled = false;
let isEmptyDemo = false;
let nextManualId = 100000;
let savedColState: ColumnStateSnapshot[] | null = null;
let dialogGrid: GridInstance<PersonProfileRow> | null = null;

const TOKEN_PRESETS: Record<string, GridThemeTokens | null> = {
  default: null,
  emerald: { primaryColor: "#0d9488", primaryHover: "#0f766e", radius: 10 },
  violet: { primaryColor: "#7c3aed", primaryHover: "#6d28d9", radius: 8 },
  amber: { primaryColor: "#d97706", primaryHover: "#b45309", radius: 6 },
};

function getSelectedThemeTokens(): GridThemeTokens | undefined {
  return TOKEN_PRESETS[themeTokenPreset] ?? undefined;
}

function mountPluginsIfEnabled<Row>(target: GridInstance<Row>): void {
  if (!pluginsEnabled) return;
  target
    .use(
      createColumnSettingsPlugin({
        title: "插件工具栏 · 列显隐与 CSV 导出",
        settingsButtonText: "列配置(插件)",
        exportButtonText: "导出 CSV",
      }),
    )
    .use(
      createBannerLayerPlugin("demo:banner-layer", "header-after", (el, g) => {
        el.style.cssText =
          "padding:5px 12px;font-size:12px;background:rgba(33,150,243,0.08);color:var(--ut-primary-color);border-bottom:1px solid var(--ut-border-color);";
        const sync = () => {
          el.textContent = `Banner 图层插件：当前共 ${g.getData().length.toLocaleString()} 条记录（支持 header-after / body-overlay / footer-after）`;
        };
        sync();
        return g.on("filter-change", sync);
      }),
    );
}

function syncHistoryButtons(snapshot?: HistorySnapshot): void {
  const cur = snapshot ?? { canUndo: false, canRedo: false, undoCount: 0, redoCount: 0, dirtyCount: 0 };
  if (btnUndo) {
    btnUndo.disabled = !cur.canUndo;
    btnUndo.textContent = cur.undoCount > 0 ? `撤销 (${cur.undoCount})` : "撤销";
  }
  if (btnRedo) {
    btnRedo.disabled = !cur.canRedo;
    btnRedo.textContent = cur.redoCount > 0 ? `重做 (${cur.redoCount})` : "重做";
  }
}

function flattenLeafColumns<Row>(cols: readonly ColumnDef<Row>[]): ColumnDef<Row>[] {
  const result: ColumnDef<Row>[] = [];
  const walk = (list: readonly ColumnDef<Row>[]): void => {
    for (let i = 0; i < list.length; i++) {
      const c = list[i]!;
      if (c.children && c.children.length > 0) {
        walk(c.children);
      } else {
        result.push(c);
      }
    }
  };
  walk(cols);
  return result;
}

function updateValidateButtonState(errorCount: number): void {
  if (!btnValidate) return;
  btnValidate.textContent = errorCount > 0 ? `全表校验 (${errorCount})` : "全表校验";
  btnValidate.classList.toggle("is-has-errors", errorCount > 0);
}

let grid: DiagnosticGrid<PersonProfileRow> | null = null;
let treeGrid: DiagnosticGrid<OrgTreeRow> | null = null;
let showcaseGrid: DiagnosticGrid<PersonProfileRow> | null = null;

function getActiveGrid(): GridInstance<PersonProfileRow> | GridInstance<OrgTreeRow> | null {
  if (currentScene === "tree") return treeGrid;
  if (currentScene === "showcase") return showcaseGrid;
  return grid;
}

function getActiveDiagnostics(): GridRenderDiagnostics | undefined {
  if (currentScene === "tree") return treeGrid?.getDiagnostics?.();
  if (currentScene === "showcase") return showcaseGrid?.getDiagnostics?.();
  return grid?.getDiagnostics?.();
}

function destroyAllGrids(): void {
  grid?.destroy();
  grid = null;
  treeGrid?.destroy();
  treeGrid = null;
  showcaseGrid?.destroy();
  showcaseGrid = null;
  syncHistoryButtons();
  if (container) {
    container.classList.remove("is-showcase-host");
    container.textContent = "";
  }
}

function setLog(msg: string): void {
  if (eventLogEl) eventLogEl.textContent = msg;
}

function refreshRecordsetSummary(): void {
  const active = getActiveGrid();
  if (!active) return;
  const rs = active.getRecordset();
  if (recInsEl) recInsEl.textContent = String(rs.insertRecords.length);
  if (recUpdEl) recUpdEl.textContent = String(rs.updateRecords.length);
  if (recDelEl) recDelEl.textContent = String(rs.removeRecords.length);
}

function refreshSelectionSummary(): void {
  const active = getActiveGrid();
  if (!active) return;
  const sel = active.getSelectionState();
  if (recSelEl) recSelEl.textContent = sel.selectedCount.toLocaleString();
  const radioKey = active.getRadioRowKey();
  if (recRadioEl) recRadioEl.textContent = radioKey === null ? "-" : `#${String(radioKey)}`;
}

function updateStatusBanner(rowCount: number, colCount: number, dataGenMs?: number): void {
  if (!statusLine) return;
  const genText = dataGenMs !== undefined ? `（数据生成 ${dataGenMs.toFixed(1)} ms）` : "";
  if (currentScene === "tree") {
    statusLine.textContent = `UTable v${UTABLE_VERSION} | 组织架构树场景：当前展开 ${rowCount.toLocaleString()} 个可见节点 × ${colCount} 列${genText} | 边框：${borderMode}`;
    return;
  }
  statusLine.textContent = `UTable v${UTABLE_VERSION} | ${rowCount.toLocaleString()} 人 × ${colCount} 列${genText} | 行高：${dynamicHeight ? "动态自适应" : "固定 104px"} | 边框：${borderMode}`;
}

function buildColumns(colCount: number): ColumnDef<PersonProfileRow>[] {
  const actionRenderer = createActionRenderer((actionName, row) => {
    setLog(`操作触发 [${actionName}] -> ${row.fullName || row.employeeNo} (${row.employeeNo})`);
    refreshRecordsetSummary();
  });

  const leftFixedCols: ColumnDef<PersonProfileRow>[] = [
    {
      id: "select",
      type: "checkbox",
      title: "",
      width: 40,
      fixed: "left",
      resizable: false,
    },
    {
      id: "radio",
      type: "radio",
      title: "单选",
      width: 44,
      fixed: "left",
      resizable: false,
    },
    {
      id: "expand",
      type: "expand",
      title: "详情",
      width: 44,
      fixed: "left",
      resizable: false,
    },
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
          title: "工号 / 部门 / 岗位性质",
          width: 204,
          sortable: true,
          filter: {
            type: "text",
            placeholder: "工号 / 部门 / 岗位...",
          },
          headerRenderer: createStackedHeaderRenderer(["员工工号", "岗位 / 所属部门", "用工性质"]),
          cellRenderer: personCardRenderer,
        },
      ],
    },
  ];

  const groupedCoreCenterCols: ColumnDef<PersonProfileRow>[] = [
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
          tooltipRenderer: {
            mount(tipEl, params) {
              const card = document.createElement("div");
              card.style.cssText = "display:flex;flex-direction:column;gap:5px;min-width:190px;";
              const title = document.createElement("strong");
              title.textContent = params.row
                ? `${params.row.archiveCode} · ${params.row.fullName}`
                : params.defaultText;
              const sub = document.createElement("div");
              sub.style.cssText = "font-size:11.5px;opacity:.85;";
              sub.textContent = params.row
                ? `${params.row.department}（${params.row.workMode}）`
                : "";
              const actions = document.createElement("div");
              actions.style.cssText = "display:flex;justify-content:flex-end;";
              const copyBtn = document.createElement("button");
              copyBtn.type = "button";
              copyBtn.className = "ut-biz-op-btn";
              copyBtn.textContent = "复制档案号";
              copyBtn.addEventListener("click", () => {
                if (params.row) {
                  void navigator.clipboard?.writeText(params.row.archiveCode);
                  copyBtn.textContent = "已复制";
                }
              });
              actions.appendChild(copyBtn);
              card.append(title, sub, actions);
              tipEl.replaceChildren(card);
            },
          },
        },
        {
          id: "tags",
          title: "标签",
          width: 102,
          cellRenderer: tagListRenderer,
        },
      ],
    },
    {
      id: "grp_career",
      title: "项目履历与个人定位",
      children: [
        {
          id: "experiences",
          title: "所在团队 / 在岗周期 / 代表项目 / 职级",
          width: 332,
          headerRenderer: createStackedHeaderRenderer(["团队 / 起止时间", "常驻地 / 代表项目 / 角色 / 职级"]),
          cellRenderer: experiencesRenderer,
        },
        {
          id: "contact",
          field: "email",
          title: "企业邮箱 / 分机",
          width: 186,
          headerRenderer: createStackedHeaderRenderer(["工作邮箱", "内部办公分机"]),
          cellRenderer: contactRenderer,
        },
        {
          id: "identityForm",
          field: "fullName",
          fields: ["fullName", "seniorityBand", "city"],
          title: "姓名 / 定位 / 城市",
          width: 198,
          titleHelp: "复刻业务表 default 插槽内联多表单：点击激活编辑并触发 row-change / 校验自动消红",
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
          titleHelp: "修改月薪或基本薪资会实时触发同行浮动占比列与右侧汇总列联动重算",
          headerRenderer: createStackedHeaderRenderer(["月度总包 / 币种", "基本薪资（联动浮动）"]),
          cellRenderer: inlineCompensationRenderer,
          summary: (rows) => {
            let total = 0;
            for (let i = 0; i < rows.length; i++) total += rows[i]!.monthlySalary;
            return `月薪 ¥${salaryFormatter.format(total)}`;
          },
        },
        {
          id: "bonusSummary",
          field: "baseSalary",
          title: "浮动绩效 / 带队",
          width: 132,
          cellRenderer: bonusSummaryRenderer,
          summary: (rows) => {
            let total = 0;
            for (let i = 0; i < rows.length; i++) {
              const r = rows[i]!;
              total += r.monthlySalary - r.baseSalary;
            }
            return `浮动 ¥${salaryFormatter.format(total)}`;
          },
        },
      ],
    },
    {
      id: "grp_growth",
      title: "入转调续与成长培养",
      children: [
        {
          id: "milestones",
          field: "joinDate",
          title: "入职 / 转正 / 续签",
          width: 158,
          headerRenderer: createStackedHeaderRenderer(["入职日期", "转正日期", "合同续签日"]),
          cellRenderer: milestonesRenderer,
        },
        {
          id: "skills",
          title: "核心能力评定",
          width: 184,
          cellRenderer: skillsRenderer,
        },
        {
          id: "mentorLevel",
          field: "mentorGroup",
          title: "评审组 / 职级 / 渠道",
          width: 146,
          headerRenderer: createStackedHeaderRenderer(["评审委员会", "职级代码 / 来源"]),
          cellRenderer: mentorLevelRenderer,
        },
        {
          id: "mentorTenure",
          field: "mentorName",
          title: "直属导师 / 司龄",
          width: 142,
          headerRenderer: createStackedHeaderRenderer(["直属导师", "HRBP / 在职司龄"]),
          cellRenderer: mentorTenureRenderer,
        },
      ],
    },
    {
      id: "bio",
      field: "bio",
      title: "个人简介（动态撑高）",
      width: 246,
      wrap: true,
      titleHelp: "开启 wrap: true，1~5 行人物画像与多段履历共同驱动精准动态行高",
    },
  ];

  const rightFixedCols: ColumnDef<PersonProfileRow>[] = [
    {
      id: "statusSalary",
      field: "monthlySalary",
      title: "状态 / 月薪",
      width: 168,
      fixed: "right",
      sortable: true,
      filter: {
        type: "select",
        options: [
          { label: "正式在职", value: "ACTIVE" },
          { label: "试用期中", value: "PROBATION" },
          { label: "晋升评审", value: "REVIEWING" },
          { label: "活水转岗", value: "TRANSFERRING" },
          { label: "重点关注", value: "URGENT_CARE" },
          { label: "已办理离任", value: "ALUMNI" },
        ],
        predicate: (row, val) => Boolean(val.selectedValues?.includes(row.memberStatus)),
      },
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
      width: 136,
      fixed: "right",
      resizable: false,
      cellRenderer: actionRenderer,
    },
  ];

  const coreFlatCount = flattenLeafColumns(groupedCoreCenterCols).length;
  const reservedFixed = flattenLeafColumns(leftFixedCols).length + rightFixedCols.length;
  const centerQuota = Math.max(0, colCount - reservedFixed);
  const centerCols: ColumnDef<PersonProfileRow>[] = [];

  if (centerQuota >= coreFlatCount) {
    centerCols.push(...groupedCoreCenterCols);
  } else {
    const coreLeaves = flattenLeafColumns(groupedCoreCenterCols);
    for (let i = 0; i < centerQuota; i++) {
      centerCols.push(coreLeaves[i]!);
    }
  }

  const extraCount = Math.max(0, centerQuota - coreFlatCount);
  for (let i = 0; i < extraCount; i++) {
    const label =
      i < WIDE_EXTRA_FIELDS.length
        ? WIDE_EXTRA_FIELDS[i]!
        : i % 2 === 0
          ? `年度评价 #${i + 1}`
          : `成长指标 #${i + 1}`;
    const extIdx = i + 1;
    centerCols.push({
      id: `ext_${extIdx}`,
      title: label,
      width: 132,
      formatter: ({ row }) => `${label.slice(0, 4)}-${(row.id + extIdx * 13) % 997}`,
    });
  }

  return [...leftFixedCols, ...centerCols, ...rightFixedCols];
}

function getFilteredRows(keyword: string): PersonProfileRow[] {
  const q = keyword.trim().toLowerCase();
  if (!q) return masterRows;
  const matched: PersonProfileRow[] = [];
  for (let i = 0; i < masterRows.length; i++) {
    const row = masterRows[i]!;
    if (
      (row.employeeNo ?? "").toLowerCase().includes(q) ||
      (row.archiveCode ?? "").toLowerCase().includes(q) ||
      (row.fullName ?? "").toLowerCase().includes(q) ||
      (row.email ?? "").toLowerCase().includes(q) ||
      (row.department ?? "").toLowerCase().includes(q) ||
      (row.bio ?? "").toLowerCase().includes(q) ||
      row.experiences.some(
        (e) =>
          (e.org ?? "").toLowerCase().includes(q) ||
          (e.project ?? "").toLowerCase().includes(q),
      )
    ) {
      matched.push(row);
    }
  }
  return matched;
}

function renderColumnConfigList(): void {
  const active = getActiveGrid();
  if (!active || !colConfigList) return;
  const snapshots = active.getColumnState();
  const titleMap = new Map<string, string>();
  const colsForTitle =
    currentScene === "tree"
      ? flattenLeafColumns<OrgTreeRow>(buildTreeColumns()).map((c) => ({
          id: c.id,
          title: c.title || (c.type === "checkbox" ? "多选框" : c.type || c.id),
        }))
      : flattenLeafColumns<PersonProfileRow>(buildColumns(currentCols)).map((c) => ({
          id: c.id,
          title: c.title || (c.type === "checkbox" ? "多选框" : c.type || c.id),
        }));
  for (const col of colsForTitle) {
    titleMap.set(col.id, col.title);
  }

  colConfigList.innerHTML = "";
  const showCount = Math.min(snapshots.length, 24);
  for (let i = 0; i < showCount; i++) {
    const snap = snapshots[i]!;
    if (snap.id === "select" || snap.id === "radio" || snap.id === "expand") continue;

    const item = document.createElement("div");
    item.className = "ut-col-item";

    const left = document.createElement("label");
    left.className = "ut-col-item-left";
    const cb = document.createElement("input");
    cb.type = "checkbox";
    cb.checked = snap.visible ?? true;
    cb.addEventListener("change", () => {
      const target = getActiveGrid();
      if (!target) return;
      const next = target.getColumnState().map((s) =>
        s.id === snap.id ? { ...s, visible: cb.checked } : s,
      );
      target.applyColumnState(next);
      setLog(`applyColumnState -> ${snap.id} visible=${String(cb.checked)}`);
    });
    const label = document.createElement("span");
    label.textContent = titleMap.get(snap.id) ?? snap.id;
    left.append(cb, label);

    const pinGroup = document.createElement("div");
    pinGroup.className = "ut-pin-group";
    const modes: Array<{ fixed: "left" | "right" | null; text: string }> = [
      { fixed: "left", text: "左" },
      { fixed: null, text: "中" },
      { fixed: "right", text: "右" },
    ];
    for (const m of modes) {
      const btn = document.createElement("button");
      btn.type = "button";
      btn.className = `ut-pin-btn${snap.fixed === m.fixed ? " is-active" : ""}`;
      btn.textContent = m.text;
      btn.addEventListener("click", () => {
        const target = getActiveGrid();
        if (!target) return;
        const next = target.getColumnState().map((s) =>
          s.id === snap.id ? { ...s, fixed: m.fixed } : s,
        );
        target.applyColumnState(next);
        renderColumnConfigList();
        setLog(`applyColumnState -> 调整列 ${snap.id} 固定位置为「${m.text}」`);
      });
      pinGroup.appendChild(btn);
    }

    item.append(left, pinGroup);
    colConfigList.appendChild(item);
  }
}

function buildTreeColumns(): ColumnDef<OrgTreeRow>[] {
  return [
    {
      id: "drag",
      type: "drag",
      title: "",
      width: 38,
      fixed: "left",
      resizable: false,
    },
    {
      id: "select",
      type: "checkbox",
      title: "多选插槽",
      width: 126,
      fixed: "left",
      resizable: false,
      cellRenderer: createTreeSelectorSlotRenderer(),
    },
    {
      id: "radio",
      type: "radio",
      title: "单选",
      width: 46,
      fixed: "left",
      resizable: false,
    },
    {
      id: "name",
      field: "name",
      title: "组织与成员名称（树节点）",
      width: 268,
      fixed: "left",
      sortable: true,
    },
    {
      id: "code",
      field: "code",
      title: "成员编码",
      width: 132,
      sortable: true,
    },
    {
      id: "currency",
      field: "currency",
      title: "币种",
      width: 72,
      align: "center",
    },
    {
      id: "grp_tree_budget",
      title: "预算与绩效指标（分组表头）",
      children: [
        {
          id: "amount",
          field: "amount",
          title: "月度预算",
          width: 132,
          align: "right",
          sortable: true,
          formatter: ({ value, row }) =>
            `${CURRENCY_SYMBOL_MAP[row.currency] ?? "¥"}${salaryFormatter.format(Number(value))}`,
          summary: (rows) => {
            let total = 0;
            for (let i = 0; i < rows.length; i++) total += rows[i]!.amount;
            return `¥${salaryFormatter.format(total)}`;
          },
        },
        {
          id: "taxRate",
          field: "taxRate",
          title: "绩效系数",
          width: 88,
          align: "right",
          formatter: ({ value }) => `${(Number(value) * 100).toFixed(0)}%`,
        },
        {
          id: "settledAmount",
          field: "settledAmount",
          title: "已发总额",
          width: 132,
          align: "right",
          sortable: true,
          formatter: ({ value, row }) =>
            `${CURRENCY_SYMBOL_MAP[row.currency] ?? "¥"}${salaryFormatter.format(Number(value))}`,
          summary: (rows) => {
            let total = 0;
            for (let i = 0; i < rows.length; i++) total += rows[i]!.settledAmount;
            return `¥${salaryFormatter.format(total)}`;
          },
        },
      ],
    },
    {
      id: "owner",
      field: "owner",
      title: "团队负责人",
      width: 112,
    },
    {
      id: "remark",
      field: "remark",
      title: "成员特点与说明（支持框选复制/粘贴）",
      width: 280,
      flex: 1,
    },
  ];
}

function buildPeopleClipboardConfig(): ClipboardConfig<PersonProfileRow> {
  if (copyModeOption === "custom") {
    return {
      enabled: true,
      allowPaste: true,
      copyMode: "textContent",
      includeHeaders: includeCopyHeaders,
      copyCellValue: ({ colId, row, defaultText }) =>
        `[${colId}#${row.id}] ${defaultText || "-"}`,
    };
  }
  return {
    enabled: true,
    allowPaste: true,
    copyMode: copyModeOption,
    includeHeaders: includeCopyHeaders,
  };
}

function buildTreeClipboardConfig(): ClipboardConfig<OrgTreeRow> {
  const base: ClipboardConfig<OrgTreeRow> = {
    enabled: true,
    allowPaste: true,
    copyMode: copyModeOption === "custom" ? "formatted" : copyModeOption,
    includeHeaders: includeCopyHeaders,
    parseCellValue: ({ text, row, colId, oldValue }) => {
      if (row.locked) return oldValue;
      const trimmed = text.trim();
      if (colId === "amount" || colId === "settledAmount") {
        const cleaned = trimmed.replace(/[¥$€HK￥,\s]/g, "");
        const num = Number(cleaned);
        return cleaned !== "" && !Number.isNaN(num) ? Number(num.toFixed(2)) : oldValue;
      }
      if (colId === "taxRate") {
        if (trimmed.endsWith("%")) {
          const pct = Number(trimmed.slice(0, -1).trim());
          return !Number.isNaN(pct) ? Number((pct / 100).toFixed(4)) : oldValue;
        }
        const num = Number(trimmed);
        return trimmed !== "" && !Number.isNaN(num) ? Number(num.toFixed(4)) : oldValue;
      }
      if (typeof oldValue === "number") {
        const num = Number(trimmed);
        return trimmed !== "" && !Number.isNaN(num) ? num : oldValue;
      }
      return text;
    },
  };
  if (copyModeOption === "custom") {
    base.copyCellValue = ({ row, colId, defaultText }) =>
      `[${row.code}:${colId}] ${defaultText}`;
  }
  return base;
}

function syncClipboardConfig(): void {
  if (currentScene === "tree" && treeGrid) {
    treeGrid.setClipboardConfig(buildTreeClipboardConfig());
  } else if (grid) {
    grid.setClipboardConfig(buildPeopleClipboardConfig());
  }
}

function bindRangeClipboardEvents<Row>(instance: GridInstance<Row>): void {
  instance.on("range-selection-change", ({ range }) => {
    setLog(
      range
        ? `range-selection-change -> 第 ${range.startRow + 1}..${range.endRow + 1} 行 (${range.startColId} -> ${range.endColId})`
        : "range-selection-change -> 已清空选区",
    );
  });

  instance.on("copy", ({ rows, cols, text }) => {
    (window as Window & { __lastCopiedText?: string }).__lastCopiedText = text;
    const preview = text.replace(/\n/g, " / ").slice(0, 72);
    const suffix = text.length > 72 ? "..." : "";
    setLog(`copy [${copyModeOption}] -> ${rows} 行 × ${cols} 列 TSV（${text.length} 字符）：${preview}${suffix}`);
  });

  instance.on("paste", ({ updatedRows, range }) => {
    refreshRecordsetSummary();
    setLog(`paste -> 已粘贴回填 ${updatedRows} 行（起于第 ${range.startRow + 1} 行 ${range.startColId}）`);
  });

  instance.on("history-change", (snap) => {
    syncHistoryButtons(snap);
  });

  instance.on("search-change", (res) => {
    if (!res.query.trim()) {
      setLog("search-change -> 已清空表内查找高亮");
    } else {
      const idx = res.total > 0 ? res.activeIndex + 1 : 0;
      const suffix = res.truncated ? "+" : "";
      setLog(`search-change -> "${res.query}" 命中 ${idx} / ${res.total}${suffix}`);
    }
  });

  instance.on("filter-change", ({ activeCount, triggerColId }) => {
    setLog(
      activeCount > 0
        ? `filter-change -> 列 ${triggerColId ?? "all"} 更新，当前生效 ${activeCount} 个列筛选（匹配 ${instance.getData().length.toLocaleString()} 行）`
        : "filter-change -> 已清除全部列筛选，恢复全量数据",
    );
  });
}

function mountBenchmark(rowCount: number, colCount: number, regenerateData = true): void {
  if (!container) return;
  currentRows = rowCount;
  currentCols = colCount;

  destroyAllGrids();
  const dataGenStart = performance.now();
  const columns = buildColumns(colCount);
  const flatLeaves = flattenLeafColumns(columns);
  currentColumnIds = flatLeaves.map((c) => c.id);
  if (regenerateData || masterRows.length === 0) {
    masterRows = buildPersonRows(rowCount);
    // 预置 2 条用于演示全表字段校验（含 1 条视口内 + 1 条第 25,006 行虚拟屏外）
    if (masterRows[2]) {
      masterRows[2].fullName = "";
      masterRows[2].monthlySalary = 0;
    }
    const offscreenIdx = Math.min(25005, masterRows.length - 1);
    if (offscreenIdx > 2 && masterRows[offscreenIdx]) {
      masterRows[offscreenIdx]!.monthlySalary = -180;
    }
  }
  const activeData = inputSearch?.value ? getFilteredRows(inputSearch.value) : masterRows;
  const dataGenMs = performance.now() - dataGenStart;

  if (btnJumpRow) {
    btnJumpRow.textContent = `跳第 ${Math.floor(rowCount / 2).toLocaleString()} 行`;
  }
  if (btnJumpCol) {
    btnJumpCol.textContent = `跳第 ${Math.floor(colCount / 2)} 列`;
  }

  const expandRenderer = createPersonExpandRenderer();
  const rowAfterRenderer = createRowAfterRenderer();
  const pinnedNoticeRows: PersonProfileRow[] = pinnedTopEnabled
    ? [
        {
          ...createManualPersonRow(990001),
          employeeNo: "NOTICE-置顶成员",
          department: "组织发展委员会",
          employmentType: "重点置顶",
          archiveCode: "PIN-TOP-01",
          workMode: "置顶关注",
          fullName: "核心导师代表",
          monthlySalary: 38000,
          baseSalary: 31000,
          bio: "永久置顶行（pinnedTopRows）：表头下方常驻吸顶，横向 500 列同步对齐。",
          memberStatus: "URGENT_CARE",
        },
      ]
    : [];
  const pinnedBottomNoticeRows: PersonProfileRow[] = pinnedBottomEnabled
    ? [
        {
          ...createManualPersonRow(990002),
          employeeNo: "BENCH-置底基线",
          department: "预算核算基准线",
          employmentType: "置底对照",
          archiveCode: "PIN-BOT-01",
          workMode: "置底固定",
          fullName: "年度目标基准",
          monthlySalary: 25000,
          baseSalary: 20000,
          bio: "永久置底固定行（pinnedBottomRows）：位于滚动表体下方与自动汇总行上方。",
          memberStatus: "ACTIVE",
        },
      ]
    : [];

  updateValidateButtonState(0);

  const renderStart = performance.now();
  grid = createGrid<PersonProfileRow>(
    container,
    {
      columns,
      data: activeData,
      getRowKey: (row) => row.id,
      rowHeight: dynamicHeight ? "auto" : 104,
      rowGap: rowGapEnabled ? 6 : 0,
      stripe: stripeEnabled,
      highlightCurrentRow: true,
      border: borderMode,
      theme: currentTheme,
      density: densityMode,
      themeTokens: getSelectedThemeTokens(),
      showOverflow: overflowMode,
      locale: localeMode === "en" ? EN_US_LOCALE : ZH_CN_LOCALE,
      pinnedTopRows: pinnedNoticeRows,
      pinnedBottomRows: pinnedBottomNoticeRows,
      showSummary: true,
      summaryLabel: "全员汇总",
      expandable: {
        height: "auto",
        renderer: expandRenderer,
      },
      getRowBefore: rowBeforeEnabled
        ? (row) => ({
            height: 24,
            renderer: {
              mount(el) {
                const div = document.createElement("div");
                div.className = "ut-row-after-strip";
                div.textContent = `行前提示（getRowBefore）：#${row.id} ${row.department} · ${row.employmentType}`;
                el.replaceChildren(div);
              },
            },
          })
        : undefined,
      getRowAfter: rowAfterEnabled
        ? () => ({
            height: 28,
            renderer: rowAfterRenderer,
          })
        : undefined,
      rowSchema: (row) => {
        const errs: Record<string, string> = {};
        if (!row.fullName.trim()) errs.fullName = "成员姓名不能为空";
        if (row.monthlySalary <= 0) errs.monthlySalary = "月薪预算必须大于 0";
        else if (row.monthlySalary < row.baseSalary) {
          errs.monthlySalary = "月薪总额不可低于基本薪资";
        }
        return Object.keys(errs).length > 0 ? errs : null;
      },
      selection: { selectOnRowClick },
      rangeSelection: true,
      scrollbarXPosition: scrollbarXPosOption,
      focusExpand: { minWidth: 260, onlyWhenOverflow: true },
      columnDraggable: true,
      rowResizable: true,
      grouping: peopleGroupingField
        ? {
            fields: [peopleGroupingField],
            stickyGroupHeader: true,
            aggregators: { compForm: "sum", bonusSummary: "avg" },
          }
        : undefined,
      clipboard: buildPeopleClipboardConfig(),
      statusBar: true,
      undoRedo: true,
      contextMenu: true,
      search: true,
      flashChanges: true,
      highlightCrosshair: crosshairEnabled,
      cellClassName: ({ colId }) => (colId === "seq" ? "ut-demo-id" : ""),
    },
    { rowPositionMode: positionMode },
  );
  const renderMs = performance.now() - renderStart;

  mountPluginsIfEnabled(grid);
  isEmptyDemo = false;
  if (btnEmptyDemo) btnEmptyDemo.textContent = "空数据";
  bindRangeClipboardEvents(grid);

  grid.on("column-reorder", ({ sourceColId, targetColId, position }) => {
    setLog(`column-reorder -> ${sourceColId} -> ${targetColId} (${position})`);
  });
  grid.on("row-resize", ({ rowKey, height }) => {
    setLog(`row-resize -> #${String(rowKey)} 行高调整为 ${height}px`);
  });
  grid.on("group-expand-change", ({ groupKey, expanded }) => {
    setLog(`group-expand-change -> ${groupKey === null ? "全部分组" : String(groupKey)} ${expanded ? "展开" : "收起"}`);
  });

  grid.on("validation-change", ({ errorCount }) => {
    updateValidateButtonState(errorCount);
    setLog(
      errorCount > 0
        ? `validation-change -> 当前存在 ${errorCount} 行校验失败（含虚拟屏外人员），修改合法即自动消红`
        : "validation-change -> 全表校验全部通过（已清红）",
    );
  });

  grid.on("expand-change", ({ rowKey, expanded, expandedRowKeys }) => {
    setLog(
      `expand-change -> #${String(rowKey)} ${expanded ? "展开" : "收起"}（当前已展开 ${expandedRowKeys.length} 条档案详情）`,
    );
  });

  grid.on("row-change", (payload) => {
    const summary = payload.changes
      .map((c) => `${c.field}: ${String(c.oldValue)} -> ${String(c.newValue)}`)
      .join(" | ");
    setLog(`row-change [${payload.source}] #${String(payload.rowKey)} ${payload.row.fullName || payload.row.employeeNo} -> ${summary}`);
    refreshRecordsetSummary();
  });

  grid.on("selection-change", ({ state }) => {
    refreshSelectionSummary();
    setLog(
      `selection-change -> 已多选 ${state.selectedCount.toLocaleString()} 位成员（${state.selectAllMode ? "O(1) 全选排除法" : "常规主键集"} | 表头: ${state.headerState}）`,
    );
  });

  grid.on("radio-change", ({ rowKey, row }) => {
    refreshSelectionSummary();
    setLog(
      rowKey === null
        ? "radio-change -> 已清空单选"
        : `radio-change -> 选中成员 #${String(rowKey)} (${row?.fullName || row?.employeeNo || "-"})`,
    );
  });

  grid.on("sort-change", ({ sorts }) => {
    const text =
      sorts.length === 0
        ? "无排序"
        : sorts.map((s) => `${s.colId}:${s.order}`).join(", ");
    setLog(`sort-change -> [${text}]`);
  });

  grid.on("row-click", ({ row, rowIndex }) => {
    setLog(`row-click -> 第 ${rowIndex + 1} 行 ${row.fullName || row.employeeNo} (${row.employeeNo})`);
  });

  refreshRecordsetSummary();
  refreshSelectionSummary();
  renderColumnConfigList();
  if (initEl) initEl.textContent = `${renderMs.toFixed(1)} ms`;
  if (domEl) {
    const root = container.querySelector(".ut-root");
    if (root) domEl.textContent = String(root.querySelectorAll("*").length);
  }
  updateStatusBanner(activeData.length, flatLeaves.length, regenerateData ? dataGenMs : undefined);
}

function mountTreeScene(regenerateData = false): void {
  if (!container) return;

  destroyAllGrids();
  const dataGenStart = performance.now();
  if (regenerateData || treeMasterRows.length === 0) {
    treeMasterRows = buildOrgTreeRows();
  }
  const columns = buildTreeColumns();
  const firstGroup = treeMasterRows[0];
  const firstDept = firstGroup?.children?.[0];
  const defaultExpandedKeys: RowKey[] = [];
  if (firstGroup) defaultExpandedKeys.push(firstGroup.id);
  if (firstDept) defaultExpandedKeys.push(firstDept.id);
  const dataGenMs = performance.now() - dataGenStart;

  const renderStart = performance.now();
  treeGrid = createGrid<OrgTreeRow>(
    container,
    {
      columns,
      data: treeMasterRows,
      getRowKey: (row) => row.id,
      rowHeight: 40,
      rowGap: rowGapEnabled ? 4 : 0,
      stripe: stripeEnabled,
      highlightCurrentRow: true,
      border: borderMode,
      theme: currentTheme,
      density: densityMode,
      themeTokens: getSelectedThemeTokens(),
      showOverflow: overflowMode,
      locale: localeMode === "en" ? EN_US_LOCALE : ZH_CN_LOCALE,
      showSummary: true,
      summaryLabel: "组织汇总",
      selection: {
        selectOnRowClick,
        checkable: (row) => !row.locked,
      },
      rangeSelection: true,
      scrollbarXPosition: scrollbarXPosOption,
      focusExpand: true,
      columnDraggable: true,
      rowDrag: { enabled: true, allowTreeDrop: true },
      clipboard: buildTreeClipboardConfig(),
      statusBar: true,
      undoRedo: true,
      contextMenu: true,
      search: true,
      flashChanges: true,
      highlightCrosshair: crosshairEnabled,
      tree: {
        childrenField: "children",
        treeColId: "name",
        indentSize: 20,
        defaultExpandedKeys,
        cascadeSelection: true,
      },
    },
    { rowPositionMode: positionMode },
  );
  const renderMs = performance.now() - renderStart;

  mountPluginsIfEnabled(treeGrid);
  isEmptyDemo = false;
  if (btnEmptyDemo) btnEmptyDemo.textContent = "空数据";
  bindRangeClipboardEvents(treeGrid);

  treeGrid.on("row-drag-end", ({ sourceKey, targetKey, position }) => {
    setLog(`row-drag-end -> 节点 #${String(sourceKey)} 移至 #${String(targetKey)} (${position})`);
  });
  treeGrid.on("column-reorder", ({ sourceColId, targetColId, position }) => {
    setLog(`column-reorder -> ${sourceColId} -> ${targetColId} (${position})`);
  });

  treeGrid.on("row-change", (payload) => {
    const summary = payload.changes
      .map((c) => `${c.field}: ${String(c.oldValue)} -> ${String(c.newValue)}`)
      .join(" | ");
    setLog(`row-change [${payload.source}] #${String(payload.rowKey)} ${payload.row.name} -> ${summary}`);
    refreshRecordsetSummary();
  });

  treeGrid.on("selection-change", ({ state }) => {
    refreshSelectionSummary();
    setLog(
      `selection-change -> 已级联选中 ${state.selectedCount.toLocaleString()} 个节点（表头: ${state.headerState}）`,
    );
  });

  treeGrid.on("radio-change", ({ rowKey, row }) => {
    refreshSelectionSummary();
    setLog(
      rowKey === null
        ? "radio-change -> 已清空单选"
        : `radio-change -> 单选节点 #${String(rowKey)} (${row?.name ?? "-"})`,
    );
  });

  treeGrid.on("tree-expand-change", ({ rowKey, expanded, expandedKeys }) => {
    const visibleCount = treeGrid?.getDiagnostics?.()?.totalRows ?? 0;
    updateStatusBanner(visibleCount, flattenLeafColumns(columns).length);
    setLog(
      `tree-expand-change -> ${rowKey === null ? "全部节点" : String(rowKey)} ${expanded ? "展开" : "收起"}（当前已展开 ${expandedKeys.length} 个父节点，可见 ${visibleCount} 行）`,
    );
  });

  treeGrid.on("sort-change", ({ sorts }) => {
    const text =
      sorts.length === 0
        ? "无排序"
        : sorts.map((s) => `${s.colId}:${s.order}`).join(", ");
    setLog(`sort-change (同级排序) -> [${text}]`);
  });

  treeGrid.on("row-click", ({ row, rowIndex }) => {
    setLog(`row-click -> 第 ${rowIndex + 1} 行 ${row.name} (${row.code})`);
  });

  refreshRecordsetSummary();
  refreshSelectionSummary();
  renderColumnConfigList();
  if (initEl) initEl.textContent = `${renderMs.toFixed(1)} ms`;
  if (domEl) {
    const root = container.querySelector(".ut-root");
    if (root) domEl.textContent = String(root.querySelectorAll("*").length);
  }
  const diagRows = treeGrid.getDiagnostics?.()?.totalRows ?? 0;
  updateStatusBanner(diagRows, flattenLeafColumns(columns).length, regenerateData ? dataGenMs : undefined);
  setLog("已切换至「组织架构树 · 多选插槽 · 选区复制」：支持复选框自定义插槽、父子级联勾选、跨级拖拽调整成员与 Ctrl+V 粘贴回填");
}

function mountShowcaseScene(): void {
  if (!container) return;
  destroyAllGrids();

  container.classList.add("is-showcase-host");
  const banner = document.createElement("div");
  banner.className = "showcase-scroll-banner";
  banner.textContent =
    "外层滚动宿主容器（stickyHeader + rememberScrollKey）：向下滚动此区域可验证表头吸顶、吸底横向滚动条与切回 Tab 滚动位置记忆；支持点击窄列展开复制、输入聚焦扩宽、列拖拽、行拖拽与底边拉高。";
  const gridMount = document.createElement("div");
  container.append(banner, gridMount);

  if (showcaseRows.length === 0) {
    showcaseRows = buildPersonRows(60);
  }
  const columns: ColumnDef<PersonProfileRow>[] = [
    { id: "drag", type: "drag", title: "", width: 38, fixed: "left", resizable: false },
    { id: "id", field: "id", title: "#", width: 58, fixed: "left", align: "center" },
    {
      id: "employeeNo",
      field: "employeeNo",
      title: "员工工号",
      width: 170,
      fixed: "left",
      sortable: true,
      focusExpand: true,
    },
    {
      id: "department",
      field: "department",
      title: "所属部门（窄列点击展宽）",
      width: 112,
      focusExpand: { minWidth: 260, onlyWhenOverflow: false },
      sortable: true,
    },
    {
      id: "archiveCode",
      field: "archiveCode",
      title: "档案编号",
      width: 140,
      sortable: true,
    },
    {
      id: "identityForm",
      field: "fullName",
      fields: ["fullName", "seniorityBand", "city"],
      title: "成员信息（聚焦扩宽编辑）",
      width: 120,
      focusExpand: { minWidth: 300, onlyWhenOverflow: false },
      cellRenderer: inlineIdentityRenderer,
    },
    {
      id: "compForm",
      field: "monthlySalary",
      fields: ["monthlySalary", "currency", "baseSalary"],
      title: "月薪 / 基本",
      width: 168,
      cellRenderer: inlineCompensationRenderer,
      summary: (rows) => {
        let total = 0;
        for (let i = 0; i < rows.length; i++) total += rows[i]!.monthlySalary;
        return `¥${salaryFormatter.format(total)}`;
      },
    },
    {
      id: "contact",
      field: "email",
      title: "邮箱 / 分机",
      width: 186,
      cellRenderer: contactRenderer,
    },
    {
      id: "mentorLevel",
      field: "mentorGroup",
      title: "评审组 / 职级",
      width: 155,
      cellRenderer: mentorLevelRenderer,
    },
    {
      id: "milestones",
      field: "joinDate",
      title: "入职 / 转正 / 续签",
      width: 165,
      cellRenderer: milestonesRenderer,
    },
    {
      id: "mentorTenure",
      field: "mentorName",
      title: "直属导师 / 司龄",
      width: 145,
      cellRenderer: mentorTenureRenderer,
    },
    {
      id: "bio",
      field: "bio",
      title: "个人简介（长文本点击展宽）",
      width: 150,
      focusExpand: { minWidth: 360, onlyWhenOverflow: false },
    },
    {
      id: "statusSalary",
      field: "monthlySalary",
      title: "状态 / 月薪",
      width: 168,
      fixed: "right",
      cellRenderer: statusSalaryRenderer,
    },
  ];

  const renderStart = performance.now();
  showcaseGrid = createGrid<PersonProfileRow>(gridMount, {
    columns,
    data: showcaseRows,
    getRowKey: (row) => row.id,
    height: 1120,
    rowHeight: 58,
    stripe: stripeEnabled,
    border: borderMode,
    theme: currentTheme,
    density: densityMode,
    themeTokens: getSelectedThemeTokens(),
    showOverflow: overflowMode,
    locale: localeMode === "en" ? EN_US_LOCALE : ZH_CN_LOCALE,
    showSummary: true,
    summaryLabel: "本页汇总",
    scrollbarXPosition: scrollbarXPosOption,
    stickyHeader: {
      offsetTop: 0,
      offsetBottom: 0,
      scrollContainer: container,
      rememberScrollKey: "demo-tab3-showcase",
    },
    focusExpand: true,
    columnDraggable: true,
    rowDrag: true,
    rowResizable: true,
    statusBar: true,
    undoRedo: true,
    contextMenu: true,
    search: true,
    flashChanges: true,
    highlightCrosshair: crosshairEnabled,
    grouping:
      showcaseMode === "group"
        ? {
            fields: ["department", "memberStatus"],
            stickyGroupHeader: true,
            aggregators: {
              compForm: "sum",
              id: "count",
            },
          }
        : undefined,
    spanMethod:
      showcaseMode === "span"
        ? ({ rowIndex, colId }) => {
            if (colId === "id" || colId === "employeeNo") {
              if (rowIndex % 3 === 0) return { rowspan: 3, colspan: 1 };
              return { rowspan: 0, colspan: 0 };
            }
            if (colId === "department") {
              if (rowIndex % 2 === 0) return { rowspan: 2, colspan: 2 };
              return { rowspan: 0, colspan: 0 };
            }
            if (colId === "archiveCode") {
              if (rowIndex % 2 === 0 || rowIndex % 2 === 1) return { rowspan: 0, colspan: 0 };
            }
            if (colId === "statusSalary") {
              if (rowIndex % 3 === 0) return { rowspan: 3, colspan: 1 };
              return { rowspan: 0, colspan: 0 };
            }
          }
        : undefined,
  });
  const renderMs = performance.now() - renderStart;

  mountPluginsIfEnabled(showcaseGrid);
  isEmptyDemo = false;
  if (btnEmptyDemo) btnEmptyDemo.textContent = "空数据";

  showcaseGrid.on("column-reorder", ({ sourceColId, targetColId, position }) => {
    setLog(`column-reorder -> ${sourceColId} -> ${targetColId} (${position})`);
  });
  showcaseGrid.on("history-change", (snap) => {
    syncHistoryButtons(snap);
  });
  showcaseGrid.on("row-drag-end", ({ sourceKey, targetKey, position }) => {
    setLog(`row-drag-end -> #${String(sourceKey)} -> #${String(targetKey)} (${position})`);
  });
  showcaseGrid.on("row-resize", ({ rowKey, height }) => {
    setLog(`row-resize -> #${String(rowKey)} 行高=${height}px`);
  });
  showcaseGrid.on("group-expand-change", ({ groupKey, expanded }) => {
    setLog(`group-expand-change -> ${groupKey === null ? "全部" : String(groupKey)} ${expanded ? "展开" : "收起"}`);
  });

  if (initEl) initEl.textContent = `${renderMs.toFixed(1)} ms`;
  if (domEl) {
    const root = gridMount.querySelector(".ut-root");
    if (root) domEl.textContent = String(root.querySelectorAll("*").length);
  }
  updateStatusBanner(showcaseRows.length, columns.length);
  setLog(
    showcaseMode === "span"
      ? "已切换至「三区合并 · 整页吸顶」：左/中/右固定与滚动区独立跨行跨列合并 + 外层容器滚动吸顶"
      : "已切换至「多级分组聚合 · 吸顶组头」：所属部门/在职状态二级分组 + 月薪求和/人数统计 + 吸顶组头",
  );
}

function remountCurrentScene(): void {
  if (currentScene === "tree") {
    mountTreeScene(false);
  } else if (currentScene === "showcase") {
    mountShowcaseScene();
  } else {
    mountBenchmark(currentRows, currentCols, false);
  }
}

function switchScene(nextScene: DemoScene): void {
  if (currentScene === nextScene) return;
  currentScene = nextScene;
  document.documentElement.dataset.sceneMode = nextScene;

  const peopleTab = document.getElementById("tab-scene-people");
  const treeTab = document.getElementById("tab-scene-tree");
  const showcaseTab = document.getElementById("tab-scene-showcase");
  peopleTab?.classList.toggle("is-active", nextScene === "people");
  treeTab?.classList.toggle("is-active", nextScene === "tree");
  showcaseTab?.classList.toggle("is-active", nextScene === "showcase");
  peopleTab?.setAttribute("aria-selected", String(nextScene === "people"));
  treeTab?.setAttribute("aria-selected", String(nextScene === "tree"));
  showcaseTab?.setAttribute("aria-selected", String(nextScene === "showcase"));

  if (nextScene === "tree") {
    mountTreeScene(treeMasterRows.length === 0);
  } else if (nextScene === "showcase") {
    mountShowcaseScene();
  } else {
    mountBenchmark(currentRows, currentCols, masterRows.length === 0);
  }
}

async function runScrollBench(frames: number, stepFn: () => void): Promise<{ fps: number; maxMs: number }> {
  const deltas: number[] = [];
  let last = performance.now();
  await new Promise<void>((resolve) => {
    let count = 0;
    const step = () => {
      const now = performance.now();
      if (count > 0) deltas.push(now - last);
      last = now;
      if (count >= frames) {
        resolve();
        return;
      }
      stepFn();
      count++;
      requestAnimationFrame(step);
    };
    requestAnimationFrame(step);
  });
  const avg = deltas.reduce((a, b) => a + b, 0) / Math.max(1, deltas.length);
  return {
    fps: Number((1000 / avg).toFixed(1)),
    maxMs: Number(Math.max(...deltas).toFixed(1)),
  };
}

function closePopovers(): void {
  if (panelView) panelView.hidden = true;
  if (panelCol) panelCol.hidden = true;
  btnViewPopover?.classList.remove("is-open");
  btnColPopover?.classList.remove("is-open");
}

function togglePopover(btn: HTMLElement | null, panel: HTMLElement | null): void {
  if (!btn || !panel) return;
  const willOpen = panel.hidden;
  closePopovers();
  if (willOpen) {
    panel.hidden = false;
    btn.classList.add("is-open");
    if (panel === panelCol) renderColumnConfigList();
  }
}

function openRecordsetModal(): void {
  const active = getActiveGrid();
  if (!active || !recordsetModal || !recordsetPreview) return;
  const rs = active.getRecordset();
  const payload = {
    summary: {
      inserted: rs.insertRecords.length,
      updated: rs.updateRecords.length,
      removed: rs.removeRecords.length,
    },
    insertSample: rs.insertRecords.slice(0, 5),
    updateSample: rs.updateRecords.slice(0, 5),
    removeSample: rs.removeRecords.slice(0, 5),
  };
  recordsetPreview.textContent = JSON.stringify(payload, null, 2);
  recordsetModal.hidden = false;
}

if (container) {
  document.documentElement.dataset.sceneMode = currentScene;
  mountBenchmark(50000, 500, true);

  document.getElementById("tab-scene-people")?.addEventListener("click", () => switchScene("people"));
  document.getElementById("tab-scene-tree")?.addEventListener("click", () => switchScene("tree"));
  document.getElementById("tab-scene-showcase")?.addEventListener("click", () => switchScene("showcase"));

  const btnShowcaseSpan = document.getElementById("btn-showcase-span");
  const btnShowcaseGroup = document.getElementById("btn-showcase-group");
  btnShowcaseSpan?.addEventListener("click", () => {
    showcaseMode = "span";
    btnShowcaseSpan.classList.add("is-active");
    btnShowcaseGroup?.classList.remove("is-active");
    if (currentScene === "showcase") mountShowcaseScene();
  });
  btnShowcaseGroup?.addEventListener("click", () => {
    showcaseMode = "group";
    btnShowcaseGroup.classList.add("is-active");
    btnShowcaseSpan?.classList.remove("is-active");
    if (currentScene === "showcase") mountShowcaseScene();
  });
  document.getElementById("btn-showcase-expand-groups")?.addEventListener("click", () => {
    showcaseGrid?.expandAllGroups();
  });
  document.getElementById("btn-showcase-collapse-groups")?.addEventListener("click", () => {
    showcaseGrid?.collapseAllGroups();
  });

  document.getElementById("btn-tree-expand-all")?.addEventListener("click", () => {
    treeGrid?.expandAllTreeNodes();
  });
  document.getElementById("btn-tree-collapse-all")?.addEventListener("click", () => {
    treeGrid?.collapseAllTreeNodes();
  });
  const optCopyMode = document.getElementById("opt-copy-mode") as HTMLSelectElement | null;
  const optCopyHeaders = document.getElementById("opt-copy-headers") as HTMLInputElement | null;
  optCopyMode?.addEventListener("change", () => {
    const val = optCopyMode.value;
    copyModeOption =
      val === "textContent" || val === "formatted" || val === "value" || val === "custom"
        ? val
        : "auto";
    syncClipboardConfig();
    setLog(`clipboard.copyMode -> 已切换为 ${copyModeOption}`);
  });
  optCopyHeaders?.addEventListener("change", () => {
    includeCopyHeaders = optCopyHeaders.checked;
    syncClipboardConfig();
    setLog(`clipboard.includeHeaders -> ${String(includeCopyHeaders)}`);
  });

  document.getElementById("btn-copy-range")?.addEventListener("click", () => {
    const active = getActiveGrid();
    if (!active) return;
    if (!active.getSelectedRange()) {
      const defaultRange: CellRange =
        currentScene === "tree"
          ? { startRow: 2, startColId: "amount", endRow: 4, endColId: "taxRate" }
          : { startRow: 0, startColId: "id", endRow: 2, endColId: "archiveCode" };
      active.setSelectedRange(defaultRange);
    }
    void active.copySelection();
  });
  document.getElementById("btn-demo-paste")?.addEventListener("click", () => {
    if (!treeGrid || !container) return;
    if (!treeGrid.getSelectedRange()) {
      treeGrid.setSelectedRange({
        startRow: 2,
        startColId: "amount",
        endRow: 4,
        endColId: "taxRate",
      });
    }
    const utRoot = container.querySelector(".ut-root") as HTMLElement | null;
    if (!utRoot) return;
    utRoot.focus({ preventScroll: true });
    const dt = new DataTransfer();
    dt.setData("text/plain", "28888.00\t1.15\n31500.00\t1.20\n24600.00\t1.05");
    const pasteEvent = new ClipboardEvent("paste", {
      bubbles: true,
      cancelable: true,
      clipboardData: dt,
    });
    utRoot.dispatchEvent(pasteEvent);
  });

  let frameCount = 0;
  let lastFpsTime = performance.now();

  const tick = (now: number): void => {
    frameCount++;
    if (now - lastFpsTime >= 500) {
      const fps = Math.round((frameCount * 1000) / (now - lastFpsTime));
      if (fpsEl) fpsEl.textContent = String(fps);
      frameCount = 0;
      lastFpsTime = now;

      const diag = getActiveDiagnostics();
      if (diag) {
        if (poolEl) poolEl.textContent = `${diag.activeDomRows} 行 / ${diag.activeDomCells} 格`;
        if (headerEl) headerEl.textContent = `${diag.activeHeaderCells} 格`;
      }
    }
    requestAnimationFrame(tick);
  };
  requestAnimationFrame(tick);

  document.querySelectorAll<HTMLButtonElement>("[data-scale]").forEach((btn) => {
    btn.addEventListener("click", () => {
      document.querySelectorAll("[data-scale]").forEach((b) => b.classList.remove("is-active"));
      btn.classList.add("is-active");
      const [r, c] = (btn.dataset.scale ?? "50000x500").split("x").map(Number);
      if (inputSearch) inputSearch.value = "";
      btnClearSearch?.classList.remove("is-visible");
      mountBenchmark(r || 50000, c || 500, true);
    });
  });

  // 搜索过滤
  const applySearchFilter = (): void => {
    if (!grid || !inputSearch) return;
    const kw = inputSearch.value;
    btnClearSearch?.classList.toggle("is-visible", kw.length > 0);
    const filtered = getFilteredRows(kw);
    grid.setData(filtered);
    updateStatusBanner(filtered.length, currentCols);
    refreshRecordsetSummary();
    refreshSelectionSummary();
    setLog(
      kw.trim()
        ? `setData(filtered) -> 搜索「${kw.trim()}」命中 ${filtered.length.toLocaleString()} 人`
        : `setData(all) -> 已恢复全部 ${masterRows.length.toLocaleString()} 人`,
    );
  };
  inputSearch?.addEventListener("input", applySearchFilter);
  btnClearSearch?.addEventListener("click", () => {
    if (!inputSearch) return;
    inputSearch.value = "";
    applySearchFilter();
  });

  // 导出 CSV
  document.getElementById("btn-export-csv")?.addEventListener("click", () => {
    const active = getActiveGrid();
    if (!active) return;
    const t0 = performance.now();
    const diag = getActiveDiagnostics();
    const totalCells = (diag?.totalRows ?? 0) * (diag?.totalColumns ?? 0);
    let headers: string[] = [];
    let exportRows: Array<Array<string | number | boolean | null | undefined>> = [];
    let sampled = false;

    if (totalCells <= 500_000) {
      const matrix = active.getExportData();
      headers = matrix.headers;
      exportRows = matrix.rows;
    } else if (grid) {
      // 超大宽表演示导出前 1000 行避免浏览器主线程构建 2500 万字符串
      sampled = true;
      const cols = flattenLeafColumns(buildColumns(currentCols));
      const slice = grid.getData().slice(0, 1000);
      headers = cols.map((c) => c.title || c.id);
      exportRows = slice.map((row) =>
        cols.map((c) => (c.field ? (row[c.field as keyof PersonProfileRow] as string | number) : "")),
      );
    }

    const csvEscape = (v: unknown): string => {
      const s = v === null || v === undefined ? "" : String(v);
      return /[",\r\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
    };
    const csvBody = [
      headers.map(csvEscape).join(","),
      ...exportRows.map((r) => r.map(csvEscape).join(",")),
    ].join("\r\n");

    const blob = new Blob(["\uFEFF" + csvBody], { type: "text/csv;charset=utf-8;" });
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = `utable-people-${exportRows.length}x${headers.length}.csv`;
    a.click();
    URL.revokeObjectURL(url);

    const ms = (performance.now() - t0).toFixed(1);
    setLog(
      `getExportData -> 已导出 ${exportRows.length.toLocaleString()} 行 × ${headers.length} 列 CSV (${ms} ms${sampled ? "，超百万格启用千行抽样导出" : ""})`,
    );
  });

  // 快速跳转
  btnJumpRow?.addEventListener("click", () => {
    const data = grid?.getData() ?? [];
    const mid = data[Math.floor(data.length / 2)];
    if (mid) grid?.scrollToCell(mid.id);
  });

  btnJumpCol?.addEventListener("click", () => {
    const midIdx = Math.max(4, Math.min(currentColumnIds.length - 3, Math.floor(currentColumnIds.length / 2)));
    const targetCol = currentColumnIds[midIdx];
    if (targetCol) {
      grid?.scrollToCell(undefined, targetCol);
    }
  });

  document.getElementById("btn-jump-end")?.addEventListener("click", () => {
    if (!grid) return;
    const data = grid.getData();
    const last = data[data.length - 1];
    if (last) grid.scrollToCell(last.id);
  });

  // 事务增删改与撤销
  document.getElementById("btn-clear-sel")?.addEventListener("click", () => {
    getActiveGrid()?.clearSelection();
  });

  document.getElementById("btn-add-person")?.addEventListener("click", () => {
    if (!grid) return;
    const newRow = createManualPersonRow(++nextManualId);
    masterRows.push(newRow);
    grid.applyTransaction({ add: [newRow] });
    grid.scrollToCell(newRow.id);
    setLog(`applyTransaction({ add }) -> 新增成员 ${newRow.fullName} (${newRow.employeeNo})`);
    refreshRecordsetSummary();
  });

  document.getElementById("btn-batch-update")?.addEventListener("click", () => {
    if (!grid) return;
    const sel = grid.getSelectionState();
    const targets =
      sel.selectedCount > 0 && sel.selectedCount <= 100
        ? grid.getSelectedRows()
        : grid.getData().slice(0, 3);
    if (targets.length === 0) return;

    const updates = targets.map((r) => ({
      ...r,
      monthlySalary: r.monthlySalary + 1200,
      bio: `${r.bio} [年度调薪 +1200]`,
    }));
    grid.applyTransaction({ update: updates });
    refreshRecordsetSummary();
    setLog(`applyTransaction({ update }) -> 已批量调薪 ${updates.length} 人`);
  });

  document.getElementById("btn-batch-remove")?.addEventListener("click", () => {
    if (!grid) return;
    const sel = grid.getSelectionState();
    let removeIds: Array<string | number> = [];
    if (sel.selectedCount > 0) {
      if (sel.selectAllMode && sel.selectedCount > 500) {
        removeIds = grid.getData().slice(0, 20).map((r) => r.id);
      } else {
        removeIds = grid.getSelectedRows().map((r) => r.id);
      }
    } else {
      const first = grid.getData()[0];
      if (first) removeIds = [first.id];
    }
    if (removeIds.length === 0) return;
    const removeSet = new Set(removeIds);
    masterRows = masterRows.filter((r) => !removeSet.has(r.id));
    grid.applyTransaction({ remove: removeIds });
    refreshRecordsetSummary();
    refreshSelectionSummary();
    setLog(`applyTransaction({ remove }) -> 已移除 ${removeIds.length} 人`);
  });

  const handleRevertAll = (): void => {
    const active = getActiveGrid();
    if (!active) return;
    active.revertData();
    refreshRecordsetSummary();
    setLog("revertData() -> 已撤销全部已记录的单元格与批量修改");
    if (recordsetModal && !recordsetModal.hidden) openRecordsetModal();
  };

  document.getElementById("btn-revert")?.addEventListener("click", handleRevertAll);
  document.getElementById("btn-modal-revert")?.addEventListener("click", handleRevertAll);
  btnUndo?.addEventListener("click", () => {
    const active = getActiveGrid();
    if (active?.undo()) {
      refreshRecordsetSummary();
      setLog("undo() -> 已撤销上一步更改");
    }
  });
  btnRedo?.addEventListener("click", () => {
    const active = getActiveGrid();
    if (active?.redo()) {
      refreshRecordsetSummary();
      setLog("redo() -> 已重做更改");
    }
  });
  btnSearchOpen?.addEventListener("click", () => {
    getActiveGrid()?.openSearch();
  });
  optCrosshair?.addEventListener("change", () => {
    crosshairEnabled = optCrosshair.checked;
    getActiveGrid()?.setHighlightCrosshair(crosshairEnabled);
    setLog(`highlightCrosshair -> ${String(crosshairEnabled)}`);
  });

  btnValidate?.addEventListener("click", async () => {
    if (!grid) return;
    const errors = await grid.validate(undefined, { scrollToError: false });
    const count = errors ? errors.size : 0;
    updateValidateButtonState(count);
    setLog(
      count > 0
        ? `validate() -> 全表扫描 ${grid.getData().length.toLocaleString()} 人完成，检出 ${count} 行字段异常（含第 25,006 行虚拟屏外数据）`
        : "validate() -> 全表字段校验全部通过",
    );
  });

  document.getElementById("btn-clear-validate")?.addEventListener("click", () => {
    if (!grid) return;
    grid.clearValidation();
    updateValidateButtonState(0);
    setLog("clearValidation() -> 已清除全部标红校验态");
  });

  // 视图设置 Popover 绑定
  btnViewPopover?.addEventListener("click", (e) => {
    e.stopPropagation();
    togglePopover(btnViewPopover, panelView);
  });
  panelView?.addEventListener("click", (e) => e.stopPropagation());

  optRowHeight?.addEventListener("change", () => {
    dynamicHeight = optRowHeight.value === "auto";
    if (currentScene === "people") {
      mountBenchmark(currentRows, currentCols, false);
    }
  });
  optPosMode?.addEventListener("change", () => {
    positionMode = optPosMode.value === "top" ? "top" : "transform";
    const target = currentScene === "tree" ? treeGrid : grid;
    target?.setRowPositionMode?.(positionMode);
    setLog(`setRowPositionMode -> ${positionMode}`);
  });
  optFormMode?.addEventListener("change", () => {
    formRenderMode = optFormMode.value === "native" ? "native" : "fast";
    setFormRenderMode(formRenderMode);
    if (currentScene === "people") {
      mountBenchmark(currentRows, currentCols, false);
    }
  });
  optBorder?.addEventListener("change", () => {
    borderMode = optBorder.value as "full" | "inner" | "outer" | "none";
    remountCurrentScene();
  });
  optStripe?.addEventListener("change", () => {
    stripeEnabled = optStripe.checked;
    remountCurrentScene();
  });
  optRowGap?.addEventListener("change", () => {
    rowGapEnabled = optRowGap.checked;
    remountCurrentScene();
  });
  optSelectOnRow?.addEventListener("change", () => {
    selectOnRowClick = optSelectOnRow.checked;
    remountCurrentScene();
  });
  optPinnedTop?.addEventListener("change", () => {
    pinnedTopEnabled = optPinnedTop.checked;
    if (currentScene === "people") {
      mountBenchmark(currentRows, currentCols, false);
    }
  });
  optPinnedBottom?.addEventListener("change", () => {
    pinnedBottomEnabled = optPinnedBottom.checked;
    if (currentScene === "people") {
      mountBenchmark(currentRows, currentCols, false);
    }
  });
  optRowBefore?.addEventListener("change", () => {
    rowBeforeEnabled = optRowBefore.checked;
    if (currentScene === "people") {
      mountBenchmark(currentRows, currentCols, false);
    }
  });
  optRowAfter?.addEventListener("change", () => {
    rowAfterEnabled = optRowAfter.checked;
    if (currentScene === "people") {
      mountBenchmark(currentRows, currentCols, false);
    }
  });
  btnThemeToggle?.addEventListener("click", () => {
    currentTheme = currentTheme === "dark" ? "light" : "dark";
    document.documentElement.dataset.theme = currentTheme;
    btnThemeToggle.textContent = currentTheme === "dark" ? "浅色模式" : "暗黑模式";
    getActiveGrid()?.setTheme(currentTheme);
    dialogGrid?.setTheme(currentTheme);
    setLog(`setTheme -> 已切换至${currentTheme === "dark" ? "暗黑" : "浅色"}主题`);
  });
  optDensity?.addEventListener("change", () => {
    const val = optDensity.value;
    densityMode = val === "compact" || val === "comfortable" ? val : "default";
    getActiveGrid()?.setDensity(densityMode);
    setLog(`setDensity -> ${densityMode}`);
  });
  optThemeTokens?.addEventListener("change", () => {
    themeTokenPreset = optThemeTokens.value;
    getActiveGrid()?.setThemeTokens(TOKEN_PRESETS[themeTokenPreset] ?? null);
    setLog(`setThemeTokens -> ${themeTokenPreset}`);
  });
  optOverflowMode?.addEventListener("change", () => {
    const val = optOverflowMode.value;
    overflowMode = val === "ellipsis" ? "ellipsis" : val === "none" ? false : "tooltip";
    remountCurrentScene();
    setLog(`showOverflow -> ${String(overflowMode)}`);
  });
  optLocale?.addEventListener("change", () => {
    localeMode = optLocale.value === "en" ? "en" : "zh";
    getActiveGrid()?.setLocale(localeMode === "en" ? EN_US_LOCALE : ZH_CN_LOCALE);
    setLog(`setLocale -> ${localeMode === "en" ? "EN_US_LOCALE" : "ZH_CN_LOCALE"}`);
  });
  optPluginsDemo?.addEventListener("change", () => {
    pluginsEnabled = optPluginsDemo.checked;
    if (pluginsEnabled) {
      if (currentScene === "tree" && treeGrid) mountPluginsIfEnabled(treeGrid);
      else if (currentScene === "showcase" && showcaseGrid) mountPluginsIfEnabled(showcaseGrid);
      else if (grid) mountPluginsIfEnabled(grid);
      setLog("use(plugin) -> 已挂载列设置工具栏与 Banner 图层插件");
    } else {
      remountCurrentScene();
      setLog("plugins -> 已卸载插件并恢复默认视图");
    }
  });
  btnLoadingDemo?.addEventListener("click", () => {
    const active = getActiveGrid();
    if (!active) return;
    active.setLoading(true);
    setLog("setLoading(true) -> 内置加载遮罩展示中...");
    window.setTimeout(() => {
      active.setLoading(false);
      setLog("setLoading(false) -> 加载完成");
    }, 700);
  });
  btnEmptyDemo?.addEventListener("click", () => {
    isEmptyDemo = !isEmptyDemo;
    if (currentScene === "tree" && treeGrid) {
      treeGrid.setData(isEmptyDemo ? [] : treeMasterRows);
    } else if (currentScene === "showcase" && showcaseGrid) {
      showcaseGrid.setData(isEmptyDemo ? [] : showcaseRows);
    } else if (grid) {
      grid.setData(isEmptyDemo ? [] : masterRows);
    }
    btnEmptyDemo.textContent = isEmptyDemo ? "恢复数据" : "空数据";
    setLog(isEmptyDemo ? "setData([]) -> 展示内置空状态视图" : "setData(rows) -> 已恢复数据");
  });
  btnDialogModal?.addEventListener("click", () => {
    if (!nativeDemoDialog || !nativeDialogGridMount) return;
    if (!nativeDemoDialog.open) {
      nativeDemoDialog.showModal();
    }
    if (!dialogGrid) {
      dialogGrid = createGrid<PersonProfileRow>(nativeDialogGridMount, {
        rowKey: "id",
        rowHeight: 40,
        height: 260,
        border: "full",
        stripe: true,
        theme: currentTheme,
        focusExpand: true,
        columns: [
          { id: "seq", type: "seq", title: "#" },
          { id: "employeeNo", field: "employeeNo", title: "工号", width: 112, filter: true },
          { id: "fullName", field: "fullName", title: "姓名", width: 92 },
          {
            id: "bio",
            field: "bio",
            title: "个人简介（Top-Layer Tooltip 测试）",
            minWidth: 200,
            flex: 1,
          },
        ],
        data: (masterRows.length > 0 ? masterRows : buildPersonRows(12)).slice(0, 12),
      });
    } else {
      dialogGrid.setTheme(currentTheme);
    }
    setLog("<dialog open> -> 已打开原生顶层弹框内嵌 UTable");
  });
  document.getElementById("btn-native-dialog-close")?.addEventListener("click", () => {
    nativeDemoDialog?.close();
  });
  nativeDemoDialog?.addEventListener("click", (e) => {
    if (e.target === nativeDemoDialog) nativeDemoDialog.close();
  });
  optScrollbarXPos?.addEventListener("change", () => {
    scrollbarXPosOption = optScrollbarXPos.value === "top" ? "top" : "bottom";
    getActiveGrid()?.setScrollbarXPosition(scrollbarXPosOption);
    setLog(`scrollbarXPosition -> ${scrollbarXPosOption}`);
  });
  optPeopleGrouping?.addEventListener("change", () => {
    const val = optPeopleGrouping.value;
    peopleGroupingField =
      val === "department" || val === "memberStatus" ? val : "";
    if (grid && currentScene === "people") {
      const t0 = performance.now();
      grid.setGrouping(
        peopleGroupingField
          ? {
              fields: [peopleGroupingField],
              stickyGroupHeader: true,
              aggregators: { compForm: "sum", bonusSummary: "avg" },
            }
          : null,
      );
      setLog(
        `setGrouping(${peopleGroupingField || "off"}) -> 50,000 人重分组耗时 ${(performance.now() - t0).toFixed(1)} ms`,
      );
    }
  });

  // 列配置 Popover 绑定
  btnColPopover?.addEventListener("click", (e) => {
    e.stopPropagation();
    togglePopover(btnColPopover, panelCol);
  });
  panelCol?.addEventListener("click", (e) => e.stopPropagation());

  document.getElementById("btn-save-cols")?.addEventListener("click", () => {
    const active = getActiveGrid();
    if (!active) return;
    savedColState = active.getColumnState();
    try {
      localStorage.setItem(COL_STATE_STORAGE_KEY, JSON.stringify(savedColState));
    } catch {
      // 忽略无痕模式存储限制
    }
    setLog(`getColumnState -> 已保存 ${savedColState.length} 列布局快照`);
  });

  document.getElementById("btn-restore-cols")?.addEventListener("click", () => {
    const active = getActiveGrid();
    if (!active) return;
    let state = savedColState;
    if (!state) {
      try {
        const raw = localStorage.getItem(COL_STATE_STORAGE_KEY);
        if (raw) state = JSON.parse(raw) as ColumnStateSnapshot[];
      } catch {
        // 忽略无效 JSON
      }
    }
    if (!state) {
      setLog("applyColumnState -> 暂无已保存的列快照，请先点击「保存快照」");
      return;
    }
    active.applyColumnState(state);
    renderColumnConfigList();
    setLog(`applyColumnState -> 已恢复 ${state.length} 列布局快照`);
  });

  document.getElementById("btn-reset-cols")?.addEventListener("click", () => {
    if (currentScene === "tree" && treeGrid) {
      treeGrid.setColumns(buildTreeColumns());
    } else if (grid) {
      grid.setColumns(buildColumns(currentCols));
    } else {
      return;
    }
    renderColumnConfigList();
    setLog("setColumns -> 已重置为默认列宽与固定列分布");
  });

  // 变更集查看 Modal
  document.getElementById("btn-recordset")?.addEventListener("click", openRecordsetModal);
  document.getElementById("btn-modal-close")?.addEventListener("click", () => {
    if (recordsetModal) recordsetModal.hidden = true;
  });
  recordsetModal?.addEventListener("click", (e) => {
    if (e.target === recordsetModal) recordsetModal.hidden = true;
  });

  // 点击外部或 ESC 关闭 Popover / Modal
  document.addEventListener("click", closePopovers);
  document.addEventListener("keydown", (e) => {
    if (e.key === "Escape") {
      closePopovers();
      if (recordsetModal) recordsetModal.hidden = true;
    }
  });

  // 自动滚动压测
  document.getElementById("btn-auto-bench")?.addEventListener("click", async () => {
    if (!grid || !statusLine) return;
    let y = 0;
    let x = 0;
    grid.setScrollPosition({ scrollTop: 0, scrollLeft: 0 });
    await new Promise<void>((resolve) => {
      requestAnimationFrame(() => requestAnimationFrame(() => resolve()));
    });
    const yRes = await runScrollBench(60, () => {
      y += 180;
      grid?.setScrollPosition({ scrollTop: y });
    });
    const xRes = await runScrollBench(40, () => {
      x += 320;
      grid?.setScrollPosition({ scrollLeft: x });
    });
    statusLine.textContent = `自动压测结果（${positionMode}）：纵滚 ${yRes.fps} FPS（最大帧 ${yRes.maxMs}ms）| 横滚 ${xRes.fps} FPS（最大帧 ${xRes.maxMs}ms）`;
  });

  document.getElementById("btn-maximize")?.addEventListener("click", () => {
    getActiveGrid()?.toggleMaximize();
  });
}

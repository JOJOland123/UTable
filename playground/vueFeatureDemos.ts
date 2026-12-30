import { defineComponent, h, nextTick, onMounted, ref, shallowRef, type PropType } from "vue";
import { EN_US_LOCALE, ZH_CN_LOCALE } from "../src/core";
import {
  createBannerLayerPlugin,
  createColumnSettingsPlugin,
  createRowFilterPlugin,
  createStatusBarPlugin,
  type GridTheme,
  type SearchHighlightMode,
} from "../src";
import { UTable, useTable, type UTableExposed, type VueColumnDef } from "../src/vue";
import {
  buildOrgTreeRows,
  buildPersonRows,
  MEMBER_STATUS_META,
  salaryFormatter,
  type OrgTreeRow,
  type PersonProfileRow,
} from "./mockData";
import { useMountedMetrics, vBtn, vStatusPill, type VueShowcaseDemoMeta } from "./vueDemoUiHelpers";

// ---------------------------------------------------------------------------
// 1. vue-checkbox-selection
// ---------------------------------------------------------------------------
const VueCheckboxSelectionScene = defineComponent({
  name: "VueCheckboxSelectionScene",
  props: { theme: { type: String as PropType<GridTheme>, default: "light" } },
  emits: ["log", "metrics"],
  setup(props, { emit }) {
    const t0 = performance.now();
    const allRows = buildPersonRows(40);
    const page = ref<1 | 2>(1);
    const rows = ref<PersonProfileRow[]>(allRows.slice(0, 20));

    const [Table, tableApi] = useTable<PersonProfileRow>({
      rowKey: "id",
      rowHeight: 44,
      stripe: true,
      data: rows,
      selection: {
        reserveSelection: true,
        checkable: (_r, idx) => idx !== 2 && idx !== 4 && idx !== 7,
        defaultSelectedRowKeys: [allRows[0]!.id, allRows[3]!.id],
      },
      columns: [
        {
          type: "checkbox",
          title: "",
          width: 98,
          fixed: "left",
          slots: {
            default: ({ row, disabled }) =>
              h(
                "span",
                {
                  class: "vue-badge",
                  style: disabled
                    ? { background: "#f1f5f9", color: "#64748b" }
                    : { background: "#eff6ff", color: "#1d4ed8" },
                },
                disabled ? "不可选" : row.seniorityBand,
              ),
          },
        },
        { type: "seq", title: "#", fixed: "left" },
        { field: "employeeNo", title: "工号", width: 120, fixed: "left" },
        { field: "fullName", title: "姓名", width: 110 },
        { field: "department", title: "所属部门", width: 200 },
        { field: "city", title: "城市", width: 100 },
        { field: "bio", title: "工作简介", minWidth: 220, flex: 1 },
      ],
    });

    useMountedMetrics(emit, () => rows.value.length, () => 7, t0);

    return () =>
      h("div", { class: "vue-scene-stack" }, [
        h("div", { class: "gal-toolbar" }, [
          vBtn(
            `一键全选 / 反选（当前已选 ${tableApi.selectedCount.value} 行）`,
            () => {
              tableApi.toggleAllSelection();
              emit("log", `已勾选 ${tableApi.selectedCount.value} 行`);
            },
            { primary: true },
          ),
          vBtn("清空当前勾选", () => {
            tableApi.clearSelection();
            emit("log", "已清空勾选");
          }),
          vBtn(`切至第 ${page.value === 1 ? 2 : 1} 页（验证跨页保留）`, () => {
            page.value = page.value === 1 ? 2 : 1;
            const nextRows = page.value === 1 ? allRows.slice(0, 20) : allRows.slice(20, 40);
            rows.value = nextRows;
            tableApi.setData(nextRows);
            emit("log", `切换至第 ${page.value} 页，记住主键数=${tableApi.selectedCount.value}`);
          }),
        ]),
        h("div", { class: "vue-table-host" }, [h(Table, { theme: props.theme })]),
      ]);
  },
});

// ---------------------------------------------------------------------------
// 2. vue-radio-selection
// ---------------------------------------------------------------------------
const VueRadioSelectionScene = defineComponent({
  name: "VueRadioSelectionScene",
  props: { theme: { type: String as PropType<GridTheme>, default: "light" } },
  emits: ["log", "metrics"],
  setup(props, { emit }) {
    const t0 = performance.now();
    const rows = buildPersonRows(25);
    const currentLabel = ref(rows[1]!.fullName);

    const [Table, tableApi] = useTable<PersonProfileRow>({
      rowKey: "id",
      rowHeight: 44,
      stripe: true,
      data: rows,
      selection: {
        checkable: (_r, idx) => idx !== 3 && idx !== 5,
        defaultRadioRowKey: rows[1]!.id,
      },
      columns: [
        { type: "radio", title: "单选", width: 64, fixed: "left" },
        { type: "seq", title: "#", fixed: "left" },
        { field: "employeeNo", title: "工号", width: 120, fixed: "left" },
        { field: "fullName", title: "姓名", width: 110 },
        { field: "department", title: "所属部门", width: 200 },
        { field: "monthlySalary", title: "月薪", width: 120, align: "right" },
        { field: "bio", title: "简介", minWidth: 200, flex: 1 },
      ],
    });

    useMountedMetrics(emit, () => rows.length, () => 7, t0);

    return () =>
      h("div", { class: "vue-scene-stack" }, [
        h("div", { class: "gal-toolbar" }, [
          vBtn(
            `当前单选：${currentLabel.value}`,
            () => {
              const r = tableApi.getRadioRow();
              emit("log", r ? `当前单选：${r.fullName} (${r.employeeNo})` : "未选中");
            },
            { primary: true },
          ),
          vBtn("选中第 1 行", () => tableApi.setRadioRowKey(rows[0]!.id)),
          vBtn("演示禁用已选锁定 (第 6 行)", () => tableApi.setRadioRowKey(rows[5]!.id)),
        ]),
        h("div", { class: "vue-table-host" }, [
          h(Table, {
            theme: props.theme,
            onRadioChange: ({ row }: { row: PersonProfileRow | null }) => {
              currentLabel.value = row?.fullName ?? "未选择";
              emit("log", `单选变更为：${currentLabel.value}`);
            },
          }),
        ]),
      ]);
  },
});

// ---------------------------------------------------------------------------
// 3. vue-seq-column
// ---------------------------------------------------------------------------
const VueSeqColumnScene = defineComponent({
  name: "VueSeqColumnScene",
  props: { theme: { type: String as PropType<GridTheme>, default: "light" } },
  emits: ["log", "metrics"],
  setup(props, { emit }) {
    const t0 = performance.now();
    const seqStart = ref(1);
    const allRows = buildPersonRows(60);

    const makeCols = (start: number): VueColumnDef<PersonProfileRow>[] => [
      { type: "seq", title: "#", seqStartIndex: start, fixed: "left" },
      { field: "employeeNo", title: "工号", width: 120, fixed: "left" },
      { field: "fullName", title: "姓名", width: 110 },
      { field: "department", title: "所属部门", width: 200 },
      { field: "city", title: "城市", width: 110 },
      { field: "bio", title: "工作简介", minWidth: 220, flex: 1 },
    ];

    const [Table, tableApi] = useTable<PersonProfileRow>({
      rowKey: "id",
      rowHeight: 42,
      stripe: true,
      data: allRows.slice(0, 20),
      columns: makeCols(1),
    });

    useMountedMetrics(emit, () => 20, () => 6, t0);

    return () =>
      h("div", { class: "vue-scene-stack" }, [
        h("div", { class: "gal-toolbar" }, [
          vBtn(
            `切换分页起始值 (seqStartIndex: ${seqStart.value})`,
            () => {
              seqStart.value = seqStart.value === 1 ? 21 : seqStart.value === 21 ? 101 : 1;
              const pageIdx = seqStart.value === 1 ? 0 : seqStart.value === 21 ? 1 : 2;
              tableApi.setColumns(makeCols(seqStart.value));
              tableApi.setData(allRows.slice(pageIdx * 20, pageIdx * 20 + 20));
              emit("log", `seqStartIndex 已更新为 ${seqStart.value}`);
            },
            { primary: true },
          ),
        ]),
        h("div", { class: "vue-table-host" }, [h(Table, { theme: props.theme })]),
      ]);
  },
});

// ---------------------------------------------------------------------------
// 4. vue-headers-fixed
// ---------------------------------------------------------------------------
const VueHeadersFixedScene = defineComponent({
  name: "VueHeadersFixedScene",
  props: { theme: { type: String as PropType<GridTheme>, default: "light" } },
  emits: ["log", "metrics"],
  setup(props, { emit }) {
    const t0 = performance.now();
    const rows = buildPersonRows(40);
    let savedSnapshot: ReturnType<NonNullable<ReturnType<typeof tableApi.getGrid>>["getColumnState"]> | null = null;

    const buildCols = (): VueColumnDef<PersonProfileRow>[] => [
      {
        title: "核心身份（左固定）",
        fixed: "left",
        align: "center",
        children: [
          { type: "seq", title: "#" },
          { field: "employeeNo", title: "工号", width: 120 },
          { field: "fullName", title: "姓名", width: 100 },
        ],
      },
      {
        title: "部门与岗位（表头可拖放调序）",
        align: "center",
        children: [
          { field: "department", title: "所属部门", width: 200 },
          { field: "jobTitle", title: "岗位", width: 160 },
          { field: "workMode", title: "办公方式", width: 130 },
          { field: "city", title: "城市", width: 100 },
        ],
      },
      {
        title: "薪酬信息",
        align: "center",
        children: [
          { field: "monthlySalary", title: "月薪", width: 130, align: "right", titleHelp: "含月度岗位补贴" },
          { field: "baseSalary", title: "基本薪资", width: 130, align: "right" },
        ],
      },
      { field: "bio", title: "工作简介", width: 280 },
      { field: "levelCode", title: "职级（右固定）", width: 120, fixed: "right", align: "center" },
    ];

    const [Table, tableApi] = useTable<PersonProfileRow>({
      rowKey: "id",
      rowHeight: 44,
      stripe: true,
      columnDraggable: true,
      data: rows,
      columns: buildCols(),
    });

    useMountedMetrics(emit, () => rows.length, () => 11, t0);

    return () =>
      h("div", { class: "vue-scene-stack" }, [
        h("div", { class: "gal-toolbar" }, [
          vBtn(
            "保存列状态快照",
            () => {
              savedSnapshot = tableApi.getGrid()?.getColumnState() ?? null;
              emit("log", `已保存 ${savedSnapshot?.length ?? 0} 列状态`);
            },
            { primary: true },
          ),
          vBtn("恢复列状态快照", () => {
            if (!savedSnapshot) {
              emit("log", "请先调整列宽/顺序并保存快照");
              return;
            }
            tableApi.getGrid()?.applyColumnState(savedSnapshot);
            emit("log", "已恢复列快照");
          }),
          vBtn("重置默认列", () => tableApi.setColumns(buildCols())),
        ]),
        h("div", { class: "vue-table-host" }, [h(Table, { theme: props.theme })]),
      ]);
  },
});

// ---------------------------------------------------------------------------
// 5. vue-undo-flash
// ---------------------------------------------------------------------------
const VueUndoFlashScene = defineComponent({
  name: "VueUndoFlashScene",
  props: { theme: { type: String as PropType<GridTheme>, default: "light" } },
  emits: ["log", "metrics"],
  setup(props, { emit }) {
    const t0 = performance.now();
    const rows = buildPersonRows(20);
    const undoCount = ref(0);
    const redoCount = ref(0);

    const [Table, tableApi] = useTable<PersonProfileRow>({
      rowKey: "id",
      rowHeight: 44,
      stripe: true,
      undoRedo: { enabled: true, showDirtyIndicator: true },
      flashChanges: { enabled: true, durationMs: 600 },
      data: rows,
      columns: [
        { type: "seq", title: "#", fixed: "left" },
        { field: "employeeNo", title: "工号", width: 120, fixed: "left" },
        { field: "fullName", title: "姓名", width: 110 },
        { field: "department", title: "部门", width: 200 },
        { field: "monthlySalary", title: "月薪", width: 130, align: "right" },
        { field: "bio", title: "简介", minWidth: 200, flex: 1 },
      ],
    });

    useMountedMetrics(emit, () => rows.length, () => 6, t0);

    return () =>
      h("div", { class: "vue-scene-stack" }, [
        h("div", { class: "gal-toolbar" }, [
          vBtn(
            "修改前两行并触发闪烁",
            () => {
              const g = tableApi.getGrid();
              if (!g) return;
              g.updateRow(rows[0]!.id, { monthlySalary: rows[0]!.monthlySalary + 999 });
              g.updateRow(rows[1]!.id, { fullName: `${rows[1]!.fullName}*` });
              emit("log", "已修改数据（观察右上角脏角标与高亮闪烁）");
            },
            { primary: true },
          ),
          vBtn(`撤销 (${undoCount.value})`, () => tableApi.getGrid()?.undo()),
          vBtn(`重做 (${redoCount.value})`, () => tableApi.getGrid()?.redo()),
        ]),
        h("div", { class: "vue-table-host" }, [
          h(Table, {
            theme: props.theme,
            onHistoryChange: (snap: { undoCount: number; redoCount: number }) => {
              undoCount.value = snap.undoCount;
              redoCount.value = snap.redoCount;
            },
          }),
        ]),
      ]);
  },
});

// ---------------------------------------------------------------------------
// 6. vue-empty-loading
// ---------------------------------------------------------------------------
const VueEmptyLoadingScene = defineComponent({
  name: "VueEmptyLoadingScene",
  props: { theme: { type: String as PropType<GridTheme>, default: "light" } },
  emits: ["log", "metrics"],
  setup(props, { emit }) {
    const t0 = performance.now();
    const allRows = buildPersonRows(20);
    const isEmpty = ref(true);

    const [Table, tableApi] = useTable<PersonProfileRow>({
      rowKey: "id",
      rowHeight: 42,
      stripe: true,
      data: [],
      columns: [
        { type: "seq", title: "#", fixed: "left" },
        { field: "employeeNo", title: "工号", width: 120, fixed: "left" },
        { field: "fullName", title: "姓名", width: 110 },
        { field: "department", title: "所属部门", width: 200 },
        { field: "monthlySalary", title: "月薪", width: 130, align: "right" },
        { field: "bio", title: "简介", minWidth: 200, flex: 1 },
      ],
    });

    useMountedMetrics(emit, () => (isEmpty.value ? 0 : allRows.length), () => 6, t0);

    const toggleEmpty = () => {
      isEmpty.value = !isEmpty.value;
      tableApi.setData(isEmpty.value ? [] : allRows);
      emit("log", isEmpty.value ? "已清空数据，显示 #empty 插槽" : "已恢复示例数据");
    };

    return () =>
      h("div", { class: "vue-scene-stack" }, [
        h("div", { class: "gal-toolbar" }, [
          vBtn(isEmpty.value ? "加载示例数据" : "清空数据 (看 #empty 插槽)", toggleEmpty, { primary: true }),
          vBtn("展示 Loading 遮罩 1 秒", () => {
            tableApi.setLoading(true);
            setTimeout(() => tableApi.setLoading(false), 1000);
          }),
        ]),
        h("div", { class: "vue-table-host" }, [
          h(
            Table,
            { theme: props.theme },
            {
              empty: () =>
                h("div", { style: "text-align:center;line-height:1.8;" }, [
                  h("div", { style: "font-weight:600;margin-bottom:6px;" }, "Vue #empty 插槽：暂无人员档案"),
                  vBtn("点击恢复示例数据", toggleEmpty, { primary: true }),
                ]),
            },
          ),
        ]),
      ]);
  },
});

// ---------------------------------------------------------------------------
// 7. vue-expand-row
// ---------------------------------------------------------------------------
const VueExpandRowScene = defineComponent({
  name: "VueExpandRowScene",
  props: { theme: { type: String as PropType<GridTheme>, default: "light" } },
  emits: ["log", "metrics"],
  setup(props, { emit }) {
    const t0 = performance.now();
    const rows = buildPersonRows(25);

    const [Table, tableApi] = useTable<PersonProfileRow>({
      rowKey: "id",
      rowHeight: 44,
      stripe: true,
      data: rows,
      expandable: { height: "auto", defaultExpandedRowKeys: [rows[0]!.id] },
      columns: [
        { type: "expand", title: "详情", width: 58, fixed: "left" },
        { type: "seq", title: "#", fixed: "left" },
        { field: "employeeNo", title: "工号", width: 120, fixed: "left" },
        { field: "fullName", title: "姓名", width: 110 },
        { field: "department", title: "所属部门", width: 200 },
        { field: "jobTitle", title: "岗位", width: 160 },
        { field: "bio", title: "简介", minWidth: 200, flex: 1 },
      ],
    });

    useMountedMetrics(emit, () => rows.length, () => 7, t0);

    return () =>
      h("div", { class: "vue-scene-stack" }, [
        h("div", { class: "gal-toolbar" }, [
          vBtn("全部展开", () => tableApi.expandAllRows(), { primary: true }),
          vBtn("全部收起", () => tableApi.collapseAllRows()),
        ]),
        h("div", { class: "vue-table-host" }, [
          h(
            Table,
            { theme: props.theme },
            {
              "expand-content": ({ row }: { row: PersonProfileRow }) =>
                h("div", { style: "padding:10px 14px;line-height:1.7;" }, [
                  h("div", { style: "font-weight:600;" }, `${row.fullName} (${row.employeeNo}) — ${row.department}`),
                  h("div", { style: "font-size:12px;opacity:0.8;" }, `邮箱：${row.email} · ${row.bio}`),
                ]),
            },
          ),
        ]),
      ]);
  },
});

// ---------------------------------------------------------------------------
// 8. vue-pinned-summary
// ---------------------------------------------------------------------------
const VuePinnedSummaryScene = defineComponent({
  name: "VuePinnedSummaryScene",
  props: { theme: { type: String as PropType<GridTheme>, default: "light" } },
  emits: ["log", "metrics"],
  setup(props, { emit }) {
    const t0 = performance.now();
    const rows = buildPersonRows(45);
    const showPinned = ref(true);

    const [Table] = useTable<PersonProfileRow>({
      rowKey: "id",
      rowHeight: 44,
      stripe: true,
      showSummary: true,
      summaryLabel: "全员汇总",
      data: rows,
      columns: [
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
        { field: "bio", title: "工作简介", minWidth: 220, flex: 1 },
      ],
    });

    const topRows = [{ ...rows[0]!, id: -1, employeeNo: "PIN-TOP", fullName: "置顶公告", bio: "始终停靠表头正下方" }];
    const btmRows = [{ ...rows[0]!, id: -2, employeeNo: "PIN-BTM", fullName: "置底基线", bio: "始终停靠汇总行上方" }];

    useMountedMetrics(emit, () => rows.length, () => 6, t0);

    return () =>
      h("div", { class: "vue-scene-stack" }, [
        h("div", { class: "gal-toolbar" }, [
          vBtn(
            `置顶/置底固定行 (${showPinned.value ? "显示中" : "已隐藏"})`,
            () => {
              showPinned.value = !showPinned.value;
            },
            { primary: showPinned.value },
          ),
        ]),
        h("div", { class: "vue-table-host" }, [
          h(Table, {
            theme: props.theme,
            pinnedTopRows: showPinned.value ? topRows : [],
            pinnedBottomRows: showPinned.value ? btmRows : [],
          }),
        ]),
      ]);
  },
});

// ---------------------------------------------------------------------------
// 9. vue-attached-rows
// ---------------------------------------------------------------------------
const VueAttachedRowsScene = defineComponent({
  name: "VueAttachedRowsScene",
  props: { theme: { type: String as PropType<GridTheme>, default: "light" } },
  emits: ["log", "metrics"],
  setup(props, { emit }) {
    const t0 = performance.now();
    const rows = buildPersonRows(30);
    const showAfter = ref(true);

    const [Table, tableApi] = useTable<PersonProfileRow>({
      rowKey: "id",
      rowHeight: 44,
      rowGap: 6,
      stripe: true,
      data: rows,
      getRowBefore: (_r, idx) => (idx % 4 === 0 ? { height: 24 } : null),
      getRowAfter: (_r, idx) => (showAfter.value && idx % 3 === 0 ? { height: 26 } : null),
      columns: [
        { type: "seq", title: "#", fixed: "left" },
        { field: "employeeNo", title: "工号", width: 120, fixed: "left" },
        { field: "fullName", title: "姓名", width: 110 },
        { field: "department", title: "所属部门", width: 200 },
        { field: "bio", title: "工作简介", minWidth: 220, flex: 1 },
      ],
    });

    useMountedMetrics(emit, () => rows.length, () => 5, t0);

    return () =>
      h("div", { class: "vue-scene-stack" }, [
        h("div", { class: "gal-toolbar" }, [
          vBtn(
            `切换 #row-after 附属行 (${showAfter.value ? "开" : "关"})`,
            () => {
              showAfter.value = !showAfter.value;
              tableApi.refreshRows();
            },
            { primary: showAfter.value },
          ),
        ]),
        h("div", { class: "vue-table-host" }, [
          h(
            Table,
            { theme: props.theme },
            {
              "row-before": ({ row }: { row: PersonProfileRow }) =>
                h("div", { style: "padding:3px 12px;font-size:12px;color:#b45309;background:rgba(245,158,11,0.08);" }, `前置提醒：${row.employeeNo} 待复核`),
              "row-after": ({ row }: { row: PersonProfileRow }) =>
                h("div", { style: "padding:4px 12px;font-size:12px;color:#0369a1;background:rgba(14,165,233,0.08);" }, `附属备注：${row.fullName} · ${row.department}`),
            },
          ),
        ]),
      ]);
  },
});

// ---------------------------------------------------------------------------
// 10. vue-tree
// ---------------------------------------------------------------------------
const VueTreeScene = defineComponent({
  name: "VueTreeScene",
  props: { theme: { type: String as PropType<GridTheme>, default: "light" } },
  emits: ["log", "metrics"],
  setup(props, { emit }) {
    const t0 = performance.now();
    const treeRows = buildOrgTreeRows();

    const [Table, tableApi] = useTable<OrgTreeRow>({
      rowKey: "id",
      rowHeight: 42,
      stripe: true,
      data: treeRows,
      selection: { checkable: (r) => !r.locked },
      tree: {
        childrenField: "children",
        treeColId: "name",
        indentSize: 22,
        defaultExpandAll: true,
        cascadeSelection: true,
      },
      columns: [
        { type: "checkbox", title: "", width: 48, fixed: "left" },
        { field: "code", title: "编码", width: 110, fixed: "left" },
        { field: "name", title: "组织 / 部门 / 成员", width: 260, filter: true },
        { field: "manager", title: "负责人", width: 110 },
        { field: "headcount", title: "编制", width: 90, align: "right" },
        { field: "remark", title: "职责备注", minWidth: 200, flex: 1 },
      ],
    });

    useMountedMetrics(emit, () => treeRows.length, () => 6, t0);

    return () =>
      h("div", { class: "vue-scene-stack" }, [
        h("div", { class: "gal-toolbar" }, [
          vBtn("展开全部节点", () => tableApi.expandAllTreeNodes(), { primary: true }),
          vBtn("收起全部节点", () => tableApi.collapseAllTreeNodes()),
        ]),
        h("div", { class: "vue-table-host" }, [h(Table, { theme: props.theme })]),
      ]);
  },
});

// ---------------------------------------------------------------------------
// 11. vue-row-drag
// ---------------------------------------------------------------------------
const VueRowDragScene = defineComponent({
  name: "VueRowDragScene",
  props: { theme: { type: String as PropType<GridTheme>, default: "light" } },
  emits: ["log", "metrics"],
  setup(props, { emit }) {
    const t0 = performance.now();
    const rows = buildPersonRows(20);

    const [Table] = useTable<PersonProfileRow>({
      rowKey: "id",
      rowHeight: 44,
      stripe: true,
      rowDrag: true,
      data: rows,
      columns: [
        { type: "drag", title: "排序", width: 56, fixed: "left" },
        { type: "seq", title: "#", fixed: "left" },
        { field: "employeeNo", title: "工号", width: 120 },
        { field: "fullName", title: "姓名", width: 110 },
        { field: "department", title: "部门", width: 200 },
        { field: "bio", title: "工作简介", minWidth: 220, flex: 1 },
      ],
    });

    useMountedMetrics(emit, () => rows.length, () => 6, t0);

    return () =>
      h("div", { class: "vue-scene-stack" }, [
        h("div", { class: "gal-toolbar" }, [
          h("span", { style: "font-size:12px;opacity:0.75;" }, "按住左侧 ⋮⋮ 手柄上下拖动可实时调整数据行顺序"),
        ]),
        h("div", { class: "vue-table-host" }, [
          h(Table, {
            theme: props.theme,
            onRowDragEnd: ({ sourceKey, targetKey, position }: { sourceKey: unknown; targetKey: unknown; position: string }) => {
              emit("log", `拖拽调整完成：#${String(sourceKey)} -> #${String(targetKey)} (${position})`);
            },
          }),
        ]),
      ]);
  },
});

// ---------------------------------------------------------------------------
// 12. vue-grouping
// ---------------------------------------------------------------------------
const VueGroupingScene = defineComponent({
  name: "VueGroupingScene",
  props: { theme: { type: String as PropType<GridTheme>, default: "light" } },
  emits: ["log", "metrics"],
  setup(props, { emit }) {
    const t0 = performance.now();
    const rows = buildPersonRows(60);

    const [Table, tableApi] = useTable<PersonProfileRow>({
      rowKey: "id",
      rowHeight: 42,
      stripe: true,
      data: rows,
      grouping: {
        fields: ["department", "city"],
        defaultExpandAll: true,
        stickyGroupHeader: true,
        aggregators: { monthlySalary: "avg" },
      },
      columns: [
        { type: "seq", title: "#", fixed: "left" },
        { field: "employeeNo", title: "工号", width: 120, fixed: "left" },
        { field: "fullName", title: "姓名", width: 110 },
        { field: "department", title: "部门", width: 200 },
        { field: "city", title: "城市", width: 110 },
        { field: "monthlySalary", title: "月薪", width: 130, align: "right" },
        { field: "bio", title: "简介", minWidth: 200, flex: 1 },
      ],
    });

    useMountedMetrics(emit, () => rows.length, () => 7, t0);

    return () =>
      h("div", { class: "vue-scene-stack" }, [
        h("div", { class: "gal-toolbar" }, [
          vBtn("展开全部分组", () => tableApi.getGrid()?.expandAllGroups(), { primary: true }),
          vBtn("收起全部分组", () => tableApi.getGrid()?.collapseAllGroups()),
        ]),
        h("div", { class: "vue-table-host" }, [h(Table, { theme: props.theme })]),
      ]);
  },
});

// ---------------------------------------------------------------------------
// 13. vue-span-merge
// ---------------------------------------------------------------------------
const VueSpanMergeScene = defineComponent({
  name: "VueSpanMergeScene",
  props: { theme: { type: String as PropType<GridTheme>, default: "light" } },
  emits: ["log", "metrics"],
  setup(props, { emit }) {
    const t0 = performance.now();
    const rows = buildPersonRows(24);

    const [Table] = useTable<PersonProfileRow>({
      rowKey: "id",
      rowHeight: 44,
      border: "full",
      data: rows,
      spanMethod: ({ rowIndex, colId }) => {
        if (colId === "department") {
          if (rowIndex % 3 === 0) return { rowspan: 3, colspan: 1 };
          return { rowspan: 0, colspan: 0 };
        }
        return undefined;
      },
      columns: [
        { type: "seq", title: "#", fixed: "left" },
        { field: "employeeNo", title: "工号（左固定）", width: 130, fixed: "left" },
        { field: "department", title: "部门（每 3 行纵向合并）", width: 220 },
        { field: "fullName", title: "姓名", width: 110 },
        { field: "city", title: "城市", width: 110 },
        { field: "monthlySalary", title: "月薪", width: 130, align: "right" },
        { field: "bio", title: "工作简介", minWidth: 200, flex: 1 },
      ],
    });

    useMountedMetrics(emit, () => rows.length, () => 7, t0);

    return () =>
      h("div", { class: "vue-scene-stack" }, [
        h("div", { class: "gal-toolbar" }, [
          h("span", { style: "font-size:12px;opacity:0.75;" }, "同部门单元格自动跨 3 行合并展示，左右固定列互不遮挡"),
        ]),
        h("div", { class: "vue-table-host" }, [h(Table, { theme: props.theme })]),
      ]);
  },
});

// ---------------------------------------------------------------------------
// 14. vue-sort
// ---------------------------------------------------------------------------
const VueSortScene = defineComponent({
  name: "VueSortScene",
  props: { theme: { type: String as PropType<GridTheme>, default: "light" } },
  emits: ["log", "metrics"],
  setup(props, { emit }) {
    const t0 = performance.now();
    const rows = buildPersonRows(60);

    const [Table] = useTable<PersonProfileRow>({
      rowKey: "id",
      rowHeight: 42,
      stripe: true,
      data: rows,
      columns: [
        { type: "seq", title: "#", fixed: "left" },
        { field: "employeeNo", title: "工号", width: 120, fixed: "left", sortable: true },
        { field: "fullName", title: "姓名", width: 110, sortable: true },
        { field: "department", title: "部门", width: 200, sortable: true },
        { field: "monthlySalary", title: "月薪", width: 140, align: "right", sortable: true },
        { field: "bio", title: "简介", minWidth: 220, flex: 1 },
      ],
    });

    useMountedMetrics(emit, () => rows.length, () => 6, t0);

    return () =>
      h("div", { class: "vue-scene-stack" }, [
        h("div", { class: "gal-toolbar" }, [
          h("span", { style: "font-size:12px;opacity:0.75;" }, "点击表头右侧 ↕ 图标排序；按住 Shift 点击可组合多列排序"),
        ]),
        h("div", { class: "vue-table-host" }, [
          h(Table, {
            theme: props.theme,
            onSortChange: ({ sorts }: { sorts: Array<{ colId: string; order: string }> }) => {
              emit("log", `排序条件：${sorts.map((s) => `${s.colId}:${s.order}`).join(", ") || "无"}`);
            },
          }),
        ]),
      ]);
  },
});

// ---------------------------------------------------------------------------
// 15. vue-filter
// ---------------------------------------------------------------------------
const VueFilterScene = defineComponent({
  name: "VueFilterScene",
  props: { theme: { type: String as PropType<GridTheme>, default: "light" } },
  emits: ["log", "metrics"],
  setup(props, { emit }) {
    const t0 = performance.now();
    const rows = buildPersonRows(200);

    const [Table, tableApi] = useTable<PersonProfileRow>({
      rowKey: "id",
      rowHeight: 42,
      stripe: true,
      data: rows,
      columns: [
        { type: "seq", title: "#", fixed: "left" },
        { field: "employeeNo", title: "工号 (文本)", width: 130, fixed: "left", filter: true },
        { field: "fullName", title: "姓名 (文本)", width: 120, filter: { type: "text" } },
        { field: "department", title: "部门 (多选枚举)", width: 200, filter: { type: "select" } },
        { field: "monthlySalary", title: "月薪 (数值区间)", width: 150, align: "right", filter: { type: "number" } },
        { field: "city", title: "城市", width: 110, filter: { type: "select" } },
        { field: "bio", title: "简介", minWidth: 200, flex: 1 },
      ],
    });

    useMountedMetrics(emit, () => rows.length, () => 7, t0);

    return () =>
      h("div", { class: "vue-scene-stack" }, [
        h("div", { class: "gal-toolbar" }, [
          vBtn(
            "快捷筛选月薪 ≥ ¥25,000",
            () => tableApi.getGrid()?.setFilter("monthlySalary", { type: "number", min: 25000 }),
            { primary: true },
          ),
          vBtn("清空全部筛选", () => tableApi.getGrid()?.clearFilters()),
        ]),
        h("div", { class: "vue-table-host" }, [h(Table, { theme: props.theme })]),
      ]);
  },
});

// ---------------------------------------------------------------------------
// 16. vue-search-replace
// ---------------------------------------------------------------------------
const VueSearchReplaceScene = defineComponent({
  name: "VueSearchReplaceScene",
  props: { theme: { type: String as PropType<GridTheme>, default: "light" } },
  emits: ["log", "metrics"],
  setup(props, { emit }) {
    const t0 = performance.now();
    const rows = buildPersonRows(500);
    const highlightMode = ref<SearchHighlightMode>("both");
    const lastQuery = ref("晋升评审");
    const tableRef = shallowRef<UTableExposed<Record<string, unknown>> | null>(null);

    const columns: VueColumnDef<PersonProfileRow>[] = [
      { type: "seq", title: "#", fixed: "left" },
      { field: "employeeNo", title: "工号", width: 120, fixed: "left" },
      { field: "fullName", title: "姓名", width: 110 },
      {
        field: "memberStatus",
        title: "状态·城市（插槽 + searchValue）",
        width: 180,
        searchValue: ({ row }) => [MEMBER_STATUS_META[row.memberStatus].label, row.city],
        slots: {
          default: ({ row }) =>
            h("span", { style: "display:inline-flex;align-items:center;gap:6px;" }, [
              vStatusPill(row.memberStatus),
              h("span", { style: "opacity:0.75;font-size:12px;" }, row.city),
            ]),
        },
      },
      { field: "department", title: "所属部门", width: 190 },
      { field: "bio", title: "简介（可查找替换）", minWidth: 220, flex: 1 },
      {
        field: "action",
        title: "操作（排除搜索）",
        width: 110,
        align: "center",
        searchValue: () => null,
        slots: {
          default: () =>
            h(
              "span",
              { class: "vue-badge", style: { background: "#f1f5f9", color: "#64748b" } },
              "详情",
            ),
        },
      },
    ];

    const switchMode = async (mode: SearchHighlightMode): Promise<void> => {
      highlightMode.value = mode;
      await nextTick();
      tableRef.value?.tableApi.getGrid()?.openSearch(lastQuery.value);
      emit("log", `已切换 highlightMode -> ${mode}`);
    };

    useMountedMetrics(emit, () => rows.length, () => columns.length, t0);

    return () =>
      h("div", { class: "vue-scene-stack" }, [
        h("div", { class: "gal-toolbar" }, [
          vBtn(
            "搜插槽状态「晋升评审」",
            () => {
              lastQuery.value = "晋升评审";
              tableRef.value?.tableApi.getGrid()?.openSearch("晋升评审");
            },
            { primary: true },
          ),
          vBtn("搜部门「基础架构」", () => {
            lastQuery.value = "基础架构";
            tableRef.value?.tableApi.getGrid()?.openSearch("基础架构");
          }),
          vBtn("both 高亮", () => void switchMode("both"), { active: highlightMode.value === "both" }),
          vBtn("text 仅文本", () => void switchMode("text"), { active: highlightMode.value === "text" }),
          vBtn("cell 仅格子", () => void switchMode("cell"), { active: highlightMode.value === "cell" }),
          vBtn("导出可见数据", () => {
            const exported = tableRef.value?.tableApi.getGrid()?.getExportData();
            emit("log", `已导出 ${exported?.rows.length ?? 0} 行数据`);
          }),
        ]),
        h("div", { class: "vue-table-host" }, [
          h(UTable, {
            key: highlightMode.value,
            ref: tableRef,
            rowKey: "id",
            rowHeight: 42,
            stripe: true,
            theme: props.theme,
            search: { enabled: true, allowReplace: true, highlightMode: highlightMode.value },
            undoRedo: true,
            data: rows as unknown as Record<string, unknown>[],
            columns: columns as unknown as VueColumnDef<Record<string, unknown>>[],
            onSearchChange: (res: { query: string; total: number; activeIndex: number }) => {
              if (res.query) lastQuery.value = res.query;
              emit(
                "log",
                `[${highlightMode.value}] 查找到 ${res.total} 处匹配（当前第 ${res.activeIndex + 1} 处）`,
              );
            },
          }),
        ]),
      ]);
  },
});

// ---------------------------------------------------------------------------
// 17. vue-range-clipboard
// ---------------------------------------------------------------------------
const VueRangeClipboardScene = defineComponent({
  name: "VueRangeClipboardScene",
  props: { theme: { type: String as PropType<GridTheme>, default: "light" } },
  emits: ["log", "metrics"],
  setup(props, { emit }) {
    const t0 = performance.now();
    const rows = buildPersonRows(30);
    const scrollbarPos = ref<"bottom" | "top">("bottom");

    const [Table, tableApi] = useTable<PersonProfileRow>({
      rowKey: "id",
      rowHeight: 42,
      stripe: true,
      rangeSelection: true,
      clipboard: true,
      statusBar: true,
      data: rows,
      columns: [
        { type: "seq", title: "#", fixed: "left" },
        { field: "employeeNo", title: "工号", width: 120, fixed: "left" },
        { field: "fullName", title: "姓名", width: 110 },
        { field: "department", title: "所属部门", width: 200 },
        { field: "monthlySalary", title: "月薪", width: 130, align: "right" },
        { field: "city", title: "城市", width: 110 },
        { field: "bio", title: "简介", minWidth: 200, flex: 1 },
      ],
    });

    useMountedMetrics(emit, () => rows.length, () => 7, t0);

    return () =>
      h("div", { class: "vue-scene-stack" }, [
        h("div", { class: "gal-toolbar" }, [
          vBtn(
            "框选前 4 行 × 3 列",
            () =>
              tableApi
                .getGrid()
                ?.setSelectedRange({ startRow: 0, endRow: 3, startColId: "employeeNo", endColId: "department" }),
            { primary: true },
          ),
          vBtn("复制选区 TSV", async () => {
            const text = await tableApi.getGrid()?.copySelection({ includeHeaders: true });
            emit("log", `已复制 ${text ? text.split("\n").length : 0} 行数据`);
          }),
          vBtn(`横滚条位置：${scrollbarPos.value}`, () => {
            scrollbarPos.value = scrollbarPos.value === "bottom" ? "top" : "bottom";
            tableApi.setProps({ scrollbarXPosition: scrollbarPos.value });
          }),
        ]),
        h("div", { class: "vue-table-host" }, [h(Table, { theme: props.theme })]),
      ]);
  },
});

// ---------------------------------------------------------------------------
// 18. vue-context-menu
// ---------------------------------------------------------------------------
const VueContextMenuScene = defineComponent({
  name: "VueContextMenuScene",
  props: { theme: { type: String as PropType<GridTheme>, default: "light" } },
  emits: ["log", "metrics"],
  setup(props, { emit }) {
    const t0 = performance.now();
    const rows = buildPersonRows(20);

    const [Table, tableApi] = useTable<PersonProfileRow>({
      rowKey: "id",
      rowHeight: 44,
      stripe: true,
      undoRedo: true,
      data: rows,
      contextMenu: {
        items: (_ctx, defaults) => [
          ...defaults,
          { type: "separator" },
          {
            id: "vue-raise",
            label: "⭐ 月薪 +¥1,000 (自定义菜单)",
            action: (menuCtx) => {
              if (menuCtx.rowKey !== null && menuCtx.row) {
                tableApi.updateRow(menuCtx.rowKey, { monthlySalary: menuCtx.row.monthlySalary + 1000 });
                emit("log", `已给 ${menuCtx.row.fullName} 加薪 ¥1,000`);
              }
            },
          },
        ],
      },
      columns: [
        { type: "seq", title: "#", fixed: "left" },
        { field: "employeeNo", title: "工号", width: 120, fixed: "left" },
        { field: "fullName", title: "姓名", width: 110, sortable: true },
        { field: "department", title: "部门", width: 200 },
        { field: "monthlySalary", title: "月薪", width: 130, align: "right" },
        { field: "bio", title: "简介（右键试看自定义菜单）", minWidth: 220, flex: 1 },
      ],
    });

    useMountedMetrics(emit, () => rows.length, () => 6, t0);

    return () =>
      h("div", { class: "vue-scene-stack" }, [
        h("div", { class: "gal-toolbar" }, [
          h("span", { style: "font-size:12px;opacity:0.75;" }, "在表头或数据单元格上点击鼠标右键查看右键菜单效果"),
        ]),
        h("div", { class: "vue-table-host" }, [h(Table, { theme: props.theme })]),
      ]);
  },
});

// ---------------------------------------------------------------------------
// 19. vue-focus-expand
// ---------------------------------------------------------------------------
const VueFocusExpandScene = defineComponent({
  name: "VueFocusExpandScene",
  props: { theme: { type: String as PropType<GridTheme>, default: "light" } },
  emits: ["log", "metrics"],
  setup(props, { emit }) {
    const t0 = performance.now();
    const rows = buildPersonRows(20);

    const [Table] = useTable<PersonProfileRow>({
      rowKey: "id",
      rowHeight: 54,
      stripe: true,
      focusExpand: { minWidth: 340 },
      data: rows,
      columns: [
        { type: "seq", title: "#", fixed: "left" },
        { field: "employeeNo", title: "工号", width: 110, fixed: "left" },
        { field: "fullName", title: "窄列可编辑 (聚焦放大)", width: 130, editIcon: true, slots: { default: "nameEdit" } },
        { field: "bio", title: "窄列只读文本 (点击放大)", width: 160, focusExpand: { minWidth: 380 } },
        { field: "department", title: "所属部门", width: 190 },
        { field: "email", title: "邮箱", width: 200 },
      ],
    });

    useMountedMetrics(emit, () => rows.length, () => 6, t0);

    return () =>
      h("div", { class: "vue-scene-stack" }, [
        h("div", { class: "gal-toolbar" }, [
          h("span", { style: "font-size:12px;opacity:0.75;" }, "点击只读简介格或聚焦输入框，格子自动原地扩宽，失焦后自动缩回"),
        ]),
        h("div", { class: "vue-table-host" }, [
          h(
            Table,
            { theme: props.theme },
            {
              nameEdit: ({ value, setValue }: { value: unknown; setValue: (f: string, v: unknown) => void }) =>
                h("input", {
                  class: "vue-cell-input",
                  value: String(value ?? ""),
                  onInput: (e: Event) => setValue("fullName", (e.target as HTMLInputElement).value),
                }),
            },
          ),
        ]),
      ]);
  },
});

// ---------------------------------------------------------------------------
// 20. vue-sticky-header
// ---------------------------------------------------------------------------
const VueStickyHeaderScene = defineComponent({
  name: "VueStickyHeaderScene",
  props: { theme: { type: String as PropType<GridTheme>, default: "light" } },
  emits: ["log", "metrics"],
  setup(props, { emit }) {
    const t0 = performance.now();
    const rows = ref(buildPersonRows(20));
    const stickyHostRef = ref<HTMLElement | null>(null);

    const [Table, tableApi] = useTable<PersonProfileRow>({
      rowKey: "id",
      height: "auto",
      rowHeight: 46,
      stripe: true,
      data: rows,
      stickyHeader: { scrollContainer: () => stickyHostRef.value },
      columns: [
        { type: "seq", title: "#", fixed: "left" },
        { field: "employeeNo", title: "工号", width: 120, fixed: "left" },
        { field: "fullName", title: "姓名", width: 110 },
        { field: "department", title: "部门", width: 200 },
        { field: "email", title: "企业邮箱", width: 220 },
        { field: "city", title: "城市", width: 120 },
        { field: "bio", title: "简介", width: 280 },
        { field: "monthlySalary", title: "月薪", width: 130, fixed: "right" },
      ],
    });

    useMountedMetrics(emit, () => rows.value.length, () => 8, t0);

    return () =>
      h("div", { class: "vue-scene-stack" }, [
        h("div", { class: "gal-toolbar" }, [
          vBtn("滚至中部看吸顶", () => stickyHostRef.value?.scrollTo({ top: 320, behavior: "smooth" }), { primary: true }),
          vBtn("+ 追加 10 行 (自动撑高)", () => {
            const extra = buildPersonRows(10).map((r, i) => ({
              ...r,
              id: 8000 + rows.value.length + i,
              employeeNo: `EMP${8000 + rows.value.length + i}`,
            }));
            rows.value = [...rows.value, ...extra];
            tableApi.getGrid()?.applyTransaction({ add: extra });
          }),
          vBtn("回到顶部", () => stickyHostRef.value?.scrollTo({ top: 0, behavior: "smooth" })),
        ]),
        h("div", { ref: stickyHostRef, class: "gal-sticky-host" }, [
          h("div", { class: "gal-sticky-banner" }, "外层滚动容器（height: 'auto' + stickyHeader）：滚动外层可见表头吸顶、横滚条吸底。"),
          h(Table, { theme: props.theme }),
        ]),
      ]);
  },
});

// ---------------------------------------------------------------------------
// 21. vue-hide-header
// ---------------------------------------------------------------------------
const VueHideHeaderScene = defineComponent({
  name: "VueHideHeaderScene",
  props: { theme: { type: String as PropType<GridTheme>, default: "light" } },
  emits: ["log", "metrics"],
  setup(props, { emit }) {
    const t0 = performance.now();
    const rows = buildPersonRows(20);
    const showHeader = ref(false);

    const [Table, tableApi] = useTable<PersonProfileRow>({
      rowKey: "id",
      rowHeight: 44,
      showHeader: false,
      stripe: true,
      data: rows,
      columns: [
        { type: "seq", title: "#", fixed: "left" },
        { field: "employeeNo", title: "工号", width: 120, fixed: "left" },
        { field: "fullName", title: "姓名", width: 110 },
        { field: "department", title: "所属部门", width: 200 },
        { field: "monthlySalary", title: "月薪", width: 130, align: "right" },
        { field: "bio", title: "工作简介", minWidth: 220, flex: 1 },
      ],
    });

    useMountedMetrics(emit, () => rows.length, () => 6, t0);

    return () =>
      h("div", { class: "vue-scene-stack" }, [
        h("div", { class: "gal-toolbar" }, [
          vBtn(
            showHeader.value ? "隐藏表头 (当前显示)" : "显示表头 (当前隐藏)",
            () => {
              showHeader.value = !showHeader.value;
              tableApi.setProps({ showHeader: showHeader.value });
              emit("log", `showHeader 已切换为：${showHeader.value}`);
            },
            { primary: true },
          ),
        ]),
        h("div", { class: "vue-table-host" }, [h(Table, { theme: props.theme })]),
      ]);
  },
});

// ---------------------------------------------------------------------------
// 22. vue-theme-tokens
// ---------------------------------------------------------------------------
const VueThemeTokensScene = defineComponent({
  name: "VueThemeTokensScene",
  props: { theme: { type: String as PropType<GridTheme>, default: "light" } },
  emits: ["log", "metrics"],
  setup(props, { emit }) {
    const t0 = performance.now();
    const rows = buildPersonRows(20);
    const density = ref<"compact" | "default" | "comfortable">("default");
    const isEn = ref(false);

    const [Table, tableApi] = useTable<PersonProfileRow>({
      rowKey: "id",
      rowHeight: 42,
      stripe: true,
      data: rows,
      columns: [
        { type: "checkbox", title: "", fixed: "left" },
        { type: "seq", title: "#", fixed: "left" },
        { field: "employeeNo", title: "工号", width: 120, fixed: "left", filter: true },
        { field: "fullName", title: "姓名", width: 110 },
        { field: "department", title: "部门", width: 200, filter: { type: "select" } },
        { field: "monthlySalary", title: "月薪", width: 130, align: "right" },
        { field: "bio", title: "简介", minWidth: 200, flex: 1 },
      ],
    });

    useMountedMetrics(emit, () => rows.length, () => 7, t0);

    return () =>
      h("div", { class: "vue-scene-stack" }, [
        h("div", { class: "gal-toolbar" }, [
          vBtn(
            `密度：${density.value}`,
            () => {
              density.value = density.value === "default" ? "compact" : density.value === "compact" ? "comfortable" : "default";
              tableApi.setProps({ density: density.value });
            },
            { primary: true },
          ),
          vBtn("翡翠绿主题", () => tableApi.setProps({ themeTokens: { primaryColor: "#059669", radius: 10 } })),
          vBtn("商务紫主题", () => tableApi.setProps({ themeTokens: { primaryColor: "#7c3aed", radius: 8 } })),
          vBtn("重置默认配色", () => tableApi.setProps({ themeTokens: undefined })),
          vBtn(isEn.value ? "切回简体中文" : "切换 English 文案", () => {
            isEn.value = !isEn.value;
            tableApi.setProps({ locale: isEn.value ? EN_US_LOCALE : ZH_CN_LOCALE });
          }),
        ]),
        h("div", { class: "vue-table-host" }, [h(Table, { theme: props.theme })]),
      ]);
  },
});

// ---------------------------------------------------------------------------
// 23. vue-plugins
// ---------------------------------------------------------------------------
const VuePluginsScene = defineComponent({
  name: "VuePluginsScene",
  props: { theme: { type: String as PropType<GridTheme>, default: "light" } },
  emits: ["log", "metrics"],
  setup(props, { emit }) {
    const t0 = performance.now();
    const rows = buildPersonRows(40);

    const [Table, tableApi] = useTable<PersonProfileRow>({
      rowKey: "id",
      rowHeight: 42,
      stripe: true,
      data: rows,
      columns: [
        { type: "checkbox", title: "", fixed: "left" },
        { type: "seq", title: "#", fixed: "left" },
        { field: "employeeNo", title: "工号", width: 120, fixed: "left" },
        { field: "fullName", title: "姓名", width: 110 },
        { field: "department", title: "部门", width: 200 },
        { field: "monthlySalary", title: "月薪", width: 130, align: "right" },
        { field: "bio", title: "简介", minWidth: 200, flex: 1 },
      ],
    });

    onMounted(() => {
      const grid = tableApi.getGrid();
      if (!grid) return;
      grid
        .use(createColumnSettingsPlugin({ title: "Vue 插件列配置", allowExport: true }))
        .use(
          createBannerLayerPlugin("vue:banner", "header-after", (el, g) => {
            el.style.cssText =
              "padding:6px 12px;font-size:12px;background:rgba(33,150,243,0.08);color:var(--ut-primary-color);border-bottom:1px solid var(--ut-border-color);";
            el.textContent = `顶部横幅插件：当前共 ${g.getData().length} 条（可自由显隐列与导出 CSV）`;
          }),
        )
        .use(createRowFilterPlugin("vue:active-salary", (r) => r.monthlySalary >= 12000))
        .use(createStatusBarPlugin({ height: 32 }));
    });

    useMountedMetrics(emit, () => rows.length, () => 7, t0);

    return () =>
      h("div", { class: "vue-scene-stack" }, [
        h("div", { class: "gal-toolbar" }, [
          h("span", { style: "font-size:12px;opacity:0.75;" }, "挂载了列配置工具栏、Banner 横幅、行过滤插件与底部状态栏"),
        ]),
        h("div", { class: "vue-table-host" }, [h(Table, { theme: props.theme })]),
      ]);
  },
});

// ---------------------------------------------------------------------------
// 24. vue-density-border
// ---------------------------------------------------------------------------
const VueDensityBorderScene = defineComponent({
  name: "VueDensityBorderScene",
  props: { theme: { type: String as PropType<GridTheme>, default: "light" } },
  emits: ["log", "metrics"],
  setup(props, { emit }) {
    const t0 = performance.now();
    const rows = buildPersonRows(24);
    const density = ref<"compact" | "default" | "comfortable">("default");
    const border = ref<"full" | "inner" | "outer" | "none">("full");
    const stripe = ref(false);
    const crosshair = ref(true);

    const [Table, tableApi] = useTable<PersonProfileRow>({
      rowKey: "id",
      rowHeight: 44,
      rowResizable: true,
      highlightCrosshair: true,
      data: rows,
      columns: [
        { type: "seq", title: "#", fixed: "left" },
        { field: "employeeNo", title: "工号", width: 120, fixed: "left" },
        { field: "fullName", title: "姓名", width: 110 },
        { field: "department", title: "部门", width: 190 },
        { field: "role", title: "岗位", width: 160 },
        { field: "city", title: "城市", width: 100 },
        {
          field: "monthlySalary",
          title: "月薪",
          width: 130,
          align: "right",
          formatter: ({ value }) => salaryFormatter.format(Number(value)),
        },
        { field: "bio", title: "工作简介（拖拽行底边可调高）", minWidth: 220, flex: 1 },
      ],
    });

    useMountedMetrics(emit, () => rows.length, () => 8, t0);

    return () =>
      h("div", { class: "vue-scene-stack" }, [
        h("div", { class: "gal-toolbar" }, [
          vBtn(
            `密度：${density.value}`,
            () => {
              density.value =
                density.value === "default"
                  ? "compact"
                  : density.value === "compact"
                    ? "comfortable"
                    : "default";
              tableApi.setProps({ density: density.value });
              emit("log", `密度已切换为：${density.value}`);
            },
            { primary: true },
          ),
          vBtn(`边框：${border.value}`, () => {
            const nextOrder = ["full", "inner", "outer", "none"] as const;
            const next = nextOrder[(nextOrder.indexOf(border.value) + 1) % nextOrder.length]!;
            border.value = next;
            tableApi.setProps({ border: next });
            emit("log", `边框模式已切换为：${next}`);
          }),
          vBtn(
            stripe.value ? "关闭斑马纹" : "开启斑马纹",
            () => {
              stripe.value = !stripe.value;
              tableApi.setProps({ stripe: stripe.value });
              emit("log", `斑马纹已${stripe.value ? "开启" : "关闭"}`);
            },
            { active: stripe.value },
          ),
          vBtn(
            crosshair.value ? "关闭十字高亮" : "开启十字高亮",
            () => {
              crosshair.value = !crosshair.value;
              tableApi.setProps({ highlightCrosshair: crosshair.value });
              emit("log", `十字准星高亮已${crosshair.value ? "开启" : "关闭"}`);
            },
            { active: crosshair.value },
          ),
        ]),
        h("div", { class: "vue-table-host" }, [h(Table, { theme: props.theme })]),
      ]);
  },
});

// ---------------------------------------------------------------------------
// 24. vue-pagination
// ---------------------------------------------------------------------------
const VuePaginationScene = defineComponent({
  name: "VuePaginationScene",
  props: { theme: { type: String as PropType<GridTheme>, default: "light" } },
  emits: ["log", "metrics"],
  setup(props, { emit }) {
    const t0 = performance.now();
    const allRows = buildPersonRows(120);
    const mode = ref<"server" | "client">("server");
    const useCustomSlot = ref(false);
    const stickyMode = ref(false);
    const reserveSelection = ref(false);
    const searchInfo = ref<{ keyword: string }>({ keyword: "" });
    const stickyWrapRef = ref<HTMLDivElement | null>(null);
    const tableRef = shallowRef<UTableExposed<Record<string, unknown>> | null>(null);

    const runSearch = async (keyword: string): Promise<void> => {
      searchInfo.value = { keyword };
      await nextTick();
      void tableRef.value?.tableApi.reload(undefined, { resetPage: true });
    };

    const mockApi = async (params: {
      currentPage?: number;
      pageSize?: number;
      keyword?: unknown;
    }) => {
      await new Promise((r) => setTimeout(r, 150));
      const kw = String(params.keyword ?? "").trim().toLowerCase();
      const filtered = kw
        ? allRows.filter(
            (r) =>
              r.fullName.toLowerCase().includes(kw) ||
              r.department.toLowerCase().includes(kw) ||
              r.city.toLowerCase().includes(kw),
          )
        : allRows;
      const page = params.currentPage ?? 1;
      const size = params.pageSize ?? 15;
      const start = (page - 1) * size;
      emit(
        "log",
        `api(${JSON.stringify({ currentPage: page, pageSize: size, keyword: kw || undefined })}) -> 返回 ${filtered.length} 条总数`,
      );
      return {
        data: { records: filtered.slice(start, start + size) },
        meta: { total: filtered.length },
      };
    };

    const columns: VueColumnDef<PersonProfileRow>[] = [
      { field: "employeeNo", title: "工号", width: 120, fixed: "left", sortable: true },
      { field: "fullName", title: "姓名", width: 110, filter: true },
      { field: "department", title: "部门", width: 190, filter: { type: "select" } },
      { field: "city", title: "城市", width: 120, filter: { type: "select" } },
      { field: "jobTitle", title: "岗位", width: 170 },
      { field: "monthlySalary", title: "月薪", width: 130, align: "right", sortable: true },
      { field: "bio", title: "工作简介", width: 320 },
    ];

    useMountedMetrics(emit, () => allRows.length, () => columns.length + 2, t0);

    return () => {
      const pgConfig = {
        mode: mode.value,
        pageSize: 15,
        pageSizes: [10, 15, 30, 50],
        sticky: stickyMode.value,
      };

      const slotMap = useCustomSlot.value
        ? {
            pagination: (sp: {
              currentPage: number;
              pageSize: number;
              total: number;
              pageCount: number;
              setPage: (p: number) => void;
              setPageSize: (s: number) => void;
            }) =>
              h(
                "div",
                {
                  style:
                    "display:flex;align-items:center;justify-content:space-between;padding:8px 14px;font-size:13px;gap:12px;",
                },
                [
                  h(
                    "span",
                    { style: "opacity:0.8;" },
                    `自定义 #pagination 插槽：第 ${sp.currentPage} / ${sp.pageCount} 页（共 ${sp.total} 条）`,
                  ),
                  h("div", { style: "display:flex;gap:6px;" }, [
                    vBtn("上一页", () => sp.setPage(Math.max(1, sp.currentPage - 1))),
                    vBtn("下一页", () => sp.setPage(Math.min(sp.pageCount, sp.currentPage + 1)), {
                      primary: true,
                    }),
                    vBtn(
                      sp.pageSize === 15 ? "切 30 条/页" : "切 15 条/页",
                      () => sp.setPageSize(sp.pageSize === 15 ? 30 : 15),
                    ),
                  ]),
                ],
              ),
          }
        : undefined;

      const selectedCount = tableRef.value?.tableApi.selectedCount.value ?? 0;

      return h("div", { class: "vue-scene-stack" }, [
        h("div", { class: "gal-toolbar" }, [
          vBtn(
            mode.value === "server" ? "当前：后端分页 (点切前端)" : "当前：前端切片 (点切后端)",
            () => {
              mode.value = mode.value === "server" ? "client" : "server";
              emit("log", `已切换为 ${mode.value} 模式`);
            },
            { primary: true },
          ),
          vBtn(
            useCustomSlot.value ? "切回内置分页条" : "切换自定义 #pagination 插槽",
            () => {
              useCustomSlot.value = !useCustomSlot.value;
            },
          ),
          vBtn(
            stickyMode.value ? "关闭吸底置底" : "开启吸底置底 (sticky)",
            () => {
              stickyMode.value = !stickyMode.value;
              if (stickyWrapRef.value) stickyWrapRef.value.scrollTop = 0;
            },
          ),
          vBtn(
            reserveSelection.value ? "reserveSelection: 开（刷新保留）" : "reserveSelection: 关（默认刷新清空）",
            () => {
              reserveSelection.value = !reserveSelection.value;
              emit("log", `reserveSelection -> ${reserveSelection.value}`);
            },
            { active: reserveSelection.value },
          ),
          vBtn(`刷新 reload() · 已选 ${selectedCount} 行`, () => {
            void tableRef.value?.tableApi.reload();
          }),
          vBtn("筛选「架构」(显式 reload 回第1页)", () => {
            void runSearch("架构");
          }),
          vBtn("清空筛选", () => {
            void runSearch("");
          }),
        ]),
        h(
          "div",
          {
            ref: stickyWrapRef,
            class: "vue-table-host",
            style: stickyMode.value ? "overflow:auto;" : undefined,
          },
          [
            h(
              UTable,
              {
                key: `${mode.value}-${useCustomSlot.value ? "slot" : "builtin"}-${reserveSelection.value ? "keep" : "clear"}`,
                ref: tableRef,
                rowKey: "id",
                rowHeight: 42,
                stripe: true,
                showCheckbox: true,
                showSeq: true,
                selection: {
                  reserveSelection: reserveSelection.value,
                },
                theme: props.theme,
                height: stickyMode.value ? "auto" : undefined,
                stickyHeader: stickyMode.value
                  ? { scrollContainer: () => stickyWrapRef.value }
                  : undefined,
                columns: columns as unknown as VueColumnDef<Record<string, unknown>>[],
                api: mode.value === "server" ? mockApi : undefined,
                data: mode.value === "client" ? (allRows as unknown as Record<string, unknown>[]) : undefined,
                searchInfo: searchInfo.value,
                totalField: "meta.total",
                pagination: pgConfig,
                onCheckboxChange: ({ state }: { state: { selectedCount: number } }) =>
                  emit("log", `勾选状态变更 -> 当前已选 ${state.selectedCount} 行`),
                onPageChange: (p: { currentPage: number; pageCount: number; total: number; reason: string }) =>
                  emit(
                    "log",
                    `Vue @page-change (${p.reason}) -> 第 ${p.currentPage}/${p.pageCount} 页（共 ${p.total} 条）`,
                  ),
              },
              slotMap,
            ),
          ],
        ),
      ]);
    };
  },
});

export const VUE_SPLIT_FEATURE_DEMOS: readonly VueShowcaseDemoMeta[] = [
  {
    id: "vue-checkbox-selection",
    category: "vue-core",
    badge: "多选禁用",
    title: "多选列 · 禁用样式 · 跨页保留勾选",
    description:
      "演示 `type: 'checkbox'` 在 Vue 中的使用，包括 `checkable` 禁用置灰与禁点手势、自定义多选区标签与 `reserveSelection` 跨页保持勾选。",
    tips: ["第 3、5、8 行禁止勾选（悬停不亮蓝边框）", "切换页码后已勾选主键会被记住"],
    code: `const [Table, tableApi] = useTable({
  rowKey: "id",
  selection: {
    reserveSelection: true,
    checkable: (_row, idx) => idx !== 2 && idx !== 4 && idx !== 7,
    defaultSelectedRowKeys: [rows[0].id, rows[3].id],
  },
});`,
    component: VueCheckboxSelectionScene,
  },
  {
    id: "vue-radio-selection",
    category: "vue-core",
    badge: "单选禁用",
    title: "单选列与不可选行禁用样式",
    description: "演示 `type: 'radio'` 居中圆点单选列，支持按行禁用和联动 `tableApi.setRadioRowKey` 控制。",
    tips: ["点击第 4 行单选框无反应（禁用态），支持上方按钮或锁定示例切换"],
    code: `{ type: "radio", title: "单选", fixed: "left" }`,
    component: VueRadioSelectionScene,
  },
  {
    id: "vue-seq-column",
    category: "vue-core",
    badge: "序号列",
    title: "内置序号列 (seq) 与分页连号",
    description: "配置 `{ type: 'seq', seqStartIndex }` 自动渲染紧凑序号列，配合后端分页实现跨页连续序号。",
    tips: ["点击顶部按钮在 1 / 21 / 101 起始序号间切换"],
    code: `{ type: "seq", title: "#", seqStartIndex: 21, fixed: "left" }`,
    component: VueSeqColumnScene,
  },
  {
    id: "vue-headers-fixed",
    category: "vue-core",
    badge: "表头与列",
    title: "多级分组表头 · 左右固定列 · 列快照",
    description: "支持多层 `children` 分组表头、左右固定列、表头调宽调序以及保存/恢复列配置快照。",
    tips: ["拖动列边框或列标题调整后可点击保存/恢复快照"],
    code: `tableApi.getGrid()?.getColumnState()`,
    component: VueHeadersFixedScene,
  },
  {
    id: "vue-undo-flash",
    category: "vue-edit",
    badge: "撤销闪烁",
    title: "撤销重做 (Ctrl+Z/Y) 与数据变更闪烁",
    description: "开启 `undoRedo` 与 `flashChanges` 后，修改单元格自动显示脏角标与短暂高亮闪烁，并支持一步步撤销重做。",
    tips: ["点击修改按钮观察单元格右上角红标与蓝色闪烁提醒"],
    code: `undoRedo: { enabled: true, showDirtyIndicator: true },
flashChanges: { enabled: true }`,
    component: VueUndoFlashScene,
  },
  {
    id: "vue-empty-loading",
    category: "vue-slots",
    badge: "空态加载",
    title: "#empty 自定义空态插槽与 Loading 遮罩",
    description: "无数据时居中显示 `#empty` Vue 模板插槽，支持随时开关 `tableApi.setLoading()` 加载遮罩。",
    tips: ["空数据时可在居中区域渲染按钮一键加载数据"],
    code: `<Table><template #empty><button @click="reload()">加载数据</button></template></Table>`,
    component: VueEmptyLoadingScene,
  },
  {
    id: "vue-expand-row",
    category: "vue-slots",
    badge: "展开行",
    title: "展开行详情 (#expand-content)",
    description: "配置 `{ type: 'expand' }` 与 `#expand-content` 插槽，在行下方渲染自适应高度的详情卡片。",
    tips: ["支持单行点击箭头或工具栏全部展开/收起"],
    code: `<Table><template #expand-content="{ row }">{{ row.bio }}</template></Table>`,
    component: VueExpandRowScene,
  },
  {
    id: "vue-pinned-summary",
    category: "vue-data",
    badge: "固定汇总",
    title: "置顶行 · 置底行 · 表尾汇总行",
    description: "通过响应式 `:pinned-top-rows` / `:pinned-bottom-rows` 固定顶部底部关键行，并叠加表尾汇总行。",
    tips: ["上下滚动表格，置顶、置底与汇总行始终锁定边缘对齐"],
    code: `<Table :pinned-top-rows="topRows" :pinned-bottom-rows="btmRows" showSummary />`,
    component: VuePinnedSummaryScene,
  },
  {
    id: "vue-attached-rows",
    category: "vue-data",
    badge: "附属行",
    title: "#row-before / #row-after 附属通栏行与行距",
    description: "在指定行前后插入通栏提醒条或备注条，搭配 `rowGap` 实现卡片式行间距。",
    tips: ["点击工具栏开关可实时隐藏或恢复行后备注条"],
    code: `<Table :rowGap="6" :getRowAfter="(_r, i) => (i % 3 === 0 ? { height: 26 } : null)">
  <template #row-after="{ row }">{{ row.department }}</template>
</Table>`,
    component: VueAttachedRowsScene,
  },
  {
    id: "vue-tree",
    category: "vue-data",
    badge: "树形结构",
    title: "组织架构树形展开与父子级联勾选",
    description: "展平树状嵌套数据支持虚拟滚动，支持展开/收起全部节点以及勾选父子级联。",
    tips: ["勾选顶级部门自动全选其下属节点"],
    code: `tree: { childrenField: "children", treeColId: "name", cascadeSelection: true }`,
    component: VueTreeScene,
  },
  {
    id: "vue-row-drag",
    category: "vue-data",
    badge: "行拖拽",
    title: "手柄拖拽行排序 (type: 'drag')",
    description: "配置 `{ type: 'drag' }` 手柄列，按住手柄即可上下拖动行调整顺序。",
    tips: ["拖动左侧 ⋮⋮ 图标上下放置调整位置"],
    code: `columns: [{ type: "drag", title: "排序", fixed: "left" }, ...], rowDrag: true`,
    component: VueRowDragScene,
  },
  {
    id: "vue-grouping",
    category: "vue-data",
    badge: "多级分组",
    title: "多级分组聚合与组头吸顶",
    description: "按多个字段层层聚合数据并展示统计均值/总和，滚动时当前所属组头自动吸顶。",
    tips: ["支持点击单个组头折叠，或通过按钮全展开/全收起"],
    code: `grouping: { fields: ["department", "city"], aggregators: { monthlySalary: "avg" } }`,
    component: VueGroupingScene,
  },
  {
    id: "vue-span-merge",
    category: "vue-data",
    badge: "单元格合并",
    title: "三区独立单元格合并 (spanMethod)",
    description: "左固定区、中间滚动区与右固定区各自独立渲染合并块，横向滚动不遮挡固定列。",
    tips: ["部门列每 3 行自动合并为一个单元格"],
    code: `spanMethod: ({ rowIndex, colId }) =>
  colId === "department" && rowIndex % 3 === 0 ? { rowspan: 3, colspan: 1 } : null`,
    component: VueSpanMergeScene,
  },
  {
    id: "vue-sort",
    category: "vue-interaction",
    badge: "列排序",
    title: "表头图标排序与多列 Shift 排序",
    description: "仅点击表头右侧 ↕ 排序图标才触发排序，支持按住 Shift 组合多列排序。",
    tips: ["点击标题文字不误触发排序"],
    code: `{ field: "monthlySalary", title: "月薪", sortable: true }`,
    component: VueSortScene,
  },
  {
    id: "vue-filter",
    category: "vue-interaction",
    badge: "列筛选",
    title: "表头漏斗筛选（文本/枚举/数值）",
    description: "点击表头漏斗图标弹出筛选框，支持文本、自动去重枚举勾选和数值闭区间过滤。",
    tips: ["工具栏支持一键设置或清空筛选条件"],
    code: `{ field: "department", title: "部门", filter: { type: "select" } }`,
    component: VueFilterScene,
  },
  {
    id: "vue-search-replace",
    category: "vue-interaction",
    badge: "查找替换",
    title: "表内 Ctrl+F 查找替换 · searchValue 与文本高亮",
    description:
      "支持 `search.highlightMode`（`both` / `text` / `cell`）精准文本高亮、列级 `searchValue`（单值或数组）搜索 Vue 插槽/枚举中文，以及返回 `null` 跳过操作列。",
    tips: [
      "点击「搜插槽状态」可命中英文枚举对应的中文徽章插槽，并同步支持搜城市",
      "切换 both / text / cell 按钮对比不同高亮效果",
      "操作列配置 `searchValue: () => null`，不会被搜索命中",
    ],
    code: `search: { enabled: true, allowReplace: true, highlightMode: "both" }
{ field: "memberStatus", searchValue: ({ row }) => [MEMBER_STATUS_META[row.memberStatus].label, row.city] }
{ field: "action", searchValue: () => null }`,
    component: VueSearchReplaceScene,
  },
  {
    id: "vue-range-clipboard",
    category: "vue-interaction",
    badge: "框选剪贴",
    title: "Excel 区域框选 · 剪贴板复制与状态栏",
    description: "支持鼠标拖拉区域框选、复制到 Excel 制表符文本，以及底部状态栏实时统计计数求和。",
    tips: ["同时支持把横向滚动条切换显示在表头顶部"],
    code: `rangeSelection: true, clipboard: true, statusBar: true`,
    component: VueRangeClipboardScene,
  },
  {
    id: "vue-context-menu",
    category: "vue-interaction",
    badge: "右键菜单",
    title: "右键菜单与自定义菜单项",
    description: "内置表头/表体右键操作菜单，并支持基于默认项追加业务操作。",
    tips: ["在任意数据单元格点击右键试看自定义「加薪」菜单项"],
    code: `contextMenu: { items: (_c, defaults) => [...defaults, { label: "⭐ 加薪", ... }] }`,
    component: VueContextMenuScene,
  },
  {
    id: "vue-focus-expand",
    category: "vue-interaction",
    badge: "原地放大",
    title: "窄列点击放大与输入框聚焦扩宽",
    description: "窄列内点击只读文本或聚焦输入框时原地自动展宽方便查看和录入，失焦后自动缩回。",
    tips: ["尝试点击宽度仅 160px 的「工作简介」列查看全文"],
    code: `focusExpand: { minWidth: 340 }`,
    component: VueFocusExpandScene,
  },
  {
    id: "vue-sticky-header",
    category: "vue-interaction",
    badge: "整页吸顶",
    title: "自适应高度整页吸顶表头 (stickyHeader)",
    description: "设置 `height: 'auto'` 随内容自然撑高，外层容器滚动时表头与横向滚动条自动吸附边界。",
    tips: ["点击「追加 10 行」可见表格总高自动增长"],
    code: `height: "auto", stickyHeader: { scrollContainer: () => stickyHostRef.value }`,
    component: VueStickyHeaderScene,
  },
  {
    id: "vue-hide-header",
    category: "vue-interaction",
    badge: "隐藏表头",
    title: "无表头模式与动态显隐 (showHeader)",
    description: "通过 `showHeader: false` 隐藏表头并自动扣减高度，支持调用 `tableApi.setProps({ showHeader })` 实时切换。",
    tips: ["适合纯列表、卡片清单等无需列头的展示场景"],
    code: `tableApi.setProps({ showHeader: true })`,
    component: VueHideHeaderScene,
  },
  {
    id: "vue-theme-tokens",
    category: "vue-theme",
    badge: "主题语言",
    title: "主题配色 Token · 密度与中英国际化",
    description: "支持运行时动态切换三档布局密度、CSS 变量配色方案与中英文语言包。",
    tips: ["切到英文后点列头筛选图标可看到全套英文弹窗文案"],
    code: `tableApi.setProps({ themeTokens: { primaryColor: "#059669", radius: 10 } })`,
    component: VueThemeTokensScene,
  },
  {
    id: "vue-density-border",
    category: "vue-theme",
    badge: "外观排版",
    title: "密度 · 边框 · 斑马纹 · 十字高亮与调高",
    description: "一键切换 compact / default / comfortable 三档密度与 4 种边框模式，配合斑马纹、十字高亮与拖拽行高。",
    tips: ["hover 单元格即可查看十字行/列交叉高亮，拖动行底边可手动调整行高"],
    code: `tableApi.setProps({ density: "compact", border: "inner", highlightCrosshair: true });`,
    component: VueDensityBorderScene,
  },
  {
    id: "vue-plugins",
    category: "vue-theme",
    badge: "插件扩展",
    title: "内置插件组合挂载 (utable-grid/plugins)",
    description: "通过 `tableApi.getGrid()?.use(...)` 按需挂载列配置工具条、Banner 横幅、行过滤与状态栏插件。",
    tips: ["点击右上角列配置图标可显隐列与导出 CSV"],
    code: `tableApi.getGrid()?.use(createColumnSettingsPlugin())`,
    component: VuePluginsScene,
  },
  {
    id: "vue-pagination",
    category: "vue-interaction",
    badge: "分页联动",
    title: "前后端分页 · 显式查询联动 · 置底与 #pagination 插槽",
    description:
      "支持 `<UTable :api :search-info :pagination show-checkbox show-seq total-field>`，快捷列默认左固定且窄宽对齐（多选 `40px` / 序号 `48px`）；调用 `reload()` 默认刷新前清空勾选中态，开启 `selection.reserveSelection: true` 时自动保留。",
    tips: [
      "先勾选任意几行再点击「刷新 reload()」：默认会清空勾选，开启 reserveSelection 后刷新则保留（仅后端 api 模式生效）",
      "点击「筛选架构」会更新 searchInfo 并显式调用 tableApi.reload(undefined, { resetPage: true })",
      "点「开启吸底置底」后滚动外层容器可直观看到表头吸顶 + 分页条置底",
    ],
    code: `<UTable
  ref="tableRef"
  row-key="id"
  show-checkbox
  show-seq
  :selection="{ reserveSelection: false }"
  :columns="columns"
  :api="fetchList"
  :search-info="searchInfo"
  total-field="meta.total"
  :pagination="{ pageSize: 15, sticky: true }"
/>
// 默认 reload() 刷新前清空勾选，开启 reserveSelection: true 时保留：
// tableRef.value?.tableApi.reload(undefined, { resetPage: true })`,
    component: VuePaginationScene,
  },
];

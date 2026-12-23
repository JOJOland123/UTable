import {
  computed,
  defineComponent,
  h,
  nextTick,
  ref,
  shallowRef,
  watch,
  type PropType,
  type VNode,
} from "vue";
import type { GridTheme } from "../../src";
import { UTable, type UTableExposed, type VueColumnDef } from "../../src/vue";
import {
  ALL_API_ENTRIES,
  API_FRAMEWORK_LABELS,
  API_KIND_TABS,
  API_RAW_MARKDOWN,
  searchApiEntries,
  type ApiEntry,
  type ApiFrameworkFilter,
  type ApiKind,
} from "./apiCatalog";
import { findFeaturePageForApi } from "./docCatalog";
import { renderInline, renderMarkdown } from "./markdownRenderer";

interface ApiTableRow {
  rowKey: string;
  entry: ApiEntry;
  isChild: boolean;
  hasChildren: boolean;
  demoPageId: string | null;
  name: string;
  type: string;
  defaultValue: string;
  description: string;
  children?: ApiTableRow[];
}

export const ApiExplorer = defineComponent({
  name: "ApiExplorer",
  props: {
    mode: {
      type: String as PropType<"full" | "scoped">,
      default: "full",
    },
    theme: {
      type: String as PropType<GridTheme>,
      default: "light",
    },
    framework: {
      type: String as PropType<"vue" | "native">,
      default: "vue",
    },
    entries: {
      type: Array as PropType<readonly ApiEntry[]>,
      default: () => [],
    },
    highlightApi: {
      type: String,
      default: "",
    },
    scopedHighlightApi: {
      type: String,
      default: "",
    },
  },
  emits: ["open-page", "inspect-api"],
  setup(props, { emit }) {
    const query = ref("");
    const activeKind = ref<ApiKind | "all">("all");
    /** 全量 API 视图下的端过滤范围：current = 当前端可用（通用+当前端专属），only = 仅当前端专属，all = 两端全部 */
    const scopeMode = ref<"current" | "only" | "all">("current");
    const expandedCount = ref(0);
    const copiedId = ref<string>("");
    const activeHighlightKey = ref<string>("");
    const viewRawMarkdown = ref(false);
    const tableRef = shallowRef<UTableExposed<Record<string, unknown>> | null>(null);

    const effectiveFrameworkFilter = computed<ApiFrameworkFilter>(() => {
      if (scopeMode.value === "all") return "all";
      if (scopeMode.value === "only") return props.framework;
      return props.framework === "vue" ? "vue-compat" : "native-compat";
    });

    const visibleKindTabs = computed(() =>
      props.framework === "native" && scopeMode.value !== "all"
        ? API_KIND_TABS.filter((tab) => tab.id !== "vue")
        : API_KIND_TABS,
    );

    watch(
      () => [props.framework, scopeMode.value] as const,
      ([fw, mode]) => {
        if (fw === "native" && mode !== "all" && activeKind.value === "vue") {
          activeKind.value = "all";
        }
      },
    );

    const copyApiName = (id: string, text: string) => {
      if (navigator.clipboard) {
        void navigator.clipboard.writeText(text).then(() => {
          copiedId.value = id;
          window.setTimeout(() => {
            if (copiedId.value === id) copiedId.value = "";
          }, 1200);
        });
      }
    };

    const filteredEntries = computed<readonly ApiEntry[]>(() => {
      if (props.mode === "scoped") {
        const kw = query.value.trim().toLowerCase();
        if (!kw) return props.entries;
        return props.entries.filter(
          (entry) =>
            entry.name.toLowerCase().includes(kw) ||
            entry.type.toLowerCase().includes(kw) ||
            entry.description.toLowerCase().includes(kw) ||
            Boolean(entry.children?.some((c) => c.name.toLowerCase().includes(kw))),
        );
      }
      return searchApiEntries(query.value, activeKind.value, effectiveFrameworkFilter.value);
    });

    const expandableEntries = computed(() =>
      filteredEntries.value.filter((entry) => Boolean(entry.children && entry.children.length > 0)),
    );

    const allSubConfigsExpanded = computed(
      () =>
        expandableEntries.value.length > 0 &&
        expandedCount.value >= expandableEntries.value.length,
    );

    const toggleAllSubConfigs = () => {
      const api = tableRef.value?.tableApi;
      if (!api) return;
      if (allSubConfigsExpanded.value) {
        api.collapseAllTreeNodes();
      } else {
        api.expandAllTreeNodes();
      }
    };

    const tabCounts = computed<Record<string, number>>(() => {
      const kw = query.value.trim();
      const map: Record<string, number> = {};
      for (const tab of visibleKindTabs.value) {
        map[tab.id] = searchApiEntries(kw, tab.id, effectiveFrameworkFilter.value).length;
      }
      return map;
    });

    const rawMarkdownHtml = computed(() =>
      viewRawMarkdown.value
        ? renderMarkdown(API_RAW_MARKDOWN, {
            omitH1: true,
            framework: scopeMode.value === "all" ? undefined : props.framework,
          }).html
        : "",
    );

    const tableRows = computed<ApiTableRow[]>(() => {
      const isFull = props.mode === "full";

      const buildRow = (entry: ApiEntry, isChild: boolean, parentId?: string): ApiTableRow => {
        const hasChildren = !isChild && Boolean(entry.children && entry.children.length > 0);
        const demoPageId =
          isFull && !isChild ? findFeaturePageForApi(entry.aliases, entry.parentType) : null;
        return {
          rowKey: parentId ? `${parentId}::${entry.id}` : entry.id,
          entry,
          isChild,
          hasChildren,
          demoPageId,
          name: entry.name,
          type: entry.type,
          defaultValue: entry.defaultValue,
          description: entry.description,
          children: hasChildren
            ? entry.children!.map((child) => buildRow(child, true, entry.id))
            : undefined,
        };
      };

      return filteredEntries.value.map((entry) => buildRow(entry, false));
    });

    // 搜索命中子配置时自动展开对应父节点，保持用户一眼可见匹配子项
    watch(
      () => filteredEntries.value,
      (entries) => {
        expandedCount.value = 0;
        const autoKeys = entries
          .filter((e) => Boolean(e.matchedChildNames && e.matchedChildNames.length > 0))
          .map((e) => e.id);
        if (autoKeys.length === 0) return;
        void nextTick(() => {
          const api = tableRef.value?.tableApi;
          if (!api) return;
          for (const key of autoKeys) {
            api.toggleTreeNode(key, true);
          }
        });
      },
    );

    const scrollAndHighlightToken = (tokenLower: string) => {
      void nextTick(() => {
        const api = tableRef.value?.tableApi;
        if (!api) return;
        let targetKey: string | null = null;
        let parentKeyToExpand: string | null = null;

        for (const row of tableRows.value) {
          if (
            row.entry.aliases.some((t) => t.toLowerCase() === tokenLower) ||
            (row.entry.parentType ?? "").toLowerCase() === tokenLower
          ) {
            targetKey = row.rowKey;
            break;
          }
          if (row.children) {
            const matchedChild = row.children.find((child) =>
              child.entry.aliases.some((t) => t.toLowerCase() === tokenLower),
            );
            if (matchedChild) {
              parentKeyToExpand = row.rowKey;
              targetKey = matchedChild.rowKey;
              break;
            }
          }
        }

        if (parentKeyToExpand) {
          api.toggleTreeNode(parentKeyToExpand, true);
        }
        api.refreshRows();
        if (targetKey) {
          api.getGrid()?.scrollToCell(targetKey);
        }
      });
    };

    // 切换功能页时清空本节过滤与高亮状态，避免残留在下一个页面
    watch(
      () => props.entries,
      () => {
        if (props.mode === "scoped") {
          query.value = "";
          activeHighlightKey.value = "";
        }
      },
    );

    // 本节 API 胶囊点击后页内定位并高亮
    watch(
      () => props.scopedHighlightApi,
      (target) => {
        if (props.mode !== "scoped" || !target) return;
        query.value = "";
        const clean = target.replace(/^#/, "").trim().toLowerCase();
        activeHighlightKey.value = clean;
        scrollAndHighlightToken(clean);
      },
    );

    // 外部定位指定 API（如从 Ctrl+K 或功能页跳入）时自动高亮并滚动到目标行
    watch(
      () => props.highlightApi,
      (target) => {
        if (props.mode !== "full" || !target) return;
        viewRawMarkdown.value = false;
        activeKind.value = "all";
        scopeMode.value = "current";
        query.value = "";
        const clean = target.replace(/^#/, "").trim().toLowerCase();
        activeHighlightKey.value = clean;
        scrollAndHighlightToken(clean);
      },
      { immediate: true },
    );

    const tableColumns = computed<VueColumnDef<Record<string, unknown>>[]>(() => {
      const cols: VueColumnDef<Record<string, unknown>>[] = [
        {
          field: "name",
          title: "属性 / 方法 / 事件",
          width: 270,
          minWidth: 210,
          fixed: "left",
          resizable: true,
          showOverflow: false,
          slots: {
            default: ({ row }) => {
              const r = row as unknown as ApiTableRow;
              const entry = r.entry;
              const nameParts = entry.name
                .split(/\s*\/\s*/)
                .map((s) => s.trim())
                .filter(Boolean);
              const tokens =
                nameParts.length > 1
                  ? nameParts.map((label, idx) => ({
                      label,
                      copyText: entry.aliases[idx] ?? label.replace(/\([^)]*\)/g, "").trim(),
                      key: `${entry.id}:${idx}`,
                    }))
                  : [
                      {
                        label: entry.name,
                        copyText: entry.aliases[0] ?? entry.name,
                        key: entry.id,
                      },
                    ];

              return h("div", { class: "api-name-cell" }, [
                ...tokens.map((tok) =>
                  h(
                    "button",
                    {
                      key: tok.key,
                      type: "button",
                      class: "api-name-code",
                      title: `点击复制 ${tok.copyText}`,
                      onClick: (e: MouseEvent) => {
                        e.stopPropagation();
                        copyApiName(tok.key, tok.copyText);
                      },
                    },
                    copiedId.value === tok.key ? `${tok.label} ✓` : tok.label,
                  ),
                ),
                r.hasChildren
                  ? h(
                      "span",
                      {
                        class: "api-sub-count",
                        onClick: (e: MouseEvent) => {
                          e.stopPropagation();
                          tableRef.value?.tableApi.toggleTreeNode(r.rowKey);
                        },
                      },
                      `${entry.children!.length} 项配置`,
                    )
                  : null,
                entry.framework !== "both"
                  ? h(
                      "span",
                      {
                        class: `api-fw-tag ${entry.framework === "vue" ? "is-vue" : "is-native"}`,
                      },
                      entry.framework === "vue" ? "Vue" : "原生",
                    )
                  : null,
              ]);
            },
          },
        },
        {
          field: "type",
          title: "类型",
          width: 240,
          minWidth: 160,
          resizable: true,
          showOverflow: false,
          slots: {
            default: ({ row }) => {
              const r = row as unknown as ApiTableRow;
              return h("code", { class: "api-type-code" }, r.entry.type);
            },
          },
        },
        {
          field: "defaultValue",
          title: "默认值",
          width: 112,
          minWidth: 90,
          align: "center",
          resizable: true,
          showOverflow: false,
          slots: {
            default: ({ row }) => {
              const r = row as unknown as ApiTableRow;
              return h("span", { class: "api-default-pill" }, r.entry.defaultValue);
            },
          },
        },
        {
          field: "description",
          title: "说明",
          minWidth: 280,
          flex: 1,
          resizable: true,
          showOverflow: false,
          slots: {
            default: ({ row }) => {
              const r = row as unknown as ApiTableRow;
              return h("div", { class: "api-desc-cell" }, [
                h("span", { innerHTML: renderInline(r.entry.rawDescription) }),
                props.mode === "full" && !r.isChild
                  ? h("span", { class: "api-cat-hint" }, ` · ${r.entry.categoryLabel}`)
                  : null,
              ]);
            },
          },
        },
      ];

      if (props.mode === "full") {
        cols.push({
          field: "action",
          title: "交互示例",
          width: 96,
          minWidth: 84,
          align: "center",
          fixed: "right",
          showOverflow: false,
          slots: {
            default: ({ row }) => {
              const r = row as unknown as ApiTableRow;
              return r.demoPageId
                ? h(
                    "button",
                    {
                      type: "button",
                      class: "api-demo-link",
                      onClick: (e: MouseEvent) => {
                        e.stopPropagation();
                        emit("open-page", r.demoPageId);
                      },
                    },
                    "示例 →",
                  )
                : h("span", { class: "api-action-empty" }, "—");
            },
          },
        });
      }

      return cols;
    });

    const getApiRowClassName = (row: Record<string, unknown>): string => {
      const r = row as unknown as ApiTableRow;
      const cls: string[] = [r.isChild ? "api-child-row" : "api-parent-row"];
      const hl = activeHighlightKey.value;
      if (hl && r.entry.aliases.some((a) => a.toLowerCase() === hl)) {
        cls.push("is-api-highlighted");
      }
      return cls.join(" ");
    };

    const renderApiTable = (): VNode =>
      h("div", { class: "api-utable-wrap" }, [
        h(
          UTable,
          {
            ref: tableRef,
            rowKey: "rowKey",
            rowHeight: "auto",
            height: props.mode === "full" ? 620 : "auto",
            theme: props.theme,
            border: "inner",
            tree: { childrenField: "children", treeColId: "name", indentSize: 18 },
            columns: tableColumns.value,
            data: tableRows.value as unknown as Record<string, unknown>[],
            rowClassName: getApiRowClassName,
            onTreeExpandChange: (payload: { expandedKeys: unknown[] }) => {
              expandedCount.value = payload.expandedKeys.length;
            },
          },
          {
            empty: () =>
              h(
                "div",
                { class: "api-empty-state" },
                "未匹配到符合条件的 API，请更换关键字或清空筛选",
              ),
          },
        ),
      ]);

    return () => {
      if (props.mode === "scoped") {
        return h("section", { class: "scoped-api-card", id: "section-scoped-api" }, [
          h("div", { class: "scoped-api-head" }, [
            h("div", { class: "scoped-api-title" }, [
              h("h3", "本节常用 API 速查"),
              h("span", { class: "api-count-badge" }, `${filteredEntries.value.length} 项`),
            ]),
            h("div", { class: "scoped-api-tools" }, [
              props.entries.length > 5
                ? h("input", {
                    type: "search",
                    class: "api-mini-search",
                    placeholder: "过滤本节 API...",
                    value: query.value,
                    onInput: (e: Event) => {
                      query.value = (e.currentTarget as HTMLInputElement).value;
                    },
                  })
                : null,
              h(
                "button",
                {
                  type: "button",
                  class: "doc-ghost-btn",
                  onClick: () =>
                    emit(
                      "inspect-api",
                      props.entries[0]?.aliases[0] ?? props.entries[0]?.name ?? "",
                    ),
                },
                "查看全量 API 手册 →",
              ),
            ]),
          ]),
          renderApiTable(),
        ]);
      }

      // 全量 API 交互中心（使用 UTable 自身渲染）
      return h("section", { class: "full-api-explorer" }, [
        h("div", { class: "api-sticky-controls" }, [
          h("div", { class: "api-toolbar" }, [
            h("div", { class: "api-search-box" }, [
              h("input", {
                id: "api-explorer-search",
                type: "search",
                class: "api-search-input",
                placeholder: `在 ${ALL_API_ENTRIES.length} 条 API 与子配置中快速检索（如 selection / validate / showErrorTooltip）...`,
                value: query.value,
                onInput: (e: Event) => {
                  viewRawMarkdown.value = false;
                  query.value = (e.currentTarget as HTMLInputElement).value;
                },
              }),
              query.value
                ? h(
                    "button",
                    {
                      type: "button",
                      class: "api-clear-btn",
                      onClick: () => {
                        query.value = "";
                      },
                    },
                    "清空",
                  )
                : null,
            ]),
            h("div", { class: "api-toolbar-right" }, [
              h(
                "div",
                { class: "api-fw-group" },
                (
                  [
                    {
                      id: "current",
                      label: props.framework === "vue" ? "Vue 3 适用" : "原生 TS 适用",
                    },
                    {
                      id: "only",
                      label: props.framework === "vue" ? "仅 Vue 专属" : "仅原生专属",
                    },
                    { id: "all", label: "两端全部" },
                  ] as const
                ).map((item) =>
                  h(
                    "button",
                    {
                      key: item.id,
                      type: "button",
                      class: `api-fw-pill${scopeMode.value === item.id ? " is-active" : ""}`,
                      onClick: () => {
                        scopeMode.value = item.id;
                      },
                    },
                    item.label,
                  ),
                ),
              ),
              !viewRawMarkdown.value && expandableEntries.value.length > 0
                ? h(
                    "button",
                    {
                      id: "btn-toggle-all-subconfigs",
                      type: "button",
                      class: `doc-ghost-btn${allSubConfigsExpanded.value ? " is-active" : ""}`,
                      onClick: toggleAllSubConfigs,
                    },
                    allSubConfigsExpanded.value ? "收起全部子配置" : "展开全部子配置",
                  )
                : null,
              h(
                "button",
                {
                  type: "button",
                  class: `doc-ghost-btn${viewRawMarkdown.value ? " is-active" : ""}`,
                  onClick: () => {
                    viewRawMarkdown.value = !viewRawMarkdown.value;
                  },
                },
                viewRawMarkdown.value ? "切回交互式检索视图" : "查看完整 Markdown 原文",
              ),
            ]),
          ]),

          !viewRawMarkdown.value
            ? h(
                "div",
                { class: "api-kind-tabs" },
                visibleKindTabs.value.map((tab) =>
                  h(
                    "button",
                    {
                      key: tab.id,
                      type: "button",
                      class: `api-kind-tab${activeKind.value === tab.id ? " is-active" : ""}`,
                      onClick: () => {
                        activeKind.value = tab.id;
                      },
                    },
                    [
                      h("span", tab.label),
                      h("span", { class: "api-tab-count" }, String(tabCounts.value[tab.id] ?? 0)),
                    ],
                  ),
                ),
              )
            : null,
        ]),

        viewRawMarkdown.value
          ? h("article", {
              class: "doc-article api-raw-md",
              innerHTML: rawMarkdownHtml.value,
            })
          : h("div", { class: "api-explorer-body" }, [renderApiTable()]),
      ]);
    };
  },
});

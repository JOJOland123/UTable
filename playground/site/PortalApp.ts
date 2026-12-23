import {
  computed,
  defineComponent,
  h,
  nextTick,
  onBeforeUnmount,
  onMounted,
  ref,
  watch,
  type PropType,
  type VNode,
} from "vue";
import { UTABLE_VERSION, type GridTheme } from "../../src";
import { ApiExplorer } from "./ApiExplorer";
import { findApiEntries, searchApiEntries } from "./apiCatalog";
import { DemoRunner } from "./DemoRunner";
import {
  DOC_GROUPS,
  DOC_PAGES,
  MARKDOWN_DOCS,
  PAGE_BY_ID,
  findPageForLegacyDemo,
  findPageForLegacyDoc,
  type DocPageMeta,
} from "./docCatalog";
import { renderMarkdown } from "./markdownRenderer";

interface SearchPaletteItem {
  key: string;
  title: string;
  subtitle: string;
  badge: string;
  pageId: string;
  apiName?: string;
}

const STORAGE_FW_KEY = "utable-portal-framework";

function renderMarkedText(text: string, rawQuery: string): Array<string | VNode> {
  const kw = rawQuery.trim();
  if (!kw) return [text];
  const lower = text.toLowerCase();
  const kwLower = kw.toLowerCase();
  const parts: Array<string | VNode> = [];
  let cursor = 0;
  while (cursor < text.length) {
    const idx = lower.indexOf(kwLower, cursor);
    if (idx < 0) {
      parts.push(text.slice(cursor));
      break;
    }
    if (idx > cursor) parts.push(text.slice(cursor, idx));
    parts.push(h("mark", { class: "search-mark" }, text.slice(idx, idx + kw.length)));
    cursor = idx + kw.length;
  }
  return parts;
}

export const PortalApp = defineComponent({
  name: "PortalApp",
  props: {
    initialPageId: {
      type: String,
      default: "getting-started",
    },
    initialFramework: {
      type: String as PropType<"vue" | "native">,
      default: "vue",
    },
    initialApiName: {
      type: String,
      default: "",
    },
    initialHash: {
      type: String,
      default: "",
    },
  },
  setup(props) {
    const activePageId = ref<string>(
      PAGE_BY_ID.has(props.initialPageId) ? props.initialPageId : "getting-started",
    );
    const framework = ref<"vue" | "native">(props.initialFramework);
    const theme = ref<GridTheme>(
      document.documentElement.dataset.theme === "dark" ? "dark" : "light",
    );
    const highlightedApi = ref<string>(props.initialApiName);
    const scopedHighlightApi = ref<string>("");
    const navFilter = ref<string>("");
    const openGroups = ref<Set<string>>(new Set(DOC_GROUPS.map((g) => g.id)));
    const guideExpanded = ref<boolean>(true);
    const searchOpen = ref<boolean>(false);
    const searchQuery = ref<string>("");
    const searchSelectedIndex = ref<number>(0);
    const activeTocId = ref<string>("");

    const mainScrollRef = ref<HTMLElement | null>(null);
    const searchInputRef = ref<HTMLInputElement | null>(null);

    const activePage = computed<DocPageMeta>(
      () => PAGE_BY_ID.get(activePageId.value) ?? DOC_PAGES[0]!,
    );

    const activeGroup = computed(
      () => DOC_GROUPS.find((g) => g.id === activePage.value.groupId) ?? DOC_GROUPS[0]!,
    );

    const scopedApis = computed(() => findApiEntries(activePage.value.apiNames, framework.value));

    const visibleApiPills = computed(() => {
      if (scopedApis.value.length === 0) return activePage.value.apiNames.slice(0, 8);
      const allowedTokens = new Set<string>();
      for (const entry of scopedApis.value) {
        allowedTokens.add(entry.name.toLowerCase());
        if (entry.parentType) allowedTokens.add(entry.parentType.toLowerCase());
        for (const alias of entry.aliases) {
          allowedTokens.add(alias.toLowerCase());
        }
      }
      const matched = activePage.value.apiNames.filter((name) =>
        allowedTokens.has(name.replace(/^#/, "").trim().toLowerCase()),
      );
      return (matched.length > 0 ? matched : activePage.value.apiNames).slice(0, 8);
    });

    const renderedGuide = computed(() => {
      const docId = activePage.value.markdownDocId;
      if (!docId) return null;
      const entry = MARKDOWN_DOCS[docId];
      if (!entry) return null;
      return {
        label: activePage.value.markdownTitle ?? entry.label,
        file: entry.file,
        ...renderMarkdown(entry.content, {
          omitH1: activePage.value.kind === "guide",
          framework: framework.value,
        }),
      };
    });

    const pageToc = computed<Array<{ id: string; label: string; sub?: boolean }>>(() => {
      const list: Array<{ id: string; label: string; sub?: boolean }> = [];
      const page = activePage.value;
      if (page.kind === "feature") {
        list.push({ id: "section-live-demo", label: "交互示例" });
        if (scopedApis.value.length > 0) {
          list.push({ id: "section-scoped-api", label: "本节 API 速查" });
        }
        if (renderedGuide.value) {
          list.push({ id: "section-guide-md", label: renderedGuide.value.label });
          for (const h2 of renderedGuide.value.toc) {
            if (h2.level === 2) {
              list.push({ id: h2.slug, label: h2.text, sub: true });
            }
          }
        }
      } else if (page.kind === "guide" && renderedGuide.value) {
        for (const item of renderedGuide.value.toc) {
          list.push({ id: item.slug, label: item.text, sub: item.level === 3 });
        }
        if (scopedApis.value.length > 0) {
          list.push({ id: "section-scoped-api", label: "常用相关 API" });
        }
      }
      return list;
    });

    const pageIndex = computed(() => DOC_PAGES.findIndex((p) => p.id === activePage.value.id));
    const prevPage = computed(() =>
      pageIndex.value > 0 ? DOC_PAGES[pageIndex.value - 1]! : null,
    );
    const nextPage = computed(() =>
      pageIndex.value >= 0 && pageIndex.value < DOC_PAGES.length - 1
        ? DOC_PAGES[pageIndex.value + 1]!
        : null,
    );

    const searchResults = computed<SearchPaletteItem[]>(() => {
      const kw = searchQuery.value.trim().toLowerCase();
      const pageItems: SearchPaletteItem[] = [];
      for (const p of DOC_PAGES) {
        const hit =
          !kw ||
          p.title.toLowerCase().includes(kw) ||
          p.subtitle.toLowerCase().includes(kw) ||
          p.summary.toLowerCase().includes(kw) ||
          Boolean(p.keywords?.some((k) => k.toLowerCase().includes(kw)));
        if (hit) {
          const groupLabel = DOC_GROUPS.find((g) => g.id === p.groupId)?.label ?? "";
          pageItems.push({
            key: `page:${p.id}`,
            title: p.title,
            subtitle: `${groupLabel} · ${p.summary}`,
            badge: p.kind === "feature" ? "示例页" : p.kind === "api" ? "API 中心" : "指南",
            pageId: p.id,
          });
        }
      }

      if (!kw) return pageItems.slice(0, 10);

      const apiHits = searchApiEntries(
        kw,
        "all",
        framework.value === "vue" ? "vue-compat" : "native-compat",
      )
        .slice(0, 14)
        .map<SearchPaletteItem>((entry) => ({
          key: `api:${entry.id}`,
          title: entry.name,
          subtitle: `${entry.categoryLabel} · ${entry.description}`,
          badge: "API",
          pageId: "api-reference",
          apiName: entry.aliases[0] ?? entry.name,
        }));

      return [...pageItems.slice(0, 8), ...apiHits];
    });

    const syncUrl = (pageId: string, apiName?: string) => {
      const url = new URL(window.location.href);
      url.searchParams.set("page", pageId);
      url.searchParams.delete("demo");
      url.searchParams.delete("doc");
      if (apiName) {
        url.searchParams.set("api", apiName);
      } else {
        url.searchParams.delete("api");
      }
      window.history.replaceState(null, "", url.toString());
    };

    const navigateToPage = (pageId: string, opts?: { apiName?: string; hash?: string }) => {
      const target = PAGE_BY_ID.get(pageId) ?? DOC_PAGES[0]!;
      activePageId.value = target.id;
      highlightedApi.value = opts?.apiName ?? "";
      scopedHighlightApi.value = "";

      const nextGroups = new Set(openGroups.value);
      nextGroups.add(target.groupId);
      openGroups.value = nextGroups;

      syncUrl(target.id, opts?.apiName);

      void nextTick(() => {
        document
          .querySelector<HTMLElement>(`.portal-sidebar .nav-item-btn[data-page-id="${target.id}"]`)
          ?.scrollIntoView({ block: "nearest" });
        if (opts?.hash) {
          document.getElementById(decodeURIComponent(opts.hash))?.scrollIntoView({
            behavior: "smooth",
            block: "start",
          });
          return;
        }
        if (mainScrollRef.value) {
          mainScrollRef.value.scrollTop = 0;
        }
        activeTocId.value = pageToc.value[0]?.id ?? "";
      });
    };

    const focusScopedOrGlobalApi = (apiName: string) => {
      const clean = apiName.replace(/^#/, "").trim().toLowerCase();
      const inCurrentPage = scopedApis.value.some(
        (entry) =>
          entry.aliases.some((a) => a.toLowerCase() === clean) ||
          entry.name.toLowerCase() === clean ||
          entry.parentType?.toLowerCase() === clean,
      );
      if (inCurrentPage) {
        scopedHighlightApi.value = "";
        void nextTick(() => {
          scopedHighlightApi.value = apiName;
        });
        return;
      }
      navigateToPage("api-reference", { apiName });
    };

    const setFramework = (fw: "vue" | "native") => {
      framework.value = fw;
      try {
        window.localStorage.setItem(STORAGE_FW_KEY, fw);
      } catch {
        // 忽略隐私模式存储限制
      }
    };

    const toggleTheme = () => {
      theme.value = theme.value === "light" ? "dark" : "light";
      document.documentElement.dataset.theme = theme.value;
    };

    const toggleGroup = (groupId: string) => {
      const next = new Set(openGroups.value);
      if (next.has(groupId)) {
        next.delete(groupId);
      } else {
        next.add(groupId);
      }
      openGroups.value = next;
    };

    const openSearchModal = () => {
      searchOpen.value = true;
      searchSelectedIndex.value = 0;
      void nextTick(() => searchInputRef.value?.focus());
    };

    const confirmSearchItem = (item: SearchPaletteItem) => {
      searchOpen.value = false;
      searchQuery.value = "";
      navigateToPage(item.pageId, { apiName: item.apiName });
    };

    const onMainScroll = () => {
      const container = mainScrollRef.value;
      if (!container || pageToc.value.length === 0) return;
      const topThreshold = container.getBoundingClientRect().top + 110;
      let current = pageToc.value[0]!.id;
      for (const item of pageToc.value) {
        const el = document.getElementById(item.id);
        if (el && el.getBoundingClientRect().top <= topThreshold) {
          current = item.id;
        }
      }
      activeTocId.value = current;
    };

    const onMarkdownAreaClick = (e: MouseEvent) => {
      const target = e.target as HTMLElement | null;
      if (!target) return;

      const copyBtn = target.closest<HTMLButtonElement>(".doc-copy-btn");
      if (copyBtn) {
        const code = copyBtn.parentElement?.querySelector("pre code")?.textContent ?? "";
        if (code && navigator.clipboard) {
          void navigator.clipboard.writeText(code).then(() => {
            copyBtn.textContent = "已复制";
            window.setTimeout(() => {
              copyBtn.textContent = "复制";
            }, 1200);
          });
        }
        return;
      }

      const docLink = target.closest<HTMLAnchorElement>("a[data-doc-file]");
      if (docLink) {
        e.preventDefault();
        const pageId = findPageForLegacyDoc(docLink.dataset.docFile ?? "");
        if (pageId) {
          navigateToPage(pageId, { hash: docLink.dataset.docHash });
        }
        return;
      }

      const hashLink = target.closest<HTMLAnchorElement>("a[data-hash-link]");
      if (hashLink) {
        e.preventDefault();
        const id = decodeURIComponent(hashLink.dataset.hashLink ?? "");
        document.getElementById(id)?.scrollIntoView({ behavior: "smooth", block: "start" });
      }
    };

    const onGlobalKeyDown = (e: KeyboardEvent) => {
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === "k") {
        e.preventDefault();
        if (searchOpen.value) {
          searchOpen.value = false;
        } else {
          openSearchModal();
        }
        return;
      }
      if (!searchOpen.value) return;

      if (e.key === "Escape") {
        e.preventDefault();
        searchOpen.value = false;
      } else if (e.key === "ArrowDown") {
        e.preventDefault();
        const max = Math.max(0, searchResults.value.length - 1);
        searchSelectedIndex.value = Math.min(max, searchSelectedIndex.value + 1);
        void nextTick(() => {
          document
            .querySelector<HTMLElement>(".search-results .search-item.is-selected")
            ?.scrollIntoView({ block: "nearest" });
        });
      } else if (e.key === "ArrowUp") {
        e.preventDefault();
        searchSelectedIndex.value = Math.max(0, searchSelectedIndex.value - 1);
        void nextTick(() => {
          document
            .querySelector<HTMLElement>(".search-results .search-item.is-selected")
            ?.scrollIntoView({ block: "nearest" });
        });
      } else if (e.key === "Enter") {
        const picked = searchResults.value[searchSelectedIndex.value];
        if (picked) {
          e.preventDefault();
          confirmSearchItem(picked);
        }
      }
    };

    watch(searchQuery, () => {
      searchSelectedIndex.value = 0;
    });

    onMounted(() => {
      window.addEventListener("keydown", onGlobalKeyDown);
      if (props.initialHash) {
        void nextTick(() => {
          document.getElementById(decodeURIComponent(props.initialHash))?.scrollIntoView({
            block: "start",
          });
        });
      } else {
        activeTocId.value = pageToc.value[0]?.id ?? "";
      }
    });

    onBeforeUnmount(() => {
      window.removeEventListener("keydown", onGlobalKeyDown);
    });

    return () =>
      h("div", { class: "portal-shell" }, [
        // 顶部统一导航栏
        h("header", { class: "portal-topbar" }, [
          h("div", { class: "portal-topbar-left" }, [
            h(
              "button",
              {
                type: "button",
                class: "portal-brand",
                onClick: () => navigateToPage("getting-started"),
              },
              [
                h("span", { class: "portal-logo" }, "U"),
                h("span", { class: "portal-brand-name" }, "UTable"),
                h("span", { class: "portal-ver-pill" }, `v${UTABLE_VERSION}`),
              ],
            ),
            h("nav", { class: "portal-top-nav" }, [
              h(
                "button",
                {
                  type: "button",
                  class: `portal-top-tab${activePage.value.kind === "guide" ? " is-active" : ""}`,
                  onClick: () => navigateToPage("getting-started"),
                },
                "快速上手",
              ),
              h(
                "button",
                {
                  type: "button",
                  class: `portal-top-tab${activePage.value.kind === "feature" ? " is-active" : ""}`,
                  onClick: () =>
                    navigateToPage(
                      activePage.value.kind === "feature"
                        ? activePage.value.id
                        : "inline-validation",
                    ),
                },
                "功能文档与示例",
              ),
              h(
                "button",
                {
                  type: "button",
                  class: `portal-top-tab${activePage.value.kind === "api" ? " is-active" : ""}`,
                  onClick: () => navigateToPage("api-reference"),
                },
                "API 速查手册",
              ),
            ]),
          ]),

          h("div", { class: "portal-topbar-right" }, [
            h(
              "button",
              {
                id: "btn-portal-search",
                type: "button",
                class: "portal-search-trigger",
                onClick: openSearchModal,
              },
              [
                h("span", "搜索功能、文档或 API..."),
                h("kbd", { class: "portal-kbd" }, "Ctrl K"),
              ],
            ),
            h("div", { class: "fw-segmented", title: "全局切换示例代码与交互端" }, [
              h(
                "button",
                {
                  type: "button",
                  class: `fw-seg-btn${framework.value === "vue" ? " is-active" : ""}`,
                  onClick: () => setFramework("vue"),
                },
                "Vue 3",
              ),
              h(
                "button",
                {
                  type: "button",
                  class: `fw-seg-btn${framework.value === "native" ? " is-active" : ""}`,
                  onClick: () => setFramework("native"),
                },
                "原生 TS",
              ),
            ]),
            h(
              "button",
              {
                id: "btn-portal-theme",
                type: "button",
                class: "doc-ghost-btn",
                onClick: toggleTheme,
              },
              theme.value === "dark" ? "浅色模式" : "暗黑模式",
            ),
          ]),
        ]),

        // 三栏工作区
        h("div", { class: "portal-workspace" }, [
          // 左侧语义化分组导航树
          h("aside", { class: "portal-sidebar", "aria-label": "文档与功能导航" }, [
            h("div", { class: "nav-filter-wrap" }, [
              h("input", {
                id: "sidebar-nav-filter",
                type: "search",
                class: "nav-filter-input",
                placeholder: "筛选菜单（如 树形 / 吸顶 / 校验）...",
                value: navFilter.value,
                onInput: (e: Event) => {
                  navFilter.value = (e.currentTarget as HTMLInputElement).value;
                },
              }),
            ]),
            ...DOC_GROUPS.map((group) => {
              const kw = navFilter.value.trim().toLowerCase();
              const items = DOC_PAGES.filter((p) => {
                if (p.groupId !== group.id) return false;
                if (!kw) return true;
                return (
                  p.title.toLowerCase().includes(kw) ||
                  p.subtitle.toLowerCase().includes(kw) ||
                  Boolean(p.keywords?.some((k) => k.toLowerCase().includes(kw)))
                );
              });
              if (kw && items.length === 0) return null;
              const isOpen = kw ? true : openGroups.value.has(group.id);
              return h("div", { key: group.id, class: "nav-group" }, [
                h(
                  "button",
                  {
                    type: "button",
                    class: "nav-group-btn",
                    onClick: () => toggleGroup(group.id),
                  },
                  [h("span", group.label), h("span", isOpen ? "▾" : "▸")],
                ),
                isOpen
                  ? h(
                      "div",
                      { class: "nav-group-list" },
                      items.map((item) =>
                        h(
                          "button",
                          {
                            key: item.id,
                            type: "button",
                            "data-page-id": item.id,
                            class: `nav-item-btn${item.id === activePage.value.id ? " is-active" : ""}`,
                            onClick: () => navigateToPage(item.id),
                          },
                          [
                            h("span", { class: "nav-item-title" }, item.title),
                            item.badge
                              ? h("span", { class: "nav-item-badge" }, item.badge)
                              : null,
                          ],
                        ),
                      ),
                    )
                  : null,
              ]);
            }),
          ]),

          // 中央文档与 Demo 合一区域
          h(
            "main",
            {
              ref: mainScrollRef,
              class: "portal-main",
              onScroll: onMainScroll,
            },
            [
              h("div", { class: "portal-container" }, [
                h("header", { class: "page-header" }, [
                  h("div", { class: "page-breadcrumb" }, [
                    h("span", "UTable 文档中心"),
                    h("span", "/"),
                    h("span", activeGroup.value.label),
                    h("span", "/"),
                    h("strong", activePage.value.title),
                  ]),
                  h("div", { class: "page-title-row" }, [
                    h("h1", activePage.value.title),
                    h("span", { class: "page-subtitle-pill" }, activePage.value.subtitle),
                  ]),
                  h("p", { class: "page-summary" }, activePage.value.summary),
                  visibleApiPills.value.length > 0
                    ? h("div", { class: "page-api-pills" }, [
                        h("span", { class: "page-api-pill-label" }, "核心 API："),
                        ...visibleApiPills.value.map((name) =>
                          h(
                            "button",
                            {
                              key: name,
                              type: "button",
                              class: "page-api-pill",
                              onClick: () => focusScopedOrGlobalApi(name),
                            },
                            name,
                          ),
                        ),
                      ])
                    : null,
                ]),

                // 场景页：文档 + 内嵌可交互 Demo + 本节 API + 可选深度指南
                activePage.value.kind === "feature"
                  ? [
                      h(DemoRunner, {
                        key: activePage.value.id,
                        vueDemoId: activePage.value.vueDemoId ?? "",
                        nativeDemoId: activePage.value.nativeDemoId ?? "",
                        framework: framework.value,
                        theme: theme.value,
                        stageHeight: activePage.value.stageHeight ?? 460,
                        "onUpdate:framework": setFramework,
                      }),
                      scopedApis.value.length > 0
                        ? h(ApiExplorer, {
                            mode: "scoped",
                            theme: theme.value,
                            framework: framework.value,
                            entries: scopedApis.value,
                            scopedHighlightApi: scopedHighlightApi.value,
                            onInspectApi: (apiName: string) =>
                              navigateToPage("api-reference", { apiName }),
                          })
                        : null,
                      renderedGuide.value
                        ? h(
                            "section",
                            {
                              class: "guide-detail-card",
                              id: "section-guide-md",
                              onClick: onMarkdownAreaClick,
                            },
                            [
                              h("div", { class: "guide-detail-head" }, [
                                h(
                                  "h3",
                                  `${renderedGuide.value.label}（docs/${renderedGuide.value.file}）`,
                                ),
                                h(
                                  "button",
                                  {
                                    type: "button",
                                    class: "doc-ghost-btn",
                                    onClick: () => {
                                      guideExpanded.value = !guideExpanded.value;
                                    },
                                  },
                                  guideExpanded.value ? "收起专题详解" : "展开专题详解",
                                ),
                              ]),
                              guideExpanded.value
                                ? h("article", {
                                    class: "doc-article guide-detail-body",
                                    innerHTML: renderedGuide.value.html,
                                  })
                                : null,
                            ],
                          )
                        : null,
                    ]
                  : null,

                // 纯指南文档页
                activePage.value.kind === "guide" && renderedGuide.value
                  ? [
                      h(
                        "section",
                        { class: "guide-detail-card", onClick: onMarkdownAreaClick },
                        [
                          h("article", {
                            class: "doc-article guide-detail-body",
                            innerHTML: renderedGuide.value.html,
                          }),
                        ],
                      ),
                      scopedApis.value.length > 0
                        ? h(ApiExplorer, {
                            mode: "scoped",
                            theme: theme.value,
                            framework: framework.value,
                            entries: scopedApis.value,
                            scopedHighlightApi: scopedHighlightApi.value,
                            onInspectApi: (apiName: string) =>
                              navigateToPage("api-reference", { apiName }),
                          })
                        : null,
                    ]
                  : null,

                // 全量 API 交互中心
                activePage.value.kind === "api"
                  ? h(ApiExplorer, {
                      mode: "full",
                      theme: theme.value,
                      framework: framework.value,
                      highlightApi: highlightedApi.value,
                      onOpenPage: (targetPageId: string) => navigateToPage(targetPageId),
                    })
                  : null,

                // 底部上一页 / 下一页
                h("footer", { class: "page-pager" }, [
                  prevPage.value
                    ? h(
                        "button",
                        {
                          type: "button",
                          class: "pager-card",
                          onClick: () => navigateToPage(prevPage.value!.id),
                        },
                        [
                          h("span", { class: "pager-dir" }, "← 上一节"),
                          h("span", { class: "pager-title" }, prevPage.value.title),
                        ],
                      )
                    : h("div"),
                  nextPage.value
                    ? h(
                        "button",
                        {
                          type: "button",
                          class: "pager-card is-next",
                          onClick: () => navigateToPage(nextPage.value!.id),
                        },
                        [
                          h("span", { class: "pager-dir" }, "下一节 →"),
                          h("span", { class: "pager-title" }, nextPage.value.title),
                        ],
                      )
                    : h("div"),
                ]),
              ]),
            ],
          ),

          // 右侧本页大纲
          h("aside", { class: "portal-toc", "aria-label": "本页大纲" }, [
            h("div", { class: "toc-heading" }, "本页大纲"),
            ...pageToc.value.map((item) =>
              h(
                "button",
                {
                  key: item.id,
                  type: "button",
                  class: [
                    "toc-link",
                    item.sub ? "is-sub" : "",
                    activeTocId.value === item.id ? "is-active" : "",
                  ],
                  onClick: () => {
                    activeTocId.value = item.id;
                    document.getElementById(item.id)?.scrollIntoView({
                      behavior: "smooth",
                      block: "start",
                    });
                  },
                },
                item.label,
              ),
            ),
          ]),
        ]),

        // Ctrl+K 全局搜索弹框
        searchOpen.value
          ? h(
              "div",
              {
                class: "search-backdrop",
                onClick: (e: MouseEvent) => {
                  if (e.target === e.currentTarget) searchOpen.value = false;
                },
              },
              [
                h("div", { class: "search-modal" }, [
                  h("div", { class: "search-input-wrap" }, [
                    h("input", {
                      ref: searchInputRef,
                      id: "global-search-input",
                      type: "search",
                      class: "search-modal-input",
                      placeholder: "输入功能名、Prop、方法或事件名（支持 ↑/↓/Enter 跳转）...",
                      value: searchQuery.value,
                      onInput: (e: Event) => {
                        searchQuery.value = (e.currentTarget as HTMLInputElement).value;
                      },
                    }),
                    h(
                      "button",
                      {
                        type: "button",
                        class: "doc-ghost-btn",
                        onClick: () => {
                          searchOpen.value = false;
                        },
                      },
                      "Esc",
                    ),
                  ]),
                  h(
                    "div",
                    { class: "search-results" },
                    searchResults.value.length === 0
                      ? [h("div", { class: "api-empty-state" }, "没有匹配的页面或 API")]
                      : searchResults.value.map((item, idx) =>
                          h(
                            "button",
                            {
                              key: item.key,
                              type: "button",
                              class: `search-item${idx === searchSelectedIndex.value ? " is-selected" : ""}`,
                              onClick: () => confirmSearchItem(item),
                            },
                            [
                              h("div", { class: "search-item-main" }, [
                                h(
                                  "span",
                                  { class: "search-item-title" },
                                  renderMarkedText(item.title, searchQuery.value),
                                ),
                                h(
                                  "span",
                                  { class: "search-item-sub" },
                                  renderMarkedText(item.subtitle, searchQuery.value),
                                ),
                              ]),
                              h("span", { class: "search-item-kind" }, item.badge),
                            ],
                          ),
                        ),
                  ),
                ]),
              ],
            )
          : null,
      ]);
  },
});

export function parseInitialPortalParams(defaults: {
  defaultPageId: string;
  defaultFramework: "vue" | "native";
}): {
  initialPageId: string;
  initialFramework: "vue" | "native";
  initialApiName: string;
  initialHash: string;
} {
  const params = new URLSearchParams(window.location.search);
  const pageParam = params.get("page");
  const demoParam = params.get("demo");
  const docParam = params.get("doc");
  const apiParam = params.get("api") ?? "";
  const hashParam = window.location.hash ? window.location.hash.slice(1) : "";

  let storedFramework: "vue" | "native" | null = null;
  try {
    const saved = window.localStorage.getItem(STORAGE_FW_KEY);
    if (saved === "vue" || saved === "native") storedFramework = saved;
  } catch {
    storedFramework = null;
  }

  let initialFramework: "vue" | "native" = storedFramework ?? defaults.defaultFramework;
  let initialPageId = defaults.defaultPageId;

  if (pageParam && PAGE_BY_ID.has(pageParam)) {
    initialPageId = pageParam;
  } else if (demoParam) {
    const legacy = findPageForLegacyDemo(demoParam);
    if (legacy) {
      initialPageId = legacy.pageId;
      initialFramework = legacy.preferFramework;
    }
  } else if (docParam) {
    const mappedDocPage = findPageForLegacyDoc(docParam);
    if (mappedDocPage) {
      initialPageId = mappedDocPage;
    }
  } else if (apiParam) {
    initialPageId = "api-reference";
  }

  // vue-demo.html 无特定原生参数时优先保留 Vue 视角
  if (defaults.defaultFramework === "vue" && !demoParam) {
    initialFramework = storedFramework ?? "vue";
  }

  return {
    initialPageId,
    initialFramework,
    initialApiName: apiParam,
    initialHash: hashParam,
  };
}

import "../src/dom/styles/index.css";
import { computed, createApp, defineComponent, h, nextTick, onMounted, ref } from "vue";
import type { GridTheme } from "../src";
import {
  VUE_SHOWCASE_CATEGORIES,
  VUE_SHOWCASE_DEMOS,
  type VueDemoMetrics,
  type VueShowcaseDemoMeta,
} from "./vueShowcaseDemos";

function getInitialDemoId(): string {
  const param = new URLSearchParams(window.location.search).get("demo");
  if (param && VUE_SHOWCASE_DEMOS.some((d) => d.id === param)) {
    return param;
  }
  return VUE_SHOWCASE_DEMOS[0]!.id;
}

const VueGalleryApp = defineComponent({
  name: "VueGalleryApp",
  setup() {
    const theme = ref<GridTheme>("light");
    const activeId = ref<string>(getInitialDemoId());
    const searchQuery = ref("");
    const codeOpen = ref(false);
    const copyLabel = ref("复制代码");
    const logText = ref("就绪：选择左侧任意 Vue 3 useTable 场景，点击「点击激活编辑」可对比零常驻输入框交互。");
    const metrics = ref<VueDemoMetrics>({ rows: 0, cols: 0, initMs: 0 });
    const domCount = ref(0);

    const activeDemo = computed<VueShowcaseDemoMeta>(
      () =>
        VUE_SHOWCASE_DEMOS.find((d) => d.id === activeId.value) ??
        VUE_SHOWCASE_DEMOS[0]!,
    );

    const filteredCategories = computed(() => {
      const kw = searchQuery.value.trim().toLowerCase();
      return VUE_SHOWCASE_CATEGORIES.map((cat) => ({
        ...cat,
        items: VUE_SHOWCASE_DEMOS.filter((d) => {
          if (d.category !== cat.id) return false;
          if (!kw) return true;
          return (
            d.title.toLowerCase().includes(kw) ||
            d.badge.toLowerCase().includes(kw) ||
            d.description.toLowerCase().includes(kw) ||
            d.id.toLowerCase().includes(kw)
          );
        }),
      })).filter((g) => g.items.length > 0);
    });

    const syncDomCount = () => {
      nextTick(() => {
        domCount.value = document.querySelectorAll(".gal-stage .ut-root *").length;
      });
    };

    const selectDemo = (demoId: string) => {
      activeId.value = demoId;
      const url = new URL(window.location.href);
      url.searchParams.set("demo", demoId);
      window.history.replaceState(null, "", url.toString());
      const target = VUE_SHOWCASE_DEMOS.find((d) => d.id === demoId);
      logText.value = target ? `已切换场景：${target.title}` : "已切换场景";
      syncDomCount();
    };

    const toggleTheme = () => {
      theme.value = theme.value === "light" ? "dark" : "light";
      document.documentElement.dataset.theme = theme.value;
      logText.value = `全局主题已切换为：${theme.value}`;
    };

    const copyCode = async () => {
      try {
        await navigator.clipboard.writeText(activeDemo.value.code);
        copyLabel.value = "已复制 ✓";
        setTimeout(() => {
          copyLabel.value = "复制代码";
        }, 1600);
      } catch {
        logText.value = "剪贴板权限不可用，请手动复制代码区";
      }
    };

    onMounted(syncDomCount);

    return () =>
      h("div", { class: "gal-shell" }, [
        h("header", { class: "gal-topbar" }, [
          h("div", { class: "gal-brand" }, [
            h("h1", "UTable Vue 3 useTable / UseTable 功能画廊"),
            h("span", { class: "gal-ver-pill" }, `${VUE_SHOWCASE_DEMOS.length} 场景`),
            h(
              "span",
              { class: "gal-brand-sub" },
              "按需点击激活编辑 · 50k×500 压测 · 作用域插槽 · Teleport 弹窗混用",
            ),
          ]),
          h("div", { class: "gal-topbar-right" }, [
            h("a", { class: "gal-link-btn", href: "./" }, "← 原生 TS 展示馆"),
            h("a", { class: "gal-link-btn", href: "./docs.html" }, "参数与文档"),
            h(
              "button",
              {
                id: "btn-vue-theme",
                type: "button",
                class: "gal-btn",
                onClick: toggleTheme,
              },
              theme.value === "dark" ? "浅色模式" : "暗黑模式",
            ),
          ]),
        ]),

        h("div", { class: "gal-workspace" }, [
          h("aside", { class: "gal-sidebar" }, [
            h("input", {
              id: "vue-gallery-search",
              class: "gal-search-input",
              type: "search",
              placeholder: "筛选 Vue 场景（如 click、插槽、弹窗、树）",
              value: searchQuery.value,
              onInput: (e: Event) => {
                searchQuery.value = (e.currentTarget as HTMLInputElement).value;
              },
            }),
            h(
              "nav",
              { class: "gal-nav", id: "vue-gallery-nav" },
              filteredCategories.value.map((group) =>
                h("div", { key: group.id }, [
                  h("div", { class: "gal-cat-title" }, group.label),
                  h(
                    "div",
                    { class: "gal-cat-list" },
                    group.items.map((item) =>
                      h(
                        "button",
                        {
                          key: item.id,
                          type: "button",
                          "data-demo-id": item.id,
                          class: `gal-nav-item${item.id === activeDemo.value.id ? " is-active" : ""}`,
                          onClick: () => selectDemo(item.id),
                        },
                        [
                          h("span", { class: "gal-nav-title" }, item.title),
                          h("span", { class: "gal-nav-badge" }, item.badge),
                        ],
                      ),
                    ),
                  ),
                ]),
              ),
            ),
          ]),

          h("main", { class: "gal-main" }, [
            h("section", { class: "gal-intro-card" }, [
              h("div", { class: "gal-intro-head" }, [
                h("div", { class: "gal-intro-title-wrap" }, [
                  h("h2", { id: "vue-demo-title" }, activeDemo.value.title),
                  h("span", { class: "gal-ver-pill" }, activeDemo.value.badge),
                ]),
                h(
                  "button",
                  {
                    id: "btn-vue-toggle-code",
                    type: "button",
                    class: "gal-btn",
                    onClick: () => {
                      codeOpen.value = !codeOpen.value;
                    },
                  },
                  codeOpen.value ? "收起代码" : "查看 Vue SFC 代码",
                ),
              ]),
              h("p", { class: "gal-summary" }, activeDemo.value.description),
              h(
                "div",
                { class: "gal-tips" },
                activeDemo.value.tips.map((tip) => h("span", { class: "gal-tip-pill" }, tip)),
              ),
            ]),

            codeOpen.value
              ? h("section", { class: "gal-code-panel", id: "vue-code-panel" }, [
                  h("div", { class: "gal-code-head" }, [
                    h("span", `${activeDemo.value.id}.vue — Vue 3 Composition API 示例`),
                    h(
                      "button",
                      {
                        type: "button",
                        class: "gal-btn",
                        style: "height:22px;padding:0 8px;font-size:11px;",
                        onClick: copyCode,
                      },
                      copyLabel.value,
                    ),
                  ]),
                  h("pre", { class: "gal-code-pre" }, activeDemo.value.code),
                ])
              : null,

            h("div", { class: "gal-stage", id: "vue-gallery-stage" }, [
              h(activeDemo.value.component, {
                key: activeDemo.value.id,
                theme: theme.value,
                onLog: (msg: string) => {
                  logText.value = msg;
                  syncDomCount();
                },
                onMetrics: (info: VueDemoMetrics) => {
                  metrics.value = info;
                  syncDomCount();
                },
              }),
            ]),

            h("footer", { class: "gal-event-bar" }, [
              h("div", { class: "gal-event-left" }, [
                h("span", { class: "event-dot" }),
                h("span", { class: "gal-event-text", id: "vue-event-log" }, logText.value),
              ]),
              h("div", { class: "gal-metrics" }, [
                h("span", { class: "gal-metric-pill" }, [
                  "行数 ",
                  h("strong", metrics.value.rows.toLocaleString()),
                ]),
                h("span", { class: "gal-metric-pill" }, ["列数 ", h("strong", String(metrics.value.cols))]),
                h("span", { class: "gal-metric-pill" }, ["首挂 ", h("strong", `${metrics.value.initMs}ms`)]),
                h("span", { class: "gal-metric-pill" }, [
                  "DOM ",
                  h("strong", { id: "vue-dom-metric" }, String(domCount.value)),
                ]),
              ]),
            ]),
          ]),
        ]),
      ]);
  },
});

createApp(VueGalleryApp).mount("#vue-app");

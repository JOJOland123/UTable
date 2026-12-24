import {
  computed,
  defineComponent,
  h,
  nextTick,
  onBeforeUnmount,
  onMounted,
  ref,
  shallowRef,
  watch,
  type PropType,
} from "vue";
import type { GridTheme } from "../../src";
import type { DemoHandle, ShowcaseDemo } from "../showcaseDemos";
import type { VueDemoMetrics, VueShowcaseDemoMeta } from "../vueShowcaseDemos";
import { highlightCode } from "./syntaxHighlight";

let nativeDemoMapPromise: Promise<Map<string, ShowcaseDemo>> | null = null;
let vueDemoMapPromise: Promise<Map<string, VueShowcaseDemoMeta>> | null = null;

function loadNativeDemos(): Promise<Map<string, ShowcaseDemo>> {
  if (!nativeDemoMapPromise) {
    nativeDemoMapPromise = import("../showcaseDemos").then(
      (mod) => new Map(mod.SHOWCASE_DEMOS.map((d) => [d.id, d])),
    );
  }
  return nativeDemoMapPromise;
}

function loadVueDemos(): Promise<Map<string, VueShowcaseDemoMeta>> {
  if (!vueDemoMapPromise) {
    vueDemoMapPromise = import("../vueShowcaseDemos").then(
      (mod) => new Map(mod.VUE_SHOWCASE_DEMOS.map((d) => [d.id, d])),
    );
  }
  return vueDemoMapPromise;
}

export const DemoRunner = defineComponent({
  name: "DemoRunner",
  props: {
    vueDemoId: {
      type: String,
      default: "",
    },
    nativeDemoId: {
      type: String,
      default: "",
    },
    framework: {
      type: String as PropType<"vue" | "native">,
      default: "vue",
    },
    theme: {
      type: String as PropType<GridTheme>,
      default: "light",
    },
    stageHeight: {
      type: Number,
      default: 460,
    },
  },
  emits: ["update:framework"],
  setup(props, { emit }) {
    const toolbarRef = ref<HTMLElement | null>(null);
    const stageRef = ref<HTMLElement | null>(null);
    const codeOpen = ref(false);
    const copied = ref(false);
    const fullscreen = ref(false);
    const logText = ref("正在按需加载示例模块...");
    const metrics = ref<VueDemoMetrics>({ rows: 0, cols: 0, initMs: 0 });
    const domCount = ref(0);
    const demoLoading = ref(false);

    const vueDemo = shallowRef<VueShowcaseDemoMeta | null>(null);
    const nativeDemo = shallowRef<ShowcaseDemo | null>(null);

    let nativeHandle: DemoHandle | null = null;
    let isMounted = false;
    let syncSeq = 0;

    const activeFramework = computed<"vue" | "native">(() => {
      if (props.framework === "vue" && props.vueDemoId) return "vue";
      if (props.framework === "native" && props.nativeDemoId) return "native";
      if (props.vueDemoId) return "vue";
      return "native";
    });

    const activeCode = computed(() => {
      if (activeFramework.value === "vue" && vueDemo.value) return vueDemo.value.code;
      return nativeDemo.value?.code ?? "";
    });

    const highlightedCode = computed(() =>
      highlightCode(activeCode.value, activeFramework.value === "vue" ? "vue" : "ts"),
    );

    const activeTitle = computed(() => {
      if (activeFramework.value === "vue" && vueDemo.value) return vueDemo.value.title;
      return nativeDemo.value?.title ?? "";
    });

    const activeTips = computed<readonly string[]>(() => {
      if (activeFramework.value === "vue" && vueDemo.value) return vueDemo.value.tips;
      return nativeDemo.value?.tips ?? [];
    });

    const updateDomCounter = () => {
      void nextTick(() => {
        const root = stageRef.value?.querySelector(".ut-root");
        domCount.value = root ? root.querySelectorAll("*").length : 0;
      });
    };

    const cleanupNative = () => {
      nativeHandle?.destroy();
      nativeHandle = null;
      if (toolbarRef.value) toolbarRef.value.innerHTML = "";
      if (stageRef.value && activeFramework.value === "native") {
        stageRef.value.innerHTML = "";
      }
    };

    const mountNativeIfNeeded = () => {
      if (!isMounted || activeFramework.value !== "native") return;
      const demo = nativeDemo.value;
      const stageEl = stageRef.value;
      const toolbarEl = toolbarRef.value;
      if (!demo || !stageEl || !toolbarEl) return;

      nativeHandle?.destroy();
      nativeHandle = null;
      toolbarEl.innerHTML = "";
      stageEl.innerHTML = "";
      logText.value = `就绪：${demo.title}`;

      nativeHandle = demo.mount({
        stageEl,
        toolbarEl,
        theme: props.theme,
        log: (msg: string) => {
          logText.value = msg;
        },
        updateMetrics: ({ rows, cols, initMs }) => {
          metrics.value = {
            rows: rows ?? metrics.value.rows,
            cols: cols ?? metrics.value.cols,
            initMs: initMs ?? metrics.value.initMs,
          };
          requestAnimationFrame(updateDomCounter);
        },
      });
    };

    const syncActiveDemo = async () => {
      const seq = ++syncSeq;
      cleanupNative();
      demoLoading.value = true;

      if (activeFramework.value === "vue" && props.vueDemoId) {
        const map = await loadVueDemos();
        if (seq !== syncSeq || !isMounted) return;
        const found = map.get(props.vueDemoId) ?? null;
        vueDemo.value = found;
        nativeDemo.value = null;
        demoLoading.value = false;
        if (found) {
          logText.value = `就绪：${found.title}`;
          updateDomCounter();
        }
        return;
      }

      if (props.nativeDemoId) {
        const map = await loadNativeDemos();
        if (seq !== syncSeq || !isMounted) return;
        const found = map.get(props.nativeDemoId) ?? null;
        nativeDemo.value = found;
        vueDemo.value = null;
        demoLoading.value = false;
        void nextTick(mountNativeIfNeeded);
        return;
      }

      demoLoading.value = false;
    };

    watch(
      () => [activeFramework.value, props.nativeDemoId, props.vueDemoId] as const,
      () => {
        if (isMounted) void syncActiveDemo();
      },
    );

    watch(
      () => props.theme,
      (nextTheme) => {
        nativeHandle?.setTheme(nextTheme);
      },
    );

    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Escape" && fullscreen.value) {
        fullscreen.value = false;
      }
    };

    onMounted(() => {
      isMounted = true;
      window.addEventListener("keydown", onKeyDown);
      void syncActiveDemo();
    });

    onBeforeUnmount(() => {
      isMounted = false;
      syncSeq += 1;
      window.removeEventListener("keydown", onKeyDown);
      cleanupNative();
    });

    const copyCode = () => {
      if (!activeCode.value || !navigator.clipboard) return;
      void navigator.clipboard.writeText(activeCode.value).then(() => {
        copied.value = true;
        window.setTimeout(() => {
          copied.value = false;
        }, 1200);
      });
    };

    return () =>
      h(
        "section",
        {
          class: ["demo-runner-card", fullscreen.value ? "is-fullscreen" : ""],
          id: "section-live-demo",
        },
        [
          h("div", { class: "demo-runner-head" }, [
            h("div", { class: "demo-runner-title-wrap" }, [
              h("span", { class: "demo-live-badge" }, "交互示例"),
              h("strong", { class: "demo-runner-title" }, activeTitle.value || "加载示例中..."),
            ]),
            h("div", { class: "demo-runner-actions" }, [
              props.vueDemoId && props.nativeDemoId
                ? h("div", { class: "fw-segmented" }, [
                    h(
                      "button",
                      {
                        type: "button",
                        class: `fw-seg-btn${activeFramework.value === "vue" ? " is-active" : ""}`,
                        onClick: () => emit("update:framework", "vue"),
                      },
                      "Vue 3",
                    ),
                    h(
                      "button",
                      {
                        type: "button",
                        class: `fw-seg-btn${activeFramework.value === "native" ? " is-active" : ""}`,
                        onClick: () => emit("update:framework", "native"),
                      },
                      "原生 TS",
                    ),
                  ])
                : h(
                    "span",
                    { class: "fw-only-pill" },
                    props.vueDemoId ? "仅 Vue 3 示例" : "仅原生 TS 示例",
                  ),
              h(
                "button",
                {
                  type: "button",
                  class: "doc-ghost-btn",
                  onClick: () => {
                    codeOpen.value = !codeOpen.value;
                  },
                },
                codeOpen.value ? "收起代码" : "查看代码",
              ),
              h(
                "button",
                {
                  type: "button",
                  class: "doc-ghost-btn",
                  onClick: copyCode,
                },
                copied.value ? "已复制 ✓" : "复制代码",
              ),
              h(
                "button",
                {
                  type: "button",
                  class: "doc-ghost-btn",
                  onClick: () => {
                    fullscreen.value = !fullscreen.value;
                  },
                },
                fullscreen.value ? "退出全屏" : "全屏预览",
              ),
            ]),
          ]),

          activeTips.value.length > 0
            ? h(
                "div",
                { class: "demo-tips-row" },
                activeTips.value.map((tip) => h("span", { class: "demo-tip-pill" }, tip)),
              )
            : null,

          codeOpen.value && activeCode.value
            ? h("div", { class: "gal-code-panel demo-runner-code" }, [
                h("div", { class: "gal-code-head" }, [
                  h(
                    "span",
                    activeFramework.value === "vue"
                      ? "示例代码 · Vue 3 Composition API"
                      : "示例代码 · 原生 TypeScript",
                  ),
                  h(
                    "button",
                    {
                      type: "button",
                      class: "gal-btn",
                      style: "height:22px;font-size:11px;",
                      onClick: copyCode,
                    },
                    copied.value ? "已复制 ✓" : "复制代码",
                  ),
                ]),
                h("pre", { class: "gal-code-pre", innerHTML: highlightedCode.value }),
              ])
            : null,

          h("div", {
            ref: toolbarRef,
            class: "gal-toolbar demo-native-toolbar",
            style:
              activeFramework.value === "native" ? undefined : { display: "none" },
          }),

          h(
            "div",
            {
              ref: stageRef,
              class: "gal-stage demo-runner-stage",
              style: fullscreen.value
                ? undefined
                : { height: `${props.stageHeight}px` },
            },
            demoLoading.value
              ? [h("div", { class: "api-empty-state" }, "正在加载示例模块...")]
              : activeFramework.value === "vue" && vueDemo.value
                ? [
                    h(vueDemo.value.component, {
                      key: vueDemo.value.id,
                      theme: props.theme,
                      onLog: (msg: string) => {
                        logText.value = msg;
                      },
                      onMetrics: (m: VueDemoMetrics) => {
                        metrics.value = m;
                        updateDomCounter();
                      },
                    }),
                  ]
                : [],
          ),

          h("footer", { class: "gal-event-bar demo-runner-foot" }, [
            h("div", { class: "gal-event-left" }, [
              h("span", { class: "event-dot" }),
              h("span", { class: "gal-event-text" }, logText.value),
            ]),
            h("div", { class: "gal-metrics" }, [
              h("span", { class: "gal-metric-pill" }, [
                "行数 ",
                h("strong", metrics.value.rows.toLocaleString("en-US")),
              ]),
              h("span", { class: "gal-metric-pill" }, [
                "列数 ",
                h("strong", String(metrics.value.cols)),
              ]),
              h("span", { class: "gal-metric-pill" }, [
                "渲染 ",
                h("strong", `${metrics.value.initMs} ms`),
              ]),
              h("span", { class: "gal-metric-pill" }, [
                "常驻 DOM ",
                h("strong", String(domCount.value)),
              ]),
            ]),
          ]),
        ],
      );
  },
});

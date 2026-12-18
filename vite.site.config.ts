import { resolve } from "node:path";
import { defineConfig } from "vite";

export default defineConfig({
  root: resolve(__dirname, "playground"),
  base: "./",
  build: {
    outDir: resolve(__dirname, "dist-site"),
    emptyOutDir: true,
    rollupOptions: {
      input: {
        index: resolve(__dirname, "playground/index.html"),
        "vue-demo": resolve(__dirname, "playground/vue-demo.html"),
        docs: resolve(__dirname, "playground/docs.html"),
      },
      output: {
        manualChunks(id) {
          const normalized = id.replace(/\\/g, "/");
          if (normalized.includes("/node_modules/vue/")) {
            return "vendor-vue";
          }
          if (normalized.includes("/playground/mockData.ts")) {
            return "mock-data";
          }
          if (
            normalized.includes("/playground/showcaseDemos.ts") ||
            normalized.includes("/playground/nativeFeatureDemos.ts") ||
            normalized.includes("/playground/renderers.ts") ||
            normalized.includes("/playground/demoUiHelpers.ts")
          ) {
            return "demos-native";
          }
          if (
            normalized.includes("/playground/vueShowcaseDemos.ts") ||
            normalized.includes("/playground/vueFeatureDemos.ts") ||
            normalized.includes("/playground/vueDemoUiHelpers.ts")
          ) {
            return "demos-vue";
          }
          if (normalized.includes("/src/")) {
            return "utable-core";
          }
          return undefined;
        },
      },
    },
  },
});

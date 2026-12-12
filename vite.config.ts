import { resolve } from "node:path";
import { defineConfig } from "vite";

export default defineConfig(({ command }) => {
  if (command === "serve") {
    return {
      root: resolve(__dirname, "playground"),
      server: {
        fs: {
          allow: [__dirname],
        },
      },
    };
  }

  return {
    build: {
      lib: {
        entry: {
          index: resolve(__dirname, "src/index.ts"),
          "core/index": resolve(__dirname, "src/core/index.ts"),
          "dom/index": resolve(__dirname, "src/dom/index.ts"),
          "plugins/index": resolve(__dirname, "src/plugins/index.ts"),
          "vue/index": resolve(__dirname, "src/vue/index.ts"),
        },
        formats: ["es"],
        cssFileName: "style",
      },
      rollupOptions: {
        external: ["vue"],
        output: {
          entryFileNames: "[name].js",
          chunkFileNames: "chunks/[name]-[hash].js",
        },
      },
    },
  };
});

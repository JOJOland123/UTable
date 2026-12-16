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
    },
  },
});

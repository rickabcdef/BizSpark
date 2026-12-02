import { defineConfig } from "vite";
import vue from "@vitejs/plugin-vue";
import { fileURLToPath } from "node:url";

export default defineConfig({
  plugins: [vue()],
  // 引擎 TS 源码直进前端 bundle（M1 已与桌面 Python 引擎对拍全绿）
  resolve: {
    alias: {
      "@engine": fileURLToPath(new URL("../engine-ts/src", import.meta.url)),
    },
  },
  clearScreen: false,
  server: { port: 1421, strictPort: true },
  envPrefix: ["VITE_", "TAURI_"],
  build: {
    target: "es2022",
    minify: true,
    sourcemap: false,
    chunkSizeWarningLimit: 2000,
  },
});

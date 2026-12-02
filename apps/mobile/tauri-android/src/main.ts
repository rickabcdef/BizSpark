/**
 * main.ts — 手机版应用入口（M2，PM 2026-12-02，基于 B 的桌面入口改）。
 * 顺序：style.css（设计系统唯一视觉源）→ tokens.css（深色覆盖）→ i18n（恒 en-US）
 * → 引擎壳初始化（Rust 侧路径 + state 预读）→ router 挂载。
 * 引擎初始化失败不阻断启动：bridge 各命令有 ready 兜底，UI 先出避免白屏。
 */
import { createApp } from "vue";
import App from "./App.vue";
import { router } from "./router";
import { initLocale } from "./i18n";
import { initEngine, preloadStateFiles } from "./bridge/cmd";
import "./assets/style.css";
import "./assets/tokens.css";

initLocale();

async function bootstrap(): Promise<void> {
  try {
    await initEngine();
    await preloadStateFiles();
  } catch {
    /* Tauri 命令不可用（浏览器预览）时静默：视图层走空态/降级 */
  }
  createApp(App).use(router).mount("#app");
}

void bootstrap();

/**
 * main.ts — 手机版应用入口（M2，PM 2026-12-02，基于 B 的桌面入口改）。
 * 顺序：style.css（设计系统唯一视觉源）→ tokens.css（深色覆盖）→ i18n（恒 en-US）
 * → 引擎壳初始化（Rust 侧路径 + state 预读）→ router 挂载。
 * 引擎初始化失败不阻断启动：bridge 各命令有 ready 兜底，UI 先出避免白屏。
 */
import { createApp } from "vue";
import { invoke } from "@tauri-apps/api/core";
import App from "./App.vue";
import { router } from "./router";
import { initLocale } from "./i18n";
import { initEngine, preloadStateFiles } from "./bridge/cmd";
import { flushNow, jsStagePath } from "./bridge/env";
import { installLifecycle } from "./bridge/lifecycle";
import { onBackButtonPress, exit } from "@tauri-apps/api/app";
import "./assets/style.css";
import "./assets/tokens.css";

initLocale();

/** M4r4 诊断：JS 启动阶段写入 js_stage.txt（Kotlin 会同步到 Download/Buzidea）。 */
const jsStages: string[] = [];
function setStage(s: string): void {
  jsStages.push(`${new Date().toISOString()} ${s}`);
  const diag = (window as unknown as { __BZ_DIAG?: { stage: string } }).__BZ_DIAG;
  if (diag) diag.stage = s;
  const p = jsStagePath();
  if (p) void invoke("write_text", { path: p, text: jsStages.join("\n") + "\n" }).catch(() => {});
}

async function bootstrap(): Promise<void> {
  setStage("engine-init");
  try {
    await initEngine();
    setStage("engine-ok");
    await preloadStateFiles();
    setStage("preload-ok");
  } catch {
    /* Tauri 命令不可用（浏览器预览）时静默：视图层走空态/降级 */
  }

  // 生命周期兜底：切后台/卸载强制落盘 + Android 返回键逐页回退（首页退出）。
  // onBackButtonPress 注册后接管默认返回行为，故 handler 内必须自行决定退页/退出。
  setStage("lifecycle");
  void installLifecycle({
    flush: flushNow,
    onBack: onBackButtonPress,
    exit,
    goBack: () => { void router.back(); },
    isHome: () => router.currentRoute.value.path === "/",
  });

  try {
    setStage("mounting");
    createApp(App).use(router).mount("#app");
    setStage("mounted");
  } catch (e) {
    setStage("mount-error");
    throw e; // 交由 unhandledrejection 黑匣子上屏
  }
}

void bootstrap();

/**
 * tests/lifecycle_sim.ts — 生命周期兜底模拟（PM 2026-12-03，M3）。
 *
 * 覆盖 bridge_sim.ts 测不到的两块：
 * 1. 页面隐藏/卸载 → flushNow 真被调用（杀后台/锁屏前落盘兜底）；
 * 2. Android 返回键：非首页有历史 → goBack；首页/无历史 → flush 后 exit；
 * 3. 命令层"返回前落盘"契约：save_answers 后立即（不等 300ms）state.json 已落盘。
 *
 * 运行：node --experimental-strip-types --import ./tests/register.mjs tests/lifecycle_sim.ts
 */
import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { SANDBOX } from "./mock_tauri.mjs";
import { installLifecycle, type LifecycleDeps } from "../src/bridge/lifecycle.ts";
import { initEngine, preloadStateFiles, saveAnswers, getState } from "../src/bridge/cmd.ts";

let pass = 0;
const fails: string[] = [];
function check(label: string, got: unknown, want: unknown): void {
  const ok = JSON.stringify(got) === JSON.stringify(want);
  if (ok) { pass++; console.log(`ok   ${label}`); }
  else { fails.push(label); console.log(`FAIL ${label}: got=${JSON.stringify(got)} want=${JSON.stringify(want)}`); }
}

type Evt = () => void;
function fakeDoc(): { doc: Document; fire: (name: string) => void } {
  const map = new Map<string, Evt[]>();
  const d = {
    addEventListener: (n: string, f: Evt) => { map.set(n, [...(map.get(n) ?? []), f]); },
    removeEventListener: (n: string, f: Evt) => { map.set(n, (map.get(n) ?? []).filter((x) => x !== f)); },
  } as unknown as Document;
  return { doc: d, fire: (n: string) => { for (const f of map.get(n) ?? []) f(); } };
}

async function main(): Promise<void> {
  // ---- A. 命令层返回前落盘（不等 300ms） ----
  await initEngine();
  await preloadStateFiles();
  const ANSWERS = { country: "US", capital: "2k-10k", hours: "10-25", assets: ["laptop"], risk: "small_loss" };
  await saveAnswers(ANSWERS);
  const stateFile = join(SANDBOX, "state.json");
  // 关键断言：saveAnswers 返回瞬间文件已存在，不 sleep、不等防抖
  check("write committed before command returns", existsSync(stateFile), true);
  check("answers persisted immediately",
    (JSON.parse(readFileSync(stateFile, "utf-8")).last_answers as { country: string }).country, "US");
  check("getState matches disk", (await getState() as { last_answers: { country: string } }).last_answers.country, "US");

  // ---- B. 生命周期钩子 ----
  const { doc, fire } = fakeDoc();
  let flushCount = 0;
  const trace: string[] = [];
  const deps: LifecycleDeps = {
    flush: async () => { flushCount++; trace.push("flush"); },
    onBack: async (handler) => {
      (globalThis as Record<string, unknown>).__backHandler = handler;
      trace.push("onBack");
      return () => { trace.push("offBack"); };
    },
    exit: async (code) => { trace.push(`exit:${code}`); },
    goBack: () => { trace.push("goBack"); },
    isHome: () => (globalThis as Record<string, boolean>).__isHome ?? false,
    doc,
    win: {} as Window,
  };
  const uninstall = await installLifecycle(deps);
  check("onBack registered", trace.includes("onBack"), true);

  // 页面隐藏 / 卸载各触发一次落盘
  fire("visibilitychange");
  fire("pagehide");
  check("hide+pagehide flush twice", flushCount, 2);

  // 非首页 + 有历史 → 回退（不落盘不退出）
  (globalThis as Record<string, boolean>).__isHome = false;
  trace.length = 0;
  const backHandler = (globalThis as Record<string, unknown>).__backHandler as (p: { canGoBack: boolean }) => void;
  backHandler({ canGoBack: true });
  await Promise.resolve();
  check("back: nonhome history → goBack", trace, ["goBack"]);

  // 首页 → 先落盘再退出
  (globalThis as Record<string, boolean>).__isHome = true;
  trace.length = 0;
  backHandler({ canGoBack: true });
  await Promise.resolve();
  await Promise.resolve();
  check("back: home → flush then exit", trace, ["flush", "exit:0"]);

  // 无历史 → 同样先落盘再退出
  (globalThis as Record<string, boolean>).__isHome = false;
  trace.length = 0;
  backHandler({ canGoBack: false });
  await Promise.resolve();
  await Promise.resolve();
  check("back: no history → flush then exit", trace, ["flush", "exit:0"]);

  // 卸载后不再响应
  uninstall();
  flushCount = 0;
  fire("visibilitychange");
  check("uninstall removes listeners", flushCount, 0);

  console.log(`\n${pass + fails.length} 项检查，${fails.length} 项不一致 ${fails.length === 0 ? "✔" : "✘"}`);
  if (fails.length > 0) process.exit(1);
}

main().catch((e) => { console.error("lifecycle sim crashed:", e); process.exit(1); });

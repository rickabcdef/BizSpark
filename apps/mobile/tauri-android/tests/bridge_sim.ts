/**
 * tests/bridge_sim.ts — 手机壳桥接层全流程模拟（M3 加固，PM 2026-12-03）。
 *
 * 覆盖面：M1 对拍只验引擎；本测试验 cmd.ts + env.ts 桥接层契约——
 * mock Tauri invoke（与 src-tauri/lib.rs 同语义落沙箱磁盘），重放用户旅程：
 *   开机预读 → 答题 → 诊断 → 详情 → 存档 → 导出 PDF/CSV → 设置 → 清档
 * 校验：F-02 诊断结果缓存落盘、F-10 导出目录记忆、PDF %PDF- 头 + 单页、
 *       CSV 表头、状态持久化原子性、导出字节真的过了一次 jsPDF。
 *
 * 运行：node --experimental-strip-types --import ./tests/register.mjs tests/bridge_sim.ts
 */
import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { SANDBOX, calls } from "./mock_tauri.mjs";
import {
  initEngine, preloadStateFiles,
  getState, saveAnswers, diagnose, getIdea, saveIdea, listSaved,
  exportPlan, exportCsv, getSettings, setSettings, clearSaved, getDefaultExportDir,
} from "../src/bridge/cmd.ts";

let pass = 0;
const fails: string[] = [];
function check(label: string, got: unknown, want: unknown): void {
  const ok = JSON.stringify(got) === JSON.stringify(want);
  if (ok) { pass++; console.log(`ok   ${label}`); }
  else { fails.push(label); console.log(`FAIL ${label}: got=${JSON.stringify(got)?.slice(0, 120)} want=${JSON.stringify(want)?.slice(0, 120)}`); }
}

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

const ANSWERS = { country: "US", capital: "2k-10k", hours: "10-25", assets: ["laptop", "design"], risk: "small_loss" };

async function main(): Promise<void> {
  // 1. 开机：壳路径 + 状态预读
  const sp = await initEngine();
  check("shell appDataDir", sp.appDataDir, SANDBOX);
  check("shell exportDir", sp.exportDir, join(SANDBOX, "exports"));
  await preloadStateFiles();

  // 2. 首次 get_state：默认状态
  const st0 = await getState() as Record<string, unknown>;
  check("state first_run", st0?.first_run, true);
  check("state saved empty", st0?.saved, []);

  // 3. 答题（引擎数据原样透传：store.save_answers 返回 {ok:true}）
  const okAns = await saveAnswers(ANSWERS);
  check("save_answers ok", okAns, { ok: true });

  // 4. 诊断（F-02：成功后 last_result 必须缓存）
  const diag = await diagnose(ANSWERS) as { ideas: unknown[]; checked: number; filtered: number };
  check("diagnose has ideas", Array.isArray(diag?.ideas) && diag.ideas.length > 0, true);
  check("diagnose checked>0", (diag?.checked ?? 0) > 0, true);

  // 防抖落盘（300ms）后：state.json 应含 last_answers + last_result
  await sleep(500);
  const stateFile = join(SANDBOX, "state.json");
  check("state.json exists", existsSync(stateFile), true);
  const persisted = JSON.parse(readFileSync(stateFile, "utf-8")) as Record<string, unknown>;
  check("persisted last_answers", (persisted.last_answers as Record<string, unknown> | null)?.country, "US");
  check("persisted last_result", Array.isArray((persisted.last_result as Record<string, unknown> | null)?.ideas), true);

  // 5. 详情（Top1）
  const topId = (diag.ideas[0] as Record<string, unknown>).id as string;
  const detail = await getIdea(topId) as Record<string, unknown>;
  check("detail steps=7", Array.isArray(detail?.steps) && detail.steps.length === 7, true);
  check("detail pitfalls=3", Array.isArray(detail?.pitfalls) && detail.pitfalls.length === 3, true);
  check("detail has cost_breakdown", Array.isArray(detail?.cost_breakdown), true);

  // 6. 存档 + 列表
  await saveIdea(topId);
  const saved = await listSaved() as { items: unknown[] };
  check("saved count", saved?.items?.length, 1);

  // 7. 导出 PDF（内存缓冲 → invoke 落盘；jsPDF 真实产出一次）
  const pdf = await exportPlan(topId, sp.exportDir) as { filename: string; pages: number; bytes: number; path: string };
  check("pdf pages", pdf?.pages, 1);
  check("pdf filename pattern", /^Buzidea-Plan-[a-z0-9-]+-\d{8}-\d{6}-\d{3}\.pdf$/.test(pdf?.filename ?? ""), true);
  check("pdf bytes>0", (pdf?.bytes ?? 0) > 0, true);
  check("pdf file on disk", existsSync(pdf?.path ?? ""), true);
  const pdfHead = readFileSync(pdf!.path).subarray(0, 5).toString();
  check("pdf header %PDF-", pdfHead, "%PDF-");

  // 8. 导出 CSV（逐字节口径已在 M1 对拍；这里验桥接落盘链路）
  const csv = await exportCsv(topId, sp.exportDir) as { filename: string; path: string; rows: number };
  check("csv rows>0", (csv?.rows ?? 0) > 0, true);
  const csvText = readFileSync(csv!.path, "utf-8");
  check("csv bom+header", csvText.startsWith("\uFEFFitem,amount,currency\r\n"), true);

  // 9. F-10：export_plan 成功 → export_dir 记忆（csv 不记）
  await sleep(500);
  const persisted2 = JSON.parse(readFileSync(stateFile, "utf-8")) as Record<string, unknown>;
  check("F-10 export_dir remembered", persisted2.export_dir, sp.exportDir);

  // 10. 设置回环
  await setSettings({ country: "UK" });
  const st1 = await getSettings() as Record<string, unknown>;
  check("settings roundtrip", st1?.country, "UK");

  // 11. 清档
  await clearSaved();
  const saved0 = await listSaved() as { items: unknown[] };
  check("cleared", saved0?.items?.length, 0);

  // 12. 导出目录句柄
  check("default export dir", await getDefaultExportDir(), sp.exportDir);

  // 13. mock 层只允许出现 Rust 命令层已实现的命令（无越界 IPC）
  const usedCmds = [...new Set(calls.map((c) => c.cmd))].sort();
  check("ipc surface", usedCmds, ["open_export_folder", "read_text", "shell_paths", "write_export_bytes", "write_export_text", "write_text"].filter((c) => usedCmds.includes(c)));

  console.log(`\n${pass + fails.length} 项检查，${fails.length} 项不一致 ${fails.length === 0 ? "✔" : "✘"}`);
  if (fails.length > 0) process.exit(1);
}

main().catch((e) => { console.error("sim crashed:", e); process.exit(1); });

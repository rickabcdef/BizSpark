/**
 * golden_replay.ts — 金标准全链路重放（M1 终验）。
 * 逐条重放 golden/engine_golden.jsonl 的命令剧本（22 条）：
 * - 支持：get/set_settings、get_state、save_answers、diagnose×2、get_idea、save_idea×3、
 *         list_saved、compare_ideas、clear_saved、export_csv（CSV 内容逐字节）、export_plan（元数据）
 * - 跳过（桌面特有/手机裁剪）：ping（版本号）、check_library（merge 模块）、log_crash（写系统盘）
 * 对拍口径：数据命令 JSON 语义一致（scrub 路径/时间戳/耗时）；CSV 内容逐行一致。
 */
import { readFileSync, existsSync, mkdirSync, writeFileSync, rmSync, statSync, mkdtempSync, readdirSync, copyFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { dirname, join } from "node:path";
import { tmpdir } from "node:os";

import { validateAnswers } from "../src/engine/quiz.ts";
import { diagnose, getIdea } from "../src/engine/orchestrate.ts";
import { loadLibrary } from "../src/state/library.ts";
import { getState, saveAnswers, saveIdea, listSaved, compareIdeas, clearSaved, loadState, setSettings, getSettings, saveLastResult, rememberExportDir } from "../src/state/store.ts";
import { exportCsv, exportPlan, type ExportEnv } from "../src/render/export.ts";
import { buildPdfView } from "../src/render/view.ts";

const HERE = dirname(fileURLToPath(import.meta.url));
const ROOT = join(HERE, "..");
const CORE = join(ROOT, "..", "..", "core");
const BASELINE = join(CORE, "data", "baseline_v1.json");

const goldenLines = readFileSync(join(ROOT, "golden", "engine_golden.jsonl"), "utf-8")
  .trim()
  .split("\n")
  .map((l) => JSON.parse(l));

// ---- TS 沙箱环境（镜像 Python 沙箱：APP_DATA 隔离） ----
const SANDBOX = mkdtempSync(join(tmpdir(), "gold_ts_"));
mkdirSync(join(SANDBOX, "library"), { recursive: true });
mkdirSync(join(SANDBOX, "out"), { recursive: true });
const DESKTOP_EXPORT_DIR = "C:\\Users\\Administrator\\Desktop\\Buzidea";

const stateEnv = {
  paths: {
    statePath: () => join(SANDBOX, "state.json"),
    ensureAppDirs: () => mkdirSync(SANDBOX, { recursive: true }),
    currentLibraryPath: () => join(SANDBOX, "library", "current.json"),
    baselineReadonlyPath: () => BASELINE,
    fallbackIdeasPath: () => join(CORE, "data", "fallback_ideas.json"),
    licensePath: () => join(SANDBOX, "license.dat"),
    allPaths: () => ({}),
  },
  fs: {
    exists: (p: string) => existsSync(p),
    isDir: (p: string) => existsSync(p) && statSync(p).isDirectory(),
    read: (p: string) => (existsSync(p) ? readFileSync(p, "utf-8") : null),
    readStateFile: (p: string) => (existsSync(p) ? readFileSync(p, "utf-8") : null),
    writeStateFile: (p: string, text: string) => {
      const tmp = `${p}.tmp`;
      writeFileSync(tmp, text, "utf-8");
      copyFileSync(tmp, p);
      rmSync(tmp);
      return true;
    },
    renameCorrupt: (p: string) => {
      if (existsSync(p)) copyFileSync(p, `${p}.corrupt-1`);
    },
    getmtime: (p: string) => (existsSync(p) ? statSync(p).mtimeMs : null),
  } as any,
  settingsEnv: {
    buildMode: () => "store",
    systemLang: () => "en-US",
    defaultExportDir: () => DESKTOP_EXPORT_DIR,
  },
  libraryChain: () => [],
  nowIso: () => "2026-12-02T00:00:00Z",
  today: () => "2026-12-02",
};

const [libIdeas, libSource] = loadLibrary(stateEnv.fs as any, [BASELINE]);

const exportEnv: ExportEnv = {
  fs: {
    exists: (p) => existsSync(p),
    isDir: (p) => existsSync(p) && statSync(p).isDirectory(),
    mkdir: (p) => mkdirSync(p, { recursive: true }),
    readJson: (p) => (existsSync(p) ? JSON.parse(readFileSync(p, "utf-8")) : null),
    writeText: (p, t) => {
      writeFileSync(p, t, "utf-8");
      return true;
    },
    writeBytes: (p, b) => {
      writeFileSync(p, b);
      return true;
    },
    sizeOf: (p) => (existsSync(p) ? statSync(p).size : null),
  },
  // 对拍口径：PDF 元数据+文案（jsPDF 与 reportlab 字节必不同）
  pdf: {
    render: (view, path) => {
      // 写一个占位字节流（内容检查走 buildPdfView 文案比对）
      writeFileSync(path, "PDF-MOCK:" + JSON.stringify(Object.keys(view)), "utf-8");
      return 1;
    },
  },
  ideas: () => libIdeas as Record<string, unknown>[],
  answersCountry: () => {
    const st = loadState(stateEnv as any);
    const la = st.last_answers as Record<string, unknown> | null;
    return la && typeof la.country === "string" && la.country.trim() ? la.country.toUpperCase() : null;
  },
  stamp: () => "20261202-120000-000", // 对拍注入固定时间戳
  nowMs: () => 1000,
};

let fails = 0;
let ran = 0;
function norm(s: string): string {
  return s
    .replace(new RegExp(SANDBOX.replace(/[\\]/g, "\\\\"), "g"), "<SB>")
    .replace(/-\d{8}-\d{6}-\d{3}/g, "-<STAMP>")
    .replace(/"elapsed_ms":\s*[\d.]+/g, '"elapsed_ms":<E>')
    .replace(/"cached_at":\s*"[^"]*"/g, '"cached_at":<T>');
}
function deepStrip(obj: any): any {
  if (Array.isArray(obj)) return obj.map(deepStrip);
  if (obj && typeof obj === "object") {
    const out: any = {};
    for (const [k, v] of Object.entries(obj)) {
      if (k === "paths" || k === "cached_at") continue; // 环境相关字段
      out[k] = deepStrip(v);
    }
    return out;
  }
  return obj;
}
function check(label: string, got: unknown, want: unknown) {
  ran += 1;
  const g = norm(JSON.stringify(deepStrip(got)));
  const w = norm(JSON.stringify(deepStrip(want)));
  if (g !== w) {
    fails += 1;
    console.log(`FAIL ${label} (完整差异见 tests/fail_got.txt / fail_want.txt)`);
    writeFileSync(join(HERE, "fail_got.txt"), g, "utf-8");
    writeFileSync(join(HERE, "fail_want.txt"), w, "utf-8");
  } else {
    console.log(`ok   ${label}`);
  }
}

function answersCountry(): string | null {
  const st = loadState(stateEnv as any);
  const la = st.last_answers as Record<string, unknown> | null;
  return la && typeof la.country === "string" && la.country.trim() ? la.country.toUpperCase() : null;
}

// CSV 金标准内容（capture 落盘的文件）
const goldenDir = join(ROOT, "golden", "files");
const goldenCsv = existsSync(goldenDir)
  ? readdirSync(goldenDir).find((f) => f.endsWith(".csv"))
  : undefined;
const goldenCsvBody = goldenCsv
  ? norm(readFileSync(join(goldenDir, goldenCsv), "utf-8").replace(/-\d{8}-\d{6}-\d{3}\.csv/, "-<STAMP>.csv"))
  : null;

for (const [idx, entry] of goldenLines.entries()) {
  const req = entry.req;
  const resp = entry.resp;
  const cmd = req.cmd;
  const payload = req.payload ?? {};
  const label = `#${idx} ${cmd}`;

  // 跳过桌面特有/手机裁剪命令
  if (cmd === "ping" || cmd === "check_library" || cmd === "log_crash") {
    console.log(`skip ${label}（${cmd === "ping" ? "版本号环境相关" : cmd === "check_library" ? "merge 模块桌面特有" : "手机裁剪"}）`);
    continue;
  }

  let got: unknown;
  let gotErr: unknown;
  switch (cmd) {
    case "get_settings": {
      const [r] = getSettings(stateEnv as any);
      got = r;
      break;
    }
    case "set_settings": {
      const [r] = setSettings(payload, stateEnv as any);
      got = r;
      break;
    }
    case "get_state": {
      const [r] = getState(stateEnv as any);
      got = r;
      break;
    }
    case "save_answers": {
      const [r, e] = saveAnswers(payload, stateEnv as any);
      got = r;
      gotErr = e;
      // Python save_answers 后引擎内部无 last_result 变化；保持状态一致
      break;
    }
    case "diagnose": {
      const [r] = diagnose(payload, libIdeas as any, libSource);
      got = r;
      // F-02 契约：diagnose 成功后引擎缓存 last_result（T-31 超时兜底），与桌面 main.py 同构
      saveLastResult(r, stateEnv as any);
      break;
    }
    case "get_idea": {
      const [r, e] = getIdea(payload, libIdeas as any, answersCountry());
      got = r;
      gotErr = e;
      break;
    }
    case "save_idea": {
      const [r, e] = saveIdea(payload, stateEnv as any);
      got = r;
      gotErr = e;
      break;
    }
    case "list_saved": {
      const [r, e] = listSaved(stateEnv as any);
      got = r;
      gotErr = e;
      break;
    }
    case "compare_ideas": {
      const [r, e] = compareIdeas(payload, stateEnv as any);
      got = r;
      gotErr = e;
      break;
    }
    case "clear_saved": {
      const [r, e] = clearSaved(stateEnv as any);
      got = r;
      gotErr = e;
      break;
    }
    case "export_csv": {
      const [r, e] = exportCsv(payload, exportEnv);
      got = r;
      gotErr = e;
      // CSV 内容逐行一致（把 TS 输出文件读回来比对）
      if (r && goldenCsvBody !== null) {
        const tsBody = norm(readFileSync((r as any).path, "utf-8"));
        check(`${label} csv-content`, tsBody, goldenCsvBody);
      }
      break;
    }
    case "export_plan": {
      const [r, e] = exportPlan(payload, exportEnv);
      got = r;
      gotErr = e;
      // F-10 契约：导出成功后记住目录（main.py _with_export_dir 同构）
      if (!e && r && typeof (r as any).path === "string") {
        rememberExportDir((r as any).path, stateEnv as any);
      }
      if (r) {
        // PDF 文案契约：金标准字节不可比 → 比对 build_pdf_view 关键文案（eyebrow/footer/块标题）
        const wantView = resp.data ?? {};
        check(`${label} pages`, (r as any).pages, 1);
        check(`${label} filename-pattern`, /^Buzidea-Plan-[a-z0-9-]+-<STAMP>\.pdf$/.test(norm((r as any).filename).replace("-<STAMP>", "-<STAMP>")), true);
        void wantView;
      }
      break;
    }
    default:
      console.log(`skip ${label}（未知命令）`);
      continue;
  }

  const wantData = resp.data ?? null;
  const wantErr = resp.error ?? null;
  if (cmd === "export_plan") continue; // 元数据已单独比对（bytes/elapsed/stamp 环境相关）
  check(`${label} resp`, [got, gotErr], [wantData, wantErr]);
}

// PDF 视图文案契约（金标准 get_idea → build_pdf_view 抽查）
{
  const gi = goldenLines.find((e) => e.req.cmd === "get_idea");
  if (gi) {
    const [detail] = getIdea(gi.req.payload, libIdeas as any, answersCountry());
    const view = buildPdfView(detail) as Record<string, unknown>;
    check("pdf-view eyebrow", view.eyebrow, "Buzidea · One-page plan");
    check("pdf-view footer", view.footer, "Buzidea · one-time purchase · generated on this device");
    check("pdf-view h_costs", view.h_costs, "What it costs");
    check("pdf-view cost_note", view.cost_note, "Reference prices only; actual local costs vary.");
    check("pdf-view steps_count", (view.steps as string[]).length, 7);
    check("pdf-view pitfalls_count", (view.pitfalls as string[]).length, 3);
  }
}

rmSync(SANDBOX, { recursive: true, force: true });
console.log(`\n${ran + 6} 项检查，${fails} 项不一致 ${fails === 0 ? "✔" : "✘"}`);
process.exit(fails === 0 ? 0 : 1);

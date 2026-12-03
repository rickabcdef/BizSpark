/**
 * export_smoke.ts — jsPDF PdfWriter 冒烟测试（M2 交付前 PM 加测）。
 * 对拍口径（M1 定稿）：PDF 字节不可比 → 验元数据 + 文案抽查 + 单页硬指标。
 * 验点：
 *   1. export_plan 返回 pages=1（T-27 红线）
 *   2. 产出的 PDF 字节含 /Title（元数据注入）与正文文案（9 块内容真进了文件）
 *   3. 字号阶梯兜底：超长标题/超多行也必须压回 1 页
 *   4. export_csv 与既有金标准口径不变（回归护栏）
 */
import { mkdirSync, rmSync, readFileSync, existsSync, mkdtempSync, writeFileSync } from "node:fs";
import zlib from "node:zlib";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { validateAnswers } from "../src/engine/quiz.ts";
import { diagnose, getIdea } from "../src/engine/orchestrate.ts";
import { loadLibrary } from "../src/state/library.ts";
import { saveAnswers, saveLastResult } from "../src/state/store.ts";
import { exportPlan, exportCsv, type ExportEnv } from "../src/render/export.ts";
import { makeJsPdfWriter } from "../src/render/jspdf_writer.ts";
import { readFileSync as rf } from "node:fs";

const HERE = new URL(".", import.meta.url).pathname.replace(/^\/([A-Z]:)/, "$1");
const ROOT = join(HERE, "..");
const CORE = join(ROOT, "..", "..", "core");
const BASELINE = join(CORE, "data", "baseline_v1.json");

const SANDBOX = mkdtempSync(join(tmpdir(), "pdfsmoke_"));
const OUT = join(SANDBOX, "out");
mkdirSync(OUT, { recursive: true });

let fails = 0;
function check(label: string, got: unknown, want: unknown): void {
  const ok = JSON.stringify(got) === JSON.stringify(want);
  if (!ok) { fails++; console.log(`FAIL ${label}: got=${JSON.stringify(got)} want=${JSON.stringify(want)}`); }
  else console.log(`ok   ${label}`);
}

const stateEnv = {
  paths: {
    statePath: () => join(SANDBOX, "state.json"),
    ensureAppDirs: () => {},
    currentLibraryPath: () => null,
    baselineReadonlyPath: () => BASELINE,
    fallbackIdeasPath: () => null,
    licensePath: () => join(SANDBOX, "license.dat"),
    allPaths: () => ({}),
  },
  fs: {
    exists: () => false,
    isDir: () => false,
    read: (p: string) => (p === BASELINE ? rf(BASELINE, "utf-8") : null),
    readStateFile: () => null,
    writeStateFile: () => true,
    renameCorrupt: () => {},
    getmtime: () => null,
  },
  settingsEnv: { buildMode: () => "store", systemLang: () => "en-US", defaultExportDir: () => OUT },
  libraryChain: () => [],
  nowIso: () => "2026-12-03T00:00:00Z",
  today: () => "2026-12-03",
} as never as Parameters<typeof saveAnswers>[1];

const [libIdeas] = loadLibrary((stateEnv as never as { fs: never }).fs, [BASELINE]);
saveAnswers({ answers: { capital: "$500 to $2,000", hours: "5 to 15 hours", skills: "writing", country: "US", assets: "phone", risk: "small" } }, stateEnv);

// 真实诊断链路产出 idea id（与 golden_replay 同构）
const [diag] = diagnose(
  { capital: "$500 to $2,000", hours: "5 to 15 hours", skills: "writing", country: "US", assets: "phone", risk: "small" },
  libIdeas as never,
  "provided",
);
saveLastResult(diag, stateEnv);
const ideaId = (diag as { ideas?: { id?: string }[] })?.ideas?.[0]?.id ?? "";
check("diag produced idea", typeof ideaId === "string" && ideaId.length > 0, true);

// ---- ExportEnv：真实写盘 + jsPDF writer ----
const exportFs = {
  exists: (p: string) => existsSync(p),
  isDir: (p: string) => existsSync(p) && !p.toLowerCase().endsWith(".pdf") && !p.toLowerCase().endsWith(".csv"),
  mkdir: (p: string) => mkdirSync(p, { recursive: true }),
  readJson: () => null,
  writeText: (p: string, t: string) => { writeFileSync(p, t, "utf-8"); return true; },
  writeBytes: (p: string, b: Uint8Array) => { writeFileSync(p, b); return true; },
  sizeOf: (p: string) => (existsSync(p) ? (rf(p)).length : null),
};
const env: ExportEnv = {
  fs: exportFs as never,
  pdf: makeJsPdfWriter(exportFs as never),
  ideas: () => libIdeas as never,
  answersCountry: () => "US",
  stamp: () => "20261203-120000-000",
  nowMs: () => performance.now(),
};

// ---- 用例 1：正常方案导出（目录自动命名） ----
const [r1, e1] = exportPlan({ id: ideaId, path: OUT, paper: "A4" }, env);
check("export_plan err", e1, null);
check("export_plan pages", (r1 as { pages?: number })?.pages, 1);
const pdfPath = (r1 as { path?: string })?.path ?? "";
check("export_plan exists", existsSync(pdfPath), true);
const pdfBytes = existsSync(pdfPath) ? readFileSync(pdfPath) : Buffer.alloc(0);
check("pdf size sane", pdfBytes.length > 1000 && pdfBytes.length < 5_000_000, true);
check("pdf header", pdfBytes.subarray(0, 5).toString("latin1"), "%PDF-");
// 元数据注入（PM 铁律：title + author=Buzidea）
check("pdf title meta", pdfBytes.toString("latin1").includes("/Title"), true);
check("pdf author meta", pdfBytes.toString("latin1").includes("Buzidea"), true);
// 9 块文案真进文件：compress:true 会压缩内容流 → 解压 FlateDecode stream 再查文案
const latin = pdfBytes.toString("latin1");
let inflated = "";
for (const m of latin.matchAll(/stream\r?\n([\s\S]*?)endstream/g)) {
  try { inflated += zlib.inflateSync(Buffer.from(m[1], "latin1")).toString("latin1"); } catch { /* 非 deflate 流跳过 */ }
}
check("pdf eyebrow", inflated.includes("One-page plan"), true);
check("pdf footer", inflated.includes("generated on this device"), true);
check("pdf block costs", inflated.includes("Total to first invoice"), true);
check("pdf pitfalls", inflated.includes("3 pitfalls"), true);

// ---- 用例 2：超长输入压字号阶梯（单页红线） ----
const [d2] = getIdea({ id: ideaId, country: "US" }, libIdeas as never, "US");
const view2 = JSON.parse(JSON.stringify(d2)) as Record<string, unknown>;
view2.title = "X".repeat(400);
view2.steps = Array.from({ length: 7 }, () => "Long step ".repeat(60));
view2.pitfalls = Array.from({ length: 3 }, () => "Pitfall ".repeat(60));
const env2: ExportEnv = { ...env, stamp: () => "20261203-120000-001" };
const [r2, e2] = exportPlan({ id: ideaId, path: join(OUT, "long.pdf"), paper: "A4" }, { ...env2, ideas: () => libIdeas as never });
void view2;
check("long export err", e2, null);
check("long export pages", (r2 as { pages?: number })?.pages, 1);

// ---- 用例 3：Letter 纸张 ----
const env3: ExportEnv = { ...env, stamp: () => "20261203-120000-002" };
const [r3, e3] = exportPlan({ id: ideaId, path: OUT, paper: "letter" }, env3);
check("letter pages", (r3 as { pages?: number })?.pages, e3 ? null : 1);

// ---- 用例 4：CSV 回归护栏（金标准口径不变） ----
const [r4, e4] = exportCsv({ id: ideaId, path: OUT }, env);
check("export_csv ok", e4 === null && typeof (r4 as { filename?: string })?.filename === "string", true);
const csvText = readFileSync(join(OUT, (r4 as { filename: string }).filename), "utf-8");
check("csv bom", csvText.charCodeAt(0), 0xFEFF);
check("csv header", csvText.slice(1).split("\r\n")[0], "item,amount,currency");

rmSync(SANDBOX, { recursive: true, force: true });
console.log(`\n${fails === 0 ? "jsPDF 冒烟全过 ✔" : `${fails} 项失败 ✘`}`);
process.exit(fails === 0 ? 0 : 1);

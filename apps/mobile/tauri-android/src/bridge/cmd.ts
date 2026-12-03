/**
 * bridge/cmd.ts — 手机版唯一命令出口（M2，PM 2026-12-02）。
 *
 * 契约：与桌面 web/bridge/cmd.ts（B-05）导出签名逐一同名同形（§2.4 冻结命令表），
 * 视图层零改动复用；实现从 IPC+sidecar 换成引擎 TS 直调（M1 与桌面 Python 引擎
 * 对拍全绿，32 项检查 0 不一致）。
 *
 * 副作用镜像桌面 main.py：diagnose 成功 → saveLastResult（F-02）；
 * export_plan 成功 → rememberExportDir（F-10，仅 plan 不含 csv）。
 * 裁剪：activate/licenseStatus/releaseSeat/logCrash/checkLibrary/applyDelta
 * 按手机版宪法恒空（无注册/无授权码/无账户，库随版本打包）。
 *
 * 导出落盘：引擎写内存缓冲（env.ts 虚拟 FS）→ 本层统一 invoke 落真实磁盘；
 * 落盘失败转 E_FS_READONLY（T-34 换文件夹语义，前端提示不变）。
 */
import { invoke } from "@tauri-apps/api/core";
// 引擎函数一律 eng 前缀：本文件的对外导出与 §2.4 命令同名（视图层零改动），
// 引擎原始绑定若不改名会与本文件导出构成非法 ESM 重声明（rollup 会静默改名掩盖）。
import { diagnose as engDiagnose, getIdea as engGetIdea } from "@engine/engine/orchestrate.ts";
import { loadLibrary } from "@engine/state/library.ts";
import {
  getState as engGetState, saveAnswers as engSaveAnswers, saveIdea as engSaveIdea,
  listSaved as engListSaved, compareIdeas as engCompareIdeas, clearSaved as engClearSaved,
  loadState, setSettings as engSetSettings, getSettings as engGetSettings,
  saveLastResult, rememberExportDir,
} from "@engine/state/store.ts";
import { exportCsv as engExportCsv, exportPlan as engExportPlan, type ExportEnv, type ExportFs } from "@engine/render/export.ts";
import { engineEnv, registerRealDir, initEngine, preloadStateFiles, flushNow } from "./env.ts";

export { initEngine, preloadStateFiles };
export interface EngineReady { appDataDir: string; exportDir: string }

/** 引擎懒初始化（首次命令调用时完成 loadLibrary 等同步装配）。 */
let lib: { ideas: Record<string, unknown>[]; source: unknown } | null = null;

function ensureLib() {
  if (!lib) {
    const env = engineEnv();
    const [ideas, source] = loadLibrary(env.fs as never, [env.paths.baselineReadonlyPath()!]);
    lib = { ideas: ideas as Record<string, unknown>[], source };
  }
  return lib;
}

function answersCountry(): string | null {
  const st = loadState(engineEnv() as never);
  const la = st.last_answers as Record<string, unknown> | null;
  return la && typeof la.country === "string" && la.country.trim()
    ? la.country.toUpperCase()
    : null;
}

function stamp(): string {
  // 与桌面 _stamp 同构：-YYYYMMDD-HHMMSS-毫3位（本地时间）
  const d = new Date();
  const p = (n: number, w = 2) => String(n).padStart(w, "0");
  return `${d.getFullYear()}${p(d.getMonth() + 1)}${p(d.getDate())}-${p(d.getHours())}${p(d.getMinutes())}${p(d.getSeconds())}-${p(d.getMilliseconds(), 3)}`;
}

/**
 * 引擎 [data, err] → §2.4 响应形状 {ok, data|error}；本层只放行成功值（桌面静默口径）。
 * 落盘保证：命令返回前 await flushNow()——引擎写操作是同步的（进虚拟 FS），
 * 本层负责在响应交回视图前把状态真正落盘。这样"答完题立即杀后台"也不丢：
 * 写命令本身已 await 落盘，无需等 300ms 防抖或页面卸载事件。
 */
async function call<T>(fn: () => [T | null, Record<string, unknown> | null]): Promise<T | null> {
  await readyOnce();
  const [data, err] = fn();
  await flushNow();
  if (err) return null;
  return data;
}

let ready: Promise<EngineReady> | null = null;
function readyOnce(): Promise<EngineReady> {
  if (!ready) {
    ready = (async () => {
      const sp = await initEngine();
      await preloadStateFiles();
      return sp;
    })();
  }
  return ready;
}

/* ============ §2.4 命令表（签名与桌面 cmd.ts 一致） ============ */

export const getState = () => call<Record<string, unknown>>(() => engGetState(engineEnv() as never));

export const saveAnswers = (answers: Record<string, unknown>) =>
  call(() => engSaveAnswers({ answers }, engineEnv() as never));

export const diagnose = (answers: Record<string, unknown>) =>
  call<{ ideas: unknown[]; checked: number; filtered: number }>(() => {
    const { ideas, source } = ensureLib();
    const env = engineEnv() as never;
    const [r] = engDiagnose({ answers }, ideas as never, source as never);
    saveLastResult(r, env); // F-02 契约（桌面 main.py _with_last_result 同构）
    return [r, null];
  });

export const getIdea = (id: string) =>
  call<Record<string, unknown>>(() => engGetIdea({ id }, ensureLib().ideas as never, answersCountry()));

export const saveIdea = (id: string) => call(() => engSaveIdea({ id }, engineEnv() as never));
export const listSaved = () => call<{ items: unknown[] }>(() => engListSaved(engineEnv() as never));
export const clearSaved = () => call(() => engClearSaved(engineEnv() as never));
export const compareIdeas = (ids: string[]) =>
  call<Record<string, unknown>>(() => engCompareIdeas({ ids }, engineEnv() as never));

export const getSettings = () => call<Record<string, unknown>>(() => engGetSettings(engineEnv() as never));
export const setSettings = (patch: Record<string, unknown>) =>
  call<Record<string, unknown>>(() => engSetSettings({ patch }, engineEnv() as never));

/* ---- 手机版裁剪命令（宪法：无注册/无授权码/无账户） ---- */
export const activate = async (_code: string) => null;
export const licenseStatus = async () => null;
export const releaseSeat = async () => null;
export const checkLibrary = async () => null;
export const applyDelta = async (_delta: Record<string, unknown>) => null;
export const logCrash = async (_code: string, _version: string) => null;

/* ---- 导出链路：内存缓冲 → invoke 落真实磁盘 ---- */

/** 虚拟 ExportFs：写进缓冲，sizeOf 即缓冲长度（handler 同步产出字节）。 */
function bufferedExportFs(): { fs: ExportFs; buffers: Map<string, Uint8Array | string> } {
  const buffers = new Map<string, Uint8Array | string>();
  const env = engineEnv();
  const fs: ExportFs = {
    exists: (p) => buffers.has(p) || env.fs.exists(p),
    isDir: (p) => env.fs.isDir(p),
    mkdir: (_p) => {}, // 目录由壳层（shell_paths）确保
    readJson: (p) => {
      const t = env.fs.read(p);
      if (!t) return null;
      try { return JSON.parse(t); } catch { return null; }
    },
    writeText: (p, t) => { buffers.set(p, t); return true; },
    writeBytes: (p, b) => { buffers.set(p, b); return true; },
    sizeOf: (p) => {
      const v = buffers.get(p);
      if (typeof v === "string") return new TextEncoder().encode(v).length;
      return v ? v.byteLength : null;
    },
  };
  return { fs, buffers };
}

async function flushBuffers(buffers: Map<string, Uint8Array | string>): Promise<boolean> {
  for (const [p, v] of buffers) {
    try {
      if (typeof v === "string") {
        await invoke("write_export_text", { path: p, text: v });
      } else {
        // 二进制走 base64（PDF ~100KB 级，IPC 开销可接受）
        let bin = "";
        for (const b of v) bin += String.fromCharCode(b);
        await invoke("write_export_bytes", { path: p, dataB64: btoa(bin) });
      }
    } catch {
      return false; // 落盘失败 → E_FS_READONLY（T-34 换文件夹）
    }
  }
  return true;
}

/** 导出命令公共壳：确保导出目录 → 同步引擎导出 → 落盘 → F-10 记目录。 */
async function exportCmd(
  payload: Record<string, unknown>,
  run: (env: ExportEnv) => [Record<string, unknown> | null, Record<string, unknown> | null],
): Promise<Record<string, unknown> | null> {
  const sp = await readyOnce();
  registerRealDir(sp.exportDir);
  const { fs, buffers } = bufferedExportFs();
  // jsPDF 按需加载（冷启动优化）：约 370KB 只在首次导出时进内存，主包不背
  const { makeJsPdfWriter } = await import("@engine/render/jspdf_writer.ts");
  const env: ExportEnv = {
    fs,
    pdf: makeJsPdfWriter(fs),
    ideas: () => ensureLib().ideas,
    answersCountry: () => answersCountry(),
    stamp,
    nowMs: () => performance.now(),
  };
  const [data, err] = run(env);
  if (err) return null; // 静默口径与桌面一致（视图层降级）
  const dir = String(payload.path ?? sp.exportDir);
  if (!(await flushBuffers(buffers))) return null;
  if (payload.path) rememberExportDir(dir, engineEnv() as never); // F-10 契约
  await flushNow(); // F-10 的 export_dir 记忆也要在返回前落盘
  return data;
}

export const exportPlan = (id: string, path: string, paper?: string) =>
  exportCmd(
    { id, path, paper },
    (env) => engExportPlan({ id, path, paper }, env) as [Record<string, unknown> | null, Record<string, unknown> | null],
  );

export const exportCsv = (id: string, path: string) =>
  exportCmd(
    { id, path },
    (env) => engExportCsv({ id, path }, env) as [Record<string, unknown> | null, Record<string, unknown> | null],
  );

/* ---- 壳层能力（非 §2.4，与桌面同名的 Tauri 命令层） ---- */

/** 手机版导出目录固定（壳层确保存在）；桌面是桌面\Buzidea，手机是应用外部文件目录。 */
export async function getDefaultExportDir(): Promise<string | null> {
  try {
    const sp = await readyOnce();
    return sp.exportDir || null;
  } catch {
    return null;
  }
}

export async function saveExportDialog(_f: string, _e: string[]): Promise<string | null> {
  return null; // 手机无另存框：导出固定落默认目录
}

export async function openFile(path: string): Promise<void> {
  if (!path) return;
  try { await invoke("open_file", { path }); } catch { /* 静默 */ }
}

export async function openExportFolder(path: string): Promise<void> {
  if (!path) return;
  try { await invoke("open_export_folder", { path }); } catch { /* 静默 */ }
}

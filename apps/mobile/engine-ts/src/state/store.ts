/**
 * state/store.ts — store.py 的 TS 移植（F-01/02/03/07/10 本地状态）。
 * state.json 结构 K-6 契约冻结；损坏静默重建；写盘原子；永不抛异常。
 * 文件系统由壳层注入（桌面=Node fs 沙箱对拍；手机=Tauri fs）。
 */

import { defaults, normalize, applyPatch, type SettingsEnv, defaultEnv } from "./settings.ts";
import { loadLibrary, type LibrarySource, type LibraryIdea } from "./library.ts";
import { overlay } from "../engine/zhpack.ts";
import { currencyFor, fmtSymbol, loadFx } from "../engine/money.ts";

export const STATE_V = 1;
export const DEFAULT_LIBRARY_VERSION = "2026.11";
export const SAVED_MAX = 500; // 存档上限（超出丢最旧，不弹提示）

export interface StorePaths {
  statePath(): string;
  ensureAppDirs(): void;
  currentLibraryPath(): string | null;
  baselineReadonlyPath(): string | null;
  fallbackIdeasPath(): string | null;
  licensePath(): string;
  allPaths(): Record<string, unknown>;
}

export interface StoreFs extends LibrarySource {
  exists(path: string): boolean;
  /** 路径是否为已存在的目录（F-10 记忆导出目录用；不可实现时返回 false）。 */
  isDir(path: string): boolean;
  readStateFile(path: string): string | null; // JSON 文本或 null
  writeStateFile(path: string, text: string): boolean; // 原子写由实现保证
  renameCorrupt(path: string): void; // 备份坏文件留档（不删除用户数据）
  getmtime(path: string): number | null;
}

export interface StoreEnv {
  paths: StorePaths;
  fs: StoreFs;
  settingsEnv?: SettingsEnv;
  /** 库回退链（BIZSPARK_LIBRARY_CURRENT / baseline / fallback 由壳层组装）。 */
  libraryChain(): string[];
  nowIso(): string;
  today(): string;
}

type State = Record<string, unknown>;
type SavedEntry = Record<string, unknown>;

export function defaultState(env: SettingsEnv = defaultEnv): State {
  return {
    v: STATE_V,
    first_run: true,
    last_answers: null,
    last_result: null,
    saved: [],
    settings: defaults(env),
    library_version: DEFAULT_LIBRARY_VERSION,
    library_ideas: 0,
    timeline: [],
    export_dir: null,
    last_library_check: null,
  };
}

/** 读 state.json；不存在→创建；损坏→静默重建（T-35）。永不抛异常。 */
export function loadState(env: StoreEnv): State {
  const path = env.paths.statePath();
  let raw: unknown;
  try {
    const text = env.fs.readStateFile(path);
    if (text === null) throw new Error("ENOENT");
    raw = JSON.parse(text);
    if (!raw || typeof raw !== "object" || Array.isArray(raw)) {
      return repair(env, path);
    }
  } catch {
    // 文件不存在 → 创建空状态；解析失败/不可读 → 静默重建
    let missing = false;
    try {
      missing = !env.fs.exists(path);
    } catch {
      missing = true;
    }
    if (missing) {
      const st = defaultState(env.settingsEnv ?? defaultEnv);
      try {
        env.paths.ensureAppDirs();
        atomicWriteJson(env, path, st);
      } catch {
        /* 写不了也照常返回内存态 */
      }
      return st;
    }
    return repair(env, path);
  }

  // 逐键补齐（老版本/被手改过也能用），非法结构一律回默认
  const st = defaultState(env.settingsEnv ?? defaultEnv);
  const rec = raw as State;
  for (const k of Object.keys(st)) {
    if (k in rec) (st as State)[k] = rec[k];
  }
  if (!Array.isArray(st.saved)) st.saved = [];
  st.saved = (st.saved as unknown[]).filter(
    (s): s is SavedEntry => !!s && typeof s === "object" && typeof (s as SavedEntry).id === "string",
  );
  if (!Array.isArray(st.timeline)) st.timeline = [];
  if (!(st.last_answers === null || (st.last_answers && typeof st.last_answers === "object" && !Array.isArray(st.last_answers)))) {
    st.last_answers = null;
  }
  if (!(st.last_result === null || (st.last_result && typeof st.last_result === "object" && !Array.isArray(st.last_result)))) {
    st.last_result = null;
  }
  st.settings = normalize(st.settings, env.settingsEnv ?? defaultEnv);
  if (typeof st.library_version !== "string" || !st.library_version) {
    st.library_version = DEFAULT_LIBRARY_VERSION;
  }
  if (!Number.isInteger(st.library_ideas)) st.library_ideas = 0;
  return st;
}

function repair(env: StoreEnv, path: string): State {
  try {
    env.fs.renameCorrupt(path);
  } catch {
    /* 留档失败不阻断 */
  }
  return defaultState(env.settingsEnv ?? defaultEnv);
}

function atomicWriteJson(env: StoreEnv, path: string, obj: unknown): void {
  env.paths.ensureAppDirs();
  env.fs.writeStateFile(path, JSON.stringify(obj, null, 2));
}

/** 原子写回；失败静默（状态写不了也不能阻断主链路）。返回 bool。 */
export function saveState(st: State, env: StoreEnv): boolean {
  try {
    atomicWriteJson(env, env.paths.statePath(), st);
    return true;
  } catch {
    return false;
  }
}

// ---------------------------------------------------------------- 库读取（只读）

let libCache: { path: string | null; mtime: number | null; ideas: LibraryIdea[] } = {
  path: null, mtime: null, ideas: [],
};

/** 读工作库（current 优先，回退内置只读副本）。带 mtime 缓存，永不写库。 */
export function loadIdeas(env: StoreEnv): LibraryIdea[] {
  for (const path of [env.paths.currentLibraryPath(), env.paths.baselineReadonlyPath()]) {
    if (!path) continue;
    const mtime = env.fs.getmtime(path);
    if (mtime === null) continue;
    if (libCache.path === path && libCache.mtime === mtime) return libCache.ideas;
    let parsed: unknown;
    try {
      const text = env.fs.read(path);
      if (text === null) continue;
      parsed = JSON.parse(text);
    } catch {
      continue;
    }
    const ideas = Array.isArray(parsed)
      ? (parsed as LibraryIdea[])
      : parsed && typeof parsed === "object" && Array.isArray((parsed as State).ideas)
        ? ((parsed as State).ideas as LibraryIdea[])
        : null;
    if (ideas && ideas.length) {
      libCache = { path, mtime, ideas };
      return ideas;
    }
  }
  // 最后兜底：D 预置 3 条（整库损坏）
  const fb = env.paths.fallbackIdeasPath();
  if (fb) {
    try {
      const text = env.fs.read(fb);
      if (text !== null) {
        const parsed = JSON.parse(text);
        const ideas = Array.isArray(parsed)
          ? parsed
          : parsed && typeof parsed === "object" && Array.isArray((parsed as State).ideas)
            ? ((parsed as State).ideas as LibraryIdea[])
            : [];
        return ideas as LibraryIdea[];
      }
    } catch {
      /* fallthrough */
    }
  }
  return [];
}

export function findIdea(ideaId: unknown, env: StoreEnv): LibraryIdea | null {
  for (const idea of loadIdeas(env)) {
    if (idea && typeof idea === "object" && idea.id === ideaId) return idea;
  }
  return null;
}

/** 给存档行/对比卡用的展示字段（金额来自库 + currency 覆盖，不写死售价）。 */
export function ideaCard(item: LibraryIdea, env: StoreEnv): { title: string; min_capital: string | null } {
  const shown = overlay(item);
  const title =
    typeof shown.title === "string" ? shown.title : String((item as LibraryIdea).id ?? "");
  const capital = (item as LibraryIdea).min_capital;
  let currency = "USD";
  const overridesRaw = (item as LibraryIdea).overrides;
  const overrides =
    overridesRaw && typeof overridesRaw === "object" && !Array.isArray(overridesRaw)
      ? (overridesRaw as Record<string, unknown>)
      : {};
  // 国家：问卷答案优先（与结果页/详情一致），缺省用设置里的国家
  let country: string | null = null;
  const st = loadState(env);
  const la = st.last_answers;
  if (la && typeof la === "object" && typeof (la as State).country === "string" && ((la as State).country as string).trim()) {
    country = ((la as State).country as string).trim().toUpperCase();
  }
  if (!country) {
    try {
      country = normalize(st.settings, env.settingsEnv ?? defaultEnv).country ?? null;
      if (!country) country = null;
    } catch {
      country = null;
    }
  }
  const ovCountry = country ? (overrides[country] as Record<string, unknown> | undefined) : undefined;
  if (ovCountry && typeof ovCountry === "object" && ovCountry.currency) {
    currency = String(ovCountry.currency);
  } else {
    currency = currencyFor(country, overrides);
  }
  let minCapital: string | null = null;
  if (typeof capital === "number" && Number.isFinite(capital)) {
    const amount = fmtSymbol(capital, currency, loadFx());
    minCapital = "From " + amount; // 手机版 en-US（zhpack.is_zh 恒 false）
  }
  return { title, min_capital: minCapital };
}

// ---------------------------------------------------------------- §2.4 handlers

/** §2.4 get_state（手机版裁剪：无 license 检查/无 merge 建库，库由打包资源注入）。 */
export function getState(env: StoreEnv): [Record<string, unknown>, null] {
  const st = loadState(env);
  const ideas = loadIdeas(env);
  const settings = normalize(st.settings, env.settingsEnv ?? defaultEnv);
  const libraryVersion = st.library_version as string;
  const ideasCount = ideas.length || (st.library_ideas as number);
  return [
    {
      saved_count: (st.saved as SavedEntry[]).length,
      saved: st.saved,
      last_answers: st.last_answers,
      last_result: st.last_result,
      settings,
      export_dir: st.export_dir || settings.export_dir,
      library_version: libraryVersion,
      library_ideas: ideasCount,
      library: { version: libraryVersion, ideas: ideasCount, industries: 26, countries: 6 },
      // 手机版裁剪授权模块，字段保留契约形状恒为 "none"（桌面版=有 license 文件才 activated）
      license_state: "none",
      first_run: Boolean(st.first_run ?? true),
      timeline: st.timeline ?? [],
      fx: loadFx(),
      paths: env.paths.allPaths(),
    },
    null,
  ];
}

/** §2.4 save_answers：5 题答案落 last_answers（逐题增量合并，仅本地缓存）。 */
export function saveAnswers(payload: unknown, env: StoreEnv): [Record<string, unknown>, null] {
  const st = loadState(env);
  let incoming: State | null = null;
  if (payload && typeof payload === "object" && !Array.isArray(payload)) {
    const p = payload as State;
    incoming = p.answers && typeof p.answers === "object" && !Array.isArray(p.answers)
      ? (p.answers as State)
      : p;
  }
  const merged: State = st.last_answers && typeof st.last_answers === "object" ? { ...(st.last_answers as State) } : {};
  if (incoming) {
    for (const [k, v] of Object.entries(incoming)) {
      if (k === "answers") continue;
      const isScalar = ["string", "number", "boolean"].includes(typeof v);
      const isStrList = Array.isArray(v) && (v as unknown[]).every((x) => typeof x === "string");
      if (isScalar || isStrList) merged[k] = v;
    }
  }
  st.last_answers = Object.keys(merged).length ? merged : null;
  st.first_run = false; // 用户已开始使用，首启标记落定
  saveState(st, env);
  return [{ ok: true }, null];
}

/** F-02：缓存上一轮诊断结果（超时兜底用）。非 §2.4 cmd，内部调用。 */
export function saveLastResult(result: unknown, env: StoreEnv): void {
  if (!result || typeof result !== "object" || Array.isArray(result)) return;
  const r = result as State;
  const st = loadState(env);
  st.last_result = {
    ideas: Array.isArray(r.ideas) ? r.ideas : [],
    checked: typeof r.checked === "number" ? r.checked : 0,
    filtered: typeof r.filtered === "number" ? r.filtered : 0,
    cached_at: env.nowIso(),
  };
  saveState(st, env);
}

/** F07 步骤 1：存档追加；同 id 去重，不覆盖时间（幂等）。 */
export function saveIdea(payload: unknown, env: StoreEnv): [Record<string, unknown> | null, Record<string, unknown> | null] {
  let ideaId: unknown = null;
  if (payload && typeof payload === "object" && !Array.isArray(payload)) {
    ideaId = (payload as State).id;
  }
  if (typeof ideaId !== "string" || !ideaId) {
    return [null, { code: "E_BAD_REQUEST", message: "id is required", recoverable: true }];
  }
  const st = loadState(env);
  const saved = st.saved as SavedEntry[];
  if (saved.some((s) => s.id === ideaId)) {
    return [{ ok: true, duplicate: true, count: saved.length }, null];
  }
  const item = findIdea(ideaId, env) ?? { id: ideaId };
  const card = ideaCard(item, env);
  const entry: SavedEntry = { id: ideaId, saved_at: env.today(), match_pct: null, min_capital: card.min_capital, title: card.title };
  const match = (payload as State).match_pct;
  if (typeof match === "number" && Number.isFinite(match)) entry.match_pct = Math.trunc(match);
  saved.push(entry);
  if (saved.length > SAVED_MAX) st.saved = saved.slice(saved.length - SAVED_MAX);
  saveState(st, env);
  return [{ ok: true, count: (st.saved as SavedEntry[]).length }, null];
}

/** F07 步骤 2：按 saved_at 倒序（同日保持插入序）。retire 的仍返回。 */
export function listSaved(env: StoreEnv): [Record<string, unknown>, null] {
  const st = loadState(env);
  const items = [...(st.saved as SavedEntry[])];
  // Python sort 稳定 + reverse=True：等价于按 key 降序、同键保持原序
  items.sort((a, b) => (String(b.saved_at ?? "") < String(a.saved_at ?? "") ? -1 : String(b.saved_at ?? "") > String(a.saved_at ?? "") ? 1 : 0));
  // 标题按当前 locale 重算；库内还在的用覆盖口径重算，已 retire/删除的保留存量标题
  for (const it of items) {
    const libItem = findIdea(it.id, env);
    if (libItem !== null) {
      const card = ideaCard(libItem, env);
      it.title = card.title;
      if (it.min_capital === null || it.min_capital === undefined) it.min_capital = card.min_capital;
    } else if (!it.title || it.min_capital === null || it.min_capital === undefined) {
      const card = ideaCard({ id: it.id }, env);
      it.title = it.title || card.title;
      if (it.min_capital === null || it.min_capital === undefined) it.min_capital = card.min_capital;
    }
  }
  return [{ items }, null];
}

/** F07 步骤 2：清空（二次确认由视图层负责，本层幂等）。 */
export function clearSaved(env: StoreEnv): [Record<string, unknown>, null] {
  const st = loadState(env);
  st.saved = [];
  saveState(st, env);
  return [{ ok: true, count: 0 }, null];
}

function hoursLabel(idea: LibraryIdea): string {
  return (
    { "<10": "Under 10 h/wk", "10-25": "10–25 h/wk", full: "Full-time" }[
      idea.hours_per_week as string
    ] ?? "—"
  );
}

function paybackLabel(idea: LibraryIdea): string {
  const days = idea.payback_days;
  return typeof days === "number" && Number.isFinite(days) ? `~${Math.trunc(days)} days` : "—";
}

function costLabel(idea: LibraryIdea, env: StoreEnv): string {
  const card = ideaCard(idea, env);
  return card.min_capital || "—";
}

/** F07 步骤 4/5：只返三项（起步成本/每周时间/回本天数）+ 标题，不返评分/权重。 */
export function compareIdeas(payload: unknown, env: StoreEnv): [Record<string, unknown> | null, Record<string, unknown> | null] {
  let ids: unknown = null;
  if (payload && typeof payload === "object" && !Array.isArray(payload)) {
    ids = (payload as State).ids;
  }
  if (!Array.isArray(ids) || ids.length < 2) {
    return [null, { code: "E_BAD_REQUEST", message: "ids needs 2 items", recoverable: true }];
  }
  const sides: Record<string, unknown> = {};
  for (const [side, ideaId] of [["left", ids[0]], ["right", ids[1]]] as const) {
    const idea = findIdea(ideaId, env);
    if (idea === null) {
      return [null, { code: "E_IDEA_NOT_FOUND", message: String(ideaId), recoverable: true }];
    }
    sides[side] = {
      title: (idea.title as string) || String(ideaId),
      cost: costLabel(idea, env),
      hours: hoursLabel(idea),
      payback: paybackLabel(idea),
    };
  }
  return [sides, null];
}

/** F-10：导出成功后记住目录（下次默认带上）。非 §2.4 cmd，内部调用。 */
export function rememberExportDir(path: unknown, env: StoreEnv): void {
  if (typeof path !== "string" || !path.trim()) return;
  // Python 语义：path 是目录用原值，是文件取其目录
  let directory = path;
  try {
    if (!env.fs.isDir(path)) {
      const stripped = path.replace(/[\\/][^\\/]+$/, "");
      if (stripped) directory = stripped;
    }
  } catch {
    /* 探测失败保持原值 */
  }
  const st = loadState(env);
  st.export_dir = directory;
  st.settings = applyPatch(st.settings, { export_dir: directory }, env.settingsEnv ?? defaultEnv);
  saveState(st, env);
}

/** §2.4 set_settings：写 6 项；非法键/非法值静默忽略（F11 步骤 1）。 */
export function setSettings(payload: unknown, env: StoreEnv): [Record<string, unknown>, null] {
  let patch: State | null = null;
  if (payload && typeof payload === "object" && !Array.isArray(payload)) {
    const p = payload as State;
    patch = p.patch && typeof p.patch === "object" && !Array.isArray(p.patch) ? (p.patch as State) : p;
  }
  if (!patch || typeof patch !== "object") patch = {};
  const st = loadState(env);
  const sEnv = env.settingsEnv ?? defaultEnv;
  st.settings = applyPatch(st.settings, patch, sEnv);
  if (typeof patch.export_dir === "string" && (patch.export_dir as string).trim()) {
    st.export_dir = (patch.export_dir as string).trim(); // F-10
  }
  saveState(st, env);
  return [normalize(st.settings, sEnv), null];
}

/** §2.4 get_settings：读 6 项（缺失/非法值补齐为默认）；export_dir 记忆优先。 */
export function getSettings(env: StoreEnv): [Record<string, unknown>, null] {
  const st = loadState(env);
  const sEnv = env.settingsEnv ?? defaultEnv;
  const cfg = normalize(st.settings, sEnv) as Record<string, unknown>;
  if (typeof st.export_dir === "string" && st.export_dir) cfg.export_dir = st.export_dir;
  return [cfg, null];
}

/**
 * engine/score.ts — score.py 的 TS 移植（C-04/C-05 八维打分 + 已看降权 + 排序 + match_pct）
 * 铁律：
 * - 权重写死为常量，不给用户调、不写进设置、不暴露给前端
 * - 趋势新鲜度锁死 5%（V-08 从数据侧再兜一层）
 * - 排序三级 tiebreak 保证同答案重跑完全一致
 */

import { ASSET_SKILL_HINTS } from "./quiz.ts";

// 8 维权重（分派表写死）：资金20 / 技能资源20 / 时间15 / 风险15 / 回本10 / 渠道10 / 趋势5 / 复购5
export const WEIGHTS: Record<string, number> = {
  capital: 0.20,
  skills_resources: 0.20,
  time: 0.15,
  risk: 0.15,
  payback: 0.10,
  channel: 0.10,
  trend: 0.05, // 锁死，勿动
  recurring: 0.05,
};
export const SEEN_FACTOR = 0.85; // 已看降权（C-05）

// 资金档区间（USD），打分用；10k+ 上界按两倍衰减终点
const CAPITAL_RANGE: Record<string, [number, number]> = {
  "<500": [0, 500], "500-2k": [500, 2000], "2k-10k": [2000, 10000], "10k+": [10000, 20000],
};
// 时间/风险档的相邻距离分
const ADJ: Record<number, number> = { 0: 1.0, 1: 0.6, 2: 0.3 };
const RISK_MAP: Record<string, string> = { no_impact: "low", small_loss: "medium", can_absorb: "high" };
const RISK_ORDER = ["low", "medium", "high"];
// wave 新旧序（1 旧 → 5 新）；maturity 加成
const WAVE_RANK: Record<string, number> = {
  "mobile-internet": 1, "digital-product": 2, "local-service": 2,
  "ai-llm": 3, "ai-agent": 4, "bi-agent": 5,
};
const MATURITY_FACTOR: Record<string, number> = {
  emerging: 1.0, growing: 0.9, mature: 0.5, saturated: 0.0,
};
// 渠道按国家可得性（仅用于打分，不展示）
export const CHANNELS_BY_COUNTRY: Record<string, string[]> = {
  US: ["google-maps", "nextdoor", "thumbtack", "etsy", "shopify", "facebook", "referral", "local-groups", "chamber", "walk-in"],
  CA: ["google-maps", "nextdoor", "etsy", "shopify", "facebook", "referral", "local-groups", "walk-in"],
  UK: ["google-maps", "thumbtack", "etsy", "shopify", "facebook", "whatsapp", "referral", "local-groups", "walk-in"],
  AU: ["google-maps", "nextdoor", "etsy", "shopify", "facebook", "referral", "local-groups", "walk-in"],
  SG: ["google-maps", "shopify", "facebook", "whatsapp", "referral", "local-groups", "walk-in", "chamber"],
  PH: ["google-maps", "etsy", "shopify", "facebook", "whatsapp", "referral", "local-groups", "walk-in"],
};

const HOURS_ORDER = ["<10", "10-25", "full"];

type Idea = Record<string, unknown>;
type Answers = Record<string, unknown>;

function num(v: unknown): v is number {
  return typeof v === "number" && Number.isFinite(v);
}

export function capitalScore(idea: Idea, answers: Answers): number {
  const tier = (answers.capital as string) ?? "<500";
  const [lo, hi] = CAPITAL_RANGE[tier] ?? [0, 500];
  const cap = idea.min_capital;
  if (!num(cap) || cap < 0) return 0.0;
  if (cap <= hi) return 1.0;
  // 越界向上线性衰减：hi → 1.0，2×hi → 0.0
  return cap < 2 * hi ? Math.max(0.0, 1.0 - (cap - hi) / (hi - lo + 1 || 1)) : 0.0;
}

export function skillsAssetsScore(idea: Idea, answers: Answers): number {
  const userSkills = new Set<string>();
  for (const a of (answers.assets as string[]) ?? []) {
    for (const s of ASSET_SKILL_HINTS[a] ?? []) userSkills.add(s);
  }
  const userAssets = new Set<string>((answers.assets as string[]) ?? []);

  const rawSkills = idea.skills_needed;
  const skills = Array.isArray(rawSkills) ? (rawSkills as string[]) : [];
  const s =
    skills.length === 0 || skills.includes("none")
      ? 1.0
      : skills.filter((x) => userSkills.has(x)).length / skills.length;
  const rawAssets = idea.assets_needed;
  const assets = Array.isArray(rawAssets) ? (rawAssets as string[]) : [];
  const a =
    assets.length === 0 || assets.includes("none")
      ? 1.0
      : assets.filter((x) => userAssets.has(x)).length / assets.length;
  return (s + a) / 2.0;
}

export function timeScore(idea: Idea, answers: Answers): number {
  const h = idea.hours_per_week;
  if (typeof h !== "string" || !HOURS_ORDER.includes(h)) return 0.0;
  const d = Math.abs(HOURS_ORDER.indexOf(h) - HOURS_ORDER.indexOf((answers.hours as string) ?? "<10"));
  return ADJ[d] ?? 0.3;
}

export function riskScore(idea: Idea, answers: Answers): number {
  const userLevel = RISK_MAP[(answers.risk as string) ?? "no_impact"] ?? "low";
  const lv = idea.risk_level;
  if (typeof lv !== "string" || !RISK_ORDER.includes(lv)) return 0.0;
  const d = Math.abs(RISK_ORDER.indexOf(lv) - RISK_ORDER.indexOf(userLevel));
  return d === 0 ? 1.0 : d === 1 ? 0.6 : 0.3;
}

export function paybackScore(idea: Idea): number {
  const d = idea.payback_days;
  if (!num(d) || d < 1) return 0.0;
  if (d <= 30) return 1.0;
  if (d <= 90) return 0.7;
  if (d <= 180) return 0.4;
  return 0.2;
}

export function channelScore(idea: Idea, answers: Answers): number {
  const raw = idea.channel_ids;
  const chans = Array.isArray(raw) ? (raw as string[]) : [];
  if (chans.length === 0) return 0.0;
  const avail = new Set(CHANNELS_BY_COUNTRY[(answers.country as string) ?? "US"] ?? []);
  return chans.filter((c) => avail.has(c)).length / chans.length;
}

/** 趋势新鲜度（权重锁死 5%）：wave 越新越高；maturity 加权，saturated 记 0。 */
export function trendScore(idea: Idea): number {
  const wave = (WAVE_RANK[idea.wave as string] ?? 1) / 5.0;
  const mat = MATURITY_FACTOR[(idea.maturity as string) ?? "mature"] ?? 0.5;
  return wave * 0.5 + wave * mat * 0.5;
}

export function recurringScore(idea: Idea): number {
  return idea.recurring === true ? 1.0 : 0.5;
}

/**
 * Neumaier 补偿求和 —— 与 CPython 3.12+ 内置 sum() 的浮点实现逐位一致。
 * 桌面版 Python 引擎用 sum() 累加八维加权分，普通累加会有 1 ulp 差，对拍必须逐位一致。
 */
function neumaierSum(values: number[]): number {
  let sum = 0;
  let c = 0;
  for (const x of values) {
    const t = sum + x;
    if (Math.abs(sum) >= Math.abs(x)) c += (sum - t) + x;
    else c += (x - t) + sum;
    sum = t;
  }
  return sum + c;
}

/** 返回 0–1 的总分（未乘已看降权）。 */
export function scoreIdea(idea: Idea, answers: Answers): number {
  const parts: Record<string, number> = {
    capital: capitalScore(idea, answers),
    skills_resources: skillsAssetsScore(idea, answers),
    time: timeScore(idea, answers),
    risk: riskScore(idea, answers),
    payback: paybackScore(idea),
    channel: channelScore(idea, answers),
    trend: trendScore(idea),
    recurring: recurringScore(idea),
  };
  return neumaierSum(Object.keys(WEIGHTS).map((k) => (parts[k] ?? 0) * (WEIGHTS[k] ?? 0)));
}

export type Scored = [number, Idea];

/** 排序：总分降序 → payback_days 升序 → id 字典序（保证可重复）。 */
export function rankIdeas(scored: Scored[]): Scored[] {
  return [...scored].sort((a, b) => {
    if (a[0] !== b[0]) return b[0] - a[0];
    const pa = num(a[1].payback_days) ? (a[1].payback_days as number) : 10 ** 9;
    const pb = num(b[1].payback_days) ? (b[1].payback_days as number) : 10 ** 9;
    if (pa !== pb) return pa - pb;
    return String(a[1].id ?? "") < String(b[1].id ?? "") ? -1 : String(a[1].id ?? "") > String(b[1].id ?? "") ? 1 : 0;
  });
}

/** Python round() 的银行家舍入（保证与桌面版逐位一致）。x ≥ 0。 */
function roundHalfEven(x: number): number {
  const f = Math.floor(x);
  const diff = x - f;
  if (diff > 0.5) return f + 1;
  if (diff < 0.5) return f;
  return f % 2 === 0 ? f : f + 1;
}

/** 总分线性映射到 60–99 整数，仅展示用（不暴露权重）。 */
export function matchPct(total: number): number {
  const t = Math.max(0.0, Math.min(1.0, total));
  return 60 + roundHalfEven(t * 39);
}

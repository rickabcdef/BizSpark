/**
 * engine/why.ts — why.py 的 TS 移植（C-06 Why 文案 + 3 标签）
 * 规则：why 必须引用答案里的具体词；模板池按命中维度分 6 组；
 *       禁止出现 algorithm/AI/score 等词（触发即回退安全模板）；
 *       tags 恰好 3 个：起步成本 / 时间 / 线上或本地（复购型则给复购标签）。
 */

import { CAPITAL_LABELS, HOURS_LABELS, COUNTRY_NAMES, ASSET_NAMES } from "./quiz.ts";
import { FORBIDDEN, WHY_POOLS, FORBIDDEN_SAFE_FALLBACK } from "./why_pools.ts";
import { fmtSymbol, localizeText } from "./money.ts";

type Idea = Record<string, unknown>;
type Answers = Record<string, unknown>;

function containsForbidden(text: string): boolean {
  const t = " " + text.toLowerCase() + " ";
  return FORBIDDEN.some((f) => t.includes(f));
}

/** 按命中维度选模板组：取权重贡献最高的维度映射到池。 */
export function pickPool(dimScores: Record<string, number> | null): string {
  if (!dimScores || Object.keys(dimScores).length === 0) return "general";
  let best = "general";
  let bestV = -Infinity;
  // Python max() 对并列键取"先出现的键"，Object.keys 插入序一致
  for (const [k, v] of Object.entries(dimScores)) {
    if (v > bestV) {
      bestV = v;
      best = k;
    }
  }
  const map: Record<string, string> = {
    capital: "capital_time", time: "capital_time",
    skills_resources: "local_assets", channel: "local_assets",
    payback: "payback", risk: "payback",
    trend: "online_laptop", recurring: "recurring",
  };
  return map[best] ?? "general";
}

function fill(tpl: string, ctx: Record<string, string>): string {
  return tpl.replace(/\{(\w+)\}/g, (_m, k) => ctx[k] ?? "");
}

export function buildWhy(
  idea: Idea,
  answers: Answers,
  dimScores: Record<string, number>,
  currency: string,
  fx?: Record<string, number> | null,
): string {
  const capRaw = CAPITAL_LABELS[(answers.capital as string) ?? "<500"] ?? "a small budget";
  const ctx: Record<string, string> = {
    capital: localizeText(capRaw, currency, fx ?? undefined),
    hours: HOURS_LABELS[(answers.hours as string) ?? "<10"] ?? "a few hours a week",
    country: COUNTRY_NAMES[(answers.country as string) ?? "US"] ?? "your area",
    assets_list:
      ((answers.assets as string[]) ?? []).map((a) => ASSET_NAMES[a] ?? a).join(", ") ||
      "what you already have",
    payback_days: String(idea.payback_days ?? 60),
  };
  const pool = (WHY_POOLS[pickPool(dimScores)] ?? WHY_POOLS.general)!;
  for (const tpl of pool) {
    const text = fill(tpl, ctx);
    if (!containsForbidden(text)) return text;
  }
  return fill(FORBIDDEN_SAFE_FALLBACK, ctx);
}

/** tags 恰好 3 个：起步成本 / 时间 / 线上或本地（复购型则给复购标签）。 */
export function buildTags(idea: Idea, currency: string, fx?: Record<string, number> | null): string[] {
  const cap = idea.min_capital;
  const capTag =
    typeof cap === "number" && Number.isFinite(cap) && cap > 0
      ? "From " + fmtSymbol(cap, currency || "USD", fx ?? undefined)
      : "Low startup cost";
  const h = idea.hours_per_week;
  const timeTag =
    ({ "<10": "<10 h/wk", "10-25": "10–25 h/wk", full: "Full-time" } as Record<string, string>)[
      h as string
    ] ?? "Flexible hours";
  let third: string;
  if (idea.recurring === true) {
    third = "Monthly repeat";
  } else {
    third =
      ({ online: "Online", offline: "Local", hybrid: "Online + local" } as Record<string, string>)[
        idea.online_or_offline as string
      ] ?? "Online";
  }
  return [capTag, timeTag, third];
}

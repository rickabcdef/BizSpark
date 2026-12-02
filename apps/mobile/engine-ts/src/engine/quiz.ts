/**
 * engine/quiz.ts — quiz.py 的 TS 移植（引擎移植 M1 第 1 个模块）
 * 金标准：golden/engine_golden.jsonl 的 diagnose 响应（normalized/fell_back 契约）。
 * 铁律：与 Python 版逐行为等价语义——非法值静默回退，绝不抛错（T-09/F13）。
 */

export const COUNTRIES = ["US", "CA", "UK", "AU", "SG", "PH"] as const;
export const CAPITAL_TIERS = ["<500", "500-2k", "2k-10k", "10k+"] as const;
export const HOURS_TIERS = ["<10", "10-25", "full"] as const;
export const ASSET_ENUM = ["car", "kitchen", "laptop", "design", "coding", "spare_room", "local_network"] as const;
export const RISK_ENUM = ["no_impact", "small_loss", "can_absorb"] as const;

export const CAPITAL_LABELS: Record<string, string> = {
  "<500": "under $500", "500-2k": "$500–$2,000", "2k-10k": "$2,000–$10,000", "10k+": "$10,000+",
};
export const HOURS_LABELS: Record<string, string> = {
  "<10": "under 10 hours a week", "10-25": "10–25 hours a week", "full": "full-time hours",
};
export const COUNTRY_NAMES: Record<string, string> = {
  US: "the United States", CA: "Canada", UK: "the United Kingdom",
  AU: "Australia", SG: "Singapore", PH: "the Philippines",
};
export const ASSET_NAMES: Record<string, string> = {
  car: "a car", kitchen: "a kitchen", laptop: "a laptop", design: "design skills",
  coding: "basic coding", spare_room: "a spare room", local_network: "a local network",
};
/** 用户资产 → 隐含技能（§F03 步骤 3） */
export const ASSET_SKILL_HINTS: Record<string, string[]> = {
  design: ["design"], coding: ["coding"], kitchen: ["cooking"],
  car: ["driving"], spare_room: ["handyman"], local_network: ["sales"],
  laptop: ["writing", "basic_english"],
};

export type QuizAnswers = {
  country: string; capital: string; hours: string;
  assets: string[]; risk: string;
};

function inEnum(value: unknown, e: readonly string[], fallback: string): string {
  return typeof value === "string" && (e as readonly string[]).includes(value) ? value : fallback;
}

/** 校验并规范化 QuizAnswers。返回 (normalized, fell_back)。payload 可为答案本身或 {answers:{...}}。 */
export function validateAnswers(payload: unknown): [QuizAnswers, string[]] {
  let p = payload as Record<string, unknown> | null;
  if (p && typeof p === "object" && p.answers && typeof p.answers === "object") {
    p = p.answers as Record<string, unknown>;
  }
  if (!p || typeof p !== "object") p = {};

  const fell_back: string[] = [];
  const country = inEnum(p.country, COUNTRIES, "US");
  if (country !== p.country) fell_back.push("country");
  const capital = inEnum(p.capital, CAPITAL_TIERS, "<500");
  if (capital !== p.capital) fell_back.push("capital");
  const hours = inEnum(p.hours, HOURS_TIERS, "<10");
  if (hours !== p.hours) fell_back.push("hours");
  const risk = inEnum(p.risk, RISK_ENUM, "no_impact");
  if (risk !== p.risk) fell_back.push("risk");

  const rawAssets = p.assets;
  let rawList: unknown[] = [];
  if (!Array.isArray(rawAssets)) {
    // Python 契约：raw_assets is not None 时记回退（空字符串也算非法）
    if (rawAssets !== undefined && rawAssets !== null) fell_back.push("assets");
  } else {
    rawList = rawAssets;
  }
  const assets: string[] = [];
  for (const a of rawList) {
    if (typeof a === "string" && (ASSET_ENUM as readonly string[]).includes(a) && !assets.includes(a)) {
      assets.push(a);
    } else if (a !== null && a !== undefined && a !== "") {
      fell_back.push("assets");
    }
  }
  const normalized: QuizAnswers = { country, capital, hours, assets, risk };
  return [normalized, [...new Set(fell_back)].sort()];
}

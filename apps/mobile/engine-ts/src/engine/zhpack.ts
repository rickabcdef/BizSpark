/**
 * engine/zhpack.ts — zhpack.py 的手机版移植（en-US 定稿）。
 * 老板决策：手机版面向美国用户，界面/文案沿用 en-US，中文包不进手机。
 * 非 zh 路径在桌面版即恒等透传（overlay/apply_cost_labels 原样返回），
 * 故此处按 en 契约实现，行为与桌面版缺省路径逐位一致。
 */

import { CAPITAL_LABELS, HOURS_LABELS, COUNTRY_NAMES, ASSET_NAMES } from "./quiz.ts";
import { WHY_POOLS, FORBIDDEN_SAFE_FALLBACK } from "./why_pools.ts";

export function isZh(): boolean {
  return false; // 手机版定稿 en-US
}

export function currentLocale(): string {
  return "en-US";
}

export function answerLabels() {
  return {
    capMap: CAPITAL_LABELS,
    hrsMap: HOURS_LABELS,
    ctyMap: COUNTRY_NAMES,
    astMap: ASSET_NAMES,
    pools: WHY_POOLS,
    safeFb: FORBIDDEN_SAFE_FALLBACK,
  };
}

/** 非 zh 即恒等透传（桌面版契约）。 */
export function overlay<T>(idea: T): T {
  return idea;
}

/** 非 zh 即恒等透传（桌面版契约）。 */
export function applyCostLabels<T>(idea: unknown, costs: T): T {
  return costs;
}

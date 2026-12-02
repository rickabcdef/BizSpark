/**
 * engine/filter.ts — filter.py 的 TS 移植（C-03 硬过滤，§F03 步骤 2）
 * 铁律：资金/时间档向上兼容不向下；saturated 标记不剔除；
 *       每条 idea 的缺失/非法字段按"不满足"处理（跳过该条，不中断）。
 */

export const CAPITAL_ALLOWED: Record<string, string[]> = {
  "<500": ["<500"],
  "500-2k": ["<500", "500-2k"],
  "2k-10k": ["<500", "500-2k", "2k-10k"],
  "10k+": ["<500", "500-2k", "2k-10k", "10k+"],
};
export const HOURS_ALLOWED: Record<string, string[]> = {
  "<10": ["<10"],
  "10-25": ["<10", "10-25"],
  full: ["<10", "10-25", "full"],
};
/** 降级放宽时间档（只放宽一次，F03 步骤 8） */
export const HOURS_RELAX_NEXT: Record<string, string | null> = {
  "<10": "10-25", "10-25": "full", full: null,
};

export type KeptEntry = { idea: Record<string, unknown>; saturated: boolean };

export function hardFilter(
  ideas: unknown[],
  answers: Record<string, unknown>,
): [KeptEntry[], number] {
  const country = typeof answers.country === "string" ? answers.country : "US";
  const capitalOk = CAPITAL_ALLOWED[answers.capital as string] ?? CAPITAL_ALLOWED["<500"]!;
  const hoursOk = HOURS_ALLOWED[answers.hours as string] ?? HOURS_ALLOWED["<10"]!;

  const kept: KeptEntry[] = [];
  let saturated = 0;
  for (const raw of ideas) {
    if (!raw || typeof raw !== "object" || Array.isArray(raw)) continue;
    const idea = raw as Record<string, unknown>;
    if ((idea.status ?? "active") !== "active") continue;
    if (!capitalOk.includes(idea.capital_tier as string)) continue;
    if (!hoursOk.includes(idea.hours_per_week as string)) continue;
    const countries = idea.countries;
    if (!Array.isArray(countries) || !countries.includes(country)) continue;
    const legalBlocks = idea.legal_blocks ?? [];
    if (Array.isArray(legalBlocks) && legalBlocks.includes(country)) continue;
    if (idea.maturity === "saturated") {
      kept.push({ idea, saturated: true });
      saturated += 1;
    } else {
      kept.push({ idea, saturated: false });
    }
  }
  return [kept, saturated];
}

/** 降级：时间档放宽一次。full 不再放宽，返回 null。 */
export function relaxHours(answers: Record<string, unknown>): Record<string, unknown> | null {
  const nxt = HOURS_RELAX_NEXT[answers.hours as string];
  if (nxt === undefined || nxt === null) return null;
  return { ...answers, hours: nxt };
}

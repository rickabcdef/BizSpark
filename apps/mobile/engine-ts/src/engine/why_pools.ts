/**
 * engine/why_pools.ts — why.py 的模板池与禁词（6 组模板池 + 3 标签规则）。
 * 独立成文件是为了 zhpack ↔ why 无环依赖（与桌面版 why.py/zhpack.py 同构）。
 */

// 禁词守卫（大小写不敏感；why 文案绝不出现）
export const FORBIDDEN = ["algorithm", " ai ", "ai-", "score", "recommended by", "based on intelligent", "智能"];

// 6 组模板池：按命中维度取最强两维决定组别；占位符用答案具体词填充
export const WHY_POOLS: Record<string, string[]> = {
  capital_time: [
    "Low money and {hours} — {capital} is all it takes to get going.",
    "Fits {capital} and {hours}: you can start without touching savings.",
    "Lean budget, light schedule — this one matches both at once.",
  ],
  local_assets: [
    "You have {assets_list} and a fixed local area — the highest-margin match in your city.",
    "{assets_list} plus your local network is exactly what this one runs on.",
    "This works street-by-street, and {assets_list} is all the gear you need.",
  ],
  payback: [
    "Most people covering costs within weeks — {payback_days} days here is realistic with {hours}.",
    "Quick payback: about {payback_days} days before this pays for itself.",
  ],
  online_laptop: [
    "Runs online with {assets_list} and {hours} — start this week from your kitchen table.",
    "No shop, no stock: {assets_list} is enough to serve your first paying customers.",
  ],
  recurring: [
    "Repeat monthly income — one client here tends to stay, which fits {hours} nicely.",
    "Clients come back every month, so the hours you put in keep paying off.",
  ],
  general: [
    "Matches {capital}, {hours}, and what you already have ({assets_list}) in {country}.",
    "A straightforward fit for your budget and schedule in {country}.",
  ],
};

export const FORBIDDEN_SAFE_FALLBACK = "Fits {capital} and {hours} with what you already have in {country}.";

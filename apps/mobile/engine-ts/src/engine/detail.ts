/**
 * engine/detail.ts — detail.py 的 TS 移植（C-10 IdeaDetail 装配）
 * 规则：CountryOverride 按 id 挂变体，覆盖存在即用、缺失回退主条目；
 *       currency 仅影响成本展示符号，不改 min_capital 数值口径（内部统一 USD）；
 *       三个派生字段：cost_total / cost_rows / payback_hint；
 *       T-32 运行期兜底：恰好 7 steps / 3 pitfalls、超长截断、绝不出现空值。
 */

import { loadFx, currencyFor, fmtCode, localizeText } from "./money.ts";
import { overlay, applyCostLabels } from "./zhpack.ts";

const OVERRIDE_FIELDS = ["currency", "first_customers", "compliance_note"] as const;

// T-32 兜底——详情页与 PDF 文案统一（兜底句/上限与渲染层一致）
export const MAX_TEXT = 220;
export const MAX_LINE = 120;
export const FALLBACK_PITFALL = "Double-check local rules and your numbers before you spend money.";
export const FALLBACK_STEP = "Review what you have set up so far, then take the next small step.";
export const FALLBACK_CHANNEL = "Ask people in your area directly.";

type Detail = Record<string, unknown>;

function s(text: unknown, fallback = ""): string {
  if (typeof text === "string") {
    const cleaned = text.trim();
    if (cleaned && cleaned.toLowerCase() !== "undefined" && cleaned.toLowerCase() !== "null" && cleaned.toLowerCase() !== "none") {
      return cleaned;
    }
  }
  return fallback;
}

function clip(text: unknown, limit: number): string {
  const t = s(text);
  if (t.length <= limit) return t;
  return t.slice(0, limit - 1).replace(/\s+$/, "") + "…";
}

function asList(value: unknown): unknown[] {
  return Array.isArray(value) ? value : [];
}

/** Python str.rstrip()（仅剥尾随空白）。 */
function rstrip(t: string): string {
  return t.replace(/\s+$/, "");
}

function t32Sanitize(detail: Detail): Detail {
  const d: Detail = { ...detail };
  d.title = clip(d.title, MAX_LINE);
  d.one_liner = clip(d.one_liner, MAX_TEXT);
  d.summary = d.one_liner; // 别名同步截断（D-03）
  const steps = asList(d.steps).map((x) => clip(x, MAX_TEXT)).filter((x) => s(x));
  while (steps.length < 7) steps.push(FALLBACK_STEP);
  d.steps = steps.slice(0, 7);
  const pitfalls = asList(d.pitfalls).map((x) => clip(x, MAX_TEXT)).filter((x) => s(x));
  while (pitfalls.length < 3) pitfalls.push(FALLBACK_PITFALL);
  d.pitfalls = pitfalls.slice(0, 3);
  const channels = asList(d.first_customers).map((x) => clip(x, MAX_LINE)).filter((x) => s(x));
  d.first_customers = channels.length ? channels : [FALLBACK_CHANNEL];
  d.channels = d.first_customers; // 别名同步兜底
  return d;
}

function deepCopy(idea: Record<string, unknown>): Detail {
  const out: Detail = {};
  for (const [k, v] of Object.entries(idea)) {
    out[k] = Array.isArray(v) ? [...v] : v && typeof v === "object" ? { ...v } : v;
  }
  return out;
}

/** 把一条 Idea（§3.2）装配成 IdeaDetail（§3.4）。country 为空则不套覆盖。 */
export function assemble(rawIdea: Record<string, unknown>, country?: string | null): Detail {
  const idea = overlay(rawIdea);
  const detail = deepCopy(idea);

  // 合并国家覆盖：覆盖存在即用，缺失回退主条目
  let applied = false;
  const overridesRaw = idea.overrides;
  const overrides = overridesRaw && typeof overridesRaw === "object" && !Array.isArray(overridesRaw)
    ? (overridesRaw as Record<string, unknown>) : null;
  if (country && overrides && country in overrides) {
    const ov = overrides[country];
    if (ov && typeof ov === "object" && !Array.isArray(ov)) {
      for (const k of OVERRIDE_FIELDS) {
        if (k in (ov as Detail) && (ov as Detail)[k] !== null && (ov as Detail)[k] !== undefined) {
          detail[k] = (ov as Detail)[k];
        }
      }
      applied = true;
    }
  }
  detail._override_applied = applied;

  // 派生字段 1：cost_total（USD 口径合计）
  const costs = applyCostLabels(idea, detail.cost_breakdown ?? []) as unknown[];
  detail.cost_breakdown = costs;
  const amounts: number[] = [];
  for (const c of costs) {
    if (c && typeof c === "object" && typeof (c as Detail).amount === "number") {
      amounts.push((c as Detail).amount as number);
    }
  }
  // Python sum() 浮点补偿求和同款（金额通常整数，但口径一致不留死角）
  let sum = 0, cc = 0;
  for (const x of amounts) {
    const t = sum + x;
    if (Math.abs(sum) >= Math.abs(x)) cc += (sum - t) + x;
    else cc += (x - t) + sum;
    sum = t;
  }
  const costTotal = amounts.length ? sum + cc : Number(detail.min_capital) || 0;
  detail.cost_total = costTotal;

  // 派生字段 2：cost_rows（按 currency 格式化；currency 仅影响展示符号）
  const fx = loadFx();
  const curDetail = detail.currency;
  const currency =
    typeof curDetail === "string" && curDetail.trim()
      ? curDetail
      : currencyFor(country ?? undefined);
  detail.currency = currency; // 显式落默认，保证字段恒在
  detail.cost_rows = costs.map((c) => {
    if (c && typeof c === "object") {
      const row = c as Detail;
      return {
        item: (row.item ?? "") as string,
        amount: fmtCode(typeof row.amount === "number" ? row.amount : 0, currency, fx),
      };
    }
    return { item: "", amount: fmtCode(0, currency, fx) };
  });

  // B 详情页消费别名
  detail.costs = detail.cost_rows;
  detail.total_to_first_invoice = fmtCode(costTotal, currency, fx);

  // 派生字段 3：payback_hint（定价提示 + payback_days 拼一句）
  let hint = typeof detail.pricing_hint === "string" ? detail.pricing_hint : "";
  hint = localizeText(hint, currency, fx);
  const days = detail.payback_days;
  const daysPart =
    typeof days === "number" && Number.isFinite(days)
      ? `most founders cover costs within ${Math.trunc(days)} days`
      : "costs are typically covered early";
  detail.payback_hint = hint ? `${hint} — ${daysPart}` : capitalizeFirst(daysPart) + ".";

  // 步骤文案金额随所选币种本地化
  detail.steps = asList(detail.steps).map((x) => (typeof x === "string" ? localizeText(x, currency, fx) : x));

  // B 兼容别名：channels（契约字段仍是 first_customers）
  detail.channels = detail.first_customers ?? [];
  detail.summary = detail.one_liner;
  return t32Sanitize(detail);
}

/** Python str.capitalize()：首字母大写、其余小写。 */
function capitalizeFirst(t: string): string {
  const ch = t.charAt(0); return ch ? ch.toUpperCase() + t.slice(1).toLowerCase() : t;
}

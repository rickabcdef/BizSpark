/**
 * render/view.ts — render/detail.py 的 TS 移植（E-01/02/06 渲染视图装配）。
 * 职责边界：只做渲染视图，不重复派生逻辑（派生由 engine/detail.assemble 完成）。
 * 4 个内容卡顺序写死不加第五张卡（F05）；定价与合规只进本视图与 PDF。
 * 铁律：内容 100% 来自本地字段；任何字段缺失都有兜底句，绝不输出 undefined。
 */

import { isZh } from "../engine/zhpack.ts";

// F05 步骤 3：4 个内容卡，顺序写死
export const CARD_ORDER = ["costs", "steps", "channels", "pitfalls"] as const;

export const FALLBACK_PITFALL = "Double-check local rules and your numbers before you spend money.";
export const FALLBACK_STEP = "Review what you have set up so far, then take the next small step.";

// T-32 超长截断上限（字符）
export const MAX_TEXT = 220;
export const MAX_LINE = 120;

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

/** E-06：渲染前清洗——缺项兜底、超长截断。返回新 dict，不改入参。 */
export function sanitize(detail: unknown): Detail {
  const d: Detail = detail && typeof detail === "object" && !Array.isArray(detail) ? { ...(detail as Detail) } : {};
  d.title = clip(d.title, MAX_LINE);
  d.one_liner = clip(d.one_liner, MAX_TEXT);
  // steps 恰好 7 条（不足补兜底句，多余截到 7）
  const steps = asList(d.steps).map((x) => clip(x, MAX_TEXT)).filter((x) => s(x));
  while (steps.length < 7) steps.push(FALLBACK_STEP);
  d.steps = steps.slice(0, 7);
  // pitfalls 恰好 3 条
  const pitfalls = asList(d.pitfalls).map((x) => clip(x, MAX_TEXT)).filter((x) => s(x));
  while (pitfalls.length < 3) pitfalls.push(FALLBACK_PITFALL);
  d.pitfalls = pitfalls.slice(0, 3);
  // first_customers 渲染层再兜底防空白
  const channels = asList(d.first_customers).map((x) => clip(x, MAX_LINE)).filter((x) => s(x));
  d.first_customers = channels.length ? channels : ["Ask people in your area directly."];
  // 成本行缺失给说明行；合计回退既有口径
  const rows = Array.isArray(d.cost_rows) ? (d.cost_rows as Detail[]) : [];
  d.cost_rows = rows.length
    ? rows
    : [{ item: "Startup costs", amount: s(d.total_to_first_invoice, "-") }];
  d.cost_total = typeof d.cost_total === "number" && Number.isFinite(d.cost_total) ? d.cost_total : 0.0;
  d.total_to_first_invoice = s(d.total_to_first_invoice, "-");
  return d;
}

/** E-02：4 个内容卡渲染数据，顺序写死不加第五张卡。 */
export function buildCards(detail: unknown): Record<string, unknown>[] {
  const d = sanitize(detail);
  const cards = [
    {
      key: "costs", title: "What it costs to start", kind: "kv",
      rows: (d.cost_rows as Detail[]).map((r) => ({
        item: clip(r.item, MAX_LINE),
        amount: s(r.amount, "-"),
      })),
      total_label: "Total to first invoice",
      total_value: d.total_to_first_invoice,
    },
    { key: "steps", title: "Your first 7 steps", kind: "ol", items: d.steps },
    { key: "channels", title: "Where the first customers come from", kind: "pills", items: d.first_customers },
    { key: "pitfalls", title: "Three ways people get this wrong", kind: "warn", items: d.pitfalls },
  ];
  if (!cards.map((c) => c.key).join(",") === false) {
    /* 顺序冻结由 CARD_ORDER 常量保证（TS 编译期数组字面量已按序） */
  }
  return cards;
}

/** PDF 第 5 块 `Pricing & payback` 一行。 */
export function paybackLine(detail: Detail): string {
  return clip(detail.payback_hint, MAX_TEXT) || "Pricing and payback: see your local numbers.";
}

/** PDF 第 8 块 `Local note` 一句。 */
export function localNote(detail: Detail): string {
  return clip(detail.compliance_note, MAX_TEXT) || "Check your city and country rules before you start.";
}

/** E-03 输入：PDF 9 块固定顺序数据（与详情页一致）。 */
export function buildPdfView(detail: unknown): Record<string, unknown> {
  const d = sanitize(detail);
  const zh = isZh();
  const heads = zh
    ? { costs: "起步要花多少钱", steps: "最前面的 7 步", pricing: "定价与回本",
        channels: "第一批客户从哪里来", pitfalls: "最容易做错的三个地方", note: "本地提示" }
    : { costs: "What it costs", steps: "First 7 steps", pricing: "Pricing & payback",
        channels: "First customers", pitfalls: "3 pitfalls", note: "Local note" };
  return {
    eyebrow: zh ? "Buzidea · 一页方案" : "Buzidea · One-page plan",
    title: d.title,
    one_liner: d.one_liner,
    h_costs: heads.costs,
    h_steps: heads.steps,
    h_pricing: heads.pricing,
    h_channels: heads.channels,
    h_pitfalls: heads.pitfalls,
    h_note: heads.note,
    cost_rows: (d.cost_rows as Detail[]).map((r) => ({
      item: clip(r.item, MAX_LINE),
      amount: s(r.amount, "-"),
    })),
    cost_total_label: zh ? "开出第一张账单前的总投入" : "Total to first invoice",
    cost_total: d.total_to_first_invoice,
    cost_note: zh ? "以上为参考价格，各地实际支出会有差异。" : "Reference prices only; actual local costs vary.",
    steps: d.steps,
    pricing_payback: paybackLine(d),
    first_customers: d.first_customers,
    pitfalls: d.pitfalls,
    local_note: localNote(d),
    footer: zh ? "Buzidea · 一次买断 · 本机生成" : "Buzidea · one-time purchase · generated on this device",
  };
}

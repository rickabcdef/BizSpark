/**
 * engine/money.ts — money.py 的 TS 移植（货币统一口径）
 * 规则：内部数值口径统一 USD；展示层按所选国家换算（静态 fx 表，不联网）；
 *       展示统一 fmt_symbol（符号+金额）；换算友好取整：<50 取整、<500 取到 5、<5000 取到 10、其余取到 100。
 */

import fxJson from "../data/fx.json" with { type: "json" };

// fx.json 缺失时的兜底（USD→本地乘数，2026-11 静态值）
export const DEFAULT_FX: Record<string, number> = {
  USD: 1.0, CAD: 1.37, GBP: 0.79, AUD: 1.52, SGD: 1.34, PHP: 58.5,
};

// 国家 → 默认币种（无 per-idea overrides.currency 时使用）
export const COUNTRY_CURRENCY: Record<string, string> = {
  US: "USD", CA: "CAD", GB: "GBP", UK: "GBP", AU: "AUD", SG: "SGD", PH: "PHP",
};

// 展示符号（CAD 用 CA$：与桌面版同口径）
export const SYMBOLS: Record<string, string> = {
  USD: "$", CAD: "CA$", GBP: "£", AUD: "A$", SGD: "S$", PHP: "₱",
};

/** fx 表（USD→本地乘数）。手机端随包静态数据；脏数据回退 DEFAULT_FX。 */
export function loadFx(): Record<string, number> {
  try {
    const fx: Record<string, number> = { ...DEFAULT_FX };
    let got = false;
    for (const [k, v] of Object.entries(fxJson as Record<string, unknown>)) {
      if (typeof k === "string" && !k.startsWith("_") && typeof v === "number" && Number.isFinite(v)) {
        fx[k] = v;
        got = true;
      }
    }
    return got ? fx : { ...DEFAULT_FX };
  } catch {
    return { ...DEFAULT_FX };
  }
}

/** 国家 → 币种：per-idea overrides.currency 优先，缺省按国家映射，未知回退 USD。 */
export function currencyFor(country: unknown, overrides?: unknown): string {
  if (overrides && typeof overrides === "object" && !Array.isArray(overrides)) {
    const ov = country ? (overrides as Record<string, unknown>)[country as string] : undefined;
    if (ov && typeof ov === "object" && !Array.isArray(ov)) {
      const cur = (ov as Record<string, unknown>).currency;
      if (typeof cur === "string" && cur.trim()) return cur.trim().toUpperCase();
    }
  }
  return COUNTRY_CURRENCY[String(country ?? "").toUpperCase()] ?? "USD";
}

/** Python float(x) 的等价解析；失败返回 null（None/非数值字符串/对象）。 */
function pyFloat(x: unknown): number | null {
  if (typeof x === "boolean") return x ? 1 : 0; // Python float(True)=1.0
  if (typeof x === "number") return Number.isFinite(x) ? x : null;
  if (typeof x === "string" && x.trim() !== "") {
    const v = Number(x);
    return Number.isFinite(v) ? v : null;
  }
  return null;
}

/** Python int(x) 截断（x 为可整数值时）。 */
function pyInt(x: unknown): number | null {
  if (typeof x === "boolean") return x ? 1 : 0;
  if (typeof x === "number" && Number.isFinite(x)) return Math.trunc(x);
  if (typeof x === "string" && x.trim() !== "") {
    const v = Number(x);
    if (Number.isFinite(v)) return Math.trunc(v);
  }
  return null;
}

/** USD 金额 → 本地整数（友好取整，half-up）。契约外输入归 0（桌面版会抛异常，手机端防御性归零不中断）。 */
export function toLocal(amountUsd: unknown, currency: string, fx?: Record<string, number>): number {
  const table = fx ?? loadFx();
  const a = pyFloat(amountUsd);
  if (a === null) {
    // Python 契约：int(amount_usd or 0)
    const fallback = amountUsd === null || amountUsd === undefined || amountUsd === false ? 0 : pyInt(amountUsd);
    return fallback === null ? 0 : fallback; // 契约外（如 "abc"）归 0 不中断
  }
  const v = a * (table[currency] ?? 1.0);
  if (v < 50) return Math.max(1, Math.floor(v + 0.5));
  if (v < 500) return Math.floor(v / 5.0 + 0.5) * 5;
  if (v < 5000) return Math.floor(v / 10.0 + 0.5) * 10;
  return Math.floor(v / 100.0 + 0.5) * 100;
}

function group(n: number): string {
  return Math.trunc(n).toString().replace(/\B(?=(\d{3})+(?!\d))/g, ",");
}

/** 展示格式（全站唯一口径）：符号+金额，如 $NN / CA$NN / £NN / ₱NN。 */
export function fmtSymbol(amountUsd: unknown, currency: string, fx?: Record<string, number>): string {
  return `${SYMBOLS[currency] ?? currency + " "}${group(toLocal(amountUsd, currency, fx))}`;
}

/** 兼容别名（契约字段仍走这里）：输出与 fmt_symbol 一致。 */
export function fmtCode(amountUsd: unknown, currency: string, fx?: Record<string, number>): string {
  return fmtSymbol(amountUsd, currency, fx);
}

export function fmtRange(loUsd: unknown, hiUsd: unknown, currency: string, fx?: Record<string, number>): string {
  return `${fmtSymbol(loUsd, currency, fx)} – ${fmtSymbol(hiUsd, currency, fx)}`;
}

const RE_USD_SYMBOL = /\$\s?(\d[\d,]*(?:\.\d+)?)/g;
const RE_USD_ZH_RANGE = /(\d[\d,]*)\s*[–\-—]\s*(\d[\d,]*)\s*美元/g;
const RE_USD_ZH = /(\d[\d,]*)\s*美元/g;

/** 把自由文本里的美元金额换成本地货币符号（不改非金额文字）。 */
export function localizeText(text: unknown, currency: string, fx?: Record<string, number>): string {
  if (typeof text !== "string" || !text) return text as string;
  const table = fx ?? loadFx();
  const symFromGroup = (g1: string) => fmtSymbol(g1.replace(/,/g, ""), currency, table);
  let out = text.replace(RE_USD_SYMBOL, (_m, g1: string) => symFromGroup(g1));
  out = out.replace(RE_USD_ZH_RANGE, (_m, g1: string, g2: string) =>
    fmtRange(g1.replace(/,/g, ""), g2.replace(/,/g, ""), currency, table));
  out = out.replace(RE_USD_ZH, (_m, g1: string) => symFromGroup(g1));
  return out;
}

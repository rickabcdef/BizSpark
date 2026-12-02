/**
 * engine/orchestrate.ts — engine/__init__.py 主流程（C-01/C-08/C-10）的 TS 移植。
 * diagnose 管线 §F03 步骤 1–9 顺序不得调换；Top3 按业务簇去重（老板反馈 bug 修复）；
 * 诊断收口 R-04/R-05：删除「已看降权」，同答案重跑 Top3 恒等（T-65）。
 * 库与状态通过注入接入（手机端由壳层接线；桌面对拍用同一批输入）。
 */

import { validateAnswers } from "./quiz.ts";
import { hardFilter, relaxHours } from "./filter.ts";
import { scoreIdea, matchPct, capitalScore, skillsAssetsScore, timeScore, riskScore, paybackScore, channelScore, trendScore, recurringScore } from "./score.ts";
import { buildWhy, buildTags } from "./why.ts";
import { currencyFor, loadFx } from "./money.ts";
import { overlay } from "./zhpack.ts";
import { assemble } from "./detail.ts";
import type { LibraryIdea } from "../state/library.ts";

export const DEGRADE_NOTE = "Try a slightly bigger budget next time.";

type Idea = Record<string, unknown>;

export interface DiagnosePayload extends Record<string, unknown> {
  saved_ids?: unknown;
  saved?: unknown;
}

/** §3.3 卡片对象 + B 兼容别名 summary。 */
export function toCard(idea: Idea, total: number, answers: Record<string, unknown>): Record<string, unknown> {
  const shown = overlay(idea) as Idea;
  const cur = currencyFor((answers as Record<string, unknown>).country);
  const fx = loadFx();
  return {
    rank: 0, // 输出前回填
    id: shown.id,
    title: shown.title,
    one_liner: shown.one_liner,
    summary: shown.one_liner, // B 兼容别名（契约字段仍是 one_liner）
    match_pct: matchPct(total),
    why: buildWhy(idea, answers, realDimScores(idea, answers), cur, fx),
    tags: buildTags(idea, cur, fx),
  };
}

/** 供 why 选池用的分维得分。 */
export function realDimScores(idea: Idea, answers: Record<string, unknown>): Record<string, number> {
  return {
    capital: capitalScore(idea, answers),
    skills_resources: skillsAssetsScore(idea, answers),
    time: timeScore(idea, answers),
    risk: riskScore(idea, answers),
    payback: paybackScore(idea),
    channel: channelScore(idea, answers),
    trend: trendScore(idea),
    recurring: recurringScore(idea),
  };
}

function clusterKey(entry: Idea): string {
  return String(entry.id ?? "").replace(/-\d+$/, "");
}

function diversify(candidates: [number, Idea, boolean][], limit: number): [number, Idea, boolean][] {
  const picked: [number, Idea, boolean][] = [];
  const seen = new Set<string>();
  for (const item of candidates) {
    const key = clusterKey(item[1]);
    if (seen.has(key)) continue;
    seen.add(key);
    picked.push(item);
    if (picked.length >= limit) break;
  }
  return picked;
}

function num(v: unknown): v is number {
  return typeof v === "number" && Number.isFinite(v);
}

/** 诊断管线（§F03 步骤 1–9）。payload 可含 saved_ids（契约兼容，不参与打分）。 */
export function diagnose(payload: unknown, ideas: LibraryIdea[], source = "provided"): [Record<string, unknown>, null] {
  const [answers] = validateAnswers(payload);
  // saved_ids 仍解析（契约兼容）但不参与打分（R-04，同答案重跑结果恒等）
  const raw = payload && typeof payload === "object"
    ? (payload as DiagnosePayload).saved_ids ?? (payload as DiagnosePayload).saved ?? []
    : [];
  const savedIds = new Set<string>(
    Array.isArray(raw) ? raw.filter((x): x is string => typeof x === "string") : [],
  );
  void savedIds;

  const checked = ideas.length;
  let degraded = false;
  let degradeNote: string | null = null;
  let relaxed = false;

  let kept = hardFilter(ideas, answers)[0];
  if (kept.length < 3) {
    // 步骤 8：只放宽时间档一次
    const relaxedAnswers = relaxHours(answers);
    if (relaxedAnswers !== null) {
      const kept2 = hardFilter(ideas, relaxedAnswers)[0];
      if (kept2.length > kept.length) {
        kept = kept2;
        relaxed = true;
      }
    }
  }

  if (kept.length < 3) {
    degraded = true;
    degradeNote = DEGRADE_NOTE; // 手机版 en-US（zhpack.isZh 恒 false）
  }
  if (kept.length === 0) {
    // 最后兜底：绝不返回空数组——对全部 active 条目绕过硬过滤打分取优
    kept = ideas
      .filter((i) => (i.status ?? "active") === "active")
      .map((i) => ({ idea: i, saturated: i.maturity === "saturated" }));
    if (kept.length === 0) kept = ideas.map((i) => ({ idea: i, saturated: false }));
  }

  // 步骤 3–5：打分 → 排序（三级 tiebreak，保证可重复）
  const scored = kept.map((k) => [scoreIdea(k.idea, answers), k.idea, k.saturated] as [number, Idea, boolean]);
  scored.sort((a, b) => {
    if (a[0] !== b[0]) return b[0] - a[0];
    const pa = num(a[1].payback_days) ? (a[1].payback_days as number) : 10 ** 9;
    const pb = num(b[1].payback_days) ? (b[1].payback_days as number) : 10 ** 9;
    if (pa !== pb) return pa - pb;
    const ia = String(a[1].id ?? ""), ib = String(b[1].id ?? "");
    return ia < ib ? -1 : ia > ib ? 1 : 0;
  });

  // 步骤 6：克制输出 Top3；saturated 不进 Top3（可用条目不足除外）；按业务簇去重
  const nonSat = scored.filter((t) => !t[2]);
  const satOnly = scored.filter((t) => t[2]);
  let take = diversify(nonSat, 3);
  if (take.length < 3) {
    const takenIds = new Set(take.map((t) => t[1].id));
    take = take.concat(diversify(satOnly.filter((t) => !takenIds.has(t[1].id)), 3 - take.length));
  }
  const top: Record<string, unknown>[] = [];
  let topFilled = 0;
  for (const [total, idea] of take) {
    const card = toCard(idea, total, answers);
    card.rank = ++topFilled;
    top.push(card);
  }

  // 步骤 9：统计
  const filtered = checked - top.length;
  return [
    {
      ideas: top,
      checked,
      filtered,
      degraded,
      degrade_note: degradeNote,
      _source: source,
      _relaxed_hours: relaxed,
    },
    null,
  ];
}

export type EngineError = { code: string; message: string; recoverable: boolean };

/** C-10：get_idea(id) 装配——合并国家覆盖 + 3 个派生字段，交 E/B。 */
export function getIdea(
  payload: unknown,
  ideas: LibraryIdea[],
  answersCountry: string | null,
): [Record<string, unknown> | null, EngineError | null] {
  let ideaId: unknown = null;
  let country: unknown = null;
  if (payload && typeof payload === "object" && !Array.isArray(payload)) {
    const p = payload as Record<string, unknown>;
    ideaId = p.id;
    country = typeof p.country === "string" ? p.country : null;
  }
  if (!ideaId) {
    return [null, { code: "E_BAD_REQUEST", message: "id is required", recoverable: true }];
  }
  if (!country || !(country as string).trim()) {
    country = answersCountry;
  }
  const found = ideas.find((i) => i.id === ideaId) ?? null;
  if (found === null) {
    return [null, { code: "E_IDEA_NOT_FOUND", message: String(ideaId), recoverable: false }];
  }
  return [assemble(found, country as string | null), null];
}

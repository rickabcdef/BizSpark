/**
 * parity_engine.ts — TS 侧对拍 runner（Node --experimental-strip-types）。
 * 与 tests/parity_cases.py 生成的 expected_filter_score.json 逐项比对。
 * 任一不一致立即报出双方值并以退出码 1 结束。
 */
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { dirname, join } from "node:path";

import { hardFilter, relaxHours } from "../src/engine/filter.ts";
import { scoreIdea, rankIdeas, matchPct } from "../src/engine/score.ts";
import { validateAnswers } from "../src/engine/quiz.ts";

const HERE = dirname(fileURLToPath(import.meta.url));
const exp = JSON.parse(readFileSync(join(HERE, "expected_filter_score.json"), "utf-8"));

// 与 parity_cases.py 完全一致的输入集
const IDEAS: unknown[] = [
  { id: "clean-1", status: "active", capital_tier: "500-2k", hours_per_week: "10-25",
    countries: ["US"], legal_blocks: [], maturity: "growing", wave: "ai-llm",
    min_capital: 1200, payback_days: 45, risk_level: "medium", recurring: true,
    skills_needed: ["design", "sales"], assets_needed: ["laptop"],
    channel_ids: ["etsy", "facebook", "instagram"] },
  { id: "saturated-1", status: "active", capital_tier: "<500", hours_per_week: "<10",
    countries: ["US", "CA"], legal_blocks: ["UK"], maturity: "saturated",
    wave: "mobile-internet", min_capital: 100, payback_days: 10, risk_level: "low",
    recurring: false, skills_needed: ["none"], assets_needed: [],
    channel_ids: [] },
  { id: "blocked-1", status: "retired", capital_tier: "2k-10k", hours_per_week: "full",
    countries: ["US"], maturity: "emerging" },
  { id: "dirty-1", capital_tier: "bogus", hours_per_week: null,
    countries: "not-a-list", legal_blocks: "also-not-list",
    min_capital: -5, payback_days: 0, risk_level: "extreme", recurring: "yes",
    skills_needed: "design", assets_needed: 42, channel_ids: {} },
  { id: "dirty-2", status: "active", capital_tier: "10k+", hours_per_week: "full",
    countries: ["UK"], legal_blocks: ["UK"], maturity: "mature", wave: "bi-agent",
    min_capital: 25000, payback_days: 400, risk_level: "high", recurring: false,
    skills_needed: ["coding", "writing", "cooking"], assets_needed: ["laptop", "kitchen"],
    channel_ids: ["shopify", "whatsapp"] },
  { id: "tie-a", status: "active", capital_tier: "<500", hours_per_week: "<10",
    countries: ["US"], maturity: "emerging", wave: "ai-agent",
    min_capital: 0, payback_days: 30, risk_level: "low", recurring: true,
    skills_needed: ["none"], assets_needed: ["none"], channel_ids: ["referral"] },
  { id: "tie-b", status: "active", capital_tier: "<500", hours_per_week: "<10",
    countries: ["US"], maturity: "emerging", wave: "ai-agent",
    min_capital: 0, payback_days: 30, risk_level: "low", recurring: true,
    skills_needed: ["none"], assets_needed: ["none"], channel_ids: ["referral"] },
  { id: "tie-c", status: "active", capital_tier: "<500", hours_per_week: "<10",
    countries: ["US"], maturity: "emerging", wave: "ai-agent",
    min_capital: 0, payback_days: 45, risk_level: "low", recurring: true,
    skills_needed: ["none"], assets_needed: ["none"], channel_ids: ["referral"] },
  null,
  { id: "payback-mid", status: "active", capital_tier: "500-2k", hours_per_week: "10-25",
    countries: ["SG"], maturity: "growing", wave: "local-service",
    min_capital: 2000, payback_days: 90, risk_level: "medium", recurring: true,
    skills_needed: ["handyman"], assets_needed: ["car"],
    channel_ids: ["google-maps", "chamber"] },
];

const ANSWERS: Record<string, unknown>[] = [
  { country: "US", capital: "500-2k", hours: "10-25", assets: ["laptop", "design"], risk: "small_loss" },
  { country: "UK", capital: "10k+", hours: "full", assets: ["car", "kitchen", "local_network"], risk: "can_absorb" },
  { country: "SG", capital: "bogus", hours: null, assets: "nope", risk: 7 },
  {},
];

const RELAX_CASES: Record<string, unknown>[] = [
  { hours: "<10", country: "US" }, { hours: "10-25" }, { hours: "full" }, { hours: "bogus" }, {},
];

let fails = 0;
function check(label: string, got: unknown, want: unknown) {
  const g = JSON.stringify(got);
  const w = JSON.stringify(want);
  if (g !== w) {
    fails += 1;
    console.log(`FAIL ${label}\n  TS     : ${g}\n  Python : ${w}`);
  } else {
    console.log(`ok   ${label}`);
  }
}

// 契约：与真实引擎流程一致——answers 先经 validateAnswers 规范化再进过滤/打分
const normAnswers = ANSWERS.map((a) => validateAnswers(a)[0] as Record<string, unknown>);

for (const e of exp.filter as any[]) {
  const answers = normAnswers[e.answers_idx];
  const [kept, saturated] = hardFilter(IDEAS, answers);
  check(`filter[${e.answers_idx}] kept`, kept.map((k) => ({ id: k.idea.id, saturated: k.saturated })), e.kept);
  check(`filter[${e.answers_idx}] saturated_count`, saturated, e.saturated_count);
}

for (const e of exp.score as any[]) {
  const answers = normAnswers[e.answers_idx];
  const scored = IDEAS.filter((i): i is Record<string, unknown> => !!i && typeof i === "object")
    .map((idea) => [scoreIdea(idea, answers), idea] as [number, Record<string, unknown>]);
  // double 精度经 JSON 需逐位一致 → 用 repr 字符串比对（Python 侧已转字符串）
  const got = Object.fromEntries(scored.map(([t, i]) => [i.id as string, t.toString()]));
  check(`score[${e.answers_idx}]`, got, e.scores);
}

for (const e of exp.rank as any[]) {
  const answers = normAnswers[e.answers_idx];
  const scored = IDEAS.filter((i): i is Record<string, unknown> => !!i && typeof i === "object")
    .map((idea) => [scoreIdea(idea, answers), idea] as [number, Record<string, unknown>]);
  check(`rank[${e.answers_idx}] order`, rankIdeas(scored).map(([, i]) => i.id), e.order);
}

for (const e of exp.match as any[]) {
  const answers = normAnswers[e.answers_idx];
  const scored = IDEAS.filter((i): i is Record<string, unknown> => !!i && typeof i === "object")
    .map((idea) => [scoreIdea(idea, answers), idea] as [number, Record<string, unknown>]);
  check(`match[${e.answers_idx}]`, Object.fromEntries(scored.map(([t, i]) => [i.id as string, matchPct(t)])), e.pcts);
}

for (const e of exp.relax as any[]) {
  check(`relax[${e.case_idx}]`, relaxHours(RELAX_CASES[e.case_idx]), e.result);
}

console.log(fails === 0 ? "\n全部对拍通过 ✔" : `\n${fails} 项不一致 ✘`);
process.exit(fails === 0 ? 0 : 1);

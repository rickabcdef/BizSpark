/**
 * parity_mwd.ts — money/why/tags/detail 对拍 runner（Node --experimental-strip-types）。
 * 与 tests/parity_cases2.py 生成的 expected_mwd.json 逐项比对，输入完全由 JSON 驱动。
 */
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { dirname, join } from "node:path";

import { toLocal, fmtSymbol, fmtRange, localizeText, currencyFor, loadFx } from "../src/engine/money.ts";
import { buildWhy, buildTags } from "../src/engine/why.ts";
import { assemble } from "../src/engine/detail.ts";
import { validateAnswers } from "../src/engine/quiz.ts";
import * as scoreMod from "../src/engine/score.ts";

const HERE = dirname(fileURLToPath(import.meta.url));
const exp = JSON.parse(readFileSync(join(HERE, "expected_mwd.json"), "utf-8"));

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

const FX = loadFx();
check("fx 表", FX, exp.fx);

for (const [i, e] of (exp.money as any[]).entries()) {
  check(`money[${i}] to_local ${e.amount} ${e.currency}`, toLocal(e.amount, e.currency, FX), e.to_local);
  check(`money[${i}] fmt_symbol`, fmtSymbol(e.amount, e.currency, FX), e.fmt_symbol);
  check(`money[${i}] fmt_range`, fmtRange(e.amount || 100, 2500, e.currency, FX), e.fmt_range);
}

for (const [i, e] of (exp.localize as any[]).entries()) {
  check(`localize[${i}] USD`, localizeText(e.text, "USD", FX), e.USD);
  check(`localize[${i}] CAD`, localizeText(e.text, "CAD", FX), e.CAD);
  check(`localize[${i}] PHP`, localizeText(e.text, "PHP", FX), e.PHP);
}

for (const [i, e] of (exp.currency_for as any[]).entries()) {
  check(`currency_for[${i}] ${e.country}`, currencyFor(e.country), e.result);
}

const ideas = exp.inputs.ideas as Record<string, unknown>[];
const dirty = exp.inputs.dirty as Record<string, unknown>;
const normAnswers = (exp.inputs.answers_raw as Record<string, unknown>[]).map(
  (a) => validateAnswers(a)[0] as Record<string, unknown>,
);

function dimScores(idea: Record<string, unknown>, answers: Record<string, unknown>) {
  return {
    capital: scoreMod.capitalScore(idea, answers),
    skills_resources: scoreMod.skillsAssetsScore(idea, answers),
    time: scoreMod.timeScore(idea, answers),
    risk: scoreMod.riskScore(idea, answers),
    payback: scoreMod.paybackScore(idea),
    channel: scoreMod.channelScore(idea, answers),
    trend: scoreMod.trendScore(idea),
    recurring: scoreMod.recurringScore(idea),
  };
}

for (const e of exp.why as any[]) {
  const answers = normAnswers[e.answers_idx];
  const idea = ideas.find((it) => it.id === e.idea_id)!;
  const cur = currencyFor(answers.country);
  check(
    `why[${e.answers_idx}] ${e.idea_id}`,
    buildWhy(idea, answers, dimScores(idea, answers), cur, FX),
    e.why,
  );
}

for (const e of exp.tags as any[]) {
  const answers = normAnswers[e.answers_idx];
  const idea = ideas.find((it) => it.id === e.idea_id)!;
  const cur = currencyFor(answers.country);
  check(`tags[${e.answers_idx}] ${e.idea_id}`, buildTags(idea, cur, FX), e.tags);
}

for (const [i, e] of (exp.detail as any[]).entries()) {
  const idea = e.idea_id === "dirty-detail" ? dirty : ideas.find((it) => it.id === e.idea_id)!;
  check(`detail[${i}] ${e.idea_id} country=${e.country}`, assemble(idea, e.country), e.detail);
}

console.log(fails === 0 ? "\n全部对拍通过 ✔" : `\n${fails} 项不一致 ✘`);
process.exit(fails === 0 ? 0 : 1);

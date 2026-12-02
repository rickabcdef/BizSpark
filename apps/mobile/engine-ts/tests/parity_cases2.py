# -*- coding: utf-8 -*-
"""parity_cases2.py — money/why/tags/detail 对拍期望值（Python 侧为金标准）。

用真实库数据（baseline_v1 前 8 条）× 多国答案，覆盖：
- money：to_local/fmt_symbol/fmt_range/localize_text 六币种
- why：build_why（含禁词守卫路径）/ build_tags
- detail：assemble（含国家覆盖与无覆盖、cost 派生、T-32 兜底）
输入连同期望值一起落盘，TS 侧逐项重放比对。
"""
import json
import sys
from pathlib import Path

CORE = Path(__file__).resolve().parents[3] / "core"
sys.path.insert(0, str(CORE))

from engine.money import to_local, fmt_symbol, fmt_range, localize_text, load_fx, currency_for  # noqa: E402
from engine.why import build_why, build_tags  # noqa: E402
from engine.quiz import validate_answers  # noqa: E402
from engine.detail import assemble  # noqa: E402
import engine as eng  # noqa: E402  (load_library / _dim_scores / _money)

FX = load_fx()

MONEY_CASES = [
    (1200, "USD"), (1200, "CAD"), (1200, "GBP"), (1200, "AUD"), (1200, "SGD"), (1200, "PHP"),
    (0, "CAD"), (49.4, "GBP"), (499, "CAD"), (4999, "AUD"), (12345, "PHP"),
    (-5, "USD"), (None, "USD"),  # 契约边界：None→0；纯字符串属契约外（Python 直接抛异常，不拍）
]
LOCALIZE_TEXTS = [
    "From $1,200 you can start this weekend.",
    "Budget $500 for tools.",
    "500 美元以内", "500–2,000 美元", "2,000–10,000 美元",
    "Pricing around $25 – $80 per job.",
]

ANSWERS = [
    {"country": "US", "capital": "500-2k", "hours": "10-25", "assets": ["laptop", "design"], "risk": "small_loss"},
    {"country": "CA", "capital": "<500", "hours": "<10", "assets": ["car", "kitchen"], "risk": "no_impact"},
    {"country": "UK", "capital": "10k+", "hours": "full", "assets": ["laptop"], "risk": "can_absorb"},
    {"country": "SG", "capital": "bogus", "hours": "full", "assets": ["coding"], "risk": 7},
]

def main():
    ideas, source = eng.load_library()
    sample = ideas[:8]
    out = {
        "fx": FX,
        "money": [], "localize": [], "currency_for": [],
        "why": [], "tags": [], "detail": [],
    }
    for amount, cur in MONEY_CASES:
        out["money"].append({
            "amount": amount, "currency": cur,
            "to_local": to_local(amount, cur, FX),
            "fmt_symbol": fmt_symbol(amount, cur, FX),
        })
        out["money"][-1]["fmt_range"] = fmt_range(amount or 100, 2500, cur, FX)
    for text in LOCALIZE_TEXTS:
        out["localize"].append({
            "text": text,
            "USD": localize_text(text, "USD", FX),
            "CAD": localize_text(text, "CAD", FX),
            "PHP": localize_text(text, "PHP", FX),
        })
    for country in ["US", "CA", "UK", "SG", None, "XX"]:
        out["currency_for"].append({"country": country, "result": currency_for(country)})

    norm = [validate_answers(a)[0] for a in ANSWERS]
    for ai, answers in enumerate(norm):
        for idea in sample:
            cur = eng._money.currency_for(answers.get("country"))
            dims = eng._dim_scores(idea, answers)
            out["why"].append({
                "answers_idx": ai, "idea_id": idea.get("id"),
                "why": build_why(idea, answers, dims, currency=cur, fx=FX),
            })
            out["tags"].append({
                "answers_idx": ai, "idea_id": idea.get("id"),
                "tags": build_tags(idea, currency=cur, fx=FX),
            })
    # detail：无国家（不套覆盖）+ 有覆盖（取一个真有 overrides 的 idea）+ 脏 idea
    for country in [None, "CA", "US"]:
        for idea in sample:
            out["detail"].append({
                "country": country, "idea_id": idea.get("id"),
                "detail": assemble(dict(idea), country),
            })
    # 脏 idea 触发 T-32 兜底
    dirty = {"id": "dirty-detail", "title": "  ", "one_liner": "x" * 300,
             "steps": ["", "ok step", "y" * 400], "pitfalls": [], "first_customers": None,
             "cost_breakdown": [{"item": "Tools", "amount": 80}, "junk-non-dict"],
             # 契约边界：amount 非数值字符串属契约外（Python 直接抛异常，库层快检保证不出现）
             "pricing_hint": "Charge $50 per visit.", "payback_days": 42.7}
    out["detail"].append({"country": None, "idea_id": "dirty-detail", "detail": assemble(dict(dirty), None)})

    # 脏 idea 触发 T-32 兜底
    dirty = {"id": "dirty-detail", "title": "  ", "one_liner": "x" * 300,
             "steps": ["", "ok step", "y" * 400], "pitfalls": [], "first_customers": None,
             "cost_breakdown": [{"item": "Tools", "amount": 80}, "junk-non-dict"],
             # 契约边界：amount 非数值字符串属契约外（Python 直接抛异常，库层快检保证不出现）
             "pricing_hint": "Charge $50 per visit.", "payback_days": 42.7}
    out["detail"].append({"country": None, "idea_id": "dirty-detail", "detail": assemble(dict(dirty), None)})

    out["inputs"] = {"ideas": sample, "dirty": dirty, "answers_raw": ANSWERS}
    dst = Path(__file__).resolve().parent / "expected_mwd.json"
    dst.write_text(json.dumps(out, ensure_ascii=False, indent=1), encoding="utf-8")
    print("expected ->", dst, "| ideas:", len(sample), "source:", source)

if __name__ == "__main__":
    main()

# -*- coding: utf-8 -*-
"""parity_cases.py — 生成 filter/score 对拍期望值（Python 侧为金标准）。

对拍口径：同一批对抗性输入，Python 引擎输出落 JSON，TS 侧逐项比对。
对抗面覆盖：正常值 / 缺字段 / 非法枚举 / 非列表类型 / 边界数值 / saturated 标记 / 排序 tiebreak。
"""
import json
import sys
from pathlib import Path

CORE = Path(__file__).resolve().parents[3] / "core"
sys.path.insert(0, str(CORE))

from engine.filter import hard_filter, relax_hours  # noqa: E402
from engine.score import score_idea, rank_ideas, match_pct  # noqa: E402
from engine.quiz import validate_answers  # noqa: E402

# --- 对抗性 idea 集（每条带 case 名，含各种脏字段） ---
IDEAS = [
    {"id": "clean-1", "status": "active", "capital_tier": "500-2k", "hours_per_week": "10-25",
     "countries": ["US"], "legal_blocks": [], "maturity": "growing", "wave": "ai-llm",
     "min_capital": 1200, "payback_days": 45, "risk_level": "medium", "recurring": True,
     "skills_needed": ["design", "sales"], "assets_needed": ["laptop"],
     "channel_ids": ["etsy", "facebook", "instagram"]},
    {"id": "saturated-1", "status": "active", "capital_tier": "<500", "hours_per_week": "<10",
     "countries": ["US", "CA"], "legal_blocks": ["UK"], "maturity": "saturated",
     "wave": "mobile-internet", "min_capital": 100, "payback_days": 10, "risk_level": "low",
     "recurring": False, "skills_needed": ["none"], "assets_needed": [],
     "channel_ids": []},
    {"id": "blocked-1", "status": "retired", "capital_tier": "2k-10k", "hours_per_week": "full",
     "countries": ["US"], "maturity": "emerging"},
    {"id": "dirty-1", "capital_tier": "bogus", "hours_per_week": None,
     "countries": "not-a-list", "legal_blocks": "also-not-list",
     "min_capital": -5, "payback_days": 0, "risk_level": "extreme", "recurring": "yes",
     "skills_needed": "design", "assets_needed": 42, "channel_ids": {}},
    {"id": "dirty-2", "status": "active", "capital_tier": "10k+", "hours_per_week": "full",
     "countries": ["UK"], "legal_blocks": ["UK"], "maturity": "mature", "wave": "bi-agent",
     "min_capital": 25000, "payback_days": 400, "risk_level": "high", "recurring": False,
     "skills_needed": ["coding", "writing", "cooking"], "assets_needed": ["laptop", "kitchen"],
     "channel_ids": ["shopify", "whatsapp"]},
    {"id": "tie-a", "status": "active", "capital_tier": "<500", "hours_per_week": "<10",
     "countries": ["US"], "maturity": "emerging", "wave": "ai-agent",
     "min_capital": 0, "payback_days": 30, "risk_level": "low", "recurring": True,
     "skills_needed": ["none"], "assets_needed": ["none"], "channel_ids": ["referral"]},
    {"id": "tie-b", "status": "active", "capital_tier": "<500", "hours_per_week": "<10",
     "countries": ["US"], "maturity": "emerging", "wave": "ai-agent",
     "min_capital": 0, "payback_days": 30, "risk_level": "low", "recurring": True,
     "skills_needed": ["none"], "assets_needed": ["none"], "channel_ids": ["referral"]},
    {"id": "tie-c", "status": "active", "capital_tier": "<500", "hours_per_week": "<10",
     "countries": ["US"], "maturity": "emerging", "wave": "ai-agent",
     "min_capital": 0, "payback_days": 45, "risk_level": "low", "recurring": True,
     "skills_needed": ["none"], "assets_needed": ["none"], "channel_ids": ["referral"]},
    # 非法 idea（非 dict）在 Python 里被跳过 —— 用 None 占位测试容错
    None,
    {"id": "payback-mid", "status": "active", "capital_tier": "500-2k", "hours_per_week": "10-25",
     "countries": ["SG"], "maturity": "growing", "wave": "local-service",
     "min_capital": 2000, "payback_days": 90, "risk_level": "medium", "recurring": True,
     "skills_needed": ["handyman"], "assets_needed": ["car"],
     "channel_ids": ["google-maps", "chamber"]},
]

ANSWERS = [
    {"country": "US", "capital": "500-2k", "hours": "10-25", "assets": ["laptop", "design"], "risk": "small_loss"},
    {"country": "UK", "capital": "10k+", "hours": "full", "assets": ["car", "kitchen", "local_network"], "risk": "can_absorb"},
    {"country": "SG", "capital": "bogus", "hours": None, "assets": "nope", "risk": 7},  # 脏答案
    {},  # 全空 → 引擎内部回退
]

RELAX_CASES = [
    {"hours": "<10", "country": "US"},
    {"hours": "10-25"},
    {"hours": "full"},
    {"hours": "bogus"},
    {},
]

def main():
    out = {"filter": [], "score": [], "rank": [], "match": [], "relax": []}
    # 契约：与真实引擎流程一致——answers 先经 validate_answers 规范化再进过滤/打分
    norm_answers = [validate_answers(a)[0] for a in ANSWERS]
    for ai, answers in enumerate(norm_answers):
        kept, saturated = hard_filter(IDEAS, answers)
        out["filter"].append({
            "answers_idx": ai,
            "kept": [{"id": k[0].get("id"), "saturated": k[1]} for k in kept],
            "saturated_count": saturated,
        })
        scored = [(score_idea(idea, answers), idea) for idea in IDEAS if isinstance(idea, dict)]
        out["score"].append({
            "answers_idx": ai,
            "scores": {idea["id"]: repr(total) for total, idea in scored},  # repr 保 double 精度
        })
        ranked = rank_ideas(scored)
        out["rank"].append({
            "answers_idx": ai,
            "order": [idea["id"] for _, idea in ranked],
        })
        out["match"].append({
            "answers_idx": ai,
            "pcts": {idea["id"]: match_pct(total) for total, idea in scored},
        })
    for ri, a in enumerate(RELAX_CASES):
        r = relax_hours(a)
        out["relax"].append({"case_idx": ri, "result": r})

    dst = Path(__file__).resolve().parent / "expected_filter_score.json"
    dst.write_text(json.dumps(out, ensure_ascii=False, indent=1), encoding="utf-8")
    print("expected ->", dst)

if __name__ == "__main__":
    main()

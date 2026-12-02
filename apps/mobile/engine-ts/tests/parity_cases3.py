# -*- coding: utf-8 -*-
"""parity_cases3.py — settings/store 状态机对拍期望值（Python 侧为金标准）。

沙箱 APP_DATA 跑真实 Python 状态层全流程：
get_state / save_answers 合并 / save_idea 幂等 / list_saved 排序 /
损坏静默重建 / compare_ideas / set_settings 非法值忽略 / save_last_result / remember_export_dir。
cached_at / paths（环境相关字段）剔除后比对。
"""
import json
import os
import shutil
import sys
import tempfile
from pathlib import Path

CORE = Path(__file__).resolve().parents[3] / "core"
SANDBOX = Path(tempfile.mkdtemp(prefix="p3_"))
os.environ["BIZSPARK_APP_DATA"] = str(SANDBOX)
os.environ["BIZSPARK_LOCALE"] = "en-US"
sys.path.insert(0, str(CORE))

import state.store as store  # noqa: E402
import state.settings as settings_mod  # noqa: E402

ANSWERS = [
    {"answers": {"country": "US", "capital": "500-2k"}},
    {"country": "CA", "capital": "<500", "hours": "<10"},
    {"assets": ["laptop", 123, "design"], "country": "UK", "bogus_key": {"x": 1}},
]

SETTINGS_PATCHES = [
    {"country": "ca", "library_check": False},
    {"country": "XX", "language": "zh-CN", "crash_notes": True},
    {"export_dir": "  D:\\tmp\\out  ", "follow_system_appearance": "yes"},
    {"unknown_key": 1, "crash_notes": False},
]

def scrub(obj):
    """剔除环境相关字段（时间戳/路径），保证跨端可比。"""
    if isinstance(obj, dict):
        return {k: scrub(v) for k, v in obj.items() if k not in ("cached_at", "paths")}
    if isinstance(obj, list):
        return [scrub(x) for x in obj]
    return obj

def main():
    out = {"flow": [], "settings": [], "corrupt": None}
    ideas_src = os.path.join(str(CORE), "data", "baseline_v1.json")

    # 1) 空状态 get_state
    st1, err1 = store.get_state({})
    out["flow"].append({"step": "get_state_empty", "result": scrub(st1), "err": err1})

    # 2) save_answers 逐题增量合并
    for i, a in enumerate(ANSWERS):
        r, e = store.save_answers(a)
        out["flow"].append({"step": f"save_answers[{i}]", "result": r, "err": e,
                            "last_answers": scrub(store.load_state()["last_answers"])})

    # 3) save_idea：新 / 重复 / 缺 id
    r, e = store.save_idea({"id": "bs-svc-review-reply-001", "match_pct": 87.9})
    out["flow"].append({"step": "save_idea_new", "result": r, "err": e})
    r, e = store.save_idea({"id": "bs-svc-review-reply-001", "match_pct": 1})
    out["flow"].append({"step": "save_idea_dup", "result": r, "err": e})
    r, e = store.save_idea({"noid": True})
    out["flow"].append({"step": "save_idea_bad", "result": r, "err": e})

    # 4) list_saved（卡片字段 + 排序）
    r, e = store.list_saved({})
    out["flow"].append({"step": "list_saved", "result": scrub(r), "err": e})

    # 5) save_last_result + get_state
    store.save_last_result({"ideas": [{"id": "a"}, {"id": "b"}], "checked": 312, "filtered": 44})
    st5, _ = store.get_state({})
    out["flow"].append({"step": "last_result", "result": scrub(st5["last_result"])})

    # 6) compare_ideas
    r, e = store.compare_ideas({"ids": ["bs-svc-review-reply-001", "bs-svc-pet-care-001"]})
    out["flow"].append({"step": "compare", "result": scrub(r), "err": e})
    r, e = store.compare_ideas({"ids": ["nope-1"]})
    out["flow"].append({"step": "compare_bad_len", "result": r, "err": e})
    r, e = store.compare_ideas({"ids": ["ghost-a", "ghost-b"]})
    out["flow"].append({"step": "compare_not_found", "result": r, "err": e})

    # 7) remember_export_dir（目录本身；绝对路径环境相关 → 行为等价断言）
    exp_dir = os.path.join(str(SANDBOX), "exports")
    os.makedirs(exp_dir, exist_ok=True)
    store.remember_export_dir(exp_dir)
    st7, _ = store.get_state({})
    ed = st7["export_dir"]
    out["flow"].append({"step": "export_dir",
                        "is_exports_dir": isinstance(ed, str) and ed.replace(chr(92), "/").endswith("/exports"),
                        "settings_match": scrub(st7["settings"])["export_dir"] == ed})

    # 8) settings 各补丁
    for i, patch in enumerate(SETTINGS_PATCHES):
        r, e = settings_mod.set_settings({"patch": patch})
        out["settings"].append({"patch_idx": i, "result": scrub(r), "err": e})

    # 9) 损坏静默重建：写坏 state.json → load → 空状态 + corrupt 留档
    sp = os.path.join(str(SANDBOX), "state.json")
    with open(sp, "w", encoding="utf-8") as f:
        f.write("{corrupted!!!")
    st9 = store.load_state()
    corrupt_files = [f for f in os.listdir(str(SANDBOX)) if f.startswith("state.json.corrupt-")]
    out["corrupt"] = {
        "rebuilt_first_run": st9["first_run"],
        "rebuilt_saved": st9["saved"],
        "corrupt_backup_count": len(corrupt_files),
    }

    # 10) 根不是 dict → 重建
    with open(sp, "w", encoding="utf-8") as f:
        f.write("[1,2,3]")
    st10 = store.load_state()
    corrupt_files2 = [f for f in os.listdir(str(SANDBOX)) if f.startswith("state.json.corrupt-")]
    out["corrupt"]["nondict_first_run"] = st10["first_run"]
    out["corrupt"]["nondict_backup_count"] = len(corrupt_files2)

    out["inputs"] = {"library_file": ideas_src, "sandbox": None}  # sandbox 不落盘（路径环境相关）
    dst = Path(__file__).resolve().parent / "expected_store.json"
    dst.write_text(json.dumps(out, ensure_ascii=False, indent=1), encoding="utf-8")
    shutil.rmtree(str(SANDBOX), ignore_errors=True)
    print("expected ->", dst)

if __name__ == "__main__":
    main()

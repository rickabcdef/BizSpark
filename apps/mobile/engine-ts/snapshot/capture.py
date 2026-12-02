# -*- coding: utf-8 -*-
"""capture.py — 手机版引擎移植的金标准抓取器（PM 2026-12-02）

以**桌面版 Python 引擎（源码运行）**为金标准，在沙箱 APP_DATA 里按剧本执行全部命令，
把每条 REQ/RESP 原样落盘到 golden/engine_golden.jsonl，导出文件落 golden/files/。

用法：python snapshot/capture.py
沙箱：BIZSPARK_APP_DATA 注入临时目录，绝不污染真实用户数据（paths.py 原生支持）。
"""

import json
import os
import subprocess
import sys
from pathlib import Path

ENGINE_TS = Path(__file__).resolve().parent.parent        # apps/mobile/engine-ts
MOBILE = ENGINE_TS.parent                                  # apps/mobile
CORE = MOBILE.parent / "core"                              # apps/core
GOLDEN = ENGINE_TS / "golden"
FILES = GOLDEN / "files"
SANDBOX = GOLDEN / "_sandbox"

ANSWERS = {"country": "US", "capital": "2k-10k", "hours": "10-25",
           "assets": ["laptop", "design"], "risk": "small_loss"}
BAD_ANSWERS = {"country": "XX", "capital": "bogus", "hours": "999",
               "assets": ["ufo", "laptop", ""], "risk": "huge"}   # 回退契约快照


def build_script():
    """剧本：占位符 {IDEA1}/{IDEA2} 由 diagnose 响应动态填充。"""
    return [
        {"cmd": "ping"},
        {"cmd": "get_settings"},
        {"cmd": "set_settings", "payload": {"patch": {"library_check": False}}},
        {"cmd": "get_settings"},
        {"cmd": "get_state"},
        {"cmd": "save_answers", "payload": {"answers": ANSWERS}},
        {"cmd": "diagnose", "payload": {"answers": ANSWERS}, "derive": True},
        {"cmd": "diagnose", "payload": {"answers": BAD_ANSWERS}},   # 回退契约
        {"cmd": "get_idea", "payload": {"id": "{IDEA1}"}},
        {"cmd": "save_idea", "payload": {"id": "{IDEA1}"}},
        {"cmd": "save_idea", "payload": {"id": "{IDEA1}"}},          # 去重契约
        {"cmd": "save_idea", "payload": {"id": "{IDEA2}"}},
        {"cmd": "list_saved"},
        {"cmd": "compare_ideas", "payload": {"ids": ["{IDEA1}", "{IDEA2}"]}},
        {"cmd": "export_plan", "payload": {"id": "{IDEA1}", "path": str(FILES)}},
        {"cmd": "export_csv", "payload": {"id": "{IDEA1}", "path": str(FILES)}},
        {"cmd": "get_state"},
        {"cmd": "check_library"},
        {"cmd": "log_crash", "payload": {"code": "TEST_CODE", "version": "1.0.0"}},
        {"cmd": "clear_saved"},
        {"cmd": "list_saved"},
        {"cmd": "ping"},
    ]


def main():
    FILES.mkdir(parents=True, exist_ok=True)
    SANDBOX.mkdir(parents=True, exist_ok=True)
    env = dict(os.environ, BIZSPARK_APP_DATA=str(SANDBOX), PYTHONIOENCODING="utf-8")
    proc = subprocess.Popen([sys.executable, str(CORE / "main.py")],
                            stdin=subprocess.PIPE, stdout=subprocess.PIPE,
                            stderr=subprocess.PIPE, env=env, cwd=str(CORE), text=True,
                            encoding="utf-8")
    ready = proc.stdout.readline().strip()
    script = build_script()
    pairs = []
    idea_ids = []
    for i, item in enumerate(script):
        payload = dict(item.get("payload") or {})
        if item.get("derive") and idea_ids:
            payload = {"answers": ANSWERS}  # diagnose 不注入
        # 动态填充 idea id
        for k, v in list(payload.items()):
            if isinstance(v, str) and v in ("{IDEA1}", "{IDEA2}"):
                payload[k] = idea_ids[0] if v == "{IDEA1}" else idea_ids[1]
            if isinstance(v, list):
                payload[k] = [idea_ids[0] if x == "{IDEA1}" else (idea_ids[1] if x == "{IDEA2}" else x) for x in v]
        req_id = f"r-{i+1:04d}"
        req = {"req_id": req_id, "cmd": item["cmd"], "payload": payload}
        proc.stdin.write(json.dumps(req) + "\n")
        proc.stdin.flush()
        resp = json.loads(proc.stdout.readline())
        pairs.append({"req": req, "resp": resp})
        if item["cmd"] == "diagnose" and resp.get("ok"):
            ideas = (resp.get("data") or {}).get("ideas") or []
            ids = [x.get("id") for x in ideas if x.get("id")]
            if len(ids) >= 2 and not idea_ids:
                idea_ids = ids[:2]
    proc.stdin.close()
    proc.wait(timeout=10)

    out = GOLDEN / "engine_golden.jsonl"
    with open(out, "w", encoding="utf-8") as f:
        for p in pairs:
            f.write(json.dumps(p, ensure_ascii=False) + "\n")
    print(f"金标准已写入 {out}（{len(pairs)} 条）")
    bad = [p["resp"] for p in pairs if not p["resp"].get("ok")]
    print(f"非 ok 响应: {len(bad)} 条")
    for b in bad[:5]:
        print("  ", b.get("req_id") if "req_id" in b else "", b.get("error"))
    files = sorted(os.listdir(FILES))
    print("导出文件:", files)


if __name__ == "__main__":
    main()

#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""
Buzidea 商店图标套装派生脚本（Microsoft Store / Windows）。

输入：方形全幅母版 PNG（1:1，1536x1536，无白边）。
输出：
  - msix/  Square44/71/150/310 Logo × 100/125/150/200/250/300/400 缩放变体
  - store/ StoreLogo × 100/125/150/200/400 缩放变体
  - .ico   Windows 多尺寸帧 16/24/32/48/64/256
  - icon_1024.png 备用母版（Mac 第二站留存）
  - manifest.json 尺寸清单

规格来源：Microsoft Learn《Construct your Windows App's Icon》
https://learn.microsoft.com/en-us/windows/apps/design/iconography/app-icon-construction

用法：
  python build-store-icons.py
路径在下方 CONFIG 区按实际工程位置调整。
"""

import os
import json
import datetime
from PIL import Image

# ---------- CONFIG ----------
# 母版目录（方形全幅母版 1536）
MASTER_DIR = r"D:\项目图标和名字\BizSpark（生意快启）\软件图标和名字3\定稿图标\方形母版"
# 套装输出根目录
OUT_ROOT = r"D:\项目图标和名字\BizSpark（生意快启）\软件图标和名字3\定稿图标\商店图标套装"

# 每组：输出目录名, 母版文件名, ico 文件名
JOBS = [
    ("A_深蓝橙店", "Buzidea_A_深蓝橙店_方形母版1536.png", "Buzidea_A.ico"),
    ("B_橙底白店", "Buzidea_B_橙底白店_方形母版1536.png", "Buzidea_B.ico"),
]

# 包内 Logo 基准尺寸
LOGOS = {
    "Square44x44Logo": 44,
    "Square71x71Logo": 71,
    "Square150x150Logo": 150,
    "Square310x310Logo": 310,
}
SCALES = [100, 125, 150, 200, 250, 300, 400]
STORE_SCALES = [100, 125, 150, 200, 400]
ICO_SIZES = [16, 24, 32, 48, 64, 256]
# ----------------------------


def main():
    manifest = {"generated": datetime.datetime.now().isoformat(timespec="seconds"), "items": {}}

    for folder, src_name, ico_name in JOBS:
        im = Image.open(os.path.join(MASTER_DIR, src_name)).convert("RGB")
        out_dir = os.path.join(OUT_ROOT, folder)
        msix_dir = os.path.join(out_dir, "msix")
        store_dir = os.path.join(out_dir, "store")
        os.makedirs(msix_dir, exist_ok=True)
        os.makedirs(store_dir, exist_ok=True)
        assets = []

        for logo, base in LOGOS.items():
            for scale in SCALES:
                px = round(base * scale / 100)
                fn = f"{logo}.scale-{scale}.png"
                im.resize((px, px), Image.LANCZOS).save(os.path.join(msix_dir, fn))
                assets.append({"file": f"msix/{fn}", "size": f"{px}x{px}"})

        for scale in STORE_SCALES:
            px = round(300 * scale / 100)
            fn = f"StoreLogo.scale-{scale}.png"
            im.resize((px, px), Image.LANCZOS).save(os.path.join(store_dir, fn))
            assets.append({"file": f"store/{fn}", "size": f"{px}x{px}"})

        im.save(os.path.join(out_dir, ico_name), format="ICO",
                sizes=[(n, n) for n in ICO_SIZES])
        assets.append({"file": ico_name, "size": "16/24/32/48/64/256 多帧"})

        im.resize((1024, 1024), Image.LANCZOS).save(os.path.join(out_dir, "icon_1024.png"))
        assets.append({"file": "icon_1024.png", "size": "1024x1024"})

        manifest["items"][folder] = {"source": src_name, "assets": assets}

    with open(os.path.join(OUT_ROOT, "manifest.json"), "w", encoding="utf-8") as f:
        json.dump(manifest, f, ensure_ascii=False, indent=2)

    print("done:", OUT_ROOT)


if __name__ == "__main__":
    main()

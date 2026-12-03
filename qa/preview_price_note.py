# -*- coding: utf-8 -*-
"""临时预览：在详情页成本卡合计行下方叠加价格参考小字（B 案中性文案）。
仅出预览图，不改入库代码。"""
from PIL import Image, ImageDraw, ImageFont
import os

BASE = r"D:\XiangMu\Project\BizSpark\qa\reports\visual"
OUT = r"D:\XiangMu\Project\BizSpark\qa\reports"

INK3 = (140, 152, 165)  # --ink-3 浅灰小字

# 合计行下方小字位置（1440×900 基线，中英模板同坐标）
TEXT_X = 328
TEXT_Y = 496
FONT_EN = r"C:\Windows\Fonts\segoeui.ttf"
FONT_ZH = r"C:\Windows\Fonts\msyh.ttc"

jobs = [
    (os.path.join(BASE, "en", "04-detail.png"),
     "Reference prices only; actual local costs vary.",
     FONT_EN, os.path.join(OUT, "preview-price-note-en.png")),
    (os.path.join(BASE, "cn", "04-detail.png"),
     "以上为参考价格，各地实际支出会有差异。",
     FONT_ZH, os.path.join(OUT, "preview-price-note-zh.png")),
]

for src, text, font_path, dst in jobs:
    im = Image.open(src).convert("RGB")
    d = ImageDraw.Draw(im)
    font = ImageFont.truetype(font_path, 12)
    d.text((TEXT_X, TEXT_Y), text, font=font, fill=INK3)
    im.save(dst)
    print("saved", dst, im.size)

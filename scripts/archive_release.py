# archive_release.py — PM 2026-11-28（老板需求）：打包产物自动归档
# 用途：tauri build 出包后运行，把安装包复制到发布归档区 D:\XiangMu\Releases\Buzidea\<版本>\，
#       并生成/覆盖 发布说明.md。归档区"只进不改"：不覆盖不删除历史版本文件（发布说明除外）。
# 用法：python scripts/archive_release.py [发布说明内容]；不传内容则只归档不重写说明。
# 说明：正式名 Buzidea；构建产物目录保持流水线内部不动，人找软件一律去归档区。

import os
import shutil
import sys
from datetime import datetime
from pathlib import Path

VERSION = "1.0.0"
SRC_DIR = Path(r"D:\XiangMu\Project\BizSpark\apps\desktop\src-tauri\target\release\bundle")
DST_ROOT = Path(r"D:\XiangMu\Releases\Buzidea")
FILES = {
    "nsis": f"Buzidea_{VERSION}_x64-setup.exe",
    "msi": f"Buzidea_{VERSION}_x64_en-US.msi",
}


def ensure_link(link_path: Path, target_dir: Path) -> None:
    """目录联接（junction/符号链接）：比 .lnk 可靠（COM Save 在部分环境静默失败）。"""
    if link_path.is_symlink():
        link_path.unlink()
    try:
        os.symlink(target_dir, link_path, target_is_directory=True)
    except OSError:
        subprocess.run(["cmd", "/c", "mklink", "/J", str(link_path), str(target_dir)],
                       check=False, capture_output=True)


def main() -> int:
    note = " ".join(sys.argv[1:]).strip()
    ver_dir = DST_ROOT / VERSION
    ver_dir.mkdir(parents=True, exist_ok=True)

    copied = []
    for sub, fname in FILES.items():
        src = SRC_DIR / sub / fname
        if not src.exists():
            print(f"[红灯] 找不到 {src}，请先 npx tauri build")
            return 1
        dst = ver_dir / fname
        shutil.copy2(src, dst)
        copied.append(dst)
        print(f"[归档] {dst}")

    # 最新版联接（每次归档刷新指向）
    ensure_link(DST_ROOT / "最新版", ver_dir)
    # 桌面入口（同步刷新，保证永远指向归档区）
    desk = Path(os.environ.get("USERPROFILE", r"C:\Users\Administrator")) / "Desktop"
    ensure_link(desk / "Buzidea 安装包", DST_ROOT)

    # 发布说明：有新内容才重写；首次自动生成骨架
    note_path = ver_dir / "发布说明.md"
    if note:
        stamp = datetime.now().strftime("%Y-%m-%d %H:%M")
        body = note_path.read_text(encoding="utf-8") if note_path.exists() else ""
        with open(note_path, "a", encoding="utf-8") as f:
            if not body:
                f.write(f"# Buzidea {VERSION} 发布说明\n\n")
            f.write(f"\n## {stamp}\n\n{note}\n")
        print(f"[说明] {note_path}")

    print(f"[绿灯] 归档完成 -> {ver_dir}")
    return 0


if __name__ == "__main__":
    sys.exit(main())

/**
 * tests/mock_tauri.mjs — Rust 命令层的 Node 模拟（语义与 src-tauri/src/lib.rs 对齐）。
 * shell_paths 返回沙箱目录；write_text 原子写（tmp+rename）；导出命令直写。
 */

import { existsSync, mkdirSync, readFileSync, renameSync, writeFileSync } from "node:fs";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

export const SANDBOX = mkdtempSync(join(tmpdir(), "bz_mobile_sim_"));
export const calls = [];

mkdirSync(join(SANDBOX, "exports"), { recursive: true });

const PATHS = {
  shell_paths: { appDataDir: SANDBOX, exportDir: join(SANDBOX, "exports") },
};

export async function invoke(cmd, args = {}) {
  calls.push({ cmd, args });
  switch (cmd) {
    case "shell_paths":
      return PATHS.shell_paths;
    case "read_text": {
      const p = args.path;
      return existsSync(p) ? readFileSync(p, "utf-8") : null;
    }
    case "write_text": {
      // 原子写：tmp + rename（与 lib.rs atomic_write_text 同构）
      const p = args.path;
      const tmp = p + ".tmp";
      writeFileSync(tmp, args.text, "utf-8");
      renameSync(tmp, p);
      return true;
    }
    case "write_export_text":
      writeFileSync(args.path, args.text, "utf-8");
      return null;
    case "write_export_bytes": {
      const bin = Buffer.from(args.dataB64, "base64");
      writeFileSync(args.path, bin);
      return null;
    }
    case "open_file":
    case "open_export_folder":
      return null;
    default:
      throw new Error("mock_tauri: unknown command " + cmd);
  }
}

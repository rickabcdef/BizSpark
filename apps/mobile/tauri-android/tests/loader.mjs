/**
 * tests/loader.mjs — 桥接模拟测试的模块解析钩子。
 * 把 tauri-android 的构建期别名换成本地文件：
 * - "@tauri-apps/api/core" → mock_tauri.mjs（模拟 Rust 命令层，落沙箱磁盘）
 * - "@engine/<path>"       → engine-ts 源文件
 * - "*.json?raw"           → data: URL 模块（export default 文件文本，模拟 vite ?raw）
 */
import { readFileSync } from "node:fs";
import { pathToFileURL, fileURLToPath } from "node:url";
import { dirname, join, resolve as resolvePath } from "node:path";

const HERE = dirname(fileURLToPath(import.meta.url));
const ENGINE_SRC = resolvePath(HERE, "../../engine-ts/src");

export async function resolve(specifier, context, next) {
  if (specifier === "@tauri-apps/api/core") {
    return next(pathToFileURL(join(HERE, "mock_tauri.mjs")).href, context);
  }
  if (specifier.startsWith("@engine/")) {
    const p = specifier.slice("@engine/".length);
    return next(pathToFileURL(join(ENGINE_SRC, p)).href, context);
  }
  if (specifier.endsWith("?raw")) {
    const realPath = specifier.startsWith("@")
      ? null
      : resolvePath(dirname(fileURLToPath(context.parentURL ?? "")), specifier.slice(0, -4));
    if (realPath) {
      const text = readFileSync(realPath, "utf-8");
      return next("data:text/javascript," + encodeURIComponent("export default " + JSON.stringify(text)), context);
    }
  }
  return next(specifier, context);
}

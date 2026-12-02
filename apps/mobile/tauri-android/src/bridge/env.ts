/**
 * bridge/env.ts — 手机壳层的引擎环境组装（PM 2026-12-02，M2）。
 *
 * 设计（铁律）：引擎 12 个模块是同步接口（M1 对拍冻结，不改签名）→
 * 手机壳层在启动时把 state.json / library 预读进内存做虚拟 FS：
 * - 读：内存缓存（库基线为构建期打包的 JSON，不经文件系统）
 * - 写：内存缓存 + 防抖落盘（Tauri invoke → Rust 原子写）
 * - 导出文件：同步 handler 写内存缓冲，bridge 统一落真实磁盘（cmd.ts）
 *
 * 裁剪口径（M1 定稿）：license 三命令不接；zhpack 恒 en-US；
 * check_library/apply_delta 不接（手机库随版本打包，无在线更新）。
 */
import { invoke } from "@tauri-apps/api/core";
import baselineText from "../mobile-data/baseline_v1.json?raw";
import fallbackText from "../mobile-data/fallback_ideas.json?raw";
import type { StoreEnv, StoreFs, StorePaths } from "@engine/state/store.ts";
import type { SettingsEnv } from "@engine/state/settings.ts";

export interface ShellPaths {
  appDataDir: string;
  exportDir: string;
}

let shellPaths: ShellPaths | null = null;

/** 启动时调用一次：壳返回数据目录与导出目录（并确保目录存在）。 */
export async function initEngine(): Promise<ShellPaths> {
  if (shellPaths) return shellPaths;
  shellPaths = (await invoke("shell_paths")) as ShellPaths;
  return shellPaths;
}

// ---- 虚拟 FS：真实文件键 → 内容缓存 ----
const fileCache = new Map<string, string | null>();
const dirty = new Set<string>();
const knownDirs = new Set<string>();
let flushTimer: number | null = null;

function scheduleFlush(): void {
  if (flushTimer !== null) return;
  flushTimer = window.setTimeout(() => {
    flushTimer = null;
    flushDirty();
  }, 300);
}

async function flushDirty(): Promise<void> {
  for (const p of dirty) {
    const text = fileCache.get(p);
    if (text === undefined || text === null) continue;
    try {
      await invoke("write_text", { path: p, text });
    } catch {
      /* 落盘失败静默：下次写入重试；状态仍在内存，会话内功能不受损 */
    }
  }
  dirty.clear();
}

/** 引擎环境单例；initEngine 完成后方可使用。 */
export function engineEnv(): StoreEnv {
  if (!shellPaths) throw new Error("engine env not initialized");
  const dataDir = shellPaths.appDataDir;
  const statePath = dataDir + "/state.json";
  const currentLibPath = dataDir + "/library/current.json";
  const BASELINE = "__bundled_baseline__";
  const FALLBACK = "__bundled_fallback__";
  fileCache.set(statePath, null); // 启动时 Rust 侧已把现值并入（见 readStateFile 注入）

  const fs: StoreFs = {
    exists(p) {
      return fileCache.has(p) || p === BASELINE || p === FALLBACK;
    },
    isDir(p) {
      return knownDirs.has(p);
    },
    read(p) {
      if (p === BASELINE) return baselineText;
      if (p === FALLBACK) return fallbackText;
      return fileCache.get(p) ?? null;
    },
    readStateFile(p) {
      return fileCache.get(p) ?? null;
    },
    writeStateFile(p, text) {
      fileCache.set(p, text);
      dirty.add(p);
      scheduleFlush();
      return true;
    },
    renameCorrupt(p) {
      fileCache.set(p, null); // 坏文件留档语义：内存态丢弃，落盘文件由下次原子写覆盖
    },
    getmtime(p) {
      return fileCache.has(p) ? Date.now() : null;
    },
  };

  const paths: StorePaths = {
    statePath: () => statePath,
    ensureAppDirs: () => {},
    currentLibraryPath: () => currentLibPath,
    baselineReadonlyPath: () => BASELINE,
    fallbackIdeasPath: () => FALLBACK,
    licensePath: () => dataDir + "/license.dat",
    allPaths: () => ({}),
  };

  const settingsEnv: SettingsEnv = {
    buildMode: () => "store",
    systemLang: () => "en-US",
    defaultExportDir: () => shellPaths!.exportDir,
  };

  return {
    paths,
    fs,
    settingsEnv,
    libraryChain: () => [currentLibPath],
    nowIso: () => new Date().toISOString(),
    today: () => new Date().toISOString().slice(0, 10),
  };
}

/** 导出目录登记（真实磁盘目录，供 rememberExportDir 的 isDir 判断）。 */
export function registerRealDir(dir: string): void {
  knownDirs.add(dir);
}

/** 启动预热：把已存在的 state.json / library/current.json 读进缓存。 */
export async function preloadStateFiles(): Promise<void> {
  if (!shellPaths) return;
  const dataDir = shellPaths.appDataDir;
  const keys = [dataDir + "/state.json", dataDir + "/library/current.json"];
  for (const k of keys) {
    try {
      const text = (await invoke<string | null>("read_text", { path: k })) ?? null;
      fileCache.set(k, text);
    } catch {
      fileCache.set(k, null);
    }
  }
}

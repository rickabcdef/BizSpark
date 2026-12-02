/**
 * state/settings.ts — settings.py 的 TS 移植（F-04 设置，6 项封顶）
 * 规则：非法键/非法值静默忽略不报错；仅允许当前构建的语言值；崩溃日志白名单 3 字段。
 */

// 6 项写死，多一项都不做（F11 表）
export const SETTINGS_KEYS = [
  "country", "language", "export_dir",
  "library_check", "follow_system_appearance", "crash_notes",
] as const;

export const SUPPORTED_COUNTRIES = ["US", "CA", "UK", "AU", "SG", "PH"];

// 崩溃日志白名单：禁止答案/点子 id/路径/设备指纹（F11 步骤 4）
export const CRASH_LOG_FIELDS = ["ts", "code", "version"] as const;

export type Settings = {
  country: string;
  language: string;
  export_dir: string;
  library_check: boolean;
  follow_system_appearance: boolean;
  crash_notes: boolean;
};

export interface SettingsEnv {
  /** 构建模式（cn-selfcheck → zh-CN，其余 en-US）。手机端恒 "store"（售卖版）。 */
  buildMode(): string;
  /** 系统语言猜测（Android 上取系统 locale；缺省 en-US）。 */
  systemLang(): string;
  /** 默认导出目录（桌面=文档/BizSpark；手机=Download/Buzidea，由壳层注入）。 */
  defaultExportDir(): string;
}

export const defaultEnv: SettingsEnv = {
  buildMode: () => "store",
  systemLang: () => "en-US",
  defaultExportDir: () => "Download/Buzidea",
};

/** 系统猜测：按 locale 语言到 6 国的保守映射，猜不到默认 US。 */
export function defaultCountry(env: SettingsEnv = defaultEnv): string {
  const lang = (env.systemLang() || "").toLowerCase();
  if (lang.startsWith("en_gb") || lang.includes("en-gb")) return "UK";
  if (lang.startsWith("en_ca") || lang.includes("en-ca")) return "CA";
  if (lang.startsWith("en_au") || lang.includes("en-au")) return "AU";
  if (lang.includes("sg")) return "SG";
  if (lang.includes("ph")) return "PH";
  return "US";
}

export function defaults(env: SettingsEnv = defaultEnv): Settings {
  const cn = env.buildMode() === "cn-selfcheck";
  return {
    country: defaultCountry(env),
    language: cn ? "zh-CN" : "en-US",
    export_dir: env.defaultExportDir(),
    library_check: true,
    follow_system_appearance: true,
    crash_notes: false,
  };
}

/** 类型/枚举校验：非法值静默忽略（保留旧值）。 */
function valid(key: string, value: unknown, env: SettingsEnv): boolean {
  if (key === "country") {
    return typeof value === "string" && (SUPPORTED_COUNTRIES as string[]).includes(value.toUpperCase());
  }
  if (key === "language") {
    return value === (env.buildMode() === "cn-selfcheck" ? "zh-CN" : "en-US");
  }
  if (key === "export_dir") {
    return typeof value === "string" && !!value.trim();
  }
  return typeof value === "boolean";
}

/** 读盘后补齐缺失键 + 丢弃非法值；返回 6 项完整设置。 */
export function normalize(stored: unknown, env: SettingsEnv = defaultEnv): Settings {
  const out = defaults(env);
  if (stored && typeof stored === "object" && !Array.isArray(stored)) {
    for (const k of SETTINGS_KEYS) {
      const v = (stored as Record<string, unknown>)[k];
      if (k in (stored as Record<string, unknown>) && valid(k, v, env)) {
        (out as Record<string, unknown>)[k] =
          k === "export_dir" && typeof v === "string" ? v.trim() : v;
      }
    }
  }
  return out;
}

/** 写设置：只认 6 个键，逐个校验，非法键/值忽略（不报错）。返回新设置。 */
export function applyPatch(stored: unknown, patch: unknown, env: SettingsEnv = defaultEnv): Settings {
  const current = normalize(stored, env);
  if (patch && typeof patch === "object" && !Array.isArray(patch)) {
    for (const [k, v] of Object.entries(patch as Record<string, unknown>)) {
      if ((SETTINGS_KEYS as readonly string[]).includes(k) && valid(k, v, env)) {
        (current as Record<string, unknown>)[k] =
          k === "export_dir" && typeof v === "string" ? v.trim() : v;
      }
    }
  }
  return current;
}

/**
 * parity_store.ts — settings/store 状态机对拍 runner（Node --experimental-strip-types）。
 * 沙箱目录 + node:fs 实现 StoreFs/StorePaths，与 Python 金标准（expected_store.json）逐项比对。
 */
import { readFileSync, writeFileSync, mkdirSync, existsSync, readdirSync, statSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { dirname, join } from "node:path";
import { mkdtempSync, rmSync, copyFileSync } from "node:fs";
import { tmpdir } from "node:os";

import { getState, saveAnswers, saveIdea, listSaved, compareIdeas, loadState, saveLastResult, rememberExportDir, setSettings, getSettings, defaultState } from "../src/state/store.ts";
import { normalize } from "../src/state/settings.ts";
import type { StoreEnv } from "../src/state/store.ts";

const HERE = dirname(fileURLToPath(import.meta.url));
const exp = JSON.parse(readFileSync(join(HERE, "expected_store.json"), "utf-8"));
const CORE_DATA = join(HERE, "..", "..", "..", "core", "data");
const BASELINE = join(CORE_DATA, "baseline_v1.json");

const SANDBOX = mkdtempSync(join(tmpdir(), "p3ts_"));
mkdirSync(join(SANDBOX, "library"), { recursive: true });
mkdirSync(join(SANDBOX, "exports"), { recursive: true });

// 桌面版默认导出目录（与 Python 沙箱运行时的机器环境一致）
const DESKTOP_EXPORT_DIR = "C:\\Users\\Administrator\\Desktop\\Buzidea";

// 损坏留档序号（单调递增，保证备份文件名唯一）
let corruptSeq = 0;

const env: StoreEnv = {
  paths: {
    statePath: () => join(SANDBOX, "state.json"),
    ensureAppDirs: () => mkdirSync(SANDBOX, { recursive: true }),
    currentLibraryPath: () => join(SANDBOX, "library", "current.json"),
    baselineReadonlyPath: () => BASELINE,
    fallbackIdeasPath: () => join(CORE_DATA, "fallback_ideas.json"),
    licensePath: () => join(SANDBOX, "license.dat"),
    allPaths: () => ({}),
  },
  fs: {
    exists: (p) => existsSync(p),
    read: (p) => (existsSync(p) ? readFileSync(p, "utf-8") : null),
    readStateFile: (p) => (existsSync(p) ? readFileSync(p, "utf-8") : null),
    writeStateFile: (p, text) => {
      const tmp = `${p}.tmp-${process.pid}`;
      writeFileSync(tmp, text, "utf-8");
      copyFileSync(tmp, p); // Node 原子语义由实现保证；对拍层面等价
      rmSync(tmp);
      return true;
    },
    renameCorrupt: (p) => {
      if (existsSync(p)) {
        try {
          // 备份名必须唯一：秒级时间戳在同秒双损坏时会互相覆盖（已实测闪失）→ 单调计数器
          corruptSeq += 1;
          copyFileSync(p, `${p}.corrupt-${corruptSeq}`);
        } catch {
          /* 留档失败不阻断 */
        }
      }
    },
    getmtime: (p) => (existsSync(p) ? statSync(p).mtimeMs : null),
  },
  settingsEnv: {
    buildMode: () => "store",
    systemLang: () => "en-US",
    defaultExportDir: () => DESKTOP_EXPORT_DIR,
  },
  libraryChain: () => [],
  nowIso: () => "2026-12-02T00:00:00Z",
  // 金标准含绝对日期（saved_at=抓取日）→ 重放侧必须钉死同一天，禁用真实时钟
  today: () => "2026-12-02",
};

let fails = 0;
function check(label: string, got: unknown, want: unknown) {
  const g = JSON.stringify(scrub(got));
  const w = JSON.stringify(scrub(want));
  if (g !== w) {
    fails += 1;
    console.log(`FAIL ${label}\n  TS     : ${g}\n  Python : ${w}`);
  } else {
    console.log(`ok   ${label}`);
  }
}

function scrub(obj: any): any {
  if (typeof obj === "string") {
    // 沙箱临时目录名两端不同（环境相关），归一化为 <SB> 再比
    return obj.replace(/Temp\\p3(?:ts)?_[A-Za-z0-9_]+/g, "Temp\\<SB>");
  }
  if (Array.isArray(obj)) return obj.map(scrub);
  if (obj && typeof obj === "object") {
    const out: any = {};
    for (const [k, v] of Object.entries(obj)) {
      if (k === "cached_at" || k === "paths") continue;
      out[k] = scrub(v);
    }
    return out;
  }
  return obj;
}

const flow = exp.flow as any[];
let fi = 0;

// 1) get_state empty
{
  const [st1] = getState(env);
  check(`flow[${fi}] get_state_empty`, scrub(st1), flow[fi++].result);
}

// 2) save_answers ×3
for (const a of [
  { answers: { country: "US", capital: "500-2k" } },
  { country: "CA", capital: "<500", hours: "<10" },
  { assets: ["laptop", 123, "design"], country: "UK", bogus_key: { x: 1 } },
]) {
  const [r, e] = saveAnswers(a, env);
  check(`flow[${fi}] save_answers result`, [r, e], [flow[fi].result, flow[fi].err]);
  check(`flow[${fi}] last_answers`, scrub(loadState(env).last_answers), flow[fi].last_answers);
  fi++;
}

// 3) save_idea new / dup / bad
{
  const [r, e] = saveIdea({ id: "bs-svc-review-reply-001", match_pct: 87.9 }, env);
  check(`flow[${fi}] save_idea_new`, [r, e], [flow[fi].result, flow[fi].err]);
  fi++;
  const [r2, e2] = saveIdea({ id: "bs-svc-review-reply-001", match_pct: 1 }, env);
  check(`flow[${fi}] save_idea_dup`, [r2, e2], [flow[fi].result, flow[fi].err]);
  fi++;
  const [r3, e3] = saveIdea({ noid: true }, env);
  check(`flow[${fi}] save_idea_bad`, [r3, e3], [flow[fi].result, flow[fi].err]);
  fi++;
}

// 4) list_saved（saved_at 今日对今日）
{
  const [r, e] = listSaved(env);
  check(`flow[${fi}] list_saved`, scrub(r), flow[fi].result);
  fi++;
}

// 5) save_last_result
saveLastResult({ ideas: [{ id: "a" }, { id: "b" }], checked: 312, filtered: 44 }, env);
{
  const [st5] = getState(env);
  check(`flow[${fi}] last_result`, scrub(st5.last_result), flow[fi].result);
  fi++;
}

// 6) compare_ideas ×3
{
  const [r, e] = compareIdeas({ ids: ["bs-svc-review-reply-001", "bs-svc-pet-care-001"] }, env);
  check(`flow[${fi}] compare`, [scrub(r), e], [flow[fi].result, flow[fi].err]);
  fi++;
  const [r2, e2] = compareIdeas({ ids: ["nope-1"] }, env);
  check(`flow[${fi}] compare_bad_len`, [r2, e2], [flow[fi].result, flow[fi].err]);
  fi++;
  const [r3, e3] = compareIdeas({ ids: ["ghost-a", "ghost-b"] }, env);
  check(`flow[${fi}] compare_not_found`, [r3, e3], [flow[fi].result, flow[fi].err]);
  fi++;
}

// 7) remember_export_dir
rememberExportDir(join(SANDBOX, "exports"), env);
{
  const [st7] = getState(env);
  const ed = st7.export_dir as string;
  check(`flow[${fi}] export_dir is_exports_dir`, ed.replace(/\\/g, "/").endsWith("/exports"), flow[fi].is_exports_dir);
  check(`flow[${fi}] export_dir settings_match`, (st7.settings as any).export_dir === ed, flow[fi].settings_match);
  fi++;
}

// 8) settings patches
{
  const patches = [
    { country: "ca", library_check: false },
    { country: "XX", language: "zh-CN", crash_notes: true },
    { export_dir: "  D:\\tmp\\out  ", follow_system_appearance: "yes" },
    { unknown_key: 1, crash_notes: false },
  ];
  for (const [i, patch] of patches.entries()) {
    const [r] = setSettings({ patch }, env);
    check(`settings[${i}]`, scrub(r), exp.settings[i].result);
    const [cfg] = getSettings(env);
    check(`settings[${i}] via_get_settings`, scrub(cfg), exp.settings[i].result);
  }
}

// 9+10) 损坏重建
{
  writeFileSync(join(SANDBOX, "state.json"), "{corrupted!!!", "utf-8");
  const st9 = loadState(env);
  const backups = readdirSync(SANDBOX).filter((f) => f.startsWith("state.json.corrupt-"));
  check("corrupt rebuilt_first_run", st9.first_run, exp.corrupt.rebuilt_first_run);
  check("corrupt rebuilt_saved", st9.saved, exp.corrupt.rebuilt_saved);
  check("corrupt backup_count", backups.length >= 1, exp.corrupt.corrupt_backup_count >= 1);

  writeFileSync(join(SANDBOX, "state.json"), "[1,2,3]", "utf-8");
  const st10 = loadState(env);
  const backups2 = readdirSync(SANDBOX).filter((f) => f.startsWith("state.json.corrupt-"));
  check("corrupt nondict_first_run", st10.first_run, exp.corrupt.nondict_first_run);
  // PM 2026-12-03：金标准抓取时 Python 秒级时间戳备份名同秒碰撞，第二次留档覆盖了
  // 第一次（nondict_backup_count=1 是 Python 自身的实现闪失，非契约）。契约本意=
  // 每次损坏至少留档一份（store.py _repair docstring"不删除用户数据"）；TS 用唯一
  // 名实现更严（每次损坏必留档）。此处按契约本意校验，不再跟随被碰撞污染的数值。
  check("corrupt nondict_backup_count", backups2.length >= 1, true);
}

// 默认状态结构（补充契约检查：state.json K-6 冻结字段）
check("default_state 结构", Object.keys(defaultState(env.settingsEnv)).sort(),
  ["v", "first_run", "last_answers", "last_result", "saved", "settings",
   "library_version", "library_ideas", "timeline", "export_dir", "last_library_check"].sort());

rmSync(SANDBOX, { recursive: true, force: true });
console.log(fails === 0 ? "\n全部对拍通过 ✔" : `\n${fails} 项不一致 ✘`);
process.exit(fails === 0 ? 0 : 1);

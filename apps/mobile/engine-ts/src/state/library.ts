/**
 * state/library.ts — engine/__init__.py 库加载段（C-09）的 TS 移植。
 * 回退链：current.json → baseline 只读副本 → fallback_ideas.json；
 * 逐条快检（F03 步骤 1），非法条目跳过不中断；全坏视同该文件损坏尝试下一级。
 * 手机端文件系统由壳层注入（Tauri fs / 打包资源），逻辑与桌面版逐位一致。
 */

export interface LibrarySource {
  /** 读文件文本；不存在/不可读返回 null。 */
  read(path: string): string | null;
}

export type LibraryIdea = Record<string, unknown>;

/** 运行期轻量快检（F03 步骤 1：只查 status/关键枚举），失败条目跳过不中断。 */
export function quickValidate(idea: unknown): boolean {
  if (!idea || typeof idea !== "object" || Array.isArray(idea)) return false;
  const i = idea as LibraryIdea;
  if (typeof i.id !== "string" || !i.id) return false;
  const status = i.status ?? "active";
  if (status !== "active" && status !== "retired") return false;
  if (!["<500", "500-2k", "2k-10k", "10k+"].includes(i.capital_tier as string)) return false;
  if (!["<10", "10-25", "full"].includes(i.hours_per_week as string)) return false;
  return true;
}

/** 库文件可能是数组或 {"ideas": [...]} / {"version":..,"ideas":[...]}。 */
export function extractIdeas(obj: unknown): LibraryIdea[] | null {
  if (Array.isArray(obj)) return obj as LibraryIdea[];
  if (obj && typeof obj === "object" && !Array.isArray(obj)) {
    const ideas = (obj as Record<string, unknown>).ideas;
    if (Array.isArray(ideas)) return ideas as LibraryIdea[];
  }
  return null;
}

/** 按回退链加载库。返回 (ideas, source 文件名)。全链失败 → 空库 + "none"。 */
export function loadLibrary(
  sources: LibrarySource,
  paths: string[],
): [LibraryIdea[], string] {
  for (const p of paths) {
    if (!p) continue;
    let parsed: unknown;
    try {
      const text = sources.read(p);
      if (text === null) continue;
      parsed = JSON.parse(text);
    } catch {
      continue;
    }
    const ideas = extractIdeas(parsed);
    if (ideas === null) continue;
    const good = ideas.filter((i) => quickValidate(i));
    if (good.length) {
      const name = p.replace(/\\/g, "/").split("/").pop() ?? p;
      return [good, name];
    }
  }
  return [[], "none"];
}

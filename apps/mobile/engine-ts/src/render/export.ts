/**
 * render/export.ts — render/csv.py + render/pdf.py 的 TS 移植（E-03/04/05/07/08）。
 * 规则：路径是文件取目录/是目录直接用；无路径=用户取消（T-34 静默）；
 *       CSV 三列 item,amount,currency（amount 为换算后数值，utf-8-sig + 参考价尾行）；
 *       PDF 文件名时间戳防重名（-YYYYMMDD-HHMMSS-毫3位，老板需求 2026-11-27）；
 *       目录不可写 → E_FS_READONLY/E_CSV_WRITE 可恢复错误；
 *       实际 PDF 字节由注入的 PdfWriter 产出（手机端 M2 接 jsPDF，对拍口径=元数据+文案）。
 */

import { getIdea } from "../engine/orchestrate.ts";
import { buildPdfView } from "./view.ts";
import { loadFx } from "../engine/money.ts";

const CSV_HEADERS = ["item", "amount", "currency"];

export interface ExportFs {
  exists(path: string): boolean;
  isDir(path: string): boolean;
  mkdir(path: string): void;
  readJson(path: string): unknown | null;
  writeText(path: string, text: string): boolean;
  writeBytes(path: string, bytes: Uint8Array): boolean;
  sizeOf(path: string): number | null;
}

export interface PdfWriter {
  /** 渲染单页 PDF 到目标临时路径；返回实际页数。 */
  render(view: Record<string, unknown>, path: string, paper: string): number;
}

export interface ExportEnv {
  fs: ExportFs;
  pdf?: PdfWriter;
  ideas(): Record<string, unknown>[];
  answersCountry(): string | null;
  /** 本地时间戳（-YYYYMMDD-HHMMSS-毫3位）；对拍时注入固定值。 */
  stamp(): string;
  nowMs(): number;
}

function slug(ideaId: unknown): string {
  const s = String(ideaId ?? "idea").replace(/[^a-zA-Z0-9]+/g, "-").replace(/^-+|-+$/g, "").toLowerCase();
  return s || "idea";
}

function safeTitle(name: unknown, limit = 48): string {
  const s = String(name ?? "")
    .replace(/[\\/:*?"<>|\r\n\t]+/g, " ")
    .replace(/^[ .]+|[ .]+$/g, "");
  const clipped = s.slice(0, limit).replace(/[ .]+$/, "");
  return clipped || "plan";
}

/** 从 IdeaDetail 生成三列行：item, amount, currency（amount 为换算后数值）。 */
export function csvRows(detail: Record<string, unknown>): Record<string, unknown>[] {
  const currency = typeof detail.currency === "string" ? detail.currency : "USD";
  const fx = loadFx();
  const rate = fx[currency] ?? 1.0;
  const rows: Record<string, unknown>[] = [];
  const breakdown = Array.isArray(detail.cost_breakdown) ? (detail.cost_breakdown as Record<string, unknown>[]) : [];
  for (const c of breakdown) {
    if (!c || typeof c !== "object" || typeof c.amount !== "number") continue; // 脏行跳过
    let item = typeof c.item === "string" ? c.item.trim() : "";
    if (!item) item = "Startup cost";
    rows.push({ item, amount: Math.round(c.amount * rate * 100) / 100, currency });
  }
  if (rows.length === 0) {
    const total = detail.cost_total;
    rows.push({
      item: "Total to first invoice",
      amount: typeof total === "number" ? Math.round(total * rate * 100) / 100 : 0.0,
      currency,
    });
  }
  return rows;
}

function resolveDirectory(env: ExportEnv, rawPath: string): string {
  // Python：path 是文件（有扩展名）取其目录，是目录直接用（以 splitext 是否有后缀为准）
  const hasExt = /\.[^\\/]+$/.test(rawPath);
  return hasExt ? rawPath.replace(/[\\/][^\\/]+$/, "") : rawPath;
}

/** E-07 export_csv handler。payload: {id, path, country?}。 */
export function exportCsv(payload: unknown, env: ExportEnv): [Record<string, unknown> | null, Record<string, unknown> | null] {
  let ideaId: unknown = null;
  let path: unknown = null;
  let country: unknown = null;
  if (payload && typeof payload === "object" && !Array.isArray(payload)) {
    const p = payload as Record<string, unknown>;
    ideaId = p.id;
    path = p.path;
    country = typeof p.country === "string" ? p.country : null;
  }
  if (!ideaId) {
    return [null, { code: "E_BAD_REQUEST", message: "id is required", recoverable: true }];
  }
  if (!path || !String(path).trim()) {
    // 与 export_plan 一致：无路径视为用户取消，前端静默处理（T-34 口径）
    return [null, { code: "E_EXPORT_CANCELLED", message: "save dialog cancelled", recoverable: true }];
  }
  let country2 = country as string | null;
  if (!country2 || !country2.trim()) country2 = env.answersCountry();

  const [detail, err] = getIdea({ id: ideaId, country: country2 }, env.ideas(), env.answersCountry());
  if (err) return [null, err];
  const d = detail as Record<string, unknown>;

  const directory = resolveDirectory(env, String(path).trim());
  // 手机版 en-US 文件名；时间戳防重名（与 PDF 命名共用 _stamp 口径）
  const outPath = joinPath(directory, `Buzidea-Plan-${slug(ideaId)}-costs-${env.stamp()}.csv`);
  try {
    env.fs.mkdir(directory);
    const lines = [CSV_HEADERS.join(",")];
    for (const row of csvRows(d)) {
      lines.push(csvLine(row));
    }
    // Python csv.DictWriter QUOTE_MINIMAL：备注行无逗号 → 不加引号；行终止符 \r\n；utf-8-sig
    lines.push("Reference prices only; actual local costs vary.,,");
    if (!env.fs.writeText(outPath, "\uFEFF" + lines.join("\r\n") + "\r\n")) {
      throw new Error("write failed");
    }
  } catch (exc) {
    // T-34：目录不可写 → 唯一提示语义是换文件夹
    return [null, { code: "E_CSV_WRITE", message: `Choose another folder (${exc})`, recoverable: true }];
  }
  return [
    {
      filename: basename(outPath),
      file_name: basename(outPath), // B 前端 cmd.ts 消费名
      path: outPath,
      rows: csvRows(d).length,
    },
    null,
  ];
}

/** Python str(float) 等价格式：整数值带 ".0" 尾（"1644.0"），小数用最短 repr（"39.03"）。 */
function pyFloatStr(v: number): string {
  return Number.isInteger(v) ? v.toFixed(1) : String(v);
}

function csvLine(row: Record<string, unknown>): string {
  const cell = (v: unknown) => {
    const s = typeof v === "number" ? pyFloatStr(v) : String(v ?? "");
    return /[",\r\n]/.test(s) ? '"' + s.replace(/"/g, '""') + '"' : s;
  };
  return [cell(row.item), cell(row.amount), cell(row.currency)].join(",");
}

function joinPath(dir: string, name: string): string {
  return dir.endsWith("\\") || dir.endsWith("/") ? dir + name : dir + "\\" + name;
}

function basename(p: string): string {
  return p.replace(/^.*[\\/]/, "");
}

/** E-05/E-08 export_plan handler。payload: {id, path, paper?}。 */
export function exportPlan(payload: unknown, env: ExportEnv): [Record<string, unknown> | null, Record<string, unknown> | null] {
  let ideaId: unknown = null;
  let path: unknown = null;
  let paper: unknown = "A4";
  let country: unknown = null;
  if (payload && typeof payload === "object" && !Array.isArray(payload)) {
    const p = payload as Record<string, unknown>;
    ideaId = p.id;
    path = p.path;
    paper = typeof p.paper === "string" ? p.paper : "A4";
    country = typeof p.country === "string" ? p.country : null;
  }
  if (!ideaId) {
    return [null, { code: "E_BAD_REQUEST", message: "id is required", recoverable: true }];
  }
  if (!path || !String(path).trim()) {
    return [null, { code: "E_EXPORT_CANCELLED", message: "save dialog cancelled", recoverable: true }];
  }
  let country2 = country as string | null;
  if (!country2 || !country2.trim()) country2 = env.answersCountry();

  const [detail, err] = getIdea({ id: ideaId, country: country2 }, env.ideas(), env.answersCountry());
  if (err) return [null, err];
  const d = detail as Record<string, unknown>;

  const started = env.nowMs();
  const view = buildPdfView(d);

  // path 传目录（无 .pdf 后缀）时自动命名：Buzidea-Plan-<id>-<时间戳>.pdf
  let raw = String(path).trim();
  if (!raw.toLowerCase().endsWith(".pdf")) {
    env.fs.mkdir(raw);
    raw = joinPath(raw, `Buzidea-Plan-${slug(d.id)}-${env.stamp()}.pdf`);
  }
  try {
    if (!env.pdf) {
      return [null, { code: "E_PDF_RENDER", message: "pdf writer not configured", recoverable: false }];
    }
    const pages = env.pdf.render(view, raw, paper as string);
    const elapsedMs = Math.round((env.nowMs() - started) * 10) / 10;
    const size = env.fs.sizeOf(raw);
    return [
      {
        filename: basename(raw),
        file_name: basename(raw),
        bytes: size ?? 0,
        pages,
        path: raw,
        elapsed_ms: elapsedMs, // E-09 性能打点（≤2s 红线）
      },
      null,
    ];
  } catch {
    // 写失败（目录不可写/磁盘满）→ 可恢复错误，引导换文件夹
    return [null, { code: "E_FS_READONLY", message: "Choose another folder", recoverable: true }];
  }
}

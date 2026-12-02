/**
 * render/jspdf_writer.ts — M2：手机版 PdfWriter 的 jsPDF 实现（E-03/04/05/08）。
 *
 * 对拍口径（M1 定稿）：PDF 只比元数据 + 文案抽查，不做字节级对齐。
 * 版式规则复刻桌面版 apps/core/render/pdf.py（F06）：
 * - 单页 A4/Letter 自适应，9 个内容块顺序写死，不得调序、不得增删块
 * - 字号阶梯 [9.5, 9.0, 8.5, 8.0, 7.5]，放不下逐档重排，最终 pages 恒 1（T-27）
 * - 页边距 L/R 18mm、T/B 14mm；成本表列宽 70mm+40mm 左对齐
 * - 元数据 title=view.title、author="Buzidea"；无水印/二维码/在线链接
 * - 写盘失败 → 异常上抛，exportPlan 捕获转 E_FS_READONLY（T-34 换文件夹）
 *
 * 字体：手机版 zhpack 恒 en-US（M1 裁剪定稿），jsPDF 内置 Helvetica 为 WinAnsi
 * 编码，覆盖数据全集（…/• 均在 cp1252）；CJK 输入不在手机契约内（防御性不做
 * 字体嵌入，避免 10MB 体积红线被中文字体文件击穿）。
 */

import { jsPDF } from "jspdf";
import type { ExportFs, PdfWriter } from "./export.ts";

const FONT_LADDER = [9.5, 9.0, 8.5, 8.0, 7.5];
const ORANGE: [number, number, number] = [232, 89, 12]; // #E8590C
const GRAY_DARK: [number, number, number] = [73, 80, 87]; // #495057
const GRAY_LIGHT: [number, number, number] = [134, 142, 150]; // #868E96
const LINE_GRAY: [number, number, number] = [222, 226, 230]; // #DEE2E6

const MARGIN_LR = 18;
const MARGIN_TB = 14;
const COL_ITEM = 70; // mm，成本表左列（与 reportlab colWidths 一致）
const COL_AMOUNT = 40; // mm，成本表右列

type View = Record<string, unknown>;

function str(view: View, key: string): string {
  const v = view[key];
  return typeof v === "string" ? v : String(v ?? "");
}

function pageMm(paper: string): [number, number] {
  // reportlab letter = 215.9 × 279.4mm；a4 = 210 × 297mm
  return String(paper).toUpperCase().startsWith("LETTER") ? [215.9, 279.4] : [210, 297];
}

interface Draw {
  text(x: number, y: number, s: string, opts: {
    size: number; bold?: boolean; color?: [number, number, number];
    align?: "left" | "right" | "center"; width?: number; indent?: number;
  }): void; // y 为基线，返回前 y 已推进
  line(x1: number, y1: number, x2: number, y2: number, w: number, color: [number, number, number]): void;
}

function mkDraw(doc: jsPDF): Draw {
  return {
    text(x, y, s, o) {
      doc.setFont("helvetica", o.bold ? "bold" : "normal");
      doc.setFontSize(o.size);
      const c = o.color ?? [0, 0, 0];
      doc.setTextColor(c[0], c[1], c[2]);
      let tx = x;
      if (o.align === "right") {
        tx = x + (o.width ?? 0);
        doc.text(s, tx, y, { align: "right" });
      } else if (o.align === "center") {
        doc.text(s, x + (o.width ?? 0) / 2, y, { align: "center" });
      } else {
        doc.text(s, x + (o.indent ?? 0), y);
      }
    },
    line(x1, y1, x2, y2, w, color) {
      doc.setDrawColor(color[0], color[1], color[2]);
      doc.setLineWidth(w);
      doc.line(x1, y1, x2, y2);
    },
  };
}

/** 逐块排版（测量与绘制共用）；返回最终 y。draw=null 时只测不画。 */
function layout(doc: jsPDF, draw: Draw | null, view: View, base: number, pw: number, ph: number): number {
  const x0 = MARGIN_LR;
  const w = pw - 2 * MARGIN_LR;
  const bottom = ph - MARGIN_TB;
  const MM = 0.352778; // pt → mm
  let y = MARGIN_TB;

  const para = (s: string, size: number, leadMult: number, spaceAfter: number,
    bold = false, color?: [number, number, number], width?: number, indent?: number) => {
    // splitTextToSize 按当前字号测宽 → 必须先设置字体再切行，否则按默认 12pt 测
    doc.setFont("helvetica", bold ? "bold" : "normal");
    doc.setFontSize(size);
    const lines = doc.splitTextToSize(s, (width ?? w) - (indent ?? 0)) as string[];
    const lead = size * leadMult * MM;
    for (const ln of lines) {
      y += size * MM;
      if (draw && y <= bottom) draw.text(x0, y - size * MM * 0.22, ln, { size, bold, color, indent });
      y += lead - size * MM;
    }
    y += spaceAfter * MM;
  };

  // 1 页眉小字 / 2 标题 + one_liner
  para(str(view, "eyebrow"), base - 1, 1.3, 2 * base * 1.05, false, GRAY_LIGHT);
  para(str(view, "title"), base + 6, 1.15, 2, true);
  para(str(view, "one_liner"), base, 1.3, 6 * base * 1.05, false, GRAY_DARK);

  // 3 成本表（9 块之 What it costs）：逐行 LINEBELOW，合计行橙色粗线
  para(str(view, "h_costs") || "What it costs", base + 1, 1.2, 3, true);
  const rows = Array.isArray(view.cost_rows) ? (view.cost_rows as View[]) : [];
  const cellLead = base * 1.3 * MM;
  for (let i = 0; i < rows.length; i++) {
    const last = i === rows.length - 1;
    const r = rows[i];
    if (!r) continue;
    // 单元格内换行（与 reportlab Paragraph 行为一致）：item 左列 70mm，amount 右列 40mm
    doc.setFont("helvetica", "normal");
    doc.setFontSize(base);
    const itemLines = doc.splitTextToSize(str(r, "item"), COL_ITEM) as string[];
    const amountLines = doc.splitTextToSize(str(r, "amount"), COL_AMOUNT) as string[];
    const nLines = Math.max(itemLines.length, amountLines.length);
    for (let ln = 0; ln < nLines; ln++) {
      y += base * MM;
      if (draw && y <= bottom) {
        draw.text(x0, y - base * MM * 0.22, itemLines[ln] ?? "", { size: base });
        draw.text(x0 + COL_ITEM, y - base * MM * 0.22, amountLines[ln] ?? "", { size: base, align: "right", width: COL_AMOUNT });
      }
      y += cellLead - base * MM;
    }
    y += 1.5 * MM;
    if (!last && draw && y <= bottom) draw.line(x0, y, x0 + COL_ITEM + COL_AMOUNT, y, 0.25, LINE_GRAY);
  }
  // 合计行（橙色）
  y += (base + 1) * MM;
  if (draw && y <= bottom) {
    draw.text(x0, y - (base + 1) * MM * 0.22, str(view, "cost_total_label"), { size: base + 1, bold: true, color: ORANGE });
    draw.text(x0 + COL_ITEM, y - (base + 1) * MM * 0.22, str(view, "cost_total"), { size: base + 1, bold: true, color: ORANGE, align: "right", width: COL_AMOUNT });
  }
  y += (base + 1) * 1.3 * MM - (base + 1) * MM + 1.5 * MM;
  if (draw && y <= bottom) draw.line(x0, y, x0 + COL_ITEM + COL_AMOUNT, y, 0.6, ORANGE);
  para(str(view, "cost_note"), base - 1, 1.3, 2, false, GRAY_LIGHT);

  // 4 最前面的 7 步（编号 01…07，悬挂缩进）
  para(str(view, "h_steps") || "First 7 steps", base + 1, 1.2, 3, true);
  const steps = Array.isArray(view.steps) ? (view.steps as unknown[]) : [];
  steps.forEach((st, i) => {
    para(String((i + 1)).padStart(2, "0") + ". " + String(st), base, 1.3, 1.5, false, undefined, w, 14);
  });

  // 5 定价与回本
  para(str(view, "h_pricing") || "Pricing & payback", base + 1, 1.2, 3, true);
  para(str(view, "pricing_payback"), base, 1.3, 2);

  // 6 第一批客户 / 7 三个坑（• 圆点，悬挂缩进）
  para(str(view, "h_channels") || "First customers", base + 1, 1.2, 3, true);
  for (const c of Array.isArray(view.first_customers) ? (view.first_customers as unknown[]) : []) {
    para("• " + String(c), base, 1.3, 1.5, false, undefined, w, 14);
  }
  para(str(view, "h_pitfalls") || "3 pitfalls", base + 1, 1.2, 3, true);
  for (const p of Array.isArray(view.pitfalls) ? (view.pitfalls as unknown[]) : []) {
    para("• " + String(p), base, 1.3, 1.5, false, undefined, w, 14);
  }

  // 8 本地提示（加粗前缀 + 正文）
  y += 4;
  para("Local note: " + str(view, "local_note"), base - 1, 1.3, 2, false, GRAY_DARK);

  // 9 页脚（居中）
  y += 6;
  para(str(view, "footer"), base - 2, 1.3, 0, false, GRAY_LIGHT, w);
  return y;
}

/**
 * PdfWriter 实现：字号阶梯逐档重排直到恰好 1 页（T-27），元数据注入后
 * 产出字节写盘。返回页数（恒 1）；全档放不下抛 RuntimeError → E_PDF_RENDER。
 */
export function makeJsPdfWriter(fs: ExportFs): PdfWriter {
  return {
    render(view: Record<string, unknown>, path: string, paper: string): number {
      const [pw, ph] = pageMm(paper);
      let doc: jsPDF | null = null;
      let pages = 2;
      for (const base of FONT_LADDER) {
        doc = new jsPDF({ unit: "mm", format: [pw, ph], compress: true });
        const endY = layout(doc, null, view, base, pw, ph); // 先测不画
        if (endY <= ph - MARGIN_TB) {
          layout(doc, mkDraw(doc), view, base, pw, ph); // 放得下：正式绘制
          pages = 1;
          break;
        }
      }
      if (!doc || pages !== 1) {
        throw new Error("single-page layout failed");
      }
      doc.setProperties({ title: str(view, "title"), author: "Buzidea" });
      const bytes = new Uint8Array(doc.output("arraybuffer") as ArrayBuffer);
      if (!fs.writeBytes(path, bytes)) {
        throw new Error("write failed: " + path);
      }
      return 1;
    },
  };
}

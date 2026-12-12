import fs from "node:fs";
import path from "node:path";
import sharp from "sharp";

export const SLIDE_W = 13.333;
export const SLIDE_H = 7.5;
const PX_PER_IN = 90;

export type Primitive =
  | {
      kind: "rect";
      x: number; y: number; w: number; h: number;
      fill: string; line?: string; lineWidth?: number; radius?: number; transparency?: number;
      shape?: "rect" | "roundRect" | "ellipse" | "chevron" | "donut" | "diamond" | "triangle";
      rotate?: number;
      role?: string; container?: boolean; allowsText?: boolean;
    }
  | {
      kind: "line";
      x: number; y: number; w: number; h: number;
      color: string; width: number; dash?: "dash" | "dot" | "solid";
      role?: string;
    }
  | {
      kind: "text";
      x: number; y: number; w: number; h: number;
      text: string; fontSize: number; color: string;
      bold?: boolean; italic?: boolean; align?: "left" | "center" | "right" | "justify";
      valign?: "top" | "mid" | "bottom"; fontFace?: string; margin?: number;
      lineSpacingMultiple?: number; charSpacing?: number; rotate?: number;
      role?: string; allowsOverlap?: boolean;
    }
  | {
      kind: "image";
      x: number; y: number; w: number; h: number;
      path: string; radius?: number; transparency?: number;
      role?: string; allowsText?: boolean;
    };

export interface SlideModel {
  page: number;
  title: string;
  bg: string;
  primitives: Primitive[];
}

export interface Palette {
  ink: string;
  paper: string;
  primary: string;
  secondary: string;
  accent: string;
  gold: string;
  dark: string;
  mist: string;
  white: string;
}

export const fallbackPalette: Palette = {
  ink: "182233",
  paper: "F4EEE3",
  primary: "9C3D2E",
  secondary: "1F5A5B",
  accent: "D89A3D",
  gold: "C79A4B",
  dark: "101827",
  mist: "DCE5E2",
  white: "FFFFFF",
};

export function cleanHex(v: unknown, fallback: string): string {
  const s = String(v || "").trim().replace(/^#/, "");
  return /^[0-9a-fA-F]{6}$/.test(s) ? s.toUpperCase() : fallback;
}

export class Canvas {
  page: number;
  title: string;
  bg: string;
  primitives: Primitive[] = [];

  constructor(page: number, title: string, bg: string) {
    this.page = page;
    this.title = title;
    this.bg = bg;
  }

  rect(p: Omit<Extract<Primitive, { kind: "rect" }>, "kind">) {
    this.primitives.push({ kind: "rect", ...p });
  }
  line(x1: number, y1: number, x2: number, y2: number, color: string, width = 1, dash: "dash" | "dot" | "solid" = "solid", role = "decor") {
    this.primitives.push({ kind: "line", x: x1, y: y1, w: x2 - x1, h: y2 - y1, color, width, dash, role });
  }
  text(p: Omit<Extract<Primitive, { kind: "text" }>, "kind">) {
    this.primitives.push({ kind: "text", margin: 0, valign: "top", align: "left", lineSpacingMultiple: 1.16, ...p });
  }
  image(p: Omit<Extract<Primitive, { kind: "image" }>, "kind">) {
    this.primitives.push({ kind: "image", ...p });
  }
  model(): SlideModel {
    return { page: this.page, title: this.title, bg: this.bg, primitives: this.primitives };
  }
}

function esc(s: unknown) {
  return String(s ?? "").replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");
}

function alphaFromTransparency(transparency = 0) {
  return Math.max(0, Math.min(1, 1 - transparency / 100));
}

function weightedLen(text: string) {
  let n = 0;
  for (const ch of text) {
    if (/[\x20-\x7E]/.test(ch)) n += 0.55;
    else if (/[，。；：、（）《》「」·—]/.test(ch)) n += 0.62;
    else n += 1;
  }
  return n;
}

export function wrapText(text: string, widthIn: number, fontSizePt: number): string[] {
  const maxUnits = Math.max(1, (widthIn * 72) / Math.max(1, fontSizePt * 0.96));
  const out: string[] = [];
  for (const rawPara of String(text).split(/\n/)) {
    const para = rawPara.trim();
    if (!para) {
      out.push("");
      continue;
    }
    let cur = "";
    let curW = 0;
    for (const ch of para) {
      const w = /[\x20-\x7E]/.test(ch) ? 0.55 : /[，。；：、（）《》「」·—]/.test(ch) ? 0.62 : 1;
      if (cur && curW + w > maxUnits) {
        out.push(cur);
        cur = ch;
        curW = w;
      } else {
        cur += ch;
        curW += w;
      }
    }
    if (cur) out.push(cur);
  }
  return out;
}

export function estimateTextHeight(text: string, widthIn: number, fontSizePt: number, lineMultiple = 1.16, marginPt = 0) {
  const lines = wrapText(text, widthIn, fontSizePt).length;
  return (lines * fontSizePt * lineMultiple + marginPt * 2) / 72;
}

export interface AuditIssue {
  page: number;
  type: "out_of_bounds" | "text_overlap" | "text_collision" | "text_overflow" | "image_missing";
  severity: "critical" | "warning";
  detail: string;
}

function intersects(a: { x: number; y: number; w: number; h: number }, b: { x: number; y: number; w: number; h: number }) {
  const x = Math.max(0, Math.min(a.x + a.w, b.x + b.w) - Math.max(a.x, b.x));
  const y = Math.max(0, Math.min(a.y + a.h, b.y + b.h) - Math.max(a.y, b.y));
  return x * y;
}

function brief(t: string) {
  return t.replace(/\s+/g, "").slice(0, 18);
}

export function auditSlidesDeterministic(slides: SlideModel[]): AuditIssue[] {
  const issues: AuditIssue[] = [];
  for (const sl of slides) {
    for (const [idx, p] of Array.from(sl.primitives.entries())) {
      if (p.x < -0.01 || p.y < -0.01 || p.x + p.w > SLIDE_W + 0.01 || p.y + p.h > SLIDE_H + 0.01) {
        issues.push({ page: sl.page, type: "out_of_bounds", severity: "critical", detail: `元素 ${idx} 越界 (${p.x.toFixed(2)},${p.y.toFixed(2)},${p.w.toFixed(2)},${p.h.toFixed(2)})` });
      }
      if (p.kind === "image" && (!p.path || !fs.existsSync(p.path))) {
        issues.push({ page: sl.page, type: "image_missing", severity: "critical", detail: `图片文件不存在：${p.path}` });
      }
    }

    const texts = sl.primitives.filter((p): p is Extract<Primitive, { kind: "text" }> => p.kind === "text" && !p.allowsOverlap);
    for (let i = 0; i < texts.length; i++) {
      const a = texts[i];
      const est = estimateTextHeight(a.text, a.w, a.fontSize, a.lineSpacingMultiple || 1.16, a.margin || 0);
      if (est > a.h + 0.06) {
        issues.push({ page: sl.page, type: "text_overflow", severity: est > a.h + 0.18 ? "critical" : "warning", detail: `「${brief(a.text)}」估算高度 ${est.toFixed(2)}in 超过框高 ${a.h.toFixed(2)}in` });
      }
      for (let j = i + 1; j < texts.length; j++) {
        const b = texts[j];
        const area = intersects(a, b);
        if (area > 0.012) {
          issues.push({ page: sl.page, type: "text_overlap", severity: "critical", detail: `文本重叠：「${brief(a.text)}」 × 「${brief(b.text)}」面积 ${area.toFixed(3)}in²` });
        }
      }
      for (const obj of sl.primitives) {
        if (obj.kind === "image" && !obj.allowsText && intersects(a, obj) > 0.012) {
          issues.push({ page: sl.page, type: "text_collision", severity: "critical", detail: `文本「${brief(a.text)}」压住未授权图片区域` });
        }
        if (obj.kind === "rect" && !obj.container && !obj.allowsText && obj.role !== "background" && intersects(a, obj) > 0.018) {
          issues.push({ page: sl.page, type: "text_collision", severity: "warning", detail: `文本「${brief(a.text)}」与非容器装饰形状相交` });
        }
      }
    }
  }
  return issues;
}

export async function renderPptx(slides: SlideModel[], outputPath: string) {
  const pptxgen = (await import("pptxgenjs")).default;
  const pptx = new pptxgen();
  pptx.layout = "LAYOUT_WIDE";
  pptx.author = "研学Agent · 内容优先视觉后增强实验";
  pptx.company = "新未来（天津）教育科技有限公司";
  pptx.subject = "西安古都文明与考古科技三日研学";
  pptx.title = "西安古都文明与考古科技三日研学";

  for (const sl of slides) {
    const s = pptx.addSlide();
    s.background = { color: sl.bg };
    for (const p of sl.primitives) {
      if (p.kind === "rect") {
        const shapeName = p.shape || (p.radius ? "roundRect" : "rect");
        s.addShape((pptx.ShapeType as any)[shapeName] || pptx.ShapeType.rect, {
          x: p.x, y: p.y, w: p.w, h: p.h,
          fill: { color: p.fill, transparency: p.transparency || 0 },
          line: p.line ? { color: p.line, width: p.lineWidth || 0.8, transparency: p.transparency || 0 } : { color: p.fill, transparency: 100 },
          rotate: p.rotate || 0,
        } as any);
      } else if (p.kind === "line") {
        s.addShape(pptx.ShapeType.line, {
          x: p.x, y: p.y, w: p.w, h: p.h,
          line: { color: p.color, width: p.width, dashType: p.dash === "solid" ? undefined : p.dash },
        } as any);
      } else if (p.kind === "image") {
        s.addImage({
          path: p.path,
          x: p.x, y: p.y, w: p.w, h: p.h,
          sizing: { type: "cover", w: p.w, h: p.h },
          transparency: p.transparency || 0,
        } as any);
      } else if (p.kind === "text") {
        s.addText(p.text, {
          x: p.x, y: p.y, w: p.w, h: p.h,
          fontFace: p.fontFace || "PingFang SC",
          fontSize: p.fontSize,
          color: p.color,
          bold: Boolean(p.bold),
          italic: Boolean(p.italic),
          align: p.align || "left",
          valign: p.valign === "mid" ? "mid" : p.valign === "bottom" ? "bottom" : "top",
          margin: p.margin ?? 0,
          breakLine: false,
          fit: "shrink",
          charSpacing: p.charSpacing || 0,
          rotate: p.rotate || 0,
          lineSpacingMultiple: p.lineSpacingMultiple || 1.16,
        } as any);
      }
    }
  }
  await fs.promises.mkdir(path.dirname(outputPath), { recursive: true });
  await pptx.writeFile({ fileName: outputPath });
}

async function imageDataUrl(imgPath: string, width = 700) {
  const ext = path.extname(imgPath).toLowerCase();
  const buf = await sharp(imgPath).resize({ width, withoutEnlargement: true }).jpeg({ quality: 78 }).toBuffer();
  return `data:image/jpeg;base64,${buf.toString("base64")}`;
}

function svgText(p: Extract<Primitive, { kind: "text" }>) {
  const scale = PX_PER_IN;
  const x = p.x * scale;
  const y = p.y * scale;
  const w = p.w * scale;
  const lines = wrapText(p.text, p.w, p.fontSize);
  const lineH = p.fontSize * (p.lineSpacingMultiple || 1.16) * (scale / 72);
  const fontPx = p.fontSize * (scale / 72);
  const anchor = p.align === "center" ? "middle" : p.align === "right" ? "end" : "start";
  const tx = p.align === "center" ? x + w / 2 : p.align === "right" ? x + w : x;
  const totalH = lines.length * lineH;
  const boxH = p.h * scale;
  const startY = p.valign === "mid" ? y + Math.max(fontPx, (boxH - totalH) / 2 + fontPx * 0.82) : p.valign === "bottom" ? y + boxH - totalH + fontPx * 0.82 : y + fontPx * 0.88;
  const rotate = p.rotate ? ` transform="rotate(${p.rotate} ${x + w / 2} ${y + boxH / 2})"` : "";
  return `<text x="${tx}" y="${startY}" font-family="PingFang SC, Microsoft YaHei, Arial" font-size="${fontPx}" font-weight="${p.bold ? 700 : 400}" font-style="${p.italic ? "italic" : "normal"}" fill="#${p.color}" text-anchor="${anchor}" letter-spacing="${p.charSpacing || 0}"${rotate}>${lines
    .map((ln, i) => `<tspan x="${tx}" dy="${i === 0 ? 0 : lineH}">${esc(ln)}</tspan>`)
    .join("")}</text>`;
}

export async function renderSlideSvg(slide: SlideModel): Promise<string> {
  const scale = PX_PER_IN;
  const width = Math.round(SLIDE_W * scale);
  const height = Math.round(SLIDE_H * scale);
  const parts: string[] = [];
  let clipId = 0;
  for (const p of slide.primitives) {
    if (p.kind === "rect") {
      const rx = (p.radius || 0) * scale;
      const opacity = alphaFromTransparency(p.transparency || 0);
      if (p.shape === "ellipse" || p.shape === "donut") {
        parts.push(`<ellipse cx="${(p.x + p.w / 2) * scale}" cy="${(p.y + p.h / 2) * scale}" rx="${(p.w / 2) * scale}" ry="${(p.h / 2) * scale}" fill="#${p.fill}" fill-opacity="${opacity}" stroke="${p.line ? `#${p.line}` : "none"}" stroke-width="${(p.lineWidth || 0) * scale}"/>`);
      } else {
        parts.push(`<rect x="${p.x * scale}" y="${p.y * scale}" width="${p.w * scale}" height="${p.h * scale}" rx="${rx}" fill="#${p.fill}" fill-opacity="${opacity}" stroke="${p.line ? `#${p.line}` : "none"}" stroke-width="${(p.lineWidth || 0) * scale}"/>`);
      }
    } else if (p.kind === "line") {
      parts.push(`<line x1="${p.x * scale}" y1="${p.y * scale}" x2="${(p.x + p.w) * scale}" y2="${(p.y + p.h) * scale}" stroke="#${p.color}" stroke-width="${Math.max(1, p.width * scale / 72)}" stroke-dasharray="${p.dash === "dash" ? "7 5" : p.dash === "dot" ? "2 4" : ""}"/>`);
    } else if (p.kind === "image") {
      if (!fs.existsSync(p.path)) continue;
      const url = await imageDataUrl(p.path);
      const id = `clip${slide.page}_${clipId++}`;
      const rx = (p.radius || 0) * scale;
      parts.push(`<defs><clipPath id="${id}"><rect x="${p.x * scale}" y="${p.y * scale}" width="${p.w * scale}" height="${p.h * scale}" rx="${rx}"/></clipPath></defs><image href="${url}" x="${p.x * scale}" y="${p.y * scale}" width="${p.w * scale}" height="${p.h * scale}" preserveAspectRatio="xMidYMid slice" clip-path="url(#${id})" opacity="${alphaFromTransparency(p.transparency || 0)}"/>`);
    } else if (p.kind === "text") {
      parts.push(svgText(p));
    }
  }
  return `<svg xmlns="http://www.w3.org/2000/svg" width="${width}" height="${height}" viewBox="0 0 ${width} ${height}"><rect width="100%" height="100%" fill="#${slide.bg}"/>${parts.join("")}</svg>`;
}

export async function renderPreviewPngs(slides: SlideModel[], outDir: string) {
  await fs.promises.mkdir(outDir, { recursive: true });
  const paths: string[] = [];
  for (const sl of slides) {
    const svg = await renderSlideSvg(sl);
    const out = path.join(outDir, `slide_${String(sl.page).padStart(2, "0")}.png`);
    await sharp(Buffer.from(svg)).png().toFile(out);
    paths.push(out);
  }
  return paths;
}

export async function renderContactSheets(previewPaths: string[], outDir: string) {
  await fs.promises.mkdir(outDir, { recursive: true });
  const thumbW = 520;
  const thumbH = 293;
  const labelH = 34;
  const gap = 18;
  const sheets: string[] = [];
  for (let start = 0; start < previewPaths.length; start += 6) {
    const group = previewPaths.slice(start, start + 6);
    const cols = 2;
    const rows = Math.ceil(group.length / cols);
    const composites = [];
    for (let i = 0; i < group.length; i++) {
      const left = gap + (i % cols) * (thumbW + gap);
      const top = gap + Math.floor(i / cols) * (thumbH + labelH + gap);
      const buf = await sharp(group[i]).resize(thumbW, thumbH).jpeg({ quality: 82 }).toBuffer();
      composites.push({ input: buf, left, top: top + labelH });
      const pageNo = start + i + 1;
      const label = Buffer.from(`<svg width="116" height="32" xmlns="http://www.w3.org/2000/svg"><rect x="0" y="0" width="116" height="32" rx="9" fill="#111827" opacity="0.94"/><text x="58" y="23" text-anchor="middle" font-family="Arial, sans-serif" font-size="16" font-weight="700" fill="#FFFFFF">PAGE ${pageNo}</text></svg>`);
      composites.push({ input: label, left, top });
    }
    const width = gap + cols * (thumbW + gap);
    const height = gap + rows * (thumbH + labelH + gap);
    const out = path.join(outDir, `contact_${String(start + 1).padStart(2, "0")}_${start + group.length}.jpg`);
    await sharp({ create: { width, height, channels: 3, background: "#D8D4CC" } }).composite(composites).jpeg({ quality: 86 }).toFile(out);
    sheets.push(out);
  }
  return sheets;
}

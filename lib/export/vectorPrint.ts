import PptxGenJS from "pptxgenjs";
import { AppSettings, PageLayoutMode, Project, StudyDocument } from "@/types/project";
import { getPageLayoutSpec } from "./pageLayout";

type Palette = {
  bg: string;
  bgDeep: string;
  primary: string;
  accent: string;
  accentSoft: string;
  ink: string;
  muted: string;
  paper: string;
  line: string;
};

type BulletItem = { text: string; isHeading?: boolean; continued?: boolean };

function stripMarkdownInline(raw: string): string {
  return raw
    .replace(/\*\*(.*?)\*\*/g, "$1")
    .replace(/`([^`]+)`/g, "$1")
    .replace(/^>\s*/, "")
    .replace(/^[-*]\s+/, "")
    .replace(/^\[\s*[xX ]?\s*\]\s*/, "")
    .trim();
}

function parseSectionForSlide(md: string): { bullets: BulletItem[]; tables: string[][][] } {
  const lines = md.split("\n");
  const bullets: BulletItem[] = [];
  const tables: string[][][] = [];
  let i = 0;

  while (i < lines.length) {
    const trimmed = lines[i].trim();
    if (!trimmed || trimmed.startsWith("## ") || trimmed.startsWith("# ") || trimmed === "---" || trimmed.startsWith("```")) {
      i++;
      continue;
    }

    if (trimmed.startsWith("|")) {
      const tableRows: string[][] = [];
      while (i < lines.length && lines[i].trim().startsWith("|")) {
        const rowLine = lines[i].trim();
        if (!/^\|[\s:|-]+\|$/.test(rowLine)) {
          const cells = rowLine
            .replace(/^\|/, "")
            .replace(/\|$/, "")
            .split("|")
            .map((c) => stripMarkdownInline(c));
          if (cells.length > 0) tableRows.push(cells);
        }
        i++;
      }
      if (tableRows.length > 0) tables.push(tableRows);
      continue;
    }

    if (trimmed.startsWith("### ")) {
      bullets.push({ text: stripMarkdownInline(trimmed.replace(/^###\s*/, "")), isHeading: true });
    } else {
      const cleaned = stripMarkdownInline(trimmed);
      if (cleaned) bullets.push({ text: cleaned });
    }
    i++;
  }

  return { bullets, tables };
}

function resolvePrintPalette(theme: string): Palette {
  if (theme.includes("红色")) {
    return {
      bg: "5B1518",
      bgDeep: "341010",
      primary: "B4232A",
      accent: "F2B84B",
      accentSoft: "FCE8C8",
      ink: "251B18",
      muted: "71645F",
      paper: "FBF7EF",
      line: "E8DCCB",
    };
  }
  if (theme.includes("传统") || theme.includes("文化")) {
    return {
      bg: "3D2C29",
      bgDeep: "241B19",
      primary: "A65321",
      accent: "D9A441",
      accentSoft: "F7E8C9",
      ink: "29211D",
      muted: "75665D",
      paper: "FBF6EC",
      line: "E8DCCA",
    };
  }
  if (theme.includes("自然") || theme.includes("生态")) {
    return {
      bg: "0B4A3A",
      bgDeep: "073327",
      primary: "12805C",
      accent: "8BC34A",
      accentSoft: "DDF2D5",
      ink: "1D2A24",
      muted: "64746B",
      paper: "F6FAF4",
      line: "DCE9DC",
    };
  }
  return {
    bg: "123E70",
    bgDeep: "081F3D",
    primary: "2472C8",
    accent: "63C7E8",
    accentSoft: "D9F1FA",
    ink: "182536",
    muted: "637083",
    paper: "F7FAFC",
    line: "DDE8F0",
  };
}

function visualTheme(theme: string): "tech" | "red" | "culture" | "nature" {
  if (theme.includes("红色")) return "red";
  if (theme.includes("传统") || theme.includes("文化")) return "culture";
  if (theme.includes("自然") || theme.includes("生态")) return "nature";
  return "tech";
}

function noLine(color: string) {
  return { color, transparency: 100 };
}

function addLine(slide: PptxGenJS.Slide, x: number, y: number, w: number, h: number, color: string, width = 1) {
  slide.addShape("line", {
    x,
    y,
    w,
    h,
    line: { color, width, beginArrowType: "none", endArrowType: "none" },
  });
}

function addRouteLine(
  slide: PptxGenJS.Slide,
  pptx: PptxGenJS,
  x: number,
  y: number,
  w: number,
  color: string
) {
  const seg = w / 5;
  for (let i = 0; i < 5; i++) {
    addLine(slide, x + i * seg, y, seg * 0.58, 0, color, 2);
  }
  [x, x + w].forEach((cx) => {
    slide.addShape(pptx.ShapeType.ellipse, {
      x: cx - 0.055,
      y: y - 0.055,
      w: 0.11,
      h: 0.11,
      fill: { color },
      line: noLine(color),
    });
  });
}

function addRocket(
  slide: PptxGenJS.Slide,
  pptx: PptxGenJS,
  x: number,
  y: number,
  s: number,
  palette: Palette
) {
  slide.addShape(pptx.ShapeType.triangle, {
    x: x + s * 0.22,
    y,
    w: s * 0.56,
    h: s * 0.28,
    fill: { color: "FFFFFF" },
    line: noLine("FFFFFF"),
  });
  slide.addShape(pptx.ShapeType.roundRect, {
    x: x + s * 0.18,
    y: y + s * 0.22,
    w: s * 0.64,
    h: s * 0.82,
    fill: { color: "EAF6FF" },
    line: { color: palette.accent, width: 1.2 },
    rectRadius: 0.08,
  });
  slide.addShape(pptx.ShapeType.ellipse, {
    x: x + s * 0.35,
    y: y + s * 0.4,
    w: s * 0.3,
    h: s * 0.3,
    fill: { color: palette.primary },
    line: { color: "FFFFFF", width: 1.2 },
  });
  slide.addShape(pptx.ShapeType.rtTriangle, {
    x: x + s * 0.02,
    y: y + s * 0.72,
    w: s * 0.28,
    h: s * 0.42,
    fill: { color: palette.accent },
    line: noLine(palette.accent),
    rotate: 180,
  });
  slide.addShape(pptx.ShapeType.rtTriangle, {
    x: x + s * 0.7,
    y: y + s * 0.72,
    w: s * 0.28,
    h: s * 0.42,
    fill: { color: palette.accent },
    line: noLine(palette.accent),
    rotate: 180,
    flipH: true,
  });
  slide.addShape(pptx.ShapeType.trapezoid, {
    x: x + s * 0.32,
    y: y + s * 1.02,
    w: s * 0.36,
    h: s * 0.28,
    fill: { color: "F8C85A" },
    line: noLine("F8C85A"),
    rotate: 180,
  });
}

function addLandmarkSilhouette(
  slide: PptxGenJS.Slide,
  pptx: PptxGenJS,
  x: number,
  y: number,
  w: number,
  h: number,
  palette: Palette
) {
  const base = y + h * 0.9;
  const silhouette = palette.accentSoft;
  slide.addShape(pptx.ShapeType.rect, {
    x: x + w * 0.1,
    y: base - h * 0.06,
    w: w * 0.8,
    h: h * 0.06,
    fill: { color: silhouette },
    line: noLine(silhouette),
  });
  [0.72, 0.56, 0.4].forEach((rw, idx) => {
    const roofW = w * rw;
    const rx = x + (w - roofW) / 2;
    const ry = base - h * (0.18 + idx * 0.16);
    slide.addShape(pptx.ShapeType.trapezoid, {
      x: rx,
      y: ry,
      w: roofW,
      h: h * 0.12,
      fill: { color: idx === 0 ? palette.accent : silhouette },
      line: noLine(idx === 0 ? palette.accent : silhouette),
    });
    slide.addShape(pptx.ShapeType.rect, {
      x: rx + roofW * 0.17,
      y: ry + h * 0.1,
      w: roofW * 0.66,
      h: h * 0.07,
      fill: { color: silhouette },
      line: noLine(silhouette),
    });
  });
  slide.addShape(pptx.ShapeType.ellipse, {
    x: x + w * 0.47,
    y: base - h * 0.63,
    w: w * 0.06,
    h: w * 0.06,
    fill: { color: "F8D77B" },
    line: noLine("F8D77B"),
  });
}

function addCitySilhouette(
  slide: PptxGenJS.Slide,
  pptx: PptxGenJS,
  x: number,
  y: number,
  w: number,
  h: number,
  palette: Palette
) {
  const base = y + h * 0.9;
  const c1 = palette.accentSoft;
  const c2 = palette.accent;
  const widths = [0.15, 0.2, 0.17, 0.24, 0.14];
  const heights = [0.34, 0.48, 0.4, 0.56, 0.31];
  let cursor = x + w * 0.05;
  widths.forEach((rw, idx) => {
    const bw = w * rw;
    const bh = h * heights[idx];
    slide.addShape(pptx.ShapeType.rect, {
      x: cursor,
      y: base - bh,
      w: bw,
      h: bh,
      fill: idx % 2 ? { color: c2, transparency: 22 } : { color: c1 },
      line: noLine(idx % 2 ? c2 : c1),
    });
    if (idx === 3) {
      slide.addShape(pptx.ShapeType.triangle, {
        x: cursor,
        y: base - bh - h * 0.1,
        w: bw,
        h: h * 0.1,
        fill: { color: palette.accent },
        line: noLine(palette.accent),
      });
    }
    for (let r = 0; r < 3; r++) {
      addLine(
        slide,
        cursor + bw * 0.18,
        base - bh + bh * (0.25 + r * 0.22),
        bw * 0.64,
        0,
        "FFFFFF",
        0.7
      );
    }
    cursor += bw + w * 0.025;
  });
  slide.addShape(pptx.ShapeType.rect, {
    x: x + w * 0.04,
    y: base - h * 0.035,
    w: w * 0.9,
    h: h * 0.035,
    fill: { color: c1 },
    line: noLine(c1),
  });
}

function addVectorScene(
  slide: PptxGenJS.Slide,
  pptx: PptxGenJS,
  x: number,
  y: number,
  w: number,
  h: number,
  palette: Palette,
  theme: string,
  destination = ""
) {
  const kind = visualTheme(theme);
  const groundY = y + h * 0.86;

  slide.addShape(pptx.ShapeType.ellipse, {
    x: x + w * 0.64,
    y: y + h * 0.04,
    w: w * 0.22,
    h: w * 0.22,
    fill: { color: palette.accent, transparency: 72 },
    line: noLine(palette.accent),
  });
  slide.addShape(pptx.ShapeType.ellipse, {
    x: x + w * 0.08,
    y: y + h * 0.12,
    w: w * 0.45,
    h: w * 0.22,
    fill: { color: "FFFFFF", transparency: 100 },
    line: { color: palette.accent, width: 1.1, transparency: 28 },
    rotate: -14,
  });
  slide.addShape(pptx.ShapeType.ellipse, {
    x: x + w * 0.1,
    y: y + h * 0.14,
    w: w * 0.45,
    h: w * 0.22,
    fill: { color: "FFFFFF", transparency: 100 },
    line: { color: "FFFFFF", width: 0.8, transparency: 48 },
    rotate: 18,
  });

  addRouteLine(slide, pptx, x + w * 0.18, y + h * 0.18, w * 0.5, palette.accent);

  if (kind === "tech") {
    addRocket(slide, pptx, x + w * 0.09, y + h * 0.23, Math.min(w, h) * 0.24, palette);
  } else if (kind === "red") {
    slide.addShape(pptx.ShapeType.rect, {
      x: x + w * 0.12,
      y: y + h * 0.22,
      w: w * 0.05,
      h: h * 0.55,
      fill: { color: "E7D6B5" },
      line: noLine("E7D6B5"),
    });
    slide.addShape(pptx.ShapeType.chevron, {
      x: x + w * 0.17,
      y: y + h * 0.2,
      w: w * 0.3,
      h: h * 0.2,
      fill: { color: palette.primary },
      line: noLine(palette.primary),
    });
    slide.addShape(pptx.ShapeType.star5, {
      x: x + w * 0.21,
      y: y + h * 0.23,
      w: w * 0.055,
      h: w * 0.055,
      fill: { color: palette.accent },
      line: noLine(palette.accent),
    });
  } else if (kind === "culture") {
    slide.addShape(pptx.ShapeType.cloud, {
      x: x + w * 0.08,
      y: y + h * 0.25,
      w: w * 0.34,
      h: h * 0.2,
      fill: { color: "FFFFFF", transparency: 82 },
      line: { color: palette.accent, width: 1.2 },
    });
    slide.addShape(pptx.ShapeType.arc, {
      x: x + w * 0.14,
      y: y + h * 0.36,
      w: w * 0.36,
      h: h * 0.24,
      fill: { color: "FFFFFF", transparency: 100 },
      line: { color: palette.accent, width: 2 },
    });
  } else {
    slide.addShape(pptx.ShapeType.triangle, {
      x: x + w * 0.08,
      y: y + h * 0.43,
      w: w * 0.3,
      h: h * 0.34,
      fill: { color: "75A98B" },
      line: noLine("75A98B"),
    });
    slide.addShape(pptx.ShapeType.triangle, {
      x: x + w * 0.24,
      y: y + h * 0.35,
      w: w * 0.36,
      h: h * 0.42,
      fill: { color: "4C8B68" },
      line: noLine("4C8B68"),
    });
    slide.addShape(pptx.ShapeType.moon, {
      x: x + w * 0.16,
      y: y + h * 0.18,
      w: w * 0.12,
      h: w * 0.12,
      fill: { color: "F6D87B" },
      line: noLine("F6D87B"),
    });
  }

  const isBeijing = destination.includes("北京");
  if (isBeijing || kind === "culture") {
    addLandmarkSilhouette(slide, pptx, x + w * 0.52, y + h * 0.3, w * 0.42, h * 0.55, palette);
  } else {
    addCitySilhouette(slide, pptx, x + w * 0.52, y + h * 0.28, w * 0.42, h * 0.57, palette);
  }

  const nestX = x + w * 0.16;
  const nestY = groundY - h * 0.15;
  const nestW = w * 0.38;
  if (isBeijing) {
    slide.addShape(pptx.ShapeType.ellipse, {
      x: nestX,
      y: nestY,
      w: nestW,
      h: h * 0.16,
      fill: { color: "FFFFFF", transparency: 90 },
      line: { color: "D5EDF7", width: 1.6 },
    });
    for (let i = 0; i < 7; i++) {
      const lx = nestX + nestW * (0.08 + i * 0.13);
      addLine(slide, lx, nestY + h * 0.015, nestW * 0.11, h * 0.12, "A9D6E8", 0.8);
      addLine(slide, lx + nestW * 0.1, nestY + h * 0.015, -nestW * 0.08, h * 0.12, "A9D6E8", 0.8);
    }
  } else {
    const cx = nestX + nestW * 0.42;
    const cy = nestY + h * 0.05;
    slide.addShape(pptx.ShapeType.ellipse, {
      x: cx - w * 0.11,
      y: cy - w * 0.11,
      w: w * 0.22,
      h: w * 0.22,
      fill: { color: "FFFFFF", transparency: 88 },
      line: { color: "D5EDF7", width: 1.5 },
    });
    slide.addShape(pptx.ShapeType.star4, {
      x: cx - w * 0.07,
      y: cy - w * 0.07,
      w: w * 0.14,
      h: w * 0.14,
      fill: { color: palette.accent },
      line: noLine(palette.accent),
      rotate: 18,
    });
    slide.addShape(pptx.ShapeType.ellipse, {
      x: cx - w * 0.018,
      y: cy - w * 0.018,
      w: w * 0.036,
      h: w * 0.036,
      fill: { color: palette.primary },
      line: noLine(palette.primary),
    });
  }

  slide.addShape(pptx.ShapeType.rect, {
    x,
    y: groundY,
    w,
    h: h * 0.035,
    fill: { color: palette.accent, transparency: 18 },
    line: noLine(palette.accent),
  });

  for (let i = 0; i < 4; i++) {
    const px = x + w * (0.28 + i * 0.075);
    const py = groundY - h * 0.08;
    slide.addShape(pptx.ShapeType.ellipse, {
      x: px,
      y: py,
      w: w * 0.032,
      h: w * 0.032,
      fill: { color: "FFE6C7" },
      line: noLine("FFE6C7"),
    });
    slide.addShape(pptx.ShapeType.roundRect, {
      x: px - w * 0.006,
      y: py + w * 0.028,
      w: w * 0.044,
      h: h * 0.07,
      fill: { color: i % 2 ? palette.primary : palette.accent },
      line: noLine(i % 2 ? palette.primary : palette.accent),
      rectRadius: 0.04,
    });
  }
}

function splitLongText(text: string, maxChars: number): string[] {
  if (text.length <= maxChars) return [text];
  const chunks: string[] = [];
  let rest = text;
  while (rest.length > maxChars) {
    let cut = maxChars;
    const window = rest.slice(0, maxChars + 1);
    const punctuation = Math.max(
      window.lastIndexOf("。"),
      window.lastIndexOf("；"),
      window.lastIndexOf(";"),
      window.lastIndexOf("，"),
      window.lastIndexOf("、")
    );
    if (punctuation > maxChars * 0.55) cut = punctuation + 1;
    chunks.push(rest.slice(0, cut).trim());
    rest = rest.slice(cut).trim();
  }
  if (rest) chunks.push(rest);
  return chunks.filter(Boolean);
}

function estimateLines(text: string, charsPerLine: number): number {
  return Math.max(1, Math.ceil(text.length / charsPerLine));
}

function paginateBullets(items: BulletItem[], portrait: boolean): BulletItem[][] {
  const charsPerLine = portrait ? 34 : 66;
  const maxChars = portrait ? 96 : 150;
  const expanded: BulletItem[] = [];
  for (const item of items) {
    const parts = splitLongText(item.text, maxChars);
    parts.forEach((part, idx) => expanded.push({ ...item, text: part, continued: idx > 0 }));
  }

  const capacity = portrait ? 29 : 18;
  const pages: BulletItem[][] = [];
  let current: BulletItem[] = [];
  let used = 0;
  for (const item of expanded) {
    const cost = estimateLines(item.text, charsPerLine) + (item.isHeading ? 1.1 : 0.55);
    if (current.length > 0 && used + cost > capacity) {
      pages.push(current);
      current = [];
      used = 0;
    }
    current.push(item);
    used += cost;
  }
  if (current.length > 0) pages.push(current);
  return pages.length > 0 ? pages : [[]];
}

function addTextFit(
  slide: PptxGenJS.Slide,
  items: BulletItem[],
  x: number,
  y: number,
  w: number,
  h: number,
  palette: Palette,
  portrait: boolean
) {
  const fontSize = portrait ? 10.8 : 12;
  const lineH = portrait ? 0.225 : 0.27;
  let cursorY = y;
  for (const item of items) {
    const charsPerLine = portrait ? 34 : 66;
    const lines = estimateLines(item.text, charsPerLine);
    const itemH = Math.min(h - (cursorY - y), lines * lineH + (item.isHeading ? 0.12 : 0.07));
    if (itemH <= 0.05) break;
    if (item.isHeading) {
      slide.addShape("rect", {
        x,
        y: cursorY + 0.04,
        w: 0.06,
        h: Math.max(0.18, itemH - 0.08),
        fill: { color: item.continued ? palette.accent : palette.primary },
        line: noLine(item.continued ? palette.accent : palette.primary),
      });
    }
    slide.addText(item.text, {
      x: x + (item.isHeading ? 0.16 : 0),
      y: cursorY,
      w: w - (item.isHeading ? 0.16 : 0),
      h: itemH,
      fontSize: item.isHeading ? fontSize + 1.2 : fontSize,
      bold: Boolean(item.isHeading),
      color: item.isHeading ? palette.primary : palette.ink,
      fontFace: "Microsoft YaHei",
      valign: "top",
      margin: 0,
      breakLine: true,
      fit: "shrink",
    });
    cursorY += itemH + (item.isHeading ? 0.08 : 0.055);
    if (cursorY > y + h) break;
  }
}

export async function buildVectorPrintHandbookPptx(params: {
  doc: StudyDocument;
  project: Project;
  settings: AppSettings;
  subtitle: string;
  pageLayout?: PageLayoutMode;
}): Promise<Buffer> {
  const { doc, project, settings, subtitle, pageLayout = "portrait_a4" } = params;
  const layoutSpec = getPageLayoutSpec(pageLayout);
  const portrait = layoutSpec.isPortrait;
  // 内部始终使用成熟的 A4/16:9 逻辑坐标系排版；A5 仅在最终写入 PPT 对象时整体等比缩放。
  const pageW = portrait ? 8.27 : 13.33;
  const pageH = portrait ? 11.69 : 7.5;
  const marginX = portrait ? 0.56 : 0.62;
  const contentW = pageW - marginX * 2;
  const contentTop = portrait ? 1.06 : 0.98;
  const contentBottom = pageH - (portrait ? 0.72 : 0.62);
  const contentH = contentBottom - contentTop;
  const f = project.form;
  const theme = f.courseTheme === "其它" ? f.customTheme || "综合实践" : f.courseTheme || "研学实践";
  const palette = resolvePrintPalette(theme);
  const FONT = "Microsoft YaHei";
  const pptx = new PptxGenJS();

  if (portrait) {
    const layoutName = `${layoutSpec.pptxLayoutName}_VECTOR`;
    pptx.defineLayout({ name: layoutName, width: layoutSpec.widthIn, height: layoutSpec.heightIn });
    pptx.layout = layoutName;
  } else {
    pptx.layout = "LAYOUT_WIDE";
  }
  pptx.author = settings.orgName || "研学Agent";
  pptx.company = settings.orgName || "研学Agent";
  pptx.subject = "印刷矢量版研学手册";
  pptx.title = `${doc.title}（印刷矢量版）`;

  // A4 与 A5 同为 1:√2 纸张比例。矢量母版原本按 A4 坐标系精细排版；
  // 对 A5 输出时统一缩放几何、字号、线宽与表格边距，避免小画幅下元素越界。
  const a4PortraitWidthIn = 8.27;
  const vectorScale = layoutSpec.mode === "portrait_a5" ? layoutSpec.widthIn / a4PortraitWidthIn : 1;
  const scaledNumericKeys = new Set([
    "x",
    "y",
    "w",
    "h",
    "width",
    "height",
    "fontSize",
    "margin",
    "rectRadius",
    "pt",
    "colW",
    "rowH",
  ]);
  const scalePrintValue = (value: unknown, key = ""): unknown => {
    if (typeof value === "number" && scaledNumericKeys.has(key)) {
      return Number((value * vectorScale).toFixed(3));
    }
    if (Array.isArray(value)) {
      return value.map((item) => scalePrintValue(item, key));
    }
    if (value && typeof value === "object") {
      return Object.fromEntries(
        Object.entries(value as Record<string, unknown>).map(([childKey, childValue]) => [
          childKey,
          scalePrintValue(childValue, childKey),
        ])
      );
    }
    return value;
  };
  const wrapScaledMethod = <T extends (...args: unknown[]) => unknown>(fn: T) =>
    ((...args: unknown[]) => fn(...args.map((arg) => scalePrintValue(arg)))) as T;
  const addVectorSlide = (): PptxGenJS.Slide => {
    const slide = pptx.addSlide();
    if (vectorScale === 1) return slide;
    const mutable = slide as unknown as {
      addText: (...args: unknown[]) => unknown;
      addShape: (...args: unknown[]) => unknown;
      addTable: (...args: unknown[]) => unknown;
    };
    mutable.addText = wrapScaledMethod(mutable.addText.bind(slide) as (...args: unknown[]) => unknown);
    mutable.addShape = wrapScaledMethod(mutable.addShape.bind(slide) as (...args: unknown[]) => unknown);
    mutable.addTable = wrapScaledMethod(mutable.addTable.bind(slide) as (...args: unknown[]) => unknown);
    return slide;
  };

  const cover = addVectorSlide();
  cover.background = { color: palette.bgDeep };
  cover.addShape(pptx.ShapeType.rect, {
    x: 0,
    y: 0,
    w: pageW,
    h: pageH,
    fill: { color: palette.bgDeep },
    line: noLine(palette.bgDeep),
  });
  cover.addShape(pptx.ShapeType.ellipse, {
    x: pageW * 0.48,
    y: -pageH * 0.1,
    w: pageW * 0.75,
    h: pageW * 0.75,
    fill: { color: palette.primary, transparency: 64 },
    line: noLine(palette.primary),
  });
  cover.addShape(pptx.ShapeType.ellipse, {
    x: -pageW * 0.28,
    y: pageH * 0.56,
    w: pageW * 0.72,
    h: pageW * 0.72,
    fill: { color: palette.accent, transparency: 82 },
    line: noLine(palette.accent),
  });

  cover.addText(`STUDY TOUR HANDBOOK · PRINT VECTOR EDITION`, {
    x: marginX,
    y: portrait ? 0.55 : 0.48,
    w: contentW,
    h: 0.3,
    fontSize: portrait ? 8.5 : 9.5,
    color: palette.accent,
    fontFace: FONT,
    bold: true,
  });
  addLine(cover, marginX, portrait ? 0.98 : 0.88, portrait ? 1.25 : 1.55, 0, palette.accent, 2.4);

  cover.addText("研 学 手 册", {
    x: marginX,
    y: portrait ? 1.16 : 1.05,
    w: contentW,
    h: portrait ? 0.82 : 0.95,
    fontSize: portrait ? 34 : 40,
    bold: true,
    color: "FFFFFF",
    fontFace: FONT,
    margin: 0,
  });
  cover.addText(project.name || doc.title, {
    x: marginX,
    y: portrait ? 2.12 : 2.1,
    w: portrait ? contentW : pageW * 0.56,
    h: portrait ? 0.62 : 0.78,
    fontSize: portrait ? 16 : 19,
    bold: true,
    color: "EAF6FF",
    fontFace: FONT,
    margin: 0,
    fit: "shrink",
  });
  cover.addText(`${f.destination || "目的地"} · ${theme} · ${f.days || project.plan?.itinerary.length || 1}日研学实践`, {
    x: marginX,
    y: portrait ? 2.84 : 2.95,
    w: portrait ? contentW : pageW * 0.54,
    h: 0.38,
    fontSize: portrait ? 10.5 : 12,
    color: "B9DCEB",
    fontFace: FONT,
    margin: 0,
  });

  const metaY = portrait ? 3.55 : 3.55;
  const metaW = portrait ? contentW : pageW * 0.45;
  const pillW = (metaW - 0.24) / 2;
  [
    ["主办学校", f.schoolName || "待定学校"],
    ["团组规模", `学生 ${f.studentCount || 0} 人 / 教师 ${f.teacherCount || 0} 人`],
    ["出行日期", `${f.startDate || "-"} 至 ${f.endDate || "-"}`],
    ["编制单位", settings.orgName?.trim() || "待设置"],
  ].forEach(([label, value], idx) => {
    const col = idx % 2;
    const row = Math.floor(idx / 2);
    const px = marginX + col * (pillW + 0.24);
    const py = metaY + row * 0.66;
    cover.addShape(pptx.ShapeType.roundRect, {
      x: px,
      y: py,
      w: pillW,
      h: 0.5,
      fill: { color: "FFFFFF", transparency: 88 },
      line: { color: "FFFFFF", transparency: 72, width: 0.8 },
      rectRadius: 0.06,
    });
    cover.addText(`${label}  ${value}`, {
      x: px + 0.12,
      y: py + 0.08,
      w: pillW - 0.24,
      h: 0.32,
      fontSize: portrait ? 8.8 : 9.4,
      color: "FFFFFF",
      fontFace: FONT,
      margin: 0,
      fit: "shrink",
    });
  });

  const sceneX = portrait ? 0.38 : pageW * 0.52;
  const sceneY = portrait ? 5.05 : 1.0;
  const sceneW = portrait ? pageW - 0.76 : pageW * 0.44;
  const sceneH = portrait ? 5.7 : 5.95;
  addVectorScene(cover, pptx, sceneX, sceneY, sceneW, sceneH, palette, theme, f.destination || "");

  cover.addText("全文字与图形均为可编辑矢量对象 · 无整页位图背景", {
    x: marginX,
    y: pageH - 0.48,
    w: contentW,
    h: 0.22,
    fontSize: 7.8,
    color: "A9CBDD",
    fontFace: FONT,
    align: portrait ? "left" : "left",
    margin: 0,
  });

  const validSections = doc.sections.filter((s) => s.content.trim().length > 0);
  let pageNo = 2;

  const addChrome = (slide: PptxGenJS.Slide, title: string, sectionNo?: number) => {
    slide.background = { color: palette.paper };
    slide.addShape(pptx.ShapeType.rect, {
      x: 0,
      y: 0,
      w: pageW,
      h: 0.12,
      fill: { color: palette.primary },
      line: noLine(palette.primary),
    });
    if (sectionNo !== undefined) {
      slide.addShape(pptx.ShapeType.roundRect, {
        x: marginX,
        y: 0.32,
        w: 0.52,
        h: 0.34,
        fill: { color: palette.primary },
        line: noLine(palette.primary),
        rectRadius: 0.05,
      });
      slide.addText(String(sectionNo).padStart(2, "0"), {
        x: marginX,
        y: 0.32,
        w: 0.52,
        h: 0.34,
        fontSize: 10,
        bold: true,
        color: "FFFFFF",
        align: "center",
        valign: "middle",
        fontFace: FONT,
        margin: 0,
      });
    }
    slide.addText(title, {
      x: marginX + (sectionNo !== undefined ? 0.68 : 0),
      y: 0.28,
      w: pageW - marginX * 2 - (sectionNo !== undefined ? 1.1 : 0),
      h: 0.42,
      fontSize: portrait ? 15 : 17,
      bold: true,
      color: palette.ink,
      fontFace: FONT,
      margin: 0,
      fit: "shrink",
    });
    if (settings.orgName?.trim()) {
      slide.addText(settings.orgName.trim(), {
        x: pageW - marginX - 1.65,
        y: 0.33,
        w: 1.65,
        h: 0.25,
        fontSize: 7.5,
        color: palette.muted,
        align: "right",
        fontFace: FONT,
        margin: 0,
      });
    }
    addLine(slide, marginX, pageH - 0.48, contentW, 0, palette.line, 0.8);
    slide.addText(`${project.name || doc.title}｜印刷矢量版`, {
      x: marginX,
      y: pageH - 0.39,
      w: contentW - 0.7,
      h: 0.2,
      fontSize: 7.3,
      color: palette.muted,
      fontFace: FONT,
      margin: 0,
    });
    slide.addText(String(pageNo), {
      x: pageW - marginX - 0.38,
      y: pageH - 0.4,
      w: 0.38,
      h: 0.2,
      fontSize: 8,
      bold: true,
      color: palette.primary,
      align: "right",
      fontFace: FONT,
      margin: 0,
    });
    pageNo++;
  };

  const tocSlide = addVectorSlide();
  addChrome(tocSlide, "目录 / CONTENTS");
  const tocItems = validSections.slice(0, portrait ? 8 : 10);
  tocItems.forEach((sec, idx) => {
    const rowH = portrait ? 0.78 : 0.66;
    const y = contentTop + 0.22 + idx * rowH;
    tocSlide.addShape(pptx.ShapeType.roundRect, {
      x: marginX,
      y,
      w: contentW,
      h: rowH - 0.12,
      fill: { color: "FFFFFF" },
      line: { color: palette.line, width: 0.8 },
      rectRadius: 0.06,
    });
    tocSlide.addShape(pptx.ShapeType.ellipse, {
      x: marginX + 0.16,
      y: y + 0.12,
      w: 0.32,
      h: 0.32,
      fill: { color: palette.accentSoft },
      line: noLine(palette.accentSoft),
    });
    tocSlide.addText(String(idx + 1).padStart(2, "0"), {
      x: marginX + 0.16,
      y: y + 0.12,
      w: 0.32,
      h: 0.32,
      fontSize: 8.5,
      bold: true,
      color: palette.primary,
      align: "center",
      valign: "middle",
      fontFace: FONT,
      margin: 0,
    });
    tocSlide.addText(sec.title.replace(/^#+\s*/, ""), {
      x: marginX + 0.62,
      y: y + 0.1,
      w: contentW - 0.9,
      h: rowH - 0.28,
      fontSize: portrait ? 10.5 : 11.5,
      bold: true,
      color: palette.ink,
      fontFace: FONT,
      valign: "middle",
      margin: 0,
      fit: "shrink",
    });
  });

  validSections.forEach((sec, secIdx) => {
    const cleanTitle = sec.title.replace(/^#+\s*/, "");
    const { bullets, tables } = parseSectionForSlide(sec.content);

    if (tables.length > 0) {
      const table = tables[0];
      const header = table[0] || [];
      const rows = table.slice(1);
      const rowsPerPage = portrait ? 11 : 6;
      const chunks = Math.max(1, Math.ceil(rows.length / rowsPerPage));
      for (let c = 0; c < chunks; c++) {
        const slide = addVectorSlide();
        addChrome(slide, chunks > 1 ? `${cleanTitle}（${c + 1}/${chunks}）` : cleanTitle, secIdx + 1);
        let curY = contentTop + 0.1;
        if (c === 0 && bullets.length > 0) {
          const intro = bullets.slice(0, 2).map((b) => b.text).join(" ｜ ");
          slide.addShape(pptx.ShapeType.roundRect, {
            x: marginX,
            y: curY,
            w: contentW,
            h: portrait ? 0.62 : 0.55,
            fill: { color: palette.accentSoft },
            line: noLine(palette.accentSoft),
            rectRadius: 0.06,
          });
          slide.addText(intro, {
            x: marginX + 0.16,
            y: curY + 0.08,
            w: contentW - 0.32,
            h: portrait ? 0.45 : 0.38,
            fontSize: portrait ? 9.2 : 10,
            color: palette.ink,
            fontFace: FONT,
            margin: 0,
            fit: "shrink",
          });
          curY += portrait ? 0.78 : 0.68;
        }

        const slice = rows.slice(c * rowsPerPage, (c + 1) * rowsPerPage);
        const colCount = Math.max(1, header.length);
        const tableRows: PptxGenJS.TableRow[] = [
          header.map((cell) => ({
            text: cell,
            options: {
              bold: true,
              fill: { color: palette.primary },
              color: "FFFFFF",
              fontSize: colCount >= 5 ? 8.2 : 9.2,
              fontFace: FONT,
              valign: "middle" as const,
            },
          })),
          ...slice.map((r, rIdx) =>
            Array.from({ length: colCount }).map((_, ci) => ({
              text: r[ci] || "",
              options: {
                fill: { color: rIdx % 2 ? palette.paper : "FFFFFF" },
                color: palette.ink,
                fontSize: colCount >= 5 ? 7.8 : 8.8,
                fontFace: FONT,
                valign: "middle" as const,
              },
            }))
          ),
        ];
        slide.addTable(tableRows, {
          x: marginX,
          y: curY,
          w: contentW,
          colW: Array.from({ length: colCount }, () => contentW / colCount),
          border: { pt: 0.65, color: palette.line },
          margin: [0.05, 0.06, 0.05, 0.06],
        });

        if (c === chunks - 1 && bullets.length > 2) {
          const rest = bullets.slice(2);
          const pages = paginateBullets(rest, portrait);
          if (pages[0]?.length) {
            addTextFit(
              slide,
              pages[0].slice(0, 4),
              marginX,
              pageH - (portrait ? 1.65 : 1.35),
              contentW,
              portrait ? 0.95 : 0.72,
              palette,
              portrait
            );
          }
        }
      }
    } else {
      const pages = paginateBullets(bullets, portrait);
      pages.forEach((pageItems, pageIdx) => {
        const slide = addVectorSlide();
        addChrome(slide, pages.length > 1 ? `${cleanTitle}（${pageIdx + 1}/${pages.length}）` : cleanTitle, secIdx + 1);
        slide.addShape(pptx.ShapeType.roundRect, {
          x: marginX,
          y: contentTop,
          w: contentW,
          h: contentH,
          fill: { color: "FFFFFF" },
          line: { color: palette.line, width: 0.8 },
          rectRadius: 0.08,
        });
        slide.addShape(pptx.ShapeType.rect, {
          x: marginX,
          y: contentTop,
          w: 0.08,
          h: contentH,
          fill: { color: palette.primary },
          line: noLine(palette.primary),
        });
        addTextFit(
          slide,
          pageItems,
          marginX + 0.28,
          contentTop + 0.24,
          contentW - 0.56,
          contentH - 0.48,
          palette,
          portrait
        );
      });
    }
  });

  const endSlide = addVectorSlide();
  endSlide.background = { color: palette.bgDeep };
  endSlide.addShape(pptx.ShapeType.rect, {
    x: 0,
    y: 0,
    w: pageW,
    h: pageH,
    fill: { color: palette.bgDeep },
    line: noLine(palette.bgDeep),
  });
  addVectorScene(
    endSlide,
    pptx,
    portrait ? 0.7 : pageW * 0.52,
    portrait ? 5.55 : 1.0,
    portrait ? pageW - 1.4 : pageW * 0.42,
    portrait ? 4.6 : 5.6,
    palette,
    theme,
    f.destination || ""
  );
  endSlide.addText("研有所思 · 行有所成", {
    x: marginX,
    y: portrait ? 1.4 : 2.0,
    w: portrait ? contentW : pageW * 0.46,
    h: 0.75,
    fontSize: portrait ? 25 : 30,
    bold: true,
    color: "FFFFFF",
    fontFace: FONT,
    margin: 0,
  });
  endSlide.addText("感谢参与本次研学实践旅程", {
    x: marginX,
    y: portrait ? 2.35 : 3.05,
    w: portrait ? contentW : pageW * 0.46,
    h: 0.4,
    fontSize: portrait ? 12 : 14,
    color: "C6E4F0",
    fontFace: FONT,
    margin: 0,
  });
  const endContactLine = [
    settings.orgName?.trim(),
    settings.contactPhone?.trim() ? `应急服务热线：${settings.contactPhone.trim()}` : "",
  ]
    .filter(Boolean)
    .join("  ｜  ");
  if (endContactLine) {
    endSlide.addShape(pptx.ShapeType.roundRect, {
      x: marginX,
      y: portrait ? 3.1 : 3.8,
      w: portrait ? contentW : pageW * 0.42,
      h: 0.72,
      fill: { color: "FFFFFF", transparency: 88 },
      line: { color: "FFFFFF", transparency: 72, width: 0.8 },
      rectRadius: 0.07,
    });
    endSlide.addText(endContactLine, {
      x: marginX + 0.16,
      y: (portrait ? 3.1 : 3.8) + 0.2,
      w: (portrait ? contentW : pageW * 0.42) - 0.32,
      h: 0.32,
      fontSize: portrait ? 9.5 : 10.5,
      color: "FFFFFF",
      fontFace: FONT,
      margin: 0,
      fit: "shrink",
    });
  }
  endSlide.addText("PRINT VECTOR MASTER · ALL LAYOUT ELEMENTS ARE EDITABLE", {
    x: marginX,
    y: pageH - 0.45,
    w: contentW,
    h: 0.2,
    fontSize: 7.5,
    color: "9FC4D7",
    fontFace: FONT,
    margin: 0,
  });

  const out = (await pptx.write({ outputType: "nodebuffer" })) as Buffer;
  return Buffer.from(out);
}

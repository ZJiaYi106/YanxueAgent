"use client";

import JSZip from "jszip";
import { getOrderedSlideParts } from "./pptxSlideOrder";

const EMU_PER_PT = 12700;

export interface ParsedTextRun {
  text: string;
  fontSizePt: number;
  bold?: boolean;
  italic?: boolean;
  underline?: boolean;
  color?: string;
  fontFamily?: string;
  letterSpacingPt?: number;
}

export interface ParsedParagraph {
  align: "left" | "center" | "right" | "justify";
  bullet?: string;
  spaceBeforePt?: number;
  spaceAfterPt?: number;
  lineHeight?: number;
  indentPt?: number;
  runs: ParsedTextRun[];
}

export interface ParsedTextBox {
  anchor: "flex-start" | "center" | "flex-end";
  padLeft: number;
  padRight: number;
  padTop: number;
  padBottom: number;
  paragraphs: ParsedParagraph[];
}

export interface ParsedShapeElement {
  kind: "shape";
  x: number;
  y: number;
  w: number;
  h: number;
  rotDeg?: number;
  geom: string;
  borderRadiusPx?: number;
  fillCss?: string;
  strokeColor?: string;
  strokeWidthPt?: number;
  strokeDash?: string;
  isLine?: boolean;
  flipH?: boolean;
  flipV?: boolean;
  textBox?: ParsedTextBox;
}

export interface ParsedTableCell {
  colSpan: number;
  rowSpan: number;
  hidden?: boolean;
  fillCss?: string;
  borderTop?: string;
  borderRight?: string;
  borderBottom?: string;
  borderLeft?: string;
  textBox: ParsedTextBox;
}

export interface ParsedTableRow {
  heightPt: number;
  cells: ParsedTableCell[];
}

export interface ParsedTableElement {
  kind: "table";
  x: number;
  y: number;
  w: number;
  h: number;
  colWidthsPt: number[];
  rows: ParsedTableRow[];
}

export interface ParsedImageElement {
  kind: "image";
  x: number;
  y: number;
  w: number;
  h: number;
  rotDeg?: number;
  dataUrl: string;
}

export type ParsedSlideElement = ParsedShapeElement | ParsedTableElement | ParsedImageElement;

export interface ParsedVisualSlide {
  index: number;
  backgroundCss: string;
  elements: ParsedSlideElement[];
  titleHint: string;
}

export interface ParsedVisualDeck {
  widthPt: number;
  heightPt: number;
  slides: ParsedVisualSlide[];
}

const DEFAULT_THEME_COLORS: Record<string, string> = {
  dk1: "000000",
  lt1: "FFFFFF",
  dk2: "1F2937",
  lt2: "F3F4F6",
  tx1: "111827",
  tx2: "4B5563",
  bg1: "FFFFFF",
  bg2: "F8FAFC",
  accent1: "2563EB",
  accent2: "0E9C8C",
  accent3: "F59E0B",
  accent4: "6366F1",
  accent5: "EC4899",
  accent6: "10B981",
  hlink: "2563EB",
  folHlink: "7C3AED",
};

function directChildren(el: Element | null | undefined, localName?: string): Element[] {
  if (!el) return [];
  const res: Element[] = [];
  for (let i = 0; i < el.children.length; i++) {
    const child = el.children[i];
    if (!localName || child.localName === localName) {
      res.push(child);
    }
  }
  return res;
}

function firstChild(el: Element | null | undefined, localName: string): Element | null {
  if (!el) return null;
  for (let i = 0; i < el.children.length; i++) {
    if (el.children[i].localName === localName) return el.children[i];
  }
  return null;
}

function findDescendant(el: Element | null | undefined, localName: string): Element | null {
  if (!el) return null;
  const list = el.getElementsByTagName("*");
  for (let i = 0; i < list.length; i++) {
    if (list[i].localName === localName) return list[i];
  }
  return null;
}

function numAttr(el: Element | null | undefined, name: string, fallback = 0): number {
  if (!el) return fallback;
  const v = el.getAttribute(name);
  if (v === null || v === "") return fallback;
  const n = Number(v);
  return Number.isFinite(n) ? n : fallback;
}

function applyLumTint(hex: string, lumMod?: number, lumOff?: number): string {
  const clean = hex.replace(/^#/, "");
  if (clean.length !== 6) return `#${clean}`;
  let r = parseInt(clean.slice(0, 2), 16) / 255;
  let g = parseInt(clean.slice(2, 4), 16) / 255;
  let b = parseInt(clean.slice(4, 6), 16) / 255;

  const max = Math.max(r, g, b);
  const min = Math.min(r, g, b);
  let h = 0;
  let s = 0;
  let l = (max + min) / 2;

  if (max !== min) {
    const d = max - min;
    s = l > 0.5 ? d / (2 - max - min) : d / (max + min);
    switch (max) {
      case r:
        h = (g - b) / d + (g < b ? 6 : 0);
        break;
      case g:
        h = (b - r) / d + 2;
        break;
      case b:
        h = (r - g) / d + 4;
        break;
    }
    h /= 6;
  }

  if (lumMod !== undefined) l = l * (lumMod / 100000);
  if (lumOff !== undefined) l = l + lumOff / 100000;
  l = Math.max(0, Math.min(1, l));

  const hue2rgb = (p: number, q: number, t: number) => {
    let tt = t;
    if (tt < 0) tt += 1;
    if (tt > 1) tt -= 1;
    if (tt < 1 / 6) return p + (q - p) * 6 * tt;
    if (tt < 1 / 2) return q;
    if (tt < 2 / 3) return p + (q - p) * (2 / 3 - tt) * 6;
    return p;
  };

  if (s === 0) {
    r = g = b = l;
  } else {
    const q = l < 0.5 ? l * (1 + s) : l + s - l * s;
    const p = 2 * l - q;
    r = hue2rgb(p, q, h + 1 / 3);
    g = hue2rgb(p, q, h);
    b = hue2rgb(p, q, h - 1 / 3);
  }

  const toHex = (x: number) =>
    Math.round(Math.max(0, Math.min(255, x * 255)))
      .toString(16)
      .padStart(2, "0");
  return `#${toHex(r)}${toHex(g)}${toHex(b)}`;
}

function hexToRgba(hex: string, alpha: number): string {
  const clean = hex.replace(/^#/, "");
  if (clean.length !== 6) return hex;
  const r = parseInt(clean.slice(0, 2), 16);
  const g = parseInt(clean.slice(2, 4), 16);
  const b = parseInt(clean.slice(4, 6), 16);
  return `rgba(${r}, ${g}, ${b}, ${alpha.toFixed(3)})`;
}

function parseColorNode(
  container: Element | null | undefined,
  themeColors: Record<string, string>
): string | undefined {
  if (!container) return undefined;
  const srgb = firstChild(container, "srgbClr");
  const scheme = firstChild(container, "schemeClr");
  const node = srgb || scheme;
  if (!node) return undefined;

  let hex: string | undefined;
  if (srgb) {
    hex = srgb.getAttribute("val") || undefined;
  } else if (scheme) {
    const key = scheme.getAttribute("val") || "";
    hex = themeColors[key] || DEFAULT_THEME_COLORS[key];
  }
  if (!hex) return undefined;

  const lumModEl = firstChild(node, "lumMod");
  const lumOffEl = firstChild(node, "lumOff");
  let resolved =
    lumModEl || lumOffEl
      ? applyLumTint(
          hex,
          lumModEl ? numAttr(lumModEl, "val", 100000) : undefined,
          lumOffEl ? numAttr(lumOffEl, "val", 0) : undefined
        )
      : `#${hex}`;

  const alphaEl = firstChild(node, "alpha");
  if (alphaEl) {
    const alpha = Math.max(0, Math.min(1, numAttr(alphaEl, "val", 100000) / 100000));
    if (alpha < 0.999) {
      resolved = hexToRgba(resolved, alpha);
    }
  }
  return resolved;
}

function parseFillCss(
  parent: Element | null | undefined,
  themeColors: Record<string, string>
): string | undefined {
  if (!parent) return undefined;
  if (firstChild(parent, "noFill")) return undefined;

  const solid = firstChild(parent, "solidFill");
  if (solid) {
    return parseColorNode(solid, themeColors);
  }

  const grad = firstChild(parent, "gradFill");
  if (grad) {
    const gsLst = firstChild(grad, "gsLst");
    const stopPairs = directChildren(gsLst, "gs")
      .map((gs) => {
        const pos = Math.round(numAttr(gs, "pos", 0) / 1000);
        const col = parseColorNode(gs, themeColors);
        return col ? { pos, col } : null;
      })
      .filter((x): x is { pos: number; col: string } => Boolean(x))
      .sort((a, b) => a.pos - b.pos);
    if (stopPairs.length >= 2) {
      const stops = stopPairs.map((s) => `${s.col} ${s.pos}%`);
      const lin = firstChild(grad, "lin");
      const ang = lin ? Math.round(numAttr(lin, "ang", 0) / 60000) : 90;
      const cssAngle = (ang + 90) % 360;
      return `linear-gradient(${cssAngle}deg, ${stops.join(", ")})`;
    }
    if (stopPairs.length === 1) {
      return stopPairs[0].col;
    }
  }

  return undefined;
}

function parseLineStyle(
  lnEl: Element | null | undefined,
  themeColors: Record<string, string>
): { color?: string; widthPt: number; dash: string } | undefined {
  if (!lnEl) return undefined;
  if (firstChild(lnEl, "noFill")) return undefined;
  const color = parseColorNode(firstChild(lnEl, "solidFill"), themeColors);
  if (!color) return undefined;
  const widthPt = Math.max(0.5, numAttr(lnEl, "w", 12700) / EMU_PER_PT);
  const dashVal = firstChild(lnEl, "prstDash")?.getAttribute("val") || "solid";
  const dash =
    dashVal === "dash" || dashVal === "sysDash" || dashVal === "lgDash"
      ? "dashed"
      : dashVal === "dot" || dashVal === "sysDot"
      ? "dotted"
      : "solid";
  return { color, widthPt, dash };
}

function parseTextBox(
  txBody: Element | null | undefined,
  themeColors: Record<string, string>,
  defaultFontSizePt = 12
): ParsedTextBox | undefined {
  if (!txBody) return undefined;
  const bodyPr = firstChild(txBody, "bodyPr");
  const anchorAttr = bodyPr?.getAttribute("anchor") || "t";
  const anchor: ParsedTextBox["anchor"] =
    anchorAttr === "ctr" ? "center" : anchorAttr === "b" ? "flex-end" : "flex-start";

  const padLeft = bodyPr?.hasAttribute("lIns") ? numAttr(bodyPr, "lIns", 0) / EMU_PER_PT : 4;
  const padRight = bodyPr?.hasAttribute("rIns") ? numAttr(bodyPr, "rIns", 0) / EMU_PER_PT : 4;
  const padTop = bodyPr?.hasAttribute("tIns") ? numAttr(bodyPr, "tIns", 0) / EMU_PER_PT : 2;
  const padBottom = bodyPr?.hasAttribute("bIns") ? numAttr(bodyPr, "bIns", 0) / EMU_PER_PT : 2;

  const pEls = directChildren(txBody, "p");
  const paragraphs: ParsedParagraph[] = [];

  for (let pIdx = 0; pIdx < pEls.length; pIdx++) {
    const pEl = pEls[pIdx];
    const pPr = firstChild(pEl, "pPr");
    const algnAttr = pPr?.getAttribute("algn") || "l";
    const align: ParsedParagraph["align"] =
      algnAttr === "ctr"
        ? "center"
        : algnAttr === "r"
        ? "right"
        : algnAttr === "just"
        ? "justify"
        : "left";

    let bullet: string | undefined;
    if (pPr && !firstChild(pPr, "buNone")) {
      const buChar = firstChild(pPr, "buChar");
      const buAuto = firstChild(pPr, "buAutoNum");
      if (buChar?.getAttribute("char")) {
        bullet = buChar.getAttribute("char")!;
      } else if (buAuto) {
        bullet = `${pIdx + 1}.`;
      }
    }

    const spcBef = firstChild(pPr, "spcBef");
    const spcAft = firstChild(pPr, "spcAft");
    const lnSpc = firstChild(pPr, "lnSpc");
    const spaceBeforePt = spcBef
      ? numAttr(firstChild(spcBef, "spcPts"), "val", 0) / 100
      : undefined;
    const spaceAfterPt = spcAft
      ? numAttr(firstChild(spcAft, "spcPts"), "val", 0) / 100
      : undefined;
    const lnSpcPct = lnSpc ? numAttr(firstChild(lnSpc, "spcPct"), "val", 0) : 0;
    const lineHeight = lnSpcPct > 0 ? Math.max(1.05, lnSpcPct / 100000) : 1.18;
    const marL = pPr?.hasAttribute("marL") ? numAttr(pPr, "marL", 0) / EMU_PER_PT : 0;

    const runs: ParsedTextRun[] = [];
    for (let i = 0; i < pEl.children.length; i++) {
      const node = pEl.children[i];
      if (node.localName === "r" || node.localName === "fld") {
        const tEl = firstChild(node, "t");
        const text = tEl?.textContent || "";
        if (!text) continue;
        const rPr = firstChild(node, "rPr");
        const szAttr = numAttr(rPr, "sz", 0);
        const fontSizePt = szAttr > 0 ? szAttr / 100 : defaultFontSizePt;
        const bold = rPr?.getAttribute("b") === "1" || rPr?.getAttribute("b") === "true";
        const italic = rPr?.getAttribute("i") === "1" || rPr?.getAttribute("i") === "true";
        const underline = Boolean(rPr?.getAttribute("u") && rPr.getAttribute("u") !== "none");
        const color = parseColorNode(firstChild(rPr, "solidFill"), themeColors);
        const spc = rPr?.hasAttribute("spc") ? numAttr(rPr, "spc", 0) / 100 : undefined;
        const ea = firstChild(rPr, "ea")?.getAttribute("typeface");
        const latin = firstChild(rPr, "latin")?.getAttribute("typeface");
        const fontFamily = ea || latin || undefined;

        runs.push({
          text,
          fontSizePt,
          bold,
          italic,
          underline,
          color,
          fontFamily,
          letterSpacingPt: spc,
        });
      } else if (node.localName === "br") {
        runs.push({ text: "\n", fontSizePt: defaultFontSizePt });
      }
    }

    paragraphs.push({
      align,
      bullet,
      spaceBeforePt,
      spaceAfterPt,
      lineHeight,
      indentPt: marL > 1 ? marL : undefined,
      runs,
    });
  }

  return {
    anchor,
    padLeft,
    padRight,
    padTop,
    padBottom,
    paragraphs,
  };
}

function parseXfrm(xfrm: Element | null | undefined) {
  if (!xfrm) return { x: 0, y: 0, w: 0, h: 0, rotDeg: 0, flipH: false, flipV: false };
  const off = firstChild(xfrm, "off");
  const ext = firstChild(xfrm, "ext");
  const x = numAttr(off, "x", 0) / EMU_PER_PT;
  const y = numAttr(off, "y", 0) / EMU_PER_PT;
  const w = numAttr(ext, "cx", 0) / EMU_PER_PT;
  const h = numAttr(ext, "cy", 0) / EMU_PER_PT;
  const rotDeg = numAttr(xfrm, "rot", 0) / 60000;
  const flipH = xfrm.getAttribute("flipH") === "1";
  const flipV = xfrm.getAttribute("flipV") === "1";
  return { x, y, w, h, rotDeg, flipH, flipV };
}

function parseThemeColors(xmlStr: string): Record<string, string> {
  const map: Record<string, string> = { ...DEFAULT_THEME_COLORS };
  try {
    const doc = new DOMParser().parseFromString(xmlStr, "application/xml");
    const clrScheme = findDescendant(doc.documentElement, "clrScheme");
    if (!clrScheme) return map;
    for (let i = 0; i < clrScheme.children.length; i++) {
      const child = clrScheme.children[i];
      const srgb = firstChild(child, "srgbClr");
      const sys = firstChild(child, "sysClr");
      const val = srgb?.getAttribute("val") || sys?.getAttribute("lastClr");
      if (val) map[child.localName] = val;
    }
    map.tx1 = map.dk1;
    map.tx2 = map.dk2;
    map.bg1 = map.lt1;
    map.bg2 = map.lt2;
  } catch {
    // fallback to default colors
  }
  return map;
}

function parseTreeElements(
  parent: Element,
  themeColors: Record<string, string>,
  relsMap: Record<string, string>,
  mediaDataUrls: Record<string, string>,
  offsetX = 0,
  offsetY = 0,
  scaleX = 1,
  scaleY = 1
): ParsedSlideElement[] {
  const elements: ParsedSlideElement[] = [];

  for (let i = 0; i < parent.children.length; i++) {
    const node = parent.children[i];
    const tag = node.localName;

    if (tag === "sp" || tag === "cxnSp") {
      const spPr = firstChild(node, "spPr");
      const xfrm = parseXfrm(firstChild(spPr, "xfrm"));
      if (xfrm.w <= 0 && xfrm.h <= 0) continue;

      const x = offsetX + xfrm.x * scaleX;
      const y = offsetY + xfrm.y * scaleY;
      const w = xfrm.w * scaleX;
      const h = xfrm.h * scaleY;

      const prstGeom = firstChild(spPr, "prstGeom");
      const geom = prstGeom?.getAttribute("prst") || (tag === "cxnSp" ? "line" : "rect");
      const isLine = tag === "cxnSp" || geom === "line" || geom === "straightConnector1";

      const fillCss = isLine ? undefined : parseFillCss(spPr, themeColors);
      const ln = parseLineStyle(firstChild(spPr, "ln"), themeColors);
      const txBody = firstChild(node, "txBody");
      const textBox = parseTextBox(txBody, themeColors);

      // 计算圆角半径（支持 roundRect 的 avLst adj 参数）
      let borderRadiusPx: number | undefined;
      if (geom === "ellipse") {
        borderRadiusPx = 9999;
      } else if (geom === "roundRect" || geom === "snip2SameRect") {
        const avLst = firstChild(prstGeom, "avLst");
        const gd = firstChild(avLst, "gd");
        const fmla = gd?.getAttribute("fmla") || "";
        const valMatch = fmla.match(/val\s+(\d+)/);
        const adj = valMatch ? Number(valMatch[1]) / 100000 : 0.16;
        borderRadiusPx = Math.min(w, h) * Math.min(0.5, Math.max(0.02, adj));
      }

      const hasText = Boolean(
        textBox && textBox.paragraphs.some((p) => p.runs.some((r) => r.text.trim().length > 0))
      );
      if (!fillCss && !ln && !hasText) continue;

      elements.push({
        kind: "shape",
        x,
        y,
        w,
        h,
        rotDeg: xfrm.rotDeg || undefined,
        geom,
        borderRadiusPx,
        fillCss,
        strokeColor: ln?.color,
        strokeWidthPt: ln?.widthPt,
        strokeDash: ln?.dash,
        isLine,
        flipH: xfrm.flipH,
        flipV: xfrm.flipV,
        textBox: hasText ? textBox : undefined,
      });
    } else if (tag === "graphicFrame") {
      const tbl = findDescendant(node, "tbl");
      if (!tbl) continue;

      const xfrm = parseXfrm(firstChild(node, "xfrm"));
      const tblGrid = firstChild(tbl, "tblGrid");
      const gridCols = directChildren(tblGrid, "gridCol");
      const colWidthsPt = gridCols.map((gc) => numAttr(gc, "w", 914400) / EMU_PER_PT * scaleX);
      const totalColW = colWidthsPt.reduce((a, b) => a + b, 0);

      const trEls = directChildren(tbl, "tr");
      const rows: ParsedTableRow[] = [];

      for (const trEl of trEls) {
        const heightPt = Math.max(14, (numAttr(trEl, "h", 300000) / EMU_PER_PT) * scaleY);
        const tcEls = directChildren(trEl, "tc");
        const cells: ParsedTableCell[] = [];

        for (const tcEl of tcEls) {
          const isHMerge = tcEl.getAttribute("hMerge") === "1" || tcEl.getAttribute("hMerge") === "true";
          const isVMerge = tcEl.getAttribute("vMerge") === "1" || tcEl.getAttribute("vMerge") === "true";
          const colSpan = Math.max(1, numAttr(tcEl, "gridSpan", 1));
          const rowSpan = Math.max(1, numAttr(tcEl, "rowSpan", 1));

          const tcPr = firstChild(tcEl, "tcPr");
          const fillCss = parseFillCss(tcPr, themeColors);

          const toBorder = (side: string) => {
            const st = parseLineStyle(firstChild(tcPr, side), themeColors);
            return st ? `${st.widthPt.toFixed(1)}px ${st.dash} ${st.color}` : undefined;
          };

          const txBody = firstChild(tcEl, "txBody");
          const parsedBox = parseTextBox(txBody, themeColors, 10) || {
            anchor: "center" as const,
            padLeft: 4,
            padRight: 4,
            padTop: 3,
            padBottom: 3,
            paragraphs: [],
          };

          if (tcPr) {
            const tcAnchor = tcPr.getAttribute("anchor");
            if (tcAnchor === "ctr") parsedBox.anchor = "center";
            else if (tcAnchor === "b") parsedBox.anchor = "flex-end";
            else if (tcAnchor === "t") parsedBox.anchor = "flex-start";

            if (tcPr.hasAttribute("marL")) parsedBox.padLeft = numAttr(tcPr, "marL", 0) / EMU_PER_PT;
            if (tcPr.hasAttribute("marR")) parsedBox.padRight = numAttr(tcPr, "marR", 0) / EMU_PER_PT;
            if (tcPr.hasAttribute("marT")) parsedBox.padTop = numAttr(tcPr, "marT", 0) / EMU_PER_PT;
            if (tcPr.hasAttribute("marB")) parsedBox.padBottom = numAttr(tcPr, "marB", 0) / EMU_PER_PT;
          }

          cells.push({
            colSpan,
            rowSpan,
            hidden: isHMerge || isVMerge,
            fillCss,
            borderTop: toBorder("lnT"),
            borderRight: toBorder("lnR"),
            borderBottom: toBorder("lnB"),
            borderLeft: toBorder("lnL"),
            textBox: parsedBox,
          });
        }

        rows.push({ heightPt, cells });
      }

      elements.push({
        kind: "table",
        x: offsetX + xfrm.x * scaleX,
        y: offsetY + xfrm.y * scaleY,
        w: totalColW > 0 ? totalColW : xfrm.w * scaleX,
        h: xfrm.h * scaleY,
        colWidthsPt,
        rows,
      });
    } else if (tag === "pic") {
      const spPr = firstChild(node, "spPr");
      const xfrm = parseXfrm(firstChild(spPr, "xfrm"));
      const blip = findDescendant(node, "blip");
      const rId =
        blip?.getAttribute("r:embed") ||
        blip?.getAttributeNS(
          "http://schemas.openxmlformats.org/officeDocument/2006/relationships",
          "embed"
        );
      if (rId && relsMap[rId]) {
        const targetRel = relsMap[rId].replace(/^\.\.\//, "ppt/");
        const dataUrl = mediaDataUrls[targetRel] || mediaDataUrls[`ppt/${relsMap[rId]}`];
        if (dataUrl) {
          elements.push({
            kind: "image",
            x: offsetX + xfrm.x * scaleX,
            y: offsetY + xfrm.y * scaleY,
            w: xfrm.w * scaleX,
            h: xfrm.h * scaleY,
            rotDeg: xfrm.rotDeg || undefined,
            dataUrl,
          });
        }
      }
    } else if (tag === "grpSp") {
      const grpPr = firstChild(node, "grpSpPr");
      const grpXfrmEl = firstChild(grpPr, "xfrm");
      const grp = parseXfrm(grpXfrmEl);
      const chOff = firstChild(grpXfrmEl, "chOff");
      const chExt = firstChild(grpXfrmEl, "chExt");
      const chX = numAttr(chOff, "x", 0) / EMU_PER_PT;
      const chY = numAttr(chOff, "y", 0) / EMU_PER_PT;
      const chW = numAttr(chExt, "cx", 0) / EMU_PER_PT;
      const chH = numAttr(chExt, "cy", 0) / EMU_PER_PT;

      const nextScaleX = chW > 0 && grp.w > 0 ? (grp.w / chW) * scaleX : scaleX;
      const nextScaleY = chH > 0 && grp.h > 0 ? (grp.h / chH) * scaleY : scaleY;
      const nextOffsetX = offsetX + (grp.x - chX * (chW > 0 ? grp.w / chW : 1)) * scaleX;
      const nextOffsetY = offsetY + (grp.y - chY * (chH > 0 ? grp.h / chH : 1)) * scaleY;

      elements.push(
        ...parseTreeElements(
          node,
          themeColors,
          relsMap,
          mediaDataUrls,
          nextOffsetX,
          nextOffsetY,
          nextScaleX,
          nextScaleY
        )
      );
    }
  }

  return elements;
}

export async function parsePptxForVisualCanvas(arrayBuffer: ArrayBuffer): Promise<ParsedVisualDeck> {
  const zip = await JSZip.loadAsync(arrayBuffer);

  // 1. 解析演示文稿真实画布尺寸（兼容 16:9 横版、4:3、A4 竖版等任意比例）
  let widthPt = 960;
  let heightPt = 540;
  const presFile = zip.file("ppt/presentation.xml");
  if (presFile) {
    const presXml = await presFile.async("string");
    const presDoc = new DOMParser().parseFromString(presXml, "application/xml");
    const sldSz = findDescendant(presDoc.documentElement, "sldSz");
    if (sldSz) {
      const cx = numAttr(sldSz, "cx", 0);
      const cy = numAttr(sldSz, "cy", 0);
      if (cx > 0 && cy > 0) {
        widthPt = cx / EMU_PER_PT;
        heightPt = cy / EMU_PER_PT;
      }
    }
  }

  // 2. 解析主题配色
  let themeColors: Record<string, string> = { ...DEFAULT_THEME_COLORS };
  const themeFile = zip.file("ppt/theme/theme1.xml");
  if (themeFile) {
    themeColors = parseThemeColors(await themeFile.async("string"));
  }

  // 3. 预加载嵌入媒体图片
  const mediaDataUrls: Record<string, string> = {};
  const mediaPaths = Object.keys(zip.files).filter(
    (name) => name.startsWith("ppt/media/") && !zip.files[name].dir
  );
  await Promise.all(
    mediaPaths.map(async (mPath) => {
      const ext = mPath.split(".").pop()?.toLowerCase() || "png";
      const mime =
        ext === "jpg" || ext === "jpeg"
          ? "image/jpeg"
          : ext === "svg"
          ? "image/svg+xml"
          : ext === "gif"
          ? "image/gif"
          : ext === "webp"
          ? "image/webp"
          : "image/png";
      const b64 = await zip.file(mPath)!.async("base64");
      mediaDataUrls[mPath] = `data:${mime};base64,${b64}`;
    })
  );

  // 4. 逐页解析幻灯片
  const slideParts = await getOrderedSlideParts(zip);
  const slidePaths = slideParts.map((part) => part.slidePath);

  const slides: ParsedVisualSlide[] = [];

  for (let i = 0; i < slidePaths.length; i++) {
    const sPath = slidePaths[i];
    const xmlStr = await zip.file(sPath)!.async("string");
    const doc = new DOMParser().parseFromString(xmlStr, "application/xml");

    // 读取本页关系表（图片 rId 映射）
    const relsMap: Record<string, string> = {};
    const relPath = sPath.replace("ppt/slides/", "ppt/slides/_rels/") + ".rels";
    const relFile = zip.file(relPath);
    if (relFile) {
      const relXml = await relFile.async("string");
      const relDoc = new DOMParser().parseFromString(relXml, "application/xml");
      const relNodes = relDoc.getElementsByTagName("*");
      for (let r = 0; r < relNodes.length; r++) {
        if (relNodes[r].localName === "Relationship") {
          const id = relNodes[r].getAttribute("Id");
          const target = relNodes[r].getAttribute("Target");
          if (id && target) relsMap[id] = target;
        }
      }
    }

    const cSld = firstChild(doc.documentElement, "cSld");
    const bgEl = firstChild(cSld, "bg");
    const bgPr = firstChild(bgEl, "bgPr");
    const backgroundCss = parseFillCss(bgPr, themeColors) || "#FFFFFF";

    const spTree = firstChild(cSld, "spTree");
    const elements = spTree
      ? parseTreeElements(spTree, themeColors, relsMap, mediaDataUrls)
      : [];

    // 提取本页简短标题用于下方页码胶囊
    let titleHint = "";
    for (const el of elements) {
      if (el.kind === "shape" && el.textBox) {
        const txt = el.textBox.paragraphs
          .map((p) => p.runs.map((r) => r.text).join(""))
          .join(" ")
          .trim();
        if (txt.length >= 2) {
          titleHint = txt.slice(0, 14);
          break;
        }
      }
    }

    slides.push({
      index: i + 1,
      backgroundCss,
      elements,
      titleHint: titleHint || `第 ${i + 1} 页`,
    });
  }

  return { widthPt, heightPt, slides };
}

import fs from "fs/promises";
import path from "path";
import JSZip from "jszip";
import { z } from "zod";
import { ChatMessage, Project } from "@/types/project";
import { callLLMJson, LLMRuntimeConfig, resolveLLMConfig } from "@/lib/agent/llm";
import { getWorkBuddyPaths } from "./jobs";
import { findTargetPptxFileForProject } from "./pptxTargetFinder";
import { getOrderedSlideParts } from "./pptxSlideOrder";
import {
  HANDBOOK_NO_PRICE_NO_SUPPLIER_RULE,
  normalizePhotoIntentText,
  resolveSlideIndices,
  userExplicitlyRequestedHandbookPriceOrSupplier,
} from "./slideEditUtils";
import { NATURAL_COPYWRITING_RULES } from "@/lib/agent/prompts/copywriting";

const EMU_PER_IN = 914400;

interface ParsedXmlNodeEntry {
  idx: number;
  tag: "p:sp" | "p:pic" | "p:graphicFrame" | "p:cxnSp" | "p:grpSp";
  start: number;
  end: number;
  rawXml: string;
  xIn: number;
  yIn: number;
  wIn: number;
  hIn: number;
  hasCoords: boolean;
  fillHex: string;
  dash: string;
  text: string;
}

/**
 * 精确扫描 <p:spTree> 内的全部一级图形/文本/图片/表格元素（支持嵌套标签计数，绝不误切 XML！）
 */
export function parseSpTreeDirectElements(slideXml: string): {
  spTreeStart: number;
  spTreeEnd: number;
  elements: ParsedXmlNodeEntry[];
} {
  const spTreeOpenMatch = slideXml.match(/<p:spTree\b[^>]*>/);
  const spTreeCloseIdx = slideXml.lastIndexOf("</p:spTree>");
  if (!spTreeOpenMatch || spTreeOpenMatch.index === undefined || spTreeCloseIdx === -1) {
    return { spTreeStart: -1, spTreeEnd: -1, elements: [] };
  }

  const spTreeStart = spTreeOpenMatch.index + spTreeOpenMatch[0].length;
  const spTreeEnd = spTreeCloseIdx;
  const targetTags: Array<ParsedXmlNodeEntry["tag"]> = [
    "p:sp",
    "p:pic",
    "p:graphicFrame",
    "p:cxnSp",
    "p:grpSp",
  ];

  const elements: ParsedXmlNodeEntry[] = [];
  let pos = spTreeStart;
  let seq = 0;

  while (pos < spTreeEnd) {
    const nextLt = slideXml.indexOf("<", pos);
    if (nextLt === -1 || nextLt >= spTreeEnd) break;

    let matchedTag: ParsedXmlNodeEntry["tag"] | null = null;
    for (const t of targetTags) {
      if (slideXml.startsWith(`<${t}`, nextLt)) {
        const ch = slideXml[nextLt + 1 + t.length];
        if (ch === ">" || ch === " " || ch === "/" || ch === "\t" || ch === "\n" || ch === "\r") {
          matchedTag = t;
          break;
        }
      }
    }

    if (!matchedTag) {
      pos = nextLt + 1;
      continue;
    }

    // 找到与 matchedTag 配对的闭合标签（支持同标签嵌套如 p:grpSp）
    const openRe = new RegExp(`<${matchedTag}(?:\\s|>|\\/)`, "g");
    const closeStr = `</${matchedTag}>`;
    let depth = 0;
    let scan = nextLt;
    let nodeEnd = -1;

    while (scan < spTreeEnd) {
      const nextClose = slideXml.indexOf(closeStr, scan);
      openRe.lastIndex = scan;
      const nextOpen = openRe.exec(slideXml);

      if (nextOpen && (nextClose === -1 || nextOpen.index < nextClose)) {
        // 检查是否是自闭合标签 <p:sp .../>
        const gtIdx = slideXml.indexOf(">", nextOpen.index);
        if (gtIdx !== -1 && slideXml[gtIdx - 1] === "/") {
          if (depth === 0) {
            nodeEnd = gtIdx + 1;
            break;
          }
          scan = gtIdx + 1;
        } else {
          depth += 1;
          scan = (gtIdx === -1 ? nextOpen.index + matchedTag.length + 1 : gtIdx + 1);
        }
      } else if (nextClose !== -1) {
        depth -= 1;
        scan = nextClose + closeStr.length;
        if (depth <= 0) {
          nodeEnd = scan;
          break;
        }
      } else {
        break;
      }
    }

    if (nodeEnd === -1) {
      pos = nextLt + 1;
      continue;
    }

    const rawXml = slideXml.slice(nextLt, nodeEnd);
    const offMatch = rawXml.match(/<a:off\s+x="(-?\d+)"\s+y="(-?\d+)"/);
    const extMatch = rawXml.match(/<a:ext\s+cx="(\d+)"\s+cy="(\d+)"/);
    const hasCoords = Boolean(offMatch && extMatch);
    const xIn = offMatch ? Number((parseInt(offMatch[1], 10) / EMU_PER_IN).toFixed(2)) : 0;
    const yIn = offMatch ? Number((parseInt(offMatch[2], 10) / EMU_PER_IN).toFixed(2)) : 0;
    const wIn = extMatch ? Number((parseInt(extMatch[1], 10) / EMU_PER_IN).toFixed(2)) : 0;
    const hIn = extMatch ? Number((parseInt(extMatch[2], 10) / EMU_PER_IN).toFixed(2)) : 0;

    const spPrXml = rawXml.match(/<p:spPr[\s\S]*?<\/p:spPr>/)?.[0] || rawXml;
    const hasGradFill = /<a:gradFill\b/.test(spPrXml);
    const fillMatch = spPrXml.match(/<a:solidFill>\s*<a:srgbClr\s+val="([0-9A-Fa-f]{6})"/);
    const gradHexes = hasGradFill
      ? Array.from(spPrXml.matchAll(/<a:srgbClr\s+val="([0-9A-Fa-f]{6})"/g)).map((g) => g[1].toUpperCase())
      : [];
    const dashMatch = spPrXml.match(/<a:prstDash\s+val="([^"]+)"/);
    const texts = Array.from(rawXml.matchAll(/<a:t>([^<]*)<\/a:t>/g))
      .map((m) => m[1].trim())
      .filter(Boolean);

    elements.push({
      idx: seq++,
      tag: matchedTag,
      start: nextLt,
      end: nodeEnd,
      rawXml,
      xIn,
      yIn,
      wIn,
      hIn,
      hasCoords,
      fillHex: hasGradFill
        ? `GRAD(${gradHexes[0] || "MULTI"})`
        : fillMatch
        ? fillMatch[1].toUpperCase()
        : "",
      dash: dashMatch ? dashMatch[1] : "",
      text: texts.join(" ").slice(0, 140),
    });

    pos = nodeEnd;
  }

  return { spTreeStart, spTreeEnd, elements };
}

function sanitizeLayerText(text: string): string {
  return text.replace(/\s+/g, " ").replace(/"/g, "'").slice(0, 120);
}

function escapeXmlText(text: string): string {
  return text
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;");
}

/**
 * 原地修改单个形状节点内的文字（100% 保留原有字号、字体、颜色、粗细与样式！）
 */
function replaceNodeTextPreservingStyle(nodeXml: string, newText: string): string {
  const escaped = escapeXmlText(newText);
  let replacedFirst = false;
  return nodeXml.replace(/<a:t>[^<]*<\/a:t>/g, () => {
    if (!replacedFirst) {
      replacedFirst = true;
      return `<a:t>${escaped}</a:t>`;
    }
    return `<a:t></a:t>`;
  });
}

/**
 * 原地修改单个元素的坐标/尺寸/对齐方式（100% 保留所有圆角、边框、阴影、文字与字体！）
 */
function updateNodeBounds(
  nodeXml: string,
  patch: { x?: number; y?: number; w?: number; h?: number; align?: "l" | "ctr" | "r" }
): string {
  let out = nodeXml;
  if (patch.x !== undefined || patch.y !== undefined) {
    out = out.replace(/<a:off\s+x="(-?\d+)"\s+y="(-?\d+)"/, (_, oldX: string, oldY: string) => {
      const nx = patch.x !== undefined ? Math.round(patch.x * EMU_PER_IN) : parseInt(oldX, 10);
      const ny = patch.y !== undefined ? Math.round(patch.y * EMU_PER_IN) : parseInt(oldY, 10);
      return `<a:off x="${nx}" y="${ny}"`;
    });
  }
  if (patch.w !== undefined || patch.h !== undefined) {
    out = out.replace(/<a:ext\s+cx="(\d+)"\s+cy="(\d+)"/, (_, oldW: string, oldH: string) => {
      const nw = patch.w !== undefined ? Math.max(12700, Math.round(patch.w * EMU_PER_IN)) : parseInt(oldW, 10);
      const nh = patch.h !== undefined ? Math.max(12700, Math.round(patch.h * EMU_PER_IN)) : parseInt(oldH, 10);
      return `<a:ext cx="${nw}" cy="${nh}"`;
    });
  }
  if (patch.align) {
    out = out.replace(/(<a:pPr\b[^>]*?)\balgn="[^"]*"/g, `$1algn="${patch.align}"`);
    out = out.replace(/<a:pPr(?![^>]*\balgn=)([^>]*?)(\/?)>/g, `<a:pPr algn="${patch.align}"$1$2>`);
    out = out.replace(/<a:p>(?!\s*<a:pPr\b)/g, `<a:p><a:pPr algn="${patch.align}"/>`);
  }
  return out;
}

function assignNewShapeId(nodeXml: string, id: number): string {
  return nodeXml.replace(/(<p:cNvPr\b[^>]*\bid=")\d+(")/, `$1${id}$2`);
}

function countTextOccurrences(xml: string, text: string): number {
  if (!text) return 0;
  const escaped = escapeXmlText(text);
  return (xml.match(new RegExp(escaped.replace(/[.*+?^${}()|[\]\\]/g, "\\$&"), "g")) || []).length;
}

function extractRequestedAdditionTerm(instruction: string): string {
  const m = instruction.match(/(?:再加|新增|添加|加上|增加|补充|补一个|加)(?:一(?:个|项|条|句)?|个|项|条|句)?[“"']?\s*([\u4e00-\u9fa5A-Za-z0-9]{1,12})[”"']?/);
  const raw = m?.[1] || "";
  // 无引号输入“手机勾选项/手机标签”时，后缀是元素类型而不是物品名称，必须剥离；
  // 否则会把“手机勾选项”当成标签文字写进 PPT。
  const stripped = raw.replace(/(勾选框|勾选项|选项|标签|按钮|文本框|文本|文字|模块)$/,"");
  return stripped || raw;
}

const NumericSchema = z.coerce.number();

const GradientStopSchema = z.object({
  posPct: NumericSchema.min(0).max(100),
  hex: z.string(),
  alphaPct: NumericSchema.min(0).max(100),
});

const GradientSpecSchema = z.object({
  direction: z.enum(["top_to_bottom", "bottom_to_top", "left_to_right", "right_to_left"]),
  stops: z.array(GradientStopSchema).min(2).max(6),
});

const TextUpdateSchema = z.object({
  idx: NumericSchema.int().min(0),
  newText: z.string(),
});

const MoveResizeSchema = z.object({
  idx: NumericSchema.int().min(0),
  x: NumericSchema.optional(),
  y: NumericSchema.optional(),
  w: NumericSchema.optional(),
  h: NumericSchema.optional(),
  align: z.enum(["l", "ctr", "r"]).optional(),
});

const FillUpdateSchema = z.object({
  idx: NumericSchema.int().min(0),
  solidHex: z.string().optional(),
  solidAlphaPct: NumericSchema.min(0).max(100).optional(),
  gradient: GradientSpecSchema.optional(),
  removeBorder: z.boolean().optional(),
});

const GradientRectSchema = z.object({
  x: NumericSchema,
  y: NumericSchema,
  w: NumericSchema,
  h: NumericSchema,
  direction: z.enum(["top_to_bottom", "bottom_to_top", "left_to_right", "right_to_left"]),
  stops: z.array(GradientStopSchema).min(2).max(6),
  insertAfterIdx: NumericSchema.int().min(0).optional(),
});

const DuplicateElementSchema = z.object({
  sourceIdx: NumericSchema.int().min(0),
  x: NumericSchema,
  y: NumericSchema,
  w: NumericSchema.optional(),
  h: NumericSchema.optional(),
  newText: z.string().optional(),
  insertAfterIdx: NumericSchema.int().min(0).optional(),
});

const PrimitiveElementSchema = z.object({
  kind: z.enum(["text", "rect", "checkbox"]),
  x: NumericSchema,
  y: NumericSchema,
  w: NumericSchema,
  h: NumericSchema,
  text: z.string().optional(),
  fontSizePt: NumericSchema.optional(),
  colorHex: z.string().optional(),
  bold: z.boolean().optional(),
  align: z.enum(["l", "ctr", "r"]).optional(),
  fillHex: z.string().optional(),
  borderHex: z.string().optional(),
  borderWidthPt: NumericSchema.optional(),
  insertAfterIdx: NumericSchema.int().min(0).optional(),
});

function sanitizeSurgicalPatchInput(value: unknown): unknown {
  if (!value || typeof value !== "object" || Array.isArray(value)) return value;
  const obj = { ...(value as Record<string, unknown>) };

  const keepCompleteObjects = (raw: unknown, requiredKeys: string[]) => {
    if (!Array.isArray(raw)) return raw;
    return raw.filter((item) => {
      if (!item || typeof item !== "object" || Array.isArray(item)) return false;
      return requiredKeys.every((key) => key in (item as Record<string, unknown>));
    });
  };

  if (Array.isArray(obj.deleteIndices)) {
    obj.deleteIndices = obj.deleteIndices.filter(
      (item) => item !== null && item !== undefined && Number.isFinite(Number(item))
    );
  }
  obj.updateTexts = keepCompleteObjects(obj.updateTexts, ["idx", "newText"]);
  obj.moveResize = keepCompleteObjects(obj.moveResize, ["idx"]);
  obj.updateFills = keepCompleteObjects(obj.updateFills, ["idx"]);
  obj.addGradientRects = keepCompleteObjects(obj.addGradientRects, ["x", "y", "w", "h", "direction", "stops"]);
  obj.duplicateElements = keepCompleteObjects(obj.duplicateElements, ["sourceIdx", "x", "y"]);
  obj.addPrimitiveElements = keepCompleteObjects(obj.addPrimitiveElements, ["kind", "x", "y", "w", "h"]);
  return obj;
}

const SurgicalPatchSchema = z.object({
  changeSummary: z.string(),
  deleteIndices: z.array(NumericSchema.int().min(0)).optional(),
  updateTexts: z.array(TextUpdateSchema).optional(),
  moveResize: z.array(MoveResizeSchema).optional(),
  updateFills: z.array(FillUpdateSchema).optional(),
  addGradientRects: z.array(GradientRectSchema).optional(),
  duplicateElements: z.array(DuplicateElementSchema).optional(),
  addPrimitiveElements: z.array(PrimitiveElementSchema).optional(),
  shiftBand: z
    .object({
      minY: NumericSchema,
      maxY: NumericSchema,
      deltaY: NumericSchema,
    })
    .nullable()
    .optional(),
});

function cleanHex6(raw: string | undefined, fallback = "F8F5F0"): string {
  const c = (raw || "").replace(/^#/, "").trim().toUpperCase();
  return /^[0-9A-F]{6}$/.test(c) ? c : fallback;
}

function directionToOoxmlAng(dir: "top_to_bottom" | "bottom_to_top" | "left_to_right" | "right_to_left"): number {
  switch (dir) {
    case "left_to_right":
      return 0;
    case "top_to_bottom":
      return 5400000;
    case "right_to_left":
      return 10800000;
    case "bottom_to_top":
      return 16200000;
  }
}

function buildOoxmlGradFillXml(spec: z.infer<typeof GradientSpecSchema>): string {
  const ang = directionToOoxmlAng(spec.direction);
  const sortedStops = [...spec.stops].sort((a, b) => a.posPct - b.posPct);
  const gsXml = sortedStops
    .map((s) => {
      const pos = Math.max(0, Math.min(100000, Math.round(s.posPct * 1000)));
      const alpha = Math.max(0, Math.min(100000, Math.round(s.alphaPct * 1000)));
      const hex = cleanHex6(s.hex, "F8F5F0");
      return `<a:gs pos="${pos}"><a:srgbClr val="${hex}"><a:alpha val="${alpha}"/></a:srgbClr></a:gs>`;
    })
    .join("");
  return `<a:gradFill rotWithShape="1"><a:gsLst>${gsXml}</a:gsLst><a:lin ang="${ang}" scaled="1"/></a:gradFill>`;
}

function buildBorderlessGradientRectNode(params: {
  id: number;
  x: number;
  y: number;
  w: number;
  h: number;
  direction: "top_to_bottom" | "bottom_to_top" | "left_to_right" | "right_to_left";
  stops: Array<{ posPct: number; hex: string; alphaPct: number }>;
}): string {
  const xEmu = Math.round(params.x * EMU_PER_IN);
  const yEmu = Math.round(params.y * EMU_PER_IN);
  const wEmu = Math.max(12700, Math.round(params.w * EMU_PER_IN));
  const hEmu = Math.max(12700, Math.round(params.h * EMU_PER_IN));
  const gradXml = buildOoxmlGradFillXml({ direction: params.direction, stops: params.stops });
  return `<p:sp><p:nvSpPr><p:cNvPr id="${params.id}" name="GradientOverlay_${params.id}"/><p:cNvSpPr/><p:nvPr/></p:nvSpPr><p:spPr><a:xfrm><a:off x="${xEmu}" y="${yEmu}"/><a:ext cx="${wEmu}" cy="${hEmu}"/></a:xfrm><a:prstGeom prst="rect"><a:avLst/></a:prstGeom>${gradXml}<a:ln><a:noFill/></a:ln></p:spPr></p:sp>`;
}

function buildPrimitiveElementNode(params: {
  id: number;
  kind: "text" | "rect" | "checkbox";
  x: number;
  y: number;
  w: number;
  h: number;
  text?: string;
  fontSizePt?: number;
  colorHex?: string;
  bold?: boolean;
  align?: "l" | "ctr" | "r";
  fillHex?: string;
  borderHex?: string;
  borderWidthPt?: number;
}): string {
  const xEmu = Math.round(params.x * EMU_PER_IN);
  const yEmu = Math.round(params.y * EMU_PER_IN);
  const wEmu = Math.max(12700, Math.round(params.w * EMU_PER_IN));
  const hEmu = Math.max(12700, Math.round(params.h * EMU_PER_IN));

  let fillXml = "<a:noFill/>";
  if (params.kind === "checkbox") {
    fillXml = `<a:solidFill><a:srgbClr val="${cleanHex6(params.fillHex, "FFFFFF")}"/></a:solidFill>`;
  } else if (params.kind === "rect" && params.fillHex) {
    fillXml = `<a:solidFill><a:srgbClr val="${cleanHex6(params.fillHex, "F8F5F0")}"/></a:solidFill>`;
  }

  let lineXml = "<a:ln><a:noFill/></a:ln>";
  if (params.kind === "checkbox" || params.borderHex) {
    const borderHex = cleanHex6(params.borderHex, params.kind === "checkbox" ? "1F2937" : "CBD5E1");
    const widthEmu = Math.max(6350, Math.round((params.borderWidthPt || (params.kind === "checkbox" ? 1 : 0.75)) * 12700));
    lineXml = `<a:ln w="${widthEmu}"><a:solidFill><a:srgbClr val="${borderHex}"/></a:solidFill></a:ln>`;
  }

  const fontSize = Math.max(5, Math.min(72, params.fontSizePt || 10));
  const colorHex = cleanHex6(params.colorHex, "1F2937");
  const align = params.align || "l";
  const text = params.text || "";
  const txBody = text
    ? `<p:txBody><a:bodyPr wrap="square" lIns="0" tIns="0" rIns="0" bIns="0" anchor="ctr"/><a:lstStyle/><a:p><a:pPr algn="${align}"/><a:r><a:rPr lang="zh-CN" sz="${Math.round(fontSize * 100)}"${params.bold ? ' b="1"' : ""}><a:solidFill><a:srgbClr val="${colorHex}"/></a:solidFill><a:latin typeface="PingFang SC"/><a:ea typeface="PingFang SC"/></a:rPr><a:t>${escapeXmlText(text)}</a:t></a:r><a:endParaRPr lang="zh-CN" sz="${Math.round(fontSize * 100)}"/></a:p></p:txBody>`
    : "";

  const nameKind = params.kind === "checkbox" ? "Checkbox" : params.kind === "text" ? "TextBox" : "Rect";
  return `<p:sp><p:nvSpPr><p:cNvPr id="${params.id}" name="${nameKind}_${params.id}"/><p:cNvSpPr${params.kind === "text" ? ' txBox="1"' : ""}/><p:nvPr/></p:nvSpPr><p:spPr><a:xfrm><a:off x="${xEmu}" y="${yEmu}"/><a:ext cx="${wEmu}" cy="${hEmu}"/></a:xfrm><a:prstGeom prst="rect"><a:avLst/></a:prstGeom>${fillXml}${lineXml}</p:spPr>${txBody}</p:sp>`;
}

function applyFillPatchToNode(
  nodeXml: string,
  patch: {
    solidHex?: string;
    solidAlphaPct?: number;
    gradient?: z.infer<typeof GradientSpecSchema>;
    removeBorder?: boolean;
  }
): string {
  let out = nodeXml;
  let newFillXml = "";
  if (patch.gradient) {
    newFillXml = buildOoxmlGradFillXml(patch.gradient);
  } else if (patch.solidHex) {
    const hex = cleanHex6(patch.solidHex, "F8F5F0");
    if (patch.solidAlphaPct !== undefined && patch.solidAlphaPct < 100) {
      const a = Math.max(0, Math.min(100000, Math.round(patch.solidAlphaPct * 1000)));
      newFillXml = `<a:solidFill><a:srgbClr val="${hex}"><a:alpha val="${a}"/></a:srgbClr></a:solidFill>`;
    } else {
      newFillXml = `<a:solidFill><a:srgbClr val="${hex}"/></a:solidFill>`;
    }
  }

  if (newFillXml) {
    out = out.replace(/<p:spPr[\s\S]*?<\/p:spPr>/, (spPr) => {
      if (/<a:gradFill[\s\S]*?<\/a:gradFill>/.test(spPr)) {
        return spPr.replace(/<a:gradFill[\s\S]*?<\/a:gradFill>/, newFillXml);
      }
      if (/<a:solidFill[\s\S]*?<\/a:solidFill>/.test(spPr)) {
        return spPr.replace(/<a:solidFill[\s\S]*?<\/a:solidFill>/, newFillXml);
      }
      if (/<a:noFill\s*\/>/.test(spPr)) {
        return spPr.replace(/<a:noFill\s*\/>/, newFillXml);
      }
      return spPr.replace("</p:spPr>", `${newFillXml}</p:spPr>`);
    });
  }

  if (patch.removeBorder || patch.gradient) {
    out = out.replace(/<a:ln\b[^>]*>[\s\S]*?<\/a:ln>/, "<a:ln><a:noFill/></a:ln>");
  }
  return out;
}

/**
 * 写入任何修改前，自动备份原幻灯片 XML 与 rels，支持随时撤销还原！
 */
export async function backupSlideSnapshot(params: {
  fileName: string;
  slideIndex: number;
  slideXml: string;
  relsXml: string;
}): Promise<void> {
  try {
    const { syncDir } = getWorkBuddyPaths();
    const safeDir = params.fileName.replace(/[^a-zA-Z0-9\u4e00-\u9fa5._-]/g, "_");
    const backupDir = path.join(syncDir, "backups", safeDir);
    await fs.mkdir(backupDir, { recursive: true });
    const snapPath = path.join(backupDir, `slide${params.slideIndex}_${Date.now()}.json`);
    await fs.writeFile(
      snapPath,
      JSON.stringify({
        fileName: params.fileName,
        slideIndex: params.slideIndex,
        savedAt: new Date().toISOString(),
        slideXml: params.slideXml,
        relsXml: params.relsXml,
      }),
      "utf-8"
    );
    // 每页仅保留最近 5 份快照
    const files = (await fs.readdir(backupDir))
      .filter((f) => f.startsWith(`slide${params.slideIndex}_`) && f.endsWith(".json"))
      .sort()
      .reverse();
    for (const stale of files.slice(5)) {
      await fs.unlink(path.join(backupDir, stale)).catch(() => {});
    }
  } catch {
    // non-fatal
  }
}

/**
 * 撤销恢复某页幻灯片到最近一次修改前的原版 XML 快照！
 */
export async function restoreSlideFromBackup(params: {
  project: Project;
  slideNumber: number;
  hintText?: string;
}): Promise<{ fileName: string; slideIndex: number; totalSlides: number; restoredFrom: string }> {
  const targetFile = await findTargetPptxFileForProject(params.project, params.hintText || "");
  if (!targetFile) {
    throw new Error("收件箱中未找到对应的 .pptx 文件。");
  }

  const rawBuf = await fs.readFile(targetFile.fullPath);
  const zip = await JSZip.loadAsync(rawBuf);
  const orderedRestoreParts = await getOrderedSlideParts(zip);
  const totalSlides = orderedRestoreParts.length;
  const resolvedIdx =
    params.slideNumber === -1 ? totalSlides : Math.max(1, Math.min(totalSlides, params.slideNumber));

  const { syncDir } = getWorkBuddyPaths();
  const safeDir = targetFile.fileName.replace(/[^a-zA-Z0-9\u4e00-\u9fa5._-]/g, "_");
  const backupDir = path.join(syncDir, "backups", safeDir);

  let snaps: string[] = [];
  try {
    snaps = (await fs.readdir(backupDir))
      .filter((f) => f.startsWith(`slide${resolvedIdx}_`) && f.endsWith(".json"))
      .sort()
      .reverse();
  } catch {
    snaps = [];
  }

  if (snaps.length === 0) {
    throw new Error(`第 ${resolvedIdx} 页暂无可撤销的历史快照。`);
  }

  const latestSnapPath = path.join(backupDir, snaps[0]);
  const snap = JSON.parse(await fs.readFile(latestSnapPath, "utf-8")) as {
    slideXml: string;
    relsXml: string;
    savedAt: string;
  };

  const restorePart = orderedRestoreParts[resolvedIdx - 1];
  if (!restorePart) {
    throw new Error(`第 ${resolvedIdx} 页在当前放映序列中不存在，无法恢复快照。`);
  }
  zip.file(restorePart.slidePath, snap.slideXml);
  if (snap.relsXml) {
    zip.file(restorePart.relsPath, snap.relsXml);
  }

  const outBuf = await zip.generateAsync({
    type: "nodebuffer",
    compression: "DEFLATE",
    compressionOptions: { level: 6 },
  });
  const tmpPath = `${targetFile.fullPath}.tmp-${Date.now()}`;
  await fs.writeFile(tmpPath, outBuf);
  await fs.rename(tmpPath, targetFile.fullPath);

  return {
    fileName: targetFile.fileName,
    slideIndex: resolvedIdx,
    totalSlides,
    restoredFrom: snap.savedAt,
  };
}



type SurgicalPatchValue = z.infer<typeof SurgicalPatchSchema>;

function isCheckboxLike(el: ParsedXmlNodeEntry): boolean {
  if (!el.hasCoords || el.text.trim()) return false;
  if (el.wIn < 0.08 || el.wIn > 0.36 || el.hIn < 0.08 || el.hIn > 0.36) return false;
  const ratio = el.wIn / Math.max(0.001, el.hIn);
  return ratio >= 0.72 && ratio <= 1.38;
}

function plannedAdditionAlreadyCoversTerm(
  patch: SurgicalPatchValue,
  elements: ParsedXmlNodeEntry[],
  term: string
): boolean {
  if ((patch.duplicateElements || []).some((d) => (d.newText || "").includes(term))) return true;
  if ((patch.addPrimitiveElements || []).some((p) => (p.text || "").includes(term))) return true;
  return (patch.updateTexts || []).some((u) => {
    if (!u.newText.includes(term)) return false;
    const source = elements.find((el) => el.idx === u.idx);
    const before = (source?.text || "").trim();
    // 覆盖原有“手册/作品”等非空标签并不是新增，只能算改名；
    // 且目标节点必须真实存在 <a:t> 文本节点，否则 updateTexts 在 XML 层面根本写不进去。
    const hasWritableTextRun = /<a:t[\s>]/.test(source?.rawXml || "");
    return hasWritableTextRun && (!before || /^(待补充|占位|空白|placeholder)$/i.test(before));
  });
}

/**
 * 大模型漏输出新增指令时的确定性执行补全器。
 * 原则：不是失败道歉，而是根据当前页真实图层自动补齐可执行新增计划。
 * 对“清单/勾选项”会识别小方框+标签行，复制原有样式并均匀重排；无清单模板时退化为原生勾选框/文本框。
 */
export function autoCompleteMissingAdditionPatch(params: {
  patch: SurgicalPatchValue;
  elements: ParsedXmlNodeEntry[];
  normalizedInstruction: string;
  slideWidthIn: number;
  slideHeightIn: number;
}): { autoCompleted: boolean; strategy: "existing_duplicate_retrofit" | "existing_checkbox_completion" | "checklist_row_clone" | "primitive_fallback" | null } {
  const { patch, elements, normalizedInstruction, slideWidthIn, slideHeightIn } = params;
  const asksToAdd = /(再加|新增|添加|加上|加一个|加一项|补充|补一个|增加)/.test(normalizedInstruction);
  if (!asksToAdd) return { autoCompleted: false, strategy: null };
  const term = extractRequestedAdditionTerm(normalizedInstruction);
  if (!term || !/[\u4e00-\u9fa5A-Za-z0-9]/.test(term)) return { autoCompleted: false, strategy: null };
  const deleteSet = new Set(patch.deleteIndices || []);
  const availableElements = elements.filter((el) => !deleteSet.has(el.idx));
  if (plannedAdditionAlreadyCoversTerm(patch, availableElements, term)) return { autoCompleted: false, strategy: null };

  patch.duplicateElements = patch.duplicateElements || [];
  patch.addPrimitiveElements = patch.addPrimitiveElements || [];
  patch.moveResize = patch.moveResize || [];

  // 1) 模型已经复制了一个文本元素但忘了写入目标文字：直接 retrofit，避免重复添加一组框。
  const retroTextDup = patch.duplicateElements.find((d) => {
    const source = availableElements.find((el) => el.idx === d.sourceIdx);
    return Boolean(source?.text.trim()) && !(d.newText || "").includes(term);
  });
  if (retroTextDup) {
    retroTextDup.newText = term;
    // 只复制文字并不等于完整新增勾选项；若模型没有同时复制小方框，系统自动补一个原生勾选框。
    const hasCheckboxDup = patch.duplicateElements.some((d) => {
      const source = availableElements.find((el) => el.idx === d.sourceIdx);
      return Boolean(source && isCheckboxLike(source));
    });
    if (!hasCheckboxDup && /(勾选|清单|检查|离场|物品|携带)/.test(normalizedInstruction)) {
      patch.addPrimitiveElements.push({
        kind: "checkbox",
        x: Math.max(0.2, retroTextDup.x - 0.24),
        y: retroTextDup.y + 0.02,
        w: 0.16,
        h: 0.16,
      });
    }
    patch.changeSummary = `${patch.changeSummary}（系统已自动补全新增文字「${term}」）`;
    return { autoCompleted: true, strategy: "existing_duplicate_retrofit" };
  }

  // 2) 模型只复制了小方框但没配文字：保留这个框，直接补齐真实文字标签，避免再多复制一组造成孤儿框。
  const checkboxDup = patch.duplicateElements.find((d) => {
    const source = availableElements.find((el) => el.idx === d.sourceIdx);
    return Boolean(source && isCheckboxLike(source));
  });
  if (checkboxDup) {
    patch.addPrimitiveElements.push({
      kind: "text",
      x: checkboxDup.x + (checkboxDup.w || 0.16) + 0.08,
      y: checkboxDup.y - 0.02,
      w: 0.9,
      h: 0.2,
      text: term,
      fontSizePt: 10,
      colorHex: "1F2937",
    });
    patch.changeSummary = `${patch.changeSummary}（系统已为新增勾选框补齐「${term}」文字）`;
    return { autoCompleted: true, strategy: "existing_checkbox_completion" };
  }

  // 3) 识别“同一行多个小方框 + 右侧文字标签”的清单结构，复制样式并重排。
  const boxCandidates = availableElements.filter(isCheckboxLike).sort((a, b) => a.yIn - b.yIn || a.xIn - b.xIn);
  const rows: Array<{ y: number; boxes: ParsedXmlNodeEntry[]; labels: ParsedXmlNodeEntry[] }> = [];
  for (const box of boxCandidates) {
    let row = rows.find((r) => Math.abs(r.y - box.yIn) <= 0.07);
    if (!row) {
      row = { y: box.yIn, boxes: [], labels: [] };
      rows.push(row);
    }
    row.boxes.push(box);
  }

  const scoredRows = rows
    .map((row) => {
      const boxes = [...row.boxes].sort((a, b) => a.xIn - b.xIn);
      const labels: ParsedXmlNodeEntry[] = [];
      for (let i = 0; i < boxes.length; i++) {
        const box = boxes[i];
        const nextBoxX = boxes[i + 1]?.xIn ?? Number.POSITIVE_INFINITY;
        const boxCenterY = box.yIn + box.hIn / 2;
        const label = availableElements
          .filter((el) => {
            if (!el.hasCoords || !el.text.trim()) return false;
            const centerY = el.yIn + el.hIn / 2;
            return (
              Math.abs(centerY - boxCenterY) <= 0.16 &&
              el.xIn >= box.xIn + box.wIn - 0.03 &&
              el.xIn < nextBoxX + 0.18
            );
          })
          .sort((a, b) => a.xIn - b.xIn)[0];
        if (label) labels.push(label);
      }
      return { y: row.y, boxes, labels };
    })
    .filter((row) => row.boxes.length >= 2 && row.labels.length >= 2)
    .sort((a, b) => b.boxes.length - a.boxes.length || b.y - a.y);

  const checklistIntent = /(勾选|清单|检查|离场|物品|携带)/.test(normalizedInstruction);
  const row = scoredRows[0];
  if (checklistIntent && row) {
    const boxes = row.boxes;
    const firstBox = boxes[0];
    const lastBox = boxes[boxes.length - 1];
    const associated = boxes.map((box, i) => {
      const nextBoxX = boxes[i + 1]?.xIn ?? Number.POSITIVE_INFINITY;
      const centerY = box.yIn + box.hIn / 2;
      const label = row.labels
        .filter((el) => {
          const cy = el.yIn + el.hIn / 2;
          return Math.abs(cy - centerY) <= 0.16 && el.xIn >= box.xIn + box.wIn - 0.03 && el.xIn < nextBoxX + 0.18;
        })
        .sort((a, b) => a.xIn - b.xIn)[0];
      return { box, label };
    }).filter((pair): pair is { box: ParsedXmlNodeEntry; label: ParsedXmlNodeEntry } => Boolean(pair.label));

    if (associated.length >= 2) {
      const countAfter = associated.length + 1;
      const startX = firstBox.xIn;
      const contentRight = Math.max(
        ...associated.map((pair) => pair.label.xIn + pair.label.wIn),
        ...boxes.map((b) => b.xIn + b.wIn)
      );
      const rightLimit = Math.min(slideWidthIn - 0.5, Math.max(contentRight, slideWidthIn - 0.72));
      const slot = Math.max(0.72, (rightLimit - startX) / countAfter);
      const labelOffset = associated.reduce((acc, pair) => acc + (pair.label.xIn - pair.box.xIn), 0) / associated.length;
      const naturalLabelW = associated.reduce((acc, pair) => acc + pair.label.wIn, 0) / associated.length;
      const labelW = Math.max(0.45, Math.min(naturalLabelW, slot - labelOffset - 0.04));
      const lastPair = associated[associated.length - 1];

      associated.forEach((pair, i) => {
        const nx = startX + i * slot;
        patch.moveResize!.push({ idx: pair.box.idx, x: nx });
        patch.moveResize!.push({ idx: pair.label.idx, x: nx + labelOffset, w: labelW });
      });

      const newX = startX + (countAfter - 1) * slot;
      patch.duplicateElements.push({
        sourceIdx: lastPair.box.idx,
        x: newX,
        y: lastPair.box.yIn,
        w: lastPair.box.wIn,
        h: lastPair.box.hIn,
        insertAfterIdx: lastPair.box.idx,
      });
      patch.duplicateElements.push({
        sourceIdx: lastPair.label.idx,
        x: newX + labelOffset,
        y: lastPair.label.yIn,
        w: labelW,
        h: lastPair.label.hIn,
        newText: term,
        insertAfterIdx: lastPair.label.idx,
      });
      patch.changeSummary = `${patch.changeSummary}（系统已识别清单结构并自动补齐「${term}」勾选项）`;
      return { autoCompleted: true, strategy: "checklist_row_clone" };
    }
  }

  // 3) 通用兜底：没有可复制模板时，也创建真实原生元素，而不是让模型用 summary 伪装成功。
  const x = 0.55;
  const y = Math.max(0.65, slideHeightIn - 1.55);
  if (checklistIntent) {
    patch.addPrimitiveElements.push({ kind: "checkbox", x, y: y + 0.02, w: 0.16, h: 0.16 });
    patch.addPrimitiveElements.push({
      kind: "text",
      x: x + 0.24,
      y,
      w: Math.min(1.4, slideWidthIn - x - 0.8),
      h: 0.22,
      text: term,
      fontSizePt: 10,
      colorHex: "1F2937",
    });
  } else {
    patch.addPrimitiveElements.push({
      kind: "text",
      x,
      y,
      w: Math.min(3.2, slideWidthIn - 1.1),
      h: 0.28,
      text: term,
      fontSizePt: 11,
      colorHex: "1F2937",
    });
  }
  patch.changeSummary = `${patch.changeSummary}（系统已自动创建原生新增元素「${term}」）`;
  return { autoCompleted: true, strategy: "primitive_fallback" };
}

export interface SurgicalPatchApplicationResult {
  updatedXml: string;
  deletedCount: number;
  movedCount: number;
  textUpdatedCount: number;
  fillUpdatedCount: number;
  gradientAddedCount: number;
  duplicatedCount: number;
  primitiveAddedCount: number;
}

/**
 * 真实执行一份结构化 OOXML 手术清单。该函数被生产编辑链路与批量回归测试共用，
 * 确保测试覆盖的不是模拟逻辑，而是会真正写入 PPTX 的同一段代码。
 */
export function applySurgicalPatchToSlideXml(params: {
  origSlideXml: string;
  patch: z.infer<typeof SurgicalPatchSchema>;
  normalizedInstruction: string;
  elements?: ParsedXmlNodeEntry[];
}): SurgicalPatchApplicationResult {
  const { origSlideXml, patch, normalizedInstruction } = params;
  const elements = params.elements || parseSpTreeDirectElements(origSlideXml).elements;

const deleteSet = new Set(patch.deleteIndices || []);
const textMap = new Map<number, string>();
for (const item of patch.updateTexts || []) {
  if (!deleteSet.has(item.idx)) textMap.set(item.idx, item.newText);
}
const moveMap = new Map<
  number,
  { x?: number; y?: number; w?: number; h?: number; align?: "l" | "ctr" | "r" }
>();
for (const item of patch.moveResize || []) {
  if (!deleteSet.has(item.idx)) moveMap.set(item.idx, item);
}
const fillMap = new Map<
  number,
  {
    solidHex?: string;
    solidAlphaPct?: number;
    gradient?: z.infer<typeof GradientSpecSchema>;
    removeBorder?: boolean;
  }
>();
for (const item of patch.updateFills || []) {
  if (!deleteSet.has(item.idx)) fillMap.set(item.idx, item);
}

// 计算现有最大 cNvPr id，供新增渐变层分配唯一无冲突 ID
let maxShapeId = 100;
for (const idMatch of Array.from(origSlideXml.matchAll(/<p:cNvPr\b[^>]*\bid="(\d+)"/g))) {
  const idVal = parseInt(idMatch[1], 10);
  if (idVal > maxShapeId) maxShapeId = idVal;
}

// 组织要在指定元素之后插入的新增渐变矩形（保留精确 z-index！）
const insertAfterMap = new Map<number, string[]>();
const appendAtEndXmls: string[] = [];
let gradientAddedCount = 0;

for (const gRect of patch.addGradientRects || []) {
  maxShapeId += 1;
  const gNodeXml = buildBorderlessGradientRectNode({
    id: maxShapeId,
    x: gRect.x,
    y: gRect.y,
    w: gRect.w,
    h: gRect.h,
    direction: gRect.direction,
    stops: gRect.stops,
  });
  gradientAddedCount += 1;
  if (
    gRect.insertAfterIdx !== undefined &&
    gRect.insertAfterIdx >= 0 &&
    gRect.insertAfterIdx < elements.length
  ) {
    const list = insertAfterMap.get(gRect.insertAfterIdx) || [];
    list.push(gNodeXml);
    insertAfterMap.set(gRect.insertAfterIdx, list);
  } else {
    appendAtEndXmls.push(gNodeXml);
  }
}

// 复制现有元素以真实新增同类控件/标签（例如复选框 + 文案），100% 继承源元素样式。
let duplicatedCount = 0;
for (const dup of patch.duplicateElements || []) {
  const source = elements.find((el) => el.idx === dup.sourceIdx);
  if (!source || deleteSet.has(dup.sourceIdx) || !source.hasCoords) continue;
  maxShapeId += 1;
  let dupXml = assignNewShapeId(source.rawXml, maxShapeId);
  if (dup.newText !== undefined) {
    dupXml = replaceNodeTextPreservingStyle(dupXml, dup.newText);
  }
  dupXml = updateNodeBounds(dupXml, { x: dup.x, y: dup.y, w: dup.w, h: dup.h });
  const insertAfter = dup.insertAfterIdx !== undefined ? dup.insertAfterIdx : dup.sourceIdx;
  if (insertAfter >= 0 && insertAfter < elements.length) {
    const list = insertAfterMap.get(insertAfter) || [];
    list.push(dupXml);
    insertAfterMap.set(insertAfter, list);
  } else {
    appendAtEndXmls.push(dupXml);
  }
  duplicatedCount += 1;
}

// 无任何可复制模板时，也允许真实创建原生文本框/矩形/勾选框，从能力上杜绝“理解新增却无法落地”。
let primitiveAddedCount = 0;
for (const prim of patch.addPrimitiveElements || []) {
  maxShapeId += 1;
  const primXml = buildPrimitiveElementNode({ id: maxShapeId, ...prim });
  if (
    prim.insertAfterIdx !== undefined &&
    prim.insertAfterIdx >= 0 &&
    prim.insertAfterIdx < elements.length
  ) {
    const list = insertAfterMap.get(prim.insertAfterIdx) || [];
    list.push(primXml);
    insertAfterMap.set(prim.insertAfterIdx, list);
  } else {
    appendAtEndXmls.push(primXml);
  }
  primitiveAddedCount += 1;
}

// 从后向前按字符偏移精确拼接新 XML，确保未修改节点字节级 100% 原封不动！
let updatedXml = origSlideXml;
let deletedCount = 0;
let movedCount = 0;
let textUpdatedCount = 0;
let fillUpdatedCount = 0;

if (appendAtEndXmls.length > 0) {
  const closeIdx = updatedXml.lastIndexOf("</p:spTree>");
  if (closeIdx !== -1) {
    updatedXml =
      updatedXml.slice(0, closeIdx) + appendAtEndXmls.join("") + updatedXml.slice(closeIdx);
  }
}

for (let i = elements.length - 1; i >= 0; i--) {
  const el = elements[i];
  const trailingInserts = (insertAfterMap.get(el.idx) || []).join("");

  if (deleteSet.has(el.idx)) {
    updatedXml = updatedXml.slice(0, el.start) + trailingInserts + updatedXml.slice(el.end);
    deletedCount += 1;
    continue;
  }

  let nodeXml = el.rawXml;
  let changed = false;

  if (textMap.has(el.idx)) {
    nodeXml = replaceNodeTextPreservingStyle(nodeXml, textMap.get(el.idx)!);
    textUpdatedCount += 1;
    changed = true;
  }

  const fp = fillMap.get(el.idx);
  if (fp) {
    nodeXml = applyFillPatchToNode(nodeXml, fp);
    fillUpdatedCount += 1;
    changed = true;
  }

  const mv = moveMap.get(el.idx);
  if (mv) {
    nodeXml = updateNodeBounds(nodeXml, mv);
    movedCount += 1;
    changed = true;
  } else if (
    patch.shiftBand &&
    el.hasCoords &&
    el.yIn >= patch.shiftBand.minY &&
    el.yIn <= patch.shiftBand.maxY
  ) {
    nodeXml = updateNodeBounds(nodeXml, { y: Math.max(0.1, el.yIn + patch.shiftBand.deltaY) });
    movedCount += 1;
    changed = true;
  }

  if (changed || trailingInserts) {
    updatedXml = updatedXml.slice(0, el.start) + nodeXml + trailingInserts + updatedXml.slice(el.end);
  }
}

const asksToAddElement = /(再加|新增|添加|加上|加一个|加一项|补充|补一个|增加)/.test(normalizedInstruction);
if (
  asksToAddElement &&
  duplicatedCount === 0 &&
  primitiveAddedCount === 0 &&
  gradientAddedCount === 0 &&
  textUpdatedCount === 0
) {
  throw new Error("大模型只汇报要新增元素，但没有输出可执行的新增元素指令，已中止写入以避免虚假成功。请重试或把要新增的内容说得更具体。");
}

const additionTerm = asksToAddElement ? extractRequestedAdditionTerm(normalizedInstruction) : "";
if (additionTerm.length >= 1 && /[\u4e00-\u9fa5A-Za-z0-9]/.test(additionTerm)) {
  const beforeCount = countTextOccurrences(origSlideXml, additionTerm);
  const afterCount = countTextOccurrences(updatedXml, additionTerm);
  if (afterCount <= beforeCount) {
    throw new Error(`新增内容「${additionTerm}」未真实写入页面 XML，已中止汇报成功以保护原文件。请重试。`);
  }
}

  return {
    updatedXml,
    deletedCount,
    movedCount,
    textUpdatedCount,
    fillUpdatedCount,
    gradientAddedCount,
    duplicatedCount,
    primitiveAddedCount,
  };
}

export interface SurgicalEditSlideResult {
  fileName: string;
  slideIndex: number;
  totalSlides: number;
  deletedCount: number;
  movedCount: number;
  textUpdatedCount: number;
  fillUpdatedCount: number;
  gradientAddedCount: number;
  duplicatedCount: number;
  primitiveAddedCount: number;
  changeSummary: string;
  updatedAt: string;
}

/**
 * 原位手术式 OOXML 幻灯片元素编辑器：
 * 真正读取当前页的每一个真实图形/文本框/表格/图片的精准坐标 (x, y, w, h) 与文字，
 * 只删除用户要求删掉的局部块、只移动/拉宽需要重构布局的剩余块、只改需要改的文字——
 * 其余 90%+ 的原页插画、表格、徽章、卡片、字号与精致排版 100% 原封不动！
 */
export async function surgicalEditPptxSlideXml(params: {
  project: Project;
  slideNumber: number;
  instruction: string;
  recentMessages?: ChatMessage[];
  llmConfig?: LLMRuntimeConfig;
}): Promise<SurgicalEditSlideResult> {
  const { project, slideNumber, instruction, llmConfig } = params;
  const normalizedInstruction = normalizePhotoIntentText(instruction);

  const resolved = resolveLLMConfig(llmConfig);
  if (!resolved.enabled) {
    throw new Error("当前未配置大模型 API Key，无法解析该页元素布局。");
  }

  const targetFile = await findTargetPptxFileForProject(project, normalizedInstruction);
  if (!targetFile) {
    throw new Error("收件箱中暂无可编辑的 .pptx 文件。");
  }

  const rawBuf = await fs.readFile(targetFile.fullPath);
  const zip = await JSZip.loadAsync(rawBuf);

  const slideParts = await getOrderedSlideParts(zip);

  const totalSlides = slideParts.length;
  if (totalSlides === 0) {
    throw new Error(`文件「${targetFile.fileName}」中未找到有效幻灯片。`);
  }

  const resolvedSlideIdx =
    slideNumber === -1 ? totalSlides : Math.max(1, Math.min(totalSlides, slideNumber));
  const targetSlidePart = slideParts[resolvedSlideIdx - 1];
  if (!targetSlidePart) {
    throw new Error(`第 ${resolvedSlideIdx} 页在当前放映序列中不存在。`);
  }

  const slideXmlPath = targetSlidePart.slidePath;
  const relsXmlPath = targetSlidePart.relsPath;
  const origSlideXml = (await zip.files[slideXmlPath]?.async("string")) || "";
  const origRelsXml = (await zip.files[relsXmlPath]?.async("string")) || "";

  if (!origSlideXml) {
    throw new Error(`未找到第 ${resolvedSlideIdx} 页 XML 内容。`);
  }

  // 修改前自动保存快照，随时支持撤销！
  await backupSlideSnapshot({
    fileName: targetFile.fileName,
    slideIndex: resolvedSlideIdx,
    slideXml: origSlideXml,
    relsXml: origRelsXml,
  });

  let slideWidthIn = 13.333;
  let slideHeightIn = 7.5;
  const presXml = (await zip.files["ppt/presentation.xml"]?.async("string")) || "";
  const szMatch = presXml.match(/<p:sldSz[^>]*cx="(\d+)"[^>]*cy="(\d+)"/);
  if (szMatch) {
    slideWidthIn = Number((parseInt(szMatch[1], 10) / EMU_PER_IN).toFixed(2));
    slideHeightIn = Number((parseInt(szMatch[2], 10) / EMU_PER_IN).toFixed(2));
  }

  const { elements } = parseSpTreeDirectElements(origSlideXml);
  if (elements.length === 0) {
    throw new Error(`第 ${resolvedSlideIdx} 页无可编辑的图形元素。`);
  }

  const layerInventory = elements
    .map((el) => {
      const attrs = [
        `#${el.idx}`,
        el.tag.replace("p:", ""),
        el.hasCoords ? `(${el.xIn}, ${el.yIn}, w=${el.wIn}, h=${el.hIn})` : "(no-coords)",
        el.fillHex ? `fill=#${el.fillHex}` : "",
        el.dash ? `border=${el.dash}` : "",
        el.text ? `text="${sanitizeLayerText(el.text)}"` : "(装饰/图形)",
      ]
        .filter(Boolean)
        .join(" ");
      return attrs;
    })
    .join("\n");

  const handbookRule =
    targetFile.kind === "handbook" &&
    !userExplicitlyRequestedHandbookPriceOrSupplier(project.userDirectives, normalizedInstruction)
      ? `\n- ${HANDBOOK_NO_PRICE_NO_SUPPLIER_RULE}`
      : "";

  const bgHexMatch = origSlideXml.match(/<p:bg>[\s\S]*?<a:srgbClr\s+val="([0-9A-Fa-f]{6})"/);
  const pageBgHex = bgHexMatch ? bgHexMatch[1].toUpperCase() : "F8F5F0";

  const prompt = `你是顶级 PPTX OOXML 版面精修专家。当前你要对「${targetFile.fileName}」**第 ${resolvedSlideIdx} 页（共 ${totalSlides} 页，画布尺寸宽 ${slideWidthIn}in × 高 ${slideHeightIn}in，页面底色 #${pageBgHex}）**执行**原位精准局部修改**。

## 核心铁律（极其重要！）
${NATURAL_COPYWRITING_RULES}
（以上文案红线仅约束你新增或改写的文字；用户未要求改写的原有文字不要为了风格而擅自重写。）
1. **100% 尊重并保留原页设计**：绝不能把没要求删的顶部主视觉、问答卡片、评分表、徽章圆环、页脚删掉！只删用户点名不要的模块及其附属边框/装饰/小字！
2. **彻底清理关联元素**：如果用户要求删除某个区块（如「成长盖章处」虚线框、「底部红条和白字」），必须把该区块对应的**外框形状、内部标题、内部小字、装饰线**的 \`idx\` **全部**列入 \`deleteIndices\`，绝不留下孤零零的空框或残字！
3. **关联提示语同步修正**：如果页面上其他地方还残留了提到已删模块的提示字（例如删除“成长盖章处”后，上方还写着“完成后请老师在对应徽章上盖章”），请用 \`updateTexts\` 把它自然改成无盖章字样的贴合表述（如“完成后请同伴与老师共同点亮成长星徽”）。
4. **重构布局消除空洞**：删掉左边或下边一块后，用 \`moveResize\` 把旁边或剩下的对应模块（如把原本偏右的「写给自己，也写给未来」寄语区）**拉宽到完整安全宽度（如 x=0.45, w=${(slideWidthIn - 0.9).toFixed(2)}）并设为居中或舒展对齐**，让整页恢复视觉平衡，绝不留下尴尬的大片单侧空洞！
5. **删除页面上半部大块后的纵向收拢（极其关键！）**：
   - 若用户只是删除上部若干卡片/模块，**页眉主标题、副标题、页脚、页码以及用户没点名删除的下方模块必须全部保留**；
   - 优先使用 \`shiftBand\` 将被删区域下方的内容整体上移收拢：\`minY\` 设为被删区域底部略下方，\`maxY\` 设在页脚上方，\`deltaY\` 为负数；
   - 绝不要把页脚/页码也一起上移，避免页脚漂浮到页面中段；必要时再对保留下来的模块做少量 \`moveResize\` 拉宽或增高，而不是简单粗暴地删光整页。
6. **新增元素必须真实落地（严禁虚假汇报！）**：
   - 若用户要求“再加/新增/添加一个某项、标签、勾选框、按钮、文本”等，必须优先使用 \`duplicateElements\` 复制当前页中样式最接近的现有元素（例如复制已有勾选框与对应文字），为副本给出精准 \`x/y\`；如果没有合适模板，必须使用 \`addPrimitiveElements\` 真实创建原生文本框/矩形/勾选框，必要时用 \`moveResize\` 同步压缩或重排原有同类元素；
   - 如果横向空间不足，必须主动缩小间距/文字框宽度并均匀重排整行，绝不能把新元素放到页面外；
   - \`changeSummary\` 只允许汇报 JSON 中真实执行的新增、删除、移动或文字更新，严禁只写“已新增”但不在 \`duplicateElements\` 或 \`addPrimitiveElements\` 中落地。
7. **真正的平滑渐变与羽化过渡（绝不虚假汇报！）**：
   - 若用户要求在图片底部/边缘做**渐隐过渡到底色（如 #${pageBgHex}）或羽化衔接**，必须使用 \`addGradientRects\`（新增无边框原生 OOXML 渐变层，\`direction: "top_to_bottom"\`，stops 从 \`posPct: 0, hex: "${pageBgHex}", alphaPct: 0\` 平滑过渡到 \`posPct: 100, hex: "${pageBgHex}", alphaPct: 100\`），并设 \`insertAfterIdx\` 为对应主图或主图遮罩的 \`idx\`（确保渐变在图片之上、在白色文字之下，绝不遮挡文字！）。
   - 若已有暗色文字保护遮罩需要调整方向/颜色/透明度，使用 \`updateFills\` 修改该元素的 \`gradient\`（并设 \`removeBorder: true\`），**绝不要为了做底部羽化而把保护白色大标题的暗色遮罩删掉或挪走**，否则白色标题在亮背景上会看不清！
   - 严禁在 \`changeSummary\` 里编造 JSON 中未实际执行的操作！${handbookRule}

## 第 ${resolvedSlideIdx} 页当前真实元素图层树（按 z-index 从底层到顶层排列，单位：英寸，左上角为 0,0）
${layerInventory}

## 用户修改指令
${normalizedInstruction}

## 严格只输出合法 JSON
{
  "changeSummary": "用一句话如实汇报本轮实际执行的操作",
  "deleteIndices": [],
  "updateTexts": [],
  "moveResize": [],
  "updateFills": [
    {
      "idx": 2,
      "removeBorder": true,
      "gradient": {
        "direction": "left_to_right",
        "stops": [
          { "posPct": 0, "hex": "142233", "alphaPct": 62 },
          { "posPct": 50, "hex": "142233", "alphaPct": 30 },
          { "posPct": 100, "hex": "142233", "alphaPct": 0 }
        ]
      }
    }
  ],
  "duplicateElements": [
    { "sourceIdx": 48, "x": 6.5, "y": 9.43, "newText": "" }
  ],
  "addPrimitiveElements": [
    { "kind": "text", "x": 6.55, "y": 9.4, "w": 0.8, "h": 0.2, "text": "新增文字", "fontSizePt": 10, "colorHex": "1F2937" }
  ],
  "addGradientRects": [
    {
      "x": 0,
      "y": 2.35,
      "w": ${slideWidthIn},
      "h": 1.22,
      "direction": "top_to_bottom",
      "stops": [
        { "posPct": 0, "hex": "${pageBgHex}", "alphaPct": 0 },
        { "posPct": 45, "hex": "${pageBgHex}", "alphaPct": 28 },
        { "posPct": 80, "hex": "${pageBgHex}", "alphaPct": 82 },
        { "posPct": 100, "hex": "${pageBgHex}", "alphaPct": 100 }
      ],
      "insertAfterIdx": 2
    }
  ],
  "shiftBand": null
}`;

  const patch = await callLLMJson({
    prompt,
    schema: SurgicalPatchSchema,
    sanitizeParsed: sanitizeSurgicalPatchInput,
    config: llmConfig,
    maxTokens: 4096,
    disableThinking: true,
  });

  autoCompleteMissingAdditionPatch({
    patch,
    elements,
    normalizedInstruction,
    slideWidthIn,
    slideHeightIn,
  });

  const appliedPatch = applySurgicalPatchToSlideXml({
    origSlideXml,
    patch,
    normalizedInstruction,
    elements,
  });
  const {
    updatedXml,
    deletedCount,
    movedCount,
    textUpdatedCount,
    fillUpdatedCount,
    gradientAddedCount,
    duplicatedCount,
    primitiveAddedCount,
  } = appliedPatch;

  zip.file(slideXmlPath, updatedXml);

  const outBuf = await zip.generateAsync({
    type: "nodebuffer",
    compression: "DEFLATE",
    compressionOptions: { level: 6 },
  });

  const tmpPath = `${targetFile.fullPath}.tmp-${Date.now()}`;
  await fs.writeFile(tmpPath, outBuf);
  await fs.rename(tmpPath, targetFile.fullPath);

  return {
    fileName: targetFile.fileName,
    slideIndex: resolvedSlideIdx,
    totalSlides,
    deletedCount,
    movedCount,
    textUpdatedCount,
    fillUpdatedCount,
    gradientAddedCount,
    duplicatedCount,
    primitiveAddedCount,
    changeSummary: patch.changeSummary,
    updatedAt: new Date().toISOString(),
  };
}

/**
 * 批量顺序执行多页原位手术式修改
 */
export async function surgicalEditMultiplePptxSlides(params: {
  project: Project;
  slideNumbers: number[];
  instruction: string;
  recentMessages?: ChatMessage[];
  llmConfig?: LLMRuntimeConfig;
}): Promise<SurgicalEditSlideResult[]> {
  const results: SurgicalEditSlideResult[] = [];
  const seen = new Set<number>();

  let targets = params.slideNumbers;
  if (params.slideNumbers.some((n) => n === -2 || n === -3)) {
    const tf = await findTargetPptxFileForProject(params.project, params.instruction);
    if (tf) {
      const zip = await JSZip.loadAsync(await fs.readFile(tf.fullPath));
      const total = (await getOrderedSlideParts(zip)).length || 8;
      targets = resolveSlideIndices(params.slideNumbers, total);
    }
  }

  for (const num of targets) {
    const res = await surgicalEditPptxSlideXml({
      project: params.project,
      slideNumber: num,
      instruction: params.instruction,
      recentMessages: params.recentMessages,
      llmConfig: params.llmConfig,
    });
    if (!seen.has(res.slideIndex)) {
      seen.add(res.slideIndex);
      results.push(res);
    }
  }
  return results;
}

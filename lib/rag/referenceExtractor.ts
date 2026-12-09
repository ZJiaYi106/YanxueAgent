import fs from "fs/promises";
import path from "path";
import { execFile } from "child_process";
import { promisify } from "util";
import JSZip from "jszip";
import { getOrderedSlideParts } from "../workbuddy/pptxSlideOrder";
import {
  downloadRagFile,
  fetchRagDocuments,
  fetchRagPreview,
  fetchRagWikiPage,
  RagClientConfig,
  RagDocument,
  RagPreviewSection,
  recommendReferenceDocs,
  resolveRagBaseUrl,
} from "./client";
import { getWorkBuddyPaths } from "@/lib/workbuddy/jobs";

const execFileAsync = promisify(execFile);

export interface ExtractedVisualStyle {
  pageSize: string;
  orientation: string;
  palette: Array<{ role: string; hex: string }>;
  fonts: string[];
  fontSizes: string[];
  layoutModules: string[];
  slideStructure: string[];
}

export interface MaterializedReferencePack {
  docId: string;
  title: string;
  filename: string;
  relativePath: string;
  format: string;
  category: string;
  pageCount: number;
  sizeBytes: number;
  modifiedAt: string;
  localDir: string;
  originalPath: string;
  blueprintPath: string;
  style: ExtractedVisualStyle;
  wikiSnippet?: string;
}

function normalizeHex(raw: string): string | null {
  const clean = raw.replace(/^#/, "").trim().toUpperCase();
  if (!/^[0-9A-F]{6}$/.test(clean)) return null;
  return `#${clean}`;
}

function isNeutralHex(hex: string): boolean {
  const h = hex.replace("#", "");
  if (h === "FFFFFF" || h === "000000" || h === "F8F8F8" || h === "FAFAFA") return true;
  const r = parseInt(h.slice(0, 2), 16);
  const g = parseInt(h.slice(2, 4), 16);
  const b = parseInt(h.slice(4, 6), 16);
  // 排除极接近纯白或纯黑的无彩色
  if (r > 246 && g > 246 && b > 246) return true;
  if (r < 12 && g < 12 && b < 12) return true;
  return false;
}

function detectInteractiveModules(sections: RagPreviewSection[], doc: RagDocument): string[] {
  const fullText = [
    doc.title,
    doc.summary,
    ...(doc.tree || []).map((t) => `${t.title} ${t.summary}`),
    ...sections.map((s) => s.text || ""),
  ].join("\n");

  const modules: string[] = [];
  const rules: Array<[RegExp, string]> = [
    [/致同学|开篇|前言|欢迎辞|活动背景/, "开篇引言/致同学与活动背景页"],
    [/姓名[：:]|学校[：:]|小组[：:]|我的信息|个人档案/, "学生个人档案与小组信息填写卡"],
    [/手册用法|使用方法|看.*问.*写/, "手册使用方法引导模块"],
    [/[□☐☑✓]|打勾|物品清单|行前准备|行前须知/, "行前物品/准备清单（含打勾核对区）"],
    [/动线|总览|行程表|行程安排|D1|Day\s*1|第一天/i, "分日行程动线与时间轴总览模块"],
    [/_{4,}|任务单|探究任务|观察记录|思考题|研学笔记|书写/, "每日探究任务卡与书写留白记录区"],
    [/安全守则|安全预案|应急|注意事项|行为规范|医疗/, "安全守则与应急处置保障模块"],
    [/课程目标|三维目标|跨学科|课程模块|教学目标|主题课程/, "研学课程目标与跨学科模块卡片"],
    [/评价|反思|收获|盖章|徽章|荣誉|证书|结营/, "研学反思评价与结营成长盖章/徽章区"],
    [/食宿|后勤|大巴|车队|保障|师资|组织架构/, "师资组织架构与食宿行后勤保障模块"],
  ];

  for (const [regex, label] of rules) {
    if (regex.test(fullText)) {
      modules.push(label);
    }
  }
  return modules;
}

async function extractPptxStyle(
  buffer: Buffer,
  doc: RagDocument,
  sections: RagPreviewSection[]
): Promise<ExtractedVisualStyle> {
  const zip = await JSZip.loadAsync(buffer);
  let pageSize = "16:9 宽屏 (13.33 × 7.5 in)";
  let orientation = "横版演示稿";

  const presXml = await zip.file("ppt/presentation.xml")?.async("string");
  if (presXml) {
    const szMatch = presXml.match(/<p:sldSz[^>]*cx="(\d+)"[^>]*cy="(\d+)"/);
    if (szMatch) {
      const wIn = Number(szMatch[1]) / 914400;
      const hIn = Number(szMatch[2]) / 914400;
      const ratio = wIn / Math.max(0.1, hIn);
      const ratioLabel = Math.abs(ratio - 16 / 9) < 0.08 ? "16:9" : Math.abs(ratio - 4 / 3) < 0.08 ? "4:3" : `${ratio.toFixed(2)}:1`;
      pageSize = `${wIn.toFixed(2)} × ${hIn.toFixed(2)} in (${ratioLabel})`;
      orientation = wIn >= hIn ? "横版" : "竖版";
    }
  }

  const palette: Array<{ role: string; hex: string }> = [];
  const fontsSet = new Set<string>();

  const themeXml = await zip.file("ppt/theme/theme1.xml")?.async("string");
  if (themeXml) {
    const colorSlots: Array<[string, string]> = [
      ["dk1", "主题深色"],
      ["lt1", "主题浅底"],
      ["dk2", "深辅色"],
      ["lt2", "浅辅底"],
      ["accent1", "主品牌色 Accent1"],
      ["accent2", "副强调色 Accent2"],
      ["accent3", "强调色 Accent3"],
      ["accent4", "强调色 Accent4"],
    ];
    for (const [tag, role] of colorSlots) {
      const m = themeXml.match(new RegExp(`<a:${tag}[^>]*>([\\s\\S]*?)<\\/a:${tag}>`));
      if (m) {
        const srgb = m[1].match(/srgbClr[^>]*val="([0-9A-Fa-f]{6})"/);
        const sys = m[1].match(/lastClr="([0-9A-Fa-f]{6})"/);
        const hex = normalizeHex(srgb?.[1] || sys?.[1] || "");
        if (hex) palette.push({ role, hex });
      }
    }

    const eaFonts = Array.from(themeXml.matchAll(/<a:(?:ea|latin)[^>]*typeface="([^"]+)"/g))
      .map((m) => m[1].trim())
      .filter((f) => f && !f.startsWith("+") && f !== "Arial" && f !== "Calibri");
    eaFonts.slice(0, 6).forEach((f) => fontsSet.add(f));
  }

  // 统计所有幻灯片中最常用的实测配色、字体、字号和版式元素
  const slideFiles = (await getOrderedSlideParts(zip)).map((part) => part.slidePath);

  const colorFreq = new Map<string, number>();
  const fontFreq = new Map<string, number>();
  const sizeFreq = new Map<number, number>();
  const slideStructure: string[] = [];

  for (let i = 0; i < slideFiles.length; i++) {
    const xml = await zip.file(slideFiles[i])?.async("string");
    if (!xml) continue;

    for (const m of Array.from(xml.matchAll(/srgbClr[^>]*val="([0-9A-Fa-f]{6})"/g))) {
      const hex = normalizeHex(m[1]);
      if (hex && !isNeutralHex(hex)) {
        colorFreq.set(hex, (colorFreq.get(hex) || 0) + 1);
      }
    }
    for (const m of Array.from(xml.matchAll(/typeface="([^"]+)"/g))) {
      const f = m[1].trim();
      if (f && !f.startsWith("+")) {
        fontFreq.set(f, (fontFreq.get(f) || 0) + 1);
      }
    }
    for (const m of Array.from(xml.matchAll(/\bsz="(\d{3,4})"/g))) {
      const pt = Math.round(Number(m[1]) / 100);
      if (pt >= 8 && pt <= 72) {
        sizeFreq.set(pt, (sizeFreq.get(pt) || 0) + 1);
      }
    }

    const hasTable = /<a:tbl\b/.test(xml);
    const picCount = (xml.match(/<p:pic\b/g) || []).length;
    const cardShapes = (xml.match(/prst="(?:roundRect|rect)"/g) || []).length;
    const features: string[] = [];
    if (hasTable) features.push("表格");
    if (cardShapes >= 3) features.push(`${cardShapes}个区块/卡片`);
    if (picCount > 0) features.push(`${picCount}张配图`);
    const secText = (sections[i]?.text || "")
      .split("\n")
      .map((l) => l.trim())
      .filter(Boolean)
      .slice(0, 2)
      .join(" / ")
      .slice(0, 46);

    slideStructure.push(
      `P${i + 1}${secText ? `「${secText}」` : ""}${features.length > 0 ? `（${features.join(" + ")}）` : ""}`
    );
  }

  // 优先展示幻灯片中高频实测的真实设计配色，再补充 theme1.xml 中非默认无彩色的主题色
  const topUsedColors = Array.from(colorFreq.entries())
    .sort((a, b) => b[1] - a[1])
    .slice(0, 6);
  const prioritizedPalette: Array<{ role: string; hex: string }> = [];
  const existingHexes = new Set<string>();

  topUsedColors.forEach(([hex, count], idx) => {
    prioritizedPalette.push({
      role: idx === 0 ? `实测主视觉色 (${count}处)` : `高频实测色 #${idx + 1} (${count}处)`,
      hex,
    });
    existingHexes.add(hex);
  });

  palette.forEach((p) => {
    if (!isNeutralHex(p.hex) && !existingHexes.has(p.hex)) {
      prioritizedPalette.push(p);
      existingHexes.add(p.hex);
    }
  });

  Array.from(fontFreq.entries())
    .sort((a, b) => b[1] - a[1])
    .slice(0, 5)
    .forEach(([f]) => fontsSet.add(f));

  const sortedSizes = Array.from(sizeFreq.entries())
    .sort((a, b) => b[0] - a[0])
    .slice(0, 6)
    .map(([pt]) => `${pt}pt`);

  return {
    pageSize,
    orientation,
    palette: prioritizedPalette.slice(0, 8),
    fonts: Array.from(fontsSet).slice(0, 6),
    fontSizes: sortedSizes,
    layoutModules: detectInteractiveModules(sections, doc),
    slideStructure: slideStructure.slice(0, 20),
  };
}

async function extractPdfStyle(
  originalPath: string,
  doc: RagDocument,
  sections: RagPreviewSection[]
): Promise<ExtractedVisualStyle> {
  let pageSize = "A4 (待实测)";
  let orientation = "竖版";
  const palette: Array<{ role: string; hex: string }> = [];
  const fonts: string[] = [];

  // 用本机已安装的 python3 + pypdf 实测 PDF 页面尺寸、嵌入字体与页面矢量/填充配色（不编造任何值）
  const pyCode = `
import json, re, sys
from collections import Counter
from pypdf import PdfReader

reader = PdfReader(sys.argv[1])
pages = reader.pages
first = pages[0]
w_mm = round(float(first.mediabox.width) * 25.4 / 72.0, 1)
h_mm = round(float(first.mediabox.height) * 25.4 / 72.0, 1)

font_counter = Counter()
color_counter = Counter()

def to_hex(r, g, b):
    ri = max(0, min(255, int(round(r * 255))))
    gi = max(0, min(255, int(round(g * 255))))
    bi = max(0, min(255, int(round(b * 255))))
    if (ri > 246 and gi > 246 and bi > 246) or (ri < 12 and gi < 12 and bi < 12):
        return None
    return f"#{ri:02X}{gi:02X}{bi:02X}"

for p in pages[:8]:
    try:
        res = p.get("/Resources")
        if res and "/Font" in res:
            fdict = res["/Font"].get_object()
            for _, fref in fdict.items():
                fobj = fref.get_object()
                bf = str(fobj.get("/BaseFont", "")).lstrip("/")
                if "+" in bf:
                    bf = bf.split("+", 1)[1]
                if bf:
                    font_counter[bf] += 1
    except Exception:
        pass
    try:
        data = p.get_contents().get_data().decode("latin1", errors="ignore")
        for m in re.finditer(r"\\b([01](?:\\.\\d+)?)\\s+([01](?:\\.\\d+)?)\\s+([01](?:\\.\\d+)?)\\s+(?:rg|RG)\\b", data):
            hx = to_hex(float(m.group(1)), float(m.group(2)), float(m.group(3)))
            if hx:
                color_counter[hx] += 1
        for m in re.finditer(r"\\b([01](?:\\.\\d+)?)\\s+([01](?:\\.\\d+)?)\\s+([01](?:\\.\\d+)?)\\s+([01](?:\\.\\d+)?)\\s+(?:k|K)\\b", data):
            c, mg, y, k = float(m.group(1)), float(m.group(2)), float(m.group(3)), float(m.group(4))
            r = (1.0 - c) * (1.0 - k)
            g = (1.0 - mg) * (1.0 - k)
            b = (1.0 - y) * (1.0 - k)
            hx = to_hex(r, g, b)
            if hx:
                color_counter[hx] += 1
    except Exception:
        pass

print(json.dumps({
    "w_mm": w_mm,
    "h_mm": h_mm,
    "page_count": len(pages),
    "fonts": [f for f, _ in font_counter.most_common(6)],
    "colors": [{"hex": h, "count": c} for h, c in color_counter.most_common(8)],
}, ensure_ascii=False))
`;

  try {
    const { stdout } = await execFileAsync("python3", ["-c", pyCode, originalPath], {
      timeout: 12000,
      maxBuffer: 1024 * 1024,
    });
    const parsed = JSON.parse(stdout.trim()) as {
      w_mm: number;
      h_mm: number;
      page_count: number;
      fonts: string[];
      colors: Array<{ hex: string; count: number }>;
    };
    const isA4 =
      (Math.abs(parsed.w_mm - 210) < 12 && Math.abs(parsed.h_mm - 297) < 12) ||
      (Math.abs(parsed.h_mm - 210) < 12 && Math.abs(parsed.w_mm - 297) < 12);
    pageSize = `${parsed.w_mm} × ${parsed.h_mm} mm${isA4 ? " (A4)" : ""}`;
    orientation = parsed.w_mm >= parsed.h_mm ? "横版" : "竖版";
    parsed.fonts.forEach((f) => fonts.push(f));
    parsed.colors.slice(0, 6).forEach((c, idx) => {
      palette.push({
        role: idx === 0 ? `主视觉色 (${c.count}处)` : `实测辅色 #${idx + 1} (${c.count}处)`,
        hex: c.hex,
      });
    });
  } catch {
    // 若 PDF 加密或无流颜色，回退只保留页数等已知真实属性
    pageSize = `${doc.pageCount} 页 PDF`;
  }

  const slideStructure = (doc.tree || []).slice(0, 20).map(
    (node) => `${node.pageRange}「${node.title}」：${node.summary.slice(0, 60)}`
  );

  return {
    pageSize,
    orientation,
    palette,
    fonts,
    fontSizes: [],
    layoutModules: detectInteractiveModules(sections, doc),
    slideStructure,
  };
}

async function extractDocxStyle(
  buffer: Buffer,
  doc: RagDocument,
  sections: RagPreviewSection[]
): Promise<ExtractedVisualStyle> {
  const zip = await JSZip.loadAsync(buffer);
  const palette: Array<{ role: string; hex: string }> = [];
  const fontsSet = new Set<string>();

  const themeXml = await zip.file("word/theme/theme1.xml")?.async("string");
  if (themeXml) {
    for (const [tag, role] of [
      ["dk1", "主深色"],
      ["accent1", "主色 Accent1"],
      ["accent2", "辅色 Accent2"],
      ["accent3", "强调色 Accent3"],
    ] as const) {
      const m = themeXml.match(new RegExp(`<a:${tag}[^>]*>([\\s\\S]*?)<\\/a:${tag}>`));
      const srgb = m?.[1]?.match(/srgbClr[^>]*val="([0-9A-Fa-f]{6})"/);
      const hex = normalizeHex(srgb?.[1] || "");
      if (hex) palette.push({ role, hex });
    }
  }

  const stylesXml = await zip.file("word/styles.xml")?.async("string");
  if (stylesXml) {
    for (const m of Array.from(stylesXml.matchAll(/w:eastAsia="([^"]+)"/g))) {
      if (m[1].trim()) fontsSet.add(m[1].trim());
    }
    for (const m of Array.from(stylesXml.matchAll(/w:color[^>]*w:val="([0-9A-Fa-f]{6})"/g))) {
      const hex = normalizeHex(m[1]);
      if (hex && !isNeutralHex(hex) && !palette.some((p) => p.hex === hex)) {
        palette.push({ role: "文档强调色", hex });
      }
    }
  }

  return {
    pageSize: `A4 Word 文档 (${doc.pageCount} 页)`,
    orientation: "竖版文档",
    palette: palette.slice(0, 8),
    fonts: Array.from(fontsSet).slice(0, 6),
    fontSizes: [],
    layoutModules: detectInteractiveModules(sections, doc),
    slideStructure: (doc.tree || [])
      .slice(0, 20)
      .map((n) => `${n.pageRange}「${n.title}」：${n.summary.slice(0, 60)}`),
  };
}

function selectRepresentativeSections(sections: RagPreviewSection[]): RagPreviewSection[] {
  if (sections.length <= 6) return sections;
  const picked = new Map<number, RagPreviewSection>();
  // 必选前 2 页（封面、开篇/前言）
  sections.slice(0, 2).forEach((s) => picked.set(s.pageNumber, s));
  // 按关键词挑出打勾清单、任务卡/书写区、安全守则、评价反思页
  const patterns = [
    /[□☐]|打勾|清单|行前/,
    /动线|行程|Day\s*1|D1|第一天/i,
    /_{4,}|探究|任务|记录|思考/,
    /安全|守则|应急/,
    /评价|反思|盖章|徽章|结营/,
  ];
  for (const pat of patterns) {
    const hit = sections.find((s) => !picked.has(s.pageNumber) && pat.test(s.text || ""));
    if (hit) picked.set(hit.pageNumber, hit);
    if (picked.size >= 6) break;
  }
  return Array.from(picked.values()).sort((a, b) => a.pageNumber - b.pageNumber);
}

function buildBlueprintMarkdown(params: {
  doc: RagDocument;
  style: ExtractedVisualStyle;
  sections: RagPreviewSection[];
  originalPath: string;
  wikiSnippet?: string;
  ragBaseUrl: string;
}): string {
  const { doc, style, sections, originalPath, wikiSnippet, ragBaseUrl } = params;
  const repSections = selectRepresentativeSections(sections);

  const lines: string[] = [
    `# 知识库标杆参考蓝本：${doc.title}`,
    "",
    `> **来源**：研学智库 (${ragBaseUrl}) · \`${doc.relativePath}\``,
    `> **本地原件路径**：\`${originalPath}\``,
    `> **核心原则**：仅复刻本样板的**视觉配色、字体层级、页面节奏与功能模组/插件结构**；所有文字、学校、人数、日期、行程与供应商必须 100% 使用当前项目任务书数据，**严禁照抄旧项目名称、日期或地名**。`,
    "",
    `## 一、实测视觉与版式参数`,
    `- **原始格式与页数**：${doc.format} · ${doc.pageCount} 页（${doc.sizeLabel}）`,
    `- **实测版面尺寸**：${style.pageSize} · ${style.orientation}`,
    `- **主题分类/原适用场景**：${[doc.category, doc.days, doc.audience].filter(Boolean).join(" · ") || "研学资料"}`,
    style.palette.length > 0
      ? `- **实测配色方案**：${style.palette.map((p) => `${p.role} \`${p.hex}\``).join("；")}`
      : `- **实测配色方案**：原文件未嵌入显式矢量主色，请结合文档风格选用清晰高对比商务/研学配色`,
    style.fonts.length > 0 ? `- **实测字体**：${style.fonts.join("、")}` : "",
    style.fontSizes.length > 0 ? `- **实测字号层级**：${style.fontSizes.join(" / ")}` : "",
    "",
    `## 二、识别到的核心功能模组 / 插件结构`,
    ...(style.layoutModules.length > 0
      ? style.layoutModules.map((m, i) => `${i + 1}. ${m}`)
      : ["1. 按标准封面 → 目录 → 分日行程 → 课程任务 → 安全保障 → 评价收尾组织"]),
    "",
    `## 三、原样板页面节奏与 PageIndex 结构`,
    ...(style.slideStructure.length > 0
      ? style.slideStructure.map((s) => `- ${s}`)
      : (doc.tree || []).map((n) => `- ${n.pageRange}「${n.title}」：${n.summary}`)),
  ];

  if (repSections.length > 0) {
    lines.push("", `## 四、关键样板页版式与模组参考节选（仅学排版结构与交互元素，切勿抄正文）`);
    for (const sec of repSections) {
      const excerpt = (sec.text || "").trim().slice(0, 700);
      lines.push("", `### ${sec.label}`, "```markdown", excerpt, "```");
    }
  }

  if (wikiSnippet) {
    lines.push("", `## 五、研学智库 LLM Wiki 范式总结`, wikiSnippet.slice(0, 1200));
  }

  return lines.filter((l) => l !== undefined).join("\n");
}

/**
 * 当线上知识库接口短暂波动或超时时，自动回退读取本地已物化的 workbuddy-sync/references 缓存包，
 * 避免参考样板彻底丢失！
 */
async function loadCachedReferencePacksFromDisk(
  refsRoot: string,
  selectedDocIds: string[] | undefined,
  target: "proposal" | "handbook"
): Promise<MaterializedReferencePack[]> {
  try {
    const entries = await fs.readdir(refsRoot, { withFileTypes: true });
    const allCached: MaterializedReferencePack[] = [];
    for (const ent of entries) {
      if (!ent.isDirectory()) continue;
      const specPath = path.join(refsRoot, ent.name, "style-spec.json");
      const blueprintPath = path.join(refsRoot, ent.name, "reference-blueprint.md");
      try {
        const [raw] = await Promise.all([fs.readFile(specPath, "utf-8"), fs.access(blueprintPath)]);
        const pack = JSON.parse(raw) as MaterializedReferencePack;
        if (pack?.docId) allCached.push(pack);
      } catch {
        // skip incomplete folder
      }
    }
    if (allCached.length === 0) return [];

    if (Array.isArray(selectedDocIds)) {
      if (selectedDocIds.length === 0) return [];
      const exact = selectedDocIds
        .map((id) => allCached.find((p) => p.docId === id))
        .filter((p): p is MaterializedReferencePack => Boolean(p));
      if (exact.length > 0) return exact.slice(0, 5);
    }

    const isHandbook = target === "handbook";
    const filtered = allCached.filter((p) => {
      const looksHb = /手册|任务单|handbook/i.test(`${p.title} ${p.filename}`);
      return isHandbook ? looksHb : !looksHb;
    });
    return (filtered.length > 0 ? filtered : allCached).slice(0, 3);
  } catch {
    return [];
  }
}

/**
 * 将选中的知识库文档真实下载到本地 workbuddy-sync/references/<docId>/，
 * 提取真实视觉色板、字体、版面尺寸与模组结构，供 WorkBuddy / CodeBuddy 直接读取复刻。
 * 具备完整本地磁盘缓存兜底与单文档容错机制，避免某一份大 PDF 波动导致全部参考失败。
 */
export async function materializeRagReferences(params: {
  target: "proposal" | "handbook";
  selectedDocIds?: string[];
  destination?: string;
  courseTheme?: string;
  days?: number;
  formats?: string[];
  ragConfig?: RagClientConfig;
}): Promise<MaterializedReferencePack[]> {
  const { syncDir } = getWorkBuddyPaths();
  const refsRoot = path.join(syncDir, "references");
  await fs.mkdir(refsRoot, { recursive: true });

  // 若用户显式传了空数组，尊重用户主动清空参考项的选择
  if (Array.isArray(params.selectedDocIds) && params.selectedDocIds.length === 0) {
    return [];
  }

  const ragBaseUrl = resolveRagBaseUrl(params.ragConfig);
  let allDocs: RagDocument[] = [];
  try {
    const docsResp = await fetchRagDocuments({ ...params.ragConfig, timeoutMs: 25000 });
    allDocs = docsResp.documents || [];
  } catch {
    // 线上目录拉取异常时，直接从本地已缓存的参考样板回退，确保参考永不断链
    return loadCachedReferencePacksFromDisk(refsRoot, params.selectedDocIds, params.target);
  }

  if (allDocs.length === 0) {
    return loadCachedReferencePacksFromDisk(refsRoot, params.selectedDocIds, params.target);
  }

  let chosenDocs: RagDocument[] = [];
  if (Array.isArray(params.selectedDocIds)) {
    chosenDocs = params.selectedDocIds
      .map((id) => allDocs.find((d) => d.id === id))
      .filter((d): d is RagDocument => Boolean(d))
      .slice(0, 5);
  } else {
    chosenDocs = recommendReferenceDocs(allDocs, {
      target: params.target,
      destination: params.destination,
      courseTheme: params.courseTheme,
      days: params.days,
      preferredFormats: params.formats,
      limit: 2,
    });
  }

  if (chosenDocs.length === 0) return [];

  // 可选拉取对应主题 LLM Wiki 范式总结
  const wikiTopicName =
    params.target === "handbook"
      ? "研学手册"
      : chosenDocs[0]?.category || "综合实践";
  const wikiPage = await fetchRagWikiPage("topic", wikiTopicName, params.ragConfig).catch(() => null);
  const wikiSnippet = wikiPage?.markdown?.trim() || undefined;

  const packs: MaterializedReferencePack[] = [];

  for (const doc of chosenDocs) {
    const ext = path.extname(doc.filename).toLowerCase() || `.${doc.format.toLowerCase()}`;
    const localDir = path.join(refsRoot, doc.id);
    const originalPath = path.join(localDir, `original${ext}`);
    const specPath = path.join(localDir, "style-spec.json");
    const blueprintPath = path.join(localDir, "reference-blueprint.md");

    await fs.mkdir(localDir, { recursive: true });

    // 检查本地缓存是否已是最新（避免每次重复下载几十 MB 原件）
    try {
      const [specRaw] = await Promise.all([
        fs.readFile(specPath, "utf-8"),
        fs.access(blueprintPath),
      ]);
      const cached = JSON.parse(specRaw) as MaterializedReferencePack;
      if (cached.docId === doc.id && cached.sizeBytes === doc.sizeBytes && cached.modifiedAt === doc.modifiedAt) {
        packs.push(cached);
        continue;
      }
    } catch {
      // 未命中缓存，继续实时拉取并解析
    }

    try {
      const [fileBufResult, previewResp] = await Promise.all([
        downloadRagFile(doc.relativePath, { ...params.ragConfig, timeoutMs: 30000 }).catch(() => null),
        fetchRagPreview(doc.relativePath, { ...params.ragConfig, timeoutMs: 20000 }).catch(() => ({
          kind: doc.format.toLowerCase(),
          sectionCount: 0,
          sections: [] as RagPreviewSection[],
        })),
      ]);

      let style: ExtractedVisualStyle;
      if (fileBufResult) {
        await fs.writeFile(originalPath, fileBufResult);
        if (ext === ".pptx") {
          style = await extractPptxStyle(fileBufResult, doc, previewResp.sections);
        } else if (ext === ".pdf") {
          style = await extractPdfStyle(originalPath, doc, previewResp.sections);
        } else if (ext === ".docx") {
          style = await extractDocxStyle(fileBufResult, doc, previewResp.sections);
        } else {
          style = {
            pageSize: `${doc.pageCount} 页`,
            orientation: "标准",
            palette: [],
            fonts: [],
            fontSizes: [],
            layoutModules: detectInteractiveModules(previewResp.sections, doc),
            slideStructure: (doc.tree || []).map((n) => `${n.pageRange}「${n.title}」`),
          };
        }
      } else {
        // 若超大原件下载超时，仍可用在线预览文本 + PageIndex 树生成高质量参考蓝本
        style = {
          pageSize: `${doc.pageCount} 页`,
          orientation: ext === ".pptx" ? "横版" : "标准",
          palette: [],
          fonts: [],
          fontSizes: [],
          layoutModules: detectInteractiveModules(previewResp.sections, doc),
          slideStructure: (doc.tree || []).map((n) => `${n.pageRange}「${n.title}」：${n.summary.slice(0, 60)}`),
        };
      }

      const blueprintMd = buildBlueprintMarkdown({
        doc,
        style,
        sections: previewResp.sections,
        originalPath,
        wikiSnippet,
        ragBaseUrl,
      });

      const pack: MaterializedReferencePack = {
        docId: doc.id,
        title: doc.title,
        filename: doc.filename,
        relativePath: doc.relativePath,
        format: doc.format,
        category: doc.category,
        pageCount: doc.pageCount,
        sizeBytes: doc.sizeBytes,
        modifiedAt: doc.modifiedAt,
        localDir,
        originalPath,
        blueprintPath,
        style,
        wikiSnippet: wikiSnippet?.slice(0, 600),
      };

      await Promise.all([
        fs.writeFile(blueprintPath, blueprintMd, "utf-8"),
        fs.writeFile(specPath, JSON.stringify(pack, null, 2), "utf-8"),
      ]);

      // 蓝本与视觉规范提取完成后自动删除体积庞大的二进制原件（PDF/PPTX 动辄 5~20MB），
      // 保留 15KB 级 blueprint.md + style-spec.json 即可 100% 命中缓存，节省 >99% 空间
      if (fileBufResult) {
        await fs.unlink(originalPath).catch(() => {});
      }

      packs.push(pack);
    } catch {
      // 单文档解析异常时跳过该篇，不影响其他参考样板
    }
  }

  if (packs.length === 0) {
    return loadCachedReferencePacksFromDisk(refsRoot, params.selectedDocIds, params.target);
  }
  return packs;
}

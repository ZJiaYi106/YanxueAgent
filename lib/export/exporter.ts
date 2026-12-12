import { reviewVersions } from "@/lib/agent/reviewVersion";
import {
  AlignmentType,
  BorderStyle,
  Document,
  Footer,
  Header,
  HeadingLevel,
  Packer,
  PageBreak,
  PageNumber,
  PageOrientation,
  Paragraph,
  ShadingType,
  Table,
  TableCell,
  TableRow,
  TextRun,
  WidthType,
} from "docx";
import * as XLSX from "xlsx";
import JSZip from "jszip";
import {
  buildStudyDocFromWorkBuddyArtifact,
  findBestWorkBuddyArtifact,
  readBestWorkBuddyArtifactBuffer,
} from "@/lib/workbuddy/artifactExportBridge";
import PptxGenJS from "pptxgenjs";
import { buildVectorPrintHandbookPptx } from "./vectorPrint";
import { getPageLayoutSpec } from "./pageLayout";
import {
  AppSettings,
  BudgetSheet,
  ExportDocFormat,
  PageLayoutMode,
  Project,
  StudyDocument,
  effectiveTheme,
  isTeacherFreeMeal,
  isTeacherFreeTicket,
} from "@/types/project";

function parseMarkdownTableBlock(lines: string[]): Table | null {
  const rows = lines
    .map((l) => l.trim())
    .filter((l) => l.startsWith("|") && l.endsWith("|"))
    .filter((l) => !/^\|[\s:-]+\|/.test(l.replace(/\|/g, "|")));

  const validRows = lines
    .map((l) => l.trim())
    .filter((l) => l.startsWith("|"))
    .filter((l) => !l.includes("---"));

  if (validRows.length === 0) return null;

  const parsedCells = validRows.map((r) =>
    r
      .replace(/^\|/, "")
      .replace(/\|$/, "")
      .split("|")
      .map((c) => c.trim().replace(/\*\*/g, ""))
  );

  const colCount = Math.max(...parsedCells.map((r) => r.length));
  if (colCount === 0) return null;

  return new Table({
    width: { size: 100, type: WidthType.PERCENTAGE },
    rows: parsedCells.map((cells, rIdx) => {
      const isHeader = rIdx === 0;
      return new TableRow({
        tableHeader: isHeader,
        children: Array.from({ length: colCount }).map((_, cIdx) => {
          const text = cells[cIdx] || "";
          return new TableCell({
            shading: isHeader
              ? { fill: "EFF6FF", type: ShadingType.CLEAR, color: "auto" }
              : rIdx % 2 === 1
              ? undefined
              : { fill: "F8FAFC", type: ShadingType.CLEAR, color: "auto" },
            borders: {
              top: { style: BorderStyle.SINGLE, size: 1, color: "CBD5E1" },
              bottom: { style: BorderStyle.SINGLE, size: 1, color: "CBD5E1" },
              left: { style: BorderStyle.SINGLE, size: 1, color: "CBD5E1" },
              right: { style: BorderStyle.SINGLE, size: 1, color: "CBD5E1" },
            },
            children: [
              new Paragraph({
                spacing: { before: 80, after: 80 },
                children: [
                  new TextRun({
                    text,
                    bold: isHeader,
                    size: 20,
                    color: isHeader ? "1E3A8A" : "1E293B",
                    font: "PingFang SC",
                  }),
                ],
              }),
            ],
          });
        }),
      });
    }),
  });
}

function markdownToDocxChildren(md: string): Array<Paragraph | Table> {
  const children: Array<Paragraph | Table> = [];
  const lines = md.split("\n");
  let i = 0;

  while (i < lines.length) {
    const line = lines[i].trimEnd();

    // 表格块解析
    if (line.trim().startsWith("|")) {
      const tableLines: string[] = [];
      while (i < lines.length && lines[i].trim().startsWith("|")) {
        tableLines.push(lines[i]);
        i++;
      }
      const tbl = parseMarkdownTableBlock(tableLines);
      if (tbl) {
        children.push(tbl);
        children.push(new Paragraph({ text: "", spacing: { after: 120 } }));
      }
      continue;
    }

    // 分页符
    if (line.trim() === "---") {
      children.push(new Paragraph({ children: [new PageBreak()] }));
      i++;
      continue;
    }

    if (line.startsWith("# ")) {
      children.push(
        new Paragraph({
          heading: HeadingLevel.HEADING_1,
          spacing: { before: 240, after: 160 },
          children: [
            new TextRun({
              text: line.replace(/^#\s+/, "").replace(/\*\*/g, ""),
              bold: true,
              size: 34,
              color: "0F172A",
              font: "PingFang SC",
            }),
          ],
        })
      );
    } else if (line.startsWith("## ")) {
      children.push(
        new Paragraph({
          heading: HeadingLevel.HEADING_2,
          spacing: { before: 260, after: 120 },
          border: {
            bottom: { color: "2563EB", space: 4, style: BorderStyle.SINGLE, size: 8 },
          },
          children: [
            new TextRun({
              text: line.replace(/^##\s+/, "").replace(/\*\*/g, ""),
              bold: true,
              size: 28,
              color: "1E3A8A",
              font: "PingFang SC",
            }),
          ],
        })
      );
    } else if (line.startsWith("### ")) {
      children.push(
        new Paragraph({
          heading: HeadingLevel.HEADING_3,
          spacing: { before: 180, after: 80 },
          children: [
            new TextRun({
              text: line.replace(/^###\s+/, "").replace(/\*\*/g, ""),
              bold: true,
              size: 24,
              color: "1E293B",
              font: "PingFang SC",
            }),
          ],
        })
      );
    } else if (/^[-*]\s+/.test(line.trim())) {
      const clean = line.trim().replace(/^[-*]\s+/, "").replace(/\*\*/g, "");
      children.push(
        new Paragraph({
          bullet: { level: 0 },
          spacing: { before: 50, after: 50 },
          children: [new TextRun({ text: clean, size: 22, font: "PingFang SC" })],
        })
      );
    } else if (/^\d+\.\s+/.test(line.trim())) {
      const clean = line.trim().replace(/\*\*/g, "");
      children.push(
        new Paragraph({
          spacing: { before: 50, after: 50 },
          indent: { left: 320 },
          children: [new TextRun({ text: clean, size: 22, font: "PingFang SC" })],
        })
      );
    } else if (line.trim().startsWith(">")) {
      const clean = line.trim().replace(/^>\s*/, "").replace(/\*\*/g, "");
      children.push(
        new Paragraph({
          spacing: { before: 80, after: 80 },
          indent: { left: 360 },
          border: {
            left: { color: "2563EB", space: 8, style: BorderStyle.SINGLE, size: 12 },
          },
          children: [new TextRun({ text: clean, italics: true, color: "1E40AF", size: 21, font: "PingFang SC" })],
        })
      );
    } else if (line.trim().length > 0 && !line.trim().startsWith("```")) {
      children.push(
        new Paragraph({
          spacing: { before: 60, after: 80 },
          children: [
            new TextRun({
              text: line.replace(/\*\*/g, ""),
              size: 22,
              color: "1E293B",
              font: "PingFang SC",
            }),
          ],
        })
      );
    }

    i++;
  }

  return children;
}

/**
 * 构建带专业封面、章节目录、机构名页眉与页码页脚的 Word (.docx) Buffer
 */
export async function buildStudyDocumentDocx(params: {
  doc: StudyDocument;
  project: Project;
  settings: AppSettings;
  subtitle: string;
  pageLayout?: PageLayoutMode;
}): Promise<Buffer> {
  const { doc, project, settings, subtitle, pageLayout = "portrait_a4" } = params;
  const layoutSpec = getPageLayoutSpec(pageLayout);
  const f = project.form;

  // 封面页段落
  const coverParagraphs: Paragraph[] = [
    new Paragraph({ text: "", spacing: { before: 1400 } }),
    new Paragraph({
      alignment: AlignmentType.CENTER,
      spacing: { after: 240 },
      children: [
        new TextRun({
          text: settings.orgName?.trim() || "",
          size: 26,
          color: "2563EB",
          bold: true,
          font: "PingFang SC",
        }),
      ],
    }),
    new Paragraph({
      alignment: AlignmentType.CENTER,
      spacing: { after: 300 },
      children: [
        new TextRun({
          text: project.name,
          size: 44,
          bold: true,
          color: "0F172A",
          font: "PingFang SC",
        }),
      ],
    }),
    new Paragraph({
      alignment: AlignmentType.CENTER,
      spacing: { after: 1200 },
      children: [
        new TextRun({
          text: `—— ${subtitle} ——`,
          size: 28,
          color: "475569",
          font: "PingFang SC",
        }),
      ],
    }),
    new Paragraph({
      alignment: AlignmentType.CENTER,
      spacing: { after: 140 },
      children: [
        new TextRun({ text: `主办学校：${f.schoolName || "待定学校"}`, size: 24, font: "PingFang SC" }),
      ],
    }),
    new Paragraph({
      alignment: AlignmentType.CENTER,
      spacing: { after: 140 },
      children: [
        new TextRun({
          text: `适用年级：${f.grades.join("、") || "-"}（学生 ${f.studentCount} 人 / 教师 ${f.teacherCount} 人）`,
          size: 24,
          font: "PingFang SC",
        }),
      ],
    }),
    new Paragraph({
      alignment: AlignmentType.CENTER,
      spacing: { after: 140 },
      children: [
        new TextRun({
          text: `研学目的地：${f.destination}   |   出行日期：${f.startDate} 至 ${f.endDate}`,
          size: 24,
          font: "PingFang SC",
        }),
      ],
    }),
    ...(settings.orgName?.trim() || settings.orgQualification?.trim()
      ? [
          new Paragraph({
            alignment: AlignmentType.CENTER,
            spacing: { after: 400 },
            children: [
              new TextRun({
                text: `编制单位：${[
                  settings.orgName?.trim(),
                  settings.orgQualification?.trim() ? `（${settings.orgQualification.trim()}）` : "",
                ]
                  .filter(Boolean)
                  .join("")}`,
                size: 22,
                color: "64748B",
                font: "PingFang SC",
              }),
            ],
          }),
        ]
      : []),
    new Paragraph({ children: [new PageBreak()] }),
  ];

  // 目录页段落
  const tocParagraphs: Paragraph[] = [
    new Paragraph({
      heading: HeadingLevel.HEADING_1,
      alignment: AlignmentType.CENTER,
      spacing: { before: 200, after: 320 },
      children: [new TextRun({ text: "目  录", bold: true, size: 32, color: "1E3A8A", font: "PingFang SC" })],
    }),
    ...doc.sections.map(
      (sec, idx) =>
        new Paragraph({
          spacing: { before: 100, after: 100 },
          children: [
            new TextRun({
              text: `${idx + 1}. ${sec.title}`,
              size: 23,
              color: "1E293B",
              font: "PingFang SC",
            }),
          ],
        })
    ),
    new Paragraph({ children: [new PageBreak()] }),
  ];

  // 正文内容
  const bodyMd = doc.sections.map((s) => s.content).join("\n\n");
  const bodyChildren = markdownToDocxChildren(bodyMd);

  const wordDoc = new Document({
    sections: [
      {
        properties: {
          page: {
            size: {
              orientation: layoutSpec.isLandscape ? PageOrientation.LANDSCAPE : PageOrientation.PORTRAIT,
              ...(layoutSpec.docxWidthTwips && layoutSpec.docxHeightTwips
                ? { width: layoutSpec.docxWidthTwips, height: layoutSpec.docxHeightTwips }
                : {}),
            },
          },
        },
        headers: {
          default: new Header({
            children: [
              new Paragraph({
                alignment: AlignmentType.RIGHT,
                border: {
                  bottom: { color: "CBD5E1", space: 4, style: BorderStyle.SINGLE, size: 4 },
                },
                children: [
                  new TextRun({
                    text: [settings.orgName?.trim(), project.name].filter(Boolean).join("  |  "),
                    size: 18,
                    color: "64748B",
                    font: "PingFang SC",
                  }),
                ],
              }),
            ],
          }),
        },
        footers: {
          default: new Footer({
            children: [
              new Paragraph({
                alignment: AlignmentType.CENTER,
                children: [
                  new TextRun({ text: "第 ", size: 18, color: "64748B" }),
                  new TextRun({ children: [PageNumber.CURRENT], size: 18, color: "64748B" }),
                  new TextRun({ text: " 页 / 共 ", size: 18, color: "64748B" }),
                  new TextRun({ children: [PageNumber.TOTAL_PAGES], size: 18, color: "64748B" }),
                  new TextRun({ text: " 页", size: 18, color: "64748B" }),
                ],
              }),
            ],
          }),
        },
        children: [...coverParagraphs, ...tocParagraphs, ...bodyChildren],
      },
    ],
  });

  return Buffer.from(await Packer.toBuffer(wordDoc));
}

/**
 * 构建费用预算 Excel (.xlsx) Buffer
 */
export function buildBudgetExcelBuffer(project: Project, settings: AppSettings): Buffer {
  const budget: BudgetSheet = project.budget || {
    items: [],
    total: 0,
    perPerson: 0,
    userBudgetTotal: 0,
    userBudgetPerPerson: 0,
    diff: 0,
    suggestions: [],
  };

  const headcount = (project.form.studentCount || 0) + (project.form.teacherCount || 0);
  const aoa: Array<Array<string | number>> = [
    [`${project.name} — 研学经费预算核算表`],
    [
      settings.orgName?.trim() ? `编制机构：${settings.orgName.trim()}` : "",
      "",
      `学校：${project.form.schoolName}`,
      `总人数：${headcount}人（${project.form.studentCount}生+${project.form.teacherCount}师）`,
      `日期：${project.form.startDate} 至 ${project.form.endDate}`,
    ],
    [],
    ["序号", "费用类别", "明细项目名称", "单价(元)", "数量", "单位", "小计(元)", "报价来源", "说明备注"],
    ...budget.items.map((it, idx) => [
      idx + 1,
      it.category,
      it.name,
      it.unitPrice,
      it.quantity,
      it.unit,
      it.subtotal,
      it.priceSource === "supplier" ? "已确认报价" : "行业参考测算",
      it.note,
    ]),
    [],
    ["", "预算总计(元)", budget.total, "", "折合人均(元/人)", budget.perPerson, "", "", ""],
    ["", "客户目标预算(元)", budget.userBudgetTotal, "", "预算差额(元)", budget.diff, budget.diff > 0 ? "超支预警" : "预算可控", "", ""],
  ];

  const wb = XLSX.utils.book_new();
  const ws = XLSX.utils.aoa_to_sheet(aoa);
  ws["!cols"] = [
    { wch: 6 },
    { wch: 16 },
    { wch: 42 },
    { wch: 12 },
    { wch: 10 },
    { wch: 8 },
    { wch: 14 },
    { wch: 16 },
    { wch: 36 },
  ];
  XLSX.utils.book_append_sheet(wb, ws, "研学经费预算表");

  if (budget.suggestions.length > 0) {
    const sugSheet = XLSX.utils.aoa_to_sheet([
      ["建议类型", "优化措施内容", "预计金额影响(元)"],
      ...budget.suggestions.map((s) => [s.type, s.content, s.impact]),
    ]);
    sugSheet["!cols"] = [{ wch: 12 }, { wch: 64 }, { wch: 20 }];
    XLSX.utils.book_append_sheet(wb, sugSheet, "降本提质建议");
  }

  return Buffer.from(XLSX.write(wb, { type: "buffer", bookType: "xlsx" }));
}

/**
 * 清理单行 Markdown 语法，供 PPT 幻灯片展示
 */
function stripMarkdownInline(raw: string): string {
  return raw
    .replace(/\*\*(.*?)\*\*/g, "$1")
    .replace(/`([^`]+)`/g, "$1")
    .replace(/^>\s*/, "")
    .replace(/^[-*]\s+/, "")
    .replace(/^\[\s*[xX ]?\s*\]\s*/, "")
    .trim();
}

/**
 * 从 Markdown 文本中提取表格行与要点列表，便于 PPT 分块排版
 */
function parseSectionForSlide(md: string): {
  bullets: Array<{ text: string; isHeading?: boolean }>;
  tables: string[][][];
} {
  const lines = md.split("\n");
  const bullets: Array<{ text: string; isHeading?: boolean }> = [];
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
      bullets.push({ text: stripMarkdownInline(trimmed.replace(/^###\s+/, "")), isHeading: true });
    } else {
      const cleaned = stripMarkdownInline(trimmed);
      if (cleaned) bullets.push({ text: cleaned, isHeading: false });
    }
    i++;
  }

  return { bullets, tables };
}

/**
 * 构建 16:9 宽屏演示文稿 PowerPoint (.pptx) Buffer（含封面、目录、原生表格页、要点页与封底）
 */
export async function buildStudyDocumentPptx(params: {
  doc: StudyDocument;
  project: Project;
  settings: AppSettings;
  subtitle: string;
  pageLayout?: PageLayoutMode;
}): Promise<Buffer> {
  const { doc, project, settings, subtitle, pageLayout = "landscape_16_9" } = params;
  const layoutSpec = getPageLayoutSpec(pageLayout);
  const f = project.form;
  const pptx = new PptxGenJS();
  if (layoutSpec.isPortrait) {
    pptx.defineLayout({ name: layoutSpec.pptxLayoutName, width: layoutSpec.widthIn, height: layoutSpec.heightIn });
    pptx.layout = layoutSpec.pptxLayoutName;
  } else {
    pptx.layout = "LAYOUT_WIDE"; // 13.33 x 7.5 inches
  }
  pptx.author = settings.orgName || "研学Agent";
  pptx.title = doc.title;

  const FONT = "Microsoft YaHei";
  const PRIMARY = "2563EB";
  const NAVY = "1E3A8A";
  const EMERALD = "10B981";
  const SLATE_DARK = "0F172A";
  const SLATE_TEXT = "334155";
  const SLATE_MUTED = "64748B";
  const BG_LIGHT = "F8FAFC";

  // ==================== 1. 封面页 ====================
  const cover = pptx.addSlide();
  cover.background = { color: "FFFFFF" };
  // 左侧深蓝装饰竖条
  cover.addShape(pptx.ShapeType.rect, { x: 0, y: 0, w: 0.45, h: 7.5, fill: { color: PRIMARY } });
  cover.addShape(pptx.ShapeType.rect, { x: 0.45, y: 0, w: 0.12, h: 7.5, fill: { color: "93C5FD" } });
  // 右上淡蓝装饰块
  cover.addShape(pptx.ShapeType.rect, { x: 9.2, y: 0, w: 4.13, h: 7.5, fill: { color: "EFF6FF" } });

  if (settings.orgName?.trim()) {
    cover.addText(settings.orgName.trim(), {
      x: 1.0,
      y: 1.15,
      w: 7.8,
      h: 0.45,
      fontSize: 15,
      bold: true,
      color: PRIMARY,
      fontFace: FONT,
    });
  }

  cover.addText(project.name || doc.title, {
    x: 1.0,
    y: 1.85,
    w: 7.9,
    h: 1.6,
    fontSize: 34,
    bold: true,
    color: SLATE_DARK,
    fontFace: FONT,
    valign: "middle",
  });

  cover.addText(subtitle, {
    x: 1.0,
    y: 3.55,
    w: 7.5,
    h: 0.55,
    fontSize: 18,
    color: SLATE_MUTED,
    fontFace: FONT,
  });

  // 右侧项目关键参数卡片
  const metaCards = [
    { label: "主办学校", val: `${f.schoolName || "待定学校"}（${f.grades.join("、") || "-"}）` },
    { label: "团组规模", val: `学生 ${f.studentCount} 人 + 带队教师 ${f.teacherCount} 人` },
    { label: "研学路线", val: `${f.departure || "本地"} → ${f.destination || "目的地"}（${f.days}天）` },
    { label: "出行日期", val: `${f.startDate || "-"} 至 ${f.endDate || "-"}` },
  ];

  metaCards.forEach((mc, idx) => {
    const cy = 1.45 + idx * 1.15;
    cover.addShape(pptx.ShapeType.roundRect, {
      x: 9.55,
      y: cy,
      w: 3.35,
      h: 0.92,
      fill: { color: "FFFFFF" },
      line: { color: "DBEAFE", width: 1 },
      rectRadius: 0.08,
    });
    cover.addText(mc.label, {
      x: 9.75,
      y: cy + 0.1,
      w: 2.95,
      h: 0.25,
      fontSize: 10,
      bold: true,
      color: PRIMARY,
      fontFace: FONT,
    });
    cover.addText(mc.val, {
      x: 9.75,
      y: cy + 0.38,
      w: 2.95,
      h: 0.42,
      fontSize: 12,
      bold: true,
      color: SLATE_DARK,
      fontFace: FONT,
    });
  });

  if (settings.orgQualification?.trim()) {
    cover.addText(`资质备案：${settings.orgQualification.trim()}`, {
      x: 1.0,
      y: 6.65,
      w: 7.8,
      h: 0.35,
      fontSize: 11,
      color: SLATE_MUTED,
      fontFace: FONT,
    });
  }

  const validSections = doc.sections.filter((s) => s.content.trim().length > 0);
  const isDefaultProposalPpt =
    /方案/.test(subtitle) && !(project.exportPreferences?.proposalStructureOverride || "").trim();

  // ==================== 2. 页眉页脚辅助方法 ====================
  let pageNo = 2;
  const addChrome = (slide: PptxGenJS.Slide, titleText: string) => {
    slide.background = { color: "FFFFFF" };
    slide.addShape(pptx.ShapeType.rect, { x: 0, y: 0, w: 13.33, h: 0.82, fill: { color: BG_LIGHT } });
    slide.addShape(pptx.ShapeType.rect, { x: 0.55, y: 0.22, w: 0.1, h: 0.38, fill: { color: PRIMARY } });
    slide.addText(titleText, {
      x: 0.78,
      y: 0.18,
      w: 9.2,
      h: 0.46,
      fontSize: 19,
      bold: true,
      color: NAVY,
      fontFace: FONT,
      valign: "middle",
    });
    slide.addText(settings.orgName, {
      x: 9.8,
      y: 0.22,
      w: 2.95,
      h: 0.36,
      fontSize: 10.5,
      color: SLATE_MUTED,
      align: "right",
      valign: "middle",
      fontFace: FONT,
    });
    slide.addShape(pptx.ShapeType.line, {
      x: 0.55,
      y: 7.05,
      w: 12.23,
      h: 0,
      line: { color: "E2E8F0", width: 0.75 },
    });
    slide.addText(`${project.name}  |  ${subtitle}`, {
      x: 0.55,
      y: 7.1,
      w: 9,
      h: 0.3,
      fontSize: 9.5,
      color: SLATE_MUTED,
      fontFace: FONT,
    });
    slide.addText(`${pageNo}`, {
      x: 11.8,
      y: 7.1,
      w: 0.98,
      h: 0.3,
      fontSize: 10,
      bold: true,
      color: PRIMARY,
      align: "right",
      fontFace: FONT,
    });
    pageNo++;
  };

  if (isDefaultProposalPpt && project.plan && project.plan.itinerary.some((d) => d.checked)) {
    // 🔒 后台写死的《研学方案 PPT》默认四段式结构：
    // 1. 首页封面（已生成）→ 2. 课程背景与项目概览 → 3. 具体安排（多日按天讲 / 一日按小时或活动讲）→ 4. 总结与收尾
    const checkedDays = project.plan.itinerary.filter((d) => d.checked);
    const checkedObjs = project.plan.objectives.filter((o) => o.checked);
    const checkedCourses = project.plan.courseModules.filter((c) => c.checked);
    const totalDays = Math.max(1, f.days || checkedDays.length);

    // P2: 课程背景与项目概览
    const bgSlide = pptx.addSlide();
    addChrome(bgSlide, `课程背景与研学主线 · ${f.destination || "目的地"}${effectiveTheme(f) || "主题"}研学`);
    bgSlide.addShape(pptx.ShapeType.roundRect, {
      x: 0.55,
      y: 1.05,
      w: 12.23,
      h: 1.3,
      fill: { color: "EFF6FF" },
      line: { color: "BFDBFE", width: 1 },
      rectRadius: 0.1,
    });
    bgSlide.addText(project.plan.summary.positioning || `${project.name} 课程背景与育人定位`, {
      x: 0.85,
      y: 1.18,
      w: 11.63,
      h: 1.05,
      fontSize: 13.5,
      color: NAVY,
      fontFace: FONT,
      valign: "middle",
    });

    const cards = (checkedObjs.length > 0 ? checkedObjs : checkedCourses.map((c) => ({ dimension: c.subjects.join("/"), content: `${c.name}：${c.output}` }))).slice(0, 3);
    cards.forEach((item, idx) => {
      const cx = 0.55 + idx * 4.18;
      bgSlide.addShape(pptx.ShapeType.roundRect, {
        x: cx,
        y: 2.65,
        w: 3.88,
        h: 4.05,
        fill: { color: BG_LIGHT },
        line: { color: "E2E8F0", width: 1 },
        rectRadius: 0.1,
      });
      bgSlide.addText(`0${idx + 1}  ${item.dimension}`, {
        x: cx + 0.25,
        y: 2.88,
        w: 3.38,
        h: 0.45,
        fontSize: 15,
        bold: true,
        color: PRIMARY,
        fontFace: FONT,
      });
      bgSlide.addText(item.content, {
        x: cx + 0.25,
        y: 3.48,
        w: 3.38,
        h: 2.95,
        fontSize: 12.5,
        color: SLATE_TEXT,
        fontFace: FONT,
        valign: "top",
      });
    });

    // P3: 行程总览
    const ovSlide = pptx.addSlide();
    addChrome(
      ovSlide,
      totalDays === 1 ? "一日行程总览 · 全天活动节奏一眼看清" : `${totalDays}日研学行程总览 · 路线节奏一眼看清`
    );
    const ovRows: PptxGenJS.TableRow[] = [
      ["日程/时段", "主题与核心站点", "核心体验安排"].map((h) => ({
        text: h,
        options: { bold: true, fill: { color: "EFF6FF" }, color: NAVY, fontSize: 11, fontFace: FONT },
      })),
      ...checkedDays.slice(0, 7).map((d, idx) => [
        {
          text: `Day ${d.day}\n${d.date || ""}`,
          options: { bold: true, fill: { color: idx % 2 === 1 ? BG_LIGHT : "FFFFFF" }, color: PRIMARY, fontSize: 10.5, fontFace: FONT },
        },
        {
          text: d.theme,
          options: { bold: true, fill: { color: idx % 2 === 1 ? BG_LIGHT : "FFFFFF" }, color: SLATE_DARK, fontSize: 10.5, fontFace: FONT },
        },
        {
          text: `上午：${d.morning.slice(0, 48)}；下午：${d.afternoon.slice(0, 48)}`,
          options: { fill: { color: idx % 2 === 1 ? BG_LIGHT : "FFFFFF" }, color: SLATE_TEXT, fontSize: 10, fontFace: FONT },
        },
      ]),
    ];
    ovSlide.addTable(ovRows, {
      x: 0.55,
      y: 1.15,
      w: 12.23,
      colW: [1.7, 3.6, 6.93],
      border: { pt: 0.75, color: "CBD5E1" },
      margin: [0.08, 0.1, 0.08, 0.1],
    });

    // P4..N: 具体安排（一日按小时/活动站点讲；多日按天逐天讲）
    if (totalDays === 1) {
      const d1 = checkedDays[0];
      const stations = [
        { time: "上午 08:30 — 11:30", title: "第一站 · 上午主题场馆与导学探究", desc: d1.morning },
        { time: "下午 13:00 — 15:30", title: "第二站 · 下午沉浸式实践课堂", desc: d1.afternoon },
        ...(d1.evening
          ? [{ time: "下午/收官 15:30 — 17:00", title: "第三站 · 互动工坊与成果分享", desc: d1.evening }]
          : []),
      ];
      stations.forEach((st) => {
        const sSlide = pptx.addSlide();
        addChrome(sSlide, `${st.time}  |  ${st.title}`);
        sSlide.addShape(pptx.ShapeType.roundRect, {
          x: 0.55,
          y: 1.18,
          w: 12.23,
          h: 5.5,
          fill: { color: BG_LIGHT },
          line: { color: "E2E8F0", width: 1 },
          rectRadius: 0.12,
        });
        sSlide.addText(st.desc, {
          x: 0.9,
          y: 1.5,
          w: 11.5,
          h: 4.8,
          fontSize: 14.5,
          color: SLATE_TEXT,
          fontFace: FONT,
          valign: "top",
        });
      });
    } else {
      for (const d of checkedDays) {
        const dSlide = pptx.addSlide();
        addChrome(dSlide, `Day ${d.day}（${d.date || ""}） · ${d.theme}`);
        const slots = [
          { tag: "上午行程与探究", body: d.morning, bg: "EFF6FF", accent: PRIMARY },
          { tag: "下午实践与体验", body: d.afternoon, bg: "ECFDF5", accent: EMERALD },
          ...(d.evening ? [{ tag: "晚间活动与复盘", body: d.evening, bg: "FFFBEB", accent: "D97706" }] : []),
        ];
        const cardH = slots.length === 3 ? 1.72 : 2.65;
        slots.forEach((slot, idx) => {
          const sy = 1.12 + idx * (cardH + 0.22);
          dSlide.addShape(pptx.ShapeType.roundRect, {
            x: 0.55,
            y: sy,
            w: 12.23,
            h: cardH,
            fill: { color: slot.bg },
            line: { color: "E2E8F0", width: 1 },
            rectRadius: 0.1,
          });
          dSlide.addText(slot.tag, {
            x: 0.82,
            y: sy + 0.14,
            w: 3.5,
            h: 0.34,
            fontSize: 13,
            bold: true,
            color: slot.accent,
            fontFace: FONT,
          });
          dSlide.addText(slot.body, {
            x: 0.82,
            y: sy + 0.52,
            w: 11.7,
            h: cardH - 0.66,
            fontSize: 12.5,
            color: SLATE_TEXT,
            fontFace: FONT,
            valign: "top",
          });
        });
      }
    }

    // 倒数第二页：研学收获总结与服务费用概要
    const sumSlide = pptx.addSlide();
    addChrome(sumSlide, "研学收获总结 · 服务保障与费用概要");
    const budgetText =
      project.budget && project.budget.total > 0
        ? `已核算总额 ¥${project.budget.total.toLocaleString()}（学生人均 ¥${project.budget.perPerson}，目标参考 ¥${f.budgetAmount}）`
        : `目标预算标准：${f.budgetType === "per_person" ? "学生人均" : "项目总额"} ¥${f.budgetAmount}（分项单价待实际询价确认）`;
    const summaryCards = [
      {
        title: "研学成果与收获",
        text:
          checkedCourses.length > 0
            ? checkedCourses.map((c) => `• ${c.name} → 产出：${c.output}`).join("\n")
            : "• 沉浸式主题研学实践与小组探究汇报\n• 研学成长档案与纪念证书",
      },
      {
        title: "安全与服务护航",
        text: `• 团组配置：学生 ${f.studentCount} 人 + 带队教师 ${f.teacherCount} 人\n• 餐饮：${isTeacherFreeMeal(f) ? "老师免费" : "师生全员计费"}；门票：${isTeacherFreeTicket(f) ? "老师免费" : "师生全员计费"}；交通：${f.teacherFreeTransport ? "老师大巴全免" : "合规营运大巴全程保障"}\n• 全程双人点名、食品安全留样与专业研学导师随队`,
      },
      {
        title: "透明费用概要",
        text: [`• ${budgetText}`, settings.orgName?.trim() ? `• 编制执行单位：${settings.orgName.trim()}` : ""]
          .filter(Boolean)
          .join("\n"),
      },
    ];
    summaryCards.forEach((sc, idx) => {
      const sy = 1.12 + idx * 1.94;
      sumSlide.addShape(pptx.ShapeType.roundRect, {
        x: 0.55,
        y: sy,
        w: 12.23,
        h: 1.72,
        fill: { color: BG_LIGHT },
        line: { color: "E2E8F0", width: 1 },
        rectRadius: 0.1,
      });
      sumSlide.addText(sc.title, {
        x: 0.85,
        y: sy + 0.15,
        w: 4.5,
        h: 0.35,
        fontSize: 13.5,
        bold: true,
        color: PRIMARY,
        fontFace: FONT,
      });
      sumSlide.addText(sc.text, {
        x: 0.85,
        y: sy + 0.54,
        w: 11.6,
        h: 1.06,
        fontSize: 12,
        color: SLATE_TEXT,
        fontFace: FONT,
        valign: "top",
      });
    });
  } else {
    // 非默认四段式提案（如手册 PPT 或用户在对话框自定义修改了结构）：按目录 + 逐章节渲染
    const tocSlide = pptx.addSlide();
    tocSlide.background = { color: BG_LIGHT };
    tocSlide.addShape(pptx.ShapeType.rect, { x: 0, y: 0, w: 13.33, h: 0.85, fill: { color: "FFFFFF" } });
    tocSlide.addShape(pptx.ShapeType.rect, { x: 0, y: 0.85, w: 13.33, h: 0.04, fill: { color: PRIMARY } });
    tocSlide.addText("目  录 / CONTENTS", {
      x: 0.6,
      y: 0.2,
      w: 6,
      h: 0.45,
      fontSize: 20,
      bold: true,
      color: NAVY,
      fontFace: FONT,
    });
    tocSlide.addText(settings.orgName, {
      x: 8.5,
      y: 0.25,
      w: 4.2,
      h: 0.35,
      fontSize: 11,
      color: SLATE_MUTED,
      align: "right",
      fontFace: FONT,
    });

    validSections.slice(0, 12).forEach((sec, idx) => {
      const col = idx < 6 ? 0 : 1;
      const row = idx % 6;
      const sx = 0.7 + col * 6.1;
      const sy = 1.3 + row * 0.9;

      tocSlide.addShape(pptx.ShapeType.roundRect, {
        x: sx,
        y: sy,
        w: 5.75,
        h: 0.72,
        fill: { color: "FFFFFF" },
        line: { color: "E2E8F0", width: 1 },
        rectRadius: 0.08,
      });
      tocSlide.addShape(pptx.ShapeType.roundRect, {
        x: sx + 0.16,
        y: sy + 0.16,
        w: 0.48,
        h: 0.4,
        fill: { color: "EFF6FF" },
        rectRadius: 0.06,
      });
      tocSlide.addText(String(idx + 1).padStart(2, "0"), {
        x: sx + 0.16,
        y: sy + 0.16,
        w: 0.48,
        h: 0.4,
        fontSize: 12,
        bold: true,
        color: PRIMARY,
        align: "center",
        valign: "middle",
        fontFace: FONT,
      });
      tocSlide.addText(sec.title.replace(/^##\s*/, ""), {
        x: sx + 0.8,
        y: sy + 0.15,
        w: 4.8,
        h: 0.42,
        fontSize: 13.5,
        bold: true,
        color: SLATE_DARK,
        valign: "middle",
        fontFace: FONT,
      });
    });
    pageNo = 3;

    for (const sec of validSections) {
    const cleanTitle = sec.title.replace(/^##\s*/, "");
    const { bullets, tables } = parseSectionForSlide(sec.content);

    // 若包含表格，单独生成清晰表格幻灯片（超过7行自动分页）
    if (tables.length > 0) {
      const mainTable = tables[0];
      const headerRow = mainTable[0] || [];
      const dataRows = mainTable.slice(1);
      const chunkSize = 7;
      const totalChunks = Math.max(1, Math.ceil(dataRows.length / chunkSize));

      for (let c = 0; c < totalChunks; c++) {
        const slide = pptx.addSlide();
        addChrome(slide, totalChunks > 1 ? `${cleanTitle}（${c + 1}/${totalChunks}）` : cleanTitle);

        let curY = 1.05;
        if (c === 0 && bullets.length > 0) {
          const introText = bullets
            .slice(0, 2)
            .map((b) => b.text)
            .join("  |  ");
          slide.addShape(pptx.ShapeType.roundRect, {
            x: 0.55,
            y: curY,
            w: 12.23,
            h: 0.52,
            fill: { color: "EFF6FF" },
            rectRadius: 0.06,
          });
          slide.addText(introText.slice(0, 140), {
            x: 0.75,
            y: curY + 0.06,
            w: 11.83,
            h: 0.4,
            fontSize: 11,
            color: NAVY,
            fontFace: FONT,
            valign: "middle",
          });
          curY += 0.68;
        }

        const sliceRows = dataRows.slice(c * chunkSize, (c + 1) * chunkSize);
        const colCount = Math.max(1, headerRow.length);
        const pptxRows: PptxGenJS.TableRow[] = [
          headerRow.map((cell) => ({
            text: cell,
            options: {
              bold: true,
              fill: { color: "EFF6FF" },
              color: NAVY,
              fontSize: colCount >= 7 ? 9.5 : 10.5,
              fontFace: FONT,
              valign: "middle" as const,
            },
          })),
          ...sliceRows.map((r, rIdx) =>
            Array.from({ length: colCount }).map((_, ci) => ({
              text: (r[ci] || "").slice(0, 85),
              options: {
                fill: { color: rIdx % 2 === 1 ? BG_LIGHT : "FFFFFF" },
                color: SLATE_TEXT,
                fontSize: colCount >= 7 ? 9 : 10,
                fontFace: FONT,
                valign: "middle" as const,
              },
            }))
          ),
        ];

        slide.addTable(pptxRows, {
          x: 0.55,
          y: curY,
          w: 12.23,
          border: { pt: 0.75, color: "CBD5E1" },
          margin: [0.06, 0.08, 0.06, 0.08],
        });

        // 末尾摘要要点（例如预算表下方的总计/人均结论）
        if (c === totalChunks - 1 && bullets.length > 2) {
          const footerBullets = bullets
            .slice(-3)
            .map((b) => `• ${b.text}`)
            .join("\n");
          slide.addText(footerBullets, {
            x: 0.55,
            y: 5.95,
            w: 12.23,
            h: 0.95,
            fontSize: 10.5,
            color: SLATE_DARK,
            fontFace: FONT,
            valign: "top",
          });
        }
      }
    } else {
      // 纯文字 / 要点幻灯片（每页最多 8 条，超出自动分两页，防止文字溢出）
      const perSlide = 8;
      const totalSlides = Math.max(1, Math.ceil(bullets.length / perSlide));
      for (let sIdx = 0; sIdx < totalSlides; sIdx++) {
        const slide = pptx.addSlide();
        addChrome(slide, totalSlides > 1 ? `${cleanTitle}（${sIdx + 1}/${totalSlides}）` : cleanTitle);

        const slice = bullets.slice(sIdx * perSlide, (sIdx + 1) * perSlide);
        const textItems: PptxGenJS.TextProps[] = slice.map((item) => ({
          text: item.text,
          options: item.isHeading
            ? {
                fontSize: 14.5,
                bold: true,
                color: PRIMARY,
                fontFace: FONT,
                breakLine: true,
                paraSpaceBefore: 10,
                paraSpaceAfter: 4,
              }
            : {
                fontSize: 12.5,
                color: SLATE_TEXT,
                fontFace: FONT,
                bullet: { code: "2022" },
                breakLine: true,
                paraSpaceBefore: 4,
                paraSpaceAfter: 6,
              },
        }));

        if (textItems.length > 0) {
          slide.addShape(pptx.ShapeType.roundRect, {
            x: 0.55,
            y: 1.08,
            w: 12.23,
            h: 5.72,
            fill: { color: BG_LIGHT },
            line: { color: "E2E8F0", width: 1 },
            rectRadius: 0.1,
          });
          slide.addText(textItems, {
            x: 0.85,
            y: 1.28,
            w: 11.63,
            h: 5.35,
            valign: "top",
          });
        }
      }
    }
    }
  }

  // ==================== 4. 封底页 ====================
  const endSlide = pptx.addSlide();
  endSlide.background = { color: NAVY };
  endSlide.addShape(pptx.ShapeType.rect, { x: 0, y: 6.95, w: 13.33, h: 0.55, fill: { color: PRIMARY } });
  endSlide.addText("感谢聆听 · 敬请各位领导与家长指导", {
    x: 1,
    y: 2.35,
    w: 11.33,
    h: 0.9,
    fontSize: 32,
    bold: true,
    color: "FFFFFF",
    align: "center",
    fontFace: FONT,
  });
  endSlide.addText("安全第一  ·  研有所思  ·  学有所获  ·  行有所成", {
    x: 1,
    y: 3.4,
    w: 11.33,
    h: 0.5,
    fontSize: 16,
    color: "93C5FD",
    align: "center",
    fontFace: FONT,
  });
  const endFooterText = [
    settings.orgName?.trim(),
    settings.contactPhone?.trim() ? `应急服务热线：${settings.contactPhone.trim()}` : "",
  ]
    .filter(Boolean)
    .join("   |   ");
  if (endFooterText) {
    endSlide.addText(endFooterText, {
      x: 1,
      y: 4.5,
      w: 11.33,
      h: 0.45,
      fontSize: 13,
      color: "E2E8F0",
      align: "center",
      fontFace: FONT,
    });
  }
  // 点缀绿色徽章线
  endSlide.addShape(pptx.ShapeType.rect, { x: 5.66, y: 4.15, w: 2.0, h: 0.06, fill: { color: EMERALD } });

  const out = (await pptx.write({ outputType: "nodebuffer" })) as Buffer;
  return Buffer.from(out);
}

/**
 * 构建带项目元信息的 Markdown (.md) 文本 Buffer
 */
export function buildStudyDocumentMarkdown(params: {
  doc: StudyDocument;
  project: Project;
  settings: AppSettings;
  subtitle: string;
}): Buffer {
  const { doc, project, settings, subtitle } = params;
  const f = project.form;
  const header = [
    `# ${doc.title}`,
    "",
    `> **文档类型**：${subtitle}  `,
    `> **主办学校**：${f.schoolName || "-"}（${f.grades.join("、") || "-"}）  `,
    `> **参与人数**：学生 ${f.studentCount} 人 + 带队教师 ${f.teacherCount} 人  `,
    `> **研学路线**：${f.departure || "-"} → ${f.destination || "-"}（${f.startDate} 至 ${f.endDate}，共 ${f.days} 天）  `,
    settings.orgName?.trim() || settings.orgQualification?.trim()
      ? `> **编制单位**：${[
          settings.orgName?.trim(),
          settings.orgQualification?.trim() ? `（${settings.orgQualification.trim()}）` : "",
        ]
          .filter(Boolean)
          .join("")}`
      : "",
    "",
    "---",
    "",
  ].join("\n");

  const body = doc.sections.map((s) => s.content.trim()).filter(Boolean).join("\n\n---\n\n");
  return Buffer.from(header + body, "utf-8");
}

/**
 * 一键打包全部交付物为 ZIP Buffer（严格按用户在方案/手册中勾选的 Word / PPT / Markdown 格式打包）
 */
export class MissingDeliverableError extends Error {}

export async function buildProjectAllZipBuffer(project: Project, settings: AppSettings): Promise<Buffer> {
  const zip = new JSZip();
  const safeName = (project.name || "研学项目").replace(/[\\/:*?"<>|]/g, "_");
  // 允许用户把任一组格式全部取消勾选（[] 代表本次不打包该类文档，绝不强制回退默认！）
  const propFormats: ExportDocFormat[] = Array.isArray(project.exportPreferences?.proposalFormats)
    ? project.exportPreferences.proposalFormats
    : ["docx", "pptx"];
  const hbFormats: ExportDocFormat[] = Array.isArray(project.exportPreferences?.handbookFormats)
    ? project.exportPreferences.handbookFormats
    : ["docx", "pptx"];

  const proposalLayout = project.exportPreferences?.proposalPageLayout || "landscape_16_9";
  const handbookLayout = project.exportPreferences?.handbookPageLayout || "portrait_a4";
  let addedVectorPrintMaster = false;
  const missing: string[] = [];
  const verify = (prefix: string, label: string, formats: ExportDocFormat[]) => {
    const files = Object.keys(zip.files).filter(name => name.startsWith(prefix));
    for (const fmt of formats) {
      if (!files.some(name => name.toLowerCase().endsWith(`.${fmt}`))) missing.push(`${label} ${fmt.toUpperCase()}`);
    }
  };

  // 1. 研学方案：优先打包 WorkBuddy 精排真实原文件，缺失时按结构化文档生成
  if (propFormats.length > 0) {
    const wbPropAny = await findBestWorkBuddyArtifact({ project, target: "proposal" });
    const propDoc =
      project.proposal ||
      (wbPropAny ? buildStudyDocFromWorkBuddyArtifact(wbPropAny.artifact, `${project.name} 研学方案`) : null);

    if (propFormats.includes("docx")) {
      const wbDocx = await readBestWorkBuddyArtifactBuffer({ project, target: "proposal", format: "docx" });
      if (wbDocx) {
        zip.file(`01_${wbDocx.fileName}`, wbDocx.buffer);
      } else if (propDoc) {
        const propDocx = await buildStudyDocumentDocx({
          doc: propDoc,
          project,
          settings,
          subtitle: "研学旅行项目实施方案",
          pageLayout: proposalLayout,
        });
        zip.file(`01_${safeName}_研学方案.docx`, propDocx);
      }
    }
    if (propFormats.includes("pptx")) {
      const wbPptx = await readBestWorkBuddyArtifactBuffer({ project, target: "proposal", format: "pptx" });
      if (wbPptx) {
        zip.file(`01_${wbPptx.fileName}`, wbPptx.buffer);
      } else if (propDoc) {
        const propPptx = await buildStudyDocumentPptx({
          doc: propDoc,
          project,
          settings,
          subtitle: "研学旅行实施方案汇报 PPT",
          pageLayout: proposalLayout,
        });
        zip.file(`01_${safeName}_研学方案汇报.pptx`, propPptx);
      }
    }
    if (propFormats.includes("pdf")) {
      const wbPdf = await readBestWorkBuddyArtifactBuffer({ project, target: "proposal", format: "pdf" });
      if (wbPdf) {
        zip.file(`01_${wbPdf.fileName}`, wbPdf.buffer);
      }
    }
    if (propFormats.includes("md")) {
      const wbMd = await readBestWorkBuddyArtifactBuffer({ project, target: "proposal", format: "md" });
      if (wbMd) {
        zip.file(`01_${wbMd.fileName}`, wbMd.buffer);
      } else if (propDoc) {
        const propMd = buildStudyDocumentMarkdown({
          doc: propDoc,
          project,
          settings,
          subtitle: "研学旅行项目实施方案",
        });
        zip.file(`01_${safeName}_研学方案.md`, propMd);
      }
    }
  }

  verify("01_", "研学方案", propFormats);
  // 2. 研学手册（学生版 & 教师版）：优先打包 WorkBuddy 真实精排原文件
  if (hbFormats.length > 0) {
    const wbStuAny = await findBestWorkBuddyArtifact({ project, target: "handbook_student" });
    const stuDoc =
      project.handbooks.student ||
      (wbStuAny ? buildStudyDocFromWorkBuddyArtifact(wbStuAny.artifact, `${project.name} 研学手册`) : null);

    if (stuDoc || wbStuAny) {
      if (hbFormats.includes("docx")) {
        const wbDocx = await readBestWorkBuddyArtifactBuffer({
          project,
          target: "handbook_student",
          format: "docx",
        });
        if (wbDocx) {
          zip.file(`02_${wbDocx.fileName}`, wbDocx.buffer);
        } else if (stuDoc) {
          const stuDocx = await buildStudyDocumentDocx({
            doc: stuDoc,
            project,
            settings,
            subtitle: "研学实践手册（学生版）",
            pageLayout: handbookLayout,
          });
          zip.file(`02_${safeName}_研学手册_学生版.docx`, stuDocx);
        }
      }
      if (hbFormats.includes("pptx")) {
        const wbPptx = await readBestWorkBuddyArtifactBuffer({
          project,
          target: "handbook_student",
          format: "pptx",
        });
        if (wbPptx) {
          zip.file(`02_${wbPptx.fileName}`, wbPptx.buffer);
        } else if (stuDoc) {
          const stuPptx = await buildStudyDocumentPptx({
            doc: stuDoc,
            project,
            settings,
            subtitle: "学生行前宣讲与任务手册 PPT",
            pageLayout: handbookLayout,
          });
          zip.file(`02_${safeName}_研学手册_学生版.pptx`, stuPptx);
        }
        if (stuDoc) {
          const stuVectorPptx = await buildVectorPrintHandbookPptx({
            doc: stuDoc,
            project,
            settings,
            subtitle: "研学实践手册（学生版）印刷矢量版",
            pageLayout: handbookLayout,
          });
          zip.file(`98_备用纯矢量母版_${safeName}_研学手册_学生版.pptx`, stuVectorPptx);
          addedVectorPrintMaster = true;
        }
      }
      if (hbFormats.includes("pdf")) {
        const wbPdf = await readBestWorkBuddyArtifactBuffer({
          project,
          target: "handbook_student",
          format: "pdf",
        });
        if (wbPdf) {
          zip.file(`02_${wbPdf.fileName}`, wbPdf.buffer);
        }
      }
      if (hbFormats.includes("md")) {
        const wbMd = await readBestWorkBuddyArtifactBuffer({
          project,
          target: "handbook_student",
          format: "md",
        });
        if (wbMd) {
          zip.file(`02_${wbMd.fileName}`, wbMd.buffer);
        } else if (stuDoc) {
          const stuMd = buildStudyDocumentMarkdown({
            doc: stuDoc,
            project,
            settings,
            subtitle: "研学实践手册（学生版）",
          });
          zip.file(`02_${safeName}_研学手册_学生版.md`, stuMd);
        }
      }
    }

    const wbTeaAny = await findBestWorkBuddyArtifact({ project, target: "handbook_teacher" });
    const teaDoc =
      project.handbooks.teacher ||
      (wbTeaAny ? buildStudyDocFromWorkBuddyArtifact(wbTeaAny.artifact, `${project.name} 教师带队手册`) : null);

    if (teaDoc || wbTeaAny) {
      if (hbFormats.includes("docx")) {
        const wbDocx = await readBestWorkBuddyArtifactBuffer({
          project,
          target: "handbook_teacher",
          format: "docx",
        });
        if (wbDocx) {
          zip.file(`03_${wbDocx.fileName}`, wbDocx.buffer);
        } else if (teaDoc) {
          const teaDocx = await buildStudyDocumentDocx({
            doc: teaDoc,
            project,
            settings,
            subtitle: "研学带队执行手册（教师版）",
          });
          zip.file(`03_${safeName}_研学手册_教师版.docx`, teaDocx);
        }
      }
      if (hbFormats.includes("pptx")) {
        const wbPptx = await readBestWorkBuddyArtifactBuffer({
          project,
          target: "handbook_teacher",
          format: "pptx",
        });
        if (wbPptx) {
          zip.file(`03_${wbPptx.fileName}`, wbPptx.buffer);
        } else if (teaDoc) {
          const teaPptx = await buildStudyDocumentPptx({
            doc: teaDoc,
            project,
            settings,
            subtitle: "教师带队执行培训手册 PPT",
          });
          zip.file(`03_${safeName}_研学手册_教师版.pptx`, teaPptx);
        }
        if (teaDoc) {
          const teaVectorPptx = await buildVectorPrintHandbookPptx({
            doc: teaDoc,
            project,
            settings,
            subtitle: "研学带队执行手册（教师版）印刷矢量版",
            pageLayout: handbookLayout,
          });
          zip.file(`98_备用纯矢量母版_${safeName}_研学手册_教师版.pptx`, teaVectorPptx);
          addedVectorPrintMaster = true;
        }
      }
      if (hbFormats.includes("pdf")) {
        const wbPdf = await readBestWorkBuddyArtifactBuffer({
          project,
          target: "handbook_teacher",
          format: "pdf",
        });
        if (wbPdf) {
          zip.file(`03_${wbPdf.fileName}`, wbPdf.buffer);
        }
      }
      if (hbFormats.includes("md")) {
        const wbMd = await readBestWorkBuddyArtifactBuffer({
          project,
          target: "handbook_teacher",
          format: "md",
        });
        if (wbMd) {
          zip.file(`03_${wbMd.fileName}`, wbMd.buffer);
        } else if (teaDoc) {
          const teaMd = buildStudyDocumentMarkdown({
            doc: teaDoc,
            project,
            settings,
            subtitle: "研学带队执行手册（教师版）",
          });
          zip.file(`03_${safeName}_研学手册_教师版.md`, teaMd);
        }
      }
    }
    const mode = project.handbooks.selectedMode;
    const expectStudent = stuDoc || wbStuAny || mode === "both" || mode === "student";
    const expectTeacher = teaDoc || wbTeaAny || mode === "both" || mode === "teacher";
    if (expectStudent) verify("02_", "学生版手册", hbFormats);
    if (expectTeacher) verify("03_", "教师版手册", hbFormats);
    if (!expectStudent && !expectTeacher) missing.push(...hbFormats.map(fmt => `研学手册 ${fmt.toUpperCase()}`));
  }
  if (missing.length) throw new MissingDeliverableError(`缺少交付文件：${missing.join("、")}。请先生成对应成品，或取消勾选缺少的格式。`);

  const xlsxBuf = buildBudgetExcelBuffer(project, settings);
  zip.file(`04_${safeName}_费用预算核算表.xlsx`, xlsxBuf);

  const versions = project.review ? await reviewVersions(project, settings) : null;
  if (project.review && versions && project.review.inputVersion === versions.inputVersion &&
      project.review.artifactsVersion === versions.artifactsVersion) {
    const reportMd = [
      `# 《${project.name}》Reflection 质检校验报告`,
      `- 校验时间：${project.review.checkedAt}`,
      `- 综合评分：**${project.review.score} / 100**（${project.review.passed ? "✅ 审核通过" : "⚠️ 待关注"}）`,
      `- 结论摘要：${project.review.summary}`,
      "",
      "## 逐项审查明细",
      ...project.review.issues.map(
        (iss, idx) =>
          `${idx + 1}. **[${iss.dimension} | ${iss.level.toUpperCase()}]**（位置：${iss.location}）\n   - 问题：${iss.problem}\n   - 建议修复：${iss.fix}${iss.fixed ? "（已自动修复✓）" : ""}`
      ),
    ].join("\n");
    zip.file(`05_${safeName}_质检校验报告.md`, reportMd);
  }

  if (addedVectorPrintMaster) {
    zip.file(
      "印刷制作说明_请交广告公司.txt",
      [
        "研学手册印刷制作说明",
        "",
        "1. 正式美观版手册通常采用「高清场景图 + 可编辑矢量文字/表格/线条」的混合印刷路线：照片与写实场景本质上属于位图，不要求强行矢量描摹；文字、表格、图标和信息组件应保持清晰可编辑。",
        "2. 文件名含「印刷矢量版」的 PPTX 采用 PowerPoint 原生形状、线条、表格与可编辑文字绘制，不使用整页位图背景，可作为纯矢量备用印前母版或改稿底版。",
        "3. 请广告公司优先检查实际交付版面的有效分辨率、字体嵌入与转曲；如需 AI/PS/PDF 制作，请先导出 PDF，再在 Illustrator 或 Acrobat 中检查。",
        "4. 屏幕文件使用 RGB 色彩。正式印刷前请按印厂要求转换为 CMYK，并统一检查黑色文字是否为单黑。",
        "5. 版面已预留安全边距；若需裁切到边，请由广告公司按成品尺寸外加 3mm 出血重新输出。",
        "6. 若必须替换为实拍照片，请使用 300dpi 以上原始照片，并保持等比裁剪，严禁拉伸变形或将低清 AI 图作为整页背景。",
      ].join("\n")
    );
  }

  const out = await zip.generateAsync({ type: "nodebuffer" });
  return Buffer.from(out);
}

import fs from "fs/promises";
import os from "os";
import path from "path";
import crypto from "crypto";
import { ChildProcess, execFile, spawn } from "child_process";
import { promisify } from "util";
import { AppSettings, PageLayoutMode, Project, effectiveTheme, isTeacherFreeMeal, isTeacherFreeTicket } from "@/types/project";
import { artifactBelongsToProject } from "./artifactMatch";
import { deliveryTargets } from "./artifactWriter.cjs";
import {
  WorkBuddyArtifact,
  WorkBuddyFileFormat,
  WorkBuddyDispatchJob,
  WorkBuddyDispatchMode,
  WorkBuddyDispatchTarget,
  WorkBuddyTarget,
} from "@/types/workbuddy";
import {
  exportProjectContextForWorkBuddy,
  invalidateWorkBuddySnapshotCache,
  saveWorkBuddyArtifact,
  scanWorkBuddyInbox,
} from "./bridge";
import {
  describeDispatchTarget,
  detectWorkBuddyCli,
  getWorkBuddyPaths,
  updateDispatchJobStatus,
  upsertDispatchJob,
} from "./jobs";
import {
  createWmaSession,
  resolveWmaConfig,
  runWmaGenerationInBackground,
  validateWmaConfig,
} from "./enterpriseWma";
import { MaterializedReferencePack, materializeRagReferences } from "@/lib/rag/referenceExtractor";
import { smoothAllScrimsInPptxFile } from "./pptxScrimSmoother";
import {
  GeneratedVisualAsset,
  generateProjectVisualPack,
  resolveImageGenConfig,
} from "@/lib/image/nyroImageClient";
import {
  HANDBOOK_NO_PRICE_NO_SUPPLIER_RULE,
  userExplicitlyRequestedHandbookPriceOrSupplier,
} from "./slideEditUtils";
import {
  buildLockedProposalPptSlidePlan,
  buildLockedProposalPptStructureLines,
  getActiveProposalStructureOverride,
  isProposalPptMode,
  resolveLockedPptPalette,
} from "./proposalPptStructure";
import { getPageLayoutSpec, pageLayoutLabel } from "@/lib/export/pageLayout";
import { NATURAL_COPYWRITING_RULES } from "@/lib/agent/prompts/copywriting";

const execFileAsync = promisify(execFile);

// 跨热重载追踪活跃的 CLI 子进程、完整后台管线与取消标记，防止 reconcile 提前误判完成
const globalForCli = globalThis as unknown as {
  __wbActiveCliProcs?: Map<string, ChildProcess>;
  __wbActivePipelineJobIds?: Set<string>;
  __wbCancelledJobs?: Set<string>;
};
const activeCliProcs =
  globalForCli.__wbActiveCliProcs || (globalForCli.__wbActiveCliProcs = new Map());
const activePipelineJobIds =
  globalForCli.__wbActivePipelineJobIds || (globalForCli.__wbActivePipelineJobIds = new Set());
const cancelledJobIds =
  globalForCli.__wbCancelledJobs || (globalForCli.__wbCancelledJobs = new Set());

export function cancelActiveCliJob(jobId?: string) {
  if (jobId) {
    cancelledJobIds.add(jobId);
    const proc = activeCliProcs.get(jobId);
    if (proc && !proc.killed) {
      try {
        proc.kill("SIGTERM");
      } catch {
        // ignore
      }
    }
    activeCliProcs.delete(jobId);
    activePipelineJobIds.delete(jobId);
    return;
  }
  for (const [id, proc] of Array.from(activeCliProcs.entries())) {
    cancelledJobIds.add(id);
    if (!proc.killed) {
      try {
        proc.kill("SIGTERM");
      } catch {
        // ignore
      }
    }
    activeCliProcs.delete(id);
    activePipelineJobIds.delete(id);
  }
  activePipelineJobIds.clear();
}

export interface DispatchRequestInput {
  project: Project;
  settings: AppSettings;
  target: WorkBuddyDispatchTarget;
  formats?: string[];
  mode?: WorkBuddyDispatchMode;
  customNote?: string;
  referenceDocIds?: string[];
  visualRemodel?: boolean;
  sourceArtifactFileName?: string;
  callbackBaseUrl?: string;
  /** 服务端会话注入的登录身份：非 admin 禁止使用机构知识库参考素材 */
  authUser?: { username: string; role: "admin" | "user" };
}

interface SourceContentPack {
  filePath: string;
  charCount: number;
  sources: string[];
}

function formatDeliverableList(formats: string[]): string {
  return formats
    .map((fmt) => {
      if (fmt === "docx") return "Word (.docx)";
      if (fmt === "pptx") return "PPT 汇报稿 (.pptx)";
      if (fmt === "pdf") return "PDF (.pdf)";
      return "Markdown (.md)";
    })
    .join("、");
}

function describePageLayout(mode: PageLayoutMode): string {
  return getPageLayoutSpec(mode).description;
}

function targetMatchesArtifact(artifactTarget: WorkBuddyTarget, dispatchTarget: WorkBuddyDispatchTarget): boolean {
  return deliveryTargets(dispatchTarget).includes(artifactTarget);
}

function userExplicitlyWantsPhotographicHandbook(project: Project, customNote?: string): boolean {
  const text = [customNote || "", ...(project.userDirectives || [])].join(" ");
  return /(实拍|照片|摄影|写实|纪实|真实场景|人物场景|活动现场图)/.test(text);
}

function userExplicitlyWantsPureVectorHandbook(project: Project, customNote?: string): boolean {
  const text = [customNote || "", ...(project.userDirectives || [])].join(" ");
  return /(纯矢量|全矢量|完全矢量|全部矢量|零位图|无位图|不要位图|不用位图|不要照片|不使用照片|纯几何插画|纯扁平插画)/.test(text);
}

function shouldPreferVectorPrintHandbook(project: Project, customNote: string | undefined, visualRemodel?: boolean): boolean {
  if (userExplicitlyWantsPhotographicHandbook(project, customNote) || visualRemodel) return false;
  return userExplicitlyWantsPureVectorHandbook(project, customNote);
}

async function extractPdfTextWithPython(pdfPath: string): Promise<string> {
  const pyCode = [
    "import sys",
    "from pypdf import PdfReader",
    "r = PdfReader(sys.argv[1])",
    "out = []",
    "for idx, page in enumerate(r.pages, 1):",
    "    txt = (page.extract_text() or '').strip()",
    "    if txt:",
    "        out.append(f'### 第 {idx} 页\\n{txt}')",
    "print('\\n\\n'.join(out))",
  ].join("\n");

  try {
    const { stdout } = await execFileAsync("python3", ["-c", pyCode, pdfPath], {
      timeout: 15_000,
      maxBuffer: 8 * 1024 * 1024,
    });
    return (stdout || "").trim();
  } catch {
    return "";
  }
}

/**
 * 提取并落盘原有完整底稿（同时汇集工作台编辑器已有全文 + 收件箱现存成品 PDF/PPTX/DOCX/MD 全文），
 * 确保视觉重塑或重新生成时 100% 保留原有业务细节、分时段行程、表格与条款，绝不丢内容！
 */
async function exportSourceContentToPreserve(params: {
  jobId: string;
  project: Project;
  target: WorkBuddyDispatchTarget;
  sourceArtifactFileName?: string;
}): Promise<SourceContentPack | null> {
  const { project, target, sourceArtifactFileName } = params;
  const { contextDir: root, inboxDir } = getWorkBuddyPaths();
  const contextDir = path.join(root, params.jobId);
  const blocks: string[] = [];
  const sources: string[] = [];
  const MAX_BLOCK_CHARS = 36_000;

  // 1. 来源 A：工作台编辑器中已生成的完整方案 / 手册内容
  if ((target === "proposal" || target === "all") && project.proposal?.sections?.length) {
    const text = project.proposal.sections
      .filter((s) => s.content?.trim())
      .map((s) => `## ${s.title}\n\n${s.content.trim()}`)
      .join("\n\n");
    if (text.length >= 120) {
      sources.push(`工作台《${project.proposal.title || "研学方案"}》（${project.proposal.sections.length}章）`);
      blocks.push(
        `## 来源 A：工作台已确认《${project.proposal.title || "研学方案"}》完整底稿\n\n${text.slice(0, MAX_BLOCK_CHARS)}`
      );
    }
  }

  if (
    (target === "handbook_student" || target === "handbook_both" || target === "all") &&
    project.handbooks?.student?.sections?.length
  ) {
    const text = project.handbooks.student.sections
      .filter((s) => s.content?.trim())
      .map((s) => `## ${s.title}\n\n${s.content.trim()}`)
      .join("\n\n---\n\n");
    if (text.length >= 120) {
      sources.push(`工作台《学生研学手册》（${project.handbooks.student.sections.length}页）`);
      blocks.push(`## 来源 A：工作台已确认《学生研学手册》完整底稿\n\n${text.slice(0, MAX_BLOCK_CHARS)}`);
    }
  }

  if (
    (target === "handbook_teacher" || target === "handbook_both") &&
    project.handbooks?.teacher?.sections?.length
  ) {
    const text = project.handbooks.teacher.sections
      .filter((s) => s.content?.trim())
      .map((s) => `## ${s.title}\n\n${s.content.trim()}`)
      .join("\n\n---\n\n");
    if (text.length >= 120) {
      sources.push(`工作台《教师带队手册》（${project.handbooks.teacher.sections.length}页）`);
      blocks.push(`## 来源 A：工作台已确认《教师带队手册》完整底稿\n\n${text.slice(0, MAX_BLOCK_CHARS)}`);
    }
  }

  // 2. 来源 B：收件箱已有成品（优先用户点击重塑的指定文件，否则选同项目/同目标最丰富的成品）
  try {
    const snap = await scanWorkBuddyInbox();
    const candidates: WorkBuddyArtifact[] = [];

    const eligible = snap.artifacts.filter(a => artifactBelongsToProject(a, project) && targetMatchesArtifact(a.target, target));
    const exact = eligible.find(a => a.fileName === sourceArtifactFileName);
    if (exact) candidates.push(exact);
    const sameProjectTarget = eligible.filter(a => a !== exact);
    for (const art of sameProjectTarget.slice(0, 2)) {
      candidates.push(art);
    }

    for (const art of candidates.slice(0, 2)) {
      let extracted = "";
      if (art.format === "pdf") {
        const fullPath = path.join(inboxDir, art.fileName);
        extracted = await extractPdfTextWithPython(fullPath);
      } else if (art.markdown && art.markdown.trim().length > 0) {
        extracted = art.markdown.trim();
      } else if (art.slides && art.slides.length > 0) {
        extracted = art.slides
          .map(
            (s) =>
              `### 第 ${s.index} 页：${s.title}\n${s.bullets.map((b) => `- ${b}`).join("\n")}`
          )
          .join("\n\n");
      }

      if (extracted.length >= 150) {
        sources.push(`收件箱现有成品「${art.fileName}」`);
        blocks.push(
          `## 来源 B：收件箱现有成品「${art.fileName}」提取原文（以下全部内容均须完整保留，不可遗漏）\n\n${extracted.slice(
            0,
            MAX_BLOCK_CHARS
          )}`
        );
      }
    }
  } catch {
    // 忽略扫描异常，不阻断主流程
  }

  if (blocks.length === 0) return null;

  await fs.mkdir(contextDir, { recursive: true });
  const filePath = path.join(contextDir, "source-content-to-preserve.md");
  const fullDoc = [
    `# 必须 100% 完整保留的原始研学底稿内容`,
    `- **项目名称**：${project.name}`,
    `- **提取来源**：${sources.join(" + ")}`,
    `- **执行铁律**：视觉重塑是升级配图、版式、配色与信息图表，绝不是删减或缩水业务内容！下方全部章节、分时段行程细节、跨学科课程表、组织师资、安全 SOP、后勤保障、供应商实名信息、分项预算与评价附件必须 100% 完整保留并优雅分页呈现。`,
    "",
    ...blocks,
  ].join("\n\n");

  await fs.writeFile(filePath, fullDoc, "utf-8");
  return {
    filePath,
    charCount: fullDoc.length,
    sources,
  };
}

function buildReferenceSectionLines(
  referencePacks: MaterializedReferencePack[],
  isLocalCli: boolean,
  activeLayout: PageLayoutMode
): string[] {
  if (!referencePacks || referencePacks.length === 0) return [];
  const lines: string[] = [
    "",
    `## 六、研学智库标杆样板参考（视觉风格、配色与模组插件复刻规范）`,
    `以下参考样板均从真实研学知识库拉取并实测提取了配色、字体、版面尺寸与功能模组。请**优先参考其视觉层次、配色体系、页面节奏与互动/版式模组插件；标题只允许借鉴信息层级，严禁模仿口号式/对仗式标题**，同时严格遵守两项底线：① **最终版面比例必须严格服从用户指定的「${describePageLayout(activeLayout)}」（若与样板原横竖版不一致，只借鉴配色与模组、绝不照搬样板原方向）**；② **正文内容、学校名、人数、日期、行程与供应商必须 100% 使用本项目真实参数，严禁照抄样板里的旧学校、旧日期或无关地名！**`,
  ];

  referencePacks.forEach((pack, idx) => {
    const paletteStr =
      pack.style.palette.length > 0
        ? pack.style.palette.slice(0, 6).map((p) => `${p.role} ${p.hex}`).join(" / ")
        : "以参考原件风格为准";
    const fontsStr = pack.style.fonts.length > 0 ? pack.style.fonts.join("、") : "清晰无衬线中文商业字体";
    const modulesStr =
      pack.style.layoutModules.length > 0 ? pack.style.layoutModules.join("；") : "标准研学章节模块";

    lines.push(
      `### 参考样板 ${idx + 1}：《${pack.title}》（${pack.format} · ${pack.pageCount} 页 · ${pack.category}）`,
      `- **实测版面与字体**：${pack.style.pageSize}（${pack.style.orientation}）｜字体：${fontsStr}${
        pack.style.fontSizes.length > 0 ? `｜字号层级：${pack.style.fontSizes.join("/")}` : ""
      }`,
      `- **实测配色方案**：${paletteStr}`,
      `- **必参考功能模组/插件**：${modulesStr}`,
      pack.style.slideStructure.length > 0
        ? `- **原样板页面节奏**：${pack.style.slideStructure.slice(0, 10).join(" → ")}`
        : "",
      isLocalCli
        ? `- **本地样板蓝本（⚡ 必须优先 Read 学习其配色、页面节奏与版式模组；标题只允许借鉴信息层级，严禁模仿口号式/对仗式标题（严禁直接读取体积庞大的二进制原件 PDF））**：\`${pack.blueprintPath}\``
        : ""
    );
  });

  return lines.filter(Boolean);
}

function buildVisualRemodelSectionLines(params: {
  visualAssets: GeneratedVisualAsset[];
  imageModel: string;
  imageWarning?: string;
  layoutMode: PageLayoutMode;
  pageCount: number;
  days: number;
  theme?: string;
  slideCount?: number;
  isLocalCli: boolean;
  visualRemodel?: boolean;
  sourceContentPack?: SourceContentPack | null;
  isLockedProposalPpt?: boolean;
  hasCustomStructureOverride?: boolean;
  isHandbookTarget?: boolean;
}): string[] {
  const {
    visualAssets,
    imageModel,
    imageWarning = "",
    layoutMode,
    pageCount,
    days,
    theme = "",
    slideCount = 0,
    isLocalCli,
    visualRemodel,
    sourceContentPack,
    isLockedProposalPpt = false,
    hasCustomStructureOverride = false,
    isHandbookTarget = false,
  } = params;
  const palette = resolveLockedPptPalette(theme);
  const layoutSpec = getPageLayoutSpec(layoutMode);
  const isLandscape = layoutSpec.isLandscape;
  const handbookPureVectorMode = isHandbookTarget && visualAssets.length === 0;
  const handbookPrintHybridMode = isHandbookTarget && visualAssets.length > 0;
  const proposalVectorFallbackMode = !isHandbookTarget && visualAssets.length === 0;
  const lines: string[] = [
    "",
    `## 七、内容保真与 ${
      handbookPureVectorMode
        ? "印刷矢量排版"
        : proposalVectorFallbackMode
        ? "定制 SVG 主题插画 × 矢量视觉组件排版"
        : handbookPrintHybridMode
        ? "高清场景配图 × 印刷混合排版"
        : `${imageModel} 全页视觉重塑`
    }规范（最高优先级，必须逐条执行！）`,
    isLockedProposalPpt && !hasCustomStructureOverride
      ? proposalVectorFallbackMode
        ? `> **本次为「研学方案 PPT 四段式标准结构 × 定制 SVG 主题插画与矢量视觉组件」模式**：严格遵循【首页封面 → 课程背景与项目概览 → 具体安排（${
            days === 1 ? "按小时时段与活动站点讲" : "按天逐天展开讲"
          }）→ 总结与收尾】。当前外部实拍生图未启用或暂不可用，**严禁生成光秃秃的纯色/纯文字素页**——必须逐页绘制贴合研学主题的定制 SVG 插画、专属图标、时间轴、路线图与数据可视化组件，保持高级杂志呼吸感并完整保留本项目所有真实细节！`
        : `> **本次为「研学方案 PPT 四段式标准结构 × ${imageModel} 全页视觉重塑」**：严格遵循【首页封面 → 课程背景与项目概览 → 具体安排（${
            days === 1 ? "按小时时段与活动站点讲" : "按天逐天展开讲"
          }）→ 总结与收尾】，做到**每一页都有专属 \`${imageModel}\` 配图（零复用、零素页）**、真正复刻知识库标杆样板的杂志呼吸感，同时完整保留本项目所有真实行程、课程活动、日期人数与预算亮点！`
      : visualRemodel
      ? proposalVectorFallbackMode
        ? `> **本次为「定制 SVG 主题插画 + 矢量视觉组件重塑 + 100% 内容完整保真」专项任务**：每一页都必须配备专属 SVG 主题插画、图标组件或数据可视化图表（严禁纯字素页），且原底稿中的核心业务细节、行程与数据必须完整保留！`
        : `> **本次为「${imageModel} 全页视觉重塑 + 100% 内容完整保真」专项任务**：每一页都要经过专属配图与杂志画报级组件重塑（零复用、零纯字素页），且原底稿中的核心业务细节、行程与数据必须完整保留！`
      : handbookPrintHybridMode
      ? `> **本次为「高清场景配图 × 可编辑矢量文字图形 + 100% 内容完整保真」印刷混合手册生成任务**：必须保留最初高质量场景配图的视觉氛围、渐变遮罩与杂志画报级审美；同时让标题、正文、表格、路线、图标全部保持可编辑矢量对象，绝不能退化成单调方块拼贴！`
      : handbookPureVectorMode
      ? `> **本次为「印刷矢量优先 + 100% 内容完整保真」手册生成任务**：每一页都要用可编辑文字、原生形状、线条、矢量图标与清晰信息组件完成杂志级排版；严禁依赖整页 AI 位图，同时完整保留原底稿核心业务细节、行程与数据！`
      : proposalVectorFallbackMode
      ? `> **高审美 + 完整信息量双达标要求（矢量插画与组件版）**：严禁做成“纯色底+纯文字”或“大段文字+单调表格”的素页！每一页都必须融合定制 SVG 主题插画、专属图标与创意可视化信息组件。`
      : `> **高审美 + 完整信息量双达标要求**：严禁做成“只有纯文字+大表格+单一红米金配色”的单调文档！必须融合下方全部 \`${imageModel}\` 全页专属配图、多元配色与创意可视化组件。`,
    "",
    `### 1. 自然中文文案红线（标题与栏目名先过关，再排版）`,
    NATURAL_COPYWRITING_RULES,
    "",
    `### 2. 业务事实保真与页面信息编排铁律`,
    `- **【零虚构场馆与时间保真铁律】严禁编造任何用户未明确点名的具体场馆、园区、博物馆、高校、企业、餐厅或酒店名称！** 若项目数据与用户要求中未指定具体场馆（且无同城已确认场馆供应商），绝不可自行脑补“北京科技园”“科技园展区”“中关村科技馆”等实体名，必须如实使用中性表述（如“目标研学场馆（待确认）”“展区”“手工活动区”“就餐区”“休息区”“报告厅（待确认）”）；所有时间节点必须 100% 沿用用户与规划清单中的精确时间，严禁擅自更改或套用样板旧时间！`,
  ];

  if (isLockedProposalPpt && !hasCustomStructureOverride) {
    if (sourceContentPack && isLocalCli) {
      lines.push(
        `- **参考已有底稿提取真实业务细节**：请先用 \`Read\` 读取 \`${sourceContentPack.filePath}\`（共 ${sourceContentPack.charCount} 字），从中完整保留本项目的所有真实行程亮点、每天/每小时参观点与课程任务、师生活动细节、真实费用总额与减免政策；**注意：请按上方写死的四段式 PPT 结构重新编排叙事，不要把旧底稿里冗长的“11章公文标书/银行开户行账号税号/附件清单”原样照搬进提案 PPT！**`
      );
    }
    lines.push(
      days === 1
        ? `- **一日研学按「小时时段 / 核心站点与活动」展开**：把全天拆成清晰的时间段与站点页（第一站 → 深度看点与观察问题 → 午间风味 → 第二站 → 实践互动 → 第三站手作/作品），每页讲透一个场景，拒绝塞成一张密密麻麻的表格！`
        : `- **多日研学按「天」逐天展开（Day 1 ~ Day ${days}）**：把全部 ${days} 天拆分成独立页面（每天 1~2 页：当日主题分时段安排 + 核心场馆/特色活动特写），完整呈现上午/下午/晚间每一个参观点、教学活动与食宿安排，**严禁把两天合挤一页！**`,
      `- **拒绝行政标书堆砌，重信息清晰与现场画面感**：用自然具体的大标题 + 信息型副标题 + 场景事实短段 + 观察问题/活动亮点卡 + 高清配图讲清研学安排，让校领导、老师和家长翻每一页都赏心悦目、一眼看懂！`
    );
  } else {
    if (sourceContentPack && isLocalCli) {
      lines.push(
        `- **必读原有完整底稿**：请先用 \`Read\` 工具完整通读原有底稿文件：\`${sourceContentPack.filePath}\`（共 ${sourceContentPack.charCount} 字，来源：${sourceContentPack.sources.join(" + ")}），完整保留全部真实业务细节、分时段行程、课程表与数据，严禁擅自删减缩水！`
      );
    } else {
      lines.push(
        `- **全量内容饱满呈现**：上述项目参数、每日行程、课程模块、真实供应商与预算数据必须完整呈现，严禁缩水遗漏！`
      );
    }
    lines.push(
      `- **拆页不删字**：每日行程独立成页（严禁把两天挤在一页），长表格自动分栏或拆上下页，绝不删行！`
    );
  }

  lines.push(
    "",
    handbookPureVectorMode
      ? `### 3. 印刷矢量视觉组件规范（零位图背景、零栅格化文字、全元素可编辑）`
      : proposalVectorFallbackMode
      ? `### 3. 定制 SVG 主题插画与矢量视觉组件规范（零空洞素页铁律！）`
      : handbookPrintHybridMode
      ? `### 3. 高清场景配图清单与印刷混合排版规范（共 ${visualAssets.length} 张专属视觉图 — 场景氛围拉满、文字矢量保真！）`
      : `### 3. ${imageModel} 真实纪实实拍多图清单（共 ${visualAssets.length} 张完全互不重复的高清实拍图 — 一页 2~3 图、零复用、零漫画风！）`
  );

  if (visualAssets.length > 0) {
    lines.push(
      `- **一页多图全覆盖铁律**：后台已通过 \`${imageModel}\` 生成 **${visualAssets.length} 张互不重复的高清场景视觉图**，且每个核心内页都配齐了 **2~3 张不同角度的视觉图**！请你按下方页面分组将全部图片真实嵌入对应版式：`,
      `  - **⚡ 严禁在 CLI 内额外调用 ImageGen / DeferExecuteTool 自己补图，也严禁逐张调用 ViewImage 耗时查图！** 全部高清图片文件已落盘在下方路径，请直接编写排版脚本；`,
      `  - **印刷级文件使用红线**：部分图片已优化为 \`.print.jpg\`（2.5 倍高质量重采样 + 300dpi 元数据），必须直接使用给定文件；严禁截图、二次压缩、降低分辨率或改用原始低清缓存图；`,
      `  - **严禁跨页复用同一张图片**，也严禁把 3 张配图缩减成只放 1 张！每页给你的 2~3 张图必须全部按该页指定的拼贴版式排进去；`,
      isLocalCli
        ? `  - **HTML/PDF 嵌入写法**：\`<img src="file://下方绝对路径" style="width:100%;height:100%;object-fit:cover;display:block;" />\`；**PPTX 嵌入写法**：\`slide.addImage({ path: "下方绝对路径", x, y, w, h, sizing: { type: "cover", w, h } })\`（严格保持 \`sizing.type = "cover"\` 绝不变形拉伸！）。`
        : `  - 请按下列页面分组嵌入全部专属视觉图：`
    );

    if (isHandbookTarget) {
      lines.push(
        `- **印刷混合制作铁律（美感与印前质量必须同时成立）**：场景图只承担照片/插画视觉氛围，严禁用图片承载标题、正文、表格或关键数据；所有标题、正文、表格、路线图、图标、渐变遮罩与装饰线条必须是可编辑文本、PPT 原生形状、CSS 矢量层或 inline SVG。`,
        `- **严禁“为矢量而矢量”导致审美倒退**：不得把高清场景图重新描摹成低幼方块、条形码楼群或简陋几何拼贴；封面可继续使用全出血高清场景图 + 柔和渐变遮罩 + 大标题的电影海报式构图，内页使用杂志风图片拼贴与矢量信息组件。`,
        `- **图文分层安全规则**：图片上如需叠加文字，必须先加一层可编辑矢量渐变/纯色遮罩或独立留白卡片，确保文字清晰；装饰元素不得遮挡正文，图片裁切必须等比 cover，严禁拉伸变形。`
      );
    }

    // 按页面编号（slideNo）分组呈现，让 CLI 一眼看清哪页放哪 2~3 张图以及用哪种拼贴版式！
    const groupedBySlide = new Map<string, GeneratedVisualAsset[]>();
    for (const asset of visualAssets) {
      const groupKey = asset.slideNo
        ? `P${String(asset.slideNo).padStart(2, "0")} · ${asset.pageRole}`
        : asset.pageRole;
      const arr = groupedBySlide.get(groupKey) || [];
      arr.push(asset);
      groupedBySlide.set(groupKey, arr);
    }

    Array.from(groupedBySlide.entries()).forEach(([groupTitle, groupAssets]) => {
      const first = groupAssets[0];
      lines.push(
        `  - **${groupTitle}**（共 ${groupAssets.length} 张视觉图${
          first.layoutArchetype ? ` · 版式：\`${first.layoutArchetype}\`` : ""
        }）`,
        `    - 版式落位规范：${first.layoutHint}`
      );
      groupAssets.forEach((a, i) => {
        const printInfo = a.printWidth && a.printHeight ? ` → 印刷优化 ${a.printWidth}×${a.printHeight}px` : "";
        lines.push(
          `    - 图 ${i + 1}【${a.photoRole || a.label}】（\`${a.size}\`${printInfo}）：\`${a.localPath}\``
        );
      });
    });
  } else {
    lines.push(
      ...(isHandbookTarget
        ? [
            `- **当前采用印刷矢量优先模式（未使用外部位图生图）**：严禁自行调用外部生图或塞入低清 PNG/JPG 背景；必须使用 PPT 原生 \`addShape/addText/addTable\`、CSS 矢量色块、inline SVG 图标/地图/流程图与可编辑文字完成全部视觉表达。若输出 PPTX，视觉元素必须可在 PowerPoint 中继续编辑；若输出 PDF/HTML，SVG 必须以矢量方式保留。`,
          ]
        : [
            `- **当前采用「定制 SVG 主题插画 + 矢量视觉组件」降级精排模式**${
              imageWarning ? `（外部实拍生图暂未就绪：${imageWarning}）` : "（当前未开启外部实拍生图）"
            }：**⛔ 绝对禁止生成“纯深色底+纯文字”或“白底+密字”的光秃秃素页！**`,
            `- **必须用工作区已安装的 \`sharp\` 批量渲染 2x 高清定制 SVG 插画与图标并嵌入（PPTX 嵌入 PNG buffer / HTML 直接内联 SVG）**：`,
            `  - 例如在 Node 脚本中用 \`const png = await sharp(Buffer.from(svgMarkup)).png().toBuffer(); slide.addImage({ data: "image/png;base64," + png.toString("base64"), x, y, w, h });\`，严禁依赖外网图片链接，也严禁在 CLI 内调用耗时外部生图工具。`,
            `- **全套每页必配专属视觉锚点（至少 1 处主题插画 / 线性图标组 / 信息图组件）**：`,
            `  1. **封面（P01）与封底（末页）**：严禁做整页光秃秃的纯深色矩形！左侧保留大标题与项目信息安全区，右侧/底部必须叠加定制的主题 SVG 矢量主视觉插画（紧扣「${theme || "研学实践"}」意象：如劳动/农耕=梯田温室、麦穗幼苗与暖阳徽章；科技=轨道卫星、芯片回路与望远镜；红色=纪念馆门廊与飘扬旗帜；自然/历史=山峦、书卷、古建飞檐）+ 柔和几何层次与装饰徽标。`,
            `  2. **项目概览 / 课程体系页**：必须配齐 **KPI 指标卡片（带专属 SVG 小图标）**、**学段/课程能力雷达或矩阵图**、以及清晰的双栏/三栏卡片布局。`,
            `  3. **行程与活动站页**：必须绘制 **横向/纵向时间轴节点带**、**每站主题 SVG 场景小插画/图标**、**观察任务卡片**与**路线流向示意**，相邻页面交替版式，拒绝重复堆文字。`,
            `  4. **随身物料 / 天气风控 / 安全保障 / 费用预算页**：必须为每项核心物料绘制对应 SVG 图标（如手册、水壶、帽子、暖手宝等）、为天气温度与风险绘制温度/盾牌仪表视觉卡、为费用明细绘制横向占比条形图或结构化明细卡。`,
            `- **图形安全区铁律**：所有 SVG 插画与矢量组件采用现代杂志扁平/微质感风格，与文字框保持清晰安全间距（绝不压字、不画低幼方块楼群、不堆砌杂乱噪点）。`,
          ])
    );
  }

  if (isHandbookTarget) {
    lines.push(
      visualAssets.length > 0
        ? `- **广告公司印前制作红线（高清场景图 × 矢量文字混合模式）**：照片/场景图可以作为高清位图嵌入，但只能承担视觉氛围，严禁承载文字；文字必须是真实可编辑文本，表格必须原生可编辑，路线、图标、渐变遮罩与装饰线条必须是矢量对象。所有图片必须使用后台给出的印刷优化文件，等比裁切、不得拉伸，避免低于 300dpi 等效清晰度的二次压缩。`
        : `- **广告公司印前制作红线**：文字必须是真实文本而不是图片；表格必须原生可编辑；插画优先矢量几何/线稿/图标化表达；任何位图只能作为局部写实照片且不得承载文字、不得拉伸、不得低于 300dpi 等效清晰度。封面主视觉优先使用矢量城市剪影、路线、罗盘、火箭/旗帜/文物/山峦等主题符号，而不是整页 AI 场景图。`,
      ...(visualAssets.length === 0
        ? [
            `- **⛔ 严禁“方块条形码城市”灾难**：禁止用 10 根以上等宽/近等宽竖矩形、密集小方块或像素块冒充城市剪影、科技感或红色主题装饰；城市剪影最多 5~7 栋建筑，必须宽窄错落、高低成组，并补充屋顶、窗格、天际线或地标细节。若无法画得有设计感，宁可不使用城市剪影。`,
            `- **主题化主视觉优先于通用楼块**：红色/历史主题封面优先使用「飘扬旗帜 + 五角星 + 纪念馆/纪念碑门廊剪影 + 少年人物剪影/路线节点」；科技主题优先使用「火箭/轨道线/芯片电路线/望远镜」；文化主题优先使用「文物轮廓/书卷/祥云/古建筑屋檐」；自然主题优先使用「山峦/叶片/溪流/太阳」。不得把所有主题都画成密集城市方块。`,
            `- **封面文字安全区铁律**：主标题、学校名、参与学段、师生规模、出行日期、研学路线、主办/承办单位等文字必须位于清晰留白区；插画只能放在右侧或底部独立视觉区，且与任何文字框外沿至少保持 5mm 间距。严禁装饰图形穿过、压住、遮挡或紧贴文字；空间不足时优先缩小/简化插画，绝不侵占文字区。`,
            `- **装饰粒子克制原则**：星星、圆点、小方块等点缀总数控制在 3~6 个，大小、透明度与位置要有节奏；严禁撒成噪点或像未清理的占位符。`,
            `- **落盘前对象级自检**：逐页检查文本框之间、文本框与装饰形状之间不得重叠；封面若出现超过 12 个相似竖条/矩形、条形码式楼群、或与文字重叠的装饰形状，必须先重绘为更简洁的主题矢量插画再交付。`,
          ]
        : [])
    );
  }

  lines.push(
    "",
    `### 4. 后台锁死的统一配色与一页多图杂志版式铁律（除非用户另有要求，严禁违背！）`,
    `- **【配色统一红线 — 彻底根治一会儿深蓝一会儿黑底的割裂感！】**：`,
    (isHandbookTarget || proposalVectorFallbackMode) && visualAssets.length === 0
      ? `  - 封面（P01）和封底（末页）可使用全出血矢量色块、定制 SVG 主题主视觉插画与柔和护眼遮罩（\`${palette.coverOverlay}\`），**所有内页（P02 至倒数第 2 页）必须 100% 统一采用温暖米白纸感底色 \`${palette.interiorBg}\`**！`
      : `  - 除封面（P01）和封底（末页）允许全出血摄影大图 + 柔和深色护眼遮罩（\`${palette.coverOverlay}\`）外，**所有内页（P02 至倒数第 2 页）必须 100% 统一采用温暖米白纸感底色 \`${palette.interiorBg}\`**！`,
    `  - **⛔ 严禁硬切涂层分界线**：在封面/头图上加护眼遮罩时，严禁叠放两块不同透明度的直角纯色半透明矩形（会在人物脸上切出刺眼横线/竖线）！若必须用 pptxgenjs，请仅放单层均匀薄罩（透明度建议≤35%），或用带透明渐变的平滑遮罩；**严禁用多根竖条/横条拼接模拟渐变——会产生条纹灾难**，系统也会在落盘后自动升级为原生 OOXML 平滑渐变。`,
    `  - **全套严格锁定单一色彩家族（${palette.themeLabel}）**：主标题与正文 \`${palette.inkPrimary}\`、辅助说明 \`${palette.inkSecondary}\`、主强调色 \`${palette.accentPrimary}\`（顶部短横线、时间段、左栏装饰细线）、次强调色 \`${palette.accentSecondary}\`（要点小圆点、编号、右栏细线）、细分隔线 \`${palette.hairlineBorder}\`；`,
    `  - **⛔ 严禁在内页出现整页深蓝/纯黑底色页！⛔ 严禁在浅色内页下方塞入黑色/深蓝大矩形色块！** 所有内页保持干净统一的暖纸白阅读质感。`,
    isLockedProposalPpt && !hasCustomStructureOverride
      ? proposalVectorFallbackMode
        ? [
            `- **【矢量插画 × 信息组件 3 大标杆版式轮换（相邻两页严禁重复同一版式！）】**：`,
            `  1. **版式 A · 左侧定制主题 SVG 插画卡 + 右侧暖纸白编号要点**：左侧 44% 柔和圆角画框内置 \`sharp\` 渲染的 2x 主题场景 SVG 插画与时间/地点徽标；右侧 52% 顶部短横线 + 强调色时间段 + 26pt 粗体主标题 + 3 条彩色圆点要点。`,
            `  2. **版式 B · 顶部横向时间轴/路线节点带 + 下方 2~3 栏图标任务卡**：顶部标题 + 横向流程节点条；下方 2~3 张轻边框暖白卡片，每张卡片顶部配专属 SVG 图标、强调色短细线与精炼活动细节。`,
            `  3. **版式 C · 左侧步骤/核心数据 KPI + 右侧可视化图表/物料图标矩阵**：左 40% 核心数据大字与简明说明；右 56% 定制 SVG 图标矩阵（物料/安全/课程模块）或横向比例条形图（预算/时长）。`,
            `  4. **封面（P01）& 封底（末页）**：深色主题底或暖纸白杂志构图 + 右侧大型定制主题 SVG 主题插画 + 简洁大标题、学校/日期信息与核心数据徽章（绝不留大片空洞纯色）。`,
          ].join("\n")
        : [
            `- **【一页多图 3 大标杆拼贴版式轮换（相邻两页严禁重复同一版式！）】**：`,
            `  1. **版式 A · 左侧 2 张上下拼贴 + 右侧暖纸白极简文案（\`split_2_vertical\`）**：左侧 55% 宽上下紧凑排布 2 张实拍图（间距 0.08 in）；右侧 45% 暖纸白底 \`${palette.interiorBg}\`，顶部 0.45 in 短横线 + 强调色时间段 + 26pt 粗体主标题 + 3 条彩色圆点简明要点（每条 1 句加粗标题 + 1 行短说明，零矩形外框！）。`,
            `  2. **版式 B · 顶部主标题 + 中部横排 3 张等宽实拍图 + 底部双栏细线说明（\`strip_3_horizontal\`）**：整页暖纸白底 \`${palette.interiorBg}\`；顶部短横线眉标 + 26pt 粗体主标题；中部横向并列 3 张等宽同高实拍图（间距 0.16 in）；底部左右 2 栏（每栏顶部 2pt 强调色细横线 + 加粗时间/小标题 + 2 行精炼正文，零黑底框！）。`,
            `  3. **版式 C · 左侧编号步骤 + 右侧「上 1 宽图 + 下 2 方图」3 图拼贴（\`collage_1_top_2_bottom\`）**：整页暖纸白底 \`${palette.interiorBg}\`；左 38% 顶部短横线 + 强调色时间 + 26pt 粗体主标题 + \`01 / 02 / 03\` 编号步骤（细灰分隔线，无厚重边框）；右 58% 上方 1 张横向实拍大图 + 下方 2 张等宽并列方图（间距 0.10 in）。`,
            `  4. **封面（P01）& 封底（末页）（\`hero_fullbleed\`）**：全出血实拍摄影大片铺满画幅 + 左侧柔和渐变遮罩 + 简洁大标题与学校/日期信息。`,
          ].join("\n")
      : proposalVectorFallbackMode
      ? [
          `- **矢量插画与组件版式轮换**：优先轮换「左主题插画 + 右要点」「顶时间轴 + 下图标卡片」「左 KPI + 右信息图矩阵」，所有内页保持统一暖纸白底色 \`${palette.interiorBg}\`。`,
        ].join("\n")
      : [
          `- **一页多图版式轮换**：优先轮换「左 2 竖拼」「横排 3 图」「左文右 1+2 拼贴」，所有内页保持统一暖纸白底色 \`${palette.interiorBg}\`。`,
        ].join("\n"),
    "",
    `### 5. 三段式流内 CSS Grid 防挤字、零压脚红线与首尾页全出血铁律`,
    handbookPureVectorMode || proposalVectorFallbackMode
      ? `- **首尾页（封面 P01 & 封底末页）主题插画与矢量安全铁律**：封面/封底必须结合全出血矢量底色、定制 SVG 主题主视觉插画、装饰徽标与柔和层次构图铺满画幅，**严禁大片空洞纯色块，也严禁把标题文字栅格化进图片**；所有标题、正文与指标卡必须保持为可编辑文字对象。`
      : `- **首尾页（封面 P01 & 封底末页）全出血满屏铁律（严禁下方露出一大块黑底！）**：`,
    handbookPureVectorMode || proposalVectorFallbackMode
      ? `  - 封面与封底的 \`<section class="slide cover">\` / \`<section class="slide back">\` 必须设 \`padding: 0; position: relative; overflow: hidden;\`；背景使用渐变层次与定制主题 SVG 插画（PPTX 用 \`sharp\` 渲染 2x PNG 嵌入，HTML/PDF 用 inline SVG），插画与文字区留足安全间距，绝不遮挡文字。`
      : `  - 封面与封底的 \`<section class="slide cover">\` / \`<section class="slide back">\` 必须设 \`padding: 0; position: relative; overflow: hidden;\`，**背景大图 \`<img class="fullbleed-bg">\` 与深色渐变遮罩 \`<div class="fullbleed-scrim">\` 必须是 \`<section>\` 的直接子元素**，且设 \`position: absolute; inset: 0; width: 100%; height: 100%; object-fit: cover; z-index: 0;\`；`,
    `  - 首尾页的前景排版放进 \`<div class="slide-body" style="position:relative; z-index:2; height:100%; display:flex; flex-direction:column; justify-content:space-between; padding:${
      isLandscape ? "12mm 14mm 8mm" : layoutMode === "portrait_a5" ? "10mm 9mm 7mm" : "16mm 14mm 10mm"
    }; box-sizing:border-box;">\`。`,
    `- **普通内容页三段式流内 CSS Grid（严禁 \`position: absolute\` 页脚压正文！）**：每张内容页 \`<section class="slide">\` 背景统一 \`background: ${palette.interiorBg};\`，使用三行流内 CSS Grid：\`width: ${
      isLandscape ? "297mm" : `${layoutSpec.widthMm}mm`
    }; height: ${isLandscape ? "167mm" : `${layoutSpec.heightMm}mm`}; display: grid; grid-template-rows: auto minmax(0, 1fr) ${
      layoutMode === "portrait_a5" ? "7mm" : "9mm"
    }; padding: ${
      isLandscape ? "9mm 12mm 5mm" : layoutMode === "portrait_a5" ? "8mm 8mm 5mm" : "11mm 12mm 7mm"
    }; gap: ${layoutMode === "portrait_a5" ? "2.5mm" : "3.5mm"}; box-sizing: border-box; overflow: hidden; page-break-after: always;\`。`,
    layoutMode === "portrait_a5"
      ? `- **A5 便携手册信息密度铁律**：A5 页面只有 148×210mm，绝不能把 A4 内容硬缩塞进页面；每页只保留 1 个核心任务或 1 组关键信息，正文建议 8.5~10pt、标题 18~24pt，表格列数不超过 4 列，图片以 1 张主图或 2 张小图为主，行距与留白必须服务于随身翻阅。`
      : "",
    pageCount > 0
      ? `- **严格总页数硬约束**：用户明确规定本次总页数为 **恰好 ${pageCount} 页**（请严格输出 \`${pageCount}\` 页，页码 \`1 / ${pageCount}\` 至 \`${pageCount} / ${pageCount}\`，不可增减页数！）。`
      : `- **推荐总页数节奏**：请精准对齐上方规划的 **${slideCount || 8} 页**（${
          handbookPureVectorMode || proposalVectorFallbackMode
            ? "每页至少配齐 1 组定制 SVG 主题插画/图标或可视化信息组件，杜绝纯字素页"
            : "每页内嵌 2~3 张高清视觉图"
        }，画面饱满、节奏利落！）。`
  );

  return lines;
}

function outputPrefix(project: Project, target: WorkBuddyTarget, remodel?: boolean) {
  const label = { proposal: "研学方案", handbook_student: "研学手册", handbook_teacher: "教师带队手册" }[target];
  return `${project.name.replace(/[\\/:*?"<>|]/g, "_")}_${label}${remodel ? "_视觉重塑" : ""}`;
}

function buildSelfContainedCloudPrompt(params: {
  project: Project;
  settings: AppSettings;
  target: WorkBuddyDispatchTarget;
  formats: string[];
  customNote?: string;
  inboxDir?: string;
  isLocalCli?: boolean;
  referencePacks?: MaterializedReferencePack[];
  visualAssets?: GeneratedVisualAsset[];
  sourceContentPack?: SourceContentPack | null;
  imageModel?: string;
  imageWarning?: string;
  visualRemodel?: boolean;
}): string {
  const {
    project,
    settings,
    target,
    formats,
    customNote,
    inboxDir,
    isLocalCli,
    referencePacks = [],
    visualAssets = [],
    sourceContentPack = null,
    imageModel = "gpt-image-2.6",
    imageWarning = "",
    visualRemodel = false,
  } = params;
  const f = project.form;
  const targetLabel = describeDispatchTarget(target);
  const formatText = formatDeliverableList(formats);
  const proposalLayout: PageLayoutMode = project.exportPreferences?.proposalPageLayout || "landscape_16_9";
  const handbookLayout: PageLayoutMode = project.exportPreferences?.handbookPageLayout || "portrait_a4";
  const activeLayout: PageLayoutMode = target === "proposal" ? proposalLayout : handbookLayout;
  const proposalPageCount = project.exportPreferences?.proposalPageCount || 0;
  const handbookPageCount = project.exportPreferences?.handbookPageCount || 0;
  const activePageCount = target === "proposal" ? proposalPageCount : handbookPageCount;
  const days = f.days || project.plan?.itinerary.length || 3;

  const isHandbookOnlyTarget =
    target === "handbook_student" || target === "handbook_teacher" || target === "handbook_both";
  const allowHandbookPriceOrSupplier = userExplicitlyRequestedHandbookPriceOrSupplier(
    project.userDirectives,
    customNote
  );
  const omitCommercialData = isHandbookOnlyTarget && !allowHandbookPriceOrSupplier;

  const orgIntro =
    settings.orgName?.trim()
      ? `「${settings.orgName.trim()}」${settings.orgQualification?.trim() ? `（资质：${settings.orgQualification.trim()}）` : ""}的`
      : "";
  const lines: string[] = [
    `你现在是${orgIntro}首席研学规划专家与顶级视觉平面设计师。请严格基于以下真实项目数据与完整底稿，高质量、高审美、零遗漏地生成：${targetLabel}。`,
    `期望交付格式：${formatText}。`,
    `指定版面比例（必须严格执行）：${
      target === "all"
        ? `研学方案采用「${describePageLayout(proposalLayout)}」；研学手册采用「${describePageLayout(handbookLayout)}」`
        : describePageLayout(activeLayout)
    }。`,
    activePageCount > 0
      ? `**严格规定总页数：恰好 ${activePageCount} 页**（请逐页规划 1~${activePageCount} 页，精准等于 ${activePageCount} 页，不可增减页数）。`
      : "",
    omitCommercialData ? `\n${HANDBOOK_NO_PRICE_NO_SUPPLIER_RULE}` : "",
    "",
    `## 一、项目核心需求参数（必须严格保持数字一致）`,
    `- **项目名称**：${project.name}`,
    `- **主办学校**：${f.schoolName || "待定"}`,
    `- **参与学段/年级**：${f.grades.join("、") || "待定"}`,
    `- **师生人数**：学生 ${f.studentCount} 人 + 带队教师 ${f.teacherCount} 人（总计 ${f.studentCount + f.teacherCount} 人）`,
    omitCommercialData
      ? ""
      : `- **老师费用减免政策**：餐饮：${isTeacherFreeMeal(f) ? "老师免费" : "师生全员计费"}；门票：${
          isTeacherFreeTicket(f) ? "老师免费" : "师生全员计费"
        }；交通大巴：${f.teacherFreeTransport ? "老师费用全免" : "师生全员分摊交通费用"}`,
    `- **研学路线与时间**：${f.departure || "待定"} → ${f.destination || "待定"}（${f.startDate} 至 ${f.endDate}，共 ${f.days} 天 ${Math.max(0, f.days - 1)} 晚）`,
    `- **课程主线**：${effectiveTheme(f) || "综合实践"}`,
    omitCommercialData
      ? ""
      : `- **目标预算**：${f.budgetType === "per_person" ? "学生人均" : "项目总额"} ¥${f.budgetAmount}`,
    f.accommodation ? `- **住宿要求**：${f.accommodation}` : "",
    f.transport ? `- **交通要求**：${f.transport}` : "",
    f.dietaryNeeds ? `- **饮食忌口**：${f.dietaryNeeds}` : "",
    f.specialStudents ? `- **特殊学生关照**：${f.specialStudents}` : "",
    f.remarks ? `- **补充备注**：${f.remarks}` : "",
    customNote?.trim() ? `- **本次额外要求**：${customNote.trim()}` : "",
  ];

  if (project.userDirectives && project.userDirectives.length > 0) {
    lines.push(
      "",
      `## 用户在对话框中明确下达的最高优先级要求（必须 100% 严格照做，严禁擅自改动！）`,
      ...project.userDirectives.map((d, idx) => `${idx + 1}. ${d}`)
    );
  }

  if (project.plan) {
    lines.push("", `## 二、已确认的智能规划清单（《${project.plan.summary.title}》）`);
    lines.push(`- 课程定位：${project.plan.summary.positioning}`);
    const checkedObjs = project.plan.objectives.filter((o) => o.checked);
    if (checkedObjs.length > 0) {
      lines.push(`### 三维育人目标`);
      checkedObjs.forEach((o) => lines.push(`- [${o.dimension}] ${o.content}`));
    }
    const checkedDays = project.plan.itinerary.filter((d) => d.checked);
    if (checkedDays.length > 0) {
      lines.push(`### 行程框架`);
      checkedDays.forEach((d) =>
        lines.push(
          `- Day ${d.day}（${d.date} · ${d.theme}）：上午：${d.morning}；下午：${d.afternoon}${
            d.evening ? `；晚间：${d.evening}` : ""
          }`
        )
      );
    }
    const checkedCourses = project.plan.courseModules.filter((c) => c.checked);
    if (checkedCourses.length > 0) {
      lines.push(`### 跨学科课程模块`);
      checkedCourses.forEach((c) =>
        lines.push(
          `- ${c.name}（${c.subjects.join("/")}，${c.durationMin}分钟，形式：${c.format}，课标：${c.curriculumLink}，产出：${c.output}）`
        )
      );
    }
    const checkedRisks = project.plan.risks.filter((r) => r.checked);
    if (checkedRisks.length > 0) {
      lines.push(`### 重点安全风控项`);
      checkedRisks.forEach((r) => lines.push(`- [${r.level}风险·${r.type}] ${r.description} → 对策：${r.mitigation}`));
    }
  }

  if (!omitCommercialData && project.resources && project.resources.selections.length > 0) {
    lines.push("", `## 三、已选定真实合作供应商资源`);
    project.resources.selections.forEach((sel) => {
      const sup = sel.primary;
      const details: string[] = [];
      if (sup.rawCategory) details.push(`类别：${sup.rawCategory}`);
      if (sup.alias) details.push(`用途/别称：${sup.alias}`);
      if (sup.address) details.push(`地址：${sup.address}`);
      const contact = [sup.contact?.name, sup.contact?.phone].filter(Boolean).join(" ");
      if (contact) details.push(`联系人：${contact}`);
      if (sup.bankName) details.push(`开户行：${sup.bankName}`);
      if (sup.bankAccount) details.push(`账号：${sup.bankAccount}`);
      if (sup.creditCode) details.push(`税号：${sup.creditCode}`);
      if (sup.remark) details.push(`备注提醒：${sup.remark}`);
      lines.push(`- **${sel.category}**：${sup.name}${details.length > 0 ? `（${details.join("；")}）` : ""}`);
    });
  }

  if (!omitCommercialData && project.budget) {
    if (project.budget.total > 0) {
      lines.push(
        "",
        `## 四、已填报分项经费预算（总计 ¥${project.budget.total}，学生人均 ¥${project.budget.perPerson}）`
      );
      lines.push(`| 类别 | 明细项 | 单价(元) | 数量 | 单位 | 小计(元) | 备注 |`);
      lines.push(`| :--- | :--- | ---: | ---: | :--- | ---: | :--- |`);
      project.budget.items.forEach((it) => {
        lines.push(
          `| ${it.category} | ${it.name} | ${it.unitPrice > 0 ? it.unitPrice : "待询价"} | ${it.quantity} | ${it.unit} | ${it.subtotal > 0 ? it.subtotal : "待核算"} | ${it.note} |`
        );
      });
    } else {
      lines.push(
        "",
        `## 四、经费预算说明（分项单价待实际询价，目标标准：${
          f.budgetType === "per_person" ? "学生人均" : "项目总额"
        } ¥${f.budgetAmount}）`
      );
      lines.push(`- 严禁编造具体供应商合同单价，预算表中未询价分项请如实标注「待实际询价确认」。`);
    }
  }

  const isLockedProposalPpt = isProposalPptMode({ target, formats, layoutMode: proposalLayout });
  const hasCustomStructureOverride = Boolean(getActiveProposalStructureOverride(project));
  const lockedSlidePlan = isLockedProposalPpt
    ? buildLockedProposalPptSlidePlan({
        project,
        layoutMode: proposalLayout,
        targetPageCount: proposalPageCount,
      })
    : [];

  if (isLockedProposalPpt) {
    lines.push(
      ...buildLockedProposalPptStructureLines({
        project,
        pageCount: proposalPageCount,
        referencePacks,
        slidePlan: lockedSlidePlan,
      })
    );
  } else {
    lines.push("", `## 五、内容结构与交付规范`);
    if (target === "proposal" || target === "all") {
      lines.push(
        `1. **《研学旅行实施方案》**：须完整涵盖项目背景、课程目标、跨学科课程、分时段详细行程、组织保障、安全预案、费用预算与评价体系，内容详实专业，杜绝空话与删减。`
      );
    }
  }
  if (target === "handbook_student" || target === "handbook_both" || target === "all") {
    lines.push(
      `2. **《研学手册》（面向学生）**：语言适龄活泼，含致同学的一封信、行前物品清单、行程速览、每日跨学科探究任务卡与观测记录表（每天独立成页）、安全守则及研学反思评价页；其中第 2 页的「个人研学档案 / 姓名班级信息填写区」默认排在页面上部页眉下方、致同学的一封信正文之前，方便学生翻开手册第一时间填写个人信息且版面重心更稳。${
        allowHandbookPriceOrSupplier
          ? ""
          : " **【写死铁律】《研学手册》严禁写入任何价格、单价、总预算、费用明细（¥/元）及任何供应商/旅行社/车队名称与收款信息！**"
      }`
    );
  }
  if (target === "handbook_teacher" || target === "handbook_both") {
    lines.push(
      `3. **《教师带队手册》**：含领队组织分工表、应急通讯录、15 分钟颗粒度带队执行表、分车双人复核点名表、突发情况应急处置流程图及学生评价量表。${
        allowHandbookPriceOrSupplier
          ? ""
          : " **【写死铁律】《教师带队手册》默认不出现任何价格、单价、预算金额及供应商商业报价与收款信息！**"
      }`
    );
  }

  const uncheckedFormats = (["docx", "pptx", "pdf", "md"] as const).filter(
    (fmt) => !formats.includes(fmt)
  );
  const uncheckedRule =
    uncheckedFormats.length > 0
      ? `**严格只生成用户勾选的格式（${formatText}），严禁额外写入未勾选的 ${uncheckedFormats
          .map((u) => `.${u}`)
          .join(" / ")} 文件！**`
      : "";

  const remodelSuffix = visualRemodel ? "_视觉重塑" : "";
  if (isLocalCli && inboxDir) {
    const fileHints: string[] = [];
    const pushFormatHints = (basePrefix: string, layoutMode: PageLayoutMode) => {
      const layoutSpec = getPageLayoutSpec(layoutMode);
      const isLandscape = layoutSpec.isLandscape;
      const docxLayoutRule = isLandscape
        ? "横版（PageOrientation.LANDSCAPE）"
        : layoutMode === "portrait_a5"
        ? "竖版 A5（PageOrientation.PORTRAIT，并显式设置 width: 8391 / height: 11906 twips，约 148×210mm）"
        : "竖版 A4（PageOrientation.PORTRAIT，210×297mm）";
      const pptxLayoutRule = isLandscape
        ? '横版 16:9（`pptx.layout = "LAYOUT_WIDE"`，13.33×7.5 in）'
        : `${layoutSpec.shortLabel}（\`pptx.defineLayout({ name: "${layoutSpec.pptxLayoutName}", width: ${layoutSpec.widthIn}, height: ${layoutSpec.heightIn} }); pptx.layout = "${layoutSpec.pptxLayoutName}";\`，${layoutSpec.widthMm}×${layoutSpec.heightMm}mm）`;
      if (formats.includes("docx")) {
        fileHints.push(
          `Word 文档 \`${path.join(inboxDir, `${basePrefix}.docx`)}\`（直接用工作区已安装的 \`docx\` npm 包通过 /tmp 临时 Node 脚本生成，页面设为${docxLayoutRule}，${
            visualAssets.length > 0 ? "并嵌入全部专属配图" : "并嵌入定制 SVG 转 2x PNG 插画与可视化组件"
          }）`
        );
      }
      if (formats.includes("pptx")) {
        fileHints.push(
          `PPT 演示稿 \`${path.join(inboxDir, `${basePrefix}.pptx`)}\`（直接用工作区已安装的 \`pptxgenjs\` npm 包通过 /tmp 临时 Node 脚本生成，画幅设为${pptxLayoutRule}，${
            visualAssets.length > 0
              ? "逐页嵌入下方全部专属配图，禁止任何纯字素页"
              : "逐页嵌入 sharp 渲染的 2x 定制 SVG 主题插画、专属图标与信息图组件，严禁光秃秃的纯字素页"
          }）`
        );
      }
      if (formats.includes("pdf")) {
        const tmpHtmlPath = `/tmp/wb_pdf_${crypto.randomBytes(4).toString("hex")}.html`;
        const targetPdfPath = path.join(inboxDir, `${basePrefix}.pdf`);
        const pdfFooterH = layoutMode === "portrait_a5" ? "7mm" : isLandscape ? "9mm" : "10mm";
        const pdfVisualPhrase =
          visualAssets.length > 0
            ? `逐页 1 对 1 嵌入下方全部 ${visualAssets.length} 张专属 \`${imageModel}\` 配图`
            : "逐页嵌入定制 inline SVG 主题插画、专属图标与信息图组件（严禁纯字素页）";
        const pdfLayoutRule = isLandscape
          ? `**横版 16:9 PPT 汇报级 PDF**：每页使用 \`<section class="slide">\` 三行流内 CSS Grid（\`width: 297mm; height: 167mm; display: grid; grid-template-rows: auto minmax(0,1fr) 9mm;\`），严禁 \`position: absolute\` 页脚压字，${pdfVisualPhrase}`
          : `**${layoutSpec.shortLabel} 印刷装订级 PDF**：每页使用 \`<section class="page">\`（\`width: ${layoutSpec.widthMm}mm; height: ${layoutSpec.heightMm}mm; display: grid; grid-template-rows: auto minmax(0,1fr) ${pdfFooterH};\`），${pdfVisualPhrase}${layoutMode === "portrait_a5" ? "；A5 页面较小，必须减少单页信息量、使用更紧凑字体层级并严禁把 A4 排版直接硬缩" : ""}`;
        fileHints.push(
          `PDF 文档 \`${targetPdfPath}\`（**防挤字防压脚最快最美路线**：直接写一份高颜值自包含 HTML+CSS 文件到 \`${tmpHtmlPath}\`，采用${pdfLayoutRule}，字体用 \`PingFang SC\`/\`Songti SC\`，然后执行单条内置渲染器命令 \`node scripts/render-pdf-autofit.mjs "${tmpHtmlPath}" "${targetPdfPath}" "${layoutMode}"\` 自动防溢出防压脚导出并删除临时 HTML；**切勿手写 reportlab 脚本或探测 weasyprint**）`
        );
      }
      if (formats.includes("md")) {
        fileHints.push(`Markdown 文档 \`${path.join(inboxDir, `${basePrefix}.md`)}\``);
      }
    };

    for (const kind of deliveryTargets(target) as WorkBuddyTarget[]) {
      pushFormatHints(outputPrefix(project, kind, visualRemodel), kind === "proposal" ? proposalLayout : handbookLayout);
    }

    lines.push(
      `4. **本地高效落盘与格式严控规范（极其重要）**：请直接将最终文件保存到目录 \`${inboxDir}\`，本次**只需要生成以下 ${fileHints.length} 个文件**：${fileHints.join(
        "；"
      )}。${uncheckedRule}**高效执行要求**：① 无需 \`ls\` 遍历项目目录，无需探测环境包；② 若下方给出了知识库 \`reference-blueprint.md\`，**请务必先 \`Read\` 至少第 1 份样板蓝本**，真实吸收其页面节奏、配色气质与版式留白感；标题只允许借鉴信息层级，严禁照搬口号式/对仗式标题（但严禁直接读取体积庞大的二进制 \`.pdf\` 原件）；③ 若下方给出了 \`source-content-to-preserve.md\`，可快速 \`Read\` 提取真实活动细节与数据（但页面结构严格服从上方第五节规定！）；④ 严禁修改项目源代码，所有临时脚本/HTML 仅放 \`/tmp\` 并清理；⑤ **严禁创建 \`_qa\`/\`_qap\` 截图目录，严禁转图片做视觉循环质检**；目标文件生成并确认文件大小 > 0 后立即简短汇报总页数、配图嵌入张数与文件路径并退出。`
    );
  } else {
    lines.push(
      `4. **文件保存规范（重要）**：请按要求的格式（${formatText}）及指定版面比例（${describePageLayout(
        activeLayout
      )}）在会话产物目录中产出对应文件。${uncheckedRule}文件名请包含明确关键词（如 \`${project.name}_研学方案${remodelSuffix}\` / \`${project.name}_研学手册${remodelSuffix}\`）。`
    );
  }

  lines.push(...buildReferenceSectionLines(referencePacks, Boolean(isLocalCli), activeLayout));
  lines.push(
    ...buildVisualRemodelSectionLines({
      visualAssets,
      imageModel,
      imageWarning,
      layoutMode: activeLayout,
      pageCount: activePageCount,
      days,
      theme: effectiveTheme(f) || "研学实践",
      slideCount: lockedSlidePlan.length,
      isLocalCli: Boolean(isLocalCli),
      visualRemodel,
      sourceContentPack,
      isLockedProposalPpt,
      hasCustomStructureOverride,
      isHandbookTarget: isHandbookOnlyTarget,
    })
  );

  return lines.filter((l) => l !== "").join("\n");
}

function buildLocalWorkBuddyPrompt(params: {
  jobId: string;
  project: Project;
  target: WorkBuddyDispatchTarget;
  formats: string[];
  customNote?: string;
  briefMdPath: string;
  sourceContentPack?: SourceContentPack | null;
}): string {
  const { project, target, formats, customNote, briefMdPath, jobId } = params;
  const f = project.form;
  const targetLabel = describeDispatchTarget(target);
  const formatText = formatDeliverableList(formats);

  const extList = formats.map((fmt) => `.${fmt}`).join(" / ");
  const isHandbookTarget = target === "handbook_student" || target === "handbook_teacher" || target === "handbook_both";
  const pureVectorHandbook = isHandbookTarget && shouldPreferVectorPrintHandbook(project, customNote, false);
  const namingLines: string[] = [];
  if (target === "proposal" || target === "all") {
    namingLines.push(`- 研学方案：文件名请包含「方案」，仅生成 ${extList}（如 \`${project.name}_研学方案.${formats[0] || "docx"}\`）`);
  }
  if (target === "handbook_student" || target === "handbook_both" || target === "all") {
    namingLines.push(`- 研学手册：文件名请包含「手册」，仅生成 ${extList}（如 \`${project.name}_研学手册.${formats[0] || "docx"}\`）`);
  }
  if (target === "handbook_teacher" || target === "handbook_both") {
    namingLines.push(`- 教师带队手册：文件名请包含「教师」或「带队」，仅生成 ${extList}`);
  }

  return [
    `请基于「研学Agent」网页端提交的最新项目上下文，高质量生成：${targetLabel}。`,
    `期望交付格式：${formatText}。`,
    "",
    `【核心项目参数】`,
    `- 项目名称：${project.name}`,
    `- 主办学校：${f.schoolName || "待补充"}（${f.grades.join("、") || "待选年级"}）`,
    `- 师生人数：学生 ${f.studentCount} 人 + 带队教师 ${f.teacherCount} 人`,
    `- 老师费用政策：餐饮：${isTeacherFreeMeal(f) ? "老师免费" : "师生全员计费"}；门票：${
      isTeacherFreeTicket(f) ? "老师免费" : "师生全员计费"
    }；交通大巴：${f.teacherFreeTransport ? "老师免费" : "师生全员分摊交通"}`,
    `- 研学路线与时间：${f.departure || "待定"} → ${f.destination || "待定"}（${f.startDate} 至 ${f.endDate}，共 ${f.days} 天）`,
    `- 课程主线：${effectiveTheme(f) || "综合实践"}`,
    `- 预算标准：${f.budgetType === "per_person" ? "人均" : "总额"} ¥${f.budgetAmount}${
      project.budget ? `（已核算总额 ¥${project.budget.total}，学生人均 ¥${project.budget.perPerson}）` : ""
    }`,
    customNote?.trim() ? `- 补充要求：${customNote.trim()}` : "",
    "",
    `【完整任务书文件】`,
    `请携带 jobId=${jobId} 调用 MCP 工具 \`get_study_tour_project\`，或直接读取任务书：${briefMdPath}`,
    params.sourceContentPack ? `请保留本任务原始底稿中的业务细节，底稿路径：${params.sourceContentPack.filePath}` : "",
    "",
    `【自动回显交付规范】`,
    `请携带 jobId=${jobId} 调用 MCP 工具 \`push_study_tour_proposal\` / \`push_study_tour_handbook\` 或 Webhook 回传。不要直接写入共享收件箱。`,
    ...namingLines,
    isHandbookTarget
      ? pureVectorHandbook
        ? `\n【印刷矢量优先规范】手册封面与内页不得使用整页 AI PNG/JPG 位图背景，不得把文字栅格化进图片；请优先使用可编辑文字、PPT 原生形状、表格、线条、CSS 矢量色块或 inline SVG 绘制主题插画/地图/流程图，确保广告公司印前放大不失真。`
        : `\n【印刷混合排版规范】手册应保留高清目的地场景图、照片氛围与柔和渐变遮罩的审美，但所有标题、正文、表格、路线图、图标和数据必须保持真实可编辑文字或矢量对象；图片仅作为视觉层，严禁把文字栅格化进图片，严禁将高清场景降级描摹成单调方块。`
      : "",
  ]
    .filter(Boolean)
    .join("\n");
}

function parseArgsTemplate(template: string, vars: Record<string, string>): string[] {
  const tokens: string[] = [];
  const regex = /"([^"]*)"|'([^']*)'|(\S+)/g;
  let match: RegExpExecArray | null;
  while ((match = regex.exec(template)) !== null) {
    const raw = match[1] ?? match[2] ?? match[3] ?? "";
    let replaced = raw;
    for (const [k, v] of Object.entries(vars)) {
      replaced = replaced.replaceAll(`{{${k}}}`, v);
    }
    if (replaced.length > 0) tokens.push(replaced);
  }
  return tokens;
}

/**
 * 后台执行完整 CLI 管线（不阻塞 HTTP 返回）：
 * 1) 提取原有完整底稿（确保 100% 零内容丢失）；
 * 2) 并行拉取智学知识库参考样板 + 批量调用 gpt-image-2.6 生成全页 14~20 张互不重复配图（实时汇报进度）；
 * 3) 组装终极指令并启动本机 CodeBuddy CLI（流式日志 + 防溢出渲染器）直至成品落盘回显。
 */
async function runLocalCliPipelineInBackground(params: {
  jobId: string;
  input: DispatchRequestInput;
  formats: string[];
  detectedCommand: string;
  detectedVersion?: string;
  exportedBriefMdPath: string;
  initialLog: string;
}) {
  const {
    jobId,
    input,
    formats,
    detectedCommand,
    detectedVersion,
    exportedBriefMdPath,
    initialLog,
  } = params;
  const { project, settings, target, customNote } = input;
  const { rootDir, syncDir } = getWorkBuddyPaths();
  const taskDir = path.dirname(exportedBriefMdPath);
  const inboxDir = path.join(taskDir, "outputs");
  const expectedOutputs = (deliveryTargets(target) as WorkBuddyTarget[]).flatMap(kind =>
    (formats as WorkBuddyFileFormat[]).map(format => ({
      target: kind, format, fileName: `${outputPrefix(project, kind, input.visualRemodel)}.${format}`,
    })));

  const isProposalTarget = target === "proposal";
  const activeLayoutMode: PageLayoutMode = isProposalTarget
    ? project.exportPreferences?.proposalPageLayout || "landscape_16_9"
    : project.exportPreferences?.handbookPageLayout || "portrait_a4";
  const activePageCount = isProposalTarget
    ? project.exportPreferences?.proposalPageCount || 0
    : project.exportPreferences?.handbookPageCount || 0;
  const selectedRefIds =
    input.referenceDocIds !== undefined
      ? input.referenceDocIds
      : isProposalTarget
      ? project.exportPreferences?.proposalReferenceIds
      : project.exportPreferences?.handbookReferenceIds;

  const imgCfg = {
    enabled: settings.imageGenEnabled !== false,
    baseUrl: settings.imageGenBaseUrl || undefined,
    apiKey: settings.imageGenApiKey || undefined,
    model: settings.imageGenModel || undefined,
  };
  const resolvedImg = resolveImageGenConfig(imgCfg);

  let logBuf = initialLog;
  const appendLog = (line: string) => {
    const ts = new Date().toLocaleTimeString("zh-CN");
    logBuf += `[${ts}] ${line}\n`;
    if (logBuf.length > 18_000) logBuf = logBuf.slice(-18_000);
  };

  activePipelineJobIds.add(jobId);

  try {
    // 阶段 1：提取原有完整底稿，确保零内容丢失
    const sourceContentPack = await exportSourceContentToPreserve({
      jobId,
      project,
      target,
      sourceArtifactFileName: input.sourceArtifactFileName,
    });

    if (cancelledJobIds.has(jobId)) return;

    if (sourceContentPack) {
      appendLog(
        `📚 已提取原有完整底稿（${sourceContentPack.charCount} 字，来源：${sourceContentPack.sources.join(
          " + "
        )}），将 100% 保留全部业务内容与数据明细`
      );
    } else {
      const isHbOnly =
        params.input.target === "handbook_student" ||
        params.input.target === "handbook_teacher" ||
        params.input.target === "handbook_both";
      appendLog(
        isHbOnly
          ? `📋 当前为全新创建模式，将基于完整项目参数、每日行程与适龄探究任务全面展开（默认不含价格与供应商信息）`
          : `📋 当前为全新创建模式，将基于完整项目参数、每日行程、真实供应商与预算表全面展开`
      );
    }

    const handbookOnlyTarget =
      target === "handbook_student" || target === "handbook_teacher" || target === "handbook_both";
    const pureVectorHandbook =
      handbookOnlyTarget && shouldPreferVectorPrintHandbook(project, customNote, Boolean(input.visualRemodel));

    await updateDispatchJobStatus(jobId, {
      detail: pureVectorHandbook
        ? "正在拉取知识库样板并准备印刷矢量排版..."
        : resolvedImg.enabled
        ? `正在并行拉取知识库样板并用 ${resolvedImg.model} 生成印刷级高清场景配图...`
        : "正在拉取知识库样板并准备启动 CodeBuddy CLI...",
      cliLog: logBuf.slice(-14_000),
    });

    // 阶段 2：并行拉取知识库参考样板 + 全页零复用 gpt-image-2.6 配图生成
    let referencePacks: MaterializedReferencePack[] = [];
    let referenceWarning = "";
    let visualAssets: GeneratedVisualAsset[] = [];
    let imageWarning = "";
    let loggedImageWarning = false;
    let lastImgFlush = 0;

    const shouldGenImages =
      resolvedImg.enabled &&
      !pureVectorHandbook &&
      (formats.includes("pdf") || formats.includes("pptx") || formats.includes("docx"));

    if (shouldGenImages) {
      appendLog(`🎨 正在并发调用 ${resolvedImg.model} 生成全套 1 对 1 印刷级场景配图（逐批并行，零复用，落盘后自动做 2.5x 印刷优化）...`);
    } else if (pureVectorHandbook) {
      appendLog(`📐 已启用印刷矢量优先模式：跳过整页 AI 位图生成，改用可编辑矢量形状、线条与文字排版`);
    }

    const [refResult, imgResult] = await Promise.allSettled([
      input.authUser?.role !== "admin"
        ? Promise.resolve([] as MaterializedReferencePack[])
        : materializeRagReferences({
            target: isProposalTarget ? "proposal" : "handbook",
            selectedDocIds: selectedRefIds,
            destination: project.form.destination,
            courseTheme: effectiveTheme(project.form),
            days: project.form.days,
            formats,
            ragConfig: {
              baseUrl: settings.ragBaseUrl || settings.kbApiBase || undefined,
              apiToken: settings.ragApiToken || settings.apiToken || undefined,
            },
          }),
      shouldGenImages
        ? generateProjectVisualPack({
            project,
            layoutMode: activeLayoutMode,
            target: isProposalTarget ? "proposal" : "handbook",
            targetPageCount: activePageCount,
            config: imgCfg,
            forceFresh: Boolean(input.visualRemodel),
            shouldCancel: () => cancelledJobIds.has(jobId),
            onProgress: ({ completed, total, latestLabel }) => {
              if (cancelledJobIds.has(jobId)) return;
              const nowMs = Date.now();
              if (completed === total || completed % 3 === 0 || nowMs - lastImgFlush >= 2200) {
                lastImgFlush = nowMs;
                appendLog(`🖼️ ${resolvedImg.model} 全页配图进度：${completed}/${total}（最新：${latestLabel}）`);
                void updateDispatchJobStatus(jobId, {
                  detail: `🎨 正在用 ${resolvedImg.model} 生成全页专属配图（${completed}/${total}）：${latestLabel}`,
                  cliLog: logBuf.slice(-14_000),
                });
              }
            },
            onWarning: (msg) => {
              if (cancelledJobIds.has(jobId)) return;
              if (!imageWarning) imageWarning = msg;
              loggedImageWarning = true;
              appendLog(`⚠️ 视觉配图提示：${msg}`);
              void updateDispatchJobStatus(jobId, {
                detail: `⚠️ ${msg}`,
                cliLog: logBuf.slice(-14_000),
              });
            },
          })
        : Promise.resolve([] as GeneratedVisualAsset[]),
    ]);

    if (cancelledJobIds.has(jobId)) return;

    if (refResult.status === "fulfilled") {
      referencePacks = refResult.value;
    } else {
      referenceWarning =
        refResult.reason instanceof Error
          ? refResult.reason.message
          : "拉取研学知识库参考样板超时，将按标准项目上下文继续生成";
    }

    if (imgResult.status === "fulfilled") {
      visualAssets = imgResult.value;
    } else {
      imageWarning =
        imgResult.reason instanceof Error
          ? imgResult.reason.message
          : "调用 AI 生图网关失败，已切换至定制 SVG 插画与矢量组件渲染";
    }

    if (referencePacks.length > 0) {
      appendLog(
        `📐 知识库样板已就绪：${referencePacks
          .map((p) => `《${p.title}》(${p.format} · ${p.style.palette.length}色 · ${p.style.layoutModules.length}项模组)`)
          .join("、")}`
      );
    } else if (referenceWarning) {
      appendLog(`⚠️ 知识库参考提示：${referenceWarning}`);
    }

    if (visualAssets.length > 0) {
      appendLog(`✅ ${resolvedImg.model} 全套 ${visualAssets.length} 张专属零复用高清配图全部就绪！`);
    } else if (imageWarning && !loggedImageWarning) {
      appendLog(`⚠️ 视觉配图提示：${imageWarning}`);
    } else if (shouldGenImages && !imageWarning) {
      imageWarning = "外部实拍生图未产出图片，已自动切换至定制 SVG 插画与矢量视觉组件模式";
      appendLog(`⚠️ 视觉配图提示：${imageWarning}`);
    }

    // 阶段 3：组装最终完整 Prompt 并唤起 CodeBuddy CLI
    const prompt = buildSelfContainedCloudPrompt({
      project,
      settings,
      target,
      formats,
      customNote,
      inboxDir,
      isLocalCli: true,
      referencePacks,
      visualAssets,
      sourceContentPack,
      imageModel: resolvedImg.model,
      imageWarning,
      visualRemodel: Boolean(input.visualRemodel),
    });

    const argsTpl = (settings.workBuddyCliArgsTemplate || "-p {{prompt}} -y").trim();
    const cliModel = (settings.workBuddyCliModel || "").trim();

    const pendingTaskMdPath = path.join(taskDir, "task.md");
    const pendingTaskFilePath = path.join(taskDir, "task.json");
    await fs.mkdir(inboxDir, { recursive: true });
    await fs.writeFile(pendingTaskMdPath, prompt);
    await fs.writeFile(pendingTaskFilePath, JSON.stringify({ id: jobId, projectId: project.id, target, formats, prompt }));
    const rawArgs = parseArgsTemplate(argsTpl, {
      prompt: "__PROMPT_PLACEHOLDER__",
      taskFile: pendingTaskMdPath,
      taskJson: pendingTaskFilePath,
      briefFile: exportedBriefMdPath,
      inboxDir,
    });

    const hasPromptPlaceholder = rawArgs.includes("__PROMPT_PLACEHOLDER__");
    const args = rawArgs.filter((a) => a !== "__PROMPT_PLACEHOLDER__");

    if (!args.includes("--output-format")) {
      args.push("--output-format", "stream-json");
    }
    if (!args.includes("--verbose")) {
      args.push("--verbose");
    }
    if (!args.includes("--include-partial-messages")) {
      args.push("--include-partial-messages");
    }
    if (!args.includes("--permission-mode")) {
      args.push("--permission-mode", "bypassPermissions");
    }
    if (!args.includes("--effort")) {
      args.push("--effort", "low");
    }
    if (!args.includes("--no-session-persistence")) {
      args.push("--no-session-persistence");
    }
    if (!args.includes("--max-turns")) {
      args.push("--max-turns", "45");
    }
    if (!args.includes("--add-dir")) {
      args.push("--add-dir", syncDir);
    }
    if (cliModel && cliModel !== "default-model" && !args.includes("--model")) {
      args.push("--model", cliModel);
    }
    if (hasPromptPlaceholder) {
      args.push("--", prompt);
    }

    appendLog(
      `🚀 已拉起 ${detectedCommand}${detectedVersion ? ` (v${detectedVersion})` : ""}${
        cliModel ? ` · 模型: ${cliModel}` : ""
      }，正在写入全页重塑排版并调用防溢出渲染引擎...`
    );

    await updateDispatchJobStatus(jobId, {
      prompt,
      detail: `全套 ${visualAssets.length} 张配图就绪，CodeBuddy / WorkBuddy 正在逐页编排完整内容并渲染成品...`,
      cliLog: logBuf.slice(-14_000),
    });

    if (cancelledJobIds.has(jobId)) return;

    const home = os.homedir();
    const enrichedPath = [
      path.join(home, ".local", "bin"),
      "/opt/homebrew/bin",
      "/usr/local/bin",
      process.env.PATH || "",
    ]
      .filter(Boolean)
      .join(":");

    const child = spawn(detectedCommand, args, {
      cwd: rootDir,
      env: { ...process.env, PATH: enrichedPath },
      stdio: ["ignore", "pipe", "pipe"],
    });
    activeCliProcs.set(jobId, child);

    let timedOut = false;
    // 全页高密度视觉重塑给予 12 分钟安全超时，避免 20 页富排版中途截断
    const safetyTimer = setTimeout(() => {
      timedOut = true;
      if (!child.killed) {
        try {
          child.kill("SIGTERM");
          setTimeout(() => {
            if (!child.killed) {
              try {
                child.kill("SIGKILL");
              } catch {
                // ignore
              }
            }
          }, 5000);
        } catch {
          // ignore
        }
      }
    }, 12 * 60 * 1000);

    let stdoutAll = "";
    let assistantTextAll = "";
    let stderrAll = "";
    let lineRemainder = "";
    let stepCount = 0;
    let streamedChars = 0;
    let latestStage = "模型正在通读底稿并编排全页重塑方案...";
    let lastFlushTs = Date.now();

    const flushProgress = (force = false) => {
      if (cancelledJobIds.has(jobId)) return;
      const nowMs = Date.now();
      if (!force && nowMs - lastFlushTs < 2000) return;
      lastFlushTs = nowMs;
      const charHint = streamedChars > 0 ? ` · 已流式输出 ${streamedChars} 字符` : "";
      void updateDispatchJobStatus(jobId, {
        cliLog: logBuf.slice(-14_000),
        detail: `CodeBuddy / WorkBuddy 正在全页编排（第 ${Math.max(1, stepCount)} 步${charHint}）：${latestStage}`,
      });
    };

    const handleStreamJsonLine = (rawLine: string) => {
      const trimmed = rawLine.trim();
      if (!trimmed) return;
      try {
        const evt = JSON.parse(trimmed) as {
          type?: string;
          subtype?: string;
          result?: string;
          is_error?: boolean;
          event?: {
            type?: string;
            delta?: {
              type?: string;
              text?: string;
              thinking?: string;
              partial_json?: string;
            };
          };
          message?: {
            content?: Array<{
              type?: string;
              text?: string;
              thinking?: string;
              name?: string;
              input?: Record<string, unknown>;
            }>;
          };
        };

        if (evt.type === "stream_event" && evt.event?.delta) {
          const d = evt.event.delta;
          const piece = d.partial_json || d.text || d.thinking || "";
          if (piece.length > 0) {
            streamedChars += piece.length;
            if (d.partial_json) {
              latestStage = "正在编写完整全页排版与配图布局代码...";
            } else if (d.thinking) {
              latestStage = "正在规划全页结构与内容保真映射...";
            }
            flushProgress(false);
          }
          return;
        }

        if (evt.type === "assistant" && Array.isArray(evt.message?.content)) {
          for (const block of evt.message.content) {
            if (block.type === "tool_use" && block.name) {
              stepCount += 1;
              const inp = block.input || {};
              let brief = "";
              if (block.name === "Read" && typeof inp.file_path === "string") {
                brief = `正在读取参考样板与底稿（${path.basename(inp.file_path)}）`;
              } else if ((block.name === "Write" || block.name === "Edit") && typeof inp.file_path === "string") {
                brief = `正在编写全页排版脚本（${path.basename(inp.file_path)}）`;
              } else if (block.name === "Bash" && typeof inp.command === "string") {
                const cmd = inp.command.replace(/\s+/g, " ");
                if (/render-pdf-autofit/i.test(cmd)) {
                  brief = "正在执行防溢出 PDF 排版渲染引擎...";
                } else if (/\bnode\b|pptx|docx/i.test(cmd)) {
                  brief = `正在执行排版脚本生成 PPTX/DOCX 成品（${cmd.slice(0, 68)}）`;
                } else {
                  brief = `正在执行校验命令（${cmd.slice(0, 72)}）`;
                }
              } else {
                brief = `正在调用工具 ${block.name}`;
              }
              latestStage = brief;
              appendLog(`⚙️ ${brief}`);
            } else if (block.type === "thinking" && typeof block.thinking === "string" && block.thinking.trim()) {
              latestStage = "完成阶段规划，准备执行下一步...";
              appendLog(`🧠 思路：${block.thinking.trim().replace(/\s+/g, " ").slice(0, 120)}...`);
            } else if (block.type === "text" && typeof block.text === "string" && block.text.trim()) {
              const txt = block.text.trim();
              assistantTextAll += (assistantTextAll ? "\n\n" : "") + txt;
              latestStage = txt.replace(/\s+/g, " ").slice(0, 60);
              appendLog(`💬 ${txt.slice(0, 220)}${txt.length > 220 ? "..." : ""}`);
            }
          }
          flushProgress(true);
        } else if (evt.type === "result") {
          if (typeof evt.result === "string" && evt.result.trim()) {
            if (!assistantTextAll.includes(evt.result.trim().slice(0, 80))) {
              assistantTextAll += (assistantTextAll ? "\n\n" : "") + evt.result.trim();
            }
            appendLog(`📄 最终回报：${evt.result.trim().slice(0, 300)}`);
          }
          flushProgress(true);
        }
      } catch {
        stdoutAll += trimmed + "\n";
        appendLog(trimmed.slice(0, 240));
        flushProgress(false);
      }
    };

    child.stdout?.on("data", (chunk: Buffer) => {
      const str = chunk.toString("utf-8");
      lineRemainder += str;
      const lines = lineRemainder.split(/\r?\n/);
      lineRemainder = lines.pop() || "";
      for (const l of lines) {
        handleStreamJsonLine(l);
      }
    });

    child.stderr?.on("data", (chunk: Buffer) => {
      const str = chunk.toString("utf-8");
      stderrAll += str;
      const cleanErr = str.trim();
      if (cleanErr) {
        appendLog(`[stderr] ${cleanErr.slice(0, 240)}`);
        flushProgress(false);
      }
    });

    child.on("error", async (err) => {
      clearTimeout(safetyTimer);
      activeCliProcs.delete(jobId);
      activePipelineJobIds.delete(jobId);
      if (cancelledJobIds.has(jobId)) return;
      await updateDispatchJobStatus(jobId, {
        status: "failed",
        detail: `CodeBuddy CLI 启动失败：${err.message}`,
        cliLog: `${logBuf}\n[ERROR] ${err.message}`,
      });
    });

    child.on("close", async (code, signal) => {
      clearTimeout(safetyTimer);
      activeCliProcs.delete(jobId);
      try {
      if (cancelledJobIds.has(jobId)) {
        cancelledJobIds.delete(jobId);
        return;
      }

      if (lineRemainder.trim()) {
        handleStreamJsonLine(lineRemainder);
        lineRemainder = "";
      }

      const combinedErr = `${stderrAll}\n${stdoutAll}\n${assistantTextAll}`;
      const looksUnauthed =
        /not logged in|please login|unauthorized|authentication|未登录|请先登录|扫码登录|api key|login required/i.test(
          combinedErr
        );

      const newlyWritten: WorkBuddyArtifact[] = [];
      for (const output of expectedOutputs) {
        const filePath = path.join(inboxDir, output.fileName);
        const stat = await fs.stat(filePath).catch(() => null);
        if (!stat?.isFile() || !stat.size) continue;
        if (output.format === "pptx") await smoothAllScrimsInPptxFile(filePath).catch(() => {});
        newlyWritten.push(await saveWorkBuddyArtifact({
          ...output, projectId: project.id, jobId, source: "codebuddy_cli",
          base64: (await fs.readFile(filePath)).toString("base64"),
        }));
      }
      if (newlyWritten.length > 0) {
        const complete = newlyWritten.length === expectedOutputs.length;
        // 失效桥接快照缓存，确保下一次前端同步在“同一帧”同时拿到已盖章成品 + completed 状态，杜绝闪现空白初始卡
        invalidateWorkBuddySnapshotCache();
        const names = newlyWritten.map((a) => a.fileName);
        const completionSummary =
          visualAssets.length > 0
            ? `✅ 全页配图（${visualAssets.length} 张）与完整内容已真实落盘 ${names.length} 份文件：${names.join("、")}`
            : pureVectorHandbook
            ? `✅ 印刷矢量版已真实落盘 ${names.length} 份文件：${names.join("、")}`
            : `✅ 定制 SVG 插画与矢量视觉组件版已落盘 ${names.length} 份文件：${names.join("、")}${
                imageWarning ? `（${imageWarning}）` : ""
              }`;
        await updateDispatchJobStatus(jobId, {
          status: complete ? "completed" : "failed",
          completedAt: complete ? new Date().toISOString() : undefined,
          outputFileNames: names,
          detail: complete ? completionSummary : `仅收到 ${names.length}/${expectedOutputs.length} 份指定成品，请重试未完成的版本或格式。`,
          cliLog: `${logBuf}\n[DONE] 已自动回显至网页画布：${names.join("、")}`,
        });
        invalidateWorkBuddySnapshotCache();
        return;
      }

      if (timedOut) {
        await updateDispatchJobStatus(jobId, {
          status: "failed",
          detail: `CodeBuddy CLI 执行超时（超过 12 分钟未产出目标文件），已自动终止以防卡顿。请查看上方执行日志定位耗时步骤。`,
          cliLog: `${logBuf}\n[TIMEOUT] 超过 12 分钟限制，已自动终止进程。`,
        });
        return;
      }

      if (code !== 0) {
        const hint = looksUnauthed
          ? "检测到本机 codebuddy 尚未完成账号登录：请先打开 Mac 终端运行 `codebuddy` 并用您的 WorkBuddy 同账号登录一次，之后即可直接消耗共享积分！"
          : `CodeBuddy CLI 执行异常退出（退出码 ${code ?? signal ?? "unknown"}），请点开「执行日志」查看具体原因。`;
        await updateDispatchJobStatus(jobId, {
          status: "failed",
          detail: hint,
          cliLog: `${logBuf}\n[EXIT ${code ?? signal ?? "unknown"}]`,
        });
        return;
      }

      const cleanOut = (assistantTextAll || stdoutAll).trim();
      if (expectedOutputs.length === 1 && formats.includes("md") && cleanOut.length >= 200) {
        const defaultArtifactTarget: WorkBuddyTarget =
          target === "handbook_teacher"
            ? "handbook_teacher"
            : target === "handbook_student" || target === "handbook_both"
            ? "handbook_student"
            : "proposal";
        const suffix =
          defaultArtifactTarget === "handbook_teacher"
            ? "教师带队手册"
            : defaultArtifactTarget === "handbook_student"
            ? "学生研学手册"
            : "研学方案";
        const fileName = `${project.name}_WorkBuddy_${suffix}.md`;
        const saved = await saveWorkBuddyArtifact({
          target: defaultArtifactTarget,
          format: "md",
          fileName,
          title: `${project.name}（WorkBuddy / CodeBuddy 实测生成）`,
          content: cleanOut,
          source: "codebuddy_cli",
          jobId,
          projectId: project.id,
        });
        await updateDispatchJobStatus(jobId, {
          status: "completed",
          completedAt: new Date().toISOString(),
          outputFileNames: [saved.fileName],
          detail: `✅ CodeBuddy / WorkBuddy 已真实生成并自动回显：${saved.fileName}`,
          cliLog: `${logBuf}\n[DONE] 已将真实生成的正文保存至 ${saved.fileName}。`,
        });
        return;
      }

      await updateDispatchJobStatus(jobId, {
        status: "failed",
        detail: looksUnauthed
          ? "检测到本机 codebuddy 尚未登录：请先打开终端执行 `codebuddy` 登录您的 WorkBuddy 账号后再试。"
          : "CodeBuddy CLI 已结束，但未在收件箱检测到预期格式文件，请点开「执行日志」查看具体输出。",
        cliLog: `${logBuf}\n[EXIT 0] 未检测到目标文件落盘。`,
      });
      } finally {
        activePipelineJobIds.delete(jobId);
      }
    });
  } catch (err: unknown) {
    activePipelineJobIds.delete(jobId);
    if (cancelledJobIds.has(jobId)) {
      cancelledJobIds.delete(jobId);
      return;
    }
    const msg = err instanceof Error ? err.message : String(err);
    await updateDispatchJobStatus(jobId, {
      status: "failed",
      detail: `后台生成管线异常：${msg}`,
      cliLog: `${logBuf}\n[ERROR] ${msg}`,
    });
  }
}

/**
 * 主动派发研学生成任务至 WorkBuddy / CodeBuddy：
 * - cli（默认 · 共享 WorkBuddy 积分）：秒级返回 running 任务并在后台并行执行「底稿提取 + 全页 gpt-image-2.6 配图 + CodeBuddy CLI 流式生成」
 * - enterprise_wma：调用 WorkBuddy 企业版托管智能体 WMA v2 OpenAPI
 * - task_queue / webhook：本地 /loop 任务队列或自定义 Webhook
 */
export async function dispatchToWorkBuddy(input: DispatchRequestInput): Promise<WorkBuddyDispatchJob> {
  const { project, settings, target, customNote } = input;
  const mode: WorkBuddyDispatchMode = input.mode || settings.workBuddyDispatchMode || "cli";
  const defaultFormats =
    target === "proposal"
      ? project.exportPreferences?.proposalFormats || ["docx", "pptx"]
      : target === "all"
      ? Array.from(
          new Set([
            ...(project.exportPreferences?.proposalFormats || ["docx", "pptx"]),
            ...(project.exportPreferences?.handbookFormats || ["docx", "pptx"]),
          ])
        )
      : project.exportPreferences?.handbookFormats || ["docx", "pptx"];

  const formats = Array.from(new Set(input.formats?.length ? input.formats : defaultFormats));
  if (!formats.length) throw new Error("请先勾选至少一种交付格式");

  // 1. 同步最新项目上下文至本地 context/
  const jobId = `wb_job_${crypto.randomUUID()}`;
  const exported = await exportProjectContextForWorkBuddy(project, settings, jobId);
  const { inboxDir } = getWorkBuddyPaths();

  const isProposalTarget = target === "proposal";
  const activeLayoutMode: PageLayoutMode = isProposalTarget
    ? project.exportPreferences?.proposalPageLayout || "landscape_16_9"
    : project.exportPreferences?.handbookPageLayout || "portrait_a4";
  const activePageCount = isProposalTarget
    ? project.exportPreferences?.proposalPageCount || 0
    : project.exportPreferences?.handbookPageCount || 0;

  const now = new Date().toISOString();

  // ==================== 默认主模式：CodeBuddy / WorkBuddy CLI 非阻塞极速派发 ====================
  if (mode === "cli") {
    const cliCmd = (settings.workBuddyCliCommand || "codebuddy").trim();
    const detected = await detectWorkBuddyCli(cliCmd);

    const layoutTag = pageLayoutLabel(activeLayoutMode);
    const pageCountTag = activePageCount > 0 ? ` · 规定页数：${activePageCount} 页` : " · 页数：自动（每天独立成页）";
    const startTs = new Date().toLocaleTimeString("zh-CN");
    const handbookOnlyTarget =
      target === "handbook_student" || target === "handbook_teacher" || target === "handbook_both";
    const pureVectorHandbook =
      handbookOnlyTarget && shouldPreferVectorPrintHandbook(project, customNote, Boolean(input.visualRemodel));
    const initHeader = [
      `[${startTs}] ⚡ 已启动${input.visualRemodel ? "「Image 2.6 全页视觉重塑 + 100% 内容保真」" : pureVectorHandbook ? "「印刷矢量优先 + 内容保真」" : "「高清场景配图 × 矢量文字印刷混合」"}管线`,
      `目标：${describeDispatchTarget(target)}（格式：${formats.map((f) => f.toUpperCase()).join(" / ")} · 版面：${layoutTag}${pageCountTag}）`,
      pureVectorHandbook
        ? `正在后台并行执行：① 原有完整底稿提取（防删字丢内容） → ② 知识库样板与印刷矢量排版规范 → ③ CodeBuddy CLI 流式排版与防溢出渲染...`
        : `正在后台并行执行：① 原有完整底稿提取（防删字丢内容） → ② 知识库样板与印刷级高清场景配图（自动 2.5x 优化） → ③ CodeBuddy CLI 流式排版与防溢出渲染...`,
      "",
    ].join("\n");

    const cliJob: WorkBuddyDispatchJob = {
      id: jobId,
      briefMdPath: exported.briefMdPath,
      briefJsonPath: exported.briefJsonPath,
      projectId: project.id,
      projectName: project.name,
      target,
      formats,
      mode,
      status: detected.available && detected.detectedCommand ? "running" : "failed",
      prompt: "正在后台提取原有完整底稿并并行生成全页专属配图，完成后将自动填充完整执行指令...",
      createdAt: now,
      updatedAt: now,
      detail:
        detected.available && detected.detectedCommand
          ? pureVectorHandbook
            ? "已秒级启动后台印刷矢量排版管线：正在提取原有完整底稿与知识库样板..."
            : "已秒级启动后台印刷混合管线：正在提取原有完整底稿并并发调用 gpt-image-2.6 生成高清场景配图..."
          : `未在本机找到命令行工具「${cliCmd}」。请先运行 npm install -g @tencent-ai/codebuddy-code 安装，然后在终端执行 codebuddy 用您的 WorkBuddy 账号登录一次。`,
      cliLog: detected.available && detected.detectedCommand ? initHeader : undefined,
    };

    await upsertDispatchJob(cliJob);

    if (!detected.available || !detected.detectedCommand) {
      return cliJob;
    }

    void runLocalCliPipelineInBackground({
      jobId,
      input,
      formats,
      detectedCommand: detected.detectedCommand,
      detectedVersion: detected.version,
      exportedBriefMdPath: exported.briefMdPath,
      initialLog: initHeader,
    });

    return cliJob;
  }

  // ==================== 非 CLI 模式（enterprise_wma / task_queue / webhook） ====================
  const selectedRefIds =
    input.referenceDocIds !== undefined
      ? input.referenceDocIds
      : isProposalTarget
      ? project.exportPreferences?.proposalReferenceIds
      : project.exportPreferences?.handbookReferenceIds;

  const imgCfg = {
    enabled: settings.imageGenEnabled !== false,
    baseUrl: settings.imageGenBaseUrl || undefined,
    apiKey: settings.imageGenApiKey || undefined,
    model: settings.imageGenModel || undefined,
  };
  const resolvedImg = resolveImageGenConfig(imgCfg);

  const [refResult, sourceContentPack] = await Promise.all([
    (input.authUser?.role !== "admin"
      ? Promise.resolve([] as MaterializedReferencePack[])
      : materializeRagReferences({
          target: isProposalTarget ? "proposal" : "handbook",
          selectedDocIds: selectedRefIds,
          destination: project.form.destination,
          courseTheme: effectiveTheme(project.form),
          days: project.form.days,
          formats,
          ragConfig: {
            baseUrl: settings.ragBaseUrl || settings.kbApiBase || undefined,
            apiToken: settings.ragApiToken || settings.apiToken || undefined,
          },
        })
    ).catch(() => [] as MaterializedReferencePack[]),
    exportSourceContentToPreserve({
      jobId,
      project,
      target,
      sourceArtifactFileName: input.sourceArtifactFileName,
    }),
  ]);

  const prompt =
    mode === "enterprise_wma"
      ? buildSelfContainedCloudPrompt({
          project,
          settings,
          target,
          formats,
          customNote,
          inboxDir,
          isLocalCli: false,
          referencePacks: refResult,
          visualAssets: [],
          sourceContentPack,
          imageModel: resolvedImg.model,
          visualRemodel: Boolean(input.visualRemodel),
        })
      : buildLocalWorkBuddyPrompt({
          project,
          target,
          formats,
          customNote,
          briefMdPath: exported.briefMdPath,
          sourceContentPack,
          jobId,
        });

  const baseJob: WorkBuddyDispatchJob = {
    id: jobId,
    briefMdPath: exported.briefMdPath,
    briefJsonPath: exported.briefJsonPath,
    projectId: project.id,
    projectName: project.name,
    target,
    formats,
    mode,
    status: "pending",
    prompt,
    createdAt: now,
    updatedAt: now,
    detail:
      mode === "enterprise_wma"
        ? "正在连接 WorkBuddy 企业版 WMA 开放平台并创建云端智能体会话..."
        : mode === "task_queue"
        ? "已写入待办任务单（pending-task.json），等待 WorkBuddy /loop 自动监听接单生成并回传..."
        : "正在向配置的 WorkBuddy Webhook / API 发送主动触发请求...",
  };

  await upsertDispatchJob(baseJob);

  // ==================== 企业版 WMA 托管智能体模式 ====================
  if (mode === "enterprise_wma") {
    const cfg = resolveWmaConfig(settings);
    const check = validateWmaConfig(cfg, true);
    if (!check.valid) {
      const failed = await updateDispatchJobStatus(jobId, {
        status: "failed",
        detail: `WorkBuddy 企业版 WMA 配置不完整，请先填写：${check.missing.join("、")}（或在 .env.local 配置 WORKBUDDY_WMA_* 环境变量）。`,
      });
      return failed || baseJob;
    }

    try {
      const session = await createWmaSession(cfg);
      const ts = new Date().toLocaleTimeString("zh-CN");
      const initLog = [
        `[${ts}] ✓ 已创建 WorkBuddy 企业版 WMA 会话`,
        `  - EnterpriseId: ${cfg.enterpriseId}`,
        `  - AgentId: ${cfg.agentId}${cfg.versionId ? ` (Version: ${cfg.versionId})` : ""}`,
        `  - SessionId: ${session.sessionId}`,
        `  - Endpoint: ${session.endpointUrl}`,
        session.requestId ? `  - RequestId: ${session.requestId}` : "",
      ]
        .filter(Boolean)
        .join("\n");

      const running = await updateDispatchJobStatus(jobId, {
        status: "running",
        sessionId: session.sessionId,
        endpointUrl: session.endpointUrl,
        requestId: session.requestId,
        detail: `已创建企业版会话 ${session.sessionId}，WorkBuddy 云端智能体正在真实生成${describeDispatchTarget(target)}...`,
        cliLog: initLog,
      });

      runWmaGenerationInBackground({
        jobId,
        cfg,
        session,
        projectName: project.name,
        projectId: project.id,
        target,
        prompt,
        initialLog: initLog,
      });

      return running || baseJob;
    } catch (err: unknown) {
      const msg = err instanceof Error ? err.message : String(err);
      const failed = await updateDispatchJobStatus(jobId, {
        status: "failed",
        detail: msg,
        cliLog: `[ERROR] ${msg}`,
      });
      return failed || baseJob;
    }
  }

  // ==================== 本地任务队列 + WorkBuddy /loop 监听 ====================
  if (mode === "task_queue") {
    return baseJob;
  }

  // ==================== 自定义 Webhook 主动派发 ====================
  const webhookUrl = (settings.workBuddyWebhookUrl || "").trim();
  if (!/^https?:\/\/.+/i.test(webhookUrl)) {
    const failed = await updateDispatchJobStatus(jobId, {
      status: "failed",
      detail: "请先在配置中填写合法的 http(s) Webhook / API 触发地址。",
    });
    return failed || baseJob;
  }

  const callbackBase = (input.callbackBaseUrl || "http://localhost:3000").replace(/\/$/, "");
  const payload = {
    event_type: "study_tour_generate",
    jobId,
    target,
    formats,
    projectId: project.id,
    projectName: project.name,
    message: {
      role: "user",
      content: prompt,
    },
    prompt,
    context: {
      form: project.form,
      plan: project.plan,
      budget: project.budget,
      briefMdPath: exported.briefMdPath,
      briefJsonPath: exported.briefJsonPath,
    },
    callback: {
      webhookUrl: `${callbackBase}/api/workbuddy/webhook`,
      dispatchStatusUrl: `${callbackBase}/api/workbuddy/dispatch`,
    },
  };

  try {
    const headers: Record<string, string> = {
      "Content-Type": "application/json",
    };
    const token = settings.workBuddyWebhookToken?.trim();
    if (token) {
      headers["Authorization"] = `Bearer ${token}`;
      headers["X-WorkBuddy-Token"] = token;
    }

    const controller = new AbortController();
    const timeoutId = setTimeout(() => controller.abort(), 12_000);
    const resp = await fetch(webhookUrl, {
      method: "POST",
      headers,
      body: JSON.stringify(payload),
      signal: controller.signal,
    });
    clearTimeout(timeoutId);

    const respText = await resp.text().catch(() => "");
    if (!resp.ok) {
      const failed = await updateDispatchJobStatus(jobId, {
        status: "failed",
        detail: `Webhook 触发返回 HTTP ${resp.status}：${respText.slice(0, 220) || resp.statusText}`,
      });
      return failed || baseJob;
    }

    const dispatched = await updateDispatchJobStatus(jobId, {
      status: "dispatched",
      detail: `已成功通过 Webhook 派发给 WorkBuddy（HTTP ${resp.status}），等待生成完成后回传展示...`,
      cliLog: respText ? `Webhook 响应：${respText.slice(0, 600)}` : undefined,
    });
    return dispatched || baseJob;
  } catch (err: unknown) {
    const msg = err instanceof Error ? err.message : String(err);
    const failed = await updateDispatchJobStatus(jobId, {
      status: "failed",
      detail: `Webhook 网络请求失败：${msg}`,
    });
    return failed || baseJob;
  }
}

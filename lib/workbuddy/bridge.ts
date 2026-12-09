import fs from "fs/promises";
import path from "path";
import crypto from "crypto";
import JSZip from "jszip";
import { AppSettings, DocumentSection, Project, isTeacherFreeMeal, isTeacherFreeTicket } from "@/types/project";
import {
  WorkBuddyArtifact,
  WorkBuddyFileFormat,
  WorkBuddySlidePreview,
  WorkBuddySource,
  WorkBuddySyncSnapshot,
  WorkBuddyTarget,
} from "@/types/workbuddy";
import {
  detectWorkBuddyCli,
  ensureWorkBuddyDirs,
  getServerEnvWmaStatus,
  getWorkBuddyPaths,
  reconcileJobsWithArtifacts,
} from "./jobs";
import { getOrderedSlideParts } from "./pptxSlideOrder";

export { ensureWorkBuddyDirs, getWorkBuddyPaths } from "./jobs";

interface ManifestRecord {
  fileName: string;
  target?: WorkBuddyTarget;
  title?: string;
  source?: WorkBuddySource;
  updatedAt?: string;
  projectId?: string;
}

interface SyncManifest {
  lastContextExportAt?: string;
  records: Record<string, ManifestRecord>;
}

const SUPPORTED_EXTS: Record<string, WorkBuddyFileFormat> = {
  ".md": "md",
  ".markdown": "md",
  ".txt": "txt",
  ".docx": "docx",
  ".pptx": "pptx",
  ".pdf": "pdf",
};

// 按文件 mtime+size 缓存解析后的 DOCX/PPTX/MD 内容，避免每次轮询重复 JSZip 解压吃满 CPU/内存
interface ParsedFileCacheEntry {
  sig: string;
  markdown?: string;
  slides?: WorkBuddySlidePreview[];
  sections?: DocumentSection[];
  target: WorkBuddyTarget;
}
const parsedFileCache = new Map<string, ParsedFileCacheEntry>();

async function readManifest(): Promise<SyncManifest> {
  const { manifestPath } = getWorkBuddyPaths();
  try {
    const raw = await fs.readFile(manifestPath, "utf-8");
    const parsed = JSON.parse(raw);
    return {
      lastContextExportAt: parsed.lastContextExportAt,
      records: parsed.records || {},
    };
  } catch {
    return { records: {} };
  }
}

async function writeManifest(manifest: SyncManifest) {
  await ensureWorkBuddyDirs();
  const { manifestPath } = getWorkBuddyPaths();
  await fs.writeFile(manifestPath, JSON.stringify(manifest, null, 2), "utf-8");
}

function decodeXmlEntities(str: string): string {
  return str
    .replace(/&amp;/g, "&")
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">")
    .replace(/&quot;/g, '"')
    .replace(/&apos;/g, "'")
    .replace(/&#(\d+);/g, (_, num) => String.fromCharCode(Number(num)))
    .replace(/&#x([0-9a-fA-F]+);/g, (_, hex) => String.fromCharCode(parseInt(hex, 16)));
}

export function inferTargetFromNameAndText(fileName: string, textHint = ""): WorkBuddyTarget {
  const fnLower = fileName.toLowerCase();
  // 1. 优先严格按文件名归类，避免方案正文里的「学生 180 + 教师 12」造成误判
  if (/手册|handbook|任务单/.test(fnLower)) {
    if (/教师手册|带队手册|老师版|teacher/.test(fnLower)) {
      return "handbook_teacher";
    }
    return "handbook_student";
  }
  if (/方案|proposal|规划|汇报/.test(fnLower)) {
    return "proposal";
  }

  // 2. 文件名无明确关键词时，仅依据文档标题区精准短语判断（不匹配泛词「学生/教师」）
  const headLower = textHint.slice(0, 200).toLowerCase();
  if (/研学手册|学生手册|致同学的一封信|handbook/.test(headLower)) {
    return "handbook_student";
  }
  if (/教师带队手册|带队教师手册/.test(headLower)) {
    return "handbook_teacher";
  }
  return "proposal";
}

export function splitMarkdownToSections(markdown: string, target: WorkBuddyTarget): DocumentSection[] {
  const now = new Date().toISOString();
  const trimmed = markdown.trim();
  if (!trimmed) return [];

  // 手册优先按 --- 分页，否则按二级标题拆分
  let chunks: string[] = [];
  if (target !== "proposal" && /\n---\n/.test(trimmed)) {
    chunks = trimmed
      .split(/\n---\n/)
      .map((s) => s.trim())
      .filter(Boolean);
  } else {
    const byH2 = trimmed
      .split(/(?=^##\s+)/m)
      .map((s) => s.trim())
      .filter(Boolean);
    chunks = byH2.length > 0 ? byH2 : [trimmed];
  }

  return chunks.map((chunk, idx) => {
    const headingMatch = chunk.match(/^#{1,3}\s+(.+)$/m);
    const title = headingMatch ? headingMatch[1].trim() : `第 ${idx + 1} 部分`;
    return {
      id: `wb_sec_${idx + 1}`,
      key: `wb_sec_${idx + 1}`,
      title,
      content: chunk,
      status: "done",
      updatedAt: now,
    };
  });
}

/**
 * 解析 WorkBuddy 生成的 .docx 文件，提取段落标题与表格为清晰 Markdown
 */
export async function parseDocxToMarkdown(buf: Buffer): Promise<string> {
  const zip = await JSZip.loadAsync(buf);
  const docXmlFile = zip.file("word/document.xml");
  if (!docXmlFile) return "";
  const xml = await docXmlFile.async("string");

  const blocks: string[] = [];
  // 按文档顺序提取 <w:tbl> 和顶层 <w:p>
  const bodyMatch = xml.match(/<w:body[^>]*>([\s\S]*?)<\/w:body>/);
  const bodyXml = bodyMatch ? bodyMatch[1] : xml;

  const tokenRegex = /<w:tbl\b[\s\S]*?<\/w:tbl>|<w:p\b[\s\S]*?<\/w:p>/g;
  const matches = bodyXml.match(tokenRegex) || [];

  for (const token of matches) {
    if (token.startsWith("<w:tbl")) {
      const rowMatches = token.match(/<w:tr\b[\s\S]*?<\/w:tr>/g) || [];
      const tableRows: string[][] = [];
      for (const rowXml of rowMatches) {
        const cellMatches = rowXml.match(/<w:tc\b[\s\S]*?<\/w:tc>/g) || [];
        const cells = cellMatches.map((cellXml) => {
          const texts = Array.from(cellXml.matchAll(/<w:t[^>]*>([\s\S]*?)<\/w:t>/g)).map((m) =>
            decodeXmlEntities(m[1])
          );
          return texts.join("").replace(/\s+/g, " ").trim();
        });
        if (cells.length > 0) tableRows.push(cells);
      }
      if (tableRows.length > 0) {
        const colCount = Math.max(...tableRows.map((r) => r.length));
        const header = tableRows[0].concat(Array(Math.max(0, colCount - tableRows[0].length)).fill(""));
        const sep = Array(colCount).fill(":---");
        const mdRows = [
          `| ${header.join(" | ")} |`,
          `| ${sep.join(" | ")} |`,
          ...tableRows.slice(1).map((r) => {
            const padded = r.concat(Array(Math.max(0, colCount - r.length)).fill(""));
            return `| ${padded.join(" | ")} |`;
          }),
        ];
        blocks.push(mdRows.join("\n"));
      }
    } else {
      const texts = Array.from(token.matchAll(/<w:t[^>]*>([\s\S]*?)<\/w:t>/g)).map((m) =>
        decodeXmlEntities(m[1])
      );
      const line = texts.join("").trim();
      if (!line) continue;

      const styleMatch = token.match(/<w:pStyle\s+w:val="([^"]+)"/);
      const styleVal = styleMatch?.[1] || "";
      if (/Heading1|Title|1/i.test(styleVal) && styleVal.length <= 12) {
        blocks.push(`# ${line}`);
      } else if (/Heading2|2/i.test(styleVal) && styleVal.length <= 12) {
        blocks.push(`## ${line}`);
      } else if (/Heading3|3/i.test(styleVal) && styleVal.length <= 12) {
        blocks.push(`### ${line}`);
      } else if (/^[一二三四五六七八九十]+、/.test(line)) {
        blocks.push(`## ${line}`);
      } else {
        blocks.push(line);
      }
    }
  }

  return blocks.join("\n\n");
}

/**
 * 解析 WorkBuddy 生成的 .pptx 演示文稿，按页提取标题与正文要点，供网页端幻灯片预览
 */
export async function parsePptxSlides(buf: Buffer): Promise<{
  slides: WorkBuddySlidePreview[];
  markdown: string;
}> {
  const zip = await JSZip.loadAsync(buf);
  const slideEntries = await getOrderedSlideParts(zip);

  const slides: WorkBuddySlidePreview[] = [];

  for (let idx = 0; idx < slideEntries.length; idx++) {
    const xml = await zip.file(slideEntries[idx].slidePath)!.async("string");
    const paragraphs = xml.match(/<a:p\b[\s\S]*?<\/a:p>/g) || [];
    const lines: string[] = [];

    for (const pXml of paragraphs) {
      const texts = Array.from(pXml.matchAll(/<a:t[^>]*>([\s\S]*?)<\/a:t>/g)).map((m) =>
        decodeXmlEntities(m[1])
      );
      const joined = texts.join("").trim();
      if (joined) lines.push(joined);
    }

    const dedup = lines.filter((l, i) => i === 0 || l !== lines[i - 1]);
    const title = dedup[0] || `第 ${idx + 1} 页`;
    const bullets = dedup.slice(1);

    slides.push({
      index: idx + 1,
      title,
      bullets,
    });
  }

  const markdown = slides
    .map(
      (s) =>
        `## 第 ${s.index} 页 · ${s.title}\n\n${
          s.bullets.length > 0 ? s.bullets.map((b) => `- ${b}`).join("\n") : "_（封面 / 视觉展示页）_"
        }`
    )
    .join("\n\n---\n\n");

  return { slides, markdown };
}

/**
 * 将网页端当前项目需求、规划与报价导出给 WorkBuddy 读取
 */
export async function exportProjectContextForWorkBuddy(project: Project, settings: AppSettings) {
  await ensureWorkBuddyDirs();
  const { contextDir, inboxDir } = getWorkBuddyPaths();
  const now = new Date().toISOString();

  const jsonPayload = {
    exportedAt: now,
    projectId: project.id,
    projectName: project.name,
    orgProfile: {
      orgName: settings.orgName,
      orgQualification: settings.orgQualification,
      orgStyle: settings.orgStyle,
      contactPhone: settings.contactPhone,
    },
    form: project.form,
    plan: project.plan,
    resources: project.resources,
    budget: project.budget,
    exportPreferences: project.exportPreferences || {
      proposalFormats: ["docx", "pptx"],
      handbookFormats: ["docx", "pptx"],
    },
    inboxDir,
  };

  await fs.writeFile(
    path.join(contextDir, "current-project-brief.json"),
    JSON.stringify(jsonPayload, null, 2),
    "utf-8"
  );

  const f = project.form;
  const briefMd = [
    `# 当前研学项目任务书（来自 研学Agent 网页端）`,
    "",
    `- **项目名称**：${project.name}`,
    `- **主办学校**：${f.schoolName || "待填"}（${f.grades.join("、") || "待选年级"}）`,
    `- **师生人数**：学生 ${f.studentCount} 人 + 带队教师 ${f.teacherCount} 人`,
    `- **费用政策**：餐饮：${isTeacherFreeMeal(f) ? "老师免费" : "师生全员计费"}；门票：${
      isTeacherFreeTicket(f) ? "老师免费" : "师生全员计费"
    }；交通大巴：${f.teacherFreeTransport ? "老师免费" : "师生全员分摊"}`,
    `- **研学路线**：${f.departure || "待定"} → ${f.destination || "待定"}（${f.startDate} 至 ${f.endDate}，共 ${f.days} 天）`,
    `- **课程主线**：${f.courseTheme || "待定"}`,
    `- **预算标准**：${f.budgetType === "per_person" ? "人均" : "总额"} ¥${f.budgetAmount}${
      project.budget ? `（已核算总计 ¥${project.budget.total}，学生人均 ¥${project.budget.perPerson}）` : ""
    }`,
    settings.orgName?.trim() || settings.orgQualification?.trim()
      ? `- **机构主体**：${[
          settings.orgName?.trim(),
          settings.orgQualification?.trim() ? `（${settings.orgQualification.trim()}）` : "",
        ]
          .filter(Boolean)
          .join("")}`
      : "- **机构主体**：未指定（切勿虚构承办机构名称或资质号）",
    "",
    `## 交付回传规范（WorkBuddy 生成后请保存到以下目录，本网页将自动实时解析展示）`,
    `- **同步收件箱目录**：\`${inboxDir}\``,
    `- **命名约定**：`,
    `  - 研学方案：文件名包含「方案」（如 \`${project.name}_研学方案.md\` / \`.docx\` / \`.pptx\` / \`.pdf\`）`,
    `  - 学生研学手册：文件名包含「学生」（如 \`${project.name}_学生研学手册.md\` / \`.docx\` / \`.pptx\`）`,
    `  - 教师带队手册：文件名包含「教师」或「带队」（如 \`${project.name}_教师带队手册.md\` / \`.docx\` / \`.pptx\`）`,
    "",
    project.plan
      ? `## 已有智能规划清单\n\`\`\`json\n${JSON.stringify(project.plan, null, 2)}\n\`\`\``
      : "",
    project.budget
      ? `## 已有分项预算表\n\`\`\`json\n${JSON.stringify(project.budget, null, 2)}\n\`\`\``
      : "",
  ]
    .filter(Boolean)
    .join("\n");

  await fs.writeFile(path.join(contextDir, "current-project-brief.md"), briefMd, "utf-8");

  const manifest = await readManifest();
  manifest.lastContextExportAt = now;
  await writeManifest(manifest);

  return {
    exportedAt: now,
    briefJsonPath: path.join(contextDir, "current-project-brief.json"),
    briefMdPath: path.join(contextDir, "current-project-brief.md"),
    inboxDir,
  };
}

export async function readExportedContext() {
  const { contextDir } = getWorkBuddyPaths();
  const jsonPath = path.join(contextDir, "current-project-brief.json");
  const mdPath = path.join(contextDir, "current-project-brief.md");
  try {
    const [jsonStr, mdStr] = await Promise.all([
      fs.readFile(jsonPath, "utf-8"),
      fs.readFile(mdPath, "utf-8").catch(() => ""),
    ]);
    return { found: true, data: JSON.parse(jsonStr), markdown: mdStr };
  } catch {
    return { found: false, data: null, markdown: "" };
  }
}

export async function getWorkBuddyArtifactProjectId(fileName: string): Promise<string | undefined> {
  const manifest = await readManifest();
  return manifest.records[path.basename(fileName)]?.projectId;
}

/**
 * 接收来自 WorkBuddy（MCP / Webhook）的产物并落盘至 inbox 目录
 */
export async function saveWorkBuddyArtifact(params: {
  target: WorkBuddyTarget;
  format: WorkBuddyFileFormat;
  fileName?: string;
  title?: string;
  content?: string;
  base64?: string;
  source: WorkBuddySource;
  projectId?: string;
}): Promise<WorkBuddyArtifact> {
  await ensureWorkBuddyDirs();
  const { inboxDir } = getWorkBuddyPaths();

  const ext = `.${params.format}`;
  const defaultPrefix =
    params.target === "proposal"
      ? "WorkBuddy_研学方案"
      : params.target === "handbook_student"
      ? "WorkBuddy_学生研学手册"
      : "WorkBuddy_教师带队手册";

  const rawName = params.fileName?.trim() || `${defaultPrefix}${ext}`;
  const safeBase = path.basename(rawName).replace(/[\\/:*?"<>|]/g, "_");
  const finalName = safeBase.toLowerCase().endsWith(ext) ? safeBase : `${safeBase}${ext}`;
  const fullPath = path.join(inboxDir, finalName);

  if (params.base64) {
    const bin = Buffer.from(params.base64, "base64");
    await fs.writeFile(fullPath, bin);
  } else if (typeof params.content === "string") {
    await fs.writeFile(fullPath, params.content, "utf-8");
  } else {
    throw new Error("缺少文件内容（需提供 content 或 base64）");
  }

  const now = new Date().toISOString();
  const manifest = await readManifest();
  manifest.records[finalName] = {
    fileName: finalName,
    target: params.target,
    title: params.title || finalName.replace(/\.[^.]+$/, ""),
    source: params.source,
    updatedAt: now,
    projectId: params.projectId || manifest.records[finalName]?.projectId,
  };
  await writeManifest(manifest);

  const snapshot = await scanWorkBuddyInbox();
  const found = snapshot.artifacts.find((a) => a.fileName === finalName);
  if (!found) {
    throw new Error("写入产物后读取失败");
  }
  return found;
}

export async function removeWorkBuddyArtifact(fileName: string) {
  const { inboxDir } = getWorkBuddyPaths();
  const safeName = path.basename(fileName);
  const fullPath = path.join(inboxDir, safeName);
  await fs.unlink(fullPath).catch(() => {});
  const manifest = await readManifest();
  delete manifest.records[safeName];
  await writeManifest(manifest);
}

/**
 * 给收件箱中已存在的文件打上项目归属标记（用于外部 CLI / 手动落盘、未经 saveWorkBuddyArtifact 的文件）
 */
export async function stampWorkBuddyArtifactsProject(fileNames: string[], projectId: string) {
  if (!projectId || fileNames.length === 0) return;
  const manifest = await readManifest();
  let changed = false;
  for (const rawName of fileNames) {
    const safeName = path.basename(rawName);
    const existing = manifest.records[safeName];
    if (existing?.projectId === projectId) continue;
    manifest.records[safeName] = {
      ...existing,
      fileName: safeName,
      projectId,
    };
    changed = true;
  }
  if (changed) {
    await writeManifest(manifest);
  }
}

/**
 * 扫描 workbuddy-sync/inbox 目录并解析所有 WorkBuddy 产物（.md / .docx / .pptx / .pdf）
 */
export async function scanWorkBuddyInbox(): Promise<WorkBuddySyncSnapshot> {
  await ensureWorkBuddyDirs();
  const { syncDir, inboxDir, tasksDir, pendingTaskFilePath, mcpScriptPath, skillFilePath } =
    getWorkBuddyPaths();
  const manifest = await readManifest();

  const entries = await fs.readdir(inboxDir, { withFileTypes: true }).catch(() => []);
  const artifacts: WorkBuddyArtifact[] = [];
  const revParts: string[] = [];
  const seenFiles = new Set<string>();

  for (const entry of entries) {
    if (!entry.isFile() || entry.name.startsWith(".")) continue;
    const ext = path.extname(entry.name).toLowerCase();
    const format = SUPPORTED_EXTS[ext];
    if (!format) continue;

    const fullPath = path.join(inboxDir, entry.name);
    const stat = await fs.stat(fullPath).catch(() => null);
    if (!stat) continue;

    seenFiles.add(entry.name);
    const meta = manifest.records[entry.name];
    const sig = `${stat.size}:${Math.round(stat.mtimeMs)}:${meta?.target || ""}`;
    revParts.push(`${entry.name}:${sig}`);

    let cached = parsedFileCache.get(entry.name);
    if (!cached || cached.sig !== sig) {
      let markdown: string | undefined;
      let slides: WorkBuddySlidePreview[] | undefined;

      try {
        if (format === "md" || format === "txt") {
          markdown = await fs.readFile(fullPath, "utf-8");
        } else if (format === "docx") {
          const buf = await fs.readFile(fullPath);
          markdown = await parseDocxToMarkdown(buf);
        } else if (format === "pptx") {
          const buf = await fs.readFile(fullPath);
          const parsed = await parsePptxSlides(buf);
          slides = parsed.slides;
          markdown = parsed.markdown;
        }
      } catch {
        markdown = undefined;
      }

      const target: WorkBuddyTarget =
        meta?.target || inferTargetFromNameAndText(entry.name, markdown || "");
      const sections = markdown ? splitMarkdownToSections(markdown, target) : undefined;
      cached = { sig, markdown, slides, sections, target };
      parsedFileCache.set(entry.name, cached);
    }

    const title = meta?.title || entry.name.replace(/\.[^.]+$/, "");

    artifacts.push({
      id: crypto.createHash("md5").update(entry.name).digest("hex").slice(0, 12),
      fileName: entry.name,
      title,
      target: cached.target,
      format,
      source: meta?.source || "local_folder",
      sizeBytes: stat.size,
      updatedAt: meta?.updatedAt || stat.mtime.toISOString(),
      fileUrl: `/api/workbuddy/file?name=${encodeURIComponent(entry.name)}&t=${Math.round(stat.mtimeMs)}`,
      projectId: meta?.projectId,
      markdown: cached.markdown,
      sections: cached.sections,
      slides: cached.slides,
    });
  }

  // 清理已删除文件的缓存，避免内存泄漏
  for (const key of Array.from(parsedFileCache.keys())) {
    if (!seenFiles.has(key)) {
      parsedFileCache.delete(key);
    }
  }

  artifacts.sort((a, b) => new Date(b.updatedAt).getTime() - new Date(a.updatedAt).getTime());

  // 自动核销已完成回传的派发任务，并检查本机 CLI 可用状态（已做进程级缓存）
  const [jobs, cliStatus] = await Promise.all([
    reconcileJobsWithArtifacts(artifacts),
    detectWorkBuddyCli(),
  ]);

  const jobSig = jobs.map((j) => `${j.id}:${j.status}:${j.updatedAt}`).join("|");
  const revision = crypto
    .createHash("md5")
    .update(`${revParts.sort().join("|") || "empty"}##${jobSig}`)
    .digest("hex")
    .slice(0, 12);

  return {
    revision,
    syncDir,
    inboxDir,
    tasksDir,
    pendingTaskFilePath,
    mcpScriptPath,
    skillFilePath,
    artifacts,
    jobs,
    cliStatus,
    enterpriseEnv: getServerEnvWmaStatus(),
    lastContextExportAt: manifest.lastContextExportAt,
  };
}

import fs from "fs/promises";
import path from "path";
import crypto from "crypto";
import JSZip from "jszip";
import { AppSettings, DocumentSection, Project, effectiveTheme, isTeacherFreeMeal, isTeacherFreeTicket } from "@/types/project";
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

import { withManifest, writeArtifact } from "./artifactWriter.cjs";
export { ensureWorkBuddyDirs, getWorkBuddyPaths } from "./jobs";

interface ManifestRecord {
  fileName: string;
  target?: WorkBuddyTarget;
  title?: string;
  source?: WorkBuddySource;
  updatedAt?: string;
  projectId?: string;
  jobId?: string;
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

// 跨 HMR / 进程级持久化解析缓存 + 极速 fastSig 快照短路：
// 避免每次轮询或热更新重复 JSZip 解压 240MB+ 的 PPTX/DOCX 文件，响应从 ~2200ms 降至 <1ms
interface ParsedFileCacheEntry {
  sig: string;
  markdown?: string;
  slides?: WorkBuddySlidePreview[];
  sections?: DocumentSection[];
  target: WorkBuddyTarget;
}

interface BridgeRuntimeCache {
  parsedFileCache: Map<string, ParsedFileCacheEntry>;
  diskIndexLoaded: boolean;
  dirsEnsured: boolean;
  lastSnapshot: { fastSig: string; snapshot: WorkBuddySyncSnapshot } | null;
}

const globalForBridge = globalThis as typeof globalThis & {
  __wbBridgeCache?: BridgeRuntimeCache;
};
const bridgeCache: BridgeRuntimeCache =
  globalForBridge.__wbBridgeCache ||
  (globalForBridge.__wbBridgeCache = {
    parsedFileCache: new Map<string, ParsedFileCacheEntry>(),
    diskIndexLoaded: false,
    dirsEnsured: false,
    lastSnapshot: null,
  });

const parsedFileCache = bridgeCache.parsedFileCache;

function getParsedIndexPath(): string {
  return path.join(getWorkBuddyPaths().syncDir, ".parsed-index.json");
}

async function ensureDiskIndexLoaded() {
  if (bridgeCache.diskIndexLoaded) return;
  bridgeCache.diskIndexLoaded = true;
  try {
    const raw = await fs.readFile(getParsedIndexPath(), "utf-8");
    const parsed = JSON.parse(raw) as Record<string, ParsedFileCacheEntry>;
    if (parsed && typeof parsed === "object") {
      for (const [k, v] of Object.entries(parsed)) {
        if (v && typeof v.sig === "string") {
          parsedFileCache.set(k, v);
        }
      }
    }
  } catch {
    // 首次冷启动尚无索引文件，正常按需构建
  }
}

let indexSaveTimer: ReturnType<typeof setTimeout> | null = null;
function scheduleSaveDiskIndex() {
  if (indexSaveTimer) return;
  indexSaveTimer = setTimeout(() => {
    indexSaveTimer = null;
    const obj: Record<string, ParsedFileCacheEntry> = {};
    parsedFileCache.forEach((v, k) => {
      obj[k] = v;
    });
    const idxPath = getParsedIndexPath();
    const tmp = `${idxPath}.${process.pid}.tmp`;
    void fs
      .writeFile(tmp, JSON.stringify(obj), "utf-8")
      .then(() => fs.rename(tmp, idxPath))
      .catch(() => {});
  }, 400);
}

export function invalidateWorkBuddySnapshotCache() {
  bridgeCache.lastSnapshot = null;
}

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

async function editManifest(edit: (m: SyncManifest) => void | Promise<void>) {
  await ensureWorkBuddyDirs();
  const { manifestPath } = getWorkBuddyPaths();
  await withManifest(manifestPath, edit);
  bridgeCache.lastSnapshot = null;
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
export async function exportProjectContextForWorkBuddy(project: Project, settings: AppSettings, jobId?: string) {
  await ensureWorkBuddyDirs();
  const { contextDir: root, inboxDir } = getWorkBuddyPaths();
  const contextDir = jobId ? path.join(root, jobId) : root;
  await fs.mkdir(contextDir, { recursive: true });
  const now = new Date().toISOString();

  const jsonPayload = {
    exportedAt: now,
    jobId,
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
    ...(jobId ? {} : { inboxDir }),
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
    `- **课程主线**：${effectiveTheme(f) || "待定"}`,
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
    `## 交付回传规范`,
    jobId ? `- 任务 ID：${jobId}。请按任务指令指定路径输出，或通过 MCP / Webhook 携带该 jobId 回传。`
      : `- 请通过 MCP / Webhook 携带 projectId=${project.id} 回传。`,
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

  await editManifest(manifest => { manifest.lastContextExportAt = now; });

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
  jobId?: string;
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
  const name = safeBase.toLowerCase().endsWith(ext) ? safeBase : `${safeBase}${ext}`;
  const bytes = params.base64 ? Buffer.from(params.base64, "base64") : params.content;
  if (!bytes?.length) throw new Error("缺少文件内容（需提供 content 或 base64）");
  const finalName = await writeArtifact(getWorkBuddyPaths().manifestPath, inboxDir, name, bytes, {
    target: params.target, title: params.title, source: params.source, projectId: params.projectId, jobId: params.jobId,
  });
  parsedFileCache.delete(finalName);
  invalidateWorkBuddySnapshotCache();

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
  await editManifest(async manifest => {
    await fs.unlink(fullPath);
    delete manifest.records[safeName];
  });
  parsedFileCache.delete(safeName);
  bridgeCache.lastSnapshot = null;
  scheduleSaveDiskIndex();
}

/**
 * 给收件箱中已存在的文件打上项目归属标记（用于外部 CLI / 手动落盘、未经 saveWorkBuddyArtifact 的文件）
 */
export async function stampWorkBuddyArtifactsProject(fileNames: string[], projectId: string) {
  if (!projectId || fileNames.length === 0) return [] as string[];
  const { inboxDir } = getWorkBuddyPaths();
  const claimed: string[] = [];
  await editManifest(async manifest => {
    for (const rawName of fileNames) {
      const safeName = path.basename(rawName);
      const existing = manifest.records[safeName];
      if (existing?.projectId) continue;
      if (!(await fs.stat(path.join(inboxDir, safeName)).catch(() => null))?.isFile()) continue;
      manifest.records[safeName] = { ...existing, fileName: safeName, projectId };
      claimed.push(safeName);
    }
  });
  return claimed;
}

/**
 * 扫描 workbuddy-sync/inbox 目录并解析所有 WorkBuddy 产物（.md / .docx / .pptx / .pdf）
 * 内置两级极速缓存：
 * 1) 内存 fastSig（毫秒级并行 stat 校验）：无文件/任务变动时 <1ms 直接短路返回；
 * 2) 磁盘 .parsed-index.json：进程重启/热更新后直接命中解析索引，零重复 JSZip 解压。
 */
export async function scanWorkBuddyInbox(): Promise<WorkBuddySyncSnapshot> {
  if (!bridgeCache.dirsEnsured) {
    await ensureWorkBuddyDirs();
    bridgeCache.dirsEnsured = true;
  }
  await ensureDiskIndexLoaded();

  const {
    syncDir,
    inboxDir,
    tasksDir,
    pendingTaskFilePath,
    jobsFilePath,
    manifestPath,
    mcpScriptPath,
    skillFilePath,
  } = getWorkBuddyPaths();

  const [entries, manifestStat, jobsStat] = await Promise.all([
    fs.readdir(inboxDir, { withFileTypes: true }).catch(() => []),
    fs.stat(manifestPath).catch(() => null),
    fs.stat(jobsFilePath).catch(() => null),
  ]);

  const validFiles = entries.filter((entry) => {
    if (!entry.isFile() || entry.name.startsWith(".")) return false;
    if (entry.name.includes(".before-undo-delete-")) return false;
    const ext = path.extname(entry.name).toLowerCase();
    return Boolean(SUPPORTED_EXTS[ext]);
  });

  const statResults = await Promise.all(
    validFiles.map(async (entry) => {
      const fullPath = path.join(inboxDir, entry.name);
      const stat = await fs.stat(fullPath).catch(() => null);
      return stat ? { entry, fullPath, stat } : null;
    })
  );
  const fileStats = statResults.filter((x): x is NonNullable<typeof x> => x !== null);

  const fastParts = fileStats
    .map((f) => `${f.entry.name}:${f.stat.size}:${f.stat.mtimeMs}:${f.stat.ino}`)
    .sort();
  const fastSig = `${fastParts.join("|")}##m:${manifestStat?.ino}:${manifestStat?.mtimeMs}:${
    manifestStat?.size || 0
  }##j:${jobsStat?.ino}:${jobsStat?.mtimeMs}:${jobsStat?.size || 0}`;

  if (bridgeCache.lastSnapshot && bridgeCache.lastSnapshot.fastSig === fastSig) {
    return bridgeCache.lastSnapshot.snapshot;
  }

  const manifest = await readManifest();
  const revParts: string[] = [];
  const seenFiles = new Set<string>();
  let indexDirty = false;

  const artifacts = await Promise.all(
    fileStats.map(async ({ entry, fullPath, stat }) => {
      const ext = path.extname(entry.name).toLowerCase();
      const format = SUPPORTED_EXTS[ext];
      seenFiles.add(entry.name);
      const meta = manifest.records[entry.name];
      const sig = `${stat.ino}:${stat.size}:${stat.mtimeMs}:${meta?.target || ""}`;
      revParts.push(`${entry.name}:${sig}:${JSON.stringify(meta)}`);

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
        indexDirty = true;
      }

      const title = meta?.title || entry.name.replace(/\.[^.]+$/, "");

      return {
        id: crypto.createHash("md5").update(entry.name).digest("hex").slice(0, 12),
        fileName: entry.name,
        title,
        target: cached.target,
        format,
        source: meta?.source || "local_folder",
        sizeBytes: stat.size,
        updatedAt: new Date(Math.max(stat.mtimeMs, Date.parse(meta?.updatedAt || "") || 0)).toISOString(),
        fileUrl: `/api/workbuddy/file?name=${encodeURIComponent(entry.name)}&t=${Math.round(stat.mtimeMs)}`,
        projectId: meta?.projectId,
        jobId: meta?.jobId,
        markdown: cached.markdown,
        sections: cached.sections,
        slides: cached.slides,
      } satisfies WorkBuddyArtifact;
    })
  );

  // 清理已删除文件的缓存，避免内存泄漏
  for (const key of Array.from(parsedFileCache.keys())) {
    if (!seenFiles.has(key)) {
      parsedFileCache.delete(key);
      indexDirty = true;
    }
  }
  if (indexDirty) {
    scheduleSaveDiskIndex();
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

  const snapshot: WorkBuddySyncSnapshot = {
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

  bridgeCache.lastSnapshot = { fastSig, snapshot };
  return snapshot;
}

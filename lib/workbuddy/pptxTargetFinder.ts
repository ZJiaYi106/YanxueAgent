import fs from "fs/promises";
import path from "path";
import { Project } from "@/types/project";
import { getWorkBuddyPaths } from "./jobs";
import { getWorkBuddyArtifactProjectId } from "./bridge";

export interface TargetPptxMatch {
  fileName: string;
  fullPath: string;
  kind: "handbook" | "proposal";
  mtimeMs: number;
}

/**
 * 根据当前所处步骤（Step 5=研学手册，Step 4=研学方案）、展播厅当前打开的文件版本与用户话语中的显式指向，
 * 精准锁定收件箱中应当被左侧 AI 对话协同修改的真实 .pptx 文件，彻底杜绝「在手册页误改了方案」或反之！
 */
export async function findTargetPptxFileForProject(
  project: Project,
  hintText = "",
  preferredFileName?: string | null
): Promise<TargetPptxMatch | null> {
  const { inboxDir } = getWorkBuddyPaths();
  let inboxFiles: string[] = [];
  try {
    inboxFiles = (await fs.readdir(inboxDir)).filter(
      (f) => f.toLowerCase().endsWith(".pptx") && !f.startsWith("~$") && !f.startsWith(".")
    );
  } catch {
    return null;
  }

  if (inboxFiles.length === 0) return null;

  const text = hintText || "";
  const explicitKind: "handbook" | "proposal" | null = /(手册|学生用书|学生版|小册子|任务单)/.test(text)
    ? "handbook"
    : /(研学方案|方案\s*ppt|汇报方案|汇报\s*ppt)/i.test(text)
    ? "proposal"
    : null;
  const desiredKind: "handbook" | "proposal" =
    explicitKind || (project.currentStep === 5 ? "handbook" : "proposal");

  const withStats = await Promise.all(
    inboxFiles.map(async (f) => {
      const fullPath = path.join(inboxDir, f);
      const st = await fs.stat(fullPath);
      const isHandbookFile = /(手册|handbook)/i.test(f);
      const kind: "handbook" | "proposal" = isHandbookFile ? "handbook" : "proposal";
      const matchesKind = kind === desiredKind;
      const ownerProjectId = await getWorkBuddyArtifactProjectId(f);
      return {
        fileName: f,
        fullPath,
        kind,
        matchesKind,
        matchesProject: ownerProjectId === project.id,
        ownedByCurrentProject: ownerProjectId === project.id,
        mtimeMs: st.mtimeMs,
      };
    })
  );

  // 若用户未显式指明切换另一类文档，优先锁定展播厅当前正在浏览的具体 .pptx 文件版本
  if (preferredFileName) {
    const preferredMatch = withStats.find(
      (f) =>
        f.ownedByCurrentProject &&
        f.fileName === preferredFileName &&
        (!explicitKind || f.kind === explicitKind)
    );
    if (preferredMatch) {
      return {
        fileName: preferredMatch.fileName,
        fullPath: preferredMatch.fullPath,
        kind: preferredMatch.kind,
        mtimeMs: preferredMatch.mtimeMs,
      };
    }
  }

  const ownedCandidates = withStats.filter((f) => f.ownedByCurrentProject && f.matchesKind);
  ownedCandidates.sort((a, b) => b.mtimeMs - a.mtimeMs);

  const best = ownedCandidates[0];
  if (!best) return null;
  return {
    fileName: best.fileName,
    fullPath: best.fullPath,
    kind: best.kind,
    mtimeMs: best.mtimeMs,
  };
}

/**
 * 检测 PNG / JPEG 缓冲区的画幅朝向，确保竖版 A4 手册封面调用 1024x1536、横版 16:9 方案调用 1536x1024。
 */
export function detectImageAspectSize(buf: Buffer): "1536x1024" | "1024x1536" | "1024x1024" {
  if (buf.length >= 24 && buf[0] === 0x89 && buf[1] === 0x50 && buf[2] === 0x4e && buf[3] === 0x47) {
    const w = buf.readUInt32BE(16);
    const h = buf.readUInt32BE(20);
    if (w > 0 && h > 0) {
      const ratio = w / h;
      if (ratio >= 1.15) return "1536x1024";
      if (ratio <= 0.85) return "1024x1536";
      return "1024x1024";
    }
  }
  return "1536x1024";
}

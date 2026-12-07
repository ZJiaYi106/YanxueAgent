import fs from "fs/promises";
import path from "path";
import { DocumentSection, Project, StudyDocument } from "@/types/project";
import { WorkBuddyArtifact, WorkBuddyFileFormat, WorkBuddyTarget } from "@/types/workbuddy";
import { getWorkBuddyPaths, scanWorkBuddyInbox } from "./bridge";
import { artifactBelongsToProject } from "./artifactMatch";

/**
 * 在 workbuddy-sync/inbox/ 中查找当前项目对应的最新高质量成品文件（优先匹配项目归属与「视觉重塑」最新版）。
 * 严格按项目隔离：无归属匹配时返回 null（由调用方回退到内部生成或提示未生成），
 * 绝不跨项目兜底借用其他项目的产物。
 */
export async function findBestWorkBuddyArtifact(params: {
  project: Project;
  target: WorkBuddyTarget;
  format?: WorkBuddyFileFormat;
}): Promise<{ artifact: WorkBuddyArtifact; fullPath: string } | null> {
  const { project, target, format } = params;
  try {
    const snap = await scanWorkBuddyInbox();
    const { inboxDir } = getWorkBuddyPaths();

    const pool = snap.artifacts.filter(
      (a) =>
        a.target === target &&
        (!format || a.format === format) &&
        artifactBelongsToProject(a, project)
    );
    if (pool.length === 0) return null;

    // 优先 _视觉重塑 版本，再按最新修改时间排序
    const sorted = [...pool].sort((a, b) => {
      const aRemodel = /视觉重塑/.test(a.fileName) ? 1 : 0;
      const bRemodel = /视觉重塑/.test(b.fileName) ? 1 : 0;
      if (aRemodel !== bRemodel) return bRemodel - aRemodel;
      return new Date(b.updatedAt).getTime() - new Date(a.updatedAt).getTime();
    });

    const best = sorted[0];
    if (!best) return null;

    const fullPath = path.join(inboxDir, best.fileName);
    await fs.access(fullPath);
    return { artifact: best, fullPath };
  } catch {
    return null;
  }
}

export async function readBestWorkBuddyArtifactBuffer(params: {
  project: Project;
  target: WorkBuddyTarget;
  format: WorkBuddyFileFormat;
}): Promise<{ buffer: Buffer; fileName: string; artifact: WorkBuddyArtifact } | null> {
  const found = await findBestWorkBuddyArtifact(params);
  if (!found) return null;
  const buffer = await fs.readFile(found.fullPath);
  return {
    buffer,
    fileName: found.artifact.fileName,
    artifact: found.artifact,
  };
}

/**
 * 将已生成的 WorkBuddy 成品（如 .pptx / .docx / .md）无损转为 StudyDocument，
 * 让用户在只有 WorkBuddy 成品时也能一键导出 Word / Markdown / PDF，绝不报错“未生成”！
 */
export function buildStudyDocFromWorkBuddyArtifact(
  artifact: WorkBuddyArtifact,
  fallbackTitle: string
): StudyDocument {
  const now = artifact.updatedAt || new Date().toISOString();
  let sections: DocumentSection[] = [];

  if (artifact.sections && artifact.sections.length > 0) {
    sections = artifact.sections;
  } else if (artifact.slides && artifact.slides.length > 0) {
    sections = artifact.slides.map((sl, idx) => ({
      id: `wb_sec_${idx + 1}`,
      key: `slide_${sl.index}`,
      title: sl.title || `第 ${sl.index} 页`,
      content: `## ${sl.title || `第 ${sl.index} 页`}\n\n${sl.bullets.map((b) => `- ${b}`).join("\n")}`,
      status: "done" as const,
      updatedAt: now,
    }));
  } else if (artifact.markdown && artifact.markdown.trim()) {
    sections = [
      {
        id: "wb_sec_1",
        key: "full",
        title: artifact.title || fallbackTitle,
        content: artifact.markdown,
        status: "done" as const,
        updatedAt: now,
      },
    ];
  } else {
    sections = [
      {
        id: "wb_sec_1",
        key: "summary",
        title: artifact.title || fallbackTitle,
        content: `# ${artifact.title || fallbackTitle}\n\n来源文件：${artifact.fileName}`,
        status: "done" as const,
        updatedAt: now,
      },
    ];
  }

  return {
    title: artifact.title || fallbackTitle,
    sections,
    fullMarkdown: artifact.markdown || sections.map((s) => s.content).join("\n\n---\n\n"),
    updatedAt: now,
  };
}

/**
 * 获取当前项目在 workbuddy-sync/inbox/ 中各目标文档的就绪情况（供 Reflection 质检与导出兜底使用）
 */
export async function inspectProjectWorkBuddyArtifacts(project: Project): Promise<{
  proposal: WorkBuddyArtifact | null;
  studentHandbook: WorkBuddyArtifact | null;
  teacherHandbook: WorkBuddyArtifact | null;
}> {
  const [prop, stu, tea] = await Promise.all([
    findBestWorkBuddyArtifact({ project, target: "proposal" }),
    findBestWorkBuddyArtifact({ project, target: "handbook_student" }),
    findBestWorkBuddyArtifact({ project, target: "handbook_teacher" }),
  ]);
  return {
    proposal: prop?.artifact || null,
    studentHandbook: stu?.artifact || null,
    teacherHandbook: tea?.artifact || null,
  };
}

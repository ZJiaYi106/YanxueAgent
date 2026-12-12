import { WorkBuddyArtifact } from "@/types/workbuddy";

/**
 * 判断一份 WorkBuddy 产物是否归属于指定项目。
 * 纯函数、无服务端依赖，前后端（page.tsx / API 路由）共用。
 *
 * 归属规则（严格项目隔离）：
 * - 只认精确 projectId 匹配——新项目永远干净，绝不因文件名相似度串场；
 * - 无 projectId 的存量文件不匹配任何项目（仍可在 WorkBuddy 弹窗的全局收件箱中查看管理），
 *   其归属通过 /api/workbuddy/claim-legacy 一次性确权盖章转正，确权后走精确匹配。
 */
export function artifactBelongsToProject(
  artifact: Pick<WorkBuddyArtifact, "fileName" | "projectId">,
  project: {
    id: string;
    name?: string;
    form?: { schoolName?: string; destination?: string };
  }
): boolean {
  return Boolean(artifact.projectId) && artifact.projectId === project.id;
}

export function artifactVersion(artifacts: WorkBuddyArtifact[], project: { id: string }) {
  return JSON.stringify(artifacts.filter(a => artifactBelongsToProject(a, project))
    .map(a => JSON.stringify([a.fileName, a.target, a.title, a.jobId, a.sizeBytes, a.updatedAt])).sort());
}

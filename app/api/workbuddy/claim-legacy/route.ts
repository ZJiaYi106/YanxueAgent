import { NextRequest, NextResponse } from "next/server";
import { scanWorkBuddyInbox, stampWorkBuddyArtifactsProject } from "@/lib/workbuddy/bridge";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

function normalize(s: string): string {
  return (s || "").toLowerCase().replace(/[\s·・、，,（）()「」【】_\-—]/g, "");
}

/**
 * 存量无归属产物一次性确权：
 * 客户端上报项目清单（id+name），服务端扫描收件箱中无 projectId 的产物，
 * 仅在文件名唯一匹配一个项目时盖章。名称重名、多个项目名同时命中或文件已被其他进程认领时保持无归属。
 * 幂等，可反复调用；确权后所有匹配走精确 projectId，文件名启发式彻底退出。
 */
export async function POST(req: NextRequest) {
  try {
    const body = (await req.json()) as { projects?: Array<{ id: string; name: string }> };
    const projects = (body.projects || [])
      .filter((p) => p?.id && p?.name && !p.name.includes("未命名"))
      .map((p) => ({ ...p, normalizedName: normalize(p.name.trim()) }))
      .filter((p) => p.normalizedName.length >= 4);
    if (projects.length === 0) {
      return NextResponse.json({ claimed: [] });
    }

    const snapshot = await scanWorkBuddyInbox();
    const unowned = snapshot.artifacts.filter((a) => !a.projectId);
    const claimed: Array<{ fileName: string; projectId: string }> = [];

    for (const artifact of unowned) {
      const fn = normalize(artifact.fileName.replace(/\.[^.]+$/, ""));
      const hits = projects.filter((p) => fn.includes(p.normalizedName));
      // 即使一个名字更长，也不推断哪个项目真正拥有文件；任何多重命中都留待人工/任务 ID 确权。
      if (hits.length !== 1) continue;
      const [hit] = hits;
      // 旧版约定是「项目名_文档类型」，不能把仅含同一校名或项目名片段的文件自动认领。
      if (!fn.startsWith(hit.normalizedName)) continue;
      const suffix = fn.slice(hit.normalizedName.length);
      if (!/^(?:workbuddy)?(?:研学方案|研学手册|学生研学手册|教师带队手册|教师研学手册|学生手册|教师手册)(?:视觉重塑|学生版|教师版)?$/.test(suffix)) continue;
      const [claimedFile] = await stampWorkBuddyArtifactsProject([artifact.fileName], hit.id);
      if (claimedFile) claimed.push({ fileName: claimedFile, projectId: hit.id });
    }

    return NextResponse.json({ claimed });
  } catch (err) {
    const msg = err instanceof Error ? err.message : "确权失败";
    return NextResponse.json({ error: msg }, { status: 500 });
  }
}

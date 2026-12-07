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
 * 文件名完整包含某项目名称时即盖章归属（产物文件名按「项目名_类型」自动生成，精确子串匹配零误判）。
 * 幂等，可反复调用；确权后所有匹配走精确 projectId，文件名启发式彻底退出。
 */
export async function POST(req: NextRequest) {
  try {
    const body = (await req.json()) as { projects?: Array<{ id: string; name: string }> };
    const projects = (body.projects || []).filter((p) => p?.id && p?.name && !p.name.includes("未命名"));
    if (projects.length === 0) {
      return NextResponse.json({ claimed: [] });
    }

    const snapshot = await scanWorkBuddyInbox();
    const unowned = snapshot.artifacts.filter((a) => !a.projectId);
    const claimed: Array<{ fileName: string; projectId: string }> = [];

    for (const artifact of unowned) {
      const fn = normalize(artifact.fileName);
      // 项目名最长的优先，防止短名误吞（如「A校1日研学」是「A校新校区1日研学」的子串）
      const hit = [...projects]
        .sort((a, b) => b.name.length - a.name.length)
        .find((p) => p.name.trim().length >= 4 && fn.includes(normalize(p.name)));
      if (hit) {
        await stampWorkBuddyArtifactsProject([artifact.fileName], hit.id);
        claimed.push({ fileName: artifact.fileName, projectId: hit.id });
      }
    }

    return NextResponse.json({ claimed });
  } catch (err) {
    const msg = err instanceof Error ? err.message : "确权失败";
    return NextResponse.json({ error: msg }, { status: 500 });
  }
}

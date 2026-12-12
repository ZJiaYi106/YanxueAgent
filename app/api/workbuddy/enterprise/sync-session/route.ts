import { NextRequest, NextResponse } from "next/server";
import { AppSettings } from "@/types/project";
import { WorkBuddyDispatchTarget } from "@/types/workbuddy";
import {
  resolveWmaConfig,
  syncWmaSessionArtifacts,
  validateWmaConfig,
} from "@/lib/workbuddy/enterpriseWma";
import { scanWorkBuddyInbox } from "@/lib/workbuddy/bridge";
import { readDispatchJobs, updateDispatchJobStatus } from "@/lib/workbuddy/jobs";
import { deliveryProgress } from "@/lib/workbuddy/artifactWriter.cjs";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function POST(req: NextRequest) {
  try {
    const body = (await req.json()) as {
      sessionId?: string;
      jobId?: string;
      projectName?: string;
      projectId?: string;
      target?: WorkBuddyDispatchTarget;
      settings?: Partial<AppSettings>;
    };

    if (!body.sessionId?.trim()) {
      return NextResponse.json({ error: "缺少 sessionId 参数" }, { status: 400 });
    }

    const cfg = resolveWmaConfig(body.settings);
    const check = validateWmaConfig(cfg, false);
    if (!check.valid) {
      return NextResponse.json(
        { error: `企业版配置不完整：${check.missing.join("、")}` },
        { status: 400 }
      );
    }

    const job = (await readDispatchJobs()).find(j => j.id === body.jobId);
    if (!job || job.mode !== "enterprise_wma" || job.sessionId !== body.sessionId.trim() || job.projectId !== body.projectId) {
      return NextResponse.json({ error: "会话、任务和项目不匹配" }, { status: 400 });
    }
    const logs: string[] = [];
    const { artifacts, rawCount } = await syncWmaSessionArtifacts({
      cfg,
      sessionId: body.sessionId.trim(),
      projectName: body.projectName || "研学项目",
      projectId: job.projectId,
      jobId: job.id,
      dispatchTarget: job.target,
      pollPending: false,
      onLog: async (l) => {
        logs.push(l);
      },
    });

    if (body.jobId && artifacts.length > 0) {
      const files = (await scanWorkBuddyInbox()).artifacts.filter(a => a.jobId === job.id && a.projectId === job.projectId);
      const names = files.map(a => a.fileName);
      const { complete, received, expected } = deliveryProgress(job, files);
      await updateDispatchJobStatus(body.jobId, {
        status: complete ? "completed" : "dispatched",
        completedAt: complete ? new Date().toISOString() : undefined,
        outputFileNames: names,
        detail: `已同步 ${received}/${expected} 份企业版成品：${names.join("、")}`,
      });
    }

    const snapshot = await scanWorkBuddyInbox();
    return NextResponse.json({
      ok: true,
      downloadedCount: artifacts.length,
      rawCount,
      logs,
      artifacts,
      snapshot,
    });
  } catch (err: unknown) {
    return NextResponse.json(
      { error: err instanceof Error ? err.message : "同步企业版会话产物失败" },
      { status: 500 }
    );
  }
}

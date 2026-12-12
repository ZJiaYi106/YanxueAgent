import { NextRequest, NextResponse } from "next/server";
import { saveWorkBuddyArtifact, scanWorkBuddyInbox } from "@/lib/workbuddy/bridge";
import { readDispatchJobs } from "@/lib/workbuddy/jobs";
import { deliveryTargets } from "@/lib/workbuddy/artifactWriter.cjs";
import { WorkBuddyFileFormat, WorkBuddySource, WorkBuddyTarget } from "@/types/workbuddy";

export const runtime = "nodejs";


export async function POST(req: NextRequest) {
  try {
    const requiredToken = process.env.WORKBUDDY_WEBHOOK_TOKEN?.trim();
    if (requiredToken) {
      const auth = req.headers.get("authorization") || "";
      const headerToken = req.headers.get("x-workbuddy-token") || "";
      const provided = auth.replace(/^Bearer\s+/i, "").trim() || headerToken.trim();
      if (provided !== requiredToken) {
        return NextResponse.json({ error: "Webhook Token 校验失败" }, { status: 401 });
      }
    }

    const body = (await req.json()) as {
      target?: WorkBuddyTarget;
      format?: WorkBuddyFileFormat;
      fileName?: string;
      title?: string;
      content?: string;
      base64?: string;
      source?: WorkBuddySource;
      projectId?: string;
      jobId?: string;
    };

    const target: WorkBuddyTarget = body.target || "proposal";
    const format: WorkBuddyFileFormat = body.format || (body.base64 ? "docx" : "md");
    const source: WorkBuddySource = body.source || "webhook";
    const jobId = body.jobId?.trim();
    const job = jobId ? (await readDispatchJobs()).find(j => j.id === jobId) : undefined;
    const projectId = body.projectId?.trim() || job?.projectId;
    if (!projectId || (jobId && (!job || job.projectId !== projectId || !deliveryTargets(job.target).includes(target) ||
      (job.formats?.length && !job.formats.includes(format))))) {
      throw new Error("请提供匹配的 jobId、目标和格式；非任务回传请指定 projectId");
    }

    const artifact = await saveWorkBuddyArtifact({
      target,
      format,
      fileName: body.fileName,
      title: body.title,
      content: body.content,
      base64: body.base64,
      source,
      projectId,
      jobId,
    });

    const snapshot = await scanWorkBuddyInbox();
    return NextResponse.json({
      ok: true,
      artifact,
      revision: snapshot.revision,
    });
  } catch (err: unknown) {
    return NextResponse.json(
      { error: err instanceof Error ? err.message : "Webhook 接收失败" },
      { status: 400 }
    );
  }
}

import { NextRequest, NextResponse } from "next/server";
import { AppSettings, Project } from "@/types/project";
import { WorkBuddyDispatchMode, WorkBuddyDispatchTarget, WorkBuddyJobStatus } from "@/types/workbuddy";
import { cancelActiveCliJob, dispatchToWorkBuddy } from "@/lib/workbuddy/dispatch";
import { scanWorkBuddyInbox } from "@/lib/workbuddy/bridge";
import {
  deleteDispatchJob,
  detectWorkBuddyCli,
  getWorkBuddyPaths,
  readDispatchJobs,
  updateDispatchJobStatus,
} from "@/lib/workbuddy/jobs";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function GET(req: NextRequest) {
  try {
    const cliCmd = req.nextUrl.searchParams.get("cliCommand") || undefined;
    const [jobs, cliStatus] = await Promise.all([readDispatchJobs(), detectWorkBuddyCli(cliCmd)]);
    const { tasksDir, pendingTaskFilePath, pendingTaskMdPath } = getWorkBuddyPaths();
    return NextResponse.json({
      jobs,
      cliStatus,
      tasksDir,
      pendingTaskFilePath,
      pendingTaskMdPath,
    });
  } catch (err: unknown) {
    return NextResponse.json(
      { error: err instanceof Error ? err.message : "读取 WorkBuddy 派发任务失败" },
      { status: 500 }
    );
  }
}

export async function POST(req: NextRequest) {
  try {
    const body = (await req.json()) as {
      project?: Project;
      settings?: AppSettings;
      target?: WorkBuddyDispatchTarget;
      formats?: string[];
      mode?: WorkBuddyDispatchMode;
      customNote?: string;
      referenceDocIds?: string[];
      visualRemodel?: boolean;
      sourceArtifactFileName?: string;
    };

    if (!body.project || !body.settings) {
      return NextResponse.json({ error: "缺少 project 或 settings 参数" }, { status: 400 });
    }

    const origin = req.nextUrl.origin || "http://localhost:3000";
    const job = await dispatchToWorkBuddy({
      project: body.project,
      settings: body.settings,
      target: body.target || "proposal",
      formats: body.formats,
      mode: body.mode,
      customNote: body.customNote,
      referenceDocIds: body.referenceDocIds,
      visualRemodel: body.visualRemodel,
      sourceArtifactFileName: body.sourceArtifactFileName,
      callbackBaseUrl: origin,
    });

    const snapshot = await scanWorkBuddyInbox();
    return NextResponse.json({
      ok: job.status !== "failed",
      job,
      snapshot,
    });
  } catch (err: unknown) {
    return NextResponse.json(
      { error: err instanceof Error ? err.message : "提交任务给 WorkBuddy 失败" },
      { status: 500 }
    );
  }
}

export async function PATCH(req: NextRequest) {
  try {
    const body = (await req.json()) as {
      jobId?: string;
      status?: WorkBuddyJobStatus;
      detail?: string;
    };
    if (!body.jobId || !body.status) {
      return NextResponse.json({ error: "缺少 jobId 或 status" }, { status: 400 });
    }
    const updated = await updateDispatchJobStatus(body.jobId, {
      status: body.status,
      detail: body.detail,
      completedAt: body.status === "completed" ? new Date().toISOString() : undefined,
    });
    if (!updated) {
      return NextResponse.json({ error: "未找到对应任务" }, { status: 404 });
    }
    const snapshot = await scanWorkBuddyInbox();
    return NextResponse.json({ ok: true, job: updated, snapshot });
  } catch (err: unknown) {
    return NextResponse.json(
      { error: err instanceof Error ? err.message : "更新任务状态失败" },
      { status: 500 }
    );
  }
}

export async function DELETE(req: NextRequest) {
  try {
    const id = req.nextUrl.searchParams.get("id") || undefined;
    cancelActiveCliJob(id);
    await deleteDispatchJob(id);
    const snapshot = await scanWorkBuddyInbox();
    return NextResponse.json({ ok: true, snapshot });
  } catch (err: unknown) {
    return NextResponse.json(
      { error: err instanceof Error ? err.message : "删除任务记录失败" },
      { status: 500 }
    );
  }
}

import { NextRequest, NextResponse } from "next/server";
import fs from "fs/promises";
import path from "path";
import { saveWorkBuddyArtifact, scanWorkBuddyInbox } from "@/lib/workbuddy/bridge";
import { getWorkBuddyPaths } from "@/lib/workbuddy/jobs";
import { WorkBuddyFileFormat, WorkBuddySource, WorkBuddyTarget } from "@/types/workbuddy";

export const runtime = "nodejs";

/**
 * 外部回传未显式携带 projectId 时，尝试从最近一次派发时导出的项目任务书推断归属。
 * 回传通常紧随派发，归属大概率正确；无法推断则返回 undefined（按存量文件走文件名启发式匹配）。
 */
async function inferProjectIdFromLatestBrief(): Promise<string | undefined> {
  try {
    const { contextDir } = getWorkBuddyPaths();
    const raw = await fs.readFile(path.join(contextDir, "current-project-brief.json"), "utf-8");
    const parsed = JSON.parse(raw) as { projectId?: string };
    return typeof parsed.projectId === "string" && parsed.projectId ? parsed.projectId : undefined;
  } catch {
    return undefined;
  }
}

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
    };

    const target: WorkBuddyTarget = body.target || "proposal";
    const format: WorkBuddyFileFormat = body.format || (body.base64 ? "docx" : "md");
    const source: WorkBuddySource = body.source || "webhook";
    const projectId = body.projectId?.trim() || (await inferProjectIdFromLatestBrief());

    const artifact = await saveWorkBuddyArtifact({
      target,
      format,
      fileName: body.fileName,
      title: body.title,
      content: body.content,
      base64: body.base64,
      source,
      projectId,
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

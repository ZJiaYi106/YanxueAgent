import { NextRequest, NextResponse } from "next/server";
import { AppSettings, Project } from "@/types/project";
import {
  exportProjectContextForWorkBuddy,
  readExportedContext,
} from "@/lib/workbuddy/bridge";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function GET() {
  const ctx = await readExportedContext();
  return NextResponse.json(ctx);
}

export async function POST(req: NextRequest) {
  try {
    const body = (await req.json()) as {
      project: Project;
      settings: AppSettings;
    };
    if (!body.project) {
      return NextResponse.json({ error: "缺少 project 数据" }, { status: 400 });
    }
    const result = await exportProjectContextForWorkBuddy(body.project, body.settings);
    return NextResponse.json({ ok: true, ...result });
  } catch (err: unknown) {
    return NextResponse.json(
      { error: err instanceof Error ? err.message : "导出上下文给 WorkBuddy 失败" },
      { status: 500 }
    );
  }
}

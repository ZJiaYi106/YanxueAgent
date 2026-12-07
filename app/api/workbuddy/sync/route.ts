import { NextRequest, NextResponse } from "next/server";
import { removeWorkBuddyArtifact, scanWorkBuddyInbox } from "@/lib/workbuddy/bridge";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function GET(req: NextRequest) {
  try {
    const since = req.nextUrl.searchParams.get("since");
    const snapshot = await scanWorkBuddyInbox();
    if (since && since === snapshot.revision) {
      return NextResponse.json({ unchanged: true, revision: snapshot.revision });
    }
    return NextResponse.json(snapshot);
  } catch (err: unknown) {
    return NextResponse.json(
      { error: err instanceof Error ? err.message : "扫描 WorkBuddy 目录失败" },
      { status: 500 }
    );
  }
}

export async function DELETE(req: NextRequest) {
  try {
    const name = req.nextUrl.searchParams.get("name");
    if (!name) {
      return NextResponse.json({ error: "缺少 name 参数" }, { status: 400 });
    }
    await removeWorkBuddyArtifact(name);
    const snapshot = await scanWorkBuddyInbox();
    return NextResponse.json({ ok: true, snapshot });
  } catch (err: unknown) {
    return NextResponse.json(
      { error: err instanceof Error ? err.message : "移除文件失败" },
      { status: 500 }
    );
  }
}

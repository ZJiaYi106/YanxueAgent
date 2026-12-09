import { NextRequest, NextResponse } from "next/server";
import { readServerOrgProfile, saveServerOrgProfile, ServerOrgProfile } from "@/lib/server/studioStore";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function GET() {
  const profile = readServerOrgProfile();
  return NextResponse.json({ profile });
}

export async function PUT(req: NextRequest) {
  try {
    const body = (await req.json()) as Partial<ServerOrgProfile>;
    const saved = saveServerOrgProfile(body || {});
    return NextResponse.json({ profile: saved });
  } catch (err: unknown) {
    return NextResponse.json(
      { error: err instanceof Error ? err.message : "保存机构档案失败" },
      { status: 400 }
    );
  }
}

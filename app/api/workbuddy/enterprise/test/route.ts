import { NextRequest, NextResponse } from "next/server";
import { AppSettings } from "@/types/project";
import {
  getServerEnvWmaStatus,
  resolveWmaConfig,
  testWmaConnection,
} from "@/lib/workbuddy/enterpriseWma";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function GET() {
  return NextResponse.json({
    env: getServerEnvWmaStatus(),
  });
}

export async function POST(req: NextRequest) {
  try {
    const body = (await req.json().catch(() => ({}))) as { settings?: Partial<AppSettings> };
    const cfg = resolveWmaConfig(body.settings);
    const result = await testWmaConnection(cfg);
    return NextResponse.json({
      ...result,
      env: getServerEnvWmaStatus(),
    });
  } catch (err: unknown) {
    return NextResponse.json(
      {
        ok: false,
        status: 500,
        message: err instanceof Error ? err.message : "测试企业版连接异常",
      },
      { status: 500 }
    );
  }
}

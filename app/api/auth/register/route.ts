import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { createRegisteredUser, registrationEnabled } from "@/lib/auth/users";
import { checkRateLimit, clientIpFromHeaders } from "@/lib/auth/rateLimit";
import { isSameOriginRequest } from "@/lib/auth/requestSecurity";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const RegisterSchema = z.object({
  username: z.string().trim().min(2).max(32),
  password: z.string().min(8).max(128),
  displayName: z.string().trim().max(32).optional(),
});

export async function GET() {
  return NextResponse.json({ ok: true, enabled: registrationEnabled() });
}

export async function POST(req: NextRequest) {
  if (!isSameOriginRequest(req)) {
    return NextResponse.json({ ok: false, error: "跨站请求被拒绝" }, { status: 403 });
  }
  if (!registrationEnabled()) {
    return NextResponse.json(
      { ok: false, enabled: false, error: "注册功能暂未开放，请使用现有账号登录" },
      { status: 403 }
    );
  }

  const ip = clientIpFromHeaders(req.headers);
  const rate = checkRateLimit(`register:${ip}`, 5, 10 * 60 * 1000);
  if (!rate.allowed) {
    return NextResponse.json(
      { ok: false, error: `注册尝试过于频繁，请 ${rate.retryAfterSeconds} 秒后再试` },
      { status: 429, headers: { "Retry-After": String(rate.retryAfterSeconds) } }
    );
  }

  let body: unknown;
  try {
    body = await req.json();
  } catch {
    return NextResponse.json({ ok: false, error: "请求格式不正确" }, { status: 400 });
  }
  const parsed = RegisterSchema.safeParse(body);
  if (!parsed.success) {
    return NextResponse.json({ ok: false, error: "请输入有效的用户名和密码" }, { status: 400 });
  }

  const result = await createRegisteredUser(parsed.data);
  if (!result.ok) {
    const status = result.error.includes("已被使用") ? 409 : 400;
    return NextResponse.json({ ok: false, error: result.error }, { status });
  }
  return NextResponse.json({ ok: true, user: result.user }, { status: 201 });
}

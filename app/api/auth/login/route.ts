import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { verifyUserCredentials } from "@/lib/auth/users";
import { AUTH_COOKIE_NAME, createSessionToken, SESSION_MAX_AGE_SECONDS } from "@/lib/auth/session";
import { checkRateLimit, clientIpFromHeaders } from "@/lib/auth/rateLimit";
import { isSameOriginRequest } from "@/lib/auth/requestSecurity";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const LoginSchema = z.object({
  username: z.string().trim().min(1, "请输入用户名").max(64),
  password: z.string().min(1, "请输入密码").max(128),
});

function invalidJson() {
  return NextResponse.json({ ok: false, error: "请求格式不正确" }, { status: 400 });
}

export async function POST(req: NextRequest) {
  if (!isSameOriginRequest(req)) {
    return NextResponse.json({ ok: false, error: "跨站请求被拒绝" }, { status: 403 });
  }
  const ip = clientIpFromHeaders(req.headers);
  const rate = checkRateLimit(`login:${ip}`, 8, 10 * 60 * 1000);
  if (!rate.allowed) {
    return NextResponse.json(
      { ok: false, error: `登录尝试过于频繁，请 ${rate.retryAfterSeconds} 秒后再试` },
      { status: 429, headers: { "Retry-After": String(rate.retryAfterSeconds) } }
    );
  }

  let body: unknown;
  try {
    body = await req.json();
  } catch {
    return invalidJson();
  }
  const parsed = LoginSchema.safeParse(body);
  if (!parsed.success) {
    return NextResponse.json(
      { ok: false, error: parsed.error.issues[0]?.message || "请输入用户名和密码" },
      { status: 400 }
    );
  }

  if (!process.env.AUTH_ADMIN_PASSWORD_HASH) {
    return NextResponse.json(
      { ok: false, error: "服务端认证尚未配置，请配置 AUTH_ADMIN_PASSWORD_HASH 与 AUTH_SECRET" },
      { status: 503 }
    );
  }

  const user = await verifyUserCredentials(parsed.data.username, parsed.data.password);
  if (!user) {
    return NextResponse.json({ ok: false, error: "用户名或密码错误" }, { status: 401 });
  }

  const publicUser = { username: user.username, displayName: user.displayName, role: user.role };
  const token = await createSessionToken(publicUser);
  const res = NextResponse.json({ ok: true, user: publicUser });
  res.cookies.set(AUTH_COOKIE_NAME, token, {
    httpOnly: true,
    sameSite: "lax",
    secure: process.env.NODE_ENV === "production",
    path: "/",
    maxAge: SESSION_MAX_AGE_SECONDS,
  });
  return res;
}

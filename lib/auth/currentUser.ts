import { NextRequest, NextResponse } from "next/server";
import { AUTH_COOKIE_NAME, PublicAuthUser, verifySessionToken } from "@/lib/auth/session";

/**
 * 从请求中解析当前登录用户。middleware 已保证受保护路径必有有效会话，
 * 此 helper 供 API 路由进一步做「按用户/角色隔离数据」时使用。
 */
export async function getRequestUser(req: NextRequest): Promise<PublicAuthUser | null> {
  return verifySessionToken(req.cookies.get(AUTH_COOKIE_NAME)?.value);
}

/** 解析用户；未登录时直接返回 401 响应（用法：const { user, unauthorized } = await requireUser(req)） */
export async function requireUser(
  req: NextRequest
): Promise<{ user: PublicAuthUser; unauthorized?: never } | { user?: never; unauthorized: NextResponse }> {
  const user = await getRequestUser(req);
  if (!user) {
    return {
      unauthorized: NextResponse.json({ ok: false, error: "未登录或登录已过期" }, { status: 401 }),
    };
  }
  return { user };
}

export function isAdminUser(user: PublicAuthUser | null | undefined): boolean {
  return user?.role === "admin";
}

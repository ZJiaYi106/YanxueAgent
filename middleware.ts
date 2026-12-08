import { NextRequest, NextResponse } from "next/server";
import { AUTH_COOKIE_NAME, verifySessionToken } from "@/lib/auth/session";

function isApiPath(pathname: string): boolean {
  return pathname.startsWith("/api/");
}

function isPublicAuthPath(pathname: string): boolean {
  return ["/login", "/register", "/api/auth/login", "/api/auth/register", "/api/auth/logout"].includes(pathname);
}

function isMachineCallback(pathname: string): boolean {
  // 只有配置了独立 Webhook Token 时才豁免浏览器登录态；否则仍要求登录 Cookie，避免未认证写入。
  return pathname === "/api/workbuddy/webhook" && Boolean(process.env.WORKBUDDY_WEBHOOK_TOKEN?.trim());
}

function unauthorizedApi() {
  return NextResponse.json({ ok: false, error: "未登录或登录已过期" }, { status: 401 });
}

function redirectToLogin(req: NextRequest) {
  const url = req.nextUrl.clone();
  const target = `${url.pathname}${url.search}`;
  const loginUrl = new URL("/login", req.url);
  if (target && target !== "/") loginUrl.searchParams.set("next", target);
  return NextResponse.redirect(loginUrl);
}

export async function middleware(req: NextRequest) {
  const { pathname } = req.nextUrl;
  const user = await verifySessionToken(req.cookies.get(AUTH_COOKIE_NAME)?.value);

  if (user && (pathname === "/login" || pathname === "/register")) {
    return NextResponse.redirect(new URL("/", req.url));
  }

  if (isPublicAuthPath(pathname) || isMachineCallback(pathname)) {
    return NextResponse.next();
  }

  if (!user) {
    return isApiPath(pathname) ? unauthorizedApi() : redirectToLogin(req);
  }

  return NextResponse.next();
}

export const config = {
  matcher: [
    "/((?!_next/static|_next/image|favicon.ico|icon.svg|apple-icon.png|manifest.json|robots.txt|.*\\.(?:png|jpg|jpeg|gif|webp|svg|ico|css|js|map|woff|woff2|ttf)).*)",
  ],
};

import { NextRequest, NextResponse } from "next/server";
import { resolveRagBaseUrl } from "@/lib/rag/client";
import { requireUser, isAdminUser } from "@/lib/auth/currentUser";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function GET(req: NextRequest) {
  const { user, unauthorized } = await requireUser(req);
  if (unauthorized) return unauthorized;
  if (!isAdminUser(user)) {
    return NextResponse.json({ ok: false, error: "机构知识库，当前账号无访问权限" }, { status: 403 });
  }
  try {
    const sp = req.nextUrl.searchParams;
    const kind = sp.get("kind") || "topic";
    const name = sp.get("name") || "";
    const baseUrl = resolveRagBaseUrl({ baseUrl: sp.get("baseUrl") || undefined });

    if (!name.trim()) {
      return NextResponse.json({ ok: false, error: "缺少词条名称" }, { status: 400 });
    }

    const url = `${baseUrl}/api/wiki/page?kind=${encodeURIComponent(kind)}&name=${encodeURIComponent(name)}`;
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 12000);
    try {
      const res = await fetch(url, { cache: "no-store", signal: controller.signal });
      if (!res.ok) {
        return NextResponse.json({ ok: false, error: `HTTP ${res.status}` }, { status: res.status });
      }
      const data = await res.json();
      return NextResponse.json({ ok: true, page: data });
    } finally {
      clearTimeout(timer);
    }
  } catch (err: unknown) {
    return NextResponse.json(
      { ok: false, error: err instanceof Error ? err.message : "读取百科词条失败" },
      { status: 502 }
    );
  }
}

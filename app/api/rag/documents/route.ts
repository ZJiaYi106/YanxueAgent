import { NextRequest, NextResponse } from "next/server";
import {
  fetchRagDocuments,
  fetchRagStatus,
  fetchRagWikiStatus,
  recommendReferenceDocs,
  resolveRagBaseUrl,
} from "@/lib/rag/client";
import { materializeRagReferences } from "@/lib/rag/referenceExtractor";
import { requireUser, isAdminUser } from "@/lib/auth/currentUser";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function GET(req: NextRequest) {
  const { user, unauthorized } = await requireUser(req);
  if (unauthorized) return unauthorized;
  // 研学智库为机构私有知识资产：非 admin 账号返回空库（前端按空态展示）
  if (!isAdminUser(user)) {
    return NextResponse.json({
      ok: true,
      restricted: true,
      totalCount: 0,
      indexedCount: 0,
      wikiCompiledCount: 0,
      recommendedIds: [],
      documents: [],
    });
  }
  try {
    const sp = req.nextUrl.searchParams;
    const baseUrl = sp.get("baseUrl") || undefined;
    const target = sp.get("target") === "handbook" ? "handbook" : "proposal";
    const destination = sp.get("destination") || "";
    const courseTheme = sp.get("theme") || "";
    const days = Number(sp.get("days") || "0") || undefined;
    const formats = (sp.get("formats") || "")
      .split(",")
      .map((x) => x.trim())
      .filter(Boolean);
    const refresh = sp.get("refresh") === "1";
    const includeGraph = sp.get("includeGraph") === "1";

    const cfg = { baseUrl };
    const [docsResp, status, wikiStatus] = await Promise.all([
      fetchRagDocuments(cfg, refresh),
      fetchRagStatus(cfg, refresh).catch(() => null),
      fetchRagWikiStatus(cfg, refresh).catch(() => null),
    ]);

    const documents = docsResp.documents || [];
    const recommended = recommendReferenceDocs(documents, {
      target,
      destination,
      courseTheme,
      days,
      preferredFormats: formats,
      limit: 2,
    });

    return NextResponse.json(
      {
        ok: true,
        baseUrl: resolveRagBaseUrl(cfg),
        status,
        totalCount: docsResp.totalCount ?? documents.length,
        indexedCount: docsResp.indexedCount ?? documents.length,
        wikiCompiledCount: wikiStatus?.compiledCount ?? 0,
        wikiStatus: includeGraph ? wikiStatus : undefined,
        recommendedIds: recommended.map((d) => d.id),
        documents: documents.map((d) => ({
          id: d.id,
          filename: d.filename,
          title: d.title,
          relativePath: d.relativePath,
          folder: d.folder || d.category || "综合实践",
          format: d.format,
          sizeLabel: d.sizeLabel,
          pageCount: d.pageCount,
          category: d.category,
          region: d.region,
          days: d.days,
          audience: d.audience,
          summary: d.summary,
          tags: d.tags,
          treeCount: d.tree?.length || 0,
          tree: includeGraph ? (d.tree || []).slice(0, 16) : undefined,
          fileUrl: `${resolveRagBaseUrl(cfg)}${d.fileUrl}`,
        })),
      },
      {
        headers: {
          "Cache-Control": refresh
            ? "no-store"
            : "private, max-age=30, stale-while-revalidate=300",
        },
      }
    );
  } catch (err: unknown) {
    return NextResponse.json(
      {
        ok: false,
        error: err instanceof Error ? err.message : "连接研学知识库失败",
      },
      { status: 502 }
    );
  }
}

export async function POST(req: NextRequest) {
  try {
    const body = (await req.json()) as {
      target?: "proposal" | "handbook";
      selectedDocIds?: string[];
      baseUrl?: string;
      apiToken?: string;
    };
    const packs = await materializeRagReferences({
      target: body.target === "handbook" ? "handbook" : "proposal",
      selectedDocIds: body.selectedDocIds,
      ragConfig: { baseUrl: body.baseUrl, apiToken: body.apiToken },
    });
    return NextResponse.json({
      ok: true,
      count: packs.length,
      packs: packs.map((p) => ({
        docId: p.docId,
        title: p.title,
        format: p.format,
        pageCount: p.pageCount,
        blueprintPath: p.blueprintPath,
        originalPath: p.originalPath,
        style: p.style,
      })),
    });
  } catch (err: unknown) {
    return NextResponse.json(
      {
        ok: false,
        error: err instanceof Error ? err.message : "提取知识库样板视觉规范失败",
      },
      { status: 500 }
    );
  }
}

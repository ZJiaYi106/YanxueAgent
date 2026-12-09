import { NextRequest, NextResponse } from "next/server";
import fs from "fs/promises";
import fsSync from "fs";
import path from "path";
import { Readable } from "stream";
import { getWorkBuddyPaths } from "@/lib/workbuddy/bridge";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const MIME_MAP: Record<string, string> = {
  ".docx": "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
  ".pptx": "application/vnd.openxmlformats-officedocument.presentationml.presentation",
  ".pdf": "application/pdf",
  ".md": "text/markdown; charset=utf-8",
  ".txt": "text/plain; charset=utf-8",
};

export async function GET(req: NextRequest) {
  try {
    const rawName = req.nextUrl.searchParams.get("name");
    const download = req.nextUrl.searchParams.get("download") === "1";
    const versionTag = req.nextUrl.searchParams.get("t");
    if (!rawName) {
      return NextResponse.json({ error: "缺少文件名" }, { status: 400 });
    }

    // 严格防止目录穿越，仅允许访问 workbuddy-sync/inbox 内的单层文件
    const safeName = path.basename(rawName);
    const { inboxDir } = getWorkBuddyPaths();
    const fullPath = path.join(inboxDir, safeName);

    const stat = await fs.stat(fullPath);
    const etag = `"${stat.size}-${Math.round(stat.mtimeMs)}"`;

    // ETag 条件请求命中直接 304 返回（零带宽、零内存拷贝）
    if (req.headers.get("if-none-match") === etag) {
      return new NextResponse(null, {
        status: 304,
        headers: {
          ETag: etag,
          "Cache-Control": versionTag
            ? "private, max-age=31536000, immutable"
            : "private, max-age=60, must-revalidate",
        },
      });
    }

    const ext = path.extname(safeName).toLowerCase();
    const mime = MIME_MAP[ext] || "application/octet-stream";

    // 流式传输大文件（PPTX/DOCX 动辄 30~60MB），避免 readFile + Uint8Array 双倍内存峰值拷贝
    const nodeStream = fsSync.createReadStream(fullPath);
    const webStream = Readable.toWeb(nodeStream) as ReadableStream<Uint8Array>;

    return new NextResponse(webStream, {
      headers: {
        "Content-Type": mime,
        "Content-Length": String(stat.size),
        ETag: etag,
        "Content-Disposition": `${download || ext !== ".pdf" ? "attachment" : "inline"}; filename*=UTF-8''${encodeURIComponent(safeName)}`,
        "Cache-Control": versionTag
          ? "private, max-age=31536000, immutable"
          : "private, max-age=60, must-revalidate",
      },
    });
  } catch {
    return NextResponse.json({ error: "文件不存在或无法读取" }, { status: 404 });
  }
}

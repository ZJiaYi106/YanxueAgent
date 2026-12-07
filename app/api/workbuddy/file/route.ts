import { NextRequest, NextResponse } from "next/server";
import fs from "fs/promises";
import path from "path";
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
    if (!rawName) {
      return NextResponse.json({ error: "缺少文件名" }, { status: 400 });
    }

    // 严格防止目录穿越，仅允许访问 workbuddy-sync/inbox 内的单层文件
    const safeName = path.basename(rawName);
    const { inboxDir } = getWorkBuddyPaths();
    const fullPath = path.join(inboxDir, safeName);

    const buf = await fs.readFile(fullPath);
    const ext = path.extname(safeName).toLowerCase();
    const mime = MIME_MAP[ext] || "application/octet-stream";

    return new NextResponse(new Uint8Array(buf), {
      headers: {
        "Content-Type": mime,
        "Content-Disposition": `${download || ext !== ".pdf" ? "attachment" : "inline"}; filename*=UTF-8''${encodeURIComponent(safeName)}`,
        "Cache-Control": "no-store",
      },
    });
  } catch {
    return NextResponse.json({ error: "文件不存在或无法读取" }, { status: 404 });
  }
}

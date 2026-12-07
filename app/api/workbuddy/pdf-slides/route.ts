import fs from "fs/promises";
import path from "path";
import crypto from "crypto";
import { execFile } from "child_process";
import { promisify } from "util";
import { NextRequest, NextResponse } from "next/server";
import { getWorkBuddyPaths } from "@/lib/workbuddy/jobs";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const execFileAsync = promisify(execFile);

interface SlideManifest {
  pageCount: number;
  width: number;
  height: number;
  aspectRatio: number;
  orientation: "landscape" | "portrait";
  pages: Array<{ index: number; fileName: string; width: number; height: number }>;
}

const inFlightRenders = new Map<string, Promise<SlideManifest>>();

async function ensureRenderedSlides(fullPdfPath: string, cacheDir: string): Promise<SlideManifest> {
  const manifestPath = path.join(cacheDir, "manifest.json");
  try {
    const raw = await fs.readFile(manifestPath, "utf-8");
    const parsed = JSON.parse(raw) as SlideManifest;
    if (parsed.pageCount > 0 && Array.isArray(parsed.pages) && parsed.pages.length === parsed.pageCount) {
      return parsed;
    }
  } catch {
    // cache miss
  }

  const running = inFlightRenders.get(cacheDir);
  if (running) return running;

  const job = (async () => {
    await fs.mkdir(cacheDir, { recursive: true });
    const binPath = path.join(process.cwd(), "scripts", "pdf-slide-renderer");
    const swiftPath = path.join(process.cwd(), "scripts", "pdf-slide-renderer.swift");

    let hasBin = false;
    try {
      await fs.access(binPath);
      hasBin = true;
    } catch {
      hasBin = false;
    }

    if (hasBin) {
      await execFileAsync(binPath, [fullPdfPath, cacheDir, "1440"], {
        timeout: 30_000,
        maxBuffer: 4 * 1024 * 1024,
      });
    } else {
      await execFileAsync("swift", [swiftPath, fullPdfPath, cacheDir, "1440"], {
        timeout: 45_000,
        maxBuffer: 4 * 1024 * 1024,
      });
    }

    const raw = await fs.readFile(manifestPath, "utf-8");
    return JSON.parse(raw) as SlideManifest;
  })();

  inFlightRenders.set(cacheDir, job);
  try {
    return await job;
  } finally {
    inFlightRenders.delete(cacheDir);
  }
}

export async function GET(req: NextRequest) {
  try {
    const name = req.nextUrl.searchParams.get("name");
    const pageParam = req.nextUrl.searchParams.get("page");
    if (!name) {
      return NextResponse.json({ error: "缺少 name 参数" }, { status: 400 });
    }

    const safeName = path.basename(name);
    if (!safeName.toLowerCase().endsWith(".pdf")) {
      return NextResponse.json({ error: "仅支持 PDF 幻灯片渲染" }, { status: 400 });
    }

    const { inboxDir, syncDir } = getWorkBuddyPaths();
    const fullPdfPath = path.join(inboxDir, safeName);
    const stat = await fs.stat(fullPdfPath);

    const hashKey = crypto
      .createHash("md5")
      .update(`${safeName}|${stat.size}|${stat.mtimeMs}`)
      .digest("hex")
      .slice(0, 12);
    const cacheDir = path.join(syncDir, ".preview-cache", hashKey);

    const manifest = await ensureRenderedSlides(fullPdfPath, cacheDir);

    // 若传了 ?page=N，直接返回高清 JPEG 图片流
    if (pageParam) {
      const pageNum = Math.max(1, Math.min(manifest.pageCount, parseInt(pageParam, 10) || 1));
      const target = manifest.pages.find((p) => p.index === pageNum);
      if (!target) {
        return NextResponse.json({ error: "页面不存在" }, { status: 404 });
      }
      const imgBuf = await fs.readFile(path.join(cacheDir, target.fileName));
      return new NextResponse(new Uint8Array(imgBuf), {
        status: 200,
        headers: {
          "Content-Type": "image/jpeg",
          "Cache-Control": "public, max-age=31536000, immutable",
        },
      });
    }

    // 返回清单 JSON
    const encodedName = encodeURIComponent(safeName);
    const versionTag = Math.floor(stat.mtimeMs);
    return NextResponse.json({
      fileName: safeName,
      pageCount: manifest.pageCount,
      width: manifest.width,
      height: manifest.height,
      aspectRatio: manifest.aspectRatio,
      orientation: manifest.orientation,
      slides: manifest.pages.map((p) => ({
        index: p.index,
        width: p.width,
        height: p.height,
        url: `/api/workbuddy/pdf-slides?name=${encodedName}&page=${p.index}&v=${versionTag}`,
      })),
    });
  } catch (err: unknown) {
    return NextResponse.json(
      { error: err instanceof Error ? err.message : "PDF 幻灯片渲染失败" },
      { status: 500 }
    );
  }
}

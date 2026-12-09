import { NextRequest, NextResponse } from "next/server";
import { MemoryItem, Project } from "@/types/project";
import { extractPreferencesFromArchivedProject } from "@/lib/agent/memory";
import {
  deleteServerLongTermMemory,
  readServerLongTermMemories,
  upsertServerLongTermMemories,
} from "@/lib/server/studioStore";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function GET() {
  const memories = readServerLongTermMemories();
  return NextResponse.json({ memories });
}

export async function POST(req: NextRequest) {
  try {
    const body = (await req.json()) as {
      project?: Project;
      memories?: MemoryItem[];
    };

    const existing = readServerLongTermMemories();

    if (body.project) {
      const nextMemories = extractPreferencesFromArchivedProject(body.project, existing);
      const saved = upsertServerLongTermMemories(nextMemories);
      return NextResponse.json({ memories: saved });
    }

    if (Array.isArray(body.memories)) {
      const saved = upsertServerLongTermMemories(body.memories);
      return NextResponse.json({ memories: saved });
    }

    return NextResponse.json({ error: "请提供 project 或 memories 参数" }, { status: 400 });
  } catch (err: unknown) {
    return NextResponse.json(
      { error: err instanceof Error ? err.message : "写入长期记忆失败" },
      { status: 400 }
    );
  }
}

export async function DELETE(req: NextRequest) {
  const target = (req.nextUrl.searchParams.get("id") || req.nextUrl.searchParams.get("key") || "").trim();
  if (!target) {
    return NextResponse.json({ error: "缺少 id 或 key 参数" }, { status: 400 });
  }
  const memories = deleteServerLongTermMemory(target);
  return NextResponse.json({ memories });
}

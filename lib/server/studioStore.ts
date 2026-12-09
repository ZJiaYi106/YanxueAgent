import fs from "fs";
import path from "path";
import { MemoryItem } from "@/types/project";

export interface ServerOrgProfile {
  orgName: string;
  orgLogo: string;
  orgQualification: string;
  orgStyle: string;
  contactPhone: string;
  primaryRatio?: number;
  middleRatio?: number;
  maxDailyHoursPrimary?: number;
  maxDailyHoursMiddle?: number;
  updatedAt: string;
}

const STUDIO_DATA_DIR = path.join(process.cwd(), "data", "studio");
const ORG_PROFILE_PATH = path.join(STUDIO_DATA_DIR, "org-profile.json");
const LONG_TERM_MEMORIES_PATH = path.join(STUDIO_DATA_DIR, "long-term-memories.json");

function ensureStudioDir() {
  if (!fs.existsSync(STUDIO_DATA_DIR)) {
    fs.mkdirSync(STUDIO_DATA_DIR, { recursive: true });
  }
}

function atomicWriteJson(filePath: string, data: unknown) {
  ensureStudioDir();
  const tmpPath = `${filePath}.tmp.${process.pid}.${Date.now()}`;
  fs.writeFileSync(tmpPath, JSON.stringify(data, null, 2), "utf-8");
  fs.renameSync(tmpPath, filePath);
}

/**
 * 读取服务端统一机构档案（优先读 data/studio/org-profile.json，其次读环境变量 ORG_NAME / ORG_QUALIFICATION / ORG_CONTACT_PHONE）
 */
export function readServerOrgProfile(): ServerOrgProfile {
  const envDefault: ServerOrgProfile = {
    orgName: (process.env.ORG_NAME || "").trim(),
    orgLogo: "",
    orgQualification: (process.env.ORG_QUALIFICATION || "").trim(),
    orgStyle: "严谨规范、课标闭环、安全兜底、面向校方与家委会汇报",
    contactPhone: (process.env.ORG_CONTACT_PHONE || "").trim(),
    updatedAt: "",
  };

  try {
    if (!fs.existsSync(ORG_PROFILE_PATH)) return envDefault;
    const raw = fs.readFileSync(ORG_PROFILE_PATH, "utf-8");
    const parsed = JSON.parse(raw) as Partial<ServerOrgProfile>;
    return {
      ...envDefault,
      ...parsed,
      orgName: typeof parsed.orgName === "string" ? parsed.orgName.trim() : envDefault.orgName,
      orgLogo: typeof parsed.orgLogo === "string" ? parsed.orgLogo : "",
      orgQualification:
        typeof parsed.orgQualification === "string" ? parsed.orgQualification.trim() : envDefault.orgQualification,
      orgStyle: typeof parsed.orgStyle === "string" ? parsed.orgStyle.trim() : envDefault.orgStyle,
      contactPhone:
        typeof parsed.contactPhone === "string" ? parsed.contactPhone.trim() : envDefault.contactPhone,
      updatedAt: typeof parsed.updatedAt === "string" ? parsed.updatedAt : "",
    };
  } catch {
    return envDefault;
  }
}

export function saveServerOrgProfile(patch: Partial<ServerOrgProfile>): ServerOrgProfile {
  const prev = readServerOrgProfile();
  const next: ServerOrgProfile = {
    ...prev,
    orgName: typeof patch.orgName === "string" ? patch.orgName.trim().slice(0, 120) : prev.orgName,
    orgLogo: typeof patch.orgLogo === "string" ? patch.orgLogo.slice(0, 500) : prev.orgLogo,
    orgQualification:
      typeof patch.orgQualification === "string"
        ? patch.orgQualification.trim().slice(0, 180)
        : prev.orgQualification,
    orgStyle: typeof patch.orgStyle === "string" ? patch.orgStyle.trim().slice(0, 240) : prev.orgStyle,
    contactPhone:
      typeof patch.contactPhone === "string" ? patch.contactPhone.trim().slice(0, 60) : prev.contactPhone,
    primaryRatio:
      typeof patch.primaryRatio === "number" && patch.primaryRatio > 0
        ? patch.primaryRatio
        : prev.primaryRatio,
    middleRatio:
      typeof patch.middleRatio === "number" && patch.middleRatio > 0
        ? patch.middleRatio
        : prev.middleRatio,
    maxDailyHoursPrimary:
      typeof patch.maxDailyHoursPrimary === "number" && patch.maxDailyHoursPrimary > 0
        ? patch.maxDailyHoursPrimary
        : prev.maxDailyHoursPrimary,
    maxDailyHoursMiddle:
      typeof patch.maxDailyHoursMiddle === "number" && patch.maxDailyHoursMiddle > 0
        ? patch.maxDailyHoursMiddle
        : prev.maxDailyHoursMiddle,
    updatedAt: new Date().toISOString(),
  };
  atomicWriteJson(ORG_PROFILE_PATH, next);
  return next;
}

/**
 * 读取服务端可溯源长期记忆库（零预置假记忆，仅包含真实业务沉淀记录）
 */
export function readServerLongTermMemories(): MemoryItem[] {
  try {
    if (!fs.existsSync(LONG_TERM_MEMORIES_PATH)) return [];
    const raw = fs.readFileSync(LONG_TERM_MEMORIES_PATH, "utf-8");
    const parsed = JSON.parse(raw);
    if (!Array.isArray(parsed)) return [];
    return parsed.filter(
      (m): m is MemoryItem =>
        Boolean(m) &&
        typeof m === "object" &&
        m.scope === "long" &&
        typeof m.id === "string" &&
        typeof m.key === "string" &&
        m.id !== "mem_init_pref"
    );
  } catch {
    return [];
  }
}

export function upsertServerLongTermMemories(incoming: MemoryItem[]): MemoryItem[] {
  const existing = readServerLongTermMemories();
  const map = new Map<string, MemoryItem>();
  for (const item of existing) {
    map.set(item.key, item);
  }
  for (const item of incoming) {
    if (!item || item.scope !== "long" || !item.key || item.id === "mem_init_pref") continue;
    map.set(item.key, {
      ...item,
      updatedAt: item.updatedAt || new Date().toISOString(),
    });
  }
  const merged = Array.from(map.values()).slice(0, 60);
  atomicWriteJson(LONG_TERM_MEMORIES_PATH, merged);
  return merged;
}

export function deleteServerLongTermMemory(idOrKey: string): MemoryItem[] {
  const existing = readServerLongTermMemories();
  const next = existing.filter((m) => m.id !== idOrKey && m.key !== idOrKey);
  atomicWriteJson(LONG_TERM_MEMORIES_PATH, next);
  return next;
}

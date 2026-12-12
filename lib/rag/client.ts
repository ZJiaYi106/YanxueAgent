import fs from "fs/promises";
import path from "path";

export const DEFAULT_RAG_BASE_URL =
  process.env.RAG_KB_BASE_URL || "https://rag.dntai.online";

export interface RagClientConfig {
  baseUrl?: string;
  apiToken?: string;
  timeoutMs?: number;
}

export interface RagTreeNode {
  id: string;
  title: string;
  pageRange: string;
  summary: string;
  startPage: number;
  endPage: number;
}

export interface RagDocument {
  id: string;
  filename: string;
  title: string;
  relativePath: string;
  folder: string;
  format: "PDF" | "PPTX" | "DOCX" | string;
  sizeBytes: number;
  sizeMB: number;
  sizeLabel: string;
  modifiedAt: string;
  fileUrl: string;
  indexed: boolean;
  parseStatus: string;
  parseError?: string;
  pageCount: number;
  extractedChars: number;
  parserMode?: string;
  category: string;
  region: string;
  days: string;
  audience: string;
  summary: string;
  tags: string[];
  tree: RagTreeNode[];
}

export interface RagSystemStatus {
  status: string;
  workspaceRoot: string;
  dbPath?: string;
  totalDocuments: number;
  parsedDocuments: number;
  needsVlmDocuments: number;
  indexingDocuments: number;
  llmConfigured: boolean;
  llmModel?: string;
  vlmConfigured: boolean;
  vlmModel?: string;
}

export interface RagDocumentsResponse {
  documents: RagDocument[];
  folders: string[];
  totalCount: number;
  totalBytes: number;
  indexedCount: number;
  needsVlmCount: number;
}

export interface RagPreviewSection {
  label: string;
  text: string;
  pageNumber: number;
  isLowText?: boolean;
}

export interface RagPreviewResponse {
  kind: string;
  sectionCount: number;
  sections: RagPreviewSection[];
}

export interface RagWikiLinkRef {
  key: string;
  kind: "topic" | "entity" | string;
  name: string;
}

export interface RagWikiPageSummary {
  key: string;
  kind: "topic" | "entity" | string;
  name: string;
  docCount: number;
  exists: boolean;
  stale: boolean;
  revision?: number;
  updatedAt?: string;
  outlinks?: RagWikiLinkRef[];
  backlinks?: RagWikiLinkRef[];
}

export interface RagWikiStatusResponse {
  wikiDir: string;
  totalTargets: number;
  compiledCount: number;
  staleCount: number;
  pages: RagWikiPageSummary[];
}

export interface RagWikiPageDetail {
  key: string;
  kind: string;
  name: string;
  exists: boolean;
  filePath?: string;
  markdown: string;
}

const DOCS_CACHE_TTL_MS = 10 * 60 * 1000;
const STALE_MAX_AGE_MS = 24 * 60 * 60 * 1000;
const PREVIEW_CACHE_TTL_MS = 30 * 60 * 1000;

interface CacheEntry<T> {
  data: T;
  fetchedAt: number;
}

interface RagRuntimeCache {
  docsCache: Map<string, CacheEntry<RagDocumentsResponse>>;
  docsInFlight: Map<string, Promise<RagDocumentsResponse>>;
  statusCache: Map<string, CacheEntry<RagSystemStatus>>;
  statusInFlight: Map<string, Promise<RagSystemStatus>>;
  wikiStatusCache: Map<string, CacheEntry<RagWikiStatusResponse>>;
  wikiStatusInFlight: Map<string, Promise<RagWikiStatusResponse>>;
  wikiPageCache: Map<string, CacheEntry<RagWikiPageDetail>>;
  wikiPageInFlight: Map<string, Promise<RagWikiPageDetail | null>>;
  previewCache: Map<string, CacheEntry<RagPreviewResponse>>;
  diskLoaded: boolean;
}

const globalForRag = globalThis as typeof globalThis & { __ragClientCache?: RagRuntimeCache };
const ragCache: RagRuntimeCache =
  globalForRag.__ragClientCache ||
  (globalForRag.__ragClientCache = {
    docsCache: new Map(),
    docsInFlight: new Map(),
    statusCache: new Map(),
    statusInFlight: new Map(),
    wikiStatusCache: new Map(),
    wikiStatusInFlight: new Map(),
    wikiPageCache: new Map(),
    wikiPageInFlight: new Map(),
    previewCache: new Map(),
    diskLoaded: false,
  });

const {
  docsCache,
  docsInFlight,
  statusCache,
  statusInFlight,
  wikiStatusCache,
  wikiStatusInFlight,
  wikiPageCache,
  wikiPageInFlight,
  previewCache,
} = ragCache;

function getRagDiskCachePath(): string {
  return path.join(process.cwd(), "data", "studio", "rag-cache.json");
}

async function ensureRagDiskCacheLoaded() {
  if (ragCache.diskLoaded) return;
  ragCache.diskLoaded = true;
  try {
    const raw = await fs.readFile(getRagDiskCachePath(), "utf-8");
    const parsed = JSON.parse(raw) as {
      docs?: Record<string, CacheEntry<RagDocumentsResponse>>;
      status?: Record<string, CacheEntry<RagSystemStatus>>;
      wikiStatus?: Record<string, CacheEntry<RagWikiStatusResponse>>;
      wikiPages?: Record<string, CacheEntry<RagWikiPageDetail>>;
    };
    const now = Date.now();
    if (parsed.docs) {
      for (const [k, v] of Object.entries(parsed.docs)) {
        if (v?.data && now - v.fetchedAt < STALE_MAX_AGE_MS) docsCache.set(k, v);
      }
    }
    if (parsed.status) {
      for (const [k, v] of Object.entries(parsed.status)) {
        if (v?.data && now - v.fetchedAt < STALE_MAX_AGE_MS) statusCache.set(k, v);
      }
    }
    if (parsed.wikiStatus) {
      for (const [k, v] of Object.entries(parsed.wikiStatus)) {
        if (v?.data && now - v.fetchedAt < STALE_MAX_AGE_MS) wikiStatusCache.set(k, v);
      }
    }
    if (parsed.wikiPages) {
      for (const [k, v] of Object.entries(parsed.wikiPages)) {
        if (v?.data && now - v.fetchedAt < STALE_MAX_AGE_MS) wikiPageCache.set(k, v);
      }
    }
  } catch {
    // 尚无本地 RAG SWR 缓存文件
  }
}

let ragPersistTimer: ReturnType<typeof setTimeout> | null = null;
function schedulePersistRagCache() {
  if (ragPersistTimer) return;
  ragPersistTimer = setTimeout(() => {
    ragPersistTimer = null;
    const toObj = <T,>(m: Map<string, CacheEntry<T>>) => {
      const out: Record<string, CacheEntry<T>> = {};
      m.forEach((v, k) => {
        out[k] = v;
      });
      return out;
    };
    const payload = {
      docs: toObj(docsCache),
      status: toObj(statusCache),
      wikiStatus: toObj(wikiStatusCache),
      wikiPages: toObj(wikiPageCache),
    };
    const targetPath = getRagDiskCachePath();
    const tmp = `${targetPath}.${process.pid}.tmp`;
    void fs
      .mkdir(path.dirname(targetPath), { recursive: true })
      .then(() => fs.writeFile(tmp, JSON.stringify(payload), "utf-8"))
      .then(() => fs.rename(tmp, targetPath))
      .catch(() => {});
  }, 500);
}

export function resolveRagBaseUrl(cfg?: RagClientConfig): string {
  const raw = (cfg?.baseUrl || DEFAULT_RAG_BASE_URL || "").trim();
  return raw.replace(/\/+$/, "");
}

function buildHeaders(cfg?: RagClientConfig): Record<string, string> {
  const token = (cfg?.apiToken || process.env.RAG_KB_TOKEN || "").trim();
  return {
    Accept: "application/json",
    ...(token ? { Authorization: `Bearer ${token}` } : {}),
  };
}

async function fetchJsonWithTimeout<T>(
  url: string,
  cfg?: RagClientConfig,
  init?: RequestInit
): Promise<T> {
  const timeoutMs = cfg?.timeoutMs ?? 20000;
  let lastError: unknown;

  for (let attempt = 0; attempt < 2; attempt++) {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), timeoutMs);
    try {
      const res = await fetch(url, {
        ...init,
        headers: {
          ...buildHeaders(cfg),
          ...(init?.headers || {}),
        },
        signal: controller.signal,
        cache: "no-store",
      });
      if (!res.ok) {
        const err = new Error(`RAG 知识库请求失败 (${res.status}): ${url}`);
        if (attempt === 0 && res.status >= 502 && res.status <= 504) {
          lastError = err;
          await new Promise((r) => setTimeout(r, 450));
          continue;
        }
        throw err;
      }
      const contentType = res.headers.get("content-type") || "";
      if (!contentType.includes("application/json")) {
        throw new Error(`RAG 知识库返回了非 JSON 响应 (${contentType})`);
      }
      return (await res.json()) as T;
    } catch (err) {
      lastError = err;
      if (attempt === 0) {
        await new Promise((r) => setTimeout(r, 450));
        continue;
      }
      throw err;
    } finally {
      clearTimeout(timer);
    }
  }

  throw lastError instanceof Error ? lastError : new Error(`RAG 知识库请求失败: ${url}`);
}

export async function fetchRagStatus(
  cfg?: RagClientConfig,
  forceRefresh = false
): Promise<RagSystemStatus> {
  await ensureRagDiskCacheLoaded();
  const base = resolveRagBaseUrl(cfg);
  const cached = statusCache.get(base);
  const age = cached ? Date.now() - cached.fetchedAt : Infinity;

  if (!forceRefresh && cached && age < DOCS_CACHE_TTL_MS) {
    return cached.data;
  }

  const triggerRefresh = () => {
    const existing = statusInFlight.get(base);
    if (existing) return existing;
    const task = fetchJsonWithTimeout<RagSystemStatus>(`${base}/api/system/status`, cfg)
      .then((data) => {
        statusCache.set(base, { data, fetchedAt: Date.now() });
        schedulePersistRagCache();
        return data;
      })
      .finally(() => statusInFlight.delete(base));
    statusInFlight.set(base, task);
    return task;
  };

  // SWR：存在 24 小时内的真实缓存时 <1ms 秒回，同时后台静默刷新最新状态
  if (!forceRefresh && cached && age < STALE_MAX_AGE_MS) {
    void triggerRefresh().catch(() => {});
    return cached.data;
  }

  return triggerRefresh().catch((err) => {
    if (cached) return cached.data;
    throw err;
  });
}

export async function fetchRagDocuments(
  cfg?: RagClientConfig,
  forceRefresh = false
): Promise<RagDocumentsResponse> {
  await ensureRagDiskCacheLoaded();
  const base = resolveRagBaseUrl(cfg);
  const cached = docsCache.get(base);
  const age = cached ? Date.now() - cached.fetchedAt : Infinity;

  if (!forceRefresh && cached && age < DOCS_CACHE_TTL_MS) {
    return cached.data;
  }

  const triggerRefresh = () => {
    const running = docsInFlight.get(base);
    if (running) return running;
    const task = fetchJsonWithTimeout<RagDocumentsResponse>(`${base}/api/documents`, cfg)
      .then((data) => {
        docsCache.set(base, { data, fetchedAt: Date.now() });
        schedulePersistRagCache();
        return data;
      })
      .catch((err) => {
        if (cached) return cached.data;
        throw err;
      })
      .finally(() => {
        docsInFlight.delete(base);
      });
    docsInFlight.set(base, task);
    return task;
  };

  if (!forceRefresh && cached && age < STALE_MAX_AGE_MS) {
    void triggerRefresh().catch(() => {});
    return cached.data;
  }

  return triggerRefresh();
}

export async function fetchRagPreview(
  relativePath: string,
  cfg?: RagClientConfig
): Promise<RagPreviewResponse> {
  const base = resolveRagBaseUrl(cfg);
  const cacheKey = `${base}::${relativePath}`;
  const cached = previewCache.get(cacheKey);
  if (cached && Date.now() - cached.fetchedAt < PREVIEW_CACHE_TTL_MS) {
    return cached.data;
  }
  const url = `${base}/api/preview?path=${encodeURIComponent(relativePath)}`;
  const data = await fetchJsonWithTimeout<RagPreviewResponse>(url, {
    ...cfg,
    timeoutMs: cfg?.timeoutMs ?? 20000,
  });
  previewCache.set(cacheKey, { data, fetchedAt: Date.now() });
  return data;
}

export async function fetchRagWikiStatus(
  cfg?: RagClientConfig,
  forceRefresh = false
): Promise<RagWikiStatusResponse> {
  await ensureRagDiskCacheLoaded();
  const base = resolveRagBaseUrl(cfg);
  const cached = wikiStatusCache.get(base);
  const age = cached ? Date.now() - cached.fetchedAt : Infinity;

  if (!forceRefresh && cached && age < DOCS_CACHE_TTL_MS) {
    return cached.data;
  }

  const triggerRefresh = () => {
    const running = wikiStatusInFlight.get(base);
    if (running) return running;
    const task = fetchJsonWithTimeout<RagWikiStatusResponse>(`${base}/api/wiki/status`, cfg)
      .then((data) => {
        wikiStatusCache.set(base, { data, fetchedAt: Date.now() });
        schedulePersistRagCache();
        return data;
      })
      .finally(() => wikiStatusInFlight.delete(base));
    wikiStatusInFlight.set(base, task);
    return task;
  };

  if (!forceRefresh && cached && age < STALE_MAX_AGE_MS) {
    void triggerRefresh().catch(() => {});
    return cached.data;
  }

  return triggerRefresh().catch((err) => {
    if (cached) return cached.data;
    throw err;
  });
}

export async function fetchRagWikiPage(
  kind: string,
  name: string,
  cfg?: RagClientConfig
): Promise<RagWikiPageDetail | null> {
  await ensureRagDiskCacheLoaded();
  const base = resolveRagBaseUrl(cfg);
  const cacheKey = `${base}::${kind}:${name}`;
  const cached = wikiPageCache.get(cacheKey);
  const age = cached ? Date.now() - cached.fetchedAt : Infinity;

  if (cached && age < PREVIEW_CACHE_TTL_MS) {
    return cached.data;
  }

  const triggerRefresh = () => {
    const running = wikiPageInFlight.get(cacheKey);
    if (running) return running;
    const url = `${base}/api/wiki/page?kind=${encodeURIComponent(kind)}&name=${encodeURIComponent(name)}`;
    const task = fetchJsonWithTimeout<RagWikiPageDetail>(url, cfg)
      .then((data) => {
        wikiPageCache.set(cacheKey, { data, fetchedAt: Date.now() });
        schedulePersistRagCache();
        return data;
      })
      .catch(() => cached?.data ?? null)
      .finally(() => wikiPageInFlight.delete(cacheKey));
    wikiPageInFlight.set(cacheKey, task);
    return task;
  };

  if (cached && age < STALE_MAX_AGE_MS) {
    void triggerRefresh();
    return cached.data;
  }

  return triggerRefresh();
}

export async function downloadRagFile(
  relativePath: string,
  cfg?: RagClientConfig
): Promise<Buffer> {
  const base = resolveRagBaseUrl(cfg);
  const url = `${base}/api/file?path=${encodeURIComponent(relativePath)}`;
  const timeoutMs = cfg?.timeoutMs ?? 60000;
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    const token = (cfg?.apiToken || process.env.RAG_KB_TOKEN || "").trim();
    const res = await fetch(url, {
      headers: token ? { Authorization: `Bearer ${token}` } : undefined,
      signal: controller.signal,
      cache: "no-store",
    });
    if (!res.ok) {
      throw new Error(`下载知识库原文件失败 (HTTP ${res.status}): ${relativePath}`);
    }
    const ab = await res.arrayBuffer();
    return Buffer.from(ab);
  } finally {
    clearTimeout(timer);
  }
}

export function isHandbookDoc(doc: RagDocument): boolean {
  return (
    doc.category === "研学手册" ||
    /手册|学生版|折页/.test(doc.filename) ||
    /手册/.test(doc.title)
  );
}

/**
 * 基于真实文档元数据（类别/格式/主题/目的地/天数）推荐最匹配的视觉与模组参考样板
 */
export function recommendReferenceDocs(
  documents: RagDocument[],
  opts: {
    target: "proposal" | "handbook";
    destination?: string;
    courseTheme?: string;
    days?: number;
    preferredFormats?: string[];
    limit?: number;
  }
): RagDocument[] {
  const limit = opts.limit ?? 2;
  const dest = (opts.destination || "").trim().toLowerCase();
  const theme = (opts.courseTheme || "").trim().toLowerCase();
  const wantsPptx = Boolean(opts.preferredFormats?.includes("pptx"));

  const scored = documents.map((doc) => {
    let baseScore = 0;
    let relevanceScore = 0;
    const isHb = isHandbookDoc(doc);
    const hay = [
      doc.title,
      doc.filename,
      doc.category,
      doc.region,
      doc.days,
      doc.audience,
      doc.summary,
      ...(doc.tags || []),
    ]
      .join(" ")
      .toLowerCase();

    if (opts.target === "handbook") {
      if (isHb) baseScore += 100;
      else baseScore -= 40;
      // 优先多页印刷交付版（避开双面拼版作为首选）
      if (doc.filename.includes("拼版")) baseScore -= 25;
      if (doc.filename.includes("动线与打勾区") || doc.filename.includes("印刷交付版")) baseScore += 22;
      if (doc.filename.includes("书写加强版")) baseScore += 16;
      if (doc.pageCount >= 12) baseScore += 10;
    } else {
      if (!isHb) baseScore += 80;
      else baseScore -= 35;
      if (doc.format === "PPTX") baseScore += wantsPptx ? 28 : 16;
      if (doc.format === "PDF" && doc.pageCount >= 10) baseScore += 12;
      if (doc.format === "DOCX") baseScore += 10;
      if (/竞标|实景重制|行走的课堂|活动方案|研学方案/.test(doc.filename)) baseScore += 14;
    }

    if (dest) {
      const destTokens = dest
        .replace(/市|省|自治区|新区|文化区|景区|风景区|基地|营地/g, "")
        .split(/[\s,，、/→-]+/)
        .filter((t) => t.length >= 2);
      for (const tok of destTokens) {
        if ((doc.region || "").toLowerCase().includes(tok)) relevanceScore += 28;
        else if (hay.includes(tok)) relevanceScore += 16;
      }
    }

    const isRedThemeProject = /红色|爱国|延安|井冈山|西柏坡|党史|革命|长征/.test(`${theme} ${dest}`);
    const isRedDoc = /红色|延安|井冈山|狼牙山|西柏坡|韶山|长征|党建/.test(`${doc.title} ${doc.category} ${doc.filename}`);
    if (isRedDoc && !isRedThemeProject && theme) {
      // 非红色主题项目严禁自动强推红色研学样板
      relevanceScore -= 35;
    }

    if (theme) {
      const themeMap: Record<string, string[]> = {
        红色教育: ["红色", "延安", "井冈山", "狼牙山", "西柏坡", "韶山", "爱国"],
        科技创新: ["科技", "滨海科技馆", "雄安", "无人机", "未来", "海洋", "科学"],
        传统文化: ["红楼梦", "古建", "天坛", "文化", "非遗", "芦苇", "文脉", "制盐", "古法"],
        自然生态: ["白洋淀", "农庄", "生态", "自然", "海洋", "湿地"],
        劳动教育: ["农庄", "劳动", "实践", "工艺", "制盐"],
        国防教育: ["军训", "国防", "砺志", "励志"],
      };
      // 同时对自由主题文本做分词匹配（如「海洋科学探索与古法制盐实践」→ 海洋/科学/探索/古法/制盐/实践）
      const freeTokens = (
        theme.match(/海洋|科学|科技|非遗|古法|制盐|文化|历史|自然|生态|劳动|实践|红色|国防|地质|航空|艺术|博物馆/g) || []
      );
      const kws = Array.from(new Set([theme, ...(themeMap[opts.courseTheme || ""] || []), ...freeTokens]));
      let themeHits = 0;
      for (const kw of kws) {
        if (kw && kw.length >= 2 && hay.includes(kw.toLowerCase())) {
          themeHits += 1;
        }
      }
      if (themeHits > 0) {
        relevanceScore += Math.min(36, themeHits * 16);
      }
    }

    if (opts.days && doc.days) {
      const m = doc.days.match(/(\d+)/);
      if (m) {
        const diff = Math.abs(parseInt(m[1], 10) - opts.days);
        if (diff === 0) baseScore += 12;
        else if (diff === 1) baseScore += 6;
      }
    }

    return { doc, score: baseScore + relevanceScore, relevanceScore };
  });

  scored.sort((a, b) => b.score - a.score);
  // 方案类样板若存在明确主题/目的地，优先只自动勾选相关性 > 0 的文档；若完全无相关性则最多保留 1 份非错题通用结构参考（不硬勾选 2 份无关红色模板）
  if (opts.target === "proposal" && (dest || theme)) {
    const relevant = scored.filter((s) => s.relevanceScore > 0);
    if (relevant.length > 0) {
      return relevant.slice(0, limit).map((s) => s.doc);
    }
    const neutral = scored.filter((s) => s.relevanceScore >= 0);
    return neutral.slice(0, 1).map((s) => s.doc);
  }
  return scored.slice(0, limit).map((s) => s.doc);
}

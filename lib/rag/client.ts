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

const DOCS_CACHE_TTL_MS = 5 * 60 * 1000;
const PREVIEW_CACHE_TTL_MS = 15 * 60 * 1000;

interface CacheEntry<T> {
  data: T;
  fetchedAt: number;
}

const docsCache = new Map<string, CacheEntry<RagDocumentsResponse>>();
const docsInFlight = new Map<string, Promise<RagDocumentsResponse>>();
const statusCache = new Map<string, CacheEntry<RagSystemStatus>>();
const wikiStatusCache = new Map<string, CacheEntry<RagWikiStatusResponse>>();
const wikiPageCache = new Map<string, CacheEntry<RagWikiPageDetail>>();
const previewCache = new Map<string, CacheEntry<RagPreviewResponse>>();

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
  const base = resolveRagBaseUrl(cfg);
  const cached = statusCache.get(base);
  if (!forceRefresh && cached && Date.now() - cached.fetchedAt < DOCS_CACHE_TTL_MS) {
    return cached.data;
  }
  const data = await fetchJsonWithTimeout<RagSystemStatus>(`${base}/api/system/status`, cfg);
  statusCache.set(base, { data, fetchedAt: Date.now() });
  return data;
}

export async function fetchRagDocuments(
  cfg?: RagClientConfig,
  forceRefresh = false
): Promise<RagDocumentsResponse> {
  const base = resolveRagBaseUrl(cfg);
  const cached = docsCache.get(base);
  if (!forceRefresh && cached && Date.now() - cached.fetchedAt < DOCS_CACHE_TTL_MS) {
    return cached.data;
  }

  const running = docsInFlight.get(base);
  if (running) return running;

  const task = fetchJsonWithTimeout<RagDocumentsResponse>(`${base}/api/documents`, cfg)
    .then((data) => {
      docsCache.set(base, { data, fetchedAt: Date.now() });
      return data;
    })
    .catch((err) => {
      // 若曾成功拉取过，短暂抖动时降级返回最近一次缓存的真实文档清单
      if (cached) return cached.data;
      throw err;
    })
    .finally(() => {
      docsInFlight.delete(base);
    });

  docsInFlight.set(base, task);
  return task;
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
  const base = resolveRagBaseUrl(cfg);
  const cached = wikiStatusCache.get(base);
  if (!forceRefresh && cached && Date.now() - cached.fetchedAt < DOCS_CACHE_TTL_MS) {
    return cached.data;
  }
  const data = await fetchJsonWithTimeout<RagWikiStatusResponse>(`${base}/api/wiki/status`, cfg);
  wikiStatusCache.set(base, { data, fetchedAt: Date.now() });
  return data;
}

export async function fetchRagWikiPage(
  kind: string,
  name: string,
  cfg?: RagClientConfig
): Promise<RagWikiPageDetail | null> {
  const base = resolveRagBaseUrl(cfg);
  const cacheKey = `${base}::${kind}:${name}`;
  const cached = wikiPageCache.get(cacheKey);
  if (cached && Date.now() - cached.fetchedAt < PREVIEW_CACHE_TTL_MS) {
    return cached.data;
  }
  try {
    const url = `${base}/api/wiki/page?kind=${encodeURIComponent(kind)}&name=${encodeURIComponent(name)}`;
    const data = await fetchJsonWithTimeout<RagWikiPageDetail>(url, cfg);
    wikiPageCache.set(cacheKey, { data, fetchedAt: Date.now() });
    return data;
  } catch {
    return null;
  }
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
    let score = 0;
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
      if (isHb) score += 100;
      else score -= 40;
      // 优先多页印刷交付版（避开双面拼版作为首选）
      if (doc.filename.includes("拼版")) score -= 25;
      if (doc.filename.includes("动线与打勾区") || doc.filename.includes("印刷交付版")) score += 22;
      if (doc.filename.includes("书写加强版")) score += 16;
      if (doc.pageCount >= 12) score += 10;
    } else {
      if (!isHb) score += 80;
      else score -= 35;
      if (doc.format === "PPTX") score += wantsPptx ? 28 : 16;
      if (doc.format === "PDF" && doc.pageCount >= 10) score += 12;
      if (doc.format === "DOCX") score += 10;
      if (/竞标|实景重制|行走的课堂|活动方案|研学方案/.test(doc.filename)) score += 14;
    }

    if (dest) {
      const destTokens = dest
        .replace(/市|省|自治区|新区/g, "")
        .split(/[\s,，、/→-]+/)
        .filter((t) => t.length >= 2);
      for (const tok of destTokens) {
        if ((doc.region || "").toLowerCase().includes(tok)) score += 26;
        else if (hay.includes(tok)) score += 14;
      }
    }

    if (theme) {
      const themeMap: Record<string, string[]> = {
        红色教育: ["红色", "延安", "井冈山", "狼牙山", "西柏坡", "韶山", "爱国"],
        科技创新: ["科技", "滨海科技馆", "雄安", "无人机", "未来"],
        传统文化: ["红楼梦", "古建", "天坛", "文化", "非遗", "芦苇", "文脉"],
        自然生态: ["白洋淀", "农庄", "生态", "自然"],
        劳动教育: ["农庄", "劳动", "实践", "工艺"],
        国防教育: ["军训", "国防", "砺志", "励志"],
      };
      const kws = [theme, ...(themeMap[opts.courseTheme || ""] || [])];
      for (const kw of kws) {
        if (kw && hay.includes(kw.toLowerCase())) {
          score += 18;
          break;
        }
      }
    }

    if (opts.days && doc.days) {
      const m = doc.days.match(/(\d+)/);
      if (m) {
        const diff = Math.abs(parseInt(m[1], 10) - opts.days);
        if (diff === 0) score += 12;
        else if (diff === 1) score += 6;
      }
    }

    return { doc, score };
  });

  scored.sort((a, b) => b.score - a.score);
  return scored.slice(0, limit).map((s) => s.doc);
}

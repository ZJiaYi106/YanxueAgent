/**
 * 客户端共享的 /api/agent/meta 30 秒去重缓存：
 * 避免 AgentHoverCapsule、Step2Plan 等多处挂载时重复并发请求同一份连接器元数据
 */

export interface AgentMetaConnector {
  id: string;
  name: string;
  status: "configured" | "unconfigured" | "error";
  detail: string;
}

export interface AgentMetaPayload {
  supplierCount: number | null;
  toolCount: number | null;
  readyToolCount: number | null;
  connectors: AgentMetaConnector[];
  mcpHealth: "all_ready" | "partial" | "error";
}

const META_TTL_MS = 30_000;
const metaCache = new Map<string, { data: AgentMetaPayload; ts: number }>();
const metaInFlight = new Map<string, Promise<AgentMetaPayload | null>>();

export function fetchAgentMetaCached(settings: {
  qweatherApiHost?: string;
  qweatherApiKey?: string;
  amapApiKey?: string;
  ragBaseUrl?: string;
}): Promise<AgentMetaPayload | null> {
  const key = JSON.stringify([
    settings.qweatherApiHost || "",
    Boolean(settings.qweatherApiKey),
    Boolean(settings.amapApiKey),
    settings.ragBaseUrl || "",
  ]);

  const hit = metaCache.get(key);
  if (hit && Date.now() - hit.ts < META_TTL_MS) {
    return Promise.resolve(hit.data);
  }

  const running = metaInFlight.get(key);
  if (running) return running;

  const req = fetch("/api/agent/meta", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ settings }),
  })
    .then((res) => (res.ok ? res.json() : null))
    .then((data) => {
      if (!data) return null;
      const normalized: AgentMetaPayload = {
        supplierCount: typeof data.supplierCount === "number" ? data.supplierCount : null,
        toolCount: typeof data.toolCount === "number" ? data.toolCount : null,
        readyToolCount: typeof data.readyToolCount === "number" ? data.readyToolCount : null,
        connectors: Array.isArray(data.connectors) ? data.connectors : [],
        mcpHealth:
          data.mcpHealth === "all_ready" || data.mcpHealth === "partial" || data.mcpHealth === "error"
            ? data.mcpHealth
            : "partial",
      };
      metaCache.set(key, { data: normalized, ts: Date.now() });
      return normalized;
    })
    .catch(() => null)
    .finally(() => {
      metaInFlight.delete(key);
    });

  metaInFlight.set(key, req);
  return req;
}

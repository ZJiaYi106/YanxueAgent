import { NextRequest, NextResponse } from "next/server";
import { AppSettings } from "@/types/project";
import {
  ConnectorRuntimeConfig,
  getMapConnector,
  getWeatherConnector,
} from "@/lib/agent/mcp/connectors";
import { requireUser, isAdminUser } from "@/lib/auth/currentUser";
import { loadSuppliersForUser } from "@/lib/suppliers/store";
import { fetchRagDocuments, resolveRagBaseUrl } from "@/lib/rag/client";
import { testImageGenConnection } from "@/lib/image/nyroImageClient";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export interface ConnectorHealthItem {
  id: "supplier" | "knowledge" | "weather" | "map" | "image_gen";
  name: string;
  status: "connected" | "unconfigured" | "error";
  latencyMs?: number;
  detail: string;
}

export async function POST(req: NextRequest) {
  const { user, unauthorized } = await requireUser(req);
  if (unauthorized) return unauthorized;
  const knowledgeRestricted = !isAdminUser(user);
  const body = (await req.json().catch(() => ({}))) as { settings?: Partial<AppSettings> };
  const s = body?.settings;

  const connectorCfg: ConnectorRuntimeConfig = {
    ragBaseUrl: s?.ragBaseUrl,
    ragApiToken: s?.ragApiToken,
    kbApiBase: s?.kbApiBase,
    apiToken: s?.apiToken,
    qweatherApiHost: s?.qweatherApiHost,
    qweatherApiKey: s?.qweatherApiKey,
    amapApiKey: s?.amapApiKey,
  };

  const supplierProbe = async (): Promise<ConnectorHealthItem> => {
    const start = Date.now();
    const list = await loadSuppliersForUser(user);
    return {
      id: "supplier",
      name: "真实供应商库",
      status: list.length > 0 ? "connected" : "unconfigured",
      latencyMs: Date.now() - start,
      detail: list.length > 0 ? `已加载 ${list.length} 家合作单位` : "当前账号供应商库为空",
    };
  };

  const knowledgeProbe = async (): Promise<ConnectorHealthItem> => {
    if (knowledgeRestricted) {
      return {
        id: "knowledge",
        name: "研学智库 RAG",
        status: "unconfigured",
        detail: "机构知识库，当前账号无访问权限",
      };
    }
    const ragCfg = {
      baseUrl: connectorCfg.ragBaseUrl || connectorCfg.kbApiBase || undefined,
      apiToken: connectorCfg.ragApiToken || connectorCfg.apiToken || undefined,
      timeoutMs: 6000,
    };
    const baseUrl = resolveRagBaseUrl(ragCfg);
    const start = Date.now();
    try {
      const resp = await fetchRagDocuments(ragCfg);
      const count = resp.documents?.length || 0;
      return {
        id: "knowledge",
        name: "研学智库 RAG",
        status: "connected",
        latencyMs: Date.now() - start,
        detail: `已连通 ${baseUrl}（实时读取 ${count} 份资料）`,
      };
    } catch (err: unknown) {
      return {
        id: "knowledge",
        name: "研学智库 RAG",
        status: "error",
        latencyMs: Date.now() - start,
        detail: `连接 ${baseUrl} 失败：${err instanceof Error ? err.message : String(err)}`,
      };
    }
  };

  const weatherProbe = async (): Promise<ConnectorHealthItem> => {
    const res = await getWeatherConnector(connectorCfg).testConnection();
    return {
      id: "weather",
      name: "和风天气 QWeather",
      ...res,
    };
  };

  const mapProbe = async (): Promise<ConnectorHealthItem> => {
    const res = await getMapConnector(connectorCfg).testConnection();
    return {
      id: "map",
      name: "高德地图 Web服务",
      ...res,
    };
  };

  const imageGenProbe = async (): Promise<ConnectorHealthItem> => {
    const res = await testImageGenConnection({
      enabled: s?.imageGenEnabled !== false,
      baseUrl: s?.imageGenBaseUrl || undefined,
      apiKey: s?.imageGenApiKey || undefined,
      model: s?.imageGenModel || undefined,
    });
    return {
      id: "image_gen",
      name: "AI 视觉生图网关",
      ...res,
    };
  };

  const connectors = await Promise.all([
    supplierProbe(),
    knowledgeProbe(),
    weatherProbe(),
    mapProbe(),
    imageGenProbe(),
  ]);

  return NextResponse.json({
    checkedAt: new Date().toISOString(),
    connectors,
  });
}

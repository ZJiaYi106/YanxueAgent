import { NextRequest, NextResponse } from "next/server";
import { AppSettings } from "@/types/project";
import {
  ConnectorRuntimeConfig,
  getAllRealSuppliers,
  resolveAmapConfig,
  resolveQWeatherConfig,
} from "@/lib/agent/mcp/connectors";
import { getInitializedToolRegistry } from "@/lib/agent/tools";
import { resolveRagBaseUrl } from "@/lib/rag/client";

export const dynamic = "force-dynamic";

function buildMetaPayload(connectorCfg?: ConnectorRuntimeConfig) {
  const suppliers = getAllRealSuppliers();
  const registry = getInitializedToolRegistry();
  const tools = registry.list();

  const ragUrl = resolveRagBaseUrl({
    baseUrl: connectorCfg?.ragBaseUrl || connectorCfg?.kbApiBase,
    apiToken: connectorCfg?.ragApiToken || connectorCfg?.apiToken,
  });

  let weatherStatus: "configured" | "unconfigured" | "error" = "unconfigured";
  let weatherSource: "settings" | "env" | "none" = "none";
  let weatherDetail = "未配置和风天气 Key";
  try {
    const qw = resolveQWeatherConfig(connectorCfg);
    if (qw.configured) {
      weatherStatus = "configured";
      weatherSource = qw.source;
      weatherDetail = new URL(qw.weatherHost).hostname;
    } else if (qw.missingHost) {
      weatherStatus = "error";
      weatherSource = qw.source;
      weatherDetail = "已填 Key，缺少专属 API Host（xxx.re.qweatherapi.com）";
    }
  } catch (err: unknown) {
    weatherStatus = "error";
    weatherDetail = err instanceof Error ? err.message : "Host 配置异常";
  }

  const amap = resolveAmapConfig(connectorCfg);
  const mapStatus: "configured" | "unconfigured" = amap.configured ? "configured" : "unconfigured";

  const toolReadiness = tools.map((t) => {
    if (t.name === "get_weather") {
      return { name: t.name, ready: weatherStatus === "configured", connector: "weather" };
    }
    if (t.name === "estimate_travel_time") {
      return { name: t.name, ready: mapStatus === "configured", connector: "map" };
    }
    if (t.name === "search_knowledge") {
      return { name: t.name, ready: Boolean(ragUrl), connector: "knowledge" };
    }
    return { name: t.name, ready: true, connector: "supplier" };
  });

  const readyToolCount = toolReadiness.filter((t) => t.ready).length;

  const connectors = [
    {
      id: "supplier",
      name: "真实供应商",
      status: suppliers.length > 0 ? "configured" : "unconfigured",
      source: "local_file" as const,
      detail: `${suppliers.length} 家合作单位`,
    },
    {
      id: "knowledge",
      name: "研学智库",
      status: ragUrl ? "configured" : "unconfigured",
      source: connectorCfg?.ragBaseUrl ? ("settings" as const) : ("env" as const),
      detail: ragUrl,
    },
    {
      id: "weather",
      name: "和风天气",
      status: weatherStatus,
      source: weatherSource,
      detail: weatherDetail,
    },
    {
      id: "map",
      name: "高德地图",
      status: mapStatus,
      source: amap.source,
      detail: amap.configured ? "AMap Web服务已就绪" : "未配置高德 Web服务 Key",
    },
  ];

  const allConfigured = connectors.every((c) => c.status === "configured");
  const hasError = connectors.some((c) => c.status === "error");

  return {
    supplierCount: suppliers.length,
    toolCount: tools.length,
    readyToolCount,
    registeredTools: toolReadiness,
    connectors,
    mcpHealth: hasError ? "error" : allConfigured ? "all_ready" : "partial",
  };
}

export async function GET() {
  return NextResponse.json(buildMetaPayload());
}

export async function POST(req: NextRequest) {
  try {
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
    return NextResponse.json(buildMetaPayload(connectorCfg));
  } catch {
    return NextResponse.json(buildMetaPayload());
  }
}

import { NextRequest, NextResponse } from "next/server";
import { AppSettings } from "@/types/project";
import {
  ConnectorRuntimeConfig,
  getWeatherConnector,
  resolveQWeatherConfig,
} from "@/lib/agent/mcp/connectors";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/**
 * 实时查询目的地和风天气 QWeather 预报（零模拟数据，仅使用真实 API 响应）
 */
export async function POST(req: NextRequest) {
  const body = (await req.json().catch(() => ({}))) as {
    city?: string;
    dateFrom?: string;
    dateTo?: string;
    regionHint?: string;
    settings?: Partial<AppSettings>;
  };

  const city = (body.city || "").trim();
  const dateFrom = (body.dateFrom || "").trim() || new Date().toISOString().slice(0, 10);
  const dateTo = (body.dateTo || "").trim() || undefined;
  const regionHint = (body.regionHint || "").trim() || undefined;

  const connectorCfg: ConnectorRuntimeConfig = {
    qweatherApiHost: body.settings?.qweatherApiHost,
    qweatherApiKey: body.settings?.qweatherApiKey,
    amapApiKey: body.settings?.amapApiKey,
  };

  const resolved = resolveQWeatherConfig(connectorCfg);
  if (!resolved.configured || !city) {
    return NextResponse.json({
      configured: resolved.configured,
      weather: null,
      reason: !city ? "缺少目的地城市" : "尚未配置和风天气 QWeather",
    });
  }

  try {
    const weather = await getWeatherConnector(connectorCfg).getWeather(
      city,
      dateFrom,
      dateTo,
      regionHint
    );
    return NextResponse.json({
      configured: true,
      weather,
    });
  } catch (err: unknown) {
    return NextResponse.json(
      {
        configured: true,
        weather: null,
        error: err instanceof Error ? err.message : String(err),
      },
      { status: 502 }
    );
  }
}

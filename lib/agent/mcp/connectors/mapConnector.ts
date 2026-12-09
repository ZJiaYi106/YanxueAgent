import { ConnectorRuntimeConfig, MapConnector, TravelEstimate } from "./types";

interface CacheEntry<T> {
  value: T;
  expiresAt: number;
}

interface AmapGeoResult {
  location: string; // "lng,lat"
  formattedAddress: string;
  city: string;
  citycode: string;
}

const geocodeCache = new Map<string, CacheEntry<AmapGeoResult>>();
const routeCache = new Map<string, CacheEntry<TravelEstimate>>();

export interface ResolvedAmapConfig {
  configured: boolean;
  source: "settings" | "env" | "none";
  apiKey: string;
}

export function resolveAmapConfig(config?: ConnectorRuntimeConfig): ResolvedAmapConfig {
  const settingsKey = (config?.amapApiKey || "").trim();
  const envKey = (process.env.AMAP_WEB_SERVICE_KEY || process.env.AMAP_API_KEY || "").trim();
  const apiKey = settingsKey || envKey;
  return {
    configured: Boolean(apiKey),
    source: settingsKey ? "settings" : envKey ? "env" : "none",
    apiKey,
  };
}

export function isAmapConfigured(config?: ConnectorRuntimeConfig): boolean {
  return resolveAmapConfig(config).configured;
}

async function fetchAmapJson<T>(url: string, timeoutMs = 8000): Promise<T> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    const res = await fetch(url, {
      method: "GET",
      headers: { Accept: "application/json" },
      signal: controller.signal,
      cache: "no-store",
    });
    if (!res.ok) {
      throw new Error(`高德接口 HTTP ${res.status}`);
    }
    return (await res.json()) as T;
  } finally {
    clearTimeout(timer);
  }
}

function buildDrivingSafetyNote(distanceKm: number, durationMinutes: number): string {
  if (distanceKm > 450 || durationMinutes > 300) {
    return `高德实测公路约 ${distanceKm}km（约 ${(durationMinutes / 60).toFixed(1)} 小时），大巴直达超 5 小时，建议改乘高铁往返 + 目的地大巴接驳，严格遵守研学行车安全规范。`;
  }
  if (durationMinutes > 120) {
    return `高德实测车程约 ${(durationMinutes / 60).toFixed(1)} 小时（${distanceKm}km），须按规范每连续行车不超过 2 小时进入高速服务区休整 ≥20 分钟，且严禁 22:00 后行车。`;
  }
  return `高德实测公路约 ${distanceKm}km、耗时约 ${durationMinutes} 分钟，单程在 2 小时安全连续行车红线内。`;
}

/**
 * 真实高德地图 Web 服务连接器（地理编码 + 驾车/公交铁路/步行路径规划，零模拟里程表）
 */
export class AmapConnector implements MapConnector {
  private runtimeConfig?: ConnectorRuntimeConfig;

  constructor(config?: ConnectorRuntimeConfig) {
    this.runtimeConfig = config;
  }

  private getApiKey(): string {
    const cfg = resolveAmapConfig(this.runtimeConfig);
    if (!cfg.configured) {
      throw new Error(
        "未配置高德地图 Web 服务 Key（请在「系统参数设置」填写或配置环境变量 AMAP_WEB_SERVICE_KEY），系统不使用模拟里程估算。"
      );
    }
    return cfg.apiKey;
  }

  private async geocode(address: string, apiKey: string): Promise<AmapGeoResult> {
    const clean = address.trim();
    const cached = geocodeCache.get(clean);
    if (cached && cached.expiresAt > Date.now()) {
      return cached.value;
    }

    const url = `https://restapi.amap.com/v3/geocode/geo?address=${encodeURIComponent(clean)}&key=${encodeURIComponent(apiKey)}`;
    const data = await fetchAmapJson<{
      status?: string;
      info?: string;
      infocode?: string;
      geocodes?: Array<{
        location?: string;
        formatted_address?: string;
        city?: string | string[];
        province?: string;
        citycode?: string;
      }>;
    }>(url);

    if (data.status !== "1" || !data.geocodes?.length || !data.geocodes[0].location) {
      throw new Error(`高德地理编码失败（${data.info || "未找到地点"}，infocode=${data.infocode || "-"}，地址：${clean}）`);
    }

    const first = data.geocodes[0];
    const cityStr =
      typeof first.city === "string" && first.city
        ? first.city
        : first.province || clean;
    const hit: AmapGeoResult = {
      location: first.location!,
      formattedAddress: first.formatted_address || clean,
      city: cityStr,
      citycode: first.citycode || "",
    };
    geocodeCache.set(clean, { value: hit, expiresAt: Date.now() + 24 * 60 * 60 * 1000 });
    return hit;
  }

  async estimateTravelTime(
    from: string,
    to: string,
    mode: "大巴" | "高铁" | "飞机" | "步行" = "大巴"
  ): Promise<TravelEstimate> {
    const apiKey = this.getApiKey();
    const cacheKey = `${from.trim()}::${to.trim()}::${mode}`;
    const cached = routeCache.get(cacheKey);
    if (cached && cached.expiresAt > Date.now()) {
      return cached.value;
    }

    const [originGeo, destGeo] = await Promise.all([
      this.geocode(from, apiKey),
      this.geocode(to, apiKey),
    ]);

    let estimate: TravelEstimate;

    if (mode === "步行") {
      const url = `https://restapi.amap.com/v3/direction/walking?origin=${originGeo.location}&destination=${destGeo.location}&key=${encodeURIComponent(apiKey)}`;
      const data = await fetchAmapJson<{
        status?: string;
        info?: string;
        route?: { paths?: Array<{ distance?: string; duration?: string }> };
      }>(url);
      const path = data.route?.paths?.[0];
      if (data.status !== "1" || !path) {
        throw new Error(`高德步行路径规划失败：${data.info || "无可用步行路线"}`);
      }
      const distanceKm = Math.round((Number(path.distance || 0) / 1000) * 10) / 10;
      const durationMinutes = Math.max(1, Math.round(Number(path.duration || 0) / 60));
      estimate = {
        from,
        to,
        fromFormatted: originGeo.formattedAddress,
        toFormatted: destGeo.formattedAddress,
        mode,
        distanceKm,
        durationMinutes,
        safetyNote: `高德实测步行约 ${distanceKm}km、约 ${durationMinutes} 分钟，请按班排队列靠右步行并配齐前后压队教师。`,
        source: "高德开放平台 AMap Web服务",
      };
    } else if (mode === "高铁") {
      // 优先查高德综合公共交通/铁路方案；若跨城高铁方案未返回，退回实测公路里程并明确注明高铁时刻需查 12306
      const cityParam = encodeURIComponent(originGeo.citycode || originGeo.city);
      const citydParam = encodeURIComponent(destGeo.citycode || destGeo.city);
      const url = `https://restapi.amap.com/v3/direction/transit/integrated?origin=${originGeo.location}&destination=${destGeo.location}&city=${cityParam}&cityd=${citydParam}&strategy=0&key=${encodeURIComponent(apiKey)}`;
      const data = await fetchAmapJson<{
        status?: string;
        info?: string;
        route?: {
          distance?: string;
          transits?: Array<{ duration?: string; distance?: string }>;
        };
      }>(url);

      const bestTransit = data.status === "1" ? data.route?.transits?.[0] : undefined;
      if (bestTransit?.duration) {
        const distanceKm = Math.round((Number(data.route?.distance || bestTransit.distance || 0) / 1000) * 10) / 10;
        const durationMinutes = Math.max(1, Math.round(Number(bestTransit.duration) / 60));
        estimate = {
          from,
          to,
          fromFormatted: originGeo.formattedAddress,
          toFormatted: destGeo.formattedAddress,
          mode,
          distanceKm,
          durationMinutes,
          safetyNote: `高德综合轨道/公交实测约 ${distanceKm}km、全程约 ${durationMinutes} 分钟（含换乘接驳），具体车次与团体票请以 12306 实时时刻为准。`,
          source: "高德开放平台 AMap Web服务",
        };
      } else {
        const driving = await this.fetchDrivingRoute(originGeo, destGeo, from, to, apiKey);
        estimate = {
          ...driving,
          mode: "高铁",
          durationMinutes: null,
          safetyNote: `高德实测两地公路里程约 ${driving.distanceKm}km；当前未返回直达铁路综合方案，高铁车次与耗时请以 12306 实际时刻表为准（不编造估算时长）。`,
        };
      }
    } else if (mode === "飞机") {
      const driving = await this.fetchDrivingRoute(originGeo, destGeo, from, to, apiKey);
      estimate = {
        ...driving,
        mode: "飞机",
        durationMinutes: null,
        safetyNote: `高德实测两地地面参考距离约 ${driving.distanceKm}km；高德地图不提供实时航班时刻，航空飞行及值机安检耗时请以实际航司航班为准。`,
      };
    } else {
      estimate = await this.fetchDrivingRoute(originGeo, destGeo, from, to, apiKey);
    }

    routeCache.set(cacheKey, { value: estimate, expiresAt: Date.now() + 30 * 60 * 1000 });
    return estimate;
  }

  private async fetchDrivingRoute(
    originGeo: AmapGeoResult,
    destGeo: AmapGeoResult,
    from: string,
    to: string,
    apiKey: string
  ): Promise<TravelEstimate> {
    const url = `https://restapi.amap.com/v3/direction/driving?origin=${originGeo.location}&destination=${destGeo.location}&strategy=0&extensions=base&key=${encodeURIComponent(apiKey)}`;
    const data = await fetchAmapJson<{
      status?: string;
      info?: string;
      infocode?: string;
      route?: {
        paths?: Array<{ distance?: string; duration?: string; tolls?: string }>;
      };
    }>(url);

    const path = data.route?.paths?.[0];
    if (data.status !== "1" || !path) {
      throw new Error(`高德驾车路径规划失败（${data.info || "无路线"}，infocode=${data.infocode || "-"}）`);
    }

    const distanceKm = Math.round((Number(path.distance || 0) / 1000) * 10) / 10;
    const durationMinutes = Math.max(1, Math.round(Number(path.duration || 0) / 60));
    const tollsYuan = Number(path.tolls || 0) || undefined;

    return {
      from,
      to,
      fromFormatted: originGeo.formattedAddress,
      toFormatted: destGeo.formattedAddress,
      mode: "大巴",
      distanceKm,
      durationMinutes,
      tollsYuan,
      safetyNote: buildDrivingSafetyNote(distanceKm, durationMinutes),
      source: "高德开放平台 AMap Web服务",
    };
  }

  async testConnection(): Promise<{
    status: "connected" | "unconfigured" | "error";
    latencyMs?: number;
    detail: string;
  }> {
    const cfg = resolveAmapConfig(this.runtimeConfig);
    if (!cfg.configured) {
      return { status: "unconfigured", detail: "未配置 AMAP_WEB_SERVICE_KEY" };
    }
    const start = Date.now();
    try {
      const geo = await this.geocode("北京市人民政府", cfg.apiKey);
      return {
        status: "connected",
        latencyMs: Date.now() - start,
        detail: `已连通高德 Web 服务（测试坐标：${geo.location}）`,
      };
    } catch (err: unknown) {
      return {
        status: "error",
        latencyMs: Date.now() - start,
        detail: err instanceof Error ? err.message : String(err),
      };
    }
  }
}

export function getMapConnector(config?: ConnectorRuntimeConfig): AmapConnector {
  return new AmapConnector(config);
}

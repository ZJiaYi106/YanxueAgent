import {
  ConnectorRuntimeConfig,
  DailyWeatherForecast,
  WeatherConnector,
  WeatherInfo,
} from "./types";

interface CacheEntry<T> {
  value: T;
  expiresAt: number;
}

const geoCache = new Map<string, CacheEntry<{ id: string; name: string; adm1: string }>>();
const weatherCache = new Map<string, CacheEntry<WeatherInfo>>();
const holidayCache = new Map<string, CacheEntry<string>>();

export interface ResolvedQWeatherConfig {
  configured: boolean;
  missingHost?: boolean;
  source: "settings" | "env" | "none";
  apiKey: string;
  weatherHost: string;
  geoHost: string;
  isDedicatedHost: boolean;
}

/**
 * 严格校验和风天气 Host，仅允许官方域名（防止通过设置项发起 SSRF）
 */
function normalizeAndValidateQWeatherHost(rawHost: string): string {
  const trimmed = rawHost.trim().replace(/\/+$/, "");
  if (!trimmed) return "";
  const withProto = /^https?:\/\//i.test(trimmed) ? trimmed : `https://${trimmed}`;
  let parsed: URL;
  try {
    parsed = new URL(withProto);
  } catch {
    throw new Error(`和风天气 API Host 格式不合法：${rawHost}`);
  }
  const host = parsed.hostname.toLowerCase();
  const isOfficial =
    host === "devapi.qweather.com" ||
    host === "api.qweather.com" ||
    host === "geoapi.qweather.com" ||
    host.endsWith(".qweatherapi.com") ||
    host.endsWith(".qweather.com");
  if (!isOfficial) {
    throw new Error(
      `仅允许官方和风天气域名（*.qweatherapi.com / *.qweather.com），当前 Host 已被拒绝：${host}`
    );
  }
  return `https://${parsed.host}`;
}

export function resolveQWeatherConfig(config?: ConnectorRuntimeConfig): ResolvedQWeatherConfig {
  const settingsKey = (config?.qweatherApiKey || "").trim();
  const envKey = (process.env.QWEATHER_API_KEY || "").trim();
  const apiKey = settingsKey || envKey;
  const source: "settings" | "env" | "none" = settingsKey
    ? "settings"
    : envKey
    ? "env"
    : "none";

  const rawHost =
    (config?.qweatherApiHost || "").trim() ||
    (process.env.QWEATHER_API_HOST || "").trim();

  if (!apiKey) {
    return {
      configured: false,
      missingHost: false,
      source: "none",
      apiKey: "",
      weatherHost: "",
      geoHost: "",
      isDedicatedHost: false,
    };
  }

  if (!rawHost) {
    return {
      configured: false,
      missingHost: true,
      source,
      apiKey,
      weatherHost: "",
      geoHost: "",
      isDedicatedHost: false,
    };
  }

  const normalizedHost = normalizeAndValidateQWeatherHost(rawHost);
  const parsed = new URL(normalizedHost);
  const isDedicatedHost = parsed.hostname.endsWith(".qweatherapi.com");
  const geoHost = isDedicatedHost ? normalizedHost : "https://geoapi.qweather.com";

  return {
    configured: true,
    missingHost: false,
    source,
    apiKey,
    weatherHost: normalizedHost,
    geoHost,
    isDedicatedHost,
  };
}

export function isQWeatherConfigured(config?: ConnectorRuntimeConfig): boolean {
  try {
    return resolveQWeatherConfig(config).configured;
  } catch {
    return false;
  }
}

async function fetchJsonWithTimeout<T>(url: string, headers: Record<string, string>, timeoutMs = 8000): Promise<T> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    const res = await fetch(url, {
      method: "GET",
      headers,
      signal: controller.signal,
      cache: "no-store",
    });
    if (!res.ok) {
      const body = await res.text().catch(() => "");
      throw new Error(`HTTP ${res.status}${body ? `: ${body.slice(0, 120)}` : ""}`);
    }
    return (await res.json()) as T;
  } finally {
    clearTimeout(timer);
  }
}

/**
 * 查询中国法定节假日真实公告（基于公开节假日接口，无本地编造规则）
 */
async function fetchOfficialHolidayInfo(dateStr: string): Promise<string> {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(dateStr)) {
    return "未提供标准出行日期（YYYY-MM-DD），跳过节假日核查";
  }
  const cached = holidayCache.get(dateStr);
  if (cached && cached.expiresAt > Date.now()) {
    return cached.value;
  }

  try {
    const data = await fetchJsonWithTimeout<{
      code?: number;
      type?: { type?: number; name?: string; week?: number };
      holiday?: { holiday?: boolean; name?: string; wage?: number } | null;
    }>(`https://timor.tech/api/holiday/info/${encodeURIComponent(dateStr)}`, { Accept: "application/json" }, 4500);

    let result = "暂无该日期官方节假日公告";
    if (data?.code === 0) {
      if (data.holiday?.name) {
        result = data.holiday.holiday
          ? `法定节假日：${data.holiday.name}（客流与预约压力高，务必提前锁票与错峰出行）`
          : `法定节假日调休工作日：${data.holiday.name}`;
      } else if (data.type?.name) {
        const weekTag = data.type.week === 1 ? "（星期一：注意公立博物馆/科技馆例行闭馆）" : "";
        result = `${data.type.name}${weekTag}`;
      }
    }
    holidayCache.set(dateStr, { value: result, expiresAt: Date.now() + 24 * 60 * 60 * 1000 });
    return result;
  } catch {
    return "法定节假日接口暂不可达，请人工核对出行当日是否涉及节假日或周一闭馆";
  }
}

function buildSafetyTipsFromRealForecast(forecasts: DailyWeatherForecast[], warnings: string[]): string[] {
  const tips: string[] = [];
  if (warnings.length > 0) {
    tips.push(`官方气象预警生效中：${warnings.join("；")}，请提前准备室内备用场馆预案`);
  }
  const maxTemp = Math.max(...forecasts.map((d) => Number(d.tempMax)).filter((n) => !Number.isNaN(n)), -99);
  const minTemp = Math.min(...forecasts.map((d) => Number(d.tempMin)).filter((n) => !Number.isNaN(n)), 99);
  const hasRain = forecasts.some((d) => /雨|雪|雷/.test(`${d.textDay}${d.textNight}`) || Number(d.precip) > 0);
  const hasStrongWind = forecasts.some((d) => {
    const m = d.windScaleDay.match(/(\d+)/g);
    return m ? Math.max(...m.map(Number)) >= 6 : false;
  });

  if (maxTemp >= 32) {
    tips.push(`预报最高温达 ${maxTemp}℃，午间高温时段优先安排室内场馆课程并备齐防暑饮水`);
  }
  if (minTemp <= 2 && minTemp > -99) {
    tips.push(`预报最低温降至 ${minTemp}℃，需提醒师生做好防寒保暖与晨午体温监测`);
  }
  if (hasRain) {
    tips.push("预报区间存在降水，建议统一准备便携雨衣（避免景区内使用长柄尖头伞）并预留室内衔接方案");
  }
  if (hasStrongWind) {
    tips.push("预报风力较大（≥6级），户外开阔基地与水上/登高项目需评估安全风控");
  }
  return tips;
}

/**
 * 真实和风天气连接器（QWeather GeoAPI + 7d 预报 + 实时灾害预警，零模拟数据）
 */
export class QWeatherConnector implements WeatherConnector {
  private runtimeConfig?: ConnectorRuntimeConfig;

  constructor(config?: ConnectorRuntimeConfig) {
    this.runtimeConfig = config;
  }

  private getResolved(): ResolvedQWeatherConfig {
    const cfg = resolveQWeatherConfig(this.runtimeConfig);
    if (!cfg.configured) {
      if (cfg.missingHost) {
        throw new Error(
          "已检测到和风天气 API Key，但缺少专属 API Host（和风已停用旧公共域名）。请在和风控制台「设置 → API Host」复制你的专属域名（如 xxx.re.qweatherapi.com）并填入设置页或 .env.local 的 QWEATHER_API_HOST。"
        );
      }
      throw new Error(
        "未配置和风天气 API Key（请在「系统参数设置」填写或配置环境变量 QWEATHER_API_KEY / QWEATHER_API_HOST），系统不生成模拟天气数据。"
      );
    }
    return cfg;
  }

  private async lookupCity(city: string, cfg: ResolvedQWeatherConfig): Promise<{ id: string; name: string; adm1: string }> {
    const cleanCity = city.replace(/营地|研学基地|基地|景区$/g, "").trim() || city.trim();
    const cacheKey = `${cfg.geoHost}::${cleanCity}`;
    const cached = geoCache.get(cacheKey);
    if (cached && cached.expiresAt > Date.now()) {
      return cached.value;
    }

    const geoPath = cfg.isDedicatedHost ? "/geo/v2/city/lookup" : "/v2/city/lookup";
    const url = `${cfg.geoHost}${geoPath}?location=${encodeURIComponent(cleanCity)}&number=3&lang=zh`;
    const data = await fetchJsonWithTimeout<{
      code?: string;
      location?: Array<{ id: string; name: string; adm1: string }>;
    }>(url, { "X-QW-Api-Key": cfg.apiKey, Accept: "application/json" });

    if (data.code !== "200" || !data.location?.length) {
      throw new Error(`和风天气城市检索失败（code=${data.code || "unknown"}，查询词：${cleanCity}）`);
    }

    const hit = {
      id: data.location[0].id,
      name: data.location[0].name,
      adm1: data.location[0].adm1,
    };
    geoCache.set(cacheKey, { value: hit, expiresAt: Date.now() + 24 * 60 * 60 * 1000 });
    return hit;
  }

  async getWeather(city: string, dateFrom: string, dateTo?: string): Promise<WeatherInfo> {
    const cfg = this.getResolved();
    const cacheKey = `${cfg.weatherHost}::${city}::${dateFrom}::${dateTo || ""}`;
    const cached = weatherCache.get(cacheKey);
    if (cached && cached.expiresAt > Date.now()) {
      return cached.value;
    }

    const loc = await this.lookupCity(city, cfg);
    const headers = { "X-QW-Api-Key": cfg.apiKey, Accept: "application/json" };

    const [forecastResp, warningResp, holidayInfo] = await Promise.all([
      fetchJsonWithTimeout<{
        code?: string;
        daily?: Array<{
          fxDate: string;
          textDay: string;
          textNight: string;
          tempMin: string;
          tempMax: string;
          precip: string;
          windScaleDay: string;
        }>;
      }>(`${cfg.weatherHost}/v7/weather/7d?location=${encodeURIComponent(loc.id)}&lang=zh`, headers),
      fetchJsonWithTimeout<{
        code?: string;
        warning?: Array<{ title?: string; typeName?: string; level?: string }>;
      }>(`${cfg.weatherHost}/v7/warning/now?location=${encodeURIComponent(loc.id)}&lang=zh`, headers).catch(
        () => ({ code: "200", warning: [] })
      ),
      fetchOfficialHolidayInfo(dateFrom),
    ]);

    if (forecastResp.code !== "200" || !Array.isArray(forecastResp.daily)) {
      throw new Error(`和风天气 7 日预报接口返回异常（code=${forecastResp.code || "unknown"}）`);
    }

    const allDaily: DailyWeatherForecast[] = forecastResp.daily.map((d) => ({
      date: d.fxDate,
      textDay: d.textDay,
      textNight: d.textNight,
      tempMin: d.tempMin,
      tempMax: d.tempMax,
      precip: d.precip,
      windScaleDay: d.windScaleDay,
    }));

    const endBound = dateTo && dateTo >= dateFrom ? dateTo : dateFrom;
    const matchedDays = allDaily.filter((d) => d.date >= dateFrom && d.date <= endBound);
    const warnings = (warningResp.warning || [])
      .map((w) => w.title || [w.typeName, w.level].filter(Boolean).join(""))
      .filter(Boolean);

    let info: WeatherInfo;
    if (matchedDays.length > 0) {
      const minT = Math.min(...matchedDays.map((d) => Number(d.tempMin)));
      const maxT = Math.max(...matchedDays.map((d) => Number(d.tempMax)));
      const daySummaries = matchedDays
        .map((d) => `${d.date} 白天${d.textDay}/夜间${d.textNight} ${d.tempMin}~${d.tempMax}℃`)
        .join("；");
      info = {
        city: `${loc.adm1 ? `${loc.adm1}·` : ""}${loc.name}`,
        locationId: loc.id,
        dateFrom,
        dateTo,
        forecastAvailable: true,
        weatherSummary: `和风天气实况预报（覆盖 ${matchedDays.length} 天）：${daySummaries}`,
        tempRange: `${minT}℃ ~ ${maxT}℃`,
        dailyForecasts: matchedDays,
        warnings,
        holidayInfo,
        studyTourTips: buildSafetyTipsFromRealForecast(matchedDays, warnings),
        source: `和风天气 QWeather (${new URL(cfg.weatherHost).hostname})`,
      };
    } else {
      const windowStart = allDaily[0]?.date || "";
      const windowEnd = allDaily[allDaily.length - 1]?.date || "";
      info = {
        city: `${loc.adm1 ? `${loc.adm1}·` : ""}${loc.name}`,
        locationId: loc.id,
        dateFrom,
        dateTo,
        forecastAvailable: false,
        weatherSummary: `出行日期（${dateFrom}${dateTo && dateTo !== dateFrom ? ` 至 ${dateTo}` : ""}）超出和风天气当前 7 日逐日预报窗口（${windowStart}~${windowEnd}），暂不编造远期温度，建议出发前 7 天内复检实时预报。`,
        tempRange: "超出7日预报窗口（待临行前复检）",
        dailyForecasts: [],
        warnings,
        holidayInfo,
        studyTourTips:
          warnings.length > 0
            ? [`当前目的地生效气象预警：${warnings.join("；")}`]
            : ["出行前 7 天内可重新执行智能规划或质检以获取逐日实时预报与灾害预警"],
        source: `和风天气 QWeather (${new URL(cfg.weatherHost).hostname})`,
      };
    }

    weatherCache.set(cacheKey, { value: info, expiresAt: Date.now() + 15 * 60 * 1000 });
    return info;
  }

  async testConnection(): Promise<{
    status: "connected" | "unconfigured" | "error";
    latencyMs?: number;
    detail: string;
  }> {
    let cfg: ResolvedQWeatherConfig;
    try {
      cfg = resolveQWeatherConfig(this.runtimeConfig);
    } catch (err: unknown) {
      return {
        status: "error",
        detail: err instanceof Error ? err.message : "和风天气 Host 校验失败",
      };
    }
    if (!cfg.configured) {
      if (cfg.missingHost) {
        return {
          status: "error",
          detail: "已填 API Key，但缺少专属 API Host（请从和风控制台「设置 → API Host」复制 xxx.re.qweatherapi.com 填入）",
        };
      }
      return { status: "unconfigured", detail: "未配置 QWEATHER_API_KEY" };
    }
    const start = Date.now();
    try {
      const loc = await this.lookupCity("北京", cfg);
      return {
        status: "connected",
        latencyMs: Date.now() - start,
        detail: `已连通 ${new URL(cfg.weatherHost).hostname}（测试定位：${loc.name} #${loc.id}）`,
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

export function getWeatherConnector(config?: ConnectorRuntimeConfig): QWeatherConnector {
  return new QWeatherConnector(config);
}

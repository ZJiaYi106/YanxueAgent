import { KnowledgeEntry, Supplier, SupplierCategory } from "@/types/project";

export interface ConnectorRuntimeConfig {
  dataSource?: "live" | "http";
  supplierApiBase?: string;
  kbApiBase?: string;
  apiToken?: string;
  ragBaseUrl?: string;
  ragApiToken?: string;
  qweatherApiHost?: string;
  qweatherApiKey?: string;
  amapApiKey?: string;
  /** 当前请求登录身份（服务端注入，禁止信任客户端传入）：决定供应商库/知识库的数据可见范围 */
  authUser?: { username: string; role: "admin" | "user" };
}

export interface SearchSupplierParams {
  category?: Exclude<SupplierCategory, "其它">;
  city?: string;
  keywords?: string;
  tags?: string[];
  limit?: number;
}

export interface SupplierConnector {
  listAllSuppliers(): Promise<Supplier[]>;
  searchSuppliers(params: SearchSupplierParams): Promise<Supplier[]>;
  getSupplierDetail(supplierId: string): Promise<Supplier | null>;
}

export interface SearchKnowledgeParams {
  query: string;
  type?: "课标" | "课程案例" | "安全规范" | "政策" | "历史方案" | "目的地资料" | "全部";
  grade?: string;
  topK?: number;
}

export interface KnowledgeSearchHit extends KnowledgeEntry {
  score: number;
}

export interface KnowledgeConnector {
  search(params: SearchKnowledgeParams): Promise<KnowledgeSearchHit[]>;
}

export interface DailyWeatherForecast {
  date: string;
  textDay: string;
  textNight: string;
  tempMin: string;
  tempMax: string;
  precip: string;
  windScaleDay: string;
}

export interface WeatherInfo {
  city: string;
  locationId: string;
  dateFrom: string;
  dateTo?: string;
  forecastAvailable: boolean;
  weatherSummary: string;
  tempRange: string;
  dailyForecasts: DailyWeatherForecast[];
  warnings: string[];
  holidayInfo: string;
  studyTourTips: string[];
  source: string;
}

export interface WeatherConnector {
  getWeather(city: string, dateFrom: string, dateTo?: string, regionHint?: string): Promise<WeatherInfo>;
}

export interface TravelEstimate {
  from: string;
  to: string;
  fromFormatted: string;
  toFormatted: string;
  mode: "大巴" | "高铁" | "飞机" | "步行";
  distanceKm: number;
  durationMinutes: number | null;
  tollsYuan?: number;
  safetyNote: string;
  source: string;
}

export interface MapConnector {
  estimateTravelTime(
    from: string,
    to: string,
    mode?: "大巴" | "高铁" | "飞机" | "步行"
  ): Promise<TravelEstimate>;
}

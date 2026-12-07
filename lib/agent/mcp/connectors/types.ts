import { KnowledgeEntry, Supplier, SupplierCategory } from "@/types/project";

export interface ConnectorRuntimeConfig {
  dataSource?: "mock" | "http";
  supplierApiBase?: string;
  kbApiBase?: string;
  apiToken?: string;
  ragBaseUrl?: string;
  ragApiToken?: string;
  weatherApiBase?: string;
  mapApiBase?: string;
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

export interface WeatherInfo {
  city: string;
  dateFrom: string;
  dateTo?: string;
  weatherSummary: string;
  tempRange: string;
  holidayInfo: string;
  studyTourTips: string[];
}

export interface WeatherConnector {
  getWeather(city: string, dateFrom: string, dateTo?: string): Promise<WeatherInfo>;
}

export interface TravelEstimate {
  from: string;
  to: string;
  mode: "大巴" | "高铁" | "飞机" | "步行";
  distanceKm: number;
  durationMinutes: number;
  safetyNote: string;
}

export interface MapConnector {
  estimateTravelTime(from: string, to: string, mode?: "大巴" | "高铁" | "飞机" | "步行"): Promise<TravelEstimate>;
}

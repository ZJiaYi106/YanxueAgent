import { Supplier } from "@/types/project";
import { loadSuppliersForUser } from "@/lib/suppliers/store";
import { ConnectorRuntimeConfig, SearchSupplierParams, SupplierConnector } from "./types";

function normalizeText(str: string): string {
  return str
    .toLowerCase()
    .replace(/市|省|自治区|特别行政区/g, "")
    .trim();
}

/**
 * 真实合作单位与供应商库连接器——按请求用户隔离加载：
 * admin 角色读机构库（data/suppliers.json），注册用户读各自用户库，未识别身份为空库。
 */
export class RealSupplierConnector implements SupplierConnector {
  private authUser?: { username: string; role: "admin" | "user" };

  constructor(authUser?: { username: string; role: "admin" | "user" }) {
    this.authUser = authUser;
  }

  private async pool(): Promise<Supplier[]> {
    return loadSuppliersForUser(this.authUser);
  }

  async listAllSuppliers(): Promise<Supplier[]> {
    return this.pool();
  }

  async searchSuppliers(params: SearchSupplierParams): Promise<Supplier[]> {
    const realSuppliers = await this.pool();
    const cityClean = normalizeText(params.city || "");
    const kw = normalizeText(params.keywords || "");
    const tags = (params.tags || []).map((t) => normalizeText(t)).filter(Boolean);

    // 1. 按分类过滤（若未传 category 则检索全库）
    let pool = params.category
      ? realSuppliers.filter((s) => s.category === params.category)
      : [...realSuppliers];

    if (pool.length === 0) return [];

    // 2. 真实相关性打分（别称/名称精准命中 > 城市匹配 > 主题标签匹配 > 序号顺序）
    const scored = pool.map((s) => {
      const nameL = s.name.toLowerCase();
      const aliasL = (s.alias || "").toLowerCase();
      const rawCatL = (s.rawCategory || "").toLowerCase();
      const cityL = normalizeText(s.city);
      const tagStr = s.tags.map((t) => t.toLowerCase()).join(" ");

      let score = 0;

      // 目的地或关键词直接命中别称 / 单位名称（例如「英雄您好基地」「海博馆」「红楼梦」「北京地接」）
      if (cityClean) {
        if (aliasL && (aliasL.includes(cityClean) || cityClean.includes(aliasL))) score += 12;
        if (nameL.includes(cityClean)) score += 8;
        if (cityL && (cityL === cityClean || cityL.includes(cityClean) || cityClean.includes(cityL))) {
          score += 5;
        } else if (cityL === "全国") {
          score += 3;
        }
        // 兼容「英雄你好营地」vs「英雄您好基地」等近义写法
        const shortDest = cityClean.replace(/基地|营地|景区|博物馆|大学/g, "").trim();
        if (shortDest.length >= 2) {
          if (aliasL.includes(shortDest) || nameL.includes(shortDest) || tagStr.includes(shortDest)) {
            score += 9;
          }
          // 常见同音字「你好/您好」容错
          const altDest = shortDest.replace(/你好/g, "您好").replace(/您好/g, "你好");
          if (altDest !== shortDest && (aliasL.includes(altDest) || nameL.includes(altDest))) {
            score += 10;
          }
        }
      }

      if (kw) {
        if (aliasL.includes(kw) || nameL.includes(kw) || rawCatL.includes(kw)) score += 6;
        if (tagStr.includes(kw)) score += 3;
      }

      for (const t of tags) {
        if (tagStr.includes(t) || nameL.includes(t) || aliasL.includes(t)) {
          score += 3;
        }
      }

      // 优先展示信息更完整的合作单位（有税号/联系人/支行完整）
      if (s.creditCode) score += 0.5;
      if (s.contact.phone) score += 0.5;
      if (!s.remark?.includes("总行层级")) score += 0.3;

      return { supplier: s, score };
    });

    scored.sort((a, b) => {
      if (b.score !== a.score) return b.score - a.score;
      return (a.supplier.serialNo || 999) - (b.supplier.serialNo || 999);
    });

    return scored.slice(0, params.limit || 24).map((x) => x.supplier);
  }

  async getSupplierDetail(supplierId: string): Promise<Supplier | null> {
    const realSuppliers = await this.pool();
    return realSuppliers.find((s) => s.id === supplierId) || null;
  }
}

export function getSupplierConnector(config?: ConnectorRuntimeConfig): SupplierConnector {
  return new RealSupplierConnector(config?.authUser);
}

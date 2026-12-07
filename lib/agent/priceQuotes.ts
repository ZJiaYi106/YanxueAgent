import { BudgetItem } from "@/types/project";

export interface PriceQuote {
  category: string;
  unitPrice: number;
}

/**
 * 费用分项类别归一表：用户口语说法（aliases）→ 预算表类别关键字（itemTokens）。
 * 预算表类别为「门票与基地课程 / 住宿保障 / 交通保障 / 餐饮保障 / 讲师与教官 / 安全保险 / 研学物料」。
 */
const CATEGORY_GROUPS: Array<{ canonical: string; aliases: string[]; itemTokens: string[] }> = [
  {
    canonical: "门票",
    aliases: ["门票", "票务", "入场", "场馆", "景点", "基地", "课程", "门券", "参观券"],
    itemTokens: ["门票", "基地", "课程"],
  },
  {
    canonical: "住宿",
    aliases: ["住宿", "酒店", "房费", "宿费", "营地"],
    itemTokens: ["住宿"],
  },
  {
    canonical: "交通",
    aliases: ["交通", "大巴", "车费", "用车", "高铁", "火车", "机票", "车队", "车票"],
    itemTokens: ["交通"],
  },
  {
    canonical: "餐饮",
    aliases: ["餐饮", "餐费", "伙食", "团餐", "饭"],
    itemTokens: ["餐饮"],
  },
  {
    canonical: "讲师",
    aliases: ["讲师", "教官", "导师", "讲解", "师资", "辅导员", "老师费用"],
    itemTokens: ["讲师", "教官", "导师"],
  },
  {
    canonical: "保险",
    aliases: ["保险", "保费", "意外险", "责任险"],
    itemTokens: ["保险"],
  },
  {
    canonical: "物料",
    aliases: ["物料", "道具", "物资", "材料", "耗材"],
    itemTokens: ["物料"],
  },
];

function normalize(text: string): string {
  return (text || "").toLowerCase().replace(/[\s·・、，,\/（）()]/g, "");
}

/** 归一到类别组短名（门票/住宿/交通/餐饮/讲师/保险/物料），无法归一时返回原文——用于同类别去重合并 */
export function canonicalQuoteCategory(category: string): string {
  const q = normalize(category);
  for (const group of CATEGORY_GROUPS) {
    if (
      group.canonical === category.trim() ||
      group.aliases.some((a) => q.includes(normalize(a)) || normalize(a).includes(q))
    ) {
      return group.canonical;
    }
  }
  return category.trim() || q;
}

/** 判断一条口语化价格指令的类别是否命中某个预算行类别 */
export function quoteMatchesItemCategory(quoteCategory: string, itemCategory: string): boolean {
  const q = normalize(quoteCategory);
  const c = normalize(itemCategory);
  if (!q || !c) return false;

  // 直接包含关系（如「门票」⊂「门票与基地课程」）
  if (c.includes(q) || q.includes(c)) return true;

  // 组别归一匹配：口语别名与预算类别落在同一组
  for (const group of CATEGORY_GROUPS) {
    const quoteInGroup =
      group.canonical === quoteCategory.trim() ||
      group.aliases.some((a) => q.includes(normalize(a)) || normalize(a).includes(q));
    if (!quoteInGroup) continue;
    const itemInGroup = group.itemTokens.some((t) => c.includes(normalize(t)));
    if (itemInGroup) return true;
  }
  return false;
}

export interface PriceQuoteMatch {
  itemId: string;
  itemName: string;
  itemCategory: string;
  unitPrice: number;
  quoteCategory: string;
}

/**
 * 将价格指令匹配到预算行：同一类别下的所有行都应用该单价
 * （如「门票每人135」覆盖门票与基地课程类别各行；具体哪几行被写入会在回复中逐行列出，透明可纠正）。
 */
export function matchPriceQuotesToItems(
  quotes: PriceQuote[],
  items: BudgetItem[]
): { matches: PriceQuoteMatch[]; unmatchedQuotes: PriceQuote[] } {
  const matches: PriceQuoteMatch[] = [];
  const unmatchedQuotes: PriceQuote[] = [];

  for (const quote of quotes) {
    if (!quote || typeof quote.unitPrice !== "number" || !(quote.unitPrice > 0)) continue;
    const hitItems = items.filter((it) => quoteMatchesItemCategory(quote.category, it.category));
    if (hitItems.length === 0) {
      unmatchedQuotes.push(quote);
      continue;
    }
    for (const it of hitItems) {
      matches.push({
        itemId: it.id,
        itemName: it.name,
        itemCategory: it.category,
        unitPrice: quote.unitPrice,
        quoteCategory: quote.category,
      });
    }
  }

  return { matches, unmatchedQuotes };
}

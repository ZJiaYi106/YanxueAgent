import { AgentToolDefinition } from "../mcp/registry";
import { BudgetItem, BudgetSheet } from "@/types/project";
import { generateId } from "@/lib/utils";

export interface CalcBudgetArgs {
  items: Array<{
    category?: string;
    name: string;
    unitPrice: number;
    quantity: number;
    unit?: string;
    priceSource?: "supplier" | "estimate";
    note?: string;
  }>;
  headcount: number;
  billingHeadcount?: number; // 用于折算学生人均收费的分母（默认等于学生人数或总人数）
  userBudget?: number; // 总预算（元）
  managementFeeRate?: number;
  taxRate?: number;
  contingencyRate?: number;
}

export function computeBudgetSheet(args: CalcBudgetArgs): BudgetSheet {
  const headcount = Math.max(1, args.headcount || 1);
  const perPersonDivisor = Math.max(1, args.billingHeadcount || headcount);

  const allItems: BudgetItem[] = args.items.map((it) => {
    const subtotal = Math.round(it.unitPrice * it.quantity);
    return {
      id: generateId("bitem"),
      category: it.category || "直接成本",
      name: it.name,
      unitPrice: it.unitPrice,
      quantity: it.quantity,
      unit: it.unit || "项",
      subtotal,
      priceSource: it.unitPrice > 0 ? "supplier" : it.priceSource || "estimate",
      note: it.note || (it.unitPrice > 0 ? "已填实际单价" : "待填实际单价"),
    };
  });

  const total = allItems.reduce((acc, cur) => acc + cur.subtotal, 0);
  const perPerson = Math.round(total / perPersonDivisor);
  const userBudgetTotal = args.userBudget ?? 0;
  const userBudgetPerPerson = Math.round(userBudgetTotal / perPersonDivisor);
  const diff = total > 0 && userBudgetTotal > 0 ? total - userBudgetTotal : 0;

  return {
    items: allItems,
    total,
    perPerson,
    userBudgetTotal,
    userBudgetPerPerson,
    diff,
    suggestions: [],
  };
}

export const calcBudgetTool: AgentToolDefinition<CalcBudgetArgs, BudgetSheet> = {
  name: "calc_budget",
  description: "根据分项单价与数量计算预算合计、人均与差额",
  parameters: {
    type: "object",
    properties: {
      items: {
        type: "array",
        items: {
          type: "object",
          properties: {
            name: { type: "string" },
            unitPrice: { type: "number" },
            quantity: { type: "number" },
            unit: { type: "string" },
          },
          required: ["name", "unitPrice", "quantity"],
        },
      },
      headcount: { type: "integer" },
      userBudget: { type: "number" },
      managementFeeRate: { type: "number", default: 0.08 },
      taxRate: { type: "number", default: 0.06 },
      contingencyRate: { type: "number", default: 0.03 },
    },
    required: ["items", "headcount"],
  },
  handler: async (args) => computeBudgetSheet(args),
};

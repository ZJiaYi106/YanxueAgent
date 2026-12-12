import { AgentToolDefinition } from "../mcp/registry";
import { BudgetItem, BudgetSheet, IntakeForm, isTeacherFreeMeal, isTeacherFreeTicket } from "@/types/project";
import { calcDaysBetween, generateId } from "@/lib/utils";

export interface CalcBudgetArgs {
  items: Array<{
    id?: string;
    quantityBasis?: BudgetItem["quantityBasis"];
    multiplier?: number;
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
      id: it.id || generateId("bitem"),
      quantityBasis: it.quantityBasis,
      multiplier: it.multiplier,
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

export function requiresLodging(form: IntakeForm) {
  return tripDays(form) > 1 && !/(不住宿|不安排住宿|不含住宿|未含住宿|当日往返|每日往返|每日返校|走读)/.test(`${form.accommodation || ""} ${form.remarks || ""}`);
}

function tripDays(form: IntakeForm) {
  return Math.max(1, calcDaysBetween(form.startDate, form.endDate) || form.days || 1);
}

function calculateRow(row: BudgetItem, form: IntakeForm): BudgetItem {
  if (row.quantityBasis === "manual") return row;
  const students = Math.max(1, form.studentCount || 1);
  const teachers = Math.max(0, form.teacherCount || 0);
  const free = /门票|基地/.test(row.category) ? isTeacherFreeTicket(form)
    : /餐饮/.test(row.category) ? isTeacherFreeMeal(form) : /交通/.test(row.category) && form.teacherFreeTransport;
  const people = students + (free ? 0 : teachers);
  const days = tripDays(form);
  const multiplier = row.quantityBasis === "nights" ? days - 1 : row.quantityBasis === "meals" ? row.multiplier || 1 : 1;
  const quantity = row.quantityBasis === "days" ? days : people * multiplier;
  const priceNote = row.unitPrice > 0 ? "已填实际单价" : "待填实际单价";
  const note = row.quantityBasis === "nights" ? `按人·晚计（${people} 人 × ${multiplier} 晚），${priceNote}`
    : free ? `已免 ${teachers} 名老师${row.category.slice(0, 2)}，${priceNote}`
    : /^已免/.test(row.note) ? priceNote : row.note;
  const name = row.quantityBasis === "nights" ? row.name.replace(/（\d+晚）/, `（${multiplier}晚）`) : row.name;
  return { ...row, quantity, multiplier, name, note, unit: row.quantityBasis === "nights" ? "人·晚" : row.unit };
}

function migrateRow(row: BudgetItem, previous: IntakeForm): BudgetItem {
  if (row.quantityBasis) return row;
  const meals = row.unit.match(/(\d+)\s*餐/);
  const basis = meals ? "meals" : /住宿/.test(row.category) && /^人([·.]?晚)?$/.test(row.unit) ? "nights"
    : row.unit === "人" ? "people" : row.unit === "天" && /讲师|教官/.test(row.category) ? "days" : "manual";
  const candidate: BudgetItem = { ...row, quantityBasis: basis, multiplier: Number(meals?.[1]) || 1 };
  return calculateRow(candidate, previous).quantity === row.quantity ? candidate : { ...row, quantityBasis: "manual" };
}

/** 新建、表单联动、重匹配与质检修复共用；旧数据仅在原数量吻合时视为自动计量。 */
export function rebuildBudget(form: IntakeForm, budget?: BudgetSheet | null, previous = form): BudgetSheet {
  const students = Math.max(1, form.studentCount || 1);
  const dest = form.destination || "目的地";
  function line(category: string, name: string, unit = "人", quantityBasis: BudgetItem["quantityBasis"] = "people"): BudgetItem {
    return { id: generateId("bitem"), category, name, unit, quantityBasis, quantity: 0, unitPrice: 0,
      subtotal: 0, priceSource: "estimate", note: "待填实际单价" };
  }
  let rows = budget?.items.map(row => migrateRow(row, previous)) ?? [
    line("门票与基地课程", `${dest}研学场馆/基地（待勾选供应商）`),
    line("交通保障", "合作大巴车队（待勾选供应商）"),
    line("餐饮保障", "团队餐饮"),
    line("讲师与教官", "带队教官/讲师（待勾选供应商）", "天", "days"),
    line("安全保险", "研学专项保险"),
    line("研学物料", "研学物料与道具（待勾选供应商）", "套"),
  ];
  if (!requiresLodging(form)) rows = rows.filter(row => !row.category.includes("住宿"));
  else if (!rows.some(row => row.category.includes("住宿"))) {
    rows.splice(1, 0, line("住宿保障", `${dest}住宿（${tripDays(form) - 1}晚）`, "人·晚", "nights"));
  }
  return computeBudgetSheet({
    items: rows.map(row => calculateRow(row, form)), headcount: students + (form.teacherCount || 0),
    billingHeadcount: students, userBudget: (form.budgetAmount || 0) * (form.budgetType === "per_person" ? students : 1),
  });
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

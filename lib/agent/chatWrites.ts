import { BudgetItem, ExportPreferences, IntakeForm, Project, ResourceSelection, Supplier } from "@/types/project";
import { canonicalQuoteCategory, matchPriceQuotesToItems, PriceQuote, quoteMatchesItemCategory } from "./priceQuotes";

/**
 * 对话写入统一大脑（前后端同构纯函数）。
 * 架构原则：服务端用它「预演」生成 diff 与诚实回复；客户端用同一份匹配结果真正落库。
 * 回复文案只能来自这里的 diff——架构上杜绝「声称已执行但什么都没发生」。
 */

export interface QuantityAdjustment {
  quantityBasis?: BudgetItem["quantityBasis"];
  multiplier?: number;
  category: string;
  quantity: number;
  unit?: string | null;
}

export interface SupplierDirective {
  category: string;
  supplierName: string;
}

export interface ExportPrefsWrite {
  proposalFormats?: Array<"docx" | "pptx" | "md"> | null;
  handbookFormats?: Array<"docx" | "pptx" | "md"> | null;
  proposalPageLayout?: "landscape" | "portrait" | "a5" | null;
  handbookPageLayout?: "landscape" | "portrait" | "a5" | null;
}

export interface WriteDiff {
  kind: "form" | "price" | "quantity" | "supplier" | "export" | "rag" | "plan";
  /** 人类可读的一句话描述（不带状态前缀） */
  label: string;
  /** applied=立即生效；pending=已记账待条件满足；failed=无法执行 */
  status: "applied" | "pending" | "failed";
  detail?: string;
}

export interface ChatWritePlan {
  diffs: WriteDiff[];
  /** 规范化后的写入载荷——客户端按此执行 */
  formPatch: Partial<IntakeForm>;
  priceQuotes: PriceQuote[];
  quantityAdjustments: QuantityAdjustment[];
  supplierDirectives: SupplierDirective[];
  exportPrefs: ExportPrefsWrite | null;
  ragReferenceNames: string[];
}


const CN_NUM: Record<string, string> = { 一: "1", 二: "2", 两: "2", 三: "3", 四: "4", 五: "5", 六: "6", 七: "7", 八: "8", 九: "9" };

/** 年级口语归一到表单 chips 规范值（小学一年级…小学六年级/初一…/高一…），无法归一的原样保留 */
export function normalizeGradesList(grades: unknown): string[] {
  if (!Array.isArray(grades)) return [];
  const out: string[] = [];
  for (const raw of grades) {
    if (typeof raw !== "string" || !raw.trim()) continue;
    let g = raw.trim().replace(/年级$/, "");
    // 已是规范值
    if (/^(小学[一二三四五六]|初[一二三]|高[一二三])/.test(raw.trim()) && raw.trim().length <= 5) {
      if (!out.includes(raw.trim())) out.push(raw.trim());
      continue;
    }
    g = g.replace(/^[一二三四五六七八九两]$/, (m) => CN_NUM[m] || m);
    const digit = g.match(/(\d)/)?.[1] || CN_NUM[g[0]] || "";
    const n = parseInt(digit, 10);
    let canon = "";
    if (/^高|高中/.test(g)) canon = ["", "高一", "高二", "高三"][n] || "";
    else if (/^初|初中|中学/.test(g)) canon = ["", "初一", "初二", "初三"][n] || "";
    else if (n >= 1 && n <= 6) canon = `小学${"一二三四五六"[n - 1]}年级`;
    else if (n >= 7 && n <= 9) canon = `初${"一二三"[n - 7]}`;
    if (canon && !out.includes(canon)) out.push(canon);
    else if (!canon && !out.includes(raw.trim())) out.push(raw.trim());
  }
  return out;
}

/* ---------------- 表单字段 ---------------- */

const FORM_FIELD_LABELS: Record<string, string> = {
  schoolName: "学校名称",
  grades: "年级",
  studentCount: "学生人数",
  teacherCount: "老师人数",
  departure: "出发地",
  destination: "目的地",
  startDate: "出发日期",
  endDate: "返程日期",
  days: "行程天数",
  courseTheme: "研学主题",
  customTheme: "自定义主题",
  budgetType: "预算方式",
  budgetAmount: "预算金额",
  teacherFreeMeal: "老师餐饮免费",
  teacherFreeTicket: "老师门票免费",
  teacherFreeTransport: "老师交通大巴免费",
  feeNotes: "费用说明",
  accommodation: "住宿偏好",
  transport: "交通偏好",
  dietaryNeeds: "特殊餐饮",
  contactPerson: "联系人",
};

/** 表单写入字段白名单：只有这些键允许从对话落入表单（specialNeeds 已映射为 dietaryNeeds） */
const FORM_WRITABLE_KEYS = Object.keys(FORM_FIELD_LABELS);

function formatFieldValue(key: string, v: unknown): string {
  if (typeof v === "boolean") return v ? "✓" : "✗";
  if (Array.isArray(v)) return v.join("、");
  if (key === "budgetAmount") return `¥${v}`;
  return String(v);
}

function valuesEqual(a: unknown, b: unknown): boolean {
  if (Array.isArray(a) && Array.isArray(b)) return a.join() === b.join();
  if (typeof a === "number" && typeof b === "number") return a === b;
  return String(a ?? "") === String(b ?? "");
}

/* ---------------- 数量指令匹配 ---------------- */

export interface QuantityMatch {
  quantityBasis?: BudgetItem["quantityBasis"];
  multiplier?: number;
  itemId: string;
  itemName: string;
  itemCategory: string;
  quantity: number;
  unit?: string | null;
  quoteCategory: string;
}

export function matchQuantityAdjustmentsToItems(
  adjustments: QuantityAdjustment[],
  items: BudgetItem[]
): { matches: QuantityMatch[]; unmatched: QuantityAdjustment[] } {
  const matches: QuantityMatch[] = [];
  const unmatched: QuantityAdjustment[] = [];
  for (const adj of adjustments) {
    if (!adj || typeof adj.quantity !== "number" || !(adj.quantity > 0)) continue;
    const hitItems = items.filter((it) => quoteMatchesItemCategory(adj.category, it.category));
    if (hitItems.length === 0) {
      unmatched.push(adj);
      continue;
    }
    for (const it of hitItems) {
      matches.push({
        itemId: it.id,
        itemName: it.name,
        itemCategory: it.category,
        quantity: adj.quantity,
        unit: adj.unit,
        quantityBasis: adj.quantityBasis,
        multiplier: adj.multiplier,
        quoteCategory: adj.category,
      });
    }
  }
  return { matches, unmatched };
}

/* ---------------- 供应商指令匹配 ---------------- */

export interface SupplierMatch {
  selectionId: string;
  selectionCategory: string;
  supplier: Supplier;
  currentPrimaryName: string;
  alreadyPrimary: boolean;
}

function normalizeName(s: string): string {
  return (s || "")
    .toLowerCase()
    .replace(/[\s·・、，,（）()「」【】]/g, "")
    .replace(/(有限公司|有限责任公司|股份|集团|公司|旅行社|车队|餐厅|酒店|基地|营地)$/g, "");
}

/** 在资源库中按类别+模糊名称查找可替换的供应商 */
export function matchSupplierDirectives(
  directives: SupplierDirective[],
  resources: ResourceSelection | null
): { matches: SupplierMatch[]; unmatched: SupplierDirective[] } {
  const matches: SupplierMatch[] = [];
  const unmatched: SupplierDirective[] = [];
  if (!resources || !Array.isArray(resources.selections) || resources.selections.length === 0) {
    return { matches, unmatched: directives.filter((d) => d && d.supplierName) };
  }

  for (const d of directives) {
    if (!d || !d.supplierName) continue;
    const hitSels = resources.selections.filter((sel) =>
      quoteMatchesItemCategory(d.category, sel.category) || quoteMatchesItemCategory(d.category, sel.category + "保障")
    );
    const target = normalizeName(d.supplierName);
    let found: SupplierMatch | null = null;

    for (const sel of hitSels) {
      const pool = [sel.primary, ...sel.alternatives];
      const hit = pool.find((s) => {
        const full = normalizeName(`${s.name}${s.alias || ""}`);
        const name = normalizeName(s.name);
        const alias = normalizeName(s.alias || "");
        return (
          full.includes(target) ||
          target.includes(name) ||
          (alias.length >= 2 && (target.includes(alias) || alias.includes(target)))
        );
      });
      if (hit) {
        found = {
          selectionId: sel.id,
          selectionCategory: sel.category,
          supplier: hit,
          currentPrimaryName: sel.primary.name,
          alreadyPrimary: hit.id === sel.primary.id,
        };
        break;
      }
    }

    if (found) matches.push(found);
    else unmatched.push(d);
  }
  return { matches, unmatched };
}

/* ---------------- 导出格式偏好 ---------------- */

const FORMAT_LABELS: Record<string, string> = { docx: "Word", pptx: "PPT", md: "Markdown" };

function formatsEqual(a?: string[], b?: string[]): boolean {
  return [...(a || [])].sort().join() === [...(b || [])].sort().join();
}

export function diffExportPrefs(
  prefs: ExportPrefsWrite,
  current: ExportPreferences | undefined
): { patch: Partial<ExportPreferences>; diffs: WriteDiff[] } {
  const patch: Partial<ExportPreferences> = {};
  const diffs: WriteDiff[] = [];

  const checkFormats = (
    key: "proposalFormats" | "handbookFormats",
    label: string,
    value?: Array<"docx" | "pptx" | "md"> | null
  ) => {
    if (!value || value.length === 0) return;
    if (formatsEqual(value, current?.[key] as string[])) {
      diffs.push({ kind: "export", label: `${label}格式本就是如此`, status: "failed", detail: "无需变更" });
      return;
    }
    (patch as Record<string, unknown>)[key] = value;
    diffs.push({ kind: "export", label: `${label}格式 → ${value.map((f) => FORMAT_LABELS[f] || f).join("+")}`, status: "applied" });
  };

  const checkLayout = (
    key: "proposalPageLayout" | "handbookPageLayout",
    label: string,
    value?: "landscape" | "portrait" | "a5" | null
  ) => {
    if (!value) return;
    // 归一到系统真实排版枚举：横版 landscape_16_9 / 竖版 portrait_a4 / 便携 portrait_a5
    const target = value === "a5" ? "portrait_a5" : value === "portrait" ? "portrait_a4" : "landscape_16_9";
    const targetLabel = value === "a5" ? "竖版 A5" : value === "portrait" ? "竖版 A4" : "横版 16:9";
    const curLayout = (current?.[key] as string | undefined) || (key === "handbookPageLayout" ? "portrait_a4" : "landscape_16_9");
    if (curLayout === target) {
      diffs.push({ kind: "export", label: `${label}排版本就是${targetLabel}`, status: "failed", detail: "无需变更" });
      return;
    }
    (patch as Record<string, unknown>)[key] = target;
    diffs.push({ kind: "export", label: `${label} → ${targetLabel}`, status: "applied" });
  };

  checkFormats("proposalFormats", "方案导出", prefs.proposalFormats);
  checkFormats("handbookFormats", "手册导出", prefs.handbookFormats);
  checkLayout("proposalPageLayout", "方案 PPT", prefs.proposalPageLayout);
  checkLayout("handbookPageLayout", "研学手册", prefs.handbookPageLayout);

  return { patch, diffs };
}

/* ---------------- 汇总：构建写入计划 ---------------- */

export interface ExtractionLike {
  [key: string]: unknown;
  priceQuotes?: Array<{ category: string; unitPrice: number }> | null;
  quantityAdjustments?: Array<{ category: string; quantity: number; unit?: string | null }> | null;
  supplierDirectives?: Array<{ category: string; supplierName: string }> | null;
  exportPrefs?: ExportPrefsWrite | null;
  ragReferenceNames?: string[] | null;
}

/**
 * 由抽取结果构建写入计划：diffs 用于服务端诚实回复，载荷用于客户端真实执行。
 * specialNeeds → dietaryNeeds 的映射在这里统一完成。
 */
export function buildChatWritePlan(project: Project, extracted: ExtractionLike): ChatWritePlan {
  const diffs: WriteDiff[] = [];

  // 旧版「餐饮+门票」合并开关兼容：只翻译成两个独立字段，不再把旧字段写入表单
  const normalizedExtracted: Record<string, unknown> = { ...(extracted as Record<string, unknown>) };
  if (typeof normalizedExtracted.teacherFreeMealTicket === "boolean") {
    if (normalizedExtracted.teacherFreeMeal == null) {
      normalizedExtracted.teacherFreeMeal = normalizedExtracted.teacherFreeMealTicket;
    }
    if (normalizedExtracted.teacherFreeTicket == null) {
      normalizedExtracted.teacherFreeTicket = normalizedExtracted.teacherFreeMealTicket;
    }
  }
  delete normalizedExtracted.teacherFreeMealTicket;

  // 枚举外自由主题自动归一到 courseTheme="其它" + customTheme，避免 Step1 下拉框无匹配选项呈未选中态
  const STANDARD_THEMES = new Set([
    "科技创新",
    "传统文化",
    "红色教育",
    "自然生态",
    "劳动教育",
    "地理地质",
    "职业体验",
    "国防教育",
    "其它",
  ]);
  if (
    typeof normalizedExtracted.courseTheme === "string" &&
    normalizedExtracted.courseTheme.trim() &&
    !STANDARD_THEMES.has(normalizedExtracted.courseTheme.trim())
  ) {
    const rawTheme = normalizedExtracted.courseTheme.trim();
    if (rawTheme === "其他") {
      normalizedExtracted.courseTheme = "其它";
    } else {
      normalizedExtracted.courseTheme = "其它";
      if (!normalizedExtracted.customTheme) {
        normalizedExtracted.customTheme = rawTheme;
      }
    }
  }

  // 1. 表单字段
  const formPatch: Partial<IntakeForm> = {};
  for (const [k, v] of Object.entries(normalizedExtracted)) {
    if (v === null || v === undefined) continue;
    if (["priceQuotes", "quantityAdjustments", "supplierDirectives", "exportPrefs", "ragReferenceNames"].includes(k)) continue;
    let key = k;
    if (k === "specialNeeds") key = "dietaryNeeds";
    if (!FORM_WRITABLE_KEYS.includes(key)) continue;
    if (typeof v === "string" && !v.trim()) continue;
    if (typeof v === "number" && !Number.isFinite(v)) continue;
    const curVal = (project.form as unknown as Record<string, unknown>)[key];
    if (valuesEqual(curVal, v)) continue; // 值未变化不产生噪音 diff
    (formPatch as Record<string, unknown>)[key] = v;
    const label = FORM_FIELD_LABELS[key] || key;
    diffs.push({
      kind: "form",
      label: `${label}：${formatFieldValue(key, v)}`,
      status: "applied",
    });
  }

  // 清空语义：clearFields 中的字段写入对应类型的空值——清空优先级高于同字段的正向抽取
  const FIELD_EMPTY_VALUES: Record<string, unknown> = {
    schoolName: "",
    grades: [],
    studentCount: 0,
    teacherCount: 0,
    departure: "",
    destination: "",
    startDate: "",
    endDate: "",
    days: 1,
    courseTheme: "",
    customTheme: "",
    budgetType: "per_person",
    budgetAmount: 0,
    teacherFreeMeal: false,
    teacherFreeTicket: false,
    teacherFreeTransport: false,
    feeNotes: "",
    accommodation: "",
    transport: "",
    dietaryNeeds: "",
    specialStudents: "",
    contactPerson: "",
    remarks: "",
  };
  const rawClear = (extracted as Record<string, unknown>).clearFields;
  if (Array.isArray(rawClear)) {
    const cleared: string[] = [];
    for (const key of rawClear) {
      if (typeof key !== "string") continue;
      // 旧版合并键的清空语义等价于同时清空两个独立开关
      const keysToClear = key === "teacherFreeMealTicket" ? ["teacherFreeMeal", "teacherFreeTicket"] : [key];
      for (const clearKey of keysToClear) {
        if (!(clearKey in FIELD_EMPTY_VALUES)) continue;
        // 正向抽取同字段时清空获胜（用户刚说完要清，不会同句又赋值；若真有歧义以清空为准更安全）
        delete (formPatch as Record<string, unknown>)[clearKey];
        const emptyVal = FIELD_EMPTY_VALUES[clearKey];
        const curVal = (project.form as unknown as Record<string, unknown>)[clearKey];
        if (valuesEqual(curVal, emptyVal)) continue; // 本来就是空的，无噪音
        (formPatch as Record<string, unknown>)[clearKey] = emptyVal;
        cleared.push(FORM_FIELD_LABELS[clearKey] || clearKey);
      }
    }
    if (cleared.length > 0) {
      diffs.push({ kind: "form", label: `清空：${cleared.join("、")}`, status: "applied" });
    }
  }

  // 天数反推：用户说「只要一天/改成X天」时，若未显式给出返程日期，按出发日期+天数-1 自动推导，
  // 让日期区间与天数保持一致（updateForm 会以日期为准重算 days，进而触发预算结构级联）
  const extractedDays = typeof extracted.days === "number" && extracted.days > 0 ? Math.round(extracted.days) : null;
  if (extractedDays && !formPatch.endDate) {
    const baseStart = (formPatch.startDate as string) || project.form.startDate;
    if (baseStart && /^\d{4}-\d{2}-\d{2}$/.test(baseStart)) {
      const d = new Date(`${baseStart}T00:00:00Z`);
      d.setUTCDate(d.getUTCDate() + extractedDays - 1);
      const derived = d.toISOString().slice(0, 10);
      if (derived !== project.form.endDate) {
        formPatch.endDate = derived;
        diffs.push({ kind: "form", label: `行程天数：${extractedDays}天（返程 ${derived}）`, status: "applied" });
        // 移除单独的天数 diff 噪音（已合并表达）
        const dupIdx = diffs.findIndex((x) => x.kind === "form" && x.label.startsWith("行程天数") && x !== diffs[diffs.length - 1]);
        if (dupIdx > -1 && dupIdx < diffs.length - 1) diffs.splice(dupIdx, 1);
      }
    } else {
      // 无出发日期时天数直接落入表单
      formPatch.days = extractedDays;
    }
  }

  // 2. 价格指令
  const priceQuotes: PriceQuote[] = [];
  const seenPriceCats = new Set<string>();
  for (const q of extracted.priceQuotes || []) {
    if (!q || typeof q.unitPrice !== "number" || !(q.unitPrice > 0)) continue;
    const canon = canonicalQuoteCategory(q.category);
    if (seenPriceCats.has(canon)) continue;
    seenPriceCats.add(canon);
    priceQuotes.push({ category: canon, unitPrice: q.unitPrice });
  }
  if (priceQuotes.length > 0) {
    if (project.budget && project.budget.items.length > 0) {
      const { matches, unmatchedQuotes } = matchPriceQuotesToItems(priceQuotes, project.budget.items);
      const byCat = new Map<string, { price: number; rows: string[] }>();
      for (const m of matches) {
        const canon = canonicalQuoteCategory(m.quoteCategory);
        const entry = byCat.get(canon) || { price: m.unitPrice, rows: [] };
        if (!entry.rows.includes(m.itemCategory)) entry.rows.push(m.itemCategory);
        byCat.set(canon, entry);
      }
      byCat.forEach((info, cat) => {
        diffs.push({ kind: "price", label: `${cat}单价 ¥${info.price}`, status: "applied", detail: `写入报价表「${info.rows.join("、")}」` });
      });
      for (const uq of unmatchedQuotes) {
        diffs.push({ kind: "price", label: `${canonicalQuoteCategory(uq.category)}单价 ¥${uq.unitPrice}`, status: "pending", detail: "报价表暂无对应行，已记账，行程结构变化后出现对应行时自动写入" });
      }
    } else {
      for (const q of priceQuotes) {
        diffs.push({ kind: "price", label: `${q.category}单价 ¥${q.unitPrice}`, status: "pending", detail: "报价表未生成，已记账，生成报价表时自动填入" });
      }
    }
  }

  // 3. 数量指令
  const quantityAdjustments: QuantityAdjustment[] = [];
  const seenQtyCats = new Set<string>();
  for (const adj of extracted.quantityAdjustments || []) {
    if (!adj || typeof adj.quantity !== "number" || !(adj.quantity > 0)) continue;
    const canon = canonicalQuoteCategory(adj.category);
    const dedupKey = `${canon}|${adj.unit || ""}`;
    if (seenQtyCats.has(dedupKey)) continue;
    seenQtyCats.add(dedupKey);
    quantityAdjustments.push({ category: canon, quantity: adj.quantity, unit: adj.unit });
  }
  if (quantityAdjustments.length > 0) {
    if (project.budget && project.budget.items.length > 0) {
      const { matches, unmatched } = matchQuantityAdjustmentsToItems(quantityAdjustments, project.budget.items);
      const byCat = new Map<string, { qty: number; unit?: string | null; rows: string[] }>();
      for (const m of matches) {
        const canon = canonicalQuoteCategory(m.quoteCategory);
        const entry = byCat.get(canon) || { qty: m.quantity, unit: m.unit, rows: [] };
        if (!entry.rows.includes(m.itemCategory)) entry.rows.push(m.itemCategory);
        byCat.set(canon, entry);
      }
      byCat.forEach((info, cat) => {
        diffs.push({ kind: "quantity", label: `${cat}数量 ${info.qty}${info.unit || ""}`, status: "applied", detail: `写入报价表「${info.rows.join("、")}」` });
      });
      for (const ua of unmatched) {
        diffs.push({ kind: "quantity", label: `${canonicalQuoteCategory(ua.category)}数量 ${ua.quantity}${ua.unit || ""}`, status: "pending", detail: "报价表暂无对应行，已记账待写入" });
      }
    } else {
      for (const adj of quantityAdjustments) {
        diffs.push({ kind: "quantity", label: `${adj.category}数量 ${adj.quantity}${adj.unit || ""}`, status: "pending", detail: "报价表未生成，已记账，生成报价表时自动填入" });
      }
    }
  }

  // 4. 供应商指令
  const supplierDirectives: SupplierDirective[] = (extracted.supplierDirectives || []).filter(
    (d): d is SupplierDirective => Boolean(d && d.category && d.supplierName)
  );
  if (supplierDirectives.length > 0) {
    const { matches, unmatched } = matchSupplierDirectives(supplierDirectives, project.resources);
    for (const m of matches) {
      if (m.alreadyPrimary) {
        diffs.push({ kind: "supplier", label: `${m.selectionCategory}本就用「${m.supplier.name}」`, status: "failed", detail: "无需变更" });
      } else {
        diffs.push({ kind: "supplier", label: `${m.selectionCategory}供应商 → 「${m.supplier.name}」`, status: "applied", detail: `替换原「${m.currentPrimaryName}」` });
      }
    }
    for (const ud of unmatched) {
      if (!project.resources || project.resources.selections.length === 0) {
        diffs.push({ kind: "supplier", label: `${ud.category}用「${ud.supplierName}」`, status: "pending", detail: "供应商库未生成，已记账，完成资源匹配后若在候选库中自动选用" });
      } else {
        diffs.push({ kind: "supplier", label: `${ud.category}用「${ud.supplierName}」`, status: "failed", detail: "候选供应商库中未找到该名称，请在 Step3 手动添加或更换关键词" });
      }
    }
  }

  // 5. 导出格式偏好
  let exportPrefs: ExportPrefsWrite | null = null;
  if (extracted.exportPrefs && typeof extracted.exportPrefs === "object") {
    exportPrefs = extracted.exportPrefs;
    const { diffs: exportDiffs } = diffExportPrefs(exportPrefs, project.exportPreferences);
    diffs.push(...exportDiffs);
  }

  // 6. RAG 参考样板（名称匹配在服务端完成，这里只记录意图）
  const ragReferenceNames = (extracted.ragReferenceNames || []).filter((n): n is string => Boolean(n && n.trim()));

  return {
    diffs,
    formPatch,
    priceQuotes,
    quantityAdjustments,
    supplierDirectives,
    exportPrefs,
    ragReferenceNames,
  };
}

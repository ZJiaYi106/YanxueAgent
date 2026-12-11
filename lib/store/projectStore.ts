"use client";

import { create } from "zustand";
import { createJSONStorage, persist, StateStorage } from "zustand/middleware";
import {
  AppSettings,
  BudgetSheet,
  ChatMessage,
  DocumentSection,
  ExportPreferences,
  IntakeForm,
  MemoryItem,
  PlanChecklist,
  Project,
  ReasoningTrace,
  ReflectionLog,
  ResourceSelection,
  ReviewReport,
  StepId,
  StepStatus,
  StudyDocument,
  Supplier,
  ToolCallLog,
  isTeacherFreeMeal,
  isTeacherFreeTicket,
  normalizeTeacherFreePolicy,
} from "@/types/project";
import { calcDaysBetween, generateId } from "@/lib/utils";
import { computeMissingRequiredFields } from "@/lib/agent/intake";
import { computeBudgetSheet } from "@/lib/agent/tools/calcBudget";
import {
  canonicalQuoteCategory,
  matchPriceQuotesToItems,
  PriceQuote,
  PriceQuoteMatch,
} from "@/lib/agent/priceQuotes";
import {
  normalizeGradesList,
  matchQuantityAdjustmentsToItems,
  matchSupplierDirectives,
  QuantityAdjustment,
  QuantityMatch,
  SupplierDirective,
  SupplierMatch,
} from "@/lib/agent/chatWrites";
import { extractPreferencesFromArchivedProject } from "@/lib/agent/memory";
import { combineSectionsMarkdown } from "@/lib/agent/generator";

// 节流 + 空闲帧（requestIdleCallback）持久化：
// 绝不在打字或 120Hz 滚动帧期间同步执行 JSON.stringify + localStorage.setItem 阻塞主线程
const pendingStorageWrites = new Map<string, string>();
let storageFlushTimer: ReturnType<typeof setTimeout> | null = null;
let storageIdleId: number | null = null;
let storageFlushHookBound = false;

function flushPendingStorageWrites() {
  if (storageFlushTimer) {
    clearTimeout(storageFlushTimer);
    storageFlushTimer = null;
  }
  if (
    storageIdleId !== null &&
    typeof window !== "undefined" &&
    typeof (window as Window & { cancelIdleCallback?: (id: number) => void }).cancelIdleCallback === "function"
  ) {
    (window as Window & { cancelIdleCallback: (id: number) => void }).cancelIdleCallback(storageIdleId);
    storageIdleId = null;
  }
  if (typeof window === "undefined" || typeof window.localStorage?.setItem !== "function") {
    pendingStorageWrites.clear();
    return;
  }
  pendingStorageWrites.forEach((val, key) => {
    try {
      window.localStorage.setItem(key, val);
    } catch {
      // ignore quota error
    }
  });
  pendingStorageWrites.clear();
}

function scheduleIdleStorageFlush() {
  if (storageFlushTimer) clearTimeout(storageFlushTimer);
  storageFlushTimer = setTimeout(() => {
    storageFlushTimer = null;
    const win = window as Window & {
      requestIdleCallback?: (cb: () => void, opts?: { timeout: number }) => number;
    };
    if (typeof win.requestIdleCallback === "function") {
      storageIdleId = win.requestIdleCallback(
        () => {
          storageIdleId = null;
          flushPendingStorageWrites();
        },
        { timeout: 1800 }
      );
    } else {
      flushPendingStorageWrites();
    }
  }, 850);
}

function bindStorageFlushHooks() {
  if (storageFlushHookBound || typeof window === "undefined") return;
  storageFlushHookBound = true;
  window.addEventListener("pagehide", flushPendingStorageWrites);
  window.addEventListener("beforeunload", flushPendingStorageWrites);
  document.addEventListener("visibilitychange", () => {
    if (document.visibilityState === "hidden") {
      flushPendingStorageWrites();
    }
  });
}

const safeLocalStorage: StateStorage = {
  getItem: (name: string): string | null => {
    if (pendingStorageWrites.has(name)) {
      return pendingStorageWrites.get(name) ?? null;
    }
    if (typeof window === "undefined" || typeof window.localStorage?.getItem !== "function") {
      return null;
    }
    try {
      return window.localStorage.getItem(name);
    } catch {
      return null;
    }
  },
  setItem: (name: string, value: string): void => {
    if (typeof window === "undefined" || typeof window.localStorage?.setItem !== "function") {
      return;
    }
    bindStorageFlushHooks();
    pendingStorageWrites.set(name, value);
    scheduleIdleStorageFlush();
  },
  removeItem: (name: string): void => {
    pendingStorageWrites.delete(name);
    if (typeof window === "undefined" || typeof window.localStorage?.removeItem !== "function") {
      return;
    }
    try {
      window.localStorage.removeItem(name);
    } catch {
      // ignore
    }
  },
};

export const DEFAULT_SETTINGS: AppSettings = {
  baseUrl: "https://zerocode.kaynlab.com/v1",
  apiKey: "",
  model: "deepseek-v4.1-flash",
  fallbackBaseUrl: "",
  fallbackApiKey: "",
  fallbackModel: "",
  orgName: "",
  orgLogo: "",
  orgQualification: "",
  orgStyle: "严谨规范、课标闭环、安全兜底、面向校方与家委会汇报",
  contactPhone: "",
  dataSource: "live",
  supplierApiBase: "",
  kbApiBase: "",
  apiToken: "",
  primaryRatio: 15,
  middleRatio: 20,
  maxDailyHoursPrimary: 6,
  maxDailyHoursMiddle: 7,
  ragBaseUrl: "https://rag.dntai.online",
  ragApiToken: "",
  qweatherApiHost: "",
  qweatherApiKey: "",
  amapApiKey: "",
  imageGenEnabled: true,
  imageGenBaseUrl: "https://sapi.nyro.lol",
  imageGenApiKey: "",
  imageGenModel: "gpt-image-2.6",
  workBuddyDispatchMode: "cli",
  wmaBaseUrl: "",
  wmaEnterpriseId: "",
  wmaAgentId: "",
  wmaVersionId: "",
  wmaApiKey: "",
  wmaChatProtocol: "auto",
  wmaChatPath: "",
  workBuddyWebhookUrl: "",
  workBuddyWebhookToken: "",
  workBuddyCliCommand: "codebuddy",
  workBuddyCliArgsTemplate: "-p {{prompt}} -y",
  workBuddyCliModel: "default-model",
};

export function createEmptyForm(): IntakeForm {
  const start = new Date();
  start.setDate(start.getDate() + 14);
  const end = new Date(start);
  end.setDate(end.getDate() + 2);
  const startStr = start.toISOString().slice(0, 10);
  const endStr = end.toISOString().slice(0, 10);

  return {
    schoolName: "",
    grades: [],
    studentCount: 0,
    teacherCount: 0,
    departure: "",
    destination: "",
    startDate: startStr,
    endDate: endStr,
    days: 3,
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
}

export function createInitialProject(name?: string, partialForm?: Partial<IntakeForm>): Project {
  const now = new Date().toISOString();
  const baseForm = normalizeTeacherFreePolicy({ ...createEmptyForm(), ...(partialForm || {}) });
  baseForm.days = Math.max(1, calcDaysBetween(baseForm.startDate, baseForm.endDate) || 3);
  const missing = computeMissingRequiredFields(baseForm);

  return {
    id: generateId("proj"),
    name: name || "未命名研学项目",
    status: "in_progress",
    currentStep: 1,
    stepStatuses: {
      1: "doing",
      2: "todo",
      3: "todo",
      4: "todo",
      5: "todo",
      6: "todo",
    },
    form: baseForm,
    missingFields: missing,
    plan: null,
    resources: null,
    budget: null,
    proposal: null,
    handbooks: {},
    exportPreferences: {
      proposalFormats: ["docx", "pptx"],
      handbookFormats: ["docx", "pptx"],
      proposalPageLayout: "landscape_16_9",
      handbookPageLayout: "portrait_a4",
    },
    userDirectives: [],
    review: null,
    messages: [
      {
        id: generateId("msg"),
        role: "assistant",
        content:
          "您好！我是您的「研学Agent」项目总策划。您可以直接在对话框告诉我真实项目需求（包含学校全称、学段年级、师生人数、出发地与目的地、出行天数及预算标准），我会自动抽取写入右侧表单，并协助您完成从**智能规划 → 真实供应商匹配与预算 → 研学方案 → 研学手册 → 质检交付**的全流程。",
        createdAt: now,
        step: 1,
      },
    ],
    reasoningTraces: [],
    toolLogs: [],
    reflectionLogs: [],
    createdAt: now,
    updatedAt: now,
  };
}

export type InspectorTab = "planner" | "reasoning" | "tools" | "memory" | "reflection";

interface ProjectStoreState {
  projects: Project[];
  currentProjectId: string;
  settings: AppSettings;
  longTermMemories: MemoryItem[];
  inspectorOpen: boolean;
  activeInspectorTab: InspectorTab;

  getCurrentProject: () => Project;
  createNewProject: (name?: string, partialForm?: Partial<IntakeForm>) => Project;
  switchProject: (id: string) => void;
  duplicateProject: (id: string) => Project | null;
  deleteProject: (id: string) => void;
  archiveCurrentProject: () => void;

  setCurrentStep: (step: StepId) => void;
  updateStepStatus: (step: StepId, status: StepStatus) => void;
  updateForm: (patch: Partial<IntakeForm>, opts?: { silentDownstream?: boolean }) => void;
  setPlan: (plan: PlanChecklist) => void;
  updatePlan: (plan: PlanChecklist, markDownstream?: boolean) => void;
  setResourcesAndBudget: (resources: ResourceSelection, budget: BudgetSheet) => void;
  ensureStep3BudgetReady: () => void;
  toggleSupplierSelection: (supplier: Supplier) => void;
  clearSelectedSuppliers: () => void;
  replaceSelectedSupplier: (selectionId: string, newSupplier: Supplier) => void;
  assignRealSupplier: (newSupplier: Supplier, pool?: Supplier[]) => void;
  updateBudgetItem: (itemId: string, patch: { unitPrice?: number; quantity?: number }) => void;
  /**
   * 对话价格指令统一入口：命中既有预算行立即写入并重算；
   * 预算表未生成或类别未命中时存入 pendingPriceQuotes，待预算表生成后自动应用。
   */
  applyPriceQuotes: (quotes: PriceQuote[]) => { applied: PriceQuoteMatch[]; pending: PriceQuote[] };
  /**
   * 对话数量指令统一入口：命中既有预算行立即写入并重算；
   * 预算表未生成或类别未命中时存入 pendingQuantityAdjustments，待预算表生成后自动应用。
   */
  applyQuantityAdjustments: (adjustments: QuantityAdjustment[]) => { applied: QuantityMatch[]; pending: QuantityAdjustment[] };
  /**
   * 对话供应商指令统一入口：在资源库中按类别+模糊名称查找并替换主选供应商；
   * 资源库未生成时存入 pendingSupplierDirectives，完成资源匹配后自动应用。
   */
  applySupplierDirectives: (directives: SupplierDirective[]) => { applied: SupplierMatch[]; pending: SupplierDirective[]; notFound: SupplierDirective[] };

  setProposal: (proposal: StudyDocument) => void;
  updateProposalSection: (
    sectionKey: string,
    content: string,
    status?: DocumentSection["status"],
    errorMessage?: string
  ) => void;
  setHandbook: (
    version: "student" | "teacher",
    doc: StudyDocument,
    mode?: "student" | "teacher" | "both" | "none"
  ) => void;
  updateExportPreferences: (patch: Partial<ExportPreferences>) => void;
  appendUserDirective: (directive: string) => void;
  setReview: (review: ReviewReport) => void;
  replaceCurrentProject: (updated: Project) => void;

  appendMessage: (msg: ChatMessage) => void;
  updateMessage: (msgId: string, patch: Partial<ChatMessage>) => void;
  appendReasoningTrace: (trace: ReasoningTrace) => void;
  appendToolLogs: (logs: ToolCallLog[]) => void;
  appendReflectionLog: (log: ReflectionLog) => void;

  updateSettings: (patch: Partial<AppSettings>) => void;
  setLongTermMemories: (memories: MemoryItem[]) => void;
  removeLongTermMemory: (idOrKey: string) => void;
  setInspectorOpen: (open: boolean) => void;
  setActiveInspectorTab: (tab: InspectorTab) => void;
}

/** 价格指令写入预算行后的状态备注：去掉「待填实际单价」标记，保留老师减免说明 */
function noteAfterPriceFilled(note: string | undefined): string {
  const n = (note || "").replace(/，?待填实际单价/g, "").trim();
  return n || "已填实际单价";
}

/** 合并待应用价格队列：同类别以最新指令为准 */
function mergePendingQuotes(
  existing: Array<{ category: string; unitPrice: number }> | undefined,
  incoming: PriceQuote[]
): Array<{ category: string; unitPrice: number }> {
  const map = new Map<string, { category: string; unitPrice: number }>();
  for (const q of existing || []) {
    map.set(canonicalQuoteCategory(q.category), q);
  }
  for (const q of incoming) {
    map.set(canonicalQuoteCategory(q.category), { category: q.category, unitPrice: q.unitPrice });
  }
  return Array.from(map.values());
}

/**
 * 把价格指令写入预算表匹配行并重算合计/人均/差额（纯函数，store 内部复用）。
 * 返回应用后的预算表、命中行与未命中指令。
 */
export function patchBudgetWithQuotes(
  budget: BudgetSheet,
  quotes: PriceQuote[],
  stuCount: number
): { budget: BudgetSheet; matches: PriceQuoteMatch[]; unmatched: PriceQuote[] } {
  const { matches, unmatchedQuotes } = matchPriceQuotesToItems(quotes, budget.items);
  if (matches.length === 0) {
    return { budget, matches, unmatched: unmatchedQuotes };
  }

  const priceByItemId = new Map<string, number>();
  matches.forEach((m) => priceByItemId.set(m.itemId, m.unitPrice));

  const items = budget.items.map((it) => {
    const price = priceByItemId.get(it.id);
    if (price === undefined) return it;
    return {
      ...it,
      unitPrice: price,
      subtotal: Math.round(price * it.quantity),
      priceSource: "supplier" as const,
      note: noteAfterPriceFilled(it.note),
    };
  });

  const total = items.reduce((s, i) => s + i.subtotal, 0);
  const headcount = Math.max(1, stuCount || 1);
  const perPerson = Math.round(total / headcount);
  const diff = total > 0 && budget.userBudgetTotal > 0 ? total - budget.userBudgetTotal : 0;

  return {
    budget: { ...budget, items, total, perPerson, diff, suggestions: [] },
    matches,
    unmatched: unmatchedQuotes,
  };
}

function mergePendingQuantities(
  existing: Array<{ category: string; quantity: number; unit?: string | null }> | undefined,
  incoming: QuantityAdjustment[]
): Array<{ category: string; quantity: number; unit?: string | null }> {
  const map = new Map<string, { category: string; quantity: number; unit?: string | null }>();
  for (const q of existing || []) {
    map.set(canonicalQuoteCategory(q.category), q);
  }
  for (const q of incoming) {
    map.set(canonicalQuoteCategory(q.category), { category: q.category, quantity: q.quantity, unit: q.unit });
  }
  return Array.from(map.values());
}

function mergePendingSuppliers(
  existing: Array<{ category: string; supplierName: string }> | undefined,
  incoming: SupplierDirective[]
): Array<{ category: string; supplierName: string }> {
  const map = new Map<string, { category: string; supplierName: string }>();
  for (const d of existing || []) {
    map.set(`${canonicalQuoteCategory(d.category)}|${d.supplierName}`, d);
  }
  for (const d of incoming) {
    map.set(`${canonicalQuoteCategory(d.category)}|${d.supplierName}`, d);
  }
  return Array.from(map.values());
}

/**
 * 把数量指令写入预算表匹配行并重算（与价格写入同构）。
 */
export function patchBudgetWithQuantities(
  budget: BudgetSheet,
  adjustments: QuantityAdjustment[],
  stuCount: number
): { budget: BudgetSheet; matches: QuantityMatch[]; unmatched: QuantityAdjustment[] } {
  const { matches, unmatched } = matchQuantityAdjustmentsToItems(adjustments, budget.items);
  if (matches.length === 0) {
    return { budget, matches, unmatched };
  }

  const qtyByItemId = new Map<string, { quantity: number; unit?: string | null }>();
  matches.forEach((m) => qtyByItemId.set(m.itemId, { quantity: m.quantity, unit: m.unit }));

  const items = budget.items.map((it) => {
    const q = qtyByItemId.get(it.id);
    if (!q) return it;
    return {
      ...it,
      quantity: q.quantity,
      unit: q.unit?.trim() || it.unit,
      subtotal: Math.round(it.unitPrice * q.quantity),
    };
  });

  const total = items.reduce((s, i) => s + i.subtotal, 0);
  const headcount = Math.max(1, stuCount || 1);
  const perPerson = Math.round(total / headcount);
  const diff = total > 0 && budget.userBudgetTotal > 0 ? total - budget.userBudgetTotal : 0;

  return {
    budget: { ...budget, items, total, perPerson, diff, suggestions: [] },
    matches,
    unmatched,
  };
}

const seedProject = createInitialProject();

export const useProjectStore = create<ProjectStoreState>()(
  persist(
    (set, get) => {
      const mutateCurrent = (updater: (proj: Project) => Project) => {
        set((state) => {
          const idx = state.projects.findIndex((p) => p.id === state.currentProjectId);
          if (idx === -1) return state;
          const updated = updater({ ...state.projects[idx], updatedAt: new Date().toISOString() });
          const nextProjects = [...state.projects];
          nextProjects[idx] = updated;
          return { projects: nextProjects };
        });
      };

      return {
        projects: [seedProject],
        currentProjectId: seedProject.id,
        settings: DEFAULT_SETTINGS,
        longTermMemories: [],
        inspectorOpen: false,
        activeInspectorTab: "planner",

        getCurrentProject: () => {
          const st = get();
          return st.projects.find((p) => p.id === st.currentProjectId) || st.projects[0] || seedProject;
        },

        createNewProject: (name, partialForm) => {
          const newProj = createInitialProject(name, partialForm);
          set((state) => ({
            projects: [newProj, ...state.projects],
            currentProjectId: newProj.id,
          }));
          return newProj;
        },

        switchProject: (id) => {
          set((state) => {
            if (!state.projects.some((p) => p.id === id)) return state;
            return { currentProjectId: id };
          });
        },

        duplicateProject: (id) => {
          const st = get();
          const target = st.projects.find((p) => p.id === id);
          if (!target) return null;
          const now = new Date().toISOString();
          const copy: Project = {
            ...JSON.parse(JSON.stringify(target)),
            id: generateId("proj"),
            name: `${target.name}（副本）`,
            status: "in_progress",
            createdAt: now,
            updatedAt: now,
          };
          set((state) => ({
            projects: [copy, ...state.projects],
            currentProjectId: copy.id,
          }));
          return copy;
        },

        deleteProject: (id) => {
          set((state) => {
            const remaining = state.projects.filter((p) => p.id !== id);
            if (remaining.length === 0) {
              const fresh = createInitialProject();
              return { projects: [fresh], currentProjectId: fresh.id };
            }
            const nextId = state.currentProjectId === id ? remaining[0].id : state.currentProjectId;
            return { projects: remaining, currentProjectId: nextId };
          });
        },

        archiveCurrentProject: () => {
          const cur = get().getCurrentProject();
          const nextLongMemories = extractPreferencesFromArchivedProject(cur, get().longTermMemories);
          mutateCurrent((p) => ({
            ...p,
            status: "archived",
            stepStatuses: { ...p.stepStatuses, 6: "done" },
          }));
          set({ longTermMemories: nextLongMemories });
        },

        setCurrentStep: (step) => {
          mutateCurrent((p) => {
            const nextStatuses = { ...p.stepStatuses };
            if (nextStatuses[step] === "todo") {
              nextStatuses[step] = "doing";
            }
            return {
              ...p,
              currentStep: step,
              stepStatuses: nextStatuses,
            };
          });
        },

        updateStepStatus: (step, status) => {
          mutateCurrent((p) => ({
            ...p,
            stepStatuses: { ...p.stepStatuses, [step]: status },
          }));
        },

        updateForm: (patch, opts) => {
          mutateCurrent((p) => {
            const nextForm: IntakeForm = normalizeTeacherFreePolicy({ ...p.form, ...patch });
            // 年级口语归一到 chips 规范值（如「一年级」→「小学一年级」「七年级」→「初一」），否则选项无法勾选
            if (Array.isArray(nextForm.grades) && nextForm.grades.length > 0) {
              nextForm.grades = normalizeGradesList(nextForm.grades);
            }
            const calcDays = calcDaysBetween(nextForm.startDate, nextForm.endDate);
            if (calcDays > 0) nextForm.days = calcDays;

            const missing = computeMissingRequiredFields(nextForm);
            let nextName = p.name;
            if (
              (p.name === "未命名研学项目" || p.name.includes("研学项目")) &&
              nextForm.destination &&
              nextForm.courseTheme
            ) {
              const schoolPrefix = nextForm.schoolName ? `${nextForm.schoolName}` : "";
              nextName = `${schoolPrefix}赴${nextForm.destination}${nextForm.courseTheme}${nextForm.days}日研学`;
            }

            const nextStatuses = { ...p.stepStatuses };
            let nextProposal = p.proposal;
            let nextHandbooks = p.handbooks;

            if (!opts?.silentDownstream) {
              ([2, 3, 4, 5, 6] as StepId[]).forEach((s) => {
                if (nextStatuses[s] === "done") {
                  nextStatuses[s] = "stale";
                }
              });
              if (nextProposal) {
                nextProposal = {
                  ...nextProposal,
                  isStale: true,
                  affectedSectionKeys: ["overview", "itinerary", "organization", "safety", "logistics", "budget"],
                };
              }
              if (nextHandbooks.student || nextHandbooks.teacher) {
                nextHandbooks = {
                  ...nextHandbooks,
                  student: nextHandbooks.student ? { ...nextHandbooks.student, isStale: true } : undefined,
                  teacher: nextHandbooks.teacher ? { ...nextHandbooks.teacher, isStale: true } : undefined,
                };
              }
            }

            // 若已生成 Step3 预算表，当人数、预算或「老师减免勾选项」变更时实时同步重算预算
            let nextBudget = p.budget;
            if (nextBudget) {
              const stuCount = Math.max(1, nextForm.studentCount || 1);
              const teaCount = Math.max(0, nextForm.teacherCount || 0);
              const headcount = stuCount + teaCount;
              const freeMeal = isTeacherFreeMeal(nextForm);
              const freeTicket = isTeacherFreeTicket(nextForm);
              const freeTrans = Boolean(nextForm.teacherFreeTransport);
              const mealQty = freeMeal ? stuCount : headcount;
              const ticketQty = freeTicket ? stuCount : headcount;
              const transportQty = freeTrans ? stuCount : headcount;
              const userBudgetTotal =
                nextForm.budgetAmount > 0
                  ? nextForm.budgetType === "per_person"
                    ? nextForm.budgetAmount * stuCount
                    : nextForm.budgetAmount
                  : nextBudget.userBudgetTotal;

              // 人数联动只更新「仍是自动派生值」的行：用户通过对话/手工指定的数量（如大巴4辆）不被冲掉
              const oldStuCount = Math.max(1, p.form.studentCount || 1);
              const oldTeaCount = Math.max(0, p.form.teacherCount || 0);
              const oldHeadcount = oldStuCount + oldTeaCount;
              const oldFreeMeal = isTeacherFreeMeal(p.form);
              const oldFreeTicket = isTeacherFreeTicket(p.form);
              const oldFreeTrans = Boolean(p.form.teacherFreeTransport);
              const oldMealQty = oldFreeMeal ? oldStuCount : oldHeadcount;
              const oldTicketQty = oldFreeTicket ? oldStuCount : oldHeadcount;
              const oldTransportQty = oldFreeTrans ? oldStuCount : oldHeadcount;

              const coreItems = nextBudget.items.map((it) => {
                if (it.category.includes("门票") || it.category.includes("基地")) {
                  if (it.quantity !== oldTicketQty) return it; // 用户已覆盖数量，保持
                  return {
                    ...it,
                    quantity: ticketQty,
                    note: freeTicket
                      ? `已免 ${teaCount} 名老师门票${it.unitPrice > 0 ? "" : "，待填实际单价"}`
                      : it.unitPrice > 0
                      ? "已填实际单价"
                      : "待填实际单价",
                  };
                }
                if (it.category.includes("餐饮")) {
                  if (it.quantity !== oldMealQty) return it;
                  return {
                    ...it,
                    quantity: mealQty,
                    note: freeMeal
                      ? `已免 ${teaCount} 名老师餐饮${it.unitPrice > 0 ? "" : "，待填实际单价"}`
                      : it.unitPrice > 0
                      ? "已填实际单价"
                      : "待填实际单价",
                  };
                }
                if (it.category.includes("交通")) {
                  if (it.quantity !== oldTransportQty) return it;
                  return {
                    ...it,
                    quantity: transportQty,
                    note: freeTrans
                      ? `已免 ${teaCount} 名老师交通费${it.unitPrice > 0 ? "" : "，待填实际单价"}`
                      : it.unitPrice > 0
                      ? "已填实际单价"
                      : "待填实际单价",
                  };
                }
                if ((it.unit === "人" || it.unit === "套") && it.quantity === oldHeadcount) {
                  return { ...it, quantity: headcount };
                }
                return it;
              });

              // 天数级联：行程天数变化时同步重建预算结构——住宿晚数与有无、讲师天数随天数走
              const tripDays = Math.max(1, nextForm.days || calcDaysBetween(nextForm.startDate, nextForm.endDate) || 1);
              const nights = Math.max(0, tripDays - 1);
              let structItems = coreItems.map((it) => {
                if (it.category.includes("住宿") && /（\d+晚）/.test(it.name)) {
                  return { ...it, name: it.name.replace(/（\d+晚）/, `（${nights}晚）`) };
                }
                if ((it.category.includes("讲师") || it.category.includes("教官")) && it.unit === "天") {
                  return { ...it, quantity: tripDays };
                }
                return it;
              });
              // 一日游移除住宿行（已填单价转入待应用队列，改回多日时自动恢复）；多日游缺住宿行则补建
              let rescuedQuote: PriceQuote | null = null;
              if (nights === 0 && structItems.some((it) => it.category.includes("住宿"))) {
                const removed = structItems.find((it) => it.category.includes("住宿"));
                structItems = structItems.filter((it) => !it.category.includes("住宿"));
                if (removed && removed.unitPrice > 0) {
                  rescuedQuote = { category: "住宿", unitPrice: removed.unitPrice };
                }
              } else if (nights > 0 && !structItems.some((it) => it.category.includes("住宿"))) {
                const dest = nextForm.destination || "目的地";
                structItems.splice(1, 0, {
                  id: generateId("bi"),
                  category: "住宿保障",
                  name: `${dest}住宿（${nights}晚）`,
                  unitPrice: 0,
                  quantity: headcount,
                  unit: "人",
                  subtotal: 0,
                  priceSource: "estimate",
                  note: "待填实际单价",
                });
              }

              // 新建住宿行出现时，待应用队列中恰有住宿单价 → 立即写入（结构级联与 pending 机制闭环）
              let pendingAfterRescue = p.pendingPriceQuotes;
              if (rescuedQuote) {
                pendingAfterRescue = mergePendingQuotes(pendingAfterRescue, [rescuedQuote]);
              }
              if (nights > 0 && (pendingAfterRescue || []).length > 0) {
                const patched = patchBudgetWithQuotes(
                  computeBudgetSheet({
                    items: structItems,
                    headcount,
                    billingHeadcount: stuCount,
                    userBudget: userBudgetTotal,
                  }),
                  pendingAfterRescue || [],
                  stuCount
                );
                nextBudget = patched.budget;
                pendingAfterRescue = patched.unmatched.length > 0 ? patched.unmatched : undefined;
              } else {
                nextBudget = computeBudgetSheet({
                  items: structItems,
                  headcount,
                  billingHeadcount: stuCount,
                  userBudget: userBudgetTotal,
                });
              }
              if (nextStatuses[3] !== "todo") {
                nextStatuses[3] = nextBudget.diff > 0 ? "warning" : "done";
              }
              return {
                ...p,
                name: nextName,
                form: nextForm,
                budget: nextBudget,
                pendingPriceQuotes: pendingAfterRescue,
                missingFields: missing,
                stepStatuses: nextStatuses,
                proposal: nextProposal,
                handbooks: nextHandbooks,
              };
            }

            return {
              ...p,
              name: nextName,
              form: nextForm,
              budget: nextBudget,
              missingFields: missing,
              stepStatuses: nextStatuses,
              proposal: nextProposal,
              handbooks: nextHandbooks,
            };
          });
        },

        setPlan: (plan) => {
          mutateCurrent((p) => ({
            ...p,
            plan,
            stepStatuses: {
              ...p.stepStatuses,
              1: "done",
              2: "done",
              3: p.stepStatuses[3] === "done" ? "stale" : p.stepStatuses[3],
              4: p.stepStatuses[4] === "done" ? "stale" : p.stepStatuses[4],
            },
            proposal: p.proposal
              ? { ...p.proposal, isStale: true, affectedSectionKeys: ["objectives", "curriculum", "itinerary"] }
              : null,
          }));
        },

        updatePlan: (plan, markDownstream = true) => {
          mutateCurrent((p) => ({
            ...p,
            plan,
            stepStatuses: markDownstream
              ? {
                  ...p.stepStatuses,
                  3: p.stepStatuses[3] === "done" ? "stale" : p.stepStatuses[3],
                  4: p.stepStatuses[4] === "done" ? "stale" : p.stepStatuses[4],
                }
              : p.stepStatuses,
            proposal:
              markDownstream && p.proposal
                ? { ...p.proposal, isStale: true, affectedSectionKeys: ["objectives", "curriculum", "itinerary"] }
                : p.proposal,
          }));
        },

        setResourcesAndBudget: (resources, budget) => {
          mutateCurrent((p) => {
            const stuCount = Math.max(1, p.form.studentCount || 1);
            // 应用对话中先行给出、待预算表生成后自动写入的分项单价
            const pending = p.pendingPriceQuotes || [];
            let nextBudget = budget;
            let nextPending: Array<{ category: string; unitPrice: number }> | undefined = pending;
            if (pending.length > 0) {
              const patched = patchBudgetWithQuotes(budget, pending, stuCount);
              nextBudget = patched.budget;
              // 已命中的指令自然出队；未命中的保留——行程结构变化后对应行可能随后出现
              // （如一日游无住宿行，改为多日游重新匹配后住宿行出现，待应用单价随即写入）
              nextPending = patched.unmatched.length > 0 ? patched.unmatched : undefined;
            }
            // 数量指令同理
            const pendingQty = p.pendingQuantityAdjustments || [];
            let nextPendingQty: typeof pendingQty = pendingQty;
            if (pendingQty.length > 0) {
              const patchedQ = patchBudgetWithQuantities(nextBudget, pendingQty, stuCount);
              nextBudget = patchedQ.budget;
              nextPendingQty = patchedQ.unmatched;
            }
            // 供应商指令：资源库刚生成，若在候选池中则自动选用
            let nextResources = resources;
            let nextPendingSup: typeof p.pendingSupplierDirectives = p.pendingSupplierDirectives;
            const pendingSup = p.pendingSupplierDirectives || [];
            if (pendingSup.length > 0) {
              const { matches, unmatched } = matchSupplierDirectives(pendingSup, resources);
              nextPendingSup = unmatched.length > 0 ? unmatched : undefined;
              if (matches.length > 0) {
                let sels = resources.selections;
                for (const m of matches) {
                  if (m.alreadyPrimary) continue;
                  const sel = sels.find((s) => s.id === m.selectionId);
                  if (!sel) continue;
                  const allPool = [sel.primary, ...sel.alternatives];
                  const nextAlts = allPool.filter((s) => s.id !== m.supplier.id);
                  sels = sels.map((s) =>
                    s.id === m.selectionId
                      ? {
                          ...s,
                          primary: m.supplier,
                          alternatives: nextAlts,
                          reason: "",
                          checks: {
                            capacity: true,
                            availability: true,
                            qualification: Boolean(m.supplier.creditCode || m.supplier.bankAccount),
                          },
                        }
                      : s
                  );
                }
                nextResources = { ...resources, selections: sels };
              }
            }
            return {
              ...p,
              resources: nextResources,
              budget: nextBudget,
              pendingPriceQuotes: nextPending && nextPending.length > 0 ? nextPending : undefined,
              pendingQuantityAdjustments: nextPendingQty && nextPendingQty.length > 0 ? nextPendingQty : undefined,
              pendingSupplierDirectives: nextPendingSup && nextPendingSup.length > 0 ? nextPendingSup : undefined,
              stepStatuses: {
                ...p.stepStatuses,
                2: "done",
                3: nextBudget.diff > 0 ? "warning" : "done",
                4: p.stepStatuses[4] === "done" ? "stale" : p.stepStatuses[4],
              },
              proposal: p.proposal
                ? { ...p.proposal, isStale: true, affectedSectionKeys: ["safety", "logistics", "budget"] }
                : null,
            };
          });
        },

        ensureStep3BudgetReady: () => {
          mutateCurrent((p) => {
            if (p.resources && p.budget) return p;
            const f = p.form;
            const dest = f.destination || "目的地";
            const days = Math.max(1, f.days || calcDaysBetween(f.startDate, f.endDate) || 1);
            const nights = Math.max(0, days - 1);
            const stuCount = Math.max(1, f.studentCount || 1);
            const teaCount = Math.max(0, f.teacherCount || 0);
            const headcount = stuCount + teaCount;
            const freeMeal = isTeacherFreeMeal(f);
            const freeTicket = isTeacherFreeTicket(f);
            const freeTrans = Boolean(f.teacherFreeTransport);
            const mealQty = freeMeal ? stuCount : headcount;
            const ticketQty = freeTicket ? stuCount : headcount;
            const transportQty = freeTrans ? stuCount : headcount;
            const userBudgetTotal =
              f.budgetType === "per_person" ? (f.budgetAmount || 0) * stuCount : f.budgetAmount || 0;

            const nextResources: ResourceSelection = p.resources || {
              selections: [],
              matchedAt: new Date().toISOString(),
            };

            const nextBudget: BudgetSheet =
              p.budget ||
              computeBudgetSheet({
                items: [
                  {
                    category: "门票与基地课程",
                    name: `${dest}研学场馆/基地（待勾选供应商）`,
                    unitPrice: 0,
                    quantity: ticketQty,
                    unit: "人",
                    priceSource: "estimate",
                    note: freeTicket ? `已免 ${teaCount} 名老师门票，待填实际单价` : "待填实际单价",
                  },
                  ...(nights > 0
                    ? [
                        {
                          category: "住宿保障",
                          name: `${dest}住宿（${nights}晚）`,
                          unitPrice: 0,
                          quantity: headcount,
                          unit: "人",
                          priceSource: "estimate" as const,
                          note: "待填实际单价",
                        },
                      ]
                    : []),
                  {
                    category: "交通保障",
                    name: "合作大巴车队（待勾选供应商）",
                    unitPrice: 0,
                    quantity: transportQty,
                    unit: "人",
                    priceSource: "estimate",
                    note: freeTrans ? `已免 ${teaCount} 名老师交通费，待填实际单价` : "待填实际单价",
                  },
                  {
                    category: "餐饮保障",
                    name: "团队餐饮",
                    unitPrice: 0,
                    quantity: mealQty,
                    unit: "人",
                    priceSource: "estimate",
                    note: freeMeal ? `已免 ${teaCount} 名老师餐饮，待填实际单价` : "待填实际单价",
                  },
                  {
                    category: "讲师与教官",
                    name: "带队教官/讲师（待勾选供应商）",
                    unitPrice: 0,
                    quantity: days,
                    unit: "天",
                    priceSource: "estimate",
                    note: "待填实际单价",
                  },
                  {
                    category: "安全保险",
                    name: "研学专项保险（待勾选供应商）",
                    unitPrice: 0,
                    quantity: headcount,
                    unit: "人",
                    priceSource: "estimate",
                    note: "待填实际保单单价",
                  },
                  {
                    category: "研学物料",
                    name: "研学物料与道具（待勾选供应商）",
                    unitPrice: 0,
                    quantity: headcount,
                    unit: "套",
                    priceSource: "estimate",
                    note: "待填实际单价",
                  },
                ],
                headcount,
                billingHeadcount: stuCount,
                userBudget: userBudgetTotal,
              });

            // 应用对话中先行给出、待预算表生成后自动写入的分项单价
            let finalBudget = nextBudget;
            let nextPending = p.pendingPriceQuotes;
            if (!p.budget && (p.pendingPriceQuotes || []).length > 0) {
              const patched = patchBudgetWithQuotes(nextBudget, p.pendingPriceQuotes || [], stuCount);
              finalBudget = patched.budget;
              nextPending = patched.unmatched.length > 0 ? patched.unmatched : undefined;
            }
            // 数量指令同理
            let nextPendingQty = p.pendingQuantityAdjustments;
            if (!p.budget && (p.pendingQuantityAdjustments || []).length > 0) {
              const patchedQ = patchBudgetWithQuantities(finalBudget, p.pendingQuantityAdjustments || [], stuCount);
              finalBudget = patchedQ.budget;
              nextPendingQty = patchedQ.unmatched.length > 0 ? patchedQ.unmatched : undefined;
            }

            return {
              ...p,
              resources: nextResources,
              budget: finalBudget,
              pendingPriceQuotes: nextPending,
              pendingQuantityAdjustments: nextPendingQty,
            };
          });
        },

        toggleSupplierSelection: (supplier) => {
          mutateCurrent((p) => {
            const curSelections = p.resources?.selections || [];
            const exists = curSelections.some((s) => s.primary.id === supplier.id);
            const nextSelections = exists
              ? curSelections.filter((s) => s.primary.id !== supplier.id)
              : [
                  ...curSelections,
                  {
                    id: generateId("sel"),
                    category: supplier.category,
                    primary: supplier,
                    alternatives: [],
                    reason: "",
                    checks: {
                      capacity: true,
                      availability: true,
                      qualification: Boolean(supplier.creditCode || supplier.bankAccount),
                    },
                  },
                ];

            const dest = p.form.destination || "目的地";
            const labelForCat = (cat: Supplier["category"], fallback: string) => {
              const matched = nextSelections.filter((s) => s.category === cat);
              if (matched.length === 0) return fallback;
              return matched
                .map((s) => `${s.primary.name}${s.primary.alias ? `（${s.primary.alias}）` : ""}`)
                .join("、");
            };

            const nextBudget = p.budget
              ? {
                  ...p.budget,
                  items: p.budget.items.map((it) => {
                    if (it.category.includes("基地") || it.category.includes("门票")) {
                      return { ...it, name: labelForCat("基地景点", `${dest}研学场馆/基地（待勾选供应商）`) };
                    }
                    if (it.category.includes("交通")) {
                      return { ...it, name: labelForCat("交通", "合作大巴车队（待勾选供应商）") };
                    }
                    if (it.category.includes("讲师") || it.category.includes("教官")) {
                      return { ...it, name: labelForCat("讲师导师", "带队教官/讲师（待勾选供应商）") };
                    }
                    if (it.category.includes("保险")) {
                      return { ...it, name: labelForCat("保险", "研学专项保险（待勾选供应商）") };
                    }
                    if (it.category.includes("物料")) {
                      return { ...it, name: labelForCat("物料", "研学物料与道具（待勾选供应商）") };
                    }
                    return it;
                  }),
                }
              : null;

            return {
              ...p,
              resources: {
                selections: nextSelections,
                matchedAt: p.resources?.matchedAt || new Date().toISOString(),
              },
              budget: nextBudget,
              stepStatuses: {
                ...p.stepStatuses,
                3: nextBudget && nextBudget.diff > 0 ? "warning" : "done",
                4: p.stepStatuses[4] === "done" ? "stale" : p.stepStatuses[4],
              },
              proposal: p.proposal
                ? { ...p.proposal, isStale: true, affectedSectionKeys: ["safety", "logistics", "budget"] }
                : null,
            };
          });
        },

        clearSelectedSuppliers: () => {
          mutateCurrent((p) => {
            const dest = p.form.destination || "目的地";
            const nextBudget = p.budget
              ? {
                  ...p.budget,
                  items: p.budget.items.map((it) => {
                    if (it.category.includes("基地") || it.category.includes("门票")) {
                      return { ...it, name: `${dest}研学场馆/基地（待勾选供应商）` };
                    }
                    if (it.category.includes("交通")) {
                      return { ...it, name: "合作大巴车队（待勾选供应商）" };
                    }
                    if (it.category.includes("讲师") || it.category.includes("教官")) {
                      return { ...it, name: "带队教官/讲师（待勾选供应商）" };
                    }
                    if (it.category.includes("保险")) {
                      return { ...it, name: "研学专项保险（待勾选供应商）" };
                    }
                    if (it.category.includes("物料")) {
                      return { ...it, name: "研学物料与道具（待勾选供应商）" };
                    }
                    return it;
                  }),
                }
              : null;

            return {
              ...p,
              resources: {
                selections: [],
                matchedAt: p.resources?.matchedAt || new Date().toISOString(),
              },
              budget: nextBudget,
              stepStatuses: {
                ...p.stepStatuses,
                4: p.stepStatuses[4] === "done" ? "stale" : p.stepStatuses[4],
              },
              proposal: p.proposal
                ? { ...p.proposal, isStale: true, affectedSectionKeys: ["safety", "logistics", "budget"] }
                : null,
            };
          });
        },

        replaceSelectedSupplier: (selectionId, newSupplier) => {
          mutateCurrent((p) => {
            if (!p.resources || !p.budget) return p;
            const stuCount = Math.max(1, p.form.studentCount || 1);
            const teaCount = Math.max(0, p.form.teacherCount || 0);
            const headcount = Math.max(1, stuCount + teaCount);

            const nextSelections = p.resources.selections.map((sel) => {
              if (sel.id !== selectionId) return sel;
              const allPool = [sel.primary, ...sel.alternatives];
              const nextAlts = allPool.filter((s) => s.id !== newSupplier.id);
              return {
                ...sel,
                primary: newSupplier,
                alternatives: nextAlts,
                reason: "",
                checks: {
                  capacity: true,
                  availability: true,
                  qualification: Boolean(newSupplier.creditCode || newSupplier.bankAccount),
                },
              };
            });

            // 仅同步更新对应预算行中的合作单位名称，保留用户已填实际单价与数量
            const targetSel = nextSelections.find((s) => s.id === selectionId);
            const displayLabel = `${newSupplier.name}${newSupplier.alias ? `（${newSupplier.alias}）` : ""}`;
            const coreItems = p.budget.items.map((it) => {
              if (!targetSel) return it;
              if (targetSel.category === "住宿" && it.category.includes("住宿")) {
                return { ...it, name: displayLabel };
              }
              if (targetSel.category === "基地景点" && it.category.includes("基地")) {
                return { ...it, name: displayLabel };
              }
              if (targetSel.category === "交通" && it.category.includes("交通")) {
                return { ...it, name: displayLabel };
              }
              if (targetSel.category === "餐饮" && it.category.includes("餐饮")) {
                return { ...it, name: displayLabel };
              }
              if (targetSel.category === "讲师导师" && (it.category.includes("讲师") || it.category.includes("教官"))) {
                return { ...it, name: displayLabel };
              }
              if (targetSel.category === "保险" && it.category.includes("保险")) {
                return { ...it, name: displayLabel };
              }
              if (targetSel.category === "物料" && it.category.includes("物料")) {
                return { ...it, name: displayLabel };
              }
              return it;
            });

            const nextBudget = computeBudgetSheet({
              items: coreItems,
              headcount,
              billingHeadcount: stuCount,
              userBudget: p.budget.userBudgetTotal,
            });

            return {
              ...p,
              resources: { ...p.resources, selections: nextSelections },
              budget: nextBudget,
              stepStatuses: {
                ...p.stepStatuses,
                3: nextBudget.diff > 0 ? "warning" : "done",
                4: p.stepStatuses[4] === "done" ? "stale" : p.stepStatuses[4],
              },
              proposal: p.proposal
                ? { ...p.proposal, isStale: true, affectedSectionKeys: ["safety", "logistics", "budget"] }
                : null,
            };
          });
        },

        assignRealSupplier: (newSupplier, pool = []) => {
          mutateCurrent((p) => {
            const existing = p.resources?.selections.find((s) => s.category === newSupplier.category);
            if (existing && p.resources) {
              const allPool = [existing.primary, ...existing.alternatives, ...pool.filter((x) => x.category === newSupplier.category)];
              const dedupMap = new Map<string, Supplier>();
              allPool.forEach((s) => {
                if (s.id !== newSupplier.id) dedupMap.set(s.id, s);
              });
              const nextSelections = p.resources.selections.map((sel) =>
                sel.id === existing.id
                  ? {
                      ...sel,
                      primary: newSupplier,
                      alternatives: Array.from(dedupMap.values()),
                      reason: "",
                      checks: {
                        capacity: true,
                        availability: true,
                        qualification: Boolean(newSupplier.creditCode || newSupplier.bankAccount),
                      },
                    }
                  : sel
              );
              const displayLabel = `${newSupplier.name}${newSupplier.alias ? `（${newSupplier.alias}）` : ""}`;
              const nextBudget = p.budget
                ? {
                    ...p.budget,
                    items: p.budget.items.map((it) => {
                      if (newSupplier.category === "基地景点" && it.category.includes("基地")) {
                        return { ...it, name: displayLabel };
                      }
                      if (newSupplier.category === "交通" && it.category.includes("交通")) {
                        return { ...it, name: displayLabel };
                      }
                      if (newSupplier.category === "讲师导师" && (it.category.includes("讲师") || it.category.includes("教官"))) {
                        return { ...it, name: displayLabel };
                      }
                      if (newSupplier.category === "保险" && it.category.includes("保险")) {
                        return { ...it, name: displayLabel };
                      }
                      if (newSupplier.category === "物料" && it.category.includes("物料")) {
                        return { ...it, name: displayLabel };
                      }
                      return it;
                    }),
                  }
                : null;
              return {
                ...p,
                resources: { ...p.resources, selections: nextSelections },
                budget: nextBudget,
              };
            }

            const sameCatAlts = pool.filter(
              (x) => x.category === newSupplier.category && x.id !== newSupplier.id
            );
            const addedSelection = {
              id: generateId("sel"),
              category: newSupplier.category,
              primary: newSupplier,
              alternatives: sameCatAlts,
              reason: "",
              checks: {
                capacity: true,
                availability: true,
                qualification: Boolean(newSupplier.creditCode || newSupplier.bankAccount),
              },
            };
            return {
              ...p,
              resources: {
                selections: [...(p.resources?.selections || []), addedSelection],
                matchedAt: p.resources?.matchedAt || new Date().toISOString(),
              },
            };
          });
        },

        applyPriceQuotes: (quotes) => {
          const valid = (quotes || []).filter(
            (q) => q && typeof q.unitPrice === "number" && q.unitPrice > 0 && q.category?.trim()
          );
          const result: { applied: PriceQuoteMatch[]; pending: PriceQuote[] } = {
            applied: [],
            pending: [],
          };
          if (valid.length === 0) return result;

          mutateCurrent((p) => {
            if (!p.budget) {
              // 预算表尚未生成：全部进入待应用队列，生成时自动写入
              result.pending = valid;
              return {
                ...p,
                pendingPriceQuotes: mergePendingQuotes(p.pendingPriceQuotes, valid),
              };
            }

            const stuCount = Math.max(1, p.form.studentCount || 1);
            const patched = patchBudgetWithQuotes(p.budget, valid, stuCount);
            result.applied = patched.matches;
            result.pending = patched.unmatched;

            if (patched.matches.length === 0) {
              return {
                ...p,
                pendingPriceQuotes: mergePendingQuotes(p.pendingPriceQuotes, patched.unmatched),
              };
            }

            return {
              ...p,
              budget: patched.budget,
              pendingPriceQuotes: mergePendingQuotes(p.pendingPriceQuotes, patched.unmatched),
              stepStatuses: {
                ...p.stepStatuses,
                3: patched.budget.diff > 0 ? "warning" : p.stepStatuses[3] === "todo" ? "doing" : "done",
                4: p.stepStatuses[4] === "done" ? "stale" : p.stepStatuses[4],
              },
              proposal: p.proposal
                ? { ...p.proposal, isStale: true, affectedSectionKeys: ["budget"] }
                : null,
            };
          });

          return result;
        },

        applyQuantityAdjustments: (adjustments) => {
          const valid = (adjustments || []).filter(
            (q) => q && typeof q.quantity === "number" && q.quantity > 0 && q.category?.trim()
          );
          const result: { applied: QuantityMatch[]; pending: QuantityAdjustment[] } = { applied: [], pending: [] };
          if (valid.length === 0) return result;

          mutateCurrent((p) => {
            if (!p.budget) {
              result.pending = valid;
              return { ...p, pendingQuantityAdjustments: mergePendingQuantities(p.pendingQuantityAdjustments, valid) };
            }

            const stuCount = Math.max(1, p.form.studentCount || 1);
            const patched = patchBudgetWithQuantities(p.budget, valid, stuCount);
            result.applied = patched.matches;
            result.pending = patched.unmatched;

            if (patched.matches.length === 0) {
              return { ...p, pendingQuantityAdjustments: mergePendingQuantities(p.pendingQuantityAdjustments, patched.unmatched) };
            }

            return {
              ...p,
              budget: patched.budget,
              pendingQuantityAdjustments: mergePendingQuantities(p.pendingQuantityAdjustments, patched.unmatched),
              stepStatuses: {
                ...p.stepStatuses,
                3: patched.budget.diff > 0 ? "warning" : p.stepStatuses[3] === "todo" ? "doing" : "done",
                4: p.stepStatuses[4] === "done" ? "stale" : p.stepStatuses[4],
              },
              proposal: p.proposal ? { ...p.proposal, isStale: true, affectedSectionKeys: ["budget"] } : null,
            };
          });

          return result;
        },

        applySupplierDirectives: (directives) => {
          const valid = (directives || []).filter((d) => d && d.category?.trim() && d.supplierName?.trim());
          const result: { applied: SupplierMatch[]; pending: SupplierDirective[]; notFound: SupplierDirective[] } = {
            applied: [],
            pending: [],
            notFound: [],
          };
          if (valid.length === 0) return result;

          mutateCurrent((p) => {
            if (!p.resources || p.resources.selections.length === 0) {
              result.pending = valid;
              return { ...p, pendingSupplierDirectives: mergePendingSuppliers(p.pendingSupplierDirectives, valid) };
            }

            const { matches, unmatched } = matchSupplierDirectives(valid, p.resources);
            const stuCount = Math.max(1, p.form.studentCount || 1);
            const teaCount = Math.max(0, p.form.teacherCount || 0);
            let nextSelections = p.resources.selections;
            const stillPending: SupplierDirective[] = [];

            for (const m of matches) {
              if (m.alreadyPrimary) continue;
              const sel = nextSelections.find((s) => s.id === m.selectionId);
              if (!sel) continue;
              const allPool = [sel.primary, ...sel.alternatives];
              const nextAlts = allPool.filter((s) => s.id !== m.supplier.id);
              nextSelections = nextSelections.map((s) =>
                s.id === m.selectionId
                  ? {
                      ...s,
                      primary: m.supplier,
                      alternatives: nextAlts,
                      reason: "",
                      checks: {
                        capacity: true,
                        availability: true,
                        qualification: Boolean(m.supplier.creditCode || m.supplier.bankAccount),
                      },
                    }
                  : s
              );
              result.applied.push(m);
            }

            // 未命中的指令：资源库已存在但找不到名称 → 不记账（回复明确告知用户）
            result.notFound = unmatched;
            void stillPending;

            if (result.applied.length === 0) return p;

            // 同步预算行合作单位名称（与 replaceSelectedSupplier 一致），保留用户已填单价数量
            const catOf = (selId: string) => nextSelections.find((s) => s.id === selId)?.category || "";
            const appliedCats = result.applied.map((m) => ({ cat: catOf(m.selectionId), name: m.supplier.name, alias: m.supplier.alias }));
            const coreItems = (p.budget?.items || []).map((it) => {
              for (const ac of appliedCats) {
                const label = `${ac.name}${ac.alias ? `（${ac.alias}）` : ""}`;
                if (ac.cat === "住宿" && it.category.includes("住宿")) return { ...it, name: label };
                if (ac.cat === "基地景点" && it.category.includes("基地")) return { ...it, name: label };
                if (ac.cat === "交通" && it.category.includes("交通")) return { ...it, name: label };
                if (ac.cat === "餐饮" && it.category.includes("餐饮")) return { ...it, name: label };
                if (ac.cat === "讲师导师" && (it.category.includes("讲师") || it.category.includes("教官"))) return { ...it, name: label };
              }
              return it;
            });
            void stuCount;
            void teaCount;

            return {
              ...p,
              resources: { ...p.resources, selections: nextSelections },
              budget: p.budget ? { ...p.budget, items: coreItems } : p.budget,
              stepStatuses: {
                ...p.stepStatuses,
                4: p.stepStatuses[4] === "done" ? "stale" : p.stepStatuses[4],
              },
            };
          });

          return result;
        },

        updateBudgetItem: (itemId, patch) => {
          mutateCurrent((p) => {
            if (!p.budget) return p;
            const stuCount = Math.max(1, p.form.studentCount || 1);
            const updatedItems = p.budget.items.map((it) => {
              if (it.id !== itemId) return it;
              const unitPrice = patch.unitPrice !== undefined ? patch.unitPrice : it.unitPrice;
              const quantity = patch.quantity !== undefined ? patch.quantity : it.quantity;
              return {
                ...it,
                unitPrice,
                quantity,
                subtotal: Math.round(unitPrice * quantity),
                priceSource: unitPrice > 0 ? ("supplier" as const) : ("estimate" as const),
              };
            });
            const total = updatedItems.reduce((s, i) => s + i.subtotal, 0);
            const perPerson = Math.round(total / stuCount);
            const diff = total > 0 && p.budget.userBudgetTotal > 0 ? total - p.budget.userBudgetTotal : 0;

            const nextBudget: BudgetSheet = {
              ...p.budget,
              items: updatedItems,
              total,
              perPerson,
              diff,
              suggestions: [],
            };

            return {
              ...p,
              budget: nextBudget,
              stepStatuses: {
                ...p.stepStatuses,
                3: diff > 0 ? "warning" : "done",
                4: p.stepStatuses[4] === "done" ? "stale" : p.stepStatuses[4],
              },
              proposal: p.proposal
                ? { ...p.proposal, isStale: true, affectedSectionKeys: ["budget"] }
                : null,
            };
          });
        },

        setProposal: (proposal) => {
          mutateCurrent((p) => ({
            ...p,
            proposal,
            stepStatuses: {
              ...p.stepStatuses,
              4: "done",
            },
          }));
        },

        updateProposalSection: (sectionKey, content, status = "done", errorMessage) => {
          mutateCurrent((p) => {
            if (!p.proposal) return p;
            const now = new Date().toISOString();
            const nextSections = p.proposal.sections.map((sec) =>
              sec.key === sectionKey
                ? {
                    ...sec,
                    content: status === "error" || status === "generating" ? sec.content : content,
                    status,
                    errorMessage: status === "error" ? errorMessage || "章节生成失败" : undefined,
                    updatedAt: now,
                  }
                : sec
            );
            const remainingAffected =
              status === "done"
                ? (p.proposal.affectedSectionKeys || []).filter((k) => k !== sectionKey)
                : p.proposal.affectedSectionKeys || [];
            const allDone = nextSections.every((s) => s.content.trim().length > 0 && s.status !== "error");
            return {
              ...p,
              proposal: {
                ...p.proposal,
                sections: nextSections,
                fullMarkdown: combineSectionsMarkdown(p.proposal.title, nextSections),
                isStale: remainingAffected.length > 0 ? p.proposal.isStale : false,
                affectedSectionKeys: remainingAffected,
                updatedAt: now,
              },
              stepStatuses: {
                ...p.stepStatuses,
                4: allDone ? "done" : "doing",
              },
            };
          });
        },

        setHandbook: (version, doc, mode) => {
          mutateCurrent((p) => ({
            ...p,
            handbooks: {
              ...p.handbooks,
              [version]: doc,
              selectedMode: mode || p.handbooks.selectedMode || version,
            },
            stepStatuses: {
              ...p.stepStatuses,
              5: "done",
            },
          }));
        },

        updateExportPreferences: (patch) => {
          mutateCurrent((p) => ({
            ...p,
            exportPreferences: {
              ...(p.exportPreferences || {}),
              proposalFormats: p.exportPreferences?.proposalFormats || ["docx", "pptx"],
              handbookFormats: p.exportPreferences?.handbookFormats || ["docx", "pptx"],
              ...patch,
            },
          }));
        },

        appendUserDirective: (directive) => {
          const clean = directive.trim();
          if (!clean) return;
          mutateCurrent((p) => {
            const prev = p.userDirectives || [];
            const next = [...prev.filter((d) => d !== clean), clean].slice(-20);
            return { ...p, userDirectives: next };
          });
        },

        setReview: (review) => {
          mutateCurrent((p) => ({
            ...p,
            review,
            stepStatuses: {
              ...p.stepStatuses,
              6: review.passed ? "done" : "warning",
            },
          }));
        },

        replaceCurrentProject: (updated) => {
          mutateCurrent(() => updated);
        },

        appendMessage: (msg) => {
          mutateCurrent((p) => ({
            ...p,
            messages: [...p.messages, msg],
          }));
        },

        updateMessage: (msgId, patch) => {
          mutateCurrent((p) => ({
            ...p,
            messages: p.messages.map((m) => (m.id === msgId ? { ...m, ...patch } : m)),
          }));
        },

        appendReasoningTrace: (trace) => {
          mutateCurrent((p) => ({
            ...p,
            reasoningTraces: [trace, ...p.reasoningTraces].slice(0, 12),
          }));
        },

        appendToolLogs: (logs) => {
          mutateCurrent((p) => ({
            ...p,
            toolLogs: [...logs, ...p.toolLogs].slice(0, 50),
          }));
        },

        appendReflectionLog: (log) => {
          mutateCurrent((p) => ({
            ...p,
            reflectionLogs: [log, ...p.reflectionLogs].slice(0, 15),
          }));
        },

        updateSettings: (patch) => {
          set((state) => ({
            settings: { ...state.settings, ...patch },
          }));
        },

        setLongTermMemories: (memories) => {
          set({ longTermMemories: memories.filter((m) => m.id !== "mem_init_pref") });
        },

        removeLongTermMemory: (idOrKey) => {
          set((state) => ({
            longTermMemories: state.longTermMemories.filter(
              (m) => m.id !== idOrKey && m.key !== idOrKey
            ),
          }));
        },

        setInspectorOpen: (open) => set({ inspectorOpen: open }),
        setActiveInspectorTab: (tab) => set({ activeInspectorTab: tab }),
      };
    },
    {
      name: "study-tour-agent-storage-v1",
      version: 7,
      migrate: (persistedState: unknown, version: number) => {
        let state = (persistedState || {}) as Partial<ProjectStoreState>;
        if (version < 3 && state.settings) {
          state = {
            ...state,
            settings: {
              ...DEFAULT_SETTINGS,
              ...state.settings,
              workBuddyDispatchMode: "cli",
              workBuddyCliCommand: state.settings.workBuddyCliCommand || "codebuddy",
              workBuddyCliArgsTemplate: "-p {{prompt}} -y",
              workBuddyCliModel: state.settings.workBuddyCliModel || "default-model",
            },
          };
        }
        if (version < 5 && Array.isArray(state.projects)) {
          state = {
            ...state,
            projects: state.projects.map((proj) => {
              const hasLegacyMockSuppliers = Boolean(
                proj.resources?.selections?.some((sel) => !sel.primary?.id?.startsWith("sup_real_"))
              );
              const cleanedResources = hasLegacyMockSuppliers
                ? null
                : proj.resources
                ? {
                    ...proj.resources,
                    selections: proj.resources.selections.map((sel) => ({
                      ...sel,
                      reason: "",
                    })),
                  }
                : null;

              const hasFabricatedBudget = Boolean(
                proj.budget?.suggestions?.length ||
                  proj.budget?.items?.some((it) =>
                    /参考单价|参考 ¥|参考主训|共享商库|计调联控|专票\/普票|采购参考价|车位核算|共\d+场活动|正餐/.test(
                      `${it.name} ${it.note}`
                    )
                  )
              );

              const cleanedBudget =
                hasLegacyMockSuppliers || hasFabricatedBudget
                  ? proj.budget
                    ? {
                        ...proj.budget,
                        items: proj.budget.items
                          .filter(
                            (it) =>
                              !it.name.includes("管理费") &&
                              !it.name.includes("不可预见") &&
                              !it.name.includes("税费")
                          )
                          .map((it) => ({
                            ...it,
                            name: it.name
                              .replace(/（共\d+场活动）|（\d+辆 × \d+天车位核算）|（1主训 \+ \d+随团 × \d+天）|（\d+正餐·按实际报价填报）|（\d+晚含早·按实际协议价填报）|（\d+天）/g, "")
                              .trim(),
                            unitPrice: 0,
                            subtotal: 0,
                            priceSource: "estimate" as const,
                            note: "待填实际单价",
                          })),
                        total: 0,
                        perPerson: 0,
                        diff: 0,
                        suggestions: [],
                      }
                    : null
                  : proj.budget;

              return {
                ...proj,
                resources: cleanedResources,
                budget: cleanedBudget,
                stepStatuses: hasLegacyMockSuppliers
                  ? {
                      ...proj.stepStatuses,
                      3:
                        proj.stepStatuses?.[3] === "done" || proj.stepStatuses?.[3] === "warning"
                          ? "todo"
                          : proj.stepStatuses?.[3] || "todo",
                    }
                  : proj.stepStatuses,
              };
            }),
          };
        }
        // v6：旧版「老师餐饮门票免费」合并开关迁移为餐饮、门票两个独立开关
        if (version < 6 && Array.isArray(state.projects)) {
          state = {
            ...state,
            projects: state.projects.map((proj) => ({
              ...proj,
              form: normalizeTeacherFreePolicy(proj.form),
            })),
          };
        }
        // v7：全面清理历史预置 Mock/Demo 数据（虚构默认机构、预埋长期记忆、示例按钮与 dataSource="mock"）
        if (version < 7) {
          const prevSettings = (state.settings || {}) as Partial<AppSettings>;
          const cleanedSettings: AppSettings = {
            ...DEFAULT_SETTINGS,
            ...prevSettings,
            dataSource: prevSettings.dataSource === "http" ? "http" : "live",
            orgName:
              prevSettings.orgName === "知行远方国际研学教育集团"
                ? ""
                : prevSettings.orgName ?? "",
            orgQualification:
              prevSettings.orgQualification === "L-BJ-CJ00892 / 全国中小学生研学实践示范承办机构"
                ? ""
                : prevSettings.orgQualification ?? "",
            contactPhone:
              prevSettings.contactPhone === "400-860-2026"
                ? ""
                : prevSettings.contactPhone ?? "",
          };
          const cleanedMemories = Array.isArray(state.longTermMemories)
            ? state.longTermMemories.filter((m) => m.id !== "mem_init_pref")
            : [];
          const cleanedProjects = Array.isArray(state.projects)
            ? state.projects.map((proj) => ({
                ...proj,
                messages: Array.isArray(proj.messages)
                  ? proj.messages.map((msg) =>
                      msg.actionButtons?.some((b) => b.action?.startsWith("fill_demo_"))
                        ? {
                            ...msg,
                            actionButtons: msg.actionButtons.filter(
                              (b) => !b.action?.startsWith("fill_demo_")
                            ),
                          }
                        : msg
                    )
                  : [],
              }))
            : state.projects;
          state = {
            ...state,
            settings: cleanedSettings,
            longTermMemories: cleanedMemories,
            projects: cleanedProjects,
          };
        }
        return state;
      },
      storage: createJSONStorage(() => safeLocalStorage),
      partialize: (state) => ({
        // 裁剪非关键运行日志上限并限制持久化附图数量（每项目仅保留最新 12 条含图消息的缩略图），
        // 防止 localStorage 随会话膨胀拖慢首屏水合或触及配额上限
        projects: state.projects.map((p) => {
          const slicedMsgs = p.messages.length > 120 ? p.messages.slice(-120) : p.messages;
          let keptImageMsgs = 0;
          const boundedMsgs = [...slicedMsgs]
            .reverse()
            .map((m) => {
              if (!m.images || m.images.length === 0) return m;
              if (keptImageMsgs < 12) {
                keptImageMsgs += 1;
                return m;
              }
              return { ...m, images: undefined };
            })
            .reverse();
          return {
            ...p,
            toolLogs: p.toolLogs.length > 40 ? p.toolLogs.slice(-40) : p.toolLogs,
            reasoningTraces:
              p.reasoningTraces.length > 15 ? p.reasoningTraces.slice(-15) : p.reasoningTraces,
            reflectionLogs:
              p.reflectionLogs.length > 10 ? p.reflectionLogs.slice(0, 10) : p.reflectionLogs,
            messages: boundedMsgs,
          };
        }),
        currentProjectId: state.currentProjectId,
        settings: state.settings,
        longTermMemories: state.longTermMemories,
      }),
    }
  )
);

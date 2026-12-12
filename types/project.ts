export type StepId = 1 | 2 | 3 | 4 | 5 | 6;

export type StepStatus = "todo" | "doing" | "done" | "stale" | "warning";

export type SupplierCategory =
  | "基地景点"
  | "旅行社"
  | "住宿"
  | "交通"
  | "餐饮"
  | "讲师导师"
  | "保险"
  | "物料"
  | "其它";

export type CourseTheme =
  | "红色教育"
  | "自然生态"
  | "科技创新"
  | "传统文化"
  | "劳动教育"
  | "地理地质"
  | "职业体验"
  | "国防教育"
  | "其它";

/** 学段年级合法值域——全系统单一事实源：UI chips、抽取 schema、提示词全部以此为准，杜绝字段对齐漂移 */
export const GRADE_OPTIONS = [
  "小学一年级",
  "小学二年级",
  "小学三年级",
  "小学四年级",
  "小学五年级",
  "小学六年级",
  "初一",
  "初二",
  "初三",
  "高一",
  "高二",
  "高三",
] as const;

export interface IntakeForm {
  schoolName: string;
  grades: string[];
  studentCount: number;
  teacherCount: number;
  departure: string;
  destination: string;
  startDate: string;
  endDate: string;
  days: number;
  courseTheme: string;
  customTheme?: string;
  budgetType: "per_person" | "total";
  budgetAmount: number;
  teacherFreeMeal?: boolean;
  teacherFreeTicket?: boolean;
  /** @deprecated 旧版「餐饮+门票」合并开关，仅用于读取与迁移历史项目数据；新逻辑请使用 teacherFreeMeal / teacherFreeTicket */
  teacherFreeMealTicket?: boolean;
  teacherFreeTransport?: boolean;
  // 非必填
  feeNotes?: string;
  accommodation?: string;
  transport?: string;
  dietaryNeeds?: string;
  specialStudents?: string;
  contactPerson?: string;
  remarks?: string;
}

type TeacherFreePolicyFields = Partial<
  Pick<IntakeForm, "teacherFreeMeal" | "teacherFreeTicket" | "teacherFreeMealTicket">
>;

/** 读取老师餐饮免费开关；兼容旧版「餐饮+门票」合并字段 */
export function isTeacherFreeMeal(form: TeacherFreePolicyFields): boolean {
  return Boolean(form.teacherFreeMeal ?? form.teacherFreeMealTicket);
}

/** 读取老师门票免费开关；兼容旧版「餐饮+门票」合并字段 */
export function isTeacherFreeTicket(form: TeacherFreePolicyFields): boolean {
  return Boolean(form.teacherFreeTicket ?? form.teacherFreeMealTicket);
}

/** 将历史合并开关迁移为餐饮、门票两个独立开关，并移除旧字段，避免双事实源 */
export function normalizeTeacherFreePolicy(form: IntakeForm): IntakeForm {
  const next: IntakeForm = {
    ...form,
    teacherFreeMeal: isTeacherFreeMeal(form),
    teacherFreeTicket: isTeacherFreeTicket(form),
  };
  delete next.teacherFreeMealTicket;
  return next;
}

export interface ObjectiveItem {
  id: string;
  checked: boolean;
  dimension: "知识与技能" | "过程与方法" | "情感态度价值观";
  content: string;
  highlighted?: boolean;
}

export interface ItineraryDayItem {
  id: string;
  checked: boolean;
  day: number;
  date: string;
  theme: string;
  morning: string;
  afternoon: string;
  evening: string | null;
  highlighted?: boolean;
}

export interface CourseModuleItem {
  id: string;
  checked: boolean;
  name: string;
  subjects: string[];
  curriculumLink: string;
  durationMin: number;
  format: string;
  output: string;
  highlighted?: boolean;
}

export interface ResourceNeedItem {
  id: string;
  checked: boolean;
  category: SupplierCategory;
  requirement: string;
  quantity: string;
  priority: "必需" | "建议";
  highlighted?: boolean;
}

export interface RiskItem {
  id: string;
  checked: boolean;
  type: string;
  description: string;
  mitigation: string;
  level: "高" | "中" | "低";
  highlighted?: boolean;
}

export interface PendingQuestionItem {
  id: string;
  checked: boolean;
  question: string;
  answer?: string;
  highlighted?: boolean;
}

export interface PlanChecklist {
  summary: {
    title: string;
    positioning: string;
    days: number;
  };
  objectives: ObjectiveItem[];
  itinerary: ItineraryDayItem[];
  courseModules: CourseModuleItem[];
  resourceNeeds: ResourceNeedItem[];
  risks: RiskItem[];
  pendingQuestions: PendingQuestionItem[];
}

export interface SupplierPriceItem {
  item: string;
  unit: string;
  price: number;
  season?: string;
}

export interface SupplierQualification {
  name: string;
  number: string;
  expireAt: string;
}

export interface Supplier {
  id: string;
  serialNo?: number;
  name: string;
  category: Exclude<SupplierCategory, "其它">;
  rawCategory?: string; // 基地 / 景区 / 大学 / 旅行社 / 大巴 / 人力 / 道具 / 广告 / 保险 / 物料
  alias?: string; // 用途/别称（如：英雄您好基地、北京地接、瑞恩大巴车队、海博馆）
  city: string;
  creditCode?: string; // 税号/统一社会信用代码
  address: string;
  bankName?: string; // 开户银行
  bankAccount?: string; // 银行账号（文本格式）
  otherCode?: string; // 其他编号（行号、机构代码、基本存款账户编号）
  legalRep?: string; // 法定代表人
  remark?: string; // 备注提醒
  source?: string; // 信息来源（合作单位表 / 两份来源 / 汇款信息）
  lat: number;
  lng: number;
  capacity: number;
  tags: string[];
  priceList: SupplierPriceItem[];
  qualifications: SupplierQualification[];
  rating: number;
  availableStatus?: string;
  contact: {
    name: string;
    phone: string;
  };
  images: string[];
  description?: string;
  updatedAt: string;
}

export interface SupplierSelectionItem {
  id: string;
  category: Exclude<SupplierCategory, "其它">;
  primary: Supplier;
  alternatives: Supplier[];
  reason: string;
  checks: {
    capacity: boolean;
    availability: boolean;
    qualification: boolean;
  };
  holdId?: string;
}

export interface ResourceSelection {
  selections: SupplierSelectionItem[];
  matchedAt: string;
}

export interface BudgetItem {
  quantityBasis?: "people" | "nights" | "meals" | "days" | "manual";
  multiplier?: number;
  id: string;
  category: string;
  name: string;
  unitPrice: number;
  quantity: number;
  unit: string;
  subtotal: number;
  priceSource: "supplier" | "estimate";
  note: string;
}

export interface BudgetSuggestion {
  type: "降本" | "提质";
  content: string;
  impact: number;
}

export interface BudgetSheet {
  items: BudgetItem[];
  total: number;
  perPerson: number;
  userBudgetTotal: number;
  userBudgetPerPerson: number;
  diff: number; // total - userBudgetTotal (>0 表示超支)
  suggestions: BudgetSuggestion[];
}

export interface DocumentSection {
  id: string;
  key: string;
  title: string;
  content: string;
  status: "idle" | "generating" | "done" | "stale" | "error";
  errorMessage?: string;
  updatedAt: string;
}

export interface StudyDocument {
  title: string;
  sections: DocumentSection[];
  fullMarkdown: string;
  isStale?: boolean;
  affectedSectionKeys?: string[];
  updatedAt: string;
}

export interface ReviewIssue {
  id: string;
  dimension: "一致性" | "预算" | "时间" | "安全" | "教育性" | "完整性" | "事实性";
  level: "error" | "warning" | "suggestion";
  location: string;
  problem: string;
  fix: string;
  autoFixable: boolean;
  fixed?: boolean;
  source: "rule" | "llm";
}

export interface ReviewReport {
  inputVersion?: string;
  artifactsVersion?: string;
  score: number;
  passed: boolean;
  summary: string;
  issues: ReviewIssue[];
  checkedAt: string;
  retryCount: number;
  dimensions: {
    budget: "pass" | "warning" | "error";
    time: "pass" | "warning" | "error";
    safety: "pass" | "warning" | "error";
    education: "pass" | "warning" | "error";
    completeness: "pass" | "warning" | "error";
  };
}

export interface ChatActionButton {
  id: string;
  label: string;
  action: string;
  payload?: Record<string, unknown>;
  variant?: "primary" | "secondary" | "outline";
}

export interface ChatMessage {
  id: string;
  role: "user" | "assistant" | "system";
  content: string;
  /** 随消息附带的截图/图片展示缩略图（data:image/...），供聊天气泡与历史记录回显 */
  images?: string[];
  createdAt: string;
  step?: StepId;
  actionButtons?: ChatActionButton[];
  cardInfo?: {
    title: string;
    badge: string;
    highlights: string[];
  };
}

export interface ToolCallLog {
  id: string;
  tool: string;
  input: Record<string, unknown>;
  output: unknown;
  durationMs: number;
  status: "success" | "error" | "running";
  timestamp: string;
}

export interface ReasoningRound {
  round: number;
  thought: string;
  action?: string;
  actionInput?: Record<string, unknown>;
  observation?: string;
  isFinal?: boolean;
}

export interface ReasoningTrace {
  id: string;
  step: StepId;
  task: string;
  rounds: ReasoningRound[];
  summary: string;
  createdAt: string;
}

export interface MemoryItem {
  id: string;
  scope: "long" | "short" | "working";
  key: string;
  label: string;
  value: unknown;
  sourceProjectId?: string;
  sourceProjectName?: string;
  updatedAt: string;
}

export interface ReflectionLog {
  id: string;
  step: StepId;
  artifactType: string;
  score: number;
  passed: boolean;
  summary: string;
  issues: ReviewIssue[];
  timestamp: string;
}

export type ExportDocFormat = "docx" | "pptx" | "pdf" | "md";

export type PageLayoutMode = "landscape_16_9" | "portrait_a4" | "portrait_a5";

export interface ExportPreferences {
  proposalFormats: ExportDocFormat[];
  handbookFormats: ExportDocFormat[];
  proposalPageLayout?: PageLayoutMode;
  handbookPageLayout?: PageLayoutMode;
  proposalPageCount?: number; // 0 或 undefined 表示智能自适应，>0 表示严格规定总页数
  handbookPageCount?: number; // 0 或 undefined 表示智能自适应，>0 表示严格规定总页数
  proposalReferenceIds?: string[];
  handbookReferenceIds?: string[];
  /** 用户在对话框主动要求大模型引导修改后的方案 PPT 结构覆写规则；为空时后台严格执行写死的四段式结构 */
  proposalStructureOverride?: string;
  proposalStructureOverrideUpdatedAt?: string;
}

export function effectiveTheme(form: Pick<IntakeForm, "courseTheme" | "customTheme">): string {
  return (form.courseTheme === "其它" ? form.customTheme : form.courseTheme)?.trim() || "";
}

export interface Project {
  id: string;
  name: string;
  status: "draft" | "in_progress" | "completed" | "archived";
  currentStep: StepId;
  stepStatuses: Record<StepId, StepStatus>;
  form: IntakeForm;
  missingFields: string[];
  plan: PlanChecklist | null;
  resources: ResourceSelection | null;
  budget: BudgetSheet | null;
  proposal: StudyDocument | null;
  handbooks: {
    student?: StudyDocument;
    teacher?: StudyDocument;
    selectedMode?: "student" | "teacher" | "both" | "none";
  };
  exportPreferences?: ExportPreferences;
  /** 用户在对话框中明确提出的指令与修改要求（全局贯穿 Step2~Step5 及 WorkBuddy 生成，最高优先级执行） */
  userDirectives?: string[];
  /** 对话中给出但预算表尚未生成、待自动应用的分项单价（生成预算表时写入对应行后清空） */
  pendingPriceQuotes?: Array<{ category: string; unitPrice: number }>;
  /** 对话中给出但预算表尚未生成、待自动应用的数量指令 */
  pendingQuantityAdjustments?: Array<{ category: string; quantity: number; unit?: string | null; quantityBasis?: BudgetItem["quantityBasis"]; multiplier?: number }>;
  /** 对话中指定但供应商库尚未生成、待自动应用的供应商选用指令 */
  pendingSupplierDirectives?: Array<{ category: string; supplierName: string }>;
  review: ReviewReport | null;
  messages: ChatMessage[];
  reasoningTraces: ReasoningTrace[];
  toolLogs: ToolCallLog[];
  reflectionLogs: ReflectionLog[];
  createdAt: string;
  updatedAt: string;
}

export interface AppSettings {
  baseUrl: string;
  apiKey: string;
  model: string;
  // 备用大模型容灾通道（主通道限流/超时/5xx 时自动无感 Failover）
  fallbackBaseUrl?: string;
  fallbackApiKey?: string;
  fallbackModel?: string;
  orgName: string;
  orgLogo: string;
  orgQualification: string;
  orgStyle: string;
  contactPhone: string;
  dataSource: "live" | "http";
  supplierApiBase: string;
  kbApiBase: string;
  apiToken: string;
  primaryRatio: number;
  middleRatio: number;
  maxDailyHoursPrimary: number;
  maxDailyHoursMiddle: number;
  // 外部真实研学知识库（rag.dntai.online PageIndex + LLM Wiki）
  ragBaseUrl?: string;
  ragApiToken?: string;
  // 外部真实环境工具（和风天气 QWeather + 高德地图 Web服务 AMap）
  qweatherApiHost?: string;
  qweatherApiKey?: string;
  amapApiKey?: string;
  // AI 视觉生图与 PPT 视觉重塑引擎（gpt-image-2.6）
  imageGenEnabled?: boolean;
  imageGenBaseUrl?: string;
  imageGenApiKey?: string;
  imageGenModel?: string;
  // WorkBuddy 企业版 WMA 与主动派发配置
  workBuddyDispatchMode?: "enterprise_wma" | "task_queue" | "cli" | "webhook";
  wmaBaseUrl?: string;
  wmaEnterpriseId?: string;
  wmaAgentId?: string;
  wmaVersionId?: string;
  wmaApiKey?: string;
  wmaChatProtocol?: "auto" | "openai_chat" | "wma_messages";
  wmaChatPath?: string;
  workBuddyWebhookUrl?: string;
  workBuddyWebhookToken?: string;
  workBuddyCliCommand?: string;
  workBuddyCliArgsTemplate?: string;
  workBuddyCliModel?: string;
}

export interface KnowledgeEntry {
  id: string;
  title: string;
  type: "课标" | "课程案例" | "安全规范" | "政策" | "历史方案" | "目的地资料";
  grades: string[];
  tags: string[];
  content: string;
  source: string;
  metadata?: Record<string, unknown>;
}

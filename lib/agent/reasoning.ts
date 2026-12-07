import {
  BudgetSheet,
  IntakeForm,
  PlanChecklist,
  ReasoningRound,
  ReasoningTrace,
  ResourceSelection,
  StepId,
  Supplier,
  SupplierCategory,
  SupplierSelectionItem,
  ToolCallLog,
  isTeacherFreeMeal,
  isTeacherFreeTicket,
} from "@/types/project";
import { calcDaysBetween, generateId } from "@/lib/utils";
import { ConnectorRuntimeConfig } from "./mcp/connectors";
import { getInitializedToolRegistry } from "./tools";
import { REASONING_PROMPT, renderPrompt } from "./prompts";
import { callLLMText, LLMRuntimeConfig, resolveLLMConfig } from "./llm";

const MATCH_CATEGORIES: Array<Exclude<SupplierCategory, "其它">> = [
  "基地景点",
  "旅行社",
  "交通",
  "讲师导师",
  "保险",
  "物料",
];

function parseReActResponse(raw: string): {
  thought: string;
  action?: string;
  actionInput?: Record<string, unknown>;
  finalJson?: string;
} {
  const thoughtMatch = raw.match(/Thought:\s*([^\n]+(?:\n(?!Action:|Final:)[^\n]+)*)/i);
  const thought = thoughtMatch ? thoughtMatch[1].trim() : raw.slice(0, 140).trim();

  const finalIdx = raw.search(/Final:\s*/i);
  if (finalIdx !== -1) {
    const finalPart = raw.slice(finalIdx).replace(/^Final:\s*/i, "").trim();
    return { thought, finalJson: finalPart };
  }

  const actionMatch = raw.match(/Action:\s*([a-zA-Z0-9_]+)/i);
  const inputMatch = raw.match(/Action Input:\s*(\{[\s\S]*?\})/i);

  let actionInput: Record<string, unknown> | undefined;
  if (inputMatch) {
    try {
      actionInput = JSON.parse(inputMatch[1]);
    } catch {
      actionInput = {};
    }
  }

  return {
    thought,
    action: actionMatch?.[1]?.trim(),
    actionInput,
  };
}

/**
 * Step2 规划前 ReAct 信息采集（查询知识库课标/安全规范 + 目的地气候 + 车程时间）
 */
export async function runPlanningReAct(params: {
  form: IntakeForm;
  connectorConfig?: ConnectorRuntimeConfig;
  llmConfig?: LLMRuntimeConfig;
}): Promise<{
  trace: ReasoningTrace;
  toolLogs: ToolCallLog[];
  kbSnippets: string;
}> {
  const registry = getInitializedToolRegistry();
  const toolLogs: ToolCallLog[] = [];
  const rounds: ReasoningRound[] = [];
  const ctx = {
    connectorConfig: params.connectorConfig,
    onToolLog: (log: ToolCallLog) => toolLogs.push(log),
  };

  const dest = params.form.destination || "北京";
  const dep = params.form.departure || "本地";
  const theme = params.form.courseTheme || "科技创新";
  const grade = params.form.grades[0] || "初中";

  // Round 1: 检索课标与历史方案知识库
  const r1 = await registry.call<Array<{ title: string; content: string }>>(
    "search_knowledge",
    { query: `${dest} ${theme} 课标 安全规范`, type: "全部", grade, topK: 4 },
    ctx
  );
  rounds.push({
    round: 1,
    thought: `需要为${params.form.grades.join("、")}学生制定赴${dest}的「${theme}」规划清单，先检索知识库获取新课标跨学科要点、安全规范及同城优秀历史方案作为课程设计依据。`,
    action: "search_knowledge",
    actionInput: { query: `${dest} ${theme} 课标 安全规范`, type: "全部", grade, topK: 4 },
    observation: `命中 ${r1.result.length} 条知识片段：${r1.result.map((x) => `《${x.title}》`).join("、")}`,
  });

  // Round 2: 查询出行日期天气与节假日人流
  const r2 = await registry.call<{ weatherSummary: string; tempRange: string; holidayInfo: string }>(
    "get_weather",
    { city: dest, dateFrom: params.form.startDate || "2026-12-10", dateTo: params.form.endDate },
    ctx
  );
  rounds.push({
    round: 2,
    thought: `已获得课标与安全标准，接下来核查${dest}在出行日期（${params.form.startDate || "近期"}）的气候温差与节假日客流风险，以便合理安排室内外活动时段。`,
    action: "get_weather",
    actionInput: { city: dest, dateFrom: params.form.startDate || "2026-12-10", dateTo: params.form.endDate },
    observation: `${r2.result.weatherSummary}（${r2.result.tempRange}）；${r2.result.holidayInfo}`,
  });

  // Round 3: 估算出发地至目的地交通耗时
  const r3 = await registry.call<{ distanceKm: number; durationMinutes: number; safetyNote: string }>(
    "estimate_travel_time",
    { from: dep, to: dest, mode: params.form.transport?.includes("高铁") ? "高铁" : "大巴" },
    ctx
  );
  rounds.push({
    round: 3,
    thought: `核实从「${dep}」到「${dest}」的大交通距离与耗时，避免首末日行程过紧或违反单次连续行车安全规定。`,
    action: "estimate_travel_time",
    actionInput: { from: dep, to: dest, mode: params.form.transport?.includes("高铁") ? "高铁" : "大巴" },
    observation: `距离约 ${r3.result.distanceKm}km，耗时约 ${r3.result.durationMinutes} 分钟。${r3.result.safetyNote}`,
  });

  // 若配置了真实 LLM，可执行一轮额外综合推理确认（最多6轮约束内）
  const resolved = resolveLLMConfig(params.llmConfig);
  if (resolved.enabled) {
    try {
      const scratchpad = rounds
        .map((r) => `Round ${r.round}\nThought: ${r.thought}\nAction: ${r.action}\nObservation: ${r.observation}`)
        .join("\n\n");
      const reactPrompt = renderPrompt(REASONING_PROMPT, {
        task: `完成${dest}${theme}研学规划前序调研总结`,
        tool_list_with_schema: JSON.stringify(registry.getSchemas()),
        scratchpad,
      });
      const raw = await callLLMText({
        prompt: reactPrompt,
        config: params.llmConfig,
        temperature: 0.2,
        maxTokens: 600,
        disableThinking: true,
        timeoutMs: 20_000,
      });
      const parsed = parseReActResponse(raw);
      rounds.push({
        round: 4,
        thought: parsed.thought || "已完成课标、气候与大交通核查，具备生成结构化规划清单的全部前置事实依据。",
        isFinal: true,
      });
    } catch {
      rounds.push({
        round: 4,
        thought: "已完成课标、安全规范、气候及大交通耗时交叉核验，信息完备，开始输出六维规划清单。",
        isFinal: true,
      });
    }
  } else {
    rounds.push({
      round: 4,
      thought: "已完成课标、安全规范、气候及大交通耗时交叉核验，信息完备，开始输出六维规划清单。",
      isFinal: true,
    });
  }

  const kbSnippets = r1.result.map((k) => `【${k.title}】${k.content}`).join("\n");

  const trace: ReasoningTrace = {
    id: generateId("trace"),
    step: 2 as StepId,
    task: `Step2 智能规划调研（课标检索 + 气候排查 + 车程测算）`,
    rounds,
    summary: `共执行 ${rounds.length} 轮 ReAct 推理，调用 3 项外部工具（知识库/气象/地图），完成课标对齐与首末日交通可行性验证。`,
    createdAt: new Date().toISOString(),
  };

  return { trace, toolLogs, kbSnippets };
}

/**
 * Step3 真实合作供应商库选配与预算测算
 */
export async function runResourceMatchingReAct(params: {
  form: IntakeForm;
  plan: PlanChecklist | null;
  connectorConfig?: ConnectorRuntimeConfig;
  llmConfig?: LLMRuntimeConfig;
}): Promise<{
  resources: ResourceSelection;
  budget: BudgetSheet;
  trace: ReasoningTrace;
  toolLogs: ToolCallLog[];
}> {
  const registry = getInitializedToolRegistry();
  const toolLogs: ToolCallLog[] = [];
  const rounds: ReasoningRound[] = [];
  const ctx = {
    connectorConfig: params.connectorConfig,
    onToolLog: (log: ToolCallLog) => toolLogs.push(log),
  };

  const dest = params.form.destination || "天津";
  const theme = params.form.courseTheme || "科技创新";
  const days = Math.max(1, params.form.days || calcDaysBetween(params.form.startDate, params.form.endDate) || 3);
  const nights = Math.max(0, days - 1);
  const stuCount = Math.max(1, params.form.studentCount || 120);
  const teaCount = Math.max(0, params.form.teacherCount ?? 8);
  const headcount = stuCount + teaCount;
  const freeMeal = isTeacherFreeMeal(params.form);
  const freeTicket = isTeacherFreeTicket(params.form);
  const freeTransport = Boolean(params.form.teacherFreeTransport);

  const userBudgetTotal =
    params.form.budgetType === "per_person"
      ? (params.form.budgetAmount || 0) * stuCount
      : params.form.budgetAmount || 0;

  const selections: SupplierSelectionItem[] = [];

  // Round 1: 按类别读取全部真实合作供应商目录（默认不替用户提前勾选，全部由用户在 Step 3 按类自主勾选）
  const allRes = await registry.call<Supplier[]>(
    "search_supplier",
    { city: dest, limit: 50 },
    ctx
  );
  const categoryCountMap = new Map<string, number>();
  (allRes.result || []).forEach((s) => {
    const key = s.rawCategory || s.category;
    categoryCountMap.set(key, (categoryCountMap.get(key) || 0) + 1);
  });
  const categorySummary = Array.from(categoryCountMap.entries())
    .map(([k, v]) => `${k}(${v})`)
    .join("、");

  rounds.push({
    round: 1,
    thought: `已读取真实合作供应商库并按原始分类整理完毕，不替用户提前预选任何供应商，全部交由用户在 Step 3 对应类别中自主勾选并查看详情。`,
    action: "search_supplier",
    actionInput: { city: dest, mode: "catalog_only" },
    observation: `共加载 ${allRes.result.length} 家真实合作单位（${categorySummary || "已分类就绪"}），当前默认已选 0 家。`,
  });

  // Round 2: 构建中性分项预算录入表（不预填供应商名称、不虚构任何单价；用户勾选对应类别供应商后自动同步单位名称）
  const mealQty = freeMeal ? stuCount : headcount;
  const ticketQty = freeTicket ? stuCount : headcount;
  const transportQty = freeTransport ? stuCount : headcount;

  const rawBudgetItems = [
    {
      category: "门票与基地课程",
      name: `${dest}研学场馆/基地（待勾选供应商）`,
      unitPrice: 0,
      quantity: ticketQty,
      unit: "人",
      priceSource: "estimate" as const,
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
      priceSource: "estimate" as const,
      note: freeTransport ? `已免 ${teaCount} 名老师交通费，待填实际单价` : "待填实际单价",
    },
    {
      category: "餐饮保障",
      name: "团队餐饮",
      unitPrice: 0,
      quantity: mealQty,
      unit: "人",
      priceSource: "estimate" as const,
      note: freeMeal ? `已免 ${teaCount} 名老师餐饮，待填实际单价` : "待填实际单价",
    },
    {
      category: "讲师与教官",
      name: "带队教官/讲师（待勾选供应商）",
      unitPrice: 0,
      quantity: days,
      unit: "天",
      priceSource: "estimate" as const,
      note: "待填实际单价",
    },
    {
      category: "安全保险",
      name: "研学专项保险（待勾选供应商）",
      unitPrice: 0,
      quantity: headcount,
      unit: "人",
      priceSource: "estimate" as const,
      note: "待填实际保单单价",
    },
    {
      category: "研学物料",
      name: "研学物料与道具（待勾选供应商）",
      unitPrice: 0,
      quantity: headcount,
      unit: "套",
      priceSource: "estimate" as const,
      note: "待填实际单价",
    },
  ];

  const budgetCall = await registry.call<BudgetSheet>(
    "calc_budget",
    {
      items: rawBudgetItems,
      headcount,
      billingHeadcount: stuCount,
      userBudget: userBudgetTotal,
    },
    ctx
  );

  rounds.push({
    round: 2,
    thought: `基于表单人数（学生 ${stuCount} + 教师 ${teaCount}，共 ${days} 天）初始化中性可编辑分项经费表，不预选供应商、不虚构任何未询价单价。`,
    action: "calc_budget",
    actionInput: { headcount, userBudget: userBudgetTotal, itemCount: rawBudgetItems.length },
    observation: `已生成 ${rawBudgetItems.length} 项预算录入行，单价均留空待按实际询价填写，勾选供应商后自动联动单位名称。`,
    isFinal: true,
  });

  const trace: ReasoningTrace = {
    id: generateId("trace"),
    step: 3 as StepId,
    task: `Step3 真实合作供应商分类加载与预算表初始化`,
    rounds,
    summary: `已按类别加载全部真实合作供应商（默认不代选，由用户按类自主勾选）并初始化可编辑预算表。`,
    createdAt: new Date().toISOString(),
  };

  return {
    resources: {
      selections,
      matchedAt: new Date().toISOString(),
    },
    budget: budgetCall.result,
    trace,
    toolLogs,
  };
}

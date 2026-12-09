import { z } from "zod";
import {
  BudgetSheet,
  IntakeForm,
  PlanChecklist,
  ReasoningRound,
  ReasoningTrace,
  ResourceSelection,
  StepId,
  Supplier,
  SupplierSelectionItem,
  ToolCallLog,
  isTeacherFreeMeal,
  isTeacherFreeTicket,
} from "@/types/project";
import { calcDaysBetween, generateId } from "@/lib/utils";
import {
  ConnectorRuntimeConfig,
  isAmapConfigured,
  isQWeatherConfigured,
  TravelEstimate,
  WeatherInfo,
} from "./mcp/connectors";
import { getInitializedToolRegistry } from "./tools";
import {
  callLLMJson,
  callLLMToolStep,
  LLMRuntimeConfig,
  OpenAIToolSchema,
  resolveLLMConfigCandidates,
  ToolChatMessage,
} from "./llm";

const MAX_REACT_ROUNDS = 6;

const JsonReActStepSchema = z.object({
  thought: z.string(),
  action: z.enum(["search_knowledge", "search_supplier", "get_weather", "estimate_travel_time", "finish"]),
  actionInput: z.record(z.unknown()).optional(),
  finalSummary: z.string().optional(),
});

function summarizeToolObservation(toolName: string, result: unknown): {
  observation: string;
  snippet: string;
} {
  if (toolName === "search_knowledge" && Array.isArray(result)) {
    const hits = result as Array<{ title?: string; content?: string }>;
    if (hits.length === 0) {
      return {
        observation: "研学智库未命中直接相关资料，后续仅依据真实表单与对话约束规划。",
        snippet: "",
      };
    }
    return {
      observation: `命中 ${hits.length} 条研学智库资料：${hits.map((h) => `《${h.title || "资料"}》`).join("、")}`,
      snippet: hits.map((h) => `【研学智库 · ${h.title || "资料"}】${(h.content || "").slice(0, 600)}`).join("\n"),
    };
  }

  if (toolName === "search_supplier" && Array.isArray(result)) {
    const sups = result as Supplier[];
    if (sups.length === 0) {
      return {
        observation: "真实合作单位库中暂无与当前条件直接匹配的记录，规划将保持中性场馆表述，绝不虚构场馆名。",
        snippet: "",
      };
    }
    const preview = sups
      .slice(0, 5)
      .map((s) => `${s.alias || s.name}（${s.rawCategory || s.category}/${s.city}）`)
      .join("、");
    return {
      observation: `检索到 ${sups.length} 家真实合作候选单位：${preview}（实际选用由用户在 Step 3 勾选确认）。`,
      snippet: `【真实合作单位库摸排参考】共命中 ${sups.length} 家：${preview}`,
    };
  }

  if (toolName === "get_weather" && result && typeof result === "object") {
    const w = result as WeatherInfo;
    const obs = `${w.weatherSummary}（温度：${w.tempRange}）；节假日：${w.holidayInfo}${
      w.warnings?.length ? `；官方预警：${w.warnings.join("、")}` : ""
    }`;
    return {
      observation: obs,
      snippet: `【实时气象与节假日核查 · ${w.source}】${obs}${
        w.studyTourTips?.length ? `；安全提示：${w.studyTourTips.join("；")}` : ""
      }`,
    };
  }

  if (toolName === "estimate_travel_time" && result && typeof result === "object") {
    const m = result as TravelEstimate;
    const obs = `${m.fromFormatted} → ${m.toFormatted}（${m.mode}）：公路约 ${m.distanceKm}km${
      m.durationMinutes !== null ? `，实测约 ${m.durationMinutes} 分钟` : ""
    }${m.tollsYuan ? `，高速费约 ${m.tollsYuan} 元` : ""}。${m.safetyNote}`;
    return {
      observation: obs,
      snippet: `【高德实时路程核查 · ${m.source}】${obs}`,
    };
  }

  const fallback = JSON.stringify(result).slice(0, 320);
  return { observation: fallback, snippet: "" };
}

/**
 * Step2 规划前动态 ReAct 自主调研循环：
 * - 优先使用 OpenAI 原生 Function Calling (`tools / tool_calls`)，由大模型按真实项目条件自主决定调用哪些真实工具；
 * - 若当前模型网关不支持原生 `tools`（如 ZeroCode 网关），无缝切至 JSON 动作规划动态循环（仍由大模型每轮自主决策工具与参数）；
 * - 严格最多 6 轮、自动去重相同入参、零模拟工具与零假结论兜底。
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
  const candidates = resolveLLMConfigCandidates(params.llmConfig);
  if (candidates.length === 0) {
    throw new Error("未配置可用的大模型 API Key，无法执行智能规划推理，请在右上角「设置」或 .env.local 中配置后重试。");
  }

  const registry = getInitializedToolRegistry();
  const toolLogs: ToolCallLog[] = [];
  const rounds: ReasoningRound[] = [];
  const collectedSnippets: string[] = [];
  const calledSignatures = new Set<string>();

  const ctx = {
    connectorConfig: params.connectorConfig,
    onToolLog: (log: ToolCallLog) => toolLogs.push(log),
  };

  // 只向模型暴露当前真正已配置就绪的规划调研工具（绝不暴露未配置工具或假工具）
  const planningToolNames = new Set<string>(["search_knowledge", "search_supplier"]);
  if (isQWeatherConfigured(params.connectorConfig)) {
    planningToolNames.add("get_weather");
  }
  if (isAmapConfigured(params.connectorConfig)) {
    planningToolNames.add("estimate_travel_time");
  }

  const activeSchemas = registry.getSchemas().filter((s) => planningToolNames.has(s.name));
  const openAITools: OpenAIToolSchema[] = activeSchemas.map((s) => ({
    type: "function",
    function: {
      name: s.name,
      description: s.description,
      parameters: s.parameters,
    },
  }));

  const formSummary = JSON.stringify(
    {
      schoolName: params.form.schoolName,
      grades: params.form.grades,
      studentCount: params.form.studentCount,
      teacherCount: params.form.teacherCount,
      departure: params.form.departure,
      destination: params.form.destination,
      startDate: params.form.startDate,
      endDate: params.form.endDate,
      days: params.form.days,
      courseTheme: params.form.courseTheme === "其它" ? params.form.customTheme : params.form.courseTheme,
      transport: params.form.transport,
      budgetType: params.form.budgetType,
      budgetAmount: params.form.budgetAmount,
    },
    null,
    2
  );

  const executeToolSafely = async (
    toolName: string,
    args: Record<string, unknown>
  ): Promise<{ observation: string; ok: boolean }> => {
    if (!planningToolNames.has(toolName)) {
      return {
        ok: false,
        observation: `工具「${toolName}」当前未启用或未配置 Key，请选择可用工具列表中的工具或直接收敛总结。`,
      };
    }

    const sig = `${toolName}::${JSON.stringify(args)}`;
    if (calledSignatures.has(sig)) {
      return {
        ok: false,
        observation: `已使用相同参数调用过「${toolName}」，无需重复调用，请换用其他工具或直接输出最终调研结论。`,
      };
    }
    calledSignatures.add(sig);

    try {
      const { result } = await registry.call(toolName, args, ctx);
      const { observation, snippet } = summarizeToolObservation(toolName, result);
      if (snippet) collectedSnippets.push(snippet);
      return { ok: true, observation };
    } catch (err: unknown) {
      const msg = err instanceof Error ? err.message : String(err);
      return {
        ok: false,
        observation: `工具「${toolName}」执行失败（${msg}），未编造任何离线替代数据。`,
      };
    }
  };

  let modeLabel = "原生 Function Calling";
  let usedNativeTools = true;

  // ==================== 通道 A：原生 OpenAI Function Calling 动态循环 ====================
  const chatMessages: ToolChatMessage[] = [
    {
      role: "system",
      content:
        "你是研学旅行智能规划总策划的 ReAct 前置调研引擎。你必须根据项目表单自主判断需要调用哪些真实工具收集事实依据（如课标案例、真实合作单位、目的地真实天气预警、出发地至目的地真实车程）。\n规则：\n1. 只调用对当前项目确实有帮助的工具（例如出发地或目的地缺失时不要强行查车程；已获取足够事实后立刻收敛输出最终中文调研总结，不要凑轮数）。\n2. 严禁虚构任何场馆、温度、车程或供应商信息。\n3. 最多执行 6 轮。",
    },
    {
      role: "user",
      content: `请针对以下真实研学项目需求完成前置调研，收集完必要事实后给出精炼的调研结论：\n${formSummary}`,
    },
  ];

  for (let step = 0; step < MAX_REACT_ROUNDS; step++) {
    try {
      const outcome = await callLLMToolStep({
        messages: chatMessages,
        tools: openAITools,
        config: params.llmConfig,
        temperature: 0.2,
        maxTokens: 1200,
        timeoutMs: 30_000,
      });

      if (outcome.kind === "final") {
        rounds.push({
          round: rounds.length + 1,
          thought: outcome.content || "已完成全部必要真实工具调研，信息完备，可进入结构化规划清单生成。",
          isFinal: true,
        });
        break;
      }

      chatMessages.push(outcome.rawAssistantMessage);

      for (const tc of outcome.toolCalls) {
        if (rounds.length >= MAX_REACT_ROUNDS - 1) break;
        const { observation } = await executeToolSafely(tc.name, tc.argumentsParsed);
        rounds.push({
          round: rounds.length + 1,
          thought: outcome.thought || `自主决策调用真实工具「${tc.name}」收集规划事实依据。`,
          action: tc.name,
          actionInput: tc.argumentsParsed,
          observation,
        });
        chatMessages.push({
          role: "tool",
          tool_call_id: tc.id,
          name: tc.name,
          content: observation,
        });
      }

      if (rounds.length >= MAX_REACT_ROUNDS - 1) {
        chatMessages.push({
          role: "user",
          content: "已达到最大调研轮次，请立即基于以上真实工具返回结果输出简明最终调研总结（不要再调用工具）。",
        });
      }
    } catch (err: unknown) {
      const msg = err instanceof Error ? err.message : String(err);
      if (msg === "NATIVE_TOOLS_UNSUPPORTED" && step === 0) {
        usedNativeTools = false;
        break;
      }
      throw new Error(`大模型动态 ReAct 推理失败：${msg}`);
    }
  }

  // ==================== 通道 B：JSON 动作规划动态循环（兼容不支持原生 tools 的网关） ====================
  if (!usedNativeTools) {
    modeLabel = "JSON 动态 ReAct";
    const allowedActionNames = Array.from(planningToolNames);
    const scratchpadLines: string[] = [];

    for (let step = 0; step < MAX_REACT_ROUNDS; step++) {
      const isLastRound = step === MAX_REACT_ROUNDS - 1;
      const prompt = `你是研学旅行智能规划总策划的动态 ReAct 调研引擎。请根据项目真实表单和已有工具观察结果，自主决定下一步是调用某个真实工具，还是信息已充分直接结束（action="finish"）。

## 当前项目真实表单
${formSummary}

## 本轮可用真实工具（仅能从以下列表选择，或选 "finish" 结束调研）
${JSON.stringify(activeSchemas, null, 2)}

## 已有调研轨迹
${scratchpadLines.length > 0 ? scratchpadLines.join("\n\n") : "（尚未调用工具，请优先根据项目需要选择最关键的真实工具开始调研）"}

## 严格执行规则
1. ${
        isLastRound
          ? '本轮为最后一轮，必须输出 action="finish" 并在 finalSummary 中汇总全部真实调研结论。'
          : `自主决策是否需要调用 ${allowedActionNames.join(" / ")}；建议按需覆盖研学智库、合作单位、${
              planningToolNames.has("get_weather") ? "真实天气预警、" : ""
            }${planningToolNames.has("estimate_travel_time") ? "真实高德车程" : ""}后立即选 "finish" 收敛。`
      }
2. 不要重复调用相同工具与相同参数。
3. 严格只输出单个合法 JSON 对象：
{
  "thought": "本轮思考推理（简明中文）",
  "action": "${allowedActionNames.join("|")}|finish",
  "actionInput": { ...调用工具时的入参对象，action为finish时省略 },
  "finalSummary": "仅当 action 为 finish 时填写最终调研结论"
}`;

      const decision = await callLLMJson({
        prompt,
        schema: JsonReActStepSchema,
        config: params.llmConfig,
        maxTokens: 900,
        disableThinking: true,
      });

      if (decision.action === "finish" || isLastRound) {
        rounds.push({
          round: rounds.length + 1,
          thought: (decision.finalSummary || decision.thought || "").trim() || "已完成全部必要真实工具调研。",
          isFinal: true,
        });
        break;
      }

      const args = (decision.actionInput || {}) as Record<string, unknown>;
      const { observation } = await executeToolSafely(decision.action, args);
      rounds.push({
        round: rounds.length + 1,
        thought: decision.thought,
        action: decision.action,
        actionInput: args,
        observation,
      });
      scratchpadLines.push(
        `Round ${rounds.length}\nThought: ${decision.thought}\nAction: ${decision.action}\nAction Input: ${JSON.stringify(
          args
        )}\nObservation: ${observation}`
      );
    }
  }

  // 若循环结束尚未写入 isFinal 结论，补充真实汇总
  if (!rounds.some((r) => r.isFinal)) {
    rounds.push({
      round: rounds.length + 1,
      thought: `已完成 ${toolLogs.length} 次真实外部工具核验，即将基于收集到的真实事实生成规划清单。`,
      isFinal: true,
    });
  }

  const usedToolNames = Array.from(new Set(toolLogs.map((t) => t.tool)));
  const trace: ReasoningTrace = {
    id: generateId("trace"),
    step: 2 as StepId,
    task: `Step2 动态 ReAct 自主调研（${modeLabel}）`,
    rounds,
    summary: `通过${modeLabel}自主执行 ${rounds.length} 轮推理，动态调用 ${toolLogs.length} 次真实工具（${
      usedToolNames.join(" / ") || "无"
    }）。`,
    createdAt: new Date().toISOString(),
  };

  return {
    trace,
    toolLogs,
    kbSnippets: collectedSnippets.join("\n"),
  };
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
  supplierCount: number;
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

  const dest = (params.form.destination || "").trim();
  const days = Math.max(1, params.form.days || calcDaysBetween(params.form.startDate, params.form.endDate) || 1);
  const nights = Math.max(0, days - 1);
  const stuCount = Math.max(0, params.form.studentCount || 0);
  const teaCount = Math.max(0, params.form.teacherCount || 0);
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
      name: `${dest || "目标"}研学场馆/基地（待勾选供应商）`,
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
            name: `${dest || "目的地"}住宿（${nights}晚）`,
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
    supplierCount: allRes.result.length,
    trace,
    toolLogs,
  };
}

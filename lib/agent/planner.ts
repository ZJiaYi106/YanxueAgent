import { z } from "zod";
import { ChatMessage, IntakeForm, PlanChecklist, Project, StepId, StepStatus } from "@/types/project";
import { PlannerLLMOutputSchema } from "@/types/schemas";
import { calcDaysBetween, generateId } from "@/lib/utils";
import { PLANNER_PROMPT, renderPrompt, SYSTEM_PROMPT } from "./prompts";
import { callLLMJson, LLMRuntimeConfig, resolveLLMConfig } from "./llm";

export interface PlannerTaskTreeNode {
  step: StepId;
  title: string;
  moduleTag: string;
  status: StepStatus;
  subtasks: Array<{ id: string; title: string; done: boolean }>;
}

export function buildPlannerTaskTree(project: Project): PlannerTaskTreeNode[] {
  const s = project.stepStatuses;
  return [
    {
      step: 1,
      title: "① 需求采集与完整性校验",
      moduleTag: "Goal + Working Memory",
      status: s[1],
      subtasks: [
        { id: "t1_1", title: "抽取学校主体、学段年级与师生人数", done: Boolean(project.form.schoolName && project.form.studentCount > 0) },
        { id: "t1_2", title: "确认出发地、目的地与起止日期", done: Boolean(project.form.destination && project.form.startDate && project.form.endDate) },
        { id: "t1_3", title: "锁定课程主线与经费预算标准", done: Boolean(project.form.courseTheme && project.form.budgetAmount > 0) },
      ],
    },
    {
      step: 2,
      title: "② 智能任务拆解与规划清单",
      moduleTag: "Planner + ReAct",
      status: s[2],
      subtasks: [
        { id: "t2_1", title: "三维研学目标（知识/方法/价值观）拆解", done: Boolean(project.plan?.objectives.length) },
        { id: "t2_2", title: "按日排布适龄行程与PBL课程模块", done: Boolean(project.plan?.itinerary.length && project.plan?.courseModules.length) },
        { id: "t2_3", title: "梳理采购资源需求与季节安全风险点", done: Boolean(project.plan?.resourceNeeds.length && project.plan?.risks.length) },
      ],
    },
    {
      step: 3,
      title: "③ 供应商匹配与预算测算",
      moduleTag: "Tool + MCP",
      status: s[3],
      subtasks: [
        { id: "t3_1", title: "从真实合作供应商库匹配基地/地接/大巴/教官/保险/物料", done: Boolean(project.resources?.selections.length) },
        { id: "t3_2", title: "核对收款账户、税号与供应商备注提醒", done: Boolean(project.resources?.selections.every((x) => Boolean(x.primary.bankAccount || x.primary.creditCode))) },
        { id: "t3_3", title: "录入实际报价并自动汇总预算表", done: Boolean(project.budget?.items.length) },
      ],
    },
    {
      step: 4,
      title: "④ 研学方案全章撰写与精修",
      moduleTag: "Agent Loop",
      status: s[4],
      subtasks: [
        { id: "t4_1", title: "撰写设计理念、三维目标与课标对应课程", done: Boolean(project.proposal?.sections.some((sec) => sec.key === "curriculum" && sec.content)) },
        { id: "t4_2", title: "输出分时段详细行程表与组织师资架构", done: Boolean(project.proposal?.sections.some((sec) => sec.key === "itinerary" && sec.content)) },
        { id: "t4_3", title: "编制安全应急预案、后勤保障与评价体系", done: Boolean(project.proposal?.sections.some((sec) => sec.key === "safety" && sec.content)) },
      ],
    },
    {
      step: 5,
      title: "⑤ 分角色研学手册编撰",
      moduleTag: "Agent Loop",
      status: s[5],
      subtasks: [
        { id: "t5_1", title: "学生版手册（探究任务单、观察记录、安全守则）", done: Boolean(project.handbooks.student) },
        { id: "t5_2", title: "教师带队版手册（15分钟颗粒度流程、点名与应急表）", done: Boolean(project.handbooks.teacher) },
      ],
    },
    {
      step: 6,
      title: "⑥ 反思质检审核与多格式交付",
      moduleTag: "Reflection + Long Memory",
      status: s[6],
      subtasks: [
        { id: "t6_1", title: "执行预算/时间/师生比/课标五维反思校验", done: Boolean(project.review) },
        { id: "t6_2", title: "导出 Word/PDF/Excel 交付包并沉淀长期记忆", done: project.status === "archived" || project.status === "completed" },
      ],
    },
  ];
}

function buildMockPlanChecklist(form: IntakeForm): PlanChecklist {
  const days = Math.max(1, form.days || calcDaysBetween(form.startDate, form.endDate) || 3);
  const dest = form.destination || "北京";
  const theme = form.courseTheme === "其它" ? form.customTheme || "综合实践" : form.courseTheme || "科技创新";
  const gradeStr = form.grades.join("、") || "初中";
  const isPrimary = gradeStr.includes("小学");
  const totalPeople = (form.studentCount || 120) + (form.teacherCount || 10);
  const busCount = Math.max(1, Math.ceil(totalPeople / 48));

  const spots: Array<{ spot: string; sub: string[]; link: string; act: string }> = [
    {
      spot: `${dest}${theme}主题展馆（具体场馆待确认）`,
      sub: ["科学", "物理", "综合实践"],
      link: "义务教育新课标跨学科主题学习：情境感知与科学/人文实证探究",
      act: `围绕${theme}主线开展主题展区导览观察与小组记录探究`,
    },
    {
      spot: `${dest}${theme}动手实践教室（具体场地待确认）`,
      sub: ["科学", "信息科技", "劳动"],
      link: "综合实践活动课程指导纲要：考察探究与设计制作",
      act: `分组完成${theme}动手实践/制作任务与现场数据记录`,
    },
    {
      spot: `${dest}研学主题报告厅/交流场地（待确认）`,
      sub: ["语文", "综合实践", "生涯规划"],
      link: "核心素养导向：科学视野拓展与团队表达分享",
      act: "开展专题讲座互动、小组复盘分享与结营展示交流",
    },
  ];

  const startBase = form.startDate ? new Date(form.startDate) : new Date();
  const itinerary = Array.from({ length: days }).map((_, idx) => {
    const d = new Date(startBase);
    d.setDate(d.getDate() + idx);
    const dateStr = d.toISOString().slice(0, 10);
    const dayNum = idx + 1;
    const spotA = spots[idx % spots.length];
    const spotB = spots[(idx + 1) % spots.length];

    if (dayNum === 1) {
      return {
        id: generateId("iti"),
        checked: true,
        day: 1,
        date: dateStr,
        theme: `启程奔赴${dest}·开营立项与初探${spotA.spot}`,
        morning: `从${form.departure || "学校"}集合安全点名出发（${form.transport || "高铁/国宾大巴"}），途中开展行前破冰与安全微课堂，抵达后营养午餐`,
        afternoon: `举行庄严开营授旗仪式 → 走进【${spotA.spot}】${spotA.act}`,
        evening: "入住封闭管理研学营地酒店，召开Day1小组复盘会，填写研学手册探究记录（21:30准时查寝熄灯）",
      };
    }
    if (dayNum === days) {
      return {
        id: generateId("iti"),
        checked: true,
        day: dayNum,
        date: dateStr,
        theme: `收官课题答辩·成果展演与平安返程`,
        morning: `前往【${spotA.spot}】完成收官主题探究，随后举行结营成果汇报答辩会，颁发优秀研学营员与小组证书`,
        afternoon: `享用结营营养餐，清点人数与行李，乘${form.transport || "专车/高铁"}平安返回${form.departure || "学校"}，完成家长交接签字`,
        evening: null,
      };
    }
    return {
      id: generateId("iti"),
      checked: true,
      day: dayNum,
      date: dateStr,
      theme: `深度探究·${spotA.spot}与${spotB.spot}跨学科实践`,
      morning: `前往【${spotA.spot}】开展沉浸式课程：${spotA.act}（有效研学时长3h）`,
      afternoon: `午休后前往【${spotB.spot}】开展分组实操：${spotB.act}（有效研学时长${isPrimary ? "2.5h" : "3.5h"}）`,
      evening: "主题研学工作坊：各小组整理实验测量数据与照片素材，打磨结营展示海报/PPT",
    };
  });

  const courseModules = spots.slice(0, Math.min(4, Math.max(2, days + 1))).map((sp, i) => ({
    id: generateId("mod"),
    checked: true,
    name: `模块${i + 1}：《${sp.spot}·${theme}探究课》`,
    subjects: sp.sub,
    curriculumLink: sp.link,
    durationMin: isPrimary ? 120 : 150,
    format: i % 2 === 0 ? "专家导学 + 小组实地测量探究" : "沉浸式工坊实操 + 课题汇报展示",
    output: i % 2 === 0 ? "《实地观测数据任务单》与思维导图" : "手作实物作品 + 小组研究微报告",
  }));

  return {
    summary: {
      title: `${form.schoolName || "示范学校"}赴${dest}「${theme}」${days}天${Math.max(0, days - 1)}晚研学实践规划`,
      positioning: `面向${gradeStr}学生（${form.studentCount}生+${form.teacherCount}师），以「${theme}」为核心主线，融合场馆实证探究、动手实验工作坊与团队课题汇报，实现“研有所思、学有所获、旅有所感、行有所成”。`,
      days,
    },
    objectives: [
      {
        id: generateId("obj"),
        checked: true,
        dimension: "知识与技能",
        content: `深入理解${dest}代表性场馆背后的${theme}核心原理与历史文化脉络，掌握跨学科观察测量、史料实证与结构化信息整理方法。`,
      },
      {
        id: generateId("obj"),
        checked: true,
        dimension: "过程与方法",
        content: `以${isPrimary ? "6-8人合作体验小组" : "PBL微课题研究小组"}为单位，经历“提出问题—实地采集—实验验证—结营答辩”完整探究闭环，每日有效研学时长严格控制在${isPrimary ? "6小时" : "7小时"}以内。`,
      },
      {
        id: generateId("obj"),
        checked: true,
        dimension: "情感态度价值观",
        content: `增强文化自信、科学精神与家国情怀，在集体食宿行中锤炼规则意识、安全自律意识与团队协作责任感。`,
      },
    ],
    itinerary,
    courseModules,
    resourceNeeds: [
      {
        id: generateId("res"),
        checked: true,
        category: "基地景点",
        requirement: `${dest}国家级/省级研学实践基地（具备${totalPeople}人同时接待能力及独立授课空间）`,
        quantity: `${Math.min(days + 1, 4)} 处核心基地`,
        priority: "必需",
      },
      {
        id: generateId("res"),
        checked: true,
        category: "住宿",
        requirement: days > 1 ? `${form.accommodation || "封闭管理研学营地/准四星标准双人间"}，避开一楼及顶楼，配窗户限位锁` : "当日往返无需住宿",
        quantity: days > 1 ? `约 ${Math.ceil(totalPeople / 2)} 间 × ${days - 1} 晚` : "0 间",
        priority: days > 1 ? "必需" : "建议",
      },
      {
        id: generateId("res"),
        checked: true,
        category: "交通",
        requirement: `省际/市际合规营运51座大巴（5年内新车、全座安全带报警、承运人责任险≥100万/座）${form.transport ? `，偏好：${form.transport}` : ""}`,
        quantity: `${busCount} 辆 × ${days} 天`,
        priority: "必需",
      },
      {
        id: generateId("res"),
        checked: true,
        category: "餐饮",
        requirement: `食品安全A级阳光厨房学生营养团餐（留样48h，禁冷荤四季豆${form.dietaryNeeds ? `，落实：${form.dietaryNeeds}` : ""}）`,
        quantity: `${totalPeople} 人 × ${days * 2 - 1} 正餐`,
        priority: "必需",
      },
      {
        id: generateId("res"),
        checked: true,
        category: "讲师导师",
        requirement: "人社部持证研学旅行指导师（主训导师1名 + 每车1名持红十字急救证随团导师）",
        quantity: `${busCount + 1} 名 × ${days} 天`,
        priority: "必需",
      },
      {
        id: generateId("res"),
        checked: true,
        category: "保险",
        requirement: "旅行社责任险 + 中小学生研学专项意外险（保额≥50万/人，含急性病与医疗0免赔）",
        quantity: `${totalPeople} 份 × ${days} 天`,
        priority: "必需",
      },
      {
        id: generateId("res"),
        checked: true,
        category: "物料",
        requirement: "全彩分学段《研学手册》、高辨识度分队帽/马甲、胸牌、营旗及随队AED医疗急救箱",
        quantity: `${totalPeople} 套`,
        priority: "建议",
      },
    ],
    risks: [
      {
        id: generateId("rsk"),
        checked: true,
        type: "交通安全与行车管控",
        description: `团队共 ${totalPeople} 人分乘 ${busCount} 辆车，上下车清点及高速通行存在分散与追尾风险`,
        mitigation: "实行“车长+带队教师+研学导师”双人三次点名制，连续行车不超2小时，全员系安全带，22:00后严禁行车。",
        level: "高",
      },
      {
        id: generateId("rsk"),
        checked: true,
        type: "场馆人流与走失风险",
        description: `${dest}核心文博场馆客流密集，个别学生可能因拍照或如厕掉队`,
        mitigation: "统一穿戴亮色研学马甲/棒球帽及应急联系胸卡，每10-15名学生编为1组绑定1名导师，如厕实行结伴等待制。",
        level: "高",
      },
      {
        id: generateId("rsk"),
        checked: true,
        type: "食品安全与特殊体质照护",
        description: `异地水土差异及${form.dietaryNeeds || "潜在食物过敏/清真忌口"}、${form.specialStudents || "晕车发热等突发身体不适"}`,
        mitigation: "行前收集全员健康筛查与过敏回执表，餐厅每餐留样125g冷藏48h，锁定各基地15分钟车程内三甲医院绿色通道。",
        level: "中",
      },
      {
        id: generateId("rsk"),
        checked: true,
        type: "天气突变与场馆闭馆",
        description: `${form.startDate || "出行期"}如遇强降雨、高温预警或周一博物馆例行闭馆将影响户外环节`,
        mitigation: "建立室内外A/B双备份场地预案（室内科技工坊替代户外考察），提前10天锁定场馆团队预约号。",
        level: "中",
      },
    ],
    pendingQuestions: [
      {
        id: generateId("pq"),
        checked: false,
        question: `大交通方式确认：从${form.departure || "出发地"}前往${dest}是否需要代订往返高铁二等座团体票，还是全程旅游大巴直达？`,
      },
      {
        id: generateId("pq"),
        checked: false,
        question: "开营/结营仪式是否邀请校领导致辞，是否需要定制专属校徽营旗与结营纪实跟拍视频？",
      },
      {
        id: generateId("pq"),
        checked: false,
        question: form.dietaryNeeds
          ? `已记录餐饮特殊要求「${form.dietaryNeeds}」，请确认具体涉及学生人数以便单独排桌。`
          : "班级中是否有清真饮食、严重食物过敏或需特殊照顾的特异体质学生名单？",
      },
    ],
  };
}

export async function generatePlanChecklist(params: {
  form: IntakeForm;
  kbSnippets: string;
  longTermMemory: string;
  userDirectives?: string[];
  config?: LLMRuntimeConfig;
}): Promise<PlanChecklist> {
  const resolved = resolveLLMConfig(params.config);
  if (resolved.enabled) {
    try {
      const directiveBlock =
        params.userDirectives && params.userDirectives.length > 0
          ? `\n\n## 用户在对话框中明确下达的最高优先级要求（必须 100% 严格照做，严禁擅自改动用户指定的时间与活动！）\n${params.userDirectives
              .map((d, i) => `${i + 1}. ${d}`)
              .join("\n")}`
          : "";
      const prompt =
        renderPrompt(PLANNER_PROMPT, {
          form_json: JSON.stringify(params.form, null, 2),
          kb_snippets: params.kbSnippets,
          long_term_memory: params.longTermMemory,
        }) + directiveBlock;
      const sys = renderPrompt(SYSTEM_PROMPT, {
        project_state: "planning",
        current_step: "Step 2 智能规划",
        working_memory: JSON.stringify(params.form),
        long_term_memory: params.longTermMemory || "无",
      });
      const llmPlan = await callLLMJson({
        prompt,
        system: sys,
        schema: PlannerLLMOutputSchema,
        config: params.config,
        maxTokens: 6144,
      });

      return {
        summary: llmPlan.summary,
        objectives: llmPlan.objectives.map((o) => ({ id: generateId("obj"), checked: true, ...o })),
        itinerary: llmPlan.itinerary.map((it) => ({ id: generateId("iti"), checked: true, ...it })),
        courseModules: llmPlan.courseModules.map((m) => ({ id: generateId("mod"), checked: true, ...m })),
        resourceNeeds: llmPlan.resourceNeeds.map((r) => ({ id: generateId("res"), checked: true, ...r })),
        risks: llmPlan.risks.map((rk) => ({ id: generateId("rsk"), checked: true, ...rk })),
        pendingQuestions: llmPlan.pendingQuestions.map((q) => ({ id: generateId("pq"), checked: false, question: q })),
      };
    } catch {
      // 回退智能生成
    }
  }

  return buildMockPlanChecklist(params.form);
}

const PlanPatchResultSchema = z.object({
  changeSummary: z.string(),
  effectiveDirective: z.string().optional(),
  summaryPatch: z
    .object({
      title: z.string().optional(),
      positioning: z.string().optional(),
    })
    .optional(),
  itineraryPatch: z
    .array(
      z.object({
        day: z.number(),
        date: z.string().optional(),
        theme: z.string().optional(),
        morning: z.string().optional(),
        afternoon: z.string().optional(),
        evening: z.string().nullable().optional(),
      })
    )
    .optional(),
  objectivesPatch: z
    .array(
      z.object({
        dimension: z.enum(["知识与技能", "过程与方法", "情感态度价值观"]),
        content: z.string(),
      })
    )
    .optional(),
  courseModulesPatch: z
    .array(
      z.object({
        name: z.string(),
        subjects: z.array(z.string()),
        curriculumLink: z.string(),
        durationMin: z.number(),
        format: z.string(),
        output: z.string(),
      })
    )
    .optional(),
  resourceNeedsPatch: z
    .array(
      z.object({
        category: z.enum(["基地景点", "旅行社", "住宿", "交通", "餐饮", "讲师导师", "保险", "物料", "其它"]),
        requirement: z.string(),
        quantity: z.string(),
        priority: z.enum(["必需", "建议"]),
      })
    )
    .optional(),
  risksPatch: z
    .array(
      z.object({
        type: z.string(),
        description: z.string(),
        mitigation: z.string(),
        level: z.enum(["高", "中", "低"]),
      })
    )
    .optional(),
  /** 用户答复「待与校方确认事项」时输出：questionFragment 为原问句的片段，answer 为校方答复内容 */
  pendingQuestionAnswersPatch: z
    .array(
      z.object({
        questionFragment: z.string(),
        answer: z.string(),
      })
    )
    .optional(),
});

/**
 * 使用真实大模型严格按用户在对话框中的指令（结合多轮上下文）精准修改规划清单：
 * - 100% 严格照做用户指定的时间点、活动顺序与地点，绝不擅自推翻或画蛇添足；
 * - 仅局部 patch 用户要求改的字段，其余未提及条目保持原样不变；
 * - 若大模型不可达，自动降级至本地无幻觉解析器。
 */
/** 应用确认事项答案到规划副本：fragment 匹配，命中即写入 answer+checked+highlighted。返回应用明细供 diff 回执 */
export function applyPendingQuestionAnswers(
  plan: PlanChecklist,
  answers: { questionFragment: string; answer: string }[]
): { plan: PlanChecklist; applied: { question: string; answer: string }[] } {
  const norm = (s: string) => s.replace(/[\s·・、，,。？?（）()「」【】]/g, "");
  const next: PlanChecklist = { ...plan, pendingQuestions: plan.pendingQuestions.map((q) => ({ ...q })) };
  const applied: { question: string; answer: string }[] = [];
  for (const qa of answers) {
    const frag = norm(qa.questionFragment || "");
    if (!frag || !qa.answer) continue;
    const idx = next.pendingQuestions.findIndex((q) => {
      const hay = norm(q.question);
      return hay.includes(frag) || (frag.length >= 4 && hay.includes(frag.slice(0, 6)));
    });
    if (idx >= 0) {
      next.pendingQuestions[idx] = {
        ...next.pendingQuestions[idx],
        answer: qa.answer,
        checked: true,
        highlighted: true,
      };
      applied.push({ question: next.pendingQuestions[idx].question, answer: qa.answer });
    }
  }
  return { plan: next, applied };
}

/** 轻量确认事项答复器：用户消息若包含对未确认事项的答案，逐条匹配输出。与表单抽取并行运行、互不依赖路由方向 */
export async function answerPendingQuestionsWithLLM(params: {
  plan: PlanChecklist;
  instruction: string;
  config?: LLMRuntimeConfig;
}): Promise<{ questionFragment: string; answer: string }[]> {
  const { plan, instruction, config } = params;
  const open = plan.pendingQuestions.filter((q) => !q.checked || !q.answer);
  if (open.length === 0) return [];
  const schema = z.object({
    answers: z.array(z.object({ questionFragment: z.string(), answer: z.string() })).optional(),
  });
  try {
    const result = await callLLMJson({
      prompt: `判断用户这句话是否在答复以下「待与校方确认事项」中的某几条（按意图判断，措辞不限——“校方答复…”“学校说…”“交通方式是…”等都算）。

## 待确认事项
${open.map((q, i) => `${i + 1}. ${q.question}`).join("\n")}

## 用户消息
${instruction}

## 输出规则
- 若答复了其中某些事项，输出 answers 数组：questionFragment 照抄被答复问句的关键片段，answer 提炼用户给出的答复原文。
- 若没有答复任何事项，输出空 answers 或省略。宁缺毋滥——不确定就不要匹配。
严格只输出合法 JSON：{ "answers": [{ "questionFragment": string, "answer": string }] }`,
      schema,
      config,
      maxTokens: 500,
    });
    return (result as { answers?: { questionFragment: string; answer: string }[] }).answers || [];
  } catch {
    return [];
  }
}

export async function applyPlanModificationWithLLM(params: {
  plan: PlanChecklist;
  form: IntakeForm;
  instruction: string;
  recentMessages?: ChatMessage[];
  config?: LLMRuntimeConfig;
}): Promise<{ updatedPlan: PlanChecklist; changeSummary: string; effectiveDirective: string }> {
  const { plan, form, instruction, recentMessages = [], config } = params;
  const resolved = resolveLLMConfig(config);

  const historyText = recentMessages
    .filter((m) => m.role === "user" || m.role === "assistant")
    .slice(-8)
    .map((m) => `${m.role === "user" ? "用户" : "助手"}：${m.content.slice(0, 500)}`)
    .join("\n");

  if (resolved.enabled) {
    try {
      const prompt = `你是精准的研学规划执行编辑。请**100% 严格按照用户在最新指令（以及最近对话中用户亲口说过的内容）的要求**，输出对当前规划清单的精准局部补丁 JSON。

## 绝对不可违背的执行铁律
1. **用户说什么就是什么，严禁画蛇添足、严禁反驳说教、严禁擅自修改用户定好的时间点/地点/活动！**
   - 例如用户说“早上7点集合，7:20出发，8点到达，8:15-9:15参观展览，9:15-12点自己动手做科技手工，12:00至12:30用餐，12:30-13:00休息，13-15点听科学家演讲+合影，15:10集合返程，15:50到达”，就必须把这些**精确时间点和活动原封不动写入**对应天的 morning（12:00 及之前）、afternoon（12:00 之后至 18:00）、evening（18:00 之后，没有则为 null），**绝对不许把 7:20 擅自改成 6:40，绝对不许把 15:50 擅自改成 17:20！**
2. **【零虚构场馆铁律】严禁编造或脑补任何用户未亲口说出的具体场馆/园区/博物馆/高校/企业名称！**
   - 例如用户只写了“8:00 到达、8:15-9:15 参观展览”，**绝对不允许**把“到达”擅自改成“抵达北京科技园”，**绝对不允许**把“参观展览”擅自改成“科技园展览参观”或“参观中关村科技馆”！
   - 用户没说具体场馆名时，就**原样写用户的表述**（如“08:00 到达研学场馆（待确认）；08:15-09:15 参观展览”或直接“08:00 到达；08:15-09:15 参观展览”），**绝不能替用户凭空命名任何具体地名/机构名！**
3. **上下文指代理解与纠错清理**：
   - 如果用户最新一句说“把我刚刚说的写到行程框架里”或“必须按我说的严格执行”，请直接从下方【最近对话记录】中找出用户刚给出的具体安排并原样写入。
   - **如果用户指责或要求去掉某个编造的场馆/地名**（例如“我说是北京科技园了吗”“把北京科技园去掉，不要编造场馆名”），请把当前清单中 **所有包含该编造名称的模块**（\`summaryPatch\` / \`itineraryPatch\` / \`objectivesPatch\` / \`courseModulesPatch\` / \`resourceNeedsPatch\` / \`risksPatch\`）一并清理干净，统一还原为中性表述（如“研学场馆（待确认）”“展区参观”），并在 \`effectiveDirective\` 中写明“严禁使用未确认场馆名「XX」，具体场馆待确认”。
4. **只改用户要求改的模块**：
   - 用户只改行程时间/活动时，只需输出 \`itineraryPatch\`，**不要输出** \`objectivesPatch / courseModulesPatch / resourceNeedsPatch / risksPatch\`，保持原清单其他模块不动！
   - 若用户明确要求修改目标、课程模块、资源、风险，或要求清理贯穿多处的错误词/编造场馆名，再输出对应 patch 数组（输出该模块更新后的完整数组）。
5. **【校方答复识别】当用户提供对「待与校方确认事项」（pendingQuestions）的答复时**——无论措辞是“校方答复：…”“学校说…”“已确认…”“交通方式是…”还是任何其他口语，**按意图判断而非关键词**——输出 \`pendingQuestionAnswersPatch\`：\`questionFragment\` 填被答复那条问句的关键片段（照抄原文几个字），\`answer\` 填用户提供的答复内容。答复录入后该事项即视为已确认。**这是写入操作，不要因为语句简短就当闲聊忽略**。
6. **回复极简干练**：\`changeSummary\` 限制在 80 字以内，只直接汇报“已严格按您的要求更新了什么”，**禁止给方案 A/B/C，禁止说教！**

## 项目基本信息
学校：${form.schoolName || "待定"}｜学段：${form.grades.join("、") || "待定"}｜人数：${form.studentCount}生+${form.teacherCount}师｜路线：${form.departure || "?"}→${form.destination || "?"}（${form.days}天，${form.startDate}~${form.endDate}）

## 最近对话记录
${historyText || "（无历史记录）"}

## 用户最新指令
${instruction}

## 当前规划清单 JSON
${JSON.stringify(
  {
    summary: plan.summary,
    itinerary: plan.itinerary.map((d) => ({
      day: d.day,
      date: d.date,
      theme: d.theme,
      morning: d.morning,
      afternoon: d.afternoon,
      evening: d.evening,
    })),
    objectives: plan.objectives.map((o) => ({ dimension: o.dimension, content: o.content })),
    courseModules: plan.courseModules.map((c) => ({
      name: c.name,
      subjects: c.subjects,
      curriculumLink: c.curriculumLink,
      durationMin: c.durationMin,
      format: c.format,
      output: c.output,
    })),
    resourceNeeds: plan.resourceNeeds.map((r) => ({
      category: r.category,
      requirement: r.requirement,
      quantity: r.quantity,
      priority: r.priority,
    })),
    risks: plan.risks.map((rk) => ({
      type: rk.type,
      description: rk.description,
      mitigation: rk.mitigation,
      level: rk.level,
    })),
    pendingQuestions: plan.pendingQuestions.map((q) => ({
      question: q.question,
      answer: q.answer || null,
      confirmed: q.checked,
    })),
  },
  null,
  2
)}

## 严格只输出合法 JSON（未改动的模块请直接省略该字段，绝对不要输出字符串占位或 null！）
可选字段说明：
- \`summaryPatch\`：\`{ "title"?: string, "positioning"?: string }\`
- \`itineraryPatch\`：\`[{ "day": 1, "date"?: string, "theme"?: string, "morning"?: string, "afternoon"?: string, "evening"?: string | null }]\`
- \`objectivesPatch\`（仅需改目标或清理目标中错误地名时输出完整数组）：\`[{ "dimension": "知识与技能|过程与方法|情感态度价值观", "content": string }]\`
- \`courseModulesPatch\`（仅需改课程模块或清理其中错误地名时输出完整数组）：\`[{ "name": string, "subjects": string[], "curriculumLink": string, "durationMin": number, "format": string, "output": string }]\`
- \`resourceNeedsPatch\`（仅需改资源需求时输出完整数组）：\`[{ "category": string, "requirement": string, "quantity": string, "priority": "必需|建议" }]\`
- \`risksPatch\`（仅需改风险项时输出完整数组）：\`[{ "type": string, "description": string, "mitigation": string, "level": "高|中|低" }]\`
- \`pendingQuestionAnswersPatch\`（仅在用户答复校方确认事项时输出）：\`[{ "questionFragment": string, "answer": string }]\`

输出示例：
{
  "changeSummary": "已严格按您的要求更新：...",
  "effectiveDirective": "提炼一句可供后续方案与PPT严格遵守的用户指令（含精确时间/禁止编造的场馆名等要求）",
  "itineraryPatch": [
    { "day": 1, "morning": "...", "afternoon": "...", "evening": null }
  ]
}`;

      const patch = await callLLMJson({
        prompt,
        schema: PlanPatchResultSchema,
        config,
        maxTokens: 3072,
        disableThinking: true,
      });

      const next: PlanChecklist = JSON.parse(JSON.stringify(plan));
      next.itinerary.forEach((i) => (i.highlighted = false));
      next.courseModules.forEach((m) => (m.highlighted = false));
      next.resourceNeeds.forEach((r) => (r.highlighted = false));
      next.objectives.forEach((o) => (o.highlighted = false));
      next.risks.forEach((r) => (r.highlighted = false));

      if (patch.summaryPatch) {
        if (patch.summaryPatch.title) next.summary.title = patch.summaryPatch.title;
        if (patch.summaryPatch.positioning) next.summary.positioning = patch.summaryPatch.positioning;
      }

      if (patch.itineraryPatch && patch.itineraryPatch.length > 0) {
        for (const dp of patch.itineraryPatch) {
          const existing = next.itinerary.find((d) => d.day === dp.day);
          if (existing) {
            if (dp.date !== undefined) existing.date = dp.date;
            if (dp.theme !== undefined) existing.theme = dp.theme;
            if (dp.morning !== undefined) existing.morning = dp.morning;
            if (dp.afternoon !== undefined) existing.afternoon = dp.afternoon;
            if (dp.evening !== undefined) existing.evening = dp.evening;
            existing.highlighted = true;
          } else {
            next.itinerary.push({
              id: generateId("iti"),
              checked: true,
              day: dp.day,
              date: dp.date || form.startDate || "待定",
              theme: dp.theme || `Day ${dp.day} 行程安排`,
              morning: dp.morning || "",
              afternoon: dp.afternoon || "",
              evening: dp.evening ?? null,
              highlighted: true,
            });
          }
        }
        next.itinerary.sort((a, b) => a.day - b.day);
      }

      if (patch.objectivesPatch && patch.objectivesPatch.length > 0) {
        next.objectives = patch.objectivesPatch.map((o) => ({
          id: generateId("obj"),
          checked: true,
          dimension: o.dimension,
          content: o.content,
          highlighted: true,
        }));
      }

      if (patch.courseModulesPatch && patch.courseModulesPatch.length > 0) {
        next.courseModules = patch.courseModulesPatch.map((m) => ({
          id: generateId("mod"),
          checked: true,
          ...m,
          highlighted: true,
        }));
      }

      if (patch.resourceNeedsPatch && patch.resourceNeedsPatch.length > 0) {
        next.resourceNeeds = patch.resourceNeedsPatch.map((r) => ({
          id: generateId("res"),
          checked: true,
          ...r,
          highlighted: true,
        }));
      }

      if (patch.risksPatch && patch.risksPatch.length > 0) {
        next.risks = patch.risksPatch.map((rk) => ({
          id: generateId("rsk"),
          checked: true,
          ...rk,
          highlighted: true,
        }));
      }

      if (patch.pendingQuestionAnswersPatch && patch.pendingQuestionAnswersPatch.length > 0) {
        const pqResult = applyPendingQuestionAnswers(next, patch.pendingQuestionAnswersPatch);
        next.pendingQuestions = pqResult.plan.pendingQuestions;
      }

      return {
        updatedPlan: next,
        changeSummary: patch.changeSummary.trim(),
        effectiveDirective: (patch.effectiveDirective || instruction).trim(),
      };
    } catch {
      // 大模型暂不可达时使用无幻觉本地规则回退
    }
  }

  const local = applyLocalPlanModification(plan, instruction, recentMessages);
  return {
    ...local,
    effectiveDirective: instruction.trim(),
  };
}

/**
 * 本地离线兜底修改器：绝不瞎编景点名称，优先直接解析用户原话中的时间安排并写入对应行程时段
 */
export function applyLocalPlanModification(
  plan: PlanChecklist,
  instruction: string,
  recentMessages: ChatMessage[] = []
): { updatedPlan: PlanChecklist; changeSummary: string } {
  const next: PlanChecklist = JSON.parse(JSON.stringify(plan));
  next.itinerary.forEach((i) => (i.highlighted = false));
  next.courseModules.forEach((m) => (m.highlighted = false));
  next.resourceNeeds.forEach((r) => (r.highlighted = false));
  next.objectives.forEach((o) => (o.highlighted = false));
  next.risks.forEach((r) => (r.highlighted = false));

  // 若当前句是指代指令（如“把我刚刚说的写到行程框架里”），自动回溯最近一条含具体安排的用户消息
  let effectiveText = instruction.trim();
  if (
    /(刚刚|前面|上面|按我)说的|严格执行|照着做|写到行程/.test(effectiveText) &&
    !/\d{1,2}[:：点]/.test(effectiveText)
  ) {
    const prevUserSchedule = [...recentMessages]
      .reverse()
      .find((m) => m.role === "user" && m.content.trim() !== effectiveText && /\d{1,2}[:：点]|出发|集合|参观|行程/.test(m.content));
    if (prevUserSchedule) {
      effectiveText = prevUserSchedule.content.trim();
    }
  }

  const dayMap: Record<string, number> = { 一: 1, 二: 2, 三: 3, 四: 4, 五: 5, 六: 6, 七: 7 };
  const dayMatch = effectiveText.match(/第([一二三四五六七\d])天/);
  const targetDayNum = dayMatch
    ? dayMap[dayMatch[1]] || parseInt(dayMatch[1], 10)
    : 1;
  const dayItem = next.itinerary.find((d) => d.day === targetDayNum) || next.itinerary[0];

  if (dayItem) {
    // 若用户提供了多个精确时间节点（如 7点集合，7:20出发，12:00用餐，13-15点表演秀...），按 12:00 前后分入上午/下午/晚间，原封不动保留！
    const segments = effectiveText
      .replace(/^行程上[，,：:\s]*/, "")
      .split(/[，,；;。]+/)
      .map((s) => s.trim())
      .filter(Boolean);
    const hasMultipleTimes = (effectiveText.match(/\d{1,2}[:：点\-—至到]/g) || []).length >= 2;

    if (hasMultipleTimes && segments.length >= 2) {
      const morningSegs: string[] = [];
      const afternoonSegs: string[] = [];
      const eveningSegs: string[] = [];
      let bucket: "morning" | "afternoon" | "evening" = "morning";

      for (const seg of segments) {
        const hm = seg.match(/(\d{1,2})\s*(?:[:：点]|[-—至到])/);
        if (hm) {
          const hour = parseInt(hm[1], 10);
          if (hour >= 18) bucket = "evening";
          else if (hour >= 12) bucket = "afternoon";
          else if (bucket === "afternoon" && hour <= 5) bucket = "afternoon"; // 如“到2点休息”承接中午
          else bucket = "morning";
        }
        if (bucket === "morning") morningSegs.push(seg);
        else if (bucket === "afternoon") afternoonSegs.push(seg);
        else eveningSegs.push(seg);
      }

      if (morningSegs.length > 0) dayItem.morning = morningSegs.join("；");
      if (afternoonSegs.length > 0) dayItem.afternoon = afternoonSegs.join("；");
      dayItem.evening = eveningSegs.length > 0 ? eveningSegs.join("；") : null;
      dayItem.highlighted = true;

      return {
        updatedPlan: next,
        changeSummary: `已严格按您的原话将第 ${dayItem.day} 天时间与活动安排写入「行程框架」（已高亮标注）。`,
      };
    }

    if (/上午/.test(effectiveText)) {
      dayItem.morning = effectiveText;
    } else if (/晚上|晚间/.test(effectiveText)) {
      dayItem.evening = effectiveText;
    } else {
      dayItem.afternoon = effectiveText;
    }
    dayItem.highlighted = true;
  }

  return {
    updatedPlan: next,
    changeSummary: `已按您的要求更新第 ${dayItem?.day || 1} 天行程框架（已高亮标注）。`,
  };
}

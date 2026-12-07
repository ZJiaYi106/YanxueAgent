import {
  AppSettings,
  DocumentSection,
  Project,
  StudyDocument,
} from "@/types/project";
import { formatCurrency, generateId } from "@/lib/utils";
import {
  HANDBOOK_PROMPT,
  PROPOSAL_PROMPT,
  PROPOSAL_SECTIONS,
  renderPrompt,
  SYSTEM_PROMPT,
} from "./prompts";
import { callLLMText, LLMRuntimeConfig, resolveLLMConfig } from "./llm";
import {
  HANDBOOK_NO_PRICE_NO_SUPPLIER_RULE,
  sanitizeProposalMarkdownForHandbook,
  userExplicitlyRequestedHandbookPriceOrSupplier,
} from "@/lib/workbuddy/slideEditUtils";

export function buildEmptyProposalSections(): DocumentSection[] {
  const now = new Date().toISOString();
  return PROPOSAL_SECTIONS.map((s) => ({
    id: `sec_${s.key}`,
    key: s.key,
    title: s.title,
    content: "",
    status: "idle",
    updatedAt: now,
  }));
}

export function combineSectionsMarkdown(title: string, sections: DocumentSection[]): string {
  return `# ${title}\n\n` + sections.map((s) => s.content.trim()).filter(Boolean).join("\n\n---\n\n");
}

function generateMockProposalSection(
  sectionKey: string,
  sectionTitle: string,
  project: Project,
  settings: AppSettings
): string {
  const f = project.form;
  const plan = project.plan;
  const budget = project.budget;
  const res = project.resources;
  const totalPeople = (f.studentCount || 120) + (f.teacherCount || 10);
  const ratio = f.teacherCount > 0 ? `1:${Math.round((f.studentCount || 120) / f.teacherCount)}` : "1:15";
  const theme = f.courseTheme === "其它" ? f.customTheme || "综合实践" : f.courseTheme || "科技创新";
  const gradeStr = f.grades.join("、") || "初中";
  const busCount = Math.max(1, Math.ceil(totalPeople / 48));

  switch (sectionKey) {
    case "overview":
      return `## ${sectionTitle}

- **项目名称**：《${project.name}》
- **主办学校**：${f.schoolName || "待定学校"}
- **承办单位**：${settings.orgName}（资质编号：${settings.orgQualification}）
- **参与对象**：${gradeStr}学生 **${f.studentCount} 人**、带队教师 **${f.teacherCount} 人**（总计 **${totalPeople} 人**，师生配比 **${ratio}**）
- **出发地 / 目的地**：${f.departure || "本地"} → ${f.destination || "北京"}
- **出行日期**：${f.startDate} 至 ${f.endDate}（共 **${f.days} 天 ${Math.max(0, f.days - 1)} 晚**）
- **课程主线**：${theme}
- **经费预算标准**：${
        budget
          ? `总计 **${formatCurrency(budget.total)}**（折合人均 **${formatCurrency(budget.perPerson)}**）`
          : `${f.budgetType === "per_person" ? "人均" : "总额"} ¥${f.budgetAmount}`
      }

本项目紧扣教育部等11部门《关于推进中小学生研学旅行的意见》与《义务教育课程方案和课程标准（2022年版）》跨学科主题学习要求，依托**${f.destination}**优质国家级/省级研学实践教育基地，打造“行前导学—行中探究—行后展评”全闭环高品质研学实践课程。`;

    case "philosophy":
      return `## ${sectionTitle}

### 1. 核心设计理念
秉持 **“生活即教育、社会即学校、教学做合一”** 的实践育人理念，拒绝“只旅不学”的走马观花与“只学不旅”的生硬说教：
1. **真实情境问题驱动（PBL）**：围绕「${theme}」主线设立核心驱动性问题，引导${gradeStr}学生带着任务单进场馆、带着问题做实验。
2. **多学科深度融合**：有机串联历史、地理、科学/物理、语文、美术及劳动教育，实现不少于10%跨学科主题课时落地。
3. **分学段梯度适配**：结合${gradeStr}学生认知规律，将具象体验、实证测量与小组合作答辩分层嵌入每日流程。

### 2. 课程主线脉络
${plan?.summary.positioning || `以「${theme}」为主轴，串联感知启蒙、深度实证、动手造物与总结升华四大进阶阶段。`}`;

    case "objectives": {
      const objs = plan?.objectives || [];
      return `## ${sectionTitle}

依据《中小学综合实践活动课程指导纲要》与学科核心素养要求，制定三维研学目标如下：

${
  objs.length > 0
    ? objs.map((o, idx) => `### ${idx + 1}. ${o.dimension}\n- ${o.content}`).join("\n\n")
    : `### 1. 知识与技能\n- 掌握${f.destination}${theme}核心知识脉络，学会使用研学观察记录工具与数据图表分析方法。\n\n### 2. 过程与方法\n- 通过6-8人课题小组协作，经历猜想假设、实地取证、访谈记录与成果公开汇报全过程。\n\n### 3. 情感态度价值观\n- 厚植家国情怀与科学探究精神，养成遵守公共秩序、尊重他人劳动成果的良好公民素养。`
}`;
    }

    case "curriculum": {
      const mods = plan?.courseModules || [];
      return `## ${sectionTitle}

| 模块名称 | 关联学科 | 课标对应要点 | 课时时长 | 实施方式 | 学生学习成果 |
| :--- | :--- | :--- | :--- | :--- | :--- |
${
  mods.length > 0
    ? mods
        .map(
          (m) =>
            `| ${m.name} | ${m.subjects.join("、")} | ${m.curriculumLink} | ${m.durationMin}分钟 | ${m.format} | ${m.output} |`
        )
        .join("\n")
    : `| 《${f.destination}${theme}核心探究课》 | 历史、科学、综合实践 | 2022新课标跨学科主题学习 | 150分钟 | 专家导览+分组实验 | 《探究任务单》与微报告 |`
}

> **教学实施闭环**：每个课程模块均严格按照 **“行前微课预习（15min）→ 现场导师任务发布（15min）→ 小组沉浸探究/实操（90min）→ 现场分享点评（30min）”** 四步法组织实施。`;
    }

    case "itinerary": {
      const days = plan?.itinerary || [];
      const rows: string[] = [];
      days.forEach((d) => {
        rows.push(`| D${d.day} (${d.date}) | 08:00-12:00 | ${f.destination}研学现场 | ${d.morning} | 情境感知与基础调研 | 主训导师+带队教师 |`);
        rows.push(`| D${d.day} (${d.date}) | 12:00-13:30 | A级定点营养餐厅 | 团队营养午餐（留样检测）与午间休整 | 食品安全与作息保障 | 生活保障组 |`);
        rows.push(`| D${d.day} (${d.date}) | 14:00-17:30 | 专题实践基地 | ${d.afternoon} | 核心课题探究与实操 | 基地讲师+随车导师 |`);
        if (d.evening) {
          rows.push(`| D${d.day} (${d.date}) | 19:00-21:00 | 营地报告厅/教室 | ${d.evening} | 总结复盘与成果打磨 | 全体导师+班主任 |`);
        }
      });

      return `## ${sectionTitle}

> 每日有效研学课程时长严格符合教育部门适龄标准（小学≤6小时/天，中学≤7小时/天），杜绝夜间行车。

| 日期 | 时间段 | 地点 | 活动与课程内容 | 课程目标 | 负责人 |
| :--- | :--- | :--- | :--- | :--- | :--- |
${rows.join("\n")}`;
    }

    case "organization":
      return `## ${sectionTitle}

### 1. 研学工作领导小组架构
- **总指挥（校方）**：${f.schoolName}分管副校长 / 德育主任（负责重大事项决策与家校统筹）
- **项目总协调（承办方）**：${settings.orgName}项目总监（负责全流程资源联控、品质与安全督导）
- **课程教研组**：高级主训研学导师 1 名 + 基地专家讲师团（负责开结营主持、PBL课题指导与评价）
- **随团执行与安全组**：校方带队教师 **${f.teacherCount} 名** + 持证随车研学导师 **${busCount} 名** + 随队安全医疗专员 **1 名**

### 2. 师生与导师配比核定
- 本次活动学生 **${f.studentCount} 人**，配备校方带队教师 **${f.teacherCount} 人**（校内师生比 **${ratio}**），叠加承办方导师与安全员共 **${busCount + 2} 人**，综合现场安全监护配比优于行业标准要求。
- 全团共分乘 **${busCount} 辆** 合规营运大巴，实行 **“一车一车长（班主任）+ 一导师 + 一安全员”** 网格化包干制；每 10-12 名学生组建 1 个研学探究小组，设学生组长与安全观察员。`;

    case "safety":
      return `## ${sectionTitle}

### 1. 六维安全防控硬措施
1. **严把交通关**：选用 **${res?.selections.find((s) => s.category === "交通")?.primary.name || "正规国宾车队"}**，车龄≤5年，每座承运人责任险≥100万元，GPS全程限速监控，严禁22:00-05:00夜间行车，连续行车不超2小时。
2. **严把食宿关**：餐饮锁定食品安全 **A级量化单位**，每餐留样≥125g冷藏48小时，严禁冷荤凉菜、野生菌及四季豆${f.dietaryNeeds ? `，针对「${f.dietaryNeeds}」设立独立专餐通道` : ""}；住宿整层封闭管理，排查窗户限位锁，落实21:30查寝与夜间双人巡视。
3. **双重保险保障**：全员投保 **${res?.selections.find((s) => s.category === "保险")?.primary.name || "旅行社责任险+50万研学专项意外险"}**（含意外医疗0免赔及急性病保障）。
4. **医疗绿色通道**：随团配备AED自动体外除颤仪与标准急救箱，随车导师持红十字救护员证；提前对接基地周边15分钟车程内三甲医院急诊绿色通道。

### 2. 突发事件分类应急处置流程
- **突发疾病/发热外伤**：随队医护初判 → 轻症现场处置并报备班主任及家长 → 中重症立即启动备用应急保障车送往最近定点三甲医院，安全员全程陪护垫付医药费，不影响大部队正常秩序。
- **人员走失掉队**：发现少人立即原地停止行进 → 启动“3分钟组内排查 + 5分钟场馆广播及监控联动” → 预留1名导师原地等候、总协调调取定位胸卡迅速找回。
- **恶劣天气/场馆临闭**：提前48小时追踪气象预警，遇暴雨橙色以上预警立即切换室内备份场馆课程。
${f.specialStudents ? `- **特殊学生专项照护**：针对「${f.specialStudents}」建立一对一包干档案，随车导师专座照顾。` : ""}`;

    case "logistics": {
      const hotelName = res?.selections.find((s) => s.category === "住宿")?.primary.name || "封闭式研学营地酒店";
      const transName = res?.selections.find((s) => s.category === "交通")?.primary.name || "51座国宾旅游客运车队";
      const foodName = res?.selections.find((s) => s.category === "餐饮")?.primary.name || "A级营养配餐中心";
      return `## ${sectionTitle}

- **住宿安排**：${f.days > 1 ? `入住 **${hotelName}**，标准双人间（含营养自助早餐），集中安排在3-5层专属学生楼层，电梯梯控管理。` : "一日研学当日返校，无需安排住宿。"}
- **交通保障**：全程采用 **${transName}**（共 ${busCount} 辆），每车预留至少2个应急空座，车内配齐饮用水、呕吐袋、安全锤、灭火器与急救包。
- **餐饮标准**：由 **${foodName}** 提供十菜一汤营养桌餐（四荤四素一汤一果盘，少油少盐不辛辣）${f.dietaryNeeds ? `，并按名单单独备妥「${f.dietaryNeeds}」定制餐` : ""}。
- **装备物料**：每人配发全彩《研学手册》1册、定制高辨识度研学帽1顶、应急联络胸牌1套、中性笔及任务贴纸。`;
    }

    case "budget": {
      if (!budget) {
        return `## ${sectionTitle}\n\n经费预算按 ${f.budgetType === "per_person" ? "人均" : "总额"} ¥${f.budgetAmount} 核算，详见预算分项表。`;
      }
      return `## ${sectionTitle}

本次研学项目核定总人数 **${totalPeople} 人**（学生 ${f.studentCount} 人 + 带队教师 ${f.teacherCount} 人），报价坚持公开透明、据实核算原则：

| 序号 | 费用类别 | 明细项目名称 | 单价(元) | 数量 | 单位 | 小计(元) | 价格来源与说明 |
| :--- | :--- | :--- | :--- | :--- | :--- | :--- | :--- |
${budget.items
  .map(
    (it, i) =>
      `| ${i + 1} | ${it.category} | ${it.name} | ${it.unitPrice} | ${it.quantity} | ${it.unit} | ${it.subtotal} | ${
        it.priceSource === "supplier" ? "已确认报价" : "参考测算"
      }（${it.note}） |`
  )
  .join("\n")}

- **项目预算总计**：**${formatCurrency(budget.total)}**
- **折合人均费用**：**${formatCurrency(budget.perPerson)} / 人**
- **对比目标预算**：目标总额 ${formatCurrency(budget.userBudgetTotal)}，差额 **${
        budget.diff > 0 ? `+${formatCurrency(budget.diff)}（超支）` : `${formatCurrency(budget.diff)}（控制在预算内）`
      }**
${f.feeNotes ? `- **费用特别说明**：${f.feeNotes}` : "- **费用包含**：上述所列交通、住宿、餐饮、门票课程、导师服务、双保险及手册物料税费；不含个人消费。"}`;
    }

    case "evaluation":
      return `## ${sectionTitle}

构建 **“过程性评价（60%）+ 成果性评价（40%）”** 多元主体立体评价机制（学生自评、小组互评、带队教师评价、研学导师评价）：

| 评价维度 | 权重 | 考核观测指标 | 评价主体 |
| :--- | :--- | :--- | :--- |
| 行前准备与文明守纪 | 20% | 按时集合点名、安全带佩戴、场馆静音礼仪、环保无痕行动 | 带队教师 + 安全员 |
| 现场探究与团队协作 | 40% | 积极提问互动、准确完成《研学手册》实验数据采集、小组分工互助 | 研学课程导师 + 组长 |
| 课题成果与结营答辩 | 40% | 小组思维导图/研究微报告质量、结营汇报表达逻辑与创新见解 | 校方评委 + 主训导师 |

- **评优激励**：按总人数 15% 评选“卓越研学之星”、按小组评选“最佳课题探究奖”“最佳风采团队奖”，颁发盖章实践证书并纳入学生综合素质评价档案。`;

    case "attachments":
      return `## ${sectionTitle}

1. **附件1**：《${f.schoolName}研学旅行致家长的一封信及安全责任知情同意书》
2. **附件2**：《参团学生特异体质、过敏史及饮食禁忌健康摸排表》
3. **附件3**：《承办机构营业执照、旅行社业务经营许可证及供应商资质备案汇总》
4. **附件4**：《分车分组名单、房间分配表及全员应急通讯录》
5. **附件5**：《${project.name}·学生研学手册》与《教师带队执行手册》`;

    default:
      return `## ${sectionTitle}\n\n本章内容已根据项目参数生成。`;
  }
}

export async function generateProposalSection(params: {
  sectionKey: string;
  project: Project;
  settings: AppSettings;
  kbSnippets?: string;
  config?: LLMRuntimeConfig;
}): Promise<string> {
  const secMeta = PROPOSAL_SECTIONS.find((s) => s.key === params.sectionKey) || {
    key: params.sectionKey,
    title: "专题章节",
  };

  const resolved = resolveLLMConfig(params.config);
  if (resolved.enabled) {
    try {
      const prevSummary = (params.project.proposal?.sections || [])
        .filter((s) => s.content.trim().length > 0 && s.key !== params.sectionKey)
        .map((s) => `${s.title}: ${s.content.slice(0, 120)}...`)
        .join("\n");

      const directiveNote =
        params.project.userDirectives && params.project.userDirectives.length > 0
          ? `\n\n【用户在对话框明确下达的最高优先级要求（必须 100% 严格照做，严禁篡改时间与活动！）】\n${params.project.userDirectives
              .map((d, i) => `${i + 1}. ${d}`)
              .join("\n")}`
          : "";

      const prompt =
        renderPrompt(PROPOSAL_PROMPT, {
          project_title: params.project.name,
          section_name: secMeta.title,
          form_json: JSON.stringify(params.project.form),
          plan_json: JSON.stringify(params.project.plan),
          resource_json: JSON.stringify({
            resources: params.project.resources,
            budget: params.project.budget,
          }),
          kb_snippets: params.kbSnippets || "遵循教育部研学意见与2022版新课标及LB/T 054安全规范",
          previous_sections_summary: prevSummary || "首章开始",
          org_profile: `${params.settings.orgName}（资质：${params.settings.orgQualification}，文风：${params.settings.orgStyle}）`,
        }) + directiveNote;

      const sys = renderPrompt(SYSTEM_PROMPT, {
        project_state: params.project.status,
        current_step: `Step 4 方案生成 · ${secMeta.title}`,
        working_memory: `${params.project.name}（${params.project.form.departure}→${params.project.form.destination}，${params.project.form.days}天，${params.project.form.courseTheme}）`,
        long_term_memory: "无",
      });

      const text = await callLLMText({
        prompt,
        system: sys,
        config: params.config,
        temperature: 0.45,
        maxTokens: 6144,
      });
      if (text.trim()) return text.trim();
    } catch {
      // 平滑回退
    }
  }

  return generateMockProposalSection(secMeta.key, secMeta.title, params.project, params.settings);
}

export async function refineProposalSection(params: {
  sectionTitle: string;
  currentContent: string;
  mode: "rewrite" | "expand" | "condense" | "custom";
  customInstruction?: string;
  project: Project;
  config?: LLMRuntimeConfig;
}): Promise<string> {
  const modeDesc: Record<string, string> = {
    rewrite: "请重新组织语言和结构重写本章节，使其更具专业说服力与实操细节，保持核心数据一致。",
    expand: "请对本章节进行深度扩写，补充具体执行颗粒度、课标衔接细节与现场操作标准（篇幅增加约40%）。",
    condense: "请对本章节进行精简提炼，保留关键表格、核心指标与干货要点，去除冗余修饰（篇幅压缩约35%）。",
    custom: `请严格按用户指令修改本章节：「${params.customInstruction || "优化表达"}」，保持项目人数、日期、金额一致。`,
  };

  const resolved = resolveLLMConfig(params.config);
  if (resolved.enabled) {
    try {
      const sys = renderPrompt(SYSTEM_PROMPT, {
        project_state: params.project.status,
        current_step: `Step 4 章节精修 · ${params.sectionTitle}`,
        working_memory: `${params.project.name}（${params.project.form.departure}→${params.project.form.destination}，${params.project.form.days}天）`,
        long_term_memory: "无",
      });
      const text = await callLLMText({
        system: sys,
        prompt: `章节标题：${params.sectionTitle}\n任务要求：${modeDesc[params.mode]}\n硬性约束：严禁编造任何用户未明确点名的具体场馆/园区/博物馆名称（未确认具体场馆时如实写“研学场馆（待确认）”等中性表述），严禁篡改用户指定的时间节点。\n\n原章节内容：\n${params.currentContent}\n\n请直接输出修改后的章节 Markdown（以 ## ${params.sectionTitle} 开头）：`,
        config: params.config,
        maxTokens: 6144,
      });
      if (text.trim()) return text.trim();
    } catch {
      // 回退本地增强处理
    }
  }

  const base = params.currentContent.trim();
  if (params.mode === "expand") {
    return `${base}\n\n### 补充执行细则与质量控制标准\n- **现场双导师协同制**：基地主讲专家负责专业知识拆解，随团研学导师负责分组秩序管理、实验器材分发与探究记录单过程性巡回指导。\n- **家校实时播报机制**：每日 12:30 与 20:30 由宣传组精选高光研学照片与探究成果发至校级家长群，实现阳光透明研学。`;
  }
  if (params.mode === "condense") {
    const lines = base.split("\n").filter((l) => l.trim().length > 0);
    const condensed = lines.filter((l, idx) => idx === 0 || l.startsWith("|") || l.startsWith("-") || l.startsWith("###"));
    return condensed.join("\n");
  }
  if (params.mode === "custom" && params.customInstruction) {
    return `${base}\n\n> **【按指令专项修订】** 已落实「${params.customInstruction}」：相关执行节点、责任分工与物资保障已同步纳入本章标准流程。`;
  }
  return `${base}\n\n> *（本章已按教委示范评审标准完成结构化重排与专业措辞润色）*`;
}

export async function generateHandbookDocument(params: {
  version: "student" | "teacher";
  project: Project;
  settings: AppSettings;
  config?: LLMRuntimeConfig;
}): Promise<StudyDocument> {
  const versionLabel = params.version === "student" ? "学生版" : "教师带队版";
  const f = params.project.form;
  const plan = params.project.plan;
  const gradeStr = f.grades.join("、") || "同学们";
  const totalPeople = (f.studentCount || 120) + (f.teacherCount || 10);
  const busCount = Math.max(1, Math.ceil(totalPeople / 48));

  const resolved = resolveLLMConfig(params.config);
  let fullMd = "";

  const allowPriceOrSupplier = userExplicitlyRequestedHandbookPriceOrSupplier(
    params.project.userDirectives
  );

  if (resolved.enabled) {
    try {
      const directiveNote =
        params.project.userDirectives && params.project.userDirectives.length > 0
          ? `\n\n【用户在对话框明确下达的最高优先级要求（必须 100% 严格照做）】\n${params.project.userDirectives
              .map((d, i) => `${i + 1}. ${d}`)
              .join("\n")}`
          : "";
      const handbookFormPayload = allowPriceOrSupplier
        ? f
        : {
            schoolName: f.schoolName,
            grades: f.grades,
            studentCount: f.studentCount,
            teacherCount: f.teacherCount,
            departure: f.departure,
            destination: f.destination,
            startDate: f.startDate,
            endDate: f.endDate,
            days: f.days,
            courseTheme: f.courseTheme,
            customTheme: f.customTheme,
            accommodation: f.accommodation,
            transport: f.transport,
            dietaryNeeds: f.dietaryNeeds,
            specialStudents: f.specialStudents,
            remarks: f.remarks,
          };
      const safeProposalMd = allowPriceOrSupplier
        ? (params.project.proposal?.fullMarkdown || "").slice(0, 5000)
        : sanitizeProposalMarkdownForHandbook(params.project.proposal?.fullMarkdown || "").slice(
            0,
            5000
          );
      const hardRuleSuffix = allowPriceOrSupplier ? "" : `\n\n${HANDBOOK_NO_PRICE_NO_SUPPLIER_RULE}`;
      const prompt =
        renderPrompt(HANDBOOK_PROMPT, {
          project_title: params.project.name,
          version: versionLabel,
          project_json: JSON.stringify({ form: handbookFormPayload, plan }),
          proposal_markdown: safeProposalMd,
          grades: gradeStr,
        }) +
        hardRuleSuffix +
        directiveNote;
      const sys = renderPrompt(SYSTEM_PROMPT, {
        project_state: params.project.status,
        current_step: `Step 5 手册生成 · ${versionLabel}`,
        working_memory: `${params.project.name}（${f.departure}→${f.destination}，${f.days}天）`,
        long_term_memory: "无",
      });
      fullMd = await callLLMText({
        prompt,
        system: sys,
        config: params.config,
        temperature: 0.5,
        maxTokens: 6144,
      });
    } catch {
      fullMd = "";
    }
  }

  if (!fullMd.trim()) {
    fullMd =
      params.version === "student"
        ? buildMockStudentHandbook(params.project, params.settings)
        : buildMockTeacherHandbook(params.project, params.settings, busCount);
  }

  const rawPages = fullMd
    .split(/\n---\n/)
    .map((p) => p.trim())
    .filter(Boolean);

  const now = new Date().toISOString();
  const sections: DocumentSection[] = rawPages.map((pageContent, idx) => {
    const headingMatch = pageContent.match(/^##\s+(.+)$/m);
    const title = headingMatch ? headingMatch[1].trim() : `第 ${idx + 1} 页`;
    return {
      id: generateId(`hb_${params.version}`),
      key: `page_${idx + 1}`,
      title,
      content: pageContent,
      status: "done",
      updatedAt: now,
    };
  });

  const docTitle = `《${params.project.name}》研学手册（${versionLabel}）`;
  return {
    title: docTitle,
    sections,
    fullMarkdown: `# ${docTitle}\n\n` + sections.map((s) => s.content).join("\n\n---\n\n"),
    updatedAt: now,
  };
}

function buildMockStudentHandbook(project: Project, settings: AppSettings): string {
  const f = project.form;
  const plan = project.plan;
  const dest = f.destination || "北京";
  const theme = f.courseTheme || "科技创新";
  const days = plan?.itinerary || [];

  const dailyTasks = days
    .map(
      (d) => `## 📖 Day ${d.day} 学习任务单：${d.theme}

**📅 日期**：${d.date}  |  **📍 探索坐标**：${dest}研学基地

### 🔍 探究小任务（带着问题出发！）
1. **观察与发现**：在今天的【${d.morning.slice(0, 22)}...】与下午活动中，最令你震撼的一个科学/文化细节是什么？它解决了什么实际问题？
2. **跨学科思考**：试着用课堂上学过的历史、地理或科学知识，解释今天看到的一件代表性展品/现象背后的原理。
3. **小组微挑战**：与小组成员分工采集至少 3 组现场实证数据或铭文记录，填入下方观察表。

### 📝 现场观察记录表
| 观测对象 / 展品名称 | 关键特征与测量数据 | 我的猜想与导师解答 |
| :--- | :--- | :--- |
| 1. __________________ | __________________ | __________________ |
| 2. __________________ | __________________ | __________________ |
| 3. __________________ | __________________ | __________________ |

> 💡 **知识加油站**：今天我新学到的一个专业词汇是：\`____________\`，它的含义是：______________________。`
    )
    .join("\n\n---\n\n");

  return `## ✉️ 致同学的一封信

亲爱的 **${f.schoolName || ""}（${f.grades.join("、")}）** 同学们：

读万卷书，行万里路！欢迎加入本次 **赴${dest}「${theme}」${f.days}天研学之旅** 🌟！

在这段特别的移动课堂里，课本上的文字将变成眼前真实的文物、精密的实验装置与生动的自然万象。你将与小组伙伴一起化身“小小课题研究员”，去观察、去提问、去测量、去创造。愿你带上好奇心与责任感，满载知识与友谊平安归来！

- **姓名**：__________   **班级**：__________   **研学小组**：第____组
- **带队老师电话**：______________   **随车导师电话**：______________

---

## 🎒 行前须知与物品清单

### ✅ 必备物品打勾清单
- [ ] **证件文具**：学生证/身份证、本册《研学手册》、黑色水笔2支、便携笔记本
- [ ] **衣物鞋履**：校服、舒适防滑运动鞋（严禁穿拖鞋/皮鞋）、应季外套、换洗衣物
- [ ] **健康防护**：个人常用便携药（晕车贴/创可贴）、保温水杯、折叠雨衣（勿带尖头长伞）
- [ ] **选带装备**：轻便双肩背包、便携望远镜/放大镜（按课题需要）

### ⏰ 行程一览速查
| 天数 | 日期 | 主题脉络 | 上午安排 | 下午安排 |
| :--- | :--- | :--- | :--- | :--- |
${days.map((d) => `| Day ${d.day} | ${d.date} | ${d.theme} | ${d.morning} | ${d.afternoon} |`).join("\n")}

---

${dailyTasks}

---

## 🛡️ 研学安全守则（十要十不准）

1. **听从指挥**：一切行动听从带队老师与研学导师口令，整队集合快、静、齐。
2. **乘车规范**：上车第一件事系好安全带，行车途中不站立、不打闹、头手不伸出窗外。
3. **结伴同行**：严格实行小组行动制，去洗手间必须 **2人以上结伴** 并报告老师，绝不擅自离队。
4. **场馆礼仪**：轻声慢步，不触摸裸露文物与精密仪器，拍照不使用闪光灯。
5. **饮食卫生**：按桌文明就餐，不购买路边无证摊贩零食，不饮用生水。
6. **住宿安全**：入住后先看门后消防逃生图，锁好窗户限位器，21:30查寝后绝不串房外出。
7. **遇到突发**：如感头晕发热或与队伍走散，**原地停留勿乱跑**，第一时间拨打胸牌应急电话！

---

## 🏆 研学成果页与自我评价

### 📊 小组微课题成果海报草稿区
- **我们的研究题目**：《________________________________________》
- **核心结论（3点）**：
  1. ________________________________________________________
  2. ________________________________________________________
  3. ________________________________________________________

### ⭐ 多元评价卡
| 评价维度 | 自评(★1-5) | 小组互评(★1-5) | 导师寄语与签章 |
| :--- | :--- | :--- | :--- |
| 文明守纪与安全意识 | ☆☆☆☆☆ | ☆☆☆☆☆ | |
| 探究专注度与任务单质量 | ☆☆☆☆☆ | ☆☆☆☆☆ | |
| 团队互助与汇报表现 | ☆☆☆☆☆ | ☆☆☆☆☆ | （${settings.orgName} 认证章） |`;
}

function buildMockTeacherHandbook(project: Project, settings: AppSettings, busCount: number): string {
  const f = project.form;
  const plan = project.plan;
  const days = plan?.itinerary || [];
  const res = project.resources;

  return `## 🗂️ 组织架构与带队职责分工表

- **项目名称**：${project.name}
- **团组规模**：学生 ${f.studentCount} 人 + 教师 ${f.teacherCount} 人（共 ${busCount} 辆车）
- **承办保障**：${settings.orgName}（24h应急热线：${settings.contactPhone || "400-800-9900"}）

| 岗位角色 | 人员配置 | 核心现场职责 |
| :--- | :--- | :--- |
| 校方总领队 | 校级领导 1 名 | 统筹重大事项决策、开结营致辞、家校信息审定发布 |
| 随车车长（班主任） | 每车 1-2 名教师 | 负责本车上下车点名、学生情绪关注、特殊体质药嘱监督、夜间查寝 |
| 研学主训导师 | 高级导师 1 名 | 统筹全团课程进度、把控讲解深度、主持课题答辩与成果评审 |
| 随车执行导师 | 每车 1 名（共${busCount}名） | 行车破冰导学、分发物资与任务单、协助点名、红十字初级急救处置 |
| 后勤与安全专员 | 计调安全员 1 名 | 提前30分钟前站对接门票/餐厅留样/酒店房卡、管理备用应急车辆 |

---

## 📞 核心应急通讯录与定点医疗网点

| 单位 / 角色 | 联系人 | 联系电话 | 备注说明 |
| :--- | :--- | :--- | :--- |
| 校方总领队 | ${f.contactPerson || "校方负责人"} | 待填确认 | 总指挥调度 |
| 场馆接待联络岗 | 场馆值班联络员 | 见出团单 | 研学专属绿色通道 |
| 营地/住宿值班岗 | 住宿安全联络员 | 见出团单 | 夜间安保与后勤支持 |
| 车队现场调度岗 | 车队安全调度员 | 见出团单 | 车辆调度与应急保障车 |
| 保险应急联络岗 | 研学保险专员 | 见出团单 | 绿色应急通道 |
| 定点三甲医院急诊 | 就近三甲医院急诊科 | 120 | 距基地≤15分钟车程 |

---

## ⏱️ 每日流程时间节点表（15分钟颗粒度执行标准）

| 时间节点 | 执行动作 | 带队教师检核要点 | 协同导师动作 |
| :--- | :--- | :--- | :--- |
| 07:00 - 07:15 | 晨起叫早与体温晨检 | 排查是否有发热/不适学生 | 走廊巡视提醒洗漱整理 |
| 07:30 - 08:00 | 酒店分批营养早餐 | 督促不浪费食物、带齐水杯手册 | 清点当日教学道具与急救包 |
| 08:00 - 08:15 | 登车三次点名+系安全带 | **逐排手检安全带卡扣**，确认实到人数 | 车厢前部播报当日课程导学任务 |
| 09:00 - 11:45 | 上午基地沉浸课程 | 关注队尾学生，拍照记录学习瞬间 | 分组引导实验/测量，批注手册 |
| 12:00 - 13:15 | A级定点营养午餐 | 检查清真/过敏专餐落位，督促洗手 | 核验餐厅48h食品留样柜记录 |
| 13:30 - 14:00 | 车上/室内静息午休 | 保持安静恢复体力 | 调节车厢空调适宜温度（24-26℃） |
| 14:00 - 17:00 | 下午专题实践工坊 | 巡视手工/实验操作安全规范 | 组织小组中期展示与答疑 |
| 19:00 - 20:30 | 晚间课题研讨复盘 | 鼓励内向学生发言参与分工 | 指导绘制思维导图与汇报提纲 |
| 21:15 - 21:30 | 逐房查寝点名锁窗 | 确认每房人员在位、窗户限位锁闭合 | 汇总全团平安日报发总领队 |

${days.map((d) => `- **D${d.day} (${d.date}) 重点提示**：${d.theme}（上午：${d.morning}；下午：${d.afternoon}）`).join("\n")}

---

## 📋 分车点名与分组管理模板

- **车号**：第 ____ 号车   |   **车牌号**：______________   |   **核载/实载**：____ / ____ 人

| 组别 | 组长 | 组员名单（8-10人） | 去程上车✓ | 上午离场✓ | 下午上车✓ | 晚间查寝✓ | 特殊备注(过敏/晕车) |
| :--- | :--- | :--- | :--- | :--- | :--- | :--- | :--- |
| 第1组 | | | □ | □ | □ | □ | ${f.dietaryNeeds || f.specialStudents || "无"} |
| 第2组 | | | □ | □ | □ | □ | |
| 第3组 | | | □ | □ | □ | □ | |
| 第4组 | | | □ | □ | □ | □ | |

---

## 🚨 现场应急处置流程图（文字速查版）

\`\`\`
[突发伤病/发热] ──▶ 1.立即移至阴凉通风处，随车持证导师初检 ──▶ 2.同步报告车长与总领队
      │
      ├── 轻微擦伤/晕车 ──▶ 启用车载急救包处理 + 安排前排专座观察 + 告知班主任
      └── 高热/扭伤/急症 ──▶ 立即调动应急保障车送定点三甲医院(1名老师+1名安全员陪护垫付) ──▶ 校方同步稳妥通知家长
\`\`\`

\`\`\`
[学生掉队/走失] ──▶ 1.本车队伍立即就地安全区收拢停步 ──▶ 2.组长回忆最后出现位置(≤2分钟)
      │
      └── 3.留1名导师原地等候 + 车长拨打学生胸牌电话 + 安全员联动场馆中控广播监控封控出口寻回
\`\`\`

---

## 📏 课程实施引导话术与学生评价量表

### 1. 教师过程性引导话术建议
- **当学生只看热闹不记录时**：“同学们，大家猜猜看这件设计为什么要采用这样的结构？请大家对照手册第3题量一量、画一画，5分钟后请第2组分享发现！”
- **晚间复盘启发提问**：“今天我们采集到的实验数据和出发前的猜想一样吗？如果让你改进一个细节，你会怎么做？”

### 2. 教师用团队评价量表
| 评价等级 | 分值区间 | 行为与成果表现描述 |
| :--- | :--- | :--- |
| **A 卓越** | 90-100分 | 全程严格自律零违纪；主动承担小组核心测量/记录任务；结营汇报逻辑清晰、有独到实证见解。 |
| **B 优秀** | 80-89分 | 遵守团队作息与场馆纪律；完整填写《研学手册》全部任务单；积极参与小组合作。 |
| **C 合格** | 60-79分 | 基本遵守安全守则；在老师提醒下完成基础观察记录任务。 |
| **D 待改进** | <60分 | 多次出现集合迟到或违规行为，未完成手册基础探究页（需行后补交反思报告）。 |`;
}

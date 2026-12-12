import { z } from "zod";
import { effectiveTheme, IntakeForm } from "@/types/project";
import { IntakeExtractionSchema } from "@/types/schemas";
import { INTAKE_PROMPT, renderPrompt } from "./prompts";
import { callLLMJson, LLMRuntimeConfig, resolveLLMConfig } from "./llm";
import { canonicalQuoteCategory } from "./priceQuotes";

export type IntakeExtractionResult = z.infer<typeof IntakeExtractionSchema>;

const REQUIRED_FIELD_LABELS: Record<string, string> = {
  schoolName: "学校名称",
  grades: "学段年级",
  studentCount: "学生人数",
  teacherCount: "带队教师人数",
  departure: "出发地",
  destination: "目的地",
  startDate: "出发日期",
  endDate: "返程日期",
  courseTheme: "课程主线",
  budgetAmount: "预算金额",
};

const KNOWN_CITIES = [
  "北京", "西安", "杭州", "上海", "南京", "苏州", "成都", "重庆", "长沙",
  "武汉", "广州", "深圳", "厦门", "青岛", "洛阳", "郑州", "天津", "敦煌", "桂林",
];

const GRADE_OPTIONS = [
  "小学一年级", "小学二年级", "小学三年级", "小学四年级", "小学五年级", "小学六年级",
  "初一", "初二", "初三", "高一", "高二", "高三",
];

const COURSE_THEMES = [
  "红色教育", "自然生态", "科技创新", "传统文化", "劳动教育", "地理地质", "职业体验", "国防教育",
];

export function computeMissingRequiredFields(form: Partial<IntakeForm>): string[] {
  const missing: string[] = [];
  if (!form.schoolName?.trim()) missing.push("schoolName");
  if (!form.grades || form.grades.length === 0) missing.push("grades");
  if (!form.studentCount || form.studentCount <= 0) missing.push("studentCount");
  if (!form.teacherCount || form.teacherCount <= 0) missing.push("teacherCount");
  if (!form.departure?.trim()) missing.push("departure");
  if (!form.destination?.trim()) missing.push("destination");
  if (!form.startDate?.trim()) missing.push("startDate");
  if (!form.endDate?.trim()) missing.push("endDate");
  if (!form.courseTheme || !effectiveTheme({ courseTheme: form.courseTheme, customTheme: form.customTheme })) missing.push("courseTheme");
  if (!form.budgetAmount || form.budgetAmount <= 0) missing.push("budgetAmount");
  return missing;
}

function heuristicExtractIntake(message: string, currentForm: IntakeForm, todayStr: string): IntakeExtractionResult {
  const text = message.trim();
  const isStart = /接到.*研学|研学项目|做.*研学|规划.*研学|新建.*项目|设计.*研学/.test(text);
  const isModify = /换成|改成|修改|调整|删除|增加|第三天|第二天|第一天|压缩预算/.test(text);
  const isQuestion = /[？?]|怎么|为什么|多少|能不能|请问/.test(text) && !isStart;

  const extracted: IntakeExtractionResult["extracted"] = {
    schoolName: null,
    grades: null,
    studentCount: null,
    teacherCount: null,
    departure: null,
    destination: null,
    startDate: null,
    endDate: null,
    courseTheme: null,
    budgetType: null,
    budgetAmount: null,
    feeNotes: null,
    accommodation: null,
    transport: null,
    specialNeeds: null,
    teacherFreeMeal: null,
    teacherFreeTicket: null,
    teacherFreeMealTicket: null,
    teacherFreeTransport: null,
    priceQuotes: null,
  };

  // 1. 学校名抽取
  const schoolMatch = text.match(/([\u4e00-\u9fa5A-Za-z0-9]{2,20}(?:中学|小学|学校|附中|附小|实验校|外国语|一中|二中|三中|高中))/);
  if (schoolMatch) {
    extracted.schoolName = schoolMatch[1].replace(
      /^(?:我|我们)?(?:刚刚|刚|新|今天|最近)?(?:接到了一个|接到了|接到|收到了|收到|承接了|承接|负责|来自|是|帮|为|给)+/,
      ""
    );
  }

  // 2. 年级抽取
  const matchedGrades: string[] = [];
  const gradeAliasMap: Array<[RegExp, string[]]> = [
    [/一年级|小一/, ["小学一年级"]],
    [/二年级|小二/, ["小学二年级"]],
    [/三年级|小三/, ["小学三年级"]],
    [/四年级|小四/, ["小学四年级"]],
    [/五年级|小五/, ["小学五年级"]],
    [/六年级|小六/, ["小学六年级"]],
    [/小学高段|五六年级/, ["小学五年级", "小学六年级"]],
    [/初一|七年级/, ["初一"]],
    [/初二|八年级/, ["初二"]],
    [/初三|九年级/, ["初三"]],
    [/初中/, ["初一", "初二"]],
    [/高一/, ["高一"]],
    [/高二/, ["高二"]],
    [/高三/, ["高三"]],
    [/高中/, ["高一", "高二"]],
  ];
  for (const [reg, vals] of gradeAliasMap) {
    if (reg.test(text)) {
      vals.forEach((v) => {
        if (!matchedGrades.includes(v) && GRADE_OPTIONS.includes(v)) matchedGrades.push(v);
      });
    }
  }
  if (matchedGrades.length > 0) extracted.grades = matchedGrades as NonNullable<typeof extracted.grades>;

  // 3. 学生人数 & 老师人数
  const stuMatch = text.match(/(\d+)\s*(?:名|个|位)?\s*学生/) || text.match(/学生\s*(\d+)\s*人?/);
  if (stuMatch) {
    extracted.studentCount = parseInt(stuMatch[1], 10);
  } else {
    const genericPeople = text.match(/(\d{2,4})\s*人(?!均)/);
    if (genericPeople && !currentForm.studentCount) {
      extracted.studentCount = parseInt(genericPeople[1], 10);
    }
  }

  const teaMatch = text.match(/(\d+)\s*(?:名|个|位)?\s*(?:带队)?(?:老师|教师)/) || text.match(/(?:老师|教师)\s*(\d+)\s*人?/);
  if (teaMatch) {
    extracted.teacherCount = parseInt(teaMatch[1], 10);
  }

  // 4. 出发地 & 目的地
  const fromToMatch = text.match(/从([\u4e00-\u9fa5]{2,8}?)(?:出发)?\s*(?:去|到|前往|赴)([\u4e00-\u9fa5]{2,8}?)(?:研学|开展|进行|玩|\d|[，,。 ]|$)/);
  if (fromToMatch) {
    extracted.departure = fromToMatch[1].replace(/市$/, "");
    extracted.destination = fromToMatch[2].replace(/市$/, "");
  } else {
    const depMatch = text.match(/出发地[是为：:\s]*([\u4e00-\u9fa5]{2,6})/) || text.match(/([\u4e00-\u9fa5]{2,5})出发/);
    if (depMatch) extracted.departure = depMatch[1].replace(/市$/, "");

    const destMatch = text.match(/(?:目的地[是为：:\s]*|去|前往|赴)([\u4e00-\u9fa5]{2,6}?)(?:研学|开展|\d|，|,|。|$)/);
    if (destMatch) {
      const candidate = destMatch[1].replace(/市$/, "");
      if (KNOWN_CITIES.some((c) => candidate.includes(c))) {
        extracted.destination = KNOWN_CITIES.find((c) => candidate.includes(c))!;
      } else if (candidate.length >= 2 && candidate.length <= 5) {
        extracted.destination = candidate;
      }
    } else {
      const mentionedCities = KNOWN_CITIES.filter((c) => text.includes(c));
      if (mentionedCities.length === 1 && !currentForm.destination) {
        extracted.destination = mentionedCities[0];
      } else if (mentionedCities.length >= 2) {
        extracted.departure = mentionedCities[0];
        extracted.destination = mentionedCities[1];
      }
    }
  }

  // 5. 日期抽取
  const isoDates = text.match(/20\d{2}[-/.]\d{1,2}[-/.]\d{1,2}/g);
  if (isoDates && isoDates.length >= 2) {
    extracted.startDate = normalizeDate(isoDates[0]);
    extracted.endDate = normalizeDate(isoDates[1]);
  } else if (isoDates && isoDates.length === 1) {
    extracted.startDate = normalizeDate(isoDates[0]);
    const daysMatch = text.match(/(\d+)\s*天/);
    if (daysMatch) {
      extracted.endDate = addDaysToIso(extracted.startDate, parseInt(daysMatch[1], 10) - 1);
    }
  } else {
    const mdRange = text.match(/(\d{1,2})月(\d{1,2})[日号]?\s*(?:到|至|-|~)\s*(?:(\d{1,2})月)?(\d{1,2})[日号]?/);
    if (mdRange) {
      const baseYear = new Date(todayStr).getFullYear();
      const m1 = parseInt(mdRange[1], 10);
      const d1 = parseInt(mdRange[2], 10);
      const m2 = mdRange[3] ? parseInt(mdRange[3], 10) : m1;
      const d2 = parseInt(mdRange[4], 10);
      extracted.startDate = `${baseYear}-${String(m1).padStart(2, "0")}-${String(d1).padStart(2, "0")}`;
      extracted.endDate = `${baseYear}-${String(m2).padStart(2, "0")}-${String(d2).padStart(2, "0")}`;
    } else if (/下周/.test(text)) {
      const base = new Date(todayStr);
      base.setDate(base.getDate() + 7);
      const s = base.toISOString().slice(0, 10);
      const daysM = text.match(/(\d+)\s*天/);
      const dCount = daysM ? parseInt(daysM[1], 10) : 3;
      extracted.startDate = s;
      extracted.endDate = addDaysToIso(s, dCount - 1);
    }
  }

  // 6. 课程主线
  for (const theme of COURSE_THEMES) {
    if (text.includes(theme)) {
      extracted.courseTheme = theme;
      break;
    }
  }
  if (!extracted.courseTheme) {
    if (/科技|AI|人工智能|航天|机器人|科学/.test(text)) extracted.courseTheme = "科技创新";
    else if (/历史|古建|博物馆|非遗|古都|文化|秦汉|盛唐/.test(text)) extracted.courseTheme = "传统文化";
    else if (/红色|革命|爱国|党建|纪念馆/.test(text)) extracted.courseTheme = "红色教育";
    else if (/生态|湿地|自然|植物|观鸟|环保/.test(text)) extracted.courseTheme = "自然生态";
    else if (/劳动|采茶|农耕|手作/.test(text)) extracted.courseTheme = "劳动教育";
    else if (/地质|地貌|地理/.test(text)) extracted.courseTheme = "地理地质";
    else if (/国防|军事|军训/.test(text)) extracted.courseTheme = "国防教育";
  }

  // 7. 预算
  const perBudget =
    text.match(/人均(?:预算)?[约大概是为：:\s]*(\d+(?:\.\d+)?)\s*(?:元|块)?/) ||
    text.match(/(\d{3,5})\s*元?\s*\/\s*人/);
  const totalBudget =
    text.match(/总预算[约大概是为：:\s]*(\d+(?:\.\d+)?)\s*(万|元)?/) ||
    text.match(/预算总额[约大概是为：:\s]*(\d+(?:\.\d+)?)\s*(万|元)?/);

  if (perBudget) {
    extracted.budgetType = "per_person";
    extracted.budgetAmount = parseFloat(perBudget[1]);
  } else if (totalBudget) {
    extracted.budgetType = "total";
    const val = parseFloat(totalBudget[1]);
    extracted.budgetAmount = totalBudget[2] === "万" ? val * 10000 : val;
  } else {
    const simpleBudget = text.match(/预算[约大概是为：:\s]*(\d+(?:\.\d+)?)\s*(万|元)?/);
    if (simpleBudget) {
      const val = parseFloat(simpleBudget[1]);
      if (simpleBudget[2] === "万" || val >= 20000) {
        extracted.budgetType = "total";
        extracted.budgetAmount = simpleBudget[2] === "万" ? val * 10000 : val;
      } else {
        extracted.budgetType = "per_person";
        extracted.budgetAmount = val;
      }
    }
  }

  // 7.5 老师免费政策与分项单价指令（疑问句如「老师免费吗？」不落地任何写入）
  const isQuestioning = /[？?]/.test(text) || /吗[。！!]?$/.test(text);
  const teacherFreeAll =
    !isQuestioning &&
    /(?:老师|教师|带队)(?:们)?(?:全部免费|全部都免费|全免费|全都免费|全免|全都免|都免费|均免费|都不收费|均不收费|都免|均免)/.test(text);
  const mentionsTeacherFree = (categoryPattern: string) => {
    // freeToken 前置负向后发，避免把「不免/不免费」误判成免费
    const freeToken = `(?<!不)(?:免费|免票|免单|免收|免除|免|不收费)`;
    return (
      new RegExp(`(?:老师|教师|带队)[^，。；,;]{0,8}(?:${categoryPattern})[^，。；,;]{0,4}${freeToken}`).test(text) ||
      new RegExp(`(?:老师|教师|带队)[^，。；,;]{0,4}${freeToken}[^，。；,;]{0,3}(?:${categoryPattern})`).test(text) ||
      new RegExp(`${freeToken}[^，。；,;]{0,4}(?:老师|教师)[^，。；,;]{0,4}(?:${categoryPattern})`).test(text)
    );
  };
  if (teacherFreeAll || (!isQuestioning && mentionsTeacherFree("餐饮|餐费|伙食"))) {
    extracted.teacherFreeMeal = true;
  }
  if (teacherFreeAll || (!isQuestioning && mentionsTeacherFree("门票|基地门票|景点门票"))) {
    extracted.teacherFreeTicket = true;
  }
  if (teacherFreeAll || (!isQuestioning && mentionsTeacherFree("交通|大巴|车费"))) {
    extracted.teacherFreeTransport = true;
  }

  const quoteCategoryPatterns: Array<[RegExp, string]> = [
    [/门票/, "门票"],
    [/住宿|酒店|房费/, "住宿"],
    [/交通|大巴|车费/, "交通"],
    [/餐饮|餐费|伙食/, "餐饮"],
    [/讲师|教官|导师/, "讲师"],
    [/保险/, "保险"],
    [/物料|道具/, "物料"],
  ];
  const basisOf = (
    cat: string,
    snippet: string
  ): "per_person" | "per_person_meal" | "per_day" | "flat" | "per_unit" => {
    if (/餐饮/.test(cat)) {
      return /(?:每餐|\/餐|餐标)/.test(snippet) ? "per_person_meal" : "per_person";
    }
    if (/讲师|教官|导师|教练/.test(cat)) {
      return /(?:每天|一天|\/天|每日|按天)/.test(snippet) ? "per_day" : "flat";
    }
    if (/门票|基地|保险|交通/.test(cat)) return "per_person";
    return "per_unit";
  };
  const quotes: Array<{
    category: string;
    unitPrice: number;
    pricingBasis: "per_person" | "per_person_meal" | "per_day" | "flat" | "per_unit";
  }> = [];
  for (const [catRe, cat] of quoteCategoryPatterns) {
    // 「门票每人135」「餐饮每人每餐40元」「讲师每天1200元」——要求带「每X」或「元/块」单位，避免误吞天数人数
    const category = `(?:${catRe.source})`;
    const suffix = "(?:\\s*(?:/|每)\\s*(?:人[·/]?)?(?:人|餐|天|晚|间|套|份|辆))?";
    const m =
      text.match(new RegExp(category + "[^，。；,;\\d]{0,8}?(?:每人)?每(?:人|餐|天|晚|间|套|份|辆)[^，。；,;\\d]{0,4}?(\\d+(?:\\.\\d+)?)\\s*(?:元|块)?" + suffix)) ||
      text.match(new RegExp(category + "[^，。；,;\\d]{0,6}?(\\d+(?:\\.\\d+)?)\\s*(?:元|块)" + suffix));
    if (m) {
      const val = parseFloat(m[1]);
      if (val > 0 && !quotes.some((q) => q.category === cat)) {
        quotes.push({ category: cat, unitPrice: val, pricingBasis: basisOf(cat, m[0]) });
      }
    }
  }
  if (quotes.length > 0) {
    extracted.priceQuotes = quotes;
  }

  // 8. 非必填偏好
  if (/高铁|大巴|飞机/.test(text)) {
    const m = text.match(/(高铁往返|高铁|豪华大巴|大巴|飞机)/);
    if (m) extracted.transport = m[1];
  }
  if (/清真|过敏|素食|忌口/.test(text)) {
    extracted.specialNeeds = text.match(/[^，。；,;]*(?:清真|过敏|素食|忌口)[^，。；,;]*/)?.[0] || "含特殊餐饮要求";
  }
  if (/四星|三星|快捷|营地|标间/.test(text)) {
    extracted.accommodation = text.match(/[^，。；,;]*(?:四星|三星|快捷|营地|标间)[^，。；,;]*/)?.[0] || null;
  }

  // 合并已有表单判断仍缺失项
  const merged: IntakeForm = {
    ...currentForm,
    schoolName: extracted.schoolName ?? currentForm.schoolName,
    grades: extracted.grades ?? currentForm.grades,
    studentCount: extracted.studentCount ?? currentForm.studentCount,
    teacherCount: extracted.teacherCount ?? currentForm.teacherCount,
    departure: extracted.departure ?? currentForm.departure,
    destination: extracted.destination ?? currentForm.destination,
    startDate: extracted.startDate ?? currentForm.startDate,
    endDate: extracted.endDate ?? currentForm.endDate,
    courseTheme: extracted.courseTheme ?? currentForm.courseTheme,
    budgetType: extracted.budgetType ?? currentForm.budgetType,
    budgetAmount: extracted.budgetAmount ?? currentForm.budgetAmount,
  };

  const missingRequired = computeMissingRequiredFields(merged);
  const hasAnyExtracted = Object.values(extracted).some((v) => v !== null && v !== undefined);

  let intent: IntakeExtractionResult["intent"] = "other";
  if (isStart) intent = "start_project";
  else if (hasAnyExtracted) intent = "fill_form";
  else if (isModify) intent = "modify";
  else if (isQuestion) intent = "ask_question";
  else intent = "chitchat";

  let followUpQuestion = "";
  if (missingRequired.length > 0) {
    const top3 = missingRequired.slice(0, 3);
    const labels = top3.map((k) => {
      if (k === "teacherCount" && merged.studentCount > 0) {
        const suggested = Math.max(1, Math.ceil(merged.studentCount / 15));
        return `带队教师人数（按 1:15 安全师生比建议约配 ${suggested} 名老师）`;
      }
      if (k === "startDate" || k === "endDate") {
        const daysOnly = text.match(/(\d+)\s*天/);
        return daysOnly ? `具体起止日期（已了解行程约 ${daysOnly[1]} 天）` : REQUIRED_FIELD_LABELS[k];
      }
      return REQUIRED_FIELD_LABELS[k] || k;
    });
    const dedupLabels = Array.from(new Set(labels));
    followUpQuestion = `请补充确认：${dedupLabels.join("、")}？您可以直接在右侧表单填写，也可以在对话里直接告诉我。`;
  }

  return {
    intent,
    extracted,
    missingRequired,
    followUpQuestion,
  };
}

function normalizeDate(raw: string): string {
  const parts = raw.split(/[-/.]/);
  return `${parts[0]}-${parts[1].padStart(2, "0")}-${parts[2].padStart(2, "0")}`;
}

function addDaysToIso(iso: string, addDays: number): string {
  const d = new Date(iso);
  d.setUTCDate(d.getUTCDate() + addDays);
  return d.toISOString().slice(0, 10);
}

export async function analyzeUserIntake(params: {
  userMessage: string;
  currentForm: IntakeForm;
  config?: LLMRuntimeConfig;
  /** 用户附带的图片（如需求聊天记录截图、表格照片），需一并读取抽取 */
  images?: string[];
}): Promise<IntakeExtractionResult> {
  const today = new Date().toISOString().slice(0, 10);
  const resolved = resolveLLMConfig(params.config);

  if (resolved.enabled) {
    try {
      const prompt = renderPrompt(INTAKE_PROMPT, {
        user_message: params.userMessage,
        current_form: JSON.stringify(params.currentForm),
        today,
      });
      const llmResult = await callLLMJson({
        prompt,
        images: params.images,
        schema: IntakeExtractionSchema,
        config: params.config,
        maxTokens: 2048,
        disableThinking: true,
      });

      // 确定性补漏：LLM 对「老师全部免费」类复合指令常只抽出一半。
      // 本地正则对这些高确定性模式零误伤，仅补 LLM 留空的字段，绝不覆盖其判断。
      const heuristic = heuristicExtractIntake(params.userMessage, params.currentForm, today);
      const mergedExtracted = { ...llmResult.extracted };
      // 兼容旧版合并字段：若上游仍输出 teacherFreeMealTicket，则映射到两个独立开关后立即废弃旧字段
      if (mergedExtracted.teacherFreeMeal == null && mergedExtracted.teacherFreeMealTicket != null) {
        mergedExtracted.teacherFreeMeal = mergedExtracted.teacherFreeMealTicket;
      }
      if (mergedExtracted.teacherFreeTicket == null && mergedExtracted.teacherFreeMealTicket != null) {
        mergedExtracted.teacherFreeTicket = mergedExtracted.teacherFreeMealTicket;
      }
      delete mergedExtracted.teacherFreeMealTicket;

      if (mergedExtracted.teacherFreeMeal == null && heuristic.extracted.teacherFreeMeal != null) {
        mergedExtracted.teacherFreeMeal = heuristic.extracted.teacherFreeMeal;
      }
      if (mergedExtracted.teacherFreeTicket == null && heuristic.extracted.teacherFreeTicket != null) {
        mergedExtracted.teacherFreeTicket = heuristic.extracted.teacherFreeTicket;
      }
      if (mergedExtracted.teacherFreeTransport == null && heuristic.extracted.teacherFreeTransport != null) {
        mergedExtracted.teacherFreeTransport = heuristic.extracted.teacherFreeTransport;
      }
      const llmQuotes = Array.isArray(mergedExtracted.priceQuotes) ? mergedExtracted.priceQuotes : [];
      const heurQuotes = Array.isArray(heuristic.extracted.priceQuotes) ? heuristic.extracted.priceQuotes : [];
      const missedQuotes = heurQuotes.filter(
        (hq) => !llmQuotes.some((lq) => canonicalQuoteCategory(lq.category) === canonicalQuoteCategory(hq.category))
      );
      if (missedQuotes.length > 0) {
        mergedExtracted.priceQuotes = [...llmQuotes, ...missedQuotes];
      }

      return { ...llmResult, extracted: mergedExtracted };
    } catch {
      // 大模型不可达时平滑回退本地解析
    }
  }

  return heuristicExtractIntake(params.userMessage, params.currentForm, today);
}

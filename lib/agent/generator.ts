import {
  AppSettings,
  DocumentSection,
  Project,
  StudyDocument,
  effectiveTheme,
} from "@/types/project";
import { generateId } from "@/lib/utils";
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

function buildOrgProfilePromptText(settings: AppSettings): string {
  const parts = [
    settings.orgName?.trim() ? `承办机构：${settings.orgName.trim()}` : "",
    settings.orgQualification?.trim() ? `资质：${settings.orgQualification.trim()}` : "",
    settings.orgStyle?.trim() ? `文风：${settings.orgStyle.trim()}` : "",
  ].filter(Boolean);
  return parts.length > 0
    ? parts.join("；")
    : "未指定特定承办机构与资质编号（请保持中性客观表述，严禁虚构机构名称、资质号或联系电话）";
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
  if (!resolved.enabled) {
    throw new Error("未配置可用的大模型 API Key，无法生成研学方案章节，请在右上角「设置」或 .env.local 中配置后重试。");
  }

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
      form_json: JSON.stringify({ ...params.project.form, courseTheme: effectiveTheme(params.project.form) }),
      plan_json: JSON.stringify(params.project.plan),
      resource_json: JSON.stringify({
        resources: params.project.resources,
        budget: params.project.budget,
      }),
      kb_snippets: params.kbSnippets || "遵循教育部研学意见与2022版新课标及LB/T 054安全规范",
      previous_sections_summary: prevSummary || "首章开始",
      org_profile: buildOrgProfilePromptText(params.settings),
    }) + directiveNote;

  const sys = renderPrompt(SYSTEM_PROMPT, {
    project_state: params.project.status,
    current_step: `Step 4 方案生成 · ${secMeta.title}`,
    working_memory: `${params.project.name}（${params.project.form.departure || "待定"}→${params.project.form.destination || "待定"}，${params.project.form.days}天）`,
    long_term_memory: buildOrgProfilePromptText(params.settings),
  });

  try {
    const text = await callLLMText({
      prompt,
      system: sys,
      config: params.config,
      temperature: 0.45,
      maxTokens: 6144,
    });
    if (!text.trim()) {
      throw new Error("大模型返回内容为空");
    }
    return text.trim();
  } catch (err: unknown) {
    const msg = err instanceof Error ? err.message : String(err);
    throw new Error(`生成章节「${secMeta.title}」失败：${msg}`);
  }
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
  if (!resolved.enabled) {
    throw new Error("未配置可用的大模型 API Key，无法执行章节精修，请在右上角「设置」或 .env.local 中配置后重试。");
  }

  const sys = renderPrompt(SYSTEM_PROMPT, {
    project_state: params.project.status,
    current_step: `Step 4 章节精修 · ${params.sectionTitle}`,
    working_memory: `${params.project.name}（${params.project.form.departure || "待定"}→${params.project.form.destination || "待定"}，${params.project.form.days}天）`,
    long_term_memory: "无",
  });

  try {
    const text = await callLLMText({
      system: sys,
      prompt: `章节标题：${params.sectionTitle}\n任务要求：${modeDesc[params.mode]}\n硬性约束：严禁编造任何用户未明确点名的具体场馆/园区/博物馆名称（未确认具体场馆时如实写“研学场馆（待确认）”等中性表述），严禁篡改用户指定的时间节点。\n\n原章节内容：\n${params.currentContent}\n\n请直接输出修改后的章节 Markdown（以 ## ${params.sectionTitle} 开头）：`,
      config: params.config,
      maxTokens: 6144,
    });
    if (!text.trim()) {
      throw new Error("大模型返回内容为空");
    }
    return text.trim();
  } catch (err: unknown) {
    const msg = err instanceof Error ? err.message : String(err);
    throw new Error(`精修章节「${params.sectionTitle}」失败：${msg}`);
  }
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
  const gradeStr = f.grades.join("、") || "参团学生";

  const resolved = resolveLLMConfig(params.config);
  if (!resolved.enabled) {
    throw new Error(`未配置可用的大模型 API Key，无法生成《研学手册（${versionLabel}）》，请在右上角「设置」或 .env.local 中配置后重试。`);
  }

  const allowPriceOrSupplier = userExplicitlyRequestedHandbookPriceOrSupplier(
    params.project.userDirectives
  );

  const directiveNote =
    params.project.userDirectives && params.project.userDirectives.length > 0
      ? `\n\n【用户在对话框明确下达的最高优先级要求（必须 100% 严格照做）】\n${params.project.userDirectives
          .map((d, i) => `${i + 1}. ${d}`)
          .join("\n")}`
      : "";
  const handbookFormPayload = allowPriceOrSupplier
    ? { ...f, courseTheme: effectiveTheme(f) }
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
        courseTheme: effectiveTheme(f),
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
    working_memory: `${params.project.name}（${f.departure || "待定"}→${f.destination || "待定"}，${f.days}天）`,
    long_term_memory: buildOrgProfilePromptText(params.settings),
  });

  let fullMd = "";
  try {
    fullMd = await callLLMText({
      prompt,
      system: sys,
      config: params.config,
      temperature: 0.5,
      maxTokens: 6144,
    });
  } catch (err: unknown) {
    const msg = err instanceof Error ? err.message : String(err);
    throw new Error(`生成《研学手册（${versionLabel}）》失败：${msg}`);
  }

  if (!fullMd.trim()) {
    throw new Error(`生成《研学手册（${versionLabel}）》失败：大模型返回内容为空`);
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

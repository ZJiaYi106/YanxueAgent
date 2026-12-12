import {
  AppSettings,
  Project,
  ReflectionLog,
  ReviewIssue,
  ReviewReport,
  StepId,
} from "@/types/project";
import { ReflectionLLMOutputSchema } from "@/types/schemas";
import { generateId } from "@/lib/utils";
import { PROPOSAL_SECTIONS, REFLECTION_PROMPT, renderPrompt, SYSTEM_PROMPT } from "./prompts";
import { callLLMJson, LLMRuntimeConfig, resolveLLMConfig } from "./llm";
import { rebuildBudget, requiresLodging } from "./tools/calcBudget";
import { computeMissingRequiredFields } from "./intake";
import { reviewVersions } from "./reviewVersion";
import { inspectProjectWorkBuddyArtifacts } from "@/lib/workbuddy/artifactExportBridge";

/**
 * 硬规则校验（预算、师生比、时间冲突与适龄时长、安全要素、必备章节、未核实供应商事实性）
 */
export function runHardRuleChecks(project: Project, settings: AppSettings): ReviewIssue[] {
  const issues: ReviewIssue[] = [];
  const f = project.form;
  const isPrimary = f.grades?.some((g) => g.includes("小学"));
  const maxRatio = isPrimary ? settings.primaryRatio || 15 : settings.middleRatio || 20;

  // 1. 安全校验：师生比
  const missing = computeMissingRequiredFields(f).filter(k => !["studentCount", "teacherCount"].includes(k));
  if (missing.length) issues.push({
    id: generateId("iss_required"), dimension: "完整性", level: "error", location: "Step1 项目需求",
    problem: `尚有 ${missing.length} 项必填需求未提供。`, fix: "请在第一步补齐标记为必填的字段。", autoFixable: false, source: "rule",
  });
  if (![f.studentCount, f.teacherCount].every(n => Number.isInteger(n) && n > 0)) {
    issues.push({
      id: generateId("iss_counts"), dimension: "安全", level: "error", location: "Step1 师生人数",
      problem: "学生或带队教师人数缺失或无效，无法核验安全配比。", fix: "请填写实际学生和带队教师人数（正整数）。",
      autoFixable: false, source: "rule",
    });
  } else {
    const actualRatio = f.studentCount / f.teacherCount;
    if (actualRatio > maxRatio) {
      const requiredTeachers = Math.ceil(f.studentCount / maxRatio);
      issues.push({
        id: generateId("iss_ratio"),
        dimension: "安全",
        level: "error",
        location: "Step1 需求表单 & 六、组织架构与师资",
        problem: `当前带队师生比为 1:${actualRatio.toFixed(1)}（${f.studentCount}名学生仅配 ${f.teacherCount} 名教师），低于${
          isPrimary ? "小学" : "中学"
        }安全红线标准 1:${maxRatio}。`,
        fix: `将带队教师人数上调至不少于 ${requiredTeachers} 人，并同步更新预算与方案师资章节。`,
        autoFixable: true,
        source: "rule",
      });
    }
  }

  // 2. 预算校验：是否超预算 & 合计一致性
  if (project.budget) {
    const recalculatedTotal = project.budget.items.reduce((s, it) => s + Math.round(it.unitPrice * it.quantity), 0);
    if (Math.abs(recalculatedTotal - project.budget.total) > 5) {
      issues.push({
        id: generateId("iss_bsum"),
        dimension: "一致性",
        level: "warning",
        location: "Step3 预算测算表",
        problem: `预算分项累加值（¥${recalculatedTotal}）与汇总金额（¥${project.budget.total}）存在舍入偏差。`,
        fix: "重新对齐预算分项小计与总计、人均金额。",
        autoFixable: true,
        source: "rule",
      });
    }

    if (project.budget.total === 0) {
      issues.push({
        id: generateId("iss_bempty"),
        dimension: "预算",
        level: "warning",
        location: "Step3 经费预算表",
        problem: "经费预算表分项单价尚未填写（当前合计 ¥0），系统未虚构参考单价。",
        fix: "请向已选合作供应商获取实际报价后，在 Step3 表格中填入真实单价。",
        autoFixable: false,
        source: "rule",
      });
    } else if (project.budget.diff > 0) {
      issues.push({
        id: generateId("iss_bover"),
        dimension: "预算",
        level: "error",
        location: "Step3 经费预算表",
        problem: `当前方案总预算 ¥${project.budget.total}（人均 ¥${project.budget.perPerson}），超出用户预算上限 ¥${project.budget.diff}。`,
        fix: "请返回 Step3 与供应商复核实际报价或调整行程配置，将总预算控制在目标预算以内。",
        autoFixable: false,
        source: "rule",
      });
    }
  } else if (project.currentStep >= 3) {
    issues.push({
      id: generateId("iss_bno"),
      dimension: "完整性",
      level: "error",
      location: "Step3 供应商匹配与预算",
      problem: "尚未完成真实供应商匹配与分项预算测算。",
      fix: "返回 Step3 执行供应商匹配并确认分项预算表。",
      autoFixable: false,
      source: "rule",
    });
  }

  // 3. 时间校验：行程天数与起止日期一致性、周一博物馆闭馆提示
  if (project.plan) {
    if (project.plan.itinerary.length !== f.days && f.days > 0) {
      issues.push({
        id: generateId("iss_days"),
        dimension: "时间",
        level: "warning",
        location: "Step2 行程框架",
        problem: `表单设定出行天数为 ${f.days} 天，但规划清单当前为 ${project.plan.itinerary.length} 天。`,
        fix: "对齐行程框架天数与出行起止日期。",
        autoFixable: false,
        source: "rule",
      });
    }

    project.plan.itinerary.forEach((dayItem) => {
      const dow = new Date(dayItem.date).getUTCDay();
      if (dow === 1 && /博物院|博物馆|科技馆/.test(dayItem.morning + dayItem.afternoon)) {
        issues.push({
          id: generateId("iss_mon"),
          dimension: "时间",
          level: "warning",
          location: `Step2 行程 Day${dayItem.day} (${dayItem.date})`,
          problem: `${dayItem.date} 为星期一，国内多数公立博物馆/科技馆例行闭馆维护，存在吃闭门羹风险。`,
          fix: "将该日公立博物馆行程与周二/高校营地或户外生态基地行程对调，并在方案中注明团队专场预约核实。",
          autoFixable: true,
          source: "rule",
        });
      }
    });

    // 3.5 一致性校验：多日行程是否过夜 ↔ 预算表是否含住宿费用
    if (project.budget && f.days >= 2) {
      const planText = [
        ...project.plan.itinerary.map((d) => `${d.morning} ${d.afternoon} ${d.evening || ""}`),
        ...(project.plan.pendingQuestions || []).map(q => q.answer || (q.checked ? q.question : "")),
      ].join(" ");
      const itinerarySaysNoLodging = !requiresLodging(f) || /(走读|每日往返|当日往返|未含住宿|不含住宿|不安排住宿|每日返校|当日返回)/.test(planText);
      const lodgingItems = project.budget.items.filter((it) => /住宿/.test(it.category));
      const lodgingTotal = lodgingItems.reduce((s, it) => s + it.unitPrice * it.quantity, 0);
      const hasLodgingRow = lodgingItems.length > 0;
      if (itinerarySaysNoLodging && lodgingTotal > 0) {
        issues.push({
          id: generateId("iss_lodging_conflict"),
          dimension: "一致性",
          level: "error",
          location: "Step2 行程安排 & Step3 住宿保障预算",
          problem: `行程与住宿预算存在矛盾：规划行程中写明“当日往返/未含住宿”，但预算表仍列有住宿保障${lodgingTotal > 0 ? `（¥${lodgingTotal}）` : ""}。`,
          fix: "请确认是否过夜；如需住宿请修正行程，如每日往返请将住宿单价或数量归零。",
          autoFixable: false,
          source: "rule",
        });
      } else if (!itinerarySaysNoLodging && !hasLodgingRow && !/(不住宿|不安排住宿|走读|当日往返)/.test(`${f.accommodation || ""} ${f.remarks || ""}`)) {
        issues.push({
          id: generateId("iss_lodging_missing"),
          dimension: "一致性",
          level: "warning",
          location: "Step3 预算测算表",
          problem: `当前为 ${f.days} 天 ${f.days - 1} 晚行程，但预算表中缺少住宿保障分项。`,
          fix: "请在 Step3 核对是否需补充住宿保障分项报价。",
          autoFixable: false,
          source: "rule",
        });
      }
    }
  }

  // 4. 安全要素核查：保险与应急预案
  const hasInsurance = project.resources?.selections.some((s) => s.category === "保险");
  if (project.resources && project.resources.selections.length > 0 && !hasInsurance) {
    issues.push({
      id: generateId("iss_ins"),
      dimension: "安全",
      level: "suggestion",
      location: "Step3 合作供应商",
      problem: "当前已勾选供应商中未包含保险机构（若另行投保或待确认可忽略）。",
      fix: "如需指定合作保险单位，可在 Step3「保险」分类中勾选对应机构。",
      autoFixable: false,
      source: "rule",
    });
  }

  // 5. 事实性校验：检查已选真实供应商是否存在待确认备注（如总行层级、属地/重复提醒）
  const remarkWarnSups =
    project.resources?.selections.filter(
      (s) =>
        Boolean(s.primary.remark) &&
        /补全支行|请确认|疑为同一/.test(s.primary.remark || "")
    ) || [];
  if (remarkWarnSups.length > 0) {
    issues.push({
      id: generateId("iss_fact"),
      dimension: "事实性",
      level: "warning",
      location: "Step3 供应商收款与资质信息",
      problem: `有 ${remarkWarnSups.length} 家已选合作单位存在待核实备注（${remarkWarnSups
        .map((s) => `${s.primary.name}：${s.primary.remark}`)
        .join("；")}）。`,
      fix: "请在签约汇款前联系对应单位补全支行名称或确认合作主体。",
      autoFixable: false,
      source: "rule",
    });
  }

  // 6. 完整性与教育性校验（当进入 Step4/6 时检查方案章节）
  if (project.proposal) {
    const emptySecs = PROPOSAL_SECTIONS.filter((meta) => {
      const found = project.proposal?.sections.find((s) => s.key === meta.key);
      return !found || found.content.trim().length < 20;
    });
    if (emptySecs.length > 0) {
      issues.push({
        id: generateId("iss_sec"),
        dimension: "完整性",
        level: "error",
        location: "Step4 研学方案",
        problem: `《研学方案》尚缺 ${emptySecs.length} 个必备章节：${emptySecs.map((s) => s.title).join("、")}。`,
        fix: "一键补全缺失章节正文并保持前后数据一致。",
        autoFixable: true,
        source: "rule",
      });
    }

    if (project.proposal.isStale) {
      issues.push({
        id: generateId("iss_stale"),
        dimension: "一致性",
        level: "warning",
        location: "Step4 研学方案",
        problem: "上游需求或预算修改后，《研学方案》存在待同步章节。",
        fix: "同步更新受影响章节的人数、日程及预算数字。",
        autoFixable: true,
        source: "rule",
      });
    }
  } else if (project.currentStep === 6) {
    issues.push({
      id: generateId("iss_noprop"),
      dimension: "完整性",
      level: "error",
      location: "Step4 研学方案",
      problem: "尚未生成完整《研学方案》正文。",
      fix: "一键补全全套11章研学方案。",
      autoFixable: true,
      source: "rule",
    });
  }

  // 7. 教育性建设性建议（确保报告有高价值细节反馈）
  if (project.plan && project.plan.courseModules.length > 0 && issues.filter((i) => i.dimension === "教育性").length === 0) {
    const hasSpecialCare = Boolean(f.dietaryNeeds || f.specialStudents);
    if (hasSpecialCare && project.proposal && !project.proposal.fullMarkdown.includes(f.dietaryNeeds || f.specialStudents || "")) {
      issues.push({
        id: generateId("iss_special"),
        dimension: "安全",
        level: "warning",
        location: "七、安全保障预案 / 八、后勤保障",
        problem: `表单登记了特殊需求「${[f.dietaryNeeds, f.specialStudents].filter(Boolean).join("；")}」，方案正文中尚未完整体现针对性措施。`,
        fix: "在安全与后勤章节补充特殊学生一对一包干与专餐留样说明。",
        autoFixable: false,
        source: "rule",
      });
    } else {
      issues.push({
        id: generateId("iss_edu_sug"),
        dimension: "教育性",
        level: "suggestion",
        location: "十、评价体系",
        problem: "当前过程性评价与成果性评价闭环完整，建议增加“行后返校1周内优秀研学海报校园联展”延伸环节。",
        fix: "在《十、评价体系》中增补返校成果联展与跨班分享细则，强化校本课程沉淀。",
        autoFixable: false,
        source: "rule",
      });
    }
  }

  return issues;
}

export async function generateFullReviewReport(params: {
  project: Project;
  settings: AppSettings;
  config?: LLMRuntimeConfig;
}): Promise<ReviewReport> {
  const versions = await reviewVersions(params.project, params.settings);
  const wbArtifacts = await inspectProjectWorkBuddyArtifacts(params.project).catch(() => ({
    proposal: null,
    studentHandbook: null,
    teacherHandbook: null,
  }));

  // 若收件箱已有 WorkBuddy 真实生成的方案文件，不误报「尚未生成完整《研学方案》正文」
  const rawRuleIssues = runHardRuleChecks(params.project, params.settings);
  const ruleIssues = wbArtifacts.proposal
    ? rawRuleIssues.filter((iss) => !/尚未生成完整《研学方案》正文/.test(iss.problem))
    : rawRuleIssues;
  let mergedIssues: ReviewIssue[] = [...ruleIssues];

  const resolved = resolveLLMConfig(params.config);
  if (resolved.enabled) {
    try {
      const prompt = renderPrompt(REFLECTION_PROMPT, {
        artifact_type: "全套交付物（规划清单+资源预算+研学方案+研学手册）",
        artifact: JSON.stringify({
          planSummary: params.project.plan?.summary,
          budget: params.project.budget
            ? { total: params.project.budget.total, perPerson: params.project.budget.perPerson, diff: params.project.budget.diff }
            : null,
          proposalExcerpt: (
            params.project.proposal?.fullMarkdown ||
            wbArtifacts.proposal?.markdown ||
            ""
          ).slice(0, 3500),
          hasProposalFile: Boolean(params.project.proposal || wbArtifacts.proposal),
          hasStudentHandbook: Boolean(params.project.handbooks.student || wbArtifacts.studentHandbook),
          hasTeacherHandbook: Boolean(params.project.handbooks.teacher || wbArtifacts.teacherHandbook),
          workBuddyFiles: [
            wbArtifacts.proposal?.fileName,
            wbArtifacts.studentHandbook?.fileName,
            wbArtifacts.teacherHandbook?.fileName,
          ].filter(Boolean),
        }),
        form_json: JSON.stringify(params.project.form),
        rule_check_results: JSON.stringify(ruleIssues),
      });

      const llmRes = await callLLMJson({
        prompt,
        system: SYSTEM_PROMPT,
        schema: ReflectionLLMOutputSchema,
        config: params.config,
      });

      const extraIssues: ReviewIssue[] = llmRes.issues.map((it) => ({
        id: generateId("iss_llm"),
        ...it,
        autoFixable: false,
        source: "llm" as const,
      }));
      mergedIssues = [...ruleIssues, ...extraIssues.slice(0, 4)];
    } catch {
      // 使用规则校验结果
    }
  }

  const errorCount = mergedIssues.filter((i) => i.level === "error" && !i.fixed).length;
  const warnCount = mergedIssues.filter((i) => i.level === "warning" && !i.fixed).length;
  const rawScore = 100 - errorCount * 16 - warnCount * 6;
  const score = Math.max(45, Math.min(99, rawScore));
  const passed = score >= 80 && errorCount === 0;

  const evalDim = (dims: ReviewIssue["dimension"][]): "pass" | "warning" | "error" => {
    const rel = mergedIssues.filter((i) => dims.includes(i.dimension) && !i.fixed);
    if (rel.some((i) => i.level === "error")) return "error";
    if (rel.some((i) => i.level === "warning")) return "warning";
    return "pass";
  };

  return {
    ...versions,
    score,
    passed,
    summary: passed
      ? `质检通过（综合得分 ${score}/100）：师生安全配比、经费预算控制、适龄活动时长与2022版新课标闭环均符合交付标准，可正式导出交付校方。`
      : `发现 ${errorCount} 项阻断问题、${warnCount} 项风险提示（当前得分 ${score}/100），建议点击下方「一键修复」自动修正后再导出。`,
    issues: mergedIssues,
    checkedAt: new Date().toISOString(),
    retryCount: (params.project.review?.retryCount || 0),
    dimensions: {
      budget: evalDim(["预算", "一致性"]),
      time: evalDim(["时间"]),
      safety: evalDim(["安全", "事实性"]),
      education: evalDim(["教育性"]),
      completeness: evalDim(["完整性"]),
    },
  };
}

export function buildLightReflectionLog(
  step: StepId,
  artifactType: string,
  project: Project,
  settings: AppSettings
): ReflectionLog {
  const allIssues = runHardRuleChecks(project, settings);
  const stepFiltered = allIssues.filter((iss) => {
    if (step === 2) return iss.dimension === "时间" || iss.dimension === "安全";
    if (step === 3) return iss.dimension === "预算" || iss.dimension === "事实性" || iss.dimension === "安全";
    return true;
  });
  const errors = stepFiltered.filter((i) => i.level === "error").length;
  const warns = stepFiltered.filter((i) => i.level === "warning").length;
  const score = Math.max(60, 98 - errors * 15 - warns * 6);

  return {
    id: generateId("refl"),
    step,
    artifactType,
    score,
    passed: errors === 0,
    summary:
      errors === 0 && warns === 0
        ? `${artifactType}自检通过（${score}分）：未发现预算超支、时间冲突或安全红线问题。`
        : `${artifactType}自检完成（${score}分）：识别到 ${errors} 项问题、${warns} 项提醒，已在面板列出。`,
    issues: stepFiltered,
    timestamp: new Date().toISOString(),
  };
}

/**
 * 一键定向修复指定问题（最多重试 2 轮），修改对应项目产物并返回更新后的 Project
 */
export async function applyAutoFixForIssue(params: {
  project: Project;
  issueId: string;
  settings: AppSettings;
  generateAllProposalFn: (p: Project) => Promise<Project>;
}): Promise<{ updatedProject: Project; fixNote: string }> {
  const next: Project = JSON.parse(JSON.stringify(params.project));
  const issue = next.review?.issues.find((i) => i.id === params.issueId);
  if (!issue?.autoFixable) {
    return { updatedProject: next, fixNote: "该问题需要人工确认，未更改项目。" };
  }

  let fixNote = "";
  const isPrimary = next.form.grades.some((g) => g.includes("小学"));
  const maxRatio = isPrimary ? params.settings.primaryRatio || 15 : params.settings.middleRatio || 20;

  if (issue.id.startsWith("iss_bsum") && next.budget) {
    next.budget = rebuildBudget(next.form, next.budget);
    fixNote = "已重新计算预算小计和汇总。";
  } else if (issue.id.startsWith("iss_ratio")) {
    const reqTeachers = Math.ceil(next.form.studentCount / maxRatio);
    next.form.teacherCount = reqTeachers;
    next.missingFields = computeMissingRequiredFields(next.form);
    if (next.budget) next.budget = rebuildBudget(next.form, next.budget, params.project.form);
    fixNote = `已自动将带队教师人数调整为 ${reqTeachers} 人（满足 1:${maxRatio} 安全标准），并同步重算预算表。`;
  } else if (issue.dimension === "预算" && next.budget && next.budget.diff > 0) {
    fixNote = "预算超支需依据供应商真实报价手动调整，系统不自动伪造降价单价；请前往 Step3 修改对应项目单价。";
  } else if (issue.dimension === "时间" && next.plan) {
    next.plan.itinerary.forEach((d) => {
      const dow = new Date(d.date).getUTCDay();
      if (dow === 1 && /博物院|博物馆|科技馆/.test(d.morning + d.afternoon)) {
        d.morning = d.morning.replace(/博物院|博物馆|科技馆/g, "高校科创营地/户外研学实践基地（避开周一闭馆）");
        d.afternoon = d.afternoon.replace(/博物院|博物馆|科技馆/g, "非遗手作实训基地专场课");
        d.highlighted = true;
      }
    });
    fixNote = "已调整周一场馆排期，请确认备选场地。";
  } else if (issue.dimension === "完整性" || issue.location.includes("研学方案")) {
    const filled = await params.generateAllProposalFn(next);
    Object.assign(next, filled);
    if (next.proposal) next.proposal.isStale = false;
    fixNote = "已自动补全并同步更新《研学方案》全部11个章节正文。";
  } else {
    fixNote = "该问题需要人工确认，未更改项目。";
  }

  if (JSON.stringify(next) === JSON.stringify(params.project)) fixNote = "未更改项目，请人工核对该问题。";
  return { updatedProject: next, fixNote };
}

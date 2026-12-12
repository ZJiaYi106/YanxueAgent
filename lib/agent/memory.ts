import { AppSettings, effectiveTheme, MemoryItem, Project } from "@/types/project";

export function buildProjectMemories(
  project: Project,
  settings: AppSettings,
  longTermItems: MemoryItem[]
): MemoryItem[] {
  const now = new Date().toISOString();

  // 1. 短期记忆：最近对话上下文
  const recentMsgs = project.messages.slice(-6).map((m) => `${m.role === "user" ? "用户" : "Agent"}: ${m.content.slice(0, 80)}`);
  const shortMemories: MemoryItem[] = [
    {
      id: "mem_short_context",
      scope: "short",
      key: "recent_dialogue",
      label: `当前会话上下文（共 ${project.messages.length} 条消息）`,
      value: recentMsgs.length > 0 ? recentMsgs : ["暂无对话记录"],
      updatedAt: project.updatedAt || now,
    },
  ];

  // 2. 工作记忆：当前项目步骤、表单快照与各步核心产物摘要
  const workingMemories: MemoryItem[] = [
    {
      id: "mem_work_step",
      scope: "working",
      key: "workflow_progress",
      label: "当前工作流进度",
      value: {
        currentStep: `Step ${project.currentStep}`,
        stepStatuses: project.stepStatuses,
      },
      updatedAt: project.updatedAt || now,
    },
    {
      id: "mem_work_form",
      scope: "working",
      key: "intake_form",
      label: "需求表单关键参数",
      value: {
        学校: project.form.schoolName || "未填",
        学段年级: project.form.grades.join("、") || "未填",
        师生规模: `${project.form.studentCount || 0}生 + ${project.form.teacherCount || 0}师`,
        起止路线: `${project.form.departure || "?"} → ${project.form.destination || "?"} (${project.form.days || 0}天)`,
        课程主线: effectiveTheme(project.form) || "未选",
        预算标准:
          project.form.budgetAmount > 0
            ? `${project.form.budgetType === "per_person" ? "人均" : "总额"} ¥${project.form.budgetAmount}`
            : "未填",
      },
      updatedAt: project.updatedAt || now,
    },
  ];

  if (project.plan) {
    workingMemories.push({
      id: "mem_work_plan",
      scope: "working",
      key: "plan_summary",
      label: "Step2 规划清单摘要",
      value: `${project.plan.summary.title}（${project.plan.courseModules.length}个课程模块，${project.plan.itinerary.length}天行程）`,
      updatedAt: project.updatedAt || now,
    });
  }

  if (project.budget && project.resources) {
    workingMemories.push({
      id: "mem_work_budget",
      scope: "working",
      key: "resource_budget",
      label: "Step3 资源与预算测算",
      value: `已选 ${project.resources.selections.length} 类供应商 | 合计 ¥${project.budget.total}（人均 ¥${project.budget.perPerson}）`,
      updatedAt: project.resources.matchedAt,
    });
  }

  if (project.proposal) {
    workingMemories.push({
      id: "mem_work_proposal",
      scope: "working",
      key: "proposal_doc",
      label: "Step4 研学方案状态",
      value: `已完成 ${project.proposal.sections.filter((s) => s.content.trim().length > 0).length}/${project.proposal.sections.length} 章${project.proposal.isStale ? "（上游变更需更新）" : ""}`,
      updatedAt: project.proposal.updatedAt,
    });
  }

  if (project.handbooks.student || project.handbooks.teacher) {
    workingMemories.push({
      id: "mem_work_handbook",
      scope: "working",
      key: "handbooks",
      label: "Step5 研学手册版本",
      value: [
        project.handbooks.student ? "学生版已生成" : null,
        project.handbooks.teacher ? "教师带队版已生成" : null,
      ]
        .filter(Boolean)
        .join(" / "),
      updatedAt: now,
    });
  }

  // 3. 长期记忆：机构档案 + 历史沉淀偏好
  const orgMemory: MemoryItem = {
    id: "mem_long_org",
    scope: "long",
    key: "org_profile",
    label: "机构信息与规则基线",
    value: {
      机构名称: settings.orgName?.trim() || "未配置（可在系统设置填写）",
      资质编号: settings.orgQualification?.trim() || "未配置",
      文风偏好: settings.orgStyle || "未配置",
      安全师生比: `小学 1:${settings.primaryRatio} / 中学 1:${settings.middleRatio}`,
    },
    updatedAt: now,
  };

  return [orgMemory, ...longTermItems.filter((i) => i.key !== "org_profile"), ...workingMemories, ...shortMemories];
}

export function extractPreferencesFromArchivedProject(project: Project, existing: MemoryItem[]): MemoryItem[] {
  const now = new Date().toISOString();
  const map = new Map<string, MemoryItem>();
  existing.forEach((m) => {
    if (m.id !== "mem_init_pref") map.set(m.key, m);
  });

  const dest = (project.form.destination || "").trim();
  if (dest) {
    const prevDests = Array.isArray(map.get("preferred_destinations")?.value)
      ? (map.get("preferred_destinations")!.value as string[])
      : [];
    const nextDests = Array.from(new Set([dest, ...prevDests].filter(Boolean))).slice(0, 8);
    map.set("preferred_destinations", {
      id: "mem_long_dests",
      scope: "long",
      key: "preferred_destinations",
      label: "历史真实研学目的地",
      value: nextDests,
      sourceProjectId: project.id,
      sourceProjectName: project.name,
      updatedAt: now,
    });
  }

  if (project.budget && project.budget.total > 0 && project.budget.perPerson > 0) {
    map.set("budget_habit", {
      id: "mem_long_budget",
      scope: "long",
      key: "budget_habit",
      label: "历史实测人均预算参考",
      value: `约 ¥${project.budget.perPerson}/人（合计 ¥${project.budget.total}）`,
      sourceProjectId: project.id,
      sourceProjectName: project.name,
      updatedAt: now,
    });
  }

  if (project.resources && project.resources.selections.length > 0) {
    const prevSups = Array.isArray(map.get("preferred_suppliers")?.value)
      ? (map.get("preferred_suppliers")!.value as string[])
      : [];
    const curSups = project.resources.selections.map((s) => s.primary.alias || s.primary.name);
    const mergedSups = Array.from(new Set([...curSups, ...prevSups])).slice(0, 10);
    map.set("preferred_suppliers", {
      id: "mem_long_suppliers",
      scope: "long",
      key: "preferred_suppliers",
      label: "历史已选用合作供应商",
      value: mergedSups,
      sourceProjectId: project.id,
      sourceProjectName: project.name,
      updatedAt: now,
    });
  }

  const school = (project.form.schoolName || "").trim();
  if (school) {
    const schoolKey = `school_pref_${school.replace(/\s+/g, "").slice(0, 24)}`;
    map.set(schoolKey, {
      id: `mem_long_${schoolKey}`,
      scope: "long",
      key: schoolKey,
      label: `校方历史档案：${school}`,
      value: {
        学段年级: project.form.grades.join("、") || "待定",
        常用路线: `${project.form.departure || "-"} → ${dest || "-"}（${project.form.days || 1}天）`,
        课程偏好: effectiveTheme(project.form) || "未选",
        老师免餐免票: `餐${project.form.teacherFreeMeal ? "免" : "计"} / 票${project.form.teacherFreeTicket ? "免" : "计"} / 车${project.form.teacherFreeTransport ? "免" : "计"}`,
      },
      sourceProjectId: project.id,
      sourceProjectName: project.name,
      updatedAt: now,
    });
  }

  return Array.from(map.values());
}

export function serializeWorkingMemory(project: Project): string {
  return JSON.stringify(
    {
      projectName: project.name,
      currentStep: project.currentStep,
      form: project.form,
      userDirectives: project.userDirectives || [],
      hasPlan: Boolean(project.plan),
      planTitle: project.plan?.summary.title,
      budgetSummary: project.budget
        ? { total: project.budget.total, perPerson: project.budget.perPerson, diff: project.budget.diff }
        : null,
      proposalReady: Boolean(project.proposal),
      handbooks: {
        student: Boolean(project.handbooks?.student),
        teacher: Boolean(project.handbooks?.teacher),
      },
    },
    null,
    2
  );
}

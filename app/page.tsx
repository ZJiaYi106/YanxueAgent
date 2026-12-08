"use client";

import React, { useCallback, useEffect, useRef, useState, useTransition } from "react";
import dynamic from "next/dynamic";
import { marked } from "marked";
import { TopHeader } from "@/components/workflow/TopHeader";
import { StudioChatSidebar } from "@/components/chat/StudioChatSidebar";
import { Step1Form } from "@/components/steps/Step1Form";
import { Step2Plan } from "@/components/steps/Step2Plan";
import { Step3Resources } from "@/components/steps/Step3Resources";
import { Step4Proposal } from "@/components/steps/Step4Proposal";
import { Step5Handbook } from "@/components/steps/Step5Handbook";
import { Step6Review } from "@/components/steps/Step6Review";

// 弹窗按需懒加载：未打开时不占用首屏解析与打字时的 React 协调开销
const SettingsModal = dynamic(
  () => import("@/components/workflow/SettingsModal").then((m) => m.SettingsModal),
  { ssr: false }
);
const HistoryModal = dynamic(
  () => import("@/components/workflow/HistoryModal").then((m) => m.HistoryModal),
  { ssr: false }
);
const WorkBuddyModal = dynamic(
  () => import("@/components/workbuddy/WorkBuddyModal").then((m) => m.WorkBuddyModal),
  { ssr: false }
);
const RagKnowledgeShowcaseModal = dynamic(
  () => import("@/components/rag/RagKnowledgeShowcaseModal").then((m) => m.RagKnowledgeShowcaseModal),
  { ssr: false }
);
import { useProjectStore } from "@/lib/store/projectStore";
import { PROPOSAL_SECTIONS } from "@/lib/agent/prompts";
import { buildEmptyProposalSections, combineSectionsMarkdown } from "@/lib/agent/generator";
import { computeBudgetSheet } from "@/lib/agent/tools/calcBudget";
import { generateId } from "@/lib/utils";
import { IntakeForm, StepId, StudyDocument } from "@/types/project";
import {
  WorkBuddyArtifact,
  WorkBuddyDispatchTarget,
  WorkBuddySlideFocusRequest,
  WorkBuddySyncSnapshot,
} from "@/types/workbuddy";
import { artifactBelongsToProject } from "@/lib/workbuddy/artifactMatch";
import { getPageLayoutSpec } from "@/lib/export/pageLayout";
import { LiquidIcon } from "@/components/ui/LiquidIcon";
import type { ExportApiFormat } from "@/app/api/export/route";

export default function HomePage() {
  const [mounted, setMounted] = useState(false);
  const [chatCollapsed, setChatCollapsed] = useState(false);
  const [chatWidth, setChatWidth] = useState(376);
  const [historyOpen, setHistoryOpen] = useState(false);
  const [ragShowcaseOpen, setRagShowcaseOpen] = useState(false);
  const [workBuddyOpen, setWorkBuddyOpen] = useState(false);
  const [workBuddyModalTab, setWorkBuddyModalTab] = useState<"dispatch" | "enterprise" | "mcp">("dispatch");
  const [settingsOpen, setSettingsOpen] = useState(false);
  const [toastMsg, setToastMsg] = useState<string | null>(null);

  // WorkBuddy 实时同步与主动派发状态
  const [workBuddyAutoSync, setWorkBuddyAutoSync] = useState(true);
  const [workBuddySnapshot, setWorkBuddySnapshot] = useState<WorkBuddySyncSnapshot | null>(null);
  const [workBuddySlideFocus, setWorkBuddySlideFocus] = useState<WorkBuddySlideFocusRequest | null>(null);
  const [dispatchingWorkBuddyTarget, setDispatchingWorkBuddyTarget] =
    useState<WorkBuddyDispatchTarget | null>(null);
  const lastRevisionRef = useRef<string | null>(null);
  const completedJobIdsRef = useRef<Set<string> | null>(null);
  const legacyClaimedRef = useRef(false);

  // 各步异步状态
  const [loadingPlan, setLoadingPlan] = useState(false);
  const [loadingResources, setLoadingResources] = useState(false);
  const [generatingSectionKey, setGeneratingSectionKey] = useState<string | null>(null);
  const [loadingHandbook, setLoadingHandbook] = useState<"student" | "teacher" | "both" | null>(null);
  const [loadingReview, setLoadingReview] = useState(false);
  const [fixingIssueId, setFixingIssueId] = useState<string | null>(null);
  const [exportingFormat, setExportingFormat] = useState<string | null>(null);

  // 仅订阅当前步骤编号（原始值），并用 useEffect + startTransition 将顶栏黑色滑块与下方画布挂载彻底解耦：
  // 点击步骤按钮时，首帧（<4ms）只重绘顶栏并立刻启动 GPU「滑动→挤压→膨胀」动画，随后下一帧再低优先级切入新步骤内容！
  const currentStep = useProjectStore((s) => s.getCurrentProject().currentStep);
  const [renderedStep, setRenderedStep] = useState<StepId>(currentStep);
  const [visitedSteps, setVisitedSteps] = useState<Partial<Record<StepId, boolean>>>(() => ({
    [currentStep]: true,
  }));
  const [, startStepTransition] = useTransition();
  const mainScrollRef = useRef<HTMLElement | null>(null);
  const stepScrollMapRef = useRef<Partial<Record<StepId, number>>>({});
  const prevRenderedStepRef = useRef<StepId>(currentStep);

  useEffect(() => {
    setVisitedSteps((prev) => (prev[currentStep] ? prev : { ...prev, [currentStep]: true }));
    if (renderedStep === currentStep) return;
    // 离开旧步骤前保存其滚动位置，避免切回时丢失阅读进度或突兀跳顶
    if (mainScrollRef.current) {
      stepScrollMapRef.current[renderedStep] = mainScrollRef.current.scrollTop;
    }
    startStepTransition(() => {
      setRenderedStep(currentStep);
    });
  }, [currentStep, renderedStep]);

  useEffect(() => {
    if (prevRenderedStepRef.current === renderedStep) return;
    prevRenderedStepRef.current = renderedStep;
    const scroller = mainScrollRef.current;
    if (!scroller) return;
    const saved = stepScrollMapRef.current[renderedStep] ?? 0;
    requestAnimationFrame(() => {
      scroller.scrollTop = saved;
    });
  }, [renderedStep]);

  const settings = useProjectStore((s) => s.settings);
  const longTermMemories = useProjectStore((s) => s.longTermMemories);

  // 当前项目身份标识（原始值订阅，切换项目/更名/改表单时才变化）——用于把共享收件箱中的
  // WorkBuddy 产物与派发任务按项目隔离，杜绝新建项目看到上一个项目的 PPT 演示
  const currentProjectId = useProjectStore((s) => s.getCurrentProject().id);
  const currentProjectName = useProjectStore((s) => s.getCurrentProject().name);
  const currentProjectSchool = useProjectStore((s) => s.getCurrentProject().form.schoolName);
  const currentProjectDest = useProjectStore((s) => s.getCurrentProject().form.destination);

  const createNewProject = useProjectStore((s) => s.createNewProject);
  const setCurrentStep = useProjectStore((s) => s.setCurrentStep);
  const updateStepStatus = useProjectStore((s) => s.updateStepStatus);
  const updateForm = useProjectStore((s) => s.updateForm);
  const setPlan = useProjectStore((s) => s.setPlan);
  const setResourcesAndBudget = useProjectStore((s) => s.setResourcesAndBudget);
  const setProposal = useProjectStore((s) => s.setProposal);
  const updateProposalSection = useProjectStore((s) => s.updateProposalSection);
  const setHandbook = useProjectStore((s) => s.setHandbook);
  const setReview = useProjectStore((s) => s.setReview);
  const replaceCurrentProject = useProjectStore((s) => s.replaceCurrentProject);
  const archiveCurrentProject = useProjectStore((s) => s.archiveCurrentProject);
  const appendMessage = useProjectStore((s) => s.appendMessage);
  const appendReasoningTrace = useProjectStore((s) => s.appendReasoningTrace);
  const appendToolLogs = useProjectStore((s) => s.appendToolLogs);
  const appendReflectionLog = useProjectStore((s) => s.appendReflectionLog);

  useEffect(() => {
    setMounted(true);
    if (typeof window !== "undefined" && window.innerWidth < 1024) {
      setChatCollapsed(true);
    }
  }, []);

  const showToast = useCallback((msg: string) => {
    setToastMsg(msg);
    setTimeout(() => {
      setToastMsg((cur) => (cur === msg ? null : cur));
    }, 3600);
  }, []);

  const handleToggleChat = useCallback(() => setChatCollapsed((v) => !v), []);
  const handleOpenHistory = useCallback(() => setHistoryOpen(true), []);
  const handleOpenRagKnowledge = useCallback(() => setRagShowcaseOpen(true), []);
  const handleOpenWorkBuddyDispatch = useCallback(() => {
    setWorkBuddyModalTab("dispatch");
    setWorkBuddyOpen(true);
  }, []);
  const handleOpenSettings = useCallback(() => setSettingsOpen(true), []);
  const handleSelectStep = useCallback((step: StepId) => setCurrentStep(step), [setCurrentStep]);
  const handleNewProject = useCallback(() => {
    createNewProject();
    showToast("已新建研学项目");
  }, [createNewProject, showToast]);

  // WorkBuddy 智能增量轮询（无变化时返回 30 字节且 0 次 React 重绘；后台标签页自动暂停）
  const fetchWorkBuddySync = useCallback(
    async (silent = true) => {
      try {
        // 存量无归属产物一次性确权（每会话仅一次）：文件名完整命中某项目名即永久盖章，
        // 此后所有产物匹配只认精确 projectId——新项目永远干净
        if (!legacyClaimedRef.current) {
          legacyClaimedRef.current = true;
          try {
            const st = useProjectStore.getState();
            await fetch("/api/workbuddy/claim-legacy", {
              method: "POST",
              headers: { "Content-Type": "application/json" },
              body: JSON.stringify({ projects: st.projects.map((p) => ({ id: p.id, name: p.name })) }),
            });
          } catch {
            // 确权失败不影响主流程
          }
        }
        const sinceQuery =
          silent && lastRevisionRef.current
            ? `?since=${encodeURIComponent(lastRevisionRef.current)}`
            : "";
        const res = await fetch(`/api/workbuddy/sync${sinceQuery}`, { cache: "no-store" });
        if (!res.ok) return;
        const payload = (await res.json()) as
          | WorkBuddySyncSnapshot
          | { unchanged: true; revision: string };

        if ("unchanged" in payload && payload.unchanged) {
          return;
        }

        const data = payload as WorkBuddySyncSnapshot;

        // 检查是否有新完成的派发任务
        const completedNow = (data.jobs || []).filter((j) => j.status === "completed");
        if (completedJobIdsRef.current === null) {
          completedJobIdsRef.current = new Set(completedNow.map((j) => j.id));
        } else {
          const newlyCompleted = completedNow.find((j) => !completedJobIdsRef.current!.has(j.id));
          completedNow.forEach((j) => completedJobIdsRef.current!.add(j.id));
          if (newlyCompleted) {
            showToast(
              `✅ WorkBuddy 已完成生成并回显：${
                newlyCompleted.outputFileNames?.[0] || newlyCompleted.projectName
              }`
            );
          } else {
            const prevRev = lastRevisionRef.current;
            if (prevRev !== null && prevRev !== data.revision && data.artifacts.length > 0) {
              const newest = data.artifacts[0];
              showToast(`⚡ 已收到 WorkBuddy 新产物：${newest.fileName}（可在对应画布直接预览）`);
            }
          }
        }

        lastRevisionRef.current = data.revision;
        setWorkBuddySnapshot(data);
        if (!silent) {
          showToast(`收件箱已刷新，当前共 ${data.artifacts.length} 份 WorkBuddy 产物`);
        }
      } catch {
        // ignore polling transient error
      }
    },
    [showToast]
  );

  const hasActiveWorkBuddyJob = Boolean(
    workBuddySnapshot?.jobs?.some(
      (j) => j.status === "pending" || j.status === "dispatched" || j.status === "running"
    )
  );

  useEffect(() => {
    if (!mounted) return;
    if (!lastRevisionRef.current) {
      fetchWorkBuddySync(true);
    }
    if (!workBuddyAutoSync) return;

    // 有生成任务运行中时每 4 秒同步进度；空闲时降至每 12 秒，且页面切后台时暂停轮询
    const intervalMs = hasActiveWorkBuddyJob ? 4000 : 12000;
    const timer = setInterval(() => {
      if (typeof document !== "undefined" && document.hidden) return;
      fetchWorkBuddySync(true);
    }, intervalMs);

    const onVisible = () => {
      if (!document.hidden) {
        fetchWorkBuddySync(true);
      }
    };
    document.addEventListener("visibilitychange", onVisible);

    return () => {
      clearInterval(timer);
      document.removeEventListener("visibilitychange", onVisible);
    };
  }, [mounted, workBuddyAutoSync, hasActiveWorkBuddyJob, fetchWorkBuddySync]);

  const handleDispatchToWorkBuddy = async (
    target: WorkBuddyDispatchTarget,
    customNote?: string,
    opts?: { visualRemodel?: boolean; sourceArtifactFileName?: string }
  ) => {
    setDispatchingWorkBuddyTarget(target);
    try {
      const latestProj = useProjectStore.getState().getCurrentProject();
      const res = await fetch("/api/workbuddy/dispatch", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          project: latestProj,
          settings,
          target,
          customNote,
          visualRemodel: Boolean(opts?.visualRemodel),
          sourceArtifactFileName: opts?.sourceArtifactFileName,
        }),
      });
      const data = await res.json();
      if (data.snapshot) {
        setWorkBuddySnapshot(data.snapshot as WorkBuddySyncSnapshot);
        lastRevisionRef.current = data.snapshot.revision;
      }
      if (!res.ok) {
        showToast(data.error || "提交给 WorkBuddy 失败");
        return;
      }
      const job = data.job;
      if (job?.status === "failed") {
        showToast(`⚠️ ${job.detail || "WorkBuddy 调用未成功，请检查通道配置"}`);
        if (
          typeof job.detail === "string" &&
          (job.detail.includes("配置不完整") || job.detail.includes("尚未登录") || job.detail.includes("未在本机找到"))
        ) {
          setWorkBuddyModalTab("enterprise");
          setWorkBuddyOpen(true);
        }
      } else if (job?.mode === "cli") {
        showToast(
          opts?.visualRemodel
            ? "✨ 已启动 Image 2.6 全页视觉重塑（100% 保留原内容），后台正在并发绘制全页专属配图并重塑！"
            : "⚡ 已启动本机 CodeBuddy CLI（共享 WorkBuddy 积分），正在真实生成并自动回显！"
        );
      } else if (job?.mode === "enterprise_wma") {
        showToast(`⚡ 已创建 WorkBuddy 企业版会话（${job.sessionId || "运行中"}），正在真实生成并自动拉回产物...`);
      } else if (job?.mode === "task_queue") {
        showToast("⚡ 已提交任务单给 WorkBuddy，等待 /loop 接单生成后自动回显本页！");
      } else {
        showToast("⚡ 已主动触发 WorkBuddy 执行生成，完成后将自动回显本页！");
      }
    } catch (err: unknown) {
      showToast(err instanceof Error ? err.message : "提交给 WorkBuddy 异常");
    } finally {
      setDispatchingWorkBuddyTarget(null);
    }
  };

  const handleSyncWorkBuddySession = async (
    sessionId: string,
    jobId: string,
    target: WorkBuddyDispatchTarget
  ) => {
    try {
      const latestProj = useProjectStore.getState().getCurrentProject();
      const res = await fetch("/api/workbuddy/enterprise/sync-session", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          sessionId,
          jobId,
          projectName: latestProj.name,
          projectId: latestProj.id,
          target,
          settings,
        }),
      });
      const data = await res.json();
      if (data.snapshot) {
        setWorkBuddySnapshot(data.snapshot as WorkBuddySyncSnapshot);
        lastRevisionRef.current = data.snapshot.revision;
      }
      if (!res.ok) {
        showToast(data.error || "拉取企业版会话产物失败");
        return;
      }
      if (data.downloadedCount > 0) {
        showToast(`✅ 已成功拉取 ${data.downloadedCount} 份 WorkBuddy 企业版真实产物并展示！`);
      } else {
        showToast(`会话 ${sessionId} 当前暂无新文件（云端可能仍在生成中，请稍后再拉取）`);
      }
    } catch (err: unknown) {
      showToast(err instanceof Error ? err.message : "同步企业版会话产物异常");
    }
  };

  const handleCancelWorkBuddyJob = async (jobId: string) => {
    const res = await fetch(`/api/workbuddy/dispatch?id=${encodeURIComponent(jobId)}`, {
      method: "DELETE",
    });
    if (res.ok) {
      const data = await res.json();
      if (data.snapshot) {
        setWorkBuddySnapshot(data.snapshot as WorkBuddySyncSnapshot);
      }
      showToast("已移除该 WorkBuddy 派发任务");
    }
  };

  const handleImportWorkBuddyArtifact = (artifact: WorkBuddyArtifact) => {
    if (!artifact.sections || artifact.sections.length === 0) {
      showToast("该文件暂不支持直接导入富文本编辑，可直接在线预览或下载原文件");
      return;
    }
    const now = new Date().toISOString();
    const doc: StudyDocument = {
      title: `${artifact.title}（WorkBuddy 协同生成）`,
      sections: artifact.sections,
      fullMarkdown: combineSectionsMarkdown(artifact.title, artifact.sections),
      isStale: false,
      affectedSectionKeys: [],
      updatedAt: now,
    };

    if (artifact.target === "proposal") {
      setProposal(doc);
      setCurrentStep(4);
      showToast(`已将 WorkBuddy《${artifact.title}》载入第四步方案编辑器！`);
    } else if (artifact.target === "handbook_teacher") {
      setHandbook("teacher", doc);
      setCurrentStep(5);
      showToast(`已将 WorkBuddy《${artifact.title}》载入第五步教师带队手册！`);
    } else {
      setHandbook("student", doc);
      setCurrentStep(5);
      showToast(`已将 WorkBuddy《${artifact.title}》载入第五步学生研学手册！`);
    }
  };

  const handleRemoveWorkBuddyArtifact = async (fileName: string) => {
    const res = await fetch(`/api/workbuddy/sync?name=${encodeURIComponent(fileName)}`, {
      method: "DELETE",
    });
    if (res.ok) {
      await fetchWorkBuddySync(true);
      showToast(`已从收件箱移除：${fileName}`);
    }
  };

  const statusBannerText = loadingPlan
    ? "正在执行 ReAct 循环：检索新课标、目的地天气与安全车程，生成《六维智能规划清单》..."
    : loadingResources
    ? "正在检索真实合作供应商库（24家）并核算项目分项经费预算..."
    : generatingSectionKey
    ? `正在流式撰写《研学方案》章节：${
        PROPOSAL_SECTIONS.find((s) => s.key === generatingSectionKey)?.title || generatingSectionKey
      }...`
    : loadingHandbook
    ? `正在编撰《研学手册》（${
        loadingHandbook === "both" ? "学生版 + 教师带队版" : loadingHandbook === "student" ? "学生版" : "教师带队版"
      }）...`
    : loadingReview
    ? "正在执行 Reflection 五维硬规则与专家软审查质检..."
    : null;

  // 快速样板填充
  const handleFillDemo = (city: "bj" | "xa" | "hz") => {
    const start = new Date();
    start.setDate(start.getDate() + 15);
    if (start.getDay() === 1) start.setDate(start.getDate() + 1);
    const startStr = start.toISOString().slice(0, 10);

    const presets: Record<"bj" | "xa" | "hz", Partial<IntakeForm>> = {
      bj: (() => {
        const end = new Date(start);
        end.setDate(end.getDate() + 2);
        return {
          schoolName: "天津市实验中学",
          grades: ["初二"],
          studentCount: 180,
          teacherCount: 12,
          departure: "天津",
          destination: "北京",
          startDate: startStr,
          endDate: end.toISOString().slice(0, 10),
          days: 3,
          courseTheme: "科技创新",
          budgetType: "per_person",
          budgetAmount: 1580,
          teacherFreeMeal: true,
          teacherFreeTicket: true,
          teacherFreeTransport: true,
          accommodation: "封闭式研学营地酒店双人标间",
          transport: "国宾51座旅游大巴全程保障",
          dietaryNeeds: "含4名清真饮食学生",
          contactPerson: "王主任 13800138088",
        };
      })(),
      xa: (() => {
        const end = new Date(start);
        end.setDate(end.getDate() + 3);
        return {
          schoolName: "北京市海淀外国语实验学校",
          grades: ["初一", "初二"],
          studentCount: 210,
          teacherCount: 14,
          departure: "北京",
          destination: "西安",
          startDate: startStr,
          endDate: end.toISOString().slice(0, 10),
          days: 4,
          courseTheme: "传统文化",
          budgetType: "per_person",
          budgetAmount: 1980,
          teacherFreeMeal: true,
          teacherFreeTicket: true,
          teacherFreeTransport: false,
          accommodation: "曲江文博研学封闭营地酒店",
          transport: "高铁二等座往返 + 当地陕旅国宾大巴",
          dietaryNeeds: "少辣营养团餐，含6名清真餐学生",
          contactPerson: "李老师 13910086699",
        };
      })(),
      hz: (() => {
        const end = new Date(start);
        end.setDate(end.getDate() + 2);
        return {
          schoolName: "上海市徐汇实验小学",
          grades: ["小学五年级", "小学六年级"],
          studentCount: 150,
          teacherCount: 12,
          departure: "上海",
          destination: "杭州",
          startDate: startStr,
          endDate: end.toISOString().slice(0, 10),
          days: 3,
          courseTheme: "自然生态",
          budgetType: "per_person",
          budgetAmount: 1480,
          teacherFreeMeal: true,
          teacherFreeTicket: true,
          teacherFreeTransport: true,
          accommodation: "近西溪湿地研学交流中心酒店",
          transport: "杭旅国宾大巴直达",
          dietaryNeeds: "2名海鲜过敏学生单独配餐",
          contactPerson: "张主任 13601992233",
        };
      })(),
    };

    const chosen = presets[city];
    updateForm(chosen, { silentDownstream: true });
    showToast(`已载入「${chosen.schoolName}赴${chosen.destination}」样板需求`);
  };

  // Step 2: 智能规划
  const handleStartPlan = async () => {
    setCurrentStep(2);
    updateStepStatus(1, "done");
    updateStepStatus(2, "doing");
    setLoadingPlan(true);

    try {
      const latestProj = useProjectStore.getState().getCurrentProject();
      const res = await fetch("/api/agent/step", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          stepAction: "generate_plan",
          project: latestProj,
          settings,
          longTermMemories,
        }),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || "规划生成失败");

      setPlan(data.plan);
      if (data.trace) appendReasoningTrace(data.trace);
      if (data.toolLogs) appendToolLogs(data.toolLogs);
      if (data.reflectionLog) appendReflectionLog(data.reflectionLog);

      appendMessage({
        id: generateId("msg"),
        role: "assistant",
        content: `已生成 **《${data.plan.summary.title}》**，可在当前画布直接编辑条目，或在左侧 AI 对话栏输入局部调整指令。`,
        createdAt: new Date().toISOString(),
        step: 2,
      });
    } catch (err: unknown) {
      showToast(err instanceof Error ? err.message : "生成规划失败");
    } finally {
      setLoadingPlan(false);
    }
  };

  // Step 3: 真实供应商库匹配与预算测算
  const handleMatchResources = async () => {
    // 重新匹配会重建供应商库与预算结构：若有手工调整过的行，先明示确认（已填单价会被保留，但行结构可能变化）
    const preProj = useProjectStore.getState().getCurrentProject();
    const touchedRows = (preProj.budget?.items || []).filter((it) => it.unitPrice > 0);
    const isRematch = Boolean(preProj.resources && preProj.budget);
    if (isRematch && touchedRows.length > 0) {
      const ok = window.confirm(
        `重新匹配资源将重建供应商库与报价表结构。\n\n您已填写 ${touchedRows.length} 行单价（${touchedRows.map((i) => i.category.slice(0, 4)).join("、")}等）——已填单价会自动保留，但行名称/归属可能随供应商变化。\n\n确定继续吗？`
      );
      if (!ok) return;
    }
    setCurrentStep(3);
    updateStepStatus(3, "doing");
    setLoadingResources(true);

    try {
      const latestProj = useProjectStore.getState().getCurrentProject();
      const res = await fetch("/api/agent/step", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          stepAction: "match_resources",
          project: latestProj,
          settings,
        }),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || "资源匹配失败");

      setResourcesAndBudget(data.resources, data.budget);
      if (data.trace) appendReasoningTrace(data.trace);
      if (data.toolLogs) appendToolLogs(data.toolLogs);
      if (data.reflectionLog) appendReflectionLog(data.reflectionLog);

      appendMessage({
        id: generateId("msg"),
        role: "assistant",
        content: `已按类别加载全部 24 家真实合作供应商并就绪项目预算表（**默认不代选**）。请直接在右侧对应分类中勾选本项目需要的供应商，勾选后会立即列出该供应商的开户行、银行账号、税号等完整详细信息；也可以不勾选直接生成《研学方案》。`,
        createdAt: new Date().toISOString(),
        step: 3,
        actionButtons: [
          { id: generateId("b1"), label: "生成《研学方案》 →", action: "generate_step4_proposal", variant: "primary" },
        ],
      });
    } catch (err: unknown) {
      showToast(err instanceof Error ? err.message : "商库匹配失败");
    } finally {
      setLoadingResources(false);
    }
  };

  const handleCompressBudget = () => {
    setCurrentStep(3);
    showToast("系统不自动伪造降价单价，请在预算表中直接修改实际询价单价");
  };

  // Step 4: 按章节流式生成方案
  const handleGenerateProposal = async (onlyAffected = false) => {
    setCurrentStep(4);
    updateStepStatus(4, "doing");

    const cur = useProjectStore.getState().getCurrentProject();
    const docTitle = `${cur.name}实施方案`;

    if (!onlyAffected || !cur.proposal) {
      const emptySecs = buildEmptyProposalSections();
      setProposal({
        title: docTitle,
        sections: emptySecs,
        fullMarkdown: "",
        isStale: false,
        affectedSectionKeys: [],
        updatedAt: new Date().toISOString(),
      });
    }

    const keysToRun =
      onlyAffected && cur.proposal?.affectedSectionKeys?.length
        ? cur.proposal.affectedSectionKeys
        : PROPOSAL_SECTIONS.map((s) => s.key);

    try {
      for (const secKey of keysToRun) {
        setGeneratingSectionKey(secKey);
        const latestProj = useProjectStore.getState().getCurrentProject();
        const res = await fetch("/api/agent/step", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            stepAction: "generate_proposal_section",
            project: latestProj,
            settings,
            payload: { sectionKey: secKey },
          }),
        });
        const data = await res.json();
        if (res.ok && data.content) {
          updateProposalSection(secKey, data.content, "done");
        }
      }

      const afterProj = useProjectStore.getState().getCurrentProject();
      const reflRes = await fetch("/api/agent/step", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          stepAction: "run_light_reflection",
          project: afterProj,
          settings,
          payload: { step: 4, label: "Step4 研学方案全章" },
        }),
      });
      if (reflRes.ok) {
        const rd = await reflRes.json();
        if (rd.reflectionLog) appendReflectionLog(rd.reflectionLog);
      }

      appendMessage({
        id: generateId("msg"),
        role: "assistant",
        content: `**《${docTitle}》** 全部 11 章已生成在上方画布！**是否同时生成《研学手册》？**`,
        createdAt: new Date().toISOString(),
        step: 4,
        actionButtons: [
          { id: generateId("hb1"), label: "两者都要（学生+教师版）", action: "gen_handbook_both", variant: "primary" },
          { id: generateId("hb2"), label: "仅学生版", action: "gen_handbook_student", variant: "outline" },
          { id: generateId("hb3"), label: "仅教师带队版", action: "gen_handbook_teacher", variant: "outline" },
          { id: generateId("hb4"), label: "直接质检导出", action: "goto_step6", variant: "outline" },
        ],
      });
    } catch (err: unknown) {
      showToast(err instanceof Error ? err.message : "方案生成异常");
    } finally {
      setGeneratingSectionKey(null);
    }
  };

  const handleRefineSection = async (
    sectionKey: string,
    sectionTitle: string,
    currentContent: string,
    mode: "rewrite" | "expand" | "condense" | "custom",
    customInstruction?: string
  ) => {
    const latestProj = useProjectStore.getState().getCurrentProject();
    const res = await fetch("/api/agent/step", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        stepAction: "refine_proposal_section",
        project: latestProj,
        settings,
        payload: { sectionKey, sectionTitle, currentContent, mode, customInstruction },
      }),
    });
    const data = await res.json();
    if (res.ok && data.content) {
      updateProposalSection(sectionKey, data.content, "done");
      showToast(`已完成「${sectionTitle}」更新`);
    }
  };

  // Step 5: 生成手册
  const handleGenerateHandbook = async (mode: "student" | "teacher" | "both") => {
    setCurrentStep(5);
    updateStepStatus(5, "doing");
    setLoadingHandbook(mode);

    try {
      const versions: Array<"student" | "teacher"> = mode === "both" ? ["student", "teacher"] : [mode];

      for (const ver of versions) {
        const latestProj = useProjectStore.getState().getCurrentProject();
        const res = await fetch("/api/agent/step", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            stepAction: "generate_handbook",
            project: latestProj,
            settings,
            payload: { version: ver },
          }),
        });
        const data = await res.json();
        if (res.ok && data.doc) {
          setHandbook(ver, data.doc as StudyDocument, mode);
        }
      }

      appendMessage({
        id: generateId("msg"),
        role: "assistant",
        content: `**《研学手册》** 已就绪！翻阅确认后可进入最后一步质检与打包交付。`,
        createdAt: new Date().toISOString(),
        step: 5,
        actionButtons: [
          {
            id: generateId("b_s6"),
            label: "进入 ⑥ 质检与导出交付 →",
            action: "goto_step6",
            variant: "primary",
          },
        ],
      });
    } catch (err: unknown) {
      showToast(err instanceof Error ? err.message : "手册生成异常");
    } finally {
      setLoadingHandbook(null);
    }
  };

  // Step 6: 质检审核
  const handleRunReview = async () => {
    setCurrentStep(6);
    updateStepStatus(6, "doing");
    setLoadingReview(true);

    try {
      const latestProj = useProjectStore.getState().getCurrentProject();
      const res = await fetch("/api/agent/step", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          stepAction: "run_review",
          project: latestProj,
          settings,
        }),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || "校验失败");

      setReview(data.review);
      if (data.reflectionLog) appendReflectionLog(data.reflectionLog);
    } catch (err: unknown) {
      showToast(err instanceof Error ? err.message : "质检执行异常");
    } finally {
      setLoadingReview(false);
    }
  };

  const handleAutoFixIssue = async (issueId: string) => {
    setFixingIssueId(issueId);
    try {
      const latestProj = useProjectStore.getState().getCurrentProject();
      const res = await fetch("/api/agent/step", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          stepAction: "auto_fix",
          project: latestProj,
          settings,
          payload: { issueId },
        }),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || "自动修复失败");

      replaceCurrentProject(data.updatedProject);
      if (data.reflectionLog) appendReflectionLog(data.reflectionLog);
      showToast(data.fixNote || "已完成一键修复并复检");
    } catch (err: unknown) {
      showToast(err instanceof Error ? err.message : "自动修复失败");
    } finally {
      setFixingIssueId(null);
    }
  };

  const handleExportFile = async (format: ExportApiFormat) => {
    setExportingFormat(format);
    try {
      const latestProj = useProjectStore.getState().getCurrentProject();
      const res = await fetch("/api/export", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          format,
          project: latestProj,
          settings,
        }),
      });

      if (!res.ok) {
        const errJson = await res.json().catch(() => ({}));
        throw new Error(errJson.error || `导出失败 (${res.status})`);
      }

      const blob = await res.blob();
      const disposition = res.headers.get("Content-Disposition") || "";
      const fnMatch = disposition.match(/filename\*=UTF-8''([^;]+)/i);
      const extMap: Record<ExportApiFormat, string> = {
        proposal_docx: `${latestProj.name}_研学方案.docx`,
        proposal_pptx: `${latestProj.name}_研学方案汇报.pptx`,
        proposal_md: `${latestProj.name}_研学方案.md`,
        handbook_student_docx: `${latestProj.name}_研学手册_学生版.docx`,
        handbook_student_pptx: `${latestProj.name}_研学手册_学生版.pptx`,
        handbook_student_vector_pptx: `${latestProj.name}_研学手册_学生版_印刷矢量版.pptx`,
        handbook_student_md: `${latestProj.name}_研学手册_学生版.md`,
        handbook_teacher_docx: `${latestProj.name}_研学手册_教师版.docx`,
        handbook_teacher_pptx: `${latestProj.name}_研学手册_教师版.pptx`,
        handbook_teacher_vector_pptx: `${latestProj.name}_研学手册_教师版_印刷矢量版.pptx`,
        handbook_teacher_md: `${latestProj.name}_研学手册_教师版.md`,
        budget_xlsx: `${latestProj.name}_费用预算表.xlsx`,
        all_zip: `${latestProj.name}_全套交付包.zip`,
      };
      const filename = fnMatch ? decodeURIComponent(fnMatch[1]) : extMap[format];

      const url = URL.createObjectURL(blob);
      const a = document.createElement("a");
      a.href = url;
      a.download = filename;
      document.body.appendChild(a);
      a.click();
      a.remove();
      URL.revokeObjectURL(url);

      showToast(`已成功下载：${filename}`);
    } catch (err: unknown) {
      showToast(err instanceof Error ? err.message : "导出失败");
    } finally {
      setExportingFormat(null);
    }
  };

  const handlePrintPdf = (target: "proposal" | "student" | "teacher") => {
    const latestProj = useProjectStore.getState().getCurrentProject();
    let doc =
      target === "proposal"
        ? latestProj.proposal
        : target === "student"
        ? latestProj.handbooks.student
        : latestProj.handbooks.teacher;

    const wbTarget =
      target === "proposal"
        ? "proposal"
        : target === "student"
        ? "handbook_student"
        : "handbook_teacher";
    const wbMatches = (workBuddySnapshot?.artifacts || []).filter(
      (a) => a.target === wbTarget && artifactBelongsToProject(a, latestProj)
    );

    // 若收件箱已有直接生成的真实 PDF，直接打开预览打印
    const directPdf = wbMatches.find((a) => a.format === "pdf");
    if (!doc && directPdf) {
      window.open(`/api/workbuddy/file?file=${encodeURIComponent(directPdf.fileName)}`, "_blank");
      return;
    }

    // 若仅有 WorkBuddy 成品（如 .pptx / .docx），自动提取已解析的章节/页面内容供打印 PDF
    if (!doc && wbMatches.length > 0) {
      const best = wbMatches[0];
      const fallbackSections =
        best.sections && best.sections.length > 0
          ? best.sections
          : best.slides && best.slides.length > 0
          ? best.slides.map((sl, i) => ({
              id: `wb_pdf_${i}`,
              key: `slide_${sl.index}`,
              title: sl.title || `第 ${sl.index} 页`,
              content: `## ${sl.title || `第 ${sl.index} 页`}\n\n${sl.bullets.map((b) => `- ${b}`).join("\n")}`,
              status: "done" as const,
              updatedAt: best.updatedAt,
            }))
          : [
              {
                id: "wb_pdf_0",
                key: "full",
                title: best.title || latestProj.name,
                content: best.markdown || `# ${best.title || latestProj.name}`,
                status: "done" as const,
                updatedAt: best.updatedAt,
              },
            ];
      doc = {
        title: best.title || latestProj.name,
        sections: fallbackSections,
        fullMarkdown: best.markdown || fallbackSections.map((s) => s.content).join("\n\n---\n\n"),
        updatedAt: best.updatedAt,
      };
    }

    if (!doc) {
      showToast("对应文档尚未生成，请先生成后再打印导出 PDF");
      return;
    }

    const htmlBody = marked.parse(doc.sections.map((s) => s.content).join("\n\n<hr class='page-break'/>\n\n"), {
      async: false,
    }) as string;

    const printWin = window.open("", "_blank", "width=960,height=800");
    if (!printWin) {
      showToast("浏览器拦截了打印窗口，请允许弹窗后重试");
      return;
    }

    const layoutMode =
      target === "proposal"
        ? latestProj.exportPreferences?.proposalPageLayout || "landscape_16_9"
        : latestProj.exportPreferences?.handbookPageLayout || "portrait_a4";
    const layoutSpec = getPageLayoutSpec(layoutMode);
    const printMargin = layoutSpec.isLandscape
      ? "12mm 16mm"
      : layoutMode === "portrait_a5"
      ? "10mm 9mm"
      : "18mm 16mm";
    const pageCss = `@page { size: ${layoutSpec.cssPageSize}; margin: ${printMargin}; }`;

    printWin.document.write(`<!DOCTYPE html>
<html lang="zh-CN">
<head>
  <meta charset="utf-8" />
  <title>${doc.title}</title>
  <style>
    ${pageCss}
    body { font-family: "PingFang SC", "Microsoft YaHei", sans-serif; color: #0f172a; line-height: 1.75; font-size: 13px; }
    .cover { text-align: center; padding: 110px 20px 90px; page-break-after: always; border-bottom: 2px solid #e2e8f0; }
    .org { color: #2563eb; font-weight: 700; font-size: 15px; letter-spacing: 1px; }
    .title { font-size: 28px; font-weight: 800; margin: 22px 0 12px; color: #0f172a; }
    .meta { color: #475569; font-size: 14px; margin: 8px 0; }
    .header-bar { font-size: 11px; color: #64748b; border-bottom: 1px solid #cbd5e1; padding-bottom: 6px; margin-bottom: 18px; display: flex; justify-content: space-between; }
    h2 { color: #1e3a8a; border-bottom: 2px solid #dbeafe; padding-bottom: 6px; margin-top: 24px; font-size: 18px; }
    h3 { color: #1e293b; font-size: 15px; margin-top: 16px; }
    table { width: 100%; border-collapse: collapse; margin: 12px 0; font-size: 12px; }
    th, td { border: 1px solid #94a3b8; padding: 7px 9px; text-align: left; vertical-align: top; }
    th { background: #eff6ff; color: #1e3a8a; font-weight: 700; }
    blockquote { border-left: 3px solid #2563eb; background: #f8fafc; margin: 10px 0; padding: 8px 12px; color: #1e40af; }
    hr.page-break { border: none; page-break-after: always; }
  </style>
</head>
<body>
  <div class="cover">
    <div class="org">${settings.orgName}</div>
    <div class="title">${doc.title}</div>
    <div class="meta">主办学校：${latestProj.form.schoolName || "-"}（${latestProj.form.grades.join("、")}）</div>
    <div class="meta">师生规模：学生 ${latestProj.form.studentCount} 人 + 带队教师 ${latestProj.form.teacherCount} 人</div>
    <div class="meta">研学路线：${latestProj.form.departure} → ${latestProj.form.destination}（${latestProj.form.startDate} 至 ${latestProj.form.endDate}）</div>
    <div class="meta" style="margin-top:48px;font-size:12px;color:#64748b;">资质备案：${settings.orgQualification}</div>
  </div>
  <div class="header-bar">
    <span>${settings.orgName}</span>
    <span>${latestProj.name}</span>
  </div>
  ${htmlBody}
  <script>window.onload = function() { setTimeout(function(){ window.print(); }, 250); };</script>
</body>
</html>`);
    printWin.document.close();
  };

  const handleArchiveProject = () => {
    archiveCurrentProject();
    showToast("项目已归档，常用目的地与供应商偏好已沉淀至长期记忆！");
  };

  const handleWorkBuddyFocusConsumed = useCallback((nonce: string) => {
    setWorkBuddySlideFocus((cur) => (cur?.nonce === nonce ? null : cur));
  }, []);

  const handleChatActionTrigger = (action: string, payload?: Record<string, unknown>) => {
    switch (action) {
      case "fill_demo_bj":
        handleFillDemo("bj");
        break;
      case "fill_demo_xa":
        handleFillDemo("xa");
        break;
      case "fill_demo_hz":
        handleFillDemo("hz");
        break;
      case "start_step2_plan":
        handleStartPlan();
        break;
      case "goto_step3":
        handleMatchResources();
        break;
      case "apply_budget_compress":
        handleCompressBudget();
        break;
      case "generate_step4_proposal":
        handleGenerateProposal(false);
        break;
      case "dispatch_proposal_workbuddy":
        setCurrentStep(4);
        handleDispatchToWorkBuddy("proposal");
        break;
      case "refresh_workbuddy_artifacts": {
        const sIdx = typeof payload?.slideIndex === "number" ? payload.slideIndex : null;
        const fileName = typeof payload?.fileName === "string" ? payload.fileName : null;
        const explicitKind = payload?.pptxKind === "handbook" || payload?.pptxKind === "proposal" ? payload.pptxKind : null;
        const inferredKind = fileName && /(手册|handbook)/i.test(fileName) ? "handbook" : fileName ? "proposal" : null;
        const fallbackKind = useProjectStore.getState().getCurrentProject().currentStep === 5 ? "handbook" : "proposal";
        const kind = explicitKind || inferredKind || fallbackKind;
        if (sIdx && sIdx >= 1) {
          setWorkBuddySlideFocus({
            nonce: `${Date.now()}_${Math.random().toString(36).slice(2)}`,
            slideNumber: sIdx,
            fileName,
            kind,
          });
          // 手册编辑必须进入 Step5，方案编辑才进入 Step4；不能再一刀切跳到方案页。
          setCurrentStep(kind === "handbook" ? 5 : 4);
        }
        fetchWorkBuddySync(false);
        break;
      }
      case "reset_ppt_structure":
        useProjectStore.getState().updateExportPreferences({
          proposalStructureOverride: "",
          proposalStructureOverrideUpdatedAt: new Date().toISOString(),
        });
        showToast("已恢复后台默认研学方案 PPT 四段式结构（封面→背景→按天/按小时安排→收尾）");
        break;
      case "gen_handbook_both":
        handleGenerateHandbook("both");
        break;
      case "gen_handbook_student":
        handleGenerateHandbook("student");
        break;
      case "gen_handbook_teacher":
        handleGenerateHandbook("teacher");
        break;
      case "goto_step5":
        setCurrentStep(5);
        break;
      case "goto_step6":
        handleRunReview();
        break;
      case "export_all_zip":
        handleExportFile("all_zip");
        break;
      default:
        break;
    }
  };

  if (!mounted) {
    return (
      <div className="h-screen flex flex-col items-center justify-center gap-4 bg-[#FBF7F0]">
        <span className="animate-pulse">
          <LiquidIcon name="brand" size={56} />
        </span>
        <div className="flex items-baseline">
          <span className="font-black text-[#151514] text-lg tracking-tight">研学</span>
          <span className="font-extrabold text-lg tracking-tight bg-gradient-to-br from-[#E8963F] via-[#CE6B22] to-[#A8461A] bg-clip-text text-transparent">
            Agent
          </span>
        </div>
        <span className="text-xs text-[#A8A49B] tracking-wide">正在准备工作台…</span>
      </div>
    );
  }

  // WorkBuddy 产物与派发任务按当前项目隔离：共享收件箱物理上跨项目共存，
  // 但每一步的画布只呈现归属当前项目的内容（新建项目即为空白起步）
  const projectScope = {
    id: currentProjectId,
    name: currentProjectName,
    form: { schoolName: currentProjectSchool, destination: currentProjectDest },
  };
  const allWorkBuddyArtifacts = workBuddySnapshot?.artifacts || [];
  const projectArtifacts = allWorkBuddyArtifacts.filter((a) => artifactBelongsToProject(a, projectScope));
  const allWorkBuddyJobs = workBuddySnapshot?.jobs || [];
  const projectJobs = allWorkBuddyJobs.filter((j) => j.projectId === currentProjectId);
  const workBuddyActiveJobs = projectJobs.filter(
    (j) => j.status === "pending" || j.status === "dispatched" || j.status === "running"
  ).length;
  const latestProposalJob =
    projectJobs.find((j) => j.target === "proposal" || j.target === "all") || null;
  const latestHandbookJob =
    projectJobs.find(
      (j) =>
        j.target === "handbook_both" ||
        j.target === "handbook_student" ||
        j.target === "handbook_teacher" ||
        j.target === "all"
    ) || null;

  const isAnyBusy =
    loadingPlan ||
    loadingResources ||
    Boolean(generatingSectionKey) ||
    Boolean(loadingHandbook) ||
    loadingReview;

  return (
    <div className="liquid-sky-world h-screen flex flex-col overflow-hidden bg-white">
      {/* 1. 悬浮液态玻璃顶栏 + 正上方六步工作流液态胶囊 Dock */}
      <div className="relative z-30 shrink-0">
        <TopHeader
          onSelectStep={handleSelectStep}
          onNewProject={handleNewProject}
          onOpenHistory={handleOpenHistory}
          onOpenRagKnowledge={handleOpenRagKnowledge}
          onOpenWorkBuddy={handleOpenWorkBuddyDispatch}
          onOpenSettings={handleOpenSettings}
          chatCollapsed={chatCollapsed}
          onToggleChat={handleToggleChat}
          workBuddyCount={projectArtifacts.length}
          workBuddyActiveJobs={workBuddyActiveJobs}
          workBuddyAutoSync={workBuddyAutoSync}
          isBusy={isAnyBusy}
          busyLabel={statusBannerText}
        />
      </div>

      {/* 2. 双栏工作室（左：AI 对话浮岛；右：Keep-Alive 瞬切主画布） */}
      <div className="relative z-10 flex-1 flex min-h-0 overflow-hidden px-3 pb-3 pt-1 gap-3">
        <StudioChatSidebar
          collapsed={chatCollapsed}
          width={chatWidth}
          onToggleCollapse={handleToggleChat}
          onResizeWidth={setChatWidth}
          onActionTrigger={handleChatActionTrigger}
          onNotify={showToast}
          statusBannerText={statusBannerText}
          isBusy={isAnyBusy}
        />

        <main
          ref={mainScrollRef}
          className="liquid-studio-canvas flex-1 min-w-0 overflow-y-auto px-1 sm:px-3 lg:px-5 py-1.5"
        >
          <div className={`${renderedStep === 4 || renderedStep === 5 ? "max-w-6xl" : "max-w-5xl"} mx-auto pb-8 transition-[max-width] duration-300 ease-[cubic-bezier(0.22,1,0.36,1)]`}>
          {(visitedSteps[1] || renderedStep === 1) && (
            <div className={renderedStep === 1 ? "block animate-step-enter" : "hidden"}>
              <Step1Form
                onStartPlan={handleStartPlan}
                onFillDemo={handleFillDemo}
                loadingPlan={loadingPlan}
              />
            </div>
          )}

          {(visitedSteps[2] || renderedStep === 2) && (
            <div className={renderedStep === 2 ? "block animate-step-enter" : "hidden"}>
              <Step2Plan
                loading={loadingPlan}
                onRegeneratePlan={handleStartPlan}
                onConfirmToStep3={handleMatchResources}
              />
            </div>
          )}

          {(visitedSteps[3] || renderedStep === 3) && (
            <div className={renderedStep === 3 ? "block animate-step-enter" : "hidden"}>
              <Step3Resources
                loading={loadingResources}
                onRematchResources={handleMatchResources}
                onCompressBudget={handleCompressBudget}
                onConfirmToStep4={() => handleGenerateProposal(false)}
              />
            </div>
          )}

          {(visitedSteps[4] || renderedStep === 4) && (
            <div className={renderedStep === 4 ? "block animate-step-enter" : "hidden"}>
              <Step4Proposal
              generatingKey={generatingSectionKey}
              exportingFormat={exportingFormat}
              workBuddyArtifacts={projectArtifacts.filter((a) => a.target === "proposal")}
              workBuddyJob={latestProposalJob}
              workBuddyFocusSlide={workBuddySlideFocus?.kind === "proposal" ? workBuddySlideFocus : null}
              onWorkBuddyFocusConsumed={handleWorkBuddyFocusConsumed}
              workBuddyPendingTaskPath={workBuddySnapshot?.pendingTaskFilePath}
              workBuddyInboxDir={workBuddySnapshot?.inboxDir}
              dispatchingWorkBuddy={
                dispatchingWorkBuddyTarget === "proposal" || dispatchingWorkBuddyTarget === "all"
              }
              onDispatchWorkBuddy={() => handleDispatchToWorkBuddy("proposal")}
              onVisualRemodelWorkBuddy={(artifact) =>
                handleDispatchToWorkBuddy(
                  "proposal",
                  "请严格遵循后台锁死的标杆研学方案 PPT 底层视觉规范：① 100% 使用本次生成的真实单反纪实实拍图（零漫画/插画风）；② 核心内页必须按每页配齐的 2~3 张实拍图轮换「左2竖拼 / 横排3图 / 左文右1+2拼贴」三大版式，拒绝单图配文重复；③ 全部内页统一温暖米白纸感底色（#F8F5F0）与单一主题强调色，严禁内页出现深蓝/纯黑整页或深色矩形大框，完整保留所有真实时间、活动与费用要点！",
                  { visualRemodel: true, sourceArtifactFileName: artifact.fileName }
                )
              }
              onSyncWorkBuddySession={handleSyncWorkBuddySession}
              onCancelWorkBuddyJob={handleCancelWorkBuddyJob}
              onOpenWorkBuddy={() => {
                setWorkBuddyModalTab("enterprise");
                setWorkBuddyOpen(true);
              }}
              onImportWorkBuddyArtifact={handleImportWorkBuddyArtifact}
              onRemoveWorkBuddyArtifact={handleRemoveWorkBuddyArtifact}
              onGenerateFullProposal={() => handleGenerateProposal(false)}
              onUpdateAffectedSections={() => handleGenerateProposal(true)}
              onRefineSection={handleRefineSection}
              onExportProposal={(fmt) => {
                if (fmt === "pdf") handlePrintPdf("proposal");
                else if (fmt === "pptx") handleExportFile("proposal_pptx");
                else if (fmt === "md") handleExportFile("proposal_md");
                else handleExportFile("proposal_docx");
              }}
              onConfirmToStep5={() => setCurrentStep(5)}
            />
            </div>
          )}

          {(visitedSteps[5] || renderedStep === 5) && (
            <div className={renderedStep === 5 ? "block animate-step-enter" : "hidden"}>
              <Step5Handbook
              loadingVersion={loadingHandbook}
              exportingFormat={exportingFormat}
              workBuddyArtifacts={projectArtifacts.filter(
                (a) => a.target === "handbook_student" || a.target === "handbook_teacher"
              )}
              workBuddyJob={latestHandbookJob}
              workBuddyFocusSlide={workBuddySlideFocus?.kind === "handbook" ? workBuddySlideFocus : null}
              onWorkBuddyFocusConsumed={handleWorkBuddyFocusConsumed}
              workBuddyPendingTaskPath={workBuddySnapshot?.pendingTaskFilePath}
              workBuddyInboxDir={workBuddySnapshot?.inboxDir}
              dispatchingWorkBuddy={
                dispatchingWorkBuddyTarget === "handbook_both" ||
                dispatchingWorkBuddyTarget === "handbook_student" ||
                dispatchingWorkBuddyTarget === "handbook_teacher" ||
                dispatchingWorkBuddyTarget === "all"
              }
              onDispatchWorkBuddy={(t) => handleDispatchToWorkBuddy(t)}
              onVisualRemodelWorkBuddy={(artifact) =>
                handleDispatchToWorkBuddy(
                  "handbook_student",
                  "请通读原有底稿并 100% 完整保留全部每日探究任务、行前清单、安全守则与评价内容（严禁删字缩水），同时使用本次 gpt-image-2.6 全套零复用专属配图与互动模组逐页重塑学生研学手册！",
                  { visualRemodel: true, sourceArtifactFileName: artifact.fileName }
                )
              }
              onSyncWorkBuddySession={handleSyncWorkBuddySession}
              onCancelWorkBuddyJob={handleCancelWorkBuddyJob}
              onOpenWorkBuddy={() => {
                setWorkBuddyModalTab("enterprise");
                setWorkBuddyOpen(true);
              }}
              onImportWorkBuddyArtifact={handleImportWorkBuddyArtifact}
              onRemoveWorkBuddyArtifact={handleRemoveWorkBuddyArtifact}
              onGenerateHandbook={handleGenerateHandbook}
              onExportHandbook={(ver, fmt) => {
                if (fmt === "pdf") {
                  handlePrintPdf(ver);
                  return;
                }
                const key =
                  fmt === "vector_pptx"
                    ? (`handbook_${ver}_vector_pptx` as ExportApiFormat)
                    : (`handbook_${ver}_${fmt}` as ExportApiFormat);
                handleExportFile(key);
              }}
              onConfirmToStep6={handleRunReview}
            />
            </div>
          )}

          {(visitedSteps[6] || renderedStep === 6) && (
            <div className={renderedStep === 6 ? "block animate-step-enter" : "hidden"}>
              <Step6Review
                loadingReview={loadingReview}
                fixingIssueId={fixingIssueId}
                exportingFormat={exportingFormat}
                workBuddyArtifacts={projectArtifacts}
                onRunReview={handleRunReview}
                onAutoFixIssue={handleAutoFixIssue}
                onExportFile={handleExportFile}
                onPrintPdf={handlePrintPdf}
                onArchiveProject={handleArchiveProject}
              />
            </div>
          )}
          </div>
        </main>
      </div>

      {/* 全局轻提示 Toast */}
      {toastMsg && (
        <button
          type="button"
          onClick={() => setToastMsg(null)}
          className="animate-toast-in fixed top-16 right-6 z-50 px-4 py-2.5 rounded-full bg-white border border-[#E8E6E1] shadow-md text-[#151514] text-xs font-semibold flex items-center gap-2 hover:border-[#F0CFA0] transition-colors"
          title="点击关闭提示"
        >
          <span className="w-2 h-2 rounded-full bg-[#10B981]" />
          <span>{toastMsg}</span>
        </button>
      )}

      {/* 按需挂载：弹窗关闭时不挂 DOM、不订阅 store */}
      {historyOpen && <HistoryModal open={historyOpen} onClose={() => setHistoryOpen(false)} />}

      {workBuddyOpen && (
        <WorkBuddyModal
          open={workBuddyOpen}
          initialTab={workBuddyModalTab}
          onClose={() => setWorkBuddyOpen(false)}
          snapshot={workBuddySnapshot}
          autoSync={workBuddyAutoSync}
          dispatchingTarget={dispatchingWorkBuddyTarget}
          onToggleAutoSync={setWorkBuddyAutoSync}
          onRefreshSync={() => fetchWorkBuddySync(false)}
          onDispatchTask={handleDispatchToWorkBuddy}
          onSyncSession={handleSyncWorkBuddySession}
          onCancelJob={handleCancelWorkBuddyJob}
          onOpenArtifactInStep={(_, step) => setCurrentStep(step)}
          onRemoveArtifact={handleRemoveWorkBuddyArtifact}
        />
      )}

      {ragShowcaseOpen && (
        <RagKnowledgeShowcaseModal
          open={ragShowcaseOpen}
          onClose={() => setRagShowcaseOpen(false)}
        />
      )}

      {settingsOpen && <SettingsModal open={settingsOpen} onClose={() => setSettingsOpen(false)} />}
    </div>
  );
}

"use client";

import React, { useCallback, useEffect, useLayoutEffect, useRef, useState } from "react";
import {
  Check,
  AlertTriangle,
  Pencil,
  ChevronRight,
  Plus,
  FolderKanban,
  PanelLeft,
  Settings,
} from "lucide-react";
import { StepId, StepStatus } from "@/types/project";
import { useProjectStore } from "@/lib/store/projectStore";
import { AgentHoverCapsule } from "@/components/inspector/AgentHoverCapsule";
import { LiquidIcon } from "@/components/ui/LiquidIcon";
import { UserMenu } from "@/components/auth/UserMenu";

const WORKFLOW_STEPS: Array<{ id: StepId; label: string }> = [
  { id: 1, label: "需求采集" },
  { id: 2, label: "智能规划" },
  { id: 3, label: "资源报价" },
  { id: 4, label: "研学方案" },
  { id: 5, label: "研学手册" },
  { id: 6, label: "质检交付" },
];

interface TopHeaderProps {
  onSelectStep: (step: StepId) => void;
  onNewProject: () => void;
  onOpenHistory: () => void;
  onOpenRagKnowledge?: () => void;
  onOpenWorkBuddy: () => void;
  onOpenSettings: () => void;
  chatCollapsed?: boolean;
  onToggleChat?: () => void;
  workBuddyCount?: number;
  workBuddyActiveJobs?: number;
  workBuddyAutoSync?: boolean;
  isBusy?: boolean;
  busyLabel?: string | null;
}

export const TopHeader = React.memo(function TopHeader({
  onSelectStep,
  onNewProject,
  onOpenHistory,
  onOpenRagKnowledge,
  onOpenWorkBuddy,
  onOpenSettings,
  chatCollapsed = false,
  onToggleChat,
  workBuddyCount = 0,
  workBuddyActiveJobs = 0,
  workBuddyAutoSync = true,
  isBusy,
  busyLabel,
}: TopHeaderProps) {
  // 使用细粒度 selector，避免用户在表单/预算/对话区打字时触发整个顶栏重绘
  const projectName = useProjectStore((s) => s.getCurrentProject().name);
  const projectStatus = useProjectStore((s) => s.getCurrentProject().status);
  const currentStep = useProjectStore((s) => s.getCurrentProject().currentStep);
  const stepStatuses = useProjectStore((s) => s.getCurrentProject().stepStatuses);
  const projectCount = useProjectStore((s) => s.projects.length);
  const replaceCurrentProject = useProjectStore((s) => s.replaceCurrentProject);

  const [editing, setEditing] = useState(false);
  const [draft, setDraft] = useState(projectName);

  // 六步工作流黑色选中胶囊：滑动 → 挤压 → 膨胀落位 弹性动效
  const navRef = useRef<HTMLElement | null>(null);
  const stepBtnRefs = useRef<Partial<Record<StepId, HTMLButtonElement | null>>>({});
  const indicatorRef = useRef<HTMLDivElement | null>(null);
  const prevRectRef = useRef<{ left: number; top: number; width: number; height: number } | null>(null);
  const prevStepRef = useRef<StepId | null>(null);
  const activeAnimRef = useRef<Animation | null>(null);
  const [indicatorRect, setIndicatorRect] = useState<{
    left: number;
    top: number;
    width: number;
    height: number;
  } | null>(null);

  const measureStepButton = useCallback((stepId: StepId) => {
    const nav = navRef.current;
    const btn = stepBtnRefs.current[stepId];
    if (!nav || !btn) return null;
    return {
      left: btn.offsetLeft,
      top: btn.offsetTop,
      width: btn.offsetWidth,
      height: btn.offsetHeight,
    };
  }, []);

  useLayoutEffect(() => {
    const nextRect = measureStepButton(currentStep);
    if (!nextRect) return;

    const prevRect = prevRectRef.current;
    const prevStep = prevStepRef.current;
    setIndicatorRect((cur) =>
      cur &&
      cur.left === nextRect.left &&
      cur.top === nextRect.top &&
      cur.width === nextRect.width &&
      cur.height === nextRect.height
        ? cur
        : nextRect
    );

    const reducedMotion =
      typeof window !== "undefined" &&
      window.matchMedia?.("(prefers-reduced-motion: reduce)").matches;

    // 仅在步骤实际切换时触发跟手 GPU FLIP 滑动，首帧响应无拖拽迟滞
    if (
      !reducedMotion &&
      prevRect &&
      prevStep !== null &&
      prevStep !== currentStep &&
      indicatorRef.current &&
      navRef.current
    ) {
      const el = indicatorRef.current;
      const nav = navRef.current;

      // 若上一次动画尚未结束，直接从当前真实屏幕视觉位置接力，快速连续点击丝滑不瞬移
      let startLeft = prevRect.left;
      let startWidth = prevRect.width;
      if (activeAnimRef.current && activeAnimRef.current.playState === "running") {
        const navBox = nav.getBoundingClientRect();
        const curBox = el.getBoundingClientRect();
        startLeft = curBox.left - navBox.left + nav.scrollLeft;
        startWidth = curBox.width;
      }

      activeAnimRef.current?.cancel();

      el.style.left = `${nextRect.left}px`;
      el.style.top = `${nextRect.top}px`;
      el.style.width = `${nextRect.width}px`;
      el.style.height = `${nextRect.height}px`;

      const prevCenterX = startLeft + startWidth / 2;
      const nextCenterX = nextRect.left + nextRect.width / 2;
      const deltaX = prevCenterX - nextCenterX;
      const initSX = nextRect.width > 0 ? startWidth / nextRect.width : 1;
      const travelStretch = Math.min(1.08, Math.max(initSX, 1) * 1.04);

      activeAnimRef.current = el.animate(
        [
          {
            offset: 0,
            transform: `translate3d(${deltaX}px, 0, 0) scaleX(${initSX})`,
            easing: "cubic-bezier(0.2, 0.9, 0.25, 1)",
          },
          {
            offset: 0.45,
            transform: `translate3d(${deltaX * 0.12}px, 0, 0) scaleX(${travelStretch})`,
            easing: "cubic-bezier(0.22, 1, 0.36, 1)",
          },
          {
            offset: 1,
            transform: "translate3d(0, 0, 0) scaleX(1)",
          },
        ],
        {
          duration: 280,
          fill: "none",
        }
      );

      // 窄屏下自动将当前步骤胶囊平滑滚入视野
      stepBtnRefs.current[currentStep]?.scrollIntoView({
        behavior: "smooth",
        inline: "center",
        block: "nearest",
      });
    }

    prevRectRef.current = nextRect;
    prevStepRef.current = currentStep;
  }, [currentStep, measureStepButton]);

  useEffect(() => {
    const nav = navRef.current;
    if (!nav || typeof ResizeObserver === "undefined") return;
    let rafId = 0;
    const ro = new ResizeObserver(() => {
      // rAF 合并：侧栏拖拽期间每帧最多重排一次指示器
      if (rafId) return;
      rafId = requestAnimationFrame(() => {
        rafId = 0;
        const rect = measureStepButton(currentStep);
        if (rect) {
          setIndicatorRect((cur) =>
            cur &&
            Math.abs(cur.left - rect.left) < 0.5 &&
            Math.abs(cur.width - rect.width) < 0.5 &&
            cur.top === rect.top &&
            cur.height === rect.height
              ? cur
              : rect
          );
          prevRectRef.current = rect;
        }
      });
    });
    ro.observe(nav);
    return () => {
      if (rafId) cancelAnimationFrame(rafId);
      ro.disconnect();
    };
  }, [currentStep, measureStepButton]);

  const saveName = () => {
    if (draft.trim()) {
      const latest = useProjectStore.getState().getCurrentProject();
      replaceCurrentProject({ ...latest, name: draft.trim() });
    }
    setEditing(false);
  };

  return (
    <header className="no-print shrink-0 z-30 select-none px-3 pt-2.5 pb-1.5 space-y-2">
      {/* 第一层：暖白极简顶栏（不可设 overflow-hidden，确保右侧 Agent 架构悬浮面板完整展开不裁切） */}
      <div className="liquid-glass rounded-[22px] h-[52px] px-3 sm:px-4 flex items-center justify-between gap-2 overflow-visible">
        <div aria-hidden="true" className="liquid-refract-backdrop opacity-55" />

        {/* 左侧：侧栏开关 + 定制青粉水晶品牌图标 + 项目名称 + 核心动作胶囊 */}
        <div className="relative z-10 flex items-center gap-2 min-w-0 flex-1 overflow-x-auto no-scrollbar">
          {onToggleChat && (
            <button
              type="button"
              onClick={onToggleChat}
              className={`inline-flex items-center justify-center w-8 h-8 rounded-full transition-all shrink-0 ${
                chatCollapsed ? "liquid-btn-ghost" : "liquid-btn-sky"
              }`}
              title={chatCollapsed ? "展开左侧 AI 对话栏" : "收起左侧 AI 对话栏"}
            >
              <PanelLeft className="w-4 h-4" />
            </button>
          )}

          <div className="group flex items-center gap-2.5 shrink-0 pr-0.5">
            <span className="transition-transform duration-300 ease-out group-hover:-translate-y-px group-hover:rotate-[-4deg]">
              <LiquidIcon name="brand" size={32} />
            </span>
            <div className="flex flex-col leading-none">
              <div className="flex items-baseline whitespace-nowrap">
                <span className="font-black text-[#151514] text-[15px] tracking-tight">
                  研学
                </span>
                <span className="font-extrabold text-[15px] tracking-tight bg-gradient-to-br from-[#E8963F] via-[#CE6B22] to-[#A8461A] bg-clip-text text-transparent">
                  Agent
                </span>
              </div>
              <span className="hidden sm:inline text-[8.5px] font-medium tracking-[0.24em] text-[#A8A49B] uppercase mt-[3px]">
                Study Tour Studio
              </span>
            </div>
          </div>

          <span className="hidden xl:inline text-[#E5E3DD] shrink-0">|</span>

          {editing ? (
            <input
              value={draft}
              onChange={(e) => setDraft(e.target.value)}
              onBlur={saveName}
              onKeyDown={(e) => e.key === "Enter" && saveName()}
              autoFocus
              className="px-3 py-1 text-xs font-semibold rounded-full bg-white border border-[#E6B873] text-[#151514] focus:outline-none w-48 shadow-sm"
            />
          ) : (
            <button
              onClick={() => {
                setDraft(projectName);
                setEditing(true);
              }}
              className="hidden xl:flex group items-center gap-1.5 text-sm font-semibold text-[#151514] hover:text-[#B45309] min-w-0 max-w-[165px] 2xl:max-w-[230px]"
              title={`点击重命名项目：${projectName}`}
            >
              <span className="truncate">{projectName}</span>
              <Pencil className="w-3.5 h-3.5 text-[#A8A29E] opacity-0 group-hover:opacity-100 transition-opacity shrink-0" />
            </button>
          )}

          {projectStatus === "archived" && (
            <span className="hidden xl:inline text-[11px] px-2.5 py-0.5 rounded-full bg-[#ECFDF5] text-[#047857] border border-[#A7F3D0] font-semibold shrink-0">
              已归档
            </span>
          )}

          <div className="flex items-center gap-1.5 shrink-0">
            <button
              onClick={onNewProject}
              className="liquid-btn-sky inline-flex items-center gap-1 h-8 px-3 rounded-full text-xs font-semibold whitespace-nowrap shrink-0"
            >
              <Plus className="w-3.5 h-3.5 shrink-0" />
              <span>新建项目</span>
            </button>

            <button
              onClick={onOpenHistory}
              className="liquid-btn-ghost inline-flex items-center gap-1.5 h-8 px-3 rounded-full text-xs font-semibold whitespace-nowrap shrink-0"
              title="切换历史研学项目或查阅归档记录"
            >
              <FolderKanban className="w-3.5 h-3.5 text-[#52524E] shrink-0" />
              <span>项目列表</span>
              {projectCount > 1 && (
                <span className="px-1.5 py-0.5 rounded-full bg-[#F5F5F3] text-[#52524E] border border-[#E5E3DD] text-[10px] font-bold">
                  {projectCount}
                </span>
              )}
            </button>

            <button
              onClick={onOpenWorkBuddy}
              className="liquid-btn-ghost inline-flex items-center gap-1.5 h-8 pl-1.5 pr-3 rounded-full text-xs font-semibold whitespace-nowrap shrink-0"
              title="主动提交当前项目给 WorkBuddy 生成，并实时回显其产物"
            >
              <LiquidIcon name="workbuddy" size={22} />
              <span
                className={`w-1.5 h-1.5 rounded-full shrink-0 ${
                  workBuddyActiveJobs > 0
                    ? "bg-[#D97706] animate-pulse"
                    : workBuddyAutoSync
                    ? "bg-[#10B981]"
                    : "bg-[#A8A29E]"
                }`}
              />
              <span>WorkBuddy</span>
              {workBuddyActiveJobs > 0 && (
                <span className="px-1.5 py-0.5 rounded-full bg-[#FFF9EE] text-[#B45309] border border-[#F5D7A4] text-[10px] font-bold">
                  待回传 {workBuddyActiveJobs}
                </span>
              )}
              {workBuddyCount > 0 && (
                <span className="px-1.5 py-0.5 rounded-full bg-[#B85A2B] text-white text-[10px] font-bold">
                  {workBuddyCount}
                </span>
              )}
            </button>

            {onOpenRagKnowledge && (
              <button
                onClick={onOpenRagKnowledge}
                className="liquid-btn-ghost inline-flex items-center gap-1.5 h-8 pl-1.5 pr-3 rounded-full text-xs font-semibold whitespace-nowrap shrink-0"
                title="查看智学知识库（rag.dntai.online）与研学Agent 双擎实时协同视图"
              >
                <LiquidIcon name="knowledge" size={22} />
                <span>智学知识库</span>
                <span className="hidden sm:inline px-1.5 py-0.5 rounded-full bg-[#FFF9EE] text-[#B45309] border border-[#F5D7A4] text-[10px] font-bold">
                  27
                </span>
              </button>
            )}
          </div>
        </div>

        {/* 右侧：Agent 架构悬停胶囊 + 设置按钮 */}
        <div className="relative z-30 flex items-center gap-2 shrink-0">
          <div className="shrink-0">
            <AgentHoverCapsule isBusy={isBusy} busyLabel={busyLabel} />
          </div>

          <button
            onClick={onOpenSettings}
            className="liquid-btn-ghost inline-flex items-center gap-1.5 h-8 px-3 rounded-full text-xs font-semibold whitespace-nowrap shrink-0"
            title="系统参数设置"
          >
            <Settings className="w-3.5 h-3.5 text-[#52524E] shrink-0" />
            <span className="hidden md:inline">设置</span>
          </button>

          <UserMenu />
        </div>
      </div>

      {/* 第二层：六步工作流 Dock 胶囊 */}
      <div className="flex justify-center">
        <nav
          ref={navRef}
          aria-label="研学六步工作流"
          className="relative liquid-glass-pill liquid-glass-sheen inline-flex items-center gap-1 sm:gap-1.5 p-1.5 rounded-full overflow-x-auto max-w-full no-scrollbar"
        >
          <div aria-hidden="true" className="liquid-refract-backdrop opacity-65" />

          {/* 液态弹性黑色选中滑块：先滑动 → 挤压 → 膨胀落位 */}
          {indicatorRect && (
            <div
              ref={indicatorRef}
              aria-hidden="true"
              style={{
                left: `${indicatorRect.left}px`,
                top: `${indicatorRect.top}px`,
                width: `${indicatorRect.width}px`,
                height: `${indicatorRect.height}px`,
              }}
              className="pointer-events-none absolute z-[15] rounded-full bg-[#B85A2B] shadow-[0_3px_10px_rgba(184,90,43,0.32),inset_0_1px_0_rgba(255,255,255,0.2)] will-change-transform origin-center"
            />
          )}

          {WORKFLOW_STEPS.map((step, idx) => {
            const status: StepStatus = stepStatuses[step.id] || "todo";
            const isActive = currentStep === step.id;
            const isDone = status === "done";
            const isWarn = status === "warning" || status === "stale";

            return (
              <React.Fragment key={step.id}>
                <button
                  ref={(el) => {
                    stepBtnRefs.current[step.id] = el;
                  }}
                  onClick={() => onSelectStep(step.id)}
                  className={`relative group whitespace-nowrap shrink-0 flex items-center gap-2 px-3.5 py-1.5 rounded-full text-[13px] transition-colors duration-200 ${
                    isActive
                      ? "z-20 bg-transparent border border-transparent !text-white font-bold"
                      : isWarn
                      ? "z-10 bg-[#FFF9EE] !text-[#B45309] font-semibold border border-[#F5D7A4] hover:bg-[#FEF1D6]"
                      : isDone
                      ? "z-10 bg-white !text-[#151514] font-semibold border border-[#E8E6E1] hover:border-[#F0CFA0]"
                      : "z-10 !text-[#52524E] font-medium border border-transparent hover:bg-white/80 hover:!text-[#151514]"
                  }`}
                >
                  {isActive ? (
                    <span className="w-5 h-5 rounded-full bg-white text-[#151514] flex items-center justify-center text-xs font-extrabold shrink-0">
                      {isWarn ? <AlertTriangle className="w-3 h-3 text-[#D97706]" /> : step.id}
                    </span>
                  ) : isWarn ? (
                    <span className="w-5 h-5 rounded-full bg-[#D97706] text-white flex items-center justify-center shrink-0">
                      <AlertTriangle className="w-3 h-3" />
                    </span>
                  ) : isDone ? (
                    <span className="w-5 h-5 rounded-full bg-[#10B981] text-white flex items-center justify-center shrink-0">
                      <Check className="w-3 h-3 stroke-[2.8]" />
                    </span>
                  ) : (
                    <span className="w-5 h-5 rounded-full bg-[#EFEFEC] group-hover:bg-[#E7E5E0] text-[#52524E] flex items-center justify-center text-[11px] font-bold shrink-0 transition-colors">
                      {step.id}
                    </span>
                  )}

                  <span>{step.label}</span>
                </button>

                {idx < WORKFLOW_STEPS.length - 1 && (
                  <div className="relative z-10 hidden md:flex items-center px-0.5 shrink-0">
                    {isDone &&
                    (stepStatuses[WORKFLOW_STEPS[idx + 1].id] || "todo") !== "todo" ? (
                      <div className="w-4 lg:w-6 h-[2px] rounded-full bg-[#D6D3CD]" />
                    ) : (
                      <ChevronRight
                        className={`w-3.5 h-3.5 ${
                          isActive || isDone ? "text-[#78716C]" : "text-[#D6D3CD]"
                        }`}
                      />
                    )}
                  </div>
                )}
              </React.Fragment>
            );
          })}
        </nav>
      </div>
    </header>
  );
});

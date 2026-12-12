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
import { LiquidThemeOrb } from "@/components/ui/LiquidThemeOrb";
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
  onOpenDigitalStudio?: () => void;
  onOpenWorkBuddy: () => void;
  onOpenSettings: () => void;
  onOpenInspector?: () => void;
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
  onOpenDigitalStudio,
  onOpenWorkBuddy,
  onOpenSettings,
  onOpenInspector,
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
      const travelStretch = Math.min(1.12, Math.max(initSX, 1) * 1.07);
      const overshootX = Math.max(-9, Math.min(9, -deltaX * 0.055));

      activeAnimRef.current = el.animate(
        [
          {
            offset: 0,
            transform: `translate3d(${deltaX}px, 0, 0) scaleX(${initSX})`,
            easing: "cubic-bezier(0.22, 0.9, 0.25, 1)",
          },
          {
            offset: 0.44,
            transform: `translate3d(${deltaX * 0.08}px, 0, 0) scaleX(${travelStretch}) scaleY(0.96)`,
            easing: "cubic-bezier(0.32, 1.2, 0.45, 1)",
          },
          {
            offset: 0.74,
            transform: `translate3d(${overshootX}px, 0, 0) scaleX(0.985) scaleY(1.02)`,
            easing: "cubic-bezier(0.22, 1, 0.36, 1)",
          },
          {
            offset: 1,
            transform: "translate3d(0, 0, 0) scaleX(1) scaleY(1)",
          },
        ],
        {
          duration: 360,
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
      {/* 第一层：暖白磨砂顶栏（z-40 确保展开的 Agent 架构悬浮面板永远压在下方六步 Dock 之上） */}
      <div className="relative z-40 liquid-glass rounded-[22px] h-[52px] px-3 sm:px-4 flex items-center justify-between gap-2 overflow-visible">
        <div aria-hidden="true" className="liquid-refract-backdrop opacity-55" />

        {/* 左侧：侧栏开关 + 品牌图标 + 项目名称 + 核心动作胶囊 */}
        <div className="relative z-10 flex items-center gap-1.5 sm:gap-2 min-w-0 flex-1 overflow-x-auto no-scrollbar">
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

          <div className="group flex items-center gap-2 shrink-0 pr-0.5">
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
              <span className="hidden 2xl:inline text-[8.5px] font-medium tracking-[0.2em] text-[#A8A49B] uppercase mt-[3px]">
                Study Tour Studio
              </span>
            </div>
          </div>

          <span className="hidden 2xl:inline text-[#E5E3DD] shrink-0">|</span>

          {editing ? (
            <input
              value={draft}
              onChange={(e) => setDraft(e.target.value)}
              onBlur={saveName}
              onKeyDown={(e) => e.key === "Enter" && saveName()}
              autoFocus
              className="px-3 py-1 text-xs font-semibold rounded-full bg-white border border-[#E6B873] text-[#151514] focus:outline-none w-40 shrink-0 shadow-sm"
            />
          ) : (
            <button
              onClick={() => {
                setDraft(projectName);
                setEditing(true);
              }}
              className="hidden 2xl:inline-flex group items-center gap-1.5 px-2.5 py-1 rounded-full text-[13px] font-semibold text-foreground hover:bg-accent hover:text-accent-foreground transition-colors shrink-0 max-w-[168px]"
              title={`点击重命名项目：${projectName}`}
            >
              <span className="truncate">{projectName}</span>
              <Pencil className="w-3 h-3 text-[#A8A29E] group-hover:text-accent-foreground opacity-0 group-hover:opacity-100 transition-opacity shrink-0" />
            </button>
          )}

          {projectStatus === "archived" && (
            <span className="hidden 2xl:inline text-[11px] px-2.5 py-0.5 rounded-full bg-[#ECFDF5] text-[#047857] border border-[#A7F3D0] font-semibold shrink-0">
              已归档
            </span>
          )}

          <div className="flex items-center gap-1 sm:gap-1.5 shrink-0">
            <button
              onClick={onNewProject}
              className="liquid-btn-sky inline-flex items-center gap-1 h-8 px-2.5 xl:px-3 rounded-full text-xs font-semibold whitespace-nowrap shrink-0"
            >
              <Plus className="w-3.5 h-3.5 shrink-0" />
              <span>新建项目</span>
            </button>

            <button
              onClick={onOpenHistory}
              className="liquid-btn-ghost inline-flex items-center gap-1 h-8 px-2 xl:px-2.5 rounded-full text-xs font-semibold whitespace-nowrap shrink-0"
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
              className="liquid-btn-ghost inline-flex items-center gap-1 h-8 pl-1.5 pr-2 xl:pr-2.5 rounded-full text-xs font-semibold whitespace-nowrap shrink-0"
              title={
                workBuddyActiveJobs > 0
                  ? `WorkBuddy 正在后台生成（${workBuddyActiveJobs} 项任务进行中）`
                  : "主动提交当前项目给 WorkBuddy 生成，并实时回显其产物"
              }
            >
              <LiquidIcon name="workbuddy" size={20} />
              <span className="relative flex h-2 w-2 shrink-0 items-center justify-center">
                {workBuddyActiveJobs > 0 && (
                  <span className="animate-ping absolute inline-flex h-full w-full rounded-full bg-[#D97706] opacity-75" />
                )}
                <span
                  className={`relative inline-flex w-1.5 h-1.5 rounded-full ${
                    workBuddyActiveJobs > 0
                      ? "bg-[#D97706]"
                      : workBuddyAutoSync
                      ? "bg-[#10B981]"
                      : "bg-[#A8A29E]"
                  }`}
                />
              </span>
              <span>WorkBuddy</span>
              {workBuddyActiveJobs > 0 ? (
                <span className="px-1.5 py-0.5 rounded-full bg-[#FFF9EE] text-[#B45309] border border-[#F5D7A4] text-[10px] font-bold">
                  {workBuddyActiveJobs}
                </span>
              ) : workBuddyCount > 0 ? (
                <span className="px-1.5 py-0.5 rounded-full bg-[#B85A2B] text-white text-[10px] font-bold">
                  {workBuddyCount}
                </span>
              ) : null}
            </button>

            {onOpenRagKnowledge && (
              <button
                onClick={onOpenRagKnowledge}
                className="liquid-btn-ghost inline-flex items-center gap-1 h-8 pl-1.5 pr-2 xl:pr-2.5 rounded-full text-xs font-semibold whitespace-nowrap shrink-0"
                title="查看智学知识库（rag.dntai.online）与研学Agent 双擎实时协同视图"
              >
                <LiquidIcon name="knowledge" size={20} />
                <span>智学知识库</span>
                <span className="hidden lg:inline px-1.5 py-0.5 rounded-full bg-[#FFF9EE] text-[#B45309] border border-[#F5D7A4] text-[10px] font-bold">
                  27
                </span>
              </button>
            )}
          </div>
        </div>

        {/* 右侧：Agent 架构悬停胶囊 + 液态玻璃氛围调色球 + 设置按钮 + 一体化用户胶囊 */}
        <div className="relative z-30 flex items-center gap-1.5 shrink-0">
          <div className="shrink-0">
            <AgentHoverCapsule
              isBusy={isBusy}
              busyLabel={busyLabel}
              activeJobs={workBuddyActiveJobs}
              onOpenInspector={onOpenInspector}
            />
          </div>

          <LiquidThemeOrb />

          <button
            onClick={onOpenSettings}
            className="liquid-btn-ghost inline-flex items-center justify-center gap-1.5 h-8 w-8 2xl:w-auto 2xl:px-3 rounded-full text-xs font-semibold whitespace-nowrap shrink-0"
            title="系统参数设置"
            aria-label="系统参数设置"
          >
            <Settings className="w-3.5 h-3.5 text-[#52524E] shrink-0" />
            <span className="hidden 2xl:inline">设置</span>
          </button>

          <UserMenu />
        </div>
      </div>

      {/* 第二层：六步工作流 Dock 胶囊（≥1280px 三列网格严格水平居中） + 右侧「数字协作工坊」像素实景入口 */}
      <div className="relative z-10 flex items-center justify-center gap-2 min-w-0 xl:grid xl:grid-cols-[1fr_auto_1fr]">
        <div aria-hidden="true" className="hidden xl:block" />

        <nav
          ref={navRef}
          aria-label="研学六步工作流"
          className="relative liquid-glass-pill liquid-glass-sheen inline-flex items-center gap-0.5 xl:gap-1 p-1.5 rounded-full overflow-x-auto min-w-0 max-w-full no-scrollbar xl:justify-self-center"
        >
          <div aria-hidden="true" className="liquid-refract-backdrop opacity-65" />

          {/* 液态弹性陶土渐变选中滑块：先滑动 → 挤压 → 膨胀落位 */}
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
              className="pointer-events-none absolute z-[15] rounded-full bg-gradient-to-b from-[#CA6836] to-[#AD5023] shadow-[inset_0_0_0_1px_rgba(255,244,230,0.34),inset_0_1.5px_0_rgba(255,250,242,0.5),0_8px_18px_-5px_rgba(184,90,43,0.48)] will-change-transform origin-center"
            />
          )}

          {WORKFLOW_STEPS.map((step, idx) => {
            const status: StepStatus = stepStatuses[step.id] || "todo";
            const isActive = currentStep === step.id;
            const isDone = status === "done";
            const isWarn = status === "warning" || status === "stale";
            const stepLocked = Boolean((isBusy || workBuddyActiveJobs > 0) && !isActive);

            return (
              <React.Fragment key={step.id}>
                <button
                  ref={(el) => {
                    stepBtnRefs.current[step.id] = el;
                  }}
                  disabled={stepLocked}
                  title={stepLocked ? "当前正在生成或处理任务，完成后即可切换步骤" : undefined}
                  onClick={() => onSelectStep(step.id)}
                  className={`relative group whitespace-nowrap shrink-0 flex items-center gap-1.5 2xl:gap-2 px-2.5 2xl:px-3.5 py-1.5 rounded-full text-[12px] 2xl:text-[13px] transition-colors duration-200 ${
                    stepLocked ? "opacity-50 cursor-not-allowed pointer-events-none" : ""
                  } ${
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
                  <div className="relative z-10 hidden lg:flex items-center px-0.5 shrink-0">
                    {isDone &&
                    (stepStatuses[WORKFLOW_STEPS[idx + 1].id] || "todo") !== "todo" ? (
                      <div className="w-2.5 2xl:w-5 h-[2px] rounded-full bg-gradient-to-r from-[#10B981]/75 to-[#D97706]/65" />
                    ) : (
                      <ChevronRight
                        className={`w-3.5 h-3.5 ${
                          isActive || isDone ? "text-[#9A7B56]" : "text-[#CBC6BC]"
                        }`}
                      />
                    )}
                  </div>
                )}
              </React.Fragment>
            );
          })}
        </nav>

        {/* 六步 Dock 右侧留白黄金位：研学数字协作工坊实时入口胶囊（三列网格右列对齐，永不挤压或遮挡居中六步条） */}
        {onOpenDigitalStudio && (
          <button
            type="button"
            onClick={onOpenDigitalStudio}
            className="group xl:justify-self-end inline-flex items-center gap-1.5 2xl:gap-2 h-[40px] 2xl:h-[42px] pl-1.5 pr-2.5 2xl:pl-2 2xl:pr-3.5 rounded-full bg-[#243730] hover:bg-[#2D453C] border border-[#3C584D] text-[#F5FAF7] shadow-[0_10px_24px_-12px_rgba(25,38,33,0.52),inset_0_1px_0_rgba(255,255,255,0.16)] transition-all duration-200 hover:-translate-y-[1px] shrink-0"
            title="打开 2D 像素风「研学数字协作工坊」实时查看各 Agent 工位协作与交接"
          >
            {/* 迷你像素机器人徽章图标 */}
            <span className="w-7 h-7 rounded-full bg-[#192621] border border-[#446357] flex items-center justify-center shrink-0 group-hover:scale-105 transition-transform">
              <svg viewBox="0 0 16 16" width="16" height="16" aria-hidden="true" style={{ imageRendering: "pixelated" }}>
                <rect x="7" y="1" width="2" height="2" fill="#E8A34D" />
                <rect x="3" y="3" width="10" height="7" rx="1" fill="#C86634" />
                <rect x="4" y="5" width="8" height="4" fill="#1F2E28" />
                <rect x="5" y="6" width="2" height="2" fill="#72D6A8" />
                <rect x="9" y="6" width="2" height="2" fill="#72D6A8" />
                <rect x="4" y="11" width="8" height="3" fill="#E8A34D" />
                <rect x="5" y="14" width="2" height="1.5" fill="#9BB5A8" />
                <rect x="9" y="14" width="2" height="1.5" fill="#9BB5A8" />
              </svg>
            </span>

            <div className="flex flex-col items-start leading-none text-left">
              <div className="flex items-center gap-1.5">
                <span className="text-[11.5px] font-bold tracking-tight text-[#FAF6EC] whitespace-nowrap">
                  数字协作工坊
                </span>
                <span className="px-1.5 py-[1px] rounded-full bg-[#E8A34D]/20 border border-[#E8A34D]/55 text-[#F8C87A] text-[9px] font-bold leading-tight whitespace-nowrap">
                  试验品
                </span>
              </div>
              <span className="mt-1 inline-flex items-center gap-1 text-[9.5px] font-mono text-[#A6C4B5] whitespace-nowrap">
                <span className="relative flex h-1.5 w-1.5">
                  <span className="animate-ping absolute inline-flex h-full w-full rounded-full bg-emerald-400 opacity-65 motion-reduce:hidden" />
                  <span className="relative inline-flex rounded-full h-1.5 w-1.5 bg-emerald-400" />
                </span>
                {isBusy || workBuddyActiveJobs > 0 ? "LIVE 协作中" : "8位专员在线"}
              </span>
            </div>
          </button>
        )}
      </div>
    </header>
  );
});

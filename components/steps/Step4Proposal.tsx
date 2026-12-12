"use client";

import React, { useState } from "react";
import {
  ArrowRight,
  Loader2,
  Presentation,
  Zap,
  SlidersHorizontal,
  ChevronDown,
  Sparkles,
  Lock,
  AlertTriangle,
  RotateCcw,
} from "lucide-react";
import { SpotlightCard } from "@/components/ui/spotlight-card";
import { Badge } from "@/components/ui/badge";
import { effectiveTheme, ExportDocFormat, PageLayoutMode } from "@/types/project";
import { pageLayoutLabel } from "@/lib/export/pageLayout";
import { WorkBuddyArtifact, WorkBuddyDispatchJob, WorkBuddyDispatchTarget, WorkBuddySlideFocusRequest } from "@/types/workbuddy";
import { useProjectStore } from "@/lib/store/projectStore";
import { FormatOptionsBar } from "./FormatOptionsBar";
import { RagReferencePicker } from "@/components/workbuddy/RagReferencePicker";
import { WorkBuddyArtifactViewer } from "@/components/workbuddy/WorkBuddyArtifactViewer";
import { WorkBuddyDispatchBanner } from "@/components/workbuddy/WorkBuddyDispatchBanner";
import { SmoothCollapse } from "@/components/ui/SmoothCollapse";
import { LiquidGooMenu } from "@/components/ui/LiquidGooMenu";
import { WorkBuddyGenerationProgressCard } from "@/components/workbuddy/WorkBuddyGenerationProgressCard";


interface Step4ProposalProps {
  generatingKey: string | null;
  exportingFormat: string | null;
  workBuddyArtifacts?: WorkBuddyArtifact[];
  workBuddyJob?: WorkBuddyDispatchJob | null;
  workBuddyFocusSlide?: WorkBuddySlideFocusRequest | null;
  onWorkBuddyFocusConsumed?: (nonce: string) => void;
  workBuddyPendingTaskPath?: string;
  workBuddyInboxDir?: string;
  dispatchingWorkBuddy?: boolean;
  onDispatchWorkBuddy?: () => void;
  onVisualRemodelWorkBuddy?: (artifact: WorkBuddyArtifact) => void;
  onSyncWorkBuddySession?: (
    sessionId: string,
    jobId: string,
    target: WorkBuddyDispatchTarget
  ) => Promise<void>;
  onCancelWorkBuddyJob?: (jobId: string) => void;
  onOpenWorkBuddy?: () => void;
  onImportWorkBuddyArtifact?: (artifact: WorkBuddyArtifact) => void;
  onRemoveWorkBuddyArtifact?: (fileName: string) => void;
  onGenerateFullProposal: () => void;
  onUpdateAffectedSections: () => void;
  onResumeProposal?: () => void;
  onRetryProposalSection?: (sectionKey: string) => void;
  onRefineSection: (
    sectionKey: string,
    sectionTitle: string,
    currentContent: string,
    mode: "rewrite" | "expand" | "condense" | "custom",
    customInstruction?: string
  ) => Promise<void>;
  onExportProposal: (format: "docx" | "pptx" | "pdf" | "md") => void;
  onConfirmToStep5: () => void;
}

export function Step4Proposal({
  generatingKey,
  workBuddyArtifacts = [],
  workBuddyJob,
  workBuddyFocusSlide = null,
  onWorkBuddyFocusConsumed,
  workBuddyPendingTaskPath,
  workBuddyInboxDir,
  dispatchingWorkBuddy = false,
  onDispatchWorkBuddy,
  onVisualRemodelWorkBuddy,
  onSyncWorkBuddySession,
  onCancelWorkBuddyJob,
  onOpenWorkBuddy,
  onRemoveWorkBuddyArtifact,
  onResumeProposal,
  onRetryProposalSection,
  onExportProposal,
  onConfirmToStep5,
}: Step4ProposalProps) {
  const proposal = useProjectStore((s) => s.getCurrentProject().proposal);
  const exportPreferences = useProjectStore((s) => s.getCurrentProject().exportPreferences);
  const destination = useProjectStore((s) => s.getCurrentProject().form.destination);
  const courseTheme = useProjectStore((s) => effectiveTheme(s.getCurrentProject().form));
  const formDays = useProjectStore((s) => s.getCurrentProject().form.days);
  const itineraryLen = useProjectStore((s) => s.getCurrentProject().plan?.itinerary.length || 0);
  const ragBaseUrl = useProjectStore((s) => s.settings.ragBaseUrl);
  const updateExportPreferences = useProjectStore((s) => s.updateExportPreferences);

  const selectedFormats: ExportDocFormat[] = exportPreferences?.proposalFormats || ["docx", "pptx"];
  const selectedLayout: PageLayoutMode = exportPreferences?.proposalPageLayout || "landscape_16_9";
  const selectedPageCount: number = exportPreferences?.proposalPageCount || 0;
  const selectedRefIds = exportPreferences?.proposalReferenceIds;
  const structureOverride = (exportPreferences?.proposalStructureOverride || "").trim();
  const isOneDayTour = Math.max(1, formDays || itineraryLen || 1) === 1;

  const [dismissedJobId, setDismissedJobId] = useState<string | null>(null);
  const [showConfigDrawer, setShowConfigDrawer] = useState(false);

  const hasArtifacts = workBuddyArtifacts.length > 0;
  const detailStillWorking = Boolean(
    workBuddyJob?.detail &&
      /正在全页编排|正在用 .* 生成|正在拉取|正在并行|正在执行|正在编写|正在统计|已秒级启动|已拉起|原生渐变平滑/.test(
        workBuddyJob.detail
      )
  );
  const awaitingArtifactSync = Boolean(
    workBuddyJob &&
      workBuddyJob.status === "completed" &&
      !hasArtifacts &&
      (workBuddyJob.outputFileNames?.length || 0) > 0 &&
      Date.now() - new Date(workBuddyJob.completedAt || workBuddyJob.updatedAt).getTime() < 20_000
  );
  const generationInProgress = Boolean(
    dispatchingWorkBuddy ||
      (workBuddyJob && ["pending", "dispatched", "running"].includes(workBuddyJob.status)) ||
      (workBuddyJob &&
        workBuddyJob.status !== "failed" &&
        !hasArtifacts &&
        (detailStillWorking || awaitingArtifactSync))
  );
  const showJobBanner = Boolean(
    workBuddyJob &&
      dismissedJobId !== workBuddyJob.id &&
      (workBuddyJob.status !== "completed" || !hasArtifacts)
  );
  // 若 WorkBuddy 方案成品已落盘且未在重新生成，后台旧文本底稿流式补全不应阻断用户进入 Step5
  const isBusyGenerating = hasArtifacts
    ? generationInProgress
    : generationInProgress || Boolean(generatingKey);
  const layoutSummary = pageLayoutLabel(selectedLayout);
  const formatSummary = selectedFormats.map((f) => f.toUpperCase()).join(" / ");

  const failedSections = (proposal?.sections || []).filter((s) => s.status === "error");
  const doneSectionsCount = (proposal?.sections || []).filter(
    (s) => s.content.trim().length > 0 && s.status !== "error"
  ).length;
  const totalSectionsCount = proposal?.sections.length || 0;
  const proposalCheckpointBanner =
    (Boolean(generatingKey) || failedSections.length > 0) && totalSectionsCount > 0 ? (
      <div
        className={`rounded-2xl border px-4 py-3 text-xs space-y-2 ${
          failedSections.length > 0
            ? "bg-[#FEF2F2] border-[#FECACA] text-[#991B1B]"
            : "bg-[#FFF9EE] border-[#F5D7A4] text-[#92400E]"
        }`}
      >
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex items-center gap-2 font-bold">
            {generatingKey ? (
              <Loader2 className="w-4 h-4 animate-spin text-[#C97A16] shrink-0" />
            ) : (
              <AlertTriangle className="w-4 h-4 text-[#DC2626] shrink-0" />
            )}
            <span>
              {generatingKey
                ? `正在逐章撰写方案底稿（已完成 ${doneSectionsCount}/${totalSectionsCount} 章）...`
                : `方案底稿有 ${failedSections.length} 个章节生成中断（已完成 ${doneSectionsCount}/${totalSectionsCount} 章，已生成章节已保留）`}
            </span>
          </div>
          {!generatingKey && failedSections.length > 0 && onResumeProposal && (
            <button
              type="button"
              onClick={onResumeProposal}
              className="inline-flex items-center gap-1.5 px-3 py-1 rounded-full bg-[#B91C1C] text-white text-[11px] font-semibold hover:bg-[#991B1B] transition-colors"
            >
              <RotateCcw className="w-3 h-3" />
              从中断处继续生成
            </button>
          )}
        </div>
        {failedSections.length > 0 && (
          <div className="space-y-1.5 pt-1 border-t border-[#FECACA]/70">
            {failedSections.map((sec) => (
              <div
                key={sec.key}
                className="flex flex-wrap items-center justify-between gap-2 bg-white/80 rounded-xl px-3 py-1.5 text-[11px]"
              >
                <div className="min-w-0 flex-1">
                  <span className="font-bold text-[#991B1B]">{sec.title}</span>
                  {sec.errorMessage && (
                    <span className="ml-2 text-[#B91C1C]/90">{sec.errorMessage}</span>
                  )}
                </div>
                {onRetryProposalSection && (
                  <button
                    type="button"
                    disabled={Boolean(generatingKey)}
                    onClick={() => onRetryProposalSection(sec.key)}
                    className="shrink-0 inline-flex items-center gap-1 px-2.5 py-0.5 rounded-full border border-[#FCA5A5] bg-white text-[#B91C1C] font-semibold hover:bg-[#FEE2E2] disabled:opacity-50"
                  >
                    <RotateCcw className="w-3 h-3" />
                    重试本章
                  </button>
                )}
              </div>
            ))}
          </div>
        )}
      </div>
    ) : null;

  const toggleFormat = (fmt: ExportDocFormat) => {
    const exists = selectedFormats.includes(fmt);
    const next = exists
      ? selectedFormats.length > 1
        ? selectedFormats.filter((x) => x !== fmt)
        : selectedFormats
      : [...selectedFormats, fmt];
    updateExportPreferences({ proposalFormats: next });
  };

  const structureStatusLine = (
    <div
      className={`px-3 py-2 rounded-xl border text-[11px] flex flex-wrap items-center justify-between gap-2 ${
        structureOverride
          ? "bg-[#FFF9EE] border-[#F5D7A4] text-[#92400E]"
          : "bg-[#F7F7F5] border-[#E8E6E1] text-[#52524E]"
      }`}
    >
      <div className="min-w-0 flex-1">
        {structureOverride ? (
          <span className="inline-flex flex-wrap items-center gap-1">
            <Sparkles className="w-3.5 h-3.5 text-accent-foreground shrink-0" strokeWidth={1.75} aria-hidden="true" />
            <strong className="text-accent-foreground">已启用对话定制 PPT 结构：</strong>
            <span className="text-foreground">
              {structureOverride.replace(/\s+/g, " ").slice(0, 120)}
              {structureOverride.length > 120 ? "..." : ""}
            </span>
          </span>
        ) : (
          <span className="inline-flex flex-wrap items-center gap-1">
            <Lock className="w-3.5 h-3.5 text-muted-foreground shrink-0" strokeWidth={1.75} aria-hidden="true" />
            <strong className="text-foreground">标杆实拍 PPT 固定体系：</strong>
            <span>
              真实纪实实拍 + 一页多图拼贴 + 全套统一暖纸白底色（
              {isOneDayTour ? "一日按小时时段与活动站点展开" : `${formDays || 3}日按天逐天展开`}）
            </span>
            <span className="text-muted-foreground">（如需调整或修改任意单页，直接在左侧 AI 对话栏下指令即可）</span>
          </span>
        )}
      </div>
      {structureOverride && (
        <button
          type="button"
          onClick={() =>
            updateExportPreferences({
              proposalStructureOverride: "",
              proposalStructureOverrideUpdatedAt: new Date().toISOString(),
            })
          }
          className="shrink-0 px-2 py-0.5 rounded-md bg-white border border-[#F5D7A4] text-[#B45309] font-medium hover:bg-[#FEF1D6]"
        >
          恢复默认结构
        </button>
      )}
    </div>
  );

  // 顶部极简控制栏（参数与参考样板默认折叠；外层 overflow-visible 保证液态融球操作菜单自由伸展）
  const studioControlBar = (
    <div className="liquid-glass-card rounded-[22px] overflow-visible relative z-20">
      <div className="relative z-20 px-4 py-2.5 flex flex-wrap items-center justify-between gap-3">
        <div className="flex items-center gap-2.5 min-w-0">
          <div className="w-8 h-8 rounded-xl bg-[#FFF9EE] border border-[#F5D7A4] text-[#C97A16] flex items-center justify-center shrink-0">
            <Presentation className="w-4 h-4" />
          </div>
          <div className="min-w-0">
            <div className="flex flex-wrap items-center gap-2">
              <h2 className="text-sm font-extrabold text-[#151514] tracking-tight">④ 研学方案演播厅</h2>
              <span className="text-[11px] px-2.5 py-0.5 rounded-full bg-[#F7F7F5] border border-[#E8E6E1] text-[#52524E] font-semibold">
                {formatSummary} · {layoutSummary}
                {selectedPageCount > 0 ? ` · ${selectedPageCount}页` : ""}
              </span>
              {structureOverride ? (
                <Badge variant="amber">
                  <Sparkles className="w-3 h-3" strokeWidth={1.75} aria-hidden="true" />
                  自定义结构
                </Badge>
              ) : (
                <Badge variant="success" className="hidden sm:inline-flex">
                  纪实多图标准版
                </Badge>
              )}
            </div>
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-1.5">
          <button
            type="button"
            aria-expanded={showConfigDrawer}
            onClick={() => setShowConfigDrawer((v) => !v)}
            className={`inline-flex items-center gap-1.5 px-3 py-1.5 rounded-full text-xs font-semibold transition-colors ${
              showConfigDrawer ? "liquid-btn-sky" : "liquid-btn-ghost"
            }`}
          >
            <SlidersHorizontal className="w-3.5 h-3.5" />
            生成参数与参考样板
            <ChevronDown
              className={`w-3.5 h-3.5 transition-transform duration-200 ease-[cubic-bezier(0.22,1,0.36,1)] ${
                showConfigDrawer ? "rotate-180" : "rotate-0"
              }`}
            />
          </button>

          {/* 液态融球级联快捷操作菜单（SVG Metaball + 弹簧高亮条 + 二级导出子菜单） */}
          <LiquidGooMenu
            triggerLabel="快捷操作"
            submenuSide="left"
            disabled={isBusyGenerating}
            items={[
              ...(onDispatchWorkBuddy
                ? [
                    {
                      id: "dispatch",
                      label: hasArtifacts ? "重新生成方案" : "提交 WorkBuddy",
                      onClick: onDispatchWorkBuddy,
                    },
                  ]
                : []),
              {
                id: "config",
                label: showConfigDrawer ? "收起参数抽屉" : "展开参数样板",
                onClick: () => setShowConfigDrawer((v) => !v),
              },
              {
                id: "export",
                label: "导出交付",
                submenu: [
                  { id: "pptx", label: "演示稿 PPTX", badge: ".pptx", onClick: () => onExportProposal("pptx") },
                  { id: "docx", label: "方案文档 Word", badge: ".docx", onClick: () => onExportProposal("docx") },
                  { id: "pdf", label: "打印排版 PDF", badge: ".pdf", onClick: () => onExportProposal("pdf") },
                  { id: "md", label: "源码 Markdown", badge: ".md", onClick: () => onExportProposal("md") },
                ],
              },
              {
                id: "next",
                label: "进入研学手册 →",
                onClick: onConfirmToStep5,
              },
            ]}
          />

          {onDispatchWorkBuddy && (
            <button
              onClick={onDispatchWorkBuddy}
              disabled={isBusyGenerating}
              className={`inline-flex items-center gap-1.5 px-4 py-1.5 rounded-full text-xs font-semibold transition-colors ${
                isBusyGenerating
                  ? "bg-[#E5E3DD] text-[#9A9790] border border-[#D8D5CE] cursor-not-allowed"
                  : "liquid-btn-sky"
              }`}
            >
              {isBusyGenerating ? (
                <Loader2 className="w-3.5 h-3.5 animate-spin" />
              ) : (
                <Zap className="w-3.5 h-3.5" />
              )}
              {hasArtifacts ? "重新生成方案" : "提交 WorkBuddy 生成"}
            </button>
          )}
        </div>
      </div>

      <div className="overflow-hidden rounded-b-[22px]">
      <SmoothCollapse open={showConfigDrawer} durationMs={220} unmountWhenClosed>
        <div className="relative z-10 px-4 py-3.5 border-t border-[#EAE8E2] bg-[#FAF9F7] space-y-2.5">
          <FormatOptionsBar
            title="方案交付格式："
            selected={selectedFormats}
            onToggle={toggleFormat}
            pageLayout={selectedLayout}
            onChangePageLayout={(mode) => updateExportPreferences({ proposalPageLayout: mode })}
            pageCount={selectedPageCount}
            onChangePageCount={(count) => updateExportPreferences({ proposalPageCount: count })}
            compact
          />
          <RagReferencePicker
            target="proposal"
            destination={destination}
            courseTheme={courseTheme}
            days={formDays}
            formats={selectedFormats}
            ragBaseUrl={ragBaseUrl}
            selectedIds={selectedRefIds}
            onChangeSelectedIds={(ids) => updateExportPreferences({ proposalReferenceIds: ids })}
          />
          {structureStatusLine}
        </div>
      </SmoothCollapse>
      </div>
    </div>
  );

  // 已有 PPT / 方案成品：极简纯粹的演播厅 + 左侧 AI 对话协同
  if (hasArtifacts) {
    return (
      <div className="space-y-4">
        {studioControlBar}

        {proposalCheckpointBanner}

        {showJobBanner && workBuddyJob && (
          <WorkBuddyDispatchBanner
            job={workBuddyJob}
            pendingTaskFilePath={workBuddyPendingTaskPath}
            inboxDir={workBuddyInboxDir}
            onOpenConfig={() => onOpenWorkBuddy?.()}
            onSyncSession={onSyncWorkBuddySession}
            onCancelJob={(id) => onCancelWorkBuddyJob?.(id)}
            onDismiss={() => setDismissedJobId(workBuddyJob.id)}
          />
        )}

        {generationInProgress && (
          <div className="liquid-glass-card liquid-glass-sheen rounded-[26px] p-8 md:p-10 text-center">
            <WorkBuddyGenerationProgressCard job={workBuddyJob} dispatching={dispatchingWorkBuddy} />
          </div>
        )}

        <WorkBuddyArtifactViewer
          artifacts={workBuddyArtifacts}
          sectionLabel="《研学方案》"
          remodeling={dispatchingWorkBuddy}
          focusSlide={workBuddyFocusSlide}
          onFocusConsumed={onWorkBuddyFocusConsumed}
          onVisualRemodel={onVisualRemodelWorkBuddy}
          onRemoveArtifact={onRemoveWorkBuddyArtifact}
        />

        {/* 简洁底部：AI 协同提示 + 进入下一步 */}
        <div className="flex flex-wrap items-center justify-between gap-3 pt-1">
          <div className="inline-flex items-center gap-2 px-3.5 py-2 rounded-full bg-[#FFF9EE] border border-[#F5D7A4] text-[11.5px] text-[#92400E] font-medium">
            <Sparkles className="w-3.5 h-3.5 text-[#C97A16] shrink-0" />
            <span>
              需要修改任意一页？直接在左侧 AI 对话栏说「改第 X 页…」「重画第 X 张图」即可实时生成并同步到本演播厅
            </span>
          </div>

          <button
            type="button"
            onClick={onConfirmToStep5}
            disabled={isBusyGenerating}
            title={isBusyGenerating ? "正在生成《研学方案》，完成后即可进入下一步" : undefined}
            className={`inline-flex items-center gap-2 px-6 py-2.5 rounded-full text-sm font-semibold transition-colors ${
              isBusyGenerating
                ? "bg-[#E5E3DD] text-[#9A9790] border border-[#D8D5CE] shadow-none cursor-not-allowed"
                : "liquid-btn-sky"
            }`}
          >
            下一步：生成《研学手册》
            <ArrowRight className="w-4 h-4" />
          </button>
        </div>
      </div>
    );
  }

  // 尚无任何方案成品时的首次启动引导卡
  return (
    <div className="space-y-4">
      {proposalCheckpointBanner}
      {showJobBanner && workBuddyJob && (
        <WorkBuddyDispatchBanner
          job={workBuddyJob}
          pendingTaskFilePath={workBuddyPendingTaskPath}
          inboxDir={workBuddyInboxDir}
          onOpenConfig={() => onOpenWorkBuddy?.()}
          onSyncSession={onSyncWorkBuddySession}
          onCancelJob={(id) => onCancelWorkBuddyJob?.(id)}
          onDismiss={() => setDismissedJobId(workBuddyJob.id)}
        />
      )}

      <SpotlightCard
        spotlightColor="rgba(217, 154, 78, 0.14)"
        spotlightSize={380}
        className="rounded-[26px] p-8 md:p-10 text-center space-y-5"
      >
        {generationInProgress ? (
          <WorkBuddyGenerationProgressCard job={workBuddyJob} dispatching={dispatchingWorkBuddy} />
        ) : (
          <>
            <div className="relative z-10 w-12 h-12 rounded-2xl bg-accent border border-accent-border text-accent-foreground flex items-center justify-center mx-auto">
              <Presentation className="w-6 h-6" strokeWidth={1.75} aria-hidden="true" />
            </div>
            <div className="relative z-10 space-y-1.5 max-w-lg mx-auto">
              <h3 className="text-base font-extrabold text-foreground">准备生成《研学旅行实施方案》</h3>
              <p className="text-xs text-[#52524E] leading-relaxed">
                默认按「真实纪实实拍 + 一页多图拼贴 + 全套统一暖纸白底色」生成高颜值演示方案，生成后可直接在演播厅预览并通过左侧 AI 对话实时修改任意单页
              </p>
            </div>
            <div className="relative z-10 max-w-2xl mx-auto text-left space-y-2.5">
              <FormatOptionsBar
                title="选择方案交付格式："
                selected={selectedFormats}
                onToggle={toggleFormat}
                pageLayout={selectedLayout}
                onChangePageLayout={(mode) => updateExportPreferences({ proposalPageLayout: mode })}
                pageCount={selectedPageCount}
                onChangePageCount={(count) => updateExportPreferences({ proposalPageCount: count })}
              />
              <RagReferencePicker
                target="proposal"
                destination={destination}
                courseTheme={courseTheme}
                days={formDays}
                formats={selectedFormats}
                ragBaseUrl={ragBaseUrl}
                selectedIds={selectedRefIds}
                onChangeSelectedIds={(ids) => updateExportPreferences({ proposalReferenceIds: ids })}
              />
              {structureStatusLine}
            </div>
            <div className="relative z-10 flex flex-wrap items-center justify-center gap-3 pt-1">
              {onDispatchWorkBuddy && (
                <button
                  onClick={onDispatchWorkBuddy}
                  disabled={dispatchingWorkBuddy}
                  className="liquid-btn-sky inline-flex items-center gap-2 px-6 py-2.5 rounded-full text-xs font-semibold disabled:opacity-60"
                >
                  {dispatchingWorkBuddy ? (
                    <Loader2 className="w-4 h-4 animate-spin" />
                  ) : (
                    <Zap className="w-4 h-4" />
                  )}
                  提交 WorkBuddy 生成演示方案
                </button>
              )}
            </div>
          </>
        )}
      </SpotlightCard>
    </div>
  );
}

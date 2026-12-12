"use client";

import React, { useState } from "react";
import ReactMarkdown from "react-markdown";
import remarkGfm from "remark-gfm";
import {
  BookOpenCheck,
  ChevronLeft,
  ChevronRight,
  Download,
  Printer,
  Presentation,
  FileCode2,
  ArrowRight,
  Loader2,
  Pencil,
  Check,
  AlertTriangle,
  Zap,
  SlidersHorizontal,
  ChevronDown,
  Shapes,
  RotateCcw,
} from "lucide-react";
import { effectiveTheme, ExportDocFormat, PageLayoutMode } from "@/types/project";
import { pageLayoutLabel } from "@/lib/export/pageLayout";
import { WorkBuddyArtifact, WorkBuddyDispatchJob, WorkBuddyDispatchTarget, WorkBuddySlideFocusRequest } from "@/types/workbuddy";
import { useProjectStore } from "@/lib/store/projectStore";
import { FormatOptionsBar } from "./FormatOptionsBar";
import { RagReferencePicker } from "@/components/workbuddy/RagReferencePicker";
import { WorkBuddyArtifactViewer } from "@/components/workbuddy/WorkBuddyArtifactViewer";
import { WorkBuddyDispatchBanner } from "@/components/workbuddy/WorkBuddyDispatchBanner";
import { SmoothCollapse } from "@/components/ui/SmoothCollapse";
import { WorkBuddyGenerationProgressCard } from "@/components/workbuddy/WorkBuddyGenerationProgressCard";

interface Step5HandbookProps {
  loadingVersion: "student" | "teacher" | "both" | null;
  generationError?: { version: "student" | "teacher"; message: string } | null;
  exportingFormat: string | null;
  workBuddyArtifacts?: WorkBuddyArtifact[];
  workBuddyJob?: WorkBuddyDispatchJob | null;
  workBuddyFocusSlide?: WorkBuddySlideFocusRequest | null;
  onWorkBuddyFocusConsumed?: (nonce: string) => void;
  workBuddyPendingTaskPath?: string;
  workBuddyInboxDir?: string;
  dispatchingWorkBuddy?: boolean;
  onDispatchWorkBuddy?: (target: "handbook_both" | "handbook_student" | "handbook_teacher") => void;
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
  onGenerateHandbook: (mode: "student" | "teacher" | "both") => void;
  onExportHandbook: (version: "student" | "teacher", format: "docx" | "pptx" | "vector_pptx" | "pdf" | "md") => void;
  onConfirmToStep6: () => void;
}

export function Step5Handbook({
  loadingVersion,
  generationError = null,
  exportingFormat,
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
  onImportWorkBuddyArtifact,
  onRemoveWorkBuddyArtifact,
  onGenerateHandbook,
  onExportHandbook,
  onConfirmToStep6,
}: Step5HandbookProps) {
  const exportPreferences = useProjectStore((s) => s.getCurrentProject().exportPreferences);
  const destination = useProjectStore((s) => s.getCurrentProject().form.destination);
  const courseTheme = useProjectStore((s) => effectiveTheme(s.getCurrentProject().form));
  const formDays = useProjectStore((s) => s.getCurrentProject().form.days);
  const currentDoc = useProjectStore((s) => s.getCurrentProject().handbooks.student);
  const ragBaseUrl = useProjectStore((s) => s.settings.ragBaseUrl);
  const setHandbook = useProjectStore((s) => s.setHandbook);
  const updateExportPreferences = useProjectStore((s) => s.updateExportPreferences);

  const selectedFormats: ExportDocFormat[] = exportPreferences?.handbookFormats || ["docx", "pptx"];
  const selectedLayout: PageLayoutMode = exportPreferences?.handbookPageLayout || "portrait_a4";
  const selectedPageCount: number = exportPreferences?.handbookPageCount || 0;
  const selectedRefIds = exportPreferences?.handbookReferenceIds;

  const toggleFormat = (fmt: ExportDocFormat) => {
    const exists = selectedFormats.includes(fmt);
    const next = exists
      ? selectedFormats.length > 1
        ? selectedFormats.filter((x) => x !== fmt)
        : selectedFormats
      : [...selectedFormats, fmt];
    updateExportPreferences({ handbookFormats: next });
  };

  const [pageIdx, setPageIdx] = useState(0);
  const [editingPage, setEditingPage] = useState(false);
  const [draftContent, setDraftContent] = useState("");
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
  const isBusyGenerating = generationInProgress || Boolean(loadingVersion);
  const layoutSummary = pageLayoutLabel(selectedLayout);
  const formatSummary = selectedFormats.map((f) => f.toUpperCase()).join(" / ");

  const pages = currentDoc?.sections || [];
  const safeIdx = Math.min(pageIdx, Math.max(0, pages.length - 1));
  const currentPage = pages[safeIdx];

  const savePageEdit = () => {
    if (!currentDoc || !currentPage) return;
    const nextSections = currentDoc.sections.map((s, idx) =>
      idx === safeIdx ? { ...s, content: draftContent } : s
    );
    setHandbook("student", {
      ...currentDoc,
      sections: nextSections,
      fullMarkdown: `# ${currentDoc.title}\n\n` + nextSections.map((s) => s.content).join("\n\n---\n\n"),
      isStale: false,
      updatedAt: new Date().toISOString(),
    });
    setEditingPage(false);
  };

  return (
    <div className="space-y-4">
      {/* 顶部 Studio 控制栏（纯白青韵液态玻璃浮条） */}
      <div className="liquid-glass-card liquid-glass-sheen rounded-[22px] overflow-hidden">
        <div className="relative z-10 px-4 py-2.5 flex flex-wrap items-center justify-between gap-3">
          <div className="flex items-center gap-2.5 min-w-0">
            <div className="w-8 h-8 rounded-xl bg-[#FFF9EE] border border-[#F5D7A4] text-[#C97A16] flex items-center justify-center shrink-0">
              <BookOpenCheck className="w-4 h-4" />
            </div>
            <div className="min-w-0">
              <div className="flex flex-wrap items-center gap-2">
                <h2 className="text-sm font-extrabold text-[#151514] tracking-tight">⑤ 研学手册（学生用书）</h2>
                <span className="text-[11px] px-2.5 py-0.5 rounded-full bg-[#F7F7F5] border border-[#E8E6E1] text-[#52524E] font-semibold">
                  {formatSummary} · {layoutSummary}
                  {selectedPageCount > 0 ? ` · ${selectedPageCount}页` : ""}
                </span>
              </div>
              {!hasArtifacts && (
                <p className="text-[11px] text-slate-500 mt-0.5">
                  面向学生的适龄探究手册；默认采用「高清目的地场景图 + 可编辑矢量文字/表格」印刷混合排版，兼顾视觉美感与印前清晰度
                </p>
              )}
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-1.5">
            {hasArtifacts && (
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
            )}

            {onDispatchWorkBuddy && (
              <button
                disabled={isBusyGenerating}
                onClick={() => onDispatchWorkBuddy("handbook_student")}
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
                {hasArtifacts ? "重新生成手册" : "提交 WorkBuddy 生成"}
              </button>
            )}
          </div>
        </div>

        {/* 未生成时直接展开配置；已有产物时平滑折叠/展开（移除昂贵的 backdrop-blur-md 避免滚动掉帧） */}
        <SmoothCollapse open={!hasArtifacts || showConfigDrawer} durationMs={220} unmountWhenClosed>
          <div className="relative z-10 px-4 py-3.5 border-t border-[#EAE8E2] bg-[#FAF9F7] space-y-2.5">
            <FormatOptionsBar
              title="手册交付格式："
              selected={selectedFormats}
              onToggle={toggleFormat}
              pageLayout={selectedLayout}
              onChangePageLayout={(mode) => updateExportPreferences({ handbookPageLayout: mode })}
              pageCount={selectedPageCount}
              onChangePageCount={(count) => updateExportPreferences({ handbookPageCount: count })}
              compact
              includeA5
            />

            <RagReferencePicker
              target="handbook"
              destination={destination}
              courseTheme={courseTheme}
              days={formDays}
              formats={selectedFormats}
              ragBaseUrl={ragBaseUrl}
              selectedIds={selectedRefIds}
              onChangeSelectedIds={(ids) => updateExportPreferences({ handbookReferenceIds: ids })}
            />
          </div>
        </SmoothCollapse>
      </div>

      {generationError && (
        <div className="rounded-2xl border border-[#FECACA] bg-[#FEF2F2] px-4 py-3 text-xs text-[#991B1B] flex flex-wrap items-center justify-between gap-2">
          <div className="flex items-start gap-2 min-w-0 flex-1">
            <AlertTriangle className="w-4 h-4 text-[#DC2626] shrink-0 mt-0.5" />
            <div>
              <div className="font-bold">
                《研学手册（{generationError.version === "student" ? "学生版" : "教师带队版"}）》生成失败
              </div>
              <div className="text-[11px] text-[#B91C1C] mt-0.5">{generationError.message}</div>
            </div>
          </div>
          <button
            type="button"
            disabled={Boolean(loadingVersion)}
            onClick={() => onGenerateHandbook(generationError.version)}
            className="shrink-0 inline-flex items-center gap-1.5 px-3 py-1.5 rounded-full bg-[#B91C1C] text-white text-[11px] font-semibold hover:bg-[#991B1B] disabled:opacity-50"
          >
            {loadingVersion ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <RotateCcw className="w-3.5 h-3.5" />}
            重试生成该版本
          </button>
        </div>
      )}

      {/* WorkBuddy 主动派发实时状态条 */}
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
          <WorkBuddyGenerationProgressCard
            job={workBuddyJob}
            dispatching={dispatchingWorkBuddy}
            documentTitle="《研学手册》"
            description="CodeBuddy / WorkBuddy 正在逐页生成高清场景配图，并同步编排学生研学手册"
          />
        </div>
      )}

      {/* WorkBuddy 实时推送的手册产物（Word / PPT / PDF / MD） */}
      {workBuddyArtifacts.length > 0 && (
        <>
          <WorkBuddyArtifactViewer
            artifacts={workBuddyArtifacts}
            sectionLabel="《研学手册》"
            remodeling={dispatchingWorkBuddy}
            focusSlide={workBuddyFocusSlide}
            onFocusConsumed={onWorkBuddyFocusConsumed}
            onVisualRemodel={onVisualRemodelWorkBuddy}
            onImportToEditor={onImportWorkBuddyArtifact}
            onRemoveArtifact={onRemoveWorkBuddyArtifact}
          />
          <div className="px-4 py-2.5 rounded-2xl bg-[#FFF9EE] border border-[#F5D7A4] text-xs text-[#92400E] flex items-center gap-2">
            <Zap className="w-3.5 h-3.5 text-[#C97A16] shrink-0" />
            <span>
              需要修改研学手册任意一页？直接在左侧 AI 对话栏说「全部改成绿色主题」「封面换一张场景图」「第 3 页改一下」即可实时改写并同步到本演播舞台。
            </span>
          </div>
        </>
      )}

      {/* 已载入到编辑器的仿真小册子翻页预览 */}
      {currentDoc ? (
        <div className="bg-white rounded-card border border-slate-200 shadow-card overflow-hidden">
          <div className="px-5 py-3.5 border-b border-slate-200 bg-slate-50/70 flex flex-wrap items-center justify-between gap-3">
            <div className="flex items-center gap-2">
              <span className="text-xs font-bold text-slate-900">{currentDoc.title}</span>
              <span className="text-[11px] px-2 py-0.5 rounded-full bg-accent text-accent-foreground border border-accent-border font-semibold">
                共 {pages.length} 页
              </span>
              {currentDoc.isStale && (
                <span className="inline-flex items-center gap-1 text-[11px] px-2.5 py-0.5 rounded-full bg-amber-100 text-amber-800 font-medium">
                  <AlertTriangle className="w-3 h-3" />
                  上游已更新，建议重新生成同步
                </span>
              )}
            </div>

            <div className="flex flex-wrap items-center gap-1.5">
              {selectedFormats.includes("docx") && (
                <button
                  disabled={Boolean(exportingFormat)}
                  onClick={() => onExportHandbook("student", "docx")}
                  className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg text-xs font-medium border border-accent-border bg-accent text-accent-foreground hover:bg-[#FEF1D6] disabled:opacity-40 transition-colors"
                >
                  {exportingFormat === "handbook_student_docx" ? (
                    <Loader2 className="w-3.5 h-3.5 animate-spin" />
                  ) : (
                    <Download className="w-3.5 h-3.5" />
                  )}
                  Word
                </button>
              )}
              {selectedFormats.includes("pptx") && (
                <button
                  disabled={Boolean(exportingFormat)}
                  onClick={() => onExportHandbook("student", "pptx")}
                  className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg text-xs font-medium border border-orange-200 bg-orange-50/80 text-orange-700 hover:bg-orange-100/80 disabled:opacity-40"
                >
                  {exportingFormat === "handbook_student_pptx" ? (
                    <Loader2 className="w-3.5 h-3.5 animate-spin" />
                  ) : (
                    <Presentation className="w-3.5 h-3.5" />
                  )}
                  PPT
                </button>
              )}
              {selectedFormats.includes("pptx") && (
                <button
                  disabled={Boolean(exportingFormat)}
                  title="原生形状与可编辑文字绘制，无整页位图背景，适合交广告公司印前制作"
                  onClick={() => onExportHandbook("student", "vector_pptx")}
                  className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg text-xs font-medium border border-amber-200 bg-amber-50/80 text-amber-800 hover:bg-amber-100/80 disabled:opacity-40 transition-colors"
                >
                  {exportingFormat === "handbook_student_vector_pptx" ? (
                    <Loader2 className="w-3.5 h-3.5 animate-spin" />
                  ) : (
                    <Shapes className="w-3.5 h-3.5" />
                  )}
                  印刷矢量
                </button>
              )}
              {selectedFormats.includes("pdf") && (
                <button
                  onClick={() => onExportHandbook("student", "pdf")}
                  className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg text-xs font-medium border border-slate-200 bg-white text-slate-700 hover:bg-slate-50"
                >
                  <Printer className="w-3.5 h-3.5" />
                  PDF
                </button>
              )}
              {selectedFormats.includes("md") && (
                <button
                  disabled={Boolean(exportingFormat)}
                  onClick={() => onExportHandbook("student", "md")}
                  className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg text-xs font-medium border border-slate-200 bg-white text-slate-700 hover:bg-slate-50 disabled:opacity-40"
                >
                  <FileCode2 className="w-3.5 h-3.5" />
                  MD
                </button>
              )}
            </div>
          </div>

          {/* 页码导航胶囊条 */}
          <div className="px-5 py-2.5 border-b border-slate-100 flex items-center gap-1.5 overflow-x-auto bg-white">
            {pages.map((p, i) => (
              <button
                key={p.id}
                onClick={() => {
                  setPageIdx(i);
                  setEditingPage(false);
                }}
                className={`shrink-0 px-2.5 py-1 rounded-lg text-[11px] font-medium transition-colors ${
                  i === safeIdx
                    ? "bg-primary text-primary-foreground"
                    : "bg-secondary text-[#52524E] hover:bg-[#EFECE6]"
                }`}
              >
                P{i + 1} · {p.title.slice(0, 10)}
              </button>
            ))}
          </div>

          {/* 仿真小册子纸张展示区 */}
          <div className="p-6 bg-slate-100/70 flex justify-center">
            <div className="w-full max-w-2xl bg-white rounded-2xl border border-slate-200/90 shadow-md p-6 md:p-8 min-h-[420px] flex flex-col justify-between relative">
              <div className="flex items-center justify-between text-[11px] text-slate-400 border-b border-dashed border-slate-200 pb-2.5 mb-4">
                <span>{currentDoc.title}</span>
                <div className="flex items-center gap-2">
                  <span>
                    第 {safeIdx + 1} 页 / 共 {pages.length} 页
                  </span>
                  {editingPage ? (
                    <button
                      onClick={savePageEdit}
                      className="inline-flex items-center gap-1 px-2 py-0.5 rounded bg-primary text-primary-foreground text-[10px]"
                    >
                      <Check className="w-3 h-3" /> 保存本页
                    </button>
                  ) : (
                    <button
                      onClick={() => {
                        setDraftContent(currentPage?.content || "");
                        setEditingPage(true);
                      }}
                      className="inline-flex items-center gap-1 px-2 py-0.5 rounded bg-secondary text-[#52524E] hover:text-accent-foreground text-[10px] transition-colors"
                    >
                      <Pencil className="w-3 h-3" /> 编辑本页
                    </button>
                  )}
                </div>
              </div>

              <div className="flex-1">
                {editingPage ? (
                  <textarea
                    rows={14}
                    value={draftContent}
                    onChange={(e) => setDraftContent(e.target.value)}
                    className="w-full p-3 rounded-xl border border-ring font-mono text-xs text-foreground focus:outline-none"
                  />
                ) : (
                  <div className="prose-study">
                    <ReactMarkdown remarkPlugins={[remarkGfm]}>{currentPage?.content || ""}</ReactMarkdown>
                  </div>
                )}
              </div>

              <div className="pt-5 mt-6 border-t border-slate-100 flex items-center justify-between">
                <button
                  disabled={safeIdx === 0}
                  onClick={() => {
                    setPageIdx((i) => Math.max(0, i - 1));
                    setEditingPage(false);
                  }}
                  className="inline-flex items-center gap-1 px-3 py-1.5 rounded-lg text-xs font-medium border border-slate-200 text-slate-700 hover:bg-slate-50 disabled:opacity-40"
                >
                  <ChevronLeft className="w-4 h-4" />
                  上一页
                </button>
                <span className="text-xs font-semibold text-slate-500">
                  — {safeIdx + 1} / {pages.length} —
                </span>
                <button
                  disabled={safeIdx >= pages.length - 1}
                  onClick={() => {
                    setPageIdx((i) => Math.min(pages.length - 1, i + 1));
                    setEditingPage(false);
                  }}
                  className="inline-flex items-center gap-1 px-3 py-1.5 rounded-lg text-xs font-medium border border-slate-200 text-slate-700 hover:bg-slate-50 disabled:opacity-40"
                >
                  下一页
                  <ChevronRight className="w-4 h-4" />
                </button>
              </div>
            </div>
          </div>
        </div>
      ) : workBuddyArtifacts.length === 0 && !generationInProgress ? (
        <div className="bg-white rounded-card border border-slate-200 shadow-card p-10 text-center space-y-4">
          <p className="text-sm font-semibold text-slate-700">
            点击下方按钮提交给 WorkBuddy 生成学生《研学手册》，完成后将自动在本页展示
          </p>
          <div className="flex flex-wrap items-center justify-center gap-3">
            {onDispatchWorkBuddy && (
              <button
                onClick={() => onDispatchWorkBuddy("handbook_student")}
                disabled={dispatchingWorkBuddy}
                className="liquid-btn-sky inline-flex items-center gap-2 px-5 py-2.5 rounded-full text-xs font-semibold disabled:opacity-50"
              >
                {dispatchingWorkBuddy ? (
                  <Loader2 className="w-4 h-4 animate-spin" />
                ) : (
                  <Zap className="w-4 h-4" />
                )}
                提交给 WorkBuddy 生成《研学手册》
              </button>
            )}
            <button
              onClick={onConfirmToStep6}
              className="px-4 py-2.5 rounded-xl text-xs font-medium border border-slate-200 text-slate-600 hover:bg-slate-50"
            >
              跳过，进入 Step6 质检交付 →
            </button>
          </div>
        </div>
      ) : null}

      {/* 底部进入 Step6（生成进行中时灰显禁用，防止半成品误跳转） */}
      <div className="flex justify-end pt-1">
        <button
          type="button"
          onClick={onConfirmToStep6}
          disabled={isBusyGenerating}
          title={isBusyGenerating ? "正在生成《研学手册》，完成后即可进入质检交付" : undefined}
          className={`inline-flex items-center gap-2 px-6 py-2.5 rounded-full text-sm font-semibold transition-colors ${
            isBusyGenerating
              ? "bg-[#E5E3DD] text-[#9A9790] border border-[#D8D5CE] shadow-none cursor-not-allowed"
              : "liquid-btn-sky"
          }`}
        >
          进入 ⑥ Reflection 质检审核与交付导出
          <ArrowRight className="w-4 h-4" />
        </button>
      </div>
    </div>
  );
}

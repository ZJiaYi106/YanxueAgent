"use client";

import React from "react";
import {
  ShieldCheck,
  AlertTriangle,
  XCircle,
  CheckCircle2,
  Wrench,
  RefreshCw,
  FileText,
  FileSpreadsheet,
  FolderArchive,
  Printer,
  Presentation,
  FileCode2,
  Archive,
  Loader2,
  Shapes,
  Lightbulb,
  Check,
} from "lucide-react";
import { ExportDocFormat } from "@/types/project";
import { WorkBuddyArtifact } from "@/types/workbuddy";
import { ExportApiFormat } from "@/app/api/export/route";
import { useProjectStore } from "@/lib/store/projectStore";
import { FormatOptionsBar } from "./FormatOptionsBar";
import { SlidingNumber } from "@/components/ui/sliding-number";
import { SpotlightCard } from "@/components/ui/spotlight-card";
import { Badge } from "@/components/ui/badge";

interface Step6ReviewProps {
  loadingReview: boolean;
  fixingIssueId: string | null;
  exportingFormat: string | null;
  workBuddyArtifacts?: WorkBuddyArtifact[];
  onRunReview: () => void;
  onAutoFixIssue: (issueId: string) => void;
  onExportFile: (format: ExportApiFormat) => void;
  onPrintPdf: (target: "proposal" | "student" | "teacher") => void;
  onArchiveProject: () => void;
}

const DIM_LABELS: Array<{
  key: "budget" | "time" | "safety" | "education" | "completeness";
  name: string;
  desc: string;
}> = [
  { key: "budget", name: "预算校验", desc: "超支红线与分项合计一致性" },
  { key: "time", name: "时间校验", desc: "车程合理性与适龄时长" },
  { key: "safety", name: "安全校验", desc: "师生比、双保险与医疗通道" },
  { key: "education", name: "教育校验", desc: "新课标对应与目标评价闭环" },
  { key: "completeness", name: "完整性校验", desc: "方案11章与必备要件齐全度" },
];

export function Step6Review({
  loadingReview,
  fixingIssueId,
  exportingFormat,
  workBuddyArtifacts = [],
  onRunReview,
  onAutoFixIssue,
  onExportFile,
  onPrintPdf,
  onArchiveProject,
}: Step6ReviewProps) {
  const project = useProjectStore((s) => s.getCurrentProject());
  const updateExportPreferences = useProjectStore((s) => s.updateExportPreferences);
  const review = project.review;

  // 允许用户自由取消任意一组中的全部格式（[] 代表本次 ZIP 不打包该类文档，绝不强制至少选一个！）
  const proposalFormats: ExportDocFormat[] =
    project.exportPreferences?.proposalFormats !== undefined
      ? project.exportPreferences.proposalFormats
      : ["docx", "pptx"];
  const handbookFormats: ExportDocFormat[] =
    project.exportPreferences?.handbookFormats !== undefined
      ? project.exportPreferences.handbookFormats
      : ["docx", "pptx"];

  const togglePref = (target: "proposalFormats" | "handbookFormats", fmt: ExportDocFormat) => {
    const cur = target === "proposalFormats" ? proposalFormats : handbookFormats;
    const exists = cur.includes(fmt);
    const next = exists ? cur.filter((x) => x !== fmt) : [...cur, fmt];
    updateExportPreferences({ [target]: next });
  };

  // 同步识别收件箱中已通过 WorkBuddy 真实生成的成品文件（彻底消除“明明生成了却显示未生成”的割裂！）
  const matchesCurrentProject = (art: WorkBuddyArtifact) => {
    const fn = art.fileName.toLowerCase();
    const pName = (project.name || "").trim().toLowerCase();
    const school = (project.form.schoolName || "").trim().toLowerCase();
    const dest = (project.form.destination || "").trim().toLowerCase();
    return Boolean((pName && fn.includes(pName)) || (school && fn.includes(school)) || (dest && fn.includes(dest)));
  };

  const pickArtifactsForTarget = (target: "proposal" | "handbook_student" | "handbook_teacher") => {
    const byTarget = workBuddyArtifacts.filter((a) => a.target === target);
    const matched = byTarget.filter(matchesCurrentProject);
    return matched.length > 0 ? matched : byTarget;
  };

  const proposalWbArtifacts = pickArtifactsForTarget("proposal");
  const studentWbArtifacts = pickArtifactsForTarget("handbook_student");
  const teacherWbArtifacts = pickArtifactsForTarget("handbook_teacher");

  const hasProposal = Boolean(project.proposal || proposalWbArtifacts.length > 0);
  const hasStudentHandbook = Boolean(project.handbooks.student || studentWbArtifacts.length > 0);
  const hasTeacherHandbook = Boolean(project.handbooks.teacher || teacherWbArtifacts.length > 0);

  const summarizeWbFormats = (list: WorkBuddyArtifact[]) => {
    const exts = Array.from(new Set(list.map((a) => a.format.toUpperCase())));
    const bestSlides = list.find((a) => a.slides && a.slides.length > 0)?.slides?.length;
    return `${exts.join(" / ")}${bestSlides ? ` · ${bestSlides} 页` : ""}`;
  };

  const renderDimStatus = (st: "pass" | "warning" | "error") => {
    if (st === "pass") {
      return (
        <span className="inline-flex items-center gap-1 text-xs font-bold text-[#10B981]">
          <CheckCircle2 className="w-4 h-4" /> 通过
        </span>
      );
    }
    if (st === "warning") {
      return (
        <span className="inline-flex items-center gap-1 text-xs font-bold text-[#F59E0B]">
          <AlertTriangle className="w-4 h-4" /> 建议优化
        </span>
      );
    }
    return (
      <span className="inline-flex items-center gap-1 text-xs font-bold text-[#EF4444]">
        <XCircle className="w-4 h-4" /> 需修复
      </span>
    );
  };

  return (
    <div className="space-y-5">
      {/* 1. Reflection 综合质检报告卡 */}
      <div className="bg-white rounded-card border border-slate-200 shadow-card p-5 space-y-5">
        <div className="flex flex-wrap items-center justify-between gap-3 border-b border-slate-100 pb-4">
          <div className="flex items-center gap-3">
            <div
              className={`w-12 h-12 rounded-2xl flex flex-col items-center justify-center font-bold text-white shrink-0 shadow-xs ${
                !review
                  ? "bg-primary"
                  : review.passed
                  ? "bg-[#10B981]"
                  : "bg-[#D97706]"
              }`}
            >
              <span className="text-base leading-none tabular-nums">
                {review ? <SlidingNumber value={review.score} /> : "--"}
              </span>
              <span className="text-[9px] opacity-90 mt-0.5">质检分</span>
            </div>
            <div>
              <div className="flex items-center gap-2 flex-wrap">
                <h2 className="text-base font-bold text-foreground">⑥ Reflection 多维反思质检报告</h2>
                {review && (
                  <Badge variant={review.passed ? "success" : "warning"}>
                    {review.passed ? (
                      <>
                        <CheckCircle2 className="w-3 h-3" strokeWidth={2} aria-hidden="true" />
                        审核通过可交付
                      </>
                    ) : (
                      <>
                        <AlertTriangle className="w-3 h-3" strokeWidth={2} aria-hidden="true" />
                        建议修复后再交付
                      </>
                    )}
                  </Badge>
                )}
              </div>
              <p className="text-xs text-muted-foreground mt-0.5">
                {review
                  ? review.summary
                  : "结合硬性规则引擎（师生比、预算、时间）与大模型专家软审查生成的交付前质检单"}
              </p>
            </div>
          </div>

          <button
            onClick={onRunReview}
            disabled={loadingReview}
            className="liquid-btn-pink-accent inline-flex items-center gap-1.5 px-3.5 py-2 rounded-full text-xs font-semibold disabled:opacity-50"
          >
            <RefreshCw className={`w-3.5 h-3.5 ${loadingReview ? "animate-spin" : ""}`} />
            {loadingReview ? "正在全面反思审查..." : "重新执行质检"}
          </button>
        </div>

        {loadingReview && !review ? (
          <div className="grid grid-cols-2 md:grid-cols-5 gap-3 animate-pulse">
            {[1, 2, 3, 4, 5].map((i) => (
              <div key={i} className="h-20 rounded-xl bg-slate-100" />
            ))}
          </div>
        ) : review ? (
          <>
            {/* 五维体检矩阵 */}
            <div className="grid grid-cols-2 md:grid-cols-5 gap-2.5">
              {DIM_LABELS.map((dim) => {
                const st = review.dimensions[dim.key];
                return (
                  <div
                    key={dim.key}
                    className={`p-3 rounded-xl border space-y-1 ${
                      st === "pass"
                        ? "bg-emerald-50/40 border-emerald-200"
                        : st === "warning"
                        ? "bg-amber-50/50 border-amber-200"
                        : "bg-red-50/50 border-red-200"
                    }`}
                  >
                    <div className="flex items-center justify-between">
                      <span className="text-xs font-bold text-slate-800">{dim.name}</span>
                      {renderDimStatus(st)}
                    </div>
                    <p className="text-[10px] text-slate-500">{dim.desc}</p>
                  </div>
                );
              })}
            </div>

            {/* 问题与建议列表（支持一键定向修复，最多2轮） */}
            <div className="space-y-2.5">
              <div className="flex items-center justify-between">
                <span className="text-xs font-bold text-slate-800">
                  审查明细项（共 {review.issues.length} 条 · 已自动修复轮次 {review.retryCount}/2）
                </span>
              </div>

              {review.issues.length === 0 ? (
                <div className="p-4 rounded-xl bg-emerald-50/70 border border-emerald-200 text-xs text-emerald-800 flex items-center gap-2">
                  <ShieldCheck className="w-4 h-4 text-[#10B981]" />
                  所有硬性安全红线、预算控制与课程规范均100%达标！
                </div>
              ) : (
                review.issues.map((iss) => (
                  <div
                    key={iss.id}
                    className={`p-3.5 rounded-xl border flex flex-wrap items-start justify-between gap-3 ${
                      iss.level === "error"
                        ? "bg-red-50/50 border-red-200"
                        : iss.level === "warning"
                        ? "bg-amber-50/40 border-amber-200"
                        : "bg-accent border-accent-border"
                    }`}
                  >
                    <div className="space-y-1 flex-1 min-w-[240px] text-xs">
                      <div className="flex items-center gap-2 flex-wrap">
                        <span
                          className={`inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-[10px] font-bold ${
                            iss.level === "error"
                              ? "bg-[#EF4444] text-white"
                              : iss.level === "warning"
                              ? "bg-[#D97706] text-white"
                              : "bg-primary text-primary-foreground"
                          }`}
                        >
                          {iss.level === "error" ? (
                            <>
                              <XCircle className="w-3 h-3" strokeWidth={2} aria-hidden="true" />
                              问题阻断
                            </>
                          ) : iss.level === "warning" ? (
                            <>
                              <AlertTriangle className="w-3 h-3" strokeWidth={2} aria-hidden="true" />
                              风险提示
                            </>
                          ) : (
                            <>
                              <Lightbulb className="w-3 h-3" strokeWidth={2} aria-hidden="true" />
                              优化建议
                            </>
                          )}
                        </span>
                        <span className="font-bold text-foreground">[{iss.dimension}]</span>
                        <span className="text-[11px] text-muted-foreground">定位：{iss.location}</span>
                      </div>
                      <p className="text-foreground font-medium">{iss.problem}</p>
                      <p className="text-[#52524E] text-[11px]">
                        <strong>修复方案：</strong>
                        {iss.fix}
                      </p>
                    </div>

                    {iss.autoFixable && review.retryCount < 2 && (
                      <button
                        disabled={Boolean(fixingIssueId)}
                        onClick={() => onAutoFixIssue(iss.id)}
                        className="liquid-btn-sky inline-flex items-center gap-1.5 px-3 py-1.5 rounded-full text-xs font-semibold disabled:opacity-50 shrink-0"
                      >
                        {fixingIssueId === iss.id ? (
                          <>
                            <Loader2 className="w-3.5 h-3.5 animate-spin" />
                            正在定向修复...
                          </>
                        ) : (
                          <>
                            <Wrench className="w-3.5 h-3.5" />
                            一键修复
                          </>
                        )}
                      </button>
                    )}
                  </div>
                ))
              )}
            </div>
          </>
        ) : null}
      </div>

      {/* 2. 多格式交付导出中心 */}
      <div className="bg-white rounded-card border border-slate-200 shadow-card p-5 space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-3 border-b border-slate-100 pb-3">
          <div>
            <h3 className="text-sm font-bold text-slate-900">正式成果文档导出与打包交付</h3>
            <p className="text-xs text-slate-500 mt-0.5">
              支持 Word、PPT、PDF、Markdown 与 Excel 多格式交付；手册默认采用高清场景图与矢量文字混合印刷路线，另提供无位图背景的「印刷矢量版」PPT 作为备用印前母版
            </p>
          </div>

          <button
            onClick={() => onExportFile("all_zip")}
            disabled={Boolean(exportingFormat)}
            className="liquid-btn-sky inline-flex items-center gap-2 px-4 py-2 rounded-full text-xs font-bold disabled:opacity-50"
          >
            {exportingFormat === "all_zip" ? (
              <Loader2 className="w-4 h-4 animate-spin" />
            ) : (
              <FolderArchive className="w-4 h-4" />
            )}
            按所选格式一键打包 (.zip)
          </button>
        </div>

        {/* ZIP 打包格式偏好配置（两组均可全不选，按需自由组合） */}
        <div className="grid grid-cols-1 lg:grid-cols-2 gap-2.5">
          <FormatOptionsBar
            title="研学方案打包格式："
            selected={proposalFormats}
            onToggle={(fmt) => togglePref("proposalFormats", fmt)}
            compact
            allowEmpty
          />
          <FormatOptionsBar
            title="研学手册打包格式："
            selected={handbookFormats}
            onToggle={(fmt) => togglePref("handbookFormats", fmt)}
            compact
            allowEmpty
          />
        </div>

        <div className="grid grid-cols-1 gap-2.5">
          {/* 研学方案导出 */}
          <SpotlightCard
            spotlightColor="rgba(217, 154, 78, 0.11)"
            spotlightSize={260}
            className="rounded-xl border-border bg-secondary/45 p-3.5"
          >
            <div className="flex flex-wrap items-center justify-between gap-3">
              <div className="flex items-center gap-3 min-w-0">
                <div className="w-9 h-9 rounded-lg bg-accent border border-accent-border text-accent-foreground flex items-center justify-center shrink-0">
                  <FileText className="w-5 h-5" strokeWidth={1.75} />
                </div>
                <div className="min-w-0">
                  <div className="flex items-center gap-2">
                    <span className="text-xs font-bold text-foreground truncate">《研学旅行实施方案》</span>
                    {proposalWbArtifacts.length > 0 && (
                      <Badge variant="success" className="px-1.5 py-0 text-[10px]">
                        已同步定稿
                      </Badge>
                    )}
                  </div>
                  <div className="text-[11px] text-muted-foreground">
                    {proposalWbArtifacts.length > 0
                      ? `已生成 · 含 WorkBuddy 视觉定稿（${summarizeWbFormats(proposalWbArtifacts)}），优先直接导出原文件`
                      : project.proposal
                      ? "已定稿 · 含11章完整正文（支持 Word / 汇报PPT / PDF / MD）"
                      : "尚未生成（可在Step4生成）"}
                  </div>
                </div>
              </div>
              <div className="flex flex-wrap items-center gap-1.5 shrink-0">
                <button
                  disabled={!hasProposal || Boolean(exportingFormat)}
                  onClick={() => onExportFile("proposal_docx")}
                  className="px-2.5 py-1.5 rounded-lg text-xs font-medium bg-background border border-accent-border text-accent-foreground hover:bg-accent disabled:opacity-40 transition-colors"
                >
                  {exportingFormat === "proposal_docx" ? "导出中..." : "Word"}
                </button>
                <button
                  disabled={!hasProposal || Boolean(exportingFormat)}
                  onClick={() => onExportFile("proposal_pptx")}
                  className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg text-xs font-medium bg-orange-50/80 border border-orange-200 text-orange-700 hover:bg-orange-100/80 disabled:opacity-40 transition-colors"
                >
                  <Presentation className="w-3 h-3" />
                  {exportingFormat === "proposal_pptx" ? "导出中..." : "PPT"}
                </button>
                <button
                  disabled={!hasProposal}
                  onClick={() => onPrintPdf("proposal")}
                  className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg text-xs font-medium bg-background border border-border text-[#3F3F3C] hover:border-ring hover:text-accent-foreground disabled:opacity-40 transition-colors"
                >
                  <Printer className="w-3 h-3" /> PDF
                </button>
                <button
                  disabled={!hasProposal || Boolean(exportingFormat)}
                  onClick={() => onExportFile("proposal_md")}
                  className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg text-xs font-medium bg-background border border-border text-muted-foreground hover:border-ring hover:text-foreground disabled:opacity-40 transition-colors"
                >
                  <FileCode2 className="w-3 h-3" /> MD
                </button>
              </div>
            </div>
          </SpotlightCard>

          {/* 预算表 Excel */}
          <SpotlightCard
            spotlightColor="rgba(16, 185, 129, 0.1)"
            spotlightSize={260}
            className="rounded-xl border-border bg-secondary/45 p-3.5"
          >
            <div className="flex flex-wrap items-center justify-between gap-3">
              <div className="flex items-center gap-3 min-w-0">
                <div className="w-9 h-9 rounded-lg bg-emerald-50 border border-emerald-200 text-emerald-700 flex items-center justify-center shrink-0">
                  <FileSpreadsheet className="w-5 h-5" strokeWidth={1.75} />
                </div>
                <div className="min-w-0">
                  <div className="text-xs font-bold text-foreground truncate">《项目经费预算测算表》</div>
                  <div className="text-[11px] text-muted-foreground">
                    {project.budget ? `合计 ¥${project.budget.total.toLocaleString("zh-CN")} · 含优化建议表` : "待生成预算"}
                  </div>
                </div>
              </div>
              <button
                disabled={!project.budget || Boolean(exportingFormat)}
                onClick={() => onExportFile("budget_xlsx")}
                className="px-3 py-1.5 rounded-lg text-xs font-medium bg-background border border-border text-[#3F3F3C] hover:border-emerald-500 hover:text-emerald-700 disabled:opacity-40 shrink-0 transition-colors"
              >
                导出 Excel (.xlsx)
              </button>
            </div>
          </SpotlightCard>

          {/* 学生手册 */}
          <SpotlightCard
            spotlightColor="rgba(217, 154, 78, 0.11)"
            spotlightSize={260}
            className="rounded-xl border-border bg-secondary/45 p-3.5"
          >
            <div className="flex flex-wrap items-center justify-between gap-3">
              <div className="flex items-center gap-3 min-w-0">
                <div className="w-9 h-9 rounded-lg bg-primary/10 border border-primary/20 text-primary flex items-center justify-center shrink-0">
                  <FileText className="w-5 h-5" strokeWidth={1.75} />
                </div>
                <div className="min-w-0">
                  <div className="flex items-center gap-2">
                    <span className="text-xs font-bold text-foreground truncate">《研学手册·学生版》</span>
                    {studentWbArtifacts.length > 0 && (
                      <Badge variant="success" className="px-1.5 py-0 text-[10px]">
                        已同步定稿
                      </Badge>
                    )}
                  </div>
                  <div className="text-[11px] text-muted-foreground">
                    {studentWbArtifacts.length > 0
                      ? `已生成 · 含 WorkBuddy 定稿（${summarizeWbFormats(studentWbArtifacts)}），支持直接下载或转换导出`
                      : project.handbooks.student
                      ? "含探究任务单与行前宣讲 PPT / Word"
                      : "未生成（可在Step5一键生成）"}
                  </div>
                </div>
              </div>
              <div className="flex flex-wrap items-center gap-1.5 shrink-0">
                <button
                  disabled={!hasStudentHandbook || Boolean(exportingFormat)}
                  onClick={() => onExportFile("handbook_student_docx")}
                  className="px-2.5 py-1.5 rounded-lg text-xs font-medium bg-background border border-accent-border text-accent-foreground hover:bg-accent disabled:opacity-40 transition-colors"
                >
                  {exportingFormat === "handbook_student_docx" ? "导出中..." : "Word"}
                </button>
                <button
                  disabled={!hasStudentHandbook || Boolean(exportingFormat)}
                  onClick={() => onExportFile("handbook_student_pptx")}
                  className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg text-xs font-medium bg-orange-50/80 border border-orange-200 text-orange-700 hover:bg-orange-100/80 disabled:opacity-40 transition-colors"
                >
                  <Presentation className="w-3 h-3" />
                  {exportingFormat === "handbook_student_pptx" ? "导出中..." : "PPT"}
                </button>
                <button
                  disabled={!hasStudentHandbook || Boolean(exportingFormat)}
                  title="原生形状与可编辑文字绘制，无整页位图背景，适合交广告公司印前制作"
                  onClick={() => onExportFile("handbook_student_vector_pptx")}
                  className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg text-xs font-medium bg-amber-50/80 border border-amber-200 text-amber-800 hover:bg-amber-100/80 disabled:opacity-40 transition-colors"
                >
                  <Shapes className="w-3 h-3" />
                  {exportingFormat === "handbook_student_vector_pptx" ? "导出中..." : "印刷矢量"}
                </button>
                <button
                  disabled={!hasStudentHandbook}
                  onClick={() => onPrintPdf("student")}
                  className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg text-xs font-medium bg-background border border-border text-[#3F3F3C] hover:border-ring hover:text-accent-foreground disabled:opacity-40 transition-colors"
                >
                  <Printer className="w-3 h-3" /> PDF
                </button>
                <button
                  disabled={!hasStudentHandbook || Boolean(exportingFormat)}
                  onClick={() => onExportFile("handbook_student_md")}
                  className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg text-xs font-medium bg-background border border-border text-muted-foreground hover:border-ring hover:text-foreground disabled:opacity-40 transition-colors"
                >
                  <FileCode2 className="w-3 h-3" /> MD
                </button>
              </div>
            </div>
          </SpotlightCard>

          {/* 教师带队手册 */}
          <SpotlightCard
            spotlightColor="rgba(217, 154, 78, 0.11)"
            spotlightSize={260}
            className="rounded-xl border-border bg-secondary/45 p-3.5"
          >
            <div className="flex flex-wrap items-center justify-between gap-3">
              <div className="flex items-center gap-3 min-w-0">
                <div className="w-9 h-9 rounded-lg bg-amber-50 border border-amber-200 text-amber-700 flex items-center justify-center shrink-0">
                  <FileText className="w-5 h-5" strokeWidth={1.75} />
                </div>
                <div className="min-w-0">
                  <div className="flex items-center gap-2">
                    <span className="text-xs font-bold text-foreground truncate">《研学手册·教师带队版》</span>
                    {teacherWbArtifacts.length > 0 && (
                      <Badge variant="success" className="px-1.5 py-0 text-[10px]">
                        已同步定稿
                      </Badge>
                    )}
                  </div>
                  <div className="text-[11px] text-muted-foreground">
                    {teacherWbArtifacts.length > 0
                      ? `已生成 · 含 WorkBuddy 定稿（${summarizeWbFormats(teacherWbArtifacts)}）`
                      : project.handbooks.teacher
                      ? "含15分钟流程节点与行前培训 PPT / Word"
                      : "可选 · 暂未单独生成教师带队版（按需在 Step5 补充）"}
                  </div>
                </div>
              </div>
              <div className="flex flex-wrap items-center gap-1.5 shrink-0">
                <button
                  disabled={!hasTeacherHandbook || Boolean(exportingFormat)}
                  onClick={() => onExportFile("handbook_teacher_docx")}
                  className="px-2.5 py-1.5 rounded-lg text-xs font-medium bg-background border border-accent-border text-accent-foreground hover:bg-accent disabled:opacity-40 transition-colors"
                >
                  Word
                </button>
                <button
                  disabled={!hasTeacherHandbook || Boolean(exportingFormat)}
                  onClick={() => onExportFile("handbook_teacher_pptx")}
                  className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg text-xs font-medium bg-orange-50/80 border border-orange-200 text-orange-700 hover:bg-orange-100/80 disabled:opacity-40 transition-colors"
                >
                  <Presentation className="w-3 h-3" /> PPT
                </button>
                <button
                  disabled={!hasTeacherHandbook || Boolean(exportingFormat)}
                  title="原生形状与可编辑文字绘制，无整页位图背景，适合交广告公司印前制作"
                  onClick={() => onExportFile("handbook_teacher_vector_pptx")}
                  className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg text-xs font-medium bg-amber-50/80 border border-amber-200 text-amber-800 hover:bg-amber-100/80 disabled:opacity-40 transition-colors"
                >
                  <Shapes className="w-3 h-3" />
                  {exportingFormat === "handbook_teacher_vector_pptx" ? "导出中..." : "印刷矢量"}
                </button>
                <button
                  disabled={!hasTeacherHandbook}
                  onClick={() => onPrintPdf("teacher")}
                  className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg text-xs font-medium bg-background border border-border text-[#3F3F3C] hover:border-ring hover:text-accent-foreground disabled:opacity-40 transition-colors"
                >
                  <Printer className="w-3 h-3" /> PDF
                </button>
                <button
                  disabled={!hasTeacherHandbook || Boolean(exportingFormat)}
                  onClick={() => onExportFile("handbook_teacher_md")}
                  className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg text-xs font-medium bg-background border border-border text-muted-foreground hover:border-ring hover:text-foreground disabled:opacity-40 transition-colors"
                >
                  <FileCode2 className="w-3 h-3" /> MD
                </button>
              </div>
            </div>
          </SpotlightCard>
        </div>

        {/* 归档并沉淀长期记忆 */}
        <div className="pt-3 border-t border-border flex flex-wrap items-center justify-between gap-3">
          <p className="text-xs text-muted-foreground">
            确认交付后可将项目归档至「历史项目」，并将本次常用目的地、预算水位与优选供应商自动沉淀到 <strong>长期记忆</strong>。
          </p>
          <button
            onClick={onArchiveProject}
            className="inline-flex items-center gap-1.5 px-5 py-2.5 rounded-full text-xs font-bold bg-[#10B981] text-white hover:bg-emerald-600 shadow-xs transition-colors"
          >
            {project.status === "archived" ? (
              <>
                <Check className="w-4 h-4" strokeWidth={2.2} aria-hidden="true" />
                已归档并写入长期记忆
              </>
            ) : (
              <>
                <Archive className="w-4 h-4" strokeWidth={1.75} aria-hidden="true" />
                完成交付并归档沉淀记忆
              </>
            )}
          </button>
        </div>
      </div>
    </div>
  );
}

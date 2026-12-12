"use client";

import React, { useCallback, useEffect, useRef, useState } from "react";
import { useForm } from "react-hook-form";
import { zodResolver } from "@hookform/resolvers/zod";
import {
  Sparkles,
  ArrowRight,
  ChevronDown,
  AlertCircle,
  CheckCircle2,
  Check,
  Users,
  ShieldCheck,
  CalendarRange,
  Wallet,
  MapPin,
  SlidersHorizontal,
  FileUp,
  History,
  Loader2,
} from "lucide-react";
import { GRADE_OPTIONS, IntakeForm } from "@/types/project";
import { IntakeFormSchema } from "@/types/schemas";
import { beginProjectRequest, useProjectStore } from "@/lib/store/projectStore";
import { calcDaysBetween } from "@/lib/utils";
import { SmoothCollapse } from "@/components/ui/SmoothCollapse";
import { SpotlightCard } from "@/components/ui/spotlight-card";
import { BlurText } from "@/components/ui/blur-text";
import { SlidingNumber } from "@/components/ui/sliding-number";
import { Badge } from "@/components/ui/badge";
import { TextShimmer } from "@/components/ui/text-shimmer";

const ALL_GRADES: readonly string[] = GRADE_OPTIONS;

const COURSE_THEMES = [
  "科技创新",
  "传统文化",
  "红色教育",
  "自然生态",
  "劳动教育",
  "地理地质",
  "职业体验",
  "国防教育",
  "其它",
];

const HOT_DESTINATIONS = ["北京", "西安", "杭州"];

const TOTAL_REQUIRED_FIELDS = 10;

interface Step1FormProps {
  onStartPlan: () => void;
  loadingPlan?: boolean;
}

export function Step1Form({ onStartPlan, loadingPlan }: Step1FormProps) {
  const projectId = useProjectStore((s) => s.getCurrentProject().id);
  const projects = useProjectStore((s) => s.projects);
  const projectForm = useProjectStore((s) => s.getCurrentProject().form);
  const missingFields = useProjectStore((s) => s.getCurrentProject().missingFields);
  const settings = useProjectStore((s) => s.settings);
  const updateForm = useProjectStore((s) => s.updateForm);

  const [showOptional, setShowOptional] = useState(true);
  const [importingFile, setImportingFile] = useState(false);
  const [importFeedback, setImportFeedback] = useState<{ ok: boolean; text: string } | null>(null);
  const importInputRef = useRef<HTMLInputElement | null>(null);

  // 仅从用户自己的真实历史项目中筛出可复用的团单（绝不使用虚构样板）
  const reusableRealProjects = React.useMemo(
    () =>
      projects
        .filter(
          (p) =>
            p.id !== projectId &&
            Boolean(p.form.schoolName?.trim() || p.form.destination?.trim())
        )
        .slice(0, 3),
    [projects, projectId]
  );

  const handleReuseRealProject = (sourceProjectId: string) => {
    const src = projects.find((p) => p.id === sourceProjectId);
    if (!src) return;
    const f = src.form;
    const start = new Date();
    start.setDate(start.getDate() + 14);
    const days = Math.max(1, f.days || 1);
    const end = new Date(start);
    end.setDate(end.getDate() + days - 1);
    updateForm(
      {
        schoolName: f.schoolName,
        grades: [...f.grades],
        studentCount: f.studentCount,
        teacherCount: f.teacherCount,
        departure: f.departure,
        destination: f.destination,
        startDate: start.toISOString().slice(0, 10),
        endDate: end.toISOString().slice(0, 10),
        days,
        courseTheme: f.courseTheme,
        customTheme: f.customTheme,
        budgetType: f.budgetType,
        budgetAmount: f.budgetAmount,
        teacherFreeMeal: f.teacherFreeMeal,
        teacherFreeTicket: f.teacherFreeTicket,
        teacherFreeTransport: f.teacherFreeTransport,
        accommodation: f.accommodation,
        transport: f.transport,
        dietaryNeeds: f.dietaryNeeds,
        specialStudents: f.specialStudents,
        feeNotes: f.feeNotes,
        contactPerson: f.contactPerson,
        remarks: f.remarks,
      },
      { silentDownstream: true }
    );
    setImportFeedback({
      ok: true,
      text: `已复用真实历史项目「${src.name}」参数结构（已刷新起止日期，请按新团期核对）`,
    });
  };

  const handleImportRequirementFile = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = "";
    if (!file) return;
    flushPendingFormPatch();
    const request = beginProjectRequest("import");
    setImportingFile(true);
    setImportFeedback(null);
    try {
      const fd = new FormData();
      fd.append("file", file);
      fd.append("currentForm", JSON.stringify(useProjectStore.getState().getCurrentProject().form));
      fd.append("settings", JSON.stringify(settings));
      const res = await fetch("/api/intake/import", {
        method: "POST",
        body: fd,
      });
      const data = await res.json();
      if (!request.current() || Object.keys(pendingPatchRef.current).length) return;
      if (!res.ok) {
        throw new Error(data.error || "需求文件解析失败");
      }
      if (data.extracted && Object.keys(data.extracted).length > 0) {
        updateForm(data.extracted as Partial<IntakeForm>, { silentDownstream: true });
        setImportFeedback({
          ok: true,
          text: `已从「${data.fileName}」抽取并填入 ${data.extractedCount} 项真实需求字段`,
        });
      } else {
        setImportFeedback({
          ok: false,
          text: `已读取「${data.fileName}」，但未识别到可写入表单的结构化需求字段`,
        });
      }
    } catch (err: unknown) {
      if (!request.current()) return;
      setImportFeedback({
        ok: false,
        text: err instanceof Error ? err.message : "需求文件解析异常",
      });
    } finally {
      if (request.latest()) setImportingFile(false);
    }
  };

  const {
    register,
    handleSubmit,
    reset,
    watch,
    setValue,
    formState: { errors },
  } = useForm<IntakeForm>({
    resolver: zodResolver(IntakeFormSchema),
    defaultValues: projectForm,
    mode: "onBlur",
  });

  // 防止用户本地打字触发 updateForm 后反向 reset 整个表单导致卡顿与中文输入法断字
  const pendingPatchRef = useRef<Partial<IntakeForm>>({});
  const syncTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const selfMutatingCountRef = useRef(0);

  const flushPendingFormPatch = useCallback(() => {
    if (syncTimerRef.current) {
      clearTimeout(syncTimerRef.current);
      syncTimerRef.current = null;
    }
    const patch = pendingPatchRef.current;
    if (Object.keys(patch).length === 0) return;
    pendingPatchRef.current = {};
    if (projectId !== useProjectStore.getState().currentProjectId) return;
    selfMutatingCountRef.current += 1;
    updateForm(patch);
  }, [updateForm, projectId]);

  useEffect(() => {
    return () => {
      flushPendingFormPatch();
    };
  }, [flushPendingFormPatch]);

  // 仅在切换项目或外部来源（AI 对话自动填表 / 快速填入样板）修改 form 时同步 reset；切换项目时清理未落库防抖草稿避免串写
  const prevProjectIdRef = useRef(projectId);
  useEffect(() => {
    const switchedProject = prevProjectIdRef.current !== projectId;
    prevProjectIdRef.current = projectId;
    if (switchedProject) {
      setImportingFile(false);
      setImportFeedback(null);
      if (syncTimerRef.current) {
        clearTimeout(syncTimerRef.current);
        syncTimerRef.current = null;
      }
      pendingPatchRef.current = {};
      selfMutatingCountRef.current = 0;
      reset(projectForm);
      return;
    }
    if (selfMutatingCountRef.current > 0) {
      selfMutatingCountRef.current -= 1;
      return;
    }
    reset(projectForm);
  }, [projectId, projectForm, reset]);

  const watched = watch();
  const isPrimary = (watched.grades || []).some((g) => g.includes("小学"));
  const targetRatio = isPrimary ? settings.primaryRatio : settings.middleRatio;
  const actualRatio =
    watched.studentCount > 0 && watched.teacherCount > 0
      ? (watched.studentCount / watched.teacherCount).toFixed(1)
      : null;
  const ratioWarning = actualRatio !== null && Number(actualRatio) > targetRatio;

  const days = Math.max(1, watched.days || 1);
  const nights = Math.max(0, days - 1);
  const completedRequired = Math.max(0, TOTAL_REQUIRED_FIELDS - missingFields.length);
  const completionPct = Math.round((completedRequired / TOTAL_REQUIRED_FIELDS) * 100);

  const syncField = <K extends keyof IntakeForm>(key: K, val: IntakeForm[K]) => {
    setValue(key, val as never, { shouldValidate: false });
    pendingPatchRef.current = { ...pendingPatchRef.current, [key]: val };
    const isDiscrete =
      typeof val === "boolean" ||
      Array.isArray(val) ||
      key === "startDate" ||
      key === "endDate" ||
      key === "courseTheme" ||
      key === "budgetType";
    if (isDiscrete) {
      flushPendingFormPatch();
      return;
    }
    if (syncTimerRef.current) clearTimeout(syncTimerRef.current);
    syncTimerRef.current = setTimeout(flushPendingFormPatch, 200);
  };

  const toggleGrade = (g: string) => {
    const cur = watched.grades || [];
    const next = cur.includes(g) ? cur.filter((x) => x !== g) : [...cur, g];
    syncField("grades", next);
  };

  const isMissingHighlight = (key: string) => missingFields.includes(key);

  const onSubmit = () => {
    flushPendingFormPatch();
    onStartPlan();
  };

  const onInvalid = () => {
    requestAnimationFrame(() => {
      const firstErr = document.querySelector(".step1-field-error");
      firstErr?.scrollIntoView({ behavior: "smooth", block: "center" });
    });
  };

  const fieldInputBase =
    "w-full h-10 px-3.5 rounded-xl border text-[13px] text-foreground placeholder:text-[#A8A49B] bg-[#FDFCFA] focus:bg-white focus:outline-none focus:border-ring transition-[border-color,box-shadow,background-color]";

  return (
    <div className="space-y-4">
      {/* ==================== 1. 编辑风 Hero 导览卡 + 4 格实时团组 KPI 仪表条 ==================== */}
      <SpotlightCard
        spotlightColor="rgba(217, 154, 78, 0.14)"
        spotlightSize={420}
        className="rounded-[24px] border-[#E4DFD6] bg-white/95 p-5 sm:p-6 shadow-[0_14px_36px_-22px_rgba(21,21,20,0.16),inset_0_1px_0_rgba(255,255,255,0.95)]"
      >
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div className="space-y-1.5 min-w-0 flex-1">
            <div className="flex items-center gap-2 flex-wrap">
              <Badge variant="amber" className="font-mono tracking-wider text-[10px]">
                STEP 01 · INTAKE
              </Badge>
              {missingFields.length === 0 ? (
                <Badge variant="success">
                  <CheckCircle2 className="w-3 h-3" strokeWidth={2} aria-hidden="true" />
                  必填要素已齐备
                </Badge>
              ) : (
                <Badge variant="warning">
                  <AlertCircle className="w-3 h-3" strokeWidth={2} aria-hidden="true" />
                  待补全 {missingFields.length} 项必填
                </Badge>
              )}
            </div>
            <BlurText
              text="研学项目需求采集"
              as="h2"
              delayStepMs={26}
              className="text-[20px] sm:text-[22px] font-black tracking-tight text-foreground"
            />
            <p className="text-xs text-muted-foreground leading-relaxed max-w-xl">
              可在左侧 AI 对话栏一句话录入、上传校方需求截图/Word 自动提取，或直接填写下方策划单；所有改动实时写入工作记忆并联动下游规划与核价。
            </p>
          </div>

          {/* 右上：上传校方原件自动填表 */}
          <div className="shrink-0 pt-0.5">
            <input
              ref={importInputRef}
              type="file"
              accept="image/png,image/jpeg,image/webp,.docx,.txt,.md"
              onChange={handleImportRequirementFile}
              className="hidden"
            />
            <button
              type="button"
              disabled={importingFile}
              onClick={() => importInputRef.current?.click()}
              className="inline-flex items-center gap-1.5 px-3.5 py-1.5 rounded-full text-xs font-semibold bg-accent text-accent-foreground border border-accent-border hover:bg-[#FEF1D6] transition-all disabled:opacity-60"
            >
              {importingFile ? (
                <Loader2 className="w-3.5 h-3.5 animate-spin" />
              ) : (
                <FileUp className="w-3.5 h-3.5" strokeWidth={1.75} />
              )}
              {importingFile ? "正在识别提取..." : "导入需求截图 / Word 自动填表"}
            </button>
          </div>
        </div>

        {/* 独立一行左对齐：复用真实历史团单 */}
        {reusableRealProjects.length > 0 && (
          <div className="mt-3.5 pt-3 border-t border-[#EFECE6] flex flex-wrap items-center gap-1.5">
            <span className="text-[11px] font-semibold text-muted-foreground inline-flex items-center gap-1 mr-0.5">
              <History className="w-3.5 h-3.5 text-accent-foreground" />
              复用真实历史团单：
            </span>
            {reusableRealProjects.map((rp) => (
              <button
                key={rp.id}
                type="button"
                onClick={() => handleReuseRealProject(rp.id)}
                className="inline-flex items-center gap-1 px-2.5 py-1 rounded-full text-[11px] font-semibold bg-[#FAF8F4] text-[#52524E] border border-[#E5E3DD] hover:border-[#E6B873] hover:text-[#151514] transition-colors max-w-[190px] truncate"
                title={`复用「${rp.name}」参数结构`}
              >
                <span className="truncate">{rp.name}</span>
              </button>
            ))}
          </div>
        )}

        {importFeedback && (
          <div
            className={`mt-3 rounded-xl border px-3 py-2 text-xs flex items-center justify-between gap-2 ${
              importFeedback.ok
                ? "bg-[#ECFDF5] border-[#A7F3D0] text-[#065F46]"
                : "bg-[#FEF2F2] border-[#FECACA] text-[#991B1B]"
            }`}
          >
            <span>{importFeedback.text}</span>
            <button
              type="button"
              onClick={() => setImportFeedback(null)}
              className="text-[11px] font-semibold opacity-75 hover:opacity-100 shrink-0"
            >
              关闭
            </button>
          </div>
        )}

        {/* 4 格实时团组 KPI 指标条（SlidingNumber 滚轮联动） */}
        <div className="mt-5 grid grid-cols-2 lg:grid-cols-4 gap-2.5">
          <div className="rounded-2xl border border-[#EAE5DC] bg-[#FAF8F4] px-3.5 py-2.5">
            <div className="flex items-center justify-between text-[11px] font-medium text-muted-foreground">
              <span>团组规模</span>
              <Users className="w-3.5 h-3.5 text-accent-foreground" strokeWidth={1.75} aria-hidden="true" />
            </div>
            <div className="mt-1.5 flex items-baseline gap-1 text-foreground font-extrabold tabular-nums">
              <SlidingNumber value={watched.studentCount || 0} className="text-[18px]" />
              <span className="text-[11px] font-semibold text-muted-foreground">生</span>
              <span className="text-[#D5CFC4] mx-0.5">/</span>
              <SlidingNumber value={watched.teacherCount || 0} className="text-[15px] text-[#52524E]" />
              <span className="text-[11px] font-semibold text-muted-foreground">师</span>
            </div>
          </div>

          <div className="rounded-2xl border border-[#EAE5DC] bg-[#FAF8F4] px-3.5 py-2.5">
            <div className="flex items-center justify-between text-[11px] font-medium text-muted-foreground">
              <span>师生配比安全线</span>
              <ShieldCheck
                className={`w-3.5 h-3.5 ${ratioWarning ? "text-amber-600" : "text-emerald-600"}`}
                strokeWidth={1.75}
                aria-hidden="true"
              />
            </div>
            <div className="mt-1.5 flex items-baseline justify-between gap-1">
              <span
                className={`text-[18px] font-extrabold leading-[1.2] tabular-nums ${
                  ratioWarning ? "text-amber-600" : actualRatio ? "text-emerald-700" : "text-muted-foreground"
                }`}
              >
                {actualRatio ? `1:${actualRatio}` : "待录入"}
              </span>
              <span className="text-[10.5px] font-medium text-muted-foreground whitespace-nowrap">
                标准 ≤ 1:{targetRatio}
              </span>
            </div>
          </div>

          <div className="rounded-2xl border border-[#EAE5DC] bg-[#FAF8F4] px-3.5 py-2.5">
            <div className="flex items-center justify-between text-[11px] font-medium text-muted-foreground">
              <span>行程周期</span>
              <CalendarRange className="w-3.5 h-3.5 text-accent-foreground" strokeWidth={1.75} aria-hidden="true" />
            </div>
            <div className="mt-1.5 flex items-baseline justify-between gap-1.5">
              <div className="flex items-baseline gap-1 text-foreground font-extrabold tabular-nums">
                <SlidingNumber value={days} className="text-[18px]" />
                <span className="text-[11px] font-semibold text-muted-foreground">天</span>
                <SlidingNumber value={nights} className="text-[15px] text-[#52524E]" />
                <span className="text-[11px] font-semibold text-muted-foreground">晚</span>
              </div>
              {(watched.departure || watched.destination) && (
                <span className="text-[10.5px] text-muted-foreground truncate max-w-[90px]" title={`${watched.departure || "?"} → ${watched.destination || "?"}`}>
                  {watched.departure || "出发"}→{watched.destination || "待定"}
                </span>
              )}
            </div>
          </div>

          <div className="rounded-2xl border border-[#EAE5DC] bg-[#FAF8F4] px-3.5 py-2.5">
            <div className="flex items-center justify-between text-[11px] font-medium text-muted-foreground">
              <span>目标预算（{watched.budgetType === "per_person" ? "人均" : "总额"}）</span>
              <Wallet className="w-3.5 h-3.5 text-primary" strokeWidth={1.75} aria-hidden="true" />
            </div>
            <div className="mt-1.5 flex items-baseline gap-1 text-foreground font-extrabold tabular-nums">
              {watched.budgetAmount > 0 ? (
                <SlidingNumber
                  value={watched.budgetAmount}
                  prefix="¥"
                  useGrouping
                  className="text-[18px] text-primary"
                />
              ) : (
                <span className="text-[15px] leading-[1.2] text-muted-foreground font-semibold">待设定</span>
              )}
            </div>
          </div>
        </div>

        {/* 必填完整度动态进度条 */}
        <div className="mt-4 pt-3.5 border-t border-[#EFECE5] flex items-center gap-3">
          <span className="text-[11px] font-semibold text-[#52524E] shrink-0">要素完整度</span>
          <div className="flex-1 h-2 rounded-full bg-[#EFECE5] overflow-hidden">
            <div
              className={`h-full rounded-full transition-[width] duration-500 ease-[cubic-bezier(0.22,1,0.36,1)] ${
                missingFields.length === 0
                  ? "bg-gradient-to-r from-emerald-500 to-emerald-400"
                  : "bg-gradient-to-r from-[#E8A34D] via-[#C9742D] to-[#B85A2B]"
              }`}
              style={{ width: `${completionPct}%` }}
            />
          </div>
          <span className="text-[11px] font-bold font-mono text-foreground tabular-nums shrink-0">
            {completedRequired}/{TOTAL_REQUIRED_FIELDS}
          </span>
        </div>
      </SpotlightCard>

      {/* ==================== 2. 编辑式三段核心需求策划表单 ==================== */}
      <form onSubmit={handleSubmit(onSubmit, onInvalid)} className="space-y-4">
        <div className="bg-white/96 rounded-[24px] border border-[#E4DFD6] shadow-[0_12px_32px_-20px_rgba(21,21,20,0.14),inset_0_1px_0_rgba(255,255,255,0.95)] p-5 sm:p-6 space-y-6">
          {/* 区块 01：团组主体与学段规模 */}
          <section className="space-y-4">
            <div className="flex items-center justify-between gap-2 pb-2.5 border-b border-[#EFECE5]">
              <div className="flex items-center gap-2.5">
                <span className="inline-flex items-center justify-center w-6 h-6 rounded-lg bg-primary text-primary-foreground font-mono text-[11px] font-bold shadow-xs">
                  01
                </span>
                <div>
                  <h3 className="text-[13.5px] font-extrabold text-foreground leading-none">
                    团组主体与学段规模
                  </h3>
                  <p className="text-[11px] text-muted-foreground mt-1">
                    决定课程适龄深度、师生安全红线与大巴/住宿核算基准
                  </p>
                </div>
              </div>
              <Badge variant="outline" className="text-[10px]">
                必填核心
              </Badge>
            </div>

            <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
              {/* 学校主体 */}
              <div className="md:col-span-2">
                <label className="block text-xs font-semibold text-[#3F3F3C] mb-1.5">
                  学校主体（学校全称） <span className="text-rose-500">*</span>
                </label>
                <input
                  {...register("schoolName")}
                  onChange={(e) => syncField("schoolName", e.target.value)}
                  placeholder="例如：北京市海淀实验中学 / 杭州市文澜中学"
                  className={`${fieldInputBase} ${
                    errors.schoolName
                      ? "border-rose-400 bg-rose-50/30"
                      : isMissingHighlight("schoolName")
                      ? "border-amber-300 bg-amber-50/35"
                      : "border-input"
                  }`}
                />
                {errors.schoolName && (
                  <p className="step1-field-error text-[11px] text-rose-500 mt-1">{errors.schoolName.message}</p>
                )}
              </div>

              {/* 学段年级（微凹暖纸托盘） */}
              <div className="md:col-span-2">
                <div className="flex items-center justify-between mb-1.5">
                  <label className="text-xs font-semibold text-[#3F3F3C]">
                    学段年级（支持跨年级多选） <span className="text-rose-500">*</span>
                  </label>
                  {(watched.grades || []).length > 0 && (
                    <span className="text-[11px] font-medium text-accent-foreground">
                      已选 {(watched.grades || []).length} 个年级
                    </span>
                  )}
                </div>
                <div
                  className={`p-3 rounded-2xl border flex flex-wrap gap-1.5 transition-colors ${
                    isMissingHighlight("grades")
                      ? "border-amber-300 bg-amber-50/25"
                      : "border-[#E9E4DB] bg-[#FAF8F4] shadow-[inset_0_1px_2px_rgba(21,21,20,0.03)]"
                  }`}
                >
                  {ALL_GRADES.map((g) => {
                    const selected = (watched.grades || []).includes(g);
                    return (
                      <button
                        key={g}
                        type="button"
                        onClick={() => toggleGrade(g)}
                        className={`px-3 py-1.5 rounded-xl text-xs font-semibold transition-all ${
                          selected
                            ? "bg-gradient-to-b from-[#C66432] to-[#B35425] text-white shadow-[0_3px_10px_-3px_rgba(184,90,43,0.45)]"
                            : "bg-white text-[#52524E] border border-[#E6E1D7] hover:border-ring hover:text-foreground"
                        }`}
                      >
                        {g}
                      </button>
                    );
                  })}
                </div>
                {errors.grades && (
                  <p className="step1-field-error text-[11px] text-rose-500 mt-1">{errors.grades.message}</p>
                )}
              </div>

              {/* 学生人数 */}
              <div>
                <div className="h-5 flex items-center justify-between mb-1.5">
                  <label className="text-xs font-semibold text-[#3F3F3C] whitespace-nowrap">
                    学生人数（人） <span className="text-rose-500">*</span>
                  </label>
                </div>
                <input
                  type="number"
                  min={1}
                  value={watched.studentCount || ""}
                  onChange={(e) => syncField("studentCount", e.target.value === "" ? 0 : Number(e.target.value))}
                  placeholder="例如：180"
                  className={`${fieldInputBase} font-mono ${
                    isMissingHighlight("studentCount") ? "border-amber-300 bg-amber-50/35" : "border-input"
                  }`}
                />
                {errors.studentCount && (
                  <p className="step1-field-error text-[11px] text-rose-500 mt-1">{errors.studentCount.message}</p>
                )}
              </div>

              {/* 带队教师人数 */}
              <div>
                <div className="h-5 flex items-center justify-between mb-1.5">
                  <label className="text-xs font-semibold text-[#3F3F3C] whitespace-nowrap">
                    带队教师人数（人） <span className="text-rose-500">*</span>
                  </label>
                  {actualRatio && (
                    <span
                      className={`inline-flex items-center gap-1 text-[11px] whitespace-nowrap ${
                        ratioWarning ? "text-amber-600 font-semibold" : "text-emerald-600 font-semibold"
                      }`}
                    >
                      1:{actualRatio}
                      {ratioWarning ? (
                        ` (建议≤1:${targetRatio})`
                      ) : (
                        <Check className="w-3 h-3 text-emerald-600" strokeWidth={2.5} aria-hidden="true" />
                      )}
                    </span>
                  )}
                </div>
                <div className="flex items-center gap-2">
                  <input
                    type="number"
                    min={1}
                    value={watched.teacherCount || ""}
                    onChange={(e) => syncField("teacherCount", e.target.value === "" ? 0 : Number(e.target.value))}
                    placeholder="例如：12"
                    className={`min-w-0 flex-1 h-10 px-3.5 rounded-xl border text-[13px] font-mono bg-[#FDFCFA] focus:bg-white focus:outline-none focus:border-ring ${
                      isMissingHighlight("teacherCount") ? "border-amber-300 bg-amber-50/35" : "border-input"
                    }`}
                  />
                  {watched.studentCount > 0 && (
                    <button
                      type="button"
                      onClick={() => syncField("teacherCount", Math.max(1, Math.ceil(watched.studentCount / targetRatio)))}
                      className="h-10 px-3 rounded-xl text-[11px] font-semibold bg-accent border border-accent-border text-accent-foreground hover:bg-[#FEF1D6] shrink-0 whitespace-nowrap transition-colors"
                      title="按安全标准自动测算带队老师人数"
                    >
                      按 1:{targetRatio} 配齐
                    </button>
                  )}
                </div>
                {errors.teacherCount && (
                  <p className="step1-field-error text-[11px] text-rose-500 mt-1">{errors.teacherCount.message}</p>
                )}
              </div>

              {/* 带队老师费用政策卡片开关 */}
              <div className="md:col-span-2 rounded-2xl bg-[#FAF8F4] border border-[#EAE5DC] p-3">
                <div className="flex flex-wrap items-center justify-between gap-2 mb-2">
                  <span className="text-[11.5px] font-semibold text-[#52524E]">
                    带队老师费用政策（实时联动 Step 3 报价算法）
                  </span>
                </div>
                <div className="grid grid-cols-1 sm:grid-cols-3 gap-2">
                  {[
                    { key: "teacherFreeMeal" as const, label: "老师餐饮免费", checked: Boolean(watched.teacherFreeMeal) },
                    { key: "teacherFreeTicket" as const, label: "老师门票免费", checked: Boolean(watched.teacherFreeTicket) },
                    { key: "teacherFreeTransport" as const, label: "老师交通大巴免费", checked: Boolean(watched.teacherFreeTransport) },
                  ].map((item) => (
                    <button
                      key={item.key}
                      type="button"
                      onClick={() => syncField(item.key, !item.checked)}
                      className={`flex items-center gap-2.5 px-3 py-2 rounded-xl border text-xs font-semibold transition-all select-none ${
                        item.checked
                          ? "bg-white border-accent-border text-foreground shadow-[0_2px_8px_-4px_rgba(201,122,22,0.22)]"
                          : "bg-white/60 border-[#E8E4DC] text-[#78716C] hover:bg-white hover:border-ring/60"
                      }`}
                    >
                      <span
                        className={`w-4 h-4 rounded-[5px] border flex items-center justify-center shrink-0 transition-colors ${
                          item.checked
                            ? "bg-primary border-primary text-primary-foreground"
                            : "bg-white border-input"
                        }`}
                      >
                        {item.checked && <Check className="w-3 h-3 stroke-[3]" />}
                      </span>
                      <span>{item.label}</span>
                    </button>
                  ))}
                </div>
              </div>
            </div>
          </section>

          {/* 区块 02：行程城市与出行日期 */}
          <section className="space-y-4 pt-2 border-t border-[#EFECE5]">
            <div className="flex items-center justify-between gap-2 pb-1">
              <div className="flex items-center gap-2.5">
                <span className="inline-flex items-center justify-center w-6 h-6 rounded-lg bg-accent border border-accent-border text-accent-foreground font-mono text-[11px] font-bold">
                  02
                </span>
                <div>
                  <h3 className="text-[13.5px] font-extrabold text-foreground leading-none">
                    行程城市与出行日期
                  </h3>
                  <p className="text-[11px] text-muted-foreground mt-1">
                    自动核算总天数与住宿晚数，校验节假日及场馆周一闭馆规则
                  </p>
                </div>
              </div>
              <span className="inline-flex items-center gap-1 px-2.5 py-1 rounded-full bg-accent border border-accent-border text-[11px] font-bold text-accent-foreground tabular-nums">
                共 {days} 天 {nights} 晚
              </span>
            </div>

            <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
              {/* 出发地 */}
              <div>
                <div className="h-5 flex items-center justify-between mb-1.5">
                  <label className="text-xs font-semibold text-[#3F3F3C] whitespace-nowrap">
                    出发地城市 <span className="text-rose-500">*</span>
                  </label>
                </div>
                <input
                  {...register("departure")}
                  onChange={(e) => syncField("departure", e.target.value)}
                  placeholder="例如：天津 / 上海 / 石家庄"
                  className={`${fieldInputBase} ${
                    isMissingHighlight("departure") ? "border-amber-300 bg-amber-50/35" : "border-input"
                  }`}
                />
                {errors.departure && (
                  <p className="step1-field-error text-[11px] text-rose-500 mt-1">{errors.departure.message}</p>
                )}
              </div>

              {/* 目的地 */}
              <div>
                <div className="h-5 flex items-center justify-between mb-1.5">
                  <label className="text-xs font-semibold text-[#3F3F3C] whitespace-nowrap inline-flex items-center gap-1">
                    <MapPin className="w-3 h-3 text-accent-foreground" strokeWidth={1.75} aria-hidden="true" />
                    研学目的地 <span className="text-rose-500">*</span>
                  </label>
                  <div className="flex items-center gap-1">
                    {HOT_DESTINATIONS.map((city) => (
                      <button
                        key={city}
                        type="button"
                        onClick={() => syncField("destination", city)}
                        className={`text-[10.5px] px-2 py-0.5 rounded-full font-semibold leading-none transition-colors ${
                          watched.destination === city
                            ? "bg-primary text-primary-foreground"
                            : "bg-secondary text-[#52524E] hover:bg-accent hover:text-accent-foreground"
                        }`}
                      >
                        {city}
                      </button>
                    ))}
                  </div>
                </div>
                <input
                  {...register("destination")}
                  onChange={(e) => syncField("destination", e.target.value)}
                  placeholder="如 天津 / 北京 / 廊坊 / 延安 或其他研学目的地"
                  className={`${fieldInputBase} ${
                    isMissingHighlight("destination") ? "border-amber-300 bg-amber-50/35" : "border-input"
                  }`}
                />
                {errors.destination && (
                  <p className="step1-field-error text-[11px] text-rose-500 mt-1">{errors.destination.message}</p>
                )}
              </div>

              {/* 出发日期 */}
              <div>
                <div className="h-5 flex items-center justify-between mb-1.5">
                  <label className="text-xs font-semibold text-[#3F3F3C] whitespace-nowrap">
                    出发日期 <span className="text-rose-500">*</span>
                  </label>
                </div>
                <input
                  type="date"
                  value={watched.startDate || ""}
                  onChange={(e) => {
                    const s = e.target.value;
                    const d = calcDaysBetween(s, watched.endDate);
                    setValue("startDate", s, { shouldValidate: true });
                    if (d > 0) setValue("days", d);
                    selfMutatingCountRef.current += 1;
                    updateForm({ startDate: s, ...(d > 0 ? { days: d } : {}) });
                  }}
                  className={`${fieldInputBase} border-input`}
                />
              </div>

              {/* 返程日期 */}
              <div>
                <div className="h-5 flex items-center justify-between mb-1.5">
                  <label className="text-xs font-semibold text-[#3F3F3C] whitespace-nowrap">
                    返程日期 <span className="text-rose-500">*</span>
                  </label>
                </div>
                <input
                  type="date"
                  value={watched.endDate || ""}
                  onChange={(e) => {
                    const end = e.target.value;
                    const d = calcDaysBetween(watched.startDate, end);
                    setValue("endDate", end, { shouldValidate: true });
                    if (d > 0) setValue("days", d);
                    selfMutatingCountRef.current += 1;
                    updateForm({ endDate: end, ...(d > 0 ? { days: d } : {}) });
                  }}
                  className={`${fieldInputBase} border-input`}
                />
                {errors.endDate && (
                  <p className="step1-field-error text-[11px] text-rose-500 mt-1">{errors.endDate.message}</p>
                )}
              </div>
            </div>
          </section>

          {/* 区块 03：课程主线与目标经费 */}
          <section className="space-y-4 pt-2 border-t border-[#EFECE5]">
            <div className="flex items-center gap-2.5 pb-1">
              <span className="inline-flex items-center justify-center w-6 h-6 rounded-lg bg-accent border border-accent-border text-accent-foreground font-mono text-[11px] font-bold">
                03
              </span>
              <div>
                <h3 className="text-[13.5px] font-extrabold text-foreground leading-none">
                  课程主线与目标经费
                </h3>
                <p className="text-[11px] text-muted-foreground mt-1">
                  锚定跨学科课程目标、知识库样板推荐与后续预算红线预警
                </p>
              </div>
            </div>

            <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
              {/* 课程主线 */}
              <div>
                <div className="h-5 flex items-center justify-between mb-1.5">
                  <label className="text-xs font-semibold text-[#3F3F3C] whitespace-nowrap">
                    课程主线方向 <span className="text-rose-500">*</span>
                  </label>
                </div>
                <div className="flex items-center gap-2">
                  {(() => {
                    const isCustomFreeTextTheme = Boolean(
                      watched.courseTheme && !COURSE_THEMES.includes(watched.courseTheme)
                    );
                    const selectValue = isCustomFreeTextTheme ? "其它" : watched.courseTheme || "";
                    const showCustomInput = watched.courseTheme === "其它" || isCustomFreeTextTheme;
                    const customInputValue = isCustomFreeTextTheme
                      ? watched.courseTheme || ""
                      : watched.customTheme || "";
                    return (
                      <>
                        <div className={`relative min-w-0 ${showCustomInput ? "w-28 shrink-0" : "flex-1"}`}>
                          <select
                            value={selectValue}
                            onChange={(e) => {
                              const next = e.target.value;
                              if (next === "其它") {
                                syncField("courseTheme", "其它");
                                if (isCustomFreeTextTheme && watched.courseTheme) {
                                  syncField("customTheme", watched.courseTheme);
                                }
                              } else {
                                syncField("courseTheme", next);
                              }
                            }}
                            className={`${fieldInputBase} ${
                              isMissingHighlight("courseTheme") ? "border-amber-300 bg-amber-50/35" : "border-input"
                            }`}
                          >
                            <option value="">请选择课程主线...</option>
                            {COURSE_THEMES.map((t) => (
                              <option key={t} value={t}>
                                {t}
                              </option>
                            ))}
                          </select>
                        </div>
                        {showCustomInput && (
                          <input
                            value={customInputValue}
                            onChange={(e) => {
                              const nextText = e.target.value;
                              if (isCustomFreeTextTheme) {
                                syncField("courseTheme", "其它");
                              }
                              syncField("customTheme", nextText);
                            }}
                            placeholder="填写自定义课程主题"
                            className="flex-1 min-w-0 h-10 px-3 rounded-xl border border-input text-xs bg-[#FDFCFA] focus:bg-white focus:outline-none focus:border-ring"
                          />
                        )}
                      </>
                    );
                  })()}
                </div>
                {errors.courseTheme && (
                  <p className="step1-field-error text-[11px] text-rose-500 mt-1">{errors.courseTheme.message}</p>
                )}
              </div>

              {/* 经费预算 */}
              <div>
                <div className="h-5 flex items-center justify-between mb-1.5">
                  <label className="text-xs font-semibold text-[#3F3F3C] whitespace-nowrap">
                    目标预算（元） <span className="text-rose-500">*</span>
                  </label>
                </div>
                <div className="flex items-center gap-2">
                  <div className="h-10 inline-flex items-center rounded-xl border border-border p-0.5 bg-secondary shrink-0">
                    <button
                      type="button"
                      onClick={() => syncField("budgetType", "per_person")}
                      className={`h-full px-3 rounded-lg text-xs font-semibold transition-colors ${
                        watched.budgetType === "per_person" ? "bg-primary text-primary-foreground shadow-xs" : "text-[#52524E]"
                      }`}
                    >
                      人均
                    </button>
                    <button
                      type="button"
                      onClick={() => syncField("budgetType", "total")}
                      className={`h-full px-3 rounded-lg text-xs font-semibold transition-colors ${
                        watched.budgetType === "total" ? "bg-primary text-primary-foreground shadow-xs" : "text-[#52524E]"
                      }`}
                    >
                      总额
                    </button>
                  </div>
                  <input
                    type="number"
                    min={1}
                    value={watched.budgetAmount || ""}
                    onChange={(e) => syncField("budgetAmount", e.target.value === "" ? 0 : Number(e.target.value))}
                    placeholder={watched.budgetType === "per_person" ? "如 1680" : "如 320000"}
                    className={`min-w-0 flex-1 h-10 px-3.5 rounded-xl border text-[13px] font-mono bg-[#FDFCFA] focus:bg-white focus:outline-none focus:border-ring ${
                      isMissingHighlight("budgetAmount") ? "border-amber-300 bg-amber-50/35" : "border-input"
                    }`}
                  />
                </div>
                {errors.budgetAmount && (
                  <p className="step1-field-error text-[11px] text-rose-500 mt-1">{errors.budgetAmount.message}</p>
                )}
              </div>
            </div>
          </section>
        </div>

        {/* ==================== 3. 选填补充要求卡片 ==================== */}
        <div className="bg-white/95 rounded-[22px] border border-[#E4DFD6] shadow-[0_8px_24px_-16px_rgba(21,21,20,0.12)] overflow-hidden">
          <button
            type="button"
            aria-expanded={showOptional}
            onClick={() => setShowOptional((v) => !v)}
            className="w-full px-5 py-3.5 flex items-center justify-between hover:bg-[#FAF8F4] transition-colors"
          >
            <div className="flex items-center gap-2.5">
              <span className="inline-flex items-center justify-center w-6 h-6 rounded-lg bg-secondary border border-border text-muted-foreground">
                <SlidersHorizontal className="w-3.5 h-3.5" strokeWidth={1.75} aria-hidden="true" />
              </span>
              <span className="text-xs font-semibold px-2 py-0.5 rounded-full bg-secondary border border-border text-[#52524E]">
                选填项
              </span>
              <span className="text-[13.5px] font-bold text-foreground">
                食宿行标准、特殊饮食禁忌与校方个性化备注
              </span>
            </div>
            <ChevronDown
              className={`w-4 h-4 text-muted-foreground transition-transform duration-200 ease-[cubic-bezier(0.22,1,0.36,1)] ${
                showOptional ? "rotate-180" : "rotate-0"
              }`}
            />
          </button>

          <SmoothCollapse open={showOptional} unmountWhenClosed={false} durationMs={220}>
            <div className="px-5 pb-5 pt-3 border-t border-[#EFECE5] grid grid-cols-1 md:grid-cols-2 gap-4">
              <div>
                <label className="block text-xs font-semibold text-[#52524E] mb-1.5">住宿标准偏好</label>
                <input
                  value={watched.accommodation || ""}
                  onChange={(e) => syncField("accommodation", e.target.value)}
                  placeholder="如：封闭式研学营地 / 四星级酒店双人标间"
                  className={`${fieldInputBase} border-input`}
                />
              </div>
              <div>
                <label className="block text-xs font-semibold text-[#52524E] mb-1.5">交通方式偏好</label>
                <input
                  value={watched.transport || ""}
                  onChange={(e) => syncField("transport", e.target.value)}
                  placeholder="如：高铁二等座往返 + 当地国宾大巴"
                  className={`${fieldInputBase} border-input`}
                />
              </div>
              <div>
                <label className="block text-xs font-semibold text-[#52524E] mb-1.5">餐饮特殊要求（清真/过敏）</label>
                <input
                  value={watched.dietaryNeeds || ""}
                  onChange={(e) => syncField("dietaryNeeds", e.target.value)}
                  placeholder="如：含6名清真餐饮学生，2名花生过敏"
                  className={`${fieldInputBase} border-input`}
                />
              </div>
              <div>
                <label className="block text-xs font-semibold text-[#52524E] mb-1.5">特殊学生情况</label>
                <input
                  value={watched.specialStudents || ""}
                  onChange={(e) => syncField("specialStudents", e.target.value)}
                  placeholder="如：1名轻度行动不便学生需随车前排照护"
                  className={`${fieldInputBase} border-input`}
                />
              </div>
              <div>
                <label className="block text-xs font-semibold text-[#52524E] mb-1.5">费用说明与报价要求</label>
                <input
                  value={watched.feeNotes || ""}
                  onChange={(e) => syncField("feeNotes", e.target.value)}
                  placeholder="如：一价全包，带队教师费用计入总成本分摊，开具专票"
                  className={`${fieldInputBase} border-input`}
                />
              </div>
              <div>
                <label className="block text-xs font-semibold text-[#52524E] mb-1.5">学校联系人及电话</label>
                <input
                  value={watched.contactPerson || ""}
                  onChange={(e) => syncField("contactPerson", e.target.value)}
                  placeholder="如：德育处李主任 13800138000"
                  className={`${fieldInputBase} border-input`}
                />
              </div>
              <div className="md:col-span-2">
                <label className="block text-xs font-semibold text-[#52524E] mb-1.5">其它补充备注</label>
                <textarea
                  rows={2}
                  value={watched.remarks || ""}
                  onChange={(e) => syncField("remarks", e.target.value)}
                  placeholder="如：希望安排开营授旗仪式与结营课题汇报答辩..."
                  className="w-full px-3.5 py-2.5 rounded-xl border border-input bg-[#FDFCFA] focus:bg-white text-[13px] text-foreground placeholder:text-[#A8A49B] resize-none focus:outline-none focus:border-ring"
                />
              </div>
            </div>
          </SmoothCollapse>
        </div>

        {/* ==================== 4. 底部悬浮行动栏 ==================== */}
        <div className="rounded-[20px] border border-[#E4DFD6] bg-white/92 backdrop-blur-md px-5 py-3.5 shadow-[0_10px_28px_-18px_rgba(21,21,20,0.16)] flex flex-wrap items-center justify-between gap-3">
          <div className="flex items-center gap-2 text-xs text-muted-foreground">
            {loadingPlan ? (
              <TextShimmer tone="warm">
                Planner 与 ReAct 正在结合课标、天气与安全红线生成六维规划清单...
              </TextShimmer>
            ) : missingFields.length === 0 ? (
              <>
                <CheckCircle2 className="w-4 h-4 text-emerald-600 shrink-0" strokeWidth={2} aria-hidden="true" />
                <span className="text-foreground font-medium">全部核心要素已就绪，点击右侧立即启动智能规划</span>
              </>
            ) : (
              <>
                <AlertCircle className="w-4 h-4 text-amber-600 shrink-0" strokeWidth={2} aria-hidden="true" />
                <span>还有 {missingFields.length} 项必填要素待补全，也可直接在左侧对话补齐</span>
              </>
            )}
          </div>
          <button
            type="submit"
            disabled={loadingPlan}
            className="liquid-btn-sky inline-flex items-center gap-2 px-6 py-2.5 rounded-full text-sm font-bold disabled:opacity-60"
          >
            <Sparkles className="w-4 h-4" strokeWidth={1.8} aria-hidden="true" />
            {loadingPlan ? "正在智能规划中..." : "开始智能规划"}
            <ArrowRight className="w-4 h-4" strokeWidth={2} aria-hidden="true" />
          </button>
        </div>
      </form>
    </div>
  );
}

"use client";

import React, { useCallback, useEffect, useRef, useState } from "react";
import { useForm } from "react-hook-form";
import { zodResolver } from "@hookform/resolvers/zod";
import {
  ClipboardList,
  Sparkles,
  ArrowRight,
  ChevronDown,
  AlertCircle,
  CheckCircle2,
  Wand2,
  Check,
} from "lucide-react";
import { GRADE_OPTIONS, IntakeForm } from "@/types/project";
import { IntakeFormSchema } from "@/types/schemas";
import { useProjectStore } from "@/lib/store/projectStore";
import { calcDaysBetween } from "@/lib/utils";
import { SmoothCollapse } from "@/components/ui/SmoothCollapse";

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

interface Step1FormProps {
  onStartPlan: () => void;
  onFillDemo: (city: "bj" | "xa" | "hz") => void;
  loadingPlan?: boolean;
}

export function Step1Form({ onStartPlan, onFillDemo, loadingPlan }: Step1FormProps) {
  const projectId = useProjectStore((s) => s.getCurrentProject().id);
  const projectForm = useProjectStore((s) => s.getCurrentProject().form);
  const missingFields = useProjectStore((s) => s.getCurrentProject().missingFields);
  const settings = useProjectStore((s) => s.settings);
  const updateForm = useProjectStore((s) => s.updateForm);

  const [showOptional, setShowOptional] = useState(true);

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
    selfMutatingCountRef.current += 1;
    updateForm(patch);
  }, [updateForm]);

  useEffect(() => {
    return () => {
      flushPendingFormPatch();
    };
  }, [flushPendingFormPatch]);

  // 仅在切换项目或外部来源（AI 对话自动填表 / 快速填入样板）修改 form 时同步 reset
  const prevProjectIdRef = useRef(projectId);
  useEffect(() => {
    const switchedProject = prevProjectIdRef.current !== projectId;
    prevProjectIdRef.current = projectId;
    if (!switchedProject && selfMutatingCountRef.current > 0) {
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
  const ratioWarning =
    actualRatio !== null && Number(actualRatio) > targetRatio;

  const syncField = <K extends keyof IntakeForm>(key: K, val: IntakeForm[K]) => {
    setValue(key, val as any, { shouldValidate: false });
    pendingPatchRef.current = { ...pendingPatchRef.current, [key]: val };
    // 离散选择项（年级/主题/日期/布尔开关）立即同步；文本与数字键入走 200ms 防抖保证打字 0 延迟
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

  return (
    <div className="space-y-4">
      {/* 顶部引导横幅 */}
      <div className="bg-white rounded-card border border-slate-200 shadow-card p-4 flex flex-wrap items-center justify-between gap-3">
        <div className="flex items-center gap-3">
          <div className="w-10 h-10 rounded-xl bg-blue-50 text-[#2563EB] flex items-center justify-center shrink-0">
            <ClipboardList className="w-5 h-5" />
          </div>
          <div>
            <h2 className="text-sm font-bold text-slate-900">① 研学项目需求采集卡</h2>
            <p className="text-xs text-slate-500 mt-0.5">
              支持左侧 AI 对话栏一句话自动预填，也可直接在下方表单录入；修改任意项实时同步写入工作记忆
            </p>
          </div>
        </div>

        <div className="flex items-center gap-1.5">
          <span className="text-[11px] text-slate-400 mr-1 inline-flex items-center gap-1">
            <Wand2 className="w-3.5 h-3.5" />
            快速填入样板：
          </span>
          <button
            type="button"
            onClick={() => onFillDemo("bj")}
            className="px-2.5 py-1 rounded-lg text-xs font-medium bg-blue-50 text-[#2563EB] hover:bg-blue-100 transition-colors"
          >
            北京科创团
          </button>
          <button
            type="button"
            onClick={() => onFillDemo("xa")}
            className="px-2.5 py-1 rounded-lg text-xs font-medium bg-amber-50 text-amber-700 hover:bg-amber-100 transition-colors"
          >
            西安文博团
          </button>
          <button
            type="button"
            onClick={() => onFillDemo("hz")}
            className="px-2.5 py-1 rounded-lg text-xs font-medium bg-emerald-50 text-emerald-700 hover:bg-emerald-100 transition-colors"
          >
            杭州生态团
          </button>
        </div>
      </div>

      <form onSubmit={handleSubmit(onSubmit, onInvalid)} className="space-y-4">
        {/* 必填核心信息卡片 */}
        <div className="bg-white rounded-card border border-slate-200 shadow-card p-5 space-y-5">
          <div className="flex items-center justify-between border-b border-slate-100 pb-3">
            <div className="flex items-center gap-2">
              <span className="text-xs font-bold px-2 py-0.5 rounded bg-blue-600 text-white">必填项</span>
              <span className="text-sm font-bold text-slate-800">基础团组与课程主线要素</span>
            </div>
            {missingFields.length === 0 ? (
              <span className="inline-flex items-center gap-1 text-xs font-medium text-[#10B981]">
                <CheckCircle2 className="w-4 h-4" />
                必填要素已完整齐备
              </span>
            ) : (
              <span className="inline-flex items-center gap-1 text-xs font-medium text-[#F59E0B]">
                <AlertCircle className="w-4 h-4" />
                待补全 {missingFields.length} 项必填要素
              </span>
            )}
          </div>

          <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
            {/* 学校主体 */}
            <div className="md:col-span-2">
              <label className="block text-xs font-semibold text-slate-700 mb-1.5">
                学校主体（学校全称） <span className="text-red-500">*</span>
              </label>
              <input
                {...register("schoolName")}
                onChange={(e) => syncField("schoolName", e.target.value)}
                placeholder="例如：北京市海淀实验中学 / 杭州市文澜中学"
                className={`w-full px-3.5 py-2 rounded-xl border text-xs transition-colors focus:outline-none focus:border-[#2563EB] ${
                  errors.schoolName
                    ? "border-red-400 bg-red-50/30"
                    : isMissingHighlight("schoolName")
                    ? "border-amber-300 bg-amber-50/30"
                    : "border-slate-200 bg-white"
                }`}
              />
              {errors.schoolName && <p className="step1-field-error text-[11px] text-red-500 mt-1">{errors.schoolName.message}</p>}
            </div>

            {/* 学段年级（可多选） */}
            <div className="md:col-span-2">
              <label className="block text-xs font-semibold text-slate-700 mb-1.5">
                学段年级（支持跨年级多选） <span className="text-red-500">*</span>
              </label>
              <div
                className={`p-3 rounded-xl border flex flex-wrap gap-1.5 ${
                  isMissingHighlight("grades") ? "border-amber-300 bg-amber-50/20" : "border-slate-200 bg-slate-50/50"
                }`}
              >
                {ALL_GRADES.map((g) => {
                  const selected = (watched.grades || []).includes(g);
                  return (
                    <button
                      key={g}
                      type="button"
                      onClick={() => toggleGrade(g)}
                      className={`px-2.5 py-1 rounded-lg text-xs font-medium transition-all ${
                        selected
                          ? "bg-[#2563EB] text-white shadow-xs"
                          : "bg-white text-slate-600 border border-slate-200 hover:border-blue-300"
                      }`}
                    >
                      {g}
                    </button>
                  );
                })}
              </div>
              {errors.grades && <p className="step1-field-error text-[11px] text-red-500 mt-1">{errors.grades.message}</p>}
            </div>

            {/* 学生人数 */}
            <div>
              <div className="h-5 flex items-center justify-between mb-1.5">
                <label className="text-xs font-semibold text-slate-700 whitespace-nowrap">
                  学生人数（人） <span className="text-red-500">*</span>
                </label>
              </div>
              <input
                type="number"
                min={1}
                value={watched.studentCount || ""}
                onChange={(e) => syncField("studentCount", e.target.value === "" ? 0 : Number(e.target.value))}
                placeholder="例如：180"
                className={`w-full h-9 px-3.5 rounded-xl border text-xs focus:outline-none focus:border-[#2563EB] ${
                  isMissingHighlight("studentCount") ? "border-amber-300 bg-amber-50/30" : "border-slate-200"
                }`}
              />
              {errors.studentCount && (
                <p className="step1-field-error text-[11px] text-red-500 mt-1">{errors.studentCount.message}</p>
              )}
            </div>

            {/* 带队教师人数（移除破坏对齐的红色大胶囊，与左侧严格平齐） */}
            <div>
              <div className="h-5 flex items-center justify-between mb-1.5">
                <label className="text-xs font-semibold text-slate-700 whitespace-nowrap">
                  带队教师人数（人） <span className="text-red-500">*</span>
                </label>
                {actualRatio && (
                  <span
                    className={`text-[11px] whitespace-nowrap ${
                      ratioWarning ? "text-amber-600 font-medium" : "text-emerald-600 font-medium"
                    }`}
                  >
                    1:{actualRatio}{ratioWarning ? ` (建议≤1:${targetRatio})` : " ✓"}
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
                  className={`min-w-0 flex-1 h-9 px-3.5 rounded-xl border text-xs focus:outline-none focus:border-[#2563EB] ${
                    isMissingHighlight("teacherCount") ? "border-amber-300 bg-amber-50/30" : "border-slate-200"
                  }`}
                />
                {watched.studentCount > 0 && (
                  <button
                    type="button"
                    onClick={() => syncField("teacherCount", Math.max(1, Math.ceil(watched.studentCount / targetRatio)))}
                    className="h-9 px-2.5 rounded-xl text-[11px] font-medium bg-slate-100 hover:bg-slate-200 text-slate-700 shrink-0 whitespace-nowrap"
                    title="按安全标准自动测算带队老师人数"
                  >
                    按1:{targetRatio}配齐
                  </button>
                )}
              </div>
              {errors.teacherCount && (
                <p className="step1-field-error text-[11px] text-red-500 mt-1">{errors.teacherCount.message}</p>
              )}
            </div>

            {/* 老师费用减免小方块勾选项（实时联动第三步预算算法） */}
            <div className="md:col-span-2 flex flex-wrap items-center gap-5 px-3.5 py-2.5 rounded-xl bg-slate-50/90 border border-slate-200/80">
              <span className="text-xs font-medium text-slate-500">带队老师费用政策：</span>

              <button
                type="button"
                onClick={() => syncField("teacherFreeMeal", !watched.teacherFreeMeal)}
                className="inline-flex items-center gap-2 text-xs text-slate-700 hover:text-slate-900 cursor-pointer select-none"
              >
                <span
                  className={`w-4 h-4 rounded-[4px] border flex items-center justify-center transition-colors ${
                    watched.teacherFreeMeal
                      ? "bg-[#2563EB] border-[#2563EB] text-white"
                      : "bg-white border-slate-300 hover:border-[#2563EB]"
                  }`}
                >
                  {watched.teacherFreeMeal && <Check className="w-3 h-3 stroke-[3]" />}
                </span>
                <span className="font-medium">老师餐饮免费</span>
              </button>

              <button
                type="button"
                onClick={() => syncField("teacherFreeTicket", !watched.teacherFreeTicket)}
                className="inline-flex items-center gap-2 text-xs text-slate-700 hover:text-slate-900 cursor-pointer select-none"
              >
                <span
                  className={`w-4 h-4 rounded-[4px] border flex items-center justify-center transition-colors ${
                    watched.teacherFreeTicket
                      ? "bg-[#2563EB] border-[#2563EB] text-white"
                      : "bg-white border-slate-300 hover:border-[#2563EB]"
                  }`}
                >
                  {watched.teacherFreeTicket && <Check className="w-3 h-3 stroke-[3]" />}
                </span>
                <span className="font-medium">老师门票免费</span>
              </button>

              <button
                type="button"
                onClick={() => syncField("teacherFreeTransport", !watched.teacherFreeTransport)}
                className="inline-flex items-center gap-2 text-xs text-slate-700 hover:text-slate-900 cursor-pointer select-none"
              >
                <span
                  className={`w-4 h-4 rounded-[4px] border flex items-center justify-center transition-colors ${
                    watched.teacherFreeTransport
                      ? "bg-[#2563EB] border-[#2563EB] text-white"
                      : "bg-white border-slate-300 hover:border-[#2563EB]"
                  }`}
                >
                  {watched.teacherFreeTransport && <Check className="w-3 h-3 stroke-[3]" />}
                </span>
                <span className="font-medium">老师交通大巴免费</span>
              </button>
            </div>

            {/* 出发地 */}
            <div>
              <div className="h-5 flex items-center justify-between mb-1.5">
                <label className="text-xs font-semibold text-slate-700 whitespace-nowrap">
                  出发地城市 <span className="text-red-500">*</span>
                </label>
              </div>
              <input
                {...register("departure")}
                onChange={(e) => syncField("departure", e.target.value)}
                placeholder="例如：天津 / 上海 / 石家庄"
                className={`w-full h-9 px-3.5 rounded-xl border text-xs focus:outline-none focus:border-[#2563EB] ${
                  isMissingHighlight("departure") ? "border-amber-300 bg-amber-50/30" : "border-slate-200"
                }`}
              />
              {errors.departure && <p className="step1-field-error text-[11px] text-red-500 mt-1">{errors.departure.message}</p>}
            </div>

            {/* 目的地 */}
            <div>
              <div className="h-5 flex items-center justify-between mb-1.5">
                <label className="text-xs font-semibold text-slate-700 whitespace-nowrap">
                  研学目的地 <span className="text-red-500">*</span>
                </label>
                <div className="flex items-center gap-1">
                  {HOT_DESTINATIONS.map((city) => (
                    <button
                      key={city}
                      type="button"
                      onClick={() => syncField("destination", city)}
                      className={`text-[10px] px-1.5 py-0.5 rounded leading-none ${
                        watched.destination === city
                          ? "bg-[#2563EB] text-white"
                          : "bg-slate-100 text-slate-600 hover:bg-slate-200"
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
                className={`w-full h-9 px-3.5 rounded-xl border text-xs focus:outline-none focus:border-[#2563EB] ${
                  isMissingHighlight("destination") ? "border-amber-300 bg-amber-50/30" : "border-slate-200"
                }`}
              />
              {errors.destination && <p className="step1-field-error text-[11px] text-red-500 mt-1">{errors.destination.message}</p>}
            </div>

            {/* 出行起止日期（自动计算天数） */}
            <div>
              <div className="h-5 flex items-center justify-between mb-1.5">
                <label className="text-xs font-semibold text-slate-700 whitespace-nowrap">
                  出发日期 <span className="text-red-500">*</span>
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
                className="w-full h-9 px-3.5 rounded-xl border border-slate-200 text-xs focus:outline-none focus:border-[#2563EB]"
              />
            </div>

            <div>
              <div className="h-5 flex items-center justify-between mb-1.5">
                <label className="text-xs font-semibold text-slate-700 whitespace-nowrap">
                  返程日期 <span className="text-red-500">*</span>
                </label>
                <span className="text-[11px] font-semibold text-[#2563EB] whitespace-nowrap">
                  共 {watched.days || 1} 天 {Math.max(0, (watched.days || 1) - 1)} 晚
                </span>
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
                className="w-full h-9 px-3.5 rounded-xl border border-slate-200 text-xs focus:outline-none focus:border-[#2563EB]"
              />
              {errors.endDate && <p className="step1-field-error text-[11px] text-red-500 mt-1">{errors.endDate.message}</p>}
            </div>

            {/* 课程主线 */}
            <div>
              <div className="h-5 flex items-center justify-between mb-1.5">
                <label className="text-xs font-semibold text-slate-700 whitespace-nowrap">
                  课程主线方向 <span className="text-red-500">*</span>
                </label>
              </div>
              <div className="flex items-center gap-2">
                <div className="relative flex-1 min-w-0">
                  <select
                    value={watched.courseTheme || ""}
                    onChange={(e) => syncField("courseTheme", e.target.value)}
                    className={`w-full h-9 px-3.5 rounded-xl border text-xs bg-white focus:outline-none focus:border-[#2563EB] ${
                      isMissingHighlight("courseTheme") ? "border-amber-300 bg-amber-50/30" : "border-slate-200"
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
                {watched.courseTheme === "其它" && (
                  <input
                    value={watched.customTheme || ""}
                    onChange={(e) => syncField("customTheme", e.target.value)}
                    placeholder="自定义主题"
                    className="w-28 min-w-0 h-9 px-3 rounded-xl border border-slate-200 text-xs"
                  />
                )}
              </div>
              {errors.courseTheme && <p className="step1-field-error text-[11px] text-red-500 mt-1">{errors.courseTheme.message}</p>}
            </div>

            {/* 经费预算（人均 / 总额二选一，修复右侧溢出） */}
            <div>
              <div className="h-5 flex items-center justify-between mb-1.5">
                <label className="text-xs font-semibold text-slate-700 whitespace-nowrap">
                  目标预算（元） <span className="text-red-500">*</span>
                </label>
              </div>
              <div className="flex items-center gap-2">
                <div className="h-9 inline-flex items-center rounded-xl border border-slate-200 p-0.5 bg-slate-50 shrink-0">
                  <button
                    type="button"
                    onClick={() => syncField("budgetType", "per_person")}
                    className={`h-full px-2.5 rounded-lg text-xs font-medium transition-colors ${
                      watched.budgetType === "per_person" ? "bg-[#2563EB] text-white" : "text-slate-600"
                    }`}
                  >
                    人均
                  </button>
                  <button
                    type="button"
                    onClick={() => syncField("budgetType", "total")}
                    className={`h-full px-2.5 rounded-lg text-xs font-medium transition-colors ${
                      watched.budgetType === "total" ? "bg-[#2563EB] text-white" : "text-slate-600"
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
                  className={`min-w-0 flex-1 h-9 px-3 rounded-xl border text-xs focus:outline-none focus:border-[#2563EB] ${
                    isMissingHighlight("budgetAmount") ? "border-amber-300 bg-amber-50/30" : "border-slate-200"
                  }`}
                />
              </div>
              {errors.budgetAmount && <p className="step1-field-error text-[11px] text-red-500 mt-1">{errors.budgetAmount.message}</p>}
            </div>
          </div>
        </div>

        {/* 选填补充要求卡片 */}
        <div className="bg-white rounded-card border border-slate-200 shadow-card overflow-hidden">
          <button
            type="button"
            aria-expanded={showOptional}
            onClick={() => setShowOptional((v) => !v)}
            className="w-full px-5 py-3.5 flex items-center justify-between hover:bg-slate-50/70 transition-colors"
          >
            <div className="flex items-center gap-2">
              <span className="text-xs font-medium px-2 py-0.5 rounded bg-slate-100 text-slate-600">选填项</span>
              <span className="text-sm font-bold text-slate-800">
                食宿行标准、特殊饮食禁忌与校方个性化备注
              </span>
            </div>
            <ChevronDown
              className={`w-4 h-4 text-slate-400 transition-transform duration-200 ease-[cubic-bezier(0.22,1,0.36,1)] ${
                showOptional ? "rotate-180" : "rotate-0"
              }`}
            />
          </button>

          <SmoothCollapse open={showOptional} unmountWhenClosed={false} durationMs={220}>
            <div className="px-5 pb-5 pt-2 border-t border-slate-100 grid grid-cols-1 md:grid-cols-2 gap-4">
              <div>
                <label className="block text-xs font-medium text-slate-600 mb-1">住宿标准偏好</label>
                <input
                  value={watched.accommodation || ""}
                  onChange={(e) => syncField("accommodation", e.target.value)}
                  placeholder="如：封闭式研学营地 / 四星级酒店双人标间"
                  className="w-full px-3 py-2 rounded-xl border border-slate-200 text-xs"
                />
              </div>
              <div>
                <label className="block text-xs font-medium text-slate-600 mb-1">交通方式偏好</label>
                <input
                  value={watched.transport || ""}
                  onChange={(e) => syncField("transport", e.target.value)}
                  placeholder="如：高铁二等座往返 + 当地国宾大巴"
                  className="w-full px-3 py-2 rounded-xl border border-slate-200 text-xs"
                />
              </div>
              <div>
                <label className="block text-xs font-medium text-slate-600 mb-1">餐饮特殊要求（清真/过敏）</label>
                <input
                  value={watched.dietaryNeeds || ""}
                  onChange={(e) => syncField("dietaryNeeds", e.target.value)}
                  placeholder="如：含6名清真餐饮学生，2名花生过敏"
                  className="w-full px-3 py-2 rounded-xl border border-slate-200 text-xs"
                />
              </div>
              <div>
                <label className="block text-xs font-medium text-slate-600 mb-1">特殊学生情况</label>
                <input
                  value={watched.specialStudents || ""}
                  onChange={(e) => syncField("specialStudents", e.target.value)}
                  placeholder="如：1名轻度行动不便学生需随车前排照护"
                  className="w-full px-3 py-2 rounded-xl border border-slate-200 text-xs"
                />
              </div>
              <div>
                <label className="block text-xs font-medium text-slate-600 mb-1">费用说明与报价要求</label>
                <input
                  value={watched.feeNotes || ""}
                  onChange={(e) => syncField("feeNotes", e.target.value)}
                  placeholder="如：一价全包，带队教师费用计入总成本分摊，开具专票"
                  className="w-full px-3 py-2 rounded-xl border border-slate-200 text-xs"
                />
              </div>
              <div>
                <label className="block text-xs font-medium text-slate-600 mb-1">学校联系人及电话</label>
                <input
                  value={watched.contactPerson || ""}
                  onChange={(e) => syncField("contactPerson", e.target.value)}
                  placeholder="如：德育处李主任 13800138000"
                  className="w-full px-3 py-2 rounded-xl border border-slate-200 text-xs"
                />
              </div>
              <div className="md:col-span-2">
                <label className="block text-xs font-medium text-slate-600 mb-1">其它补充备注</label>
                <textarea
                  rows={2}
                  value={watched.remarks || ""}
                  onChange={(e) => syncField("remarks", e.target.value)}
                  placeholder="如：希望安排开营授旗仪式与结营课题汇报答辩..."
                  className="w-full px-3 py-2 rounded-xl border border-slate-200 text-xs resize-none"
                />
              </div>
            </div>
          </SmoothCollapse>
        </div>

        {/* 底部提交栏 */}
        <div className="flex items-center justify-end gap-3 pt-1">
          <button
            type="submit"
            disabled={loadingPlan}
            className="inline-flex items-center gap-2 px-6 py-2.5 rounded-xl text-sm font-semibold bg-[#2563EB] text-white hover:bg-blue-700 shadow-sm disabled:opacity-60 transition-all"
          >
            <Sparkles className="w-4 h-4" />
            {loadingPlan ? "Planner 与 ReAct 正在调研规划中..." : "开始智能规划"}
            <ArrowRight className="w-4 h-4" />
          </button>
        </div>
      </form>
    </div>
  );
}

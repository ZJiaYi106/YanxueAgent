"use client";

import React, { useCallback, useEffect, useRef, useState } from "react";
import {
  Sparkles,
  CheckSquare,
  Square,
  Plus,
  Trash2,
  ArrowUp,
  ArrowDown,
  Pencil,
  Check,
  ArrowRight,
  RefreshCw,
  AlertTriangle,
  HelpCircle,
  BookOpen,
  CalendarDays,
  Layers,
  ShieldAlert,
  CloudSun,
  Navigation,
} from "lucide-react";
import { PlanChecklist } from "@/types/project";
import { useProjectStore } from "@/lib/store/projectStore";
import { TextShimmer } from "@/components/ui/text-shimmer";
import { BorderTrail } from "@/components/ui/border-trail";
import { LiquidWeatherCard } from "@/components/ui/LiquidWeatherCard";
import { WeatherInfo } from "@/lib/agent/mcp/connectors/types";
import { fetchAgentMetaCached } from "@/lib/client/agentMetaClient";
import { generateId } from "@/lib/utils";

interface Step2PlanProps {
  loading: boolean;
  onRegeneratePlan: () => void;
  onConfirmToStep3: () => void;
}

function AutoResizeTextarea({
  value,
  onChange,
  placeholder,
  className = "",
  minRows = 1,
}: {
  value: string;
  onChange: (val: string) => void;
  placeholder?: string;
  className?: string;
  minRows?: number;
}) {
  const ref = useRef<HTMLTextAreaElement>(null);
  const [draft, setDraft] = useState(value);
  const timerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const onChangeRef = useRef(onChange);
  onChangeRef.current = onChange;
  const latestDraftRef = useRef(value);

  useEffect(() => {
    if (value !== latestDraftRef.current) {
      setDraft(value);
      latestDraftRef.current = value;
    }
  }, [value]);

  useEffect(() => {
    const el = ref.current;
    if (!el) return;
    el.style.height = "auto";
    el.style.height = `${el.scrollHeight}px`;
  }, [draft]);

  useEffect(() => {
    return () => {
      if (timerRef.current) {
        clearTimeout(timerRef.current);
        onChangeRef.current(latestDraftRef.current);
      }
    };
  }, []);

  return (
    <textarea
      ref={ref}
      rows={minRows}
      value={draft}
      placeholder={placeholder}
      onBlur={() => {
        if (timerRef.current) {
          clearTimeout(timerRef.current);
          timerRef.current = null;
          onChangeRef.current(latestDraftRef.current);
        }
      }}
      onChange={(e) => {
        const nextVal = e.target.value;
        setDraft(nextVal);
        latestDraftRef.current = nextVal;
        if (timerRef.current) clearTimeout(timerRef.current);
        timerRef.current = setTimeout(() => {
          timerRef.current = null;
          onChangeRef.current(latestDraftRef.current);
        }, 200);
      }}
      className={`w-full overflow-hidden resize-none ${className}`}
    />
  );
}

function DebouncedTextInput({
  value,
  onChange,
  placeholder,
  className = "",
}: {
  value: string;
  onChange: (val: string) => void;
  placeholder?: string;
  className?: string;
}) {
  const [draft, setDraft] = useState(value);
  const timerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const onChangeRef = useRef(onChange);
  onChangeRef.current = onChange;
  const latestDraftRef = useRef(value);

  useEffect(() => {
    if (value !== latestDraftRef.current) {
      setDraft(value);
      latestDraftRef.current = value;
    }
  }, [value]);

  useEffect(() => {
    return () => {
      if (timerRef.current) {
        clearTimeout(timerRef.current);
        onChangeRef.current(latestDraftRef.current);
      }
    };
  }, []);

  return (
    <input
      value={draft}
      placeholder={placeholder}
      onBlur={() => {
        if (timerRef.current) {
          clearTimeout(timerRef.current);
          timerRef.current = null;
          onChangeRef.current(latestDraftRef.current);
        }
      }}
      onChange={(e) => {
        const nextVal = e.target.value;
        setDraft(nextVal);
        latestDraftRef.current = nextVal;
        if (timerRef.current) clearTimeout(timerRef.current);
        timerRef.current = setTimeout(() => {
          timerRef.current = null;
          onChangeRef.current(latestDraftRef.current);
        }, 200);
      }}
      className={className}
    />
  );
}

export function Step2Plan({ loading, onRegeneratePlan, onConfirmToStep3 }: Step2PlanProps) {
  // 细粒度订阅：仅关注规划清单、目的地、日期与工具日志，对话流式输出或预算修改绝不触发本步重绘
  const plan = useProjectStore((s) => s.getCurrentProject().plan);
  const destination = useProjectStore((s) => s.getCurrentProject().form.destination);
  const startDate = useProjectStore((s) => s.getCurrentProject().form.startDate);
  const endDate = useProjectStore((s) => s.getCurrentProject().form.endDate);
  const toolLogs = useProjectStore((s) => s.getCurrentProject().toolLogs);
  const qweatherApiHost = useProjectStore((s) => s.settings.qweatherApiHost || "");
  const qweatherApiKey = useProjectStore((s) => s.settings.qweatherApiKey || "");
  const amapApiKey = useProjectStore((s) => s.settings.amapApiKey || "");
  const updatePlan = useProjectStore((s) => s.updatePlan);

  const [editingId, setEditingId] = useState<string | null>(null);
  const [editDraft, setEditDraft] = useState<string>("");
  const [envConnectorsReady, setEnvConnectorsReady] = useState<{ weather: boolean; map: boolean }>({
    weather: false,
    map: false,
  });
  const [liveWeather, setLiveWeather] = useState<WeatherInfo | null>(null);
  const [weatherFetching, setWeatherFetching] = useState(false);

  useEffect(() => {
    let active = true;
    void fetchAgentMetaCached({ qweatherApiHost, qweatherApiKey, amapApiKey }).then((data) => {
      if (!active || !data) return;
      const w = data.connectors.find((c) => c.id === "weather");
      const m = data.connectors.find((c) => c.id === "map");
      setEnvConnectorsReady({
        weather: w?.status === "configured",
        map: m?.status === "configured",
      });
    });
    return () => {
      active = false;
    };
  }, [qweatherApiHost, qweatherApiKey, amapApiKey]);

  const latestWeatherLog = toolLogs.find((l) => l.tool === "get_weather" && l.status === "success");
  const latestMapLog = toolLogs.find((l) => l.tool === "estimate_travel_time" && l.status === "success");
  const loggedWeather =
    latestWeatherLog?.output &&
    typeof latestWeatherLog.output === "object" &&
    "city" in latestWeatherLog.output
      ? (latestWeatherLog.output as WeatherInfo)
      : null;
  const effectiveWeather = liveWeather || loggedWeather;
  const weatherConnected = Boolean(effectiveWeather) || envConnectorsReady.weather;
  const mapConnected = Boolean(latestMapLog) || envConnectorsReady.map;
  const weatherSourceTitle = effectiveWeather?.source
    ? `${effectiveWeather.source} · ${effectiveWeather.city || ""} ${effectiveWeather.tempRange || ""}`.trim()
    : "已实时接入和风天气 QWeather API（7日预报与官方气象灾害预警）";

  const departure = useProjectStore((s) => s.getCurrentProject().form.departure);
  const schoolName = useProjectStore((s) => s.getCurrentProject().form.schoolName);
  const fetchLiveWeather = useCallback(async () => {
    const city = (destination || "").trim();
    if (!city) return;
    setWeatherFetching(true);
    try {
      const res = await fetch("/api/weather/live", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          city,
          dateFrom: startDate || undefined,
          dateTo: endDate || undefined,
          regionHint: [departure, schoolName].filter(Boolean).join(" ") || undefined,
          settings: { qweatherApiHost, qweatherApiKey, amapApiKey },
        }),
      });
      if (res.ok) {
        const data = (await res.json()) as { weather?: WeatherInfo | null };
        if (data.weather) setLiveWeather(data.weather);
      }
    } catch {
      // 保持已有真实日志数据，不编造模拟天气
    } finally {
      setWeatherFetching(false);
    }
  }, [destination, departure, schoolName, startDate, endDate, qweatherApiHost, qweatherApiKey, amapApiKey]);

  // 已配置和风天气且当前项目有目的地时，自动拉取真实逐日预报用于 WebGL 棱镜天气卡片
  useEffect(() => {
    if (!envConnectorsReady.weather || !destination?.trim()) return;
    if (loggedWeather?.dailyForecasts && loggedWeather.dailyForecasts.length > 0) return;
    void fetchLiveWeather();
  }, [envConnectorsReady.weather, destination, loggedWeather, fetchLiveWeather]);

  if (loading) {
    return (
      <div className="space-y-4">
        <div className="relative overflow-hidden bg-card rounded-card border border-accent-border p-6 shadow-card space-y-4">
          <BorderTrail active duration={3.6} />
          <div className="relative z-10 flex items-center gap-3">
            <div className="w-9 h-9 rounded-xl bg-accent border border-accent-border text-accent-foreground flex items-center justify-center animate-pulse">
              <Sparkles className="w-5 h-5" strokeWidth={1.75} />
            </div>
            <div>
              <h3 className="text-sm font-bold text-foreground">
                <TextShimmer tone="ink">Planner 正在执行 ReAct 循环拆解研学规划清单...</TextShimmer>
              </h3>
              <p className="text-xs text-muted-foreground mt-0.5">
                正在检索研学智库课标要点 → 调用和风天气实时预报与预警 → 调用高德地图实测首末日车程安全边界
              </p>
            </div>
          </div>
          <div className="relative z-10 grid grid-cols-1 md:grid-cols-2 gap-3 pt-2">
            {[1, 2, 3, 4, 5, 6].map((i) => (
              <div key={i} className="h-28 rounded-xl bg-secondary animate-pulse p-4 space-y-2">
                <div className="h-4 w-1/3 bg-border rounded" />
                <div className="h-3 w-full bg-border/80 rounded" />
                <div className="h-3 w-4/5 bg-border/80 rounded" />
              </div>
            ))}
          </div>
        </div>
      </div>
    );
  }

  if (!plan) {
    return (
      <div className="bg-card rounded-card border border-border shadow-card p-10 text-center space-y-4">
        <div className="w-12 h-12 rounded-2xl bg-accent border border-accent-border text-accent-foreground flex items-center justify-center mx-auto">
          <Sparkles className="w-6 h-6" strokeWidth={1.75} />
        </div>
        <div className="space-y-1">
          <h3 className="text-base font-bold text-foreground">尚未生成研学智能规划清单</h3>
          <p className="text-xs text-muted-foreground">
            Agent 将结合您的需求表单、2022版新课标跨学科要求与安全规范，输出结构化六维任务清单
          </p>
        </div>
        <button
          onClick={onRegeneratePlan}
          className="liquid-btn-sky inline-flex items-center gap-2 px-5 py-2.5 rounded-full text-xs font-semibold"
        >
          <Sparkles className="w-4 h-4" />
          立即生成智能规划清单
        </button>
      </div>
    );
  }

  const moveItem = <T,>(arr: T[], idx: number, dir: -1 | 1): T[] => {
    const target = idx + dir;
    if (target < 0 || target >= arr.length) return arr;
    const copy = [...arr];
    const [removed] = copy.splice(idx, 1);
    copy.splice(target, 0, removed);
    return copy;
  };

  const patchPlan = (next: PlanChecklist) => {
    updatePlan(next, true);
  };

  return (
    <div className="space-y-4">
      {/* 1. 项目概要与三维研学目标 */}
      <div className="bg-white rounded-card border border-slate-200 shadow-card p-5 space-y-4">
        <div className="flex flex-wrap items-start justify-between gap-3 border-b border-slate-100 pb-3.5">
          <div className="space-y-1 max-w-2xl">
            <div className="flex items-center gap-2">
              <span className="px-2 py-0.5 rounded-md bg-primary text-primary-foreground text-[11px] font-bold">
                1. 项目定位与目标
              </span>
              <h2 className="text-base font-bold text-foreground">{plan.summary.title}</h2>
            </div>
            <p className="text-xs text-slate-600 leading-relaxed">{plan.summary.positioning}</p>
          </div>
          <button
            onClick={onRegeneratePlan}
            className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-medium border border-slate-200 text-slate-600 hover:bg-slate-50 shrink-0"
          >
            <RefreshCw className="w-3.5 h-3.5" />
            重新生成清单
          </button>
        </div>

        <div className="space-y-2">
          <div className="flex items-center justify-between">
            <span className="text-xs font-bold text-slate-700 inline-flex items-center gap-1.5">
              <BookOpen className="w-3.5 h-3.5 text-accent-foreground" strokeWidth={1.75} />
              三维研学目标（可勾选、编辑、排序、增删；也可在左侧对话让 Agent 局部调整）
            </span>
            <button
              onClick={() =>
                patchPlan({
                  ...plan,
                  objectives: [
                    ...plan.objectives,
                    {
                      id: generateId("obj"),
                      checked: true,
                      dimension: "过程与方法",
                      content: "新增自定义研学实践观测目标",
                      highlighted: true,
                    },
                  ],
                })
              }
              className="inline-flex items-center gap-1 text-xs font-medium text-accent-foreground hover:underline"
            >
              <Plus className="w-3.5 h-3.5" /> 新增目标
            </button>
          </div>

          {plan.objectives.map((obj, idx) => (
            <div
              key={obj.id}
              className={`p-3 rounded-xl border flex items-start gap-2.5 transition-all ${
                obj.highlighted
                  ? "bg-amber-50/70 border-amber-300 ring-1 ring-amber-200"
                  : obj.checked
                  ? "bg-slate-50/60 border-slate-200"
                  : "bg-slate-50/20 border-slate-100 opacity-50"
              }`}
            >
              <button
                onClick={() => {
                  const next = [...plan.objectives];
                  next[idx] = { ...obj, checked: !obj.checked };
                  patchPlan({ ...plan, objectives: next });
                }}
                className="mt-0.5 text-primary shrink-0"
              >
                {obj.checked ? <CheckSquare className="w-4 h-4" /> : <Square className="w-4 h-4 text-slate-400" />}
              </button>

              <div className="flex-1 min-w-0 text-xs">
                <span className="inline-block px-2 py-0.5 rounded bg-accent border border-accent-border/70 text-accent-foreground font-semibold text-[10px] mr-2">
                  {obj.dimension}
                </span>
                {editingId === obj.id ? (
                  <div className="mt-1.5 flex gap-1.5">
                    <input
                      autoFocus
                      value={editDraft}
                      onChange={(e) => setEditDraft(e.target.value)}
                      onKeyDown={(e) => {
                        if (e.key === "Enter") {
                          e.preventDefault();
                          const next = [...plan.objectives];
                          next[idx] = { ...obj, content: editDraft };
                          patchPlan({ ...plan, objectives: next });
                          setEditingId(null);
                        } else if (e.key === "Escape") {
                          setEditingId(null);
                        }
                      }}
                      className="flex-1 px-2.5 py-1 rounded border border-ring text-xs bg-background"
                    />
                    <button
                      onClick={() => {
                        const next = [...plan.objectives];
                        next[idx] = { ...obj, content: editDraft };
                        patchPlan({ ...plan, objectives: next });
                        setEditingId(null);
                      }}
                      className="px-2 py-1 rounded bg-primary text-primary-foreground"
                    >
                      <Check className="w-3.5 h-3.5" />
                    </button>
                  </div>
                ) : (
                  <span className="text-slate-700 leading-relaxed">{obj.content}</span>
                )}
              </div>

              <div className="flex items-center gap-1 shrink-0 text-slate-400">
                <button
                  onClick={() => {
                    setEditingId(obj.id);
                    setEditDraft(obj.content);
                  }}
                  className="p-1 hover:text-accent-foreground"
                  title="编辑"
                >
                  <Pencil className="w-3.5 h-3.5" />
                </button>
                <button
                  onClick={() => patchPlan({ ...plan, objectives: moveItem(plan.objectives, idx, -1) })}
                  className="p-1 hover:text-slate-700"
                  title="上移"
                >
                  <ArrowUp className="w-3.5 h-3.5" />
                </button>
                <button
                  onClick={() => patchPlan({ ...plan, objectives: moveItem(plan.objectives, idx, 1) })}
                  className="p-1 hover:text-slate-700"
                  title="下移"
                >
                  <ArrowDown className="w-3.5 h-3.5" />
                </button>
                <button
                  onClick={() =>
                    patchPlan({ ...plan, objectives: plan.objectives.filter((x) => x.id !== obj.id) })
                  }
                  className="p-1 hover:text-red-500"
                  title="删除"
                >
                  <Trash2 className="w-3.5 h-3.5" />
                </button>
              </div>
            </div>
          ))}
        </div>
      </div>

      {/* 2. 行程框架 */}
      <div className="bg-white rounded-card border border-slate-200 shadow-card p-5 space-y-3">
        <div className="flex items-center justify-between">
          <div className="flex items-center gap-2">
            <CalendarDays className="w-4 h-4 text-accent-foreground" strokeWidth={1.75} />
            <h3 className="text-sm font-bold text-foreground">2. 行程框架（具体时间与活动安排）</h3>
          </div>
          <button
            onClick={() => {
              const nextDay = plan.itinerary.length + 1;
              patchPlan({
                ...plan,
                itinerary: [
                  ...plan.itinerary,
                  {
                    id: generateId("iti"),
                    checked: true,
                    day: nextDay,
                    date: endDate || "待定",
                    theme: `Day ${nextDay} 拓展研学专题`,
                    morning: "上午基地沉浸式探究学习",
                    afternoon: "下午总结汇报与返程",
                    evening: null,
                    highlighted: true,
                  },
                ],
              });
            }}
            className="inline-flex items-center gap-1 text-xs font-medium text-accent-foreground hover:underline"
          >
            <Plus className="w-3.5 h-3.5" /> 新增一天
          </button>
        </div>

        <div className="space-y-3">
          {plan.itinerary.map((day, idx) => (
            <div
              key={day.id}
              className={`p-4 rounded-xl border transition-all space-y-2.5 ${
                day.highlighted
                  ? "bg-amber-50/80 border-amber-400 shadow-xs"
                  : day.checked
                  ? "bg-slate-50/50 border-slate-200"
                  : "opacity-50 border-slate-100"
              }`}
            >
              <div className="flex items-start justify-between gap-2">
                <div className="flex flex-wrap items-center gap-2 min-w-0 flex-1">
                  <button
                    onClick={() => {
                      const next = [...plan.itinerary];
                      next[idx] = { ...day, checked: !day.checked };
                      patchPlan({ ...plan, itinerary: next });
                    }}
                    className="text-primary shrink-0"
                  >
                    {day.checked ? <CheckSquare className="w-4 h-4" /> : <Square className="w-4 h-4 text-slate-400" />}
                  </button>
                  <span className="px-2 py-0.5 rounded-md bg-primary text-primary-foreground text-xs font-bold shrink-0">
                    Day {day.day} · {day.date}
                  </span>
                  <span className="font-bold text-xs text-slate-900 leading-snug break-words">{day.theme}</span>
                  {day.highlighted && (
                    <span className="text-[10px] px-2 py-0.5 rounded-full bg-amber-200 text-amber-900 font-bold shrink-0">
                      已局部更新
                    </span>
                  )}
                </div>

                <div className="flex items-center gap-1 text-slate-400 shrink-0">
                  <button
                    disabled={idx === 0}
                    onClick={() =>
                      patchPlan({
                        ...plan,
                        itinerary: moveItem(plan.itinerary, idx, -1).map((item, i) => ({ ...item, day: i + 1 })),
                      })
                    }
                    className="p-1 hover:text-slate-700 disabled:opacity-30"
                    title="上移排序"
                  >
                    <ArrowUp className="w-3.5 h-3.5" />
                  </button>
                  <button
                    disabled={idx === plan.itinerary.length - 1}
                    onClick={() =>
                      patchPlan({
                        ...plan,
                        itinerary: moveItem(plan.itinerary, idx, 1).map((item, i) => ({ ...item, day: i + 1 })),
                      })
                    }
                    className="p-1 hover:text-slate-700 disabled:opacity-30"
                    title="下移排序"
                  >
                    <ArrowDown className="w-3.5 h-3.5" />
                  </button>
                  <button
                    onClick={() =>
                      patchPlan({
                        ...plan,
                        itinerary: plan.itinerary
                          .filter((x) => x.id !== day.id)
                          .map((item, i) => ({ ...item, day: i + 1 })),
                      })
                    }
                    className="p-1 hover:text-red-500"
                    title="删除该日"
                  >
                    <Trash2 className="w-3.5 h-3.5" />
                  </button>
                </div>
              </div>

              <div className="grid grid-cols-1 md:grid-cols-3 gap-2.5 text-xs">
                <div className="bg-background p-2.5 rounded-lg border border-border/80">
                  <div className="text-[10px] font-bold text-accent-foreground mb-1">上午 Morning</div>
                  <AutoResizeTextarea
                    minRows={2}
                    value={day.morning}
                    onChange={(val) => {
                      const next = [...plan.itinerary];
                      next[idx] = { ...day, morning: val };
                      patchPlan({ ...plan, itinerary: next });
                    }}
                    className="text-xs text-slate-700 leading-relaxed bg-transparent focus:outline-none"
                  />
                </div>
                <div className="bg-background p-2.5 rounded-lg border border-border/80">
                  <div className="text-[10px] font-bold text-emerald-700 mb-1">下午 Afternoon</div>
                  <AutoResizeTextarea
                    minRows={2}
                    value={day.afternoon}
                    onChange={(val) => {
                      const next = [...plan.itinerary];
                      next[idx] = { ...day, afternoon: val };
                      patchPlan({ ...plan, itinerary: next });
                    }}
                    className="text-xs text-slate-700 leading-relaxed bg-transparent focus:outline-none"
                  />
                </div>
                <div className="bg-background p-2.5 rounded-lg border border-border/80">
                  <div className="text-[10px] font-bold text-primary mb-1">晚间 Evening</div>
                  <AutoResizeTextarea
                    minRows={2}
                    value={day.evening || ""}
                    placeholder="无晚间活动（返程或休息）"
                    onChange={(val) => {
                      const next = [...plan.itinerary];
                      next[idx] = { ...day, evening: val || null };
                      patchPlan({ ...plan, itinerary: next });
                    }}
                    className="text-xs text-slate-700 leading-relaxed bg-transparent focus:outline-none"
                  />
                </div>
              </div>
            </div>
          ))}
        </div>
      </div>

      {/* 3. 课程模块清单 */}
      <div className="bg-white rounded-card border border-slate-200 shadow-card p-5 space-y-3">
        <div className="flex items-center justify-between">
          <div className="flex items-center gap-2">
            <Layers className="w-4 h-4 text-[#10B981]" />
            <h3 className="text-sm font-bold text-slate-900">3. 跨学科课程模块清单（含新课标对应）</h3>
          </div>
          <button
            onClick={() =>
              patchPlan({
                ...plan,
                courseModules: [
                  ...plan.courseModules,
                  {
                    id: generateId("mod"),
                    checked: true,
                    name: `模块${plan.courseModules.length + 1}：《新增特色专题工作坊》`,
                    subjects: ["综合实践", "科学"],
                    curriculumLink: "2022版新课标跨学科主题实践",
                    durationMin: 120,
                    format: "动手实操 + 小组汇报",
                    output: "《研学探究记录表》",
                    highlighted: true,
                  },
                ],
              })
            }
            className="inline-flex items-center gap-1 text-xs font-medium text-accent-foreground hover:underline"
          >
            <Plus className="w-3.5 h-3.5" /> 新增课程模块
          </button>
        </div>

        <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
          {plan.courseModules.map((mod, idx) => (
            <div
              key={mod.id}
              className={`p-3.5 rounded-xl border space-y-2 ${
                mod.highlighted
                  ? "bg-amber-50/80 border-amber-400"
                  : mod.checked
                  ? "bg-slate-50/50 border-slate-200"
                  : "opacity-50 border-slate-100"
              }`}
            >
              <div className="flex items-start justify-between gap-2">
                <div className="flex items-start gap-2 flex-1 min-w-0">
                  <button
                    onClick={() => {
                      const next = [...plan.courseModules];
                      next[idx] = { ...mod, checked: !mod.checked };
                      patchPlan({ ...plan, courseModules: next });
                    }}
                    className="mt-0.5 text-primary shrink-0"
                  >
                    {mod.checked ? <CheckSquare className="w-4 h-4" /> : <Square className="w-4 h-4 text-slate-400" />}
                  </button>
                  <AutoResizeTextarea
                    minRows={1}
                    value={mod.name}
                    onChange={(val) => {
                      const next = [...plan.courseModules];
                      next[idx] = { ...mod, name: val };
                      patchPlan({ ...plan, courseModules: next });
                    }}
                    className="font-bold text-xs text-foreground leading-snug bg-transparent border-b border-transparent focus:border-ring focus:outline-none"
                  />
                </div>
                <button
                  onClick={() =>
                    patchPlan({
                      ...plan,
                      courseModules: plan.courseModules.filter((x) => x.id !== mod.id),
                    })
                  }
                  className="text-slate-400 hover:text-red-500 shrink-0 mt-0.5"
                >
                  <Trash2 className="w-3.5 h-3.5" />
                </button>
              </div>

              <div className="flex flex-wrap gap-1.5 text-[10px]">
                {mod.subjects.map((sub) => (
                  <span key={sub} className="px-2 py-0.5 rounded-full bg-emerald-100 text-emerald-800 font-medium">
                    {sub}
                  </span>
                ))}
                <span className="px-2 py-0.5 rounded-full bg-slate-200/80 text-slate-700">
                  {mod.durationMin} 分钟 · {mod.format}
                </span>
              </div>

              <p className="text-[11px] text-slate-600">
                <strong>课标锚点：</strong>
                {mod.curriculumLink}
              </p>
              <p className="text-[11px] text-slate-600">
                <strong>学习成果：</strong>
                {mod.output}
              </p>
            </div>
          ))}
        </div>
      </div>

      {/* 4. 资源需求清单 & 5. 风险与注意事项 */}
      <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
        {/* 资源需求 */}
        <div className="bg-white rounded-card border border-slate-200 shadow-card p-5 space-y-3">
          <div className="flex items-center justify-between">
            <h3 className="text-sm font-bold text-slate-900">4. 采购资源需求清单</h3>
            <span className="text-[11px] text-slate-400">将传入 Step3 真实供应商库匹配</span>
          </div>
          <div className="space-y-2">
            {plan.resourceNeeds.map((res, idx) => (
              <div
                key={res.id}
                className={`p-2.5 rounded-xl border flex items-start gap-2 text-xs transition-colors ${
                  res.highlighted
                    ? "bg-amber-50/90 border-amber-400 shadow-xs"
                    : res.checked
                    ? "border-slate-200 bg-slate-50/50"
                    : "border-slate-100 bg-slate-50/20 opacity-50"
                }`}
              >
                <button
                  onClick={() => {
                    const next = [...plan.resourceNeeds];
                    next[idx] = { ...res, checked: !res.checked };
                    patchPlan({ ...plan, resourceNeeds: next });
                  }}
                  className="mt-0.5 text-primary shrink-0"
                >
                  {res.checked ? <CheckSquare className="w-4 h-4" /> : <Square className="w-4 h-4 text-slate-400" />}
                </button>
                <div className="flex-1 min-w-0">
                  <div className="flex items-center gap-1.5 flex-wrap">
                    <span className="font-bold text-foreground shrink-0">[{res.category}]</span>
                    <input
                      value={res.quantity}
                      onChange={(e) => {
                        const next = [...plan.resourceNeeds];
                        next[idx] = { ...res, quantity: e.target.value, highlighted: false };
                        patchPlan({ ...plan, resourceNeeds: next });
                      }}
                      className="text-[10px] px-1.5 py-0.5 rounded bg-accent border border-accent-border/70 text-accent-foreground font-medium focus:outline-none focus:border-ring max-w-[210px]"
                      title="点击可直接编辑数量配置"
                    />
                    <span
                      className={`text-[10px] px-1.5 py-0.5 rounded shrink-0 ${
                        res.priority === "必需" ? "bg-red-50 text-red-600" : "bg-slate-100 text-slate-600"
                      }`}
                    >
                      {res.priority}
                    </span>
                    {res.highlighted && (
                      <span className="text-[10px] px-1.5 py-0.5 rounded bg-amber-100 text-amber-800 font-semibold shrink-0">
                        刚更新
                      </span>
                    )}
                  </div>
                  <AutoResizeTextarea
                    minRows={1}
                    value={res.requirement}
                    onChange={(val) => {
                      const next = [...plan.resourceNeeds];
                      next[idx] = { ...res, requirement: val, highlighted: false };
                      patchPlan({ ...plan, resourceNeeds: next });
                    }}
                    className="text-[11px] text-slate-600 mt-1 bg-transparent border-b border-transparent hover:border-slate-200 focus:border-ring focus:bg-white focus:px-1.5 focus:py-0.5 focus:rounded focus:outline-none leading-relaxed"
                  />
                </div>
                <button
                  onClick={() =>
                    patchPlan({
                      ...plan,
                      resourceNeeds: plan.resourceNeeds.filter((x) => x.id !== res.id),
                    })
                  }
                  className="text-slate-400 hover:text-red-500 shrink-0 mt-0.5 p-0.5"
                  title="删除该资源需求"
                >
                  <Trash2 className="w-3.5 h-3.5" />
                </button>
              </div>
            ))}
          </div>
        </div>

        {/* 风险与注意事项 */}
        <div className="bg-white rounded-card border border-slate-200 shadow-card p-5 space-y-3">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="flex items-center gap-2">
              <ShieldAlert className="w-4 h-4 text-[#F59E0B]" />
              <h3 className="text-sm font-bold text-slate-900">5. 风险研判与防控预案要点</h3>
            </div>
            {weatherConnected && (
              <span
                title={weatherSourceTitle}
                className="inline-flex items-center gap-1.5 px-2.5 py-0.5 rounded-full bg-[#ECFDF5] border border-[#A7F3D0] text-[#047857] text-[10.5px] font-semibold"
              >
                <span className="w-1.5 h-1.5 rounded-full bg-[#10B981]" />
                <CloudSun className="w-3 h-3" />
                已接入和风天气
              </span>
            )}
          </div>
          {effectiveWeather && (
            <LiquidWeatherCard
              weather={effectiveWeather}
              loading={weatherFetching}
              onRefresh={fetchLiveWeather}
            />
          )}
          <div className="space-y-2">
            {plan.risks.map((rk) => {
              const isWeatherRisk = /气象|天气|低温|高温|降雨|暴雨|降雪|大风|寒冷|防暑|温差/.test(
                `${rk.type}${rk.description}`
              );
              const isTrafficRisk = /交通|行车|大巴|路况|车程|高速/.test(`${rk.type}${rk.description}`);
              return (
                <div key={rk.id} className="p-2.5 rounded-xl border border-slate-200 bg-slate-50/50 space-y-1 text-xs">
                  <div className="flex items-center justify-between gap-2 flex-wrap">
                    <div className="flex items-center gap-1.5 flex-wrap">
                      <span className="font-bold text-slate-800">{rk.type}</span>
                      {isWeatherRisk && weatherConnected && (
                        <span
                          title={weatherSourceTitle}
                          className="inline-flex items-center gap-1 px-1.5 py-0.5 rounded-full bg-[#ECFDF5] border border-[#A7F3D0] text-[#047857] text-[10px] font-semibold"
                        >
                          <CloudSun className="w-3 h-3" />
                          已接入和风天气
                        </span>
                      )}
                      {isTrafficRisk && mapConnected && (
                        <span className="inline-flex items-center gap-1 px-1.5 py-0.5 rounded-full bg-[#FFF9EE] border border-[#F5D7A4] text-[#B45309] text-[10px] font-semibold">
                          <Navigation className="w-2.5 h-2.5" />
                          已接入高德地图
                        </span>
                      )}
                    </div>
                    <span
                      className={`text-[10px] px-2 py-0.5 rounded-full font-bold shrink-0 ${
                        rk.level === "高"
                          ? "bg-red-100 text-red-700"
                          : rk.level === "中"
                          ? "bg-amber-100 text-amber-700"
                          : "bg-slate-100 text-slate-600"
                      }`}
                    >
                      {rk.level}风险
                    </span>
                  </div>
                  <p className="text-[11px] text-slate-600">{rk.description}</p>
                  <p className="text-[11px] text-emerald-700 bg-emerald-50/70 px-2 py-1 rounded">
                    <strong>防控措施：</strong>
                    {rk.mitigation}
                  </p>
                </div>
              );
            })}
          </div>
        </div>
      </div>

      {/* 6. 待确认事项 */}
      <div className="bg-white rounded-card border border-slate-200 shadow-card p-5 space-y-3">
        <div className="flex items-center gap-2">
          <HelpCircle className="w-4 h-4 text-accent-foreground" strokeWidth={1.75} />
          <h3 className="text-sm font-bold text-foreground">6. 待与校方确认事项（可填写确认结果）</h3>
        </div>
        <div className="space-y-2">
          {plan.pendingQuestions.map((pq, idx) => (
            <div key={pq.id} className="p-3 rounded-xl border border-slate-200 bg-slate-50/50 space-y-1.5 text-xs">
              <div className="flex items-center gap-2">
                <button
                  onClick={() => {
                    const next = [...plan.pendingQuestions];
                    next[idx] = { ...pq, checked: !pq.checked };
                    patchPlan({ ...plan, pendingQuestions: next });
                  }}
                  className="text-[#10B981]"
                >
                  {pq.checked ? <CheckSquare className="w-4 h-4" /> : <Square className="w-4 h-4 text-slate-400" />}
                </button>
                <span className="font-medium text-slate-800">
                  <AlertTriangle className="w-3.5 h-3.5 text-amber-500 inline mr-1" />
                  {pq.question}
                </span>
              </div>
              <DebouncedTextInput
                value={pq.answer || ""}
                onChange={(val) => {
                  const next = [...plan.pendingQuestions];
                  next[idx] = { ...pq, answer: val, checked: Boolean(val) };
                  patchPlan({ ...plan, pendingQuestions: next });
                }}
                placeholder="在此录入校方确认答复（选填，将自动写入后续研学方案）..."
                className="w-full px-3 py-1.5 rounded-lg border border-slate-200 bg-white text-xs"
              />
            </div>
          ))}
        </div>
      </div>

      {/* 底部进入 Step3 */}
      <div className="flex justify-end pt-1">
        <button
          onClick={onConfirmToStep3}
          className="liquid-btn-sky inline-flex items-center gap-2 px-6 py-2.5 rounded-full text-sm font-semibold"
        >
          确认规划清单，进入供应商匹配与预算
          <ArrowRight className="w-4 h-4" />
        </button>
      </div>
    </div>
  );
}

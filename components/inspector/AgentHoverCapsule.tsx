"use client";

import React, { useEffect, useMemo, useState } from "react";
import {
  BrainCircuit,
  Database,
  GitBranch,
  Network,
  ShieldCheck,
  Wrench,
  Target,
  FileCheck2,
} from "lucide-react";
import { useProjectStore } from "@/lib/store/projectStore";
import { buildPlannerTaskTree } from "@/lib/agent/planner";
import { buildProjectMemories } from "@/lib/agent/memory";
import { LiquidWaveBars } from "@/components/ui/LiquidWaveBars";
import { fetchAgentMetaCached } from "@/lib/client/agentMetaClient";

interface AgentHoverCapsuleProps {
  isBusy?: boolean;
  busyLabel?: string | null;
  activeJobs?: number;
  onOpenInspector?: () => void;
}

export const AgentHoverCapsule = React.memo(function AgentHoverCapsule({
  isBusy = false,
  activeJobs = 0,
  onOpenInspector,
}: AgentHoverCapsuleProps) {
  const isLiveActive = isBusy || activeJobs > 0;
  const currentStep = useProjectStore((s) => s.getCurrentProject().currentStep);
  const stepStatuses = useProjectStore((s) => s.getCurrentProject().stepStatuses);
  const qweatherApiHost = useProjectStore((s) => s.settings.qweatherApiHost || "");
  const qweatherApiKey = useProjectStore((s) => s.settings.qweatherApiKey || "");
  const amapApiKey = useProjectStore((s) => s.settings.amapApiKey || "");
  const ragBaseUrl = useProjectStore((s) => s.settings.ragBaseUrl || "");
  const completedSteps = useMemo(
    () => Object.values(stepStatuses).filter((s) => s === "done").length,
    [stepStatuses]
  );

  // 严格绑定在胶囊自身：鼠标移入立即弹出，鼠标移开胶囊立刻收回（产品设计如此）
  const [hovered, setHovered] = useState(false);

  // 动态读取后端真实供应商数量、已注册/可用工具数与各连接器真实就绪态（不写死静态数字或假绿灯）
  const [agentMeta, setAgentMeta] = useState<{
    supplierCount: number | null;
    toolCount: number | null;
    readyToolCount: number | null;
    connectors: Array<{ id: string; name: string; status: "configured" | "unconfigured" | "error"; detail: string }>;
    mcpHealth: "all_ready" | "partial" | "error" | "loading";
  }>({
    supplierCount: null,
    toolCount: null,
    readyToolCount: null,
    connectors: [],
    mcpHealth: "loading",
  });

  useEffect(() => {
    let active = true;
    void fetchAgentMetaCached({
      qweatherApiHost,
      qweatherApiKey,
      amapApiKey,
      ragBaseUrl,
    }).then((data) => {
      if (!active || !data) return;
      setAgentMeta(data);
    });
    return () => {
      active = false;
    };
  }, [qweatherApiHost, qweatherApiKey, amapApiKey, ragBaseUrl]);

  // 仅在展开悬浮窗或步骤状态变化时拉取完整详情，避免流式打字每 55ms 重算整棵任务树与记忆
  const stats = useMemo(() => {
    const state = useProjectStore.getState();
    const project = state.getCurrentProject();
    const taskTree = buildPlannerTaskTree(project);
    const memories = hovered
      ? buildProjectMemories(project, state.settings, state.longTermMemories)
      : [];

    const allSubtasks = taskTree.flatMap((n) => n.subtasks);
    const doneSubtasks = allSubtasks.filter((s) => s.done).length;
    const totalSubtasks = allSubtasks.length || 16;
    const progressPct = Math.round((doneSubtasks / totalSubtasks) * 100);

    const reactRounds = project.reasoningTraces.reduce((acc, t) => acc + t.rounds.length, 0);
    const toolCalls = project.toolLogs.length;

    const longCount = memories.filter((m) => m.scope === "long").length;
    const workingCount = memories.filter((m) => m.scope === "working").length;
    const shortCount = Math.max(1, project.messages.length);
    const memTotal = Math.max(1, longCount + workingCount + shortCount);

    const reflectionScore =
      project.review?.score ??
      project.reflectionLogs[0]?.score ??
      null;

    return {
      doneSubtasks,
      totalSubtasks,
      progressPct,
      reactRounds,
      toolCalls,
      longCount,
      workingCount,
      shortCount,
      memTotal,
      reflectionScore,
      completedSteps,
    };
  }, [hovered, currentStep, stepStatuses, completedSteps]);

  // 胶囊小圆环 SVG 参数
  const pillR = 6;
  const pillC = 2 * Math.PI * pillR;
  const pillOffset = pillC - (stats.progressPct / 100) * pillC;

  // 面板内可视化大圆环参数
  const bigR = 16;
  const bigC = 2 * Math.PI * bigR;
  const bigOffset = bigC - (stats.progressPct / 100) * bigC;

  return (
    <div className="relative select-none z-40">
      {/* ==================== 1. 液态玻璃灵动状态胶囊（悬停预览架构图，点击打开完整 5 栏 Agent 透视面板） ==================== */}
      <button
        type="button"
        onMouseEnter={() => setHovered(true)}
        onMouseLeave={() => setHovered(false)}
        onClick={() => {
          setHovered(false);
          onOpenInspector?.();
        }}
        title="悬停预览 Agent 架构，点击打开完整 5 栏透视面板（Planner / Reasoning / Tool / Memory / Reflection）"
        className={`lg-surface flex items-center gap-1.5 h-8 px-2.5 rounded-full border text-xs tabular-nums transition-all duration-200 ${
          onOpenInspector ? "cursor-pointer" : "cursor-default"
        } ${
          hovered
            ? "border-[rgba(var(--lg-accent-rgb),0.45)] scale-[1.015]"
            : "border-white/80"
        }`}
      >
        {/* 固定 14px 状态槽：空闲绿点与忙态 5 柱声波严格同宽，工作时不撑宽顶栏 */}
        <span className="w-3.5 h-3.5 inline-flex items-center justify-center shrink-0">
          {isLiveActive ? (
            <LiquidWaveBars active color="var(--lg-accent-hex)" />
          ) : (
            <span className="inline-flex rounded-full h-2 w-2 bg-[#10B981]" />
          )}
        </span>

        <span className="hidden 2xl:inline-block w-[56px] text-center text-[#151514] font-semibold text-[11px] whitespace-nowrap">
          {isLiveActive ? "推理协作中" : "6模块就绪"}
        </span>

        <span className="hidden 2xl:inline text-[#DDDAD4]">|</span>

        <span className="hidden 2xl:inline text-[#52524E] font-bold font-mono text-[11px] whitespace-nowrap">
          Step {currentStep}/6
        </span>

        <span className="hidden 2xl:inline text-[#DDDAD4]">|</span>

        {/* 迷你进度圆环 */}
        <div className="flex items-center gap-1">
          <svg className="w-3.5 h-3.5 -rotate-90" viewBox="0 0 16 16">
            <circle cx="8" cy="8" r={pillR} fill="none" stroke="#E5E3DD" strokeWidth="2.2" />
            <circle
              cx="8"
              cy="8"
              r={pillR}
              fill="none"
              stroke="#C97A16"
              strokeWidth="2.2"
              strokeDasharray={pillC}
              strokeDashoffset={pillOffset}
              strokeLinecap="round"
              className="transition-all duration-300"
            />
          </svg>
          <span className="text-[#151514] font-mono font-bold text-[11px]">
            {stats.progressPct}%
          </span>
        </div>

        <span className="px-2 py-0.5 rounded-full bg-white text-[#52524E] font-semibold text-[10px] border border-[#E5E3DD]">
          Agent架构
        </span>
      </button>

      {/* ==================== 2. 液态玻璃架构可视化悬浮窗 ==================== */}
      <div
        className={`agent-capsule-panel pointer-events-none absolute right-0 top-full mt-2.5 z-50 w-[490px] max-w-[92vw] origin-top-right transition-[opacity,transform] duration-250 ease-[cubic-bezier(0.34,1.32,0.64,1)] ${
          hovered
            ? "is-open opacity-100 translate-y-0 scale-100"
            : "opacity-0 -translate-y-2 scale-[0.94]"
        }`}
      >
        <div
          aria-hidden="true"
          className="lg-ambient-halo absolute -inset-4 rounded-[34px] blur-2xl"
        />
        <div className="lg-surface-warm relative border border-white/80 rounded-[24px] p-4 space-y-3.5">
          {/* 顶部标题栏 */}
          <div className="flex items-center justify-between border-b border-[#EFECE6] pb-2.5">
            <div className="flex items-center gap-2">
              <span className="w-2 h-2 rounded-full bg-[#10B981]" />
              <span className="text-xs font-extrabold text-[#151514]">
                研学 Agent 六大核心模块实时架构图
              </span>
            </div>
            <span className="text-[11px] font-bold px-2.5 py-0.5 rounded-full bg-[#FFF9EE] text-[#B45309] border border-[#F5D7A4]">
              {agentMeta.supplierCount !== null
                ? `供应商库：${agentMeta.supplierCount} 家真实单位`
                : "供应商库已接入"}
            </span>
          </div>

          {/* 核心：六大模块拓扑流向图 */}
          <div className="rounded-2xl bg-[#F7F7F5] border border-[#E8E6E1] p-3.5 relative">
            <div className="flex items-center justify-between gap-2 mb-3 px-1">
              <div className="flex items-center gap-1.5 px-2.5 py-1 rounded-full bg-white border border-[#E5E3DD] text-[11px] font-semibold text-[#151514]">
                <Target className="w-3.5 h-3.5 text-[#C97A16]" />
                <span>User Goal 研学需求</span>
              </div>

              <div className="flex-1 flex items-center">
                <svg className="w-full h-3" viewBox="0 0 180 12" preserveAspectRatio="none">
                  <line x1="2" y1="6" x2="174" y2="6" stroke="#D97706" strokeWidth="1.5" className="arch-flow-line" />
                  <polygon points="174,2.5 180,6 174,9.5" fill="#C97A16" />
                </svg>
              </div>

              <div className="flex items-center gap-1.5 px-2.5 py-1 rounded-full bg-[#ECFDF5] border border-[#A7F3D0] text-[11px] font-semibold text-[#047857]">
                <FileCheck2 className="w-3.5 h-3.5 text-[#10B981]" />
                <span>智能卡片 + 方案手册</span>
              </div>
            </div>

            <div className="grid grid-cols-2 gap-2.5 relative">
              <div className="bg-white rounded-xl border border-[#E8E6E1] p-2.5 space-y-1.5">
                <div className="flex items-center justify-between">
                  <span className="inline-flex items-center gap-1.5 text-xs font-bold text-[#151514]">
                    <span className="w-5 h-5 rounded-md bg-[#FFF9EE] text-[#C97A16] border border-[#F5D7A4] flex items-center justify-center">
                      <GitBranch className="w-3 h-3" />
                    </span>
                    1. Planner 规划
                  </span>
                  <span className="text-[10px] font-mono font-bold text-[#B45309]">
                    {stats.doneSubtasks}/{stats.totalSubtasks}
                  </span>
                </div>
                <div className="text-[10px] text-[#78716C]">六步主干工作流与原子任务拆解</div>
                <div className="h-1.5 w-full rounded-full bg-[#EFECE6] overflow-hidden">
                  <div
                    className="h-full bg-[#B85A2B] rounded-full transition-all duration-500"
                    style={{ width: `${stats.progressPct}%` }}
                  />
                </div>
              </div>

              <div className="bg-white rounded-xl border border-[#E8E6E1] p-2.5 space-y-1.5">
                <div className="flex items-center justify-between">
                  <span className="inline-flex items-center gap-1.5 text-xs font-bold text-[#151514]">
                    <span className="w-5 h-5 rounded-md bg-[#F7F7F5] text-[#151514] border border-[#E5E3DD] flex items-center justify-center">
                      <BrainCircuit className="w-3 h-3" />
                    </span>
                    2. Reasoning 推理
                  </span>
                  <span className="text-[10px] font-mono font-bold text-[#52524E]">
                    {stats.reactRounds} 轮
                  </span>
                </div>
                <div className="text-[10px] text-[#78716C]">Thought → Action → Observation</div>
                <div className="flex items-center gap-1 pt-0.5">
                  {[1, 2, 3, 4, 5, 6].map((idx) => (
                    <div
                      key={idx}
                      className={`h-1.5 flex-1 rounded-full transition-colors ${
                        idx <= Math.min(6, stats.reactRounds) ? "bg-[#C97A16]" : "bg-[#EFECE6]"
                      }`}
                    />
                  ))}
                </div>
              </div>
            </div>

            <div className="h-5 w-full flex items-center justify-around px-12">
              <svg className="w-4 h-5" viewBox="0 0 16 20">
                <line x1="8" y1="0" x2="8" y2="20" stroke="#D6D3CD" strokeWidth="1.5" className="arch-flow-line" />
              </svg>
              <svg className="w-4 h-5" viewBox="0 0 16 20">
                <line x1="8" y1="0" x2="8" y2="20" stroke="#D6D3CD" strokeWidth="1.5" className="arch-flow-line" />
              </svg>
            </div>

            {/* 数据与工具层：Memory | Tool | MCP */}
            <div className="grid grid-cols-3 gap-2">
              {/* ③ Memory */}
              <div className="bg-white rounded-xl border border-[#E8E6E1] p-2.5 space-y-1.5">
                <div className="flex items-center justify-between">
                  <span className="inline-flex items-center gap-1 text-[11px] font-bold text-[#151514]">
                    <Database className="w-3 h-3 text-[#C97A16]" />
                    3. Memory
                  </span>
                  <span className="text-[10px] font-mono text-[#B45309] font-bold">{stats.memTotal}</span>
                </div>
                <div className="text-[10px] text-[#78716C]">长{stats.longCount} · 工{stats.workingCount} · 短{stats.shortCount}</div>
                <div className="h-1.5 w-full rounded-full bg-[#EFECE6] overflow-hidden flex gap-0.5">
                  <div
                    className="h-full bg-[#10B981]"
                    style={{ width: `${Math.round((stats.longCount / stats.memTotal) * 100)}%` }}
                  />
                  <div
                    className="h-full bg-[#B85A2B]"
                    style={{ width: `${Math.round((stats.workingCount / stats.memTotal) * 100)}%` }}
                  />
                  <div className="h-full bg-[#D97706] flex-1" />
                </div>
              </div>

              {/* ④ Tool */}
              <div className="bg-white rounded-xl border border-[#E8E6E1] p-2.5 space-y-1.5">
                <div className="flex items-center justify-between">
                  <span className="inline-flex items-center gap-1 text-[11px] font-bold text-[#151514]">
                    <Wrench className="w-3 h-3 text-[#D97706]" />
                    4. Tool 集
                  </span>
                  <span className="text-[10px] font-mono text-[#B45309] font-bold">{stats.toolCalls}次</span>
                </div>
                <div className="text-[10px] text-[#78716C]">
                  {agentMeta.toolCount !== null && agentMeta.readyToolCount !== null
                    ? `${agentMeta.readyToolCount}/${agentMeta.toolCount}项真实工具就绪`
                    : "真实工具加载中"}
                </div>
                <div className="h-1.5 w-full rounded-full bg-[#EFECE6] overflow-hidden">
                  <div
                    className="h-full bg-[#D97706] rounded-full transition-all duration-500"
                    style={{ width: `${Math.min(100, Math.max(18, stats.toolCalls * 8))}%` }}
                  />
                </div>
              </div>

              {/* ⑤ MCP */}
              <div className="bg-white rounded-xl border border-[#E8E6E1] p-2.5 space-y-1.5">
                <div className="flex items-center justify-between">
                  <span className="inline-flex items-center gap-1 text-[11px] font-bold text-[#151514]">
                    <Network className="w-3 h-3 text-[#047857]" />
                    5. MCP 层
                  </span>
                  <span
                    className={`w-1.5 h-1.5 rounded-full ${
                      agentMeta.mcpHealth === "all_ready"
                        ? "bg-[#10B981]"
                        : agentMeta.mcpHealth === "error"
                        ? "bg-[#EF4444]"
                        : "bg-[#D97706]"
                    }`}
                  />
                </div>
                <div className="text-[10px] text-[#78716C] leading-snug">
                  {agentMeta.connectors.length > 0
                    ? agentMeta.connectors
                        .filter((c) => c.status === "configured")
                        .map((c) => c.name)
                        .join(" · ") || "待配置连接器"
                    : "检测连接器..."}
                </div>
                <div className="flex items-center gap-1 flex-wrap">
                  <span
                    className={`text-[9px] px-1.5 py-0.5 rounded border font-semibold ${
                      agentMeta.mcpHealth === "all_ready"
                        ? "bg-[#ECFDF5] border-[#A7F3D0] text-[#047857]"
                        : agentMeta.mcpHealth === "error"
                        ? "bg-[#FEF2F2] border-[#FECACA] text-[#B91C1C]"
                        : "bg-[#FFF9EE] border-[#F5D7A4] text-[#B45309]"
                    }`}
                  >
                    {agentMeta.mcpHealth === "all_ready"
                      ? "全部4源已就绪"
                      : agentMeta.mcpHealth === "error"
                      ? "部分连接异常"
                      : `${agentMeta.connectors.filter((c) => c.status === "configured").length}/${agentMeta.connectors.length || 4}源已配置`}
                  </span>
                </div>
              </div>
            </div>

            {/* 汇聚至底层 Reflection */}
            <div className="h-5 w-full flex items-center justify-center">
              <svg className="w-40 h-5" viewBox="0 0 160 20">
                <path
                  d="M20,0 L80,18 M80,0 L80,18 M140,0 L80,18"
                  fill="none"
                  stroke="#D97706"
                  strokeWidth="1.4"
                  className="arch-flow-line"
                />
              </svg>
            </div>

            {/* ⑥ Reflection 反思闭环层 */}
            <div className="bg-white rounded-xl border border-[#A7F3D0] p-2.5 flex items-center justify-between gap-3">
              <div className="flex items-center gap-2">
                <div className="w-6 h-6 rounded-lg bg-[#ECFDF5] text-[#10B981] flex items-center justify-center shrink-0">
                  <ShieldCheck className="w-3.5 h-3.5" />
                </div>
                <div>
                  <div className="text-xs font-bold text-[#151514]">6. Reflection 反思与自检闭环</div>
                  <div className="text-[10px] text-[#78716C]">
                    预算红线 · 安全师生比 · 适龄时长 · 课标一致性自动审查
                  </div>
                </div>
              </div>
              <div className="text-right shrink-0">
                <div className="text-sm font-bold font-mono text-[#047857]">
                  {stats.reflectionScore !== null && stats.reflectionScore > 0
                    ? `${stats.reflectionScore}分`
                    : "待质检"}
                </div>
                <div className="text-[10px] text-[#8C8A84]">最多2轮自修复</div>
              </div>
            </div>
          </div>

          {/* 底部数据可视化仪表条（环形图 + 六步点阵） */}
          <div className="flex items-center justify-between gap-3 px-1 pt-0.5">
            <div className="flex items-center gap-2.5">
              <svg className="w-9 h-9 -rotate-90 shrink-0" viewBox="0 0 40 40">
                <circle cx="20" cy="20" r={bigR} fill="none" stroke="#EFECE6" strokeWidth="4" />
                <circle
                  cx="20"
                  cy="20"
                  r={bigR}
                  fill="none"
                  stroke="#C97A16"
                  strokeWidth="4"
                  strokeDasharray={bigC}
                  strokeDashoffset={bigOffset}
                  strokeLinecap="round"
                  className="transition-all duration-500"
                />
              </svg>
              <div>
                <div className="text-xs font-bold text-[#151514]">
                  全流程架构协同度 {stats.progressPct}%
                </div>
                <div className="text-[10px] text-[#78716C]">
                  已完成 {stats.completedSteps}/6 个主干阶段 · 累计调用工具 {stats.toolCalls} 次{onOpenInspector ? " · 点击胶囊打开详情" : ""}
                </div>
              </div>
            </div>

            {/* 六步微型状态灯 */}
            <div className="flex items-center gap-1">
              {[1, 2, 3, 4, 5, 6].map((s) => {
                const st = stepStatuses[s as 1 | 2 | 3 | 4 | 5 | 6];
                return (
                  <span
                    key={s}
                    className={`w-5 h-5 rounded-full text-[10px] font-bold flex items-center justify-center ${
                      st === "done"
                        ? "bg-[#10B981] text-white"
                        : currentStep === s
                        ? "bg-[#B85A2B] text-white"
                        : "bg-[#F5F3EE] text-[#8C8A84]"
                    }`}
                  >
                    {s}
                  </span>
                );
              })}
            </div>
          </div>
        </div>
      </div>
    </div>
  );
});

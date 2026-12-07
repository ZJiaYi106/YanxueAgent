"use client";

import React, { useState } from "react";
import {
  GitBranch,
  BrainCircuit,
  Wrench,
  Database,
  ShieldAlert,
  CheckCircle2,
  Circle,
  AlertCircle,
  ChevronDown,
  ChevronRight,
  Clock,
} from "lucide-react";
import { InspectorTab, useProjectStore } from "@/lib/store/projectStore";
import { buildPlannerTaskTree } from "@/lib/agent/planner";
import { buildProjectMemories } from "@/lib/agent/memory";

export function AgentInspector() {
  const project = useProjectStore((s) => s.getCurrentProject());
  const settings = useProjectStore((s) => s.settings);
  const longTermMemories = useProjectStore((s) => s.longTermMemories);
  const activeTab = useProjectStore((s) => s.activeInspectorTab);
  const setActiveTab = useProjectStore((s) => s.setActiveInspectorTab);

  const [expandedTraces, setExpandedTraces] = useState<Record<string, boolean>>({});
  const [expandedTools, setExpandedTools] = useState<Record<string, boolean>>({});

  const taskTree = buildPlannerTaskTree(project);
  const memories = buildProjectMemories(project, settings, longTermMemories);

  const tabs: Array<{ id: InspectorTab; label: string; icon: React.ReactNode; badge?: number }> = [
    { id: "planner", label: "Planner", icon: <GitBranch className="w-3.5 h-3.5" /> },
    {
      id: "reasoning",
      label: "Reasoning",
      icon: <BrainCircuit className="w-3.5 h-3.5" />,
      badge: project.reasoningTraces.length,
    },
    {
      id: "tools",
      label: "Tool/MCP",
      icon: <Wrench className="w-3.5 h-3.5" />,
      badge: project.toolLogs.length,
    },
    {
      id: "memory",
      label: "Memory",
      icon: <Database className="w-3.5 h-3.5" />,
      badge: memories.length,
    },
    {
      id: "reflection",
      label: "Reflection",
      icon: <ShieldAlert className="w-3.5 h-3.5" />,
      badge: project.reflectionLogs.length,
    },
  ];

  return (
    <aside className="no-print h-full bg-white border-l border-slate-200 flex flex-col overflow-hidden">
      {/* 顶部标题 */}
      <div className="px-4 py-3 border-b border-slate-200 bg-slate-50/70">
        <div className="flex items-center justify-between">
          <span className="text-xs font-bold text-slate-800 tracking-wide uppercase">
            Agent 架构实时透视面板
          </span>
          <span className="text-[10px] px-2 py-0.5 rounded-full bg-blue-50 text-[#2563EB] font-medium border border-blue-200">
            6大核心模块运行态
          </span>
        </div>

        {/* 五栏架构切换 */}
        <div className="grid grid-cols-5 gap-1 mt-2.5 bg-slate-200/70 p-1 rounded-xl">
          {tabs.map((t) => {
            const active = activeTab === t.id;
            return (
              <button
                key={t.id}
                onClick={() => setActiveTab(t.id)}
                className={`flex flex-col items-center justify-center py-1.5 px-1 rounded-lg text-[11px] font-medium transition-all relative ${
                  active ? "bg-white text-[#2563EB] shadow-xs font-semibold" : "text-slate-600 hover:text-slate-900"
                }`}
              >
                <div className="flex items-center gap-1">
                  {t.icon}
                  {t.badge !== undefined && t.badge > 0 && (
                    <span className="text-[9px] px-1 rounded-full bg-blue-100 text-[#2563EB] font-bold">
                      {t.badge}
                    </span>
                  )}
                </div>
                <span className="mt-0.5 truncate max-w-full">{t.label}</span>
              </button>
            );
          })}
        </div>
      </div>

      {/* 内容区 */}
      <div className="flex-1 overflow-y-auto p-3.5 space-y-3 text-xs">
        {/* 1. Planner 任务树 */}
        {activeTab === "planner" && (
          <div className="space-y-2.5">
            <div className="p-2.5 rounded-xl bg-blue-50/70 border border-blue-100 text-[11px] text-slate-600">
              <strong className="text-[#2563EB]">Planner 模块</strong>：将用户研学目标拆解为六步主干工作流与 16 个原子子任务，动态追踪上游变更传播。
            </div>
            {taskTree.map((node) => (
              <div
                key={node.step}
                className={`p-3 rounded-xl border ${
                  project.currentStep === node.step
                    ? "border-[#2563EB] bg-blue-50/30"
                    : "border-slate-200 bg-white"
                }`}
              >
                <div className="flex items-center justify-between gap-2 mb-2">
                  <span className="font-bold text-slate-800">{node.title}</span>
                  <span className="text-[10px] px-1.5 py-0.5 rounded bg-slate-100 text-slate-500 font-mono">
                    {node.moduleTag}
                  </span>
                </div>
                <div className="space-y-1.5 pl-1">
                  {node.subtasks.map((sub) => (
                    <div key={sub.id} className="flex items-center gap-2 text-[11px]">
                      {sub.done ? (
                        <CheckCircle2 className="w-3.5 h-3.5 text-[#10B981] shrink-0" />
                      ) : (
                        <Circle className="w-3.5 h-3.5 text-slate-300 shrink-0" />
                      )}
                      <span className={sub.done ? "text-slate-700" : "text-slate-400"}>{sub.title}</span>
                    </div>
                  ))}
                </div>
              </div>
            ))}
          </div>
        )}

        {/* 2. Reasoning ReAct 思考链 */}
        {activeTab === "reasoning" && (
          <div className="space-y-2.5">
            <div className="p-2.5 rounded-xl bg-indigo-50/70 border border-indigo-100 text-[11px] text-slate-600">
              <strong className="text-indigo-700">Reasoning (ReAct) 循环</strong>：遵循 Thought → Action → Action Input → Observation 范式，默认展示摘要，点击展开完整推理链。
            </div>
            {project.reasoningTraces.length === 0 ? (
              <div className="text-center py-10 text-slate-400">
                进入 Step2 智能规划或 Step3 资源匹配后将在此实时记录 ReAct 思考链
              </div>
            ) : (
              project.reasoningTraces.map((tr) => {
                const isOpen = Boolean(expandedTraces[tr.id]);
                return (
                  <div key={tr.id} className="rounded-xl border border-slate-200 bg-white overflow-hidden">
                    <button
                      onClick={() => setExpandedTraces((p) => ({ ...p, [tr.id]: !isOpen }))}
                      className="w-full p-3 text-left flex items-start justify-between gap-2 hover:bg-slate-50"
                    >
                      <div className="space-y-1">
                        <div className="flex items-center gap-1.5">
                          <span className="px-1.5 py-0.5 rounded bg-indigo-100 text-indigo-700 text-[10px] font-bold">
                            Step {tr.step}
                          </span>
                          <span className="font-bold text-slate-800">{tr.task}</span>
                        </div>
                        <p className="text-[11px] text-slate-500 leading-relaxed">{tr.summary}</p>
                      </div>
                      {isOpen ? (
                        <ChevronDown className="w-4 h-4 text-slate-400 shrink-0 mt-0.5" />
                      ) : (
                        <ChevronRight className="w-4 h-4 text-slate-400 shrink-0 mt-0.5" />
                      )}
                    </button>

                    {isOpen && (
                      <div className="px-3 pb-3 pt-1 border-t border-slate-100 bg-slate-50/60 space-y-2">
                        {tr.rounds.map((r) => (
                          <div key={r.round} className="p-2.5 rounded-lg bg-white border border-slate-200 space-y-1 text-[11px]">
                            <div className="font-semibold text-indigo-700">
                              Round {r.round} · Thought
                            </div>
                            <p className="text-slate-700">{r.thought}</p>
                            {r.action && (
                              <div className="pt-1 text-slate-600 font-mono text-[10px] bg-slate-50 p-1.5 rounded">
                                <div>
                                  <span className="text-[#2563EB] font-bold">Action:</span> {r.action}
                                </div>
                                {r.actionInput && (
                                  <div className="truncate">
                                    <span className="text-amber-600 font-bold">Input:</span>{" "}
                                    {JSON.stringify(r.actionInput)}
                                  </div>
                                )}
                              </div>
                            )}
                            {r.observation && (
                              <div className="text-emerald-700 bg-emerald-50/70 p-1.5 rounded text-[10px]">
                                <strong>Observation:</strong> {r.observation}
                              </div>
                            )}
                          </div>
                        ))}
                      </div>
                    )}
                  </div>
                );
              })
            )}
          </div>
        )}

        {/* 3. Tool / MCP 调用日志 */}
        {activeTab === "tools" && (
          <div className="space-y-2.5">
            <div className="p-2.5 rounded-xl bg-amber-50/70 border border-amber-100 text-[11px] text-slate-600 flex items-center justify-between">
              <span>
                <strong className="text-amber-700">MCP ToolRegistry</strong>：统一连接真实供应商库、知识库、气象与预算器
              </span>
              <span className="px-1.5 py-0.5 rounded bg-white border border-amber-200 text-[10px] font-mono text-amber-700">
                {settings.dataSource.toUpperCase()}
              </span>
            </div>

            {project.toolLogs.length === 0 ? (
              <div className="text-center py-10 text-slate-400">暂无工具调用记录</div>
            ) : (
              project.toolLogs.map((log) => {
                const open = Boolean(expandedTools[log.id]);
                return (
                  <div key={log.id} className="rounded-xl border border-slate-200 bg-white overflow-hidden">
                    <button
                      onClick={() => setExpandedTools((p) => ({ ...p, [log.id]: !open }))}
                      className="w-full p-2.5 text-left flex items-center justify-between gap-2 hover:bg-slate-50"
                    >
                      <div className="flex items-center gap-2 min-w-0">
                        <span
                          className={`w-2 h-2 rounded-full shrink-0 ${
                            log.status === "success" ? "bg-[#10B981]" : "bg-[#EF4444]"
                          }`}
                        />
                        <span className="font-mono font-bold text-slate-800 truncate">{log.tool}</span>
                      </div>
                      <div className="flex items-center gap-2 shrink-0 text-[10px] text-slate-500">
                        <span className="inline-flex items-center gap-0.5">
                          <Clock className="w-3 h-3" />
                          {log.durationMs}ms
                        </span>
                        {open ? <ChevronDown className="w-3.5 h-3.5" /> : <ChevronRight className="w-3.5 h-3.5" />}
                      </div>
                    </button>
                    {open && (
                      <div className="p-2.5 border-t border-slate-100 bg-slate-900 text-slate-100 font-mono text-[10px] space-y-1.5 overflow-x-auto">
                        <div>
                          <span className="text-blue-400">// 入参 Input:</span>
                          <pre className="whitespace-pre-wrap break-all text-slate-300">
                            {JSON.stringify(log.input, null, 2)}
                          </pre>
                        </div>
                        <div>
                          <span className="text-emerald-400">// 出参 Output (摘要):</span>
                          <pre className="whitespace-pre-wrap break-all text-slate-300 max-h-36 overflow-y-auto">
                            {JSON.stringify(log.output, null, 2).slice(0, 600)}
                          </pre>
                        </div>
                      </div>
                    )}
                  </div>
                );
              })
            )}
          </div>
        )}

        {/* 4. Memory 三类记忆 */}
        {activeTab === "memory" && (
          <div className="space-y-3">
            {(["working", "long", "short"] as const).map((scope) => {
              const titleMap = {
                working: { name: "工作记忆 (Working Memory)", badge: "bg-blue-100 text-[#2563EB]" },
                long: { name: "长期记忆 (Long-term Memory)", badge: "bg-emerald-100 text-emerald-700" },
                short: { name: "短期记忆 (Short-term Context)", badge: "bg-purple-100 text-purple-700" },
              };
              const items = memories.filter((m) => m.scope === scope);
              return (
                <div key={scope} className="space-y-1.5">
                  <div className="flex items-center justify-between">
                    <span className={`text-[10px] font-bold px-2 py-0.5 rounded-full ${titleMap[scope].badge}`}>
                      {titleMap[scope].name}
                    </span>
                  </div>
                  {items.map((item) => (
                    <div key={item.id} className="p-2.5 rounded-xl border border-slate-200 bg-white space-y-1">
                      <div className="font-semibold text-slate-800 text-[11px]">{item.label}</div>
                      <div className="text-[11px] text-slate-600 bg-slate-50 p-2 rounded-lg font-mono whitespace-pre-wrap break-words">
                        {typeof item.value === "string" ? item.value : JSON.stringify(item.value, null, 2)}
                      </div>
                    </div>
                  ))}
                </div>
              );
            })}
          </div>
        )}

        {/* 5. Reflection 反思质检记录 */}
        {activeTab === "reflection" && (
          <div className="space-y-2.5">
            <div className="p-2.5 rounded-xl bg-emerald-50/70 border border-emerald-100 text-[11px] text-slate-600">
              <strong className="text-emerald-700">Reflection 自检引擎</strong>：在规划、报价、方案及最终交付后自动执行硬规则+软审查双重反思。
            </div>
            {project.reflectionLogs.length === 0 ? (
              <div className="text-center py-10 text-slate-400">
                生成规划清单、资源预算或进入 Step6 后自动输出反思报告
              </div>
            ) : (
              project.reflectionLogs.map((rlog) => (
                <div key={rlog.id} className="p-3 rounded-xl border border-slate-200 bg-white space-y-2">
                  <div className="flex items-center justify-between">
                    <span className="font-bold text-slate-800">{rlog.artifactType}</span>
                    <span
                      className={`px-2 py-0.5 rounded-full text-[10px] font-bold ${
                        rlog.passed ? "bg-emerald-100 text-emerald-700" : "bg-amber-100 text-amber-700"
                      }`}
                    >
                      得分 {rlog.score}/100
                    </span>
                  </div>
                  <p className="text-[11px] text-slate-600">{rlog.summary}</p>
                  {rlog.issues.length > 0 && (
                    <div className="space-y-1 pt-1 border-t border-slate-100">
                      {rlog.issues.slice(0, 3).map((iss) => (
                        <div key={iss.id} className="flex items-start gap-1.5 text-[10px] text-slate-600">
                          <AlertCircle
                            className={`w-3.5 h-3.5 shrink-0 mt-0.5 ${
                              iss.level === "error"
                                ? "text-red-500"
                                : iss.level === "warning"
                                ? "text-amber-500"
                                : "text-blue-500"
                            }`}
                          />
                          <span>
                            <strong>[{iss.dimension}]</strong> {iss.problem}
                          </span>
                        </div>
                      ))}
                    </div>
                  )}
                </div>
              ))
            )}
          </div>
        )}
      </div>
    </aside>
  );
}

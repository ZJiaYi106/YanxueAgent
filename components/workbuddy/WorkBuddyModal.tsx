"use client";

import React, { useEffect, useState } from "react";
import {
  X,
  Zap,
  Copy,
  Check,
  RefreshCw,
  FolderSync,
  Terminal,
  Send,
  Trash2,
  ExternalLink,
  Download,
  Loader2,
  Settings2,
  CheckCircle2,
  AlertTriangle,
  Building2,
  Eye,
  EyeOff,
  ChevronDown,
  ChevronUp,
  Plug,
  Radio,
  Cpu,
  Webhook,
  Sparkles,
} from "lucide-react";
import { StepId } from "@/types/project";
import {
  WorkBuddyArtifact,
  WorkBuddyDispatchMode,
  WorkBuddyDispatchTarget,
  WorkBuddySyncSnapshot,
  WorkBuddyWmaChatProtocol,
} from "@/types/workbuddy";
import { useProjectStore } from "@/lib/store/projectStore";
import { buildWorkBuddyLoopCommand } from "./WorkBuddyDispatchBanner";
import { ModalShell } from "@/components/ui/ModalShell";

interface WorkBuddyModalProps {
  open: boolean;
  initialTab?: "dispatch" | "enterprise" | "mcp";
  onClose: () => void;
  snapshot: WorkBuddySyncSnapshot | null;
  autoSync: boolean;
  dispatchingTarget: WorkBuddyDispatchTarget | null;
  onToggleAutoSync: (next: boolean) => void;
  onRefreshSync: () => Promise<void>;
  onDispatchTask: (target: WorkBuddyDispatchTarget, customNote?: string) => Promise<void>;
  onSyncSession: (
    sessionId: string,
    jobId: string,
    target: WorkBuddyDispatchTarget
  ) => Promise<void>;
  onCancelJob: (jobId: string) => Promise<void>;
  onOpenArtifactInStep: (artifact: WorkBuddyArtifact, step: StepId) => void;
  onRemoveArtifact: (fileName: string) => Promise<void>;
}

const TARGET_OPTIONS: Array<{ id: WorkBuddyDispatchTarget; label: string; desc: string }> = [
  { id: "proposal", label: "《研学方案》", desc: "真实生成并回显至 Step4" },
  { id: "handbook_student", label: "《研学手册》", desc: "学生用书 · 回显至 Step5" },
  { id: "all", label: "全套方案 + 手册", desc: "同时回显 Step4 & Step5" },
];

const CLI_MODELS: Array<{ id: string; label: string }> = [
  { id: "default-model", label: "默认模型（跟随 CLI 配置）" },
  { id: "balanced-model", label: "均衡模型（balanced-model）" },
  { id: "deep-model", label: "深度推理（deep-model）" },
  { id: "hy4-preview", label: "混元 4 Preview（hy4-preview）" },
  { id: "deepseek-v4.1-flash", label: "DeepSeek V4.1 Flash" },
  { id: "glm-5.3", label: "GLM-5.3" },
  { id: "kimi-k3", label: "Kimi K3" },
];

interface TestResultState {
  ok: boolean;
  message: string;
  requestId?: string;
  output?: string;
  agents?: Array<Record<string, unknown>>;
}

export function WorkBuddyModal({
  open,
  initialTab = "dispatch",
  onClose,
  snapshot,
  autoSync,
  dispatchingTarget,
  onToggleAutoSync,
  onRefreshSync,
  onDispatchTask,
  onSyncSession,
  onCancelJob,
  onOpenArtifactInStep,
  onRemoveArtifact,
}: WorkBuddyModalProps) {
  const project = useProjectStore((s) => s.getCurrentProject());
  const settings = useProjectStore((s) => s.settings);
  const updateSettings = useProjectStore((s) => s.updateSettings);

  const [tab, setTab] = useState<"dispatch" | "enterprise" | "mcp">(initialTab);
  const [selectedTarget, setSelectedTarget] = useState<WorkBuddyDispatchTarget>("proposal");
  const [customNote, setCustomNote] = useState("");
  const [copiedKey, setCopiedKey] = useState<string | null>(null);
  const [busyAction, setBusyAction] = useState<string | null>(null);
  const [showApiKey, setShowApiKey] = useState(false);
  const [showOtherModes, setShowOtherModes] = useState(false);
  const [expandedJobLogId, setExpandedJobLogId] = useState<string | null>(null);

  const [testingCli, setTestingCli] = useState(false);
  const [cliTestResult, setCliTestResult] = useState<TestResultState | null>(null);

  const [testingWma, setTestingWma] = useState(false);
  const [wmaTestResult, setWmaTestResult] = useState<TestResultState | null>(null);

  useEffect(() => {
    if (open) {
      setTab(initialTab);
    }
  }, [open, initialTab]);

  if (!open) return null;

  const dispatchMode: WorkBuddyDispatchMode = settings.workBuddyDispatchMode || "cli";
  const cliStatus = snapshot?.cliStatus;
  const envStatus = snapshot?.enterpriseEnv;

  const inboxDir = snapshot?.inboxDir || "workbuddy-sync/inbox";
  const pendingTaskFilePath = snapshot?.pendingTaskFilePath || "workbuddy-sync/tasks/pending-task.json";
  const mcpScriptPath = snapshot?.mcpScriptPath || "mcp-server/workbuddy-mcp.mjs";
  const skillFilePath = snapshot?.skillFilePath || "workbuddy-sync/SKILL.md";
  const webOrigin = typeof window !== "undefined" ? window.location.origin : "http://localhost:3000";

  const copyText = async (key: string, text: string) => {
    try {
      await navigator.clipboard.writeText(text);
      setCopiedKey(key);
      setTimeout(() => setCopiedKey((k) => (k === key ? null : k)), 2000);
    } catch {
      // ignore clipboard errors
    }
  };

  const runAction = async (key: string, fn: () => Promise<void>) => {
    setBusyAction(key);
    try {
      await fn();
    } finally {
      setBusyAction(null);
    }
  };

  const handleTestCli = async () => {
    setTestingCli(true);
    setCliTestResult(null);
    try {
      const res = await fetch("/api/workbuddy/cli/test", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          cliCommand: settings.workBuddyCliCommand || "codebuddy",
          model: settings.workBuddyCliModel || "default-model",
        }),
      });
      const data = await res.json();
      setCliTestResult({
        ok: Boolean(data.ok),
        message: data.message || (data.ok ? "连接成功" : "尚未就绪"),
        output: data.output,
      });
      if (data.ok) {
        updateSettings({ workBuddyDispatchMode: "cli" });
      }
    } catch (err: unknown) {
      setCliTestResult({
        ok: false,
        message: err instanceof Error ? err.message : "检测 CLI 登录态失败",
      });
    } finally {
      setTestingCli(false);
    }
  };

  const handleTestWma = async () => {
    setTestingWma(true);
    setWmaTestResult(null);
    try {
      const res = await fetch("/api/workbuddy/enterprise/test", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ settings }),
      });
      const data = await res.json();
      setWmaTestResult({
        ok: Boolean(data.ok),
        message: data.message || (data.ok ? "连接成功" : "连接失败"),
        requestId: data.requestId,
        agents: data.agents,
      });
    } catch (err: unknown) {
      setWmaTestResult({
        ok: false,
        message: err instanceof Error ? err.message : "测试企业版连接失败",
      });
    } finally {
      setTestingWma(false);
    }
  };

  const modeBadgeLabel =
    dispatchMode === "cli"
      ? "CodeBuddy / WorkBuddy CLI（共享积分）"
      : dispatchMode === "enterprise_wma"
      ? "WorkBuddy 企业版 WMA"
      : dispatchMode === "webhook"
      ? "自定义 Webhook"
      : "本地任务队列 + /loop";

  const loopCommand = buildWorkBuddyLoopCommand(pendingTaskFilePath, inboxDir);

  const mcpConfigJson = JSON.stringify(
    {
      mcpServers: {
        "study-tour-agent": {
          command: "node",
          args: [mcpScriptPath],
          env: {
            STUDY_TOUR_WEB_URL: webOrigin,
          },
        },
      },
    },
    null,
    2
  );

  const webhookCurl = `curl -X POST ${webOrigin}/api/workbuddy/webhook \\
  -H "Content-Type: application/json" \\
  -d '{
    "target": "proposal",
    "format": "md",
    "fileName": "${project.name}_研学方案.md",
    "content": "## 一、项目概述\\n由 WorkBuddy 推送的正文内容..."
  }'`;

  const targetMeta = (t: WorkBuddyArtifact["target"]) => {
    if (t === "proposal")
      return {
        label: "研学方案 → Step4",
        step: 4 as StepId,
        cls: "bg-[#FFF9EE] text-[#B45309] border border-[#F5D7A4]",
      };
    if (t === "handbook_student")
      return {
        label: "学生手册 → Step5",
        step: 5 as StepId,
        cls: "bg-[#F7F7F5] text-[#151514] border border-[#E8E6E1]",
      };
    return {
      label: "教师手册 → Step5",
      step: 5 as StepId,
      cls: "bg-[#ECFDF5] text-[#047857] border border-[#A7F3D0]",
    };
  };

  const jobs = snapshot?.jobs || [];

  return (
    <ModalShell open={open} onClose={onClose} panelClassName="max-w-3xl max-h-[88vh]" ariaLabel="WorkBuddy 协同中心">
      {/* 顶栏 */}
        <div className="px-6 py-4 border-b border-[#EFECE6] flex items-center justify-between gap-3 bg-white">
          <div className="flex items-center gap-3">
            <div className="w-9 h-9 rounded-2xl bg-[#FFF9EE] border border-[#F5D7A4] text-[#C97A16] flex items-center justify-center shadow-xs shrink-0">
              <Zap className="w-4.5 h-4.5" />
            </div>
            <div>
              <div className="flex items-center gap-2 flex-wrap">
                <h2 className="text-base font-extrabold text-[#151514] tracking-tight">
                  WorkBuddy × CodeBuddy 真实生成协同中心
                </h2>
                <span
                  className={`text-[10px] px-2.5 py-0.5 rounded-full font-semibold border ${
                    cliStatus?.available
                      ? "bg-[#ECFDF5] text-[#047857] border-[#A7F3D0]"
                      : "bg-[#FFF9EE] text-[#B45309] border-[#F5D7A4]"
                  }`}
                >
                  {cliStatus?.available
                    ? `已检测 codebuddy ${cliStatus.version ? `v${cliStatus.version}` : ""}`
                    : "未检测到 CLI"}
                </span>
              </div>
              <p className="text-xs text-[#8C8A84] mt-0.5">
                直连您本机已安装的 CodeBuddy CLI（与 WorkBuddy 同账号共享全部积分），实打实生成并在本页画布渲染
              </p>
            </div>
          </div>
          <button
            onClick={onClose}
            className="liquid-btn-ghost w-8 h-8 rounded-full flex items-center justify-center text-[#78716C] hover:text-[#151514] shrink-0"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        {/* 三栏标签切换（与项目库 / 智学知识库统一暖沙胶囊轨道） */}
        <div className="px-6 py-2.5 border-b border-[#EFECE6] bg-[#FAF8F4] flex items-center overflow-x-auto">
          <div className="inline-flex p-1 rounded-full bg-white border border-[#E8E6E1] gap-1">
            {[
              {
                id: "dispatch" as const,
                label: `一键真实生成 & 回显 (${snapshot?.artifacts.length || 0})`,
                icon: <Send className="w-3.5 h-3.5" />,
              },
              {
                id: "enterprise" as const,
                label: "CLI 直连 & 通道配置",
                icon: <Settings2 className="w-3.5 h-3.5" />,
              },
              {
                id: "mcp" as const,
                label: "MCP / Skill / 回调接口",
                icon: <Terminal className="w-3.5 h-3.5" />,
              },
            ].map((t) => (
              <button
                key={t.id}
                onClick={() => setTab(t.id)}
                className={`shrink-0 inline-flex items-center gap-1.5 px-3.5 py-1.5 rounded-full text-xs font-semibold transition-all ${
                  tab === t.id
                    ? "liquid-btn-sky"
                    : "text-[#52524E] hover:text-[#151514]"
                }`}
              >
                {t.icon}
                <span>{t.label}</span>
              </button>
            ))}
          </div>
        </div>

        {/* 主体内容区 */}
        <div className="flex-1 overflow-y-auto p-6 space-y-5 text-xs bg-white">
          {/* ==================== Tab 1: 一键真实生成 & 回显 ==================== */}
          {tab === "dispatch" && (
            <>
              {/* 主动提交控制台 */}
              <div className="p-4 rounded-2xl bg-[#FAF8F4] border border-[#E8E6E1] space-y-3.5">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div>
                    <div className="text-xs font-bold text-[#151514]">
                      提交当前项目「{project.name}」实打实生成
                    </div>
                    <div className="text-[11px] text-[#78716C] mt-0.5">
                      当前通道：<strong className="text-[#B45309]">{modeBadgeLabel}</strong>
                      <button
                        type="button"
                        onClick={() => setTab("enterprise")}
                        className="ml-2 text-[#151514] hover:text-[#B45309] underline underline-offset-2 font-semibold"
                      >
                        通道配置
                      </button>
                    </div>
                  </div>

                  <div className="flex items-center gap-2.5">
                    {dispatchMode === "cli" && (
                      <button
                        type="button"
                        disabled={testingCli}
                        onClick={handleTestCli}
                        className="liquid-btn-ghost inline-flex items-center gap-1 px-3 py-1 rounded-full text-[11px] font-semibold disabled:opacity-50"
                      >
                        {testingCli ? (
                          <Loader2 className="w-3 h-3 animate-spin text-[#C97A16]" />
                        ) : (
                          <Plug className="w-3 h-3 text-[#C97A16]" />
                        )}
                        检测登录态
                      </button>
                    )}

                    <div className="flex items-center gap-1.5">
                      <button
                        type="button"
                        onClick={() => onToggleAutoSync(!autoSync)}
                        className={`relative inline-flex h-5 w-9 items-center rounded-full transition-colors ${
                          autoSync ? "bg-[#10B981]" : "bg-[#D6D3CD]"
                        }`}
                        title="自动轮询回显开关"
                      >
                        <span
                          className={`inline-block h-3.5 w-3.5 transform rounded-full bg-white transition-transform ${
                            autoSync ? "translate-x-4" : "translate-x-1"
                          }`}
                        />
                      </button>
                      <span className="text-[11px] text-[#52524E] font-medium">
                        {autoSync ? "智能自动回显" : "已暂停"}
                      </span>
                    </div>
                  </div>
                </div>

                {/* CLI 检测反馈条 */}
                {cliTestResult && (
                  <div
                    className={`p-2.5 rounded-xl border text-[11px] font-medium ${
                      cliTestResult.ok
                        ? "bg-[#ECFDF5] border-[#A7F3D0] text-[#047857]"
                        : "bg-[#FFF9EE] border-[#F5D7A4] text-[#92400E]"
                    }`}
                  >
                    {cliTestResult.message}
                  </div>
                )}

                {/* 生成目标选择 */}
                <div className="grid grid-cols-1 sm:grid-cols-3 gap-2">
                  {TARGET_OPTIONS.map((opt) => {
                    const active = selectedTarget === opt.id;
                    return (
                      <button
                        key={opt.id}
                        type="button"
                        onClick={() => setSelectedTarget(opt.id)}
                        className={`p-2.5 rounded-xl border text-left transition-all ${
                          active
                            ? "border-[#E6B873] bg-[#FFF9EE] ring-1 ring-[#F5D7A4]"
                            : "border-[#E8E6E1] bg-white hover:border-[#F0CFA0]"
                        }`}
                      >
                        <div className={`font-bold text-xs ${active ? "text-[#92400E]" : "text-[#151514]"}`}>
                          {opt.label}
                        </div>
                        <div className="text-[10px] text-[#78716C] mt-0.5">{opt.desc}</div>
                      </button>
                    );
                  })}
                </div>

                {/* 模型选择（CLI 模式）+ 补充要求 + 提交按钮 */}
                <div className="flex flex-col sm:flex-row gap-2">
                  {dispatchMode === "cli" && (
                    <select
                      value={settings.workBuddyCliModel || "default-model"}
                      onChange={(e) => updateSettings({ workBuddyCliModel: e.target.value })}
                      className="h-9 px-2.5 rounded-xl border border-[#E5E3DD] bg-white text-xs text-[#151514] focus:outline-none focus:border-[#E6B873] sm:w-44 shrink-0"
                      title="选择消耗 WorkBuddy 积分的模型"
                    >
                      {CLI_MODELS.map((m) => (
                        <option key={m.id} value={m.id}>
                          {m.label}
                        </option>
                      ))}
                    </select>
                  )}
                  <input
                    value={customNote}
                    onChange={(e) => setCustomNote(e.target.value)}
                    placeholder="可选：补充要求（如：同时输出汇报 PPTX 和 Word，重点突出实验探究课）"
                    className="flex-1 h-9 px-3 rounded-xl border border-[#E5E3DD] bg-white text-xs text-[#151514] placeholder:text-[#A8A29E] focus:outline-none focus:border-[#E6B873]"
                  />
                  <button
                    type="button"
                    disabled={Boolean(dispatchingTarget) || Boolean(busyAction)}
                    onClick={() =>
                      runAction("dispatch", async () => {
                        await onDispatchTask(selectedTarget, customNote.trim() || undefined);
                        setCustomNote("");
                      })
                    }
                    className="liquid-btn-sky inline-flex items-center justify-center gap-1.5 h-9 px-4 rounded-full text-xs font-semibold disabled:opacity-50 shrink-0"
                  >
                    {dispatchingTarget || busyAction === "dispatch" ? (
                      <Loader2 className="w-3.5 h-3.5 animate-spin" />
                    ) : (
                      <Sparkles className="w-3.5 h-3.5" />
                    )}
                    提交真实生成
                  </button>
                </div>
              </div>

              {/* 实时派发任务追踪 */}
              {jobs.length > 0 && (
                <div className="space-y-2">
                  <div className="font-bold text-[#151514]">最近真实生成记录</div>
                  <div className="space-y-2">
                    {jobs.slice(0, 5).map((job) => {
                      const isWaiting =
                        job.status === "pending" || job.status === "dispatched" || job.status === "running";
                      const logExpanded = expandedJobLogId === job.id || isWaiting;
                      return (
                        <div
                          key={job.id}
                          className={`p-3 rounded-2xl border space-y-2 ${
                            job.status === "completed"
                              ? "border-[#A7F3D0] bg-[#ECFDF5]/50"
                              : job.status === "failed"
                              ? "border-[#FECACA] bg-[#FEF2F2]/50"
                              : "border-[#F5D7A4] bg-[#FFF9EE]/70"
                          }`}
                        >
                          <div className="flex flex-wrap items-center justify-between gap-2">
                            <div className="flex items-start gap-2.5 min-w-0 flex-1">
                              {isWaiting ? (
                                <Loader2 className="w-4 h-4 text-[#C97A16] animate-spin shrink-0 mt-0.5" />
                              ) : job.status === "completed" ? (
                                <CheckCircle2 className="w-4 h-4 text-[#10B981] shrink-0 mt-0.5" />
                              ) : (
                                <AlertTriangle className="w-4 h-4 text-[#B91C1C] shrink-0 mt-0.5" />
                              )}
                              <div className="min-w-0 flex-1">
                                <div className="flex items-center gap-2 flex-wrap">
                                  <span className="font-bold text-[#151514] truncate">{job.projectName}</span>
                                  <span className="text-[10px] px-2 py-0.5 rounded-full bg-white border border-[#E8E6E1] text-[#52524E]">
                                    {job.target === "proposal"
                                      ? "研学方案"
                                      : job.target === "all"
                                      ? "全套方案+手册"
                                      : "研学手册"}
                                  </span>
                                  <span className="text-[10px] text-[#8C8A84]">
                                    {new Date(job.createdAt).toLocaleTimeString("zh-CN")}
                                  </span>
                                </div>
                                <div className="text-[11px] text-[#52524E] mt-0.5 break-words">{job.detail}</div>
                              </div>
                            </div>

                            <div className="flex items-center gap-1.5 shrink-0">
                              {job.mode === "enterprise_wma" && job.sessionId && (
                                <button
                                  type="button"
                                  disabled={Boolean(busyAction)}
                                  onClick={() =>
                                    runAction(`sync_${job.id}`, () =>
                                      onSyncSession(job.sessionId!, job.id, job.target)
                                    )
                                  }
                                  className="liquid-btn-pink-accent inline-flex items-center gap-1 px-2.5 py-1 rounded-full text-[11px] font-semibold"
                                >
                                  <RefreshCw
                                    className={`w-3 h-3 ${busyAction === `sync_${job.id}` ? "animate-spin" : ""}`}
                                  />
                                  拉取产物
                                </button>
                              )}
                              {job.cliLog && (
                                <button
                                  type="button"
                                  onClick={() =>
                                    setExpandedJobLogId(expandedJobLogId === job.id ? null : job.id)
                                  }
                                  className="liquid-btn-ghost inline-flex items-center gap-0.5 px-2.5 py-1 rounded-full text-[11px] font-semibold"
                                >
                                  日志
                                  {logExpanded ? (
                                    <ChevronUp className="w-3 h-3" />
                                  ) : (
                                    <ChevronDown className="w-3 h-3" />
                                  )}
                                </button>
                              )}
                              <button
                                type="button"
                                onClick={() => runAction(`del_${job.id}`, () => onCancelJob(job.id))}
                                className="p-1.5 rounded-full bg-white border border-[#E8E6E1] text-[#A8A29E] hover:text-[#B91C1C] hover:border-[#FECACA] hover:bg-[#FEF2F2]"
                                title="移除记录"
                              >
                                <Trash2 className="w-3 h-3" />
                              </button>
                            </div>
                          </div>

                          {logExpanded && job.cliLog && (
                            <pre className="p-3 rounded-xl bg-[#FAF6EE] border border-[#E8DFD1] text-[#3F3A34] font-mono text-[10.5px] leading-relaxed whitespace-pre-wrap overflow-x-auto max-h-44 overflow-y-auto">
                              {job.cliLog}
                            </pre>
                          )}
                        </div>
                      );
                    })}
                  </div>
                </div>
              )}

              {/* 已接收的 WorkBuddy 真实产物收件箱 */}
              <div className="space-y-2.5">
                <div className="flex items-center justify-between">
                  <span className="font-bold text-[#151514] flex items-center gap-1.5">
                    <FolderSync className="w-3.5 h-3.5 text-[#C97A16]" />
                    已生成的真实文档（{snapshot?.artifacts.length || 0}）
                  </span>
                  <button
                    disabled={Boolean(busyAction)}
                    onClick={() => runAction("ref", onRefreshSync)}
                    className="liquid-btn-ghost inline-flex items-center gap-1 px-3 py-1 rounded-full text-xs font-semibold"
                  >
                    <RefreshCw className={`w-3 h-3 text-[#52524E] ${busyAction === "ref" ? "animate-spin" : ""}`} />
                    刷新列表
                  </button>
                </div>

                {!snapshot || snapshot.artifacts.length === 0 ? (
                  <div className="py-10 text-center rounded-2xl border border-dashed border-[#DDDAD4] bg-[#FAF8F4] space-y-2">
                    <p className="font-bold text-[#151514]">暂未生成文档</p>
                    <p className="text-[11px] text-[#78716C] max-w-md mx-auto">
                      先在电脑终端运行一次 <code className="px-1.5 py-0.5 rounded bg-white border border-[#E8E6E1] font-mono text-[#B45309]">codebuddy</code> 用您的 WorkBuddy 同账号登录（共享积分），然后点击上方「提交真实生成」即可直接产出并渲染！
                    </p>
                  </div>
                ) : (
                  <div className="space-y-2">
                    {snapshot.artifacts.map((art) => {
                      const meta = targetMeta(art.target);
                      return (
                        <div
                          key={art.id}
                          className="p-3.5 rounded-2xl border border-[#E8E6E1] bg-white hover:border-[#F0CFA0] hover:bg-[#FDFBF7] transition-all flex flex-wrap items-center justify-between gap-3"
                        >
                          <div className="space-y-1 min-w-0 flex-1">
                            <div className="flex items-center gap-2 flex-wrap">
                              <span className="font-bold text-[#151514] truncate">{art.fileName}</span>
                              <span className={`text-[10px] px-2 py-0.5 rounded-full font-semibold ${meta.cls}`}>
                                {meta.label}
                              </span>
                              <span className="text-[10px] uppercase px-1.5 py-0.5 rounded bg-[#F7F7F5] border border-[#E8E6E1] text-[#52524E] font-mono">
                                {art.format}
                              </span>
                            </div>
                            <div className="text-[11px] text-[#78716C]">
                              {(art.sizeBytes / 1024).toFixed(1)} KB · 更新于{" "}
                              {new Date(art.updatedAt).toLocaleString("zh-CN")}
                              {art.slides ? ` · 共 ${art.slides.length} 页幻灯片` : ""}
                              {art.sections && !art.slides ? ` · 解析为 ${art.sections.length} 个章节` : ""}
                            </div>
                          </div>

                          <div className="flex items-center gap-1.5 shrink-0">
                            <button
                              onClick={() => {
                                onOpenArtifactInStep(art, meta.step);
                                onClose();
                              }}
                              className="liquid-btn-sky inline-flex items-center gap-1 px-3 py-1.5 rounded-full font-semibold"
                            >
                              <ExternalLink className="w-3.5 h-3.5" />
                              在画布查看
                            </button>
                            <a
                              href={`${art.fileUrl}&download=1`}
                              className="liquid-btn-ghost p-1.5 rounded-full text-[#52524E]"
                              title="下载原文件"
                            >
                              <Download className="w-3.5 h-3.5" />
                            </a>
                            <button
                              onClick={() => onRemoveArtifact(art.fileName)}
                              className="p-1.5 rounded-full border border-[#E8E6E1] bg-white text-[#A8A29E] hover:text-[#B91C1C] hover:border-[#FECACA] hover:bg-[#FEF2F2] transition-colors"
                              title="删除"
                            >
                              <Trash2 className="w-3.5 h-3.5" />
                            </button>
                          </div>
                        </div>
                      );
                    })}
                  </div>
                )}
              </div>
            </>
          )}

          {/* ==================== Tab 2: CLI 直连（主用）& 其他通道配置 ==================== */}
          {tab === "enterprise" && (
            <div className="space-y-4">
              {/* 主卡片：CodeBuddy / WorkBuddy CLI 本机直连 */}
              <div className="p-4 rounded-2xl border border-[#F5D7A4] bg-[#FAF8F4] space-y-4">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div>
                    <div className="font-bold text-[#151514] text-sm flex items-center gap-1.5">
                      <Cpu className="w-4 h-4 text-[#C97A16]" />
                      CodeBuddy / WorkBuddy CLI 本机直连（共享 WorkBuddy 积分 · 推荐）
                    </div>
                    <div className="text-[11px] text-[#78716C] mt-0.5">
                      无需企业 ID 或 API Key，直接复用本机登录态，消耗您 WorkBuddy 账号内的全部积分实打实生成
                    </div>
                  </div>
                  {dispatchMode !== "cli" ? (
                    <button
                      type="button"
                      onClick={() => updateSettings({ workBuddyDispatchMode: "cli" })}
                      className="liquid-btn-sky px-3 py-1 rounded-full text-[11px] font-semibold"
                    >
                      设为主用通道
                    </button>
                  ) : (
                    <span className="text-[10px] px-2.5 py-1 rounded-full bg-[#FFF9EE] border border-[#F5D7A4] text-[#B45309] font-bold">
                      当前主用通道
                    </span>
                  )}
                </div>

                {/* 本机检测状态与登录指引 */}
                <div
                  className={`p-3.5 rounded-xl border text-[11px] space-y-1.5 ${
                    cliStatus?.available
                      ? "bg-[#ECFDF5] border-[#A7F3D0] text-[#065F46]"
                      : "bg-[#FFF9EE] border-[#F5D7A4] text-[#92400E]"
                  }`}
                >
                  <div className="font-bold flex items-center gap-1.5">
                    {cliStatus?.available ? (
                      <>
                        <CheckCircle2 className="w-3.5 h-3.5 text-emerald-600 shrink-0" strokeWidth={2} aria-hidden="true" />
                        <span>
                          已检测到本机 CLI：{cliStatus.detectedCommand}
                          {cliStatus.version ? `（v${cliStatus.version}）` : ""}
                        </span>
                      </>
                    ) : (
                      <>
                        <AlertTriangle className="w-3.5 h-3.5 text-amber-600 shrink-0" strokeWidth={2} aria-hidden="true" />
                        <span>未检测到 codebuddy 命令，请先运行 npm install -g @tencent-ai/codebuddy-code</span>
                      </>
                    )}
                  </div>
                  <div className="leading-relaxed">
                    <strong>首次使用只需 1 步登录</strong>：打开 Mac「终端」输入{" "}
                    <code className="px-1.5 py-0.5 rounded bg-white border border-[#E8E6E1] font-mono text-[#B45309] font-semibold">
                      codebuddy
                    </code>{" "}
                    回车，按提示用您的 <strong>WorkBuddy 同账号</strong>扫码/登录后退出即可（之后永久免登），然后点下方「检测 CLI 登录态」。
                  </div>
                </div>

                {/* CLI 模型与高级参数 */}
                <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                  <label className="space-y-1 block">
                    <span className="font-semibold text-[#52524E]">指定模型</span>
                    <select
                      value={settings.workBuddyCliModel || "default-model"}
                      onChange={(e) =>
                        updateSettings({
                          workBuddyCliModel: e.target.value,
                          workBuddyDispatchMode: "cli",
                        })
                      }
                      className="w-full h-9 px-2.5 rounded-xl border border-[#E5E3DD] bg-white text-xs text-[#151514] focus:outline-none focus:border-[#E6B873]"
                    >
                      {CLI_MODELS.map((m) => (
                        <option key={m.id} value={m.id}>
                          {m.label}
                        </option>
                      ))}
                    </select>
                  </label>
                  <label className="space-y-1 block">
                    <span className="font-semibold text-[#52524E]">CLI 命令名/路径</span>
                    <input
                      value={settings.workBuddyCliCommand || "codebuddy"}
                      onChange={(e) =>
                        updateSettings({
                          workBuddyCliCommand: e.target.value,
                          workBuddyDispatchMode: "cli",
                        })
                      }
                      className="w-full h-9 px-3 rounded-xl border border-[#E5E3DD] bg-white text-xs font-mono text-[#151514] focus:outline-none focus:border-[#E6B873]"
                    />
                  </label>
                  <label className="space-y-1 block">
                    <span className="font-semibold text-[#52524E]">执行参数模板</span>
                    <input
                      value={settings.workBuddyCliArgsTemplate || "-p {{prompt}} -y"}
                      onChange={(e) => updateSettings({ workBuddyCliArgsTemplate: e.target.value })}
                      className="w-full h-9 px-3 rounded-xl border border-[#E5E3DD] bg-white text-xs font-mono text-[#151514] focus:outline-none focus:border-[#E6B873]"
                    />
                  </label>
                </div>

                <div className="flex flex-wrap items-center justify-between gap-2">
                  <button
                    type="button"
                    disabled={testingCli}
                    onClick={handleTestCli}
                    className="liquid-btn-sky inline-flex items-center gap-1.5 px-4 py-2 rounded-full text-xs font-semibold disabled:opacity-50"
                  >
                    {testingCli ? (
                      <Loader2 className="w-3.5 h-3.5 animate-spin" />
                    ) : (
                      <Plug className="w-3.5 h-3.5" />
                    )}
                    检测 CLI 登录态 & 连通性
                  </button>

                  <button
                    type="button"
                    onClick={() => setTab("dispatch")}
                    className="text-xs font-semibold text-[#B45309] hover:text-[#92400E] hover:underline"
                  >
                    返回提交当前项目真实生成 →
                  </button>
                </div>

                {cliTestResult && (
                  <div
                    className={`p-3 rounded-xl border text-[11px] space-y-1 ${
                      cliTestResult.ok
                        ? "bg-[#ECFDF5] border-[#A7F3D0] text-[#065F46]"
                        : "bg-[#FEF2F2] border-[#FECACA] text-[#B91C1C]"
                    }`}
                  >
                    <div className="font-semibold break-words">{cliTestResult.message}</div>
                    {cliTestResult.output && !cliTestResult.ok && (
                      <pre className="p-2 rounded bg-white/80 font-mono text-[10px] whitespace-pre-wrap overflow-x-auto max-h-28">
                        {cliTestResult.output}
                      </pre>
                    )}
                  </div>
                )}
              </div>

              {/* 可折叠其他通道：企业版 WMA / 本地 /loop / 自定义 Webhook */}
              <div className="rounded-2xl border border-[#E8E6E1] bg-[#FAF8F4] overflow-hidden">
                <button
                  type="button"
                  onClick={() => setShowOtherModes((v) => !v)}
                  className="w-full px-4 py-2.5 flex items-center justify-between text-xs font-semibold text-[#52524E] hover:text-[#151514]"
                >
                  <span>其他可选通道（WorkBuddy 企业版 WMA OpenAPI / 本地 `/loop` / 自定义 Webhook）</span>
                  {showOtherModes ? <ChevronUp className="w-4 h-4" /> : <ChevronDown className="w-4 h-4" />}
                </button>
                {showOtherModes && (
                  <div className="px-4 pb-4 pt-2 space-y-3 border-t border-[#EFECE6]">
                    <div className="grid grid-cols-1 sm:grid-cols-3 gap-2">
                      {[
                        { id: "enterprise_wma" as const, label: "企业版 WMA OpenAPI", icon: <Building2 className="w-3.5 h-3.5" /> },
                        { id: "task_queue" as const, label: "本地任务队列 + /loop", icon: <Radio className="w-3.5 h-3.5" /> },
                        { id: "webhook" as const, label: "自定义 Webhook", icon: <Webhook className="w-3.5 h-3.5" /> },
                      ].map((m) => (
                        <button
                          key={m.id}
                          type="button"
                          onClick={() => updateSettings({ workBuddyDispatchMode: m.id })}
                          className={`p-2.5 rounded-xl border flex items-center gap-2 text-left transition-all ${
                            dispatchMode === m.id
                              ? "border-[#E6B873] bg-[#FFF9EE] text-[#92400E] font-semibold"
                              : "border-[#E8E6E1] bg-white text-[#52524E] hover:border-[#F0CFA0]"
                          }`}
                        >
                          {m.icon}
                          <span>{m.label}</span>
                        </button>
                      ))}
                    </div>

                    {dispatchMode === "enterprise_wma" && (
                      <div className="p-3 rounded-xl bg-white border border-[#E8E6E1] space-y-3">
                        <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
                          <input
                            value={settings.wmaBaseUrl || ""}
                            onChange={(e) => updateSettings({ wmaBaseUrl: e.target.value })}
                            placeholder={envStatus?.baseUrlPreview || "企业版 API 域名（https://...）"}
                            className="h-8 px-2.5 rounded-lg border border-[#E5E3DD] text-xs font-mono text-[#151514] focus:outline-none focus:border-[#E6B873] sm:col-span-2"
                          />
                          <input
                            value={settings.wmaEnterpriseId || ""}
                            onChange={(e) => updateSettings({ wmaEnterpriseId: e.target.value })}
                            placeholder={envStatus?.enterpriseIdPreview || "企业 ID (enterpriseId)"}
                            className="h-8 px-2.5 rounded-lg border border-[#E5E3DD] text-xs font-mono text-[#151514] focus:outline-none focus:border-[#E6B873]"
                          />
                          <input
                            value={settings.wmaAgentId || ""}
                            onChange={(e) => updateSettings({ wmaAgentId: e.target.value })}
                            placeholder={envStatus?.agentIdPreview || "智能体 ID (agentId)"}
                            className="h-8 px-2.5 rounded-lg border border-[#E5E3DD] text-xs font-mono text-[#151514] focus:outline-none focus:border-[#E6B873]"
                          />
                          <div className="relative">
                            <input
                              type={showApiKey ? "text" : "password"}
                              value={settings.wmaApiKey || ""}
                              onChange={(e) => updateSettings({ wmaApiKey: e.target.value })}
                              placeholder={envStatus?.keyPrefixPreview || "鉴权 Key (pt_xxx / ck_xxx)"}
                              className="w-full h-8 pl-2.5 pr-8 rounded-lg border border-[#E5E3DD] text-xs font-mono text-[#151514] focus:outline-none focus:border-[#E6B873]"
                            />
                            <button
                              type="button"
                              onClick={() => setShowApiKey((v) => !v)}
                              className="absolute right-2 top-1/2 -translate-y-1/2 text-[#A8A29E] hover:text-[#151514]"
                            >
                              {showApiKey ? <EyeOff className="w-3.5 h-3.5" /> : <Eye className="w-3.5 h-3.5" />}
                            </button>
                          </div>
                          <select
                            value={settings.wmaChatProtocol || "auto"}
                            onChange={(e) =>
                              updateSettings({ wmaChatProtocol: e.target.value as WorkBuddyWmaChatProtocol })
                            }
                            className="h-8 px-2 rounded-lg border border-[#E5E3DD] text-xs bg-white text-[#151514] focus:outline-none focus:border-[#E6B873]"
                          >
                            <option value="auto">协议：自动适配</option>
                            <option value="openai_chat">OpenAI 兼容</option>
                            <option value="wma_messages">WMA 原生</option>
                          </select>
                        </div>
                        <button
                          type="button"
                          disabled={testingWma}
                          onClick={handleTestWma}
                          className="liquid-btn-sky inline-flex items-center gap-1 px-3.5 py-1.5 rounded-full text-[11px] font-semibold disabled:opacity-50"
                        >
                          {testingWma ? <Loader2 className="w-3 h-3 animate-spin" /> : <Plug className="w-3 h-3" />}
                          测试企业版 WMA 连接
                        </button>
                        {wmaTestResult && (
                          <div
                            className={`p-2 rounded-lg text-[11px] ${
                              wmaTestResult.ok ? "bg-[#ECFDF5] text-[#047857]" : "bg-[#FEF2F2] text-[#B91C1C]"
                            }`}
                          >
                            {wmaTestResult.message}
                          </div>
                        )}
                      </div>
                    )}

                    {dispatchMode === "task_queue" && (
                      <div className="space-y-1.5">
                        <div className="flex items-center justify-between">
                          <span className="font-semibold text-[#52524E]">WorkBuddy `/loop` 监听指令</span>
                          <button
                            type="button"
                            onClick={() => copyText("loop_alt", loopCommand)}
                            className="text-[#B45309] hover:underline font-semibold"
                          >
                            {copiedKey === "loop_alt" ? "已复制" : "复制"}
                          </button>
                        </div>
                        <pre className="p-3 rounded-xl bg-[#FAF6EE] border border-[#E8DFD1] text-[#3F3A34] font-mono text-[10.5px] whitespace-pre-wrap break-all">
                          {loopCommand}
                        </pre>
                      </div>
                    )}

                    {dispatchMode === "webhook" && (
                      <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
                        <input
                          value={settings.workBuddyWebhookUrl || ""}
                          onChange={(e) => updateSettings({ workBuddyWebhookUrl: e.target.value })}
                          placeholder="自定义触发 Webhook URL"
                          className="h-8 px-2.5 rounded-lg border border-[#E5E3DD] bg-white text-xs font-mono text-[#151514] focus:outline-none focus:border-[#E6B873]"
                        />
                        <input
                          type="password"
                          value={settings.workBuddyWebhookToken || ""}
                          onChange={(e) => updateSettings({ workBuddyWebhookToken: e.target.value })}
                          placeholder="可选 Token"
                          className="h-8 px-2.5 rounded-lg border border-[#E5E3DD] bg-white text-xs font-mono text-[#151514] focus:outline-none focus:border-[#E6B873]"
                        />
                      </div>
                    )}
                  </div>
                )}
              </div>
            </div>
          )}

          {/* ==================== Tab 3: 标准 MCP / Skill / 回调 Webhook ==================== */}
          {tab === "mcp" && (
            <div className="space-y-4">
              <div className="space-y-2">
                <div className="flex items-center justify-between gap-2">
                  <div>
                    <div className="font-bold text-[#151514]">
                      1. 自定义 MCP 连接器配置（WorkBuddy「连接器 → 自定义连接器 / mcp.json」）
                    </div>
                    <div className="text-[11px] text-[#78716C]">
                      内置 6 个工具：拉取待办任务、读取项目上下文、推送方案、推送手册、标记任务完成、查看收件箱
                    </div>
                  </div>
                  <button
                    onClick={() => copyText("mcp", mcpConfigJson)}
                    className="liquid-btn-sky inline-flex items-center gap-1 px-3 py-1.5 rounded-full font-semibold shrink-0"
                  >
                    {copiedKey === "mcp" ? <Check className="w-3.5 h-3.5" /> : <Copy className="w-3.5 h-3.5" />}
                    {copiedKey === "mcp" ? "已复制 JSON" : "复制 MCP 配置"}
                  </button>
                </div>
                <pre className="p-3.5 rounded-2xl bg-[#FAF6EE] border border-[#E8DFD1] text-[#292524] font-mono text-[11px] overflow-x-auto">
                  {mcpConfigJson}
                </pre>
              </div>

              <div className="space-y-1.5">
                <div className="flex items-center justify-between">
                  <span className="font-bold text-[#151514]">
                    2. WorkBuddy 技能包（本地导入 SKILL.md）
                  </span>
                  <button
                    onClick={() => copyText("skill", skillFilePath)}
                    className="inline-flex items-center gap-1 text-[#B45309] hover:text-[#92400E] hover:underline font-semibold"
                  >
                    {copiedKey === "skill" ? <Check className="w-3.5 h-3.5" /> : <Copy className="w-3.5 h-3.5" />}
                    {copiedKey === "skill" ? "已复制" : "复制路径"}
                  </button>
                </div>
                <div className="p-2.5 rounded-xl bg-[#FAF8F4] border border-[#E8E6E1] font-mono text-[11px] text-[#52524E] break-all">
                  {skillFilePath}
                </div>
              </div>

              <div className="space-y-1.5">
                <div className="flex items-center justify-between">
                  <span className="font-bold text-[#151514]">
                    3. 网页端回传接收 Webhook
                  </span>
                  <button
                    onClick={() => copyText("webhook", webhookCurl)}
                    className="inline-flex items-center gap-1 text-[#B45309] hover:text-[#92400E] hover:underline font-semibold"
                  >
                    {copiedKey === "webhook" ? <Check className="w-3.5 h-3.5" /> : <Copy className="w-3.5 h-3.5" />}
                    {copiedKey === "webhook" ? "已复制" : "复制示例"}
                  </button>
                </div>
                <pre className="p-3 rounded-2xl bg-[#FAF6EE] border border-[#E8DFD1] text-[#292524] font-mono text-[11px] overflow-x-auto">
                  {webhookCurl}
                </pre>
              </div>
            </div>
          )}
        </div>
    </ModalShell>
  );
}

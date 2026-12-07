"use client";

import React, { useState } from "react";
import {
  CheckCircle2,
  AlertTriangle,
  Loader2,
  Copy,
  Check,
  Settings2,
  X,
  Zap,
  ChevronDown,
  RefreshCw,
} from "lucide-react";
import { WorkBuddyDispatchJob, WorkBuddyDispatchTarget } from "@/types/workbuddy";
import { SmoothCollapse } from "@/components/ui/SmoothCollapse";

interface WorkBuddyDispatchBannerProps {
  job: WorkBuddyDispatchJob;
  pendingTaskFilePath?: string;
  inboxDir?: string;
  onOpenConfig: () => void;
  onSyncSession?: (sessionId: string, jobId: string, target: WorkBuddyDispatchTarget) => Promise<void>;
  onCancelJob: (jobId: string) => void;
  onDismiss?: () => void;
}

export function buildWorkBuddyLoopCommand(pendingTaskFilePath: string, inboxDir: string): string {
  return `/loop 15s 检查待办任务单 ${pendingTaskFilePath}（或调用 MCP 工具 get_pending_workbuddy_task）。若 status 为 pending/dispatched，请读取任务书并按要求生成对应格式的《研学方案》或《研学手册》保存到 ${inboxDir}（或调用 push_study_tour_proposal / push_study_tour_handbook 推送），然后调用 complete_workbuddy_task 标记完成；若无新待办则直接回复 NO_PENDING_TASK。`;
}

export function WorkBuddyDispatchBanner({
  job,
  pendingTaskFilePath = "workbuddy-sync/tasks/pending-task.json",
  inboxDir = "workbuddy-sync/inbox",
  onOpenConfig,
  onSyncSession,
  onCancelJob,
  onDismiss,
}: WorkBuddyDispatchBannerProps) {
  const [copiedKey, setCopiedKey] = useState<string | null>(null);
  const [showLog, setShowLog] = useState(
    (job.mode === "enterprise_wma" || job.mode === "cli") &&
      (job.status === "failed" || job.status === "running")
  );
  const [syncing, setSyncing] = useState(false);

  const isWaiting = job.status === "pending" || job.status === "dispatched" || job.status === "running";
  const isCompleted = job.status === "completed";
  const isFailed = job.status === "failed";

  const copyText = async (key: string, text: string) => {
    try {
      await navigator.clipboard.writeText(text);
      setCopiedKey(key);
      setTimeout(() => setCopiedKey((cur) => (cur === key ? null : cur)), 2000);
    } catch {
      // ignore clipboard errors
    }
  };

  const modeLabel =
    job.mode === "cli"
      ? "CodeBuddy / WorkBuddy CLI（共享积分）"
      : job.mode === "enterprise_wma"
      ? "WorkBuddy 企业版 WMA"
      : job.mode === "webhook"
      ? "Webhook / API 触发"
      : "任务队列 + /loop 自动监听";

  const statusText =
    job.status === "pending"
      ? "已提交给 WorkBuddy，等待接单生成..."
      : job.status === "dispatched"
      ? "已派发至 WorkBuddy，等待生成文件回传..."
      : job.status === "running"
      ? job.mode === "cli"
        ? "CodeBuddy / WorkBuddy 正在消耗共享积分真实生成中..."
        : job.mode === "enterprise_wma"
        ? "WorkBuddy 企业版云端智能体正在真实生成中..."
        : "WorkBuddy 正在后台生成中..."
      : job.status === "completed"
      ? "WorkBuddy 已真实生成完成并在本页回显"
      : "WorkBuddy 真实调用未成功";

  const borderCls = isCompleted
    ? "border-[#A7F3D0] bg-[#ECFDF5]/60"
    : isFailed
    ? "border-[#FECACA] bg-[#FEF2F2]/60"
    : "border-[#F5D7A4] bg-[#FFF9EE]/80";

  const handleManualSync = async () => {
    if (!onSyncSession || !job.sessionId) return;
    setSyncing(true);
    try {
      await onSyncSession(job.sessionId, job.id, job.target);
    } finally {
      setSyncing(false);
    }
  };

  return (
    <div className={`rounded-2xl border p-4 shadow-xs transition-all ${borderCls}`}>
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div className="flex items-start gap-3 min-w-0 flex-1">
          <div
            className={`w-9 h-9 rounded-xl flex items-center justify-center shrink-0 mt-0.5 ${
              isCompleted
                ? "bg-[#ECFDF5] text-[#047857] border border-[#A7F3D0]"
                : isFailed
                ? "bg-[#FEF2F2] text-[#B91C1C] border border-[#FECACA]"
                : "bg-[#FFF9EE] text-[#C97A16] border border-[#F5D7A4]"
            }`}
          >
            {isWaiting ? (
              <Loader2 className="w-4 h-4 animate-spin" />
            ) : isCompleted ? (
              <CheckCircle2 className="w-4 h-4" />
            ) : (
              <AlertTriangle className="w-4 h-4" />
            )}
          </div>

          <div className="space-y-1 min-w-0 flex-1">
            <div className="flex flex-wrap items-center gap-2">
              <span className="text-xs font-bold text-[#151514]">{statusText}</span>
              <span className="inline-flex items-center gap-1 text-[10px] px-2 py-0.5 rounded-full bg-white border border-[#E8E6E1] text-[#52524E] font-medium">
                <Zap className="w-3 h-3 text-[#C97A16]" />
                {modeLabel}
              </span>
              {job.formats.map((fmt) => (
                <span
                  key={fmt}
                  className="text-[10px] uppercase px-1.5 py-0.5 rounded bg-white border border-[#E8E6E1] text-[#52524E] font-mono"
                >
                  .{fmt}
                </span>
              ))}
            </div>
            <p className="text-[11px] text-[#52524E] leading-relaxed break-words">{job.detail}</p>
            <div className="text-[10px] text-[#8C8A84] flex flex-wrap items-center gap-x-2 gap-y-0.5">
              <span>任务单：{job.id}</span>
              {job.sessionId && (
                <span className="font-mono text-[#B45309]">Session：{job.sessionId}</span>
              )}
              <span>提交于 {new Date(job.createdAt).toLocaleTimeString("zh-CN")}</span>
              {job.completedAt && (
                <span>完成于 {new Date(job.completedAt).toLocaleTimeString("zh-CN")}</span>
              )}
            </div>
          </div>
        </div>

        {/* 右侧快捷操作 */}
        <div className="flex flex-wrap items-center gap-1.5 shrink-0">
          {job.mode === "enterprise_wma" && job.sessionId && onSyncSession && (
            <button
              type="button"
              disabled={syncing}
              onClick={handleManualSync}
              className="liquid-btn-sky inline-flex items-center gap-1 px-3 py-1.5 rounded-full text-[11px] font-semibold disabled:opacity-50"
              title="立即调用企业版 Artifacts 接口拉取最新生成的文件"
            >
              <RefreshCw className={`w-3 h-3 ${syncing ? "animate-spin" : ""}`} />
              拉取最新产物
            </button>
          )}

          {isWaiting && job.mode === "task_queue" && (
            <>
              <button
                type="button"
                onClick={() =>
                  copyText("loop", buildWorkBuddyLoopCommand(pendingTaskFilePath, inboxDir))
                }
                className="liquid-btn-sky inline-flex items-center gap-1 px-3 py-1.5 rounded-full text-[11px] font-semibold"
                title="在 WorkBuddy 中发送一次即可开启全自动定时监听接单"
              >
                {copiedKey === "loop" ? <Check className="w-3 h-3" /> : <Copy className="w-3 h-3" />}
                {copiedKey === "loop" ? "已复制 /loop 指令" : "复制 /loop 自动监听"}
              </button>
              <button
                type="button"
                onClick={() => copyText("prompt", job.prompt)}
                className="liquid-btn-ghost inline-flex items-center gap-1 px-3 py-1.5 rounded-full text-[11px] font-semibold"
              >
                {copiedKey === "prompt" ? (
                  <Check className="w-3 h-3 text-[#10B981]" />
                ) : (
                  <Copy className="w-3 h-3 text-[#52524E]" />
                )}
                {copiedKey === "prompt" ? "已复制指令" : "复制本次指令"}
              </button>
            </>
          )}

          {job.cliLog && (
            <button
              type="button"
              aria-expanded={showLog}
              onClick={() => setShowLog((v) => !v)}
              className="liquid-btn-ghost inline-flex items-center gap-1 px-3 py-1.5 rounded-full text-[11px] font-semibold"
            >
              执行日志
              <ChevronDown
                className={`w-3 h-3 transition-transform duration-200 ease-[cubic-bezier(0.22,1,0.36,1)] ${
                  showLog ? "rotate-180" : "rotate-0"
                }`}
              />
            </button>
          )}

          <button
            type="button"
            onClick={onOpenConfig}
            className="liquid-btn-ghost inline-flex items-center gap-1 px-3 py-1.5 rounded-full text-[11px] font-semibold"
          >
            <Settings2 className="w-3 h-3 text-[#52524E]" />
            通道设置
          </button>

          {isWaiting ? (
            <button
              type="button"
              onClick={() => onCancelJob(job.id)}
              className="p-1.5 rounded-full bg-white border border-[#E8E6E1] text-[#A8A29E] hover:text-[#B91C1C] hover:border-[#FECACA] hover:bg-[#FEF2F2]"
              title="取消等待该任务"
            >
              <X className="w-3.5 h-3.5" />
            </button>
          ) : (
            onDismiss && (
              <button
                type="button"
                onClick={onDismiss}
                className="p-1.5 rounded-full bg-white border border-[#E8E6E1] text-[#A8A29E] hover:text-[#151514]"
                title="收起提示"
              >
                <X className="w-3.5 h-3.5" />
              </button>
            )
          )}
        </div>
      </div>

      <SmoothCollapse open={showLog && Boolean(job.cliLog)} durationMs={180} unmountWhenClosed>
        <pre className="mt-3 p-3.5 rounded-xl bg-[#FAF6EE] border border-[#E8DFD1] text-[#3F3A34] font-mono text-[11px] leading-relaxed whitespace-pre-wrap overflow-x-auto max-h-52 overflow-y-auto scroll-panel shadow-inner">
          {job.cliLog}
        </pre>
      </SmoothCollapse>
    </div>
  );
}

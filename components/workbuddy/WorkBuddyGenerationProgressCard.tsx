"use client";

import React from "react";
import { Loader2, Sparkles } from "lucide-react";
import { WorkBuddyDispatchJob } from "@/types/workbuddy";

export function extractWorkBuddyImageProgress(job?: WorkBuddyDispatchJob | null): {
  completed: number;
  total: number;
  latestLabel?: string;
} | null {
  if (!job) return null;

  const ready = (job.detail || "").match(/全套\s*(\d{1,3})\s*张(?:[^\n]{0,14}?)?配图(?:全部)?就绪/);
  if (ready) {
    const total = Number(ready[1]);
    return { completed: total, total, latestLabel: "配图已就绪，正在逐页排版渲染" };
  }

  const text = [job.detail, job.cliLog].filter(Boolean).join("\n");
  const regex = /(?:[（(]\s*)?(\d{1,3})\s*\/\s*(\d{1,3})(?:\s*[)）])?([^\n]*)/g;
  let match: RegExpExecArray | null;
  let best: { completed: number; total: number; latestLabel?: string } | null = null;
  while ((match = regex.exec(text))) {
    const before = text.slice(Math.max(0, match.index - 100), match.index);
    if (!/配图|生图|视觉/.test(before)) continue;
    const total = Number(match[2]);
    if (!Number.isFinite(total) || total <= 0) continue;
    const completed = Math.min(Number(match[1]), total);
    let latestLabel = (match[3] || "").trim();
    const latestMatch = latestLabel.match(/[（(]?最新[：:]([^)）]+)[)）]?/);
    if (latestMatch) latestLabel = latestMatch[1].trim();
    else latestLabel = latestLabel.replace(/^[：:\s]+/, "").trim();
    best = { completed, total, latestLabel: latestLabel || undefined };
  }
  return best;
}

export function WorkBuddyGenerationProgressCard({
  job,
  dispatching,
  documentTitle = "《研学旅行实施方案》",
  description = "CodeBuddy / WorkBuddy 正在逐页生成真实纪实配图，并同步编排完整演示方案",
}: {
  job?: WorkBuddyDispatchJob | null;
  dispatching: boolean;
  documentTitle?: string;
  description?: string;
}) {
  const progress = extractWorkBuddyImageProgress(job);
  const percent = progress ? Math.max(2, Math.round((progress.completed / progress.total) * 100)) : 0;
  const active = dispatching || job?.status === "pending" || job?.status === "dispatched" || job?.status === "running";
  const statusLine = progress?.latestLabel || job?.detail || "正在整理项目底稿并规划全页配图任务...";

  return (
    <div className="relative z-10 flex flex-col items-center text-center">
      <div className="relative w-14 h-14 flex items-center justify-center">
        <span className="absolute inset-0 rounded-2xl bg-[#F5D7A4]/45 animate-ping" />
        <div className="relative w-12 h-12 rounded-2xl bg-[#FFF9EE] border border-[#F5D7A4] text-[#C97A16] flex items-center justify-center shadow-sm">
          <Loader2 className="w-6 h-6 animate-spin" />
        </div>
      </div>

      <div className="mt-4 space-y-1.5 max-w-xl">
        <h3 className="text-base font-extrabold text-[#151514]">正在生成{documentTitle}</h3>
        <p className="text-xs text-[#52524E] leading-relaxed">
          {description}
        </p>
      </div>

      <div className="mt-6 w-full max-w-xl rounded-[24px] border border-[#F5D7A4] bg-[#FFF9EE]/78 px-5 py-4 shadow-[inset_0_1px_0_rgba(255,255,255,0.72)]">
        <div className="flex flex-wrap items-end justify-between gap-2">
          <div className="text-left">
            <div className="text-[11px] font-bold tracking-[0.12em] text-[#B45309] uppercase">高清场景配图</div>
            <div className="mt-1 text-[11px] text-[#8C8A84]">
              {progress ? "真实生成张数实时同步" : active ? "正在统计本次生成总张数..." : "等待生成任务启动..."}
            </div>
          </div>
          <div className="flex items-baseline gap-1 font-black text-[#151514] tabular-nums">
            {progress ? (
              <span key={progress.completed} className="progress-count-pop inline-block text-[28px] leading-none text-[#B85A2B]">
                {progress.completed}
              </span>
            ) : (
              <span className="inline-block text-[28px] leading-none text-[#B85A2B] animate-pulse">—</span>
            )}
            <span className="text-[15px] text-[#A8A49B]">/</span>
            <span className="text-[20px] leading-none">{progress?.total ?? "—"}</span>
            <span className="ml-1 text-[11px] font-semibold text-[#8C8A84]">张</span>
          </div>
        </div>

        <div className="relative mt-4 h-3 overflow-hidden rounded-full bg-white border border-[#F1D6A8] shadow-inner">
          {progress ? (
            <div
              className="progress-fill-shine relative h-full rounded-full bg-gradient-to-r from-[#E8A34D] via-[#C9742D] to-[#B85A2B] transition-[width] duration-700 ease-[cubic-bezier(0.22,1,0.36,1)]"
              style={{ width: `${percent}%` }}
            />
          ) : (
            <div className="progress-indeterminate absolute inset-y-0 w-[38%] rounded-full bg-gradient-to-r from-[#E8A34D] via-[#C9742D] to-[#B85A2B]" />
          )}
        </div>

        <div className="mt-3 flex items-center justify-between gap-3 text-left">
          <div className="min-w-0 flex-1 truncate text-[11px] font-medium text-[#52524E]" title={statusLine}>
            {statusLine}
          </div>
          {progress && (
            <div className="shrink-0 rounded-full bg-white px-2 py-0.5 text-[10px] font-bold text-[#B45309] border border-[#F5D7A4] tabular-nums">
              {percent}%
            </div>
          )}
        </div>
      </div>

      <div className="mt-5 inline-flex items-center gap-2 rounded-full bg-[#F7F7F5] border border-[#E8E6E1] px-3.5 py-2 text-[11px] text-[#8C8A84]">
        <Sparkles className="w-3.5 h-3.5 text-[#C97A16]" />
        生成完成后会自动刷新右侧演播厅，可展开上方「执行日志」查看细节
      </div>
    </div>
  );
}

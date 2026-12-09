"use client";

import React from "react";
import { Loader2, Sparkles } from "lucide-react";
import { WorkBuddyDispatchJob } from "@/types/workbuddy";
import { PaperShaderCanvas } from "@/components/ui/paper-shader-canvas";
import { BorderTrail } from "@/components/ui/border-trail";
import { TextShimmer } from "@/components/ui/text-shimmer";
import { SlidingNumber } from "@/components/ui/sliding-number";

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
  const active =
    dispatching ||
    job?.status === "pending" ||
    job?.status === "dispatched" ||
    job?.status === "running";
  const statusLine = progress?.latestLabel || job?.detail || "正在整理项目底稿并规划全页配图任务...";

  return (
    <div className="relative z-10 flex flex-col items-center text-center">
      <div className="relative w-14 h-14 flex items-center justify-center">
        {active && (
          <span className="absolute inset-0 rounded-2xl bg-accent-border/45 animate-ping motion-reduce:hidden" />
        )}
        <div className="relative w-12 h-12 rounded-2xl bg-accent border border-accent-border text-accent-foreground flex items-center justify-center shadow-xs">
          <Loader2 className="w-6 h-6 animate-spin" strokeWidth={1.75} aria-hidden="true" />
        </div>
      </div>

      <div className="mt-4 space-y-1.5 max-w-xl">
        <h3 className="text-base font-extrabold text-foreground">
          {active ? (
            <TextShimmer tone="ink" duration={2.4}>
              正在生成{documentTitle}
            </TextShimmer>
          ) : (
            <>正在生成{documentTitle}</>
          )}
        </h3>
        <p className="text-xs text-[#52524E] leading-relaxed">{description}</p>
      </div>

      {/* Paper Shaders 暖金微光底纹 + motion-primitives BorderTrail & SlidingNumber */}
      <div className="relative mt-6 w-full max-w-xl overflow-hidden rounded-[24px] border border-accent-border bg-accent/80 px-5 py-4 shadow-[inset_0_1px_0_rgba(255,255,255,0.75)]">
        <div className="pointer-events-none absolute inset-0 opacity-65">
          <PaperShaderCanvas preset="progress" speed={active ? 0.55 : 0} grain={0.022} />
        </div>
        <BorderTrail active={active} duration={3.6} borderWidth={1.5} />

        <div className="relative z-10 flex flex-wrap items-end justify-between gap-2">
          <div className="text-left">
            <div className="text-[11px] font-bold tracking-[0.12em] text-accent-foreground uppercase">
              高清场景配图
            </div>
            <div className="mt-1 text-[11px] text-[#78716C]">
              {progress
                ? "真实生成张数实时同步"
                : active
                ? "正在统计本次生成总张数..."
                : "等待生成任务启动..."}
            </div>
          </div>
          <div className="flex items-baseline gap-1 font-black text-foreground tabular-nums">
            {progress ? (
              <SlidingNumber
                value={progress.completed}
                className="text-[28px] leading-none text-primary"
              />
            ) : (
              <span className="inline-block text-[28px] leading-none text-primary animate-pulse">
                —
              </span>
            )}
            <span className="text-[15px] text-[#A8A49B]">/</span>
            <span className="text-[20px] leading-none">
              {progress ? <SlidingNumber value={progress.total} /> : "—"}
            </span>
            <span className="ml-1 text-[11px] font-semibold text-muted-foreground">张</span>
          </div>
        </div>

        <div className="relative z-10 mt-4 h-3 overflow-hidden rounded-full bg-white/95 border border-accent-border shadow-inner">
          {progress ? (
            <div
              className="progress-fill-shine relative h-full rounded-full bg-gradient-to-r from-[#E8A34D] via-[#C9742D] to-[#B85A2B] transition-[width] duration-700 ease-[cubic-bezier(0.22,1,0.36,1)]"
              style={{ width: `${percent}%` }}
            />
          ) : (
            <div className="progress-indeterminate absolute inset-y-0 w-[38%] rounded-full bg-gradient-to-r from-[#E8A34D] via-[#C9742D] to-[#B85A2B]" />
          )}
        </div>

        <div className="relative z-10 mt-3 flex items-center justify-between gap-3 text-left">
          <div
            className="min-w-0 flex-1 truncate text-[11px] font-medium text-[#52524E]"
            title={statusLine}
          >
            {statusLine}
          </div>
          {progress && (
            <div className="shrink-0 rounded-full bg-white/95 px-2 py-0.5 text-[10px] font-bold text-accent-foreground border border-accent-border tabular-nums">
              <SlidingNumber value={percent} suffix="%" />
            </div>
          )}
        </div>
      </div>

      <div className="mt-5 inline-flex items-center gap-2 rounded-full bg-secondary border border-border px-3.5 py-2 text-[11px] text-muted-foreground">
        <Sparkles className="w-3.5 h-3.5 text-accent-foreground" strokeWidth={1.75} aria-hidden="true" />
        生成完成后会自动刷新右侧演播厅，可展开上方「执行日志」查看细节
      </div>
    </div>
  );
}

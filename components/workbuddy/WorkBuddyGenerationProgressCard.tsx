"use client";

import React, { useRef } from "react";
import { Check, CheckCircle2, Code2, FileOutput, ImageIcon, Loader2, Sparkles } from "lucide-react";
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

type PipelineStageId = "images" | "layout" | "render" | "postprocess";

interface PipelineSnapshot {
  stage: PipelineStageId;
  stageIndex: number; // 0..3
  imagesDone: boolean;
  pureVectorOrFallback: boolean;
  stepCount: number | null;
  streamedChars: number | null;
  stageTitle: string;
  stageSubtitle: string;
  liveActionText: string;
  recentLogs: string[];
}

function extractPipelineSnapshot(
  job: WorkBuddyDispatchJob | null | undefined,
  imgProgress: { completed: number; total: number; latestLabel?: string } | null
): PipelineSnapshot {
  const detail = (job?.detail || "").trim();
  const cliLog = (job?.cliLog || "").trim();
  const combined = `${cliLog}\n${detail}`;

  const pureVectorOrFallback =
    /印刷矢量优先模式|定制\s*SVG\s*插画|跳过整页\s*AI\s*位图/.test(combined);

  const cliStarted =
    /🚀\s*已拉起|CodeBuddy\s*\/\s*WorkBuddy\s*正在全页编排|全套\s*\d+\s*张(?:[^\n]{0,14}?)?配图(?:全部)?就绪|⚙️\s*/.test(
      combined
    );
  const imagesDone =
    pureVectorOrFallback ||
    cliStarted ||
    Boolean(imgProgress && imgProgress.total > 0 && imgProgress.completed >= imgProgress.total && /就绪|已拉起|全页编排/.test(combined));

  // 解析实时步数与流式代码输出字符数（100% 源自后端真实 stream-json 回调）
  const stepMatch = detail.match(/第\s*(\d+)\s*步/);
  const charMatch = detail.match(/已流式输出\s*(\d+)\s*字符/);
  const stepCount = stepMatch ? Number(stepMatch[1]) : null;
  const streamedChars = charMatch ? Number(charMatch[1]) : null;

  // 提取配图完成后最近的真实 CLI 动作轨迹（最多取最新 3 条，去时间戳）
  const rawLines = cliLog
    .split(/\r?\n/)
    .map((l) => l.replace(/^\[\d{1,2}:\d{2}:\d{2}\]\s*/, "").trim())
    .filter(Boolean);

  const postImageLines = rawLines.filter((l) =>
    /^(?:🚀|⚙️|🧠|💬|✨|📄|📐|✅)/.test(l)
  );
  const recentLogs = postImageLines.slice(-3);
  const latestPostLine = recentLogs[recentLogs.length - 1] || "";

  // 判断当前精确阶段
  let stage: PipelineStageId = "images";
  if (/成品已落盘|原生渐变平滑|演播厅回显核验|\[DONE\]/.test(combined)) {
    stage = "postprocess";
  } else if (
    imagesDone &&
    /执行排版脚本|执行命令|render-pdf-autofit|生成\s*PPTX\/DOCX|node\s+\/tmp\//.test(
      `${detail}\n${latestPostLine}`
    )
  ) {
    stage = "render";
  } else if (imagesDone) {
    stage = "layout";
  } else {
    stage = "images";
  }

  const stageOrder: PipelineStageId[] = ["images", "layout", "render", "postprocess"];
  const stageIndex = stageOrder.indexOf(stage);

  let stageTitle = "高清场景配图";
  let stageSubtitle = imgProgress
    ? "真实生成张数实时同步"
    : "正在统计本次生成总张数...";
  let liveActionText =
    imgProgress?.latestLabel || detail || "正在整理项目底稿并规划全页配图任务...";

  if (stage === "layout") {
    stageTitle = "智能全页编排与脚本编写";
    stageSubtitle = "配图已全部落盘，CodeBuddy 正在读取蓝本并编写逐页版式代码";
    liveActionText = detail || latestPostLine || "正在通读底稿与参考样板，规划逐页图文版式...";
  } else if (stage === "render") {
    stageTitle = "执行脚本渲染成品文件";
    stageSubtitle = "正在嵌入全套高清配图、绘制矢量组件并生成最终交付文档";
    liveActionText = detail || latestPostLine || "正在执行本地 Node/PDF 渲染引擎生成成品...";
  } else if (stage === "postprocess") {
    stageTitle = "视觉细节优化与画布回显";
    stageSubtitle = "成品已生成，正在做原生渐变平滑优化并同步到演播厅";
    liveActionText = detail || latestPostLine || "正在校验文件并准备自动回显...";
  }

  return {
    stage,
    stageIndex,
    imagesDone,
    pureVectorOrFallback,
    stepCount,
    streamedChars,
    stageTitle,
    stageSubtitle,
    liveActionText,
    recentLogs,
  };
}

const PIPELINE_STEPS: Array<{
  id: PipelineStageId;
  label: string;
  Icon: React.ComponentType<{ className?: string }>;
}> = [
  { id: "images", label: "高清配图", Icon: ImageIcon },
  { id: "layout", label: "编排代码", Icon: Code2 },
  { id: "render", label: "渲染成品", Icon: FileOutput },
  { id: "postprocess", label: "优化回显", Icon: Sparkles },
];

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
  const rawPipeline = extractPipelineSnapshot(job, progress);
  // 保证阶段索引在同一任务内单调不回退（避免脚本自检重试时进度条从 3/4 倒跳回 2/4）
  const maxStageRef = useRef<{ jobId: string | null; maxIdx: number }>({
    jobId: null,
    maxIdx: 0,
  });
  const curJobId = job?.id || null;
  if (maxStageRef.current.jobId !== curJobId) {
    maxStageRef.current = { jobId: curJobId, maxIdx: rawPipeline.stageIndex };
  } else if (rawPipeline.stageIndex > maxStageRef.current.maxIdx) {
    maxStageRef.current.maxIdx = rawPipeline.stageIndex;
  }
  const effectiveStageIndex = maxStageRef.current.maxIdx;
  const pipeline =
    effectiveStageIndex === rawPipeline.stageIndex
      ? rawPipeline
      : { ...rawPipeline, stageIndex: effectiveStageIndex };
  const imgPercent = progress ? Math.max(2, Math.round((progress.completed / progress.total) * 100)) : 0;
  const active =
    dispatching ||
    job?.status === "pending" ||
    job?.status === "dispatched" ||
    job?.status === "running";

  const showImageCounter = pipeline.stage === "images";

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

      {/* 4 阶段实时管线进度指示条（窄屏 2×2、宽屏 4 列，完整展示 4 字阶段名不截断成“高. 01”） */}
      <div className="mt-5 w-full max-w-xl grid grid-cols-2 sm:grid-cols-4 gap-2">
        {PIPELINE_STEPS.map((st, idx) => {
          const isDone = idx < pipeline.stageIndex;
          const isCurrent = idx === pipeline.stageIndex && active;
          const StepIcon = st.Icon;
          return (
            <div
              key={st.id}
              className={`rounded-xl px-2.5 py-2 border text-left transition-all duration-300 min-w-0 ${
                isDone
                  ? "bg-[#ECFDF5] border-[#A7F3D0] text-[#047857]"
                  : isCurrent
                  ? "lg-surface-warm border-[#E6B873] text-[#92400E]"
                  : "bg-[#F7F6F2] border-[#E8E6E1] text-[#8C8A84]"
              }`}
            >
              <div className="flex items-center justify-between gap-1">
                <span className="inline-flex items-center gap-1 text-[11px] font-bold whitespace-nowrap">
                  {isDone ? (
                    <Check className="w-3 h-3 text-[#10B981] shrink-0" />
                  ) : isCurrent ? (
                    <Loader2 className="w-3 h-3 animate-spin text-[#C97A16] shrink-0" />
                  ) : (
                    <StepIcon className="w-3 h-3 opacity-60 shrink-0" />
                  )}
                  <span>{st.label}</span>
                </span>
                <span className="text-[9.5px] font-mono opacity-65 shrink-0">0{idx + 1}</span>
              </div>
              <div className="mt-0.5 text-[10px] truncate opacity-85">
                {st.id === "images" && progress
                  ? isDone
                    ? `${progress.completed}/${progress.total} 张 ✓`
                    : `${progress.completed}/${progress.total} 张`
                  : st.id === "images" && pipeline.pureVectorOrFallback
                  ? "矢量模式 ✓"
                  : isDone
                  ? "已完成"
                  : isCurrent
                  ? "进行中…"
                  : "待执行"}
              </div>
            </div>
          );
        })}
      </div>

      {/* 主动态状态卡片：Paper Shaders 暖金微光底纹 + BorderTrail & SlidingNumber */}
      <div className="relative mt-3.5 w-full max-w-xl overflow-hidden rounded-[24px] border border-accent-border bg-accent/80 px-5 py-4 shadow-[inset_0_1px_0_rgba(255,255,255,0.75)]">
        <div className="pointer-events-none absolute inset-0 opacity-65">
          <PaperShaderCanvas preset="progress" speed={active ? 0.55 : 0} grain={0.022} />
        </div>
        <BorderTrail active={active} duration={3.6} borderWidth={1.5} />

        <div className="relative z-10 flex flex-wrap items-end justify-between gap-2">
          <div className="text-left min-w-0 flex-1">
            <div className="flex items-center gap-2 flex-wrap">
              <span className="text-[11px] font-bold tracking-[0.08em] text-accent-foreground">
                {pipeline.stageTitle}
              </span>
              {!showImageCounter && progress && (
                <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full bg-[#ECFDF5] border border-[#A7F3D0] text-[#047857] text-[10px] font-bold">
                  <CheckCircle2 className="w-3 h-3" />
                  {progress.completed}/{progress.total} 张配图已就绪
                </span>
              )}
            </div>
            <div className="mt-1 text-[11px] text-[#78716C]">{pipeline.stageSubtitle}</div>
          </div>

          {/* 右上实时计数器：阶段 1 显示张数，阶段 2~4 显示实时编排步数 / 输出字符 */}
          {showImageCounter ? (
            <div className="flex items-baseline gap-1 font-black text-foreground tabular-nums shrink-0">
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
          ) : (
            <div className="flex flex-col items-end shrink-0">
              <div className="flex items-baseline gap-1 font-black text-foreground tabular-nums">
                <span className="text-[11px] font-semibold text-[#78716C]">第</span>
                <SlidingNumber
                  value={pipeline.stepCount ?? 1}
                  className="text-[24px] leading-none text-primary"
                />
                <span className="text-[11px] font-semibold text-[#78716C]">步</span>
              </div>
              {pipeline.streamedChars !== null && pipeline.streamedChars > 0 && (
                <div className="text-[10px] font-mono text-[#78716C] tabular-nums mt-0.5">
                  已输出{" "}
                  <SlidingNumber value={pipeline.streamedChars} useGrouping /> 字符
                </div>
              )}
            </div>
          )}
        </div>

        {/* 进度条：阶段 1 显示真实张数进度；阶段 2~4 切换为流光活跃条，绝不卡死在 100% */}
        <div className="relative z-10 mt-3.5 h-2.5 overflow-hidden rounded-full bg-white/95 border border-accent-border shadow-inner">
          {showImageCounter && progress ? (
            <div
              className="progress-fill-shine relative h-full rounded-full bg-gradient-to-r from-[#E8A34D] via-[#C9742D] to-[#B85A2B] transition-[width] duration-700 ease-[cubic-bezier(0.22,1,0.36,1)]"
              style={{ width: `${imgPercent}%` }}
            />
          ) : (
            <div className="progress-indeterminate absolute inset-y-0 w-[40%] rounded-full bg-gradient-to-r from-[#E8A34D] via-[#C9742D] to-[#B85A2B]" />
          )}
        </div>

        {/* 当前实时动作行 */}
        <div className="relative z-10 mt-3 flex items-center justify-between gap-3 text-left">
          <div
            className="min-w-0 flex-1 truncate text-[11.5px] font-semibold text-[#292927]"
            title={pipeline.liveActionText}
          >
            {pipeline.liveActionText}
          </div>
          {showImageCounter && progress ? (
            <div className="shrink-0 rounded-full bg-white/95 px-2 py-0.5 text-[10px] font-bold text-accent-foreground border border-accent-border tabular-nums">
              <SlidingNumber value={imgPercent} suffix="%" />
            </div>
          ) : (
            <div className="shrink-0 rounded-full bg-white/95 px-2.5 py-0.5 text-[10px] font-bold text-accent-foreground border border-accent-border">
              阶段 {pipeline.stageIndex + 1}/4
            </div>
          )}
        </div>

        {/* 配图完成后展示最近 2~3 条真实执行轨迹，不用点开日志也能一眼看懂在做什么 */}
        {!showImageCounter && pipeline.recentLogs.length > 0 && (
          <div className="relative z-10 mt-3 pt-2.5 border-t border-accent-border/60 space-y-1 text-left">
            {pipeline.recentLogs.map((line, i) => {
              const isLatest = i === pipeline.recentLogs.length - 1;
              return (
                <div
                  key={`${i}-${line.slice(0, 24)}`}
                  className={`text-[10.5px] truncate ${
                    isLatest ? "text-[#151514] font-semibold" : "text-[#78716C]"
                  }`}
                  title={line}
                >
                  {line}
                </div>
              );
            })}
          </div>
        )}
      </div>

      <div className="mt-4 inline-flex items-center gap-2 rounded-full bg-secondary border border-border px-3.5 py-2 text-[11px] text-muted-foreground">
        <Sparkles className="w-3.5 h-3.5 text-accent-foreground" strokeWidth={1.75} aria-hidden="true" />
        生成完成后会自动刷新右侧演播厅，可展开上方「执行日志」查看完整细节
      </div>
    </div>
  );
}

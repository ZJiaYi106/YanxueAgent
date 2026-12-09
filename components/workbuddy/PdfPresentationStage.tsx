"use client";

import React, { useCallback, useEffect, useRef, useState } from "react";
import {
  ChevronLeft,
  ChevronRight,
  LayoutGrid,
  Maximize2,
  Minimize2,
  PanelLeft,
  FileText,
  Loader2,
  MonitorPlay,
  ExternalLink,
  AlertCircle,
} from "lucide-react";

interface RenderedSlideItem {
  index: number;
  width: number;
  height: number;
  url: string;
}

interface PdfSlidesPayload {
  fileName: string;
  pageCount: number;
  width: number;
  height: number;
  aspectRatio: number;
  orientation: "landscape" | "portrait";
  slides: RenderedSlideItem[];
}

interface PdfPresentationStageProps {
  fileName: string;
  fileUrl: string;
  title: string;
}

export function PdfPresentationStage({ fileName, fileUrl, title }: PdfPresentationStageProps) {
  const [deck, setDeck] = useState<PdfSlidesPayload | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [activeIdx, setActiveIdx] = useState(0);
  const [viewMode, setViewMode] = useState<"stage" | "grid" | "native">("stage");
  const [showFilmstrip, setShowFilmstrip] = useState(true);
  const [fullscreen, setFullscreen] = useState(false);

  const thumbRefs = useRef<Array<HTMLButtonElement | null>>([]);
  const stageRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    let cancelled = false;
    setLoading(true);
    setError(null);
    setActiveIdx(0);
    setViewMode("stage");

    fetch(`/api/workbuddy/pdf-slides?name=${encodeURIComponent(fileName)}`, { cache: "no-store" })
      .then(async (res) => {
        const data = await res.json();
        if (!res.ok) throw new Error(data.error || `HTTP ${res.status}`);
        return data as PdfSlidesPayload;
      })
      .then((data) => {
        if (!cancelled) {
          setDeck(data);
          setLoading(false);
        }
      })
      .catch((err) => {
        if (!cancelled) {
          setError(err instanceof Error ? err.message : "渲染预览失败");
          setLoading(false);
        }
      });

    return () => {
      cancelled = true;
    };
  }, [fileName, fileUrl]);

  const total = deck?.slides.length || 0;
  const safeIdx = Math.min(activeIdx, Math.max(0, total - 1));
  const currentSlide = deck?.slides[safeIdx];
  const isPortrait = deck?.orientation === "portrait";

  // 预加载前后相邻页实现零延迟秒切
  useEffect(() => {
    if (!deck || deck.slides.length === 0) return;
    [safeIdx - 1, safeIdx + 1, safeIdx + 2].forEach((i) => {
      if (i >= 0 && i < deck.slides.length) {
        const img = new window.Image();
        img.src = deck.slides[i].url;
      }
    });
  }, [deck, safeIdx]);

  // 自动滚动当前缩略图到视野中央
  useEffect(() => {
    const el = thumbRefs.current[safeIdx];
    if (el) {
      el.scrollIntoView({ block: "nearest", inline: "nearest", behavior: "smooth" });
    }
  }, [safeIdx, showFilmstrip]);

  const goPrev = useCallback(() => {
    setActiveIdx((prev) => Math.max(0, prev - 1));
  }, []);

  const goNext = useCallback(() => {
    setActiveIdx((prev) => Math.min(Math.max(0, total - 1), prev + 1));
  }, [total]);

  // 键盘快捷键支持：全屏时全局生效；普通演示视图只要舞台可见（无需先点击聚焦）即生效
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      const target = e.target as HTMLElement | null;
      const inInput =
        target &&
        (target.tagName === "INPUT" ||
          target.tagName === "TEXTAREA" ||
          target.isContentEditable);
      if (inInput) return;

      if (!fullscreen) {
        // 非全屏：舞台未挂载/不可见（如切到其他步骤）或处于网格/原生模式时不抢占方向键
        const stageEl = stageRef.current;
        if (!stageEl || stageEl.offsetParent === null) return;
        if (viewMode !== "stage") return;
        if (e.key === "ArrowRight") {
          e.preventDefault();
          goNext();
        } else if (e.key === "ArrowLeft") {
          e.preventDefault();
          goPrev();
        }
        return;
      }

      if (e.key === "Escape") {
        e.preventDefault();
        setFullscreen(false);
      } else if (e.key === "ArrowRight" || e.key === " " || e.key === "PageDown") {
        e.preventDefault();
        goNext();
      } else if (e.key === "ArrowLeft" || e.key === "PageUp") {
        e.preventDefault();
        goPrev();
      } else if (e.key === "Home") {
        e.preventDefault();
        setActiveIdx(0);
      } else if (e.key === "End") {
        e.preventDefault();
        setActiveIdx(Math.max(0, total - 1));
      }
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [fullscreen, viewMode, goNext, goPrev, total]);

  if (loading) {
    return (
      <div className="h-[520px] rounded-xl bg-stage border border-stage-border flex flex-col items-center justify-center gap-3 text-stone-300">
        <div className="w-11 h-11 rounded-2xl bg-stage-accent/15 border border-stage-accent/30 flex items-center justify-center">
          <Loader2 className="w-5 h-5 animate-spin text-stage-accent" />
        </div>
        <div className="text-center space-y-1">
          <div className="text-xs font-semibold text-white">正在构建高清幻灯片放映舞台...</div>
          <div className="text-[11px] text-stone-400">首次解析自动生成全页高清缩略图并本地缓存，约 1~2 秒</div>
        </div>
      </div>
    );
  }

  if (error || !deck || deck.slides.length === 0) {
    return (
      <div className="space-y-2.5">
        {error && (
          <div className="px-3 py-2 rounded-lg bg-amber-50 border border-amber-200 text-amber-800 text-xs flex items-center gap-2">
            <AlertCircle className="w-4 h-4 shrink-0" />
            <span>高清幻灯片舞台暂不可用（{error}），已自动切换至原生 PDF 阅读器。</span>
          </div>
        )}
        <iframe
          src={fileUrl}
          title={title}
          className="w-full h-[560px] rounded-xl border border-slate-200 bg-white"
        />
      </div>
    );
  }

  const stageToolbar = (
    <div className="px-3.5 py-2 bg-[#1A1A19] border-b border-white/10 flex flex-wrap items-center justify-between gap-2 text-xs">
      {/* 左：缩略图切换 + 页码胶囊 + 比例徽标 */}
      <div className="flex items-center gap-2">
        {viewMode === "stage" && (
          <button
            type="button"
            onClick={() => setShowFilmstrip((v) => !v)}
            className={`inline-flex items-center gap-1.5 px-2.5 py-1 rounded-full text-[11px] font-semibold border transition-colors ${
              showFilmstrip
                ? "bg-white/15 border-white/20 text-white"
                : "bg-white/5 border-white/10 text-zinc-400 hover:text-white hover:bg-white/10"
            }`}
            title="显示/隐藏左侧幻灯片缩略图轨"
          >
            <PanelLeft className="w-3.5 h-3.5" />
            <span className="hidden sm:inline">大纲轨</span>
          </button>
        )}
        <span className="px-2.5 py-1 rounded-full bg-white/10 border border-white/15 text-white font-bold tabular-nums text-[11px]">
          {String(safeIdx + 1).padStart(2, "0")} / {String(total).padStart(2, "0")}
        </span>
        <span className="hidden md:inline-flex items-center px-2.5 py-0.5 rounded-full bg-amber-500/15 text-amber-200 border border-amber-400/25 text-[10px] font-semibold">
          {isPortrait ? "竖版 A4 画幅" : "横版 16:9 宽屏"}
        </span>
      </div>

      {/* 中：视图模式切换分段器 */}
      <div className="inline-flex items-center p-0.5 rounded-full bg-white/10 border border-white/12">
        <button
          type="button"
          onClick={() => setViewMode("stage")}
          className={`inline-flex items-center gap-1 px-3 py-1 rounded-full text-[11px] font-semibold transition-all ${
            viewMode === "stage" ? "bg-white text-[#151514] shadow-sm" : "text-zinc-300 hover:text-white"
          }`}
        >
          <MonitorPlay className="w-3.5 h-3.5" />
          演示视图
        </button>
        <button
          type="button"
          onClick={() => setViewMode("grid")}
          className={`inline-flex items-center gap-1 px-3 py-1 rounded-full text-[11px] font-semibold transition-all ${
            viewMode === "grid" ? "bg-white text-[#151514] shadow-sm" : "text-zinc-300 hover:text-white"
          }`}
        >
          <LayoutGrid className="w-3.5 h-3.5" />
          全页总览
        </button>
        <button
          type="button"
          onClick={() => setViewMode("native")}
          className={`inline-flex items-center gap-1 px-3 py-1 rounded-full text-[11px] font-semibold transition-all ${
            viewMode === "native" ? "bg-white text-[#151514] shadow-sm" : "text-zinc-300 hover:text-white"
          }`}
        >
          <FileText className="w-3.5 h-3.5" />
          原生 PDF
        </button>
      </div>

      {/* 右：全屏放映 + 新窗打开 */}
      <div className="flex items-center gap-1.5">
        <button
          type="button"
          onClick={() => {
            setViewMode("stage");
            setFullscreen(true);
          }}
          className="inline-flex items-center gap-1.5 px-3 py-1 rounded-full text-[11px] font-bold bg-[#FFF9EE] text-[#92400E] hover:bg-[#FEF1D6] border border-[#F5D7A4] transition-colors"
        >
          <Maximize2 className="w-3.5 h-3.5 text-[#C97A16]" />
          全屏放映
        </button>
        <a
          href={fileUrl}
          target="_blank"
          rel="noreferrer"
          className="inline-flex items-center gap-1 px-2 py-1 rounded-full text-[11px] text-zinc-300 hover:text-white hover:bg-white/15 transition-colors"
          title="在新浏览器标签页打开原 PDF"
        >
          <ExternalLink className="w-3.5 h-3.5" />
        </a>
      </div>
    </div>
  );

  return (
    <>
      <div
        ref={stageRef}
        tabIndex={0}
        className="liquid-glass-stage rounded-[20px] overflow-hidden focus:outline-none"
      >
        {stageToolbar}

        {/* 模式 1：深墨青影院级演示视图 */}
        {viewMode === "stage" && (
          <div className="flex h-[450px] xl:h-[495px] min-h-0">
            {/* 左侧垂直缩略图胶片轨 */}
            {showFilmstrip && (
              <aside className="hidden md:block w-[138px] lg:w-[158px] shrink-0 bg-[#181817] border-r border-white/10 overflow-y-auto p-2.5 space-y-2.5">
                {deck.slides.map((sl, idx) => {
                  const isActive = idx === safeIdx;
                  return (
                    <button
                      key={sl.index}
                      ref={(el) => {
                        thumbRefs.current[idx] = el;
                      }}
                      type="button"
                      onClick={() => setActiveIdx(idx)}
                      className={`group w-full text-left rounded-xl p-1 transition-all ${
                        isActive
                          ? "bg-amber-400/15 ring-2 ring-[#F59E0B]"
                          : "hover:bg-white/10 ring-1 ring-white/10 opacity-75 hover:opacity-100"
                      }`}
                    >
                      <div className="relative rounded-lg overflow-hidden bg-[#111110]">
                        {/* eslint-disable-next-line @next/next/no-img-element */}
                        <img
                          src={sl.url}
                          alt={`第 ${sl.index} 页`}
                          loading="lazy"
                          className="w-full h-auto block object-cover"
                        />
                        <span
                          className={`absolute bottom-1 left-1 px-1.5 py-0.5 rounded-md text-[9px] font-bold tabular-nums backdrop-blur-sm ${
                            isActive
                              ? "bg-[#D97706] text-white"
                              : "bg-black/75 text-zinc-200"
                          }`}
                        >
                          {String(sl.index).padStart(2, "0")}
                        </span>
                      </div>
                    </button>
                  );
                })}
              </aside>
            )}

            {/* 中央画布舞台 */}
            <div className="relative flex-1 min-w-0 flex flex-col items-center justify-center p-4 sm:p-5 bg-[#141413] select-none">
              <button
                type="button"
                onClick={goPrev}
                disabled={safeIdx === 0}
                className="absolute left-3 top-1/2 -translate-y-1/2 z-10 w-10 h-10 rounded-full bg-black/60 hover:bg-[#D97706] text-white border border-white/15 backdrop-blur-md flex items-center justify-center transition-all disabled:opacity-20 disabled:pointer-events-none shadow-lg"
                title="上一页 (←)"
              >
                <ChevronLeft className="w-5 h-5" />
              </button>

              {currentSlide && (
                <div className="w-full h-full flex items-center justify-center min-h-0">
                  {/* eslint-disable-next-line @next/next/no-img-element */}
                  <img
                    key={currentSlide.url}
                    src={currentSlide.url}
                    alt={`${title} 第 ${currentSlide.index} 页`}
                    onClick={goNext}
                    className="max-w-full max-h-full object-contain rounded-xl shadow-[0_24px_60px_rgba(0,0,0,0.68)] ring-1 ring-white/10 cursor-pointer transition-opacity duration-150"
                  />
                </div>
              )}

              <button
                type="button"
                onClick={goNext}
                disabled={safeIdx >= total - 1}
                className="absolute right-3 top-1/2 -translate-y-1/2 z-10 w-10 h-10 rounded-full bg-black/60 hover:bg-[#D97706] text-white border border-white/15 backdrop-blur-md flex items-center justify-center transition-all disabled:opacity-20 disabled:pointer-events-none shadow-lg"
                title="下一页 (→)"
              >
                <ChevronRight className="w-5 h-5" />
              </button>

              {/* 底部极简进度条 */}
              <div className="mt-2.5 flex items-center gap-3 px-4 py-1.5 rounded-full bg-white/10 border border-white/10 backdrop-blur-md text-[11px] text-zinc-200">
                <button
                  type="button"
                  onClick={goPrev}
                  disabled={safeIdx === 0}
                  className="hover:text-white disabled:opacity-30 whitespace-nowrap shrink-0 font-medium"
                >
                  上一页
                </button>
                <div className="w-24 sm:w-44 h-1.5 rounded-full bg-white/15 overflow-hidden">
                  <div
                    className="h-full bg-gradient-to-r from-[#F59E0B] to-[#FBBF24] rounded-full transition-all duration-200"
                    style={{ width: `${((safeIdx + 1) / Math.max(1, total)) * 100}%` }}
                  />
                </div>
                <button
                  type="button"
                  onClick={goNext}
                  disabled={safeIdx >= total - 1}
                  className="hover:text-white disabled:opacity-30 whitespace-nowrap shrink-0 font-medium"
                >
                  下一页
                </button>
              </div>
            </div>
          </div>
        )}

        {/* 模式 2：全页网格灯箱总览 */}
        {viewMode === "grid" && (
          <div className="h-[450px] xl:h-[495px] overflow-y-auto p-5 bg-[#141413]">
            <div
              className={`grid gap-4 ${
                isPortrait
                  ? "grid-cols-2 sm:grid-cols-3 lg:grid-cols-4"
                  : "grid-cols-1 sm:grid-cols-2 lg:grid-cols-3"
              }`}
            >
              {deck.slides.map((sl, idx) => {
                const isActive = idx === safeIdx;
                return (
                  <button
                    key={sl.index}
                    type="button"
                    onClick={() => {
                      setActiveIdx(idx);
                      setViewMode("stage");
                    }}
                    className={`group text-left rounded-xl overflow-hidden bg-[#1D1C1A] border transition-all hover:-translate-y-0.5 ${
                      isActive
                        ? "border-stage-accent ring-2 ring-stage-accent/40 shadow-[0_0_24px_rgba(232,150,63,0.28)]"
                        : "border-white/10 hover:border-stage-accent/65"
                    }`}
                  >
                    <div className="relative overflow-hidden">
                      {/* eslint-disable-next-line @next/next/no-img-element */}
                      <img
                        src={sl.url}
                        alt={`第 ${sl.index} 页`}
                        loading="lazy"
                        className="w-full h-auto block object-cover group-hover:scale-[1.015] transition-transform duration-200"
                      />
                    </div>
                    <div className="px-3 py-1.5 flex items-center justify-between text-[11px] bg-[#181715] border-t border-white/10">
                      <span className="font-semibold text-[#F7EFE2] tabular-nums">
                        第 {String(sl.index).padStart(2, "0")} 页
                      </span>
                      <span className="text-[10px] text-stage-accent opacity-0 group-hover:opacity-100 transition-opacity">
                        点击放大演示 →
                      </span>
                    </div>
                  </button>
                );
              })}
            </div>
          </div>
        )}

        {/* 模式 3：原生浏览器 PDF 视图 */}
        {viewMode === "native" && (
          <div className="bg-[#141413] p-2">
            <iframe
              src={fileUrl}
              title={title}
              className="w-full h-[520px] rounded-xl bg-white border border-white/15"
            />
          </div>
        )}
      </div>

      {/* 全屏影院级演示放映模式 */}
      {fullscreen && currentSlide && (
        <div className="animate-modal-backdrop fixed inset-0 z-[100] bg-[#11100F]/96 backdrop-blur-2xl flex flex-col select-none">
          <div className="px-6 py-3 flex items-center justify-between bg-gradient-to-b from-black/75 to-transparent text-xs text-[#F5E9D6]">
            <div className="flex items-center gap-3 min-w-0">
              <span className="px-3 py-0.5 rounded-full bg-primary text-primary-foreground font-bold tabular-nums shadow-sm">
                {String(safeIdx + 1).padStart(2, "0")} / {String(total).padStart(2, "0")}
              </span>
              <span className="font-semibold text-white truncate">{title}</span>
            </div>
            <div className="flex items-center gap-3 shrink-0">
              <span className="hidden sm:inline text-[11px] text-[#D4C7B4]/75">
                ← / → 或空格键翻页 · Esc 退出放映
              </span>
              <button
                type="button"
                onClick={() => setFullscreen(false)}
                className="inline-flex items-center gap-1.5 px-3.5 py-1.5 rounded-full bg-white/12 hover:bg-white/20 border border-white/20 text-white font-semibold transition-colors"
              >
                <Minimize2 className="w-3.5 h-3.5" />
                退出全屏
              </button>
            </div>
          </div>

          <div className="relative flex-1 min-h-0 flex items-center justify-center px-12 pb-6">
            <button
              type="button"
              onClick={goPrev}
              disabled={safeIdx === 0}
              className="absolute left-4 top-1/2 -translate-y-1/2 w-12 h-12 rounded-full bg-white/10 hover:bg-primary border border-white/20 text-white backdrop-blur-md flex items-center justify-center transition-all disabled:opacity-15"
            >
              <ChevronLeft className="w-6 h-6" />
            </button>

            {/* eslint-disable-next-line @next/next/no-img-element */}
            <img
              key={`fs-${currentSlide.url}`}
              src={currentSlide.url}
              alt={`${title} 第 ${currentSlide.index} 页`}
              onClick={goNext}
              className="max-w-full max-h-full object-contain rounded-xl shadow-[0_30px_90px_rgba(0,0,0,0.82)] ring-1 ring-white/15 cursor-pointer"
            />

            <button
              type="button"
              onClick={goNext}
              disabled={safeIdx >= total - 1}
              className="absolute right-4 top-1/2 -translate-y-1/2 w-12 h-12 rounded-full bg-white/10 hover:bg-primary border border-white/20 text-white backdrop-blur-md flex items-center justify-center transition-all disabled:opacity-15"
            >
              <ChevronRight className="w-6 h-6" />
            </button>
          </div>

          <div className="px-6 py-2.5 bg-black/70 border-t border-white/10 flex items-center gap-2 overflow-x-auto justify-center">
            {deck.slides.map((sl, idx) => (
              <button
                key={`fs-th-${sl.index}`}
                type="button"
                onClick={() => setActiveIdx(idx)}
                className={`shrink-0 rounded-md overflow-hidden transition-all ${
                  idx === safeIdx
                    ? "ring-2 ring-stage-accent scale-105 opacity-100"
                    : "opacity-45 hover:opacity-85 ring-1 ring-white/15"
                }`}
              >
                {/* eslint-disable-next-line @next/next/no-img-element */}
                <img src={sl.url} alt={`${sl.index}`} className="h-10 w-auto block" />
              </button>
            ))}
          </div>
        </div>
      )}
    </>
  );
}

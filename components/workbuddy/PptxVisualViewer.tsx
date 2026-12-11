"use client";

import React, { useCallback, useEffect, useRef, useState } from "react";
import {
  ChevronLeft,
  ChevronRight,
  Loader2,
  AlertTriangle,
  LayoutGrid,
  MonitorPlay,
  Download,
  Crosshair,
} from "lucide-react";
import { WorkBuddySlideFocusRequest, WorkBuddySlidePreview } from "@/types/workbuddy";
import { useStageViewportStore } from "@/lib/store/stageViewportStore";
import {
  ParsedSlideElement,
  ParsedTextBox,
  ParsedVisualDeck,
  ParsedVisualSlide,
  parsePptxForVisualCanvas,
} from "@/lib/workbuddy/pptxCanvasParser";

interface PptxVisualViewerProps {
  fileUrl: string;
  fileName: string;
  artifactKind?: "handbook" | "proposal";
  fallbackSlides?: WorkBuddySlidePreview[];
  /** 一次性页码焦点事件：仅在一次真实编辑后跳转，后续刷新保留用户手动翻阅位置 */
  focusSlide?: WorkBuddySlideFocusRequest | null;
  onFocusApplied?: (nonce: string) => void;
}

// 虚拟画板 2.5 倍超采样渲染倍率：
// 彻底规避中文 Safari / Chrome 对 <12px CSS 字号的强制下限放大（此前 A4 竖版手册里的 5.6pt~8pt 精致小字
// 在 transform:scale 前被浏览器强行拉大到 12px，导致在固定高度文本框里只露出上半截被腰斩！）。
// 乘以 2.5 后，5.6pt 变为 14px，安全超过 12px 门槛，再等比缩回目标宽度，清晰无裁切！
const RENDER_MULT = 2.5;

// 客户端 LRU 幻灯片解析缓存（以含 mtimeMs 的 fileUrl 为键，最多缓存 4 套已解析 PPTX）：
// 在方案/手册间来回切换或复看历史版本时直接 <1ms 瞬开，零重复下载与 JSZip 解压
const MAX_CACHED_DECKS = 4;
const parsedDeckLru = new Map<string, ParsedVisualDeck>();

function getCachedDeck(url: string): ParsedVisualDeck | null {
  const hit = parsedDeckLru.get(url);
  if (!hit) return null;
  parsedDeckLru.delete(url);
  parsedDeckLru.set(url, hit);
  return hit;
}

function setCachedDeck(url: string, deck: ParsedVisualDeck) {
  if (parsedDeckLru.has(url)) parsedDeckLru.delete(url);
  parsedDeckLru.set(url, deck);
  while (parsedDeckLru.size > MAX_CACHED_DECKS) {
    const oldestKey = parsedDeckLru.keys().next().value;
    if (oldestKey) parsedDeckLru.delete(oldestKey);
    else break;
  }
}

/**
 * 跨平台 PPTX 字体栈解析：
 * 将 OOXML 常见的 Windows/通用字族名（如 STXingkai / STKaiti / STSong / LiSu）映射到 macOS + Windows 原生书法/衬线字体栈，
 * 避免浏览器找不到 Windows 字体名就直接掉回默认黑体（PingFang SC）。
 */
function resolvePptxFontStack(fontFamily?: string): string {
  const raw = (fontFamily || "").trim();
  if (!raw) return `"PingFang SC", "Microsoft YaHei", sans-serif`;
  const lower = raw.toLowerCase();
  if (/xingkai|行楷|行书|草书/.test(lower)) {
    return `"Xingkai SC", "STXingkai", "华文行楷", "Snell Roundhand", "Brush Script MT", "Kaiti SC", "STKaiti", "KaiTi", cursive, serif`;
  }
  if (/kaiti|楷体|楷书|\bkai\b/.test(lower)) {
    return `"Kaiti SC", "STKaiti", "KaiTi", "楷体", "BiauKai", Georgia, serif`;
  }
  if (/fangsong|仿宋/.test(lower)) {
    return `"STFangsong", "FangSong", "仿宋", "Songti SC", "STSong", Georgia, serif`;
  }
  if (/song|宋体|simsun|ming/.test(lower)) {
    return `"Songti SC", "STSong", "SimSun", "宋体", Georgia, serif`;
  }
  if (/yuanti|youyuan|圆体|幼圆/.test(lower)) {
    return `"Yuanti SC", "STYuanti", "YouYuan", "幼圆", "Arial Rounded MT Bold", sans-serif`;
  }
  if (/lisu|baoli|隶书|报隶/.test(lower)) {
    return `"Baoli SC", "LiSu", "隶书", "Songti SC", serif`;
  }
  return `"${raw}", "PingFang SC", "Microsoft YaHei", sans-serif`;
}

function SlideTextBoxView({ box }: { box: ParsedTextBox }) {
  return (
    <div
      style={{
        width: "100%",
        height: "100%",
        display: "flex",
        flexDirection: "column",
        justifyContent: box.anchor,
        paddingLeft: `${box.padLeft * RENDER_MULT}px`,
        paddingRight: `${box.padRight * RENDER_MULT}px`,
        paddingTop: `${box.padTop * RENDER_MULT}px`,
        paddingBottom: `${box.padBottom * RENDER_MULT}px`,
        boxSizing: "border-box",
        overflow: "visible",
      }}
    >
      {box.paragraphs.map((p, pIdx) => {
        const hasRuns = p.runs.length > 0;
        return (
          <div
            key={pIdx}
            style={{
              textAlign: p.align,
              marginTop: p.spaceBeforePt ? `${p.spaceBeforePt * RENDER_MULT}px` : undefined,
              marginBottom: p.spaceAfterPt ? `${p.spaceAfterPt * RENDER_MULT}px` : undefined,
              paddingLeft: p.indentPt ? `${p.indentPt * RENDER_MULT}px` : undefined,
              lineHeight: p.lineHeight || 1.18,
              wordBreak: "break-word",
              whiteSpace: "pre-wrap",
              minHeight: hasRuns ? undefined : `${4 * RENDER_MULT}px`,
            }}
          >
            {p.bullet && (
              <span
                style={{
                  marginRight: `${4 * RENDER_MULT}px`,
                  color: p.runs[0]?.color || "inherit",
                  fontSize: `${(p.runs[0]?.fontSizePt || 11) * RENDER_MULT}px`,
                }}
              >
                {p.bullet}
              </span>
            )}
            {p.runs.map((r, rIdx) => (
              <span
                key={rIdx}
                style={{
                  fontSize: `${r.fontSizePt * RENDER_MULT}px`,
                  fontWeight: r.bold ? 700 : 400,
                  fontStyle: r.italic ? "italic" : "normal",
                  textDecoration: r.underline ? "underline" : "none",
                  color: r.color || "#1E293B",
                  fontFamily: resolvePptxFontStack(r.fontFamily),
                  letterSpacing: r.letterSpacingPt ? `${r.letterSpacingPt * RENDER_MULT}px` : undefined,
                }}
              >
                {r.text}
              </span>
            ))}
          </div>
        );
      })}
    </div>
  );
}

function SlideElementView({ el }: { el: ParsedSlideElement }) {
  if (el.kind === "image") {
    return (
      // eslint-disable-next-line @next/next/no-img-element
      <img
        src={el.dataUrl}
        alt=""
        loading="lazy"
        decoding="async"
        style={{
          position: "absolute",
          left: `${el.x * RENDER_MULT}px`,
          top: `${el.y * RENDER_MULT}px`,
          width: `${el.w * RENDER_MULT}px`,
          height: `${el.h * RENDER_MULT}px`,
          objectFit: "cover",
          transform: el.rotDeg ? `rotate(${el.rotDeg}deg)` : undefined,
          pointerEvents: "none",
        }}
      />
    );
  }

  if (el.kind === "table") {
    return (
      <div
        style={{
          position: "absolute",
          left: `${el.x * RENDER_MULT}px`,
          top: `${el.y * RENDER_MULT}px`,
          width: `${el.w * RENDER_MULT}px`,
          boxSizing: "border-box",
        }}
      >
        <table
          style={{
            width: "100%",
            borderCollapse: "collapse",
            tableLayout: "fixed",
          }}
        >
          {el.colWidthsPt.length > 0 && (
            <colgroup>
              {el.colWidthsPt.map((cw, ci) => (
                <col key={ci} style={{ width: `${cw * RENDER_MULT}px` }} />
              ))}
            </colgroup>
          )}
          <tbody>
            {el.rows.map((row, rIdx) => (
              <tr key={rIdx} style={{ height: `${row.heightPt * RENDER_MULT}px` }}>
                {row.cells.map((cell, cIdx) => {
                  if (cell.hidden) return null;
                  return (
                    <td
                      key={cIdx}
                      colSpan={cell.colSpan > 1 ? cell.colSpan : undefined}
                      rowSpan={cell.rowSpan > 1 ? cell.rowSpan : undefined}
                      style={{
                        background: cell.fillCss || "transparent",
                        borderTop: cell.borderTop,
                        borderRight: cell.borderRight,
                        borderBottom: cell.borderBottom,
                        borderLeft: cell.borderLeft,
                        padding: 0,
                        height: `${row.heightPt * RENDER_MULT}px`,
                        verticalAlign:
                          cell.textBox.anchor === "center"
                            ? "middle"
                            : cell.textBox.anchor === "flex-end"
                            ? "bottom"
                            : "top",
                        overflow: "visible",
                      }}
                    >
                      <div style={{ minHeight: `${row.heightPt * RENDER_MULT}px`, height: "100%", overflow: "visible" }}>
                        <SlideTextBoxView box={cell.textBox} />
                      </div>
                    </td>
                  );
                })}
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    );
  }

  // Shape / Line
  if (el.isLine) {
    const stroke = el.strokeColor || "#94A3B8";
    const sw = (el.strokeWidthPt || 1) * RENDER_MULT;
    const isHorizontal = el.w >= el.h;
    return (
      <div
        style={{
          position: "absolute",
          left: `${el.x * RENDER_MULT}px`,
          top: `${el.y * RENDER_MULT}px`,
          width: `${Math.max(el.w * RENDER_MULT, sw)}px`,
          height: `${Math.max(el.h * RENDER_MULT, sw)}px`,
          borderTop: isHorizontal ? `${sw}px ${el.strokeDash || "solid"} ${stroke}` : undefined,
          borderLeft: !isHorizontal ? `${sw}px ${el.strokeDash || "solid"} ${stroke}` : undefined,
          transform: el.rotDeg ? `rotate(${el.rotDeg}deg)` : undefined,
          boxSizing: "border-box",
          pointerEvents: "none",
        }}
      />
    );
  }

  // 纯文本框（无填充无边框）与含文字形状统一允许垂直溢出显示，还原 PowerPoint/Keynote 原生绝不腰斩文字的渲染行为
  const isTextOnlyBox = Boolean(el.textBox) && !el.fillCss && !el.strokeColor;
  const boxBorder =
    el.strokeColor && el.strokeWidthPt
      ? `${el.strokeWidthPt * RENDER_MULT}px ${el.strokeDash || "solid"} ${el.strokeColor}`
      : undefined;

  return (
    <div
      style={{
        position: "absolute",
        left: `${el.x * RENDER_MULT}px`,
        top: `${el.y * RENDER_MULT}px`,
        width: `${el.w * RENDER_MULT}px`,
        height: `${el.h * RENDER_MULT}px`,
        background: el.fillCss || "transparent",
        borderTop: boxBorder,
        borderRight: boxBorder,
        borderBottom: boxBorder,
        borderLeft: boxBorder,
        borderRadius: el.borderRadiusPx ? `${el.borderRadiusPx * RENDER_MULT}px` : undefined,
        transform: el.rotDeg ? `rotate(${el.rotDeg}deg)` : undefined,
        boxSizing: "border-box",
        overflow: isTextOnlyBox || el.textBox ? "visible" : "hidden",
      }}
    >
      {el.textBox && <SlideTextBoxView box={el.textBox} />}
    </div>
  );
}

function RenderedSlideFrame({
  slide,
  deckWidthPt,
  deckHeightPt,
  displayWidthPx,
}: {
  slide: ParsedVisualSlide;
  deckWidthPt: number;
  deckHeightPt: number;
  displayWidthPx: number;
}) {
  const scale = displayWidthPx / Math.max(1, deckWidthPt);
  const displayHeightPx = Math.round(deckHeightPt * scale);

  return (
    <div
      className="relative rounded-2xl border border-[#E8E6E1] shadow-lg overflow-hidden shrink-0 bg-white"
      style={{ width: `${displayWidthPx}px`, height: `${displayHeightPx}px` }}
    >
      <div
        style={{
          position: "relative",
          width: `${deckWidthPt * RENDER_MULT}px`,
          height: `${deckHeightPt * RENDER_MULT}px`,
          background: slide.backgroundCss,
          transform: `scale(${scale / RENDER_MULT})`,
          transformOrigin: "top left",
          overflow: "hidden",
          userSelect: "text",
        }}
      >
        {slide.elements.map((el, idx) => (
          <SlideElementView key={idx} el={el} />
        ))}
      </div>
    </div>
  );
}

// 纯渲染组件 memo 化：解析产物为不可变数据，切页/翻页/外部状态变化时绝不多余重绘整页元素树
const MemoRenderedSlideFrame = React.memo(RenderedSlideFrame);

export function PptxVisualViewer({
  fileUrl,
  fileName,
  artifactKind,
  fallbackSlides = [],
  focusSlide = null,
  onFocusApplied,
}: PptxVisualViewerProps) {
  const outerRef = useRef<HTMLDivElement | null>(null);
  const pillBarRef = useRef<HTMLDivElement | null>(null);
  const listContainerRef = useRef<HTMLDivElement | null>(null);
  const listItemRefs = useRef<Array<HTMLDivElement | null>>([]);
  const pinnedListIdxRef = useRef<number | null>(null);
  const [viewMode, setViewMode] = useState<"slide" | "list">("slide");
  const [loading, setLoading] = useState(true);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [deck, setDeck] = useState<ParsedVisualDeck | null>(null);
  const [currentIdx, setCurrentIdx] = useState(0);
  const [dominantListInfo, setDominantListInfo] = useState<{ idx: number; share: number }>({
    idx: 0,
    share: 1,
  });
  const [displayWidth, setDisplayWidth] = useState(860);
  const appliedFocusNonceRef = useRef<string | null>(null);
  const onFocusAppliedRef = useRef(onFocusApplied);
  const resolvedKind: "handbook" | "proposal" =
    artifactKind || (/(手册|handbook)/i.test(fileName) ? "handbook" : "proposal");
  const setActiveStage = useStageViewportStore((s) => s.setActiveStage);
  const clearActiveStageForFile = useStageViewportStore((s) => s.clearActiveStageForFile);

  useEffect(() => {
    onFocusAppliedRef.current = onFocusApplied;
  }, [onFocusApplied]);

  // rAF 合并尺寸观测：拖拽侧栏/缩放窗口时单帧只提交一次，杜绝逐像素级联重绘整页幻灯片元素树
  useEffect(() => {
    const el = outerRef.current;
    if (!el) return;
    let rafId = 0;
    const updateSize = () => {
      if (rafId) return;
      rafId = requestAnimationFrame(() => {
        rafId = 0;
        const avail = Math.max(320, Math.min(920, Math.floor(el.clientWidth - 16)));
        setDisplayWidth((prev) => (Math.abs(prev - avail) > 10 ? avail : prev));
      });
    };
    updateSize();
    const ro = new ResizeObserver(updateSize);
    ro.observe(el);
    return () => {
      if (rafId) cancelAnimationFrame(rafId);
      ro.disconnect();
    };
  }, []);

  useEffect(() => {
    let cancelled = false;
    const loadDeck = async () => {
      const cached = getCachedDeck(fileUrl);
      if (cached) {
        setDeck(cached);
        setErrorMsg(null);
        setLoading(false);
        setCurrentIdx((prev) => Math.min(Math.max(0, cached.slides.length - 1), prev));
        return;
      }

      setLoading(true);
      setErrorMsg(null);
      try {
        // fileUrl 已携带 ?t=mtimeMs 不可变版本戳，优先命中浏览器 HTTP/ETag 强缓存
        const resp = await fetch(fileUrl, { cache: "force-cache" });
        if (!resp.ok) throw new Error(`加载 PPTX 失败（HTTP ${resp.status}）`);
        const buf = await resp.arrayBuffer();
        const parsed = await parsePptxForVisualCanvas(buf);
        setCachedDeck(fileUrl, parsed);
        if (cancelled) return;
        setDeck(parsed);
        const total = parsed.slides.length;
        // 普通刷新必须保留用户当前正在查看的页；只有明确的“一次性编辑焦点”才允许跳转。
        setCurrentIdx((prev) => Math.min(Math.max(0, total - 1), prev));
      } catch (err: unknown) {
        if (!cancelled) {
          setErrorMsg(err instanceof Error ? err.message : "PPTX 视觉解析失败");
        }
      } finally {
        if (!cancelled) setLoading(false);
      }
    };
    void loadDeck();
    return () => {
      cancelled = true;
    };
  }, [fileUrl]);

  // 编辑后的自动跳转是一次性事件：同一 nonce 只消费一次。
  // 这样用户随后手动翻到别的页，后续轮询/文件刷新不会再被强行拉回旧编辑页。
  useEffect(() => {
    if (!deck || !focusSlide || focusSlide.slideNumber < 1) return;
    if (appliedFocusNonceRef.current === focusSlide.nonce) return;
    const total = deck.slides.length;
    if (total <= 0) return;
    // 如果当前仍是刷新前的旧文件且页数不足（例如正在恢复被删除的最后一页），先不要消费焦点；
    // 等新文件加载出足够页数后，再精确跳到目标页。
    if (total < focusSlide.slideNumber) return;
    const targetIdx = focusSlide.slideNumber - 1;
    appliedFocusNonceRef.current = focusSlide.nonce;
    setCurrentIdx(targetIdx);
    pinnedListIdxRef.current = targetIdx;
    if (viewMode === "list") {
      requestAnimationFrame(() => {
        listItemRefs.current[targetIdx]?.scrollIntoView({ behavior: "smooth", block: "center" });
      });
    }
    onFocusAppliedRef.current?.(focusSlide.nonce);
  }, [deck, focusSlide, viewMode]);

  const slideCount = deck?.slides.length || fallbackSlides.length || 0;
  const safeIdx = Math.min(currentIdx, Math.max(0, slideCount - 1));
  const currentSlide = deck?.slides[safeIdx];

  // 全部页纵向平铺模式下：实时计算每一页在「滚动容器 ∩ 浏览器视口」中的真实可见像素面积，
  // 面积占比最大的页面自动成为当前主视聚焦页（面积接近时优先用户刚点击页或更接近视觉中心页）
  const recomputeDominantListSlide = useCallback(() => {
    if (viewMode !== "list" || !deck || deck.slides.length === 0) return;
    const container = listContainerRef.current;
    if (!container) return;

    const cRect = container.getBoundingClientRect();
    const clipTop = Math.max(cRect.top, 0);
    const clipBottom = Math.min(cRect.bottom, window.innerHeight);
    const clipLeft = Math.max(cRect.left, 0);
    const clipRight = Math.min(cRect.right, window.innerWidth);
    if (clipBottom <= clipTop || clipRight <= clipLeft) return;

    const focusY = clipTop + (clipBottom - clipTop) * 0.44;
    let totalVisibleArea = 0;
    const metrics: Array<{
      idx: number;
      visibleArea: number;
      ownRatio: number;
      distToCenter: number;
    }> = [];

    for (let i = 0; i < deck.slides.length; i++) {
      const node = listItemRefs.current[i];
      if (!node) continue;
      const r = node.getBoundingClientRect();
      if (r.width <= 0 || r.height <= 0) continue;
      const interW = Math.max(0, Math.min(r.right, clipRight) - Math.max(r.left, clipLeft));
      const interH = Math.max(0, Math.min(r.bottom, clipBottom) - Math.max(r.top, clipTop));
      const visibleArea = interW * interH;
      if (visibleArea <= 0) continue;
      totalVisibleArea += visibleArea;
      const ownRatio = visibleArea / Math.max(1, r.width * r.height);
      const centerY = r.top + r.height / 2;
      metrics.push({
        idx: i,
        visibleArea,
        ownRatio,
        distToCenter: Math.abs(centerY - focusY),
      });
    }

    if (metrics.length === 0) return;
    metrics.sort((a, b) => b.visibleArea - a.visibleArea);
    const topArea = metrics[0].visibleArea;
    // 面积差在 5% 以内视为近似平局（例如同时完整露出两页时），优先刚点击页或视觉中上部页
    const nearTies = metrics.filter((m) => m.visibleArea >= topArea * 0.95);
    const pinnedIdx = pinnedListIdxRef.current;
    const pinnedCandidate =
      pinnedIdx !== null
        ? nearTies.find((m) => m.idx === pinnedIdx && m.ownRatio >= 0.55)
        : undefined;
    const winner =
      pinnedCandidate ||
      nearTies.sort((a, b) => a.distToCenter - b.distToCenter)[0] ||
      metrics[0];

    const share = totalVisibleArea > 0 ? Math.min(1, winner.visibleArea / totalVisibleArea) : 1;
    setDominantListInfo((prev) =>
      prev.idx === winner.idx && Math.abs(prev.share - share) < 0.04
        ? prev
        : { idx: winner.idx, share }
    );
  }, [viewMode, deck]);

  // 监听平铺容器滚动、外层主画布滚动与容器尺寸变化（单 rAF 合并，保持 120Hz 零卡顿）
  useEffect(() => {
    if (viewMode !== "list" || !deck || deck.slides.length === 0) return;
    const container = listContainerRef.current;
    if (!container) return;

    let rafId = 0;
    const scheduleMeasure = () => {
      if (rafId) return;
      rafId = requestAnimationFrame(() => {
        rafId = 0;
        recomputeDominantListSlide();
      });
    };

    scheduleMeasure();
    container.addEventListener("scroll", scheduleMeasure, { passive: true });
    window.addEventListener("scroll", scheduleMeasure, { passive: true, capture: true });
    window.addEventListener("resize", scheduleMeasure, { passive: true });
    const ro = new ResizeObserver(scheduleMeasure);
    ro.observe(container);

    return () => {
      if (rafId) cancelAnimationFrame(rafId);
      container.removeEventListener("scroll", scheduleMeasure);
      window.removeEventListener("scroll", scheduleMeasure, true);
      window.removeEventListener("resize", scheduleMeasure);
      ro.disconnect();
    };
  }, [viewMode, deck, displayWidth, recomputeDominantListSlide]);

  // 实时同步当前展播厅聚焦页到全局视口状态源，供左侧 AI 对话在未指明页码时自动偏向
  useEffect(() => {
    if (!deck || deck.slides.length === 0) return;
    if (viewMode === "slide") {
      const sl = deck.slides[safeIdx];
      setActiveStage({
        fileName,
        kind: resolvedKind,
        slideNumber: safeIdx + 1,
        totalSlides: deck.slides.length,
        viewMode: "slide",
        visibleRatio: 1,
        slideTitle: sl?.titleHint || "",
      });
    } else {
      const domIdx = Math.min(dominantListInfo.idx, deck.slides.length - 1);
      const sl = deck.slides[domIdx];
      setActiveStage({
        fileName,
        kind: resolvedKind,
        slideNumber: domIdx + 1,
        totalSlides: deck.slides.length,
        viewMode: "list",
        visibleRatio: dominantListInfo.share,
        slideTitle: sl?.titleHint || "",
      });
    }
  }, [deck, viewMode, safeIdx, dominantListInfo, fileName, resolvedKind, setActiveStage]);

  // 切换离开当前文档或组件卸载时清理聚焦态
  useEffect(() => {
    return () => {
      clearActiveStageForFile(fileName);
    };
  }, [fileName, clearActiveStageForFile]);

  // 左右方向键翻页
  useEffect(() => {
    if (viewMode !== "slide" || slideCount <= 1) return;
    const onKey = (e: KeyboardEvent) => {
      if (!outerRef.current || outerRef.current.offsetParent === null) return;
      const tag = (e.target as HTMLElement | null)?.tagName;
      if (tag === "INPUT" || tag === "TEXTAREA" || tag === "SELECT") return;
      if (e.key === "ArrowLeft") setCurrentIdx((i) => Math.max(0, i - 1));
      if (e.key === "ArrowRight") setCurrentIdx((i) => Math.min(slideCount - 1, i + 1));
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [viewMode, slideCount]);

  // 翻页时自动将对应页码胶囊平滑滚入视野
  useEffect(() => {
    if (viewMode !== "slide") return;
    const bar = pillBarRef.current;
    if (!bar) return;
    const active = bar.children[safeIdx] as HTMLElement | undefined;
    active?.scrollIntoView({ behavior: "smooth", inline: "center", block: "nearest" });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [safeIdx, viewMode]);

  return (
    <div ref={outerRef} className="space-y-3">
      {/* 顶部控制条：模式切换 + 翻页器 */}
      <div className="flex flex-wrap items-center justify-between gap-2 px-1">
        <div className="inline-flex items-center p-0.5 rounded-full bg-[#F7F7F5] border border-[#E8E6E1] text-[11px]">
          <button
            type="button"
            onClick={() => {
              if (viewMode === "list" && slideCount > 0) {
                setCurrentIdx(Math.min(dominantListInfo.idx, slideCount - 1));
              }
              setViewMode("slide");
            }}
            className={`inline-flex items-center gap-1 px-3 py-1 rounded-full font-semibold transition-all ${
              viewMode === "slide"
                ? "bg-white text-[#B45309] shadow-xs border border-[#F5D7A4]"
                : "text-[#52524E] hover:text-[#151514]"
            }`}
          >
            <MonitorPlay className="w-3.5 h-3.5" />
            单页放映预览
          </button>
          <button
            type="button"
            onClick={() => {
              pinnedListIdxRef.current = safeIdx;
              setDominantListInfo({ idx: safeIdx, share: 1 });
              setViewMode("list");
              requestAnimationFrame(() => {
                listItemRefs.current[safeIdx]?.scrollIntoView({ behavior: "instant", block: "center" });
                recomputeDominantListSlide();
              });
            }}
            className={`inline-flex items-center gap-1 px-3 py-1 rounded-full font-semibold transition-all ${
              viewMode === "list"
                ? "bg-white text-[#B45309] shadow-xs border border-[#F5D7A4]"
                : "text-[#52524E] hover:text-[#151514]"
            }`}
          >
            <LayoutGrid className="w-3.5 h-3.5" />
            全部页纵向平铺
          </button>
        </div>

        {viewMode === "slide" && slideCount > 0 && (
          <div className="flex items-center gap-2 text-xs">
            <button
              type="button"
              disabled={safeIdx <= 0 || loading}
              onClick={() => setCurrentIdx((i) => Math.max(0, i - 1))}
              className="liquid-btn-ghost inline-flex items-center gap-0.5 px-2.5 py-1 rounded-full text-xs font-semibold disabled:opacity-40"
            >
              <ChevronLeft className="w-3.5 h-3.5" />
              上一页
            </button>
            <span className="font-mono font-semibold text-[#52524E] px-2.5 py-0.5 rounded-full bg-white border border-[#E8E6E1] text-[11px]">
              {safeIdx + 1} / {slideCount}
            </span>
            <button
              type="button"
              disabled={safeIdx >= slideCount - 1 || loading}
              onClick={() => setCurrentIdx((i) => Math.min(slideCount - 1, i + 1))}
              className="liquid-btn-ghost inline-flex items-center gap-0.5 px-2.5 py-1 rounded-full text-xs font-semibold disabled:opacity-40"
            >
              下一页
              <ChevronRight className="w-3.5 h-3.5" />
            </button>
          </div>
        )}
        {viewMode === "list" && slideCount > 0 && (
          <div className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-full bg-[#FFF9EE] border border-[#F5D7A4] text-[11px] font-semibold text-[#92400E]">
            <Crosshair className="w-3 h-3 text-[#C97A16] shrink-0" />
            <span>
              当前主视：第 {Math.min(dominantListInfo.idx + 1, slideCount)} 页
              {slideCount > 1 ? `（视野占比 ${Math.round(dominantListInfo.share * 100)}%）` : ""}
            </span>
          </div>
        )}
      </div>

      {/* 1:1 真实视觉画板 */}
      {loading ? (
        <div
          style={{ height: Math.round((displayWidth * 9) / 16) }}
          className="w-full max-w-[920px] mx-auto rounded-2xl bg-white border border-[#E8E6E1] flex flex-col items-center justify-center gap-2 text-xs text-[#78716C]"
        >
          <Loader2 className="w-5 h-5 text-[#C97A16] animate-spin" />
          <span>正在 1:1 渲染 PPTX 真实幻灯片版式（{fileName}）...</span>
        </div>
      ) : errorMsg || !deck ? (
        <div className="w-full max-w-3xl mx-auto p-8 rounded-2xl bg-white border border-[#FECACA] text-center space-y-3">
          <AlertTriangle className="w-6 h-6 text-[#B91C1C] mx-auto" />
          <div className="text-xs font-semibold text-[#151514]">{errorMsg || "未检测到幻灯片页面"}</div>
          <a
            href={`${fileUrl}&download=1`}
            className="liquid-btn-sky inline-flex items-center gap-1.5 px-4 py-2 rounded-full text-xs font-semibold"
          >
            <Download className="w-3.5 h-3.5" />
            下载原版 PPTX 打开查看
          </a>
        </div>
      ) : viewMode === "slide" && currentSlide ? (
        <div className="flex justify-center">
          <MemoRenderedSlideFrame
            slide={currentSlide}
            deckWidthPt={deck.widthPt}
            deckHeightPt={deck.heightPt}
            displayWidthPx={displayWidth}
          />
        </div>
      ) : (
        <div
          ref={listContainerRef}
          className="max-h-[640px] overflow-y-auto scroll-panel space-y-4 flex flex-col items-center py-2 px-1"
        >
          {deck.slides.map((sl, idx) => {
            const isDominant = idx === dominantListInfo.idx;
            return (
              <div
                key={sl.index}
                ref={(el) => {
                  listItemRefs.current[idx] = el;
                }}
                onClick={() => {
                  pinnedListIdxRef.current = idx;
                  setDominantListInfo((prev) =>
                    prev.idx === idx ? prev : { idx, share: Math.max(prev.share, 0.5) }
                  );
                  requestAnimationFrame(recomputeDominantListSlide);
                }}
                className={`space-y-1.5 p-1.5 rounded-[20px] transition-all cursor-pointer ${
                  isDominant
                    ? "bg-[#FFF9EE]/90 ring-2 ring-[#E8963F]/65 shadow-[0_8px_24px_-12px_rgba(184,90,43,0.35)]"
                    : "hover:bg-white/60"
                }`}
                style={{ contentVisibility: "auto", containIntrinsicSize: "auto 560px" }}
              >
                <div className="flex items-center justify-between gap-2 px-1.5">
                  <span
                    className={`text-[11px] font-mono ${
                      isDominant ? "text-[#92400E] font-bold" : "text-[#78716C]"
                    }`}
                  >
                    Slide {sl.index} / {deck.slides.length} · {sl.titleHint}
                  </span>
                  {isDominant && (
                    <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full bg-[#B85A2B] text-white text-[10px] font-semibold shrink-0 shadow-xs">
                      <Crosshair className="w-2.5 h-2.5" />
                      修改偏向页 · {Math.round(dominantListInfo.share * 100)}%
                    </span>
                  )}
                </div>
                <MemoRenderedSlideFrame
                  slide={sl}
                  deckWidthPt={deck.widthPt}
                  deckHeightPt={deck.heightPt}
                  displayWidthPx={Math.max(300, displayWidth - 28)}
                />
              </div>
            );
          })}
        </div>
      )}

      {/* 页码快速跳转胶囊条 */}
      {viewMode === "slide" && deck && deck.slides.length > 1 && (
        <div ref={pillBarRef} className="flex items-center gap-1.5 overflow-x-auto scroll-panel pb-1 pt-0.5">
          {deck.slides.map((sl, i) => (
            <button
              key={sl.index}
              type="button"
              onClick={() => setCurrentIdx(i)}
              className={`shrink-0 px-3 py-1 rounded-full text-[11px] font-semibold transition-all ${
                i === safeIdx
                  ? "bg-[#B85A2B] text-white shadow-xs"
                  : "bg-white border border-[#E8E6E1] text-[#52524E] hover:border-[#F0CFA0] hover:text-[#151514]"
              }`}
            >
              P{sl.index} · {sl.titleHint.slice(0, 8)}
            </button>
          ))}
        </div>
      )}
    </div>
  );
}

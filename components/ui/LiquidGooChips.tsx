"use client";

import React, { useEffect, useId, useLayoutEffect, useRef, useState } from "react";
import { Sparkles } from "lucide-react";
import { springEase } from "@/lib/motion/liquidGlass";

export interface LiquidGooChipItem {
  label: string;
  prompt?: string;
  action?: string;
}

interface LiquidGooChipsProps {
  chips: LiquidGooChipItem[];
  stepKey: number | string;
  disabled?: boolean;
  onSelect: (chip: LiquidGooChipItem) => void;
}

interface ChipRect {
  x: number;
  w: number;
}

/**
 * 源自组件 01「搜索框液态融球胶囊吐出（Search Extrusion）」：
 * - 图字分离架构：底层 .lg-goo-layer-compact 放纯黑 .lg-blob 几何体，通过 SVG #lg-glass-compact 滤镜融合粘滞液桥与玻璃高光
 * - 上层 .lg-ui-layer 叠加锐利可点击胶囊按钮
 * - 每当切换工作流步骤或点击展开/收起，子胶囊以 11% 过冲弹簧从左侧主胶囊中“拉丝吐出”
 */
export function LiquidGooChips({
  chips,
  stepKey,
  disabled = false,
  onSelect,
}: LiquidGooChipsProps) {
  const rawUid = useId();
  const filterId = `lgChipGoo${rawUid.replace(/[^a-zA-Z0-9]/g, "")}`;
  const [expanded, setExpanded] = useState(true);
  const [progress, setProgress] = useState(1);
  const [isAnimating, setIsAnimating] = useState(false);
  const [rects, setRects] = useState<ChipRect[]>([]);
  const [anchorW, setAnchorW] = useState(72);

  const anchorRef = useRef<HTMLButtonElement | null>(null);
  const chipRefs = useRef<Array<HTMLButtonElement | null>>([]);
  const rafRef = useRef<number>(0);
  const progressRef = useRef(1);

  const measure = () => {
    chipRefs.current.length = chips.length;
    const aEl = anchorRef.current;
    const aw = aEl ? Math.ceil(aEl.getBoundingClientRect().width) : 64;
    setAnchorW(aw);

    const next: ChipRect[] = [];
    let cursor = 4 + aw + 8;
    for (let i = 0; i < chips.length; i++) {
      const el = chipRefs.current[i];
      const w = el ? Math.ceil(el.getBoundingClientRect().width) : 84;
      next.push({ x: cursor, w });
      cursor += w + 8;
    }
    setRects(next);
  };

  useLayoutEffect(() => {
    measure();
    // 字体异步加载完成后补测一次，防止中文字宽变化导致胶囊间距微偏
    if (typeof document !== "undefined" && document.fonts?.ready) {
      let alive = true;
      void document.fonts.ready.then(() => {
        if (alive) measure();
      });
      return () => {
        alive = false;
      };
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [chips, stepKey]);

  // 触发弹簧吐出 / 回吸动画
  const animateTo = (target: number, startFrom?: number) => {
    if (rafRef.current) cancelAnimationFrame(rafRef.current);
    const reducedMotion =
      typeof window !== "undefined" &&
      window.matchMedia?.("(prefers-reduced-motion: reduce)").matches;
    if (reducedMotion) {
      progressRef.current = target;
      setProgress(target);
      setIsAnimating(false);
      return;
    }

    setIsAnimating(true);
    const from = startFrom !== undefined ? startFrom : progressRef.current;
    const duration = target > from ? 540 : 320;
    const startTime = performance.now();

    const tick = (now: number) => {
      const t = Math.min(1, (now - startTime) / duration);
      const eased = target > from ? springEase(t) : 1 - Math.pow(1 - t, 3);
      const cur = from + (target - from) * eased;
      progressRef.current = cur;
      setProgress(cur);
      if (t < 1) {
        rafRef.current = requestAnimationFrame(tick);
      } else {
        rafRef.current = 0;
        setIsAnimating(false);
      }
    };
    rafRef.current = requestAnimationFrame(tick);
  };

  // 步骤切换时自动播放一次灵动液桥吐出动画
  useEffect(() => {
    setExpanded(true);
    animateTo(1, 0);
    return () => {
      if (rafRef.current) cancelAnimationFrame(rafRef.current);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [stepKey]);

  const toggleExpanded = () => {
    const next = !expanded;
    setExpanded(next);
    animateTo(next ? 1 : 0);
  };

  const totalWidth =
    rects.length > 0
      ? rects[rects.length - 1].x + rects[rects.length - 1].w + 20
      : anchorW + 16;
  const pillH = 28;
  const padTop = 7;
  const padBottom = 13;

  // 计算每颗胶囊的错峰弹性进度（收尾严格收敛至 1.0，过冲平滑克制不撞出右边界）
  const getStagger = (idx: number): number => {
    if (!isAnimating) return expanded ? 1 : 0;
    const lag = idx * 0.08;
    const raw = (progress - lag) / (1 - lag);
    return Math.max(0, Math.min(1.045, raw));
  };

  return (
    <div className="relative overflow-x-auto no-scrollbar -mx-1 px-1">
      {/* 内联局部 SVG 滤镜：确保 HMR 热更新、Safari/Chrome 与任意路由下 100% 即时生效，绝不丢滤镜变黑 */}
      <svg
        aria-hidden="true"
        focusable="false"
        width="0"
        height="0"
        style={{
          position: "fixed",
          left: 0,
          top: 0,
          width: 0,
          height: 0,
          overflow: "hidden",
          pointerEvents: "none",
        }}
      >
        <defs>
          <filter
            id={filterId}
            x="-20%"
            y="-55%"
            width="140%"
            height="210%"
            colorInterpolationFilters="sRGB"
          >
            <feGaussianBlur in="SourceGraphic" stdDeviation="4.5" result="blur" />
            <feColorMatrix
              in="blur"
              mode="matrix"
              values="1 0 0 0 0  0 1 0 0 0  0 0 1 0 0  0 0 0 21 -9.5"
              result="goo"
            />
            <feGaussianBlur in="goo" stdDeviation="3.6" result="shBlur1" />
            <feOffset in="shBlur1" dx="0" dy="3" result="shOff1" />
            <feFlood floodColor="#1c2536" floodOpacity="0.14" result="shCol1" />
            <feComposite in="shCol1" in2="shOff1" operator="in" result="shadow1" />

            <feFlood floodColor="#fcfcfd" floodOpacity="0.98" result="bodyCol" />
            <feComposite in="bodyCol" in2="goo" operator="in" result="glassBody" />

            <feGaussianBlur in="goo" stdDeviation="3.0" result="inBlur" />
            <feComposite in="goo" in2="inBlur" operator="out" result="innerMask" />
            <feFlood floodColor="#848da0" floodOpacity="0.2" result="innerCol" />
            <feComposite in="innerCol" in2="innerMask" operator="in" result="innerShade" />

            <feMorphology in="goo" operator="erode" radius="1.2" result="eroded" />
            <feComposite in="goo" in2="eroded" operator="out" result="rimMask" />
            <feFlood floodColor="#ffffff" floodOpacity="0.98" result="rimCol" />
            <feComposite in="rimCol" in2="rimMask" operator="in" result="specularRim" />

            <feMerge>
              <feMergeNode in="shadow1" />
              <feMergeNode in="glassBody" />
              <feMergeNode in="innerShade" />
              <feMergeNode in="specularRim" />
            </feMerge>
          </filter>
        </defs>
      </svg>

      <div
        className="relative"
        style={{
          height: `${pillH + padTop + padBottom}px`,
          minWidth: `${Math.max(anchorW + 16, expanded || isAnimating ? totalWidth : anchorW + 16)}px`,
        }}
      >
        {/* 仅在弹簧吐出/回吸动画期间启用 SVG 融球液桥滤镜；静止后无缝交接给零滤镜开销的纯 CSS .lg-chip-surface */}
        {isAnimating && (
          <div
            aria-hidden="true"
            className="pointer-events-none absolute inset-0"
            style={{ filter: `url(#${filterId})` }}
          >
            {/* 主触发胶囊 Blob */}
            <div
              style={{
                position: "absolute",
                left: "4px",
                top: `${padTop}px`,
                width: `${anchorW}px`,
                height: `${pillH}px`,
                borderRadius: "9999px",
                background: "#fbfbfc",
              }}
            />
            {/* 吐出的快捷指令胶囊 Blobs（逐个轻微错峰以形成拉丝液桥） */}
            {chips.map((chip, idx) => {
              const r = rects[idx];
              if (!r) return null;
              const stagger = getStagger(idx);
              const curX = 4 + (r.x - 4) * stagger;
              const curW = Math.max(
                26,
                anchorW * 0.65 + (r.w - anchorW * 0.65) * Math.min(1, stagger)
              );
              const visible = stagger > 0.02;
              return (
                <div
                  key={`blob-${chip.label}`}
                  style={{
                    position: "absolute",
                    left: `${curX}px`,
                    top: `${padTop}px`,
                    width: `${curW}px`,
                    height: `${pillH}px`,
                    borderRadius: "9999px",
                    background: "#fbfbfc",
                    opacity: visible ? 1 : 0,
                  }}
                />
              );
            })}
          </div>
        )}

        {/* 上层清晰 UI 交互层（显式 position: absolute，杜绝被材质类覆写造成双倍位移） */}
        <div className="relative z-10 h-full">
          <button
            ref={anchorRef}
            type="button"
            onClick={toggleExpanded}
            className={`inline-flex items-center gap-1 px-2.5 rounded-full text-[11px] font-bold text-[#16181d] hover:text-[#B85A2B] transition-colors whitespace-nowrap select-none ${
              isAnimating ? "" : "lg-chip-surface"
            }`}
            style={{
              position: "absolute",
              left: "4px",
              top: `${padTop}px`,
              height: `${pillH}px`,
            }}
            title={expanded ? "点击液态收回快捷指令" : "点击液态展开快捷指令"}
          >
            <Sparkles
              className="w-3 h-3 shrink-0 transition-transform duration-300"
              style={{
                color: "var(--lg-accent-hex)",
                transform: expanded ? "rotate(0deg)" : "rotate(-45deg)",
              }}
            />
            <span>快捷</span>
          </button>

          {chips.map((chip, idx) => {
            const r = rects[idx];
            const stagger = getStagger(idx);
            const curX = r ? 4 + (r.x - 4) * stagger : 4 + anchorW + 8;
            const textOpacity = !isAnimating
              ? expanded
                ? 1
                : 0
              : Math.max(0, Math.min(1, (stagger - 0.3) / 0.5));
            const hiddenWhenCollapsed = !expanded && !isAnimating;
            return (
              <button
                key={`ui-${chip.label}`}
                ref={(el) => {
                  chipRefs.current[idx] = el;
                }}
                type="button"
                disabled={disabled || !expanded}
                onClick={() => onSelect(chip)}
                className={`inline-flex items-center px-2.5 rounded-full text-[11px] font-semibold text-[#3f3f3c] hover:text-[#B85A2B] whitespace-nowrap transition-colors disabled:pointer-events-none ${
                  isAnimating ? "" : "lg-chip-surface"
                }`}
                style={{
                  position: "absolute",
                  left: `${curX}px`,
                  top: `${padTop}px`,
                  height: `${pillH}px`,
                  opacity: textOpacity,
                  visibility: hiddenWhenCollapsed ? "hidden" : "visible",
                  pointerEvents: expanded && textOpacity > 0.6 ? "auto" : "none",
                }}
              >
                {chip.label}
              </button>
            );
          })}
        </div>
      </div>
    </div>
  );
}

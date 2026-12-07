"use client";

import React, { useEffect, useLayoutEffect, useRef, useState } from "react";

interface SmoothCollapseProps {
  open: boolean;
  children: React.ReactNode;
  className?: string;
  innerClassName?: string;
  durationMs?: number;
  /** 收起动画结束后是否卸载子树以释放大面板布局与内存开销（默认 true） */
  unmountWhenClosed?: boolean;
}

const EASE_CURVE = "cubic-bezier(0.22, 1, 0.36, 1)";

/**
 * 可随时打断的高帧率平滑展开/收起容器：
 * - 单次精确测量 scrollHeight 并直接驱动 height + opacity + translate3d，无 grid-rows 重排卡顿；
 * - 展开完成后自动恢复 height: auto，支持内部动态增高（如搜索筛选/子项展开）；
 * - 收起完成后可按需卸载重型子树（如 24 家供应商列表），避免隐藏态拖慢整页滚动与重排。
 */
export function SmoothCollapse({
  open,
  children,
  className = "",
  innerClassName = "",
  durationMs = 220,
  unmountWhenClosed = true,
}: SmoothCollapseProps) {
  const [rendered, setRendered] = useState(open);
  const outerRef = useRef<HTMLDivElement | null>(null);
  const innerRef = useRef<HTMLDivElement | null>(null);
  const timerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const initialOpenRef = useRef(open);
  const isFirstEffectRef = useRef(true);
  const wasRenderedRef = useRef(false);

  if (open && !rendered) {
    setRendered(true);
  }

  useEffect(() => {
    return () => {
      if (timerRef.current) clearTimeout(timerRef.current);
    };
  }, []);

  useLayoutEffect(() => {
    const outer = outerRef.current;
    const inner = innerRef.current;
    if (!outer || !inner) {
      wasRenderedRef.current = false;
      return;
    }

    // 因 unmountWhenClosed 卸载后重新挂载时，DOM 上没有任何内联高度约束，
    // 直接测量会得到完整高度导致动画丢失——此时强制从 0 开始播放展开动画
    const justFreshlyMounted = !wasRenderedRef.current;
    wasRenderedRef.current = true;

    if (timerRef.current) {
      clearTimeout(timerRef.current);
      timerRef.current = null;
    }

    const reducedMotion =
      typeof window !== "undefined" &&
      window.matchMedia?.("(prefers-reduced-motion: reduce)").matches;
    const dur = reducedMotion ? 0 : durationMs;

    if (isFirstEffectRef.current) {
      isFirstEffectRef.current = false;
      // 仅当挂载初始态与当前态一致时静默落位（避免页面加载时展开面板闪烁）；
      // 挂载时为收起、之后首次展开的场景必须正常播放展开动画
      if (initialOpenRef.current === open) {
        outer.style.transition = "none";
        inner.style.transition = "none";
        if (open) {
          outer.style.height = "auto";
          outer.style.opacity = "1";
          inner.style.transform = "translate3d(0, 0, 0)";
        } else {
          outer.style.height = "0px";
          outer.style.opacity = "0";
          inner.style.transform = "translate3d(0, -4px, 0)";
        }
        return;
      }
    }

    if (open) {
      const startH = justFreshlyMounted ? 0 : outer.getBoundingClientRect().height;
      outer.style.transition = "none";
      inner.style.transition = "none";
      outer.style.height = `${startH}px`;
      if (startH < 1) {
        outer.style.opacity = "0";
        inner.style.transform = "translate3d(0, -4px, 0)";
      }
      void outer.offsetHeight;

      const targetH = inner.scrollHeight;
      if (dur === 0) {
        outer.style.height = "auto";
        outer.style.opacity = "1";
        inner.style.transform = "translate3d(0, 0, 0)";
        return;
      }

      outer.style.transition = `height ${dur}ms ${EASE_CURVE}, opacity ${Math.round(dur * 0.85)}ms ease-out`;
      inner.style.transition = `transform ${dur}ms ${EASE_CURVE}`;
      outer.style.height = `${targetH}px`;
      outer.style.opacity = "1";
      inner.style.transform = "translate3d(0, 0, 0)";

      timerRef.current = setTimeout(() => {
        timerRef.current = null;
        if (outerRef.current) {
          outerRef.current.style.transition = "none";
          outerRef.current.style.height = "auto";
        }
      }, dur + 24);
    } else {
      const currentH = outer.getBoundingClientRect().height;
      if (dur === 0 || currentH < 1) {
        outer.style.transition = "none";
        outer.style.height = "0px";
        outer.style.opacity = "0";
        if (unmountWhenClosed) setRendered(false);
        return;
      }

      outer.style.transition = "none";
      inner.style.transition = "none";
      outer.style.height = `${currentH}px`;
      outer.style.opacity = "1";
      inner.style.transform = "translate3d(0, 0, 0)";
      void outer.offsetHeight;

      const closeDur = Math.max(150, Math.round(dur * 0.85));
      outer.style.transition = `height ${closeDur}ms ${EASE_CURVE}, opacity ${Math.round(closeDur * 0.8)}ms ease-in`;
      inner.style.transition = `transform ${closeDur}ms ${EASE_CURVE}`;
      outer.style.height = "0px";
      outer.style.opacity = "0";
      inner.style.transform = "translate3d(0, -4px, 0)";

      timerRef.current = setTimeout(() => {
        timerRef.current = null;
        if (unmountWhenClosed) {
          setRendered(false);
        }
      }, closeDur + 24);
    }
  }, [open, rendered, durationMs, unmountWhenClosed]);

  if (!rendered) return null;

  return (
    <div
      ref={outerRef}
      aria-hidden={!open}
      className={`overflow-hidden will-change-[height,opacity] ${
        !open ? "pointer-events-none" : ""
      } ${className}`}
      style={{ contain: "layout style" }}
    >
      <div ref={innerRef} className={`will-change-transform ${innerClassName}`}>
        {children}
      </div>
    </div>
  );
}

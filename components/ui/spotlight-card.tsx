"use client";

import React, { useRef } from "react";
import { cn } from "@/lib/utils";

interface SpotlightCardProps extends React.HTMLAttributes<HTMLDivElement> {
  spotlightColor?: string;
  spotlightSize?: number;
}

/**
 * react-bits 风格光标聚光灯卡片：
 * 纯 CSS 变量更新鼠标坐标，零 React 重渲染，提供克制的暖琥珀纸面微光触感。
 */
export function SpotlightCard({
  children,
  className,
  spotlightColor = "rgba(217, 154, 78, 0.14)",
  spotlightSize = 300,
  onMouseMove,
  onMouseLeave,
  ...props
}: SpotlightCardProps) {
  const ref = useRef<HTMLDivElement | null>(null);

  const handleMove = (e: React.MouseEvent<HTMLDivElement>) => {
    const el = ref.current;
    if (el) {
      const rect = el.getBoundingClientRect();
      el.style.setProperty("--spot-x", `${e.clientX - rect.left}px`);
      el.style.setProperty("--spot-y", `${e.clientY - rect.top}px`);
      el.style.setProperty("--spot-opacity", "1");
    }
    onMouseMove?.(e);
  };

  const handleLeave = (e: React.MouseEvent<HTMLDivElement>) => {
    const el = ref.current;
    if (el) {
      el.style.setProperty("--spot-opacity", "0");
    }
    onMouseLeave?.(e);
  };

  return (
    <div
      ref={ref}
      onMouseMove={handleMove}
      onMouseLeave={handleLeave}
      className={cn(
        "relative overflow-hidden rounded-card border border-border bg-card shadow-card transition-[border-color,box-shadow] duration-200 hover:border-accent-border hover:shadow-card-hover",
        className
      )}
      {...props}
    >
      <div
        aria-hidden="true"
        className="pointer-events-none absolute inset-0 transition-opacity duration-300 motion-reduce:hidden"
        style={{
          opacity: "var(--spot-opacity, 0)",
          background: `radial-gradient(${spotlightSize}px circle at var(--spot-x, 50%) var(--spot-y, 50%), ${spotlightColor}, transparent 72%)`,
        }}
      />
      <div className="relative z-[1]">{children}</div>
    </div>
  );
}

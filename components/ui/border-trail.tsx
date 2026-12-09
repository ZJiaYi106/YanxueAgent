"use client";

import React from "react";
import { cn } from "@/lib/utils";

interface BorderTrailProps {
  active?: boolean;
  className?: string;
  duration?: number;
  borderWidth?: number;
}

/**
 * motion-primitives 风格沿边微光轨迹：
 * 仅在 active=true（如 AI 正在生成方案/配图或思考流进行中）渲染，空闲时零动画开销。
 */
export function BorderTrail({
  active = true,
  className,
  duration = 3.8,
  borderWidth = 1.5,
}: BorderTrailProps) {
  if (!active) return null;
  return (
    <span
      aria-hidden="true"
      className={cn(
        "border-trail-ring pointer-events-none absolute inset-0 rounded-[inherit] z-[1]",
        className
      )}
      style={
        {
          padding: `${borderWidth}px`,
          "--trail-duration": `${duration}s`,
        } as React.CSSProperties
      }
    />
  );
}

"use client";

import React from "react";
import { cn } from "@/lib/utils";

interface TextShimmerProps {
  children: React.ReactNode;
  className?: string;
  duration?: number;
  tone?: "warm" | "ink";
}

/**
 * motion-primitives 风格流光扫字原语：
 * 使用纯 CSS GPU 背景位移，适配暖纸编辑风与 prefers-reduced-motion。
 */
export function TextShimmer({
  children,
  className,
  duration = 2.1,
  tone = "warm",
}: TextShimmerProps) {
  const gradient =
    tone === "warm"
      ? "linear-gradient(105deg, #8C8A84 18%, #B85A2B 45%, #E8A34D 52%, #8C8A84 82%)"
      : "linear-gradient(105deg, #52524E 18%, #151514 44%, #C97A16 52%, #52524E 82%)";

  return (
    <span
      className={cn("text-shimmer inline-block font-medium", className)}
      style={
        {
          backgroundImage: gradient,
          "--shimmer-duration": `${duration}s`,
        } as React.CSSProperties
      }
    >
      {children}
    </span>
  );
}

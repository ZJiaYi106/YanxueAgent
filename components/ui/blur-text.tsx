"use client";

import React from "react";
import { cn } from "@/lib/utils";

interface BlurTextProps {
  text: string;
  className?: string;
  delayStepMs?: number;
  as?: "h1" | "h2" | "h3" | "p" | "span";
}

/**
 * react-bits 风格柔焦入场文字：
 * 中文按词组/字块平滑去模糊呈现，保留完整文本可访问性，弱动效环境自动静止。
 */
export function BlurText({
  text,
  className,
  delayStepMs = 38,
  as: Tag = "h1",
}: BlurTextProps) {
  const segments = React.useMemo(() => {
    // 兼顾中文与英文空格词块：将短词/单字按自然节奏分段
    if (/\s/.test(text)) {
      return text.split(/(\s+)/);
    }
    return Array.from(text);
  }, [text]);

  return (
    <Tag className={cn("inline-flex flex-wrap items-baseline", className)} aria-label={text}>
      {segments.map((seg, idx) =>
        /^\s+$/.test(seg) ? (
          <span key={idx} aria-hidden="true">
            {"\u00A0"}
          </span>
        ) : (
          <span
            key={idx}
            aria-hidden="true"
            className="blur-text-segment inline-block"
            style={{ animationDelay: `${Math.min(idx * delayStepMs, 420)}ms` }}
          >
            {seg}
          </span>
        )
      )}
    </Tag>
  );
}

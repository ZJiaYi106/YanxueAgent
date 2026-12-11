"use client";

import React from "react";

interface LiquidWaveBarsProps {
  active?: boolean;
  color?: string;
}

/**
 * 源自组件 06「灵动岛液态声波条（Music Player Waveform）」：
 * 固定 14px 紧凑宽度，与静态状态点共用同一固定槽位，忙碌态切换时 0px 横向抖动
 */
export function LiquidWaveBars({
  active = true,
  color = "var(--lg-accent-hex)",
}: LiquidWaveBarsProps) {
  const heights = [8, 12, 9, 13, 7];
  const delays = ["0ms", "140ms", "280ms", "90ms", "210ms"];

  return (
    <span
      aria-hidden="true"
      className="inline-flex items-center justify-center gap-[1.5px] w-3.5 h-3.5 shrink-0"
    >
      {heights.map((h, i) => (
        <span
          key={i}
          className={`w-[1.5px] rounded-full ${active ? "lg-wave-bar" : ""}`}
          style={{
            height: `${active ? h : 5}px`,
            backgroundColor: color,
            animationDelay: delays[i],
            opacity: active ? 0.92 : 0.45,
          }}
        />
      ))}
    </span>
  );
}

"use client";

import React from "react";

interface LiquidWaveBarsProps {
  active?: boolean;
  color?: string;
}

/**
 * 源自组件 06「灵动岛 5 柱液态声波条（Music Player Waveform）」：
 * 在 Agent 推理中或 WorkBuddy 后台实时生成时跳动展示活跃态
 */
export function LiquidWaveBars({
  active = true,
  color = "var(--lg-accent-hex)",
}: LiquidWaveBarsProps) {
  const heights = [9, 13, 10, 14, 8];
  const delays = ["0ms", "140ms", "280ms", "90ms", "210ms"];

  return (
    <span
      aria-hidden="true"
      className="inline-flex items-center gap-[2px] h-3.5 px-0.5 shrink-0"
    >
      {heights.map((h, i) => (
        <span
          key={i}
          className={`w-[2px] rounded-full ${active ? "lg-wave-bar" : ""}`}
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

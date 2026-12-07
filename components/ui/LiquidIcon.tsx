"use client";

import React, { useId } from "react";
import { Sparkles, Zap, BookOpen, Presentation } from "lucide-react";

export type LiquidIconName =
  | "brand"
  | "copilot"
  | "workbuddy"
  | "knowledge"
  | "stage";

interface LiquidIconProps {
  name: LiquidIconName;
  size?: number;
  className?: string;
}

/**
 * 与研学智库参考图同款的暖调极简图标徽章配色：
 * - 暖奶油琥珀底 (#FFF9EE) + 暖金细边 (#F5D7A4) + 琥珀图标 (#B45309)
 * - 品牌主标采用墨黑 (#151514) 衬暖白星芒
 */
export function LiquidIcon({ name, size = 32, className = "" }: LiquidIconProps) {
  const iconSize = Math.max(12, Math.round(size * 0.52));
  const uid = useId().replace(/[^a-zA-Z0-9]/g, "");

  if (name === "brand") {
    /**
     * 品牌徽标：暖琥珀玻璃质感 squircle + 双色折纸飞机（研学=探索之旅）
     * - 底：三阶琥珀渐变 + 顶部玻璃流光 + 内缘高光/底部内阴影塑造液态厚度
     * - 形：折纸飞机朝向右上方（前行/探索），上下翼双色折面，尾部拖出一道航迹弧线
     */
    return (
      <span
        style={{
          width: size,
          height: size,
          filter: "drop-shadow(0 2px 5px rgba(180, 83, 9, 0.32)) drop-shadow(0 1px 1.5px rgba(180, 83, 9, 0.22))",
        }}
        className={`inline-flex items-center justify-center shrink-0 select-none ${className}`}
      >
        <svg viewBox="0 0 32 32" width={size} height={size} aria-hidden="true">
          <defs>
            <linearGradient id={`bg-${uid}`} x1="0" y1="0" x2="1" y2="1">
              <stop offset="0%" stopColor="#E8963F" />
              <stop offset="52%" stopColor="#CE6B22" />
              <stop offset="100%" stopColor="#A8461A" />
            </linearGradient>
            <linearGradient id={`sheen-${uid}`} x1="0" y1="0" x2="0.55" y2="1">
              <stop offset="0%" stopColor="#FFFFFF" stopOpacity="0.5" />
              <stop offset="38%" stopColor="#FFFFFF" stopOpacity="0.12" />
              <stop offset="62%" stopColor="#FFFFFF" stopOpacity="0" />
            </linearGradient>
            <linearGradient id={`depth-${uid}`} x1="0" y1="0" x2="0" y2="1">
              <stop offset="0%" stopColor="#7A2E0C" stopOpacity="0" />
              <stop offset="100%" stopColor="#7A2E0C" stopOpacity="0.28" />
            </linearGradient>
            <linearGradient id={`wing-top-${uid}`} x1="0" y1="0" x2="0.6" y2="1">
              <stop offset="0%" stopColor="#FFFBF2" />
              <stop offset="100%" stopColor="#FFE9C8" />
            </linearGradient>
            <linearGradient id={`wing-fin-${uid}`} x1="0" y1="0" x2="0.4" y2="1">
              <stop offset="0%" stopColor="#F2C48C" />
              <stop offset="100%" stopColor="#E8A860" />
            </linearGradient>
          </defs>

          {/* 徽章底： squircle + 玻璃流光 + 底部厚度 + 内缘高光 */}
          <rect x="0.6" y="0.6" width="30.8" height="30.8" rx="9.4" fill={`url(#bg-${uid})`} />
          <rect x="0.6" y="0.6" width="30.8" height="30.8" rx="9.4" fill={`url(#sheen-${uid})`} />
          <rect x="0.6" y="0.6" width="30.8" height="30.8" rx="9.4" fill={`url(#depth-${uid})`} />
          <rect x="1.1" y="1.1" width="29.8" height="29.8" rx="8.9" fill="none" stroke="#FFE1B8" strokeOpacity="0.55" strokeWidth="0.7" />

          {/* 航迹弧线：自左下升起，指向机腹 */}
          <path
            d="M 5.4 24.8 Q 4.6 17.8 10.2 15.4"
            fill="none"
            stroke="#FFE9C8"
            strokeOpacity="0.6"
            strokeWidth="1.15"
            strokeLinecap="round"
            strokeDasharray="0.1 2.6"
          />

          {/* 折纸飞机：上翼（亮）+ 下鳍（暖阴影）双色折面，机头指向右上 */}
          <path d="M 24.6 7.4 L 7.6 13.1 L 14.9 15.7 Z" fill={`url(#wing-top-${uid})`} />
          <path d="M 24.6 7.4 L 14.9 15.7 L 12.4 23.4 Z" fill={`url(#wing-fin-${uid})`} />
          {/* 机翼折痕高光 */}
          <path d="M 24.6 7.4 L 14.9 15.7" stroke="#FFFDF8" strokeOpacity="0.85" strokeWidth="0.7" strokeLinecap="round" />
        </svg>
      </span>
    );
  }

  if (name === "copilot") {
    return (
      <span
        style={{ width: size, height: size }}
        className={`inline-flex items-center justify-center shrink-0 rounded-xl bg-[#FFF9EE] text-[#C97A16] border border-[#F5D7A4] select-none ${className}`}
      >
        <Sparkles style={{ width: iconSize, height: iconSize }} />
      </span>
    );
  }

  if (name === "workbuddy") {
    return (
      <span
        style={{ width: size, height: size }}
        className={`inline-flex items-center justify-center shrink-0 rounded-[26%] bg-[#FFF9EE] text-[#C97A16] border border-[#F5D7A4] select-none ${className}`}
      >
        <Zap style={{ width: iconSize, height: iconSize }} />
      </span>
    );
  }

  if (name === "knowledge") {
    return (
      <span
        style={{ width: size, height: size }}
        className={`inline-flex items-center justify-center shrink-0 rounded-[26%] bg-[#FFF9EE] text-[#C97A16] border border-[#F5D7A4] select-none ${className}`}
      >
        <BookOpen style={{ width: iconSize, height: iconSize }} />
      </span>
    );
  }

  return (
    <span
      style={{ width: size, height: size }}
      className={`inline-flex items-center justify-center shrink-0 rounded-[26%] bg-[#FFF9EE] text-[#C97A16] border border-[#F5D7A4] select-none ${className}`}
    >
      <Presentation style={{ width: iconSize, height: iconSize }} />
    </span>
  );
}

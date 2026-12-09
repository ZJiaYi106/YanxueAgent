"use client";

import React from "react";
import { cn } from "@/lib/utils";

const DIGITS = [0, 1, 2, 3, 4, 5, 6, 7, 8, 9];
const DIGIT_HEIGHT_EM = 1.2;

/**
 * 单个数字滚轮：
 * 外层保持 overflow: visible 并以隐形 "0" 撑起真实字体基线（避免 CSS 规范中
 * overflow:hidden inline-block 把基线推到底边导致数字高于同行文字/¥符号），
 * 裁切窗口与十行竖向轨道放在 absolute inset-0 内部，像素级对齐同行文字。
 */
function DigitRoller({ digit }: { digit: number }) {
  const safeDigit = Number.isInteger(digit) && digit >= 0 && digit <= 9 ? digit : 0;
  return (
    <span
      className="relative inline-block w-[0.64em] text-center select-none"
      style={{ height: `${DIGIT_HEIGHT_EM}em`, lineHeight: `${DIGIT_HEIGHT_EM}em` }}
    >
      <span className="invisible pointer-events-none" aria-hidden="true">
        0
      </span>
      <span className="absolute inset-0 overflow-hidden">
        <span
          className="absolute inset-x-0 top-0 flex flex-col transition-transform duration-500 ease-[cubic-bezier(0.22,1,0.36,1)] motion-reduce:transition-none will-change-transform"
          style={{ transform: `translate3d(0, -${safeDigit * DIGIT_HEIGHT_EM}em, 0)` }}
        >
          {DIGITS.map((n) => (
            <span
              key={n}
              className="block w-full shrink-0 text-center"
              style={{ height: `${DIGIT_HEIGHT_EM}em`, lineHeight: `${DIGIT_HEIGHT_EM}em` }}
              aria-hidden={n !== safeDigit}
            >
              {n}
            </span>
          ))}
        </span>
      </span>
    </span>
  );
}

interface SlidingNumberProps {
  value: number;
  className?: string;
  prefix?: string;
  suffix?: string;
  useGrouping?: boolean;
}

/**
 * 机械滚轮数字：
 * 预算变动、团组人数、质检评分变化时平滑竖向滚动，等宽防抖动且与同行文字基线精确齐平。
 */
export function SlidingNumber({
  value,
  className,
  prefix = "",
  suffix = "",
  useGrouping = false,
}: SlidingNumberProps) {
  const safeVal = Number.isFinite(value) ? Math.round(value) : 0;
  const formatted = useGrouping
    ? Math.abs(safeVal).toLocaleString("zh-CN")
    : String(Math.abs(safeVal));
  const isNegative = safeVal < 0;

  return (
    <span
      className={cn("inline-flex items-baseline tabular-nums", className)}
      style={{ lineHeight: `${DIGIT_HEIGHT_EM}em` }}
      aria-label={`${prefix}${isNegative ? "-" : ""}${formatted}${suffix}`}
    >
      {prefix && <span>{prefix}</span>}
      {isNegative && <span>-</span>}
      {formatted.split("").map((ch, idx) =>
        ch >= "0" && ch <= "9" ? (
          <DigitRoller key={`d-${formatted.length - idx}`} digit={Number(ch)} />
        ) : (
          <span key={`s-${idx}`} className="inline-block">
            {ch}
          </span>
        )
      )}
      {suffix && <span>{suffix}</span>}
    </span>
  );
}

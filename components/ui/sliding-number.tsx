"use client";

import React from "react";
import { cn } from "@/lib/utils";

const DIGITS = [0, 1, 2, 3, 4, 5, 6, 7, 8, 9];

function DigitRoller({ digit }: { digit: number }) {
  return (
    <span className="relative inline-flex h-[1.08em] w-[0.64em] overflow-hidden align-baseline justify-center">
      <span
        className="flex flex-col transition-transform duration-500 ease-[cubic-bezier(0.22,1,0.36,1)] motion-reduce:transition-none will-change-transform"
        style={{ transform: `translate3d(0, -${digit * 10}%, 0)` }}
      >
        {DIGITS.map((n) => (
          <span
            key={n}
            className="h-[1.08em] leading-[1.08em] flex items-center justify-center"
            aria-hidden={n !== digit}
          >
            {n}
          </span>
        ))}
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
 * motion-primitives 风格机械滚轮数字：
 * 预算变动、生图进度张数、质检评分变化时平滑竖向滚动，等宽防抖动。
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

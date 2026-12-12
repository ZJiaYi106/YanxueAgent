"use client";

import React, { useState } from "react";
import { CheckCircle2, Sparkles, X } from "lucide-react";

export interface LiquidToastItem {
  id: string;
  title?: string;
  message: string;
  tone?: "success" | "info" | "accent";
  createdAt: number;
}

interface LiquidToastStackProps {
  items: LiquidToastItem[];
  onDismiss: (id: string) => void;
}

/**
 * 源自组件 03「通知堆叠（Notifications）」：
 * - 多条通知以 10px 纵向错落 + 水平内缩叠放成立体液态玻璃卡片堆
 * - 鼠标悬停时错峰 70ms 平滑展开；点击关闭时触发 +180px 右滑 + blur(7px) 动态模糊消散
 */
export function LiquidToastStack({ items, onDismiss }: LiquidToastStackProps) {
  const [hovered, setHovered] = useState(false);
  const [dismissingIds, setDismissingIds] = useState<Record<string, boolean>>({});

  if (items.length === 0) return null;

  const visible = items.slice(0, 3);

  const triggerDismiss = (id: string) => {
    setDismissingIds((prev) => ({ ...prev, [id]: true }));
    window.setTimeout(() => {
      onDismiss(id);
      setDismissingIds((prev) => {
        const next = { ...prev };
        delete next[id];
        return next;
      });
    }, 240);
  };

  return (
    <div
      onMouseEnter={() => setHovered(true)}
      onMouseLeave={() => setHovered(false)}
      className="fixed bottom-5 right-5 z-50 w-[308px] max-w-[88vw] select-none"
      style={{
        height: hovered ? `${visible.length * 64}px` : `${56 + (visible.length - 1) * 10}px`,
        transition: "height 320ms cubic-bezier(0.34, 1.24, 0.64, 1)",
      }}
    >
      {visible.map((item, idx) => {
        const isDismissing = Boolean(dismissingIds[item.id]);
        const stackY = hovered ? idx * 62 : idx * 10;
        const stackScale = hovered ? 1 : 1 - idx * 0.04;
        const stackOpacity = hovered ? 1 : 1 - idx * 0.16;

        return (
          <div
            key={item.id}
            style={{
              position: "absolute",
              bottom: 0,
              left: 0,
              right: 0,
              zIndex: visible.length - idx,
              transform: `translate3d(0, ${-stackY}px, 0) scale(${stackScale})`,
              opacity: stackOpacity,
              transition: `transform 360ms cubic-bezier(0.34, 1.28, 0.64, 1) ${idx * 55}ms, opacity 240ms ease ${idx * 45}ms`,
            }}
          >
            <div
              onClick={() => triggerDismiss(item.id)}
              role="button"
              tabIndex={0}
              onKeyDown={(e) => {
                if (e.key === "Enter" || e.key === " ") triggerDismiss(item.id);
              }}
              className={`lg-surface group cursor-pointer rounded-[18px] px-3.5 py-2.5 flex items-center gap-2.5 ${
                isDismissing ? "lg-toast-dismiss" : "animate-toast-in"
              }`}
              title="点击右滑消散提示"
            >
              <span
                className="w-7 h-7 rounded-[10px] flex items-center justify-center shrink-0 text-white shadow-xs"
                style={{
                  background:
                    item.tone === "accent"
                      ? "linear-gradient(135deg, #E8963F, #B85A2B)"
                      : "linear-gradient(135deg, #34D399, #059669)",
                }}
              >
                {item.tone === "accent" ? (
                  <Sparkles className="w-3.5 h-3.5" />
                ) : (
                  <CheckCircle2 className="w-3.5 h-3.5" />
                )}
              </span>

              <div className="min-w-0 flex-1">
                <div className="text-[11px] font-bold text-[#16181d] leading-tight">
                  {item.title || "研学 Studio 实时同步"}
                </div>
                <div className="text-[11px] text-[#52524e] truncate mt-0.5 leading-snug">
                  {item.message}
                </div>
              </div>

              <X className="w-3.5 h-3.5 text-[#8a8f99] opacity-0 group-hover:opacity-100 transition-opacity shrink-0" />
            </div>
          </div>
        );
      })}
    </div>
  );
}

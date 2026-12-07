"use client";

import React, { useEffect } from "react";

interface ModalShellProps {
  open: boolean;
  onClose: () => void;
  children: React.ReactNode;
  /** 面板额外类名（宽度/高度定制） */
  panelClassName?: string;
  /** 点击背板是否关闭（默认 true） */
  closeOnBackdrop?: boolean;
  ariaLabel?: string;
}

/**
 * 统一模态弹窗外壳：
 * - 背板淡入 + 面板 GPU 弹入（transform/opacity，零布局重排）；
 * - Escape 键关闭、点击背板关闭；
 * - 打开期间锁定 body 滚动，避免背后页面滚动穿透。
 */
export function ModalShell({
  open,
  onClose,
  children,
  panelClassName = "",
  closeOnBackdrop = true,
  ariaLabel,
}: ModalShellProps) {
  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        e.stopPropagation();
        onClose();
      }
    };
    window.addEventListener("keydown", onKey);
    const prevOverflow = document.body.style.overflow;
    document.body.style.overflow = "hidden";
    return () => {
      window.removeEventListener("keydown", onKey);
      document.body.style.overflow = prevOverflow;
    };
  }, [open, onClose]);

  if (!open) return null;

  return (
    <div
      className="animate-modal-backdrop fixed inset-0 z-50 bg-[#151514]/25 backdrop-blur-[2px] flex items-center justify-center p-4"
      onMouseDown={(e) => {
        if (closeOnBackdrop && e.target === e.currentTarget) onClose();
      }}
      role="dialog"
      aria-modal="true"
      aria-label={ariaLabel}
    >
      <div
        className={`animate-modal-panel bg-white border border-[#E8E6E1] shadow-2xl rounded-[24px] w-full max-w-2xl max-h-[84vh] flex flex-col overflow-hidden ${panelClassName}`}
        onMouseDown={(e) => e.stopPropagation()}
      >
        {children}
      </div>
    </div>
  );
}

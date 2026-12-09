"use client";

import React, { useEffect, useId } from "react";

interface ModalShellProps {
  open: boolean;
  onClose: () => void;
  children: React.ReactNode;
  /** 面板额外类名（宽度/高度定制） */
  panelClassName?: string;
  /** 背板额外类名（如嵌套弹窗提升 z-index） */
  backdropClassName?: string;
  /** 点击背板是否关闭（默认 true） */
  closeOnBackdrop?: boolean;
  ariaLabel?: string;
}

// 轻量全局模态栈：保证嵌套弹窗时仅栈顶响应 Escape，且仅当最后一个弹窗关闭后才释放 body 滚动锁
const modalStack: string[] = [];
let savedBodyOverflow: string | null = null;

/**
 * 统一模态弹窗外壳：
 * - 背板淡入 + 面板 GPU 弹入（transform/opacity，零布局重排）；
 * - 嵌套安全：仅栈顶弹窗响应 Escape 键、打开期间锁定 body 滚动且不互相覆盖。
 */
export function ModalShell({
  open,
  onClose,
  children,
  panelClassName = "",
  backdropClassName = "",
  closeOnBackdrop = true,
  ariaLabel,
}: ModalShellProps) {
  const modalId = useId();

  useEffect(() => {
    if (!open) return;

    if (modalStack.length === 0) {
      savedBodyOverflow = document.body.style.overflow;
      document.body.style.overflow = "hidden";
    }
    modalStack.push(modalId);

    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape" && modalStack[modalStack.length - 1] === modalId) {
        e.stopPropagation();
        onClose();
      }
    };
    window.addEventListener("keydown", onKey);

    return () => {
      window.removeEventListener("keydown", onKey);
      const idx = modalStack.lastIndexOf(modalId);
      if (idx >= 0) modalStack.splice(idx, 1);
      if (modalStack.length === 0 && savedBodyOverflow !== null) {
        document.body.style.overflow = savedBodyOverflow;
        savedBodyOverflow = null;
      }
    };
  }, [open, onClose, modalId]);

  if (!open) return null;

  return (
    <div
      className={`animate-modal-backdrop fixed inset-0 z-50 bg-[#151514]/28 backdrop-blur-[2px] flex items-center justify-center p-4 ${backdropClassName}`}
      onMouseDown={(e) => {
        if (closeOnBackdrop && e.target === e.currentTarget) onClose();
      }}
      role="dialog"
      aria-modal="true"
      aria-label={ariaLabel}
    >
      <div
        className={`animate-modal-panel bg-white border border-border shadow-2xl rounded-[24px] w-full max-w-2xl max-h-[84vh] flex flex-col overflow-hidden ${panelClassName}`}
        onMouseDown={(e) => e.stopPropagation()}
      >
        {children}
      </div>
    </div>
  );
}

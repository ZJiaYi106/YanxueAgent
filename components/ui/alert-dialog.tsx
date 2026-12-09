"use client";

import React from "react";
import { AlertTriangle } from "lucide-react";
import { ModalShell } from "@/components/ui/ModalShell";
import { Button } from "@/components/ui/button";

interface ConfirmDialogProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  title: string;
  description: string;
  confirmLabel?: string;
  cancelLabel?: string;
  variant?: "destructive" | "default";
  onConfirm: () => void;
}

/**
 * shadcn/ui AlertDialog 风格无障碍二次确认弹窗：
 * 用于高破坏性操作（删除项目、清空草稿等），统一视觉、支持 Escape 与背景滚动锁。
 */
export function ConfirmDialog({
  open,
  onOpenChange,
  title,
  description,
  confirmLabel = "确认执行",
  cancelLabel = "取消",
  variant = "destructive",
  onConfirm,
}: ConfirmDialogProps) {
  return (
    <ModalShell
      open={open}
      onClose={() => onOpenChange(false)}
      backdropClassName="z-[65] bg-[#151514]/40"
      panelClassName="max-w-md rounded-[22px]"
      ariaLabel={title}
    >
      <div className="p-6">
        <div className="flex items-start gap-3.5">
          <div
            className={`w-10 h-10 rounded-2xl flex items-center justify-center shrink-0 border ${
              variant === "destructive"
                ? "bg-rose-50 border-rose-200 text-rose-600"
                : "bg-accent border-accent-border text-accent-foreground"
            }`}
          >
            <AlertTriangle className="w-5 h-5" strokeWidth={1.75} aria-hidden="true" />
          </div>
          <div className="min-w-0 flex-1">
            <h3 className="text-[15px] font-bold text-foreground">{title}</h3>
            <p className="mt-1.5 text-xs leading-relaxed text-muted-foreground">{description}</p>
          </div>
        </div>

        <div className="mt-6 flex items-center justify-end gap-2">
          <Button variant="outline" size="sm" onClick={() => onOpenChange(false)}>
            {cancelLabel}
          </Button>
          <Button
            variant={variant === "destructive" ? "destructive" : "default"}
            size="sm"
            onClick={() => {
              onConfirm();
              onOpenChange(false);
            }}
          >
            {confirmLabel}
          </Button>
        </div>
      </div>
    </ModalShell>
  );
}

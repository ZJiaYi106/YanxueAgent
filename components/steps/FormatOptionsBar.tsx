"use client";

import React from "react";
import {
  Check,
  FileText,
  Presentation,
  Printer,
  FileCode2,
  RectangleHorizontal,
  RectangleVertical,
  Layers,
} from "lucide-react";
import { ExportDocFormat, PageLayoutMode } from "@/types/project";

export const DOC_FORMAT_OPTIONS: Array<{
  id: ExportDocFormat;
  label: string;
  desc: string;
  icon: React.ReactNode;
}> = [
  {
    id: "docx",
    label: "Word (.docx)",
    desc: "正式排版文档",
    icon: <FileText className="w-3.5 h-3.5 text-accent-foreground" strokeWidth={1.75} />,
  },
  {
    id: "pptx",
    label: "PPT (.pptx)",
    desc: "汇报宣讲幻灯片",
    icon: <Presentation className="w-3.5 h-3.5 text-orange-500" />,
  },
  {
    id: "pdf",
    label: "PDF",
    desc: "高清定稿 PDF",
    icon: <Printer className="w-3.5 h-3.5 text-rose-500" />,
  },
  {
    id: "md",
    label: "Markdown (.md)",
    desc: "轻量纯文本源码",
    icon: <FileCode2 className="w-3.5 h-3.5 text-slate-500" />,
  },
];

export const PAGE_LAYOUT_OPTIONS: Array<{
  id: PageLayoutMode;
  label: string;
  desc: string;
  icon: React.ReactNode;
}> = [
  {
    id: "landscape_16_9",
    label: "横版 16:9（PPT）",
    desc: "宽屏 16:9 汇报比例（297×167mm / 13.33×7.5in），方案默认推荐",
    icon: <RectangleHorizontal className="w-3.5 h-3.5" />,
  },
  {
    id: "portrait_a4",
    label: "竖版 A4",
    desc: "标准竖版 A4 装订比例（210×297mm），学生手册默认推荐",
    icon: <RectangleVertical className="w-3.5 h-3.5" />,
  },
  {
    id: "portrait_a5",
    label: "竖版 A5",
    desc: "便携口袋手册比例（148×210mm），适合学生随身携带与快速翻阅",
    icon: <RectangleVertical className="w-3.5 h-3.5" />,
  },
];

const PAGE_COUNT_PRESETS = [0, 12, 16, 20, 24];

interface FormatOptionsBarProps {
  title?: string;
  selected: ExportDocFormat[];
  onToggle: (fmt: ExportDocFormat) => void;
  pageLayout?: PageLayoutMode;
  onChangePageLayout?: (mode: PageLayoutMode) => void;
  pageCount?: number;
  onChangePageCount?: (count: number) => void;
  compact?: boolean;
  allowEmpty?: boolean;
  includeA5?: boolean;
}

export function FormatOptionsBar({
  title = "输出交付格式可选项：",
  selected,
  onToggle,
  pageLayout,
  onChangePageLayout,
  pageCount = 0,
  onChangePageCount,
  compact = false,
  allowEmpty = false,
  includeA5 = false,
}: FormatOptionsBarProps) {
  return (
    <div
      className={`flex flex-wrap items-center justify-between gap-x-4 gap-y-2 rounded-xl border border-slate-200/80 bg-slate-50/90 ${
        compact ? "px-3 py-2" : "px-4 py-2.5"
      }`}
    >
      <div className="flex flex-wrap items-center gap-x-4 gap-y-2">
        <div className="flex items-center gap-1.5 shrink-0">
          <span className="text-xs font-semibold text-slate-600">{title}</span>
          {allowEmpty && selected.length === 0 && (
            <span className="px-1.5 py-0.5 rounded bg-slate-200/70 text-[10px] font-medium text-slate-500">
              未选（不打包）
            </span>
          )}
        </div>
        <div className="flex flex-wrap items-center gap-3">
          {DOC_FORMAT_OPTIONS.map((opt) => {
            const active = selected.includes(opt.id);
            return (
              <button
                key={opt.id}
                type="button"
                onClick={() => onToggle(opt.id)}
                className="inline-flex items-center gap-1.5 text-xs text-slate-700 hover:text-slate-950 select-none transition-colors"
                title={opt.desc}
              >
                <span
                  className={`w-4 h-4 rounded-[4px] border flex items-center justify-center transition-colors shrink-0 ${
                    active
                      ? "bg-primary border-primary text-primary-foreground"
                      : "bg-background border-input hover:border-ring"
                  }`}
                >
                  {active && <Check className="w-3 h-3 stroke-[3]" />}
                </span>
                {opt.icon}
                <span className={active ? "font-semibold text-slate-900" : "font-medium text-slate-600"}>
                  {opt.label}
                </span>
              </button>
            );
          })}
        </div>
      </div>

      <div className="flex flex-wrap items-center gap-x-3.5 gap-y-2 min-w-0 max-w-full">
        {pageLayout && onChangePageLayout && (
          <div className="flex flex-wrap items-center gap-1.5 min-w-0 max-w-full">
            <span className="text-xs font-semibold text-slate-600 whitespace-nowrap">版面比例：</span>
            <div className="inline-flex flex-wrap rounded-lg border border-slate-200 bg-white p-0.5 gap-0.5 max-w-full">
              {(includeA5 ? PAGE_LAYOUT_OPTIONS : PAGE_LAYOUT_OPTIONS.filter((opt) => opt.id !== "portrait_a5")).map((opt) => {
                const active = pageLayout === opt.id;
                return (
                  <button
                    key={opt.id}
                    type="button"
                    onClick={() => onChangePageLayout(opt.id)}
                    title={opt.desc}
                    className={`inline-flex items-center gap-1 px-2 py-1 rounded-md text-[11px] font-medium whitespace-nowrap transition-colors ${
                      active
                        ? "bg-primary text-primary-foreground shadow-sm"
                        : "text-[#52524E] hover:text-foreground hover:bg-secondary"
                    }`}
                  >
                    {opt.icon}
                    <span>{opt.label}</span>
                  </button>
                );
              })}
            </div>
          </div>
        )}

        {onChangePageCount && (
          <div className="flex flex-wrap items-center gap-1.5 min-w-0 max-w-full">
            <span className="inline-flex items-center gap-1 text-xs font-semibold text-slate-600 whitespace-nowrap">
              <Layers className="w-3.5 h-3.5 text-accent-foreground" strokeWidth={1.75} />
              页数：
            </span>
            <div className="inline-flex flex-wrap items-center rounded-lg border border-slate-200 bg-white p-0.5 gap-0.5">
              {PAGE_COUNT_PRESETS.map((num) => {
                const active = (pageCount || 0) === num;
                return (
                  <button
                    key={num}
                    type="button"
                    onClick={() => onChangePageCount(num)}
                    className={`px-2 py-1 rounded-md text-[11px] font-medium whitespace-nowrap transition-colors ${
                      active
                        ? "bg-primary text-primary-foreground shadow-sm"
                        : "text-[#52524E] hover:text-foreground hover:bg-secondary"
                    }`}
                  >
                    {num === 0 ? "自动" : `${num}页`}
                  </button>
                );
              })}
            </div>
            <div className="inline-flex items-center gap-1 shrink-0">
              <input
                type="text"
                inputMode="numeric"
                value={pageCount > 0 ? String(pageCount) : ""}
                placeholder="自定义"
                onChange={(e) => {
                  const raw = e.target.value.replace(/[^\d]/g, "");
                  if (!raw) {
                    onChangePageCount(0);
                    return;
                  }
                  const n = Math.min(60, parseInt(raw, 10) || 0);
                  onChangePageCount(n);
                }}
                onBlur={() => {
                  if (pageCount > 0 && pageCount < 4) {
                    onChangePageCount(4);
                  }
                }}
                className="w-16 px-2 py-1 rounded-lg border border-input bg-background text-[11px] font-mono text-foreground focus:border-ring focus:outline-none"
                title="输入 4~60 之间的精准总页数，留空或 0 为智能自适应"
              />
              <span className="text-[11px] text-slate-500">页</span>
            </div>
          </div>
        )}
      </div>
    </div>
  );
}

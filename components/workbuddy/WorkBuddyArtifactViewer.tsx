"use client";

import React, { useEffect, useRef, useState } from "react";
import ReactMarkdown from "react-markdown";
import remarkGfm from "remark-gfm";
import {
  FileText,
  Presentation,
  FileCode2,
  Download,
  Trash2,
  FileUp,
  Sparkles,
  Loader2,
} from "lucide-react";
import { WorkBuddyArtifact, WorkBuddySlideFocusRequest } from "@/types/workbuddy";
import { PptxVisualViewer } from "./PptxVisualViewer";
import { PdfPresentationStage } from "./PdfPresentationStage";
import { LiquidIcon } from "@/components/ui/LiquidIcon";

interface WorkBuddyArtifactViewerProps {
  artifacts: WorkBuddyArtifact[];
  sectionLabel: string;
  remodeling?: boolean;
  focusSlide?: WorkBuddySlideFocusRequest | null;
  onFocusConsumed?: (nonce: string) => void;
  onVisualRemodel?: (artifact: WorkBuddyArtifact) => void;
  onImportToEditor?: (artifact: WorkBuddyArtifact) => void;
  onRemoveArtifact?: (fileName: string) => void;
}

const SOURCE_LABELS: Record<WorkBuddyArtifact["source"], string> = {
  codebuddy_cli: "WorkBuddy 实测生成",
  enterprise_wma: "企业版 WMA",
  mcp: "MCP 推送",
  webhook: "Webhook 推送",
  local_folder: "本地同步",
};

function focusMatchesArtifact(focus: WorkBuddySlideFocusRequest, artifact: WorkBuddyArtifact): boolean {
  if (focus.fileName) return artifact.fileName === focus.fileName;
  if (focus.kind === "handbook") return artifact.target === "handbook_student" || artifact.target === "handbook_teacher";
  if (focus.kind === "proposal") return artifact.target === "proposal";
  return true;
}

export function WorkBuddyArtifactViewer({
  artifacts,
  sectionLabel,
  remodeling = false,
  focusSlide = null,
  onFocusConsumed,
  onVisualRemodel,
  onImportToEditor,
  onRemoveArtifact,
}: WorkBuddyArtifactViewerProps) {
  const [selectedId, setSelectedId] = useState<string>(artifacts[0]?.id || "");
  const prevTopIdRef = useRef<string>(artifacts[0]?.id || "");

  useEffect(() => {
    if (artifacts.length === 0) return;
    const topId = artifacts[0].id;
    // 只有“真正出现了一个新文件/新版本”时才自动切到顶部；
    // 同一文件只是 updatedAt 刷新时，绝不能打断用户正在查看的版本。
    if (topId !== prevTopIdRef.current) {
      prevTopIdRef.current = topId;
      setSelectedId(topId);
      return;
    }
    if (!artifacts.some((a) => a.id === selectedId)) {
      setSelectedId(artifacts[0].id);
    }
  }, [artifacts, selectedId]);

  const autoFocusedNonceRef = useRef<string | null>(null);

  // 若一次编辑明确指向某个文件/版本，先自动切到该文件，再把页码焦点只传给这个文件。
  // 这样不会在《研学方案》和《研学手册》、或学生版/教师版之间串跳。
  useEffect(() => {
    if (!focusSlide || autoFocusedNonceRef.current === focusSlide.nonce) return;
    const match = artifacts.find((a) => focusMatchesArtifact(focusSlide, a));
    if (!match) return;
    autoFocusedNonceRef.current = focusSlide.nonce;
    // 即使 match 已经是当前渲染帧的 selectedId，也必须再排一次目标选择，
    // 避免前一个 effect 因新文件出现而排队切到顶部后覆盖本次编辑目标。
    setSelectedId(match.id);
  }, [artifacts, focusSlide, selectedId]);

  if (artifacts.length === 0) return null;

  const active = artifacts.find((a) => a.id === selectedId) || artifacts[0];
  const slides = active.slides || [];
  const activeFocusSlide = focusSlide && focusMatchesArtifact(focusSlide, active) ? focusSlide : null;

  const getFormatBadge = (fmt: WorkBuddyArtifact["format"]) => {
    switch (fmt) {
      case "pptx":
        return (
          <span className="inline-flex items-center gap-1 px-1.5 py-0.5 rounded bg-orange-500/15 text-orange-600 text-[10px] font-bold">
            <Presentation className="w-3 h-3" /> PPTX
          </span>
        );
      case "docx":
        return (
          <span className="inline-flex items-center gap-1 px-1.5 py-0.5 rounded bg-primary/10 text-primary border border-primary/20 text-[10px] font-bold">
            <FileText className="w-3 h-3" /> DOCX
          </span>
        );
      case "pdf":
        return (
          <span className="inline-flex items-center gap-1 px-1.5 py-0.5 rounded bg-[#FFF9EE] text-[#B45309] border border-[#F5D7A4]/70 text-[10px] font-bold">
            <FileText className="w-3 h-3" /> PDF
          </span>
        );
      default:
        return (
          <span className="inline-flex items-center gap-1 px-1.5 py-0.5 rounded bg-slate-200 text-slate-700 text-[10px] font-bold">
            <FileCode2 className="w-3 h-3" /> MD
          </span>
        );
    }
  };

  return (
    <div className="liquid-glass-card liquid-glass-sheen rounded-[24px] overflow-hidden">
      {/* 纯白暖调演播舞台顶栏 */}
      <div className="relative z-10 px-4 py-3 bg-white border-b border-[#E8E6E1] flex flex-wrap items-center justify-between gap-2.5">
        <div className="flex items-center gap-3 min-w-0">
          <LiquidIcon name="stage" size={34} />
          <div className="min-w-0">
            <div className="flex items-center gap-2 flex-wrap">
              <span className="text-[13.5px] font-extrabold text-[#151514] tracking-tight">
                {sectionLabel}演播舞台
              </span>
              <span className="inline-flex items-center gap-1 text-[10px] px-2.5 py-0.5 rounded-full bg-[#F7F7F5] text-[#52524E] border border-[#E8E6E1] font-semibold">
                <span className="w-1.5 h-1.5 rounded-full bg-[#10B981]" />
                {SOURCE_LABELS[active.source]}
              </span>
              <span className="text-[11px] text-[#8C8A84] font-medium hidden sm:inline">
                更新于 {new Date(active.updatedAt).toLocaleTimeString("zh-CN")}
              </span>
            </div>
            <p className="text-[11px] text-[#78716C] font-medium truncate mt-0.5">
              {active.fileName}
            </p>
          </div>
        </div>

        {/* 操作按钮组 */}
        <div className="flex flex-wrap items-center gap-1.5 shrink-0">
          {onVisualRemodel && (
            <button
              onClick={() => onVisualRemodel(active)}
              disabled={remodeling}
              className="liquid-btn-pink-accent inline-flex items-center gap-1.5 px-3.5 py-1.5 rounded-full text-xs font-semibold disabled:opacity-55"
              title="使用 gpt-image-2.6 全页专属配图与杂志版式重新视觉重塑"
            >
              {remodeling ? (
                <Loader2 className="w-3.5 h-3.5 animate-spin" />
              ) : (
                <Sparkles className="w-3.5 h-3.5" />
              )}
              Image 2.6 重塑
            </button>
          )}
          {onImportToEditor && active.sections && active.sections.length > 0 && (
            <button
              onClick={() => onImportToEditor(active)}
              className="liquid-btn-ghost inline-flex items-center gap-1 px-3 py-1.5 rounded-full text-xs font-semibold"
              title="载入结构化内容到下方富文本编辑器"
            >
              <FileUp className="w-3.5 h-3.5 text-[#52524E]" />
              载入编辑器
            </button>
          )}
          <a
            href={`${active.fileUrl}&download=1`}
            className="liquid-btn-ghost inline-flex items-center gap-1 px-3 py-1.5 rounded-full text-xs font-semibold"
          >
            <Download className="w-3.5 h-3.5 text-[#52524E]" />
            下载
          </a>
          {onRemoveArtifact && (
            <button
              onClick={() => onRemoveArtifact(active.fileName)}
              className="liquid-btn-ghost p-1.5 rounded-full text-[#8C8A84] hover:text-red-600"
              title="移除此文件"
            >
              <Trash2 className="w-3.5 h-3.5" />
            </button>
          )}
        </div>
      </div>

      {/* 多版本文件切换胶囊栏 */}
      {artifacts.length > 1 && (
        <div className="relative z-10 px-4 py-2 bg-[#F7F7F5] border-b border-[#E8E6E1] flex items-center gap-1.5 overflow-x-auto no-scrollbar">
          <span className="text-[10.5px] font-bold text-[#8C8A84] mr-1 shrink-0">
            版本切换 ({artifacts.length})
          </span>
          {artifacts.map((item) => {
            const isSel = item.id === active.id;
            return (
              <button
                key={item.id}
                onClick={() => setSelectedId(item.id)}
                className={`shrink-0 inline-flex items-center gap-1.5 px-3 py-1 rounded-full text-xs border transition-all ${
                  isSel
                    ? "bg-white border-[#F5D7A4] text-[#151514] font-bold shadow-xs"
                    : "bg-transparent border-transparent text-[#6B6A65] hover:bg-white/80"
                }`}
              >
                {getFormatBadge(item.format)}
                <span className="max-w-[200px] truncate">{item.title}</span>
              </button>
            );
          })}
        </div>
      )}

      {/* 内容渲染区 */}
      <div className="relative z-10 p-3 sm:p-3.5 bg-[#FAF9F7]">
        {active.format === "pdf" && (
          <PdfPresentationStage
            key={`${active.fileName}:${active.updatedAt}`}
            fileName={active.fileName}
            fileUrl={active.fileUrl}
            title={active.title}
          />
        )}

        {active.format === "pptx" && (
          <PptxVisualViewer
            key={active.fileName}
            fileUrl={`${active.fileUrl}&v=${encodeURIComponent(active.updatedAt)}`}
            fileName={active.fileName}
            artifactKind={active.target === "proposal" ? "proposal" : "handbook"}
            fallbackSlides={slides}
            focusSlide={activeFocusSlide}
            onFocusApplied={onFocusConsumed}
          />
        )}

        {(active.format === "docx" || active.format === "md" || active.format === "txt") && (
          <div className="bg-white rounded-xl border border-slate-200 p-6 max-h-[540px] overflow-y-auto shadow-xs">
            {active.markdown ? (
              <div className="prose-study">
                <ReactMarkdown remarkPlugins={[remarkGfm]}>{active.markdown}</ReactMarkdown>
              </div>
            ) : (
              <div className="py-10 text-center text-xs text-slate-400">
                文件已就绪，请点击右上角「下载」查阅完整文档。
              </div>
            )}
          </div>
        )}
      </div>
    </div>
  );
}

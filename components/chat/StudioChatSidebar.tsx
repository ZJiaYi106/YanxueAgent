"use client";

import React, { memo, useCallback, useEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import ReactMarkdown from "react-markdown";
import remarkGfm from "remark-gfm";
import {
  ArrowDown,
  ArrowUp,
  Loader2,
  PanelLeftClose,
  PanelLeftOpen,
  Pin,
  ChevronDown,
  MessageSquareText,
  ImagePlus,
  X,
  ZoomIn,
  Crosshair,
} from "lucide-react";
import { ChatActionButton, ChatMessage, StepId } from "@/types/project";
import { beginProjectRequest, useProjectStore } from "@/lib/store/projectStore";
import { useStageViewportStore } from "@/lib/store/stageViewportStore";
import { generateId } from "@/lib/utils";
import { LiquidIcon } from "@/components/ui/LiquidIcon";
import { SmoothCollapse } from "@/components/ui/SmoothCollapse";
import { TextShimmer } from "@/components/ui/text-shimmer";
import { BorderTrail } from "@/components/ui/border-trail";
import { LiquidGooChips } from "@/components/ui/LiquidGooChips";

interface StudioChatSidebarProps {
  collapsed: boolean;
  width: number;
  onToggleCollapse: () => void;
  onResizeWidth: (nextWidth: number) => void;
  onActionTrigger: (action: string, payload?: Record<string, unknown>) => void;
  onNotify?: (msg: string) => void;
  isBusy?: boolean;
  statusBannerText?: string | null;
}

const STEP_SHORT_NAME: Record<StepId, string> = {
  1: "需求采集",
  2: "智能规划",
  3: "资源报价",
  4: "研学方案",
  5: "研学手册",
  6: "质检交付",
};

const STEP_PLACEHOLDER_MAP: Record<number, string> = {
  1: "一句话描述需求自动填表（学校、年级人数、目的地、天数、预算）...",
  2: "直接输入时间/行程/课程修改要求，右侧「行程框架」即时同步...",
  3: "询问供应商匹配、报价结构或预算核查建议...",
  4: "引导修改 PPT 结构（默认四段式）或提出方案修订要求...",
  5: "直接说要修改手册哪一页的配色、配图或内容（如「全部改成清新绿」「封面换实景图」）...",
  6: "提出质检修正或导出交付指令...",
};

const STEP_QUICK_CHIPS: Record<StepId, Array<{ label: string; prompt?: string; action?: string }>> = {
  1: [
    { label: "核查必填项缺口", prompt: "请帮我核查当前 Step 1 需求表单还缺哪些必填信息？" },
  ],
  2: [
    {
      label: "按精确时间改行程",
      prompt:
        "行程上，早上7:30集合，8:00出发，9:00到达，9:30-11:30核心场馆探究，12:00-13:00营养午餐，13:30-15:30动手实践工坊，16:00返程。",
    },
    { label: "同步进入资源匹配", action: "goto_step3" },
  ],
  3: [
    { label: "进入方案生成", action: "generate_step4_proposal" },
    { label: "查看预算提醒", prompt: "请帮我核查当前预算与目标预算的差额，给出不编造价格的调整建议。" },
  ],
  4: [
    {
      label: "调整 PPT 结构",
      prompt: "请帮我修改研学方案PPT结构：在第2页课程背景之后增加1页安全护航承诺，其余保持默认四段式结构。",
    },
    { label: "恢复默认四段式", prompt: "恢复研学方案PPT默认结构" },
    { label: "WorkBuddy 生成", action: "dispatch_proposal_workbuddy" },
  ],
  5: [
    { label: "生成学生手册", action: "gen_handbook_student" },
    { label: "进入质检交付", action: "goto_step6" },
  ],
  6: [{ label: "一键导出全套", action: "export_all_zip" }],
};

const REMARK_PLUGINS = [remarkGfm];

interface PreparedChatImage {
  /** 高清图（长边≤1568px），发给多模态大模型精准识图 */
  fullUrl: string;
  /** 轻量高清展示图（长边≤720px），存入聊天气泡与本地持久化 */
  thumbUrl: string;
}

/**
 * 聊天气泡图片点击放大预览灯箱（Portal 挂载到 body，支持 Esc / 点击遮罩关闭）
 */
function ChatImageLightbox({
  src,
  onClose,
}: {
  src: string | null;
  onClose: () => void;
}) {
  useEffect(() => {
    if (!src) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") onClose();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [src, onClose]);

  if (!src || typeof document === "undefined") return null;

  return createPortal(
    <div
      className="fixed inset-0 z-[120] bg-black/72 backdrop-blur-md flex items-center justify-center p-6 animate-fade-in"
      onClick={onClose}
      role="dialog"
      aria-modal="true"
      aria-label="查看附图大图"
    >
      <div
        className="relative max-w-[90vw] max-h-[88vh] flex items-center justify-center"
        onClick={(e) => e.stopPropagation()}
      >
        <button
          type="button"
          onClick={onClose}
          className="absolute -top-3.5 -right-3.5 z-10 w-8 h-8 rounded-full bg-white text-[#151514] shadow-lg border border-black/10 flex items-center justify-center hover:scale-105 transition-transform"
          title="关闭预览 (Esc)"
          aria-label="关闭预览"
        >
          <X className="w-4 h-4" strokeWidth={2.2} />
        </button>
        {/* eslint-disable-next-line @next/next/no-img-element */}
        <img
          src={src}
          alt="对话附图预览"
          className="max-w-[88vw] max-h-[84vh] w-auto h-auto object-contain rounded-2xl bg-white shadow-2xl border border-white/40"
        />
      </div>
    </div>,
    document.body
  );
}

/**
 * 独立 memo 化的单条消息气泡：打字或流式输出新消息时，历史 Markdown 气泡零重解析、零重绘
 */
const ChatMessageBubble = memo(function ChatMessageBubble({
  msg,
  disabled,
  onActionTrigger,
  onPreviewImage,
}: {
  msg: ChatMessage;
  disabled: boolean;
  onActionTrigger: (action: string, payload?: Record<string, unknown>) => void;
  onPreviewImage: (src: string) => void;
}) {
  const isUser = msg.role === "user";
  const stepLabel = msg.step ? STEP_SHORT_NAME[msg.step] : null;
  const msgImages = Array.isArray(msg.images) ? msg.images.filter(Boolean) : [];

  return (
    <div
      className={`perf-scroll-item flex flex-col gap-1.5 ${isUser ? "items-end" : "items-start"}`}
    >
      <div
        className={`flex items-center gap-1.5 text-[10px] text-[#8C8A84] px-1.5 ${
          isUser ? "flex-row-reverse" : ""
        }`}
      >
        <span className="font-bold text-[#52524E]">{isUser ? "我" : "研学总策划"}</span>
        {stepLabel && (
          <span className="px-1.5 py-0.5 rounded-full bg-white border border-[#E8E6E1] text-[#6B6A65] text-[9px] font-semibold">
            {stepLabel}
          </span>
        )}
      </div>

      <div
        className={`max-w-[92%] rounded-[20px] px-3.5 py-2.5 text-[12.5px] leading-relaxed ${
          isUser ? "liquid-btn-sky rounded-tr-md" : "liquid-glass-subtle text-[#151514] rounded-tl-md"
        }`}
      >
        {msgImages.length > 0 && (
          <div
            className={`${msg.content ? "mb-2" : ""} ${
              msgImages.length === 1 ? "flex" : "grid grid-cols-2 gap-1.5"
            }`}
          >
            {msgImages.map((src, idx) => (
              <button
                key={idx}
                type="button"
                onClick={() => onPreviewImage(src)}
                title="点击放大查看图片"
                className={`group relative overflow-hidden rounded-xl border transition-transform hover:scale-[1.01] focus:outline-none ${
                  isUser
                    ? "border-white/35 bg-white/95 shadow-[0_2px_10px_rgba(0,0,0,0.16)]"
                    : "border-[#E5E3DD] bg-white shadow-xs"
                } ${msgImages.length === 1 ? "max-w-full" : "w-full h-24"}`}
              >
                {/* eslint-disable-next-line @next/next/no-img-element */}
                <img
                  src={src}
                  alt={`附图 ${idx + 1}`}
                  loading="lazy"
                  decoding="async"
                  className={
                    msgImages.length === 1
                      ? "max-h-48 w-auto max-w-full object-contain block"
                      : "w-full h-full object-cover block"
                  }
                />
                <span className="pointer-events-none absolute bottom-1.5 right-1.5 w-6 h-6 rounded-full bg-black/55 text-white opacity-0 group-hover:opacity-100 transition-opacity flex items-center justify-center backdrop-blur-xs">
                  <ZoomIn className="w-3.5 h-3.5" />
                </span>
              </button>
            ))}
          </div>
        )}

        {msg.content ? (
          isUser ? (
            <p className="whitespace-pre-wrap break-words font-medium">{msg.content}</p>
          ) : (
            <div className="prose-study text-[12.5px] [&_p]:mb-1.5 [&_p:last-child]:mb-0 [&_ul]:my-1 [&_ol]:my-1 [&_table]:text-[11px] [&_table]:my-2">
              <ReactMarkdown remarkPlugins={REMARK_PLUGINS}>{msg.content}</ReactMarkdown>
            </div>
          )
        ) : !isUser ? (
          <span className="inline-flex items-center gap-2 text-xs py-0.5">
            <Loader2 className="w-3.5 h-3.5 animate-spin text-accent-foreground" strokeWidth={1.75} />
            <TextShimmer tone="warm" duration={1.9}>
              正在思考并执行您的指令...
            </TextShimmer>
          </span>
        ) : null}
      </div>

      {!isUser && msg.actionButtons && msg.actionButtons.length > 0 && (
        <div className="flex flex-wrap gap-1.5 pt-0.5 pl-0.5">
          {msg.actionButtons.map((btn) => (
            <button
              key={btn.id}
              type="button"
              disabled={disabled}
              onClick={() => onActionTrigger(btn.action, btn.payload)}
              className={`px-3 py-1.5 rounded-full text-[11px] font-semibold transition-colors disabled:opacity-50 ${
                btn.variant === "primary"
                  ? "liquid-btn-sky"
                  : btn.variant === "secondary"
                  ? "liquid-btn-pink-accent"
                  : "liquid-btn-ghost"
              }`}
            >
              {btn.label}
            </button>
          ))}
        </div>
      )}
    </div>
  );
});

/**
 * 独立隔离的底部输入区：用户按键只重绘这一个小组件，绝不触发上方几十条 Markdown 消息重渲染！
 */
const ChatComposer = memo(function ChatComposer({
  currentStep,
  sending,
  isBusy,
  onSend,
  onActionTrigger,
  onPreviewImage,
}: {
  currentStep: StepId;
  sending: boolean;
  isBusy: boolean;
  onSend: (text: string, images: PreparedChatImage[]) => void;
  onActionTrigger: (action: string, payload?: Record<string, unknown>) => void;
  onPreviewImage: (src: string) => void;
}) {
  const [input, setInput] = useState("");
  const [pendingImages, setPendingImages] = useState<PreparedChatImage[]>([]);
  const [dragOver, setDragOver] = useState(false);
  const textareaRef = useRef<HTMLTextAreaElement>(null);
  const fileInputRef = useRef<HTMLInputElement>(null);
  const quickChips = STEP_QUICK_CHIPS[currentStep] || [];
  const activeStage = useStageViewportStore((s) => s.activeStage);
  const followStageEnabled = useStageViewportStore((s) => s.followStageEnabled);
  const setFollowStageEnabled = useStageViewportStore((s) => s.setFollowStageEnabled);
  const showStageFocusPill = Boolean(activeStage && (currentStep === 4 || currentStep === 5));

  // 图片双规格白底压缩：
  // - fullUrl（长边≤1568px, JPEG 0.85）：发给多模态大模型看清截图中每一个字
  // - thumbUrl（长边≤720px, JPEG 0.80）：存进气泡与历史记录，既清晰又仅占 ~25KB
  // 关键：绘制前先铺纯白底，避免 macOS 透明 PNG 截图转 JPEG 时透明区域变黑！
  const compressImageFile = useCallback((file: File): Promise<PreparedChatImage> => {
    return new Promise((resolve, reject) => {
      const renderScaled = (img: HTMLImageElement, maxEdge: number, quality: number): string => {
        const scale = Math.min(1, maxEdge / Math.max(img.width || 1, img.height || 1));
        const w = Math.max(1, Math.round((img.width || 1) * scale));
        const h = Math.max(1, Math.round((img.height || 1) * scale));
        const canvas = document.createElement("canvas");
        canvas.width = w;
        canvas.height = h;
        const ctx = canvas.getContext("2d");
        if (!ctx) throw new Error("canvas unavailable");
        ctx.fillStyle = "#FFFFFF";
        ctx.fillRect(0, 0, w, h);
        ctx.drawImage(img, 0, 0, w, h);
        return canvas.toDataURL("image/jpeg", quality);
      };

      const img = new Image();
      const objUrl = URL.createObjectURL(file);
      img.onload = () => {
        URL.revokeObjectURL(objUrl);
        try {
          const fullUrl = renderScaled(img, 1568, 0.85);
          const thumbUrl = renderScaled(img, 720, 0.8);
          resolve({ fullUrl, thumbUrl });
        } catch (err) {
          reject(err);
        }
      };
      img.onerror = () => {
        URL.revokeObjectURL(objUrl);
        // 兜底：若浏览器对特殊剪贴板编码 blob 解码失败，直接用 FileReader 读原 data URL
        const reader = new FileReader();
        reader.onload = () => {
          const dataUrl = typeof reader.result === "string" ? reader.result : "";
          if (dataUrl.startsWith("data:image/")) {
            resolve({ fullUrl: dataUrl, thumbUrl: dataUrl });
          } else {
            reject(new Error("图片读取失败"));
          }
        };
        reader.onerror = () => reject(new Error("图片读取失败"));
        reader.readAsDataURL(file);
      };
      img.src = objUrl;
    });
  }, []);

  const addImageFiles = useCallback(
    async (files: File[]) => {
      const imageFiles = files.filter(
        (f) => f.type.startsWith("image/") || /\.(png|jpe?g|webp|gif|bmp|heic)$/i.test(f.name || "")
      );
      if (imageFiles.length === 0) return;
      const compressed = await Promise.all(imageFiles.map((f) => compressImageFile(f).catch(() => null)));
      setPendingImages((prev) => {
        const next = [...prev];
        for (const item of compressed) {
          if (item && next.length < 4) next.push(item);
        }
        return next;
      });
    },
    [compressImageFile]
  );

  // 兼容 macOS 微信/预览/截图工具/Safari/Chrome 多种剪贴板结构（items + files 双路提取）
  const extractClipboardImages = useCallback((clipboard: DataTransfer | null | undefined): File[] => {
    if (!clipboard) return [];
    const collected: File[] = [];
    const seenSig = new Set<string>();
    const pushIfNew = (file: File | null) => {
      if (!file) return;
      if (!file.type.startsWith("image/") && !/\.(png|jpe?g|webp|gif|bmp)$/i.test(file.name || "")) return;
      const sig = `${file.size}_${file.type}_${file.name}`;
      if (seenSig.has(sig)) return;
      seenSig.add(sig);
      collected.push(file);
    };
    for (const item of Array.from(clipboard.items || [])) {
      if (item.kind === "file" && (item.type.startsWith("image/") || !item.type)) {
        pushIfNew(item.getAsFile());
      }
    }
    for (const file of Array.from(clipboard.files || [])) {
      pushIfNew(file);
    }
    return collected;
  }, []);

  const handlePasteEvent = useCallback(
    (e: React.ClipboardEvent) => {
      const files = extractClipboardImages(e.clipboardData);
      if (files.length === 0) return;
      const plainText = (e.clipboardData?.getData("text/plain") || "").trim();
      // 若剪贴板只含图片或仅附带图片文件名，阻止默认粘贴避免文本框被塞入 "image.png"
      if (!plainText || /^[^\s]+\.(png|jpe?g|webp|gif|bmp|tiff?)$/i.test(plainText)) {
        e.preventDefault();
      }
      addImageFiles(files);
    },
    [extractClipboardImages, addImageFiles]
  );

  const syncHeight = useCallback(() => {
    const el = textareaRef.current;
    if (!el) return;
    el.style.height = "auto";
    el.style.height = `${Math.min(124, Math.max(38, el.scrollHeight))}px`;
  }, []);

  const submitCurrent = useCallback(() => {
    const trimmed = input.trim();
    if ((!trimmed && pendingImages.length === 0) || sending || isBusy) return;
    setInput("");
    const imgs = pendingImages;
    setPendingImages([]);
    if (textareaRef.current) {
      textareaRef.current.style.height = "38px";
    }
    onSend(trimmed, imgs);
  }, [input, pendingImages, sending, isBusy, onSend]);

  return (
    <div
      onPaste={handlePasteEvent}
      onDragOver={(e) => {
        if (Array.from(e.dataTransfer?.types || []).includes("Files")) {
          e.preventDefault();
          if (!dragOver) setDragOver(true);
        }
      }}
      onDragLeave={() => setDragOver(false)}
      onDrop={(e) => {
        e.preventDefault();
        setDragOver(false);
        const files = Array.from(e.dataTransfer?.files || []);
        if (files.length > 0) addImageFiles(files);
      }}
      className="relative z-10 p-3 bg-gradient-to-t from-[#F5F2EC] via-[#F8F6F1]/95 to-transparent border-t border-[#E6E1D7]/90 space-y-2 shrink-0"
    >
      {quickChips.length > 0 && (
        <LiquidGooChips
          chips={quickChips}
          stepKey={currentStep}
          disabled={sending || isBusy}
          onSelect={(chip) => {
            if (chip.action) {
              onActionTrigger(chip.action);
            } else if (chip.prompt) {
              setInput(chip.prompt);
              requestAnimationFrame(() => {
                syncHeight();
                textareaRef.current?.focus();
              });
            }
          }}
        />
      )}

      {showStageFocusPill && activeStage && (
        <div className="flex items-center justify-between gap-2 px-1">
          <button
            type="button"
            onClick={() => setFollowStageEnabled(!followStageEnabled)}
            title={
              followStageEnabled
                ? "当前未指定页码时，修改指令将自动偏向展播厅此页（明确说「第X页」或贴其他页截图仍按实际指向执行）。点击可暂停跟随"
                : "已暂停展播厅页码偏向，点击恢复自动跟随"
            }
            className={`max-w-full inline-flex items-center gap-1.5 px-2.5 py-1 rounded-full text-[10.5px] font-semibold border transition-all ${
              followStageEnabled
                ? "bg-[#FFF9EE] border-[#F5D7A4] text-[#92400E] hover:bg-[#FEF1D6]"
                : "bg-white/75 border-[#E5E3DD] text-[#8C8A84] hover:text-[#52524E]"
            }`}
          >
            <Crosshair
              className={`w-3 h-3 shrink-0 ${followStageEnabled ? "text-[#C97A16]" : "text-[#A8A29E]"}`}
            />
            <span className="truncate">
              {followStageEnabled ? (
                <>
                  {activeStage.viewMode === "list" ? "平铺主视偏向" : "展播厅偏向"}：
                  {activeStage.kind === "handbook" ? "手册" : "方案"}第 {activeStage.slideNumber} 页
                  {activeStage.viewMode === "list" && activeStage.totalSlides > 1
                    ? `（占比 ${Math.round(activeStage.visibleRatio * 100)}%）`
                    : activeStage.slideTitle
                    ? ` · ${activeStage.slideTitle.slice(0, 10)}`
                    : ""}
                </>
              ) : (
                "已暂停展播厅页码偏向 · 点击恢复"
              )}
            </span>
          </button>
        </div>
      )}

      {pendingImages.length > 0 && (
        <div className="flex items-center gap-2 flex-wrap px-1">
          {pendingImages.map((img, i) => (
            <div
              key={i}
              className="relative group w-14 h-14 rounded-xl overflow-hidden border border-[#E2DDD3] bg-white shadow-xs"
            >
              {/* eslint-disable-next-line @next/next/no-img-element */}
              <img
                src={img.thumbUrl}
                alt={`附图${i + 1}`}
                onClick={() => onPreviewImage(img.fullUrl)}
                className="w-full h-full object-cover cursor-zoom-in"
              />
              <button
                type="button"
                onClick={() => setPendingImages((prev) => prev.filter((_, j) => j !== i))}
                className="absolute top-0.5 right-0.5 w-4.5 h-4.5 rounded-full bg-black/65 text-white hover:bg-black/85 transition-colors flex items-center justify-center shadow-xs"
                title="移除附图"
                aria-label="移除附图"
              >
                <X className="w-3 h-3" strokeWidth={2.4} />
              </button>
            </div>
          ))}
          <span className="text-[10.5px] text-muted-foreground font-medium">
            {pendingImages.length} 张截图已就绪 · 发送后将附在对话气泡中
          </span>
        </div>
      )}

      <div
        className={`relative bg-white rounded-[22px] border transition-all p-2 flex items-end gap-2 shadow-[0_8px_22px_-12px_rgba(21,21,20,0.16),inset_0_1px_0_rgba(255,255,255,0.95)] overflow-hidden ${
          dragOver
            ? "border-[#B85A2B] ring-2 ring-[#E8963F]/40 bg-[#FFFDF9]"
            : "border-[#E2DDD3] focus-within:border-ring focus-within:ring-2 focus-within:ring-accent-border/50"
        }`}
      >
        <BorderTrail active={sending || isBusy} duration={3.2} borderWidth={1.5} />
        <input
          ref={fileInputRef}
          type="file"
          accept="image/*"
          multiple
          className="hidden"
          onChange={(e) => {
            const files = Array.from(e.target.files || []);
            if (files.length > 0) addImageFiles(files);
            e.target.value = "";
          }}
        />
        <button
          type="button"
          disabled={sending || isBusy}
          onClick={() => fileInputRef.current?.click()}
          title="添加图片（也可直接 Cmd+V 粘贴或拖入截图）"
          aria-label="添加图片"
          className="relative z-10 shrink-0 w-8 h-8 rounded-full flex items-center justify-center text-muted-foreground hover:text-accent-foreground hover:bg-accent transition-colors disabled:opacity-40"
        >
          <ImagePlus className="w-[17px] h-[17px]" strokeWidth={1.75} aria-hidden="true" />
        </button>
        <textarea
          ref={textareaRef}
          rows={1}
          value={input}
          onChange={(e) => {
            setInput(e.target.value);
            syncHeight();
          }}
          onKeyDown={(e) => {
            if (e.key === "Enter" && !e.shiftKey && !e.nativeEvent.isComposing) {
              e.preventDefault();
              submitCurrent();
            }
          }}
          placeholder={
            dragOver
              ? "松开鼠标即可附带截图发送..."
              : STEP_PLACEHOLDER_MAP[currentStep] || "直接输入要求或粘贴页面截图..."
          }
          className="relative z-10 flex-1 bg-transparent text-[13px] text-foreground placeholder:text-[#A1A09A] resize-none focus:outline-none leading-5 px-2 py-1 max-h-32"
        />
        <button
          type="button"
          onClick={submitCurrent}
          disabled={(!input.trim() && pendingImages.length === 0) || sending || isBusy}
          className="relative z-10 liquid-btn-sky w-8 h-8 rounded-full flex items-center justify-center disabled:opacity-25 disabled:cursor-not-allowed shrink-0"
          title="发送 (Enter，Shift+Enter 换行)"
          aria-label="发送消息"
        >
          {sending ? <Loader2 className="w-4 h-4 animate-spin" /> : <ArrowUp className="w-4 h-4" strokeWidth={2} />}
        </button>
      </div>
    </div>
  );
});

export const StudioChatSidebar = memo(function StudioChatSidebar({
  collapsed,
  width,
  onToggleCollapse,
  onResizeWidth,
  onActionTrigger,
  onNotify,
  isBusy = false,
  statusBannerText,
}: StudioChatSidebarProps) {
  // 细粒度 selector：仅订阅对话区实际关心的字段，右侧表单/预算打字绝不触发对话区重绘
  const projectId = useProjectStore((s) => s.getCurrentProject().id);
  const currentStep = useProjectStore((s) => s.getCurrentProject().currentStep);
  const messages = useProjectStore((s) => s.getCurrentProject().messages);
  const userDirectives = useProjectStore((s) => s.getCurrentProject().userDirectives);

  const appendMessage = useProjectStore((s) => s.appendMessage);
  const updateForm = useProjectStore((s) => s.updateForm);
  const updatePlan = useProjectStore((s) => s.updatePlan);
  const updateExportPreferences = useProjectStore((s) => s.updateExportPreferences);
  const appendUserDirective = useProjectStore((s) => s.appendUserDirective);
  const appendToolLogs = useProjectStore((s) => s.appendToolLogs);
  const applyPriceQuotes = useProjectStore((s) => s.applyPriceQuotes);
  const applyQuantityAdjustments = useProjectStore((s) => s.applyQuantityAdjustments);
  const applySupplierDirectives = useProjectStore((s) => s.applySupplierDirectives);
  const setCurrentStep = useProjectStore((s) => s.setCurrentStep);

  const [sending, setSending] = useState(false);
  const [showDirectives, setShowDirectives] = useState(false);
  const [dragging, setDragging] = useState(false);
  const [showScrollToBottom, setShowScrollToBottom] = useState(false);
  const [lightboxImage, setLightboxImage] = useState<string | null>(null);
  const handlePreviewImage = useCallback((src: string) => setLightboxImage(src), []);
  const handleCloseLightbox = useCallback(() => setLightboxImage(null), []);

  const asideRef = useRef<HTMLElement | null>(null);
  const scrollRef = useRef<HTMLDivElement>(null);
  const isNearBottomRef = useRef(true);
  const dragStartRef = useRef<{ startX: number; startWidth: number; latestWidth: number } | null>(null);
  const lastMsgContentLen = messages[messages.length - 1]?.content?.length || 0;

  const scrollToBottom = useCallback((smooth = false) => {
    const el = scrollRef.current;
    if (!el) return;
    isNearBottomRef.current = true;
    setShowScrollToBottom(false);
    if (smooth) {
      el.scrollTo({ top: el.scrollHeight, behavior: "smooth" });
    } else {
      el.scrollTop = el.scrollHeight;
    }
  }, []);

  const handleChatScroll = useCallback(() => {
    const el = scrollRef.current;
    if (!el) return;
    const distanceFromBottom = el.scrollHeight - el.scrollTop - el.clientHeight;
    const nearBottom = distanceFromBottom <= 72;
    isNearBottomRef.current = nearBottom;
    setShowScrollToBottom((prev) => (prev === !nearBottom ? prev : !nearBottom));
  }, []);

  // 切换项目时直接贴底
  useEffect(() => {
    if (collapsed) return;
    const id = requestAnimationFrame(() => scrollToBottom(false));
    return () => cancelAnimationFrame(id);
  }, [projectId, collapsed, scrollToBottom]);

  // 仅当用户本来就停在底部附近时才跟随流式输出自动贴底，绝不抢夺用户向上回看历史的滚动条
  useEffect(() => {
    if (collapsed || !isNearBottomRef.current) return;
    const id = requestAnimationFrame(() => {
      if (scrollRef.current && isNearBottomRef.current) {
        scrollRef.current.scrollTop = scrollRef.current.scrollHeight;
      }
    });
    return () => cancelAnimationFrame(id);
  }, [messages.length, lastMsgContentLen, sending, collapsed]);

  // 零 React 重渲染拖拽缩放：拖拽过程中通过 rAF 直接写 DOM width，松手后一次性提交 state，彻底消除卡顿不跟手
  useEffect(() => {
    if (!dragging) return;
    let rafId = 0;

    const onMove = (e: PointerEvent) => {
      const start = dragStartRef.current;
      if (!start) return;
      const nextW = Math.round(Math.max(300, Math.min(540, start.startWidth + (e.clientX - start.startX))));
      start.latestWidth = nextW;
      if (!rafId) {
        rafId = requestAnimationFrame(() => {
          rafId = 0;
          if (asideRef.current && dragStartRef.current) {
            asideRef.current.style.width = `${dragStartRef.current.latestWidth}px`;
          }
        });
      }
    };

    const onUp = () => {
      if (rafId) {
        cancelAnimationFrame(rafId);
        rafId = 0;
      }
      const finalWidth = dragStartRef.current?.latestWidth;
      dragStartRef.current = null;
      setDragging(false);
      if (typeof finalWidth === "number") {
        onResizeWidth(finalWidth);
      }
    };

    window.addEventListener("pointermove", onMove, { passive: true });
    window.addEventListener("pointerup", onUp);
    window.addEventListener("pointercancel", onUp);
    document.body.style.cursor = "col-resize";
    document.body.style.userSelect = "none";
    return () => {
      if (rafId) cancelAnimationFrame(rafId);
      window.removeEventListener("pointermove", onMove);
      window.removeEventListener("pointerup", onUp);
      window.removeEventListener("pointercancel", onUp);
      document.body.style.cursor = "";
      document.body.style.userSelect = "";
    };
  }, [dragging, onResizeWidth]);

  const sendMessage = useCallback(
    async (rawText: string, preparedImages: PreparedChatImage[] = []) => {
      const content = rawText.trim();
      if ((!content && preparedImages.length === 0) || sending || isBusy) return;

      const fullImages = preparedImages.map((img) => img.fullUrl).filter(Boolean);
      const displayImages = preparedImages.map((img) => img.thumbUrl).filter(Boolean);
      const effectiveTextForApi = content || "（看图）请理解这张图片的内容并回应";

      const storeState = useProjectStore.getState();
      const activeStep = storeState.getCurrentProject().currentStep;

      // 主动发送新消息时重新吸附到底部
      isNearBottomRef.current = true;
      setShowScrollToBottom(false);

      const userMsgId = generateId("msg_u");
      appendMessage({
        id: userMsgId,
        role: "user",
        content,
        ...(displayImages.length > 0 ? { images: displayImages } : {}),
        createdAt: new Date().toISOString(),
        step: activeStep,
      });

      const assistantMsgId = generateId("msg_a");
      appendMessage({
        id: assistantMsgId,
        role: "assistant",
        content: "",
        createdAt: new Date().toISOString(),
        step: activeStep,
      });

      setSending(true);
      const latestState = useProjectStore.getState();
      const request = beginProjectRequest("chat");
      const latestProj = request.project;
      let writeBaseline = latestProj;
      const updateSentMessage = (patch: Partial<ChatMessage>) => {
        useProjectStore.getState().updateProjectMessage(latestProj.id, assistantMsgId, patch);
      };
      try {
        // 仅本轮图片通过 body.images 传高清图；剥离历史消息里的 base64 缩略图，避免后续请求体膨胀
        const projectForApi = {
          ...latestProj,
          messages: latestProj.messages.map((m) =>
            m.images ? { ...m, images: undefined } : m
          ),
        };
        const stageState = useStageViewportStore.getState();
        const effectiveActiveStage =
          stageState.followStageEnabled &&
          stageState.activeStage &&
          (activeStep === 4 || activeStep === 5)
            ? stageState.activeStage
            : null;
        const res = await fetch("/api/chat", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            message: effectiveTextForApi,
            project: projectForApi,
            settings: latestState.settings,
            longTermMemories: latestState.longTermMemories,
            images: fullImages,
            activeStage: effectiveActiveStage,
          }),
        });

        if (!res.ok || !res.body) {
          throw new Error(`服务响应异常 (${res.status})`);
        }

        const reader = res.body.getReader();
        const decoder = new TextDecoder();
        let buffer = "";
        let accumulatedText = "";
        let pendingButtons: ChatActionButton[] = [];
        let didUpdateForm = false;
        let didUpdateBudget = false;
        let didUpdatePlan = false;
        let didUpdatePptStructure = false;
        let didUpdateSuppliers = false;
        let didUpdateExportPrefs = false;
        let writesDropped = false;
        let didResetPptStructure = false;
        let lastFlushAt = 0;

        while (true) {
          const { value, done } = await reader.read();
          if (done) break;
          buffer += decoder.decode(value, { stream: true });
          const lines = buffer.split("\n");
          buffer = lines.pop() || "";

          for (const line of lines) {
            if (!line.trim()) continue;
            try {
              const evt = JSON.parse(line);
              if (evt.type === "meta") {
                // 只在请求所依据的项目输入仍未变化时应用一批补丁；项目切换（包括切走再切回）会使 token 失效。
                const canWrite = request.current(writeBaseline);
                if (!canWrite) {
                  writesDropped = true;
                  updateSentMessage({ content: "项目或需求已变化，未应用本次回复。请按当前需求重新发送。" });
                  continue;
                }
                if (evt.action === "start_project") {
                  setCurrentStep(1);
                }
                if (evt.action === "refresh_workbuddy_artifacts") {
                  onActionTrigger("refresh_workbuddy_artifacts", {
                    slideIndex: evt.targetSlideIndex ?? undefined,
                    fileName: evt.targetFileName ?? undefined,
                    pptxKind: evt.targetPptxKind ?? undefined,
                  });
                }
                if (evt.extractedFields && Object.keys(evt.extractedFields).length > 0) {
                  updateForm(evt.extractedFields);
                  didUpdateForm = true;
                }
                if (Array.isArray(evt.priceQuotes) && evt.priceQuotes.length > 0) {
                  applyPriceQuotes(evt.priceQuotes);
                  didUpdateBudget = true;
                }
                if (Array.isArray(evt.quantityAdjustments) && evt.quantityAdjustments.length > 0) {
                  applyQuantityAdjustments(evt.quantityAdjustments);
                  didUpdateBudget = true;
                }
                if (Array.isArray(evt.supplierDirectives) && evt.supplierDirectives.length > 0) {
                  const supRes = applySupplierDirectives(evt.supplierDirectives);
                  if (supRes.applied.length > 0) didUpdateSuppliers = true;
                }
                if (Array.isArray(evt.supplierSelections) && evt.supplierSelections.length > 0) {
                  const st = useProjectStore.getState();
                  const cur = st.getCurrentProject().resources?.selections || [];
                  for (const sup of evt.supplierSelections) {
                    if (sup && sup.id && !cur.some((s) => s.primary.id === sup.id)) {
                      st.toggleSupplierSelection(sup);
                      didUpdateSuppliers = true;
                    }
                  }
                }
                if (evt.exportPrefsPatch && Object.keys(evt.exportPrefsPatch).length > 0) {
                  updateExportPreferences(evt.exportPrefsPatch);
                  didUpdateExportPrefs = true;
                }
                if (evt.ragReferenceIds) {
                  const cur = useProjectStore.getState().getCurrentProject().exportPreferences;
                  const mergeIds = (base: string[] | undefined, add: string[]) =>
                    Array.from(new Set([...(base || []), ...add]));
                  const patch: Record<string, unknown> = {};
                  if (evt.ragReferenceIds.proposal?.length) {
                    patch.proposalReferenceIds = mergeIds(cur?.proposalReferenceIds, evt.ragReferenceIds.proposal);
                  }
                  if (evt.ragReferenceIds.handbook?.length) {
                    patch.handbookReferenceIds = mergeIds(cur?.handbookReferenceIds, evt.ragReferenceIds.handbook);
                  }
                  if (Object.keys(patch).length > 0) {
                    updateExportPreferences(patch);
                    didUpdateExportPrefs = true;
                  }
                }
                if (evt.updatedPlan) {
                  updatePlan(evt.updatedPlan, true);
                  didUpdatePlan = true;
                }
                if (evt.updatedExportPreferences) {
                  updateExportPreferences(evt.updatedExportPreferences);
                  didUpdatePptStructure = true;
                  didResetPptStructure = !evt.updatedExportPreferences.proposalStructureOverride;
                }
                if (evt.addedDirective && typeof evt.addedDirective === "string") {
                  appendUserDirective(evt.addedDirective);
                }
                if (evt.toolLogs?.length) {
                  appendToolLogs(evt.toolLogs);
                }
                if (evt.actionButtons?.length) {
                  pendingButtons = evt.actionButtons;
                }
                writeBaseline = useProjectStore.getState().getCurrentProject();
              } else if (!writesDropped && evt.type === "delta") {
                accumulatedText += evt.content || "";
                // 节流流式更新（每 ~55ms 刷一次 React），兼顾打字机观感与 60fps 流畅度
                const now = performance.now();
                if (now - lastFlushAt >= 55) {
                  lastFlushAt = now;
                  updateSentMessage({ content: accumulatedText });
                }
              } else if (!writesDropped && evt.type === "done") {
                updateSentMessage({
                  content: accumulatedText,
                  ...(pendingButtons.length > 0 && request.current(writeBaseline)
                    ? { actionButtons: pendingButtons }
                    : {}),
                });
              }
            } catch {
              // ignore chunk parse error
            }
          }
        }

        if (!writesDropped && accumulatedText) {
          updateSentMessage({
            content: accumulatedText,
            ...(pendingButtons.length > 0 && request.current(writeBaseline)
              ? { actionButtons: pendingButtons }
              : {}),
          });
        }

        if (!request.latest()) return;
        if (writesDropped) {
          onNotify?.("⚠️ 等待回复期间项目或需求已变化，本次指令未应用，请重新发送");
        } else if (didUpdatePptStructure) {
          onNotify?.(
            didResetPptStructure
              ? "已恢复研学方案 PPT 默认四段式结构"
              : "✨ 已按对话指令更新研学方案 PPT 结构"
          );
        } else if (didUpdateForm && didUpdateBudget) {
          onNotify?.("✅ 已同步填入表单并写入报价");
        } else if (didUpdateBudget) {
          onNotify?.("✅ 已将指令写入预算报价表");
        } else if (didUpdateSuppliers) {
          onNotify?.("✅ 已按指令更换供应商");
        } else if (didUpdateExportPrefs) {
          onNotify?.("✅ 已同步更新生成参数");
        } else if (didUpdateForm) {
          onNotify?.("✅ 已自动同步填入右侧表单");
        } else if (didUpdatePlan) {
          onNotify?.("✅ 已严格按您的要求更新右侧「行程框架」");
        }
      } catch (err: unknown) {
        const errMsg = err instanceof Error ? err.message : "网络请求异常";
        updateSentMessage({
          content: `⚠️ 对话请求遇到问题：${errMsg}`,
        });
        if (request.latest()) onNotify?.(`对话请求失败：${errMsg}`);
      } finally {
        setSending(false);
      }
    },
    [
      sending,
      isBusy,
      appendMessage,
      updateForm,
      updatePlan,
      updateExportPreferences,
      appendUserDirective,
      appendToolLogs,
      applyPriceQuotes,
      applyQuantityAdjustments,
      applySupplierDirectives,
      setCurrentStep,
      onActionTrigger,
      onNotify,
    ]
  );

  const directives = userDirectives || [];

  if (collapsed) {
    return (
      <aside className="no-print bg-[#FAF8F4]/88 backdrop-blur-xl border border-[#E5E0D7] shadow-[0_12px_32px_-18px_rgba(21,21,20,0.16),inset_0_1px_0_rgba(255,255,255,0.9)] w-[52px] shrink-0 rounded-[26px] flex flex-col items-center py-3 gap-3 z-20">
        <button
          type="button"
          onClick={onToggleCollapse}
          className="relative z-10 hover:scale-105 transition-transform"
          title="展开左侧 AI 研学总策划对话栏"
        >
          <LiquidIcon name="copilot" size={34} />
        </button>
        <button
          type="button"
          onClick={onToggleCollapse}
          className="relative z-10 liquid-btn-ghost w-8 h-8 rounded-full flex items-center justify-center"
          title="展开对话栏"
        >
          <PanelLeftOpen className="w-4 h-4 text-[#52524E]" />
        </button>
        <div className="relative z-10 w-6 h-px bg-[#E5E3DD]" />
        <button
          type="button"
          onClick={onToggleCollapse}
          className="relative z-10 flex flex-col items-center gap-1.5 text-[#52524E] hover:text-[#151514] transition-colors py-1.5"
          title="展开对话窗口"
        >
          <MessageSquareText className="w-4 h-4" />
          <span
            className="text-[11px] font-bold tracking-widest"
            style={{ writingMode: "vertical-rl" }}
          >
            AI 对话助手
          </span>
          {messages.length > 0 && (
            <span className="px-1.5 py-0.5 rounded-full bg-[#B85A2B] text-white text-[10px] font-bold">
              {messages.length}
            </span>
          )}
        </button>
      </aside>
    );
  }

  return (
    <aside
      ref={asideRef}
      style={{
        width: `${dragging && dragStartRef.current ? dragStartRef.current.latestWidth : width}px`,
      }}
      className={`no-print bg-[#FAF8F4]/88 backdrop-blur-xl border border-[#E5E0D7] shadow-[0_16px_40px_-22px_rgba(21,21,20,0.18),inset_0_1px_0_rgba(255,255,255,0.92)] relative shrink-0 h-full rounded-[26px] flex flex-col overflow-hidden z-20 ${
        dragging ? "select-none" : "transition-[width] duration-200 ease-[cubic-bezier(0.22,1,0.36,1)]"
      }`}
    >
      {/* 1. 磨砂暖纸顶栏 */}
      <div className="relative z-10 px-4 py-3 border-b border-[#E8E3DA] bg-gradient-to-b from-white/85 to-[#FAF8F4]/65 flex items-center justify-between gap-2 shrink-0">
        <div className="flex items-center gap-2.5 min-w-0">
          <LiquidIcon name="copilot" size={34} />
          <div className="min-w-0">
            <div className="flex items-center gap-1.5">
              <span className="text-[13.5px] font-extrabold text-foreground truncate tracking-tight">
                AI 研学总策划
              </span>
              <span className="relative flex h-2 w-2 shrink-0" title="AI 研学总策划实时在线">
                <span className="animate-ping absolute inline-flex h-full w-full rounded-full bg-emerald-400 opacity-50 motion-reduce:hidden" />
                <span className="relative inline-flex rounded-full h-2 w-2 bg-[#10B981]" />
              </span>
            </div>
            <p className="text-[10.5px] text-muted-foreground font-medium truncate">
              说改就改 · 与右侧画布实时联动
            </p>
          </div>
        </div>

        <div className="flex items-center gap-1 shrink-0">
          {directives.length > 0 && (
            <button
              type="button"
              onClick={() => setShowDirectives((v) => !v)}
              className="inline-flex items-center gap-1 px-2.5 py-1 rounded-full bg-[#FFF9EE] border border-[#F5D7A4] text-[#B45309] text-[10px] font-bold hover:bg-[#FEF1D6] transition-colors"
              title="查看系统已锁定并严格执行的对话指令"
            >
              <Pin className="w-3 h-3" />
              <span>已锁 {directives.length} 项</span>
              <ChevronDown
                className={`w-3 h-3 transition-transform duration-200 ease-[cubic-bezier(0.22,1,0.36,1)] ${
                  showDirectives ? "rotate-180" : "rotate-0"
                }`}
              />
            </button>
          )}
          <button
            type="button"
            onClick={onToggleCollapse}
            className="liquid-btn-ghost w-7 h-7 rounded-full flex items-center justify-center"
            title="收起对话栏，全宽浏览右侧画布"
          >
            <PanelLeftClose className="w-3.5 h-3.5 text-[#52524E]" />
          </button>
        </div>
      </div>

      {/* 已锁定用户指令抽屉（平滑展开/收起） */}
      <SmoothCollapse open={showDirectives && directives.length > 0} durationMs={200}>
        <div className="relative z-10 px-3.5 py-2.5 bg-[#FFF9EE] border-b border-[#F5D7A4]/80 text-[11px] space-y-1 max-h-36 overflow-y-auto scroll-panel shrink-0">
          <div className="font-bold text-[#92400E] flex items-center gap-1">
            <Pin className="w-3 h-3 text-[#C97A16]" />
            已生效的用户对话约束（全流程严格遵守）：
          </div>
          {directives.map((d, i) => (
            <div key={i} className="text-[#78350F] leading-snug pl-3 relative">
              <span className="absolute left-0 text-[#C97A16] font-bold">{i + 1}.</span>
              {d}
            </div>
          ))}
        </div>
      </SmoothCollapse>

      {/* 后台运行态轻提示条 */}
      {statusBannerText && (
        <div className="relative z-10 px-3.5 py-2 bg-[#FFF9EE] border-b border-[#F5D7A4]/70 text-[11px] text-[#92400E] font-semibold flex items-center gap-2 shrink-0">
          <Loader2 className="w-3.5 h-3.5 animate-spin text-[#C97A16] shrink-0" />
          <span className="truncate">{statusBannerText}</span>
        </div>
      )}

      {/* 2. 实时消息流（每条气泡独立 memo，向上滚时不强行抢回底部） */}
      <div className="relative flex-1 min-h-0 flex flex-col">
        <div
          ref={scrollRef}
          onScroll={handleChatScroll}
          className="relative z-10 flex-1 overflow-y-auto scroll-panel px-3.5 py-3.5 space-y-3.5"
        >
          {messages.map((msg) => (
            <ChatMessageBubble
              key={msg.id}
              msg={msg}
              disabled={sending || isBusy}
              onActionTrigger={onActionTrigger}
              onPreviewImage={handlePreviewImage}
            />
          ))}
        </div>

        {showScrollToBottom && (
          <button
            type="button"
            onClick={() => scrollToBottom(true)}
            className="animate-toast-in absolute bottom-3 right-3.5 z-20 inline-flex items-center gap-1 px-2.5 py-1 rounded-full bg-white/95 border border-[#E5E3DD] shadow-md text-[11px] font-semibold text-[#52524E] hover:text-[#151514] hover:border-[#E6B873] transition-colors"
            title="回到最新消息"
          >
            <ArrowDown className="w-3 h-3 text-[#C97A16]" />
            <span>最新消息</span>
          </button>
        )}
      </div>

      {/* 3. 隔离的输入区组件：打字 0 卡顿 */}
      <ChatComposer
        currentStep={currentStep}
        sending={sending}
        isBusy={isBusy}
        onSend={sendMessage}
        onActionTrigger={onActionTrigger}
        onPreviewImage={handlePreviewImage}
      />

      <ChatImageLightbox src={lightboxImage} onClose={handleCloseLightbox} />

      {/* 4. 右缘拖拽句柄（加宽隐形热区，双点复位默认宽度，丝滑跟手） */}
      <div
        onPointerDown={(e) => {
          e.preventDefault();
          const curW = asideRef.current?.getBoundingClientRect().width || width;
          dragStartRef.current = { startX: e.clientX, startWidth: curW, latestWidth: curW };
          setDragging(true);
        }}
        onDoubleClick={() => onResizeWidth(376)}
        className="group absolute top-3 -right-1 w-3 h-[calc(100%-24px)] cursor-col-resize z-30 flex items-center justify-center touch-none"
        title="左右拖拽调整宽度（双击复位默认宽度）"
      >
        <span
          className={`w-1 h-16 rounded-full transition-colors duration-150 ${
            dragging
              ? "bg-[#D97706] h-28"
              : "bg-transparent group-hover:bg-[#D6D3CD]"
          }`}
        />
      </div>
    </aside>
  );
});

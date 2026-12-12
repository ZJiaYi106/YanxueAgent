"use client";

import React, { useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import ReactMarkdown from "react-markdown";
import remarkGfm from "remark-gfm";
import {
  X,
  Search,
  Copy,
  Trash2,
  FolderOpen,
  MapPin,
  Users,
  Calendar,
  MessageSquareText,
  FolderKanban,
  Compass,
  User,
  Layers,
  ChevronDown,
  Sprout,
  Flag,
  Cpu,
  Landmark,
  Mountain,
  Sparkles,
} from "lucide-react";
import { Project, effectiveTheme } from "@/types/project";
import { useProjectStore } from "@/lib/store/projectStore";
import { formatCurrency } from "@/lib/utils";
import { ModalShell } from "@/components/ui/ModalShell";
import { ConfirmDialog } from "@/components/ui/alert-dialog";

interface HistoryModalProps {
  open: boolean;
  onClose: () => void;
}

function getThemeIconBadge(theme: string, archived: boolean) {
  if (archived) {
    return {
      bg: "linear-gradient(135deg, #34D399 0%, #059669 100%)",
      Icon: Sparkles,
    };
  }
  if (/劳动|农耕|营地|实践/.test(theme)) {
    return {
      bg: "linear-gradient(135deg, #34C759 0%, #16A34A 100%)",
      Icon: Sprout,
    };
  }
  if (/红色|革命|党史|爱国/.test(theme)) {
    return {
      bg: "linear-gradient(135deg, #FF5A52 0%, #DC2626 100%)",
      Icon: Flag,
    };
  }
  if (/科技|航天|人工智能|创新|科普/.test(theme)) {
    return {
      bg: "linear-gradient(135deg, #38BDF8 0%, #0A84FF 100%)",
      Icon: Cpu,
    };
  }
  if (/历史|文化|非遗|博物|古建/.test(theme)) {
    return {
      bg: "linear-gradient(135deg, #F59E0B 0%, #B85A2B 100%)",
      Icon: Landmark,
    };
  }
  return {
    bg: "linear-gradient(135deg, #A78BFA 0%, #7C3AED 100%)",
    Icon: Mountain,
  };
}

export function HistoryModal({ open, onClose }: HistoryModalProps) {
  const project = useProjectStore((s) => s.getCurrentProject());
  const projects = useProjectStore((s) => s.projects);
  const currentProjectId = useProjectStore((s) => s.currentProjectId);
  const switchProject = useProjectStore((s) => s.switchProject);
  const duplicateProject = useProjectStore((s) => s.duplicateProject);
  const deleteProject = useProjectStore((s) => s.deleteProject);

  const [tab, setTab] = useState<"messages" | "projects">("projects");
  const [keyword, setKeyword] = useState("");
  const [stackExpanded, setStackExpanded] = useState(false);
  const [stackHovered, setStackHovered] = useState(false);
  const [dismissingId, setDismissingId] = useState<string | null>(null);
  const [pendingDelete, setPendingDelete] = useState<{ id: string; name: string } | null>(null);

  // 动态测量每张堆叠卡的真实高度，保证长标题换行时不重叠、展开/收起丝滑无缝
  const projectsScrollRef = useRef<HTMLDivElement | null>(null);
  const cardRefs = useRef<Record<string, HTMLDivElement | null>>({});
  const [cardHeights, setCardHeights] = useState<Record<string, number>>({});

  useEffect(() => {
    if (open) {
      setStackExpanded(false);
      setStackHovered(false);
    }
  }, [open]);

  const filteredProjects = useMemo(() => {
    const q = keyword.trim().toLowerCase();
    if (!q) return projects;
    return projects.filter(
      (p) =>
        p.name.toLowerCase().includes(q) ||
        p.form.schoolName.toLowerCase().includes(q) ||
        p.form.destination.toLowerCase().includes(q) ||
        effectiveTheme(p.form).toLowerCase().includes(q)
    );
  }, [projects, keyword]);

  const currentProj = useMemo(
    () => filteredProjects.find((p) => p.id === currentProjectId) || null,
    [filteredProjects, currentProjectId]
  );
  const otherProjects = useMemo(
    () => filteredProjects.filter((p) => p.id !== currentProjectId),
    [filteredProjects, currentProjectId]
  );

  useLayoutEffect(() => {
    if (!open || tab !== "projects") return;
    const next: Record<string, number> = {};
    let changed = false;
    for (const p of otherProjects) {
      const el = cardRefs.current[p.id];
      if (el) {
        const h = Math.ceil(el.offsetHeight);
        next[p.id] = h;
        if (cardHeights[p.id] !== h) changed = true;
      }
    }
    if (changed || Object.keys(next).length !== Object.keys(cardHeights).length) {
      setCardHeights(next);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open, tab, otherProjects, stackExpanded]);

  if (!open) return null;

  const isSearching = keyword.trim().length > 0;
  const effectiveExpanded = isSearching || stackExpanded || otherProjects.length <= 1;

  const triggerStackToggle = (nextExpanded: boolean) => {
    setStackExpanded(nextExpanded);
    if (!nextExpanded && projectsScrollRef.current && projectsScrollRef.current.scrollTop > 0) {
      projectsScrollRef.current.scrollTo({ top: 0, behavior: "smooth" });
    }
  };

  const handleConfirmDelete = () => {
    if (!pendingDelete) return;
    const targetId = pendingDelete.id;
    setPendingDelete(null);
    setDismissingId(targetId);
    window.setTimeout(() => {
      deleteProject(targetId);
      setDismissingId(null);
    }, 240);
  };

  const renderProjectMeta = (proj: Project) => (
    <div className="flex flex-wrap items-center gap-x-3.5 gap-y-1 text-[11.5px] text-[#78716C]">
      <span className="inline-flex items-center gap-1">
        <MapPin className="w-3 h-3 text-[#C97A16] shrink-0" />
        {proj.form.departure || "待定"} → {proj.form.destination || "待定"}
      </span>
      <span className="inline-flex items-center gap-1">
        <Users className="w-3 h-3 text-[#A8A29E] shrink-0" />
        {proj.form.studentCount || 0}生 + {proj.form.teacherCount || 0}师
      </span>
      <span className="inline-flex items-center gap-1">
        <Calendar className="w-3 h-3 text-[#A8A29E] shrink-0" />
        {proj.form.days}天（{effectiveTheme(proj.form) || "未设主线"}）
      </span>
      {proj.budget && (
        <span className="font-semibold text-[#52524E]">
          预算：{formatCurrency(proj.budget.total)}（人均¥{proj.budget.perPerson}）
        </span>
      )}
    </div>
  );

  // 计算每张卡片在展开态下的精确纵向坐标，以及容器总高度
  const CARD_GAP = 11;
  const expandedOffsets: number[] = [];
  let accY = 0;
  for (const p of otherProjects) {
    expandedOffsets.push(accY);
    accY += (cardHeights[p.id] || 94) + CARD_GAP;
  }
  const totalExpandedH = Math.max(0, accY - CARD_GAP);
  const frontCardH = otherProjects[0] ? cardHeights[otherProjects[0].id] || 94 : 94;
  const visiblePeekCount = Math.min(2, Math.max(0, otherProjects.length - 1));
  const peekStep = stackHovered ? 17 : 13;
  const collapsedStackH = frontCardH + visiblePeekCount * peekStep + 10;

  return (
    <>
      <ModalShell
        open={open}
        onClose={onClose}
        ariaLabel="历史项目与对话记录"
        panelClassName="h-[min(680px,84vh)]"
      >
        {/* 顶部标题与双栏切换 */}
        <div className="px-6 py-4 border-b border-[#EFECE6] bg-white/95 flex items-center justify-between gap-4 shrink-0">
          <div className="inline-flex p-1 rounded-full bg-[#F5F4F0] border border-[#E8E6E1]">
            <button
              onClick={() => setTab("projects")}
              className={`inline-flex items-center gap-1.5 px-4 py-1.5 rounded-full text-xs font-semibold transition-all ${
                tab === "projects" ? "liquid-btn-sky" : "text-[#52524E] hover:text-[#151514]"
              }`}
            >
              <FolderKanban className="w-3.5 h-3.5" />
              研学项目库 ({projects.length})
            </button>
            <button
              onClick={() => setTab("messages")}
              className={`inline-flex items-center gap-1.5 px-4 py-1.5 rounded-full text-xs font-semibold transition-all ${
                tab === "messages" ? "liquid-btn-sky" : "text-[#52524E] hover:text-[#151514]"
              }`}
            >
              <MessageSquareText className="w-3.5 h-3.5" />
              对话记录 ({project.messages.length})
            </button>
          </div>

          <button onClick={onClose} className="liquid-btn-ghost p-1.5 rounded-full">
            <X className="w-4 h-4" />
          </button>
        </div>

        {/* Tab 1：当前项目的完整历史对话内容 */}
        {tab === "messages" && (
          <div
            className="flex-1 overflow-y-auto scroll-panel pl-6 pr-4 py-6 space-y-4 bg-[#F4F3F0]"
            style={{ scrollbarGutter: "stable" }}
          >
            {project.messages.length === 0 ? (
              <div className="text-center py-14 text-xs text-[#8C8A84]">当前项目暂无历史对话</div>
            ) : (
              project.messages.map((msg) => {
                const isUser = msg.role === "user";
                return (
                  <div key={msg.id} className={`flex gap-3 ${isUser ? "flex-row-reverse" : "flex-row"}`}>
                    <div
                      className={`w-7 h-7 rounded-full flex items-center justify-center shrink-0 mt-0.5 ${
                        isUser
                          ? "bg-[#B85A2B] text-white"
                          : "bg-[#FFF9EE] text-[#C97A16] border border-[#F5D7A4]"
                      }`}
                    >
                      {isUser ? <User className="w-3.5 h-3.5" /> : <Compass className="w-3.5 h-3.5" />}
                    </div>

                    <div
                      className={`max-w-[82%] px-4 py-2.5 rounded-2xl text-xs leading-relaxed ${
                        isUser
                          ? "bg-[#B85A2B] text-white rounded-tr-sm shadow-sm"
                          : "lg-surface text-[#151514] rounded-tl-sm"
                      }`}
                    >
                      {Array.isArray(msg.images) && msg.images.length > 0 && (
                        <div className={`flex flex-wrap gap-1.5 ${msg.content ? "mb-2" : ""}`}>
                          {msg.images.map((src, idx) => (
                            // eslint-disable-next-line @next/next/no-img-element
                            <img
                              key={idx}
                              src={src}
                              alt={`历史附图 ${idx + 1}`}
                              loading="lazy"
                              className="max-h-36 w-auto max-w-full object-contain rounded-lg bg-white border border-black/10"
                            />
                          ))}
                        </div>
                      )}
                      {msg.content &&
                        (isUser ? (
                          <p className="whitespace-pre-wrap">{msg.content}</p>
                        ) : (
                          <div className="prose-study text-xs [&_p]:mb-1.5 [&_p:last-child]:mb-0">
                            <ReactMarkdown remarkPlugins={[remarkGfm]}>{msg.content}</ReactMarkdown>
                          </div>
                        ))}
                    </div>
                  </div>
                );
              })
            )}
          </div>
        )}

        {/* Tab 2：当前项目置顶 + 其余项目 Apple 连续弹簧堆叠通知卡片 */}
        {tab === "projects" && (
          <>
            <div className="px-6 py-3 border-b border-[#EAE7E0] bg-[#FAF9F6] shrink-0">
              <div className="relative">
                <Search className="w-4 h-4 text-[#A8A29E] absolute left-3.5 top-1/2 -translate-y-1/2" />
                <input
                  value={keyword}
                  onChange={(e) => setKeyword(e.target.value)}
                  placeholder="搜索项目名称、学校、目的地或课程主线..."
                  className="w-full pl-9 pr-4 py-2 text-xs rounded-full border border-[#E5E3DD] bg-white text-[#151514] placeholder:text-[#A8A29E] focus:outline-none focus:border-[#E6B873] shadow-[inset_0_1px_2px_rgba(21,21,20,0.03)]"
                />
              </div>
            </div>

            <div
              ref={projectsScrollRef}
              className="flex-1 overflow-y-auto scroll-panel pl-6 pr-4 py-5 space-y-5 bg-[#F3F2EE]"
              style={{ scrollbarGutter: "stable" }}
            >
              {filteredProjects.length === 0 ? (
                <div className="text-center py-12 text-xs text-[#8C8A84]">未找到匹配的历史研学项目</div>
              ) : (
                <>
                  {/* 1. 置顶：当前打开的活跃项目 */}
                  {currentProj && (
                    <div className="space-y-2">
                      <div className="flex items-center justify-between px-1">
                        <span className="text-[11px] font-bold tracking-wide text-[#78716C] inline-flex items-center gap-1.5">
                          <span className="w-2 h-2 rounded-full bg-[#B85A2B]" />
                          当前工作台项目
                        </span>
                        <span className="text-[10.5px] text-[#8C8A84]">实时自动保存</span>
                      </div>

                      {(() => {
                        const badge = getThemeIconBadge(
                          effectiveTheme(currentProj.form),
                          currentProj.status === "archived"
                        );
                        const ThemeIcon = badge.Icon;
                        return (
                          <div
                            className={`lg-surface-warm rounded-[22px] p-4 border border-[#F5D7A4]/90 flex items-center justify-between gap-4 relative overflow-hidden ${
                              dismissingId === currentProj.id ? "lg-toast-dismiss" : ""
                            }`}
                            style={{
                              background:
                                "radial-gradient(ellipse 65% 90% at 100% 0%, rgba(232,150,63,0.14) 0%, transparent 65%), linear-gradient(180deg, #FFFDF9 0%, #FFF7EB 100%)",
                            }}
                          >
                            <div className="flex items-start gap-3.5 min-w-0 flex-1">
                              <div
                                className="w-10 h-10 rounded-[13px] flex items-center justify-center text-white shrink-0 mt-0.5 shadow-[0_6px_14px_-4px_rgba(28,37,54,0.28),inset_0_1px_0_rgba(255,255,255,0.45)]"
                                style={{ background: badge.bg }}
                              >
                                <ThemeIcon className="w-5 h-5" />
                              </div>

                              <div className="min-w-0 flex-1 space-y-1.5">
                                <div className="flex items-center gap-2 flex-wrap">
                                  <span className="font-bold text-[14px] text-[#151514] leading-snug">
                                    {currentProj.name}
                                  </span>
                                  <span className="text-[10px] px-2.5 py-0.5 rounded-full bg-[#B85A2B] text-white font-semibold shrink-0 shadow-xs">
                                    当前打开
                                  </span>
                                  <span
                                    className={`text-[10px] px-2 py-0.5 rounded-full font-semibold shrink-0 border ${
                                      currentProj.status === "archived"
                                        ? "bg-[#ECFDF5] text-[#047857] border-[#A7F3D0]"
                                        : "bg-white/90 text-[#52524E] border-[#E8E6E1]"
                                    }`}
                                  >
                                    {currentProj.status === "archived"
                                      ? "已归档交付"
                                      : `进行至 Step${currentProj.currentStep}`}
                                  </span>
                                </div>
                                {renderProjectMeta(currentProj)}
                              </div>
                            </div>

                            <div className="flex items-center gap-1.5 shrink-0">
                              <button
                                onClick={() => {
                                  duplicateProject(currentProj.id);
                                  onClose();
                                }}
                                className="liquid-btn-ghost inline-flex items-center gap-1 px-3 py-1.5 rounded-full text-xs font-semibold"
                                title="复制为新项目"
                              >
                                <Copy className="w-3.5 h-3.5 text-[#52524E]" />
                                复制
                              </button>
                              <button
                                onClick={() =>
                                  setPendingDelete({ id: currentProj.id, name: currentProj.name })
                                }
                                className="p-1.5 rounded-full border border-[#E6E3DC] bg-white/90 text-[#A8A29E] hover:text-[#B91C1C] hover:border-[#FECACA] hover:bg-[#FEF2F2] transition-colors"
                                title="删除项目"
                                aria-label={`删除项目 ${currentProj.name}`}
                              >
                                <Trash2 className="w-3.5 h-3.5" />
                              </button>
                            </div>
                          </div>
                        );
                      })()}
                    </div>
                  )}

                  {/* 2. 其余项目：Apple 连续物理堆叠通知卡片栈（同一组 DOM 错峰弹簧展开 / 折叠） */}
                  {otherProjects.length > 0 && (
                    <div className="space-y-2.5 pb-2">
                      <div className="flex items-center justify-between px-1">
                        <div className="flex items-center gap-2 min-w-0">
                          <span className="text-[11px] font-bold tracking-wide text-[#52524E] inline-flex items-center gap-1.5 shrink-0">
                            <Layers className="w-3.5 h-3.5 text-[#8A8F99]" />
                            历史项目堆叠（{otherProjects.length}）
                          </span>
                          {otherProjects.length > 1 && (
                            <span
                              aria-hidden={effectiveExpanded}
                              className={`text-[10.5px] text-[#8A8F99] truncate transition-opacity duration-200 ${
                                effectiveExpanded ? "opacity-0 pointer-events-none" : "opacity-100"
                              }`}
                            >
                              点击堆叠卡展开全部
                            </span>
                          )}
                        </div>

                        {otherProjects.length > 1 && !isSearching && (
                          <button
                            type="button"
                            onClick={() => triggerStackToggle(!effectiveExpanded)}
                            aria-expanded={effectiveExpanded}
                            className="lg-surface inline-flex items-center justify-center gap-1 px-3 py-1 rounded-full text-[11px] font-semibold text-[#3F3F3C] hover:text-[#151514] transition-transform duration-200 active:scale-95 shrink-0"
                          >
                            <ChevronDown
                              className={`w-3.5 h-3.5 shrink-0 transition-transform duration-300 ease-[cubic-bezier(0.22,1,0.36,1)] ${
                                effectiveExpanded ? "rotate-180" : "rotate-0"
                              }`}
                            />
                            <span className="inline-grid">
                              <span
                                aria-hidden={effectiveExpanded}
                                className={`col-start-1 row-start-1 whitespace-nowrap tabular-nums transition-all duration-200 ease-[cubic-bezier(0.22,1,0.36,1)] ${
                                  effectiveExpanded
                                    ? "opacity-0 -translate-y-1 pointer-events-none"
                                    : "opacity-100 translate-y-0"
                                }`}
                              >
                                展开全部 ({otherProjects.length})
                              </span>
                              <span
                                aria-hidden={!effectiveExpanded}
                                className={`col-start-1 row-start-1 whitespace-nowrap tabular-nums transition-all duration-200 ease-[cubic-bezier(0.22,1,0.36,1)] ${
                                  effectiveExpanded
                                    ? "opacity-100 translate-y-0"
                                    : "opacity-0 translate-y-1 pointer-events-none"
                                }`}
                              >
                                收起全部 ({otherProjects.length})
                              </span>
                            </span>
                          </button>
                        )}
                      </div>

                      <div
                        onMouseEnter={() => {
                          if (!effectiveExpanded) setStackHovered(true);
                        }}
                        onMouseLeave={() => setStackHovered(false)}
                        className="relative"
                        style={{
                          height: `${effectiveExpanded ? totalExpandedH : collapsedStackH}px`,
                          transition: "height 320ms cubic-bezier(0.22, 1, 0.36, 1)",
                        }}
                      >
                        {otherProjects.map((proj, idx) => {
                          const badge = getThemeIconBadge(
                            effectiveTheme(proj.form),
                            proj.status === "archived"
                          );
                          const ThemeIcon = badge.Icon;
                          const isFront = idx === 0;
                          const isDismissing = dismissingId === proj.id;

                          // 堆叠态坐标（前 3 张阶梯露边 + 悬停微抬，第 4 张起柔隐于底层）
                          const stackY =
                            idx === 0
                              ? stackHovered
                                ? -2
                                : 0
                              : idx === 1
                              ? peekStep
                              : idx === 2
                              ? peekStep * 2
                              : peekStep * 2 + 8;
                          const stackScale =
                            idx === 0 ? 1 : idx === 1 ? 0.955 : idx === 2 ? 0.91 : 0.87;
                          const stackOpacity =
                            idx === 0 ? 1 : idx === 1 ? 0.92 : idx === 2 ? 0.78 : 0;

                          const y = effectiveExpanded ? expandedOffsets[idx] || 0 : stackY;
                          const scale = effectiveExpanded ? 1 : stackScale;
                          const opacity = effectiveExpanded ? 1 : stackOpacity;
                          const clickable = effectiveExpanded || isFront;
                          const delayMs = effectiveExpanded
                            ? Math.min(idx * 55, 240)
                            : Math.min(idx * 35, 160);

                          return (
                            <div
                              key={proj.id}
                              ref={(el) => {
                                cardRefs.current[proj.id] = el;
                              }}
                              onClick={() => {
                                if (!effectiveExpanded) {
                                  triggerStackToggle(true);
                                }
                              }}
                              style={{
                                position: "absolute",
                                top: 0,
                                left: 0,
                                right: 0,
                                zIndex: otherProjects.length - idx + (isFront ? 20 : 0),
                                transform: `translate3d(0, ${y}px, 0) scale(${scale})`,
                                transformOrigin: "top center",
                                opacity,
                                pointerEvents: clickable ? "auto" : "none",
                                willChange: "transform, opacity",
                                transition: `transform 420ms cubic-bezier(0.22, 1, 0.36, 1) ${delayMs}ms, opacity 260ms ease ${delayMs}ms`,
                              }}
                              className={`lg-surface rounded-[22px] p-4 flex items-center justify-between gap-4 ${
                                !effectiveExpanded ? "cursor-pointer select-none" : ""
                              } ${isDismissing ? "lg-toast-dismiss" : ""}`}
                            >
                              <div className="flex items-start gap-3.5 min-w-0 flex-1">
                                <div
                                  className="w-10 h-10 rounded-[13px] flex items-center justify-center text-white shrink-0 mt-0.5 shadow-[0_6px_14px_-4px_rgba(28,37,54,0.24),inset_0_1px_0_rgba(255,255,255,0.45)]"
                                  style={{ background: badge.bg }}
                                >
                                  <ThemeIcon className="w-5 h-5" />
                                </div>

                                <div className="min-w-0 flex-1 space-y-1.5">
                                  <div className="flex items-center gap-2 flex-wrap">
                                    <span className="font-bold text-[14px] text-[#16181d] leading-snug">
                                      {proj.name}
                                    </span>
                                    <span
                                      className={`text-[10px] px-2 py-0.5 rounded-full font-semibold shrink-0 border ${
                                        proj.status === "archived"
                                          ? "bg-[#ECFDF5] text-[#047857] border-[#A7F3D0]"
                                          : "bg-[#F5F6F8] text-[#52524E] border-[#E5E7EB]"
                                      }`}
                                    >
                                      {proj.status === "archived"
                                        ? "已归档交付"
                                        : `进行至 Step${proj.currentStep}`}
                                    </span>
                                  </div>
                                  {renderProjectMeta(proj)}
                                </div>
                              </div>

                              <div
                                className="flex items-center gap-1.5 shrink-0"
                                onClick={(e) => {
                                  if (!effectiveExpanded) e.stopPropagation();
                                }}
                              >
                                <button
                                  type="button"
                                  onClick={() => {
                                    switchProject(proj.id);
                                    onClose();
                                  }}
                                  className="liquid-btn-sky inline-flex items-center gap-1 px-3 py-1.5 rounded-full text-xs font-semibold"
                                >
                                  <FolderOpen className="w-3.5 h-3.5" />
                                  切换
                                </button>

                                {!effectiveExpanded && otherProjects.length > 1 ? (
                                  <button
                                    type="button"
                                    onClick={() => triggerStackToggle(true)}
                                    className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-full bg-[#EFEFF3] hover:bg-[#E5E6EC] text-[#3F3F3C] text-[11px] font-bold transition-colors"
                                    title="展开堆叠的其余历史项目"
                                  >
                                    +{otherProjects.length - 1}
                                    <ChevronDown className="w-3 h-3" />
                                  </button>
                                ) : (
                                  <>
                                    <button
                                      type="button"
                                      onClick={() => {
                                        duplicateProject(proj.id);
                                        onClose();
                                      }}
                                      className="liquid-btn-ghost inline-flex items-center gap-1 px-3 py-1.5 rounded-full text-xs font-semibold"
                                      title="复制为新项目"
                                    >
                                      <Copy className="w-3.5 h-3.5 text-[#52524E]" />
                                      复制
                                    </button>
                                    <button
                                      type="button"
                                      onClick={() =>
                                        setPendingDelete({ id: proj.id, name: proj.name })
                                      }
                                      className="p-1.5 rounded-full border border-[#E6E3DC] bg-white/90 text-[#A8A29E] hover:text-[#B91C1C] hover:border-[#FECACA] hover:bg-[#FEF2F2] transition-colors"
                                      title="删除项目"
                                      aria-label={`删除项目 ${proj.name}`}
                                    >
                                      <Trash2 className="w-3.5 h-3.5" />
                                    </button>
                                  </>
                                )}
                              </div>
                            </div>
                          );
                        })}
                      </div>
                    </div>
                  )}
                </>
              )}
            </div>
          </>
        )}
      </ModalShell>

      <ConfirmDialog
        open={Boolean(pendingDelete)}
        onOpenChange={(nextOpen) => {
          if (!nextOpen) setPendingDelete(null);
        }}
        title="确认删除该项目？"
        description={
          pendingDelete
            ? `将永久移除「${pendingDelete.name}」的表单、规划清单、预算表与本地对话记录，此操作不可撤销。`
            : ""
        }
        confirmLabel="确认删除"
        cancelLabel="保留项目"
        variant="destructive"
        onConfirm={handleConfirmDelete}
      />
    </>
  );
}

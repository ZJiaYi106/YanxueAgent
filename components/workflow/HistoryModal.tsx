"use client";

import React, { useState } from "react";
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
} from "lucide-react";
import { useProjectStore } from "@/lib/store/projectStore";
import { formatCurrency } from "@/lib/utils";
import { ModalShell } from "@/components/ui/ModalShell";
import { ConfirmDialog } from "@/components/ui/alert-dialog";

interface HistoryModalProps {
  open: boolean;
  onClose: () => void;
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
  const [pendingDelete, setPendingDelete] = useState<{ id: string; name: string } | null>(null);

  if (!open) return null;

  const filteredProjects = projects.filter((p) => {
    const q = keyword.trim().toLowerCase();
    if (!q) return true;
    return (
      p.name.toLowerCase().includes(q) ||
      p.form.schoolName.toLowerCase().includes(q) ||
      p.form.destination.toLowerCase().includes(q) ||
      p.form.courseTheme.toLowerCase().includes(q)
    );
  });

  return (
    <>
      <ModalShell open={open} onClose={onClose} ariaLabel="历史项目与对话记录">
      {/* 顶部标题与双栏切换 */}
        <div className="px-6 py-4 border-b border-[#EFECE6] bg-white flex items-center justify-between gap-4">
          <div className="inline-flex p-1 rounded-full bg-[#F7F7F5] border border-[#E8E6E1]">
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
          <div className="flex-1 overflow-y-auto p-6 space-y-4 bg-[#FAF8F4]">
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
                          : "bg-white text-[#151514] border border-[#E8E6E1] shadow-xs rounded-tl-sm"
                      }`}
                    >
                      {isUser ? (
                        <p className="whitespace-pre-wrap">{msg.content}</p>
                      ) : (
                        <div className="prose-study text-xs [&_p]:mb-1.5 [&_p:last-child]:mb-0">
                          <ReactMarkdown remarkPlugins={[remarkGfm]}>{msg.content}</ReactMarkdown>
                        </div>
                      )}
                    </div>
                  </div>
                );
              })
            )}
          </div>
        )}

        {/* Tab 2：全部历史项目列表 */}
        {tab === "projects" && (
          <>
            <div className="px-6 py-3 border-b border-[#EFECE6] bg-[#FAF8F4]">
              <div className="relative">
                <Search className="w-4 h-4 text-[#A8A29E] absolute left-3.5 top-1/2 -translate-y-1/2" />
                <input
                  value={keyword}
                  onChange={(e) => setKeyword(e.target.value)}
                  placeholder="搜索项目名称、学校、目的地或课程主线..."
                  className="w-full pl-9 pr-4 py-2 text-xs rounded-full border border-[#E5E3DD] bg-white text-[#151514] placeholder:text-[#A8A29E] focus:outline-none focus:border-[#E6B873]"
                />
              </div>
            </div>

            <div className="flex-1 overflow-y-auto p-6 space-y-3 bg-white">
              {filteredProjects.length === 0 ? (
                <div className="text-center py-12 text-xs text-[#8C8A84]">未找到匹配的历史研学项目</div>
              ) : (
                filteredProjects.map((proj) => {
                  const isCurrent = proj.id === currentProjectId;
                  return (
                    <div
                      key={proj.id}
                      className={`p-4 rounded-2xl border transition-all flex items-center justify-between gap-4 ${
                        isCurrent
                          ? "bg-[#FFF9EE] border-[#F5D7A4] shadow-xs"
                          : "bg-white border-[#E8E6E1] hover:border-[#F0CFA0] hover:bg-[#FDFBF7]"
                      }`}
                    >
                      <div className="min-w-0 flex-1 space-y-1.5">
                        <div className="flex items-center gap-2 flex-wrap">
                          <span className="font-bold text-sm text-[#151514] truncate">{proj.name}</span>
                          {isCurrent && (
                            <span className="text-[10px] px-2.5 py-0.5 rounded-full bg-[#B85A2B] text-white font-semibold shrink-0">
                              当前打开
                            </span>
                          )}
                          <span
                            className={`text-[10px] px-2 py-0.5 rounded-full font-semibold shrink-0 border ${
                              proj.status === "archived"
                                ? "bg-[#ECFDF5] text-[#047857] border-[#A7F3D0]"
                                : "bg-[#F7F7F5] text-[#52524E] border-[#E8E6E1]"
                            }`}
                          >
                            {proj.status === "archived" ? "已归档交付" : `进行至 Step${proj.currentStep}`}
                          </span>
                        </div>

                        <div className="flex flex-wrap items-center gap-x-4 gap-y-1 text-xs text-[#78716C]">
                          <span className="inline-flex items-center gap-1">
                            <MapPin className="w-3.5 h-3.5 text-[#C97A16]" />
                            {proj.form.departure || "待定"} → {proj.form.destination || "待定"}
                          </span>
                          <span className="inline-flex items-center gap-1">
                            <Users className="w-3.5 h-3.5 text-[#A8A29E]" />
                            {proj.form.studentCount || 0}生 + {proj.form.teacherCount || 0}师
                          </span>
                          <span className="inline-flex items-center gap-1">
                            <Calendar className="w-3.5 h-3.5 text-[#A8A29E]" />
                            {proj.form.days}天（{proj.form.courseTheme || "未设主线"}）
                          </span>
                          {proj.budget && (
                            <span className="font-semibold text-[#52524E]">
                              预算：{formatCurrency(proj.budget.total)}（人均¥{proj.budget.perPerson}）
                            </span>
                          )}
                        </div>
                      </div>

                      <div className="flex items-center gap-1.5 shrink-0">
                        {!isCurrent && (
                          <button
                            onClick={() => {
                              switchProject(proj.id);
                              onClose();
                            }}
                            className="liquid-btn-sky inline-flex items-center gap-1 px-3 py-1.5 rounded-full text-xs font-semibold"
                          >
                            <FolderOpen className="w-3.5 h-3.5" />
                            切换
                          </button>
                        )}
                        <button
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
                          onClick={() => setPendingDelete({ id: proj.id, name: proj.name })}
                          className="p-1.5 rounded-full border border-border bg-background text-[#A8A29E] hover:text-[#B91C1C] hover:border-[#FECACA] hover:bg-[#FEF2F2] transition-colors"
                          title="删除项目"
                          aria-label={`删除项目 ${proj.name}`}
                        >
                          <Trash2 className="w-3.5 h-3.5" />
                        </button>
                      </div>
                    </div>
                  );
                })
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
        onConfirm={() => {
          if (pendingDelete) {
            deleteProject(pendingDelete.id);
            setPendingDelete(null);
          }
        }}
      />
    </>
  );
}

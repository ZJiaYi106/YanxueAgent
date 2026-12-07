"use client";

import React from "react";
import {
  Compass,
  Plus,
  MessageSquare,
  Copy,
  Trash2,
  Settings,
  PanelLeftClose,
  PanelLeftOpen,
} from "lucide-react";
import { useProjectStore } from "@/lib/store/projectStore";

interface SidebarProps {
  collapsed: boolean;
  onToggleCollapse: () => void;
  onNewProject: () => void;
  onOpenSettings: () => void;
}

export function Sidebar({
  collapsed,
  onToggleCollapse,
  onNewProject,
  onOpenSettings,
}: SidebarProps) {
  const projects = useProjectStore((s) => s.projects);
  const currentProjectId = useProjectStore((s) => s.currentProjectId);
  const switchProject = useProjectStore((s) => s.switchProject);
  const duplicateProject = useProjectStore((s) => s.duplicateProject);
  const deleteProject = useProjectStore((s) => s.deleteProject);
  const settings = useProjectStore((s) => s.settings);

  if (collapsed) {
    return (
      <aside className="no-print w-14 h-full bg-[#F9FBFF] border-r border-slate-200/80 flex flex-col items-center py-3 justify-between shrink-0 transition-all">
        <div className="flex flex-col items-center gap-3">
          <button
            onClick={onToggleCollapse}
            className="w-9 h-9 rounded-xl hover:bg-slate-200/60 flex items-center justify-center text-slate-600 transition-colors"
            title="展开侧边栏"
          >
            <PanelLeftOpen className="w-4 h-4" />
          </button>

          <button
            onClick={onNewProject}
            className="w-9 h-9 rounded-xl bg-[#2563EB] text-white hover:bg-blue-700 flex items-center justify-center shadow-xs transition-colors"
            title="开启新研学项目"
          >
            <Plus className="w-4 h-4" />
          </button>
        </div>

        <button
          onClick={onOpenSettings}
          className="w-9 h-9 rounded-xl hover:bg-slate-200/60 flex items-center justify-center text-slate-600 transition-colors"
          title="系统设置"
        >
          <Settings className="w-4 h-4" />
        </button>
      </aside>
    );
  }

  return (
    <aside className="no-print w-64 h-full bg-[#F9FBFF] border-r border-slate-200/80 flex flex-col justify-between shrink-0 transition-all">
      {/* 顶部品牌 + 收起按钮 + 新建对话按钮 */}
      <div className="p-3.5 space-y-3.5">
        <div className="flex items-center justify-between px-1">
          <div className="flex items-center gap-2.5">
            <div className="w-7 h-7 rounded-lg bg-[#2563EB] flex items-center justify-center text-white shadow-xs">
              <Compass className="w-4 h-4" />
            </div>
            <span className="font-bold text-slate-900 text-[15px] tracking-tight">研学Agent</span>
          </div>
          <button
            onClick={onToggleCollapse}
            className="p-1.5 rounded-lg text-slate-500 hover:bg-slate-200/60 hover:text-slate-800 transition-colors"
            title="收起侧边栏"
          >
            <PanelLeftClose className="w-4 h-4" />
          </button>
        </div>

        <button
          onClick={onNewProject}
          className="w-full flex items-center gap-2 px-3.5 py-2.5 rounded-xl bg-blue-50/90 hover:bg-blue-100/80 text-[#2563EB] border border-blue-200/80 text-xs font-semibold transition-all shadow-2xs"
        >
          <Plus className="w-4 h-4" />
          <span>开启新研学项目</span>
        </button>
      </div>

      {/* 中部历史项目列表 */}
      <div className="flex-1 overflow-y-auto px-2.5 space-y-1">
        <div className="px-2 py-1 text-[11px] font-medium text-slate-400">历史项目记录</div>
        {projects.map((proj) => {
          const active = proj.id === currentProjectId;
          return (
            <div
              key={proj.id}
              onClick={() => switchProject(proj.id)}
              className={`group flex items-center justify-between gap-2 px-2.5 py-2 rounded-xl cursor-pointer text-xs transition-colors ${
                active
                  ? "bg-blue-100/70 text-[#1D4ED8] font-semibold"
                  : "text-slate-700 hover:bg-slate-200/50"
              }`}
            >
              <div className="flex items-center gap-2 min-w-0 flex-1">
                <MessageSquare
                  className={`w-3.5 h-3.5 shrink-0 ${active ? "text-[#2563EB]" : "text-slate-400"}`}
                />
                <span className="truncate">{proj.name}</span>
              </div>

              <div
                className="hidden group-hover:flex items-center gap-0.5 shrink-0"
                onClick={(e) => e.stopPropagation()}
              >
                <button
                  onClick={() => duplicateProject(proj.id)}
                  className="p-1 rounded hover:bg-white text-slate-400 hover:text-slate-700"
                  title="复制项目"
                >
                  <Copy className="w-3 h-3" />
                </button>
                <button
                  onClick={() => deleteProject(proj.id)}
                  className="p-1 rounded hover:bg-white text-slate-400 hover:text-red-600"
                  title="删除项目"
                >
                  <Trash2 className="w-3 h-3" />
                </button>
              </div>
            </div>
          );
        })}
      </div>

      {/* 底部设置入口 */}
      <div className="p-3 border-t border-slate-200/70">
        <button
          onClick={onOpenSettings}
          className="w-full flex items-center justify-between px-3 py-2 rounded-xl hover:bg-slate-200/50 text-xs text-slate-600 transition-colors"
        >
          <div className="flex items-center gap-2 min-w-0">
            <Settings className="w-4 h-4 text-slate-500 shrink-0" />
            <span className="truncate font-medium">系统参数设置</span>
          </div>
          <span className="text-[10px] px-1.5 py-0.5 rounded bg-slate-200/70 text-slate-600 shrink-0">
            {settings.apiKey ? "LLM已连" : "Mock演示"}
          </span>
        </button>
      </div>
    </aside>
  );
}

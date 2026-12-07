"use client";

import React, { memo, useEffect, useMemo, useRef, useState } from "react";
import { useEditor, EditorContent } from "@tiptap/react";
import StarterKit from "@tiptap/starter-kit";
import Table from "@tiptap/extension-table";
import TableRow from "@tiptap/extension-table-row";
import TableHeader from "@tiptap/extension-table-header";
import TableCell from "@tiptap/extension-table-cell";
import { marked } from "marked";
import { Bold, Italic, List, ListOrdered, Code2, Eye, Pencil, Check } from "lucide-react";

// 模块级 Markdown→HTML 解析缓存：切换回 Step 4 时直接命中缓存（0ms 解析耗时）
const mdHtmlCache = new Map<string, string>();
const MAX_CACHE_ENTRIES = 80;

function parseMarkdownCached(md: string): string {
  if (!md) return "";
  const hit = mdHtmlCache.get(md);
  if (hit !== undefined) return hit;
  let html = "";
  try {
    html = marked.parse(md, { async: false }) as string;
  } catch {
    html = `<p>${md}</p>`;
  }
  if (mdHtmlCache.size >= MAX_CACHE_ENTRIES) {
    const firstKey = mdHtmlCache.keys().next().value;
    if (firstKey !== undefined) mdHtmlCache.delete(firstKey);
  }
  mdHtmlCache.set(md, html);
  return html;
}

/**
 * 仅在用户点击「富文本编辑」时才按需挂载 ProseMirror / TipTap 实例，
 * 避免进入 Step 4 时一次性同步创建/销毁 11 个重量级富文本编辑器导致切换卡顿！
 */
function ActiveTipTapRichEditor({ htmlFromMd }: { htmlFromMd: string }) {
  const editor = useEditor({
    immediatelyRender: false,
    extensions: [
      StarterKit,
      Table.configure({ resizable: false }),
      TableRow,
      TableHeader,
      TableCell,
    ],
    content: htmlFromMd,
    editorProps: {
      attributes: {
        class: "prose-study focus:outline-none min-h-[140px] px-1 py-1",
      },
    },
    onBlur: ({ editor: ed }) => {
      const textCheck = ed.getText().trim();
      if (!textCheck) return;
    },
  });

  useEffect(() => {
    if (editor && htmlFromMd) {
      editor.commands.setContent(htmlFromMd, false);
    }
  }, [htmlFromMd, editor]);

  if (!editor) {
    return (
      <div
        className="prose-study px-1 py-1"
        dangerouslySetInnerHTML={{ __html: htmlFromMd }}
      />
    );
  }

  return (
    <div className="space-y-2">
      <div className="flex items-center gap-1 pb-1.5 border-b border-slate-100">
        <button
          type="button"
          onClick={() => editor.chain().focus().toggleBold().run()}
          className={`p-1.5 rounded hover:bg-slate-100 ${
            editor.isActive("bold") ? "bg-[#FFF9EE] text-[#B45309]" : "text-slate-600"
          }`}
          title="加粗"
        >
          <Bold className="w-3.5 h-3.5" />
        </button>
        <button
          type="button"
          onClick={() => editor.chain().focus().toggleItalic().run()}
          className={`p-1.5 rounded hover:bg-slate-100 ${
            editor.isActive("italic") ? "bg-[#FFF9EE] text-[#B45309]" : "text-slate-600"
          }`}
          title="斜体"
        >
          <Italic className="w-3.5 h-3.5" />
        </button>
        <button
          type="button"
          onClick={() => editor.chain().focus().toggleBulletList().run()}
          className={`p-1.5 rounded hover:bg-slate-100 ${
            editor.isActive("bulletList") ? "bg-[#FFF9EE] text-[#B45309]" : "text-slate-600"
          }`}
          title="无序列表"
        >
          <List className="w-3.5 h-3.5" />
        </button>
        <button
          type="button"
          onClick={() => editor.chain().focus().toggleOrderedList().run()}
          className={`p-1.5 rounded hover:bg-slate-100 ${
            editor.isActive("orderedList") ? "bg-[#FFF9EE] text-[#B45309]" : "text-slate-600"
          }`}
          title="有序列表"
        >
          <ListOrdered className="w-3.5 h-3.5" />
        </button>
        <span className="text-[11px] text-slate-400 ml-2">
          TipTap 富文本就地编辑中（如需精确改表格建议点右侧切 Markdown 源码）
        </span>
      </div>
      <EditorContent editor={editor} />
    </div>
  );
}

interface TipTapSectionEditorProps {
  markdown: string;
  onChangeMarkdown: (next: string) => void;
}

export const TipTapSectionEditor = memo(function TipTapSectionEditor({
  markdown,
  onChangeMarkdown,
}: TipTapSectionEditorProps) {
  // 默认处于极速只读渲染态（0 个 ProseMirror 实例），按需点击才激活富文本或源码编辑
  const [mode, setMode] = useState<"preview" | "rich" | "markdown">("preview");
  const [localMd, setLocalMd] = useState(markdown);
  const timerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const latestMdRef = useRef(markdown);
  const onChangeRef = useRef(onChangeMarkdown);
  onChangeRef.current = onChangeMarkdown;

  useEffect(() => {
    if (markdown !== latestMdRef.current) {
      setLocalMd(markdown);
      latestMdRef.current = markdown;
    }
  }, [markdown]);

  useEffect(() => {
    return () => {
      if (timerRef.current) {
        clearTimeout(timerRef.current);
        onChangeRef.current(latestMdRef.current);
      }
    };
  }, []);

  const htmlFromMd = useMemo(() => {
    if (mode === "markdown") return "";
    return parseMarkdownCached(markdown || "");
  }, [markdown, mode]);

  const flushMarkdown = () => {
    if (timerRef.current) {
      clearTimeout(timerRef.current);
      timerRef.current = null;
      onChangeRef.current(latestMdRef.current);
    }
  };

  return (
    <div className="space-y-2">
      {/* 轻量模式切换条 */}
      <div className="flex items-center justify-between border-b border-slate-100 pb-2">
        <span className="text-[11px] text-slate-400">
          {mode === "preview"
            ? "轻量高速阅读视图（点击右侧可按需开启富文本或 Markdown 源码编辑）"
            : mode === "rich"
            ? "富文本编辑模式"
            : "Markdown 源码编辑模式（自动防抖保存）"}
        </span>

        <div className="flex items-center gap-1.5">
          {mode === "preview" ? (
            <>
              <button
                type="button"
                onClick={() => setMode("rich")}
                className="inline-flex items-center gap-1 px-2 py-1 rounded-md text-[11px] font-medium border border-slate-200 text-slate-600 hover:bg-slate-50"
              >
                <Pencil className="w-3 h-3" />
                富文本编辑
              </button>
              <button
                type="button"
                onClick={() => setMode("markdown")}
                className="inline-flex items-center gap-1 px-2 py-1 rounded-md text-[11px] font-medium border border-slate-200 text-slate-600 hover:bg-slate-50"
              >
                <Code2 className="w-3 h-3" />
                Markdown源码
              </button>
            </>
          ) : (
            <>
              <button
                type="button"
                onClick={() => {
                  flushMarkdown();
                  setMode(mode === "rich" ? "markdown" : "rich");
                }}
                className="inline-flex items-center gap-1 px-2 py-1 rounded-md text-[11px] font-medium border border-slate-200 text-slate-600 hover:bg-slate-50"
              >
                {mode === "rich" ? (
                  <>
                    <Code2 className="w-3 h-3" />
                    切源码
                  </>
                ) : (
                  <>
                    <Eye className="w-3 h-3" />
                    切富文本
                  </>
                )}
              </button>
              <button
                type="button"
                onClick={() => {
                  flushMarkdown();
                  setMode("preview");
                }}
                className="inline-flex items-center gap-1 px-2 py-1 rounded-md text-[11px] font-medium bg-[#B85A2B] text-white hover:bg-[#9E481F]"
              >
                <Check className="w-3 h-3" />
                完成编辑
              </button>
            </>
          )}
        </div>
      </div>

      {mode === "preview" ? (
        <div
          className="prose-study px-1 py-1"
          dangerouslySetInnerHTML={{ __html: htmlFromMd }}
        />
      ) : mode === "rich" ? (
        <ActiveTipTapRichEditor htmlFromMd={htmlFromMd} />
      ) : (
        <textarea
          rows={10}
          value={localMd}
          onBlur={flushMarkdown}
          onChange={(e) => {
            const nextVal = e.target.value;
            setLocalMd(nextVal);
            latestMdRef.current = nextVal;
            if (timerRef.current) clearTimeout(timerRef.current);
            timerRef.current = setTimeout(() => {
              timerRef.current = null;
              onChangeRef.current(latestMdRef.current);
            }, 250);
          }}
          className="w-full p-3 rounded-xl border border-slate-300 font-mono text-xs text-slate-800 bg-slate-50/70 focus:bg-white focus:border-[#E6B873] focus:outline-none leading-relaxed"
        />
      )}
    </div>
  );
});

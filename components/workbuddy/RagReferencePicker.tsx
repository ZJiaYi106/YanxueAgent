"use client";

import React, { useEffect, useMemo, useRef, useState } from "react";
import {
  BookMarked,
  Check,
  ChevronDown,
  ExternalLink,
  FileText,
  Loader2,
  Presentation,
  RefreshCw,
  Search,
  Sparkles,
  X,
} from "lucide-react";
import { SmoothCollapse } from "@/components/ui/SmoothCollapse";

export interface RagDocLite {
  id: string;
  filename: string;
  title: string;
  relativePath: string;
  format: string;
  sizeLabel: string;
  pageCount: number;
  category: string;
  region: string;
  days: string;
  audience: string;
  summary: string;
  tags: string[];
  treeCount: number;
  fileUrl: string;
}

interface RagReferencePickerProps {
  target: "proposal" | "handbook";
  destination?: string;
  courseTheme?: string;
  days?: number;
  formats?: string[];
  ragBaseUrl?: string;
  selectedIds: string[] | undefined;
  onChangeSelectedIds: (nextIds: string[]) => void;
}

export function RagReferencePicker({
  target,
  destination = "",
  courseTheme = "",
  days = 3,
  formats = [],
  ragBaseUrl,
  selectedIds,
  onChangeSelectedIds,
}: RagReferencePickerProps) {
  const [docs, setDocs] = useState<RagDocLite[]>([]);
  const [recommendedIds, setRecommendedIds] = useState<string[]>([]);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [open, setOpen] = useState(false);
  const [query, setQuery] = useState("");
  const [formatFilter, setFormatFilter] = useState<"ALL" | "PDF" | "PPTX" | "DOCX">("ALL");

  const formatsKey = formats.join(",");

  const loadSeqRef = useRef(0);

  const loadDocs = async (forceRefresh = false) => {
    const seq = ++loadSeqRef.current;
    setLoading(true);
    setError(null);
    try {
      const qs = new URLSearchParams({
        target,
        destination,
        theme: courseTheme,
        days: String(days || 3),
        formats: formatsKey,
      });
      if (ragBaseUrl) qs.set("baseUrl", ragBaseUrl);
      if (forceRefresh) qs.set("refresh", "1");

      const res = await fetch(`/api/rag/documents?${qs.toString()}`);
      const data = await res.json();
      if (!res.ok || !data.ok) {
        throw new Error(data.error || "知识库连接失败");
      }
      if (seq !== loadSeqRef.current) return;
      setDocs(data.documents || []);
      setRecommendedIds(data.recommendedIds || []);
    } catch (err: unknown) {
      if (seq !== loadSeqRef.current) return;
      setError(err instanceof Error ? err.message : "加载研学知识库样板失败");
    } finally {
      if (seq === loadSeqRef.current) setLoading(false);
    }
  };

  // 参数变化时 280ms 防抖合并请求，避免连续改动引发并发拉取与界面闪烁
  useEffect(() => {
    const timer = setTimeout(() => {
      loadDocs(false);
    }, 280);
    return () => clearTimeout(timer);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [target, destination, courseTheme, days, formatsKey, ragBaseUrl]);

  // 未手动改动时，使用智能推荐的 1-2 份样板
  const effectiveIds = selectedIds !== undefined ? selectedIds : recommendedIds;

  const selectedDocs = useMemo(
    () =>
      effectiveIds
        .map((id) => docs.find((d) => d.id === id))
        .filter((d): d is RagDocLite => Boolean(d)),
    [effectiveIds, docs]
  );

  const filteredDocs = useMemo(() => {
    const q = query.trim().toLowerCase();
    const recSet = new Set(recommendedIds);
    return docs
      .filter((d) => {
        if (formatFilter !== "ALL" && d.format !== formatFilter) return false;
        if (!q) return true;
        const hay = `${d.title} ${d.filename} ${d.category} ${d.region} ${d.days} ${d.summary} ${(d.tags || []).join(" ")}`.toLowerCase();
        return hay.includes(q);
      })
      .sort((a, b) => {
        const ra = recSet.has(a.id) ? 1 : 0;
        const rb = recSet.has(b.id) ? 1 : 0;
        return rb - ra;
      });
  }, [docs, formatFilter, query, recommendedIds]);

  const toggleDoc = (docId: string) => {
    const cur = [...effectiveIds];
    if (cur.includes(docId)) {
      onChangeSelectedIds(cur.filter((id) => id !== docId));
      return;
    }
    // 最多同时选 5 份参考样板，兼顾丰富视觉参考与提示词效率
    const next = cur.length >= 5 ? [...cur.slice(1), docId] : [...cur, docId];
    onChangeSelectedIds(next);
  };

  return (
    <div className="rounded-xl border border-border bg-secondary/75 px-3 py-2 text-xs space-y-2">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex flex-wrap items-center gap-1.5 min-w-0">
          <span className="inline-flex items-center gap-1 font-semibold text-foreground shrink-0">
            <BookMarked className="w-3.5 h-3.5 text-accent-foreground" strokeWidth={1.75} />
            知识库视觉/模组参考：
          </span>

          {loading && docs.length === 0 ? (
            <span className="inline-flex items-center gap-1 text-[11px] text-muted-foreground">
              <Loader2 className="w-3 h-3 animate-spin" />
              正在同步研学智库...
            </span>
          ) : error ? (
            <span className="text-[11px] text-amber-700">{error}</span>
          ) : selectedDocs.length === 0 ? (
            <span className="text-[11px] text-muted-foreground">未选用参考样板（点击右侧可挑选）</span>
          ) : (
            selectedDocs.map((doc) => (
              <span
                key={doc.id}
                className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full bg-background border border-accent-border text-[11px] text-foreground max-w-[260px]"
                title={`${doc.filename}（${doc.pageCount}页 · ${doc.category}）`}
              >
                <span
                  className={`px-1 rounded text-[9px] font-bold shrink-0 ${
                    doc.format === "PPTX"
                      ? "bg-orange-50 text-orange-700"
                      : doc.format === "PDF"
                      ? "bg-rose-50 text-rose-700"
                      : "bg-accent text-accent-foreground"
                  }`}
                >
                  {doc.format}
                </span>
                <span className="truncate font-medium">{doc.title}</span>
                <button
                  type="button"
                  onClick={() => toggleDoc(doc.id)}
                  className="text-muted-foreground hover:text-foreground shrink-0"
                  title="移除此参考样板"
                >
                  <X className="w-3 h-3" />
                </button>
              </span>
            ))
          )}
        </div>

        <button
          type="button"
          aria-expanded={open}
          onClick={() => setOpen((v) => !v)}
          className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg text-[11px] font-medium bg-background border border-border text-[#52524E] hover:border-ring hover:text-accent-foreground shrink-0 transition-colors"
        >
          <span>{open ? "收起样板库" : `选择参考样板${docs.length ? ` (${docs.length}份)` : ""}`}</span>
          <ChevronDown
            className={`w-3 h-3 transition-transform duration-200 ease-[cubic-bezier(0.22,1,0.36,1)] ${
              open ? "rotate-180" : "rotate-0"
            }`}
          />
        </button>
      </div>

      <SmoothCollapse open={open} durationMs={200} unmountWhenClosed>
        <div className="pt-2 pb-0.5 border-t border-slate-200/80 space-y-2.5">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="relative flex-1 min-w-[200px]">
              <Search className="w-3.5 h-3.5 text-slate-400 absolute left-2.5 top-1/2 -translate-y-1/2" />
              <input
                type="text"
                value={query}
                onChange={(e) => setQuery(e.target.value)}
                placeholder="搜索研学智库文档（如 研学手册 / 延安 / 红楼梦 / 43中 / 雄安 / 科技馆）..."
                className="w-full pl-8 pr-2.5 py-1 rounded-lg border border-input bg-background text-[11px] focus:border-ring focus:outline-none"
              />
            </div>

            <div className="flex items-center gap-1">
              {(["ALL", "PDF", "PPTX", "DOCX"] as const).map((fmt) => (
                <button
                  key={fmt}
                  type="button"
                  onClick={() => setFormatFilter(fmt)}
                  className={`px-2 py-0.5 rounded-md text-[10px] font-semibold border transition-colors ${
                    formatFilter === fmt
                      ? "bg-primary border-primary text-primary-foreground"
                      : "bg-background border-border text-[#52524E] hover:bg-secondary"
                  }`}
                >
                  {fmt === "ALL" ? "全部" : fmt}
                </button>
              ))}
              <button
                type="button"
                onClick={() => loadDocs(true)}
                disabled={loading}
                className="p-1 rounded-md border border-border bg-background text-muted-foreground hover:text-accent-foreground"
                title="重新拉取知识库最新目录"
              >
                <RefreshCw className={`w-3 h-3 ${loading ? "animate-spin" : ""}`} />
              </button>
            </div>
          </div>

          <div className="text-[10px] text-slate-500 flex items-center justify-between">
            <span>
              最多可选 <strong>5 份</strong> 样板（当前已选 {effectiveIds.length}/5）；提交 WorkBuddy 时将自动提取其配色、字体、版面尺寸与模组结构供复刻（不抄旧正文）。
            </span>
            {effectiveIds.length > 0 && (
              <button
                type="button"
                onClick={() => onChangeSelectedIds([])}
                className="text-slate-400 hover:text-slate-700 underline shrink-0 ml-2"
              >
                清空已选
              </button>
            )}
          </div>

          <div className="grid grid-cols-1 md:grid-cols-2 gap-2 max-h-64 overflow-y-auto scroll-panel pr-0.5">
            {filteredDocs.map((doc) => {
              const checked = effectiveIds.includes(doc.id);
              const isRec = recommendedIds.includes(doc.id);
              return (
                <div
                  key={doc.id}
                  onClick={() => toggleDoc(doc.id)}
                  className={`p-2.5 rounded-lg border cursor-pointer transition-colors flex items-start justify-between gap-2 ${
                    checked
                      ? "bg-accent border-primary shadow-sm"
                      : "bg-background border-border hover:border-ring/70"
                  }`}
                >
                  <div className="flex items-start gap-2 min-w-0">
                    <span
                      className={`mt-0.5 w-4 h-4 rounded border flex items-center justify-center shrink-0 ${
                        checked
                          ? "bg-primary border-primary text-primary-foreground"
                          : "bg-background border-input"
                      }`}
                    >
                      {checked && <Check className="w-2.5 h-2.5 stroke-[3]" />}
                    </span>
                    <div className="min-w-0 space-y-0.5">
                      <div className="flex items-center gap-1 flex-wrap">
                        <span
                          className={`inline-flex items-center gap-0.5 px-1.5 py-0.5 rounded text-[9px] font-bold ${
                            doc.format === "PPTX"
                              ? "bg-orange-50 text-orange-700"
                              : doc.format === "PDF"
                              ? "bg-rose-50 text-rose-700"
                              : "bg-accent text-accent-foreground"
                          }`}
                        >
                          {doc.format === "PPTX" ? (
                            <Presentation className="w-2.5 h-2.5" />
                          ) : (
                            <FileText className="w-2.5 h-2.5" />
                          )}
                          {doc.format}
                        </span>
                        <span className="text-[10px] px-1.5 py-0.5 rounded bg-slate-100 text-slate-600">
                          {doc.category}
                        </span>
                        <span className="text-[10px] text-slate-400">{doc.pageCount}页</span>
                        {isRec && (
                          <span className="inline-flex items-center gap-0.5 text-[9px] px-1.5 py-0.5 rounded bg-emerald-50 text-emerald-700 font-semibold">
                            <Sparkles className="w-2.5 h-2.5" />
                            推荐
                          </span>
                        )}
                      </div>
                      <div className="text-[11px] font-semibold text-slate-900 leading-snug line-clamp-1">
                        {doc.title}
                      </div>
                      <div className="text-[10px] text-slate-500 line-clamp-1">
                        {[doc.region, doc.days, doc.summary].filter(Boolean).join(" · ")}
                      </div>
                    </div>
                  </div>

                  <a
                    href={doc.fileUrl}
                    target="_blank"
                    rel="noreferrer"
                    onClick={(e) => e.stopPropagation()}
                    className="p-1 rounded text-muted-foreground hover:text-accent-foreground shrink-0"
                    title="在新窗口查看原文件"
                  >
                    <ExternalLink className="w-3 h-3" />
                  </a>
                </div>
              );
            })}
          </div>
        </div>
      </SmoothCollapse>
    </div>
  );
}

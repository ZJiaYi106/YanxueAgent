"use client";

import React, { useEffect, useMemo, useState } from "react";
import {
  X,
  Database,
  Sparkles,
  ExternalLink,
  Search,
  FileText,
  Presentation,
  Network,
  Zap,
  Layers,
  CheckCircle2,
  Cpu,
  RefreshCw,
  BookOpen,
  Play,
} from "lucide-react";
import { useProjectStore } from "@/lib/store/projectStore";
import { LiquidIcon } from "@/components/ui/LiquidIcon";
import {
  ObsidianKnowledgeGraph,
  RagGraphDocument,
  RagGraphWikiStatus,
} from "./ObsidianKnowledgeGraph";

interface RagShowcaseDoc extends RagGraphDocument {
  relativePath: string;
  audience: string;
}

interface RagKnowledgeShowcaseModalProps {
  open: boolean;
  onClose: () => void;
}

const SYNERGY_STAGES = [
  { id: 0, title: "需求语义解构", desc: "抽取学校/年级/路线/主题/天数", tag: "Agent Goal" },
  { id: 1, title: "PageIndex 穿透检索", desc: "命中 27 份原件章节树与 43 篇 Wiki", tag: "RAG Sync" },
  { id: 2, title: "视觉与模组提取", desc: "解析参考样板实测色板与版式模组", tag: "Style Spec" },
  { id: 3, title: "Image 2.6 视觉重塑", desc: "定制专属封面/动线地图/场景插画", tag: "gpt-image-2.6" },
  { id: 4, title: "WorkBuddy 渲染回显", desc: "按页数与横/竖比例输出 PPT / PDF", tag: "WorkBuddy" },
];

export function RagKnowledgeShowcaseModal({ open, onClose }: RagKnowledgeShowcaseModalProps) {
  const project = useProjectStore((s) => s.getCurrentProject());
  const settings = useProjectStore((s) => s.settings);

  const [tab, setTab] = useState<"synergy" | "library" | "live">("synergy");
  const [docs, setDocs] = useState<RagShowcaseDoc[]>([]);
  const [wikiStatus, setWikiStatus] = useState<RagGraphWikiStatus | null>(null);
  const [wikiCount, setWikiCount] = useState(43);
  const [baseUrl, setBaseUrl] = useState(settings.ragBaseUrl || "https://rag.dntai.online");
  const [loading, setLoading] = useState(false);
  const [activeCluster, setActiveCluster] = useState<string>("全部");
  const [searchQuery, setSearchQuery] = useState("");
  const [formatFilter, setFormatFilter] = useState<"ALL" | "PDF" | "PPTX" | "DOCX">("ALL");
  const [activeStage, setActiveStage] = useState<number>(4);
  const [simulating, setSimulating] = useState(false);

  const loadData = async (refresh = false) => {
    setLoading(true);
    try {
      const qs = new URLSearchParams({ target: "proposal", includeGraph: "1" });
      if (settings.ragBaseUrl) qs.set("baseUrl", settings.ragBaseUrl);
      if (refresh) qs.set("refresh", "1");
      const res = await fetch(`/api/rag/documents?${qs.toString()}`);
      const data = await res.json();
      if (res.ok && data.ok) {
        setDocs(data.documents || []);
        setWikiStatus(data.wikiStatus || null);
        setWikiCount(data.wikiCompiledCount || 43);
        setBaseUrl(data.baseUrl || "https://rag.dntai.online");
      }
    } catch {
      // ignore
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    if (open && (docs.length === 0 || !wikiStatus)) {
      loadData(false);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open]);

  const filteredDocs = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    return docs.filter((d) => {
      if (formatFilter !== "ALL" && d.format !== formatFilter) return false;
      if (!q) return true;
      return `${d.title} ${d.category} ${d.region} ${d.summary} ${(d.tags || []).join(" ")}`
        .toLowerCase()
        .includes(q);
    });
  }, [docs, formatFilter, searchQuery]);

  const runDemoPulse = () => {
    if (simulating) return;
    setSimulating(true);
    setActiveStage(0);
    [1, 2, 3, 4].forEach((st, idx) => {
      window.setTimeout(() => {
        setActiveStage(st);
        if (st === 4) setSimulating(false);
      }, (idx + 1) * 650);
    });
  };

  if (!open) return null;

  const pdfCount = docs.filter((d) => d.format === "PDF").length;
  const pptxCount = docs.filter((d) => d.format === "PPTX").length;
  const docxCount = docs.filter((d) => d.format === "DOCX").length;

  return (
    <div className="fixed inset-0 z-50 bg-[#151514]/25 backdrop-blur-sm flex items-center justify-center p-2.5 sm:p-4">
      <div className="bg-white rounded-[24px] border border-[#E8E6E1] shadow-2xl w-full max-w-6xl max-h-[93vh] flex flex-col overflow-hidden">
        {/* 1. 纯白顶栏 */}
        <div className="px-5 py-3 bg-white border-b border-[#EFECE6] flex items-center justify-between gap-3 shrink-0">
          <div className="flex items-center gap-3 min-w-0">
            <LiquidIcon name="knowledge" size={34} />
            <div className="min-w-0">
              <div className="flex items-center gap-2 flex-wrap">
                <h2 className="text-sm sm:text-base font-extrabold text-[#151514] tracking-tight">
                  智学知识库 × 研学Agent · 知识网络图谱中枢
                </h2>
                <span className="inline-flex items-center gap-1.5 px-2.5 py-0.5 rounded-full bg-[#F7F7F5] border border-[#E8E6E1] text-[#52524E] text-[10px] font-semibold">
                  <span className="w-1.5 h-1.5 rounded-full bg-[#10B981]" />
                  rag.dntai.online 实时连通
                </span>
              </div>
              <p className="text-[11px] text-[#8C8A84] truncate mt-0.5">
                1:1 同步官网 Obsidian 力学知识图谱 · PageIndex 目录树 · AI 百科 {wikiCount} 词条 · {settings.imageGenModel || "gpt-image-2.6"}
              </p>
            </div>
          </div>

          <div className="flex items-center gap-2 shrink-0">
            <a
              href={baseUrl}
              target="_blank"
              rel="noreferrer"
              className="liquid-btn-ghost inline-flex items-center gap-1.5 px-3 py-1.5 rounded-full text-xs font-semibold"
            >
              <ExternalLink className="w-3.5 h-3.5 text-[#52524E]" />
              打开智学原站
            </a>
            <button
              onClick={onClose}
              className="liquid-btn-ghost w-8 h-8 rounded-full flex items-center justify-center text-[#78716C] hover:text-[#151514]"
            >
              <X className="w-4 h-4" />
            </button>
          </div>
        </div>

        {/* 2. 纯白紧凑双擎指标与 Tab 合并导航栏 */}
        <div className="px-5 py-2.5 bg-white border-b border-[#EFECE6] flex flex-wrap items-center justify-between gap-2 shrink-0">
          <div className="inline-flex rounded-full bg-[#F7F7F5] border border-[#E8E6E1] p-1 text-xs">
            <button
              type="button"
              onClick={() => setTab("synergy")}
              className={`inline-flex items-center gap-1.5 px-3.5 py-1.5 rounded-full font-semibold transition-all ${
                tab === "synergy" ? "liquid-btn-sky" : "text-[#52524E] hover:text-[#151514]"
              }`}
            >
              <Network className="w-3.5 h-3.5" />
              官网同款 Obsidian 图谱
            </button>
            <button
              type="button"
              onClick={() => setTab("library")}
              className={`inline-flex items-center gap-1.5 px-3.5 py-1.5 rounded-full font-semibold transition-all ${
                tab === "library" ? "liquid-btn-sky" : "text-[#52524E] hover:text-[#151514]"
              }`}
            >
              <BookOpen className="w-3.5 h-3.5" />
              全部资料库（{docs.length || 27}份）
            </button>
            <button
              type="button"
              onClick={() => setTab("live")}
              className={`inline-flex items-center gap-1.5 px-3.5 py-1.5 rounded-full font-semibold transition-all ${
                tab === "live" ? "liquid-btn-sky" : "text-[#52524E] hover:text-[#151514]"
              }`}
            >
              <ExternalLink className="w-3.5 h-3.5" />
              智学原站直览
            </button>
          </div>

          <div className="flex items-center gap-2 flex-wrap">
            <div className="hidden lg:flex items-center gap-2 text-[11px] text-[#52524E] pr-1">
              <span className="inline-flex items-center gap-1 px-2.5 py-1 rounded-full bg-[#F7F7F5] border border-[#E8E6E1] font-semibold">
                <Database className="w-3 h-3 text-[#C97A16]" />
                PDF {pdfCount} · PPTX {pptxCount} · DOCX {docxCount}
              </span>
              <span className="inline-flex items-center gap-1 px-2.5 py-1 rounded-full bg-[#F7F7F5] border border-[#E8E6E1] font-semibold">
                <Zap className="w-3 h-3 text-[#C97A16]" />
                {project.name.slice(0, 14)}
              </span>
            </div>

            {tab === "synergy" && (
              <button
                type="button"
                onClick={runDemoPulse}
                disabled={simulating}
                className="liquid-btn-sky inline-flex items-center gap-1.5 px-3.5 py-1.5 rounded-full text-xs font-semibold disabled:opacity-60"
              >
                <Play className="w-3 h-3 fill-current" />
                {simulating ? "双擎协同推演中..." : "演示协同链路"}
              </button>
            )}
            <button
              type="button"
              onClick={() => loadData(true)}
              disabled={loading}
              className="liquid-btn-ghost inline-flex items-center gap-1 px-3 py-1.5 rounded-full text-xs font-semibold"
            >
              <RefreshCw className={`w-3.5 h-3.5 text-[#52524E] ${loading ? "animate-spin" : ""}`} />
              刷新同步
            </button>
          </div>
        </div>

        {/* 3. 主内容区（全纯白） */}
        <div className="flex-1 overflow-y-auto p-4 bg-white">
          {tab === "synergy" && (
            <div className="space-y-3.5">
              {/* 1:1 复刻自 rag.dntai.online 的全宽 60fps HTML5 Canvas 力学知识图谱 */}
              <ObsidianKnowledgeGraph
                documents={docs}
                wikiStatus={wikiStatus}
                ragBaseUrl={baseUrl}
                activeClusterExternal={activeCluster}
                onClusterChange={setActiveCluster}
              />

              {/* 底部极简纯白五级协同链路横条 */}
              <div className="rounded-2xl border border-[#E8E6E1] bg-white p-3">
                <div className="flex items-center justify-between gap-2 mb-2.5 px-1">
                  <div className="text-xs font-bold text-[#151514] flex items-center gap-1.5">
                    <Cpu className="w-3.5 h-3.5 text-[#C97A16]" />
                    <span>研学Agent × 智学知识库 五级实时协同链路</span>
                  </div>
                  <span className="inline-flex items-center gap-1 text-[10.5px] text-[#8C8A84]">
                    <Sparkles className="w-3 h-3 text-[#C97A16]" />
                    支持最多 5 份样板融合 + {settings.imageGenModel || "gpt-image-2.6"}
                  </span>
                </div>
                <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-5 gap-2">
                  {SYNERGY_STAGES.map((st) => {
                    const reached = st.id <= activeStage;
                    const current = st.id === activeStage;
                    return (
                      <button
                        key={st.id}
                        type="button"
                        onClick={() => setActiveStage(st.id)}
                        className={`text-left p-2.5 rounded-xl border transition-all ${
                          current
                            ? "bg-[#FFF9EE] border-[#F5D7A4] shadow-xs"
                            : reached
                            ? "bg-white border-[#E8E6E1] hover:border-[#F0CFA0]"
                            : "bg-white border-[#EFECE6] opacity-55"
                        }`}
                      >
                        <div className="flex items-center justify-between gap-1.5">
                          <span className="inline-flex items-center gap-1.5 text-[11.5px] font-bold text-[#151514] truncate">
                            <span
                              className={`w-4 h-4 rounded-full flex items-center justify-center text-[9px] font-bold shrink-0 ${
                                current
                                  ? "bg-[#B85A2B] text-white"
                                  : reached
                                  ? "bg-[#10B981] text-white"
                                  : "bg-[#E5E3DD] text-[#78716C]"
                              }`}
                            >
                              {reached && !simulating ? <CheckCircle2 className="w-3 h-3" /> : st.id + 1}
                            </span>
                            <span className="truncate">{st.title}</span>
                          </span>
                        </div>
                        <p className="text-[10.5px] text-[#78716C] mt-1 line-clamp-1">{st.desc}</p>
                      </button>
                    );
                  })}
                </div>
              </div>
            </div>
          )}

          {tab === "library" && (
            <div className="space-y-4">
              <div className="flex flex-wrap items-center justify-between gap-2.5">
                <div className="relative flex-1 min-w-[220px]">
                  <Search className="w-3.5 h-3.5 text-[#A8A29E] absolute left-3 top-1/2 -translate-y-1/2" />
                  <input
                    type="text"
                    value={searchQuery}
                    onChange={(e) => setSearchQuery(e.target.value)}
                    placeholder="搜索 27 份真实研学资料（如 延安 / 研学手册 / 红楼梦 / 雄安 / 科技馆 / 井冈山）..."
                    className="w-full pl-8 pr-3 py-1.5 rounded-full border border-[#E5E3DD] bg-white text-xs text-[#151514] focus:border-[#E6B873] focus:outline-none"
                  />
                </div>
                <div className="flex items-center gap-1.5">
                  {(["ALL", "PDF", "PPTX", "DOCX"] as const).map((fmt) => (
                    <button
                      key={fmt}
                      type="button"
                      onClick={() => setFormatFilter(fmt)}
                      className={`px-3 py-1 rounded-full text-xs font-semibold transition-all ${
                        formatFilter === fmt ? "liquid-btn-sky" : "liquid-btn-ghost"
                      }`}
                    >
                      {fmt === "ALL" ? `全部 (${docs.length})` : fmt}
                    </button>
                  ))}
                </div>
              </div>

              <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-3">
                {filteredDocs.map((d) => (
                  <div
                    key={d.id}
                    className="rounded-2xl border border-[#E8E6E1] bg-white hover:border-[#F0CFA0] hover:shadow-sm p-3.5 flex flex-col justify-between space-y-2.5 transition-all"
                  >
                    <div className="space-y-1.5">
                      <div className="flex items-center justify-between gap-2">
                        <div className="flex items-center gap-1.5">
                          <span
                            className={`inline-flex items-center gap-0.5 px-2 py-0.5 rounded-full text-[10px] font-bold ${
                              d.format === "PDF"
                                ? "bg-rose-50 text-rose-700"
                                : d.format === "PPTX"
                                ? "bg-[#FFF9EE] text-[#B45309]"
                                : "bg-[#F7F7F5] text-[#52524E]"
                            }`}
                          >
                            {d.format === "PPTX" ? <Presentation className="w-3 h-3" /> : <FileText className="w-3 h-3" />}
                            {d.format}
                          </span>
                          <span className="text-[10px] px-2 py-0.5 rounded-full bg-[#F7F7F5] border border-[#E8E6E1] text-[#52524E] font-medium">
                            {d.category}
                          </span>
                        </div>
                        <span className="text-[10px] font-mono text-[#8C8A84]">
                          {d.pageCount}P · {d.sizeLabel}
                        </span>
                      </div>

                      <h4 className="text-xs font-bold text-[#151514] leading-snug line-clamp-2">
                        {d.title}
                      </h4>
                      <p className="text-[11px] text-[#78716C] leading-relaxed line-clamp-2">
                        {d.summary || "已纳入 PageIndex 索引"}
                      </p>
                    </div>

                    <div className="pt-2 border-t border-[#EFECE6] flex items-center justify-between gap-2 text-[10px]">
                      <span className="text-[#8C8A84] truncate">
                        {[d.region, d.days, `PageIndex ${d.treeCount} 节点`].filter(Boolean).join(" · ")}
                      </span>
                      <a
                        href={d.fileUrl}
                        target="_blank"
                        rel="noreferrer"
                        className="inline-flex items-center gap-1 text-[#151514] hover:text-[#B45309] font-semibold shrink-0"
                      >
                        查看原件
                        <ExternalLink className="w-3 h-3" />
                      </a>
                    </div>
                  </div>
                ))}
              </div>
            </div>
          )}

          {tab === "live" && (
            <div className="space-y-3">
              <div className="flex flex-wrap items-center justify-between gap-2 px-4 py-2.5 rounded-2xl bg-[#F7F7F5] border border-[#E8E6E1] text-xs">
                <div className="flex items-center gap-2 text-[#151514]">
                  <Layers className="w-4 h-4 text-[#C97A16]" />
                  <span>
                    直连预览：<code className="font-mono text-[#B45309]">{baseUrl}</code>（若站点限制内嵌，可点击右侧按钮新窗口全屏打开）
                  </span>
                </div>
                <a
                  href={baseUrl}
                  target="_blank"
                  rel="noreferrer"
                  className="liquid-btn-sky inline-flex items-center gap-1 px-3.5 py-1.5 rounded-full font-semibold"
                >
                  新窗口打开智学知识库
                  <ExternalLink className="w-3.5 h-3.5" />
                </a>
              </div>
              <iframe
                src={baseUrl}
                title="智学知识库原站视图"
                className="w-full h-[520px] rounded-2xl border border-[#E8E6E1] bg-white"
              />
            </div>
          )}
        </div>
      </div>
    </div>
  );
}

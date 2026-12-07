"use client";

import React, { useCallback, useEffect, useMemo, useRef, useState } from "react";
import ReactMarkdown from "react-markdown";
import remarkGfm from "remark-gfm";
import {
  Search,
  X,
  SlidersHorizontal,
  RefreshCw,
  Maximize2,
  Sun,
  Moon,
  FileText,
  ExternalLink,
  BookOpen,
  ArrowLeft,
  Loader2,
  Layers,
} from "lucide-react";

export interface RagGraphTreeNode {
  id: string;
  title: string;
  pageRange?: string;
  summary?: string;
  startPage?: number;
  endPage?: number;
}

export interface RagGraphDocument {
  id: string;
  filename: string;
  title: string;
  folder?: string;
  format: string;
  sizeLabel: string;
  pageCount: number;
  category: string;
  region: string;
  days: string;
  summary: string;
  tags: string[];
  treeCount: number;
  tree?: RagGraphTreeNode[];
  fileUrl: string;
}

export interface RagGraphWikiLink {
  key: string;
  kind: string;
  name: string;
}

export interface RagGraphWikiPage {
  key: string;
  kind: "topic" | "entity" | string;
  name: string;
  docCount: number;
  exists: boolean;
  stale: boolean;
  revision?: number;
  updatedAt?: string;
  outlinks?: RagGraphWikiLink[];
  backlinks?: RagGraphWikiLink[];
}

export interface RagGraphWikiStatus {
  totalTargets?: number;
  compiledCount?: number;
  pages?: RagGraphWikiPage[];
}

interface GraphNode {
  id: string;
  label: string;
  shortLabel: string;
  kind: "category" | "document" | "concept" | "chapter";
  cluster: string;
  colorLight: string;
  colorDark: string;
  baseRadius: number;
  degree: number;
  doc?: RagGraphDocument;
  chapter?: RagGraphTreeNode;
  parentDocId?: string;
  linkedDocIds: string[];
  wikiKind?: "topic" | "entity";
  wikiName?: string;
  wikiCompiled?: boolean;
  wikiStale?: boolean;
  wikiRevision?: number;
}

interface SimNode extends GraphNode {
  x: number;
  y: number;
  vx: number;
  vy: number;
  phase: number;
  highlight: number;
  hoverBoost: number;
}

interface GraphEdge {
  id: string;
  source: string;
  target: string;
  kind: "belongs_to" | "tagged" | "doc_link" | "chapter_of" | "wiki_link";
  weight: number;
  reason: string;
}

interface SimEdge extends GraphEdge {
  sourceNode: SimNode;
  targetNode: SimNode;
  alpha: number;
  activeBlend: number;
}

interface ObsidianKnowledgeGraphProps {
  documents: RagGraphDocument[];
  wikiStatus: RagGraphWikiStatus | null;
  ragBaseUrl?: string;
  activeClusterExternal?: string;
  onClusterChange?: (cluster: string) => void;
}

// 1:1 复刻 rag.dntai.online 官网集群色板与概念提取规则
const CATEGORY_COLORS: Record<string, { light: string; dark: string }> = {
  红色研学: { light: "#C94A5A", dark: "#FB7185" },
  文化艺术: { light: "#C58927", dark: "#FBBF24" },
  军训与励志: { light: "#4762A6", dark: "#818CF8" },
  综合实践: { light: "#278769", dark: "#34D399" },
  科技与实践: { light: "#2478B5", dark: "#38BDF8" },
  研学手册: { light: "#8B6943", dark: "#D6B07A" },
  计调SOP: { light: "#0F766E", dark: "#2DD4BF" },
  地接资源: { light: "#7C3AED", dark: "#A78BFA" },
  成本报价: { light: "#B45309", dark: "#F59E0B" },
  车队酒店: { light: "#0369A1", dark: "#38BDF8" },
  合同合规: { light: "#BE123C", dark: "#FB7185" },
  应急预案: { light: "#C2410C", dark: "#FB923C" },
};

const FALLBACK_COLORS = [
  { light: "#6D5CAE", dark: "#A78BFA" },
  { light: "#B85D43", dark: "#FB923C" },
  { light: "#3C7F8C", dark: "#2DD4BF" },
  { light: "#8C587A", dark: "#E879F9" },
];

const CONCEPT_COLOR = { light: "#78736A", dark: "#94A3B8" };
const CHAPTER_COLOR = { light: "#B39B74", dark: "#D4B483" };

const STOP_CONCEPTS = new Set([
  "研学",
  "研学旅行",
  "学生",
  "中小学生",
  "青少年",
  "活动方案",
  "方案",
  "课程",
  "1天",
  "2天",
  "4天",
  "5天",
  "单日研学",
  "一日研学",
  "四日研学",
  "五天四晚",
  "3天2晚",
]);

function resolveCategoryColor(cat: string, fallbackMap: Map<string, number>) {
  if (CATEGORY_COLORS[cat]) return CATEGORY_COLORS[cat];
  if (!fallbackMap.has(cat)) fallbackMap.set(cat, fallbackMap.size);
  return FALLBACK_COLORS[(fallbackMap.get(cat) ?? 0) % FALLBACK_COLORS.length];
}

function cleanDocTitle(title: string): string {
  return title
    .replace(/_副本\d*$/g, "")
    .replace(/\(\d+\)$/g, "")
    .replace(/_300dpi.*$/i, "")
    .replace(/_印刷预览.*$/i, "")
    .replace(/_书写加强版$/g, "")
    .trim();
}

function truncateLabel(text: string, max = 14): string {
  const s = text.trim();
  return s.length <= max ? s : `${s.slice(0, max - 1)}…`;
}

function extractConcepts(raw: string): string[] {
  const trimmed = raw.trim();
  if (!trimmed) return [];
  const parts = trimmed
    .split(/[、，,·—–/\-（）()\s]+/)
    .map((m) => m.trim())
    .filter((m) => m.length >= 2 && m.length <= 12);
  const out: string[] = [];
  for (const part of parts) {
    let h = part;
    if (h === "天津市" || h.startsWith("天津市") || h.includes("天津滨海") || h.includes("天津晶宝")) h = "天津";
    else if (h.includes("廊坊")) h = "廊坊";
    else if (h === "河北石家庄") h = "石家庄";
    else if (h.includes("只有红楼梦")) h = "红楼梦";
    else if (h === "红色教育" || h === "红色主题" || h === "红色文化") h = "红色教育";
    else if (h === "安全实训") h = "安全教育";
    else if (h === "团队协作") h = "团队拓展";
    else if (h === "劳动教育") h = "劳动实践";
    else if (h === "观剧记录" || h === "观剧") h = "戏剧幻城";
    else if (h === "北京中轴线") h = "北京";
    if (h.length >= 2 && !STOP_CONCEPTS.has(h)) out.push(h);
  }
  return Array.from(new Set(out));
}

function docSearchCorpus(doc: RagGraphDocument): string {
  const chapters = (doc.tree || []).map((t) => t.title).join(" ");
  return `${doc.title} ${doc.category} ${doc.region} ${doc.summary} ${(doc.tags || []).join(" ")} ${chapters}`;
}

/**
 * 1:1 复刻 rag.dntai.online 官网图谱数据构建器 (bm)
 */
function buildRagObsidianGraph(
  docs: RagGraphDocument[],
  opts: {
    showConcepts: boolean;
    showDocLinks: boolean;
    showWikiLinks: boolean;
    showAllChapters: boolean;
    expandedDocId: string | null;
    wikiStatus: RagGraphWikiStatus | null;
  }
) {
  const nodes: GraphNode[] = [];
  const edges: GraphEdge[] = [];
  const nodeMap = new Map<string, GraphNode>();
  const edgeKeys = new Set<string>();
  const fallbackColorMap = new Map<string, number>();

  const addNode = (n: GraphNode) => {
    if (!nodeMap.has(n.id)) {
      nodeMap.set(n.id, n);
      nodes.push(n);
    }
  };

  const addEdge = (e: GraphEdge) => {
    if (e.source === e.target) return;
    const key =
      e.kind === "doc_link"
        ? `${[e.source, e.target].sort().join("::")}::${e.kind}`
        : `${e.source}->${e.target}::${e.kind}`;
    if (!edgeKeys.has(key)) {
      edgeKeys.add(key);
      edges.push(e);
    }
  };

  const docCat = new Map<string, string>();
  const catDocs = new Map<string, string[]>();
  for (const d of docs) {
    const cat = d.category?.trim() || "待归类资料";
    docCat.set(d.id, cat);
    const list = catDocs.get(cat) ?? [];
    list.push(d.id);
    catDocs.set(cat, list);
  }

  const wikiMap = new Map<string, RagGraphWikiPage>();
  for (const p of opts.wikiStatus?.pages ?? []) {
    wikiMap.set(p.key, p);
  }

  // 1. 主题集群节点 (cat:*)
  for (const [cat, docIds] of Array.from(catDocs.entries())) {
    const col = resolveCategoryColor(cat, fallbackColorMap);
    const wp = wikiMap.get(`topic:${cat}`);
    addNode({
      id: `cat:${cat}`,
      label: cat,
      shortLabel: cat,
      kind: "category",
      cluster: cat,
      colorLight: col.light,
      colorDark: col.dark,
      baseRadius: Math.min(13.5, 8.5 + Math.sqrt(docIds.length) * 1.5),
      degree: 0,
      linkedDocIds: [...docIds],
      wikiKind: "topic",
      wikiName: cat,
      wikiCompiled: Boolean(wp?.exists),
      wikiStale: Boolean(wp?.stale),
      wikiRevision: wp?.revision ?? 0,
    });
  }

  // 2. 文档节点 (doc:*)
  for (const d of docs) {
    const cat = docCat.get(d.id) || "待归类资料";
    const col = resolveCategoryColor(cat, fallbackColorMap);
    const title = cleanDocTitle(d.title);
    const pageBonus = Math.min(2, Math.sqrt(Math.max(1, d.pageCount || 1)) * 0.32);
    addNode({
      id: `doc:${d.id}`,
      label: title,
      shortLabel: truncateLabel(title, 12),
      kind: "document",
      cluster: cat,
      colorLight: col.light,
      colorDark: col.dark,
      baseRadius: 5.5 + pageBonus,
      degree: 0,
      doc: d,
      linkedDocIds: [d.id],
    });
    addEdge({
      id: `e:cat:${d.id}`,
      source: `doc:${d.id}`,
      target: `cat:${cat}`,
      kind: "belongs_to",
      weight: 1,
      reason: `归属主题：${cat}`,
    });
  }

  // 3. 知识概念节点 (tag:*)
  const conceptToDocs = new Map<string, Set<string>>();
  const docConcepts = new Map<string, Set<string>>();
  for (const d of docs) {
    const set = new Set<string>();
    for (const tag of d.tags || []) {
      for (const c of extractConcepts(tag)) set.add(c);
    }
    if (d.region) {
      for (const c of extractConcepts(d.region)) set.add(c);
    }
    const catTrim = d.category?.trim();
    if (catTrim) set.delete(catTrim);
    docConcepts.set(d.id, set);
    for (const c of Array.from(set)) {
      const ds = conceptToDocs.get(c) ?? new Set<string>();
      ds.add(d.id);
      conceptToDocs.set(c, ds);
    }
  }

  const candidateConcepts = Array.from(conceptToDocs.keys()).filter(
    (c) => c.length >= 2 && (conceptToDocs.get(c)?.size ?? 0) >= 1
  );
  for (const d of docs) {
    const corpus = docSearchCorpus(d);
    const set = docConcepts.get(d.id) ?? new Set<string>();
    for (const c of candidateConcepts) {
      if (!set.has(c) && corpus.includes(c)) {
        set.add(c);
        conceptToDocs.get(c)?.add(d.id);
      }
    }
    docConcepts.set(d.id, set);
  }

  const topConcepts = Array.from(conceptToDocs.entries())
    .filter(([, set]) => set.size >= 2)
    .sort((a, b) => b[1].size - a[1].size || a[0].localeCompare(b[0]))
    .slice(0, 36);
  const keptConceptSet = new Set(topConcepts.map(([c]) => c));
  const finalConcepts: Array<[string, Set<string>]> = [...topConcepts];
  const catNameSet = new Set(catDocs.keys());

  for (const d of docs) {
    const set = docConcepts.get(d.id) ?? new Set<string>();
    let count = 0;
    for (const c of Array.from(set)) if (keptConceptSet.has(c)) count++;
    if (count >= 2) continue;
    const need = 2 - count;
    const extras: string[] = [];
    for (const tag of d.tags || []) extras.push(...extractConcepts(tag));
    if (d.region) extras.push(...extractConcepts(d.region));
    let added = 0;
    for (const c of extras) {
      if (keptConceptSet.has(c) || catNameSet.has(c)) continue;
      const ds = conceptToDocs.get(c);
      if (!ds || ds.size === 0) continue;
      keptConceptSet.add(c);
      finalConcepts.push([c, ds]);
      added++;
      if (added >= need) break;
    }
  }

  if (opts.showConcepts) {
    for (const [concept, docSet] of finalConcepts) {
      const ids = Array.from(docSet);
      const wp = wikiMap.get(`entity:${concept}`);
      addNode({
        id: `tag:${concept}`,
        label: `#${concept}`,
        shortLabel: concept,
        kind: "concept",
        cluster: "知识概念",
        colorLight: CONCEPT_COLOR.light,
        colorDark: CONCEPT_COLOR.dark,
        baseRadius: Math.min(6.4, 3.8 + Math.sqrt(ids.length) * 0.75),
        degree: 0,
        linkedDocIds: ids,
        wikiKind: "entity",
        wikiName: concept,
        wikiCompiled: Boolean(wp?.exists),
        wikiStale: Boolean(wp?.stale),
        wikiRevision: wp?.revision ?? 0,
      });
      for (const did of ids) {
        addEdge({
          id: `e:tag:${did}:${concept}`,
          source: `doc:${did}`,
          target: `tag:${concept}`,
          kind: "tagged",
          weight: 0.72,
          reason: `关联知识概念：${concept}`,
        });
      }
    }
  }

  // 4. 跨篇强共现连线 (doc_link)
  if (opts.showDocLinks) {
    for (let i = 0; i < docs.length; i++) {
      for (let j = i + 1; j < docs.length; j++) {
        const a = docs[i];
        const b = docs[j];
        const setA = docConcepts.get(a.id) ?? new Set<string>();
        const setB = docConcepts.get(b.id) ?? new Set<string>();
        const shared: string[] = [];
        for (const c of Array.from(setA)) {
          if (setB.has(c) && keptConceptSet.has(c)) shared.push(c);
        }
        if (shared.length >= 2) {
          addEdge({
            id: `e:doc:${a.id}:${b.id}`,
            source: `doc:${a.id}`,
            target: `doc:${b.id}`,
            kind: "doc_link",
            weight: Math.min(1.4, 0.55 + shared.length * 0.22),
            reason: `共同要素：${shared.slice(0, 4).join(" · ")}`,
          });
        }
      }
    }
  }

  // 5. PageIndex 章节树展开节点 (ch:*)
  for (const d of docs) {
    if (!(opts.showAllChapters || opts.expandedDocId === `doc:${d.id}`) || !d.tree?.length) continue;
    const cat = docCat.get(d.id) || "待归类资料";
    const list = opts.showAllChapters ? d.tree.slice(0, 6) : d.tree.slice(0, 12);
    for (const ch of list) {
      const chId = `ch:${d.id}:${ch.id}`;
      addNode({
        id: chId,
        label: ch.title || ch.pageRange || "章节",
        shortLabel: truncateLabel(ch.title || ch.pageRange || "章节", 11),
        kind: "chapter",
        cluster: cat,
        colorLight: CHAPTER_COLOR.light,
        colorDark: CHAPTER_COLOR.dark,
        baseRadius: 3.2,
        degree: 0,
        chapter: ch,
        parentDocId: `doc:${d.id}`,
        doc: d,
        linkedDocIds: [d.id],
      });
      addEdge({
        id: `e:ch:${d.id}:${ch.id}`,
        source: chId,
        target: `doc:${d.id}`,
        kind: "chapter_of",
        weight: 0.9,
        reason: `PageIndex 目录节点（${ch.pageRange || "正文"}）`,
      });
    }
  }

  // 6. AI 百科双向链接 (wiki_link)
  if (opts.showWikiLinks && opts.wikiStatus?.pages?.length) {
    const keyToNodeId = (key: string) => {
      if (key.startsWith("topic:")) {
        const nid = `cat:${key.slice(6)}`;
        return nodeMap.has(nid) ? nid : null;
      }
      if (key.startsWith("entity:")) {
        const nid = `tag:${key.slice(7)}`;
        return nodeMap.has(nid) ? nid : null;
      }
      return null;
    };
    for (const page of opts.wikiStatus.pages) {
      if (!page.exists || !page.outlinks?.length) continue;
      const src = keyToNodeId(page.key);
      if (!src) continue;
      for (const link of page.outlinks) {
        const tgt = keyToNodeId(link.key);
        if (!tgt || tgt === src) continue;
        addEdge({
          id: `e:wiki:${page.key}->${link.key}`,
          source: src,
          target: tgt,
          kind: "wiki_link",
          weight: 0.55,
          reason: `AI 百科双向链接：[[${page.name}]] → [[${link.name}]]`,
        });
      }
    }
  }

  // 计算节点度数并放大高连接度文档节点
  for (const e of edges) {
    const s = nodeMap.get(e.source);
    const t = nodeMap.get(e.target);
    if (s) s.degree += 1;
    if (t) t.degree += 1;
  }
  for (const n of nodes) {
    if (n.kind === "document") {
      n.baseRadius = Math.min(10, n.baseRadius + Math.sqrt(n.degree) * 0.45);
    }
  }

  const clusters = Array.from(catDocs.entries())
    .map(([name, list]) => {
      const col = resolveCategoryColor(name, fallbackColorMap);
      return { name, colorLight: col.light, colorDark: col.dark, count: list.length };
    })
    .sort((a, b) => b.count - a.count);

  const stats = {
    documentCount: docs.length,
    categoryCount: nodes.filter((n) => n.kind === "category").length,
    conceptCount: nodes.filter((n) => n.kind === "concept").length,
    chapterCount: nodes.filter((n) => n.kind === "chapter").length,
    edgeCount: edges.length,
  };

  return { nodes, edges, clusters, stats };
}

export function ObsidianKnowledgeGraph({
  documents,
  wikiStatus,
  ragBaseUrl,
  activeClusterExternal,
  onClusterChange,
}: ObsidianKnowledgeGraphProps) {
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const containerRef = useRef<HTMLDivElement>(null);

  const [darkMode, setDarkMode] = useState(false); // 默认纯白画廊模式
  const [searchQuery, setSearchQuery] = useState("");
  const [folderFilter, setFolderFilter] = useState("全部大类");
  const [activeCluster, setActiveCluster] = useState<string | null>(null);
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [showSettings, setShowSettings] = useState(false);

  const [showConcepts, setShowConcepts] = useState(true);
  const [showDocLinks, setShowDocLinks] = useState(true);
  const [showWikiLinks, setShowWikiLinks] = useState(true);
  const [showAllChapters, setShowAllChapters] = useState(false);
  const [showLabels, setShowLabels] = useState(true);
  const [repulsionScale, setRepulsionScale] = useState(1.0);
  const [linkScale, setLinkScale] = useState(1.0);
  const [layoutVersion, setLayoutVersion] = useState(0);

  // Wiki 词条右侧实时抽屉状态
  const [wikiMarkdown, setWikiMarkdown] = useState<string>("");
  const [wikiLoading, setWikiLoading] = useState(false);
  const [wikiHistory, setWikiHistory] = useState<Array<{ kind: "topic" | "entity"; name: string }>>([]);

  useEffect(() => {
    if (activeClusterExternal && activeClusterExternal !== "全部") {
      setActiveCluster(activeClusterExternal);
    } else if (activeClusterExternal === "全部") {
      setActiveCluster(null);
    }
  }, [activeClusterExternal]);

  const folders = useMemo(() => {
    const set = new Set<string>();
    for (const d of documents) if (d.folder) set.add(d.folder);
    return ["全部大类", ...Array.from(set).sort()];
  }, [documents]);

  const visibleDocs = useMemo(
    () => (folderFilter === "全部大类" ? documents : documents.filter((d) => d.folder === folderFilter)),
    [documents, folderFilter]
  );

  const graph = useMemo(
    () =>
      buildRagObsidianGraph(visibleDocs, {
        showConcepts,
        showDocLinks,
        showWikiLinks,
        showAllChapters,
        expandedDocId: selectedId && selectedId.startsWith("doc:") ? selectedId : null,
        wikiStatus,
      }),
    [visibleDocs, showConcepts, showDocLinks, showWikiLinks, showAllChapters, selectedId, wikiStatus]
  );

  // 物理引擎可变引用（与 rag.dntai.online 官网完全一致）
  const simNodesRef = useRef<SimNode[]>([]);
  const simEdgesRef = useRef<SimEdge[]>([]);
  const posCacheRef = useRef<Map<string, { x: number; y: number }>>(new Map());
  const adjRef = useRef<Map<string, Set<string>>>(new Map());
  const alphaRef = useRef(1);
  const cameraRef = useRef({ x: 0, y: 0, zoom: 0.78, targetX: 0, targetY: 0, targetZoom: 0.78 });
  const autoFittedRef = useRef(false);

  const hoveredIdRef = useRef<string | null>(null);
  const selectedIdRef = useRef<string | null>(null);
  const activeClusterRef = useRef<string | null>(null);
  const matchedSetRef = useRef<Set<string>>(new Set());
  const darkModeRef = useRef(darkMode);
  const showLabelsRef = useRef(showLabels);
  const repulsionRef = useRef(repulsionScale);
  const linkScaleRef = useRef(linkScale);

  const draggingNodeRef = useRef<SimNode | null>(null);
  const panningRef = useRef(false);
  const lastPointerRef = useRef({ x: 0, y: 0 });
  const dragDistRef = useRef(0);

  useEffect(() => {
    selectedIdRef.current = selectedId;
  }, [selectedId]);
  useEffect(() => {
    activeClusterRef.current = activeCluster;
  }, [activeCluster]);
  useEffect(() => {
    darkModeRef.current = darkMode;
  }, [darkMode]);
  useEffect(() => {
    showLabelsRef.current = showLabels;
  }, [showLabels]);
  useEffect(() => {
    repulsionRef.current = repulsionScale;
    alphaRef.current = Math.max(alphaRef.current, 0.35);
  }, [repulsionScale]);
  useEffect(() => {
    linkScaleRef.current = linkScale;
    alphaRef.current = Math.max(alphaRef.current, 0.35);
  }, [linkScale]);

  const searchMatches = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    if (!q) return new Set<string>();
    const set = new Set<string>();
    for (const n of graph.nodes) {
      const hay = `${n.label} ${n.cluster} ${n.doc?.summary ?? ""} ${(n.doc?.tags ?? []).join(" ")}`.toLowerCase();
      if (hay.includes(q)) set.add(n.id);
    }
    return set;
  }, [graph.nodes, searchQuery]);

  useEffect(() => {
    matchedSetRef.current = searchMatches;
    if (searchMatches.size === 1) {
      const onlyId = Array.from(searchMatches)[0];
      const found = simNodesRef.current.find((n) => n.id === onlyId);
      if (found) {
        cameraRef.current.targetX = found.x;
        cameraRef.current.targetY = found.y;
        cameraRef.current.targetZoom = Math.max(cameraRef.current.targetZoom, 1.12);
      }
    }
  }, [searchMatches]);

  // 初始化节点坐标与邻接表（完全沿用官网黄金角初始分布）
  useEffect(() => {
    const cache = posCacheRef.current;
    const catIdxMap = new Map<string, number>();
    const catNodes = graph.nodes.filter((n) => n.kind === "category");
    catNodes.forEach((n, idx) => catIdxMap.set(n.cluster, idx));
    const catTotal = Math.max(1, catNodes.length);

    const nextSimNodes: SimNode[] = graph.nodes.map((node, idx) => {
      const cached = cache.get(node.id);
      if (cached && layoutVersion === 0) {
        return {
          ...node,
          x: cached.x,
          y: cached.y,
          vx: 0,
          vy: 0,
          phase: (idx * 1.618) % (Math.PI * 2),
          highlight: 1,
          hoverBoost: 0,
        };
      }
      const angle = ((catIdxMap.get(node.cluster) ?? 0) / catTotal) * Math.PI * 2 - Math.PI / 2;
      const rx = catTotal > 1 ? 340 : 0;
      const ry = catTotal > 1 ? 210 : 0;
      const bx = Math.cos(angle) * rx;
      const by = Math.sin(angle) * ry;
      let x = bx;
      let y = by;
      if (node.kind === "document") {
        const a = idx * 2.399963 + layoutVersion * 1.1;
        const r = 95 + (idx % 5) * 34;
        x = bx + Math.cos(a) * r * 1.15;
        y = by + Math.sin(a) * r * 0.85;
      } else if (node.kind === "concept") {
        const a = idx * 2.399963 + layoutVersion * 0.7;
        const r = 130 + (idx % 4) * 58;
        x = Math.cos(a) * r * 1.25;
        y = Math.sin(a) * r * 0.85;
      } else if (node.kind === "chapter" && node.parentDocId) {
        const parentPos = cache.get(node.parentDocId);
        const a = idx * 2.399963;
        x = (parentPos?.x ?? bx) + Math.cos(a) * 52;
        y = (parentPos?.y ?? by) + Math.sin(a) * 52;
      }
      return {
        ...node,
        x,
        y,
        vx: 0,
        vy: 0,
        phase: (idx * 1.618) % (Math.PI * 2),
        highlight: 1,
        hoverBoost: 0,
      };
    });

    const map = new Map<string, SimNode>();
    for (const sn of nextSimNodes) map.set(sn.id, sn);

    const adj = new Map<string, Set<string>>();
    const nextSimEdges: SimEdge[] = [];
    for (const e of graph.edges) {
      const s = map.get(e.source);
      const t = map.get(e.target);
      if (!s || !t) continue;
      const initAlpha =
        e.kind === "wiki_link" ? 0.3 : e.kind === "doc_link" ? 0.28 : e.kind === "chapter_of" ? 0.24 : 0.2;
      nextSimEdges.push({ ...e, sourceNode: s, targetNode: t, alpha: initAlpha, activeBlend: 0 });
      if (!adj.has(s.id)) adj.set(s.id, new Set());
      if (!adj.has(t.id)) adj.set(t.id, new Set());
      adj.get(s.id)!.add(t.id);
      adj.get(t.id)!.add(s.id);
    }

    simNodesRef.current = nextSimNodes;
    simEdgesRef.current = nextSimEdges;
    adjRef.current = adj;
    alphaRef.current = Math.max(alphaRef.current, layoutVersion > 0 ? 1 : 0.78);
  }, [graph, layoutVersion]);

  const fitCanvas = useCallback(() => {
    const nodes = simNodesRef.current;
    const container = containerRef.current;
    if (!nodes.length || !container) return;
    let minX = Infinity;
    let maxX = -Infinity;
    let minY = Infinity;
    let maxY = -Infinity;
    for (const n of nodes) {
      if (n.x < minX) minX = n.x;
      if (n.x > maxX) maxX = n.x;
      if (n.y < minY) minY = n.y;
      if (n.y > maxY) maxY = n.y;
    }
    const cw = container.clientWidth;
    const ch = container.clientHeight;
    const spanX = Math.max(420, maxX - minX + 200);
    const spanY = Math.max(320, maxY - minY + 180);
    const zoom = Math.min(1.15, Math.max(0.4, Math.min(cw / spanX, ch / spanY) * 0.92));
    cameraRef.current.targetX = (minX + maxX) / 2;
    cameraRef.current.targetY = (minY + maxY) / 2;
    cameraRef.current.targetZoom = zoom;
  }, []);

  const focusNode = useCallback((id: string) => {
    setShowSettings(false);
    setSelectedId(id);
    const found = simNodesRef.current.find((n) => n.id === id);
    if (found) {
      const offsetX = id.startsWith("cat:") || id.startsWith("tag:") ? 140 : 90;
      cameraRef.current.targetX = found.x + offsetX / Math.max(0.6, cameraRef.current.targetZoom);
      cameraRef.current.targetY = found.y;
      cameraRef.current.targetZoom = Math.max(cameraRef.current.targetZoom, 0.98);
    }
  }, []);

  const relayout = () => {
    posCacheRef.current.clear();
    autoFittedRef.current = false;
    setLayoutVersion((v) => v + 1);
    cameraRef.current.targetX = 0;
    cameraRef.current.targetY = 0;
    cameraRef.current.targetZoom = 0.85;
  };

  // 主 60fps HTML5 Canvas 物理模拟与渲染循环（1:1 复刻 rag.dntai.online 官网引擎 + 节点涟漪扩散波）
  useEffect(() => {
    const canvas = canvasRef.current;
    const container = containerRef.current;
    if (!canvas || !container) return;
    const ctx = canvas.getContext("2d");
    if (!ctx) return;

    let rafId = 0;
    let width = container.clientWidth;
    let height = container.clientHeight;
    let dpr = Math.min(window.devicePixelRatio || 1, 2);

    const resize = () => {
      width = container.clientWidth;
      height = container.clientHeight;
      dpr = Math.min(window.devicePixelRatio || 1, 2);
      canvas.width = Math.max(1, Math.floor(width * dpr));
      canvas.height = Math.max(1, Math.floor(height * dpr));
      canvas.style.width = `${width}px`;
      canvas.style.height = `${height}px`;
    };
    resize();
    const ro = new ResizeObserver(resize);
    ro.observe(container);

    const screenToWorld = (sx: number, sy: number) => {
      const cam = cameraRef.current;
      return {
        x: (sx - width / 2) / cam.zoom + cam.x,
        y: (sy - height / 2) / cam.zoom + cam.y,
      };
    };

    const hitTest = (sx: number, sy: number): SimNode | null => {
      const w = screenToWorld(sx, sy);
      const nodes = simNodesRef.current;
      const pad = 7 / cameraRef.current.zoom;
      let best: SimNode | null = null;
      let bestDistSq = Infinity;
      for (let i = nodes.length - 1; i >= 0; i--) {
        const n = nodes[i];
        const dx = w.x - n.x;
        const dy = w.y - n.y;
        const r = n.baseRadius + pad;
        const dSq = dx * dx + dy * dy;
        if (dSq <= r * r && dSq < bestDistSq) {
          bestDistSq = dSq;
          best = n;
        }
      }
      return best;
    };

    const onPointerDown = (e: PointerEvent) => {
      const rect = canvas.getBoundingClientRect();
      const sx = e.clientX - rect.left;
      const sy = e.clientY - rect.top;
      lastPointerRef.current = { x: sx, y: sy };
      dragDistRef.current = 0;
      const hit = hitTest(sx, sy);
      if (hit) {
        draggingNodeRef.current = hit;
        alphaRef.current = Math.max(alphaRef.current, 0.45);
        canvas.setPointerCapture(e.pointerId);
      } else {
        panningRef.current = true;
        canvas.setPointerCapture(e.pointerId);
      }
    };

    const onPointerMove = (e: PointerEvent) => {
      const rect = canvas.getBoundingClientRect();
      const sx = e.clientX - rect.left;
      const sy = e.clientY - rect.top;
      const dx = sx - lastPointerRef.current.x;
      const dy = sy - lastPointerRef.current.y;
      dragDistRef.current += Math.hypot(dx, dy);
      lastPointerRef.current = { x: sx, y: sy };

      if (draggingNodeRef.current) {
        const w = screenToWorld(sx, sy);
        draggingNodeRef.current.x = w.x;
        draggingNodeRef.current.y = w.y;
        draggingNodeRef.current.vx = 0;
        draggingNodeRef.current.vy = 0;
        alphaRef.current = Math.max(alphaRef.current, 0.28);
        canvas.style.cursor = "grabbing";
        return;
      }

      if (panningRef.current) {
        const cam = cameraRef.current;
        cam.x -= dx / cam.zoom;
        cam.y -= dy / cam.zoom;
        cam.targetX = cam.x;
        cam.targetY = cam.y;
        canvas.style.cursor = "grabbing";
        return;
      }

      const hit = hitTest(sx, sy);
      hoveredIdRef.current = hit ? hit.id : null;
      canvas.style.cursor = hit ? "pointer" : "grab";
    };

    const onPointerUp = (e: PointerEvent) => {
      const rect = canvas.getBoundingClientRect();
      const sx = e.clientX - rect.left;
      const sy = e.clientY - rect.top;
      const isClick = dragDistRef.current < 5;
      const dragged = draggingNodeRef.current;
      draggingNodeRef.current = null;
      panningRef.current = false;
      if (canvas.hasPointerCapture(e.pointerId)) {
        canvas.releasePointerCapture(e.pointerId);
      }

      if (isClick) {
        if (dragged) {
          setShowSettings(false);
          setWikiHistory([]);
          setSelectedId((prev) => (prev === dragged.id ? prev : dragged.id));
          const offsetX = dragged.kind === "category" || dragged.kind === "concept" ? 140 : 90;
          cameraRef.current.targetX = dragged.x + offsetX / Math.max(0.6, cameraRef.current.zoom);
          cameraRef.current.targetY = dragged.y;
        } else if (!hitTest(sx, sy)) {
          setSelectedId(null);
          setWikiHistory([]);
        }
      }
      canvas.style.cursor = hitTest(sx, sy) ? "pointer" : "grab";
    };

    const onDblClick = (e: MouseEvent) => {
      const rect = canvas.getBoundingClientRect();
      const hit = hitTest(e.clientX - rect.left, e.clientY - rect.top);
      if (hit?.doc?.fileUrl) {
        window.open(hit.doc.fileUrl, "_blank", "noopener,noreferrer");
      }
    };

    const onWheel = (e: WheelEvent) => {
      e.preventDefault();
      const rect = canvas.getBoundingClientRect();
      const sx = e.clientX - rect.left;
      const sy = e.clientY - rect.top;
      const cam = cameraRef.current;
      const before = screenToWorld(sx, sy);
      const factor = Math.exp(-e.deltaY * 0.0014);
      const nextZoom = Math.min(3.2, Math.max(0.28, cam.targetZoom * factor));
      cam.zoom = nextZoom;
      cam.targetZoom = nextZoom;
      const afterX = (sx - width / 2) / nextZoom + cam.x;
      const afterY = (sy - height / 2) / nextZoom + cam.y;
      cam.x += before.x - afterX;
      cam.y += before.y - afterY;
      cam.targetX = cam.x;
      cam.targetY = cam.y;
    };

    canvas.addEventListener("pointerdown", onPointerDown);
    window.addEventListener("pointermove", onPointerMove);
    window.addEventListener("pointerup", onPointerUp);
    canvas.addEventListener("dblclick", onDblClick);
    canvas.addEventListener("wheel", onWheel, { passive: false });

    const draw = (now: number) => {
      const t = now * 0.001;
      const nodes = simNodesRef.current;
      const edges = simEdgesRef.current;
      const cam = cameraRef.current;
      const isDark = darkModeRef.current;

      cam.x += (cam.targetX - cam.x) * 0.1;
      cam.y += (cam.targetY - cam.y) * 0.1;
      cam.zoom += (cam.targetZoom - cam.zoom) * 0.12;

      // 1. 官网原版实时力导向物理计算
      const curAlpha = alphaRef.current;
      const repForce = 34000 * repulsionRef.current;
      const linkMul = linkScaleRef.current;

      if (curAlpha > 0.004 || draggingNodeRef.current) {
        const step = Math.max(curAlpha, draggingNodeRef.current ? 0.2 : 0);

        for (let i = 0; i < nodes.length; i++) {
          const a = nodes[i];
          const ma = a.kind === "category" ? 2.4 : a.kind === "chapter" ? 0.45 : 1.05;
          for (let j = i + 1; j < nodes.length; j++) {
            const b = nodes[j];
            const mb = b.kind === "category" ? 2.4 : b.kind === "chapter" ? 0.45 : 1.05;
            let dx = b.x - a.x;
            let dy = b.y - a.y;
            let distSq = dx * dx + dy * dy;
            if (distSq < 25) {
              dx = (Math.random() - 0.5) * 6;
              dy = (Math.random() - 0.5) * 6;
              distSq = 25;
            }
            if (distSq > 1400000) continue;
            const dist = Math.sqrt(distSq);
            const minGap = a.baseRadius + b.baseRadius + 56;
            const f = ((repForce * ma * mb) / distSq + (dist < minGap ? (minGap - dist) * 1.15 : 0)) * step * 0.016;
            const fx = (dx / dist) * f;
            const fy = (dy / dist) * f;
            a.vx -= fx;
            a.vy -= fy;
            b.vx += fx;
            b.vy += fy;
          }
        }

        for (const e of edges) {
          const s = e.sourceNode;
          const tgt = e.targetNode;
          const dx = tgt.x - s.x;
          const dy = tgt.y - s.y;
          const dist = Math.sqrt(dx * dx + dy * dy) || 0.001;
          const targetLen =
            (e.kind === "chapter_of" ? 64 : e.kind === "doc_link" ? 125 : e.kind === "belongs_to" ? 145 : 195) * linkMul;
          const k =
            e.kind === "chapter_of" ? 0.065 : e.kind === "belongs_to" ? 0.026 : e.kind === "doc_link" ? 0.015 : 0.011;
          const pull = (dist - targetLen) * k * e.weight * step;
          const fx = (dx / dist) * pull;
          const fy = (dy / dist) * pull;
          s.vx += fx;
          s.vy += fy;
          tgt.vx -= fx;
          tgt.vy -= fy;
        }

        for (const n of nodes) {
          if (draggingNodeRef.current === n) {
            n.vx = 0;
            n.vy = 0;
            continue;
          }
          const gx = n.kind === "category" ? 0.0032 : 0.002;
          const gy = n.kind === "category" ? 0.0054 : 0.0034;
          n.vx -= n.x * gx * step;
          n.vy -= n.y * gy * step;
          n.vx *= 0.84;
          n.vy *= 0.84;
          const speed = Math.hypot(n.vx, n.vy);
          if (speed > 32) {
            n.vx = (n.vx / speed) * 32;
            n.vy = (n.vy / speed) * 32;
          }
          n.x += n.vx;
          n.y += n.vy;
          posCacheRef.current.set(n.id, { x: n.x, y: n.y });
        }

        alphaRef.current = Math.max(0.002, curAlpha * 0.985);
        if (!autoFittedRef.current && alphaRef.current < 0.22 && nodes.length > 0) {
          autoFittedRef.current = true;
          fitCanvas();
        }
      }

      const hovId = hoveredIdRef.current;
      const selId = selectedIdRef.current;
      const adj = adjRef.current;
      const clus = activeClusterRef.current;
      const matched = matchedSetRef.current;
      const hasFocusFilter = Boolean(selId || clus || matched.size > 0);

      const isFocusMember = (n: SimNode) => {
        if (selId) return n.id === selId || Boolean(adj.get(selId)?.has(n.id));
        if (clus) return n.cluster === clus;
        if (matched.size > 0) return matched.has(n.id);
        return true;
      };
      const isHoverMember = (n: SimNode) => {
        if (!hovId) return false;
        return n.id === hovId || Boolean(adj.get(hovId)?.has(n.id));
      };

      // 2. 清空画布并绘制纯白极细点阵背景
      ctx.save();
      ctx.scale(dpr, dpr);
      ctx.fillStyle = isDark ? "#0D0E12" : "#FFFFFF";
      ctx.fillRect(0, 0, width, height);

      const gridStep = 44;
      const leftW = cam.x - width / 2 / cam.zoom;
      const topW = cam.y - height / 2 / cam.zoom;
      const rightW = cam.x + width / 2 / cam.zoom;
      const botW = cam.y + height / 2 / cam.zoom;
      if (cam.zoom > 0.48) {
        const startX = Math.floor(leftW / gridStep) * gridStep;
        const startY = Math.floor(topW / gridStep) * gridStep;
        ctx.fillStyle = isDark ? "rgba(255,255,255,0.045)" : "rgba(21,21,20,0.055)";
        for (let gx = startX; gx <= rightW; gx += gridStep) {
          for (let gy = startY; gy <= botW; gy += gridStep) {
            const sx = (gx - cam.x) * cam.zoom + width / 2;
            const sy = (gy - cam.y) * cam.zoom + height / 2;
            ctx.fillRect(sx - 0.6, sy - 0.6, 1.2, 1.2);
          }
        }
      }

      ctx.translate(width / 2, height / 2);
      ctx.scale(cam.zoom, cam.zoom);
      ctx.translate(-cam.x, -cam.y);

      // 官网同款节点有机微浮偏移（拖拽中保持稳固跟手）
      const floatX = (n: SimNode) => (draggingNodeRef.current === n ? 0 : Math.sin(t * 0.72 + n.phase) * 2.2);
      const floatY = (n: SimNode) => (draggingNodeRef.current === n ? 0 : Math.cos(t * 0.62 + n.phase * 1.3) * 2.2);

      // 3. 绘制所有语义连线与沿线穿梭的流光粒子
      for (const e of edges) {
        const s = e.sourceNode;
        const tgt = e.targetNode;
        const x1 = s.x + floatX(s);
        const y1 = s.y + floatY(s);
        const x2 = tgt.x + floatX(tgt);
        const y2 = tgt.y + floatY(tgt);

        const isHovEdge = Boolean(hovId && (e.source === hovId || e.target === hovId));
        const isSelEdge = selId
          ? e.source === selId || e.target === selId
          : clus
          ? s.cluster === clus && tgt.cluster === clus
          : matched.size > 0
          ? matched.has(s.id) || matched.has(tgt.id)
          : false;
        const active = isHovEdge || isSelEdge;

        const baseAlpha =
          e.kind === "wiki_link"
            ? isDark ? 0.32 : 0.3
            : e.kind === "doc_link"
            ? isDark ? 0.3 : 0.26
            : e.kind === "chapter_of"
            ? isDark ? 0.25 : 0.23
            : isDark ? 0.2 : 0.19;
        const targetAlpha = active ? (isDark ? 0.84 : 0.78) : hasFocusFilter ? 0.085 : baseAlpha;
        e.alpha += (targetAlpha - e.alpha) * 0.16;
        e.activeBlend += ((active ? 1 : 0) - e.activeBlend) * (active ? 0.22 : 0.12);

        ctx.beginPath();
        if (e.kind === "chapter_of") ctx.setLineDash([3, 3]);
        else if (e.kind === "wiki_link") ctx.setLineDash([5, 3]);
        else ctx.setLineDash([]);

        ctx.moveTo(x1, y1);
        ctx.lineTo(x2, y2);

        if (e.activeBlend > 0.25) {
          ctx.strokeStyle =
            e.kind === "wiki_link" ? (isDark ? "#93C5FD" : "#60A5FA") : isDark ? s.colorDark : s.colorLight;
          ctx.globalAlpha = e.alpha;
          const w0 = (e.kind === "belongs_to" || e.kind === "wiki_link" ? 1.1 : 0.8) / Math.max(0.7, cam.zoom);
          const w1 = (e.kind === "doc_link" || e.kind === "wiki_link" ? 1.9 : 1.55) / cam.zoom;
          ctx.lineWidth = w0 + (w1 - w0) * e.activeBlend;
        } else {
          ctx.strokeStyle = e.kind === "wiki_link" ? (isDark ? "#93C5FD" : "#7AB8FA") : isDark ? "#CBD5E1" : "#64748B";
          ctx.globalAlpha = e.alpha;
          ctx.lineWidth = (e.kind === "belongs_to" || e.kind === "wiki_link" ? 1.1 : 0.8) / Math.max(0.7, cam.zoom);
        }
        ctx.stroke();
        ctx.setLineDash([]);

        // 官网同款沿线流光粒子
        const ambientPulse = !hasFocusFilter && !hovId && (e.kind === "wiki_link" || e.kind === "doc_link") && (s.phase * 10) % 3 < 1.1;
        if (e.activeBlend > 0.35 || ambientPulse) {
          const strong = e.activeBlend > 0.35;
          const prog = (t * (strong ? 0.48 : 0.22) + (s.phase % 1)) % 1;
          const px = x1 + (x2 - x1) * prog;
          const py = y1 + (y2 - y1) * prog;
          ctx.beginPath();
          ctx.arc(px, py, (strong ? 2.4 : 1.7) / Math.max(0.75, cam.zoom), 0, Math.PI * 2);
          ctx.fillStyle =
            e.kind === "wiki_link" ? (isDark ? "#93C5FD" : "#60A5FA") : isDark ? "#FDE68A" : s.colorLight;
          ctx.globalAlpha = strong ? 0.9 * e.activeBlend : 0.55;
          ctx.fill();
        }
      }

      // 4. 绘制节点本体 + 主题集群/精选节点自发水波涟漪扩散 + 柔光晕
      ctx.globalAlpha = 1;
      for (const n of nodes) {
        const focusMem = isFocusMember(n);
        const hovMem = isHoverMember(n);
        const isHov = hovId === n.id;
        const isSel = selId === n.id;
        const targetHi = !hasFocusFilter || focusMem || hovMem ? 1 : 0.3;
        n.highlight += (targetHi - n.highlight) * 0.14;
        const targetBoost = isHov || isSel ? 1 : hovMem ? 0.45 : 0;
        n.hoverBoost += (targetBoost - n.hoverBoost) * 0.2;

        const nx = n.x + floatX(n);
        const ny = n.y + floatY(n);
        const col = isDark ? n.colorDark : n.colorLight;
        const rad = n.baseRadius * (1 + 0.24 * n.hoverBoost);

        ctx.globalAlpha = n.highlight;

        // 同心水波涟漪扩散（主题集群、悬停/选中节点及高连接度文档节点持续自发涟漪）
        const shouldRipple =
          n.kind === "category" || isHov || isSel || (n.kind === "document" && n.degree >= 4);
        if (shouldRipple && n.highlight > 0.5) {
          const wave1 = (t * 0.38 + n.phase / (Math.PI * 2)) % 1;
          const r1 = rad + wave1 * rad * 1.9;
          ctx.beginPath();
          ctx.arc(nx, ny, r1, 0, Math.PI * 2);
          ctx.strokeStyle = col;
          ctx.lineWidth = (1.4 * (1 - wave1)) / Math.max(0.7, cam.zoom);
          ctx.globalAlpha = n.highlight * (1 - wave1) * 0.46;
          ctx.stroke();

          if (n.kind === "category" || isHov || isSel) {
            const wave2 = (wave1 + 0.5) % 1;
            const r2 = rad + wave2 * rad * 1.9;
            ctx.beginPath();
            ctx.arc(nx, ny, r2, 0, Math.PI * 2);
            ctx.strokeStyle = col;
            ctx.lineWidth = (1.2 * (1 - wave2)) / Math.max(0.7, cam.zoom);
            ctx.globalAlpha = n.highlight * (1 - wave2) * 0.35;
            ctx.stroke();
          }
          ctx.globalAlpha = n.highlight;
        }

        // 官网同款径向柔光晕
        if (n.kind === "category" || n.hoverBoost > 0.08) {
          const haloMul = n.kind === "category" ? 1.9 + 0.8 * n.hoverBoost : 1.5 + 1.0 * n.hoverBoost;
          const haloR = rad * haloMul;
          const grad = ctx.createRadialGradient(nx, ny, rad * 0.35, nx, ny, haloR);
          grad.addColorStop(0, isDark ? `${col}5A` : `${col}36`);
          grad.addColorStop(1, `${col}00`);
          ctx.beginPath();
          ctx.arc(nx, ny, haloR, 0, Math.PI * 2);
          ctx.fillStyle = grad;
          ctx.fill();
        }

        // 节点本体
        ctx.beginPath();
        ctx.arc(nx, ny, rad, 0, Math.PI * 2);
        if (n.kind === "concept") {
          ctx.fillStyle = isDark ? "#171A24" : "#FFFFFF";
          ctx.fill();
          ctx.lineWidth = (n.wikiCompiled ? 1.8 : 1.5) / Math.max(0.75, cam.zoom);
          ctx.strokeStyle = n.wikiCompiled ? (isDark ? "#93C5FD" : "#60A5FA") : col;
          ctx.stroke();
          if (n.wikiCompiled) {
            ctx.beginPath();
            ctx.arc(nx, ny, rad * 0.36, 0, Math.PI * 2);
            ctx.fillStyle = isDark ? "#93C5FD" : "#60A5FA";
            ctx.fill();
          }
        } else {
          ctx.fillStyle = col;
          ctx.fill();
          if (n.kind === "category" || isSel || isHov) {
            ctx.lineWidth = (isSel ? 2.2 : 1.4) / Math.max(0.75, cam.zoom);
            ctx.strokeStyle = "#FFFFFF";
            ctx.stroke();
          }
        }

        // 已编译 Wiki 主题节点外光环 + 白心点
        if (n.kind === "category" && n.wikiCompiled) {
          ctx.beginPath();
          ctx.arc(nx, ny, rad + 3.2 / Math.max(0.75, cam.zoom), 0, Math.PI * 2);
          ctx.lineWidth = 1.1 / Math.max(0.75, cam.zoom);
          ctx.strokeStyle = isDark ? "rgba(147,197,253,0.55)" : "rgba(96,165,250,0.48)";
          ctx.stroke();
        }
        if (n.kind === "category") {
          ctx.beginPath();
          ctx.arc(nx, ny, rad * 0.3, 0, Math.PI * 2);
          ctx.fillStyle = "rgba(255,255,255,0.92)";
          ctx.fill();
        }
      }

      // 5. 官网原版优先级防重叠文字标签渲染
      const sortedForLabels = [...nodes].sort((a, b) => {
        const prio = (x: SimNode) =>
          hovId === x.id
            ? 500
            : selId === x.id
            ? 400
            : x.kind === "category"
            ? 300 + x.degree
            : x.kind === "document"
            ? 150 + x.degree
            : x.kind === "concept"
            ? 80 + x.degree
            : 20;
        return prio(b) - prio(a);
      });

      const placedBoxes: Array<{ x1: number; y1: number; x2: number; y2: number }> = [];
      for (const n of sortedForLabels) {
        const focusMem = isFocusMember(n);
        const hovMem = isHoverMember(n);
        const isHov = hovId === n.id;
        const isSel = selId === n.id;
        const visible =
          isHov ||
          isSel ||
          (showLabelsRef.current &&
            (n.kind === "category" ||
              (n.kind === "document" && (cam.zoom >= 0.6 || (hasFocusFilter && focusMem) || hovMem)) ||
              (n.kind === "concept" && (cam.zoom >= 0.76 || (hasFocusFilter && focusMem) || hovMem)) ||
              (n.kind === "chapter" && (cam.zoom >= 0.92 || (hasFocusFilter && focusMem) || hovMem))));
        if (!visible) continue;

        const nx = n.x + floatX(n);
        const ny = n.y + floatY(n);
        const rad = n.baseRadius * (1 + 0.24 * n.hoverBoost);
        const fontSize = (n.kind === "category" ? 12.5 : n.kind === "document" ? 10.5 : 9.5) / Math.pow(cam.zoom, 0.35);
        ctx.font = `${n.kind === "category" || isHov || isSel ? "600" : "400"} ${fontSize}px -apple-system, BlinkMacSystemFont, "PingFang SC", "Microsoft YaHei", sans-serif`;
        const text = isHov || isSel ? n.label : n.shortLabel;
        const tw = ctx.measureText(text).width;
        const ly = ny + rad + 5 / cam.zoom;
        const pad = 4 / cam.zoom;
        const box = {
          x1: nx - tw / 2 - pad,
          y1: ly - pad * 0.5,
          x2: nx + tw / 2 + pad,
          y2: ly + fontSize + pad * 0.5,
        };
        if (
          !isHov &&
          !isSel &&
          placedBoxes.some((b) => box.x1 < b.x2 && box.x2 > b.x1 && box.y1 < b.y2 && box.y2 > b.y1)
        ) {
          continue;
        }
        placedBoxes.push(box);

        ctx.globalAlpha = n.highlight;
        ctx.textAlign = "center";
        ctx.textBaseline = "top";
        if (isHov || isSel || n.kind === "category") {
          const px = (isHov || isSel ? 7 : 6) / cam.zoom;
          const py = 2.5 / cam.zoom;
          const bw = tw + px * 2;
          const bh = fontSize + py * 2;
          ctx.fillStyle = isDark ? "rgba(15, 17, 24, 0.88)" : "rgba(255, 255, 255, 0.94)";
          ctx.beginPath();
          ctx.roundRect(nx - bw / 2, ly - py, bw, bh, 6 / cam.zoom);
          ctx.fill();
          if (isHov || isSel) {
            ctx.lineWidth = 1 / cam.zoom;
            ctx.strokeStyle = isDark ? "rgba(255,255,255,0.18)" : "rgba(96,165,250,0.45)";
            ctx.stroke();
          }
        }
        ctx.fillStyle = isDark
          ? n.kind === "category" || isHov || isSel
            ? "#F8FAFC"
            : "#CBD5E1"
          : n.kind === "category" || isHov || isSel
          ? "#172336"
          : "#57534E";
        ctx.fillText(text, nx, ly);
      }

      ctx.restore();
      rafId = requestAnimationFrame(draw);
    };

    rafId = requestAnimationFrame(draw);
    return () => {
      cancelAnimationFrame(rafId);
      ro.disconnect();
      canvas.removeEventListener("pointerdown", onPointerDown);
      window.removeEventListener("pointermove", onPointerMove);
      window.removeEventListener("pointerup", onPointerUp);
      canvas.removeEventListener("dblclick", onDblClick);
      canvas.removeEventListener("wheel", onWheel);
    };
  }, [fitCanvas]);

  const selectedNode = useMemo(
    () => graph.nodes.find((n) => n.id === selectedId) ?? null,
    [graph.nodes, selectedId]
  );

  // 点击主题/概念节点时，直接从 rag.dntai.online 拉取真实 AI 百科 Markdown！
  useEffect(() => {
    if (!selectedNode || !(selectedNode.kind === "category" || selectedNode.kind === "concept") || !selectedNode.wikiKind || !selectedNode.wikiName) {
      setWikiMarkdown("");
      return;
    }
    let cancelled = false;
    setWikiLoading(true);
    const qs = new URLSearchParams({
      kind: selectedNode.wikiKind,
      name: selectedNode.wikiName,
    });
    if (ragBaseUrl) qs.set("baseUrl", ragBaseUrl);
    fetch(`/api/rag/wiki-page?${qs.toString()}`)
      .then((r) => r.json())
      .then((data) => {
        if (!cancelled) {
          setWikiMarkdown(data?.page?.markdown || "");
        }
      })
      .catch(() => {
        if (!cancelled) setWikiMarkdown("");
      })
      .finally(() => {
        if (!cancelled) setWikiLoading(false);
      });
    return () => {
      cancelled = true;
    };
  }, [selectedNode, ragBaseUrl]);

  const selectedNeighbors = useMemo(() => {
    if (!selectedNode) return { docs: [] as GraphNode[], concepts: [] as GraphNode[] };
    const ids = new Set<string>();
    for (const e of graph.edges) {
      if (e.source === selectedNode.id) ids.add(e.target);
      else if (e.target === selectedNode.id) ids.add(e.source);
    }
    const docsList: GraphNode[] = [];
    const conceptsList: GraphNode[] = [];
    for (const n of graph.nodes) {
      if (!ids.has(n.id)) continue;
      if (n.kind === "document") docsList.push(n);
      else if (n.kind === "concept" || n.kind === "category") conceptsList.push(n);
    }
    return { docs: docsList, concepts: conceptsList };
  }, [graph.edges, graph.nodes, selectedNode]);

  const panelClass = darkMode
    ? "border-white/10 bg-[#151720]/90 text-zinc-100"
    : "border-[#E8E6E1] bg-white/95 text-[#151514]";
  const mutedText = darkMode ? "text-zinc-400" : "text-[#78716C]";
  const btnHover = darkMode
    ? "text-zinc-300 hover:bg-white/10 hover:text-white"
    : "text-[#52524E] hover:bg-[#F7F7F5] hover:text-[#151514]";

  return (
    <div
      className={`relative h-[540px] w-full rounded-2xl border overflow-hidden select-none transition-colors duration-300 ${
        darkMode ? "bg-[#0D0E12] border-zinc-800 text-zinc-100" : "bg-white border-[#E8E6E1] text-[#151514]"
      }`}
    >
      {/* 官网原版全幅 HTML5 Canvas 画布 */}
      <div ref={containerRef} className="absolute inset-0 h-full w-full">
        <canvas ref={canvasRef} className="block h-full w-full" />
      </div>

      {/* 顶部悬浮控制条（完全复刻官网图谱顶部布局） */}
      <div className="pointer-events-none absolute inset-x-0 top-0 z-20 flex flex-wrap items-center justify-between gap-2 p-3">
        {/* 左：统计与大类筛选 */}
        <div className={`pointer-events-auto flex items-center gap-2 rounded-2xl border px-3 py-1.5 shadow-sm backdrop-blur-md ${panelClass}`}>
          <span className="text-xs font-bold tracking-tight">知识网络架构</span>
          <span
            className={`hidden sm:inline-block rounded-full px-2 py-0.5 text-[10.5px] font-medium ${
              darkMode ? "bg-white/10 text-zinc-300" : "bg-[#F2F7FF] text-[#3B689E]"
            }`}
          >
            {graph.stats.documentCount} 份资料 · {graph.nodes.length} 节点 · {graph.stats.edgeCount} 连线
            {wikiStatus?.compiledCount ? ` · Wiki ${wikiStatus.compiledCount}/${wikiStatus.totalTargets || 44}` : ""}
          </span>
          {folders.length > 2 && (
            <select
              value={folderFilter}
              onChange={(e) => {
                setFolderFilter(e.target.value);
                setActiveCluster(null);
                setSelectedId(null);
              }}
              className={`h-7 rounded-lg border px-2 text-[11px] font-medium focus:outline-none ${
                darkMode
                  ? "border-white/15 bg-white/10 text-zinc-100"
                  : "border-[#DCE8FA] bg-white text-[#172336]"
              }`}
            >
              {folders.map((f) => (
                <option key={f} value={f}>
                  {f}
                </option>
              ))}
            </select>
          )}
        </div>

        {/* 右：搜索 + 暗/白切换 + 参数面板 + 适配 */}
        <div className={`pointer-events-auto flex items-center gap-1.5 rounded-2xl border px-2 py-1.5 shadow-sm backdrop-blur-md ${panelClass}`}>
          <div className="relative">
            <Search className={`pointer-events-none absolute left-2.5 top-1/2 h-3.5 w-3.5 -translate-y-1/2 ${mutedText}`} />
            <input
              type="text"
              value={searchQuery}
              onChange={(e) => setSearchQuery(e.target.value)}
              placeholder="筛选节点或概念…"
              className={`h-7 w-36 sm:w-44 rounded-xl pl-8 pr-6 text-xs focus:outline-none ${
                darkMode
                  ? "bg-white/5 text-zinc-100 placeholder:text-zinc-500"
                  : "bg-[#F5F9FF] text-[#172336] placeholder:text-slate-400 border border-[#E4EEFC]"
              }`}
            />
            {searchQuery && (
              <button
                type="button"
                onClick={() => setSearchQuery("")}
                className="absolute right-2 top-1/2 -translate-y-1/2 text-slate-400 hover:text-slate-600"
              >
                <X className="h-3 w-3" />
              </button>
            )}
          </div>

          <button
            type="button"
            onClick={() => setDarkMode((v) => !v)}
            title={darkMode ? "切换纯白画廊模式" : "切换 Obsidian 暗夜图谱"}
            className={`inline-flex h-7 items-center gap-1 rounded-xl px-2 text-[11px] font-medium transition ${btnHover}`}
          >
            {darkMode ? <Sun className="h-3.5 w-3.5 text-amber-400" /> : <Moon className="h-3.5 w-3.5 text-[#5B9EF6]" />}
            <span className="hidden md:inline">{darkMode ? "纯白" : "暗夜"}</span>
          </button>

          <button
            type="button"
            onClick={() => setShowSettings((v) => !v)}
            title="图谱力学与显示设置"
            className={`inline-flex h-7 items-center gap-1 rounded-xl px-2 text-[11px] font-medium transition ${
              showSettings ? "bg-[#EFF6FF] text-[#3B82F6]" : btnHover
            }`}
          >
            <SlidersHorizontal className="h-3.5 w-3.5" />
            <span className="hidden md:inline">调节</span>
          </button>

          <button
            type="button"
            onClick={fitCanvas}
            title="适配画布"
            className={`inline-flex h-7 w-7 items-center justify-center rounded-xl transition ${btnHover}`}
          >
            <Maximize2 className="h-3.5 w-3.5" />
          </button>
        </div>
      </div>

      {/* 右上角官网同款力学与显示设置面板 */}
      {showSettings && (
        <div className={`absolute right-3 top-14 z-30 w-64 rounded-2xl border p-4 shadow-xl backdrop-blur-xl text-xs space-y-3 ${panelClass}`}>
          <div className="flex items-center justify-between font-bold">
            <span>图谱显示与物理参数</span>
            <button type="button" onClick={() => setShowSettings(false)} className={`p-1 rounded-lg ${btnHover}`}>
              <X className="w-3.5 h-3.5" />
            </button>
          </div>

          <div className="space-y-1.5">
            {[
              { label: "显示 #知识概念 节点", val: showConcepts, set: setShowConcepts },
              { label: "显示跨篇共现连线", val: showDocLinks, set: setShowDocLinks },
              { label: "显示 AI 百科双链", val: showWikiLinks, set: setShowWikiLinks },
              { label: "展开全部 PageIndex 章节", val: showAllChapters, set: setShowAllChapters },
              { label: "显示节点文字标签", val: showLabels, set: setShowLabels },
            ].map((item) => (
              <label key={item.label} className="flex items-center justify-between cursor-pointer py-0.5">
                <span className={mutedText}>{item.label}</span>
                <input
                  type="checkbox"
                  checked={item.val}
                  onChange={(e) => item.set(e.target.checked)}
                  className="accent-[#60A5FA]"
                />
              </label>
            ))}
          </div>

          <div className="space-y-2 pt-2 border-t border-slate-200/50">
            <div>
              <div className="mb-1 flex justify-between">
                <span className={mutedText}>节点斥力</span>
                <span className="font-mono text-[11px]">{repulsionScale.toFixed(1)}x</span>
              </div>
              <input
                type="range"
                min="0.5"
                max="2.0"
                step="0.1"
                value={repulsionScale}
                onChange={(e) => setRepulsionScale(parseFloat(e.target.value))}
                className="w-full accent-[#60A5FA]"
              />
            </div>
            <div>
              <div className="mb-1 flex justify-between">
                <span className={mutedText}>连线间距</span>
                <span className="font-mono text-[11px]">{linkScale.toFixed(1)}x</span>
              </div>
              <input
                type="range"
                min="0.6"
                max="1.6"
                step="0.1"
                value={linkScale}
                onChange={(e) => setLinkScale(parseFloat(e.target.value))}
                className="w-full accent-[#60A5FA]"
              />
            </div>
          </div>

          <div className="grid grid-cols-2 gap-2 pt-1">
            <button
              type="button"
              onClick={relayout}
              className="liquid-btn-ghost inline-flex h-7 items-center justify-center gap-1 rounded-xl text-[11px] font-semibold"
            >
              <RefreshCw className="w-3 h-3" />
              重新排布
            </button>
            <button
              type="button"
              onClick={fitCanvas}
              className="liquid-btn-sky inline-flex h-7 items-center justify-center gap-1 rounded-xl text-[11px] font-semibold"
            >
              <Maximize2 className="w-3 h-3" />
              适配画布
            </button>
          </div>
        </div>
      )}

      {/* 右侧官网同款点击节点详情抽屉（支持文档详情 / AI 百科词条阅读） */}
      {selectedNode && !showSettings && (
        <aside
          className={`absolute bottom-14 right-3 top-14 z-20 flex w-[310px] max-w-[calc(100%-1.5rem)] flex-col overflow-hidden rounded-2xl border shadow-xl backdrop-blur-xl ${panelClass}`}
        >
          <div className="flex items-start justify-between gap-2 p-3.5 pb-2.5 border-b border-slate-200/50">
            <div className="min-w-0">
              <div className="flex items-center gap-1.5">
                {wikiHistory.length > 0 && (
                  <button
                    type="button"
                    onClick={() => {
                      const prev = wikiHistory[wikiHistory.length - 1];
                      setWikiHistory((h) => h.slice(0, -1));
                      focusNode(prev.kind === "topic" ? `cat:${prev.name}` : `tag:${prev.name}`);
                    }}
                    className={`p-0.5 rounded ${btnHover}`}
                  >
                    <ArrowLeft className="w-3.5 h-3.5" />
                  </button>
                )}
                <span
                  className="h-2.5 w-2.5 shrink-0 rounded-full"
                  style={{ backgroundColor: darkMode ? selectedNode.colorDark : selectedNode.colorLight }}
                />
                <span className={`text-[10.5px] font-medium ${mutedText}`}>
                  {selectedNode.kind === "document"
                    ? `${selectedNode.doc?.format ?? "文档"} · ${selectedNode.cluster}`
                    : selectedNode.kind === "chapter"
                    ? `PageIndex 章节 · ${selectedNode.chapter?.pageRange ?? ""}`
                    : selectedNode.kind === "category"
                    ? "主题集群 · AI 百科"
                    : "知识概念 · AI 百科"}
                </span>
              </div>
              <h3 className="mt-1 text-xs font-bold leading-snug">{selectedNode.label}</h3>
            </div>
            <button
              type="button"
              onClick={() => {
                setSelectedId(null);
                setWikiHistory([]);
              }}
              className={`rounded-lg p-1 ${btnHover}`}
            >
              <X className="h-3.5 w-3.5" />
            </button>
          </div>

          <div className="flex-1 space-y-3 overflow-y-auto p-3.5 text-xs">
            {/* 文档或章节节点详情 */}
            {(selectedNode.kind === "document" || selectedNode.kind === "chapter") && selectedNode.doc && (
              <>
                <div className="flex flex-wrap gap-1.5">
                  {selectedNode.doc.pageCount > 0 && (
                    <span className="rounded-full bg-[#EFF6FF] text-[#3B82F6] px-2 py-0.5 text-[10.5px] font-semibold">
                      {selectedNode.doc.pageCount} 页
                    </span>
                  )}
                  {selectedNode.doc.region && (
                    <span className="rounded-full bg-slate-100 text-slate-700 px-2 py-0.5 text-[10.5px]">
                      {selectedNode.doc.region}
                    </span>
                  )}
                  {selectedNode.doc.days && (
                    <span className="rounded-full bg-slate-100 text-slate-700 px-2 py-0.5 text-[10.5px]">
                      {selectedNode.doc.days}
                    </span>
                  )}
                  <span className="rounded-full bg-slate-100 text-slate-700 px-2 py-0.5 text-[10.5px]">
                    {selectedNode.degree} 条关联
                  </span>
                </div>

                {selectedNode.kind === "chapter" && selectedNode.chapter?.summary ? (
                  <p className={`leading-relaxed text-[11.5px] ${mutedText}`}>{selectedNode.chapter.summary}</p>
                ) : selectedNode.doc.summary ? (
                  <p className={`leading-relaxed text-[11.5px] ${mutedText}`}>{selectedNode.doc.summary}</p>
                ) : null}

                <a
                  href={selectedNode.doc.fileUrl}
                  target="_blank"
                  rel="noreferrer"
                  className="liquid-btn-sky w-full inline-flex items-center justify-center gap-1.5 py-1.5 rounded-full text-[11.5px] font-semibold"
                >
                  <ExternalLink className="w-3.5 h-3.5" />
                  打开文档原件
                </a>

                {selectedNeighbors.concepts.length > 0 && (
                  <div>
                    <p className={`mb-1.5 text-[10.5px] font-semibold ${mutedText}`}>关联主题与概念节点</p>
                    <div className="flex flex-wrap gap-1">
                      {selectedNeighbors.concepts.map((c) => (
                        <button
                          key={c.id}
                          type="button"
                          onClick={() => focusNode(c.id)}
                          className="rounded-full border border-[#DCE8FA] bg-[#F5F9FF] px-2 py-0.5 text-[10.5px] text-[#2B5994] hover:border-[#60A5FA] transition"
                        >
                          {c.label}
                        </button>
                      ))}
                    </div>
                  </div>
                )}

                {selectedNeighbors.docs.length > 0 && (
                  <div>
                    <p className={`mb-1.5 text-[10.5px] font-semibold ${mutedText}`}>
                      跨篇强关联资料（{selectedNeighbors.docs.length}）
                    </p>
                    <div className="space-y-1">
                      {selectedNeighbors.docs.map((d) => (
                        <button
                          key={d.id}
                          type="button"
                          onClick={() => focusNode(d.id)}
                          className="flex w-full items-center gap-1.5 rounded-xl bg-[#F8FBFF] hover:bg-[#EFF6FF] border border-[#E8F0FC] px-2.5 py-1.5 text-left text-[11px] transition"
                        >
                          <FileText className="h-3 w-3 shrink-0 text-[#60A5FA]" />
                          <span className="truncate">{d.label}</span>
                        </button>
                      ))}
                    </div>
                  </div>
                )}

                {selectedNode.doc.tree && selectedNode.doc.tree.length > 0 && (
                  <div>
                    <p className={`mb-1.5 flex items-center gap-1 text-[10.5px] font-semibold ${mutedText}`}>
                      <Layers className="w-3 h-3" />
                      PageIndex 目录树（{selectedNode.doc.tree.length}）
                    </p>
                    <div className="space-y-1">
                      {selectedNode.doc.tree.slice(0, 8).map((ch) => (
                        <div
                          key={ch.id}
                          className="rounded-lg bg-[#F9FBFF] border border-[#ECF2FC] px-2.5 py-1 text-[10.5px] flex items-center justify-between gap-2"
                        >
                          <span className="truncate">{ch.title}</span>
                          {ch.pageRange && <span className="text-[9.5px] font-mono text-slate-400 shrink-0">{ch.pageRange}</span>}
                        </div>
                      ))}
                    </div>
                  </div>
                )}
              </>
            )}

            {/* 主题集群 / 知识概念节点：展示真实 LLM Wiki 词条 + 关联文档 */}
            {(selectedNode.kind === "category" || selectedNode.kind === "concept") && (
              <>
                <div className="flex items-center gap-1.5 text-[10.5px]">
                  <span className="inline-flex items-center gap-1 rounded-full bg-[#EFF6FF] text-[#3B82F6] px-2 py-0.5 font-semibold">
                    <BookOpen className="w-3 h-3" />
                    {selectedNode.wikiCompiled ? `AI 百科 v${selectedNode.wikiRevision || 1}` : "知识节点"}
                  </span>
                  <span className="rounded-full bg-slate-100 text-slate-600 px-2 py-0.5">
                    关联 {selectedNode.linkedDocIds.length} 份资料
                  </span>
                </div>

                {wikiLoading ? (
                  <div className="flex items-center gap-2 py-4 text-[11px] text-slate-400">
                    <Loader2 className="w-3.5 h-3.5 animate-spin text-[#60A5FA]" />
                    正在读取智学 AI 百科词条…
                  </div>
                ) : wikiMarkdown ? (
                  <div className="prose-study text-[11.5px] leading-relaxed [&_h1]:text-xs [&_h2]:text-xs [&_h2]:mt-2 [&_p]:mb-1.5">
                    <ReactMarkdown remarkPlugins={[remarkGfm]}>{wikiMarkdown.slice(0, 1400)}</ReactMarkdown>
                  </div>
                ) : null}

                {selectedNeighbors.docs.length > 0 && (
                  <div className="pt-2 border-t border-slate-200/50">
                    <p className={`mb-1.5 text-[10.5px] font-semibold ${mutedText}`}>
                      直连资料（{selectedNeighbors.docs.length}）
                    </p>
                    <div className="space-y-1">
                      {selectedNeighbors.docs.slice(0, 8).map((d) => (
                        <button
                          key={d.id}
                          type="button"
                          onClick={() => focusNode(d.id)}
                          className="flex w-full items-center gap-1.5 rounded-xl bg-[#F8FBFF] hover:bg-[#EFF6FF] border border-[#E8F0FC] px-2.5 py-1.5 text-left text-[11px] transition"
                        >
                          <FileText className="h-3 w-3 shrink-0 text-[#60A5FA]" />
                          <span className="truncate">{d.label}</span>
                        </button>
                      ))}
                    </div>
                  </div>
                )}
              </>
            )}
          </div>
        </aside>
      )}

      {/* 底部官网同款集群胶囊筛选条 */}
      <div className="pointer-events-none absolute inset-x-0 bottom-0 z-20 flex items-center justify-between gap-2 p-3">
        <div
          className={`pointer-events-auto flex items-center gap-1.5 overflow-x-auto no-scrollbar rounded-2xl border px-2.5 py-1.5 shadow-sm backdrop-blur-md max-w-full ${panelClass}`}
        >
          <button
            type="button"
            onClick={() => {
              setActiveCluster(null);
              onClusterChange?.("全部");
            }}
            className={`shrink-0 rounded-full px-2.5 py-0.5 text-[11px] font-semibold transition ${
              !activeCluster ? "liquid-btn-sky" : btnHover
            }`}
          >
            全部 ({graph.stats.documentCount})
          </button>
          {graph.clusters.map((cl) => {
            const isSel = activeCluster === cl.name;
            return (
              <button
                key={cl.name}
                type="button"
                onClick={() => {
                  const next = isSel ? null : cl.name;
                  setActiveCluster(next);
                  onClusterChange?.(next || "全部");
                }}
                className={`shrink-0 inline-flex items-center gap-1.5 rounded-full px-2.5 py-0.5 text-[11px] font-medium border transition ${
                  isSel
                    ? "bg-[#EFF6FF] border-[#7AB8FA] text-[#1D4ED8] font-bold"
                    : darkMode
                    ? "border-white/10 text-zinc-300 hover:bg-white/10"
                    : "border-transparent text-slate-600 hover:bg-[#F5F9FF]"
                }`}
              >
                <span
                  className="h-2 w-2 rounded-full"
                  style={{ backgroundColor: darkMode ? cl.colorDark : cl.colorLight }}
                />
                <span>
                  {cl.name} ({cl.count})
                </span>
              </button>
            );
          })}
        </div>

        <div className={`hidden xl:block pointer-events-none rounded-full border px-2.5 py-1 text-[10px] backdrop-blur-md ${panelClass} ${mutedText}`}>
          拖拽节点弹性牵引 · 单击查看百科/展开章节 · 双击直达原件 · 滚轮缩放
        </div>
      </div>
    </div>
  );
}

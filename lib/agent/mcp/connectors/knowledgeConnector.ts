import { KnowledgeEntry } from "@/types/project";
import {
  fetchRagDocuments,
  fetchRagPreview,
  fetchRagWikiPage,
  fetchRagWikiStatus,
  RagClientConfig,
  RagDocument,
  resolveRagBaseUrl,
} from "@/lib/rag/client";
import {
  ConnectorRuntimeConfig,
  KnowledgeConnector,
  KnowledgeSearchHit,
  SearchKnowledgeParams,
} from "./types";

function mapCategoryToKnowledgeType(doc: RagDocument): KnowledgeEntry["type"] {
  if (/安全|法治/.test(`${doc.title} ${doc.category} ${doc.summary}`)) return "安全规范";
  if (/课标|课程/.test(`${doc.title} ${doc.summary}`)) return "课程案例";
  if (/手册/.test(`${doc.title} ${doc.category}`)) return "课程案例";
  if (doc.region) return "历史方案";
  return "目的地资料";
}

function inferGradesFromAudience(audience: string, title: string): string[] {
  const hay = `${audience} ${title}`;
  const grades: string[] = [];
  if (/小学/.test(hay)) grades.push("小学");
  if (/初中|初一|初二|初三|中学/.test(hay)) grades.push("初中");
  if (/高中|高一|高二|高三|高级中学/.test(hay)) grades.push("高中");
  return grades.length > 0 ? grades : ["全学段"];
}

/**
 * 真实研学知识库连接器（直连 https://rag.dntai.online PageIndex + LLM Wiki，零 Mock 假数据）
 */
export class RealRagKnowledgeConnector implements KnowledgeConnector {
  private ragCfg: RagClientConfig;
  private authUser?: { username: string; role: "admin" | "user" };

  constructor(cfg?: RagClientConfig, authUser?: { username: string; role: "admin" | "user" }) {
    this.ragCfg = cfg || {};
    this.authUser = authUser;
  }

  async search(params: SearchKnowledgeParams): Promise<KnowledgeSearchHit[]> {
    // 研学智库为机构私有知识资产：仅 admin 角色可检索，注册/匿名用户返回空结果
    if (this.authUser?.role !== "admin") return [];

    const baseUrl = resolveRagBaseUrl(this.ragCfg);
    const topK = Math.max(1, params.topK || 5);
    const q = (params.query || "").trim().toLowerCase();
    const tokens = Array.from(
      new Set(
        q
          .split(/[\s,，、/·—-]+/)
          .map((t) => t.trim())
          .filter((t) => t.length >= 2)
      )
    );

    const [docsResp, wikiStatus] = await Promise.all([
      fetchRagDocuments(this.ragCfg),
      fetchRagWikiStatus(this.ragCfg).catch(() => null),
    ]);

    const docs = docsResp.documents || [];
    const scoredDocs = docs.map((doc) => {
      let score = 0.25;
      const titleLow = doc.title.toLowerCase();
      const catLow = (doc.category || "").toLowerCase();
      const regionLow = (doc.region || "").toLowerCase();
      const summaryLow = (doc.summary || "").toLowerCase();
      const tagsLow = (doc.tags || []).join(" ").toLowerCase();
      const treeText = (doc.tree || [])
        .map((n) => `${n.title} ${n.summary}`)
        .join(" ")
        .toLowerCase();

      const matchedNodes: Array<{ title: string; pageRange: string; summary: string; hits: number }> = [];
      for (const node of doc.tree || []) {
        const nodeHay = `${node.title} ${node.summary}`.toLowerCase();
        let hits = 0;
        for (const tok of tokens) {
          if (nodeHay.includes(tok)) hits += 1;
        }
        if (hits > 0) {
          matchedNodes.push({
            title: node.title,
            pageRange: node.pageRange,
            summary: node.summary,
            hits,
          });
        }
      }

      for (const tok of tokens) {
        if (titleLow.includes(tok)) score += 0.35;
        if (regionLow.includes(tok)) score += 0.32;
        if (catLow.includes(tok)) score += 0.24;
        if (tagsLow.includes(tok)) score += 0.22;
        if (summaryLow.includes(tok)) score += 0.16;
        if (treeText.includes(tok)) score += 0.14;
      }

      if (params.grade) {
        const grades = inferGradesFromAudience(doc.audience || "", doc.title);
        if (grades.some((g) => params.grade!.includes(g) || g.includes(params.grade!))) {
          score += 0.15;
        }
      }

      if (params.type && params.type !== "全部") {
        const mapped = mapCategoryToKnowledgeType(doc);
        if (mapped === params.type) score += 0.12;
      }

      matchedNodes.sort((a, b) => b.hits - a.hits);

      return { doc, score: Math.min(0.99, Number(score.toFixed(2))), matchedNodes };
    });

    scoredDocs.sort((a, b) => b.score - a.score);
    const pickedDocs = scoredDocs.slice(0, Math.min(topK, 4));

    // 对排名前 2 的真实命中文档补充 /api/preview 关键页正文摘要（不阻塞、带容错）
    const enrichedHits: KnowledgeSearchHit[] = await Promise.all(
      pickedDocs.map(async ({ doc, score, matchedNodes }, idx) => {
        const keyNodes =
          matchedNodes.length > 0
            ? matchedNodes.slice(0, 4)
            : (doc.tree || []).slice(0, 4).map((n) => ({
                title: n.title,
                pageRange: n.pageRange,
                summary: n.summary,
                hits: 0,
              }));

        const treeExcerpt = keyNodes
          .map((n) => `- [${n.pageRange}] ${n.title}：${n.summary}`)
          .join("\n");

        let previewSnippet = "";
        if (idx < 2) {
          try {
            const preview = await fetchRagPreview(doc.relativePath, {
              ...this.ragCfg,
              timeoutMs: 6000,
            });
            const targetPage = keyNodes[0]?.pageRange?.match(/P(\d+)/i)?.[1];
            const preferredSection =
              (targetPage
                ? preview.sections.find((s) => s.pageNumber === parseInt(targetPage, 10))
                : null) ||
              preview.sections.find((s) => (s.text || "").trim().length > 60) ||
              preview.sections[0];
            if (preferredSection?.text) {
              previewSnippet = `\n【正文节选（${preferredSection.label}）】${preferredSection.text
                .replace(/\s+/g, " ")
                .trim()
                .slice(0, 260)}`;
            }
          } catch {
            // 预览超时时优雅降级为 PageIndex 目录树摘要
          }
        }

        const metaBits = [
          doc.format,
          `${doc.pageCount}页`,
          doc.category,
          doc.region,
          doc.days,
          doc.audience,
        ]
          .filter(Boolean)
          .join(" · ");

        const content = [
          `【资料概况】${metaBits}`,
          doc.summary ? `【核心摘要】${doc.summary}` : "",
          treeExcerpt ? `【PageIndex 章节定位】\n${treeExcerpt}` : "",
          previewSnippet,
        ]
          .filter(Boolean)
          .join("\n");

        return {
          id: `rag_doc_${doc.id}`,
          title: doc.title,
          type: mapCategoryToKnowledgeType(doc),
          grades: inferGradesFromAudience(doc.audience || "", doc.title),
          tags: Array.from(new Set([doc.category, doc.format, ...(doc.tags || [])].filter(Boolean))),
          content,
          source: `研学智库 (${baseUrl}) · ${doc.filename}`,
          metadata: {
            ragDocId: doc.id,
            relativePath: doc.relativePath,
            format: doc.format,
            pageCount: doc.pageCount,
            category: doc.category,
            region: doc.region,
            days: doc.days,
            fileUrl: `${baseUrl}${doc.fileUrl}`,
          },
          score,
        };
      })
    );

    // 若命中高相关 LLM Wiki 主题页，追加 1 条结构化 Wiki 综述
    if (wikiStatus?.pages?.length && enrichedHits.length < topK) {
      const matchedWiki = wikiStatus.pages
        .filter((p) => p.exists)
        .map((p) => {
          const nameLow = p.name.toLowerCase();
          let s = 0;
          for (const tok of tokens) {
            if (nameLow.includes(tok) || tok.includes(nameLow)) s += 1;
          }
          if (p.kind === "topic" && s > 0) s += 0.5;
          return { p, s };
        })
        .filter((x) => x.s > 0)
        .sort((a, b) => b.s - a.s)[0];

      if (matchedWiki) {
        const wikiDetail = await fetchRagWikiPage(matchedWiki.p.kind, matchedWiki.p.name, this.ragCfg);
        if (wikiDetail?.markdown) {
          enrichedHits.push({
            id: `rag_wiki_${matchedWiki.p.key}`,
            title: `研学智库 Wiki：${matchedWiki.p.name}`,
            type: "课程案例",
            grades: ["全学段"],
            tags: ["LLM Wiki", matchedWiki.p.kind, matchedWiki.p.name],
            content: wikiDetail.markdown.trim().slice(0, 700),
            source: `研学智库 LLM Wiki (${baseUrl}) · ${wikiDetail.filePath || matchedWiki.p.key}`,
            metadata: { wikiKey: matchedWiki.p.key, docCount: matchedWiki.p.docCount },
            score: 0.88,
          });
        }
      }
    }

    return enrichedHits.slice(0, topK);
  }
}

export function getKnowledgeConnector(config?: ConnectorRuntimeConfig): KnowledgeConnector {
  return new RealRagKnowledgeConnector(
    {
      baseUrl: config?.ragBaseUrl || config?.kbApiBase || undefined,
      apiToken: config?.ragApiToken || config?.apiToken || undefined,
    },
    config?.authUser
  );
}

import { NextRequest, NextResponse } from "next/server";
import { AppSettings, MemoryItem, Project } from "@/types/project";
import { generatePlanChecklist } from "@/lib/agent/planner";
import { runPlanningReAct, runResourceMatchingReAct } from "@/lib/agent/reasoning";
import {
  buildEmptyProposalSections,
  combineSectionsMarkdown,
  generateHandbookDocument,
  generateProposalSection,
  refineProposalSection,
} from "@/lib/agent/generator";
import {
  applyAutoFixForIssue,
  buildLightReflectionLog,
  generateFullReviewReport,
} from "@/lib/agent/reflection";
import { PROPOSAL_SECTIONS } from "@/lib/agent/prompts";

export const runtime = "nodejs";

export async function POST(req: NextRequest) {
  try {
    const body = (await req.json()) as {
      stepAction:
        | "generate_plan"
        | "match_resources"
        | "generate_proposal_section"
        | "refine_proposal_section"
        | "generate_handbook"
        | "run_light_reflection"
        | "run_review"
        | "auto_fix";
      project: Project;
      settings: AppSettings;
      longTermMemories?: MemoryItem[];
      payload?: Record<string, unknown>;
    };

    const { stepAction, project, settings, payload } = body;
    const llmCfg = {
      baseUrl: settings?.baseUrl,
      apiKey: settings?.apiKey,
      model: settings?.model,
      fallbackBaseUrl: settings?.fallbackBaseUrl,
      fallbackApiKey: settings?.fallbackApiKey,
      fallbackModel: settings?.fallbackModel,
    };
    const connectorCfg = {
      dataSource: settings?.dataSource,
      supplierApiBase: settings?.supplierApiBase,
      kbApiBase: settings?.kbApiBase,
      apiToken: settings?.apiToken,
      ragBaseUrl: settings?.ragBaseUrl,
      ragApiToken: settings?.ragApiToken,
      qweatherApiHost: settings?.qweatherApiHost,
      qweatherApiKey: settings?.qweatherApiKey,
      amapApiKey: settings?.amapApiKey,
    };

    if (stepAction === "generate_plan") {
      const reactOut = await runPlanningReAct({
        form: project.form,
        connectorConfig: connectorCfg,
        llmConfig: llmCfg,
      });

      const plan = await generatePlanChecklist({
        form: project.form,
        kbSnippets: reactOut.kbSnippets,
        longTermMemory: JSON.stringify(body.longTermMemories || []),
        userDirectives: project.userDirectives,
        config: llmCfg,
      });

      const tempProj: Project = { ...project, plan };
      const reflectionLog = buildLightReflectionLog(2, "Step2 规划清单", tempProj, settings);

      return NextResponse.json({
        plan,
        trace: reactOut.trace,
        toolLogs: reactOut.toolLogs,
        reflectionLog,
      });
    }

    if (stepAction === "match_resources") {
      const matchOut = await runResourceMatchingReAct({
        form: project.form,
        plan: project.plan,
        connectorConfig: connectorCfg,
        llmConfig: llmCfg,
      });

      // 用户已填价值保留：重建预算时，同类别行中用户手工/对话填写过的单价与数量不被冲掉
      let mergedBudget = matchOut.budget;
      const oldItems = project.budget?.items || [];
      const userTouched = oldItems.filter((it) => it.unitPrice > 0);
      if (userTouched.length > 0) {
        const items = mergedBudget.items.map((newIt) => {
          const old = userTouched.find((o) => o.category === newIt.category);
          if (!old) return newIt;
          const quantity = old.quantity !== newIt.quantity && old.quantity > 0 ? old.quantity : newIt.quantity;
          return {
            ...newIt,
            unitPrice: old.unitPrice,
            quantity,
            subtotal: Math.round(old.unitPrice * quantity),
            priceSource: old.priceSource,
            note: old.note && !/待填实际单价/.test(old.note) ? old.note : newIt.note,
          };
        });
        const total = items.reduce((s, i) => s + i.subtotal, 0);
        const headcount = Math.max(1, project.form.studentCount || 1);
        mergedBudget = {
          ...mergedBudget,
          items,
          total,
          perPerson: Math.round(total / headcount),
          diff: total > 0 && mergedBudget.userBudgetTotal > 0 ? total - mergedBudget.userBudgetTotal : 0,
          suggestions: [],
        };
      }

      const tempProj: Project = {
        ...project,
        resources: matchOut.resources,
        budget: mergedBudget,
      };
      const reflectionLog = buildLightReflectionLog(3, "Step3 资源与预算", tempProj, settings);

      return NextResponse.json({
        resources: matchOut.resources,
        budget: mergedBudget,
        supplierCount: matchOut.supplierCount,
        trace: matchOut.trace,
        toolLogs: matchOut.toolLogs,
        reflectionLog,
      });
    }

    if (stepAction === "generate_proposal_section") {
      const sectionKey = String(payload?.sectionKey || "overview");
      const content = await generateProposalSection({
        sectionKey,
        project,
        settings,
        config: llmCfg,
      });
      return NextResponse.json({ sectionKey, content });
    }

    if (stepAction === "refine_proposal_section") {
      const sectionKey = String(payload?.sectionKey || "overview");
      const sectionTitle = String(payload?.sectionTitle || "章节");
      const currentContent = String(payload?.currentContent || "");
      const mode = (payload?.mode as "rewrite" | "expand" | "condense" | "custom") || "rewrite";
      const customInstruction = payload?.customInstruction ? String(payload.customInstruction) : undefined;

      const content = await refineProposalSection({
        sectionTitle,
        currentContent,
        mode,
        customInstruction,
        project,
        config: llmCfg,
      });
      return NextResponse.json({ sectionKey, content });
    }

    if (stepAction === "run_light_reflection") {
      const stepNum = (Number(payload?.step) || 4) as 2 | 3 | 4;
      const label = String(payload?.label || `Step${stepNum} 产物`);
      const reflectionLog = buildLightReflectionLog(stepNum, label, project, settings);
      return NextResponse.json({ reflectionLog });
    }

    if (stepAction === "generate_handbook") {
      const version = (payload?.version as "student" | "teacher") || "student";
      const doc = await generateHandbookDocument({
        version,
        project,
        settings,
        config: llmCfg,
      });
      return NextResponse.json({ version, doc });
    }

    if (stepAction === "run_review") {
      const review = await generateFullReviewReport({
        project,
        settings,
        config: llmCfg,
      });
      const reflectionLog = {
        id: `refl_${Date.now()}`,
        step: 6 as const,
        artifactType: "Step6 全套交付质检",
        score: review.score,
        passed: review.passed,
        summary: review.summary,
        issues: review.issues,
        timestamp: review.checkedAt,
      };
      return NextResponse.json({ review, reflectionLog });
    }

    if (stepAction === "auto_fix") {
      const issueId = String(payload?.issueId || "");
      const currentRetry = project.review?.retryCount || 0;
      if (currentRetry >= 2) {
        return NextResponse.json(
          { error: "已达到自动定向修复最大重试轮次（2轮），建议人工微调对应板块。" },
          { status: 400 }
        );
      }

      const { updatedProject, fixNote } = await applyAutoFixForIssue({
        project,
        issueId,
        settings,
        generateAllProposalFn: async (proj) => {
          const sections = buildEmptyProposalSections();
          for (let i = 0; i < PROPOSAL_SECTIONS.length; i++) {
            const meta = PROPOSAL_SECTIONS[i];
            const secContent = await generateProposalSection({
              sectionKey: meta.key,
              project: proj,
              settings,
              config: llmCfg,
            });
            sections[i] = {
              ...sections[i],
              content: secContent,
              status: "done",
              updatedAt: new Date().toISOString(),
            };
          }
          const title = `${proj.name}实施方案`;
          return {
            ...proj,
            proposal: {
              title,
              sections,
              fullMarkdown: combineSectionsMarkdown(title, sections),
              isStale: false,
              affectedSectionKeys: [],
              updatedAt: new Date().toISOString(),
            },
          };
        },
      });

      const newReview = await generateFullReviewReport({
        project: updatedProject,
        settings,
        config: llmCfg,
      });
      newReview.retryCount = currentRetry + 1;
      updatedProject.review = newReview;

      const reflectionLog = {
        id: `refl_fix_${Date.now()}`,
        step: 6 as const,
        artifactType: `定向修复复检（第${newReview.retryCount}轮）`,
        score: newReview.score,
        passed: newReview.passed,
        summary: `${fixNote} 复检得分：${newReview.score}/100。`,
        issues: newReview.issues,
        timestamp: newReview.checkedAt,
      };

      return NextResponse.json({
        updatedProject,
        review: newReview,
        fixNote,
        reflectionLog,
      });
    }

    return NextResponse.json({ error: `未知 stepAction: ${stepAction}` }, { status: 400 });
  } catch (err: unknown) {
    const message = err instanceof Error ? err.message : "步骤执行异常";
    return NextResponse.json({ error: message }, { status: 500 });
  }
}

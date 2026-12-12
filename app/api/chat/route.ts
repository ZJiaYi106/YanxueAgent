import { NextRequest } from "next/server";
import {
  AppSettings,
  ChatActionButton,
  MemoryItem,
  Project,
  ToolCallLog,
  effectiveTheme,
  isTeacherFreeMeal,
  isTeacherFreeTicket,
  normalizeTeacherFreePolicy,
} from "@/types/project";
import { ActiveStageContext } from "@/types/workbuddy";
import { analyzeUserIntake } from "@/lib/agent/intake";
import { applyPlanModificationWithLLM, answerPendingQuestionsWithLLM, applyPendingQuestionAnswers } from "@/lib/agent/planner";
import { requireUser, isAdminUser } from "@/lib/auth/currentUser";
import { loadSuppliersForUser } from "@/lib/suppliers/store";
import { getInitializedToolRegistry } from "@/lib/agent/tools";
import { serializeWorkingMemory } from "@/lib/agent/memory";
import { renderPrompt, SYSTEM_PROMPT } from "@/lib/agent/prompts";
import { z } from "zod";
import { callLLMJson, callLLMText, resolveLLMConfig } from "@/lib/agent/llm";
import { DEFAULT_PROPOSAL_PPT_RULE_SUMMARY } from "@/lib/workbuddy/proposalPptStructure";
import { isWholeSlideUndo, routeChatIntentWithLLM } from "@/lib/agent/intentRouter";
import { matchPriceQuotesToItems, quoteMatchesItemCategory } from "@/lib/agent/priceQuotes";
import { buildChatWritePlan, diffExportPrefs, ExtractionLike } from "@/lib/agent/chatWrites";
import { fetchRagDocuments, isHandbookDoc } from "@/lib/rag/client";
import { applyPptxSlideStyleEdit } from "@/lib/workbuddy/pptxStyleEditor";
import { regenerateMultiplePptxSlideImages } from "@/lib/workbuddy/pptxImageEditor";
import { deletePptxSlidesFromProject, restoreLatestDeletedSlides } from "@/lib/workbuddy/pptxSlideDeleter";
import { editMultiplePptxSlides } from "@/lib/workbuddy/pptxSlideEditor";
import {
  restoreSlideFromBackup,
  surgicalEditMultiplePptxSlides,
} from "@/lib/workbuddy/pptxXmlSurgicalEditor";
import { invalidateWorkBuddySnapshotCache } from "@/lib/workbuddy/bridge";

export const runtime = "nodejs";


/** 对比规划清单前后版本，产出人类可读的真实变更清单——回复只能从这里取素材 */
function diffPlansForReply(before: import("@/types/project").PlanChecklist, after: import("@/types/project").PlanChecklist): string[] {
  const diffs: string[] = [];
  // 行程框架：逐天比对
  for (const day of after.itinerary) {
    const prev = before.itinerary.find((d) => d.day === day.day);
    if (!prev) {
      diffs.push(`新增第 ${day.day} 天行程（${day.theme}）`);
      continue;
    }
    const changed: string[] = [];
    if (prev.morning !== day.morning) changed.push("上午");
    if (prev.afternoon !== day.afternoon) changed.push("下午");
    if (prev.evening !== day.evening) changed.push("晚上");
    if (prev.theme !== day.theme) changed.push("主题");
    if (changed.length > 0) diffs.push(`第 ${day.day} 天行程：${changed.join("、")}已更新`);
  }
  if (after.itinerary.length < before.itinerary.length) {
    diffs.push(`行程从 ${before.itinerary.length} 天调整为 ${after.itinerary.length} 天`);
  }
  // 三维目标
  const objBefore = before.objectives.map((o) => o.content).join("‖");
  const objAfter = after.objectives.map((o) => o.content).join("‖");
  if (objBefore !== objAfter) diffs.push("三维研学目标已更新");
  // 课程模块 / 资源需求 / 风险
  if (JSON.stringify(before.courseModules.map((c) => [c.name, c.format, c.output])) !== JSON.stringify(after.courseModules.map((c) => [c.name, c.format, c.output]))) {
    diffs.push("课程模块设计已更新");
  }
  // 采购资源需求清单：逐类对比产出精确变更描述
  for (const res of after.resourceNeeds) {
    const prev = before.resourceNeeds.find((r) => r.category === res.category);
    if (!prev) {
      diffs.push(`新增采购资源「${res.category}」：${res.requirement.slice(0, 60)}`);
    } else if (prev.requirement !== res.requirement || prev.quantity !== res.quantity || prev.priority !== res.priority) {
      diffs.push(`采购资源「${res.category}」已更新：${res.requirement.slice(0, 60)}${res.requirement.length > 60 ? "…" : ""}`);
    }
  }
  for (const prev of before.resourceNeeds) {
    if (!after.resourceNeeds.some((r) => r.category === prev.category)) {
      diffs.push(`已移除采购资源「${prev.category}」`);
    }
  }
  if (JSON.stringify(before.risks.map((r) => [r.type, r.description])) !== JSON.stringify(after.risks.map((r) => [r.type, r.description]))) {
    diffs.push("风险预案已更新");
  }
  // 概要
  if (before.summary.title !== after.summary.title || before.summary.positioning !== after.summary.positioning) {
    diffs.push("项目定位与概要已更新");
  }
  // 校方确认事项：新录入答复的逐条列出
  for (const q of after.pendingQuestions) {
    const prevQ = before.pendingQuestions.find((x) => x.id === q.id || x.question === q.question);
    const wasAnswered = Boolean(prevQ && prevQ.answer);
    if (q.answer && !wasAnswered) {
      diffs.push(`校方确认事项「${q.question.slice(0, 24)}${q.question.length > 24 ? "…" : ""}」→ 已录入答复「${q.answer.slice(0, 30)}${q.answer.length > 30 ? "…" : ""}」并勾选确认`);
    } else if (q.answer && prevQ && prevQ.answer !== q.answer) {
      diffs.push(`校方确认事项「${q.question.slice(0, 24)}${q.question.length > 24 ? "…" : ""}」的答复已更新为「${q.answer.slice(0, 30)}${q.answer.length > 30 ? "…" : ""}」`);
    }
  }
  return diffs;
}

function inferPptxKindFromFileName(fileName: string | null | undefined): "handbook" | "proposal" | null {
  if (!fileName) return null;
  return /(手册|handbook)/i.test(fileName) ? "handbook" : "proposal";
}

export async function POST(req: NextRequest) {
  try {
    const { user, unauthorized } = await requireUser(req);
    if (unauthorized) return unauthorized;
    const knowledgeRestricted = !isAdminUser(user);
    const body = (await req.json()) as {
      message: string;
      project: Project;
      settings: AppSettings;
      longTermMemories?: MemoryItem[];
      images?: string[];
      activeStage?: ActiveStageContext | null;
    };

    const userMessage = (body.message || "").trim();
    // 展播厅实时聚焦页上下文（单页放映当前页 / 平铺滚动可见面积占比最大页）
    const rawStage = body.activeStage;
    const activeStage: ActiveStageContext | null =
      rawStage &&
      typeof rawStage === "object" &&
      typeof rawStage.fileName === "string" &&
      rawStage.fileName.trim() &&
      typeof rawStage.slideNumber === "number" &&
      Number.isFinite(rawStage.slideNumber) &&
      rawStage.slideNumber >= 1
        ? {
            fileName: rawStage.fileName.trim(),
            kind: rawStage.kind === "handbook" ? "handbook" : "proposal",
            slideNumber: Math.round(rawStage.slideNumber),
            totalSlides: Math.max(1, Math.round(Number(rawStage.totalSlides) || 1)),
            viewMode: rawStage.viewMode === "list" ? "list" : "slide",
            visibleRatio: Math.max(0, Math.min(1, Number(rawStage.visibleRatio) || 1)),
            slideTitle: typeof rawStage.slideTitle === "string" ? rawStage.slideTitle.slice(0, 80) : undefined,
          }
        : null;
    const preferredFileName = activeStage?.fileName || null;
    // 多模态图片输入：data URL 数组，最多 4 张、单张≤2.5MB（base64 后）
    const images: string[] = Array.isArray(body.images)
      ? (body.images as unknown[])
          .filter((u): u is string => typeof u === "string" && u.startsWith("data:image/") && u.length < 3_500_000)
          .slice(0, 4)
      : [];
    const project: Project = {
      ...body.project,
      form: normalizeTeacherFreePolicy(body.project.form),
    };
    const settings = body.settings;
    const toolLogs: ToolCallLog[] = [];
    const registry = getInitializedToolRegistry();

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
      // 数据隔离身份由服务端会话注入，客户端传入的 settings 无权影响
      authUser: { username: user.username, role: user.role },
    };

    // 提取真实有效的历史对话上下文（过滤掉前端刚插入的空助手占位消息）
    const recentMessages = (project.messages || [])
      .filter((m) => (m.role === "user" || m.role === "assistant") && m.content?.trim())
      .slice(-10);

    let replyText = "";
    let action: string = "none";
    let extractedFields: Record<string, unknown> | null = null;
    let priceQuotes: Array<{ category: string; unitPrice: number }> = [];
    let quantityAdjustments: Array<{ category: string; quantity: number; unit?: string | null }> = [];
    let supplierDirectives: Array<{ category: string; supplierName: string }> = [];
    let supplierSelections: Array<Record<string, unknown>> = [];
    let exportPrefsPatch: Record<string, unknown> | null = null;
    let ragReferenceIds: { proposal: string[]; handbook: string[] } | null = null;
    let missingRequired: string[] = project.missingFields || [];
    let updatedPlan = null;
    let updatedExportPreferences: Record<string, unknown> | null = null;
    let addedDirective: string | null = null;
    let actionButtons: ChatActionButton[] = [];
    let targetSlideIndex: number | null = null;
    let targetFileName: string | null = null;
    let targetPptxKind: "handbook" | "proposal" | null = null;

    // ==================== 统一大模型语义意图路由（LLM-first Semantic Router） ====================
    // 告别脆弱的关键词死匹配：由大模型直接结合用户大意、多轮指代（“再浅一点”“剩下的也改了”“确认”）、
    // 语音错别字纠偏以及当前真实 PPT 每页大纲，一步推断应执行的真实工具与精准参数！
    const { intent: routed } = await routeChatIntentWithLLM({
      userMessage,
      recentMessages,
      project,
      llmConfig: llmCfg,
      images,
      activeStage,
    });
    const effectiveInstruction = (routed.normalizedInstruction || userMessage).trim();

    if (routed.action === "pptx_clarify") {
      replyText = "页码超出范围或操作对象不明确，未修改文件。请指定有效页码和操作，例如“删除第2页”或“删除第2页的标题”。";
    } else if (routed.action === "pptx_undo") {
      try {
        const targetIdx = routed.slideIndices?.[0] ?? activeStage?.slideNumber ?? -1;
        const wantsUndoDeletion = isWholeSlideUndo(userMessage);
        let restoredDeletion: Awaited<ReturnType<typeof restoreLatestDeletedSlides>> | null = null;
        if (wantsUndoDeletion) {
          restoredDeletion = await restoreLatestDeletedSlides({
            project, hintText: effectiveInstruction, preferredFileName, expectedPages: routed.slideIndices,
          });
        }

        if (restoredDeletion) {
          invalidateWorkBuddySnapshotCache();
          action = "refresh_workbuddy_artifacts";
          targetSlideIndex = restoredDeletion.restoredSlideIndices[0] ?? 1;
          targetFileName = restoredDeletion.fileName;
          targetPptxKind = inferPptxKindFromFileName(restoredDeletion.fileName);
          const pageLabels = restoredDeletion.restoredSlideIndices.map((n) => `第 ${n} 页`).join("、");
          replyText = `✅ 已撤销最近一次整页删除，\`${restoredDeletion.fileName}\` 中的 **${pageLabels}** 已恢复（恢复后共 ${restoredDeletion.totalSlides} 页）。右侧演播舞台正在自动刷新。`;
        } else {
          const restored = await restoreSlideFromBackup({
            project,
            slideNumber: targetIdx,
            hintText: effectiveInstruction,
            preferredFileName,
          });
          invalidateWorkBuddySnapshotCache();
          action = "refresh_workbuddy_artifacts";
          targetSlideIndex = restored.slideIndex;
          targetFileName = restored.fileName;
          targetPptxKind = inferPptxKindFromFileName(restored.fileName);
          replyText = `✅ 已将 \`${restored.fileName}\` **第 ${restored.slideIndex} 页** 无损恢复至修改前的原版快照（备份时间：${new Date(restored.restoredFrom).toLocaleTimeString("zh-CN")}）！右侧演播舞台正在自动刷新并切至第 ${restored.slideIndex} 页。`;
        }
      } catch (err: unknown) {
        const errMsg = err instanceof Error ? err.message : "恢复备份快照失败";
        replyText = `⚠️ 撤销恢复未成功：${errMsg}`;
      }
    } else if (routed.action === "pptx_slide_delete" && routed.slideIndices?.length) {
      try {
        const deleted = await deletePptxSlidesFromProject({
          project,
          slideNumbers: routed.slideIndices,
          hintText: effectiveInstruction,
          preferredFileName,
        });
        invalidateWorkBuddySnapshotCache();
        action = "refresh_workbuddy_artifacts";
        targetFileName = deleted.fileName;
        targetPptxKind = inferPptxKindFromFileName(deleted.fileName);
        const firstDeleted = deleted.deletedSlideIndices[0] || 1;
        targetSlideIndex = Math.max(1, Math.min(firstDeleted, deleted.remainingSlides));
        const pageLabels = deleted.deletedSlideIndices.map((n) => `第 ${n} 页`).join("、");
        replyText = `✅ 已从 \`${deleted.fileName}\` 中**真正删除 ${pageLabels}**（原 ${deleted.deletedSlideIndices.length + deleted.remainingSlides} 页 → 现 ${deleted.remainingSlides} 页）。这不是隐藏或清空页面，而是已从 PPT 放映序列中移除；后续页码已自动顺延。右侧演播舞台正在刷新。`;
      } catch (err: unknown) {
        const errMsg = err instanceof Error ? err.message : "删除整页幻灯片失败";
        replyText = `⚠️ 删除整页未成功：${errMsg}`;
      }
    } else if (routed.action === "pptx_surgical_edit" && routed.slideIndices?.length) {
      try {
        const patchedList = await surgicalEditMultiplePptxSlides({
          project,
          slideNumbers: routed.slideIndices,
          instruction: effectiveInstruction,
          recentMessages,
          llmConfig: llmCfg,
          images,
          preferredFileName,
        });
        invalidateWorkBuddySnapshotCache();
        action = "refresh_workbuddy_artifacts";
        targetSlideIndex = patchedList[0]?.slideIndex ?? 1;
        targetFileName = patchedList[0]?.fileName || null;
        targetPptxKind = inferPptxKindFromFileName(targetFileName);
        const fileName = patchedList[0]?.fileName || "研学手册.pptx";
        const total = patchedList[0]?.totalSlides || 0;
        const pageLabels = patchedList.map((r) => `第 ${r.slideIndex} 页`).join("、");
        const detailLines = patchedList
          .map((r) => {
            const ops: string[] = [];
            if (r.deletedCount > 0) ops.push(`删除 ${r.deletedCount} 个元素`);
            if (r.movedCount > 0) ops.push(`调整布局 ${r.movedCount} 处`);
            if (r.textUpdatedCount > 0) ops.push(`更新文字 ${r.textUpdatedCount} 处`);
            if (r.textStyleUpdatedCount > 0) ops.push(`更新字体样式 ${r.textStyleUpdatedCount} 处`);
            if (r.fillUpdatedCount > 0) ops.push(`更新填充/渐变 ${r.fillUpdatedCount} 处`);
            if (r.gradientAddedCount > 0) ops.push(`新增平滑渐变层 ${r.gradientAddedCount} 层`);
            if (r.duplicatedCount > 0) ops.push(`真实复制新增元素 ${r.duplicatedCount} 个`);
            if (r.primitiveAddedCount > 0) ops.push(`原生创建新增元素 ${r.primitiveAddedCount} 个`);
            return `- **第 ${r.slideIndex} 页**：${r.changeSummary}（${ops.join("、") || "原位微调"}；其余原页插画、表格与排版 100% 保留）`;
          })
          .join("\n");
        replyText = `✅ 已对 \`${fileName}\` **${pageLabels}**（共 ${total} 页）完成**原位无损精准精修**（并已自动保存原版快照，随时可说「撤销第 ${targetSlideIndex} 页」还原）：\n\n${detailLines}\n\n右侧演播舞台正在自动刷新并跳转至第 ${targetSlideIndex} 页！`;
      } catch (err: unknown) {
        const errMsg = err instanceof Error ? err.message : "原位修改幻灯片失败";
        replyText = `⚠️ 原位精修 PPT 未成功：${errMsg}`;
      }
    } else if (routed.action === "pptx_style_edit" && routed.slideIndices?.length && routed.stylePatch) {
      try {
        const styled = await applyPptxSlideStyleEdit({
          project,
          preferredFileName,
          intent: {
            slideNumbers: routed.slideIndices,
            colorSpec: {
              label: routed.stylePatch.colorLabel,
              bgHex: routed.stylePatch.bgHex,
              borderHex: routed.stylePatch.borderHex || "",
              accentPrimary: routed.stylePatch.accentPrimary,
              accentSecondary: routed.stylePatch.accentSecondary,
            },
            alsoHarmonizeAccents: Boolean(routed.stylePatch.harmonizeAccents),
            instruction: effectiveInstruction,
          },
          imageConfig: {
            enabled: settings?.imageGenEnabled,
            baseUrl: settings?.imageGenBaseUrl,
            apiKey: settings?.imageGenApiKey,
            model: settings?.imageGenModel,
          },
        });
        invalidateWorkBuddySnapshotCache();
        action = "refresh_workbuddy_artifacts";
        targetSlideIndex = styled.slideIndices[0] ?? 1;
        targetFileName = styled.fileName;
        targetPptxKind = inferPptxKindFromFileName(styled.fileName);
        const pageRangeLabel =
          styled.slideIndices.length > 2 &&
          styled.slideIndices[styled.slideIndices.length - 1] - styled.slideIndices[0] ===
            styled.slideIndices.length - 1
            ? `第 ${styled.slideIndices[0]}–${styled.slideIndices[styled.slideIndices.length - 1]} 页`
            : styled.slideIndices.map((n) => `第 ${n} 页`).join("、");
        const posterNote =
          styled.retonedPosterSlides.length > 0
            ? `，并同步调用 \`${settings?.imageGenModel || "gpt-image-2.6"}\` 将 **第 ${styled.retonedPosterSlides.join("、")} 页** 全出血主视觉实拍图与遮罩统一调色为 **${styled.colorLabel}**`
            : "";
        replyText = `✅ 已完成 \`${styled.fileName}\` **${pageRangeLabel}**（共 ${styled.totalSlides} 页）主题配色切换为 **${styled.colorLabel}**（内页底色 \`#${styled.bgHex}\`）${posterNote}！\n\n所有内页原有实拍照片、文字与排版 100% 原封不动，右侧演播舞台正在自动刷新并切至第 ${targetSlideIndex} 页，可直接查看或下载。`;
      } catch (err: unknown) {
        const errMsg = err instanceof Error ? err.message : "修改 PPT 页面背景色失败";
        replyText = `⚠️ 修改 PPT 页面背景色未成功：${errMsg}`;
      }
    } else if (routed.action === "pptx_image_edit" && routed.slideIndices?.length) {
      try {
        const regens = await regenerateMultiplePptxSlideImages({
          project,
          slideNumbers: routed.slideIndices,
          styleInstruction: effectiveInstruction,
          llmConfig: llmCfg,
          orgName: settings?.orgName,
          photoMode: routed.photoMode || "auto",
          imageEditMode: routed.imageEditMode,
          freshGenerate: routed.freshGenerate,
          preferredFileName,
          images,
          imageConfig: {
            enabled: settings?.imageGenEnabled,
            baseUrl: settings?.imageGenBaseUrl,
            apiKey: settings?.imageGenApiKey,
            model: settings?.imageGenModel,
          },
        });
        invalidateWorkBuddySnapshotCache();
        action = "refresh_workbuddy_artifacts";
        targetSlideIndex = regens[0]?.slideIndex;
        targetFileName = regens[0]?.fileName || null;
        targetPptxKind = inferPptxKindFromFileName(targetFileName);
        const modelName = settings?.imageGenModel || "gpt-image-2.6";
        const fileName = regens[0]?.fileName || "研学方案.pptx";
        const total = regens[0]?.totalSlides || 0;
        const pageList = regens
          .map((r) => `第 ${r.slideIndex} 页${r.restoredPosterLayout ? "（已恢复全出血海报版式）" : ""}`)
          .join("、");
        const allInPlaceEdit = regens.length > 0 && regens.every((r) => r.usedEditEndpoint);
        replyText = allInPlaceEdit
          ? `✅ 已真实调用 \`${modelName}\` 原图局部编辑接口（\`/images/edits\`）完成 **${pageList}**（共 ${total} 页）局部保真修改（原画风、构图与其余元素完整保留，仅修改您指定的细节），并已写入 \`${fileName}\`！\n\n其余页面原封不动，右侧演播舞台正在自动刷新并切至第 ${targetSlideIndex} 页（已自动保留原图快照，随时可说「撤销第 ${targetSlideIndex} 页」还原）。`
          : `✅ 已真实调用 \`${modelName}\` 完成 **${pageList}**（共 ${total} 页）主视觉配图重绘，并已写入 \`${fileName}\`！\n\n其余页面原封不动，右侧演播舞台正在自动刷新并切至第 ${targetSlideIndex} 页。`;
      } catch (err: unknown) {
        const errMsg = err instanceof Error ? err.message : "重新生成配图失败";
        replyText = `⚠️ 真实重画 PPT 配图未成功：${errMsg}`;
      }
    } else if (routed.action === "pptx_content_edit" && routed.slideIndices?.length) {
      try {
        const editedList = await editMultiplePptxSlides({
          project,
          slideNumbers: routed.slideIndices,
          instruction: effectiveInstruction,
          recentMessages,
          llmConfig: llmCfg,
          orgName: settings?.orgName,
          photoMode: routed.photoMode || "auto",
          removeBottomRibbon: routed.removeBottomRibbon,
          preferredFileName,
          imageConfig: {
            enabled: settings?.imageGenEnabled,
            baseUrl: settings?.imageGenBaseUrl,
            apiKey: settings?.imageGenApiKey,
            model: settings?.imageGenModel,
          },
        });
        invalidateWorkBuddySnapshotCache();
        action = "refresh_workbuddy_artifacts";
        targetSlideIndex = editedList[0]?.slideIndex;
        targetFileName = editedList[0]?.fileName || null;
        targetPptxKind = inferPptxKindFromFileName(targetFileName);
        const modelName = settings?.imageGenModel || "gpt-image-2.6";
        const fileName = editedList[0]?.fileName || "研学方案.pptx";
        const total = editedList[0]?.totalSlides || 0;
        const totalPhotos = editedList.reduce((acc, r) => acc + r.photoCount, 0);
        const pageLabels = editedList.map((r) => `第 ${r.slideIndex} 页`).join("、");
        const detailLines = editedList
          .map((r) => `- **第 ${r.slideIndex} 页（${r.title}）**：${r.changeSummary}`)
          .join("\n");
        replyText = `✅ 已调用 \`${modelName}\` 生成 **${totalPhotos} 张真实摄影配图** 并写入 \`${fileName}\` **${pageLabels}**（共 ${total} 页，其余 ${Math.max(0, total - editedList.length)} 页原封不动）：\n\n${detailLines}\n\n右侧演播舞台正在自动刷新并跳转至第 ${targetSlideIndex} 页，可直接查看或下载！`;
      } catch (err: unknown) {
        const errMsg = err instanceof Error ? err.message : "修改 PPT 指定页失败";
        replyText = `⚠️ 修改 PPT 指定页未成功：${errMsg}`;
      }
    } else if (routed.action === "ppt_structure_reset") {
      action = "update_ppt_structure";
      updatedExportPreferences = {
        proposalStructureOverride: "",
        proposalStructureOverrideUpdatedAt: new Date().toISOString(),
      };
      replyText = `✅ 已恢复后台默认的《研学方案 PPT》四段式结构（首页封面 → 课程背景与项目概览 → 具体安排〔多日按天讲 / 一日按小时或活动讲〕→ 总结与收尾）。`;
      actionButtons = [
        {
          id: "btn_dispatch_proposal_default",
          label: "按默认结构提交 WorkBuddy 生成 →",
          action: "dispatch_proposal_workbuddy",
          variant: "primary",
        },
      ];
    } else if (routed.action === "ppt_structure_update") {
      const days = Math.max(1, project.form.days || project.plan?.itinerary.length || 1);
      const prevOverride = (project.exportPreferences?.proposalStructureOverride || "").trim();
      let compiledRule = "";

      const resolved = resolveLLMConfig(llmCfg);
      if (resolved.enabled) {
        try {
          const llmRule = await callLLMText({
            system: `你是研学方案 PPT 结构编辑。默认四段式结构是：${DEFAULT_PROPOSAL_PPT_RULE_SUMMARY}。
请严格按用户在对话框中的要求，输出精炼的「定制版研学方案 PPT 结构清单」（用 1/2/3/4... 编号，220 字以内，只输出结构本身，禁止寒暄、禁止质疑或给额外方案）。`,
            prompt: `项目：${project.name}（${days}天，${effectiveTheme(project.form) || "研学"}）
此前定制：${prevOverride || "无"}
用户指令：${effectiveInstruction}`,
            config: llmCfg,
            disableThinking: true,
            maxTokens: 1024,
          });
          compiledRule = llmRule.trim();
        } catch {
          compiledRule = "";
        }
      }

      if (!compiledRule) {
        compiledRule = [
          `基础主线延续：${DEFAULT_PROPOSAL_PPT_RULE_SUMMARY}（${days}天，${
            days === 1 ? "按小时时段/活动站点展开" : `按 Day 1 ~ Day ${days} 逐天展开`
          }）。`,
          prevOverride ? `此前调整：${prevOverride}` : "",
          `用户指定修改：${effectiveInstruction}`,
        ]
          .filter(Boolean)
          .join("\n");
      }

      action = "update_ppt_structure";
      addedDirective = `PPT结构要求：${effectiveInstruction}`;
      updatedExportPreferences = {
        proposalStructureOverride: compiledRule,
        proposalStructureOverrideUpdatedAt: new Date().toISOString(),
      };
      replyText = `✅ 已按您的要求更新《研学方案 PPT》结构：\n\n${compiledRule}`;
      actionButtons = [
        {
          id: "btn_dispatch_proposal_custom",
          label: "立即按新结构提交 WorkBuddy 生成 →",
          action: "dispatch_proposal_workbuddy",
          variant: "primary",
        },
        {
          id: "btn_reset_ppt_structure",
          label: "恢复默认四段式结构",
          action: "reset_ppt_structure",
          variant: "outline",
        },
      ];
    } else if (routed.action === "plan_edit" && project.plan) {
      const mod = await applyPlanModificationWithLLM({
        plan: project.plan,
        form: project.form,
        instruction: effectiveInstruction,
        recentMessages,
        config: llmCfg,
      });
      updatedPlan = mod.updatedPlan;
      action = "update_plan";
      addedDirective = mod.effectiveDirective;
      // diff 驱动诚实回复：只汇报真实发生的变更，零变更则明确告知未做任何修改
      const planDiffs = diffPlansForReply(project.plan, updatedPlan);
      if (planDiffs.length > 0) {
        replyText = `✅ 已更新规划清单：\n${planDiffs.map((d) => `- ${d}`).join("\n")}\n\n画布已同步高亮标注，后续生成方案、手册和 PPT 会严格遵守此安排。`;
      } else {
        updatedPlan = null;
        replyText = `⚠️ 这句话我没能转化为对规划清单的实际变更——画布**未做任何修改**。如果您是在答复「待与校方确认事项」，可以说「校方答复：（答案）」，或直接在右侧画布对应条目下填写。`;
      }
      if (project.currentStep === 2) {
        actionButtons = [
          {
            id: "btn_goto_step3",
            label: "确认清单，进入 ③ 资源匹配 →",
            action: "goto_step3",
            variant: "primary",
          },
        ];
      }
    } else if (routed.action === "budget_advice" && project.budget) {
      action = "suggest_compress_budget";
      // 预算咨询同样走 copilot 全局分析——基于真实报价快照给数字化的分析与建议，而非死板模板
      replyText = await answerGeneralQuery({
        userMessage,
        project,
        recentMessages,
        longTermMemories: body.longTermMemories || [],
        registry,
        connectorCfg,
        llmCfg,
        onLog: (l) => toolLogs.push(l),
        images
      });
      actionButtons = [
        {
          id: "btn_goto_step3_edit",
          label: "前往 Step3 调整真实报价 →",
          action: "goto_step3",
          variant: "primary",
        },
      ];
    } else if (routed.action === "intake_form") {
      // 表单抽取与确认事项答复并行——「校方答复，交通方式为同一大巴」这类话天然跨域，两个写入通道都该生效，不依赖路由二选一
      const hasOpenQuestions = Boolean(project.plan?.pendingQuestions?.some((q) => !q.checked || !q.answer));
      const [intake, pqAnswers] = await Promise.all([
        analyzeUserIntake({
          userMessage: effectiveInstruction,
          currentForm: project.form,
          config: llmCfg,
          images,
        }),
        hasOpenQuestions
          ? answerPendingQuestionsWithLLM({ plan: project.plan!, instruction: effectiveInstruction, config: llmCfg })
          : Promise.resolve([]),
      ]);

      // 统一写入大脑：服务端预演全部写入，回复严格由 diff 生成——说了才算数，算数才说
      const writePlan = buildChatWritePlan(project, intake.extracted as ExtractionLike);

      // RAG 参考样板：服务端直接按名称匹配文档库，产出具体引用 id
      if (writePlan.ragReferenceNames.length > 0) {
        try {
          const docsResp = knowledgeRestricted ? { documents: [] } : await fetchRagDocuments({ baseUrl: connectorCfg.ragBaseUrl });
          const docs = docsResp.documents || [];
          const refPatch: { proposal: string[]; handbook: string[] } = { proposal: [], handbook: [] };
          for (const nameKey of writePlan.ragReferenceNames) {
            const key = nameKey.replace(/[\s·・、，,（）()「」【】]/g, "");
            const hit = docs.find((d) => {
              const hay = `${d.title}${d.filename}${d.category}${d.tags?.join("") || ""}`.replace(/[\s·・、，,（）()「」【】]/g, "");
              return key.length >= 2 && hay.includes(key);
            });
            if (hit) {
              if (isHandbookDoc(hit)) refPatch.handbook.push(hit.id);
              else refPatch.proposal.push(hit.id);
              writePlan.diffs.push({
                kind: "rag",
                label: `参考样板「${hit.title || hit.filename}」`,
                status: "applied",
                detail: isHandbookDoc(hit) ? "已勾选手册生成参数" : "已勾选方案生成参数",
              });
            } else {
              writePlan.diffs.push({
                kind: "rag",
                label: `参考样板「${nameKey}」`,
                status: "failed",
                detail: "样板库中未找到匹配文档，可在生成参数抽屉中手动勾选",
              });
            }
          }
          if (refPatch.proposal.length > 0 || refPatch.handbook.length > 0) {
            ragReferenceIds = refPatch;
          }
        } catch {
          writePlan.diffs.push({
            kind: "rag",
            label: "参考样板匹配",
            status: "failed",
            detail: "样板库服务当前不可达，请稍后在生成参数抽屉中手动勾选",
          });
        }
      }

      // 校方确认事项答复应用（与表单写入并行抽取，跨域混合写入双通道生效）
      if (pqAnswers.length > 0 && project.plan) {
        const pqResult = applyPendingQuestionAnswers(project.plan, pqAnswers);
        if (pqResult.applied.length > 0) {
          updatedPlan = pqResult.plan;
          for (const a of pqResult.applied) {
            writePlan.diffs.push({
              kind: "plan",
              label: `校方确认事项「${a.question.slice(0, 20)}${a.question.length > 20 ? "…" : ""}」→ 已录入答复并勾选`,
              status: "applied",
            });
          }
        }
      }

      // 计价单位基准语义：按人/按餐/按天/一口价精准匹配，绝不把「讲师每天1200元」错改回「1项一口价」，也不漏乘多日餐次！
      {
        const effectiveForm = normalizeTeacherFreePolicy({ ...project.form, ...writePlan.formPatch });
        const stuCount = Math.max(1, effectiveForm.studentCount || 1);
        const teaCount = Math.max(0, effectiveForm.teacherCount || 0);
        const headcount = stuCount + teaCount;
        const tripDays = Math.max(1, effectiveForm.days || 1);
        const mealQty = isTeacherFreeMeal(effectiveForm) ? stuCount : headcount;
        const ticketQty = isTeacherFreeTicket(effectiveForm) ? stuCount : headcount;
        const transportQty = effectiveForm.teacherFreeTransport ? stuCount : headcount;
        // 推断总餐次：优先读取 Step2 规划清单里的餐次数字（如“2餐”“3餐”），否则按行程天数估算（1天=1餐，2天1晚=3正餐，N天=2N-1正餐）
        const planMealNeed = project.plan?.resourceNeeds?.find((r) => /餐饮/.test(r.category));
        const planMealMatch = `${planMealNeed?.quantity || ""} ${planMealNeed?.requirement || ""}`.match(/(\d+)\s*餐/);
        const inferredMeals = planMealMatch
          ? Math.max(1, parseInt(planMealMatch[1], 10))
          : tripDays <= 1
          ? 1
          : Math.max(2, tripDays * 2 - 1);

        const rawQuotes = ((intake.extracted as Record<string, unknown>).priceQuotes || []) as Array<{ category?: string; pricingBasis?: string | null }>;
        const qAdj = [...writePlan.quantityAdjustments];
        for (const q of rawQuotes) {
          if (!q?.category || !q.pricingBasis) continue;
          const catKey = q.category.replace(/[\s（）()]/g, "");
          const sameCat = (a: { category: string }) => {
            const ak = a.category.replace(/[\s（）()]/g, "");
            return ak.includes(catKey) || catKey.includes(ak) || /门票|基地|餐饮|交通|保险|讲师|物料|住宿/.exec(catKey)?.[0] === /门票|基地|餐饮|交通|保险|讲师|物料|住宿/.exec(ak)?.[0];
          };

          const userMentionsPerDayForLecturer =
            /讲师|教官|导师/.test(q.category) &&
            /(?:讲师|教官|导师)[^，。；,;]{0,8}(?:每天|一天|\/天|每日|按天)/.test(userMessage);
          const userMentionsPerMealForFood =
            /餐饮/.test(q.category) &&
            /(?:餐饮|餐费|伙食)[^，。；,;]{0,8}(?:每餐|每人每餐|\/餐|餐标)/.test(userMessage);

          if (q.pricingBasis === "per_person_meal" || userMentionsPerMealForFood) {
            const totalPersonMeals = mealQty * inferredMeals;
            for (let i = qAdj.length - 1; i >= 0; i--) if (sameCat(qAdj[i])) qAdj.splice(i, 1);
            const mealUnit = inferredMeals > 1 ? `人次(${inferredMeals}餐)` : "人";
            qAdj.push({ category: q.category, quantity: totalPersonMeals, unit: mealUnit, quantityBasis: "meals", multiplier: inferredMeals });
            writePlan.diffs.push({
              kind: "quantity",
              label: `${q.category}数量 ${totalPersonMeals}${mealUnit}（${mealQty}人×${inferredMeals}餐）`,
              status: "applied",
            });
          } else if (q.pricingBasis === "per_day" || userMentionsPerDayForLecturer) {
            if (!qAdj.some(sameCat)) {
              qAdj.push({ category: q.category, quantity: tripDays, unit: "天", quantityBasis: "days" });
              writePlan.diffs.push({
                kind: "quantity",
                label: `${q.category}数量 ${tripDays}天（按行程天数计费）`,
                status: "applied",
              });
            }
          } else if (q.pricingBasis === "per_person") {
            const qty = /门票|基地/.test(q.category)
              ? ticketQty
              : /餐饮/.test(q.category)
              ? mealQty
              : /交通/.test(q.category)
              ? transportQty
              : headcount;
            for (let i = qAdj.length - 1; i >= 0; i--) if (sameCat(qAdj[i])) qAdj.splice(i, 1);
            qAdj.push({ category: q.category, quantity: qty, unit: "人", quantityBasis: "people" });
            writePlan.diffs.push({ kind: "quantity", label: q.category + "数量归位 " + qty + "人（按人计价，跟随人数联动）", status: "applied" });
          } else if (q.pricingBasis === "flat") {
            const existingRow = project.budget?.items?.find((it) => quoteMatchesItemCategory(q.category!, it.category));
            // 若现有预算行单位是「天」且用户未显式说“一口价/总计/一共/一场”，保留原有天数不误覆盖为 1 项
            const explicitFlat = /(?:一口价|全团|总计|总共|一共|一场)/.test(userMessage);
            if (!qAdj.some(sameCat) && (explicitFlat || existingRow?.unit !== "天")) {
              qAdj.push({ category: q.category, quantity: 1, unit: "项" });
              writePlan.diffs.push({ kind: "quantity", label: q.category + "数量 1项（一口价）", status: "applied" });
            }
          }
        }
        writePlan.quantityAdjustments = qAdj;
      }

      extractedFields = writePlan.formPatch as Record<string, unknown>;
      priceQuotes = writePlan.priceQuotes;
      quantityAdjustments = writePlan.quantityAdjustments;
      // 供应商指令直连真实合作供应商库（/api/suppliers 同源）——不再依赖已勾选集合，解决「库有24家却说未生成」的鸡生蛋问题
      if ((writePlan.supplierDirectives || []).length > 0) {
        const catalog = await loadSuppliersForUser(user);
        const norm = (s: string) => s.replace(/[\s·・、，,。？?（）()「」【】]/g, "").toLowerCase();
        // 清掉 writePlan 基于已勾选集合的误判 diff，以目录匹配结果重建
        writePlan.diffs = writePlan.diffs.filter((d) => d.kind !== "supplier");
        const catKeyOf = (c: string) => {
          const m = c.match(/保险|餐饮|交通|大巴|住宿|基地|门票|景区|场地|物料|道具|讲师|人力|广告|大学|旅行社/);
          let k = m ? m[0] : c;
          if (k === "门票" || k === "场地") k = "基地";
          if (k === "大巴") k = "交通";
          return k;
        };
        for (const d of writePlan.supplierDirectives || []) {
          const target = norm(d.supplierName || "");
          if (!target) continue;
          // 全库按名称+别称模糊匹配（名称命中强于类别，不限类目）
          let hit = catalog.find((s) => {
            const full = norm(`${s.name}${s.alias || ""}`);
            const name = norm(s.name);
            const alias = norm(s.alias || "");
            return full.includes(target) || target.includes(name) || (alias.length >= 2 && (target.includes(alias) || alias.includes(target)));
          });
          // 语音同音字容错：二元组重合率 ≥ 0.5 取最优（如用户说“英雄你好”而库中别称是“英雄您好”）
          if (!hit && target.length >= 3) {
            const bigrams = (s: string) => new Set(Array.from({ length: Math.max(0, s.length - 1) }, (_, i) => s.slice(i, i + 2)));
            const tb = bigrams(target);
            let bestScore = 0;
            let best: (typeof catalog)[number] | null = null;
            for (const s of catalog) {
              for (const cand of [s.alias || "", s.name]) {
                const nc = norm(cand);
                if (nc.length < 3) continue;
                const cb = bigrams(nc);
                const overlap = Array.from(tb).filter((b) => cb.has(b)).length;
                const score = overlap / Math.max(tb.size, cb.size);
                if (score > bestScore) { bestScore = score; best = s; }
              }
            }
            if (best && bestScore >= 0.5) hit = best;
          }
          // 唯一候选兜底：「唯一一家保险公司」「就那一家」——该类别库中仅一家时自动命中
          if (!hit && /唯一|只有|就那|独一|那一家/.test(d.supplierName)) {
            const k = catKeyOf(d.category);
            const pool = catalog.filter((s) => `${s.category}${s.rawCategory || ""}`.includes(k));
            if (pool.length === 1) hit = pool[0];
          }
          // LLM 语义解析兜底：描述性指代（「张家口那个人力公司」=地点+类别约束而非名称背诵）交给模型对24家目录做语义匹配
          if (!hit) {
            try {
              const resolveSchema = z.object({ index: z.number().nullable().optional() });
              const resolved = await callLLMJson({
                prompt: `用户想选用的供应商表述：「${d.supplierName}」（费用类别：${d.category}）。
以下是合作供应商库完整列表（序号. 名称｜别称｜类别｜城市）：
${catalog.map((s, i) => `${i}. ${s.name}｜${s.alias || "无别称"}｜${s.rawCategory || s.category}｜${s.city || "未知"}`).join("\n")}

判断用户指的是哪一家。**关键理解**：用户的表述往往不是公司全名，而是描述性指代——如「张家口那个人力公司」意为“张家口地区的那家人力类公司”、"那家""那个"只是指示词不是名称的一部分。请按地点/别名/类别等线索匹配。
- 有合理匹配则输出该条目的序号 index（整数）；**毫无把握时输出 null，绝不硬猜**。
严格只输出合法 JSON：{ "index": number|null }`,
                schema: resolveSchema,
                config: llmCfg,
                maxTokens: 120,
              });
              const idx = (resolved as { index?: number | null }).index;
              if (typeof idx === "number" && idx >= 0 && idx < catalog.length) {
                hit = catalog[idx];
              }
            } catch {
              // 解析失败按未命中处理，回复如实呈现
            }
          }
          if (hit) {
            supplierSelections.push(hit as unknown as Record<string, unknown>);
            writePlan.diffs.push({
              kind: "supplier",
              label: `已勾选「${hit.alias || hit.name}」（${hit.rawCategory || hit.category}）`,
              status: "applied",
            });
          } else {
            writePlan.diffs.push({
              kind: "supplier",
              label: `供应商「${d.supplierName}」`,
              status: "failed",
              detail: "合作供应商库中未找到，可在右侧列表手动勾选",
            });
          }
        }
      }
      // 目录匹配后不再走旧的 selections 匹配通道——写入选中态由 supplierSelections 承载
      supplierDirectives = [];
      if (writePlan.exportPrefs) {
        const { patch } = diffExportPrefs(writePlan.exportPrefs, project.exportPreferences);
        if (Object.keys(patch).length > 0) exportPrefsPatch = patch;
      }
      missingRequired = intake.missingRequired;

      // 回复严格由写入 diff 生成：生效的、记账的、失败的、无需变更的，各自如实呈现
      const appliedParts = writePlan.diffs.filter((d) => d.status === "applied").map((d) => d.label);
      const pendingParts = writePlan.diffs.filter((d) => d.status === "pending").map((d) => (d.detail ? `${d.label}（${d.detail}）` : d.label));
      const failedParts = writePlan.diffs
        .filter((d) => d.status === "failed" && d.detail !== "无需变更")
        .map((d) => (d.detail ? `${d.label}（${d.detail}）` : d.label));
      const noopParts = writePlan.diffs.filter((d) => d.status === "failed" && d.detail === "无需变更").map((d) => d.label);

      const hasAnyChange = appliedParts.length > 0 || pendingParts.length > 0;

      if (intake.intent === "start_project" && !hasAnyChange) {
        action = "start_project";
        replyText =
          "已为您开启新研学项目并打开 **① 需求采集表单**。请直接告诉我学校、年级人数、出发地与目的地、日期、课程主线与预算即可。";
      } else if (hasAnyChange || failedParts.length > 0 || noopParts.length > 0) {
        action = intake.intent === "start_project" ? "start_and_fill" : "fill_form";

        const sections: string[] = [];
        if (appliedParts.length > 0) {
          sections.push(`✅ 已同步生效：**${appliedParts.join("；")}**`);
        }
        if (pendingParts.length > 0) {
          sections.push(`📌 已记录待生效：${pendingParts.join("；")}`);
        }
        if (failedParts.length > 0) {
          sections.push(`⚠️ 未能执行：${failedParts.join("；")}`);
        }
        if (noopParts.length > 0) {
          sections.push(`（${noopParts.join("；")}，无需变更）`);
        }
        let confirmText = sections.join("\n");

        // 步骤感知：规划已完成或已进入下游步骤的项目，不再复读「必填项/启动规划」的 Step1 话术
        const planningDone = Boolean(project.plan) || (project.currentStep ?? 1) >= 2;
        if (missingRequired.length === 0) {
          if (planningDone) {
            replyText = confirmText;
          } else {
            replyText = `${confirmText}\n必填项已齐备，可立即启动 **② 智能规划**。`;
            actionButtons = [
              {
                id: "btn_start_plan",
                label: "开始智能规划 →",
                action: "start_step2_plan",
                variant: "primary",
              },
            ];
          }
        } else if (planningDone) {
          replyText = confirmText;
        } else {
          replyText = `${confirmText}\n还差 **${missingRequired.length} 项必填项**，${intake.followUpQuestion}`;
        }

        // 混合意图：一句话里既有写入指令又有分析/提问成分时（如「门票135，你觉得合理吗？」），
        // 写入照做，追问部分交给 copilot 基于全局快照补答——执行与对话不再二选一
        const hasQuestionSignal = /[？?]|你觉得|合理吗|分析一下|帮我分析|怎么样|建议|如何|怎么看/.test(userMessage);
        if (hasQuestionSignal) {
          try {
            const analysis = await answerGeneralQuery({
              userMessage,
              project,
              recentMessages,
              longTermMemories: body.longTermMemories || [],
              registry,
              connectorCfg,
              llmCfg,
              onLog: (l) => toolLogs.push(l),
        images
            });
            if (analysis && !replyText.includes(analysis.slice(0, 30))) {
              replyText = `${replyText}\n\n---\n\n${analysis}`;
            }
          } catch {
            // 分析追加失败不影响写入回执
          }
        }
      } else {
        replyText = await answerGeneralQuery({
          userMessage,
          project,
          recentMessages,
          longTermMemories: body.longTermMemories || [],
          registry,
          connectorCfg,
          llmCfg,
          onLog: (l) => toolLogs.push(l),
        images
        });
      }
    } else {
      // 其他步骤中的自由提问或补充要求：带完整多轮记忆简洁直答，仅记录明确祈使约束（绝不把纯疑问句锁进指令！）
      if (
        /(必须|一定要|不要|严禁|统一|全程|改为|改成|加上)/.test(userMessage) &&
        !/[？?]$|多少|什么|怎么|为什么|吗[？?]?$/.test(userMessage) &&
        userMessage.length >= 6
      ) {
        addedDirective = userMessage;
      }
      replyText = await answerGeneralQuery({
        userMessage,
        project,
        recentMessages,
        longTermMemories: body.longTermMemories || [],
        registry,
        connectorCfg,
        llmCfg,
        onLog: (l) => toolLogs.push(l),
        images
      });
    }

    // 流式输出 NDJSON（先推 meta 事件供前端同步画布/指令/日志，再流式推送文本）
    const encoder = new TextEncoder();
    const stream = new ReadableStream({
      async start(controller) {
        const metaPayload = JSON.stringify({
          type: "meta",
          action,
          projectId: project.id,
          targetSlideIndex,
          targetFileName,
          targetPptxKind,
          extractedFields,
          priceQuotes,
          quantityAdjustments,
          supplierDirectives,
          supplierSelections,
          exportPrefsPatch,
          ragReferenceIds,
          missingRequired,
          updatedPlan,
          updatedExportPreferences,
          addedDirective,
          actionButtons,
          toolLogs,
        });
        controller.enqueue(encoder.encode(metaPayload + "\n"));

        const chunkSize = 12;
        for (let i = 0; i < replyText.length; i += chunkSize) {
          const piece = replyText.slice(i, i + chunkSize);
          controller.enqueue(encoder.encode(JSON.stringify({ type: "delta", content: piece }) + "\n"));
          await new Promise((r) => setTimeout(r, 10));
        }

        controller.enqueue(encoder.encode(JSON.stringify({ type: "done" }) + "\n"));
        controller.close();
      },
    });

    return new Response(stream, {
      headers: {
        "Content-Type": "application/x-ndjson; charset=utf-8",
        "Cache-Control": "no-cache",
      },
    });
  } catch (err: unknown) {
    const msg = err instanceof Error ? err.message : "对话处理异常";
    return Response.json({ error: msg }, { status: 500 });
  }
}


/** 全局项目快照：让对话拥有「懂整个项目」的全局分析能力（类 DeepSeek 对话体验的信息基础） */
function buildCopilotSnapshot(project: Project): string {
  const f = project.form;
  const lines: string[] = [];

  lines.push(`【项目】${project.name}（当前 Step${project.currentStep}）`);
  lines.push(
    `【需求】${f.schoolName || "?"} · ${(f.grades || []).join("/") || "?"} · 学生${f.studentCount || 0}人+老师${f.teacherCount || 0}人 · ${f.departure || "?"}→${f.destination || "?"} · ${f.startDate || "?"}~${f.endDate || "?"}（${f.days || "?"}天） · 主题:${effectiveTheme(f) || "?"} · 预算:${f.budgetType === "total" ? "总额" : "人均"}¥${f.budgetAmount || 0} · 老师餐饮免:${isTeacherFreeMeal(f) ? "是" : "否"} 门票免:${isTeacherFreeTicket(f) ? "是" : "否"} 交通免:${f.teacherFreeTransport ? "是" : "否"}`
  );

  if (project.plan) {
    const days = (project.plan.itinerary || [])
      .map((d) => `D${d.day}[${d.theme || ""}]`)
      .join(" ");
    lines.push(`【行程】${project.plan.summary?.title || ""} · ${days.slice(0, 300)}`);
  } else {
    lines.push(`【行程】尚未生成`);
  }

  if (project.budget && project.budget.items.length > 0) {
    const rows = project.budget.items
      .map((it) => `${it.category.replace(/[保障与研学安全]/g, "")}:${it.unitPrice > 0 ? `¥${it.unitPrice}` : "未填价"}×${it.quantity}${it.unit}=¥${it.subtotal}`)
      .join(" | ");
    lines.push(`【报价表】${rows}`);
    lines.push(
      `【预算对照】总计¥${project.budget.total} 人均¥${project.budget.perPerson} vs 目标总额¥${project.budget.userBudgetTotal}${project.budget.diff > 0 ? ` 超支¥${project.budget.diff}` : " 未超支"}`
    );
  } else {
    lines.push(`【报价表】尚未生成`);
  }

  if (project.resources && project.resources.selections.length > 0) {
    const sels = project.resources.selections.map((s) => `${s.category}:${s.primary?.name || "?"}`).join(" | ");
    lines.push(`【供应商】${sels}`);
  } else {
    lines.push(`【供应商】未匹配或未勾选`);
  }

  const pendings: string[] = [];
  (project.pendingPriceQuotes || []).forEach((q) => pendings.push(`${q.category}单价¥${q.unitPrice}`));
  (project.pendingQuantityAdjustments || []).forEach((q) => pendings.push(`${q.category}数量${q.quantity}`));
  (project.pendingSupplierDirectives || []).forEach((d) => pendings.push(`${d.category}用${d.supplierName}`));
  if (pendings.length > 0) lines.push(`【待生效记账】${pendings.join("、")}`);

  lines.push(
    `【产物】方案${project.proposal ? "已生成" : "未生成"} 学生手册${project.handbooks?.student ? "√" : "×"} 教师手册${project.handbooks?.teacher ? "√" : "×"}`
  );
  return lines.join("\n");
}

async function answerGeneralQuery(params: {
  userMessage: string;
  project: Project;
  recentMessages: Array<{ role: string; content: string }>;
  longTermMemories: MemoryItem[];
  registry: ReturnType<typeof getInitializedToolRegistry>;
  connectorCfg: Record<string, unknown>;
  llmCfg: { baseUrl?: string; apiKey?: string; model?: string };
  onLog: (l: ToolCallLog) => void;
  images?: string[];
}): Promise<string> {
  const { userMessage, project, recentMessages, longTermMemories, registry, connectorCfg, llmCfg, onLog } = params;
  const ctx = { connectorConfig: connectorCfg as any, onToolLog: onLog };

  // 仅当用户提问涉及知识库/课标/案例/政策/安全规范时才检索知识库，且严格过滤不相关结果（绝不把军训/井冈山硬塞给科技研学！）
  let relevantKbText = "";
  const shouldSearchKb = /(知识库|课标|案例|政策|规范|标准|参考|模板|手册|怎么设计|互动|推荐)/.test(userMessage);
  if (shouldSearchKb) {
    try {
      const kbHit = await registry.call<Array<{ title: string; content: string }>>(
        "search_knowledge",
        { query: `${project.form.destination || ""} ${effectiveTheme(project.form)} ${userMessage}`.trim(), topK: 2 },
        ctx
      );
      const themeKey = effectiveTheme(project.form).slice(0, 2);
      const destKey = (project.form.destination || "").slice(0, 2);
      const filtered = (kbHit.result || []).filter((k) => {
        const hay = `${k.title} ${k.content}`;
        if (destKey && hay.includes(destKey)) return true;
        if (themeKey && hay.includes(themeKey)) return true;
        return false;
      });
      if (filtered.length > 0) {
        relevantKbText = `\n相关知识库参考（仅在有帮助时自然融入，无需专门点评）：\n${filtered
          .map((k) => `- ${k.title}: ${k.content.slice(0, 350)}`)
          .join("\n")}`;
      }
    } catch {
      // ignore kb error
    }
  }

  const resolved = resolveLLMConfig(llmCfg);
  if (resolved.enabled) {
    try {
      const sys = renderPrompt(SYSTEM_PROMPT, {
        project_state: project.status,
        current_step: `Step ${project.currentStep}`,
        working_memory: `${serializeWorkingMemory(project)}\n\n【项目全局快照（你的全局分析事实基础）】\n${buildCopilotSnapshot(project)}`,
        long_term_memory: JSON.stringify(longTermMemories),
      });

      const directivesBlock =
        project.userDirectives && project.userDirectives.length > 0
          ? `\n用户在之前对话中已明确下达的要求（必须严格遵守，不可推翻）：\n${project.userDirectives
              .map((d, i) => `${i + 1}. ${d}`)
              .join("\n")}`
          : "";

      const historyBlock =
        recentMessages.length > 0
          ? `\n对话记忆（含上文全部指代，务必连贯理解「刚才/那个/它」等指代）：\n${recentMessages
              .slice(-12)
              .map((m) => `${m.role === "user" ? "用户" : "助手"}：${m.content.slice(0, 700)}`)
              .join("\n")}`
          : "";

      const text = await callLLMText({
        images: params.images,
        system: sys,
        prompt: `${directivesBlock}${historyBlock}${relevantKbText}\n\n用户最新消息：${userMessage}\n\n请简洁、直接、听话地回应用户最新消息（切忌画蛇添足、切忌擅自改动用户要求、**严禁编造任何用户未点名的具体场馆/园区/博物馆名称如“北京科技园”“国家科技园”等**、**严禁假装已执行你没有真正调用的文件修改或图片生成操作**、**严禁编造右侧演播舞台不存在的按钮或菜单如“设置背景色→淡蓝色”“编辑按钮”**，如果用户想改 PPT 而本条未能识别具体页码，只需告诉用户直接说“第2-7页改成淡蓝色背景”即可由左侧对话直接落地执行）。\n\n【全局分析者人格】你是这个项目从头到尾的贴身策划伙伴，掌握上方【项目全局快照】的全部真实数据。当用户问「分析一下/合理吗/有问题吗/怎么样/建议」类问题时，必须像 DeepSeek 对话一样给出**基于快照真实数字的具体全局分析**——例如预算超支的具体差额与构成、哪些行还未填价、行程天数与住宿/讲师天数是否一致、供应商勾选状态、师生比是否合规、产物齐备度——用真实数字说话，分点清晰，不说空话套话。可以主动指出你发现的风险（最多3条，按严重度排序）。\n\n【诚实红线——最高优先级】你此刻的回答**不会**对右侧表单、报价表、供应商、方案或手册产生任何修改。因此：\n- 绝对不要说“已为您填入/已写入/已勾选/已更换/已调整/已生效”——你没有任何执行能力。\n- 如果用户的消息是在下达修改指令（如改价格、换供应商、改格式），请明确告知：「这句话我理解为修改要求，但要让它真正写入右侧，请直接在原句基础上说得更具体（如『门票每人135元』『大巴要4辆』『交通换成XX公司』），系统会自动识别并实时写入右侧画布。」\n- 如果用户的约束是对未来生成内容的要求（如「必须全员购买保险」），可以说明「已记录为后续生成要求，将对之后生成的方案/手册生效；已生成内容不会自动改写」。`,
        config: llmCfg,
        maxTokens: 4096,
      });
      if (text.trim()) return text.trim();
    } catch {
      // 平滑回退
    }
  }

  return "已记录您的要求。您可以继续在对话中直接下达修改指令，或点击工作区按钮推进下一步。";
}

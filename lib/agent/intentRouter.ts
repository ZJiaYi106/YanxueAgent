import fs from "fs/promises";
import JSZip from "jszip";
import { z } from "zod";
import { ChatMessage, Project, effectiveTheme } from "@/types/project";
import { ActiveStageContext } from "@/types/workbuddy";
import { callLLMJson, LLMRuntimeConfig, resolveLLMConfig } from "./llm";
import { findTargetPptxFileForProject } from "@/lib/workbuddy/pptxTargetFinder";
import { parseSlideStyleEditRequest } from "@/lib/workbuddy/pptxStyleEditor";
import { parseSlideImageEditRequest } from "@/lib/workbuddy/pptxImageEditor";
import { parseSlideContentEditRequest } from "@/lib/workbuddy/pptxSlideEditor";
import { extractSlideNumbersFromText, resolveSlideIndices } from "@/lib/workbuddy/slideEditUtils";
import { getOrderedSlideParts } from "@/lib/workbuddy/pptxSlideOrder";

export type SemanticPhotoMode = "auto" | "scene_only" | "documentary_people" | "illustration";

export const RoutedIntentSchema = z.object({
  action: z.enum([
    "pptx_surgical_edit",
    "pptx_slide_delete",
    "pptx_undo",
    "pptx_clarify",
    "pptx_style_edit",
    "pptx_image_edit",
    "pptx_content_edit",
    "ppt_structure_update",
    "ppt_structure_reset",
    "plan_edit",
    "intake_form",
    "budget_advice",
    "general_chat",
  ]),
  reasoning: z.string().optional(),
  /** 1-based 目标幻灯片页码列表（如 [1, 8] 或 [2, 3, 4, 5, 6, 7]） */
  slideIndices: z.array(z.number().int().min(1).max(30)).optional(),
  /** 纠偏语音错别字并结合上下文补全后的清晰执行指令 */
  normalizedInstruction: z.string().optional(),
  /** 纯背景色/底色/配色无损改写参数（pptx_style_edit 必填） */
  stylePatch: z
    .object({
      colorLabel: z.string(),
      bgHex: z.string(),
      borderHex: z.string().optional(),
      accentPrimary: z.string().optional(),
      accentSecondary: z.string().optional(),
      harmonizeAccents: z.boolean().optional(),
    })
    .nullable()
    .optional(),
  /** 摄影/画面主体模式：scene_only 表示纯建筑/场馆/风景空镜无人物 */
  photoMode: z.enum(["auto", "scene_only", "documentary_people", "illustration"]).optional(),
  /** 配图修改模式（由大模型语义直判）：in_place_edit=基于原图局部保真编辑；fresh_generate=彻底重画换全新画面 */
  imageEditMode: z.enum(["in_place_edit", "fresh_generate"]).optional(),
  /** 是否应全新文生图（而非在原图基础上图生图编辑，如从人物照换纯场景或彻底换画面） */
  freshGenerate: z.boolean().optional(),
  /** 是否要求删掉页面底部色带/红条/蓝条/白字 */
  removeBottomRibbon: z.boolean().optional(),
});

export type RoutedIntent = z.infer<typeof RoutedIntentSchema>;

export interface ActivePptxOutline {
  fileName: string;
  kind: "handbook" | "proposal";
  orientation: "portrait" | "landscape";
  totalSlides: number;
  slides: Array<{
    index: number;
    bgHex: string;
    picCount: number;
    shapeCount: number;
    summary: string;
  }>;
}

function summarizeSlideTextsForRouting(texts: string[], maxChars = 360): string {
  const seen = new Set<string>();
  const parts: string[] = [];
  let total = 0;

  for (const raw of texts) {
    // 把全角空格压缩为普通空格，方便「姓　　名」被路由器精准识别为「姓名」
    const normalized = raw.replace(/\u3000+/g, "").replace(/\s+/g, " ").trim();
    if (!normalized) continue;
    // 过滤纯页码如 "02 / 08"
    if (/^\d{1,2}\s*\/\s*\d{1,2}$/.test(normalized)) continue;
    if (seen.has(normalized)) continue;
    seen.add(normalized);

    // 长段落正文截断保留前 36 字，确保整页中段/下段的标题与字段名（如「MY PROFILE」「姓名」「班级」）全部进入目录！
    const snippet = normalized.length > 38 ? `${normalized.slice(0, 36)}…` : normalized;
    const sep = parts.length > 0 ? " | " : "";
    if (total + sep.length + snippet.length > maxChars) {
      if (parts.length === 0) {
        parts.push(snippet.slice(0, maxChars));
      }
      break;
    }
    parts.push(snippet);
    total += sep.length + snippet.length;
  }

  return parts.join(" | ") || "(图片页)";
}

/**
 * 毫秒级读取收件箱中当前步骤对应的 .pptx 实时目录（Step 4 读《研学方案》，Step 5 读《研学手册》），
 * 覆盖每页从顶到底的全部模块标题与关键字段，让大模型语义路由器能结合文字或截图 100% 精准定位目标页码！
 */
export async function inspectActivePptxOutline(
  project: Project,
  hintText = "",
  preferredFileName?: string | null
): Promise<ActivePptxOutline | null> {
  try {
    const target = await findTargetPptxFileForProject(project, hintText, preferredFileName);
    if (!target) return null;

    const zip = await JSZip.loadAsync(await fs.readFile(target.fullPath));
    const presXml = (await zip.files["ppt/presentation.xml"]?.async("string")) || "";
    const szMatch = presXml.match(/<p:sldSz[^>]*cx="(\d+)"[^>]*cy="(\d+)"/);
    const orientation: "portrait" | "landscape" =
      szMatch && parseInt(szMatch[2], 10) > parseInt(szMatch[1], 10) ? "portrait" : "landscape";

    const slideParts = await getOrderedSlideParts(zip);

    if (slideParts.length === 0) return null;

    const slides: ActivePptxOutline["slides"] = [];
    for (let i = 0; i < slideParts.length; i++) {
      const xml = (await zip.files[slideParts[i].slidePath]?.async("string")) || "";
      const bgMatch = xml.match(/<p:bg>[\s\S]*?<a:srgbClr\s+val="([0-9A-Fa-f]{6})"/);
      const picCount = (xml.match(/<p:pic>/g) || []).length;
      const shapeCount = (xml.match(/<p:sp\b/g) || []).length + (xml.match(/<p:graphicFrame\b/g) || []).length;
      const texts = Array.from(xml.matchAll(/<a:t>([^<]+)<\/a:t>/g))
        .map((m) => m[1].trim())
        .filter(Boolean);
      slides.push({
        index: i + 1,
        bgHex: bgMatch ? bgMatch[1].toUpperCase() : "UNKNOWN",
        picCount,
        shapeCount,
        summary: summarizeSlideTextsForRouting(texts, 360),
      });
    }

    return {
      fileName: target.fileName,
      kind: target.kind,
      orientation,
      totalSlides: slideParts.length,
      slides,
    };
  } catch {
    return null;
  }
}

function cleanHexOrFallback(raw: string | undefined, fallback: string): string {
  const cleaned = (raw || "").replace(/^#/, "").trim().toUpperCase();
  return /^[0-9A-F]{6}$/.test(cleaned) ? cleaned : fallback;
}

/**
 * 离线兜底：仅在大模型接口不可用或网络超时时启用确定性降级路由
 */
function fallbackDeterministicRoute(
  userMessage: string,
  recentMessages: ChatMessage[],
  project: Project,
  pptxOutline: ActivePptxOutline | null,
  activeStage?: ActiveStageContext | null
): RoutedIntent {
  const totalSlides = pptxOutline?.totalSlides || 8;
  const stageSlideNum =
    activeStage && activeStage.slideNumber >= 1 && activeStage.slideNumber <= totalSlides
      ? activeStage.slideNumber
      : null;

  if (pptxOutline) {
    const explicitSlideNums = extractSlideNumbersFromText(userMessage);

    const styleHit = parseSlideStyleEditRequest(userMessage);
    if (styleHit) {
      const resolvedStyleSlides =
        explicitSlideNums.length === 0 &&
        stageSlideNum &&
        !/(全部|全套|整份|所有|内页|除了)/.test(userMessage)
          ? [stageSlideNum]
          : resolveSlideIndices(styleHit.slideNumbers, totalSlides);
      return {
        action: "pptx_style_edit",
        slideIndices: resolvedStyleSlides,
        normalizedInstruction: styleHit.instruction,
        stylePatch: {
          colorLabel: styleHit.colorSpec.label,
          bgHex: styleHit.colorSpec.bgHex,
          borderHex: styleHit.colorSpec.borderHex,
          accentPrimary: styleHit.colorSpec.accentPrimary,
          accentSecondary: styleHit.colorSpec.accentSecondary,
          harmonizeAccents: styleHit.alsoHarmonizeAccents,
        },
      };
    }

    const imgHit = parseSlideImageEditRequest(userMessage);
    if (imgHit) {
      const resolvedImgSlides =
        explicitSlideNums.length === 0 &&
        stageSlideNum &&
        !/(全部|全套|整份|所有|首页|封面|封底|尾页)/.test(userMessage)
          ? [stageSlideNum]
          : resolveSlideIndices(imgHit.slideNumbers, totalSlides);
      return {
        action: "pptx_image_edit",
        slideIndices: resolvedImgSlides,
        normalizedInstruction: imgHit.styleInstruction,
        photoMode: "auto",
      };
    }

    const contentHit = parseSlideContentEditRequest(userMessage, recentMessages);
    if (contentHit) {
      const wantsFullCardRebuild = /(重做整页|重新生成.*卡片|配.*张.*新.*图|改成三栏卡片|改成两栏卡片|改成四宫格)/.test(
        userMessage
      );
      return {
        action: wantsFullCardRebuild ? "pptx_content_edit" : "pptx_surgical_edit",
        slideIndices: resolveSlideIndices(contentHit.slideNumbers, totalSlides),
        normalizedInstruction: contentHit.instruction,
        photoMode: "auto",
      };
    }

    // 离线兜底：展播厅正聚焦于某一页且用户发出了明显的页面局部排版/文字编辑指令（未明写页码）时，自动偏向展播厅当前页
    const looksLikeImplicitSlideEdit =
      Boolean(stageSlideNum) &&
      explicitSlideNums.length === 0 &&
      /(这页|这一页|当页|当前页|这儿|这块|这部分|标题|字号|字体|居中|左对齐|右对齐|拉宽|缩小|放大|调到|挪到|移到|上移|下移|放上面|放下面|互换|对调|底色|背景|色带|红条|蓝条|边框|阴影|渐变|羽化|删掉|去掉|加一个|新增一个|改一下)/.test(
        userMessage
      ) &&
      !/(行程|预算|报价|供应商|大巴|门票|住宿|餐饮|保险|物料|学校|人数|年级|日期)/.test(userMessage);
    if (looksLikeImplicitSlideEdit && stageSlideNum) {
      return {
        action: "pptx_surgical_edit",
        slideIndices: [stageSlideNum],
        normalizedInstruction: userMessage,
        photoMode: "auto",
      };
    }
  }

  if (
    project.currentStep === 1 ||
    /(新建.*研学|接到.*项目|重新规划.*研学|把(学校|人数|年级|预算|出发地|目的地|日期)改)/.test(userMessage) ||
    // 分项单价填报（如“门票每人135”）与老师免费政策（如“老师全部免费”）属于数据写入指令
    /(门票|住宿|酒店|餐饮|餐费|交通|大巴|车费|讲师|教官|保险|物料)[^，。；,;\d]{0,8}\d|(老师|教师|带队)[^，。；,;]{0,8}(免费|免单|全免|都免)/.test(
      userMessage
    ) ||
    // 数量指令（如“大巴要4辆”“住宿按190间算”）
    /(大巴|交通|用车|房间|住宿|酒店)[^，。；,;\d]{0,6}\d+\s*(辆|间|套)/.test(userMessage) ||
    // 供应商指定（如“交通换成青年旅运”“把英雄你好基地钩上”“勾选那家保险公司”“基地就用薪火相传”“餐饮指定杏花楼”）
    /(门票|住宿|餐饮|交通|大巴|讲师|基地|保险|物料|场地)[^，。；,;]{0,6}(换成|改用|指定|选|勾选|钩上|用)[^，。；,;\d]{2,15}/.test(userMessage) ||
    /(勾选|钩上|选择|选用|指定)[^，。；,;\d]{2,15}(公司|基地|保险|车队|供应商)/.test(userMessage) ||
    // 导出格式与排版偏好（如“只要PPT不要Word”“手册竖版”）
    /(只要|不要|加上|增加|导出).{0,6}(ppt|word|pptx|docx|markdown)|(手册|方案|ppt).{0,6}(竖版|横版|纵向|横向)/i.test(userMessage) ||
    // 参考样板（如“参考上次光明小学的方案”）
    /参考.{0,12}(样板|方案|手册|上次)|照.{0,10}(做|来)/.test(userMessage) ||
    (/(清除|清空|删掉|删除|删了|去掉|去除|不要)/.test(userMessage) &&
      /(选填|偏好|要求|说明|备注|联系人|预算|住宿|交通|餐饮|主题)/.test(userMessage))
  ) {
    return { action: "intake_form", normalizedInstruction: userMessage };
  }

  if (
    project.plan &&
    /(把.*改|行程|日程|安排|活动|体验|参观|景点|场馆|基地|教学目标|课程模块|第一天|第二天|第三天|上午|下午|物料|资源|交通|餐饮|住宿|讲师|导师|保险|风险|预案|只有|只保留|只要|去掉|删掉|加上|增补)/.test(
      userMessage
    )
  ) {
    return { action: "plan_edit", normalizedInstruction: userMessage };
  }

  return { action: "general_chat", normalizedInstruction: userMessage };
}

/**
 * 统一语义意图路由器（LLM-first Semantic Intent Router）：
 * 直接基于用户大意、最近多轮上下文（支持指代消解如“再浅一点”“剩下的也改了”“确认”）、
 * 语音输入纠偏（如“场警示实拍→场景实拍”“任务实拍→人物实拍”）与当前真实 PPT 每页大纲，
 * 由大模型一步推断应该调用哪个真实执行能力与精准参数，彻底告别脆弱的关键词死匹配！
 */
export async function routeChatIntentWithLLM(params: {
  userMessage: string;
  recentMessages: ChatMessage[];
  project: Project;
  llmConfig?: LLMRuntimeConfig;
  images?: string[];
  activeStage?: ActiveStageContext | null;
}): Promise<{ intent: RoutedIntent; pptxOutline: ActivePptxOutline | null; usedLLM: boolean }> {
  const { userMessage, recentMessages, project, llmConfig, activeStage } = params;
  const pptxOutline = await inspectActivePptxOutline(
    project,
    userMessage,
    activeStage?.fileName || null
  );

  // 撤销和整页删除只接受原文中的明确指令，不能靠模型补写动词或页码。
  if (pptxOutline) {
    const text = userMessage.replace(/\s+/g, "").replace(/[。！!]+$/, "");
    const explicit = extractSlideNumbersFromText(text);
    const stage = activeStage?.fileName === pptxOutline.fileName ? activeStage.slideNumber : undefined;
    const indices = resolveSlideIndices(explicit.length ? explicit : stage ? [stage] : [], pptxOutline.totalSlides);
    const respond = (action: RoutedIntent["action"], slideIndices = indices) => ({
      intent: { action, slideIndices, normalizedInstruction: userMessage }, pptxOutline, usedLLM: false,
    });
    if (/(撤销|撤回|还原|恢复上一版|恢复原样|退回上一版|改回去|恢复.*删)/.test(text)) {
      if (/(别|不要|不必|不用)(撤销|撤回|还原|恢复)/.test(text)) return respond("pptx_clarify");
      if (isWholeSlideUndo(text)) return respond("pptx_undo", explicit);
      return respond(indices.length === 1 ? "pptx_undo" : "pptx_clarify");
    }
    if (explicit.length && !indices.length) return respond("pptx_clarify");
    const verb = "(?:删除|删掉|删了|去掉|去除|移除)";
    const number = "第?[一二三四五六七八九十\\d]+";
    // 混写列表与范围时，通用页码提取器可能只解析到最后一段；不允许据此部分删页。
    const page = `(?:${number}(?:[至到-]${number}|(?:[、，,和]${number})*)[页张]|最后一[页张]|末页|尾页|封底|首页|封面|这页|这一页|当前页|该页|此页|整页)`;
    if (new RegExp(`^(?:请)?(?:帮我)?(?:直接)?(?:${verb}${page}|(?:把|将)?${page}(?:整页|直接)?${verb})(?:吧|了)?$`).test(text)) {
      return respond(indices.length ? "pptx_slide_delete" : "pptx_clarify");
    }
    if (/(不要|不用|别|禁止)(?:再)?(?:删除|删掉|删了|去掉|移除)/.test(text) ||
        new RegExp(`${verb}第?[一二三四五六七八九十\\d、，,和至到第-]+[页张]$`).test(text)) return respond("pptx_clarify");
  }
  const resolved = resolveLLMConfig(llmConfig);
  if (!resolved.enabled) {
    return {
      intent: fallbackDeterministicRoute(userMessage, recentMessages, project, pptxOutline, activeStage),
      pptxOutline,
      usedLLM: false,
    };
  }

  const historyText = recentMessages
    .slice(-6)
    .map((m) => `${m.role === "user" ? "用户" : "助手"}：${m.content.slice(0, 320)}`)
    .join("\n");

  const pptxBlock = pptxOutline
    ? `当前正在协同编辑的真实文档是「${pptxOutline.fileName}」（类型：${
        pptxOutline.kind === "handbook" ? "《研学手册》" : "《研学方案》"
      }，版面：${pptxOutline.orientation === "portrait" ? "竖版 A4" : "横版 16:9"}，共 ${
        pptxOutline.totalSlides
      } 页）：
${pptxOutline.slides
  .map((s) => `- 第 ${s.index} 页（底色 #${s.bgHex}，${s.picCount}张图，${s.shapeCount}个图层元素）：${s.summary}`)
  .join("\n")}`
    : "当前收件箱中暂无已生成的 .pptx 成品文件。";

  const hasAttachedImages = Array.isArray(params.images) && params.images.length > 0;
  const imageLocateHint = hasAttachedImages
    ? `\n## 【多模态截图定位铁律（用户本次附带了 ${params.images!.length} 张最新截图！）】
- **最新截图视觉主体优先于历史对话**：当用户附带了新的页面截图（哪怕口头只说“把这些线改细”“把这个删掉/改小”等简短指代），请先以**本张最新截图里最显眼、尚未修改的视觉主体**为第一目标，切勿被上一轮历史对话中已经改完的旧区块带偏！
- 请仔细阅读截图里的标题、字段、关键词或局部版面（例如「手工制作，四步完成 / 选材 / 设计 / 制作 / 修整」上方的四条粗黑横线，或「MY PROFILE / 我的研学档案 / 姓名 / 班级 / 小组」等），再逐页对照下方每页的完整内容索引，精准匹配出截图所属的真实页码填入 \`slideIndices\`！
- 即使口头未写“第几页”，也必须靠截图里的文字对照目录精准定位到对应页码，**绝不允许瞎猜页码**！
- 在 \`normalizedInstruction\` 中请把**最新截图里最突出的待修改模块名称与具体对象**准确写出来（例如：“将第6页「手工制作，四步完成」区块中「选材/设计/制作/修整」上方那4条粗黑横线改细”），方便下游编辑器一次精准命中！\n`
    : "";

  const validStageSlide =
    pptxOutline &&
    activeStage &&
    activeStage.slideNumber >= 1 &&
    activeStage.slideNumber <= pptxOutline.totalSlides &&
    (!activeStage.fileName || activeStage.fileName === pptxOutline.fileName)
      ? activeStage
      : null;

  const stageFocusHint = validStageSlide
    ? `\n## 【展播厅当前视口聚焦偏向（强参考信号！）】
- 用户右侧展播厅当前${
        validStageSlide.viewMode === "list"
          ? `处于「全部页纵向平铺」视图，其中 **第 ${validStageSlide.slideNumber} 页**（共 ${validStageSlide.totalSlides} 页）在屏幕上占据可见面积最大（视野占比约 ${Math.round(validStageSlide.visibleRatio * 100)}%）`
          : `正在单页放映显示 **第 ${validStageSlide.slideNumber} 页**（共 ${validStageSlide.totalSlides} 页）`
      }${validStageSlide.slideTitle ? `，该页标题为「${validStageSlide.slideTitle}」` : ""}。
- **页码判定优先级规则**：
  1. 若用户口头明确说了具体页码或范围（如「第5页」「2-7页」「全部页」「最后一页」），**必须严格按用户明说的页码执行**；
  2. 若用户附带了截图且截图里的文字/模块清晰命中目录中的某一页（即使不是展播厅当前页），以截图实际所在页为准；若截图较局部难以唯一判定，则优先偏向 **第 ${validStageSlide.slideNumber} 页**；
  3. **若用户提出 PPT 页面修改/排版/配色/配图/删改/撤销指令但未明说页码（如「把这页标题居中」「这块挪到上面」「背景调浅一点」「换一张图」「字大一点」「删掉底部红条」「撤销刚才的修改」），请默认偏向并锁定展播厅当前页 \`slideIndices: [${validStageSlide.slideNumber}]\`！**
  4. 若用户是在问咨询/闲聊或改表单/行程/报价/供应商，切勿因为展播厅开着就误判成改 PPT。\n`
    : "";

  const prompt = `你是「研学 Agent 工作台」的语义总控路由器。请彻底理解用户这句话的【真实大意】（自动容忍语音错别字、省略词、口语化表达、以及结合上下文的指代如“也改成…/再浅一点/剩下的也改/就按刚才说的落地/把讲返程那页改一下”），输出唯一最合适的工具路由 JSON。
${imageLocateHint}${stageFocusHint}
## 可选 action 及严格分流原则（极其重要！）
1. **"pptx_surgical_edit"**（【修改已有幻灯片内容/局部删减/移动区块位置/上下互换顺序/重构布局的默认首选！】直接读取当前页真实 OOXML 图层树，在**100% 保留原页顶部主视觉、表格、卡片、徽章与精致排版**的基础上，精准原位删除某块、改文字、整体移动/互换区块或拉宽剩余元素来重构布局！）：
   - **所有对已有页面的局部修改、移动/上移/下移/调换模块位置、消除文字重叠（「字重了 / 压住了 / 叠在一起」优先结合截图理解为文字重叠排版修复，而非改字体粗细）、删块、重构布局、改文案、删红条/盖章区/某行字，必须优先选 \`pptx_surgical_edit\`，绝不要破坏原页整页重画！**
   - 举例：“把第2页的姓名信息/研学档案部分调到当页上面”、“这块在中间不好看，挪到上面（附截图）”、“把第六张成长盖章处的部分给删了，然后重构布局”、“把第5页的文字改通顺一点”、“把底部红条和白字删掉”、“把第3页清单最后两项去掉并拉宽剩余框”、“把第4页标题改一下并居中”。
2. **"pptx_slide_delete"**（用户要求**删除整张/整页幻灯片本身**，而不是只删页面里的某个模块时选用！）：
   - 判断关键：仅在用户明确针对“页本身”时说“把第11页删了”“删除第11页整页”“第11页这一页不要了”“删掉第3、4页”“去掉最后一页”等，才选用；重点是整页从 PPT 放映序列中消失。
   - 若用户在页码后点名了任何对象或模块（如“第11页红色发现卡”“第6页成长盖章处”“第3页清单”），即使该对象与页面标题相同，也必须默认选 \`pptx_surgical_edit\` 做页内模块删除/重构，绝不能误删整页；只有用户进一步明确要求“整页都不要了”时才选本动作。
   - 必须给出精准 \`slideIndices\`。
3. **"pptx_undo"**（仅当已有 PPT，且用户明确要求撤销/还原/恢复某页到修改前的上一版本时选用！）：
   - 举例：“撤销刚才第6页的改动”、“把第六张恢复原样”、“退回上一版”。
4. **"pptx_style_edit"**（仅当已有 PPT，且用户核心诉求是**只改某些页/内页/全部页的背景色、底色、色调深浅或整体配色主题**，而**不需要改文字内容、不需要改卡片结构、不需要更换全新拍摄主题**时选用！）：
   - 举例：“2-7张也改成淡蓝色背景”、“全部改成绿色主题”、“中间几页底色太暖了跟封面不搭，调成清爽浅蓝”、“再浅一点”、“其余页都换薄荷绿底色”。
   - 若用户说「全部改成XX主题 / 整份换成XX风格」，必须设 \`slideIndices: [1,2,...,N]\` 且 \`stylePatch.harmonizeAccents: true\`（系统会自动同步改全套内页底色/边框/强调色，并并发把首尾全出血海报主图与遮罩统一调色！）。
   - 必须给出精准 \`slideIndices\`（1-based 整数数组）和美观和谐的 \`stylePatch\`（如绿色主题 \`bgHex:"EAF6EC"\`, \`borderHex:"C2E5CC"\`, \`accentPrimary:"1F5E4B"\`, \`accentSecondary:"2E8B57"\`, \`harmonizeAccents:true\`）。
5. **"pptx_image_edit"**（仅当已有 PPT，且用户核心诉求是**修改原配图的某个局部细节/颜色/物体，或更换/重画某页或多页的配图、背景图、实拍画面**，且**不需要删改页面文字或模块结构**时选用！）：
   - **由你直接根据语义与截图判断 \`imageEditMode\`（绝不靠机械关键词！）**：
     - **\`imageEditMode: "in_place_edit"\` 且 \`freshGenerate: false\`（原图局部保真编辑）**：用户想保留当前这幅图的画风与主体构图，只改其中某件物品/颜色/细节/光线（例如「改成蓝衣服」「把里面的小锄头换成铁锹」「把草帽去掉」「把天空调晚霞一点」「背景里的风车删掉」「整体亮度提亮」），请在 \`normalizedInstruction\` 中清晰写明「保留原图画风、构图与其余元素，仅做哪项局部修改」，**绝不要擅自改写成整页主题色或要求重画整张图**！
     - **\`imageEditMode: "fresh_generate"\` 且 \`freshGenerate: true\`（彻底重画换全新画面）**：仅当用户明确要求放弃当前画面主体、换一张全新构图/场景的图（如「封面小孩太多了换成营地建筑实拍空镜」「把第3页的图彻底换一张新的」「不要人物改纯风景实拍」），才选用本模式。
6. **"pptx_content_edit"**（【仅限用户明确要求彻底抛弃原页版式、重做整页并配全新多张 AI 实拍图卡片】时才选用！）：
   - 举例：“把第7页彻底推倒重做，改成带3张实拍图的三栏总结卡片”、“第4页整个版式不好看，重新配3张实拍图做三栏卡片”。
   - ⚠️ **严禁对《研学手册》或包含大量表格/问答/徽章元素（shapeCount > 15）的精排版页在用户仅要求删一块/改字/微调布局时选用 \`pptx_content_edit\`——那类请求必须走 \`pptx_surgical_edit\`！**
   - 若用户要求删底部红条/蓝条/色带/白字且同时重做整页，设 \`removeBottomRibbon: true\`。
7. **"ppt_structure_update"**（用户调整未来生成整份 PPT 的章节大纲/页数/四段式结构偏好，而非直接修改现有某页，例如“以后 PPT 默认按 10 页做，加上安全预案专页”）。
8. **"ppt_structure_reset"**（用户要求把 PPT 结构偏好恢复默认四段式）。
9. **"plan_edit"**（【修改 Step 2 智能规划清单任意模块的唯一正确写入通道！】只要当前已有规划清单（\`project.plan\` 存在），用户要求修改/替换/删减/增补 **行程安排、三维研学目标、课程模块、采购资源需求清单（基地景点/旅行社/住宿/交通/餐饮/讲师导师/保险/物料/其它）、风险防控预案、或答复待与校方确认事项**，一律必须选 \`plan_edit\`！
   - 典型举例：“把上午的参观调到下午”、“第二天加一个非遗手工”、**“物料只有小手册，矿泉水，小帽子，暖手宝”**、“餐饮不需要早餐，只留午餐”、“保险保额提到50万”、“不需要校医这一项”、“讲师按每30人配1名”、“去掉风险第3条”。
   - 区分 \`plan_edit\` 与 \`intake_form\`：涉及**具体单价金额（如“物料每人20元”“门票135”）**、**指定具体合作供应商公司名**、或**修改 Step 1 学校/人数/总预算/起止日期/老师免单开关**时走 \`intake_form\`；修改 Step 2 清单里的**具体内容描述（如物料清单里有哪些物品、餐饮标准、行程安排、课程、风险）**且不含单价时，必须走 \`plan_edit\`！）。
10. **"intake_form"**（当前处于 Step 1，或用户明确要新建研学项目、补充/修改学校/人数/年级/出发地/目的地/日期/预算等基础需求表单字段；**包括用户直接给定费用单价/数量/老师免费政策/指定或勾选供应商（含“钩上/勾选/就选/用哪家”等一切供应商选用措辞）/导出格式偏好/参考样板的写入类指令**——如“门票每人135”“住宿每晚200”“老师全部免费”“大巴要4辆”“交通换成青年旅运”“只要PPT不要Word”“手册竖版”“参考上次光明小学的方案”，**以及一切「使表单字段失效/作废」的指令——无论措辞是“清除/删掉”还是“X不用填了”“X当我没说”等任何口语，判断标准是意图而非关键词**，这类是要求【写入数据】的指令，必须选 intake_form！即使当前在 Step3/4/5，只要用户是在报数据/提要求而非改 PPT 页面外观，也选 intake_form）。**特别注意混合意图**：一句话里只要含有任何明确的数据写入成分（如「门票135，你觉得合理吗？」「大巴要4辆，顺便分析下预算」），整句必须选 intake_form——写入优先，提问部分后续会由对话模块补答，绝不允许因为带了问号就把写入成分丢掉！）。
11. **"budget_advice"**（用户【询问/讨论】预算超标怎么办、如何压缩人均成本等【咨询类】问题；注意：用户直接报出具体单价或免费政策时不是咨询，必须走 intake_form）。
12. **"general_chat"**（纯知识问答、咨询建议、寒暄、确认疑问，不需要直接改文件或改数据）。

## 当前工作台状态
- 当前步骤：Step ${project.currentStep}（1=需求采集 2=智能规划 3=资源报价 4=研学方案PPT 5=研学手册 6=质检交付）
- 项目名称：${project.name}（${project.form.schoolName || "待定"}，${project.form.departure || ""}→${project.form.destination || ""}，${project.form.days}天，主题：${effectiveTheme(project.form) || "研学"}）
- 是否已有规划行程：${project.plan ? `有（${project.plan.itinerary.length}天）` : "无"}
- ${pptxBlock}

## 最近对话记录
${historyText || "（无）"}

## 用户最新消息
${userMessage}

## 严格只输出合法 JSON（注意：slideIndices 必须严格填写从用户消息或截图中匹配到的真实 1-based 页码，非 PPT 修改操作填 []）
{
  "action": "pptx_surgical_edit | pptx_slide_delete | pptx_undo | pptx_style_edit | pptx_image_edit | pptx_content_edit | ppt_structure_update | ppt_structure_reset | plan_edit | intake_form | budget_advice | general_chat",
  "reasoning": "一句话说明为什么选这个动作与目标页码（若结合了截图，写明截图中看到的关键词）",
  "slideIndices": [],
  "normalizedInstruction": "纠偏错别字并补全上下文与截图识别模块名后的清晰中文指令",
  "stylePatch": null,
  "photoMode": "auto | scene_only | documentary_people | illustration",
  "imageEditMode": "in_place_edit | fresh_generate",
  "freshGenerate": false,
  "removeBottomRibbon": false
}`;

  try {
    const routed = await callLLMJson({
      prompt,
      images: params.images,
      schema: RoutedIntentSchema,
      config: llmConfig,
      maxTokens: 1024,
      disableThinking: true,
    });

    // 安全边界校验：若无 PPT 文件却被判为 pptx_*，回退到 general_chat / ppt_structure_update
    if (
      !pptxOutline &&
      (routed.action === "pptx_surgical_edit" ||
        routed.action === "pptx_slide_delete" ||
        routed.action === "pptx_undo" ||
        routed.action === "pptx_style_edit" ||
        routed.action === "pptx_image_edit" ||
        routed.action === "pptx_content_edit")
    ) {
      return {
        intent: { ...routed, action: "general_chat" },
        pptxOutline,
        usedLLM: true,
      };
    }

    if (
      pptxOutline &&
      (routed.action === "pptx_slide_delete" ||
        routed.action === "pptx_surgical_edit" ||
        routed.action === "pptx_style_edit" ||
        routed.action === "pptx_image_edit" ||
        routed.action === "pptx_content_edit" ||
        routed.action === "pptx_undo") &&
      (!routed.slideIndices || routed.slideIndices.length === 0)
    ) {
      const extracted = extractSlideNumbersFromText(userMessage);
      if (extracted.length > 0) {
        routed.slideIndices = extracted;
      } else if (validStageSlide) {
        routed.slideIndices = [validStageSlide.slideNumber];
      }
    }

    if (routed.action === "pptx_slide_delete" || routed.action === "pptx_undo") {
      return { intent: { action: "pptx_clarify" }, pptxOutline, usedLLM: true };
    }
    if (pptxOutline && routed.slideIndices && routed.slideIndices.length > 0) {
      const resolvedSlides = resolveSlideIndices(routed.slideIndices, pptxOutline.totalSlides);
      if (!resolvedSlides.length) return { intent: { action: "pptx_clarify" }, pptxOutline, usedLLM: true };
      routed.slideIndices = resolvedSlides;
    }

    // 规范化 stylePatch HEX，防止模型吐出带 # 或不合法色号
    if (routed.stylePatch) {
      routed.stylePatch = {
        colorLabel: routed.stylePatch.colorLabel || "定制背景色",
        bgHex: cleanHexOrFallback(routed.stylePatch.bgHex, "EBF4FC"),
        borderHex: cleanHexOrFallback(routed.stylePatch.borderHex, "D6DEE8"),
        accentPrimary: routed.stylePatch.accentPrimary
          ? cleanHexOrFallback(routed.stylePatch.accentPrimary, "1D4E7A")
          : undefined,
        accentSecondary: routed.stylePatch.accentSecondary
          ? cleanHexOrFallback(routed.stylePatch.accentSecondary, "2563EB")
          : undefined,
        harmonizeAccents: Boolean(routed.stylePatch.harmonizeAccents),
      };
    }

    return { intent: routed, pptxOutline, usedLLM: true };
  } catch {
    return {
      intent: fallbackDeterministicRoute(userMessage, recentMessages, project, pptxOutline, activeStage),
      pptxOutline,
      usedLLM: false,
    };
  }
}

export function isWholeSlideUndo(text: string) {
  return /(?:整页删除|删除整页|删页|删(?:除|掉|了)?(?:的)?(?:第?[一二三四五六七八九十\d]+[页张]|最后一页|末页|封底|这页|当前页)|(?:第?[一二三四五六七八九十\d]+页)?(?:删除|删掉|删了))(?:操作)?[。！!]*$/.test(text.replace(/\s+/g, ""));
}

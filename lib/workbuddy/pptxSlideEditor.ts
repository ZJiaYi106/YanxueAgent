import fs from "fs/promises";
import path from "path";
import JSZip from "jszip";
import PptxGenJS from "pptxgenjs";
import { z } from "zod";
import { ChatMessage, Project } from "@/types/project";
import { callLLMJson, LLMRuntimeConfig, resolveLLMConfig } from "@/lib/agent/llm";
import {
  generateSingleImageToFile,
  ImageGenConfig,
  resolveImageGenConfig,
} from "@/lib/image/nyroImageClient";
import { getWorkBuddyPaths } from "./jobs";
import { NATURAL_COPYWRITING_RULES } from "@/lib/agent/prompts/copywriting";
import { findTargetPptxFileForProject } from "./pptxTargetFinder";
import { getOrderedSlideParts } from "./pptxSlideOrder";
import { backupSlideSnapshot } from "./pptxXmlSurgicalEditor";
import { upgradeStackedScrimsToSmoothGradient } from "./pptxScrimSmoother";
import { readServerOrgProfile } from "@/lib/server/studioStore";
import {
  buildDocumentaryPhotoDna,
  detectColorPaletteOverride,
  extractSlideNumbersFromText,
  HANDBOOK_NO_PRICE_NO_SUPPLIER_RULE,
  normalizePhotoIntentText,
  PhotoModeHint,
  resolveSlideIndices,
  userExplicitlyRequestedHandbookPriceOrSupplier,
  wantsDeleteBottomRibbon,
  wantsSceneOnlyPhotography,
} from "./slideEditUtils";

export interface SlideContentEditIntent {
  /** 1-based slide numbers, where -1 means last slide (封底/尾页) */
  slideNumbers: number[];
  /** Backward-compatible first target slide number */
  slideNumber: number;
  instruction: string;
}

/**
 * 识别用户在对话框中要求「直接修改 PPT 某页或某几页内容、版式、配色、增删模块」
 * 或对上一轮讨论过的某页 PPT 改稿方案说「确认 / 写到第X页 / 直接改」的真实执行意图。
 */
export function parseSlideContentEditRequest(
  message: string,
  recentMessages: ChatMessage[] = []
): SlideContentEditIntent | null {
  const msg = normalizePhotoIntentText(message.trim());
  if (!msg) return null;

  if (/(恢复|重置).*(默认|原有).*(结构|四段)/.test(msg)) return null;
  if (
    /(修改|调整).*(ppt|方案).*(整体结构|四段式|大纲)/i.test(msg) &&
    extractSlideNumbersFromText(msg).length === 0
  ) {
    return null;
  }

  const directSlides = extractSlideNumbersFromText(msg);
  const hasEditVerb =
    /(改|修改|重写|重做|去掉|删掉|删除|移除|加上|增加|加入|换成|替换|调整|调到|挪|移|上移|下移|置顶|互换|对调|位置|靠上|靠下|放上面|放下面|放顶部|放底部|写到|写入|落地|变成|改成|改为|居中|放大|加大|卡片|色带|配色|风格|标题|内容|预算|确认|实拍|场景|空镜|元素|主题)/.test(
      msg
    );

  if (directSlides.length > 0 && hasEditVerb) {
    return {
      slideNumbers: directSlides,
      slideNumber: directSlides[0],
      instruction: msg,
    };
  }

  const isShortConfirmation =
    msg.length <= 36 &&
    /(确认|同意|可以|好的|行|就按这个|照着改|直接改|写进去|写到|执行|帮我改|动手改|开始改|落地)/.test(msg);

  if (isShortConfirmation && recentMessages.length > 0) {
    const tail = recentMessages.slice(-4).reverse();
    for (const m of tail) {
      const text = m.content || "";
      if (/(第\s*[一二三四五六七八九十\d]+\s*[页张]|PPT|幻灯片|演播舞台|封面|封底|首页|尾页)/i.test(text)) {
        const inferred = extractSlideNumbersFromText(text);
        if (inferred.length > 0) {
          return {
            slideNumbers: inferred,
            slideNumber: inferred[0],
            instruction: msg,
          };
        }
      }
    }
  }

  return null;
}

const SlideRebuildSpecSchema = z.object({
  changeSummary: z.string(),
  backgroundColor: z.string().optional(),
  topAccentBarColor: z.string().optional(),
  eyebrow: z.string().optional(),
  eyebrowColor: z.string().optional(),
  title: z.string(),
  titleAlign: z.enum(["left", "center"]).optional(),
  titleSize: z.number().min(20).max(44).optional(),
  titleColor: z.string().optional(),
  subtitle: z.string().optional(),
  subtitleColor: z.string().optional(),
  layout: z
    .enum([
      "cover_fullbleed",
      "ending_fullbleed",
      "cards_3_col",
      "cards_2_col",
      "cards_4_grid",
      "bullets_clean",
      "split_image_left",
      "split_image_right",
    ])
    .optional(),
  accentPrimary: z.string().optional(),
  accentSecondary: z.string().optional(),
  coverScrimColor: z.string().optional(),
  heroPhotoPrompt: z.string().optional(),
  metaChips: z.array(z.string()).max(5).optional(),
  cards: z
    .array(
      z.object({
        badge: z.string().optional(),
        title: z.string(),
        body: z.string(),
        photoPrompt: z.string().optional(),
      })
    )
    .max(6)
    .optional(),
  bottomRibbon: z
    .object({
      text: z.string().optional(),
      bgColor: z.string().optional(),
      textColor: z.string().optional(),
    })
    .nullable()
    .optional(),
});

type SlideRebuildSpec = z.infer<typeof SlideRebuildSpecSchema>;

function cleanHex(hex: string | undefined, fallback: string): string {
  const cleaned = (hex || "").replace(/^#/, "").trim().toUpperCase();
  return /^[0-9A-F]{6}$/.test(cleaned) ? cleaned : fallback;
}

/**
 * 并发调用 gpt-image-2.6 为当前修改页生成真实高清摄影图：
 * - 封面/尾页（cover_fullbleed / ending_fullbleed）只生成 1 张全出血大师级横版大片；
 * - 内页按版式并发生成 2~3 张实拍图；
 * - 严格区分「纯场景/建筑/科技空镜实拍（绝对无人物）」与「研学纪实实拍」，绝不强塞人物！
 */
async function generatePhotosForEditedSlide(params: {
  spec: SlideRebuildSpec;
  project: Project;
  slideIndex: number;
  styleInstruction: string;
  imageConfig?: ImageGenConfig;
  photoMode?: PhotoModeHint;
  isPortrait?: boolean;
}): Promise<string[]> {
  const {
    spec,
    project,
    slideIndex,
    styleInstruction,
    imageConfig,
    photoMode = "auto",
    isPortrait = false,
  } = params;
  const resolved = resolveImageGenConfig(imageConfig);
  if (!resolved.enabled) return [];

  const { syncDir } = getWorkBuddyPaths();
  const regenDir = path.join(syncDir, "assets", "regen");
  await fs.mkdir(regenDir, { recursive: true });

  const normalizedInstruction = normalizePhotoIntentText(styleInstruction);
  const sceneOnly =
    photoMode === "scene_only" ||
    (photoMode === "auto" && wantsSceneOnlyPhotography(normalizedInstruction));
  const colorTheme = detectColorPaletteOverride(
    `${normalizedInstruction} ${spec.accentPrimary || ""} ${spec.coverScrimColor || ""}`
  );
  const photoDna = buildDocumentaryPhotoDna(normalizedInstruction, photoMode);

  const dest = project.form.destination || "北京";
  const theme =
    project.form.courseTheme === "其它"
      ? project.form.customTheme || "科技创新"
      : project.form.courseTheme || "科技创新";
  const gradeStr = project.form.grades.join("、") || "中小学生";

  const layout = spec.layout || "cards_3_col";

  // 1. 封面 / 尾页全出血海报：生成 1 张宽幅 1536x1024 视觉大片
  if (layout === "cover_fullbleed" || layout === "ending_fullbleed") {
    const isCover = layout === "cover_fullbleed";
    const defaultScene = sceneOnly
      ? isCover
        ? `Wide-angle architectural photograph of a modern futuristic science and technology museum hall and luminous glass innovation pavilion in ${dest}, glowing blue holographic light installations, sleek steel and glass architecture, clean darker atmospheric composition on the left side for title typography and dramatic illuminated sci-tech exhibition architecture on the right, strictly NO people, NO students`
        : `Atmospheric wide-angle architectural photograph of a luminous blue-lit modern science exhibition hall and starry futuristic planetarium dome interior in ${dest}, clean minimalist inspiring composition with soft blue technological light trails and architectural depth, strictly NO people, NO students`
      : isCover
      ? `Wide-angle candid documentary photograph of Chinese ${gradeStr} students in neat school uniforms exploring a bright modern "${theme}" science exhibition venue in ${dest}, darker calm breathing space on the left half for title typography and vivid real-world action on the right`
      : `Warm inspiring wide-angle documentary photograph of a modern "${theme}" science hall horizon in ${dest} at golden twilight, clean atmospheric composition`;

    const rawScene = (spec.heroPhotoPrompt || "").trim();
    // 若用户明确不要人物，确保模型没把 students/children 混进 heroPhotoPrompt
    const safeScene =
      rawScene && (!sceneOnly || !/\b(student|students|child|children|kid|kids|people|person|crowd|boy|girl|teacher)\b/i.test(rawScene))
        ? rawScene
        : defaultScene;

    const fullPrompt = `${safeScene}. ${colorTheme.promptStyle}. ${photoDna}`;
    const outPath = path.join(regenDir, `slide_${slideIndex}_hero_${Date.now()}.png`);
    try {
      await generateSingleImageToFile({
        prompt: fullPrompt,
        outputPath: outPath,
        size: isPortrait ? "1024x1536" : "1536x1024",
        config: imageConfig,
        timeoutMs: 80_000,
      });
      const buf = await fs.readFile(outPath);
      if (buf.length < 5_000) return [];
      return [`data:image/png;base64,${buf.toString("base64")}`];
    } catch {
      return [];
    }
  }

  // 2. 内页多图卡片：并发生成 2~3 张
  const cards = spec.cards || [];
  const desiredCount =
    layout === "cards_3_col"
      ? Math.min(3, Math.max(1, cards.length))
      : layout === "cards_2_col" || layout === "split_image_left" || layout === "split_image_right"
      ? 2
      : layout === "cards_4_grid"
      ? 2
      : Math.min(3, Math.max(1, cards.length));

  const tasks = Array.from({ length: desiredCount }).map(async (_, idx) => {
    const card = cards[idx] || cards[0];
    const fallbackScene = sceneOnly
      ? `Architectural and real-world interior documentary photograph of a modern "${theme}" science exhibition gallery, precision interactive apparatus, and clean spatial design in ${dest} illustrating "${card?.title || spec.title}", strictly NO people, NO students`
      : `Candid documentary photograph of Chinese ${gradeStr} students in neat school uniforms engaged in "${card?.title || spec.title}" during a "${theme}" study tour in ${dest}: ${(card?.body || "").slice(0, 70)}`;

    const rawScene = (card?.photoPrompt || "").trim();
    const scene =
      rawScene && (!sceneOnly || !/\b(student|students|child|children|kid|kids|people|person|crowd|boy|girl|teacher)\b/i.test(rawScene))
        ? rawScene
        : fallbackScene;

    const fullPrompt = `${scene}. ${colorTheme.promptStyle}. ${photoDna}`;
    const outPath = path.join(regenDir, `slide_${slideIndex}_card${idx + 1}_${Date.now()}.png`);
    try {
      await generateSingleImageToFile({
        prompt: fullPrompt,
        outputPath: outPath,
        size: "1536x1024",
        config: imageConfig,
        timeoutMs: 75_000,
      });
      const buf = await fs.readFile(outPath);
      if (buf.length < 5_000) return "";
      return `data:image/png;base64,${buf.toString("base64")}`;
    } catch {
      return "";
    }
  });

  const results = await Promise.all(tasks);
  return results.filter(Boolean);
}

/**
 * 使用 pptxgenjs + gpt-image-2.6 真实多图摄影，按标杆成品杂志画报版式渲染单页幻灯片：
 * - cards_3_col：顶部居中/左对齐大标题 + 3 列等宽实拍图卡片（每列上方 52% 全宽高清实拍图 + 细强调色横线 + 编号标题 + 精炼正文）+ 底部窄色带
 * - cards_2_col：顶部标题 + 2 列等宽实拍图卡片 + 底部窄色带
 * - split_image_left / right：一侧上下 2 张实拍图拼贴 + 另一侧暖纸白极简要点（圆点标记、零黑框）
 */
async function renderSingleSlideToBuffer(params: {
  spec: SlideRebuildSpec;
  slideWidthIn: number;
  slideHeightIn: number;
  slideIndex: number;
  totalSlides: number;
  projectFooterLeft: string;
  orgName: string;
  generatedPhotosBase64: string[];
  existingImagesBase64: string[];
  suppressFooter?: boolean;
}): Promise<Buffer> {
  const {
    spec,
    slideWidthIn,
    slideHeightIn,
    slideIndex,
    totalSlides,
    projectFooterLeft,
    orgName,
    generatedPhotosBase64,
    existingImagesBase64,
    suppressFooter = false,
  } = params;

  const photos =
    generatedPhotosBase64.length > 0 ? generatedPhotosBase64 : existingImagesBase64;

  const pptx = new PptxGenJS();
  const W = slideWidthIn || 13.333;
  const H = slideHeightIn || 7.5;
  pptx.defineLayout({ name: "EXACT_MATCH", width: W, height: H });
  pptx.layout = "EXACT_MATCH";

  const slide = pptx.addSlide();
  const bgHex = cleanHex(spec.backgroundColor, "F8F5F0");
  const primaryHex = cleanHex(spec.accentPrimary, "1D4ED8");
  const secondaryHex = cleanHex(spec.accentSecondary, "38BDF8");
  const titleHex = cleanHex(spec.titleColor, "1F1E1C");
  const eyebrowHex = cleanHex(spec.eyebrowColor, primaryHex);
  const subtitleHex = cleanHex(spec.subtitleColor, "57534E");
  const scrimHex = cleanHex(spec.coverScrimColor, "071936");
  const effectiveLayout = spec.layout || "cards_3_col";

  // ==================== 专属全出血封面版式（cover_fullbleed） ====================
  if (effectiveLayout === "cover_fullbleed") {
    slide.background = { color: scrimHex };
    if (photos[0]) {
      slide.addImage({
        data: photos[0],
        x: 0,
        y: 0,
        w: W,
        h: H,
        sizing: { type: "cover", w: W, h: H },
      });
    }
    // 全局轻微氛围暗罩 + 左侧柔和半透明护眼遮罩（让右侧实景建筑通透发光、左侧文字极度清晰）
    slide.addShape(pptx.ShapeType.rect, {
      x: 0,
      y: 0,
      w: W,
      h: H,
      fill: { color: scrimHex, transparency: 74 },
      line: { type: "none" },
    });
    slide.addShape(pptx.ShapeType.rect, {
      x: 0,
      y: 0,
      w: W * 0.56,
      h: H,
      fill: { color: scrimHex, transparency: 22 },
      line: { type: "none" },
    });
    // 顶部极细科技主题色光条
    slide.addShape(pptx.ShapeType.rect, {
      x: 0,
      y: 0,
      w: W,
      h: 0.06,
      fill: { color: secondaryHex },
      line: { type: "none" },
    });

    const lx = 0.78;
    const lw = W * 0.48;

    // 左上短强调线 + 眉标
    slide.addShape(pptx.ShapeType.rect, {
      x: lx,
      y: 0.92,
      w: 0.58,
      h: 0.045,
      fill: { color: secondaryHex },
      line: { type: "none" },
    });
    if (spec.eyebrow) {
      slide.addText(spec.eyebrow, {
        x: lx,
        y: 1.08,
        w: lw,
        h: 0.34,
        fontSize: 12.5,
        bold: true,
        color: secondaryHex,
        fontFace: "PingFang SC",
        charSpacing: 1.5,
        margin: 0,
      });
    }

    // 封面大标题
    slide.addText(spec.title, {
      x: lx,
      y: 1.58,
      w: lw,
      h: 2.05,
      fontSize: Math.min(40, Math.max(32, spec.titleSize ?? 36)),
      bold: true,
      color: "FFFFFF",
      fontFace: "PingFang SC",
      valign: "top",
      lineSpacingMultiple: 1.18,
      margin: 0,
    });

    // 副标题 / 项目名
    if (spec.subtitle) {
      slide.addText(spec.subtitle, {
        x: lx,
        y: 3.72,
        w: lw,
        h: 0.92,
        fontSize: 15,
        color: "E2E8F0",
        fontFace: "PingFang SC",
        valign: "top",
        lineSpacingMultiple: 1.32,
        margin: 0,
      });
    }

    // 信息胶囊条（年级 / 人数 / 日期 / 路线）
    const chips = (spec.metaChips || []).filter(Boolean).slice(0, 4);
    if (chips.length > 0) {
      const chipText = chips.join("   ·   ");
      slide.addShape(pptx.ShapeType.roundRect, {
        x: lx,
        y: 5.05,
        w: Math.min(lw + 0.5, 6.4),
        h: 0.48,
        rectRadius: 0.08,
        fill: { color: "FFFFFF", transparency: 88 },
        line: { color: secondaryHex, transparency: 55, pt: 0.75 },
      });
      slide.addText(chipText, {
        x: lx + 0.18,
        y: 5.05,
        w: Math.min(lw + 0.14, 6.04),
        h: 0.48,
        fontSize: 11,
        bold: true,
        color: "F8FAFC",
        fontFace: "PingFang SC",
        valign: "middle",
        margin: 0,
      });
    }

    // 左下极简机构落款（不画厚底条）
    slide.addShape(pptx.ShapeType.rect, {
      x: lx,
      y: H - 1.12,
      w: 0.42,
      h: 0.03,
      fill: { color: secondaryHex },
      line: { type: "none" },
    });
    slide.addText(orgName || projectFooterLeft, {
      x: lx,
      y: H - 0.96,
      w: lw,
      h: 0.34,
      fontSize: 11.5,
      bold: true,
      color: "E2E8F0",
      fontFace: "PingFang SC",
      margin: 0,
    });
    slide.addText(projectFooterLeft, {
      x: lx,
      y: H - 0.64,
      w: lw,
      h: 0.26,
      fontSize: 9.5,
      color: "94A3B8",
      fontFace: "PingFang SC",
      margin: 0,
    });

    const out = await pptx.write({ outputType: "nodebuffer" });
    return Buffer.isBuffer(out) ? out : Buffer.from(out as ArrayBuffer);
  }

  // ==================== 专属全出血尾页/封底版式（ending_fullbleed） ====================
  if (effectiveLayout === "ending_fullbleed") {
    slide.background = { color: scrimHex };
    if (photos[0]) {
      slide.addImage({
        data: photos[0],
        x: 0,
        y: 0,
        w: W,
        h: H,
        sizing: { type: "cover", w: W, h: H },
      });
    }
    // 通透居中暗色氛围遮罩（既保留全出血科技场景建筑实拍质感，又让白色致谢标语极度醒目）
    slide.addShape(pptx.ShapeType.rect, {
      x: 0,
      y: 0,
      w: W,
      h: H,
      fill: { color: scrimHex, transparency: 42 },
      line: { type: "none" },
    });
    // 顶部极细主题色光线
    slide.addShape(pptx.ShapeType.rect, {
      x: 0,
      y: 0,
      w: W,
      h: 0.06,
      fill: { color: secondaryHex },
      line: { type: "none" },
    });

    // 居中精致暗透明玻璃视觉框（无内页卡片，纯粹海报级封底）
    const boxW = W * 0.72;
    const boxH = 3.55;
    const boxX = (W - boxW) / 2;
    const boxY = (H - boxH) / 2 - 0.15;

    slide.addShape(pptx.ShapeType.roundRect, {
      x: boxX,
      y: boxY,
      w: boxW,
      h: boxH,
      rectRadius: 0.14,
      fill: { color: scrimHex, transparency: 38 },
      line: { color: secondaryHex, transparency: 52, pt: 1 },
    });

    slide.addText(spec.eyebrow || "THANK YOU", {
      x: boxX + 0.4,
      y: boxY + 0.42,
      w: boxW - 0.8,
      h: 0.34,
      align: "center",
      fontSize: 12.5,
      bold: true,
      color: secondaryHex,
      fontFace: "PingFang SC",
      charSpacing: 3,
      margin: 0,
    });

    slide.addShape(pptx.ShapeType.rect, {
      x: W / 2 - 0.45,
      y: boxY + 0.86,
      w: 0.9,
      h: 0.04,
      fill: { color: secondaryHex },
      line: { type: "none" },
    });

    slide.addText(spec.title, {
      x: boxX + 0.5,
      y: boxY + 1.06,
      w: boxW - 1.0,
      h: 1.02,
      align: "center",
      fontSize: Math.min(40, Math.max(32, spec.titleSize ?? 36)),
      bold: true,
      color: "FFFFFF",
      fontFace: "PingFang SC",
      valign: "middle",
      margin: 0,
    });

    if (spec.subtitle) {
      slide.addText(spec.subtitle, {
        x: boxX + 0.8,
        y: boxY + 2.16,
        w: boxW - 1.6,
        h: 0.76,
        align: "center",
        fontSize: 14,
        color: "E2E8F0",
        fontFace: "PingFang SC",
        valign: "top",
        lineSpacingMultiple: 1.35,
        margin: 0,
      });
    }

    // 底部极简白字署名（绝不画厚重色带条）
    if (!suppressFooter) {
      const sigLine = [orgName, projectFooterLeft].filter(Boolean).join("  ·  ");
      slide.addText(sigLine, {
        x: 0.8,
        y: H - 0.68,
        w: W - 1.6,
        h: 0.3,
        align: "center",
        fontSize: 10.5,
        color: "CBD5E1",
        fontFace: "PingFang SC",
        margin: 0,
      });
    }

    const out = await pptx.write({ outputType: "nodebuffer" });
    return Buffer.isBuffer(out) ? out : Buffer.from(out as ArrayBuffer);
  }

  // ==================== 内页标杆多图杂志版式 ====================
  slide.background = { color: bgHex };

  if (spec.topAccentBarColor) {
    slide.addShape(pptx.ShapeType.rect, {
      x: 0,
      y: 0,
      w: W,
      h: 0.07,
      fill: { color: cleanHex(spec.topAccentBarColor, primaryHex) },
      line: { type: "none" },
    });
  }

  const marginX = 0.62;
  const contentW = W - marginX * 2;
  const hasRibbon = !suppressFooter && Boolean(spec.bottomRibbon);
  const ribbonH = hasRibbon ? 0.38 : 0;
  const footerReservedH = hasRibbon ? ribbonH + 0.18 : suppressFooter ? 0.24 : 0.4;

  if (
    (effectiveLayout === "split_image_left" || effectiveLayout === "split_image_right") &&
    photos.length > 0
  ) {
    // 标杆版式 A：一侧上下 2 张实拍图拼贴 + 另一侧暖纸白极简文案
    const imgLeft = effectiveLayout === "split_image_left";
    const imgW = W * 0.52;
    const textW = W - imgW - 1.0;
    const imgX = imgLeft ? 0 : W - imgW;
    const textX = imgLeft ? imgW + 0.5 : 0.5;
    const totalImgH = H - (hasRibbon ? ribbonH : 0);

    if (photos.length >= 2) {
      const gap = 0.06;
      const halfH = (totalImgH - gap) / 2;
      slide.addImage({
        data: photos[0],
        x: imgX,
        y: 0,
        w: imgW,
        h: halfH,
        sizing: { type: "cover", w: imgW, h: halfH },
      });
      slide.addImage({
        data: photos[1],
        x: imgX,
        y: halfH + gap,
        w: imgW,
        h: halfH,
        sizing: { type: "cover", w: imgW, h: halfH },
      });
    } else {
      slide.addImage({
        data: photos[0],
        x: imgX,
        y: 0,
        w: imgW,
        h: totalImgH,
        sizing: { type: "cover", w: imgW, h: totalImgH },
      });
    }

    slide.addShape(pptx.ShapeType.rect, {
      x: textX,
      y: 0.65,
      w: 0.48,
      h: 0.045,
      fill: { color: primaryHex },
      line: { type: "none" },
    });

    let curY = 0.84;
    if (spec.eyebrow) {
      slide.addText(spec.eyebrow, {
        x: textX,
        y: curY,
        w: textW,
        h: 0.28,
        fontSize: 11.5,
        bold: true,
        color: eyebrowHex,
        fontFace: "PingFang SC",
        margin: 0,
      });
      curY += 0.34;
    }

    slide.addText(spec.title, {
      x: textX,
      y: curY,
      w: textW,
      h: 0.9,
      fontSize: Math.min(28, spec.titleSize ?? 26),
      bold: true,
      color: titleHex,
      fontFace: "PingFang SC",
      valign: "top",
      margin: 0,
    });
    curY += 0.96;

    const cards = (spec.cards || []).slice(0, 4);
    const availH = Math.max(2.4, H - footerReservedH - curY - 0.25);
    const stepH = availH / cards.length;
    cards.forEach((c, idx) => {
      const y = curY + idx * stepH;
      slide.addShape(pptx.ShapeType.ellipse, {
        x: textX,
        y: y + 0.09,
        w: 0.1,
        h: 0.1,
        fill: { color: idx % 2 === 0 ? primaryHex : secondaryHex },
        line: { type: "none" },
      });
      slide.addText(c.title, {
        x: textX + 0.2,
        y,
        w: textW - 0.2,
        h: 0.32,
        fontSize: 14,
        bold: true,
        color: titleHex,
        fontFace: "PingFang SC",
        margin: 0,
      });
      slide.addText(c.body, {
        x: textX + 0.2,
        y: y + 0.34,
        w: textW - 0.2,
        h: Math.max(0.42, stepH - 0.4),
        fontSize: 11.5,
        color: subtitleHex,
        fontFace: "PingFang SC",
        valign: "top",
        lineSpacingMultiple: 1.28,
        margin: 0,
      });
    });
  } else {
    // 顶部标题区（支持居中加大或左对齐）
    const isCenter = (spec.titleAlign || "center") === "center";
    let headerY = 0.36;

    if (spec.eyebrow) {
      if (!isCenter) {
        slide.addShape(pptx.ShapeType.rect, {
          x: marginX,
          y: headerY + 0.11,
          w: 0.36,
          h: 0.04,
          fill: { color: primaryHex },
          line: { type: "none" },
        });
      }
      slide.addText(spec.eyebrow, {
        x: isCenter ? marginX : marginX + 0.46,
        y: headerY,
        w: isCenter ? contentW : contentW - 0.46,
        h: 0.26,
        align: isCenter ? "center" : "left",
        fontSize: 11,
        bold: true,
        color: eyebrowHex,
        fontFace: "PingFang SC",
        margin: 0,
      });
      headerY += 0.3;
    } else if (isCenter) {
      slide.addShape(pptx.ShapeType.rect, {
        x: W / 2 - 0.36,
        y: headerY,
        w: 0.72,
        h: 0.045,
        fill: { color: primaryHex },
        line: { type: "none" },
      });
      headerY += 0.14;
    }

    const titleSize = spec.titleSize ?? 30;
    const titleH = titleSize >= 32 ? 0.68 : 0.6;
    slide.addText(spec.title, {
      x: marginX,
      y: headerY,
      w: contentW,
      h: titleH,
      align: isCenter ? "center" : "left",
      fontSize: titleSize,
      bold: true,
      color: titleHex,
      fontFace: "PingFang SC",
      valign: "middle",
      margin: 0,
    });
    headerY += titleH + 0.04;

    if (spec.subtitle) {
      slide.addText(spec.subtitle, {
        x: isCenter ? marginX + 0.6 : marginX,
        y: headerY,
        w: isCenter ? contentW - 1.2 : contentW,
        h: 0.34,
        align: isCenter ? "center" : "left",
        fontSize: 11.5,
        color: subtitleHex,
        fontFace: "PingFang SC",
        valign: "top",
        margin: 0,
      });
      headerY += 0.4;
    } else {
      headerY += 0.12;
    }

    const bodyTop = headerY;
    const bodyH = Math.max(3.2, H - footerReservedH - bodyTop - 0.22);

    if (effectiveLayout === "cards_3_col" || effectiveLayout === "cards_2_col" || effectiveLayout === "bullets_clean") {
      // 标杆多图杂志卡片：每张卡片上方嵌入真实 gpt-image-2.6 纪实摄影大图 + 细强调色横线 + 编号与精炼正文！
      const rawCards = spec.cards || [];
      const colCount = effectiveLayout === "cards_2_col" ? 2 : Math.min(3, Math.max(1, rawCards.length));
      const cards = rawCards.slice(0, colCount);
      const gap = colCount === 3 ? 0.28 : 0.36;
      const cardW = (contentW - gap * (colCount - 1)) / colCount;
      const photoH = photos.length > 0 ? Math.min(2.65, bodyH * 0.56) : 0;

      cards.forEach((card, idx) => {
        const cx = marginX + idx * (cardW + gap);
        const accent = idx % 2 === 0 ? primaryHex : secondaryHex;
        const cardPhoto = photos[idx] || photos[0] || "";

        // 柔和白底杂志卡片
        slide.addShape(pptx.ShapeType.roundRect, {
          x: cx,
          y: bodyTop,
          w: cardW,
          h: bodyH,
          rectRadius: 0.08,
          fill: { color: "FFFFFF" },
          line: { color: "E7DFD6", pt: 0.75 },
          shadow: {
            type: "outer",
            blur: 6,
            offset: 2,
            angle: 90,
            color: "151514",
            opacity: 0.05,
          },
        });

        let textStartY = bodyTop + 0.22;
        if (cardPhoto && photoH > 0) {
          slide.addImage({
            data: cardPhoto,
            x: cx,
            y: bodyTop,
            w: cardW,
            h: photoH,
            sizing: { type: "cover", w: cardW, h: photoH },
          });
          // 紧贴照片底部的细强调色横线（复刻标杆成品极简质感）
          slide.addShape(pptx.ShapeType.rect, {
            x: cx,
            y: bodyTop + photoH,
            w: cardW,
            h: 0.045,
            fill: { color: accent },
            line: { type: "none" },
          });
          textStartY = bodyTop + photoH + 0.18;
        } else {
          slide.addShape(pptx.ShapeType.rect, {
            x: cx + 0.24,
            y: bodyTop + 0.22,
            w: 0.5,
            h: 0.045,
            fill: { color: accent },
            line: { type: "none" },
          });
          textStartY = bodyTop + 0.38;
        }

        const badge = card.badge || `0${idx + 1}`;
        slide.addText(
          [
            { text: `${badge}  `, options: { color: accent, bold: true, fontSize: 13 } },
            { text: card.title, options: { color: titleHex, bold: true, fontSize: colCount === 3 ? 16 : 18 } },
          ],
          {
            x: cx + 0.22,
            y: textStartY,
            w: cardW - 0.44,
            h: 0.42,
            fontFace: "PingFang SC",
            valign: "middle",
            margin: 0,
          }
        );

        slide.addText(card.body, {
          x: cx + 0.22,
          y: textStartY + 0.46,
          w: cardW - 0.44,
          h: Math.max(0.85, bodyTop + bodyH - (textStartY + 0.56)),
          fontSize: colCount === 3 ? 11.5 : 12.5,
          color: subtitleHex,
          fontFace: "PingFang SC",
          valign: "top",
          lineSpacingMultiple: 1.32,
          margin: 0,
        });
      });
    } else {
      // cards_4_grid：上方横排 2 张实拍图 + 下方 2×2 极简细线四栏
      const topPhotoH = photos.length > 0 ? Math.min(2.15, bodyH * 0.46) : 0;
      if (photos.length > 0 && topPhotoH > 0) {
        const pCount = Math.min(2, photos.length);
        const pGap = 0.24;
        const pW = (contentW - pGap * (pCount - 1)) / pCount;
        for (let i = 0; i < pCount; i++) {
          slide.addImage({
            data: photos[i],
            x: marginX + i * (pW + pGap),
            y: bodyTop,
            w: pW,
            h: topPhotoH,
            sizing: { type: "cover", w: pW, h: topPhotoH },
          });
        }
      }

      const gridTop = bodyTop + (topPhotoH > 0 ? topPhotoH + 0.2 : 0);
      const gridH = Math.max(1.8, bodyTop + bodyH - gridTop);
      const cards = (spec.cards || []).slice(0, 4);
      const gapX = 0.28;
      const gapY = 0.18;
      const cardW = (contentW - gapX) / 2;
      const cardH = (gridH - gapY) / 2;

      cards.forEach((card, idx) => {
        const col = idx % 2;
        const row = Math.floor(idx / 2);
        const cx = marginX + col * (cardW + gapX);
        const cy = gridTop + row * (cardH + gapY);
        const accent = idx % 2 === 0 ? primaryHex : secondaryHex;

        slide.addShape(pptx.ShapeType.rect, {
          x: cx,
          y: cy,
          w: cardW,
          h: 0.035,
          fill: { color: accent },
          line: { type: "none" },
        });
        slide.addText(card.title, {
          x: cx,
          y: cy + 0.08,
          w: cardW,
          h: 0.3,
          fontSize: 13.5,
          bold: true,
          color: titleHex,
          fontFace: "PingFang SC",
          margin: 0,
        });
        slide.addText(card.body, {
          x: cx,
          y: cy + 0.38,
          w: cardW,
          h: Math.max(0.45, cardH - 0.42),
          fontSize: 11,
          color: subtitleHex,
          fontFace: "PingFang SC",
          valign: "top",
          margin: 0,
        });
      });
    }
  }

  // 底部窄色带收尾（若用户要求删掉底部色带/红条/白字，则 suppressFooter=true 完全留白不画任何底条！）
  if (!suppressFooter) {
    if (spec.bottomRibbon) {
      const rbBg = cleanHex(spec.bottomRibbon.bgColor, primaryHex);
      const rbTxt = cleanHex(spec.bottomRibbon.textColor, "FFFFFF");
      slide.addShape(pptx.ShapeType.rect, {
        x: 0,
        y: H - ribbonH,
        w: W,
        h: ribbonH,
        fill: { color: rbBg },
        line: { type: "none" },
      });
      const ribbonLabel = spec.bottomRibbon.text?.trim() || projectFooterLeft;
      slide.addText(ribbonLabel, {
        x: marginX,
        y: H - ribbonH + 0.04,
        w: contentW - 1.2,
        h: ribbonH - 0.08,
        fontSize: 10,
        bold: true,
        color: rbTxt,
        fontFace: "PingFang SC",
        valign: "middle",
        margin: 0,
      });
      slide.addText(`${String(slideIndex).padStart(2, "0")} / ${String(totalSlides).padStart(2, "0")}`, {
        x: W - marginX - 1.1,
        y: H - ribbonH + 0.04,
        w: 1.1,
        h: ribbonH - 0.08,
        align: "right",
        fontSize: 10,
        bold: true,
        color: rbTxt,
        fontFace: "PingFang SC",
        valign: "middle",
        margin: 0,
      });
    } else {
      slide.addText(projectFooterLeft, {
        x: marginX,
        y: H - 0.34,
        w: contentW - 1.2,
        h: 0.24,
        fontSize: 9.5,
        color: "8C857B",
        fontFace: "PingFang SC",
        margin: 0,
      });
      slide.addText(`${String(slideIndex).padStart(2, "0")} / ${String(totalSlides).padStart(2, "0")}`, {
        x: W - marginX - 1.1,
        y: H - 0.34,
        w: 1.1,
        h: 0.24,
        align: "right",
        fontSize: 9.5,
        bold: true,
        color: "8C857B",
        fontFace: "PingFang SC",
        margin: 0,
      });
    }
  }

  const out = await pptx.write({ outputType: "nodebuffer" });
  return Buffer.isBuffer(out) ? out : Buffer.from(out as ArrayBuffer);
}

export interface EditPptxSlideResult {
  fileName: string;
  slideIndex: number;
  totalSlides: number;
  changeSummary: string;
  layout: string;
  title: string;
  photoCount: number;
  updatedAt: string;
}

/**
 * 过滤掉明显针对「其他页」的对话记录，彻底杜绝跨页串味（例如改第 8 页时绝不被第 7 页的「去红条/三栏卡片」污染）
 */
function filterScopedHistoryForSlide(
  recentMessages: ChatMessage[],
  targetSlideIdx: number,
  totalSlides: number
): string {
  return recentMessages
    .filter((m) => (m.role === "user" || m.role === "assistant") && m.content?.trim())
    .slice(-8)
    .filter((m) => {
      const mentioned = resolveSlideIndices(extractSlideNumbersFromText(m.content), totalSlides);
      if (mentioned.length === 0) return true;
      return mentioned.includes(targetSlideIdx);
    })
    .map((m) => `${m.role === "user" ? "用户" : "助手"}：${m.content.slice(0, 500)}`)
    .join("\n");
}

/**
 * 真正调用 gpt-image-2.6 为目标第 N 页生成真实高清实拍图 + 匹配正确页面角色（封面/封底全出血海报 vs 内页多图杂志），
 * 并通过 JSZip 原地热替换该单页，其余页面 100% 字节级原封不动！
 */
export async function editPptxSlideContent(params: {
  project: Project;
  slideNumber: number;
  instruction: string;
  recentMessages?: ChatMessage[];
  llmConfig?: LLMRuntimeConfig;
  imageConfig?: ImageGenConfig;
  orgName?: string;
  forcedLayout?: "cover_fullbleed" | "ending_fullbleed";
  photoMode?: PhotoModeHint;
  removeBottomRibbon?: boolean;
  preferredFileName?: string | null;
}): Promise<EditPptxSlideResult> {
  const {
    project,
    slideNumber,
    instruction,
    recentMessages = [],
    llmConfig,
    imageConfig,
    orgName = "",
    forcedLayout,
    photoMode = "auto",
    removeBottomRibbon,
    preferredFileName,
  } = params;
  const normalizedInstruction = normalizePhotoIntentText(instruction);
  const resolved = resolveLLMConfig(llmConfig);
  if (!resolved.enabled) {
    throw new Error("当前未配置大模型 API Key，无法智能重排该页 PPT 内容。");
  }

  const targetFile = await findTargetPptxFileForProject(
    project,
    normalizedInstruction,
    preferredFileName
  );
  if (!targetFile) {
    throw new Error("收件箱中暂无可编辑的 .pptx 成品，请先点击「提交 WorkBuddy 生成」产出 PPT 后再直接让对话助手修改指定页。");
  }

  const rawPptx = await fs.readFile(targetFile.fullPath);
  const targetZip = await JSZip.loadAsync(rawPptx);

  const slideParts = await getOrderedSlideParts(targetZip);

  const totalSlides = slideParts.length;
  if (totalSlides === 0) {
    throw new Error(`文件「${targetFile.fileName}」中未找到有效幻灯片。`);
  }

  const resolvedSlideIdx =
    slideNumber === -1 ? totalSlides : Math.max(1, Math.min(totalSlides, slideNumber));

  const isCoverSlide = resolvedSlideIdx === 1;
  const isEndingSlide = resolvedSlideIdx === totalSlides && totalSlides > 1;
  const userExplicitlyAskedCards = /(卡片|三栏|两栏|四宫格|表格|列表要点)/.test(normalizedInstruction);

  const targetSlidePart = slideParts[resolvedSlideIdx - 1];
  if (!targetSlidePart) {
    throw new Error(`第 ${resolvedSlideIdx} 页在当前放映序列中不存在。`);
  }
  const origSlideXmlPath = targetSlidePart.slidePath;
  const origRelsPath = targetSlidePart.relsPath;
  const origSlideXml = (await targetZip.files[origSlideXmlPath]?.async("string")) || "";
  const origRelsXml = (await targetZip.files[origRelsPath]?.async("string")) || "";

  // 覆写前自动保存原页快照，支持随时一键撤销还原！
  if (origSlideXml) {
    await backupSlideSnapshot({
      fileName: targetFile.fileName,
      slideIndex: resolvedSlideIdx,
      slideXml: origSlideXml,
      relsXml: origRelsXml,
    });
  }

  const origShapeCount =
    (origSlideXml.match(/<p:sp\b/g) || []).length +
    (origSlideXml.match(/<p:graphicFrame\b/g) || []).length;

  // 自动保护简单封面/封底的全出血海报版式，但绝不允许误把《研学手册》或复杂多模块精排版页（origShapeCount > 15）强行覆写成空白海报！
  const lockedPosterLayout: "cover_fullbleed" | "ending_fullbleed" | undefined =
    forcedLayout ||
    (!userExplicitlyAskedCards && isCoverSlide && origShapeCount <= 18
      ? "cover_fullbleed"
      : !userExplicitlyAskedCards &&
        isEndingSlide &&
        targetFile.kind !== "handbook" &&
        origShapeCount <= 15
      ? "ending_fullbleed"
      : undefined);

  const sceneOnly =
    photoMode === "scene_only" ||
    (photoMode === "auto" && wantsSceneOnlyPhotography(normalizedInstruction));
  const deleteBottomRibbon =
    removeBottomRibbon !== undefined
      ? removeBottomRibbon
      : wantsDeleteBottomRibbon(normalizedInstruction);
  const colorTheme = detectColorPaletteOverride(normalizedInstruction);

  let slideWidthIn = 13.333;
  let slideHeightIn = 7.5;
  const presXml = await targetZip.files["ppt/presentation.xml"]?.async("string");
  const szMatch = presXml?.match(/<p:sldSz[^>]*cx="(\d+)"[^>]*cy="(\d+)"/);
  if (szMatch) {
    slideWidthIn = parseInt(szMatch[1], 10) / 914400;
    slideHeightIn = parseInt(szMatch[2], 10) / 914400;
  }

  const origTexts = Array.from(origSlideXml.matchAll(/<a:t>([^<]+)<\/a:t>/g))
    .map((m) => m[1].trim())
    .filter(Boolean)
    .join(" | ");

  const existingImagesBase64: string[] = [];
  const mediaMatches = Array.from(
    origRelsXml.matchAll(/Target="\.\.\/media\/([^"]+\.(?:png|jpe?g))"/gi)
  ).map((m) => m[1]);
  for (const mediaName of mediaMatches.slice(0, 3)) {
    const entry = targetZip.files[`ppt/media/${mediaName}`];
    if (!entry) continue;
    const buf = await entry.async("nodebuffer");
    const mime = mediaName.toLowerCase().endsWith(".png") ? "image/png" : "image/jpeg";
    existingImagesBase64.push(`data:${mime};base64,${buf.toString("base64")}`);
  }

  // 仅保留与当前页相关的历史，彻底隔离其他页的改稿指令
  const historyText = filterScopedHistoryForSlide(recentMessages, resolvedSlideIdx, totalSlides);

  const objectivesText = (project.plan?.objectives || [])
    .map((o, i) => `${i + 1}. [${o.dimension}] ${o.content}`)
    .join("\n");

  const pageRoleDirective = lockedPosterLayout === "cover_fullbleed"
    ? `【首页封面全出血海报硬规】：当前是第 1 页封面！layout 必须严格为 "cover_fullbleed"，cards 必须为空数组 []，bottomRibbon 必须为 null！必须输出 1 段高质量英文 heroPhotoPrompt（全出血背景大图）与精炼封面主标题/副标题/metaChips（年级、人数、日期、路线），绝不放内页卡片！`
    : lockedPosterLayout === "ending_fullbleed"
    ? `【末页封底全出血海报硬规】：当前是第 ${totalSlides} 页封底/尾页！layout 必须严格为 "ending_fullbleed"，cards 必须为空数组 []，bottomRibbon 必须为 null！必须输出 1 段高质量英文 heroPhotoPrompt（全出血背景大图）与简洁优雅的 THANK YOU 眉标、致谢主标题、温暖寄语副标题，绝不允许塞入内页三栏卡片！`
    : `【内页杂志多图版式】：layout 可选 cards_3_col / cards_2_col / cards_4_grid / split_image_left / split_image_right，为每张卡片提供专属英文 photoPrompt。`;

  const photoSubjectDirective = sceneOnly
    ? `【纯场景实拍铁律（绝对禁止人物）】：用户明确要求「场景实拍而非人物实拍」！heroPhotoPrompt / photoPrompt 必须 100% 描述现代科技馆建筑、蓝色科技光影展厅、互动装置空间、玻璃中庭或城市科技地标等**无人物纯建筑/空间实拍空镜**，严禁出现 student / students / child / children / people / crowd / teacher 等任何人物词！`
    : `【真实单反纪实实拍铁律】：heroPhotoPrompt / photoPrompt 必须描述 Canon EOS R5 真实单反摄影画面，严禁出现 cartoon / anime / illustration / 3D render！`;

  const ribbonDirective = deleteBottomRibbon
    ? `【底部色带删除铁律】：用户明确要求删除底部色带/红条/白字！bottomRibbon 必须严格输出 null，严禁输出任何底部色带文案或颜色！`
    : lockedPosterLayout
    ? `封面与封底禁止使用内页 bottomRibbon，bottomRibbon 必须为 null。`
    : `如无必要可设 bottomRibbon 为 null（或输出与主色调一致的极简窄色带，绝不出现金额/报价）。`;

  const defaultPrimary = colorTheme.matched ? colorTheme.primaryHex : "1D4ED8";
  const defaultSecondary = colorTheme.matched ? colorTheme.secondaryHex : "38BDF8";
  const defaultScrim = colorTheme.coverScrimHex;

  const handbookCommercialLock =
    targetFile.kind === "handbook" &&
    !userExplicitlyRequestedHandbookPriceOrSupplier(project.userDirectives, normalizedInstruction)
      ? `\n6. ${HANDBOOK_NO_PRICE_NO_SUPPLIER_RULE}`
      : "";

  const prompt = `你是顶级教育提案 PPT 单页视觉与内容编辑。请严格按【用户最新指令】，输出用于直接调用 gpt-image-2.6 真实生图并重绘当前 PPT **第 ${resolvedSlideIdx} 页（共 ${totalSlides} 页）**的结构化 JSON。

## 必须 100% 遵守的铁律
${NATURAL_COPYWRITING_RULES}
1. ${pageRoleDirective}
2. ${photoSubjectDirective}
3. ${ribbonDirective}
4. **中文语法与零幻觉铁律**：
   - 逐字校对每句中文标题与正文，**严禁语病/缺字/错字**（如绝不允许出现“把问题带孩子回家”之类病句）！
   - 严禁编造原页和项目中不存在的商业词汇或场馆名（严禁编造“O2O 邀约”“北京科技园”“国家科技园”等词）！
   - 若用户要求去掉预算/金额/报价，绝对禁止在任何字段中出现“预算 / 报价 / 金额 / ¥ / 元”字样！
5. **色彩统一**：
   - 当前目标主色建议：accentPrimary="${defaultPrimary}"，accentSecondary="${defaultSecondary}"，coverScrimColor="${defaultScrim}"；内页底色统一 "F8F5F0"（暖纸白）。${handbookCommercialLock}

## 项目背景
- 项目名称：${project.name}
- 学校与人数：${project.form.schoolName || "待定"}（${project.form.grades.join("、")}，${project.form.studentCount}生+${project.form.teacherCount}师）
- 路线与日期：${project.form.departure || "待定"} → ${project.form.destination || "待定"} ｜ ${project.form.startDate || "待定"} ｜ ${project.form.days}天
- 课程主线：${project.form.courseTheme || "综合实践"}
- 已定研学目标：
${objectivesText || "（无）"}

## 第 ${resolvedSlideIdx} 页当前原文字内容
${origTexts || "（无文字）"}

## 仅与当前第 ${resolvedSlideIdx} 页相关的最近对话
${historyText || "（无）"}

## 用户最新指令（已纠偏同音词）
${normalizedInstruction}

## 严格只输出合法 JSON
{
  "changeSummary": "用一句话精准汇报第 ${resolvedSlideIdx} 页的改动（不编造任何不存在的元素）",
  "backgroundColor": "F8F5F0",
  "topAccentBarColor": "${defaultPrimary}",
  "eyebrow": "短眉标",
  "eyebrowColor": "${defaultPrimary}",
  "title": "本页主标题（中文通顺干练）",
  "titleAlign": "${lockedPosterLayout === "cover_fullbleed" ? "left" : "center"}",
  "titleSize": ${lockedPosterLayout ? 36 : 30},
  "titleColor": "${lockedPosterLayout ? "FFFFFF" : "1F1E1C"}",
  "subtitle": "精炼副标题（32字内，通顺自然）",
  "subtitleColor": "${lockedPosterLayout ? "E2E8F0" : "57534E"}",
  "layout": "${lockedPosterLayout || "cards_3_col"}",
  "accentPrimary": "${defaultPrimary}",
  "accentSecondary": "${defaultSecondary}",
  "coverScrimColor": "${defaultScrim}",
  "heroPhotoPrompt": "English full-bleed architectural/documentary DSLR photo prompt (used when layout is cover_fullbleed or ending_fullbleed)",
  "metaChips": ["小学1-3年级", "570名学生 + 20名教师", "${project.form.startDate || "2026.12.31"}", "${project.form.departure || "天津"} → ${project.form.destination || "北京"}"],
  "cards": ${
    lockedPosterLayout
      ? "[]"
      : `[
    {
      "badge": "01",
      "title": "卡片标题",
      "body": "32~50字精炼说明文字（中文通顺、无编造地名、无预算金额）",
      "photoPrompt": "English real-world DSLR photograph description matching this card"
    }
  ]`
  },
  "bottomRibbon": ${deleteBottomRibbon || lockedPosterLayout ? "null" : `{ "text": "简明收尾语（35字内，不含金额报价）", "bgColor": "${defaultPrimary}", "textColor": "FFFFFF" }`}
}`;

  const spec = await callLLMJson({
    prompt,
    schema: SlideRebuildSpecSchema,
    config: llmConfig,
    maxTokens: 2048,
    disableThinking: true,
  });

  // 硬约束兜底：确保大模型无法违背用户的核心要求
  if (lockedPosterLayout) {
    spec.layout = lockedPosterLayout;
    spec.cards = [];
    spec.bottomRibbon = null;
  }
  if (deleteBottomRibbon) {
    spec.bottomRibbon = null;
  }
  if (colorTheme.matched) {
    spec.accentPrimary = cleanHex(spec.accentPrimary, colorTheme.primaryHex);
    spec.accentSecondary = cleanHex(spec.accentSecondary, colorTheme.secondaryHex);
    spec.coverScrimColor = cleanHex(spec.coverScrimColor, colorTheme.coverScrimHex);
    if (spec.topAccentBarColor) {
      spec.topAccentBarColor = colorTheme.primaryHex;
    }
    if (spec.bottomRibbon) {
      spec.bottomRibbon.bgColor = colorTheme.primaryHex;
    }
  }

  // 1. 真正调用 gpt-image-2.6 生成真实摄影图（自动适配竖版 A4 手册 1024x1536 vs 横版 16:9 方案 1536x1024）
  const generatedPhotosBase64 = await generatePhotosForEditedSlide({
    spec,
    project,
    slideIndex: resolvedSlideIdx,
    styleInstruction: normalizedInstruction,
    imageConfig,
    photoMode,
    isPortrait: slideHeightIn > slideWidthIn,
  });

  // 2. 用 pptxgenjs 编译单页 OOXML（封面/封底全出血海报 vs 内页多图杂志）
  const singleSlideBuf = await renderSingleSlideToBuffer({
    spec,
    slideWidthIn,
    slideHeightIn,
    slideIndex: resolvedSlideIdx,
    totalSlides,
    projectFooterLeft: `${project.form.schoolName || project.name} · ${project.form.courseTheme || "研学实践"}`,
    orgName: orgName || readServerOrgProfile().orgName || "",
    generatedPhotosBase64,
    existingImagesBase64,
    suppressFooter: deleteBottomRibbon,
  });

  const singleZip = await JSZip.loadAsync(singleSlideBuf);
  const rawNewSlideXml = await singleZip.files["ppt/slides/slide1.xml"].async("string");
  // 自动将封面/封底两层硬边半透明矩形遮罩升级为单层原生 OOXML 平滑线性渐变（彻底杜绝硬切分界线！）
  const { xml: newSlideXml } = upgradeStackedScrimsToSmoothGradient(rawNewSlideXml);
  let newRelsXml = (await singleZip.files["ppt/slides/_rels/slide1.xml.rels"]?.async("string")) || "";

  const origLayoutMatch = origRelsXml.match(
    /Type="http:\/\/schemas\.openxmlformats\.org\/officeDocument\/2006\/relationships\/slideLayout"\s+Target="([^"]+)"/
  );
  if (origLayoutMatch) {
    newRelsXml = newRelsXml.replace(
      /(Type="http:\/\/schemas\.openxmlformats\.org\/officeDocument\/2006\/relationships\/slideLayout"\s+Target=")[^"]+(")/,
      `$1${origLayoutMatch[1]}$2`
    );
  }

  // 赋予唯一媒体文件名写入原 PPT 压缩包（绝不覆盖其他页面图片）
  const newMediaFiles = Object.keys(singleZip.files).filter((k) => k.startsWith("ppt/media/"));
  const stamp = Date.now();
  let mediaSeq = 0;
  for (const mediaPath of newMediaFiles) {
    mediaSeq += 1;
    const oldName = path.basename(mediaPath);
    const ext = path.extname(oldName) || ".png";
    const uniqueName = `image-edit-s${resolvedSlideIdx}-${stamp}-${mediaSeq}${ext}`;
    const mediaBuf = await singleZip.files[mediaPath].async("nodebuffer");
    targetZip.file(`ppt/media/${uniqueName}`, mediaBuf);
    newRelsXml = newRelsXml.replaceAll(`../media/${oldName}`, `../media/${uniqueName}`);
  }

  targetZip.file(origSlideXmlPath, newSlideXml);
  if (newRelsXml) {
    targetZip.file(origRelsPath, newRelsXml);
  }

  const outBuf = await targetZip.generateAsync({
    type: "nodebuffer",
    compression: "DEFLATE",
    compressionOptions: { level: 6 },
  });

  const tmpPath = `${targetFile.fullPath}.tmp-${Date.now()}`;
  await fs.writeFile(tmpPath, outBuf);
  await fs.rename(tmpPath, targetFile.fullPath);

  return {
    fileName: targetFile.fileName,
    slideIndex: resolvedSlideIdx,
    totalSlides,
    changeSummary: spec.changeSummary,
    layout: spec.layout || "cards_3_col",
    title: spec.title,
    photoCount: generatedPhotosBase64.length || existingImagesBase64.length,
    updatedAt: new Date().toISOString(),
  };
}

async function readProjectPptxSlideCount(
  project: Project,
  hintText = "",
  preferredFileName?: string | null
): Promise<number> {
  try {
    const targetFile = await findTargetPptxFileForProject(project, hintText, preferredFileName);
    if (!targetFile) return 8;
    const zip = await JSZip.loadAsync(await fs.readFile(targetFile.fullPath));
    const count = (await getOrderedSlideParts(zip)).length;
    return count || 8;
  } catch {
    return 8;
  }
}

/**
 * 批量顺序修改用户一次点名的多页幻灯片（例如「首页和尾页」「2-7张」「所有内页」），每页原子落盘绝不互相覆盖。
 */
export async function editMultiplePptxSlides(params: {
  project: Project;
  slideNumbers: number[];
  instruction: string;
  recentMessages?: ChatMessage[];
  llmConfig?: LLMRuntimeConfig;
  imageConfig?: ImageGenConfig;
  orgName?: string;
  photoMode?: PhotoModeHint;
  removeBottomRibbon?: boolean;
  preferredFileName?: string | null;
}): Promise<EditPptxSlideResult[]> {
  const results: EditPptxSlideResult[] = [];
  const seenResolved = new Set<number>();
  const needsExpand = params.slideNumbers.some((n) => n === -2 || n === -3);
  const targets = needsExpand
    ? resolveSlideIndices(
        params.slideNumbers,
        await readProjectPptxSlideCount(params.project, params.instruction, params.preferredFileName)
      )
    : params.slideNumbers;

  for (const rawNum of targets) {
    const res = await editPptxSlideContent({
      project: params.project,
      slideNumber: rawNum,
      instruction: params.instruction,
      recentMessages: params.recentMessages,
      llmConfig: params.llmConfig,
      imageConfig: params.imageConfig,
      orgName: params.orgName,
      photoMode: params.photoMode,
      removeBottomRibbon: params.removeBottomRibbon,
      preferredFileName: params.preferredFileName,
    });
    if (!seenResolved.has(res.slideIndex)) {
      seenResolved.add(res.slideIndex);
      results.push(res);
    }
  }
  return results;
}

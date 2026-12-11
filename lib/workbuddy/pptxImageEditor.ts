import fs from "fs/promises";
import path from "path";
import JSZip from "jszip";
import sharp from "sharp";
import { Project } from "@/types/project";
import { callLLMText, LLMRuntimeConfig, resolveLLMConfig } from "@/lib/agent/llm";
import { getWorkBuddyPaths } from "./jobs";
import { invalidateWorkBuddySnapshotCache } from "./bridge";
import { findTargetPptxFileForProject } from "./pptxTargetFinder";
import { getOrderedSlideParts } from "./pptxSlideOrder";
import {
  detectImageTargetSize,
  editImageWithModel,
  generateSingleImageToFile,
  ImageGenConfig,
} from "@/lib/image/nyroImageClient";
import {
  buildDocumentaryPhotoDna,
  detectColorPaletteOverride,
  extractSlideNumbersFromText,
  isLocalizedObjectImageEdit,
  normalizePhotoIntentText,
  PhotoModeHint,
  resolveSlideIndices,
  wantsFreshImageOverEdit,
  wantsSceneOnlyPhotography,
} from "./slideEditUtils";
import { editPptxSlideContent } from "./pptxSlideEditor";
import { backupSlideSnapshot } from "./pptxXmlSurgicalEditor";

export interface SlideImageEditIntent {
  /** 1-based slide numbers, where -1 means last slide (封底/尾页) */
  slideNumbers: number[];
  /** Backward-compatible first target slide number */
  slideNumber: number;
  styleInstruction: string;
}

/**
 * 识别用户在对话框中要求「重新生成 / 更换 / 修改某页或多页 PPT 配图、封面/尾页实拍主视觉」的真实意图
 */
export function parseSlideImageEditRequest(message: string): SlideImageEditIntent | null {
  const msg = normalizePhotoIntentText(message.trim());
  if (!msg) return null;

  // 若用户同时要求改版式/标题/卡片/删预算/删红条/改文字，交给「gpt-image-2.6 + 版式整页重绘」引擎处理
  if (/(卡片|三栏|两栏|四宫格|去掉|删掉|删除|预算|报价|金额|标题|居中|字号|色带|红条|蓝条|白字|文字|文案|排版|版式)/.test(msg)) {
    return null;
  }

  const slideNumbers = extractSlideNumbersFromText(msg);
  const localizedObj = isLocalizedObjectImageEdit(msg);
  const hasImageKeyword =
    localizedObj ||
    /(图片|配图|插图|背景图|主图|封面图|封底图|首图|画面|底图|图|实拍|场景|空镜|视觉|元素)/.test(msg);
  const hasActionKeyword =
    /(重新生成|重画|重做|再生成|换一张|换掉|换成|改成|改为|调整|修改|风格|色调|红色|中国红|暖色|金色|蓝色|蓝|科技|绿色|绿|紫色|黄|科技感|国风|插画|实景|实拍)/.test(
      msg
    );

  if (!hasImageKeyword || !hasActionKeyword) return null;
  if (
    slideNumbers.length === 0 &&
    !localizedObj &&
    !/(重新生成|重画|换一张|换掉).*(图片|配图|封面|插图|背景图)/.test(msg)
  ) {
    return null;
  }

  const finalSlides = slideNumbers.length > 0 ? slideNumbers : [1];
  return {
    slideNumbers: finalSlides,
    slideNumber: finalSlides[0],
    styleInstruction: msg,
  };
}

export interface RegenerateSlideImageResult {
  fileName: string;
  slideIndex: number;
  totalSlides: number;
  imageSize: "1536x1024" | "1024x1536" | "1024x1024";
  mediaEntry: string;
  savedPreviewPath: string;
  updatedAt: string;
  restoredPosterLayout?: boolean;
  /** true 表示真实走了原图局部编辑（/images/edits），保留了原构图与画风 */
  usedEditEndpoint?: boolean;
}

/**
 * 借助多模态视觉大模型，直接对照「幻灯片当前嵌入式原图」与用户中文微调指令（含可选截图），
 * 生成一条精准、高保真的英文局部改图 Prompt，确保 gpt-image-2.6 /images/edits
 * 100% 保留原有画风、构图、背景和未提及物品，只改用户指定的局部细节！
 */
async function buildLocalizedImageEditPrompt(params: {
  sourceImageBuffer: Buffer;
  instruction: string;
  userImages?: string[];
  llmConfig?: LLMRuntimeConfig;
}): Promise<string> {
  const { sourceImageBuffer, instruction, userImages = [], llmConfig } = params;
  const fallbackPrompt = [
    "In-place surgical edit of the provided input image.",
    `Apply ONLY this specific change requested by the user: ${instruction}.`,
    "Keep 100% of the original image's art style (exact same watercolor/illustration/photo medium), exact same composition, exact same background color, and EVERY other unmentioned object, position, and detail completely unchanged.",
    "Strictly DO NOT add new people, DO NOT change the scene theme, DO NOT add unrelated objects, DO NOT add any text, letters, numbers, or watermarks.",
  ].join(" ");

  const resolved = resolveLLMConfig(llmConfig);
  if (!resolved.enabled) return fallbackPrompt;

  try {
    // 把原图压缩为轻量 JPEG（长边≤640px）给多模态大模型看一眼，精准说出要改的物件位置和其余要锁死的物件清单
    const previewJpg = await sharp(sourceImageBuffer)
      .resize({ width: 640, height: 640, fit: "inside", withoutEnlargement: true })
      .jpeg({ quality: 80 })
      .toBuffer();
    const sourceDataUrl = `data:image/jpeg;base64,${previewJpg.toString("base64")}`;
    const visionImages = [sourceDataUrl, ...userImages.slice(0, 1)];

    const crafted = await callLLMText({
      system:
        "You are an expert image-to-image editing prompt engineer for gpt-image-2.6 /images/edits. Output ONLY one concise English editing prompt paragraph (max 110 words), with zero markdown or preamble.",
      prompt: `Image 1 is the EXACT current image embedded in the slide that will be passed to /images/edits.${
        userImages.length > 0
          ? " Image 2 is the screenshot the user attached to point out the target region."
          : ""
      }
User's edit instruction (in Chinese): ${instruction}

Write a crystal-clear English in-place edit prompt for /images/edits that:
1. Explicitly identifies the exact object/region in Image 1 to change and its new appearance (e.g., "Change ONLY the yellow hooded rain jacket on the lower right from yellow to bright cobalt/sky blue").
2. Explicitly lists the key OTHER items, background color, and art style visible in Image 1 (e.g., watercolor flat-lay illustration, cream paper background, teal backpack, green bottle, straw hat, notebook, markers, lanyard) and commands the model to keep ALL of them 100% identical in position, shape, color, and style.
3. Explicitly forbids adding people, faces, unrelated scenery, or any text/watermarks.`,
      images: visionImages,
      config: llmConfig,
      temperature: 0.2,
      maxTokens: 320,
      disableThinking: true,
      timeoutMs: 25_000,
    });

    const cleaned = crafted.replace(/^["'`\s]+|["'`\s]+$/g, "").trim();
    return cleaned.length >= 24 ? cleaned : fallbackPrompt;
  } catch {
    return fallbackPrompt;
  }
}

/**
 * 真正调用 gpt-image-2.6 修改/重画指定页配图，并通过 JSZip 原地热替换收件箱真实 .pptx 内对应幻灯片的图片：
 * - 局部改图（如「改成蓝衣服」）：走视觉引导 + /images/edits 原图保真编辑，100% 保留原有画风与其余元素，绝不静默降级为无关纯文生图！
 * - 整图重画（如「换一张建筑空镜实拍」）：走全新文生图生成高质量新主视觉。
 */
export async function regeneratePptxSlideImage(params: {
  project: Project;
  slideNumber: number;
  styleInstruction: string;
  imageConfig?: ImageGenConfig;
  llmConfig?: LLMRuntimeConfig;
  orgName?: string;
  photoMode?: PhotoModeHint;
  imageEditMode?: "in_place_edit" | "fresh_generate";
  freshGenerate?: boolean;
  preferredFileName?: string | null;
  images?: string[];
}): Promise<RegenerateSlideImageResult> {
  const {
    project,
    slideNumber,
    styleInstruction,
    imageConfig,
    llmConfig,
    orgName,
    photoMode = "auto",
    imageEditMode,
    freshGenerate,
    preferredFileName,
    images = [],
  } = params;
  const normalizedInstruction = normalizePhotoIntentText(styleInstruction);
  const { syncDir } = getWorkBuddyPaths();

  const targetFile = await findTargetPptxFileForProject(
    project,
    normalizedInstruction,
    preferredFileName
  );
  if (!targetFile) {
    throw new Error("收件箱中暂无可修改的 .pptx 成品，请先点击「提交 WorkBuddy 生成」产出 PPT 后再单独重画配图。");
  }

  const rawPptx = await fs.readFile(targetFile.fullPath);
  const zip = await JSZip.loadAsync(rawPptx);

  const slideParts = await getOrderedSlideParts(zip);

  const totalSlides = slideParts.length;
  if (totalSlides === 0) {
    throw new Error(`文件「${targetFile.fileName}」中未检测到有效幻灯片。`);
  }

  const resolvedSlideIdx =
    slideNumber === -1 ? totalSlides : Math.max(1, Math.min(totalSlides, slideNumber));

  const targetSlidePart = slideParts[resolvedSlideIdx - 1];
  if (!targetSlidePart) {
    throw new Error(`第 ${resolvedSlideIdx} 页在当前放映序列中不存在。`);
  }
  const relsPath = targetSlidePart.relsPath;
  const slideXmlPath = targetSlidePart.slidePath;
  const relsEntry = zip.files[relsPath];
  if (!relsEntry) {
    throw new Error(`第 ${resolvedSlideIdx} 页缺少图片关联关系（${relsPath}），无法替换该页配图。`);
  }

  const relsXml = await relsEntry.async("string");
  const mediaMatches = Array.from(relsXml.matchAll(/Target="\.\.\/media\/([^"]+)"/g)).map((m) => m[1]);
  const imageCandidates = mediaMatches.filter((name) =>
    /\.(png|jpe?g|webp)$/i.test(name)
  );

  // 若首页或方案尾页（绝不覆盖《研学手册》或含 15+ 复杂图层的练习/评价页！）：
  // 1) 此前曾被错误改造成多卡内页（imageCandidates >= 3），或
  // 2) 用户明确要求切换主色调且原页带有旧色烘焙渐变 PNG 遮罩（imageCandidates >= 2，无法仅靠换底图去除旧红/蓝渐变），
  // 则自动用专属全出血海报版式（cover_fullbleed / ending_fullbleed）重绘，彻底消除旧色残留！
  const isCoverSlide = resolvedSlideIdx === 1;
  const isEndingSlide = resolvedSlideIdx === totalSlides && totalSlides > 1;
  const origSlideXmlForCheck = (await zip.files[slideXmlPath]?.async("string")) || "";
  const origShapeCount =
    (origSlideXmlForCheck.match(/<p:sp\b/g) || []).length +
    (origSlideXmlForCheck.match(/<p:graphicFrame\b/g) || []).length;
  const canRestorePosterLayout =
    (isCoverSlide && origShapeCount <= 18) ||
    (isEndingSlide && targetFile.kind !== "handbook" && origShapeCount <= 15);
  const colorCheck = detectColorPaletteOverride(normalizedInstruction);
  if (
    canRestorePosterLayout &&
    (imageCandidates.length >= 3 || (colorCheck.matched && imageCandidates.length >= 2))
  ) {
    const restored = await editPptxSlideContent({
      project,
      slideNumber: resolvedSlideIdx,
      instruction: normalizedInstruction,
      llmConfig,
      imageConfig,
      orgName,
      photoMode,
      forcedLayout: isCoverSlide ? "cover_fullbleed" : "ending_fullbleed",
    });
    return {
      fileName: restored.fileName,
      slideIndex: restored.slideIndex,
      totalSlides: restored.totalSlides,
      imageSize: "1536x1024",
      mediaEntry: `ppt/media/image-edit-s${restored.slideIndex}`,
      savedPreviewPath: "",
      updatedAt: restored.updatedAt,
      restoredPosterLayout: true,
    };
  }

  // 修改图片/遮罩前自动备份快照
  if (origSlideXmlForCheck) {
    await backupSlideSnapshot({
      fileName: targetFile.fileName,
      slideIndex: resolvedSlideIdx,
      slideXml: origSlideXmlForCheck,
      relsXml,
    });
  }

  if (imageCandidates.length === 0) {
    throw new Error(`第 ${resolvedSlideIdx} 页未包含可替换的位图图片。`);
  }

  // 选择该页体积最大的图片作为主图/背景图替换目标
  let targetMediaName = imageCandidates[0];
  let targetMediaBuf: Buffer<ArrayBufferLike> = Buffer.alloc(0);
  for (const cand of imageCandidates) {
    const entry = zip.files[`ppt/media/${cand}`];
    if (!entry) continue;
    const buf = await entry.async("nodebuffer");
    if (buf.length >= targetMediaBuf.length) {
      targetMediaBuf = buf;
      targetMediaName = cand;
    }
  }

  const imageSize = await detectImageTargetSize(targetMediaBuf);

  // 读取该页真实文字上下文，确保重画内容紧扣当前页主题且绝不胡编地名
  let slideContextText = "";
  if (zip.files[slideXmlPath]) {
    const sXml = await zip.files[slideXmlPath].async("string");
    const texts = Array.from(sXml.matchAll(/<a:t>([^<]+)<\/a:t>/g))
      .map((m) => m[1].trim())
      .filter(Boolean);
    slideContextText = texts.slice(0, 6).join(" | ").slice(0, 180);
  }

  const f = project.form;
  const dest = f.destination || "北京";
  const theme = f.courseTheme === "其它" ? f.customTheme || "科技创新" : f.courseTheme || "科技创新";
  const sceneOnly =
    photoMode === "scene_only" ||
    (photoMode === "auto" && wantsSceneOnlyPhotography(normalizedInstruction));
  // 优先直接信任大模型语义推断的 imageEditMode（不再依赖穷举物体名词表！）；
  // 仅当离线未给出 imageEditMode 时才回退到 freshGenerate / 启发式判断。
  const useFreshGen =
    imageEditMode === "in_place_edit"
      ? false
      : imageEditMode === "fresh_generate"
      ? true
      : freshGenerate !== undefined
      ? freshGenerate || sceneOnly
      : isLocalizedObjectImageEdit(normalizedInstruction)
      ? false
      : wantsFreshImageOverEdit(normalizedInstruction);
  const colorSpec = useFreshGen
    ? detectColorPaletteOverride(normalizedInstruction)
    : {
        matched: false,
        label: "保持原图配色",
        primaryHex: "1D4ED8",
        secondaryHex: "C88A2E",
        coverScrimHex: "0B1F3A",
        promptStyle: "",
      };

  const regenDir = path.join(syncDir, "assets", "regen");
  await fs.mkdir(regenDir, { recursive: true });
  const savedPreviewPath = path.join(regenDir, `slide_${resolvedSlideIdx}_${Date.now()}.png`);

  let usedEditEndpoint = false;
  if (useFreshGen) {
    const photoBaseStyle = buildDocumentaryPhotoDna(normalizedInstruction, photoMode);
    const compositionHint = sceneOnly
      ? isCoverSlide
        ? `Wide-angle architectural real-world photograph of a clean modern venue related to "${theme}" in ${dest}, clean darker visual breathing space on the left half for white title overlay and vivid authentic architecture on the right half, ABSOLUTELY NO people, NO students.`
        : isEndingSlide
        ? `Atmospheric wide-angle architectural real-world photograph of a calm inspiring landmark or venue related to "${theme}" in ${dest}, ABSOLUTELY NO people, NO students.`
        : `Clean wide-angle architectural & real-world venue photograph in ${dest} related to "${theme}", ABSOLUTELY NO people, NO students.`
      : isCoverSlide
      ? "Iconic documentary composition with clean darker visual breathing space on the left half for title overlay and vivid authentic real-world scene on the right half."
      : "Clean high-resolution documentary photograph, balanced authentic composition.";

    const freshPrompt = [
      `${photoBaseStyle}`,
      colorSpec.promptStyle ? `${colorSpec.promptStyle}.` : "",
      `Full-bleed widescreen slide visual for slide ${resolvedSlideIdx} of "${project.name || `${dest}${theme}研学`}" (${dest}, theme: ${theme}).`,
      !sceneOnly && slideContextText ? `Visual scene inspired by slide topic: ${slideContextText}.` : "",
      compositionHint,
      `User specific visual instruction: ${normalizedInstruction}.`,
      "Strictly NO text, NO Chinese characters, NO English letters, NO numbers, NO watermarks, NO logos.",
    ]
      .filter(Boolean)
      .join(" ");

    await generateSingleImageToFile({
      prompt: freshPrompt,
      outputPath: savedPreviewPath,
      size: imageSize,
      config: imageConfig,
      timeoutMs: 120_000,
    });
  } else {
    // 原图局部/保真修改模式：让多模态大模型先看一眼原图，生成只改指定局部的英文精修 Prompt，
    // 绝不混入单反摄影/科技馆模板，且禁止失败后静默退回纯文生图毁掉原图！
    const editPrompt = await buildLocalizedImageEditPrompt({
      sourceImageBuffer: targetMediaBuf,
      instruction: normalizedInstruction,
      userImages: images,
      llmConfig,
    });
    const editRes = await editImageWithModel({
      sourceImageBuffer: targetMediaBuf,
      sourceFileName: targetMediaName,
      prompt: editPrompt,
      outputPath: savedPreviewPath,
      size: imageSize,
      config: imageConfig,
      timeoutMs: 180_000,
      allowTextToImageFallback: false,
    });
    usedEditEndpoint = editRes.usedEditEndpoint;
  }

  const newPngBuffer = await fs.readFile(savedPreviewPath);
  if (newPngBuffer.length < 5_000) {
    throw new Error("新生成的图片体积异常，已中止替换以保护原 PPT 文件。");
  }

  // 检查该 media 文件是否被其他幻灯片共享；若共享则新增独立文件名并仅改本页 rels
  let sharedByOtherSlide = false;
  for (let i = 1; i <= totalSlides; i++) {
    if (i === resolvedSlideIdx) continue;
    const otherPart = slideParts[i - 1];
    const otherRels = otherPart ? zip.files[otherPart.relsPath] : undefined;
    if (!otherRels) continue;
    const otherXml = await otherRels.async("string");
    if (otherXml.includes(`../media/${targetMediaName}`)) {
      sharedByOtherSlide = true;
      break;
    }
  }

  let finalMediaName = targetMediaName;
  if (sharedByOtherSlide || !targetMediaName.toLowerCase().endsWith(".png")) {
    finalMediaName = `image-regen-s${resolvedSlideIdx}-${Date.now()}.png`;
    zip.file(`ppt/media/${finalMediaName}`, newPngBuffer);
    const updatedRelsXml = relsXml.replace(
      `Target="../media/${targetMediaName}"`,
      `Target="../media/${finalMediaName}"`
    );
    zip.file(relsPath, updatedRelsXml);
  } else {
    zip.file(`ppt/media/${targetMediaName}`, newPngBuffer);
  }

  // 若是封面页（P1）或封底页（末页）且用户明确指定了色彩风格（如蓝色科技/中国红），同步协调深色半透明遮罩与强调色条！
  if ((isCoverSlide || isEndingSlide) && colorSpec.matched && zip.files[slideXmlPath]) {
    const origSlideXml = await zip.files[slideXmlPath].async("string");
    let updatedSlideXml = origSlideXml.replace(
      /val="(06101F|071936|0B1F3A|0F172A|0B1120|1E293B|4A080D|3B1E08|0B2E22|24103D|381D08|210F3A)"/gi,
      `val="${colorSpec.coverScrimHex}"`
    );
    // 同步封面/封底上的红金/旧强调色短线到新主题强调色
    updatedSlideXml = updatedSlideXml.replace(
      /val="(9E2A2B|B91C1C|DC2626)"/gi,
      `val="${colorSpec.primaryHex}"`
    );
    if (updatedSlideXml !== origSlideXml) {
      zip.file(slideXmlPath, updatedSlideXml);
    }
  }

  const outBuf = await zip.generateAsync({
    type: "nodebuffer",
    compression: "DEFLATE",
    compressionOptions: { level: 6 },
  });

  const tmpPath = `${targetFile.fullPath}.tmp-${Date.now()}`;
  await fs.writeFile(tmpPath, outBuf);
  await fs.rename(tmpPath, targetFile.fullPath);
  invalidateWorkBuddySnapshotCache();

  return {
    fileName: targetFile.fileName,
    slideIndex: resolvedSlideIdx,
    totalSlides,
    imageSize,
    mediaEntry: `ppt/media/${finalMediaName}`,
    savedPreviewPath,
    updatedAt: new Date().toISOString(),
    usedEditEndpoint,
  };
}

/**
 * 批量顺序重画用户一次点名的多页配图/主视觉（例如「首页和尾页」「2-7张」「所有内页」），每页独立落盘不互相覆盖。
 */
export async function regenerateMultiplePptxSlideImages(params: {
  project: Project;
  slideNumbers: number[];
  styleInstruction: string;
  imageConfig?: ImageGenConfig;
  llmConfig?: LLMRuntimeConfig;
  orgName?: string;
  photoMode?: PhotoModeHint;
  imageEditMode?: "in_place_edit" | "fresh_generate";
  freshGenerate?: boolean;
  preferredFileName?: string | null;
  images?: string[];
}): Promise<RegenerateSlideImageResult[]> {
  const results: RegenerateSlideImageResult[] = [];
  const seenResolved = new Set<number>();

  let targets = params.slideNumbers;
  if (params.slideNumbers.some((n) => n === -2 || n === -3)) {
    try {
      const targetFile = await findTargetPptxFileForProject(
        params.project,
        params.styleInstruction,
        params.preferredFileName
      );
      if (targetFile) {
        const zip = await JSZip.loadAsync(await fs.readFile(targetFile.fullPath));
        const total = (await getOrderedSlideParts(zip)).length || 8;
        targets = resolveSlideIndices(params.slideNumbers, total);
      }
    } catch {
      // fallback
    }
  }

  for (const rawNum of targets) {
    const res = await regeneratePptxSlideImage({
      project: params.project,
      slideNumber: rawNum,
      styleInstruction: params.styleInstruction,
      imageConfig: params.imageConfig,
      llmConfig: params.llmConfig,
      orgName: params.orgName,
      photoMode: params.photoMode,
      imageEditMode: params.imageEditMode,
      freshGenerate: params.freshGenerate,
      preferredFileName: params.preferredFileName,
      images: params.images,
    });
    if (!seenResolved.has(res.slideIndex)) {
      seenResolved.add(res.slideIndex);
      results.push(res);
    }
  }
  return results;
}

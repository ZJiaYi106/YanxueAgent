import fs from "fs/promises";
import path from "path";
import JSZip from "jszip";
import { Project } from "@/types/project";
import { LLMRuntimeConfig } from "@/lib/agent/llm";
import { getWorkBuddyPaths } from "./jobs";
import { findTargetPptxFileForProject } from "./pptxTargetFinder";
import { getOrderedSlideParts } from "./pptxSlideOrder";
import {
  editImageWithModel,
  generateSingleImageToFile,
  ImageGenConfig,
} from "@/lib/image/nyroImageClient";
import {
  buildDocumentaryPhotoDna,
  detectColorPaletteOverride,
  extractSlideNumbersFromText,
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
  const hasImageKeyword =
    /(图片|配图|插图|背景图|主图|封面图|封底图|首图|画面|底图|图|实拍|场景|空镜|视觉|元素)/.test(msg);
  const hasActionKeyword =
    /(重新生成|重画|重做|再生成|换一张|换掉|换成|改成|改为|调整|修改|风格|色调|红色|中国红|暖色|金色|蓝色|科技|绿色|紫色|科技感|国风|插画|实景|实拍)/.test(
      msg
    );

  if (!hasImageKeyword || !hasActionKeyword) return null;
  if (slideNumbers.length === 0 && !/(重新生成|重画|换一张|换掉).*(图片|配图|封面|插图|背景图)/.test(msg)) {
    return null;
  }

  const finalSlides = slideNumbers.length > 0 ? slideNumbers : [1];
  return {
    slideNumbers: finalSlides,
    slideNumber: finalSlides[0],
    styleInstruction: msg,
  };
}

function detectPngTargetSize(buf: Buffer): "1536x1024" | "1024x1536" | "1024x1024" {
  // PNG header signature: 89 50 4E 47 0D 0A 1A 0A, IHDR width at 16..20, height at 20..24
  if (buf.length >= 24 && buf[0] === 0x89 && buf[1] === 0x50 && buf[2] === 0x4e && buf[3] === 0x47) {
    const w = buf.readUInt32BE(16);
    const h = buf.readUInt32BE(20);
    if (w > 0 && h > 0) {
      const ratio = w / h;
      if (ratio >= 1.15) return "1536x1024";
      if (ratio <= 0.85) return "1024x1536";
      return "1024x1024";
    }
  }
  return "1536x1024";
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
}

/**
 * 真正调用 gpt-image-2.6 重新生成指定页配图，并通过 JSZip 原地热替换收件箱真实 .pptx 内对应幻灯片的图片，
 * 其余页面与全部文字内容一字不动，替换后立即触发前端画布刷新！
 */
export async function regeneratePptxSlideImage(params: {
  project: Project;
  slideNumber: number;
  styleInstruction: string;
  imageConfig?: ImageGenConfig;
  llmConfig?: LLMRuntimeConfig;
  orgName?: string;
  photoMode?: PhotoModeHint;
  freshGenerate?: boolean;
}): Promise<RegenerateSlideImageResult> {
  const {
    project,
    slideNumber,
    styleInstruction,
    imageConfig,
    llmConfig,
    orgName,
    photoMode = "auto",
    freshGenerate,
  } = params;
  const normalizedInstruction = normalizePhotoIntentText(styleInstruction);
  const { syncDir } = getWorkBuddyPaths();

  const targetFile = await findTargetPptxFileForProject(project, normalizedInstruction);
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

  const imageSize = detectPngTargetSize(targetMediaBuf);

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
  const colorSpec = detectColorPaletteOverride(normalizedInstruction);
  const sceneOnly =
    photoMode === "scene_only" ||
    (photoMode === "auto" && wantsSceneOnlyPhotography(normalizedInstruction));
  const useFreshGen =
    freshGenerate !== undefined
      ? freshGenerate || sceneOnly
      : wantsFreshImageOverEdit(normalizedInstruction);
  const photoBaseStyle = buildDocumentaryPhotoDna(normalizedInstruction, photoMode);

  const regenDir = path.join(syncDir, "assets", "regen");
  await fs.mkdir(regenDir, { recursive: true });
  const savedPreviewPath = path.join(regenDir, `slide_${resolvedSlideIdx}_${Date.now()}.png`);

  const compositionHint = sceneOnly
    ? isCoverSlide
      ? `Wide-angle architectural real-world photograph of a futuristic modern science museum and glowing blue-tech glass innovation hall in ${dest}, clean darker architectural breathing space on the left half for white title overlay and luminous high-tech exhibition structures on the right half, ABSOLUTELY NO people, NO students.`
      : isEndingSlide
      ? `Atmospheric wide-angle architectural real-world photograph of a modern blue-illuminated science museum atrium and starry high-tech planetarium space in ${dest}, calm inspiring depth, ABSOLUTELY NO people, NO students.`
      : `Clean wide-angle architectural & modern exhibition space photograph in ${dest} related to "${theme}", ABSOLUTELY NO people, NO students.`
    : isCoverSlide
    ? "Iconic documentary composition with clean darker visual breathing space on the left half for title overlay and vivid authentic real-world scene on the right half."
    : "Clean high-resolution documentary photograph, balanced authentic composition.";

  const prompt = [
    `${photoBaseStyle}`,
    `${colorSpec.promptStyle}.`,
    `Full-bleed widescreen slide photograph for slide ${resolvedSlideIdx} of "${project.name || `${dest}${theme}研学`}" (${dest}, theme: ${theme}).`,
    !sceneOnly && slideContextText ? `Visual scene inspired by slide topic: ${slideContextText}.` : "",
    compositionHint,
    `User specific visual instruction: ${normalizedInstruction}.`,
    "Strictly NO text, NO Chinese characters, NO English letters, NO numbers, NO watermarks, NO logos.",
  ]
    .filter(Boolean)
    .join(" ");

  // 若用户明确要求更换主体（如从人物实拍改为纯场景实拍）或重画，直接调用全新文生图，避免 /images/edits 残留旧图人物！
  if (useFreshGen) {
    await generateSingleImageToFile({
      prompt,
      outputPath: savedPreviewPath,
      size: imageSize,
      config: imageConfig,
      timeoutMs: 85_000,
    });
  } else {
    await editImageWithModel({
      sourceImageBuffer: targetMediaBuf,
      sourceFileName: targetMediaName,
      prompt,
      outputPath: savedPreviewPath,
      size: imageSize,
      config: imageConfig,
      timeoutMs: 85_000,
    });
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

  return {
    fileName: targetFile.fileName,
    slideIndex: resolvedSlideIdx,
    totalSlides,
    imageSize,
    mediaEntry: `ppt/media/${finalMediaName}`,
    savedPreviewPath,
    updatedAt: new Date().toISOString(),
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
  freshGenerate?: boolean;
}): Promise<RegenerateSlideImageResult[]> {
  const results: RegenerateSlideImageResult[] = [];
  const seenResolved = new Set<number>();

  let targets = params.slideNumbers;
  if (params.slideNumbers.some((n) => n === -2 || n === -3)) {
    try {
      const targetFile = await findTargetPptxFileForProject(params.project, params.styleInstruction);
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
      freshGenerate: params.freshGenerate,
    });
    if (!seenResolved.has(res.slideIndex)) {
      seenResolved.add(res.slideIndex);
      results.push(res);
    }
  }
  return results;
}

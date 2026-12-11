import fs from "fs/promises";
import path from "path";
import JSZip from "jszip";
import { Project } from "@/types/project";
import { getWorkBuddyPaths } from "./jobs";
import {
  detectImageAspectSize,
  findTargetPptxFileForProject,
} from "./pptxTargetFinder";
import { getOrderedSlideParts } from "./pptxSlideOrder";
import {
  editImageWithModel,
  ImageGenConfig,
  resolveImageGenConfig,
} from "@/lib/image/nyroImageClient";
import {
  BackgroundColorSpec,
  detectBackgroundColorHex,
  detectColorPaletteOverride,
  extractSlideNumbersFromText,
  normalizePhotoIntentText,
  resolveSlideIndices,
} from "./slideEditUtils";

export interface SlideStyleEditIntent {
  slideNumbers: number[];
  colorSpec: BackgroundColorSpec;
  alsoHarmonizeAccents: boolean;
  instruction: string;
}

/**
 * 识别用户在对话框中要求「只改某页/多页/全部页面的背景色、底色或整体配色主题」的离线兜底解析器。
 */
export function parseSlideStyleEditRequest(message: string): SlideStyleEditIntent | null {
  const msg = normalizePhotoIntentText(message.trim());
  if (!msg) return null;

  if (
    /(图片|配图|插图|背景图|主图|实拍|重画|重新生成|换一张|场景|空镜|卡片|三栏|两栏|四宫格|去掉|删掉|删除|预算|报价|金额|标题|文字|文案|字号|居中|红条|色带|白字|加一个|增加)/.test(
      msg
    )
  ) {
    return null;
  }

  const hasBgOrColorTarget = /(背景|底色|底板|背景色|背景颜色|色调|配色|主题色|主题)/.test(msg);
  const hasAction = /(改|换|调|变|设|统一|换成|改成|改为|变成|调整|修改)/.test(msg);
  if (!hasBgOrColorTarget || !hasAction) return null;

  const colorSpec = detectBackgroundColorHex(msg);
  if (!colorSpec) return null;

  const slideNumbers = extractSlideNumbersFromText(msg);
  const finalSlides =
    slideNumbers.length > 0
      ? slideNumbers
      : /(全部|所有|整份|整体)/.test(msg)
      ? [-3]
      : /(背景|底色).*(都|统一|全部)|都.*(改成|换成).*(背景|底色)/.test(msg)
      ? [-2]
      : [];

  if (finalSlides.length === 0) return null;

  const alsoHarmonizeAccents = /(主题|配色|风格|色调)/.test(msg);
  return {
    slideNumbers: finalSlides,
    colorSpec,
    alsoHarmonizeAccents,
    instruction: msg,
  };
}

// ==================== 基于 HSL 色彩学的通用颜色分类器（彻底告别死板 HEX 白名单！） ====================
function hexToHsl(hex: string): { h: number; s: number; l: number } {
  const clean = hex.replace(/^#/, "");
  const r = parseInt(clean.slice(0, 2), 16) / 255;
  const g = parseInt(clean.slice(2, 4), 16) / 255;
  const b = parseInt(clean.slice(4, 6), 16) / 255;
  const max = Math.max(r, g, b);
  const min = Math.min(r, g, b);
  const l = (max + min) / 2;
  let h = 0;
  let s = 0;
  if (max !== min) {
    const d = max - min;
    s = l > 0.5 ? d / (2 - max - min) : d / (max + min);
    switch (max) {
      case r:
        h = (g - b) / d + (g < b ? 6 : 0);
        break;
      case g:
        h = (b - r) / d + 2;
        break;
      case b:
        h = (r - g) / d + 4;
        break;
    }
    h *= 60;
  }
  return { h, s, l };
}

function hslToHex(h: number, s: number, l: number): string {
  const hn = ((h % 360) + 360) % 360;
  const c = (1 - Math.abs(2 * l - 1)) * s;
  const x = c * (1 - Math.abs(((hn / 60) % 2) - 1));
  const m = l - c / 2;
  let r = 0,
    g = 0,
    b = 0;
  if (hn < 60) [r, g, b] = [c, x, 0];
  else if (hn < 120) [r, g, b] = [x, c, 0];
  else if (hn < 180) [r, g, b] = [0, c, x];
  else if (hn < 240) [r, g, b] = [0, x, c];
  else if (hn < 300) [r, g, b] = [x, 0, c];
  else [r, g, b] = [c, 0, x];
  const toHex = (v: number) =>
    Math.round(Math.max(0, Math.min(1, v + m)) * 255)
      .toString(16)
      .padStart(2, "0")
      .toUpperCase();
  return `${toHex(r)}${toHex(g)}${toHex(b)}`;
}

/**
 * 根据目标色推导整套完整主题色板（浅背景、细边框、深主色、亮强调色、封面深色护眼遮罩）
 */
function deriveCompleteThemePalette(
  colorSpec: BackgroundColorSpec,
  instruction: string
): {
  bgHex: string;
  borderHex: string;
  accentPrimary: string;
  accentSecondary: string;
  coverScrimHex: string;
  coverBrightAccent: string;
  imageTonePrompt: string;
} {
  const override = detectColorPaletteOverride(`${colorSpec.label} ${instruction}`);
  const bgHex = colorSpec.bgHex.replace(/^#/, "").toUpperCase();
  const bgHsl = hexToHsl(bgHex);

  // 若背景色本身带有色相（饱和度 > 0.12），基于该色相自动推导配套深/亮色，无需枚举每种颜色名
  const hue = override.matched ? hexToHsl(override.primaryHex).h : bgHsl.h;
  const isNeutral = !override.matched && bgHsl.s < 0.1;

  const borderHex =
    colorSpec.borderHex?.replace(/^#/, "").toUpperCase() ||
    (isNeutral ? "D6D3CD" : hslToHex(hue, Math.min(0.45, Math.max(0.22, bgHsl.s * 0.85)), 0.84));
  const accentPrimary =
    colorSpec.accentPrimary?.replace(/^#/, "").toUpperCase() ||
    (override.matched ? override.primaryHex : isNeutral ? "1F1E1C" : hslToHex(hue, 0.56, 0.3));
  const accentSecondary =
    colorSpec.accentSecondary?.replace(/^#/, "").toUpperCase() ||
    (override.matched ? override.secondaryHex : isNeutral ? "52524E" : hslToHex(hue, 0.62, 0.44));
  const coverScrimHex = override.matched
    ? override.coverScrimHex
    : isNeutral
    ? "18181B"
    : hslToHex(hue, 0.58, 0.11);
  const coverBrightAccent = isNeutral ? "E5E7EB" : hslToHex(hue, 0.72, 0.62);

  const imageTonePrompt = override.matched
    ? override.promptStyle
    : `Harmonious ${colorSpec.label} (${bgHex}) architectural & modern exhibition atmosphere with subtle natural lighting in ${colorSpec.label} tone`;

  return {
    bgHex,
    borderHex,
    accentPrimary,
    accentSecondary,
    coverScrimHex,
    coverBrightAccent,
    imageTonePrompt,
  };
}

/**
 * 判断一个幻灯片是否是「全出血大图海报页」（如封面 P01、封底末页）：
 * 典型特征是拥有半透明深色护眼遮罩（<a:alpha>）且包含至少 1 张位图。
 */
function isFullBleedPosterSlide(xml: string, slideIdx: number, totalSlides: number): boolean {
  const hasPic = /<p:pic>/.test(xml);
  const hasOverlay = /<a:alpha\s+val="\d+"\s*\/>|<a:gradFill\b/.test(xml);
  return hasPic && hasOverlay && (slideIdx === 1 || slideIdx === totalSlides);
}

/**
 * 判断某个十六进制色是否为「浅色画布/底板底色」（亮度 >= 0.87 且排除纯白卡片 FFFFFF）
 */
function isLightCanvasTintHex(hex: string): boolean {
  const up = hex.toUpperCase();
  if (up === "FFFFFF" || up === "FEFEFE") return false;
  const { l } = hexToHsl(up);
  return l >= 0.87;
}

/**
 * 判断某个十六进制色是否为「中浅色细边框」（亮度 0.72~0.94）
 */
function isLightBorderHex(hex: string): boolean {
  const up = hex.toUpperCase();
  if (up === "FFFFFF") return false;
  const { l } = hexToHsl(up);
  return l >= 0.7 && l <= 0.95;
}

/**
 * 判断某个十六进制色是否为「非中性强调主色」（排除黑/白/深灰/浅灰正文色，只匹配有明显色相饱和度的蓝/红/绿/紫/金强调色）
 */
function isSaturatedAccentHex(hex: string): boolean {
  const up = hex.toUpperCase();
  // 保护正文墨黑与中性暖灰
  if (["1F1E1C", "151514", "57534E", "52524E", "8C857B", "78716C", "FFFFFF", "000000"].includes(up)) {
    return false;
  }
  const { s, l } = hexToHsl(up);
  return s >= 0.24 && l >= 0.14 && l <= 0.78;
}

export interface ApplySlideStyleEditResult {
  fileName: string;
  slideIndices: number[];
  retonedPosterSlides: number[];
  totalSlides: number;
  colorLabel: string;
  bgHex: string;
  updatedAt: string;
}

/**
 * 全栈无损主题与背景色切换引擎：
 * 1. 内页（2..N-1）：基于 HSL 色彩学无死角替换 `<p:bg>`、所有浅色底板面板（不再受旧色白名单限制！）、
 *    细边框色与强调色条，100% 保留原有实拍照片、文字与排版。
 * 2. 首尾全出血海报页（P1 / 末页）：若包含在目标页中，自动将半透明深色遮罩与发光强调线切换为配套深/亮主题色，
 *    且当用户要求「全套换主题色」时，并发调用 gpt-image-2.6 图生图（/images/edits）将封面/封底背景大片无缝换色调！
 */
export async function applyPptxSlideStyleEdit(params: {
  project: Project;
  intent: SlideStyleEditIntent;
  imageConfig?: ImageGenConfig;
  preferredFileName?: string | null;
}): Promise<ApplySlideStyleEditResult> {
  const { project, intent, imageConfig, preferredFileName } = params;
  const { syncDir } = getWorkBuddyPaths();

  const targetFile = await findTargetPptxFileForProject(
    project,
    intent.instruction,
    preferredFileName
  );
  if (!targetFile) {
    throw new Error("收件箱中暂无可修改的 .pptx 成品，请先生成 PPT 后再调整页面主题或背景色。");
  }

  const rawPptx = await fs.readFile(targetFile.fullPath);
  const zip = await JSZip.loadAsync(rawPptx);

  const slideParts = await getOrderedSlideParts(zip);

  const totalSlides = slideParts.length;
  if (totalSlides === 0) {
    throw new Error(`文件「${targetFile.fileName}」中未找到有效幻灯片。`);
  }

  const resolvedIndices = resolveSlideIndices(intent.slideNumbers, totalSlides);
  const palette = deriveCompleteThemePalette(intent.colorSpec, intent.instruction);
  const resolvedImgCfg = resolveImageGenConfig(imageConfig);

  const posterSlidesToRetone: number[] = [];

  for (const idx of resolvedIndices) {
    const slidePath = slideParts[idx - 1]?.slidePath || "";
    const entry = slidePath ? zip.files[slidePath] : undefined;
    if (!entry) continue;

    let xml = await entry.async("string");
    const isPoster = isFullBleedPosterSlide(xml, idx, totalSlides);

    if (isPoster) {
      // ==================== 首尾全出血海报页：更新深色半透明遮罩 + 亮色科技线条 ====================
      if (/<p:bg>[\s\S]*?<\/p:bg>/.test(xml)) {
        xml = xml.replace(
          /<p:bg>[\s\S]*?<\/p:bg>/,
          `<p:bg><p:bgPr><a:solidFill><a:srgbClr val="${palette.coverScrimHex}"/></a:solidFill><a:effectLst/></p:bgPr></p:bg>`
        );
      }

      // 替换所有带透明度的深色遮罩色（如 071936 / 4A080D / 0B2B21 -> 新主题深色护眼遮罩）
      xml = xml.replace(
        /<a:srgbClr\s+val="([0-9A-Fa-f]{6})">(\s*<a:alpha\s+val="\d+"\s*\/>)/gi,
        (match, hex: string, alphaTag: string) => {
          const { l, s } = hexToHsl(hex);
          if (l < 0.28) {
            return `<a:srgbClr val="${palette.coverScrimHex}">${alphaTag}`;
          }
          if (s >= 0.3 && l >= 0.28 && l <= 0.75) {
            return `<a:srgbClr val="${palette.coverBrightAccent}">${alphaTag}`;
          }
          return match;
        }
      );

      // 替换海报上的高饱和强调细线与眉标色（如 0EA5E9 / 38BDF8 / C88A2E -> 新主题亮色强调）
      xml = xml.replace(/<a:srgbClr\s+val="([0-9A-Fa-f]{6})"\s*\/>/gi, (match, hex: string) => {
        const { s, l } = hexToHsl(hex);
        if (s >= 0.32 && l >= 0.25 && l <= 0.72) {
          return `<a:srgbClr val="${palette.coverBrightAccent}"/>`;
        }
        return match;
      });

      if (resolvedImgCfg.enabled) {
        posterSlidesToRetone.push(idx);
      }
    } else {
      // ==================== 内页：HSL 色彩学无死角替换背景 + 浅色面板 + 细边框 + 强调色 ====================
      const prevBgMatch = xml.match(/<p:bg>[\s\S]*?<a:srgbClr\s+val="([0-9A-Fa-f]{6})"/);
      const prevBgHex = prevBgMatch ? prevBgMatch[1].toUpperCase() : "";

      // 1. 更新或插入 <p:bg> 背景纯色填充
      if (/<p:bg>[\s\S]*?<\/p:bg>/.test(xml)) {
        xml = xml.replace(
          /<p:bg>[\s\S]*?<\/p:bg>/,
          `<p:bg><p:bgPr><a:solidFill><a:srgbClr val="${palette.bgHex}"/></a:solidFill><a:effectLst/></p:bgPr></p:bg>`
        );
      } else if (xml.includes("<p:cSld>")) {
        xml = xml.replace(
          "<p:cSld>",
          `<p:cSld><p:bg><p:bgPr><a:solidFill><a:srgbClr val="${palette.bgHex}"/></a:solidFill><a:effectLst/></p:bgPr></p:bg>`
        );
      }

      // 2. 无死角更新页面内所有细边框色（<a:ln> 内的浅色边框）
      xml = xml.replace(
        /(<a:ln\b[^>]*>[\s\S]{0,160}?<a:srgbClr\s+val=")([0-9A-Fa-f]{6})(")/gi,
        (match, prefix: string, hex: string, suffix: string) => {
          if (isLightBorderHex(hex)) {
            return `${prefix}${palette.borderHex}${suffix}`;
          }
          if (intent.alsoHarmonizeAccents && isSaturatedAccentHex(hex)) {
            return `${prefix}${palette.accentPrimary}${suffix}`;
          }
          return match;
        }
      );

      // 3. 无死角更新所有 <a:solidFill>：
      //    - 浅色画布/底板色（如旧 F5FAFE / EBF4FC / F8F5F0 等，无论此前是什么色号！）-> 新 bgHex
      //    - 若需要统一主题配色，所有高饱和旧主题强调色（如旧蓝 1D4E7A / 2C5F8D / 4A90C2、旧红 9E2A2B、旧金 C88A2E）-> 新主题主/辅色
      xml = xml.replace(
        /(<a:solidFill>\s*<a:srgbClr\s+val=")([0-9A-Fa-f]{6})(")/gi,
        (match, prefix: string, hex: string, suffix: string) => {
          const up = hex.toUpperCase();
          if (up === palette.bgHex) return match;
          if ((prevBgHex && up === prevBgHex) || isLightCanvasTintHex(up)) {
            return `${prefix}${palette.bgHex}${suffix}`;
          }
          if (intent.alsoHarmonizeAccents && isSaturatedAccentHex(up)) {
            const { l } = hexToHsl(up);
            return `${prefix}${l > 0.44 ? palette.accentSecondary : palette.accentPrimary}${suffix}`;
          }
          return match;
        }
      );
    }

    // XML 闭合防线：仅校验 srgbClr 6位色号属性（避免误伤 <a:gd> / <a:spcPct> 等数字型 val 属性）
    if (/<a:srgbClr\s+val="[0-9A-Fa-f]{7,}/i.test(xml)) {
      throw new Error(`第 ${idx} 页 XML 色值校验失败，已中止写入以保护原文件。`);
    }

    zip.file(slidePath, xml);
  }

  // 并发为目标里的全出血首/尾海报页调用 gpt-image-2.6 图生图（/images/edits）无缝同步主题色调！
  const retonedPosterSlides: number[] = [];
  if (posterSlidesToRetone.length > 0) {
    const regenDir = path.join(syncDir, "assets", "regen");
    await fs.mkdir(regenDir, { recursive: true });

    await Promise.all(
      posterSlidesToRetone.map(async (slideIdx) => {
        const relsPath = slideParts[slideIdx - 1]?.relsPath || "";
        const relsEntry = relsPath ? zip.files[relsPath] : undefined;
        if (!relsEntry) return;
        const relsXml = await relsEntry.async("string");
        const mediaCandidates = Array.from(relsXml.matchAll(/Target="\.\.\/media\/([^"]+)"/g))
          .map((m) => m[1])
          .filter((name) => /\.(png|jpe?g|webp)$/i.test(name));
        if (mediaCandidates.length === 0) return;

        // 选取该海报页体积最大的主背景图
        let targetMedia = mediaCandidates[0];
        let targetBuf: Buffer<ArrayBufferLike> = Buffer.alloc(0);
        for (const cand of mediaCandidates) {
          const e = zip.files[`ppt/media/${cand}`];
          if (!e) continue;
          const b = await e.async("nodebuffer");
          if (b.length >= targetBuf.length) {
            targetBuf = b;
            targetMedia = cand;
          }
        }
        if (targetBuf.length < 5_000) return;

        const outPath = path.join(regenDir, `slide_${slideIdx}_theme_${Date.now()}.png`);
        const retonePrompt = [
          `Re-grade and restyle this architectural photograph into a cohesive ${intent.colorSpec.label} visual theme: ${palette.imageTonePrompt}.`,
          "Keep the modern real-world architectural exhibition hall composition, realistic glass/steel lighting, and clean depth, while shifting all ambient glow, architectural lights, and atmosphere decisively into the requested color theme.",
          "STRICTLY photorealistic real-world DSLR architectural photograph — ABSOLUTELY NO people, NO students, NO cartoon, NO illustration, NO text, NO letters, NO numbers, NO watermarks.",
        ].join(" ");

        try {
          const targetImgSize = detectImageAspectSize(targetBuf);
          await editImageWithModel({
            sourceImageBuffer: targetBuf,
            sourceFileName: targetMedia,
            prompt: retonePrompt,
            outputPath: outPath,
            size: targetImgSize,
            config: imageConfig,
            timeoutMs: 75_000,
          });
          const newBuf = await fs.readFile(outPath);
          if (newBuf.length >= 5_000) {
            zip.file(`ppt/media/${targetMedia}`, newBuf);
            retonedPosterSlides.push(slideIdx);
          }
        } catch {
          // 即使生图超时也保留已完成切换的深色主题遮罩与强调色
        }
      })
    );
  }

  const outBuf = await zip.generateAsync({
    type: "nodebuffer",
    compression: "DEFLATE",
    compressionOptions: { level: 6 },
  });

  const tmpPath = `${targetFile.fullPath}.tmp-${Date.now()}`;
  await fs.writeFile(tmpPath, outBuf);
  await fs.rename(tmpPath, targetFile.fullPath);

  retonedPosterSlides.sort((a, b) => a - b);

  return {
    fileName: targetFile.fileName,
    slideIndices: resolvedIndices,
    retonedPosterSlides,
    totalSlides,
    colorLabel: intent.colorSpec.label,
    bgHex: palette.bgHex,
    updatedAt: new Date().toISOString(),
  };
}

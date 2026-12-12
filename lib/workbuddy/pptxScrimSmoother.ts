import fs from "fs/promises";
import JSZip from "jszip";
import { getOrderedSlideParts } from "./pptxSlideOrder";

const EMU_PER_IN = 914400;

interface ScrimRectNode {
  start: number;
  end: number;
  rawXml: string;
  x: number;
  y: number;
  w: number;
  h: number;
  hex: string;
  alpha: number; // 0..100000
}

function hexLuminance(hex: string): number {
  const clean = hex.replace(/^#/, "");
  if (clean.length !== 6) return 1;
  const r = parseInt(clean.slice(0, 2), 16) / 255;
  const g = parseInt(clean.slice(2, 4), 16) / 255;
  const b = parseInt(clean.slice(4, 6), 16) / 255;
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
}

function buildLinearGradFillXml(
  hex: string,
  angDeg: number,
  stops: Array<{ posPct: number; alpha: number }>
): string {
  const angVal = Math.round(angDeg * 60000);
  const gsXml = stops
    .map((s) => {
      const pos = Math.max(0, Math.min(100000, Math.round(s.posPct * 1000)));
      const a = Math.max(0, Math.min(100000, Math.round(s.alpha)));
      return `<a:gs pos="${pos}"><a:srgbClr val="${hex.toUpperCase()}"><a:alpha val="${a}"/></a:srgbClr></a:gs>`;
    })
    .join("");
  return `<a:gradFill rotWithShape="1"><a:gsLst>${gsXml}</a:gsLst><a:lin ang="${angVal}" scaled="1"/></a:gradFill>`;
}

/**
 * 扫描页面中所有「无文字、无边框、半透明深色纯色遮罩矩形」（<p:sp> + <a:solidFill> + <a:alpha>）
 */
function findSolidScrimRects(slideXml: string): ScrimRectNode[] {
  const results: ScrimRectNode[] = [];
  const re = /<p:sp\b[^>]*>[\s\S]*?<\/p:sp>/g;
  let m: RegExpExecArray | null;

  while ((m = re.exec(slideXml)) !== null) {
    const raw = m[0];
    // 跳过含文字的形状
    const texts = Array.from(raw.matchAll(/<a:t>([^<]*)<\/a:t>/g))
      .map((t) => t[1].trim())
      .filter(Boolean);
    if (texts.length > 0) continue;

    // 必须是矩形（rect 或缺省 prstGeom），排除圆角卡片/圆形徽章
    const geomMatch = raw.match(/<a:prstGeom\s+prst="([^"]+)"/);
    if (geomMatch && geomMatch[1] !== "rect") continue;

    // 必须包含带透明度的 solidFill（且不是已升级过的 gradFill）
    if (/<a:gradFill\b/.test(raw)) continue;
    const spPr = raw.match(/<p:spPr[\s\S]*?<\/p:spPr>/)?.[0] || "";
    const solidFill = spPr.match(
      /<a:solidFill>\s*<a:srgbClr\s+val="([0-9A-Fa-f]{6})">\s*<a:alpha\s+val="(\d+)"\s*\/>\s*<\/a:srgbClr>\s*<\/a:solidFill>/
    );
    if (!solidFill) continue;

    const hex = solidFill[1].toUpperCase();
    const alpha = parseInt(solidFill[2], 10);
    // 只处理深色半透明护眼遮罩（alpha 10%..95%，暗色系 luminance < 0.35）
    if (alpha < 10000 || alpha > 95000) continue;
    if (hexLuminance(hex) > 0.35) continue;

    const off = spPr.match(/<a:off\s+x="(-?\d+)"\s+y="(-?\d+)"/);
    const ext = spPr.match(/<a:ext\s+cx="(\d+)"\s+cy="(\d+)"/);
    if (!off || !ext) continue;

    const x = parseInt(off[1], 10) / EMU_PER_IN;
    const y = parseInt(off[2], 10) / EMU_PER_IN;
    const w = parseInt(ext[1], 10) / EMU_PER_IN;
    const h = parseInt(ext[2], 10) / EMU_PER_IN;

    // 过滤细装饰线/小图标，仅针对大面积遮罩
    if (w < 3.5 || h < 0.8) continue;

    results.push({
      start: m.index,
      end: m.index + raw.length,
      rawXml: raw,
      x,
      y,
      w,
      h,
      hex,
      alpha,
    });
  }

  return results;
}

/**
 * 将叠放在一起产生「硬切分界线（涂层差异）」的两块半透明纯色矩形遮罩，
 * 无损合并升级为 1 块原生 OOXML 五段式平滑线性渐变（<a:gradFill>）！
 * 兼容 PowerPoint / Keynote / WPS 以及网页端 PptxVisualViewer，彻底消除生硬色块断层！
 */
export function upgradeStackedScrimsToSmoothGradient(slideXml: string): {
  xml: string;
  upgradedCount: number;
} {
  const scrims = findSolidScrimRects(slideXml);
  if (scrims.length < 2) {
    return { xml: slideXml, upgradedCount: 0 };
  }

  const replacements = new Map<number, string>(); // index in scrims -> replacement xml ("" to delete)
  const consumed = new Set<number>();
  let upgradedCount = 0;

  for (let i = 0; i < scrims.length; i++) {
    if (consumed.has(i)) continue;
    const base = scrims[i];

    for (let j = i + 1; j < scrims.length; j++) {
      if (consumed.has(j)) continue;
      const over = scrims[j];

      const sameX = Math.abs(over.x - base.x) <= 0.2;
      const sameW = Math.abs(over.w - base.w) <= 0.2;
      const sameY = Math.abs(over.y - base.y) <= 0.2;
      const sameH = Math.abs(over.h - base.h) <= 0.2;
      const sameBottom = Math.abs(over.y + over.h - (base.y + base.h)) <= 0.2;
      const sameRight = Math.abs(over.x + over.w - (base.x + base.w)) <= 0.2;

      const combinedAlpha = Math.min(
        92000,
        Math.round((1 - (1 - base.alpha / 100000) * (1 - over.alpha / 100000)) * 100000)
      );
      const gradHex = over.hex || base.hex;

      let gradFillXml: string | null = null;

      // Case A: 纵向底部加暗叠层（如竖版手册 P1 封面、P6 顶部徽章头图）
      if (sameX && sameW && sameBottom && over.y > base.y + 0.15 && over.h < base.h - 0.15) {
        const splitPct = Math.round(((over.y - base.y) / base.h) * 100);
        const aTop = Math.min(base.alpha, 44000);
        gradFillXml = buildLinearGradFillXml(gradHex, 90, [
          { posPct: 0, alpha: Math.round(aTop * 0.65) },
          { posPct: Math.max(14, splitPct - 24), alpha: Math.round(aTop * 0.88) },
          { posPct: splitPct, alpha: Math.round(aTop * 0.48 + combinedAlpha * 0.52) },
          { posPct: Math.min(92, splitPct + 20), alpha: Math.round(combinedAlpha * 0.94) },
          { posPct: 100, alpha: combinedAlpha },
        ]);
      }
      // Case B: 纵向顶部加暗叠层
      else if (sameX && sameW && sameY && over.h < base.h - 0.15) {
        const splitPct = Math.round((over.h / base.h) * 100);
        const aBottom = Math.min(base.alpha, 38000);
        gradFillXml = buildLinearGradFillXml(gradHex, 90, [
          { posPct: 0, alpha: combinedAlpha },
          { posPct: Math.max(14, splitPct - 20), alpha: Math.round(combinedAlpha * 0.92) },
          { posPct: splitPct, alpha: Math.round(combinedAlpha * 0.52 + aBottom * 0.48) },
          { posPct: Math.min(90, splitPct + 22), alpha: Math.round(aBottom * 1.15) },
          { posPct: 100, alpha: Math.round(aBottom * 0.72) },
        ]);
      }
      // Case C: 横向左半屏加暗叠层（如 16:9 方案封面 P1、封底末页）
      else if (sameY && sameH && sameX && over.w < base.w - 0.5) {
        const splitPct = Math.round((over.w / base.w) * 100);
        const aRight = Math.min(base.alpha, 24000);
        gradFillXml = buildLinearGradFillXml(gradHex, 0, [
          { posPct: 0, alpha: combinedAlpha },
          { posPct: Math.max(18, splitPct - 24), alpha: Math.round(combinedAlpha * 0.94) },
          { posPct: splitPct, alpha: Math.round(combinedAlpha * 0.52 + aRight * 0.48) },
          { posPct: Math.min(88, splitPct + 22), alpha: Math.round(aRight * 1.25) },
          { posPct: 100, alpha: Math.round(aRight * 0.7) },
        ]);
      }
      // Case D: 横向右半屏加暗叠层
      else if (sameY && sameH && sameRight && over.x > base.x + 0.5) {
        const splitPct = Math.round(((over.x - base.x) / base.w) * 100);
        const aLeft = Math.min(base.alpha, 24000);
        gradFillXml = buildLinearGradFillXml(gradHex, 0, [
          { posPct: 0, alpha: Math.round(aLeft * 0.7) },
          { posPct: Math.max(14, splitPct - 22), alpha: Math.round(aLeft * 1.25) },
          { posPct: splitPct, alpha: Math.round(aLeft * 0.48 + combinedAlpha * 0.52) },
          { posPct: Math.min(88, splitPct + 24), alpha: Math.round(combinedAlpha * 0.94) },
          { posPct: 100, alpha: combinedAlpha },
        ]);
      }

      if (gradFillXml) {
        let upgradedBaseXml = base.rawXml.replace(
          /<a:solidFill>\s*<a:srgbClr\s+val="[0-9A-Fa-f]{6}">\s*<a:alpha\s+val="\d+"\s*\/>\s*<\/a:srgbClr>\s*<\/a:solidFill>/,
          gradFillXml
        );
        // 同步清除 pptxgenjs 可能残留的 1pt 实线边框，避免渐变块边缘出现细黑框！
        upgradedBaseXml = upgradedBaseXml.replace(/<a:ln\b[^>]*>[\s\S]*?<\/a:ln>/, "<a:ln><a:noFill/></a:ln>");
        replacements.set(i, upgradedBaseXml);
        replacements.set(j, ""); // 删除硬边叠加层
        consumed.add(i);
        consumed.add(j);
        upgradedCount += 1;
        break;
      }
    }
  }

  if (upgradedCount === 0) {
    return { xml: slideXml, upgradedCount: 0 };
  }

  // 从后向前按偏移安全替换，其余元素字节级原封不动
  const sortedIndices = Array.from(replacements.keys()).sort((a, b) => scrims[b].start - scrims[a].start);
  let outXml = slideXml;
  for (const idx of sortedIndices) {
    const node = scrims[idx];
    const rep = replacements.get(idx) ?? node.rawXml;
    outXml = outXml.slice(0, node.start) + rep + outXml.slice(node.end);
  }

  return { xml: outXml, upgradedCount };
}

/**
 * 检测并修复「竖条阵列模拟渐变」伪劣遮罩：生成端有时用几十根窄竖条（各自不同透明度、且带不透明描边）
 * 手工模拟左深右浅渐变——肉眼呈现为整页竖条纹。识别特征：同色、同高、窄幅、等间距、≥6根、透明度有变化。
 * 修复：整组替换为 1 块原生 OOXML 水平线性渐变矩形（无描边），位置与z-order沿用第一根竖条。
 */
function upgradeStripArrayGradient(slideXml: string): { xml: string; upgradedCount: number } {
  const strips: ScrimRectNode[] = [];
  const re = /<p:sp\b[^>]*>[\s\S]*?<\/p:sp>/g;
  let m: RegExpExecArray | null;
  while ((m = re.exec(slideXml)) !== null) {
    const raw = m[0];
    // 跳过含文字形状
    if (/<a:t>[^<]*[^\s<][^<]*<\/a:t>/.test(raw)) {
      const texts = Array.from(raw.matchAll(/<a:t>([^<]*)<\/a:t>/g)).map((t) => t[1].trim()).filter(Boolean);
      if (texts.length > 0) continue;
    }
    const geomMatch = raw.match(/<a:prstGeom\s+prst="([^"]+)"/);
    if (geomMatch && geomMatch[1] !== "rect") continue;
    if (/<a:gradFill\b/.test(raw)) continue;
    const spPr = raw.match(/<p:spPr[\s\S]*?<\/p:spPr>/)?.[0] || "";
    const solidFill = spPr.match(
      /<a:solidFill>\s*<a:srgbClr\s+val="([0-9A-Fa-f]{6})">\s*<a:alpha\s+val="(\d+)"\s*\/>\s*<\/a:srgbClr>\s*<\/a:solidFill>/
    );
    if (!solidFill) continue;
    const hex = solidFill[1].toUpperCase();
    const alpha = parseInt(solidFill[2], 10);
    if (alpha > 98000) continue;
    if (hexLuminance(hex) > 0.35) continue;
    const off = spPr.match(/<a:off\s+x="(-?\d+)"\s+y="(-?\d+)"/);
    const ext = spPr.match(/<a:ext\s+cx="(\d+)"\s+cy="(\d+)"/);
    if (!off || !ext) continue;
    const x = parseInt(off[1], 10) / EMU_PER_IN;
    const y = parseInt(off[2], 10) / EMU_PER_IN;
    const w = parseInt(ext[1], 10) / EMU_PER_IN;
    const h = parseInt(ext[2], 10) / EMU_PER_IN;
    // 窄幅竖条：宽 0.05~0.7 英寸、高 ≥4 英寸（覆盖16:9整页高的60%+）
    if (w < 0.05 || w > 0.7 || h < 4) continue;
    strips.push({ start: m.index, end: m.index + raw.length, rawXml: raw, x, y, w, h, hex, alpha });
  }

  if (strips.length < 6) return { xml: slideXml, upgradedCount: 0 };

  // 按 颜色+纵向位置 分组
  const groups = new Map<string, ScrimRectNode[]>();
  for (const s of strips) {
    const key = `${s.hex}|${s.y.toFixed(1)}|${s.h.toFixed(1)}`;
    if (!groups.has(key)) groups.set(key, []);
    groups.get(key)!.push(s);
  }

  let outXml = slideXml;
  let upgradedCount = 0;
  // 每组独立处理；替换从后向前执行保证偏移正确——跨组按 start 统一排序后一次性替换
  const replacements: Array<{ start: number; end: number; rep: string }> = [];

  for (const arr of Array.from(groups.values())) {
    if (arr.length < 6) continue;
    arr.sort((a, b) => a.x - b.x);
    // 等间距校验：相邻 x 间距的标准差不超过均值的 15%
    const gaps = arr.slice(1).map((s, i) => s.x - arr[i].x);
    const mean = gaps.reduce((a, b) => a + b, 0) / gaps.length;
    const maxDev = Math.max(...gaps.map((g) => Math.abs(g - mean)));
    if (maxDev > mean * 0.15 + 0.01) continue;
    // 透明度必须有梯度变化（否则不是渐变模拟）
    const alphas = arr.map((s) => s.alpha);
    if (Math.max(...alphas) - Math.min(...alphas) < 4000) continue;

    const spanX = arr[0].x;
    const spanW = arr[arr.length - 1].x + arr[arr.length - 1].w - spanX;
    const spanH = arr[0].h;
    const spanY = arr[0].y;
    // 采样至多 7 个渐变停靠点（必含首尾），位置按条中心x归一
    const sampleCount = Math.min(7, arr.length);
    const stops: Array<{ posPct: number; alpha: number }> = [];
    for (let k = 0; k < sampleCount; k++) {
      const idxS = Math.round((k / (sampleCount - 1)) * (arr.length - 1));
      const s = arr[idxS];
      const centerPct = ((s.x + s.w / 2 - spanX) / spanW) * 100;
      stops.push({ posPct: Math.max(0, Math.min(100, centerPct)), alpha: s.alpha });
    }
    stops.sort((a, b) => a.posPct - b.posPct);
    // 首末强制锚定 0%/100%
    stops[0].posPct = 0;
    stops[stops.length - 1].posPct = 100;
    const gradFillXml = buildLinearGradFillXml(arr[0].hex, 0, stops);

    // 用第一根竖条的 sp 骨架改造成渐变矩形：替换尺寸/填充/去掉描边
    let repXml = arr[0].rawXml;
    repXml = repXml.replace(
      /<a:ext\s+cx="\d+"\s+cy="\d+"\/>/,
      `<a:ext cx="${Math.round(spanW * EMU_PER_IN)}" cy="${Math.round(spanH * EMU_PER_IN)}"/>`
    );
    repXml = repXml.replace(
      /<a:solidFill>\s*<a:srgbClr\s+val="[0-9A-Fa-f]{6}">\s*<a:alpha\s+val="\d+"\s*\/>\s*<\/a:srgbClr>\s*<\/a:solidFill>/,
      gradFillXml
    );
    repXml = repXml.replace(/<a:ln\b[^>]*>[\s\S]*?<\/a:ln>/, "<a:ln><a:noFill/></a:ln>");
    // 确保位置锚在组起点
    repXml = repXml.replace(
      /<a:off\s+x="-?\d+"\s+y="-?\d+"\/>/,
      `<a:off x="${Math.round(spanX * EMU_PER_IN)}" y="${Math.round(spanY * EMU_PER_IN)}"/>`
    );

    replacements.push({ start: arr[0].start, end: arr[0].end, rep: repXml });
    for (let i = 1; i < arr.length; i++) {
      replacements.push({ start: arr[i].start, end: arr[i].end, rep: "" });
    }
    upgradedCount += arr.length - 1;
  }

  if (replacements.length === 0) return { xml: slideXml, upgradedCount: 0 };
  replacements.sort((a, b) => b.start - a.start);
  for (const r of replacements) {
    outXml = outXml.slice(0, r.start) + r.rep + outXml.slice(r.end);
  }
  return { xml: outXml, upgradedCount };
}

/**
 * 清理 pptxgenjs 在极扁分割线/横线/装饰细条上自动残留的默认 1pt #333333 粗黑双描边（<a:ln w="12700">），
 * 让所有新生成的研学手册/方案细线天生呈现利落无描边的干净发丝线效果！
 */
export function stripDefaultDarkHairlineStrokes(slideXml: string): {
  xml: string;
  cleanedCount: number;
} {
  let cleanedCount = 0;
  const xml = slideXml.replace(/<p:sp\b[\s\S]*?<\/p:sp>/g, (sp) => {
    // 含文字的形状不动
    if (/<a:t>[^<]*\S[^<]*<\/a:t>/.test(sp)) return sp;
    const ext = sp.match(/<a:ext\s+cx="(\d+)"\s+cy="(\d+)"/);
    if (!ext) return sp;
    const cx = parseInt(ext[1], 10);
    const cy = parseInt(ext[2], 10);
    const isThinDivider =
      (cy > 0 && cy <= 25000 && cx >= 200000) || (cx > 0 && cx <= 25000 && cy >= 200000);
    if (!isThinDivider) return sp;

    const spPrMatch = sp.match(/<p:spPr[\s\S]*?<\/p:spPr>/);
    if (!spPrMatch) return sp;
    const spPr = spPrMatch[0];
    const lnMatch = spPr.match(/<a:ln\b[^>]*>[\s\S]*?<\/a:ln>/);
    if (!lnMatch || /<a:noFill\b/.test(lnMatch[0])) return sp;
    // 仅清理默认粗黑描边（#333333 / #000000 / w >= 9525 且形状本身已有 <a:solidFill>）
    const bodyWithoutLn = spPr.replace(lnMatch[0], "");
    const hasSolidFill = /<a:solidFill\b/.test(bodyWithoutLn);
    const isDefaultDarkStroke =
      /<a:srgbClr\s+val="(?:333333|000000)"/i.test(lnMatch[0]) ||
      (hasSolidFill && /\bw="12700"/.test(lnMatch[0]));
    if (!hasSolidFill || !isDefaultDarkStroke) return sp;

    cleanedCount += 1;
    const nextSpPr = spPr.replace(lnMatch[0], "<a:ln><a:noFill/></a:ln>");
    return sp.replace(spPr, nextSpPr);
  });
  return { xml, cleanedCount };
}

/**
 * 批量扫描并平滑升级整个 .pptx 文件内所有存在「硬切涂层分界线」的遮罩页，
 * 同时自动剥离极扁分割线矩形上残留的默认粗黑描边（#333333）。
 */
export async function smoothAllScrimsInPptxFile(pptxPath: string): Promise<{
  touchedSlides: number[];
}> {
  const rawBuf = await fs.readFile(pptxPath);
  const zip = await JSZip.loadAsync(rawBuf);
  const slideFiles = (await getOrderedSlideParts(zip)).map((part) => part.slidePath);

  const touchedSlides: number[] = [];
  for (const sPath of slideFiles) {
    const xml = await zip.files[sPath].async("string");
    const stripResult = upgradeStripArrayGradient(xml);
    const { xml: scrimXml, upgradedCount } = upgradeStackedScrimsToSmoothGradient(stripResult.xml);
    const hairlineResult = stripDefaultDarkHairlineStrokes(scrimXml);
    if (upgradedCount > 0 || stripResult.upgradedCount > 0 || hairlineResult.cleanedCount > 0) {
      zip.file(sPath, hairlineResult.xml);
      touchedSlides.push(parseInt(sPath.match(/slide(\d+)/)![1], 10));
    }
  }

  if (touchedSlides.length > 0) {
    const outBuf = await zip.generateAsync({
      type: "nodebuffer",
      compression: "DEFLATE",
      compressionOptions: { level: 6 },
    });
    const tmpPath = `${pptxPath}.tmp-${Date.now()}`;
    await fs.writeFile(tmpPath, outBuf);
    await fs.rename(tmpPath, pptxPath);
  }

  return { touchedSlides };
}

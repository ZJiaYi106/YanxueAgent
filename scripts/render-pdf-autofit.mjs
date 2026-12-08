#!/usr/bin/env node
/**
 * 零溢出、零压脚自动适配 PDF 导出器（Chrome Headless + DOM Auto-Fit Guard）
 * 用法：node scripts/render-pdf-autofit.mjs "<input.html>" "<output.pdf>" "<landscape_16_9|portrait_a4|portrait_a5>"
 *
 * 核心保障：
 * 1. 全出血背景图 / 渐变蒙版（position: absolute / fixed 或 class 含 bg/overlay/scrim/backdrop）
 *    永远留在 <section> 顶层并铺满整页 100%×100%，绝不被包裹进缩放容器或因 transform 截断成半黑！
 * 2. 正文区域自动监测溢出并平滑等比缩放，同时避开页脚零重叠、零压字。
 * 3. 支持重入复位（beforeprint 前先清空旧 transform，杜绝二次叠加缩放）。
 */
import fs from "fs";
import path from "path";
import { execFileSync } from "child_process";

const [inputHtml, outputPdf, layoutMode = "landscape_16_9"] = process.argv.slice(2);
if (!inputHtml || !outputPdf) {
  console.error("Usage: node scripts/render-pdf-autofit.mjs <input.html> <output.pdf> [landscape_16_9|portrait_a4|portrait_a5]");
  process.exit(1);
}

const isLandscape = layoutMode === "landscape_16_9";
const pageSize = isLandscape ? "297mm 167mm" : layoutMode === "portrait_a5" ? "148mm 210mm" : "A4 portrait";
let html = fs.readFileSync(inputHtml, "utf-8");

const guardCss = `
<style id="wb-autofit-guard-css">
  @page {
    size: ${pageSize};
    margin: 0;
  }
  html, body {
    margin: 0 !important;
    padding: 0 !important;
    -webkit-print-color-adjust: exact !important;
    print-color-adjust: exact !important;
  }
  .slide, .page, section[data-slide] {
    box-sizing: border-box !important;
    page-break-after: always !important;
    break-after: page !important;
    overflow: hidden !important;
    position: relative !important;
  }
  .slide:last-of-type, .page:last-of-type, section[data-slide]:last-of-type {
    page-break-after: auto !important;
    break-after: auto !important;
  }
</style>
`;

const guardScript = `
<script id="wb-autofit-guard-js">
(function () {
  function isBgOrOverlayEl(el, slideRect) {
    if (!el || el.nodeType !== 1) return false;
    var cs = window.getComputedStyle(el);
    var pos = cs.position;
    if (pos === 'absolute' || pos === 'fixed') {
      // 任何绝对/固定定位的装饰层、背景图、渐变蒙版都必须留在 <section> 顶层，绝不能被 wrap 或 scale 截断
      var cls = (el.className && typeof el.className === 'string' ? el.className : '').toLowerCase();
      if (/footer|page-num|pagenum/.test(cls)) return false;
      return true;
    }
    var tag = (el.tagName || '').toUpperCase();
    var cls2 = (el.className && typeof el.className === 'string' ? el.className : '').toLowerCase();
    if (tag === 'IMG' && /(^|[-_\\s])(bg|backdrop|hero-bg|cover-bg|back-bg|fullbleed)/.test(cls2)) {
      return true;
    }
    if (/(^|[-_\\s])(scrim|overlay|bg-img|bg-layer|backdrop|cover-bg|back-bg|fullbleed-bg)/.test(cls2)) {
      return true;
    }
    // 兜底：若直接子元素是占据页面大半面积的纯图或无文本遮罩，也按背景层处理
    if (tag === 'IMG' && slideRect) {
      var r = el.getBoundingClientRect();
      if (r.width >= slideRect.width * 0.85 && r.height >= slideRect.height * 0.45) {
        return true;
      }
    }
    return false;
  }

  function isFooterEl(el) {
    if (!el || el.nodeType !== 1) return false;
    var tag = (el.tagName || '').toUpperCase();
    if (tag === 'FOOTER') return true;
    var cls = (el.className && typeof el.className === 'string' ? el.className : '').toLowerCase();
    return /(^|\\s)(footer|slide-footer|page-footer|cover-footer|back-footer)(\\s|$)/.test(cls);
  }

  function ensureFullBleedCoverStretch(slide, slideRect, slideIdx, totalSlides) {
    // 识别全出血首尾页或含 cover/back/closing/end/hero 类名的页面
    var sCls = (slide.className && typeof slide.className === 'string' ? slide.className : '').toLowerCase();
    var isHeroSlide =
      /(^|[-_\\s])(cover|back|closing|end|hero|title-slide)/.test(sCls) ||
      slideIdx === 0 ||
      slideIdx === totalSlides - 1;
    if (!isHeroSlide) return;

    var imgs = Array.prototype.slice.call(slide.querySelectorAll('img'));
    var bgImgs = imgs.filter(function (img) {
      var cs = window.getComputedStyle(img);
      var cls = (img.className && typeof img.className === 'string' ? img.className : '').toLowerCase();
      var r = img.getBoundingClientRect();
      return (
        cs.position === 'absolute' ||
        /(bg|cover|hero|back|fullbleed|backdrop)/.test(cls) ||
        (r.width >= slideRect.width * 0.72 && r.height >= slideRect.height * 0.35)
      );
    });

    if (bgImgs.length === 0) return;

    bgImgs.forEach(function (img) {
      var iRect = img.getBoundingClientRect();
      // 若全出血背景图高度不足整页 92% 或未贴合顶底边（典型“下方一大块黑底”症状），直接提升为 slide 顶层全出血背景！
      var isClippedOrShort =
        iRect.width >= slideRect.width * 0.65 &&
        (iRect.height < slideRect.height * 0.92 ||
          iRect.top > slideRect.top + 8 ||
          iRect.bottom < slideRect.bottom - 8);
      if (!isClippedOrShort) return;

      var origParent = img.parentElement;
      // 同步把同级的半透明蒙版/遮罩也提升到 z-index: 1 铺满整页
      var siblingsToLift = [];
      if (origParent && origParent !== slide) {
        Array.prototype.slice.call(origParent.children).forEach(function (sib) {
          if (sib === img) return;
          var scs = window.getComputedStyle(sib);
          var scls = (sib.className && typeof sib.className === 'string' ? sib.className : '').toLowerCase();
          var noText = !(sib.textContent || '').trim();
          if (
            (scs.position === 'absolute' && noText) ||
            /(scrim|overlay|mask|gradient|veil)/.test(scls)
          ) {
            siblingsToLift.push(sib);
          }
        });
      }

      img.style.position = 'absolute';
      img.style.top = '0';
      img.style.left = '0';
      img.style.right = '0';
      img.style.bottom = '0';
      img.style.width = '100%';
      img.style.height = '100%';
      img.style.maxWidth = 'none';
      img.style.maxHeight = 'none';
      img.style.objectFit = 'cover';
      img.style.zIndex = '0';
      if (img.parentElement !== slide) {
        slide.insertBefore(img, slide.firstChild);
      }

      siblingsToLift.forEach(function (ov) {
        ov.style.position = 'absolute';
        ov.style.top = '0';
        ov.style.left = '0';
        ov.style.right = '0';
        ov.style.bottom = '0';
        ov.style.width = '100%';
        ov.style.height = '100%';
        ov.style.zIndex = '1';
        slide.insertBefore(ov, img.nextSibling);
      });

      // 确保其余前景内容和页脚都显示在背景图和蒙版之上
      Array.prototype.slice.call(slide.children).forEach(function (ch) {
        if (ch === img || siblingsToLift.indexOf(ch) !== -1) return;
        var chCs = window.getComputedStyle(ch);
        if (chCs.position === 'static') ch.style.position = 'relative';
        if (!ch.style.zIndex || parseInt(ch.style.zIndex, 10) < 2) ch.style.zIndex = '2';
      });
    });
  }

  function runAutoFit() {
    var slides = Array.prototype.slice.call(
      document.querySelectorAll('.slide, .page, section[data-slide]')
    );

    slides.forEach(function (slide, slideIdx) {
      var slideRect = slide.getBoundingClientRect();
      if (slideRect.width < 10 || slideRect.height < 10) return;

      // 0. 先确保全出血封面/封底背景图完整铺满 100% 画幅，绝不出现下方大片黑底
      ensureFullBleedCoverStretch(slide, slideRect, slideIdx, slides.length);

      var cs = window.getComputedStyle(slide);
      var padBottom = parseFloat(cs.paddingBottom) || 0;

      // 1. 识别页脚（无论流内还是绝对定位），计算正文允许触达的最大底边 Y
      var footer = slide.querySelector('footer, .footer, .slide-footer, .page-footer, .cover-footer, .back-footer');
      var maxBottomY = slideRect.bottom - Math.max(padBottom, 12);
      if (footer) {
        var fRect = footer.getBoundingClientRect();
        if (fRect.top > slideRect.top + slideRect.height * 0.5) {
          maxBottomY = Math.min(maxBottomY, fRect.top - 8);
        }
      }

      // 2. 找到主内容区（优先 .slide-body/.page-body/.content/main；绝不把绝对定位背景图/蒙版裹进缩放容器！）
      var bodyEl = slide.querySelector('.slide-body, .page-body, .content, main, .wb-autofit-wrap');
      if (!bodyEl) {
        var directKids = Array.prototype.slice.call(slide.children);
        var flowKids = directKids.filter(function (ch) {
          return ch !== footer && !isFooterEl(ch) && !isBgOrOverlayEl(ch, slideRect);
        });
        if (flowKids.length === 0) return;

        var wrap = document.createElement('div');
        wrap.className = 'wb-autofit-wrap';
        wrap.style.width = '100%';
        wrap.style.minHeight = '0';
        wrap.style.boxSizing = 'border-box';
        wrap.style.position = 'relative';
        wrap.style.zIndex = '2';

        // 插在第一个流内内容元素原来的位置，保持背景层(z-index:0)与页脚层顺序完全不变
        slide.insertBefore(wrap, flowKids[0]);
        flowKids.forEach(function (ch) {
          wrap.appendChild(ch);
        });
        bodyEl = wrap;
      }

      // 每次测量前先重置上次的缩放，防止 beforeprint 二次叠加缩小！
      bodyEl.style.transform = '';
      bodyEl.style.transformOrigin = '';
      bodyEl.style.width = '';

      // 若 bodyEl 内部竟然还直接嵌套了全出血背景图（position:absolute 覆盖整页），将其排除出溢出测量
      function getContentOverflow() {
        var bRect = bodyEl.getBoundingClientRect();
        var availH = Math.max(80, maxBottomY - bRect.top);
        var lastBottom = bRect.top;
        var hasFlowChild = false;
        var maxChildRight = bRect.left;

        Array.prototype.slice.call(bodyEl.children).forEach(function (ch) {
          var chCs = window.getComputedStyle(ch);
          if (chCs.position === 'absolute' || chCs.position === 'fixed') return;
          if (isBgOrOverlayEl(ch, slideRect)) return;
          hasFlowChild = true;
          var r = ch.getBoundingClientRect();
          if (r.bottom > lastBottom) lastBottom = r.bottom;
          if (r.right > maxChildRight) maxChildRight = r.right;
        });

        var needH = hasFlowChild ? Math.max(0, lastBottom - bRect.top) : bodyEl.scrollHeight;
        // 若 bodyEl 没有绝对定位背景图子元素，同时参考 scrollHeight 防止深层子元素溢出漏检
        var hasAbsBgChild = Array.prototype.slice.call(bodyEl.children).some(function (ch) {
          var c = window.getComputedStyle(ch);
          return c.position === 'absolute' || c.position === 'fixed';
        });
        if (!hasAbsBgChild) {
          needH = Math.max(needH, bodyEl.scrollHeight);
        }

        var availW = bodyEl.clientWidth || bRect.width;
        var needW = hasAbsBgChild
          ? Math.max(availW, maxChildRight - bRect.left)
          : Math.max(availW, bodyEl.scrollWidth || bRect.width);
        return { availH: availH, needH: needH, availW: availW, needW: needW };
      }

      var m = getContentOverflow();
      if (m.needH > m.availH + 2 || m.needW > m.availW + 2) {
        var cells = bodyEl.querySelectorAll('th, td');
        cells.forEach(function (c) {
          c.style.paddingTop = '4px';
          c.style.paddingBottom = '4px';
          c.style.lineHeight = '1.25';
        });
        m = getContentOverflow();
      }

      if (m.needH > m.availH + 2 || m.needW > m.availW + 2) {
        var ratioH = m.availH / Math.max(1, m.needH);
        var ratioW = m.availW / Math.max(1, m.needW);
        var scale = Math.max(0.58, Math.min(1, Math.min(ratioH, ratioW) * 0.96));
        if (scale < 0.992) {
          // 只有当 bodyEl 内部不含全出血背景图时才对其应用 transform，避免 transform 创建 containing block 截断背景图
          var containsBg = Array.prototype.slice.call(bodyEl.children).some(function (ch) {
            return isBgOrOverlayEl(ch, slideRect);
          });
          if (!containsBg) {
            bodyEl.style.transformOrigin = 'top left';
            bodyEl.style.transform = 'scale(' + scale.toFixed(4) + ')';
            bodyEl.style.width = (100 / scale).toFixed(2) + '%';
            bodyEl.style.overflow = 'visible';
          }
        }
      }
    });
  }

  if (document.readyState === 'complete') {
    runAutoFit();
  } else {
    window.addEventListener('load', runAutoFit);
  }
  window.addEventListener('beforeprint', runAutoFit);
})();
</script>
`;

if (html.includes("</head>")) {
  html = html.replace("</head>", `${guardCss}\n</head>`);
} else {
  html = guardCss + html;
}
if (html.includes("</body>")) {
  html = html.replace("</body>", `${guardScript}\n</body>`);
} else {
  html = html + guardScript;
}

const guardedHtmlPath = inputHtml.replace(/\.html?$/i, "") + "_guarded.html";
fs.writeFileSync(guardedHtmlPath, html, "utf-8");
fs.mkdirSync(path.dirname(outputPdf), { recursive: true });

const chromeBin = "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome";
try {
  execFileSync(
    chromeBin,
    [
      "--headless=new",
      "--disable-gpu",
      "--allow-file-access-from-files",
      "--no-pdf-header-footer",
      "--virtual-time-budget=5000",
      `--print-to-pdf=${outputPdf}`,
      `file://${path.resolve(guardedHtmlPath)}`,
    ],
    { stdio: "pipe", timeout: 45000 }
  );
} finally {
  try {
    fs.unlinkSync(guardedHtmlPath);
  } catch {
    // ignore
  }
}

const stat = fs.statSync(outputPdf);
console.log(JSON.stringify({ ok: true, outputPdf, bytes: stat.size, layoutMode }));

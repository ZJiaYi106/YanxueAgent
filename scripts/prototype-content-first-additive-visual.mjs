import fs from "node:fs";
import path from "node:path";
import JSZip from "jszip";
import sharp from "sharp";

const pptxPath = path.join(process.cwd(), "workbuddy-sync/inbox/未命名研学项目_研学方案.pptx");
const sourceImagePath = path.join(process.cwd(), "workbuddy-sync/assets/regen/slide_18_card1_1796695338162.png");
const visualSlideIndex = 18;

function xmlEscape(value) {
  return String(value).replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");
}

function extractTextSequence(xml) {
  return [...xml.matchAll(/<a:t>([\s\S]*?)<\/a:t>/g)].map((m) => m[1]);
}

function sameTextSequence(before, after) {
  const a = extractTextSequence(before);
  const b = extractTextSequence(after);
  return a.length === b.length && a.every((v, i) => v === b[i]);
}

function shapeXml({ id, name, x, y, cx, cy, prst = "roundRect", fill = "FFF4DE", line = "E7B86B", alpha }) {
  const fillAlpha = alpha ? `<a:alpha val="${alpha}"/>` : "";
  return `<p:sp><p:nvSpPr><p:cNvPr id="${id}" name="${xmlEscape(name)}"/><p:cNvSpPr/><p:nvPr/></p:nvSpPr><p:spPr><a:xfrm><a:off x="${x}" y="${y}"/><a:ext cx="${cx}" cy="${cy}"/></a:xfrm><a:prstGeom prst="${prst}"><a:avLst/></a:prstGeom><a:solidFill><a:srgbClr val="${fill}">${fillAlpha}</a:srgbClr></a:solidFill><a:ln w="9525"><a:solidFill><a:srgbClr val="${line}"/></a:solidFill></a:ln></p:spPr><p:txBody><a:bodyPr/><a:lstStyle/><a:p/></p:txBody></p:sp>`;
}

function pictureXml({ id, relId, name, x, y, cx, cy }) {
  return `<p:pic><p:nvPicPr><p:cNvPr id="${id}" name="${xmlEscape(name)}" descr="内容优先视觉后增强：教师点名核对纪实配图"/><p:cNvPicPr><a:picLocks noChangeAspect="1"/></p:cNvPicPr><p:nvPr/></p:nvPicPr><p:blipFill><a:blip r:embed="${relId}"/><a:stretch/></p:blipFill><p:spPr><a:xfrm><a:off x="${x}" y="${y}"/><a:ext cx="${cx}" cy="${cy}"/></a:xfrm><a:prstGeom prst="roundRect"><a:avLst/></a:prstGeom><a:ln w="12700"><a:solidFill><a:srgbClr val="FFFFFF"/></a:solidFill></a:ln></p:spPr></p:pic>`;
}

if (!fs.existsSync(pptxPath)) throw new Error(`PPT 不存在：${pptxPath}`);
if (!fs.existsSync(sourceImagePath)) throw new Error(`实验配图不存在：${sourceImagePath}`);

const backupPath = pptxPath.replace(/\.pptx$/i, `.before-additive-visual-${Date.now()}.pptx`);
fs.copyFileSync(pptxPath, backupPath);
console.log(`[backup] ${backupPath}`);

const zip = await JSZip.loadAsync(await fs.promises.readFile(pptxPath));
const presXml = await zip.file("ppt/presentation.xml").async("string");
const presRelsXml = await zip.file("ppt/_rels/presentation.xml.rels").async("string");
const relTargets = Object.fromEntries([...presRelsXml.matchAll(/<Relationship\b[^>]*Id="([^"]+)"[^>]*Target="([^"]+)"/g)].map((m) => [m[1], m[2]]));
const slideRids = [...presXml.matchAll(/<p:sldId\b[^>]*r:id="([^"]+)"/g)].map((m) => m[1]);
const slideTarget = relTargets[slideRids[visualSlideIndex - 1]];
if (!slideTarget) throw new Error(`第 ${visualSlideIndex} 页不在真实放映序列中`);
const slidePath = path.posix.join("ppt", slideTarget);
const slideFile = zip.file(slidePath);
if (!slideFile) throw new Error(`缺少幻灯片部件：${slidePath}`);
const slideXmlBefore = await slideFile.async("string");

const relsPath = `ppt/slides/_rels/${path.posix.basename(slidePath)}.rels`;
const relsXml = await zip.file(relsPath)?.async("string");
if (!relsXml) throw new Error(`缺少关系文件：${relsPath}`);

// 复用第一次实验已经生成的真实纪实照片，避免重复消耗生图额度；先裁成顶部小卡片比例并压缩为 JPEG。
const mediaName = `content_first_visual_checkin_${Date.now()}.jpg`;
const mediaPath = `ppt/media/${mediaName}`;
const imageBuffer = await sharp(sourceImagePath)
  .resize(1050, 700, { fit: "cover", position: "attention" })
  .jpeg({ quality: 86, mozjpeg: true })
  .toBuffer();
zip.file(mediaPath, imageBuffer);

const usedRids = [...relsXml.matchAll(/Id="rId(\d+)"/g)].map((m) => Number(m[1]));
const imageRelId = `rId${Math.max(0, ...usedRids) + 1}`;
const relXml = `<Relationship Id="${imageRelId}" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/image" Target="../media/${mediaName}"/>`;
const nextRelsXml = relsXml.replace("</Relationships>", `${relXml}</Relationships>`);
zip.file(relsPath, nextRelsXml);

const usedShapeIds = [...slideXmlBefore.matchAll(/<p:cNvPr\b[^>]*\bid="(\d+)"/g)].map((m) => Number(m[1]));
let nextId = Math.max(10, ...usedShapeIds) + 1;

// 可编辑矢量组件：全部插入 spTree 前部作为底层视觉组件，不改写原有任何文本节点。
const bottomComponents = [];
bottomComponents.push(shapeXml({
  id: nextId++, name: "视觉组件-行前时间轴连接线", x: 8300000, y: 2420000, cx: 26000, cy: 2740000,
  prst: "roundRect", fill: "E7B86B", line: "E7B86B", alpha: 52000,
}));
for (const y of [2180000, 2986000, 3795000, 4595000]) {
  bottomComponents.push(shapeXml({
    id: nextId++, name: "视觉组件-倒计时节点底托", x: 7930000, y, cx: 760000, cy: 300000,
    prst: "roundRect", fill: "FFF4DE", line: "E7B86B",
  }));
}
for (const y of [2165000, 3243000, 4322000]) {
  bottomComponents.push(shapeXml({
    id: nextId++, name: "视觉组件-组织人数胶囊底托", x: 4330000, y, cx: 2180000, cy: 570000,
    prst: "roundRect", fill: "FFF9EE", line: "F0CFA0",
  }));
}

const insertionPoint = slideXmlBefore.indexOf("</p:grpSpPr>");
if (insertionPoint < 0) throw new Error("未找到 spTree 组属性结束位置");
let slideXmlAfter = `${slideXmlBefore.slice(0, insertionPoint + "</p:grpSpPr>".length)}${bottomComponents.join("")}${slideXmlBefore.slice(insertionPoint + "</p:grpSpPr>".length)}`;

// 右上角真实纪实配图卡片。该区域原页面为标题区右侧留白；以 z-order 后置方式插入，但只覆盖空白区域。
const photoX = 10020000;
const photoY = 555000;
const photoW = 1390000;
const photoH = 930000;
const backing = shapeXml({
  id: nextId++, name: "视觉组件-纪实配图白色底托", x: photoX - 52000, y: photoY - 52000, cx: photoW + 104000, cy: photoH + 104000,
  prst: "roundRect", fill: "FFFFFF", line: "F0CFA0",
});
const photo = pictureXml({
  id: nextId++, relId: imageRelId, name: "视觉组件-教师点名核对纪实配图", x: photoX, y: photoY, cx: photoW, cy: photoH,
});
slideXmlAfter = slideXmlAfter.replace("</p:spTree>", `${backing}${photo}</p:spTree>`);

if (!sameTextSequence(slideXmlBefore, slideXmlAfter)) {
  throw new Error("文字序列发生变化，已中止写入");
}

zip.file(slidePath, slideXmlAfter);
const out = await zip.generateAsync({ type: "nodebuffer", compression: "DEFLATE" });
const tmpPath = `${pptxPath}.additive-visual.tmp`;
await fs.promises.writeFile(tmpPath, out);
await fs.promises.rename(tmpPath, pptxPath);
console.log(JSON.stringify({ ok: true, slidePath, relsPath, mediaPath, imageBytes: imageBuffer.length, backupPath }, null, 2));

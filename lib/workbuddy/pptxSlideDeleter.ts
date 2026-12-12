import fs from "fs/promises";
import path from "path";
import { createHash } from "crypto";
import JSZip from "jszip";
import { Project } from "@/types/project";
import { findTargetPptxFileForProject } from "./pptxTargetFinder";
import { getWorkBuddyPaths } from "./jobs";
import { getOrderedSlideParts } from "./pptxSlideOrder";
import { resolveSlideIndices } from "./slideEditUtils";

function escapeRegExp(s: string): string {
  return s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

function removeXmlElementByAttr(xml: string, tagName: string, attrName: string, attrValue: string): { xml: string; removed: number } {
  const re = new RegExp(
    `<${tagName}\\b[^>]*\\s${attrName}="${escapeRegExp(attrValue)}"[^>]*(?:\\/>|>[\\s\\S]*?<\\/${tagName}>)`,
    "g"
  );
  let removed = 0;
  const next = xml.replace(re, () => {
    removed += 1;
    return "";
  });
  return { xml: next, removed };
}

export interface DeletePptxSlidesResult {
  fileName: string;
  fullPath: string;
  deletedSlideIndices: number[];
  remainingSlides: number;
  backupPath: string;
}

interface SlideDeletionManifest {
  afterHash: string;
  fileName: string;
  backupPath: string;
  deletedSlideIndices: number[];
  totalSlidesBefore: number;
  remainingSlides: number;
  savedAt: string;
}

function safeFileBaseName(fileName: string): string {
  return fileName.replace(/[\\/:*?"<>|]/g, "_").replace(/\.pptx$/i, "");
}

function deletionManifestPath(syncDir: string, fileName: string): string {
  return path.join(syncDir, "backups", "slide-deletions", `${safeFileBaseName(fileName)}_latest.json`);
}

export interface RestoreDeletedSlidesResult {
  fileName: string;
  fullPath: string;
  restoredSlideIndices: number[];
  totalSlides: number;
  restoredFrom: string;
}

/**
 * 从现有 PPTX 放映序列中真正删除整页。
 *
 * 采用 OOXML 演示文稿级删除：移除 presentation.xml 的 sldId 与 presentation.xml.rels 的 slide 关系。
 * 原 slide part 会作为孤儿部件保留在包内，不进入放映/导出序列；这比直接改文件名更安全，
 * 可避免错位破坏 notes、媒体与后续 OOXML 手术编辑。读取页码时必须使用 getOrderedSlideParts。
 */
export async function deletePptxSlidesFromProject(params: {
  project: Project;
  slideNumbers: number[];
  hintText?: string;
  preferredFileName?: string | null;
}): Promise<DeletePptxSlidesResult> {
  const target = await findTargetPptxFileForProject(
    params.project,
    params.hintText || "",
    params.preferredFileName
  );
  if (!target) throw new Error("未找到可编辑的 PPTX 成品文件");

  const originalBuf = await fs.readFile(target.fullPath);
  const zip = await JSZip.loadAsync(originalBuf);
  const ordered = await getOrderedSlideParts(zip);
  const totalSlides = ordered.length;
  if (totalSlides <= 1) throw new Error("当前 PPT 仅剩 1 页，不能继续整页删除");

  const indices = resolveSlideIndices(params.slideNumbers, totalSlides).filter((n) => n >= 1 && n <= totalSlides);
  if (indices.length === 0) throw new Error("没有识别到有效的目标页码");
  if (indices.length >= totalSlides) throw new Error("不能一次性删除整份 PPT 的全部页面");

  const targetRefs = indices
    .map((idx) => ordered.find((r) => r.displayIndex === idx))
    .filter(Boolean) as NonNullable<(typeof ordered)[number]>[];
  if (targetRefs.length !== indices.length) throw new Error("目标页码超出当前 PPT 页数范围");

  const presPath = "ppt/presentation.xml";
  const relsPath = "ppt/_rels/presentation.xml.rels";
  let presXml = (await zip.files[presPath]?.async("string")) || "";
  let relsXml = (await zip.files[relsPath]?.async("string")) || "";
  if (!presXml || !relsXml) throw new Error("PPTX 缺少 presentation.xml 或其关系文件，无法安全删页");

  let removedSlideIds = 0;
  let removedRels = 0;
  for (const ref of targetRefs) {
    if (!ref.rId) continue;
    const sld = removeXmlElementByAttr(presXml, "p:sldId", "r:id", ref.rId);
    presXml = sld.xml;
    removedSlideIds += sld.removed;
    const rel = removeXmlElementByAttr(relsXml, "Relationship", "Id", ref.rId);
    relsXml = rel.xml;
    removedRels += rel.removed;
  }

  if (removedSlideIds !== targetRefs.length || removedRels !== targetRefs.length) {
    throw new Error("PPT 页面关系结构异常，已中止删除以避免损坏文件");
  }

  zip.file(presPath, presXml);
  zip.file(relsPath, relsXml);

  const appPath = "docProps/app.xml";
  const appXml = await zip.files[appPath]?.async("string");
  if (appXml) {
    zip.file(
      appPath,
      appXml.replace(/<Slides>\d+<\/Slides>/, `<Slides>${totalSlides - targetRefs.length}</Slides>`)
    );
  }

  const { syncDir } = getWorkBuddyPaths();
  const backupDir = path.join(syncDir, "backups", "slide-deletions");
  await fs.mkdir(backupDir, { recursive: true });
  const safeBase = safeFileBaseName(target.fileName);
  const backupPath = path.join(
    backupDir,
    `${safeBase}_before_delete_p${indices.join("-")}_${Date.now()}.pptx`
  );
  await fs.writeFile(backupPath, originalBuf);
  const outBuf = await zip.generateAsync({ type: "nodebuffer", compression: "DEFLATE" });
  const manifest: SlideDeletionManifest = {
    fileName: target.fileName,
    backupPath,
    afterHash: createHash("sha256").update(outBuf).digest("hex"),
    deletedSlideIndices: indices,
    totalSlidesBefore: totalSlides,
    remainingSlides: totalSlides - targetRefs.length,
    savedAt: new Date().toISOString(),
  };
  const manifestPath = deletionManifestPath(syncDir, target.fileName);
  const tmpPath = `${target.fullPath}.${process.pid}.${Date.now()}.tmp`;
  await fs.writeFile(tmpPath, outBuf);
  await fs.writeFile(`${tmpPath}.json`, JSON.stringify(manifest, null, 2), "utf-8");
  await fs.rename(tmpPath, target.fullPath);
  await fs.rename(`${tmpPath}.json`, manifestPath);
  // 仅保留最近 2 份删页恢复快照，防止 backups/slide-deletions 无限膨胀占满磁盘
  try {
    const files = await fs.readdir(backupDir);
    const sameDeck = files
      .filter((f) => f.startsWith(`${safeBase}_before_delete_`) && f.endsWith(".pptx"))
      .filter((f) => f !== path.basename(backupPath))
      .sort((a, b) => Number(b.match(/_(\d+)\.pptx$/)?.[1]) - Number(a.match(/_(\d+)\.pptx$/)?.[1]));
    for (const stale of sameDeck.slice(1)) {
      await fs.unlink(path.join(backupDir, stale)).catch(() => {});
    }
  } catch {
    // ignore cleanup errors
  }

  return {
    fileName: target.fileName,
    fullPath: target.fullPath,
    deletedSlideIndices: indices,
    remainingSlides: totalSlides - targetRefs.length,
    backupPath,
  };
}

/**
 * 撤销最近一次整页删除：恢复删除前完整 PPTX 包。
 * 这是整文件级恢复，必须核对删页后的版本，存在后续编辑时拒绝回退。
 */
export async function restoreLatestDeletedSlides(params: {
  project: Project;
  expectedPages?: number[];
  hintText?: string;
  preferredFileName?: string | null;
}): Promise<RestoreDeletedSlidesResult> {
  const target = await findTargetPptxFileForProject(
    params.project,
    params.hintText || "",
    params.preferredFileName
  );
  if (!target) throw new Error("未找到可恢复的 PPTX 成品文件");

  const { syncDir } = getWorkBuddyPaths();
  const manifestPath = deletionManifestPath(syncDir, target.fileName);
  let manifest: SlideDeletionManifest;
  try {
    manifest = JSON.parse(await fs.readFile(manifestPath, "utf-8")) as SlideDeletionManifest;
  } catch {
    throw new Error("未找到该文件最近的整页删除快照");
  }

  if (manifest.fileName !== target.fileName || createHash("sha256").update(await fs.readFile(target.fullPath)).digest("hex") !== manifest.afterHash) {
    throw new Error("整页删除快照与当前文稿版本不符，已中止以保留后续编辑");
  }
  if (params.expectedPages?.length) {
    const pages = resolveSlideIndices(params.expectedPages, manifest.totalSlidesBefore);
    if (pages.length !== manifest.deletedSlideIndices.length || !pages.every(n => manifest.deletedSlideIndices.includes(n))) {
      throw new Error("指定页码与最近一次整页删除快照不符");
    }
  }
  const backupBuf = await fs.readFile(manifest.backupPath);
  if (backupBuf.length < 1000) throw new Error("整页删除快照文件异常，已中止恢复");

  const backupDir = path.join(syncDir, "backups", "slide-deletions");
  await fs.mkdir(backupDir, { recursive: true });
  const preUndoPath = path.join(
    backupDir,
    `${safeFileBaseName(target.fileName)}_before_undo_${Date.now()}.pptx`
  );
  await fs.copyFile(target.fullPath, preUndoPath);
  const tmpPath = `${target.fullPath}.${process.pid}.${Date.now()}.restore.tmp`;
  await fs.writeFile(tmpPath, backupBuf);
  await fs.rename(tmpPath, target.fullPath);
  await fs.unlink(manifestPath).catch(() => {});

  return {
    fileName: target.fileName,
    fullPath: target.fullPath,
    restoredSlideIndices: manifest.deletedSlideIndices,
    totalSlides: manifest.totalSlidesBefore,
    restoredFrom: manifest.savedAt,
  };
}

import { NextRequest, NextResponse } from "next/server";
import { AppSettings, Project, StudyDocument } from "@/types/project";
import {
  buildBudgetExcelBuffer,
  buildProjectAllZipBuffer,
  MissingDeliverableError,
  buildStudyDocumentDocx,
  buildStudyDocumentMarkdown,
  buildStudyDocumentPptx,
} from "@/lib/export/exporter";
import { buildVectorPrintHandbookPptx } from "@/lib/export/vectorPrint";
import {
  buildStudyDocFromWorkBuddyArtifact,
  findBestWorkBuddyArtifact,
  readBestWorkBuddyArtifactBuffer,
} from "@/lib/workbuddy/artifactExportBridge";
import { WorkBuddyTarget } from "@/types/workbuddy";

export const runtime = "nodejs";

export type ExportApiFormat =
  | "proposal_docx"
  | "proposal_pptx"
  | "proposal_md"
  | "handbook_student_docx"
  | "handbook_student_pptx"
  | "handbook_student_vector_pptx"
  | "handbook_student_md"
  | "handbook_teacher_docx"
  | "handbook_teacher_pptx"
  | "handbook_teacher_vector_pptx"
  | "handbook_teacher_md"
  | "budget_xlsx"
  | "all_zip";

const DOCX_MIME = "application/vnd.openxmlformats-officedocument.wordprocessingml.document";
const PPTX_MIME = "application/vnd.openxmlformats-officedocument.presentationml.presentation";
const MD_MIME = "text/markdown; charset=utf-8";

function binaryResponse(buf: Buffer, mime: string, filename: string) {
  return new NextResponse(new Uint8Array(buf), {
    headers: {
      "Content-Type": mime,
      "Content-Disposition": `attachment; filename*=UTF-8''${encodeURIComponent(filename)}`,
    },
  });
}

async function resolveExportDocOrFallback(
  project: Project,
  target: WorkBuddyTarget,
  inMemoryDoc: StudyDocument | null | undefined,
  fallbackTitle: string
): Promise<StudyDocument | null> {
  if (inMemoryDoc) return inMemoryDoc;
  const wbAny = await findBestWorkBuddyArtifact({ project, target });
  if (wbAny) {
    return buildStudyDocFromWorkBuddyArtifact(wbAny.artifact, fallbackTitle);
  }
  return null;
}

export async function POST(req: NextRequest) {
  try {
    const body = (await req.json()) as {
      format: ExportApiFormat;
      project: Project;
      settings: AppSettings;
    };

    const { format, project, settings } = body;
    const safeName = (project.name || "研学项目").replace(/[\\/:*?"<>|]/g, "_");

    const proposalLayout = project.exportPreferences?.proposalPageLayout || "landscape_16_9";
    const handbookLayout = project.exportPreferences?.handbookPageLayout || "portrait_a4";

    // 1. 研学方案多格式导出（优先直接交付 WorkBuddy 精排真实原文件，否则按结构化文档生成）
    if (format === "proposal_docx" || format === "proposal_pptx" || format === "proposal_md") {
      const ext = format === "proposal_docx" ? "docx" : format === "proposal_pptx" ? "pptx" : "md";
      const wbDirect = await readBestWorkBuddyArtifactBuffer({
        project,
        target: "proposal",
        format: ext,
      });
      if (wbDirect) {
        const mime = ext === "docx" ? DOCX_MIME : ext === "pptx" ? PPTX_MIME : MD_MIME;
        return binaryResponse(wbDirect.buffer, mime, wbDirect.fileName);
      }

      const doc = await resolveExportDocOrFallback(
        project,
        "proposal",
        project.proposal,
        `${project.name} 研学实施方案`
      );
      if (!doc) {
        return NextResponse.json({ error: "尚未生成《研学方案》，请先在 Step4 生成方案。" }, { status: 400 });
      }
      if (format === "proposal_docx") {
        const buf = await buildStudyDocumentDocx({
          doc,
          project,
          settings,
          subtitle: "研学旅行项目实施方案",
          pageLayout: proposalLayout,
        });
        return binaryResponse(buf, DOCX_MIME, `${safeName}_研学方案.docx`);
      }
      if (format === "proposal_pptx") {
        const buf = await buildStudyDocumentPptx({
          doc,
          project,
          settings,
          subtitle: "研学旅行实施方案汇报 PPT",
          pageLayout: proposalLayout,
        });
        return binaryResponse(buf, PPTX_MIME, `${safeName}_研学方案汇报.pptx`);
      }
      const buf = buildStudyDocumentMarkdown({
        doc,
        project,
        settings,
        subtitle: "研学旅行项目实施方案",
      });
      return binaryResponse(buf, MD_MIME, `${safeName}_研学方案.md`);
    }

    if (format === "handbook_student_vector_pptx" || format === "handbook_teacher_vector_pptx") {
      const isStudent = format === "handbook_student_vector_pptx";
      const target: WorkBuddyTarget = isStudent ? "handbook_student" : "handbook_teacher";
      const versionLabel = isStudent ? "学生版" : "教师版";
      const doc = await resolveExportDocOrFallback(
        project,
        target,
        isStudent ? project.handbooks.student : project.handbooks.teacher,
        `${project.name} 研学手册（${versionLabel}）`
      );
      if (!doc) {
        return NextResponse.json(
          { error: `尚未生成《${versionLabel}研学手册》，请先在 Step5 生成。` },
          { status: 400 }
        );
      }
      const buf = await buildVectorPrintHandbookPptx({
        doc,
        project,
        settings,
        subtitle: `研学实践手册（${versionLabel}）印刷矢量版`,
        pageLayout: handbookLayout,
      });
      return binaryResponse(buf, PPTX_MIME, `${safeName}_研学手册_${versionLabel}_印刷矢量版.pptx`);
    }

    // 2. 学生版研学手册多格式导出（优先交付 WorkBuddy 真实精排手册原文件！）
    if (
      format === "handbook_student_docx" ||
      format === "handbook_student_pptx" ||
      format === "handbook_student_md"
    ) {
      const ext =
        format === "handbook_student_docx" ? "docx" : format === "handbook_student_pptx" ? "pptx" : "md";
      const wbDirect = await readBestWorkBuddyArtifactBuffer({
        project,
        target: "handbook_student",
        format: ext,
      });
      if (wbDirect) {
        const mime = ext === "docx" ? DOCX_MIME : ext === "pptx" ? PPTX_MIME : MD_MIME;
        return binaryResponse(wbDirect.buffer, mime, wbDirect.fileName);
      }

      const doc = await resolveExportDocOrFallback(
        project,
        "handbook_student",
        project.handbooks.student,
        `${project.name} 研学手册（学生版）`
      );
      if (!doc) {
        return NextResponse.json({ error: "尚未生成《学生版研学手册》，请先在 Step5 生成。" }, { status: 400 });
      }
      if (format === "handbook_student_docx") {
        const buf = await buildStudyDocumentDocx({
          doc,
          project,
          settings,
          subtitle: "研学实践手册（学生版）",
          pageLayout: handbookLayout,
        });
        return binaryResponse(buf, DOCX_MIME, `${safeName}_研学手册_学生版.docx`);
      }
      if (format === "handbook_student_pptx") {
        const buf = await buildStudyDocumentPptx({
          doc,
          project,
          settings,
          subtitle: "学生行前宣讲与任务手册 PPT",
          pageLayout: handbookLayout,
        });
        return binaryResponse(buf, PPTX_MIME, `${safeName}_研学手册_学生版.pptx`);
      }
      const buf = buildStudyDocumentMarkdown({
        doc,
        project,
        settings,
        subtitle: "研学实践手册（学生版）",
      });
      return binaryResponse(buf, MD_MIME, `${safeName}_研学手册_学生版.md`);
    }

    // 3. 教师带队版研学手册多格式导出（优先交付 WorkBuddy 真实精排原文件！）
    if (
      format === "handbook_teacher_docx" ||
      format === "handbook_teacher_pptx" ||
      format === "handbook_teacher_md"
    ) {
      const ext =
        format === "handbook_teacher_docx" ? "docx" : format === "handbook_teacher_pptx" ? "pptx" : "md";
      const wbDirect = await readBestWorkBuddyArtifactBuffer({
        project,
        target: "handbook_teacher",
        format: ext,
      });
      if (wbDirect) {
        const mime = ext === "docx" ? DOCX_MIME : ext === "pptx" ? PPTX_MIME : MD_MIME;
        return binaryResponse(wbDirect.buffer, mime, wbDirect.fileName);
      }

      const doc = await resolveExportDocOrFallback(
        project,
        "handbook_teacher",
        project.handbooks.teacher,
        `${project.name} 研学手册（教师带队版）`
      );
      if (!doc) {
        return NextResponse.json({ error: "尚未生成《教师版研学手册》，请先在 Step5 生成。" }, { status: 400 });
      }
      if (format === "handbook_teacher_docx") {
        const buf = await buildStudyDocumentDocx({
          doc,
          project,
          settings,
          subtitle: "研学带队执行手册（教师版）",
        });
        return binaryResponse(buf, DOCX_MIME, `${safeName}_研学手册_教师版.docx`);
      }
      if (format === "handbook_teacher_pptx") {
        const buf = await buildStudyDocumentPptx({
          doc,
          project,
          settings,
          subtitle: "教师带队执行培训手册 PPT",
        });
        return binaryResponse(buf, PPTX_MIME, `${safeName}_研学手册_教师版.pptx`);
      }
      const buf = buildStudyDocumentMarkdown({
        doc,
        project,
        settings,
        subtitle: "研学带队执行手册（教师版）",
      });
      return binaryResponse(buf, MD_MIME, `${safeName}_研学手册_教师版.md`);
    }

    // 4. 预算表 Excel
    if (format === "budget_xlsx") {
      const buf = buildBudgetExcelBuffer(project, settings);
      return binaryResponse(
        buf,
        "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
        `${safeName}_费用预算表.xlsx`
      );
    }

    // 5. 全套交付包 ZIP
    if (format === "all_zip") {
      const buf = await buildProjectAllZipBuffer(project, settings);
      return binaryResponse(buf, "application/zip", `${safeName}_全套交付资料包.zip`);
    }

    return NextResponse.json({ error: "不支持的导出格式" }, { status: 400 });
  } catch (err: unknown) {
    const message = err instanceof Error ? err.message : "导出失败";
    return NextResponse.json({ error: message }, { status: err instanceof MissingDeliverableError ? 422 : 500 });
  }
}

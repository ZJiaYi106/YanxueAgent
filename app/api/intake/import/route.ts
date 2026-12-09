import { NextRequest, NextResponse } from "next/server";
import JSZip from "jszip";
import { AppSettings, IntakeForm } from "@/types/project";
import { analyzeUserIntake } from "@/lib/agent/intake";
import { resolveLLMConfigCandidates } from "@/lib/agent/llm";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const MAX_UPLOAD_BYTES = 8 * 1024 * 1024; // 8MB

async function extractDocxText(buffer: Buffer): Promise<string> {
  const zip = await JSZip.loadAsync(buffer);
  const docXml = await zip.file("word/document.xml")?.async("string");
  if (!docXml) {
    throw new Error("未在 Word 文件中找到正文内容（word/document.xml）");
  }
  return docXml
    .replace(/<w:p\b[^>]*>/g, "\n")
    .replace(/<w:tab\b[^>]*\/>/g, "\t")
    .replace(/<[^>]+>/g, "")
    .replace(/&amp;/g, "&")
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">")
    .replace(/&quot;/g, '"')
    .replace(/&apos;/g, "'")
    .replace(/\n{3,}/g, "\n\n")
    .trim();
}

export async function POST(req: NextRequest) {
  try {
    const formData = await req.formData();
    const file = formData.get("file");
    const currentFormRaw = String(formData.get("currentForm") || "{}");
    const settingsRaw = String(formData.get("settings") || "{}");

    if (!(file instanceof File)) {
      return NextResponse.json({ error: "请上传需求图片（PNG/JPG/WEBP）或文档（DOCX/TXT/MD）" }, { status: 400 });
    }
    if (file.size === 0) {
      return NextResponse.json({ error: "上传的文件为空" }, { status: 400 });
    }
    if (file.size > MAX_UPLOAD_BYTES) {
      return NextResponse.json({ error: "单文件大小不能超过 8MB" }, { status: 400 });
    }

    const currentForm = JSON.parse(currentFormRaw) as IntakeForm;
    const settings = JSON.parse(settingsRaw) as Partial<AppSettings>;
    const llmCfg = {
      baseUrl: settings?.baseUrl,
      apiKey: settings?.apiKey,
      model: settings?.model,
      fallbackBaseUrl: settings?.fallbackBaseUrl,
      fallbackApiKey: settings?.fallbackApiKey,
      fallbackModel: settings?.fallbackModel,
    };

    if (resolveLLMConfigCandidates(llmCfg).length === 0) {
      return NextResponse.json(
        { error: "未配置大模型 API Key，无法自动解析需求文件，请在「设置」或 .env.local 中配置后重试。" },
        { status: 400 }
      );
    }

    const bytes = Buffer.from(await file.arrayBuffer());
    const nameLower = file.name.toLowerCase();
    const mime = (file.type || "").toLowerCase();

    let userMessage = "";
    let images: string[] | undefined;

    if (mime.startsWith("image/") || /\.(png|jpe?g|webp)$/.test(nameLower)) {
      const safeMime =
        mime.startsWith("image/")
          ? mime
          : nameLower.endsWith(".png")
          ? "image/png"
          : nameLower.endsWith(".webp")
          ? "image/webp"
          : "image/jpeg";
      const dataUrl = `data:${safeMime};base64,${bytes.toString("base64")}`;
      images = [dataUrl];
      userMessage = `请仔细识别这张校方研学需求截图（文件名：${file.name}）中的全部真实信息（学校、学段年级、学生人数、带队教师人数、出发地、目的地、出行起止日期、天数、课程主线、预算金额、老师减免政策、住宿交通餐饮要求及联系人），严格按图片原文提取，严禁编造图片里没有写的内容。`;
    } else if (nameLower.endsWith(".docx") || mime.includes("wordprocessingml")) {
      const extractedText = await extractDocxText(bytes);
      if (!extractedText) {
        return NextResponse.json({ error: "Word 文件中未解析到有效文字" }, { status: 400 });
      }
      userMessage = `以下是用户上传的校方真实需求文档（${file.name}），请从中精准抽取研学表单字段，严禁编造原文未提及的信息：\n\n${extractedText.slice(0, 8000)}`;
    } else if (/\.(txt|md|csv)$/.test(nameLower) || mime.startsWith("text/")) {
      const text = bytes.toString("utf-8").trim();
      if (!text) {
        return NextResponse.json({ error: "文本文件内容为空" }, { status: 400 });
      }
      userMessage = `以下是用户上传的校方真实需求文本（${file.name}），请从中精准抽取研学表单字段，严禁编造原文未提及的信息：\n\n${text.slice(0, 8000)}`;
    } else {
      return NextResponse.json(
        { error: "暂仅支持图片（PNG/JPG/WEBP）、Word（.docx）与纯文本（.txt/.md）文件" },
        { status: 400 }
      );
    }

    const result = await analyzeUserIntake({
      userMessage,
      currentForm,
      images,
      config: llmCfg,
    });

    // 清洗空值字段，只返回真实抽取出的字段
    const cleanExtracted: Record<string, unknown> = {};
    for (const [k, v] of Object.entries(result.extracted || {})) {
      if (v === undefined || v === null || v === "") continue;
      if (Array.isArray(v) && v.length === 0) continue;
      if (["priceQuotes", "quantityAdjustments", "supplierDirectives", "exportPrefs"].includes(k)) continue;
      cleanExtracted[k] = v;
    }

    return NextResponse.json({
      fileName: file.name,
      extracted: cleanExtracted,
      extractedCount: Object.keys(cleanExtracted).length,
      missingRequired: result.missingRequired,
      summary: result.followUpQuestion || "",
    });
  } catch (err: unknown) {
    return NextResponse.json(
      { error: err instanceof Error ? err.message : "需求文件解析失败" },
      { status: 500 }
    );
  }
}

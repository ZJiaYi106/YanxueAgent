import fs from "fs/promises";
import fsSync from "fs";
import path from "path";
import crypto from "crypto";
import sharp from "sharp";
import { PageLayoutMode, Project } from "@/types/project";
import { getWorkBuddyPaths } from "@/lib/workbuddy/jobs";
import { buildLockedProposalPptSlidePlan } from "@/lib/workbuddy/proposalPptStructure";
import {
  buildDocumentaryPhotoDna,
  wantsSceneOnlyPhotography,
} from "@/lib/workbuddy/slideEditUtils";

function readDotEnvLocalVar(key: string): string {
  if (process.env[key]) return process.env[key] || "";
  try {
    const envPath = path.join(process.cwd(), ".env.local");
    if (!fsSync.existsSync(envPath)) return "";
    const lines = fsSync.readFileSync(envPath, "utf-8").split(/\r?\n/);
    for (const line of lines) {
      const t = line.trim();
      if (!t || t.startsWith("#")) continue;
      const eq = t.indexOf("=");
      if (eq === -1) continue;
      if (t.slice(0, eq).trim() === key) {
        return t.slice(eq + 1).trim().replace(/^["']|["']$/g, "");
      }
    }
  } catch {
    // ignore
  }
  return "";
}

export interface ImageGenConfig {
  enabled?: boolean;
  baseUrl?: string;
  apiKey?: string;
  model?: string;
  fallbackBaseUrl?: string;
  fallbackApiKey?: string;
  fallbackModel?: string;
}

export interface GeneratedVisualAsset {
  slot: string;
  slideNo?: number;
  layoutArchetype?: string;
  photoRole?: string;
  pageRole: string;
  label: string;
  layoutHint: string;
  size: string;
  localPath: string;
  fileUrl: string;
  remoteUrl?: string;
  sourcePath?: string;
  printOptimized?: boolean;
  printWidth?: number;
  printHeight?: number;
}

interface ImageGatewayEndpoint {
  label: "primary" | "fallback";
  baseUrl: string;
  apiKey: string;
  model: string;
}

class ImageGatewayFatalError extends Error {
  readonly fatalGateway = true;
  readonly httpStatus?: number;
  constructor(message: string, httpStatus?: number) {
    super(message);
    this.name = "ImageGatewayFatalError";
    this.httpStatus = httpStatus;
  }
}

function isFatalImageGatewayStatus(status: number, bodyText: string): boolean {
  if (status === 401 || status === 402 || status === 403) return true;
  if (
    (status === 503 || status === 500 || status === 429) &&
    /no available compatible accounts|insufficient[_\s]?(quota|balance|credit)|quota exceeded|account.*unavailable|model[_\s]?not[_\s]?found|invalid[_\s]?api[_\s]?key/i.test(
      bodyText
    )
  ) {
    return true;
  }
  return false;
}

function summarizeImageError(err: unknown): string {
  const raw = err instanceof Error ? err.message : String(err || "未知生图错误");
  if (/No available compatible accounts/i.test(raw)) {
    return "上游生图网关号池暂无可用账号（HTTP 503 No available compatible accounts）";
  }
  if (/HTTP 401|HTTP 403|invalid[_\s]?api[_\s]?key/i.test(raw)) {
    return "生图 API Key 鉴权失败（HTTP 401/403）";
  }
  if (/HTTP 402|insufficient|quota/i.test(raw)) {
    return "生图网关余额/额度不足";
  }
  return raw.slice(0, 220);
}

const imageGatewayRuntimeState: {
  lastErrorAtMs?: number;
  lastErrorMessage?: string;
  lastSuccessAtMs?: number;
  lastModel?: string;
} = {};

export function resolveImageGenConfig(cfg?: ImageGenConfig): {
  enabled: boolean;
  baseUrl: string;
  apiKey: string;
  model: string;
  fallbackBaseUrl: string;
  fallbackApiKey: string;
  fallbackModel: string;
  hasFallback: boolean;
} {
  const enabled = cfg?.enabled !== false;
  const baseUrl = (
    cfg?.baseUrl ||
    readDotEnvLocalVar("NYRO_IMAGE_BASE_URL") ||
    "https://sapi.nyro.lol"
  )
    .trim()
    .replace(/\/+$/, "");
  const apiKey = (cfg?.apiKey || readDotEnvLocalVar("NYRO_IMAGE_API_KEY") || "").trim();
  const model = (cfg?.model || readDotEnvLocalVar("NYRO_IMAGE_MODEL") || "gpt-image-2.6").trim();

  const fallbackBaseUrl = (
    cfg?.fallbackBaseUrl ||
    readDotEnvLocalVar("NYRO_IMAGE_FALLBACK_BASE_URL") ||
    ""
  )
    .trim()
    .replace(/\/+$/, "");
  const fallbackApiKey = (
    cfg?.fallbackApiKey ||
    readDotEnvLocalVar("NYRO_IMAGE_FALLBACK_API_KEY") ||
    ""
  ).trim();
  const fallbackModel = (
    cfg?.fallbackModel ||
    readDotEnvLocalVar("NYRO_IMAGE_FALLBACK_MODEL") ||
    model
  ).trim();
  const hasFallback = Boolean(fallbackBaseUrl && fallbackApiKey);

  return {
    enabled: enabled && (Boolean(apiKey) || hasFallback),
    baseUrl,
    apiKey,
    model,
    fallbackBaseUrl,
    fallbackApiKey,
    fallbackModel,
    hasFallback,
  };
}

export async function testImageGenConnection(cfg?: ImageGenConfig): Promise<{
  status: "connected" | "unconfigured" | "error";
  latencyMs: number;
  detail: string;
}> {
  const resolved = resolveImageGenConfig(cfg);
  const start = Date.now();
  if (!resolved.apiKey && !resolved.hasFallback) {
    return {
      status: "unconfigured",
      latencyMs: Date.now() - start,
      detail: "未配置 AI 生图 API Key（NYRO_IMAGE_API_KEY）",
    };
  }

  const targetBaseUrl = resolved.apiKey ? resolved.baseUrl : resolved.fallbackBaseUrl;
  const targetApiKey = resolved.apiKey ? resolved.apiKey : resolved.fallbackApiKey;
  const targetModel = resolved.apiKey ? resolved.model : resolved.fallbackModel;

  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 6000);
  try {
    const res = await fetch(`${targetBaseUrl}/v1/models`, {
      method: "GET",
      headers: { Authorization: `Bearer ${targetApiKey}` },
      signal: controller.signal,
    });
    const latencyMs = Date.now() - start;
    if (!res.ok) {
      const errText = await res.text().catch(() => "");
      return {
        status: "error",
        latencyMs,
        detail: `生图网关 ${targetBaseUrl} 返回 HTTP ${res.status}：${errText.slice(0, 140)}`,
      };
    }

    const json = (await res.json().catch(() => ({}))) as {
      data?: Array<{ id?: string }>;
    };
    const modelIds = (json.data || []).map((m) => m.id).filter((id): id is string => Boolean(id));
    const hasConfiguredModel = modelIds.length === 0 || modelIds.includes(targetModel);

    // 若 10 分钟内真实出图遭遇过致命错误且之后尚未成功过，诚实向用户告警
    const recentFatal =
      imageGatewayRuntimeState.lastErrorMessage &&
      imageGatewayRuntimeState.lastErrorAtMs &&
      Date.now() - imageGatewayRuntimeState.lastErrorAtMs < 10 * 60 * 1000 &&
      (!imageGatewayRuntimeState.lastSuccessAtMs ||
        imageGatewayRuntimeState.lastErrorAtMs > imageGatewayRuntimeState.lastSuccessAtMs);

    if (recentFatal) {
      return {
        status: "error",
        latencyMs,
        detail: `网关 ${targetBaseUrl} 可达，但最近生图失败：${imageGatewayRuntimeState.lastErrorMessage}`,
      };
    }

    if (!hasConfiguredModel) {
      return {
        status: "error",
        latencyMs,
        detail: `网关 ${targetBaseUrl} 未列出模型「${targetModel}」（可用：${modelIds.slice(0, 4).join("、")}）`,
      };
    }

    const fallbackHint = resolved.hasFallback ? ` · 已配容灾通道` : "";
    return {
      status: "connected",
      latencyMs,
      detail: `已连通 ${targetBaseUrl}（模型 ${targetModel}${
        modelIds.length > 0 ? `，共 ${modelIds.length} 个模型` : ""
      }${fallbackHint}）`,
    };
  } catch (err: unknown) {
    return {
      status: "error",
      latencyMs: Date.now() - start,
      detail: `连接生图网关 ${targetBaseUrl} 失败：${err instanceof Error ? err.message : String(err)}`,
    };
  } finally {
    clearTimeout(timer);
  }
}

const PRINT_UPSCALE_FACTOR = 2.5;

async function preparePrintOptimizedImage(localPath: string): Promise<{
  localPath: string;
  sourcePath?: string;
  printOptimized: boolean;
  width?: number;
  height?: number;
}> {
  const outputPath = localPath.replace(/\.(png|jpg|jpeg)$/i, ".print.jpg");
  try {
    const [srcStat, outStat] = await Promise.all([
      fs.stat(localPath).catch(() => null),
      outputPath === localPath ? Promise.resolve(null) : fs.stat(outputPath).catch(() => null),
    ]);
    if (!srcStat || srcStat.size < 10_000) {
      return { localPath, printOptimized: false };
    }
    if (outStat && outStat.mtimeMs >= srcStat.mtimeMs && outStat.size > 10_000) {
      const meta = await sharp(outputPath).metadata().catch(() => null);
      return {
        localPath: outputPath,
        sourcePath: localPath,
        printOptimized: true,
        width: meta?.width,
        height: meta?.height,
      };
    }

    const inputMeta = await sharp(localPath).metadata();
    if (!inputMeta.width || !inputMeta.height) {
      return { localPath, printOptimized: false };
    }

    const width = Math.round(inputMeta.width * PRINT_UPSCALE_FACTOR);
    const height = Math.round(inputMeta.height * PRINT_UPSCALE_FACTOR);
    await sharp(localPath)
      .resize(width, height, {
        kernel: sharp.kernel.lanczos3,
        withoutEnlargement: false,
      })
      .sharpen({ sigma: 0.65, m1: 0.75, m2: 2.2 })
      .jpeg({ quality: 90, mozjpeg: true, chromaSubsampling: "4:4:4" })
      .withMetadata({ density: 300 })
      .toFile(outputPath);

    // 印刷级 .print.jpg 落盘成功后清理体积更大的原始未压缩 .png，节省 ~62% 磁盘占用
    if (outputPath !== localPath) {
      const outCheck = await fs.stat(outputPath).catch(() => null);
      if (outCheck && outCheck.size > 10_000) {
        await fs.unlink(localPath).catch(() => {});
      }
    }

    return {
      localPath: outputPath,
      sourcePath: outputPath,
      printOptimized: true,
      width,
      height,
    };
  } catch {
    return { localPath, printOptimized: false };
  }
}

async function generateOnEndpoint(params: {
  endpoint: ImageGatewayEndpoint;
  prompt: string;
  outputPath: string;
  size: "1536x1024" | "1024x1536" | "1024x1024";
  timeoutMs: number;
  maxAttempts: number;
}): Promise<{ localPath: string; remoteUrl?: string }> {
  const { endpoint } = params;
  let lastErr: unknown;
  for (let attempt = 0; attempt < params.maxAttempts; attempt++) {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), params.timeoutMs);
    // 第 3 次重试自动压缩过长提示词，避免上游网关 524 超时（严格尊重「纯场景无人物」vs「单反纪实实拍」，禁止漫画插画）
    const isNoPeoplePrompt = /\bNO people\b|\bNO students\b|纯场景|不要人物|无人物/i.test(params.prompt);
    const effectivePrompt =
      attempt < 2
        ? params.prompt
        : `${params.prompt.replace(/\s+/g, " ").slice(0, 260)}. ${
            isNoPeoplePrompt
              ? "Authentic wide-angle DSLR architectural and modern venue photograph, crisp realistic lighting, ABSOLUTELY NO people, NO students, NO cartoon, NO anime, NO illustration, NO 3D render, NO text."
              : "Authentic candid DSLR documentary photograph, natural lighting, strictly NO cartoon, NO anime, NO illustration, NO 3D render, NO text."
          }`;
    try {
      const res = await fetch(`${endpoint.baseUrl}/images/generations`, {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          Authorization: `Bearer ${endpoint.apiKey}`,
        },
        body: JSON.stringify({
          model: endpoint.model,
          prompt: effectivePrompt,
          size: params.size,
          n: 1,
        }),
        signal: controller.signal,
      });

      if (!res.ok) {
        const errText = await res.text().catch(() => "");
        const msg = `Image API HTTP ${res.status}: ${errText.slice(0, 180)}`;
        if (isFatalImageGatewayStatus(res.status, errText)) {
          throw new ImageGatewayFatalError(msg, res.status);
        }
        throw new Error(msg);
      }

      const json = (await res.json()) as {
        data?: Array<{ url?: string; b64_json?: string }>;
      };
      const item = json.data?.[0];
      if (!item) throw new Error("Image API 返回空数据");

      await fs.mkdir(path.dirname(params.outputPath), { recursive: true });

      if (item.b64_json) {
        await fs.writeFile(params.outputPath, Buffer.from(item.b64_json, "base64"));
        imageGatewayRuntimeState.lastSuccessAtMs = Date.now();
        imageGatewayRuntimeState.lastModel = endpoint.model;
        imageGatewayRuntimeState.lastErrorMessage = undefined;
        return { localPath: params.outputPath };
      }

      if (item.url) {
        const imgRes = await fetch(item.url, { signal: controller.signal });
        if (!imgRes.ok) {
          throw new Error(`下载生成图片失败 HTTP ${imgRes.status}`);
        }
        const ab = await imgRes.arrayBuffer();
        await fs.writeFile(params.outputPath, Buffer.from(ab));
        imageGatewayRuntimeState.lastSuccessAtMs = Date.now();
        imageGatewayRuntimeState.lastModel = endpoint.model;
        imageGatewayRuntimeState.lastErrorMessage = undefined;
        return { localPath: params.outputPath, remoteUrl: item.url };
      }

      throw new Error("Image API 未返回 url 或 b64_json");
    } catch (err) {
      lastErr = err;
      if (err instanceof ImageGatewayFatalError) {
        // 致命网关故障（鉴权失败/额度不足/号池无可用账号）禁止在同一死通道上盲目重试
        throw err;
      }
      if (attempt < params.maxAttempts - 1) {
        await new Promise((r) => setTimeout(r, (attempt + 1) * 2200));
        continue;
      }
      throw err;
    } finally {
      clearTimeout(timer);
    }
  }
  throw lastErr instanceof Error ? lastErr : new Error("生成配图失败");
}

export async function generateSingleImageToFile(params: {
  prompt: string;
  outputPath: string;
  size: "1536x1024" | "1024x1536" | "1024x1024";
  config?: ImageGenConfig;
  timeoutMs?: number;
}): Promise<{ localPath: string; remoteUrl?: string }> {
  const resolved = resolveImageGenConfig(params.config);
  if (!resolved.enabled) {
    throw new Error("未配置 AI 生图 API Key");
  }

  const endpoints: ImageGatewayEndpoint[] = [];
  if (resolved.apiKey) {
    endpoints.push({
      label: "primary",
      baseUrl: resolved.baseUrl,
      apiKey: resolved.apiKey,
      model: resolved.model,
    });
  }
  if (resolved.hasFallback) {
    endpoints.push({
      label: "fallback",
      baseUrl: resolved.fallbackBaseUrl,
      apiKey: resolved.fallbackApiKey,
      model: resolved.fallbackModel,
    });
  }

  let lastErr: unknown;
  for (let i = 0; i < endpoints.length; i++) {
    const endpoint = endpoints[i];
    try {
      return await generateOnEndpoint({
        endpoint,
        prompt: params.prompt,
        outputPath: params.outputPath,
        size: params.size,
        timeoutMs: params.timeoutMs ?? 75000,
        maxAttempts: endpoint.label === "primary" ? 3 : 2,
      });
    } catch (err) {
      lastErr = err;
      if (i < endpoints.length - 1) {
        continue;
      }
    }
  }

  imageGatewayRuntimeState.lastErrorAtMs = Date.now();
  imageGatewayRuntimeState.lastErrorMessage = summarizeImageError(lastErr);
  throw lastErr instanceof Error ? lastErr : new Error("生成配图失败");
}

/**
 * 使用 sharp 真实解析任意 PNG / JPEG / WebP 缓冲区的宽高比，
 * 返回最匹配的 gpt-image-2.6 目标尺寸（1536x1024 / 1024x1536 / 1024x1024）。
 */
export async function detectImageTargetSize(
  buf: Buffer
): Promise<"1536x1024" | "1024x1536" | "1024x1024"> {
  try {
    const meta = await sharp(buf).metadata();
    if (meta.width && meta.height && meta.width > 0 && meta.height > 0) {
      const ratio = meta.width / meta.height;
      if (ratio >= 1.15) return "1536x1024";
      if (ratio <= 0.85) return "1024x1536";
      return "1024x1024";
    }
  } catch {
    // fallback to header check
  }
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

/**
 * 调用 gpt-image-2.6 原生图生图修改接口（POST /images/edits），直接基于原图按指令修改：
 * - 上传前统一经 sharp 转为合规 PNG（长边≤1536px），彻底避免把 JPEG 字节伪装成 image/png 触发 400；
 * - 默认超时提高到 180 秒以覆盖图生图真实耗时；
 * - 当 allowTextToImageFallback=false（局部改图，如「改成蓝衣服」）时，失败直接报错保护原图，绝不静默降级为毫无关系的纯文生图覆盖原图！
 */
export async function editImageWithModel(params: {
  sourceImageBuffer: Buffer;
  sourceFileName?: string;
  prompt: string;
  outputPath: string;
  size: "1536x1024" | "1024x1536" | "1024x1024";
  config?: ImageGenConfig;
  timeoutMs?: number;
  allowTextToImageFallback?: boolean;
}): Promise<{ localPath: string; remoteUrl?: string; usedEditEndpoint: boolean }> {
  const resolved = resolveImageGenConfig(params.config);
  if (!resolved.enabled) {
    throw new Error("未配置 gpt-image-2.6 API Key");
  }

  // 统一转为标准 PNG 且限制长边≤1536px，确保网关稳定识别并缩短上传耗时
  let normalizedPngBuffer: Buffer;
  try {
    normalizedPngBuffer = await sharp(params.sourceImageBuffer)
      .resize({ width: 1536, height: 1536, fit: "inside", withoutEnlargement: true })
      .png()
      .toBuffer();
  } catch {
    normalizedPngBuffer = params.sourceImageBuffer;
  }
  const safePngFileName = (params.sourceFileName || "source.png").replace(/\.[^.]+$/, "") + ".png";
  const allowFallback = params.allowTextToImageFallback !== false;
  let lastErr: unknown = null;

  for (let attempt = 0; attempt < 2; attempt++) {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), params.timeoutMs ?? 180_000);
    try {
      const form = new FormData();
      form.append("model", resolved.model);
      form.append("prompt", params.prompt);
      form.append("size", params.size);
      form.append("n", "1");
      const bytes = new Uint8Array(normalizedPngBuffer);
      const blob = new Blob([bytes], { type: "image/png" });
      form.append("image", blob, safePngFileName);

      const res = await fetch(`${resolved.baseUrl}/images/edits`, {
        method: "POST",
        headers: {
          Authorization: `Bearer ${resolved.apiKey}`,
        },
        body: form,
        signal: controller.signal,
      });

      if (!res.ok) {
        const errText = await res.text().catch(() => "");
        const err = new Error(`Image Edit API HTTP ${res.status}: ${errText.slice(0, 180)}`);
        if (isFatalImageGatewayStatus(res.status, errText)) {
          throw new ImageGatewayFatalError(err.message, res.status);
        }
        throw err;
      }

      const json = (await res.json()) as {
        data?: Array<{ url?: string; b64_json?: string }>;
      };
      const item = json.data?.[0];
      if (!item) throw new Error("Image Edit API 返回空数据");

      await fs.mkdir(path.dirname(params.outputPath), { recursive: true });
      if (item.b64_json) {
        await fs.writeFile(params.outputPath, Buffer.from(item.b64_json, "base64"));
        return { localPath: params.outputPath, usedEditEndpoint: true };
      }
      if (item.url) {
        const imgRes = await fetch(item.url, { signal: controller.signal });
        if (!imgRes.ok) throw new Error(`下载修改后图片失败 HTTP ${imgRes.status}`);
        const ab = await imgRes.arrayBuffer();
        await fs.writeFile(params.outputPath, Buffer.from(ab));
        return { localPath: params.outputPath, remoteUrl: item.url, usedEditEndpoint: true };
      }
      throw new Error("Image Edit API 未返回图片数据");
    } catch (err) {
      lastErr = err;
      if (err instanceof ImageGatewayFatalError) {
        break;
      }
      if (attempt < 1) {
        await new Promise((r) => setTimeout(r, 1500));
        continue;
      }
    } finally {
      clearTimeout(timer);
    }
  }

  if (!allowFallback) {
    throw new Error(
      `原图局部编辑失败（已中止替换为全新生图以保护原图）：${summarizeImageError(lastErr)}`
    );
  }

  // 仅当调用方允许整图回退（如首尾页整体换色调）时才退化到文生图
  const fallback = await generateSingleImageToFile({
    prompt: params.prompt,
    outputPath: params.outputPath,
    size: params.size,
    config: params.config,
    timeoutMs: params.timeoutMs,
  });
  return { ...fallback, usedEditEndpoint: false };
}

interface SlideVisualSpec {
  slot: string;
  slideNo?: number;
  layoutArchetype?: string;
  photoRole?: string;
  pageRole: string;
  label: string;
  layoutHint: string;
  size: "1536x1024" | "1024x1536" | "1024x1024";
  prompt: string;
}

/**
 * 后台默认锁死的真实单反纪实摄影风格（100% 实拍纪实感，严禁漫画/动漫/插画/3D 渲染！）
 * 若用户在指令中明确要求纯场景/建筑空镜/不要人物，自动切换为无人物建筑空间摄影 DNA。
 */
function resolveThemeArtDirection(theme: string, userDirectivesText = ""): string {
  const basePhotoDna = wantsSceneOnlyPhotography(userDirectivesText)
    ? buildDocumentaryPhotoDna(userDirectivesText)
    : "Authentic candid documentary photograph captured on a Canon EOS R5 with 35mm f/2.8 DSLR lens, genuine natural expressions, realistic textures, photojournalistic reportage style — STRICTLY real-world photography, NO cartoon, NO anime, NO illustration, NO digital painting, NO gouache, NO 3D render, NO CGI";
  if (theme.includes("红色")) {
    return `${basePhotoDna}, natural warm daylight and subtle respectful crimson-gold indoor exhibition lighting`;
  }
  if (theme.includes("科技")) {
    return `${basePhotoDna}, clean bright modern science exhibition hall and architectural ambient lighting, crisp authentic documentary color tones`;
  }
  if (theme.includes("传统") || theme.includes("文化")) {
    return `${basePhotoDna}, warm natural window daylight in a cultural workshop or museum gallery, authentic documentary colors`;
  }
  if (theme.includes("自然") || theme.includes("生态")) {
    return `${basePhotoDna}, fresh outdoor natural daylight, crisp foliage and authentic documentary depth of field`;
  }
  return `${basePhotoDna}, balanced natural daylight and authentic indoor reportage lighting`;
}

function resolveDestinationVisualMotifs(project: Project, destination: string): string[] {
  const cityMotifs: Record<string, string[]> = {
    北京: ["天安门广场", "故宫角楼", "天坛", "鸟巢"],
    天津: ["天津之眼", "五大道", "海河", "意式风情区"],
    上海: ["外滩", "东方明珠", "豫园"],
    西安: ["兵马俑", "大雁塔", "西安城墙"],
    南京: ["中山陵", "夫子庙", "玄武湖"],
    长沙: ["岳麓山", "橘子洲", "湘江"],
    岳阳: ["岳阳楼", "洞庭湖", "君山岛"],
    成都: ["宽窄巷子", "都江堰", "大熊猫栖息地"],
    杭州: ["西湖", "良渚古城遗址", "京杭大运河"],
    苏州: ["拙政园", "苏州博物馆", "金鸡湖"],
    广州: ["广州塔", "珠江", "陈家祠"],
    深圳: ["深圳湾", "平安金融中心", "前海城市天际线"],
    武汉: ["黄鹤楼", "东湖", "武汉长江大桥"],
    重庆: ["洪崖洞", "解放碑", "长江索道"],
    青岛: ["栈桥", "五四广场", "八大关"],
    厦门: ["鼓浪屿", "环岛路", "厦门大学"],
  };

  const projectText = [
    project.name,
    project.form.remarks || "",
    ...(project.userDirectives || []),
    ...(project.plan?.itinerary || []).flatMap((d) => [d.theme, d.morning, d.afternoon, d.evening || ""]),
    ...(project.resources?.selections || []).flatMap((s) => [s.primary.name, s.primary.alias || "", s.primary.address || ""]),
  ].join(" ");

  const allMotifs = Object.values(cityMotifs).flat();
  const explicitMotifs = Array.from(new Set(allMotifs.filter((motif) => projectText.includes(motif))));
  if (explicitMotifs.length > 0) return explicitMotifs.slice(0, 4);

  const cityEntry = Object.entries(cityMotifs).find(([city]) => destination.includes(city));
  return cityEntry ? cityEntry[1].slice(0, 3) : [];
}

function buildDynamicSlideVisualSpecs(params: {
  project: Project;
  layoutMode: PageLayoutMode;
  target: "proposal" | "handbook";
  targetPageCount: number;
}): SlideVisualSpec[] {
  const { project, layoutMode, target, targetPageCount } = params;
  const f = project.form;
  const dest = f.destination || "中国研学目的地";
  const dep = f.departure || "出发城市";
  const theme = f.courseTheme === "其它" ? f.customTheme || "综合实践" : f.courseTheme || "研学实践";
  const gradeStr = f.grades.join("、") || "中小学生";
  const days = Math.max(1, Math.min(7, f.days || project.plan?.itinerary.length || 3));
  const itinerary = project.plan?.itinerary || [];
  const isPortrait = layoutMode !== "landscape_16_9";
  const heroSize = isPortrait ? "1024x1536" : "1536x1024";
  const userDirectivesText = [
    ...(project.userDirectives || []),
    project.exportPreferences?.proposalStructureOverride || "",
  ].join(" ");
  const artDir = resolveThemeArtDirection(theme, userDirectivesText);
  const noText = "Strictly NO text, NO Chinese or English characters, NO numbers, NO watermarks.";
  const motifs = resolveDestinationVisualMotifs(project, dest);
  const motifClause = motifs.length
    ? `Use recognizable local visual motifs of ${dest}, especially ${motifs.join(", ")}, as environmental inspiration while keeping the scene natural and credible.`
    : `Use authentic recognizable architecture, landscape and cultural atmosphere of ${dest}, without inventing specific named venues.`;

  const specs: SlideVisualSpec[] = [];

  if (target === "handbook") {
    specs.push(
      {
        slot: "hb_01_cover",
        pageRole: "第 1 页 · 手册封面",
        label: "学生手册全出血封面目的地场景图",
        layoutHint: "封面全出血高清场景背景图（顶部/中部预留清晰标题区，文字与渐变遮罩另行矢量叠加）",
        size: heroSize,
        prompt: `Cinematic premium editorial cover image for a Chinese student field-study handbook about ${dest} (${theme}). ${motifClause} Layered atmospheric depth, realistic architecture or landscape, warm inspirational youth-expedition mood, visually rich but not cluttered, generous clean negative space in the upper half or upper-left area for title typography. ${artDir}. ${noText}`,
      },
      {
        slot: "hb_02_welcome",
        pageRole: "第 2 页 · 致同学与个人档案",
        label: "开篇致同学与成长档案场景图",
        layoutHint: "顶部或右侧杂志风视觉栏，搭配个人档案卡与手册用法图标",
        size: "1536x1024",
        prompt: `Warm inviting editorial photographic flat-lay of an open field journal, brass compass, binoculars, colorful enamel pins and a backpack ready for a study journey to ${dest} (${theme}), sunlit desk aesthetic, premium magazine quality, realistic textures. ${artDir}. ${noText}`,
      },
      {
        slot: "hb_03_packing",
        pageRole: "第 3 页 · 行前物品清单与打勾区",
        label: "行前装备与打包清单趣味插画",
        layoutHint: "侧栏或顶栏趣味装备插画，配打勾方框清单",
        size: "1024x1024",
        prompt: `Charming organized knolling flat-lay illustration of neat student study-tour gear: lightweight backpack, water bottle, sun hat, notebook, colored pens, raincoat, name lanyard, clean ivory background, Scandinavian children's editorial book style. ${noText}`,
      },
      {
        slot: "hb_04_route_map",
        pageRole: "第 4 页 · 全程旅程手绘动线地图",
        label: "手绘立体旅程动线插画地图",
        layoutHint: "大幅主题地图居中展示，叠加编号站点与每日动线标签",
        size: "1536x1024",
        prompt: `Elegant isometric illustrated travel route map from ${dep} to ${dest} (${theme}). ${motifClause} Miniature architectural landmarks connected by a graceful glowing winding trail with tiny compass rose, rivers and clouds, clean cream paper background, premium editorial information-graphics quality. ${noText}`,
      }
    );

    for (let d = 1; d <= days; d++) {
      const dayItem = itinerary[d - 1];
      const dayDesc = dayItem
        ? `${dayItem.theme}; ${dayItem.morning.slice(0, 60)}; ${dayItem.afternoon.slice(0, 60)}`
        : `Day ${d} cultural & inquiry exploration in ${dest}`;
      specs.push({
        slot: `hb_day_${d}`,
        pageRole: `Day ${d} 专属探究任务页`,
        label: `Day ${d} 专属现场探究场景图`,
        layoutHint: `专用于 Day ${d} 页面顶部横幅或右侧视觉区（禁止复用到其他天）`,
        size: "1536x1024",
        prompt: `Distinct premium documentary editorial field-study scene for Day ${d} of a student journey in ${dest} (${theme}): ${dayDesc}. ${motifClause} Cheerful ${gradeStr} students sketching, observing, and collaborating in a believable real-world learning environment with natural daylight. Unique angle and mood distinct from other days. ${artDir}. ${noText}`,
      });
    }

    specs.push(
      {
        slot: "hb_safety",
        pageRole: "安全守则与文明公约页",
        label: "研学安全守护与文明出行场景图",
        layoutHint: "配安全守则图标卡与应急联系栏",
        size: "1536x1024",
        prompt: `Friendly premium documentary editorial scene depicting safe organized student group travel: neat tour coach, caring teacher guiding students in bright study-tour vests along a scenic museum walkway or city cultural street, calm trustworthy atmosphere, realistic natural light. ${artDir}. ${noText}`,
      },
      {
        slot: "hb_closing",
        pageRole: "结营反思与成长徽章封底",
        label: "研学成长荣誉徽章与封底画",
        layoutHint: "配自评/互评/师评成长盖章区与封底寄语",
        size: "1024x1024",
        prompt: `Artistic premium commemorative study-tour crest and circular enamel badge celebrating youth growth in ${dest} (${theme}). ${motifClause} Feature a stylized local landmark silhouette, rising sunrise rays and laurel wreath on clean warm ivory background, refined vector-badge aesthetic. ${noText}`,
      }
    );
  } else {
    // 研学方案 PPT：严格对齐后台写死的「纪实实拍 × 一页 2~3 张多图拼贴」标杆蓝图！
    const slidePlan = buildLockedProposalPptSlidePlan({
      project,
      layoutMode,
      targetPageCount,
    });

    const sceneOnlyDirectives = wantsSceneOnlyPhotography(userDirectivesText);
    for (const item of slidePlan) {
      for (const photo of item.photos) {
        const isScenePhoto =
          sceneOnlyDirectives || /\bNO people\b|\bNO students\b/i.test(photo.sceneBrief);
        specs.push({
          slot: photo.slot,
          slideNo: item.slideNo,
          layoutArchetype: item.layoutArchetype,
          photoRole: photo.photoRole,
          pageRole: item.pageRole,
          label: photo.label,
          layoutHint: item.layoutHint,
          size: photo.size,
          prompt: isScenePhoto
            ? `${photo.sceneBrief}. Context: modern ${dest} "${theme}" architectural & exhibition space photography. Photographic standard: ${buildDocumentaryPhotoDna("场景实拍不要人物")}. ${noText}`
            : `${photo.sceneBrief}. Context: real Chinese ${gradeStr} school study tour from ${dep} to ${dest} (theme: "${theme}"). Photographic standard: ${artDir}. ${noText}`,
        });
      }
    }
    return specs;
  }

  // 手册若用户明确规定了较少页数，按优先级裁切到精准数量，避免多余生图浪费
  if (targetPageCount > 0 && targetPageCount < specs.length) {
    const keepHead = specs.slice(0, Math.max(2, targetPageCount - 2));
    const keepTail = specs.slice(-2);
    return [...keepHead, ...keepTail].slice(0, targetPageCount);
  }

  return specs;
}

/**
 * 为当前研学项目按页批量并发生成全套互不重复的 gpt-image-2.6 高清配图（12~20 张，零复用！），
 * 按每批 5 张并发执行（约 30~50 秒出完全套），并支持实时进度回调写入任务日志。
 */
export async function generateProjectVisualPack(params: {
  project: Project;
  layoutMode: PageLayoutMode;
  target: "proposal" | "handbook";
  targetPageCount?: number;
  config?: ImageGenConfig;
  forceFresh?: boolean;
  shouldCancel?: () => boolean;
  onProgress?: (info: { completed: number; total: number; latestLabel: string }) => void;
  onWarning?: (message: string) => void;
}): Promise<GeneratedVisualAsset[]> {
  const resolved = resolveImageGenConfig(params.config);
  if (!resolved.enabled) return [];

  const { syncDir } = getWorkBuddyPaths();
  const f = params.project.form;
  const dest = f.destination || "中国研学目的地";
  const theme = f.courseTheme === "其它" ? f.customTheme || "综合实践" : f.courseTheme || "研学实践";
  const days = f.days || params.project.plan?.itinerary.length || 3;

  const specs = buildDynamicSlideVisualSpecs({
    project: params.project,
    layoutMode: params.layoutMode,
    target: params.target,
    targetPageCount: params.targetPageCount || 0,
  });

  const hashKey = crypto
    .createHash("md5")
    .update(
      `v5_printhybrid_motifs|${dest}|${theme}|${days}d|${params.layoutMode}|${params.target}|${specs.length}|${resolved.model}`
    )
    .digest("hex")
    .slice(0, 10);

  const assetsRoot = path.join(syncDir, "assets");
  const assetDir = path.join(assetsRoot, hashKey);
  await fs.mkdir(assetDir, { recursive: true });

  // 自动清理超过 2 批的历史生图缓存目录，避免 workbuddy-sync/assets 无限膨胀占用磁盘
  try {
    const entries = await fs.readdir(assetsRoot, { withFileTypes: true });
    const dirs = await Promise.all(
      entries
        .filter((e) => e.isDirectory() && e.name !== hashKey)
        .map(async (e) => {
          const full = path.join(assetsRoot, e.name);
          const st = await fs.stat(full).catch(() => null);
          return { full, mtime: st?.mtimeMs || 0 };
        })
    );
    dirs.sort((a, b) => b.mtime - a.mtime);
    for (const stale of dirs.slice(1)) {
      await fs.rm(stale.full, { recursive: true, force: true }).catch(() => {});
    }
  } catch {
    // ignore cleanup error
  }

  const assets: Array<GeneratedVisualAsset | null> = new Array(specs.length).fill(null);
  let completedCount = 0;
  // 降低并发至 3 并增加批间冷却，避免上游网关触发 Cloudflare HTTP 524 限流超时
  const CONCURRENCY = 3;

  const generateSlot = async (spec: SlideVisualSpec, idx: number, timeoutMs = 75000) => {
    const localPath = path.join(assetDir, `${spec.slot}.png`);
    const printCachedPath = path.join(assetDir, `${spec.slot}.print.jpg`);

    let reusedPath: string | null = null;
    if (!params.forceFresh) {
      const printSt = await fs.stat(printCachedPath).catch(() => null);
      if (printSt && printSt.size > 10_000) {
        reusedPath = printCachedPath;
      } else {
        const pngSt = await fs.stat(localPath).catch(() => null);
        if (pngSt && pngSt.size > 10_000) {
          reusedPath = localPath;
        }
      }
    }

    let remoteUrl: string | undefined;
    if (!reusedPath) {
      const gen = await generateSingleImageToFile({
        prompt: spec.prompt,
        outputPath: localPath,
        size: spec.size,
        config: params.config,
        timeoutMs,
      });
      remoteUrl = gen.remoteUrl;
    }

    let printReady: {
      localPath: string;
      sourcePath?: string;
      printOptimized: boolean;
      width?: number;
      height?: number;
    };
    if (reusedPath === printCachedPath) {
      const meta = await sharp(printCachedPath).metadata().catch(() => null);
      printReady = {
        localPath: printCachedPath,
        sourcePath: printCachedPath,
        printOptimized: true,
        width: meta?.width,
        height: meta?.height,
      };
    } else {
      printReady = await preparePrintOptimizedImage(localPath);
    }

    assets[idx] = {
      slot: spec.slot,
      slideNo: spec.slideNo,
      layoutArchetype: spec.layoutArchetype,
      photoRole: spec.photoRole,
      pageRole: spec.pageRole,
      label: spec.label,
      layoutHint: spec.layoutHint,
      size: spec.size,
      localPath: printReady.localPath,
      fileUrl: `file://${printReady.localPath}`,
      remoteUrl,
      sourcePath: printReady.sourcePath,
      printOptimized: printReady.printOptimized,
      printWidth: printReady.width,
      printHeight: printReady.height,
    };
    completedCount += 1;
    params.onProgress?.({
      completed: completedCount,
      total: specs.length,
      latestLabel: `${spec.pageRole}·${spec.label}`,
    });
  };

  let fatalGatewayWarning = "";
  const failureSamples: string[] = [];

  for (let start = 0; start < specs.length; start += CONCURRENCY) {
    if (params.shouldCancel?.()) break;
    const batch = specs.slice(start, start + CONCURRENCY);
    const settled = await Promise.allSettled(
      batch.map((spec, offset) => generateSlot(spec, start + offset, 75000))
    );
    for (const r of settled) {
      if (r.status === "rejected") {
        const msg = summarizeImageError(r.reason);
        if (failureSamples.length < 3 && !failureSamples.includes(msg)) {
          failureSamples.push(msg);
        }
        if (r.reason instanceof ImageGatewayFatalError && !fatalGatewayWarning) {
          fatalGatewayWarning = msg;
        }
      }
    }
    // 首批零成功且命中致命网关故障（如 503 号池空 / 401 / 402）时立即熔断，避免死等 2 分钟
    if (completedCount === 0 && fatalGatewayWarning) {
      params.onWarning?.(`${fatalGatewayWarning}，已秒级熔断并自动切换至「定制 SVG 插画 + 矢量视觉组件」降级渲染模式`);
      return [];
    }
    if (start + CONCURRENCY < specs.length && !params.shouldCancel?.()) {
      await new Promise((r) => setTimeout(r, 1200));
    }
  }

  // 针对偶发 524 失败的槽位执行一轮低并发（2张）自动补图，确保尽可能 100% 满配出图
  const missingIndices = specs.map((_, i) => i).filter((i) => !assets[i]);
  if (!fatalGatewayWarning && missingIndices.length > 0 && !params.shouldCancel?.()) {
    for (let start = 0; start < missingIndices.length; start += 2) {
      if (params.shouldCancel?.()) break;
      const chunk = missingIndices.slice(start, start + 2);
      const retrySettled = await Promise.allSettled(
        chunk.map((idx) => generateSlot(specs[idx], idx, 85000))
      );
      for (const r of retrySettled) {
        if (r.status === "rejected") {
          const msg = summarizeImageError(r.reason);
          if (failureSamples.length < 3 && !failureSamples.includes(msg)) {
            failureSamples.push(msg);
          }
          if (r.reason instanceof ImageGatewayFatalError && !fatalGatewayWarning) {
            fatalGatewayWarning = msg;
          }
        }
      }
      if (fatalGatewayWarning) break;
      if (start + 2 < missingIndices.length) {
        await new Promise((r) => setTimeout(r, 1500));
      }
    }
  }

  const finalAssets = assets.filter((a): a is GeneratedVisualAsset => Boolean(a));
  if (finalAssets.length === 0 && (fatalGatewayWarning || failureSamples.length > 0)) {
    params.onWarning?.(
      `${fatalGatewayWarning || failureSamples[0]}，已自动切换至「定制 SVG 插画 + 矢量视觉组件」模式`
    );
  } else if (finalAssets.length > 0 && finalAssets.length < specs.length && failureSamples.length > 0) {
    params.onWarning?.(
      `已成功生成 ${finalAssets.length}/${specs.length} 张配图（部分槽位失败：${failureSamples[0]}）`
    );
  }

  return finalAssets;
}

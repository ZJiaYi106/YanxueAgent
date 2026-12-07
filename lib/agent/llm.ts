import { createOpenAI } from "@ai-sdk/openai";
import { streamText } from "ai";
import { z } from "zod";
import { jsonrepair } from "jsonrepair";

export interface LLMRuntimeConfig {
  baseUrl?: string;
  apiKey?: string;
  model?: string;
}

function readDotEnvLocalVar(key: string): string {
  if (typeof process !== "undefined" && process.env?.[key]) {
    return process.env[key] || "";
  }
  if (typeof window !== "undefined") return "";
  try {
    // 延迟动态加载 Node fs/path，避免前端打包器追踪 generator.ts 时报错 Can't resolve 'fs'
    const nodeRequire = eval("require") as NodeRequire;
    const fsSync = nodeRequire("fs") as typeof import("fs");
    const pathMod = nodeRequire("path") as typeof import("path");
    const envPath = pathMod.join(process.cwd(), ".env.local");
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

function normalizeOpenAIBaseUrl(raw: string): string {
  const clean = raw.trim().replace(/\/+$/, "");
  if (!clean) return "https://zerocode.kaynlab.com/v1";
  // ZeroCode 网关要求带 /v1，自动补齐以防漏填
  if (/^https?:\/\/zerocode\.kaynlab\.com$/i.test(clean)) {
    return `${clean}/v1`;
  }
  return clean;
}

/**
 * 解析当前生效的大模型运行时配置：
 * - 若用户在前端设置页显式填写了自己的 apiKey，则优先使用用户的 (baseUrl, apiKey, model)；
 * - 若前端 apiKey 留空，则统一使用后端 .env.local 绑定的完整三元组（避免浏览器旧缓存中的 api.deepseek.com / deepseek-chat 误配导致 401）。
 */
export function resolveLLMConfig(config?: LLMRuntimeConfig) {
  const userApiKey = (config?.apiKey || "").trim();
  const envApiKey = readDotEnvLocalVar("LLM_API_KEY").trim();
  const envBaseUrl = readDotEnvLocalVar("LLM_BASE_URL").trim() || "https://zerocode.kaynlab.com/v1";
  const envModel = readDotEnvLocalVar("LLM_MODEL").trim() || "deepseek-v4.1-flash";

  if (userApiKey) {
    const baseUrl = normalizeOpenAIBaseUrl(config?.baseUrl || envBaseUrl);
    const model = (config?.model || envModel).trim();
    return { apiKey: userApiKey, baseUrl, model, enabled: true };
  }

  return {
    apiKey: envApiKey,
    baseUrl: normalizeOpenAIBaseUrl(envBaseUrl),
    model: envModel,
    enabled: Boolean(envApiKey),
  };
}

export function createLLMModel(config?: LLMRuntimeConfig) {
  const resolved = resolveLLMConfig(config);
  if (!resolved.enabled) return null;
  const provider = createOpenAI({
    baseURL: resolved.baseUrl,
    apiKey: resolved.apiKey,
    compatibility: "compatible",
  });
  return provider(resolved.model);
}

export function extractJsonString(raw: string): string {
  const trimmed = raw.trim();
  const fenceMatch = trimmed.match(/```(?:json)?\s*([\s\S]*?)```/i);
  if (fenceMatch && fenceMatch[1]) {
    return fenceMatch[1].trim();
  }
  const firstBrace = trimmed.indexOf("{");
  const lastBrace = trimmed.lastIndexOf("}");
  if (firstBrace !== -1 && lastBrace > firstBrace) {
    return trimmed.slice(firstBrace, lastBrace + 1);
  }
  return trimmed;
}

/**
 * 优先严格 JSON.parse；失败时使用 jsonrepair 修复大模型常见格式瑕疵
 * （数组缺逗号、尾逗号、未闭合括号、字符串换行、代码块杂讯等），修复后仍交给 Zod 做最终硬校验。
 */
export function parseJsonWithRepair(jsonStr: string): unknown {
  try {
    return JSON.parse(jsonStr);
  } catch (originalError) {
    try {
      return JSON.parse(jsonrepair(jsonStr));
    } catch (repairError) {
      const originalMsg = originalError instanceof Error ? originalError.message : String(originalError);
      const repairMsg = repairError instanceof Error ? repairError.message : String(repairError);
      throw new Error(`${originalMsg}；自动修复后仍无法解析：${repairMsg}`);
    }
  }
}

interface RawChatResult {
  content: string;
  reasoning: string;
  finishReason: string;
}

function hasDsmlToolMarkup(text: string): boolean {
  return /<[|｜]\s*DSML\s*[|｜]|<invoke\s+name=|parameter\s+name=/i.test(text);
}

function stripDsmlToolMarkup(text: string): string {
  return text
    .replace(/<[|｜]\s*DSML\s*[|｜][\s\S]*$/gi, "")
    .replace(/<function_calls>[\s\S]*?<\/function_calls>/gi, "")
    .trim();
}

/**
 * 底层 OpenAI 兼容 Chat Completions 请求器：
 * - 针对 ZeroCode 网关（zerocode.kaynlab.com）实测特性做无损适配：
 *   1) ZeroCode 网关遇到独立 role:"system" 易激活底层编码代理模板并误吐 <｜DSML｜invoke name="bash">，
 *      将系统角色要求平滑融合进 user 首段并显式声明“纯文本直接作答、无终端/文件工具”，
 *      既彻底根治 DSML 乱码，又完整保留 deepseek-v4.1-flash 的原生深度思考与写作质量；
 *   2) 充足 max_tokens（默认 4096~6144）避免思维链挤占正文额度；
 *   3) 若因超长思维链导致正文为空（finish_reason === "length"）或偶发工具标签污染，自动安全重试一次；
 *   4) 仅对轻量确定性任务（如单句表单抽取）由调用方显式传 disableThinking: true 提速，不损模型核心效果。
 */
async function requestChatCompletion(params: {
  prompt: string;
  system?: string;
  /** 多模态图片输入（data URL 数组），模型按 OpenAI vision 格式接收 */
  images?: string[];
  config?: LLMRuntimeConfig;
  temperature?: number;
  maxTokens?: number;
  disableThinking?: boolean;
  timeoutMs?: number;
}): Promise<RawChatResult> {
  const resolved = resolveLLMConfig(params.config);
  if (!resolved.enabled) {
    throw new Error("NO_API_KEY");
  }

  const isZeroCodeGateway = /zerocode\.kaynlab\.com/i.test(resolved.baseUrl);
  const supportsThinkingParam =
    isZeroCodeGateway || /deepseek/i.test(`${resolved.baseUrl} ${resolved.model}`);

  const images = (params.images || []).filter((u) => typeof u === "string" && u.startsWith("data:image/"));
  type MultiContent = Array<{ type: "text"; text: string } | { type: "image_url"; image_url: { url: string } }>;
  const asMultimodal = (text: string): MultiContent | string => {
    if (images.length === 0) return text;
    return [
      { type: "text" as const, text },
      ...images.map((url) => ({ type: "image_url" as const, image_url: { url } })),
    ];
  };

  const buildMessages = (strictNoToolHint: boolean): Array<{ role: "system" | "user"; content: string | MultiContent }> => {
    const noToolNote =
      "【输出环境声明：当前为纯文本问答与文档撰写环境，不存在任何 bash、终端或本地文件工具，请直接输出最终中文结果，严禁尝试调用工具或输出任何 DSML/XML 工具标签。】";

    if (isZeroCodeGateway) {
      const mergedParts = [
        params.system?.trim() ? `【角色与规则设定】\n${params.system.trim()}` : "",
        strictNoToolHint ? noToolNote : "（直接输出最终结果，无需调用任何外部工具或命令）",
        `【当前任务与输入】\n${params.prompt}`,
        images.length > 0 ? `（用户随消息附带了 ${images.length} 张图片，请务必仔细观察图片内容再作答）` : "",
      ].filter(Boolean);
      return [{ role: "user", content: asMultimodal(mergedParts.join("\n\n")) }];
    }

    const msgs: Array<{ role: "system" | "user"; content: string | MultiContent }> = [];
    if (params.system && params.system.trim()) {
      msgs.push({
        role: "system",
        content: strictNoToolHint ? `${params.system.trim()}\n\n${noToolNote}` : params.system.trim(),
      });
    }
    msgs.push({ role: "user", content: asMultimodal(params.prompt) });
    return msgs;
  };

  const execOnce = async (opts: {
    disableThinking: boolean;
    strictNoToolHint: boolean;
  }): Promise<RawChatResult> => {
    const body: Record<string, unknown> = {
      model: resolved.model,
      messages: buildMessages(opts.strictNoToolHint),
      temperature: params.temperature ?? 0.4,
      max_tokens: Math.max(params.maxTokens ?? 4096, opts.disableThinking ? 2048 : 4096),
    };
    if (opts.disableThinking && supportsThinkingParam) {
      body.thinking = { type: "disabled" };
    }

    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), params.timeoutMs ?? 65_000);
    try {
      const res = await fetch(`${resolved.baseUrl}/chat/completions`, {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          Authorization: `Bearer ${resolved.apiKey}`,
        },
        body: JSON.stringify(body),
        signal: controller.signal,
        cache: "no-store",
      });

      if (!res.ok) {
        const errText = await res.text().catch(() => "");
        const err = new Error(`LLM HTTP ${res.status}: ${errText.slice(0, 220)}`) as Error & {
          status?: number;
        };
        err.status = res.status;
        throw err;
      }

      const json = (await res.json()) as {
        choices?: Array<{
          finish_reason?: string;
          message?: { content?: string; reasoning_content?: string };
        }>;
      };
      const choice = json.choices?.[0];
      return {
        content: (choice?.message?.content || "").trim(),
        reasoning: (choice?.message?.reasoning_content || "").trim(),
        finishReason: choice?.finish_reason || "",
      };
    } finally {
      clearTimeout(timer);
    }
  };

  let lastError: unknown = null;
  for (let attempt = 0; attempt < 2; attempt++) {
    try {
      const res = await execOnce({
        disableThinking: Boolean(params.disableThinking),
        strictNoToolHint: attempt > 0,
      });

      // 保护 1：若偶发 DSML 工具标签污染，自动带强约束重试一次并做清洗
      if (hasDsmlToolMarkup(res.content)) {
        const retried = await execOnce({
          disableThinking: true,
          strictNoToolHint: true,
        });
        return {
          ...retried,
          content: stripDsmlToolMarkup(retried.content),
        };
      }

      // 保护 2：若思维链耗尽额度造成正文为空，自动关闭思考兜底重试一次确保输出完整正文
      if (!res.content && res.finishReason === "length" && !params.disableThinking) {
        const retried = await execOnce({
          disableThinking: true,
          strictNoToolHint: true,
        });
        return {
          ...retried,
          content: stripDsmlToolMarkup(retried.content),
        };
      }

      return res;
    } catch (err: unknown) {
      lastError = err;
      const status = (err as { status?: number })?.status;
      const retryable = !status || status === 429 || (status >= 500 && status <= 504);
      if (attempt === 0 && retryable) {
        await new Promise((r) => setTimeout(r, 900));
        continue;
      }
      throw err;
    }
  }

  throw lastError instanceof Error ? lastError : new Error("大模型调用失败");
}

/**
 * 调用大模型输出结构化 JSON 并使用 Zod 校验；校验或解析失败时自动重试一次。
 */
export async function callLLMJson<T>(params: {
  prompt: string;
  system?: string;
  schema: z.ZodType<T>;
  config?: LLMRuntimeConfig;
  maxTokens?: number;
  disableThinking?: boolean;
  images?: string[];
  /** JSON 解析成功后、Zod 硬校验前的调用方专用清洗钩子（用于丢弃模型截断产生的残缺数组元素） */
  sanitizeParsed?: (parsed: unknown) => unknown;
}): Promise<T> {
  const resolved = resolveLLMConfig(params.config);
  if (!resolved.enabled) {
    throw new Error("NO_API_KEY");
  }

  let lastError: unknown = null;
  for (let attempt = 0; attempt < 2; attempt++) {
    try {
      const retryHint =
        attempt === 1
          ? `\n\n【重试修正要求】上一次输出未通过 JSON / Schema 校验（原因：${
              lastError instanceof Error ? lastError.message : String(lastError)
            }）。请严格只输出合法 JSON 对象，不要包含任何多余文字。`
          : "";

      const { content } = await requestChatCompletion({
        system: params.system,
        prompt: params.prompt + retryHint,
        images: params.images,
        config: params.config,
        temperature: 0.25,
        maxTokens: params.maxTokens ?? 4096,
        // 结构化大 JSON 实测关闭思维链可输出 3700+ 字高质量完整 JSON 且规避 45s+ 思考超时
        disableThinking: params.disableThinking ?? true,
        timeoutMs: 75_000,
      });

      const jsonStr = extractJsonString(content);
      const parsed = parseJsonWithRepair(jsonStr);
      const sanitized = params.sanitizeParsed ? params.sanitizeParsed(parsed) : parsed;
      return params.schema.parse(sanitized);
    } catch (err) {
      lastError = err;
    }
  }

  throw lastError instanceof Error ? lastError : new Error("大模型结构化 JSON 输出校验失败");
}

export async function callLLMText(params: {
  prompt: string;
  system?: string;
  images?: string[];
  config?: LLMRuntimeConfig;
  temperature?: number;
  maxTokens?: number;
  disableThinking?: boolean;
  timeoutMs?: number;
}): Promise<string> {
  const { content } = await requestChatCompletion({
    images: params.images,
    system: params.system,
    prompt: params.prompt,
    config: params.config,
    temperature: params.temperature ?? 0.5,
    maxTokens: params.maxTokens ?? 4096,
    disableThinking: params.disableThinking,
    timeoutMs: params.timeoutMs,
  });
  return content;
}

export function callLLMStream(params: {
  prompt: string;
  system?: string;
  config?: LLMRuntimeConfig;
}) {
  const model = createLLMModel(params.config);
  if (!model) {
    throw new Error("NO_API_KEY");
  }
  return streamText({
    model,
    system: params.system,
    prompt: params.prompt,
    temperature: 0.5,
    maxTokens: 4096,
  });
}

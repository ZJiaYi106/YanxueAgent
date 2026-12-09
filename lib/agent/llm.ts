import { createOpenAI } from "@ai-sdk/openai";
import { streamText } from "ai";
import { z } from "zod";
import { jsonrepair } from "jsonrepair";

export interface LLMRuntimeConfig {
  baseUrl?: string;
  apiKey?: string;
  model?: string;
  fallbackBaseUrl?: string;
  fallbackApiKey?: string;
  fallbackModel?: string;
}

export interface ResolvedLLMEndpoint {
  label: "primary" | "fallback";
  apiKey: string;
  baseUrl: string;
  model: string;
  enabled: boolean;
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
 * 解析主通道生效配置：
 * - 若用户在前端设置页显式填写了自己的 apiKey，则优先使用用户的 (baseUrl, apiKey, model)；
 * - 若前端 apiKey 留空，则统一使用后端 .env.local 绑定的完整三元组。
 */
export function resolveLLMConfig(config?: LLMRuntimeConfig): ResolvedLLMEndpoint {
  const userApiKey = (config?.apiKey || "").trim();
  const envApiKey = readDotEnvLocalVar("LLM_API_KEY").trim();
  const envBaseUrl = readDotEnvLocalVar("LLM_BASE_URL").trim() || "https://zerocode.kaynlab.com/v1";
  const envModel = readDotEnvLocalVar("LLM_MODEL").trim() || "deepseek-v4.1-flash";

  if (userApiKey) {
    const baseUrl = normalizeOpenAIBaseUrl(config?.baseUrl || envBaseUrl);
    const model = (config?.model || envModel).trim();
    return { label: "primary", apiKey: userApiKey, baseUrl, model, enabled: true };
  }

  return {
    label: "primary",
    apiKey: envApiKey,
    baseUrl: normalizeOpenAIBaseUrl(envBaseUrl),
    model: envModel,
    enabled: Boolean(envApiKey),
  };
}

/**
 * 解析主备双通道列表（主模型 + 可选备用容灾模型）：
 * 当主通道发生限流(429)/服务端错误(5xx)/网络超时时自动无感切换至备用真模型，绝不回退 Mock 假数据。
 */
export function resolveLLMConfigCandidates(config?: LLMRuntimeConfig): ResolvedLLMEndpoint[] {
  const primary = resolveLLMConfig(config);
  const list: ResolvedLLMEndpoint[] = [];
  if (primary.enabled) list.push(primary);

  const userFallbackKey = (config?.fallbackApiKey || "").trim();
  const envFallbackKey = readDotEnvLocalVar("LLM_FALLBACK_API_KEY").trim();
  const fbKey = userFallbackKey || envFallbackKey;
  const fbBaseRaw =
    (userFallbackKey ? config?.fallbackBaseUrl : "")?.trim() ||
    readDotEnvLocalVar("LLM_FALLBACK_BASE_URL").trim() ||
    (config?.fallbackBaseUrl || "").trim();
  const fbModelRaw =
    (userFallbackKey ? config?.fallbackModel : "")?.trim() ||
    readDotEnvLocalVar("LLM_FALLBACK_MODEL").trim() ||
    (config?.fallbackModel || "").trim();

  if (fbKey && fbBaseRaw && fbModelRaw) {
    const fbBase = normalizeOpenAIBaseUrl(fbBaseRaw);
    const sameAsPrimary =
      primary.enabled &&
      primary.baseUrl === fbBase &&
      primary.model === fbModelRaw &&
      primary.apiKey === fbKey;
    if (!sameAsPrimary) {
      list.push({
        label: "fallback",
        apiKey: fbKey,
        baseUrl: fbBase,
        model: fbModelRaw,
        enabled: true,
      });
    }
  }

  return list;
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
  endpointLabel: "primary" | "fallback";
  modelUsed: string;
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

function isRetryableLLMError(err: unknown): boolean {
  const status = (err as { status?: number })?.status;
  if (!status) return true; // AbortError / 网络抖动 / ECONNRESET
  return status === 408 || status === 429 || (status >= 500 && status <= 504);
}

async function sleep(ms: number) {
  await new Promise((r) => setTimeout(r, ms));
}

/**
 * 底层 OpenAI 兼容 Chat Completions 请求器（支持主备通道自动 Failover + 指数退避重试）
 */
async function requestChatCompletion(params: {
  prompt: string;
  system?: string;
  images?: string[];
  config?: LLMRuntimeConfig;
  temperature?: number;
  maxTokens?: number;
  disableThinking?: boolean;
  timeoutMs?: number;
}): Promise<RawChatResult> {
  const candidates = resolveLLMConfigCandidates(params.config);
  if (candidates.length === 0) {
    throw new Error("NO_API_KEY");
  }

  const images = (params.images || []).filter((u) => typeof u === "string" && u.startsWith("data:image/"));
  type MultiContent = Array<{ type: "text"; text: string } | { type: "image_url"; image_url: { url: string } }>;
  const asMultimodal = (text: string): MultiContent | string => {
    if (images.length === 0) return text;
    return [
      { type: "text" as const, text },
      ...images.map((url) => ({ type: "image_url" as const, image_url: { url } })),
    ];
  };

  let lastError: unknown = null;

  for (let epIdx = 0; epIdx < candidates.length; epIdx++) {
    const resolved = candidates[epIdx];
    const isZeroCodeGateway = /zerocode\.kaynlab\.com/i.test(resolved.baseUrl);
    const supportsThinkingParam =
      isZeroCodeGateway || /deepseek/i.test(`${resolved.baseUrl} ${resolved.model}`);

    const buildMessages = (
      strictNoToolHint: boolean
    ): Array<{ role: "system" | "user"; content: string | MultiContent }> => {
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
          const err = new Error(
            `LLM(${resolved.label}:${resolved.model}) HTTP ${res.status}: ${errText.slice(0, 220)}`
          ) as Error & { status?: number };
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
          endpointLabel: resolved.label,
          modelUsed: resolved.model,
        };
      } finally {
        clearTimeout(timer);
      }
    };

    const maxAttemptsForEndpoint = epIdx === 0 && candidates.length > 1 ? 2 : 2;
    for (let attempt = 0; attempt < maxAttemptsForEndpoint; attempt++) {
      try {
        const res = await execOnce({
          disableThinking: Boolean(params.disableThinking),
          strictNoToolHint: attempt > 0,
        });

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
        const retryable = isRetryableLLMError(err);
        if (attempt + 1 < maxAttemptsForEndpoint && retryable) {
          await sleep(900 * (attempt + 1));
          continue;
        }
        // 当前通道不可恢复或已用尽重试：若存在备用通道，自动 Failover
        break;
      }
    }
  }

  throw lastError instanceof Error ? lastError : new Error("大模型主备通道均调用失败");
}

export interface OpenAIToolSchema {
  type: "function";
  function: {
    name: string;
    description: string;
    parameters: Record<string, unknown>;
  };
}

export type ToolChatMessage =
  | { role: "system"; content: string }
  | { role: "user"; content: string }
  | {
      role: "assistant";
      content: string | null;
      tool_calls?: Array<{
        id: string;
        type: "function";
        function: { name: string; arguments: string };
      }>;
    }
  | { role: "tool"; tool_call_id: string; name?: string; content: string };

export type ToolStepOutcome =
  | {
      kind: "tool_calls";
      thought: string;
      toolCalls: Array<{ id: string; name: string; argumentsRaw: string; argumentsParsed: Record<string, unknown> }>;
      rawAssistantMessage: Extract<ToolChatMessage, { role: "assistant" }>;
      modelUsed: string;
    }
  | {
      kind: "final";
      content: string;
      modelUsed: string;
    };

/**
 * 原生 OpenAI Function Calling 单步调用（供动态 ReAct 循环使用）。
 * 若底层网关（如 ZeroCode）不支持原生 `tools` 协议或误吐 DSML，会显式抛出 `NATIVE_TOOLS_UNSUPPORTED`，
 * 以便调用方无缝切到 JSON 动作规划模式继续完成动态 ReAct 循环。
 */
export async function callLLMToolStep(params: {
  messages: ToolChatMessage[];
  tools: OpenAIToolSchema[];
  config?: LLMRuntimeConfig;
  temperature?: number;
  maxTokens?: number;
  timeoutMs?: number;
}): Promise<ToolStepOutcome> {
  const candidates = resolveLLMConfigCandidates(params.config);
  if (candidates.length === 0) {
    throw new Error("NO_API_KEY");
  }

  let lastError: unknown = null;

  for (const resolved of candidates) {
    // ZeroCode 网关不兼容独立 system + 原生 tools，直接跳过至 JSON 动态 ReAct 或下一备用通道
    if (/zerocode\.kaynlab\.com/i.test(resolved.baseUrl)) {
      lastError = new Error("NATIVE_TOOLS_UNSUPPORTED");
      continue;
    }

    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), params.timeoutMs ?? 35_000);
    try {
      const res = await fetch(`${resolved.baseUrl}/chat/completions`, {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          Authorization: `Bearer ${resolved.apiKey}`,
        },
        body: JSON.stringify({
          model: resolved.model,
          messages: params.messages,
          tools: params.tools,
          tool_choice: "auto",
          temperature: params.temperature ?? 0.2,
          max_tokens: params.maxTokens ?? 1536,
        }),
        signal: controller.signal,
        cache: "no-store",
      });

      if (res.status === 400 || res.status === 422) {
        lastError = new Error("NATIVE_TOOLS_UNSUPPORTED");
        continue;
      }

      if (!res.ok) {
        const errText = await res.text().catch(() => "");
        const err = new Error(`LLM ToolStep HTTP ${res.status}: ${errText.slice(0, 200)}`) as Error & {
          status?: number;
        };
        err.status = res.status;
        throw err;
      }

      const json = (await res.json()) as {
        choices?: Array<{
          message?: {
            content?: string | null;
            reasoning_content?: string;
            tool_calls?: Array<{
              id?: string;
              type?: "function";
              function?: { name?: string; arguments?: string };
            }>;
          };
        }>;
      };
      const msg = json.choices?.[0]?.message;
      const contentStr = (msg?.content || "").trim();
      if (hasDsmlToolMarkup(contentStr)) {
        lastError = new Error("NATIVE_TOOLS_UNSUPPORTED");
        continue;
      }

      const rawCalls = Array.isArray(msg?.tool_calls) ? msg.tool_calls : [];
      if (rawCalls.length > 0) {
        const normalizedCalls = rawCalls
          .filter((tc) => Boolean(tc.function?.name))
          .map((tc, idx) => {
            const rawArgs = tc.function?.arguments || "{}";
            let parsedArgs: Record<string, unknown> = {};
            try {
              const obj = parseJsonWithRepair(rawArgs);
              if (obj && typeof obj === "object" && !Array.isArray(obj)) {
                parsedArgs = obj as Record<string, unknown>;
              }
            } catch {
              parsedArgs = {};
            }
            return {
              id: tc.id || `call_${Date.now()}_${idx}`,
              name: tc.function!.name!,
              argumentsRaw: rawArgs,
              argumentsParsed: parsedArgs,
            };
          });

        if (normalizedCalls.length > 0) {
          return {
            kind: "tool_calls",
            thought: contentStr || (msg?.reasoning_content || "").trim(),
            toolCalls: normalizedCalls,
            rawAssistantMessage: {
              role: "assistant",
              content: msg?.content ?? null,
              tool_calls: normalizedCalls.map((c) => ({
                id: c.id,
                type: "function" as const,
                function: { name: c.name, arguments: c.argumentsRaw },
              })),
            },
            modelUsed: resolved.model,
          };
        }
      }

      return {
        kind: "final",
        content: contentStr,
        modelUsed: resolved.model,
      };
    } catch (err: unknown) {
      lastError = err;
      if (!isRetryableLLMError(err)) {
        break;
      }
    } finally {
      clearTimeout(timer);
    }
  }

  throw lastError instanceof Error ? lastError : new Error("NATIVE_TOOLS_UNSUPPORTED");
}

function formatZodErrorBrief(err: unknown): string {
  if (err instanceof z.ZodError) {
    return err.issues
      .slice(0, 6)
      .map((i) => `${i.path.join(".") || "root"}: ${i.message}`)
      .join("；");
  }
  return err instanceof Error ? err.message : String(err);
}

/**
 * 调用大模型输出结构化 JSON 并使用 Zod 校验；
 * 支持主备模型 Failover + 最多 3 轮 Zod 错误自修复重试。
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
  const candidates = resolveLLMConfigCandidates(params.config);
  if (candidates.length === 0) {
    throw new Error("NO_API_KEY");
  }

  let lastError: unknown = null;
  for (let attempt = 0; attempt < 3; attempt++) {
    try {
      const retryHint =
        attempt > 0
          ? `\n\n【第 ${attempt} 次结构化纠错要求】上一次输出未通过 JSON / Zod Schema 校验（具体字段错误：${formatZodErrorBrief(
              lastError
            )}）。请逐项修正上述字段类型与缺失必填键，严格只输出单个合法 JSON 对象，不要包含任何 Markdown 说明或多余文字。`
          : "";

      const { content } = await requestChatCompletion({
        system: params.system,
        prompt: params.prompt + retryHint,
        images: params.images,
        config: params.config,
        temperature: attempt === 0 ? 0.25 : 0.12,
        maxTokens: params.maxTokens ?? 4096,
        disableThinking: params.disableThinking ?? true,
        timeoutMs: 75_000,
      });

      const jsonStr = extractJsonString(content);
      const parsed = parseJsonWithRepair(jsonStr);
      const sanitized = params.sanitizeParsed ? params.sanitizeParsed(parsed) : parsed;
      return params.schema.parse(sanitized);
    } catch (err) {
      lastError = err;
      if (attempt < 2) {
        await sleep(500 * (attempt + 1));
      }
    }
  }

  throw new Error(`大模型结构化 JSON 输出校验失败：${formatZodErrorBrief(lastError)}`);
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

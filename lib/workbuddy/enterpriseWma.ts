import path from "path";
import { AppSettings } from "@/types/project";
import {
  WorkBuddyArtifact,
  WorkBuddyDispatchTarget,
  WorkBuddyFileFormat,
  WorkBuddyTarget,
  WorkBuddyWmaChatProtocol,
} from "@/types/workbuddy";
import { inferTargetFromNameAndText, saveWorkBuddyArtifact, scanWorkBuddyInbox } from "./bridge";
import { describeDispatchTarget, getServerEnvWmaStatus, readDispatchJobs, updateDispatchJobStatus } from "./jobs";
import { deliveryProgress } from "./artifactWriter.cjs";

export { getServerEnvWmaStatus } from "./jobs";

export interface WmaResolvedConfig {
  baseUrl: string;
  enterpriseId: string;
  agentId: string;
  versionId?: string;
  apiKey: string;
  chatProtocol: WorkBuddyWmaChatProtocol;
  chatPath?: string;
}

export interface WmaEndpointItem {
  endpointType?: string;
  url?: string;
  EndpointType?: string;
  Url?: string;
}

export interface WmaSessionResult {
  sessionId: string;
  endpointUrl: string;
  endpointSet: Array<{ endpointType: string; url: string }>;
  requestId?: string;
}

export interface WmaArtifactRecord {
  artifactId: string;
  fileName: string;
  filePath?: string;
  fileSizeBytes?: number;
  status?: string;
}

const SUPPORTED_EXT_MAP: Record<string, WorkBuddyFileFormat> = {
  ".docx": "docx",
  ".pptx": "pptx",
  ".pdf": "pdf",
  ".md": "md",
  ".markdown": "md",
  ".txt": "txt",
};

function stripTrailingSlash(url: string): string {
  return url.trim().replace(/\/+$/, "");
}

function normalizeBaseUrl(raw: string): string {
  const cleaned = stripTrailingSlash(raw);
  // 若用户把完整 /v2/enterprises/... 路径也粘贴进了 Base URL，自动剥离出 origin
  const idx = cleaned.indexOf("/v2/enterprises");
  return idx > 0 ? cleaned.slice(0, idx) : cleaned;
}

export function resolveWmaConfig(settings?: Partial<AppSettings>): WmaResolvedConfig {
  const rawBase = settings?.wmaBaseUrl?.trim() || process.env.WORKBUDDY_WMA_BASE_URL?.trim() || "";
  const enterpriseId =
    settings?.wmaEnterpriseId?.trim() || process.env.WORKBUDDY_WMA_ENTERPRISE_ID?.trim() || "";
  const agentId = settings?.wmaAgentId?.trim() || process.env.WORKBUDDY_WMA_AGENT_ID?.trim() || "";
  const versionId =
    settings?.wmaVersionId?.trim() || process.env.WORKBUDDY_WMA_VERSION_ID?.trim() || undefined;
  const apiKey = settings?.wmaApiKey?.trim() || process.env.WORKBUDDY_WMA_API_KEY?.trim() || "";
  const protocolRaw =
    settings?.wmaChatProtocol ||
    (process.env.WORKBUDDY_WMA_CHAT_PROTOCOL as WorkBuddyWmaChatProtocol | undefined) ||
    "auto";
  const chatPath =
    settings?.wmaChatPath?.trim() || process.env.WORKBUDDY_WMA_CHAT_PATH?.trim() || undefined;

  return {
    baseUrl: normalizeBaseUrl(rawBase),
    enterpriseId,
    agentId,
    versionId,
    apiKey,
    chatProtocol:
      protocolRaw === "openai_chat" || protocolRaw === "wma_messages" ? protocolRaw : "auto",
    chatPath,
  };
}

export function validateWmaConfig(
  cfg: WmaResolvedConfig,
  requireAgentId = true
): { valid: boolean; missing: string[] } {
  const missing: string[] = [];
  if (!cfg.baseUrl || !/^https?:\/\/.+/i.test(cfg.baseUrl)) {
    missing.push("API 域名（WORKBUDDY_WMA_BASE_URL，需以 https:// 开头）");
  }
  if (!cfg.enterpriseId) missing.push("企业 ID（enterpriseId）");
  if (requireAgentId && !cfg.agentId) missing.push("智能体 ID（agentId）");
  if (!cfg.apiKey) missing.push("鉴权 Key（pt_xxx 或 ck_xxx）");
  return { valid: missing.length === 0, missing };
}

function buildAuthHeaders(apiKey: string, extra?: Record<string, string>): Record<string, string> {
  const bearer = /^Bearer\s+/i.test(apiKey) ? apiKey : `Bearer ${apiKey}`;
  return {
    Authorization: bearer,
    "Content-Type": "application/json",
    ...(extra || {}),
  };
}

function buildWmaPrefix(cfg: WmaResolvedConfig): string {
  return `${cfg.baseUrl}/v2/enterprises/${encodeURIComponent(cfg.enterpriseId)}/managedagent`;
}

async function fetchJsonWithTimeout(
  url: string,
  init: RequestInit,
  timeoutMs = 25_000
): Promise<{ ok: boolean; status: number; rawText: string; json: Record<string, unknown> | null }> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    const res = await fetch(url, { ...init, signal: controller.signal, cache: "no-store" });
    const rawText = await res.text();
    let json: Record<string, unknown> | null = null;
    try {
      json = JSON.parse(rawText) as Record<string, unknown>;
    } catch {
      json = null;
    }
    return { ok: res.ok, status: res.status, rawText, json };
  } finally {
    clearTimeout(timer);
  }
}

function extractApiError(
  status: number,
  json: Record<string, unknown> | null,
  rawText: string
): string {
  if (json) {
    const code = json.code ?? json.Code;
    const msg = json.msg ?? json.message ?? json.Message ?? json.error;
    const reqId = json.requestId ?? json.RequestId;
    const parts = [
      `HTTP ${status}`,
      code !== undefined ? `code=${String(code)}` : "",
      msg ? String(typeof msg === "object" ? JSON.stringify(msg) : msg) : "",
      reqId ? `requestId=${String(reqId)}` : "",
    ].filter(Boolean);
    if (parts.length > 1) return parts.join(" · ");
  }
  return `HTTP ${status} · ${rawText.slice(0, 260) || "无响应内容"}`;
}

function isEnvelopeOk(res: { ok: boolean; json: Record<string, unknown> | null }): boolean {
  if (!res.ok) return false;
  if (!res.json) return true;
  if (typeof res.json.code === "number" && res.json.code !== 0) return false;
  return true;
}

/**
 * 1. 测试企业版 WMA 连通性并校验 Agent（真实请求）
 */
export async function testWmaConnection(cfg: WmaResolvedConfig): Promise<{
  ok: boolean;
  status: number;
  message: string;
  requestId?: string;
  agent?: Record<string, unknown>;
  agents?: Array<Record<string, unknown>>;
}> {
  const check = validateWmaConfig(cfg, false);
  if (!check.valid) {
    return {
      ok: false,
      status: 400,
      message: `配置不完整，请补充：${check.missing.join("、")}`,
    };
  }

  const prefix = buildWmaPrefix(cfg);
  const headers = buildAuthHeaders(cfg.apiKey);

  // 优先校验指定的 agentId；若未填写则查询企业智能体列表
  const targetUrl = cfg.agentId
    ? `${prefix}/agents/${encodeURIComponent(cfg.agentId)}`
    : `${prefix}/agents?page=1&pageSize=20`;

  try {
    const res = await fetchJsonWithTimeout(targetUrl, { method: "GET", headers }, 15_000);
    if (!isEnvelopeOk(res)) {
      return {
        ok: false,
        status: res.status,
        message: `企业版接口鉴权或请求失败：${extractApiError(res.status, res.json, res.rawText)}`,
        requestId: (res.json?.requestId as string) || undefined,
      };
    }

    const data = (res.json?.data as Record<string, unknown> | undefined) || res.json || {};
    const requestId = (res.json?.requestId as string) || undefined;

    if (cfg.agentId) {
      const name = String(data.name || data.agentName || data.AgentName || cfg.agentId);
      return {
        ok: true,
        status: res.status,
        message: `✅ 连接成功！已验证 WorkBuddy 企业版托管智能体「${name}」`,
        requestId,
        agent: data,
      };
    }

    const list = (data.agentSet || data.AgentSet || data.agents || data.list || []) as Array<
      Record<string, unknown>
    >;
    return {
      ok: true,
      status: res.status,
      message: `✅ 连接成功！企业 ${cfg.enterpriseId} 下共查询到 ${list.length} 个托管智能体`,
      requestId,
      agents: list,
    };
  } catch (err: unknown) {
    return {
      ok: false,
      status: 0,
      message: `网络请求异常：${err instanceof Error ? err.message : String(err)}`,
    };
  }
}

/**
 * 2. 创建真实的 WMA 会话（POST /v2/enterprises/{enterpriseId}/managedagent/agents/{agentId}/sessions）
 */
export async function createWmaSession(cfg: WmaResolvedConfig): Promise<WmaSessionResult> {
  const check = validateWmaConfig(cfg, true);
  if (!check.valid) {
    throw new Error(`WorkBuddy 企业版配置不完整，缺少：${check.missing.join("、")}`);
  }

  const url = `${buildWmaPrefix(cfg)}/agents/${encodeURIComponent(cfg.agentId)}/sessions`;
  const bodyPayload: Record<string, string> = {
    AgentId: cfg.agentId,
  };
  if (cfg.versionId) {
    bodyPayload.VersionId = cfg.versionId;
  }

  const res = await fetchJsonWithTimeout(
    url,
    {
      method: "POST",
      headers: buildAuthHeaders(cfg.apiKey),
      body: JSON.stringify(bodyPayload),
    },
    25_000
  );

  if (!isEnvelopeOk(res)) {
    throw new Error(`创建企业版会话失败：${extractApiError(res.status, res.json, res.rawText)}`);
  }

  const data = (res.json?.data as Record<string, unknown> | undefined) || res.json || {};
  const sessionId = String(data.sessionId || data.SessionId || "");
  if (!sessionId) {
    throw new Error(
      `创建会话响应中未返回 sessionId（原始响应：${res.rawText.slice(0, 220)}）`
    );
  }

  const rawEndpoints = (data.endpointSet || data.EndpointSet || []) as WmaEndpointItem[];
  const endpointSet = rawEndpoints
    .map((e) => ({
      endpointType: String(e.endpointType || e.EndpointType || "PUBLIC"),
      url: String(e.url || e.Url || "").trim(),
    }))
    .filter((e) => Boolean(e.url));

  const publicEp =
    endpointSet.find((e) => e.endpointType.toUpperCase() === "PUBLIC") || endpointSet[0];

  const endpointUrl = publicEp?.url
    ? stripTrailingSlash(publicEp.url)
    : `${buildWmaPrefix(cfg)}/sessions/${encodeURIComponent(sessionId)}/messages`;

  return {
    sessionId,
    endpointUrl,
    endpointSet,
    requestId: (res.json?.requestId as string) || (res.json?.RequestId as string) || undefined,
  };
}

/**
 * 从单条 SSE JSON 或普通 JSON 响应中提取文本增量 / 完整回复
 */
function extractTextFromPayload(obj: unknown): string {
  if (!obj || typeof obj !== "object") return "";
  const rec = obj as Record<string, unknown>;

  // OpenAI Chat Completions (stream & non-stream)
  if (Array.isArray(rec.choices) && rec.choices.length > 0) {
    const first = rec.choices[0] as Record<string, unknown>;
    const delta = first.delta as Record<string, unknown> | undefined;
    if (typeof delta?.content === "string") return delta.content;
    const message = first.message as Record<string, unknown> | undefined;
    if (typeof message?.content === "string") return message.content;
    if (typeof first.text === "string") return first.text;
  }

  // 通用 WMA / Agent 事件格式
  if (typeof rec.delta === "string") return rec.delta;
  if (rec.delta && typeof rec.delta === "object") {
    const d = rec.delta as Record<string, unknown>;
    if (typeof d.text === "string") return d.text;
    if (typeof d.content === "string") return d.content;
  }
  if (typeof rec.content === "string") return rec.content;
  if (typeof rec.text === "string") return rec.text;

  if (rec.data && typeof rec.data === "object") {
    const nested = extractTextFromPayload(rec.data);
    if (nested) return nested;
  }
  if (rec.message && typeof rec.message === "object") {
    const m = rec.message as Record<string, unknown>;
    if (typeof m.content === "string") return m.content;
  }
  if (rec.output && typeof rec.output === "object") {
    const o = rec.output as Record<string, unknown>;
    if (typeof o.text === "string") return o.text;
    if (typeof o.content === "string") return o.content;
  }
  return "";
}

/**
 * 3. 向真实会话数据面发送研学任务指令，读取 SSE 流或 JSON 回复
 */
async function sendWmaSessionPrompt(params: {
  cfg: WmaResolvedConfig;
  sessionId: string;
  endpointUrl: string;
  prompt: string;
  onLog: (line: string) => Promise<void>;
}): Promise<{ assistantText: string; usedUrl: string }> {
  const { cfg, sessionId, endpointUrl, prompt, onLog } = params;

  type Candidate = { url: string; body: Record<string, unknown>; label: string };
  const candidates: Candidate[] = [];

  const openaiBody: Record<string, unknown> = {
    model: cfg.agentId,
    messages: [{ role: "user", content: prompt }],
    stream: true,
    session_id: sessionId,
  };
  const wmaMessageBody: Record<string, unknown> = {
    sessionId,
    role: "user",
    content: prompt,
    prompt,
    stream: true,
  };

  if (cfg.chatPath) {
    const customUrl = /^https?:\/\//i.test(cfg.chatPath)
      ? cfg.chatPath
      : `${endpointUrl}${cfg.chatPath.startsWith("/") ? cfg.chatPath : `/${cfg.chatPath}`}`;
    candidates.push({
      url: customUrl,
      body: cfg.chatProtocol === "wma_messages" ? wmaMessageBody : openaiBody,
      label: "自定义数据面路径",
    });
  } else if (cfg.chatProtocol === "openai_chat") {
    const url = /\/chat\/completions$/i.test(endpointUrl)
      ? endpointUrl
      : `${endpointUrl}/v1/chat/completions`;
    candidates.push({ url, body: openaiBody, label: "OpenAI 兼容接口" });
  } else if (cfg.chatProtocol === "wma_messages") {
    const url = /\/messages$/i.test(endpointUrl) ? endpointUrl : `${endpointUrl}/messages`;
    candidates.push({ url, body: wmaMessageBody, label: "WMA 原生消息接口" });
  } else {
    // auto 模式：智能探测数据面接入点结构
    if (/\/(messages|runs|connect|chat\/completions)$/i.test(endpointUrl)) {
      candidates.push({
        url: endpointUrl,
        body: /chat\/completions$/i.test(endpointUrl) ? openaiBody : wmaMessageBody,
        label: "会话直连地址",
      });
    } else {
      candidates.push(
        {
          url: `${endpointUrl}/v1/chat/completions`,
          body: openaiBody,
          label: "数据面 /v1/chat/completions",
        },
        {
          url: `${endpointUrl}/messages`,
          body: wmaMessageBody,
          label: "数据面 /messages",
        },
        {
          url: `${buildWmaPrefix(cfg)}/sessions/${encodeURIComponent(sessionId)}/messages`,
          body: wmaMessageBody,
          label: "控制面 /sessions/{sessionId}/messages",
        }
      );
    }
  }

  let lastError = "未找到可用的会话消息发送入口";

  for (let i = 0; i < candidates.length; i++) {
    const c = candidates[i];
    await onLog(`→ 发送生成指令（${c.label}）：POST ${c.url}`);

    const controller = new AbortController();
    // 真实云端智能体生成 Word/PPT 耗时较长，预留 8 分钟超时
    const timer = setTimeout(() => controller.abort(), 8 * 60_000);
    try {
      const resp = await fetch(c.url, {
        method: "POST",
        headers: buildAuthHeaders(cfg.apiKey, {
          Accept: "text/event-stream, application/json",
          "X-Session-Id": sessionId,
        }),
        body: JSON.stringify(c.body),
        signal: controller.signal,
        cache: "no-store",
      });

      if (!resp.ok) {
        const errText = await resp.text().catch(() => "");
        let errJson: Record<string, unknown> | null = null;
        try {
          errJson = JSON.parse(errText) as Record<string, unknown>;
        } catch {
          errJson = null;
        }
        lastError = extractApiError(resp.status, errJson, errText);
        // 仅在 404/405 路由不匹配时尝试下一个候选地址；鉴权或业务错误直接抛出
        if ((resp.status === 404 || resp.status === 405) && i < candidates.length - 1) {
          await onLog(`  (${resp.status}，尝试下一候选协议路径...)`);
          continue;
        }
        throw new Error(`向 WorkBuddy 会话发送指令失败：${lastError}`);
      }

      const contentType = (resp.headers.get("content-type") || "").toLowerCase();
      let assistantText = "";

      if (contentType.includes("text/event-stream") && resp.body) {
        await onLog("✓ 已建立 SSE 实时流，正在接收 WorkBuddy 企业版云端生成内容...");
        const reader = resp.body.getReader();
        const decoder = new TextDecoder("utf-8");
        let buffer = "";
        let lastLogTs = Date.now();
        let eventCount = 0;

        while (true) {
          const { done, value } = await reader.read();
          if (done) break;
          buffer += decoder.decode(value, { stream: true });
          const lines = buffer.split(/\r?\n/);
          buffer = lines.pop() || "";

          for (const rawLine of lines) {
            const line = rawLine.trim();
            if (!line || !line.startsWith("data:")) continue;
            const dataStr = line.slice(5).trim();
            if (!dataStr || dataStr === "[DONE]") continue;
            eventCount++;
            try {
              const parsed = JSON.parse(dataStr);
              const piece = extractTextFromPayload(parsed);
              if (piece) assistantText += piece;
            } catch {
              assistantText += dataStr;
            }
          }

          if (Date.now() - lastLogTs > 4000) {
            lastLogTs = Date.now();
            await onLog(`  ...实时接收中（已收到 ${eventCount} 条事件，累计 ${assistantText.length} 字）`);
          }
        }
        await onLog(`✓ SSE 流结束（共 ${eventCount} 条事件，正文累计 ${assistantText.length} 字）`);
      } else {
        const text = await resp.text();
        try {
          const parsed = JSON.parse(text) as Record<string, unknown>;
          if (typeof parsed.code === "number" && parsed.code !== 0) {
            throw new Error(`业务返回错误：${extractApiError(resp.status, parsed, text)}`);
          }
          assistantText = extractTextFromPayload(parsed);
        } catch (parseErr) {
          if (parseErr instanceof Error && parseErr.message.startsWith("业务返回错误")) {
            throw parseErr;
          }
          assistantText = text;
        }
        await onLog(`✓ 已收到同步响应（累计 ${assistantText.length} 字）`);
      }

      return { assistantText: assistantText.trim(), usedUrl: c.url };
    } finally {
      clearTimeout(timer);
    }
  }

  throw new Error(lastError);
}

/**
 * 4. 列出并下载指定会话产出的真实文件（Artifacts）到本地收件箱
 */
export async function syncWmaSessionArtifacts(params: {
  jobId?: string;
  cfg: WmaResolvedConfig;
  sessionId: string;
  projectName: string;
  projectId?: string;
  dispatchTarget: WorkBuddyDispatchTarget;
  fallbackMarkdown?: string;
  pollPending?: boolean;
  onLog?: (line: string) => Promise<void>;
}): Promise<{ artifacts: WorkBuddyArtifact[]; rawCount: number }> {
  const { cfg, sessionId, projectName, projectId, dispatchTarget, fallbackMarkdown, pollPending = true, onLog } = params;
  const prefix = buildWmaPrefix(cfg);
  const headers = buildAuthHeaders(cfg.apiKey);

  const defaultArtifactTarget: WorkBuddyTarget =
    dispatchTarget === "handbook_teacher"
      ? "handbook_teacher"
      : dispatchTarget === "handbook_student" || dispatchTarget === "handbook_both"
      ? "handbook_student"
      : "proposal";

  const listUrl = `${prefix}/sessions/${encodeURIComponent(sessionId)}/artifacts?page=1&pageSize=30`;
  let rawItems: WmaArtifactRecord[] = [];
  const maxAttempts = pollPending ? 6 : 1;

  for (let attempt = 1; attempt <= maxAttempts; attempt++) {
    try {
      const listRes = await fetchJsonWithTimeout(listUrl, { method: "GET", headers }, 15_000);
      if (isEnvelopeOk(listRes) && listRes.json) {
        const data = (listRes.json.data as Record<string, unknown> | undefined) || listRes.json;
        const set = (data.artifactSet || data.ArtifactSet || data.artifacts || []) as Array<
          Record<string, unknown>
        >;
        rawItems = set
          .map((item) => ({
            artifactId: String(item.artifactId || item.ArtifactId || item.id || ""),
            fileName: String(item.fileName || item.FileName || item.name || ""),
            filePath: item.filePath ? String(item.filePath) : undefined,
            fileSizeBytes: typeof item.fileSizeBytes === "number" ? item.fileSizeBytes : undefined,
            status: item.status ? String(item.status) : undefined,
          }))
          .filter((a) => Boolean(a.artifactId && a.fileName));

        const hasPending = rawItems.some((a) =>
          /PENDING|GENERATING|RUNNING|UPLOADING/i.test(a.status || "")
        );
        if (rawItems.length > 0 && !hasPending) break;
        if (attempt < maxAttempts) {
          await onLog?.(
            `⏳ 第 ${attempt}/${maxAttempts} 次检查会话物料：当前发现 ${rawItems.length} 份文件${
              hasPending ? "（部分仍在上传中）" : ""
            }，3 秒后复检...`
          );
          await new Promise((r) => setTimeout(r, 3000));
        }
      } else {
        await onLog?.(
          `⚠️ 查询会话物料接口返回：${extractApiError(listRes.status, listRes.json, listRes.rawText)}`
        );
        break;
      }
    } catch (err: unknown) {
      await onLog?.(
        `⚠️ 查询会话物料异常：${err instanceof Error ? err.message : String(err)}`
      );
      break;
    }
  }

  const savedArtifacts: WorkBuddyArtifact[] = [];

  for (const item of rawItems) {
    const ext = path.extname(item.fileName).toLowerCase();
    const format = SUPPORTED_EXT_MAP[ext];
    if (!format) {
      await onLog?.(`• 跳过暂不支持预览的附件：${item.fileName}`);
      continue;
    }

    await onLog?.(`↓ 获取预签名下载链接：${item.fileName}（artifactId=${item.artifactId}）`);
    const dlMetaUrl = `${prefix}/artifacts/${encodeURIComponent(item.artifactId)}/download-url`;
    const dlMetaRes = await fetchJsonWithTimeout(
      dlMetaUrl,
      {
        method: "POST",
        headers,
        body: JSON.stringify({
          ArtifactId: item.artifactId,
          ExpiredSeconds: 3600,
        }),
      },
      20_000
    );

    if (!isEnvelopeOk(dlMetaRes)) {
      await onLog?.(
        `⚠️ 获取 ${item.fileName} 下载链接失败：${extractApiError(
          dlMetaRes.status,
          dlMetaRes.json,
          dlMetaRes.rawText
        )}`
      );
      continue;
    }

    const dlData = (dlMetaRes.json?.data as Record<string, unknown> | undefined) || dlMetaRes.json || {};
    const downloadUrl = String(dlData.downloadUrl || dlData.DownloadUrl || "");
    if (!downloadUrl) {
      await onLog?.(`⚠️ ${item.fileName} 响应中缺少 downloadUrl`);
      continue;
    }

    // 下载真实文件字节（优先无额外头以兼容 COS 预签名，若返回 401/403 则带 Bearer 重试）
    let fileResp = await fetch(downloadUrl, { cache: "no-store" });
    if (fileResp.status === 401 || fileResp.status === 403) {
      fileResp = await fetch(downloadUrl, {
        headers: { Authorization: buildAuthHeaders(cfg.apiKey).Authorization },
        cache: "no-store",
      });
    }
    if (!fileResp.ok) {
      await onLog?.(`⚠️ 下载 ${item.fileName} 失败（HTTP ${fileResp.status}）`);
      continue;
    }

    const arrayBuf = await fileResp.arrayBuffer();
    const buf = Buffer.from(arrayBuf);
    const inferredTarget =
      dispatchTarget === "all" || dispatchTarget === "handbook_both"
        ? inferTargetFromNameAndText(item.fileName, "")
        : defaultArtifactTarget;

    const saved = await saveWorkBuddyArtifact({
      target: inferredTarget,
      format,
      fileName: item.fileName,
      title: item.fileName.replace(/\.[^.]+$/, ""),
      base64: buf.toString("base64"),
      source: "enterprise_wma",
      projectId,
      jobId: params.jobId,
    });
    savedArtifacts.push(saved);
    await onLog?.(`✓ 已拉取真实产物至本地画布：${saved.fileName}（${(buf.length / 1024).toFixed(1)} KB）`);
  }

  // 若云端未返回文件物料，尝试拉取 message-events 或把实时回复的 Markdown 正文落盘展示
  let textToSave = (fallbackMarkdown || "").trim();
  if (savedArtifacts.length === 0 && !textToSave) {
    try {
      const evUrl = `${prefix}/message-events?sessionId=${encodeURIComponent(sessionId)}&page=1&pageSize=50`;
      const evRes = await fetchJsonWithTimeout(evUrl, { method: "GET", headers }, 15_000);
      if (isEnvelopeOk(evRes) && evRes.json) {
        const data = (evRes.json.data as Record<string, unknown> | undefined) || evRes.json;
        const events = (data.messageEventSet || data.MessageEventSet || data.events || []) as Array<
          Record<string, unknown>
        >;
        const assistantMsgs = events
          .filter((ev) => /assistant|agent|model/i.test(String(ev.role || ev.senderType || "")))
          .map((ev) => extractTextFromPayload(ev))
          .filter(Boolean);
        if (assistantMsgs.length > 0) {
          textToSave = assistantMsgs[assistantMsgs.length - 1].trim();
        }
      }
    } catch {
      // ignore message-events fallback errors
    }
  }

  if (savedArtifacts.length === 0 && textToSave.length >= 20) {
    const suffix =
      defaultArtifactTarget === "handbook_teacher"
        ? "教师带队手册"
        : defaultArtifactTarget === "handbook_student"
        ? "学生研学手册"
        : "研学方案";
    const fileName = `${projectName}_WorkBuddy企业版_${suffix}.md`;
    const saved = await saveWorkBuddyArtifact({
      target: defaultArtifactTarget,
      format: "md",
      fileName,
      title: `${projectName}（WorkBuddy 企业版 · ${suffix}）`,
      content: textToSave,
      source: "enterprise_wma",
      projectId,
      jobId: params.jobId,
    });
    savedArtifacts.push(saved);
    await onLog?.(`✓ 已将 WorkBuddy 企业版生成的正文保存为 ${saved.fileName} 并在画布渲染`);
  }

  return { artifacts: savedArtifacts, rawCount: rawItems.length };
}

/**
 * 5. 后台异步执行真实生成与拉取循环，实时把执行日志写回 jobs.json 供前端轮询展示
 */
export function runWmaGenerationInBackground(params: {
  jobId: string;
  cfg: WmaResolvedConfig;
  session: WmaSessionResult;
  projectName: string;
  projectId?: string;
  target: WorkBuddyDispatchTarget;
  prompt: string;
  initialLog: string;
}) {
  const { jobId, cfg, session, projectName, projectId, target, prompt, initialLog } = params;
  let logText = initialLog;

  const appendLog = async (line: string, detailOverride?: string) => {
    const ts = new Date().toLocaleTimeString("zh-CN");
    logText = `${logText}\n[${ts}] ${line}`.slice(-10_000);
    await updateDispatchJobStatus(jobId, {
      cliLog: logText,
      ...(detailOverride ? { detail: detailOverride } : {}),
    });
  };

  void (async () => {
    try {
      const { assistantText } = await sendWmaSessionPrompt({
        cfg,
        sessionId: session.sessionId,
        endpointUrl: session.endpointUrl,
        prompt,
        onLog: (l) => appendLog(l),
      });

      await appendLog(
        "正在查询并下载 WorkBuddy 企业版云端生成的会话物料（Artifacts）...",
        `会话 ${session.sessionId} 生成完成，正在拉取真实交付文件...`
      );

      const { artifacts } = await syncWmaSessionArtifacts({
        jobId,
        cfg,
        sessionId: session.sessionId,
        projectName,
        projectId,
        dispatchTarget: target,
        fallbackMarkdown: assistantText,
        pollPending: true,
        onLog: (l) => appendLog(l),
      });

      if (artifacts.length > 0) {
        const job = (await readDispatchJobs()).find(j => j.id === jobId);
        if (!job) return;
        const files = (await scanWorkBuddyInbox()).artifacts.filter(a => a.jobId === jobId && a.projectId === job.projectId);
        const names = files.map(a => a.fileName);
        const { complete, received, expected } = deliveryProgress(job, files);
        await updateDispatchJobStatus(jobId, {
          status: complete ? "completed" : "dispatched",
          completedAt: complete ? new Date().toISOString() : undefined,
          outputFileNames: names,
          detail: `${describeDispatchTarget(target)} 已收到 ${received}/${expected} 份成品：${names.join("、")}`,
          cliLog: `${logText}\n已收到 ${received}/${expected} 份成品。`,
        });
      } else {
        await updateDispatchJobStatus(jobId, {
          status: "dispatched",
          detail: `会话 ${session.sessionId} 已发送指令，暂未检测到落盘文件或正文输出（如云端仍在异步生成，请点击「拉取最新产物」重试）。`,
          cliLog: `${logText}\n[INFO] 暂未拉取到可展示文件，可点击「重新拉取产物」手动同步。`,
        });
      }
    } catch (err: unknown) {
      const msg = err instanceof Error ? err.message : String(err);
      await updateDispatchJobStatus(jobId, {
        status: "failed",
        detail: `WorkBuddy 企业版执行失败：${msg}`,
        cliLog: `${logText}\n[ERROR] ${msg}`,
      });
    }
  })();
}

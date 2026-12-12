#!/usr/bin/env node
/**
 * 研学 Agent × WorkBuddy 标准 MCP Server (JSON-RPC 2.0 over stdio)
 * 用法：在 WorkBuddy「连接器 → 自定义连接器 / mcp.json」中配置：
 * {
 *   "mcpServers": {
 *     "study-tour-agent": {
 *       "command": "node",
 *       "args": ["/绝对路径/mcp-server/workbuddy-mcp.mjs"]
 *     }
 *   }
 * }
 */

import fs from "fs/promises";
import path from "path";
import { fileURLToPath } from "url";

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const PROJECT_ROOT = path.resolve(__dirname, "..");
const SYNC_DIR = process.env.WORKBUDDY_SYNC_DIR
  ? path.resolve(process.env.WORKBUDDY_SYNC_DIR)
  : path.join(PROJECT_ROOT, "workbuddy-sync");
const INBOX_DIR = path.join(SYNC_DIR, "inbox");
const CONTEXT_DIR = path.join(SYNC_DIR, "context");
const TASKS_DIR = path.join(SYNC_DIR, "tasks");
const PENDING_TASK_PATH = path.join(TASKS_DIR, "pending-task.json");
const JOBS_PATH = path.join(TASKS_DIR, "jobs.json");
import { withFileLock, writeArtifact, deliveryProgress, deliveryTargets } from "../lib/workbuddy/artifactWriter.cjs";
const MANIFEST_PATH = path.join(SYNC_DIR, ".manifest.json");
const WEB_BASE = (process.env.STUDY_TOUR_WEB_URL || "http://localhost:3000").replace(/\/$/, "");

async function ensureDirs() {
  await fs.mkdir(INBOX_DIR, { recursive: true });
  await fs.mkdir(CONTEXT_DIR, { recursive: true });
  await fs.mkdir(TASKS_DIR, { recursive: true });
}

async function readJobs() {
  try {
    const raw = await fs.readFile(JOBS_PATH, "utf-8");
    const arr = JSON.parse(raw);
    return Array.isArray(arr) ? arr : [];
  } catch {
    return [];
  }
}

async function writeJobs(jobs) {
  await ensureDirs();
  const tmpPath = `${JOBS_PATH}.${process.pid}.tmp`;
  await fs.writeFile(tmpPath, JSON.stringify(jobs.slice(0, 25), null, 2), "utf-8");
  await fs.rename(tmpPath, JOBS_PATH);
}

async function updateJobState(jobId, status, detail) {
  await ensureDirs();
  return withFileLock(JOBS_PATH, () => updateLockedJobState(jobId, status, detail));
}

async function updateLockedJobState(jobId, status, detail) {
  const jobs = await readJobs();
  let outputFileNames;
  if (status === "completed") {
    const job = jobs.find(j => j.id === jobId);
    if (!job) throw new Error("未找到对应任务");
    const files = new Set(await fs.readdir(INBOX_DIR));
    const artifacts = Object.values((await readManifest()).records).filter(r => files.has(r.fileName))
      .map(r => ({...r, format: path.extname(r.fileName).slice(1).toLowerCase()}));
    const progress = deliveryProgress(job, artifacts);
    if (!progress.complete) throw new Error("该任务的目标版本或文件格式尚未到齐");
    outputFileNames = progress.outputFileNames;
  }
  const now = new Date().toISOString();
  let updatedJob = null;
  const next = jobs.map((j) => {
    if (j.id !== jobId) return j;
    if (status === "running" && !["pending", "dispatched"].includes(j.status)) return j;
    updatedJob = {
      ...j,
      status,
      updatedAt: now,
      ...(status === "completed" ? { completedAt: now, outputFileNames } : {}),
      ...(detail ? { detail } : {}),
    };
    return updatedJob;
  });
  if (updatedJob) {
    await writeJobs(next);
    const active = next.find((j) => j.status === "pending" || j.status === "dispatched" || j.status === "running");
    const task = active || updatedJob;
    const tmpPath = `${PENDING_TASK_PATH}.${process.pid}.tmp`;
    await fs.writeFile(tmpPath, JSON.stringify({
      status: task.status, updatedAt: now, task: { ...task, jobId: task.id },
    }, null, 2), "utf-8");
    await fs.rename(tmpPath, PENDING_TASK_PATH);
  }
  return updatedJob;
}

async function readManifest() {
  try {
    const raw = await fs.readFile(MANIFEST_PATH, "utf-8");
    const parsed = JSON.parse(raw);
    return { lastContextExportAt: parsed.lastContextExportAt, records: parsed.records || {} };
  } catch {
    return { records: {} };
  }
}

async function saveDeliverable({ target, title, fileName, content, localFilePath, jobId, projectId }) {
  await ensureDirs();
  const ext = localFilePath ? path.extname(localFilePath).toLowerCase() || ".md" : ".md";
  if (jobId) {
    const job = (await readJobs()).find(j => j.id === jobId);
    if (!job || !deliveryTargets(job.target).includes(target) || (projectId && projectId !== job.projectId) ||
        (job.formats?.length && !job.formats.includes(ext.slice(1)))) {
      throw new Error("任务、项目、目标或格式不匹配");
    }
    projectId = job.projectId;
  }
  if (!projectId) throw new Error("请提供 jobId 或明确的 projectId");

  let rawBytes = null;

  if (localFilePath) {
    const resolvedSrc = path.resolve(localFilePath);
    rawBytes = await fs.readFile(resolvedSrc);
  } else if (typeof content === "string" && content.trim()) {
    rawBytes = Buffer.from(content, "utf-8");
  } else {
    throw new Error("请提供 content（Markdown文本）或 localFilePath（本地 .docx/.pptx/.pdf/.md 文件路径）");
  }

  const defaultPrefix =
    target === "proposal"
      ? "WorkBuddy_研学方案"
      : target === "handbook_student"
      ? "WorkBuddy_学生研学手册"
      : "WorkBuddy_教师带队手册";

  const baseName = fileName
    ? path.basename(fileName)
    : localFilePath
    ? path.basename(localFilePath)
    : `${defaultPrefix}${ext}`;
  const safeBase = baseName.replace(/[\\/:*?"<>|]/g, "_");
  const name = safeBase.toLowerCase().endsWith(ext) ? safeBase : `${safeBase}${ext}`;
  const finalName = await writeArtifact(MANIFEST_PATH, INBOX_DIR, name, rawBytes, { target, title, source: "mcp", projectId, jobId });
  const destPath = path.join(INBOX_DIR, finalName);

  return { finalName, destPath, sizeBytes: rawBytes.length };
}

const TOOLS = [
  {
    name: "get_study_tour_project",
    description:
      "读取「研学Agent」网页端当前项目的需求表单（学校、年级、人数、目的地、日期、预算、老师减免政策）、规划清单与商库报价明细。",
    inputSchema: {
      type: "object",
      properties: { jobId: { type: "string", description: "派发任务 ID" } },
    },
  },
  {
    name: "push_study_tour_proposal",
    description:
      "将 WorkBuddy 生成的《研学方案》推送到「研学Agent」网页端第四步画布实时展示。支持直接传 Markdown 正文（content）或传本地生成的 Word/PPT/PDF 文件绝对路径（localFilePath）。",
    inputSchema: {
      type: "object",
      properties: {
        jobId: { type: "string", description: "接单后必须携带的任务 ID" },
        projectId: { type: "string", description: "非派发任务的项目 ID" },
        title: { type: "string", description: "方案标题" },
        fileName: { type: "string", description: "可选文件名，如 北京科技创新研学方案.pptx" },
        content: { type: "string", description: "Markdown 格式的研学方案正文（与 localFilePath 二选一）" },
        localFilePath: {
          type: "string",
          description: "WorkBuddy 已在本地生成的 .docx / .pptx / .pdf / .md 文件绝对路径",
        },
      },
    },
  },
  {
    name: "push_study_tour_handbook",
    description:
      "将 WorkBuddy 生成的《研学手册》（学生版或教师带队版）推送到「研学Agent」网页端第五步画布实时展示。支持传 Markdown 正文或本地 .docx/.pptx/.pdf 文件路径。",
    inputSchema: {
      type: "object",
      properties: {
        version: {
          type: "string",
          enum: ["student", "teacher"],
          description: "手册版本：student（学生版）或 teacher（教师带队版）",
        },
        jobId: { type: "string", description: "接单后必须携带的任务 ID" },
        projectId: { type: "string", description: "非派发任务的项目 ID" },
        title: { type: "string", description: "手册标题" },
        fileName: { type: "string", description: "可选文件名，如 学生研学手册.docx" },
        content: { type: "string", description: "Markdown 格式的手册内容（推荐用 --- 分页）" },
        localFilePath: {
          type: "string",
          description: "WorkBuddy 已在本地生成的 .docx / .pptx / .pdf / .md 文件绝对路径",
        },
      },
      required: ["version"],
    },
  },
  {
    name: "get_pending_workbuddy_task",
    description:
      "检查「研学Agent」网页端是否有用户刚点击「提交给 WorkBuddy 生成」的待办任务单（适合配合 /loop 定时监听自动接单）。若有待办任务，自动标记为 running 并返回完整任务指令与项目上下文路径；若无待办任务，返回 NO_PENDING_TASK。",
    inputSchema: {
      type: "object",
      properties: {},
    },
  },
  {
    name: "complete_workbuddy_task",
    description:
      "在生成并推送完研学方案或手册后，将指定 jobId 标记为已完成（completed）或失败（failed），同步更新网页端任务状态条。",
    inputSchema: {
      type: "object",
      properties: {
        jobId: { type: "string", description: "待办任务的 jobId" },
        status: { type: "string", enum: ["completed", "failed"], description: "任务终态" },
        detail: { type: "string", description: "可选完成说明或失败原因" },
      },
      required: ["jobId", "status"],
    },
  },
  {
    name: "list_synced_deliverables",
    description: "查看「研学Agent」网页端收件箱当前已同步的所有 WorkBuddy 方案与手册文件列表。",
    inputSchema: {
      type: "object",
      properties: {},
    },
  },
];

async function handleToolCall(name, args = {}) {
  if (name === "get_study_tour_project") {
    if (args.jobId) {
      const job = (await readJobs()).find(j => j.id === args.jobId);
      if (!job?.briefMdPath) throw new Error("未找到该任务的专属任务书");
      return { content: [{ type: "text", text: await fs.readFile(job.briefMdPath, "utf8") }] };
    }
    try {
      const res = await fetch(`${WEB_BASE}/api/workbuddy/context`);
      if (res.ok) {
        const json = await res.json();
        if (json.found) {
          return {
            content: [{ type: "text", text: json.markdown || JSON.stringify(json.data, null, 2) }],
          };
        }
      }
    } catch {
      // fallback to local file
    }

    try {
      const md = await fs.readFile(path.join(CONTEXT_DIR, "current-project-brief.md"), "utf-8");
      return { content: [{ type: "text", text: md }] };
    } catch {
      return {
        content: [
          {
            type: "text",
            text: "暂未找到网页端导出的项目上下文，请先在「研学Agent」网页右上角点击「WorkBuddy 协同 → 立即同步项目需求给 WorkBuddy」。",
          },
        ],
      };
    }
  }

  if (name === "push_study_tour_proposal") {
    const saved = await saveDeliverable({
      target: "proposal",
      jobId: args.jobId, projectId: args.projectId,
      title: args.title,
      fileName: args.fileName,
      content: args.content,
      localFilePath: args.localFilePath,
    });
    return {
      content: [
        {
          type: "text",
          text: `✅ 已成功推送《研学方案》至网页端第四步画布！\n- 文件名：${saved.finalName}\n- 大小：${saved.sizeBytes} 字节\n- 保存位置：${saved.destPath}\n网页端将在 2 秒内自动解析并渲染展示。`,
        },
      ],
    };
  }

  if (name === "push_study_tour_handbook") {
    const target = args.version === "teacher" ? "handbook_teacher" : "handbook_student";
    const saved = await saveDeliverable({
      target,
      jobId: args.jobId, projectId: args.projectId,
      title: args.title,
      fileName: args.fileName,
      content: args.content,
      localFilePath: args.localFilePath,
    });
    return {
      content: [
        {
          type: "text",
          text: `✅ 已成功推送《${args.version === "teacher" ? "教师带队版" : "学生版"}研学手册》至网页端第五步画布！\n- 文件名：${saved.finalName}\n- 大小：${saved.sizeBytes} 字节\n- 保存位置：${saved.destPath}\n网页端将在 2 秒内自动解析并渲染展示。`,
        },
      ],
    };
  }

  if (name === "get_pending_workbuddy_task") {
    await ensureDirs();
    const jobs = await readJobs();
    const pending = jobs.find((j) => j.mode === "task_queue" && (j.status === "pending" || j.status === "dispatched"));
    if (!pending) {
      return { content: [{ type: "text", text: "NO_PENDING_TASK" }] };
    }
    const claimed = await updateJobState(pending.id, "running", "WorkBuddy 已通过 MCP 接单，正在生成交付文件...");
    if (!claimed) return { content: [{ type: "text", text: "NO_PENDING_TASK" }] };
    return {
      content: [
        {
          type: "text",
          text: [
            `发现来自「研学Agent」网页端的新待办任务（已自动锁定为 running）：`,
            `- jobId: ${pending.id}`,
            `- 项目名称: ${pending.projectName}`,
            `- 生成目标: ${pending.target}`,
            `- 期望格式: ${(pending.formats || []).join(", ")}`,
            `- 项目 ID: ${claimed.projectId}`,
            `- 任务书 Markdown: ${claimed.briefMdPath || "未提供"}`,
            `- 任务书 JSON: ${claimed.briefJsonPath || "未提供"}`,
            `- 请携带 jobId=${claimed.id} 回传，勿直接写入收件箱。`,
            "",
            `--- 执行指令 ---`,
            pending.prompt,
          ].join("\n"),
        },
      ],
    };
  }

  if (name === "complete_workbuddy_task") {
    const updated = await updateJobState(args.jobId, args.status || "completed", args.detail);
    return {
      content: [
        {
          type: "text",
          text: updated
            ? `✅ 已将任务 ${args.jobId} 状态更新为 ${updated.status}。`
            : `未找到 jobId 为 ${args.jobId} 的任务。`,
        },
      ],
    };
  }

  if (name === "list_synced_deliverables") {
    await ensureDirs();
    const files = (await fs.readdir(INBOX_DIR)).filter((f) => !f.startsWith("."));
    const manifest = await readManifest();
    const lines = files.map((f) => {
      const m = manifest.records[f];
      return `- ${f}（目标：${m?.target || "自动识别"}，来源：${m?.source || "local_folder"}）`;
    });
    return {
      content: [
        {
          type: "text",
          text: lines.length > 0 ? `当前已同步 ${lines.length} 份文件：\n${lines.join("\n")}` : "收件箱暂无文件。",
        },
      ],
    };
  }

  throw new Error(`未知工具: ${name}`);
}

// ==================== MCP JSON-RPC 2.0 stdio 通信循环 ====================
let useContentLengthFraming = false;

function sendJsonRpc(message) {
  const json = JSON.stringify(message);
  if (useContentLengthFraming) {
    const byteLen = Buffer.byteLength(json, "utf-8");
    process.stdout.write(`Content-Length: ${byteLen}\r\n\r\n${json}`);
  } else {
    process.stdout.write(`${json}\n`);
  }
}

async function processRequest(req) {
  if (!req || typeof req !== "object") return;
  const { id, method, params } = req;

  // Notification 无需响应
  if (id === undefined || id === null) return;

  try {
    if (method === "initialize") {
      sendJsonRpc({
        jsonrpc: "2.0",
        id,
        result: {
          protocolVersion: "2024-11-05",
          capabilities: { tools: {} },
          serverInfo: { name: "study-tour-agent-workbuddy-mcp", version: "1.0.0" },
        },
      });
      return;
    }

    if (method === "ping") {
      sendJsonRpc({ jsonrpc: "2.0", id, result: {} });
      return;
    }

    if (method === "tools/list") {
      sendJsonRpc({ jsonrpc: "2.0", id, result: { tools: TOOLS } });
      return;
    }

    if (method === "tools/call") {
      const result = await handleToolCall(params?.name, params?.arguments || {});
      sendJsonRpc({ jsonrpc: "2.0", id, result });
      return;
    }

    sendJsonRpc({
      jsonrpc: "2.0",
      id,
      error: { code: -32601, message: `Method not found: ${method}` },
    });
  } catch (err) {
    sendJsonRpc({
      jsonrpc: "2.0",
      id,
      error: { code: -32000, message: err instanceof Error ? err.message : String(err) },
    });
  }
}

let rawBuffer = Buffer.alloc(0);

process.stdin.on("data", (chunk) => {
  rawBuffer = Buffer.concat([rawBuffer, chunk]);
  drainBuffer();
});

function drainBuffer() {
  while (rawBuffer.length > 0) {
    const str = rawBuffer.toString("utf-8");
    if (str.startsWith("Content-Length:")) {
      useContentLengthFraming = true;
      const headerEnd = rawBuffer.indexOf("\r\n\r\n");
      if (headerEnd === -1) return;
      const headerStr = rawBuffer.subarray(0, headerEnd).toString("utf-8");
      const lenMatch = headerStr.match(/Content-Length:\s*(\d+)/i);
      if (!lenMatch) return;
      const contentLen = parseInt(lenMatch[1], 10);
      const totalNeeded = headerEnd + 4 + contentLen;
      if (rawBuffer.length < totalNeeded) return;
      const bodyStr = rawBuffer.subarray(headerEnd + 4, totalNeeded).toString("utf-8");
      rawBuffer = rawBuffer.subarray(totalNeeded);
      try {
        processRequest(JSON.parse(bodyStr));
      } catch {
        // ignore malformed json
      }
    } else {
      const nlIdx = rawBuffer.indexOf("\n");
      if (nlIdx === -1) return;
      const line = rawBuffer.subarray(0, nlIdx).toString("utf-8").trim();
      rawBuffer = rawBuffer.subarray(nlIdx + 1);
      if (!line) continue;
      try {
        processRequest(JSON.parse(line));
      } catch {
        // ignore malformed json
      }
    }
  }
}

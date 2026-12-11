import fs from "fs/promises";
import os from "os";
import path from "path";
import { execFile } from "child_process";
import { promisify } from "util";
import {
  WorkBuddyArtifact,
  WorkBuddyCliStatus,
  WorkBuddyDispatchJob,
  WorkBuddyDispatchTarget,
  WorkBuddyEnterpriseEnvStatus,
  WorkBuddyJobStatus,
  WorkBuddyTarget,
} from "@/types/workbuddy";

const execFileAsync = promisify(execFile);

export function getWorkBuddyPaths() {
  const rootDir = process.cwd();
  const syncDir = process.env.WORKBUDDY_SYNC_DIR
    ? path.resolve(process.env.WORKBUDDY_SYNC_DIR)
    : path.join(rootDir, "workbuddy-sync");
  const inboxDir = path.join(syncDir, "inbox");
  const contextDir = path.join(syncDir, "context");
  const tasksDir = path.join(syncDir, "tasks");
  const pendingTaskFilePath = path.join(tasksDir, "pending-task.json");
  const pendingTaskMdPath = path.join(tasksDir, "pending-task.md");
  const jobsFilePath = path.join(tasksDir, "jobs.json");
  const manifestPath = path.join(syncDir, ".manifest.json");
  const mcpScriptPath = path.join(rootDir, "mcp-server", "workbuddy-mcp.mjs");
  const skillFilePath = path.join(syncDir, "SKILL.md");

  return {
    rootDir,
    syncDir,
    inboxDir,
    contextDir,
    tasksDir,
    pendingTaskFilePath,
    pendingTaskMdPath,
    jobsFilePath,
    manifestPath,
    mcpScriptPath,
    skillFilePath,
  };
}

export async function ensureWorkBuddyDirs() {
  const { syncDir, inboxDir, contextDir, tasksDir } = getWorkBuddyPaths();
  await fs.mkdir(syncDir, { recursive: true });
  await fs.mkdir(inboxDir, { recursive: true });
  await fs.mkdir(contextDir, { recursive: true });
  await fs.mkdir(tasksDir, { recursive: true });
}

let jobsWriteQueue: Promise<unknown> = Promise.resolve();

function enqueueJobsOp<T>(fn: () => Promise<T>): Promise<T> {
  const next = jobsWriteQueue.then(fn, fn);
  jobsWriteQueue = next.then(
    () => undefined,
    () => undefined
  );
  return next;
}

async function atomicWriteFile(filePath: string, content: string) {
  const tmpPath = `${filePath}.${process.pid}.${Date.now()}.${Math.random().toString(36).slice(2, 6)}.tmp`;
  await fs.writeFile(tmpPath, content, "utf-8");
  await fs.rename(tmpPath, filePath);
}

export async function readDispatchJobs(): Promise<WorkBuddyDispatchJob[]> {
  const { jobsFilePath } = getWorkBuddyPaths();
  try {
    const raw = await fs.readFile(jobsFilePath, "utf-8");
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) ? (parsed as WorkBuddyDispatchJob[]) : [];
  } catch {
    return [];
  }
}

export async function writeDispatchJobs(jobs: WorkBuddyDispatchJob[]) {
  await ensureWorkBuddyDirs();
  const { jobsFilePath } = getWorkBuddyPaths();
  const trimmed = jobs.slice(0, 25);
  await atomicWriteFile(jobsFilePath, JSON.stringify(trimmed, null, 2));
}

export async function writePendingTaskFiles(job: WorkBuddyDispatchJob | null) {
  await ensureWorkBuddyDirs();
  const { pendingTaskFilePath, pendingTaskMdPath, inboxDir, contextDir } = getWorkBuddyPaths();

  if (!job) {
    await fs.writeFile(
      pendingTaskFilePath,
      JSON.stringify({ status: "idle", updatedAt: new Date().toISOString(), task: null }, null, 2),
      "utf-8"
    );
    await fs.writeFile(
      pendingTaskMdPath,
      `# WorkBuddy 待办任务单\n\n当前状态：**idle（暂无待执行任务）**\n`,
      "utf-8"
    );
    return;
  }

  const taskEnvelope = {
    status: job.status,
    updatedAt: job.updatedAt,
    task: {
      jobId: job.id,
      projectId: job.projectId,
      projectName: job.projectName,
      target: job.target,
      formats: job.formats,
      mode: job.mode,
      createdAt: job.createdAt,
      briefJsonPath: path.join(contextDir, "current-project-brief.json"),
      briefMdPath: path.join(contextDir, "current-project-brief.md"),
      inboxDir,
      prompt: job.prompt,
    },
  };

  await fs.writeFile(pendingTaskFilePath, JSON.stringify(taskEnvelope, null, 2), "utf-8");

  const mdContent = [
    `# WorkBuddy 待办研学任务单`,
    "",
    `- **任务 ID**：\`${job.id}\``,
    `- **当前状态**：\`${job.status}\``,
    `- **项目名称**：${job.projectName}`,
    `- **生成目标**：${describeDispatchTarget(job.target)}`,
    `- **交付格式**：${job.formats.map((f) => f.toUpperCase()).join(" / ")}`,
    `- **提交时间**：${job.createdAt}`,
    `- **项目任务书路径**：\`${path.join(contextDir, "current-project-brief.md")}\``,
    `- **回传收件箱目录**：\`${inboxDir}\``,
    "",
    `## 执行指令`,
    "",
    job.prompt,
    "",
    `## 完成回传规范`,
    `生成完成后，请将文件直接保存到 \`${inboxDir}\`（或调用 MCP 工具 \`push_study_tour_proposal\` / \`push_study_tour_handbook\`），网页端将在 2.5 秒内自动识别完成状态并实时渲染展示。`,
  ].join("\n");

  await fs.writeFile(pendingTaskMdPath, mdContent, "utf-8");
}

export function describeDispatchTarget(target: WorkBuddyDispatchTarget): string {
  switch (target) {
    case "proposal":
      return "《研学旅行实施方案》";
    case "handbook_student":
      return "《研学手册》";
    case "handbook_teacher":
      return "《教师带队手册》";
    case "handbook_both":
      return "《研学手册》";
    case "all":
      return "全套《研学方案》+《研学手册》";
  }
}

export async function upsertDispatchJob(job: WorkBuddyDispatchJob): Promise<WorkBuddyDispatchJob[]> {
  return enqueueJobsOp(async () => {
    const existing = await readDispatchJobs();
    const idx = existing.findIndex((j) => j.id === job.id);
    const next =
      idx >= 0 ? existing.map((j, i) => (i === idx ? job : j)) : [job, ...existing];
    await writeDispatchJobs(next);

    const active = next.find(
      (j) => j.status === "pending" || j.status === "dispatched" || j.status === "running"
    );
    await writePendingTaskFiles(active || job);
    return next;
  });
}

export async function updateDispatchJobStatus(
  jobId: string,
  patch: Partial<
    Pick<
      WorkBuddyDispatchJob,
      | "status"
      | "prompt"
      | "detail"
      | "cliLog"
      | "completedAt"
      | "outputFileNames"
      | "sessionId"
      | "endpointUrl"
      | "requestId"
    >
  >
): Promise<WorkBuddyDispatchJob | null> {
  return enqueueJobsOp(async () => {
    const existing = await readDispatchJobs();
    const targetJob = existing.find((j) => j.id === jobId);
    if (!targetJob) return null;

    const updated: WorkBuddyDispatchJob = {
      ...targetJob,
      ...patch,
      updatedAt: new Date().toISOString(),
    };
    const next = existing.map((j) => (j.id === jobId ? updated : j));
    await writeDispatchJobs(next);

    const active = next.find(
      (j) => j.status === "pending" || j.status === "dispatched" || j.status === "running"
    );
    await writePendingTaskFiles(active || updated);
    return updated;
  });
}

export async function deleteDispatchJob(jobId?: string): Promise<WorkBuddyDispatchJob[]> {
  return enqueueJobsOp(async () => {
    const existing = await readDispatchJobs();
    const next = jobId
      ? existing.filter((j) => j.id !== jobId)
      : existing.filter((j) => j.status === "pending" || j.status === "dispatched" || j.status === "running");
    await writeDispatchJobs(next);

    const active = next.find(
      (j) => j.status === "pending" || j.status === "dispatched" || j.status === "running"
    );
    await writePendingTaskFiles(active || null);
    return next;
  });
}

function artifactMatchesDispatchTarget(
  artifactTarget: WorkBuddyTarget,
  dispatchTarget: WorkBuddyDispatchTarget
): boolean {
  if (dispatchTarget === "all") return true;
  if (dispatchTarget === "proposal") return artifactTarget === "proposal";
  if (dispatchTarget === "handbook_student") return artifactTarget === "handbook_student";
  if (dispatchTarget === "handbook_teacher") return artifactTarget === "handbook_teacher";
  if (dispatchTarget === "handbook_both") {
    return artifactTarget === "handbook_student" || artifactTarget === "handbook_teacher";
  }
  return false;
}

/**
 * 扫描收件箱产物并自动核销待办任务：
 * 只要 WorkBuddy 把新文件落盘到 inbox/（或经 MCP/Webhook 推送），且更新时间晚于任务提交时间，
 * 即自动将对应任务标记为 completed 并同步更新 pending-task.json。
 */
export async function reconcileJobsWithArtifacts(
  artifacts: WorkBuddyArtifact[]
): Promise<WorkBuddyDispatchJob[]> {
  return enqueueJobsOp(async () => {
    const jobs = await readDispatchJobs();
    if (jobs.length === 0) return [];

    let changed = false;
    const now = new Date().toISOString();

    const globalCliState = globalThis as unknown as {
      __wbActiveCliProcs?: Map<string, unknown>;
      __wbActivePipelineJobIds?: Set<string>;
    };

    const reconciled = jobs.map((job) => {
      const isActive: boolean =
        job.status === "pending" || job.status === "dispatched" || job.status === "running";
      if (!isActive) return job;

      // local_cli / enterprise_wma 由后台管线独占管理生命周期（包含多轮修改、项目归属盖章与渐变平滑后处理）；
      // 只要后台进程仍在运行或近期 90 秒内有活跃更新，严禁在此提前把任务标成 completed，
      // 防止 CLI 还在写第 2 轮脚本且尚未盖章 projectId 时前端误切回空白初始页！
      if (job.mode === "enterprise_wma") return job;
      if (job.mode === "cli") {
        const isTrackedActive =
          Boolean(globalCliState.__wbActiveCliProcs?.has(job.id)) ||
          Boolean(globalCliState.__wbActivePipelineJobIds?.has(job.id));
        const lastActiveMs = new Date(job.updatedAt || job.createdAt).getTime();
        if (isTrackedActive || Date.now() - lastActiveMs < 90_000) {
          return job;
        }
      }

      const jobCreatedMs = new Date(job.createdAt).getTime() - 2000;
      const matched = artifacts.filter((art) => {
        const artMs = new Date(art.updatedAt).getTime();
        if (artMs < jobCreatedMs || !artifactMatchesDispatchTarget(art.target, job.target)) {
          return false;
        }
        if (art.projectId && job.projectId && art.projectId !== job.projectId) {
          return false;
        }
        return true;
      });

      if (matched.length === 0) return job;

      const outputFileNames = matched.map((m) => m.fileName);
      const receivedFormats = new Set(matched.map((m) => m.format.toLowerCase()));
      const expectedFormats = (job.formats || []).map((f) => f.toLowerCase());
      const allExpectedReady =
        expectedFormats.length === 0 || expectedFormats.every((fmt) => receivedFormats.has(fmt));

      if (!allExpectedReady) {
        const partialDetail = `已收到 ${matched.length}/${expectedFormats.length} 份文件（${outputFileNames.join(
          "、"
        )}），其余勾选格式仍在生成中...`;
        if (job.detail !== partialDetail) {
          changed = true;
          return {
            ...job,
            updatedAt: now,
            outputFileNames,
            detail: partialDetail,
          };
        }
        return job;
      }

      changed = true;
      return {
        ...job,
        status: "completed" as WorkBuddyJobStatus,
        updatedAt: now,
        completedAt: now,
        outputFileNames,
        detail: `已自动接收 WorkBuddy 回传的 ${outputFileNames.length} 份文件：${outputFileNames.join("、")}`,
      };
    });

    if (changed) {
      await writeDispatchJobs(reconciled);
      const remainingActive = reconciled.find(
        (j) => j.status === "pending" || j.status === "dispatched" || j.status === "running"
      );
      await writePendingTaskFiles(remainingActive || reconciled[0] || null);
    }

    return reconciled;
  });
}

let cachedCliStatus: { checkedAt: number; status: WorkBuddyCliStatus } | null = null;
const CLI_CACHE_TTL_MS = 60 * 60 * 1000; // 1 小时进程级缓存，彻底避免轮询周期性拉起 node 子进程

async function readCliVersion(binPath: string): Promise<string | undefined> {
  try {
    const { stdout } = await execFileAsync(binPath, ["--version"], { timeout: 3000 });
    const ver = stdout.trim().split(/\r?\n/)[0]?.trim();
    return ver || undefined;
  } catch {
    return undefined;
  }
}

export async function detectWorkBuddyCli(
  customCommand?: string,
  forceRefresh = false
): Promise<WorkBuddyCliStatus> {
  const now = Date.now();
  if (
    !forceRefresh &&
    !customCommand &&
    cachedCliStatus &&
    now - cachedCliStatus.checkedAt < CLI_CACHE_TTL_MS
  ) {
    return cachedCliStatus.status;
  }

  const home = os.homedir();
  const baseCandidates = customCommand?.trim()
    ? [customCommand.trim()]
    : ["codebuddy", "wbuddy", "workbuddy"];

  const expandedCandidates: string[] = [];
  for (const cmd of baseCandidates) {
    expandedCandidates.push(cmd);
    if (!cmd.includes("/") && !cmd.includes("\\")) {
      expandedCandidates.push(
        path.join(home, ".local", "bin", cmd),
        `/opt/homebrew/bin/${cmd}`,
        `/usr/local/bin/${cmd}`,
        path.join(home, ".npm-global", "bin", cmd)
      );
    }
  }

  const envPath = [
    path.join(home, ".local", "bin"),
    "/opt/homebrew/bin",
    "/usr/local/bin",
    process.env.PATH || "",
  ]
    .filter(Boolean)
    .join(":");

  for (const cmd of expandedCandidates) {
    try {
      if (cmd.includes("/") || cmd.includes("\\")) {
        await fs.access(cmd);
        const version = await readCliVersion(cmd);
        const status: WorkBuddyCliStatus = { available: true, detectedCommand: cmd, version };
        if (!customCommand) cachedCliStatus = { checkedAt: now, status };
        return status;
      }
      const { stdout } = await execFileAsync("which", [cmd], {
        timeout: 1500,
        env: { ...process.env, PATH: envPath },
      });
      const resolved = stdout.trim();
      if (resolved) {
        const version = await readCliVersion(resolved);
        const status: WorkBuddyCliStatus = { available: true, detectedCommand: resolved, version };
        if (!customCommand) cachedCliStatus = { checkedAt: now, status };
        return status;
      }
    } catch {
      // try next candidate
    }
  }

  const status: WorkBuddyCliStatus = { available: false };
  if (!customCommand) cachedCliStatus = { checkedAt: now, status };
  return status;
}

export function getServerEnvWmaStatus(): WorkBuddyEnterpriseEnvStatus {
  const rawBase = (process.env.WORKBUDDY_WMA_BASE_URL || "").trim().replace(/\/+$/, "");
  const idx = rawBase.indexOf("/v2/enterprises");
  const baseUrl = idx > 0 ? rawBase.slice(0, idx) : rawBase;
  const enterpriseId = (process.env.WORKBUDDY_WMA_ENTERPRISE_ID || "").trim();
  const agentId = (process.env.WORKBUDDY_WMA_AGENT_ID || "").trim();
  const apiKey = (process.env.WORKBUDDY_WMA_API_KEY || "").trim();
  const keyPrefixPreview = apiKey
    ? apiKey.length <= 8
      ? `${apiKey.slice(0, 3)}***`
      : `${apiKey.slice(0, 6)}...${apiKey.slice(-4)}`
    : undefined;

  return {
    configured: Boolean(baseUrl && enterpriseId && agentId && apiKey),
    hasBaseUrl: Boolean(baseUrl),
    hasEnterpriseId: Boolean(enterpriseId),
    hasAgentId: Boolean(agentId),
    hasApiKey: Boolean(apiKey),
    baseUrlPreview: baseUrl || undefined,
    enterpriseIdPreview: enterpriseId || undefined,
    agentIdPreview: agentId || undefined,
    keyPrefixPreview,
  };
}

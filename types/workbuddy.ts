import { DocumentSection } from "./project";

export type WorkBuddyTarget = "proposal" | "handbook_student" | "handbook_teacher";
export type WorkBuddyDispatchTarget =
  | "proposal"
  | "handbook_student"
  | "handbook_teacher"
  | "handbook_both"
  | "all";
export type WorkBuddyFileFormat = "md" | "docx" | "pptx" | "pdf" | "txt";
export type WorkBuddySource = "codebuddy_cli" | "enterprise_wma" | "local_folder" | "mcp" | "webhook";
export type WorkBuddyDispatchMode = "cli" | "enterprise_wma" | "task_queue" | "webhook";
export type WorkBuddyJobStatus = "pending" | "dispatched" | "running" | "completed" | "failed";
export type WorkBuddyWmaChatProtocol = "auto" | "openai_chat" | "wma_messages";

export interface WorkBuddySlidePreview {
  index: number;
  title: string;
  bullets: string[];
}

export interface WorkBuddySlideFocusRequest {
  /** 每次编辑生成的一次性焦点事件 ID，避免后续刷新反复跳转同一旧页 */
  nonce: string;
  /** 1-based visual slide number */
  slideNumber: number;
  /** 精准绑定被修改的 pptx 文件，避免方案/手册或多个版本之间串跳 */
  fileName?: string | null;
  kind?: "handbook" | "proposal" | null;
}

export interface ActiveStageContext {
  /** 展播厅当前打开的 .pptx 文件名 */
  fileName: string;
  /** 文件所属类型（方案 / 手册） */
  kind: "handbook" | "proposal";
  /** 当前展示页码（单页模式）或平铺滚动时可见面积占比最大的页码（1-based） */
  slideNumber: number;
  /** 当前演示文稿总页数 */
  totalSlides: number;
  /** 展播厅视图模式：slide=单页放映，list=全部页纵向平铺 */
  viewMode: "slide" | "list";
  /** 该页在可见区域中的面积占比（0~1），单页模式为 1 */
  visibleRatio: number;
  /** 页面标题摘要（供左侧对话栏实时提示） */
  slideTitle?: string;
}

export interface WorkBuddyArtifact {
  id: string;
  fileName: string;
  title: string;
  target: WorkBuddyTarget;
  format: WorkBuddyFileFormat;
  source: WorkBuddySource;
  sizeBytes: number;
  updatedAt: string;
  fileUrl: string;
  projectId?: string;
  jobId?: string;
  markdown?: string;
  sections?: DocumentSection[];
  slides?: WorkBuddySlidePreview[];
}

export interface WorkBuddyDispatchJob {
  briefMdPath?: string;
  briefJsonPath?: string;
  id: string;
  projectId: string;
  projectName: string;
  target: WorkBuddyDispatchTarget;
  formats: string[];
  mode: WorkBuddyDispatchMode;
  status: WorkBuddyJobStatus;
  prompt: string;
  createdAt: string;
  updatedAt: string;
  completedAt?: string;
  detail?: string;
  cliLog?: string;
  outputFileNames?: string[];
  // WorkBuddy 企业版 WMA 真实执行元数据
  sessionId?: string;
  endpointUrl?: string;
  requestId?: string;
}

export interface WorkBuddyCliStatus {
  available: boolean;
  detectedCommand?: string;
  version?: string;
}

export interface WorkBuddyEnterpriseEnvStatus {
  configured: boolean;
  hasBaseUrl: boolean;
  hasEnterpriseId: boolean;
  hasAgentId: boolean;
  hasApiKey: boolean;
  baseUrlPreview?: string;
  enterpriseIdPreview?: string;
  agentIdPreview?: string;
  keyPrefixPreview?: string;
}

export interface WorkBuddySyncSnapshot {
  revision: string;
  syncDir: string;
  inboxDir: string;
  tasksDir: string;
  pendingTaskFilePath: string;
  mcpScriptPath: string;
  skillFilePath: string;
  artifacts: WorkBuddyArtifact[];
  jobs: WorkBuddyDispatchJob[];
  cliStatus?: WorkBuddyCliStatus;
  enterpriseEnv?: WorkBuddyEnterpriseEnvStatus;
  lastContextExportAt?: string;
}

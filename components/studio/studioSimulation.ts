import { Project, StepId } from "@/types/project";

export const WORLD_W = 960;
export const WORLD_H = 560;

export type CameraMode = "overview" | "handoff" | "patrol" | "follow";

export type AgentStateKind = "working" | "moving" | "handoff" | "idle" | "alert";

export type AgentMicroAction =
  | "typing"
  | "roaming"
  | "sip_coffee"
  | "stretch"
  | "jump_joy"
  | "thinking"
  | "scan_rag"
  | "flip_archive"
  | "wave";

export type AgentCarriedItem =
  | "none"
  | "coffee"
  | "doc"
  | "rag_chip"
  | "supplier_folder"
  | "stamp";

export interface Point {
  x: number;
  y: number;
}

export interface StudioRoom {
  id: string;
  code?: string;
  label: string;
  sublabel?: string;
  x: number;
  y: number;
  w: number;
  h: number;
  floorColor: string;
  headerColor: string;
  kind:
    | "desk"
    | "server"
    | "meeting"
    | "archive"
    | "lounge"
    | "cafe"
    | "showcase"
    | "review";
  door: Point;
  corridorNode: string;
  seatPos: Point;
  /** 房间内安全可走动点位（严格避开桌椅/机柜/墙壁，用于小机器人在工作区内自由跑动） */
  roamSpots: Point[];
  stepId?: StepId;
}

export interface StudioAgentDef {
  id: string;
  name: string;
  roleTitle: string;
  moduleTag: string;
  homeRoomId: string;
  stepId: StepId;
  bodyColor: string;
  accentColor: string;
  visorColor: string;
  accessory: "antenna" | "glasses" | "headphones" | "beret" | "crown" | "badge";
  /** 该角色偏好的趣味口头禅（用于日常小动作与点击互动） */
  quips: string[];
}

export interface StudioAgentRuntime extends StudioAgentDef {
  x: number;
  y: number;
  facing: "down" | "up" | "left" | "right";
  state: AgentStateKind;
  path: Point[];
  walkPhase: number;
  bubbleText: string;
  bubbleTimer: number;
  taskLabel: string;
  /** 当前微小动作（打字/伸懒腰/喝咖啡/扫描RAG/翻阅商库/挥手跳跃等） */
  microAction: AgentMicroAction;
  microTimer: number;
  /** 距离下一次自主跑动/支线取材的倒计时（秒） */
  roamCooldown: number;
  /** 当前手持像素小道具 */
  carriedItem: AgentCarriedItem;
  /** 支线任务目标（如去 RAG 检索、去供应商实库查档、去茶歇吧接咖啡） */
  errand?: {
    kind: "rag" | "supplier" | "cafe" | "lounge" | "showcase";
    targetRoomId: string;
    phase: "going" | "acting" | "returning";
    timer: number;
    say: string;
  } | null;
}

export interface StudioCatRuntime {
  x: number;
  y: number;
  targetX: number;
  targetY: number;
  facing: "left" | "right";
  mode: "walk" | "nap" | "play";
  timer: number;
  walkPhase: number;
  bubbleText: string;
  bubbleTimer: number;
}

export interface HandoffChoreography {
  id: string;
  stepCode: string;
  badgeText: string;
  fromAgentId: string;
  toAgentId: string;
  /** 单人或双人协作类型：pair=双人走廊/会议室交接，solo_room=单人进入公共中枢互动（如 RAG/供应商库/交付墙） */
  kind?: "pair" | "solo_room";
  focusRoomId?: string;
  meetingPoint: Point;
  meetingNode: string;
  fromSay: string;
  toSay: string;
  fromAction?: AgentMicroAction;
  toAction?: AgentMicroAction;
  carryAfter?: AgentCarriedItem;
  eventLog: string;
  stepId: StepId;
}

export interface StudioLiveSnapshot {
  project: Project;
  workBuddyCount: number;
  workBuddyActiveJobs: number;
  isBusy: boolean;
}

/** 走廊主干路标图（确保所有像素角色 100% 沿木地板走廊行走，绝不穿墙踩桌） */
const CORRIDOR_NODES: Record<string, Point> = {
  t_left: { x: 126, y: 188 },
  t_j1: { x: 248, y: 188 },
  t_midL: { x: 355, y: 188 },
  t_j2: { x: 463, y: 188 },
  t_midR: { x: 585, y: 188 },
  t_j3: { x: 706, y: 188 },
  t_right: { x: 830, y: 188 },

  m_j1_u: { x: 248, y: 254 },
  m_j1_d: { x: 248, y: 360 },
  m_j2_u: { x: 463, y: 263 },
  m_j2_d: { x: 463, y: 356 },
  m_j3_u: { x: 706, y: 254 },
  m_j3_d: { x: 706, y: 360 },

  b_left: { x: 129, y: 416 },
  b_j1: { x: 248, y: 416 },
  b_midL: { x: 366, y: 416 },
  b_j2: { x: 463, y: 416 },
  b_midR: { x: 593, y: 416 },
  b_j3: { x: 706, y: 416 },
  b_right: { x: 830, y: 416 },
};

const CORRIDOR_EDGES: Array<[string, string]> = [
  // 上主走廊
  ["t_left", "t_j1"],
  ["t_j1", "t_midL"],
  ["t_midL", "t_j2"],
  ["t_j2", "t_midR"],
  ["t_midR", "t_j3"],
  ["t_j3", "t_right"],
  // 下主走廊
  ["b_left", "b_j1"],
  ["b_j1", "b_midL"],
  ["b_midL", "b_j2"],
  ["b_j2", "b_midR"],
  ["b_midR", "b_j3"],
  ["b_j3", "b_right"],
  // 左纵走廊 x=248
  ["t_j1", "m_j1_u"],
  ["m_j1_u", "m_j1_d"],
  ["m_j1_d", "b_j1"],
  // 中纵走廊 x=463
  ["t_j2", "m_j2_u"],
  ["m_j2_u", "m_j2_d"],
  ["m_j2_d", "b_j2"],
  // 右纵走廊 x=706
  ["t_j3", "m_j3_u"],
  ["m_j3_u", "m_j3_d"],
  ["m_j3_d", "b_j3"],
];

const ADJACENCY: Record<string, string[]> = {};
for (const [a, b] of CORRIDOR_EDGES) {
  (ADJACENCY[a] ||= []).push(b);
  (ADJACENCY[b] ||= []).push(a);
}

/** 研学 Agent 专属数字工坊平面（8 大工位 + 5 大协作/知识/商库/茶歇公共区） */
export const STUDIO_ROOMS: StudioRoom[] = [
  // ===== 第一排（窗景下方）=====
  {
    id: "intake",
    code: "01",
    label: "需求采集台",
    x: 24,
    y: 54,
    w: 204,
    h: 120,
    floorColor: "#D6E3DC",
    headerColor: "#48635A",
    kind: "desk",
    door: { x: 126, y: 174 },
    corridorNode: "t_left",
    seatPos: { x: 126, y: 132 },
    roamSpots: [
      { x: 70, y: 136 },
      { x: 126, y: 132 },
      { x: 184, y: 134 },
      { x: 152, y: 152 },
    ],
    stepId: 1,
  },
  {
    id: "planner",
    code: "02",
    label: "智能规划室",
    x: 264,
    y: 54,
    w: 182,
    h: 120,
    floorColor: "#EBDCE1",
    headerColor: "#8A543E",
    kind: "desk",
    door: { x: 355, y: 174 },
    corridorNode: "t_midL",
    seatPos: { x: 355, y: 132 },
    roamSpots: [
      { x: 306, y: 136 },
      { x: 355, y: 132 },
      { x: 406, y: 135 },
      { x: 332, y: 152 },
    ],
    stepId: 2,
  },
  {
    id: "lounge",
    label: "窗边研学沙盘区",
    x: 482,
    y: 54,
    w: 206,
    h: 120,
    floorColor: "#CFE0D7",
    headerColor: "#3D5A50",
    kind: "lounge",
    door: { x: 585, y: 174 },
    corridorNode: "t_midR",
    seatPos: { x: 585, y: 148 },
    roamSpots: [
      { x: 526, y: 148 },
      { x: 585, y: 150 },
      { x: 644, y: 146 },
    ],
  },
  {
    id: "resources",
    code: "03",
    label: "商库核价台",
    x: 724,
    y: 54,
    w: 212,
    h: 120,
    floorColor: "#E8E2D0",
    headerColor: "#8B6936",
    kind: "desk",
    door: { x: 830, y: 174 },
    corridorNode: "t_right",
    seatPos: { x: 830, y: 132 },
    roamSpots: [
      { x: 774, y: 136 },
      { x: 830, y: 132 },
      { x: 888, y: 135 },
      { x: 856, y: 152 },
    ],
    stepId: 3,
  },

  // ===== 中排左：方案编撰 + 供应商档案 =====
  {
    id: "proposal",
    code: "04",
    label: "方案编撰室",
    x: 24,
    y: 204,
    w: 204,
    h: 100,
    floorColor: "#DEE6D8",
    headerColor: "#5E5A47",
    kind: "desk",
    door: { x: 228, y: 254 },
    corridorNode: "m_j1_u",
    seatPos: { x: 126, y: 278 },
    roamSpots: [
      { x: 72, y: 280 },
      { x: 126, y: 278 },
      { x: 186, y: 278 },
      { x: 196, y: 256 },
    ],
    stepId: 4,
  },
  {
    id: "suppliers_archive",
    label: "24家供应商实库",
    sublabel: "资质 · 报价 · 核验台",
    x: 24,
    y: 316,
    w: 204,
    h: 88,
    floorColor: "#E0DDD2",
    headerColor: "#545E58",
    kind: "archive",
    door: { x: 228, y: 360 },
    corridorNode: "m_j1_d",
    seatPos: { x: 162, y: 382 },
    roamSpots: [
      { x: 76, y: 384 },
      { x: 132, y: 384 },
      { x: 186, y: 378 },
    ],
    stepId: 3,
  },

  // ===== 中排中左：智学 RAG 服务器 + 灵感茶歇吧 =====
  {
    id: "rag_server",
    label: "智学知识库 RAG",
    sublabel: "27 份蓝本 · 44 百科",
    x: 268,
    y: 206,
    w: 176,
    h: 96,
    floorColor: "#D6DCE0",
    headerColor: "#354B53",
    kind: "server",
    door: { x: 444, y: 263 },
    corridorNode: "m_j2_u",
    seatPos: { x: 356, y: 282 },
    roamSpots: [
      { x: 308, y: 284 },
      { x: 356, y: 282 },
      { x: 406, y: 278 },
    ],
    stepId: 2,
  },
  {
    id: "cafe",
    label: "灵感茶歇吧 / TEA",
    x: 268,
    y: 316,
    w: 176,
    h: 88,
    floorColor: "#E3D6C7",
    headerColor: "#78533B",
    kind: "cafe",
    door: { x: 444, y: 356 },
    corridorNode: "m_j2_d",
    seatPos: { x: 356, y: 380 },
    roamSpots: [
      { x: 306, y: 382 },
      { x: 356, y: 380 },
      { x: 404, y: 376 },
    ],
  },

  // ===== 中排中右：AI 总策划协作会议室 =====
  {
    id: "meeting",
    label: "AI 总策划协作室",
    x: 482,
    y: 204,
    w: 206,
    h: 146,
    floorColor: "#EBE4D3",
    headerColor: "#465D54",
    kind: "meeting",
    door: { x: 482, y: 263 },
    corridorNode: "m_j2_u",
    seatPos: { x: 585, y: 318 },
    roamSpots: [
      { x: 530, y: 320 },
      { x: 585, y: 320 },
      { x: 640, y: 318 },
    ],
  },

  // ===== 中排右：WorkBuddy 视觉演播厅 + 定稿展陈区 =====
  {
    id: "workbuddy",
    code: "05",
    label: "视觉演播工坊",
    x: 724,
    y: 204,
    w: 212,
    h: 100,
    floorColor: "#EBE0D3",
    headerColor: "#9A4A24",
    kind: "desk",
    door: { x: 724, y: 254 },
    corridorNode: "m_j3_u",
    seatPos: { x: 830, y: 278 },
    roamSpots: [
      { x: 774, y: 280 },
      { x: 830, y: 278 },
      { x: 888, y: 278 },
      { x: 754, y: 258 },
    ],
    stepId: 4,
  },
  {
    id: "showcase",
    label: "定稿成果交付墙",
    x: 724,
    y: 316,
    w: 212,
    h: 88,
    floorColor: "#E4DFD2",
    headerColor: "#4C6358",
    kind: "showcase",
    door: { x: 724, y: 360 },
    corridorNode: "m_j3_d",
    seatPos: { x: 830, y: 384 },
    roamSpots: [
      { x: 774, y: 384 },
      { x: 830, y: 384 },
      { x: 886, y: 384 },
    ],
    stepId: 6,
  },

  // ===== 下排房间 =====
  {
    id: "handbook",
    code: "06",
    label: "研学手册工坊",
    x: 24,
    y: 432,
    w: 210,
    h: 106,
    floorColor: "#E3DDE8",
    headerColor: "#63526E",
    kind: "desk",
    door: { x: 129, y: 432 },
    corridorNode: "b_left",
    seatPos: { x: 129, y: 508 },
    roamSpots: [
      { x: 74, y: 510 },
      { x: 129, y: 508 },
      { x: 186, y: 508 },
      { x: 158, y: 454 },
    ],
    stepId: 5,
  },
  {
    id: "reflection",
    code: "07",
    label: "反思质检台",
    x: 264,
    y: 432,
    w: 186,
    h: 106,
    floorColor: "#D8E4EB",
    headerColor: "#3D5C6E",
    kind: "desk",
    door: { x: 366, y: 432 },
    corridorNode: "b_midL",
    seatPos: { x: 357, y: 508 },
    roamSpots: [
      { x: 306, y: 510 },
      { x: 357, y: 508 },
      { x: 408, y: 508 },
      { x: 334, y: 456 },
    ],
    stepId: 6,
  },
  {
    id: "director",
    label: "人工复核席",
    x: 482,
    y: 432,
    w: 206,
    h: 106,
    floorColor: "#EAE4D4",
    headerColor: "#5A5344",
    kind: "review",
    door: { x: 593, y: 432 },
    corridorNode: "b_midR",
    seatPos: { x: 585, y: 506 },
    roamSpots: [
      { x: 534, y: 508 },
      { x: 585, y: 506 },
      { x: 636, y: 508 },
    ],
    stepId: 6,
  },
  {
    id: "memory",
    code: "08",
    label: "长期记忆归档",
    x: 724,
    y: 432,
    w: 212,
    h: 106,
    floorColor: "#EAE0CA",
    headerColor: "#8A6228",
    kind: "desk",
    door: { x: 830, y: 432 },
    corridorNode: "b_right",
    seatPos: { x: 830, y: 508 },
    roamSpots: [
      { x: 774, y: 510 },
      { x: 830, y: 508 },
      { x: 888, y: 508 },
      { x: 804, y: 456 },
    ],
    stepId: 6,
  },
];

export const ROOM_BY_ID: Record<string, StudioRoom> = Object.fromEntries(
  STUDIO_ROOMS.map((r) => [r.id, r])
);

/** 8 位像素研学数字员工（一一对应本项目真实架构模块） */
export const STUDIO_AGENTS: StudioAgentDef[] = [
  {
    id: "agent_intake",
    name: "采集官·小采",
    roleTitle: "需求抽取与表单核验",
    moduleTag: "Intake",
    homeRoomId: "intake",
    stepId: 1,
    bodyColor: "#4F8A8B",
    accentColor: "#9ED6D6",
    visorColor: "#E8FFF9",
    accessory: "antenna",
    quips: ["核对师生比 1:15 中~", "收到新表单，滴！", "老师免单开关已锁牢", "伸个懒腰继续收需求"],
  },
  {
    id: "agent_planner",
    name: "总策划·小规",
    roleTitle: "ReAct 课标与行程拆解",
    moduleTag: "Planner",
    homeRoomId: "planner",
    stepId: 2,
    bodyColor: "#C86634",
    accentColor: "#F5C29B",
    visorColor: "#FFF5E8",
    accessory: "crown",
    quips: ["查下和风天气和高德车程", "去 RAG 翻翻新课标蓝本", "行程绝不撞周一闭馆！", "灵光一闪，加个探究实验！"],
  },
  {
    id: "agent_resource",
    name: "计调官·小算",
    roleTitle: "24家真实商库联调核价",
    moduleTag: "MCP / Tool",
    homeRoomId: "resources",
    stepId: 3,
    bodyColor: "#C98A2C",
    accentColor: "#F6DB9A",
    visorColor: "#FFFBE8",
    accessory: "glasses",
    quips: ["24家真实商库零模拟！", "按天按餐精算预算中…", "再去档案库复核下税号", "人均控制在预算红线内 ✓"],
  },
  {
    id: "agent_proposal",
    name: "撰稿官·小文",
    roleTitle: "11章方案与四段式统筹",
    moduleTag: "Generator",
    homeRoomId: "proposal",
    stepId: 4,
    bodyColor: "#6F7C5A",
    accentColor: "#BFD0A5",
    visorColor: "#F4FFE8",
    accessory: "beret",
    quips: ["拒绝公文腔，写自然中文", "去 RAG 核对下参考结构", "打字手速 120 字/分！", "刚打印出方案校对稿"],
  },
  {
    id: "agent_visual",
    name: "视觉官·小绘",
    roleTitle: "WorkBuddy 实景图与 PPT 精修",
    moduleTag: "WorkBuddy",
    homeRoomId: "workbuddy",
    stepId: 4,
    bodyColor: "#B85A2B",
    accentColor: "#F4B082",
    visorColor: "#FFF2E6",
    accessory: "headphones",
    quips: ["暖纸白底配纪实实拍超赞", "原位手术改行楷零重画！", "刚清完粗黑发丝线描边", "听着歌调色最顺手~"],
  },
  {
    id: "agent_handbook",
    name: "手册师·小册",
    roleTitle: "学生探究与 A5 印刷排版",
    moduleTag: "Handbook",
    homeRoomId: "handbook",
    stepId: 5,
    bodyColor: "#7E6494",
    accentColor: "#CCB8DD",
    visorColor: "#F8F0FF",
    accessory: "beret",
    quips: ["学生手册绝不漏报价！", "去 RAG 借个探究任务模组", "打勾区和观察表排整齐咯", "A5 口袋版拿在手里刚好"],
  },
  {
    id: "agent_reflection",
    name: "质检官·小审",
    roleTitle: "硬规则红线与五维反思",
    moduleTag: "Reflection",
    homeRoomId: "reflection",
    stepId: 6,
    bodyColor: "#466E8C",
    accentColor: "#A5C8E4",
    visorColor: "#EBF6FF",
    accessory: "badge",
    quips: ["过夜与住宿口径已核验", "去商库复查重复主体提醒", "五维反思一处不放过！", "一键修复后自动复检 ✓"],
  },
  {
    id: "agent_memory",
    name: "档案官·小忆",
    roleTitle: "多格式打包与长期记忆",
    moduleTag: "Memory",
    homeRoomId: "memory",
    stepId: 6,
    bodyColor: "#9B7438",
    accentColor: "#E5CA98",
    visorColor: "#FFF8EA",
    accessory: "glasses",
    quips: ["Word/PPT/Excel/ZIP 齐活", "写入长期记忆随时复用", "交付墙金框已挂好~", "每页保留 5 份撤销快照"],
  },
];

function shortestNodePath(startNode: string, endNode: string): string[] {
  if (startNode === endNode) return [startNode];
  const queue: string[][] = [[startNode]];
  const visited = new Set<string>([startNode]);
  while (queue.length > 0) {
    const curPath = queue.shift()!;
    const last = curPath[curPath.length - 1];
    for (const next of ADJACENCY[last] || []) {
      if (visited.has(next)) continue;
      const nextPath = [...curPath, next];
      if (next === endNode) return nextPath;
      visited.add(next);
      queue.push(nextPath);
    }
  }
  return [startNode, endNode];
}

function nearestCorridorNode(pt: Point): string {
  let best = "m_j2_u";
  let bestDist = Infinity;
  for (const [id, p] of Object.entries(CORRIDOR_NODES)) {
    const d = Math.hypot(p.x - pt.x, p.y - pt.y);
    if (d < bestDist) {
      bestDist = d;
      best = id;
    }
  }
  return best;
}

/** 判断坐标是否位于某个房间内部 */
export function findRoomContainingPoint(pt: Point): StudioRoom | null {
  for (const r of STUDIO_ROOMS) {
    if (pt.x >= r.x + 2 && pt.x <= r.x + r.w - 2 && pt.y >= r.y + 2 && pt.y <= r.y + r.h - 2) {
      return r;
    }
  }
  return null;
}

/** 计算两个坐标之间严格沿走廊行走的折线路径（若起点终点同屋则直接室内漫步！） */
export function buildCorridorPath(
  from: Point,
  fromRoomId: string | null,
  to: Point,
  toRoomId: string | null,
  explicitTargetNode?: string
): Point[] {
  const actualStartRoom = (fromRoomId ? ROOM_BY_ID[fromRoomId] : null) || findRoomContainingPoint(from);
  const actualEndRoom = (toRoomId ? ROOM_BY_ID[toRoomId] : null) || findRoomContainingPoint(to);

  // 同屋短距移动（工作区内自由跑动）：直接直线走向目标点位，轻快自然
  if (actualStartRoom && actualEndRoom && actualStartRoom.id === actualEndRoom.id) {
    return [{ ...to }];
  }

  const pts: Point[] = [];
  let startNode = nearestCorridorNode(from);
  if (actualStartRoom) {
    pts.push({ ...actualStartRoom.door });
    startNode = actualStartRoom.corridorNode;
  }

  const endNode = explicitTargetNode || actualEndRoom?.corridorNode || nearestCorridorNode(to);
  const nodeIds = shortestNodePath(startNode, endNode);
  for (const nid of nodeIds) {
    pts.push({ ...CORRIDOR_NODES[nid] });
  }

  if (actualEndRoom) {
    pts.push({ ...actualEndRoom.door });
  }
  pts.push({ ...to });
  return pts;
}

/** 基于真实项目数据动态编排 10 幕真实业务协作脚本（大幅强化 RAG 知识库与 24 家供应商实库互动！） */
export function buildProjectChoreographies(snapshot: StudioLiveSnapshot): HandoffChoreography[] {
  const { project, workBuddyCount, workBuddyActiveJobs } = snapshot;
  const school = (project.form.schoolName || "当前学校").slice(0, 10);
  const dest = (project.form.destination || "目的地").slice(0, 6);
  const students = project.form.studentCount || 90;
  const teachers = project.form.teacherCount || 6;
  const days = Math.max(1, project.form.days || 2);
  const rawTheme =
    project.form.courseTheme === "其它"
      ? project.form.customTheme || "综合实践"
      : project.form.courseTheme || "综合实践";
  const theme = rawTheme.slice(0, 6);
  const budgetTotal = project.budget?.total || 0;
  const selectedSupCount = project.resources?.selections?.length || 0;
  const reviewScore = project.review?.score;

  return [
    {
      id: "h_intake_plan",
      stepCode: "01",
      badgeText: "01 需求交接",
      kind: "pair",
      fromAgentId: "agent_intake",
      toAgentId: "agent_planner",
      meetingPoint: { x: 248, y: 188 },
      meetingNode: "t_j1",
      fromSay: `${school} ${students}生+${teachers}师，已齐备`,
      toSay: `收到！按${dest}${days}日${theme}拆课标`,
      fromAction: "wave",
      toAction: "thinking",
      carryAfter: "doc",
      eventLog: `需求采集官向总策划移交「${school} · ${students}生」完整团单`,
      stepId: 2,
    },
    {
      id: "h_planner_rag_deep",
      stepCode: "02",
      badgeText: "02 智库 RAG 检索",
      kind: "solo_room",
      focusRoomId: "rag_server",
      fromAgentId: "agent_planner",
      toAgentId: "agent_planner",
      meetingPoint: { x: 356, y: 282 },
      meetingNode: "m_j2_u",
      fromSay: `扫描智学 RAG 27 份蓝本，检索「${theme}」课标`,
      toSay: `命中研学智库词条！同步携芯片回规划室`,
      fromAction: "scan_rag",
      toAction: "jump_joy",
      carryAfter: "rag_chip",
      eventLog: `总策划进入「智学知识库 RAG」检索 27 份蓝本与课标锚点`,
      stepId: 2,
    },
    {
      id: "h_resource_supplier_lookup",
      stepCode: "03",
      badgeText: "03 供应商实库查档",
      kind: "solo_room",
      focusRoomId: "suppliers_archive",
      fromAgentId: "agent_resource",
      toAgentId: "agent_resource",
      meetingPoint: { x: 146, y: 382 },
      meetingNode: "m_j1_d",
      fromSay: `翻查 24 家真实商库档案，筛选${dest}基地与车队`,
      toSay:
        selectedSupCount > 0
          ? `已核验 ${selectedSupCount} 家勾选单位税号与开户行 ✓`
          : `24 家真实合作单位已分类建档，随时勾选报价`,
      fromAction: "flip_archive",
      toAction: "jump_joy",
      carryAfter: "supplier_folder",
      eventLog: `计调官走进「24家供应商实库」核验基地/大巴资质与收款档案`,
      stepId: 3,
    },
    {
      id: "h_plan_resource",
      stepCode: "04",
      badgeText: "04 商库核价联动",
      kind: "pair",
      fromAgentId: "agent_planner",
      toAgentId: "agent_resource",
      meetingPoint: { x: 706, y: 188 },
      meetingNode: "t_j3",
      fromSay: `按${students}生${days}日核算基地、大巴与餐宿`,
      toSay:
        budgetTotal > 0
          ? `真实报价落表完成，合计 ¥${budgetTotal.toLocaleString("zh-CN")}`
          : `已就绪 24 家真实商库，等待填报分项单价`,
      fromAction: "thinking",
      toAction: "wave",
      carryAfter: "supplier_folder",
      eventLog: `总策划与计调官核对 ${dest} 资源配置与分项预算红线`,
      stepId: 3,
    },
    {
      id: "h_proposal_rag_sync",
      stepCode: "05",
      badgeText: "05 方案 RAG 蓝本对标",
      kind: "pair",
      focusRoomId: "rag_server",
      fromAgentId: "agent_proposal",
      toAgentId: "agent_planner",
      meetingPoint: { x: 356, y: 282 },
      meetingNode: "m_j2_u",
      fromSay: `在智学 RAG 对标同类方案目录与安全规范`,
      toSay: `已过滤无关模板，锁定${theme}结构蓝本！`,
      fromAction: "scan_rag",
      toAction: "scan_rag",
      carryAfter: "rag_chip",
      eventLog: `撰稿官与总策划在「智学知识库 RAG」完成 11 章方案结构对标`,
      stepId: 4,
    },
    {
      id: "h_proposal_visual",
      stepCode: "06",
      badgeText: workBuddyActiveJobs > 0 ? "06 视觉生图中" : "06 演播精修",
      kind: "pair",
      focusRoomId: "meeting",
      fromAgentId: "agent_proposal",
      toAgentId: "agent_visual",
      meetingPoint: { x: 585, y: 318 },
      meetingNode: "m_j2_u",
      fromSay: `方案正文已齐备，请出实景拼贴 PPT`,
      toSay:
        workBuddyActiveJobs > 0
          ? `WorkBuddy 正在全页渲染 ${workBuddyActiveJobs} 项任务`
          : workBuddyCount > 0
          ? `演播厅已同步 ${workBuddyCount} 份视觉定稿`
          : `随时待命，支持多模态截图原位手术精修`,
      fromAction: "wave",
      toAction: "jump_joy",
      carryAfter: "doc",
      eventLog: `撰稿官与视觉官在 AI 总策划室交接《研学方案》视觉渲染`,
      stepId: 4,
    },
    {
      id: "h_handbook_rag_fetch",
      stepCode: "07",
      badgeText: "07 手册 RAG 模组取材",
      kind: "solo_room",
      focusRoomId: "rag_server",
      fromAgentId: "agent_handbook",
      toAgentId: "agent_handbook",
      meetingPoint: { x: 342, y: 282 },
      meetingNode: "m_j2_u",
      fromSay: `调取 RAG 学生探究任务单与 A5 印刷模组`,
      toSay: `拿到模组芯片！严格屏蔽价格与供应商信息`,
      fromAction: "scan_rag",
      toAction: "jump_joy",
      carryAfter: "rag_chip",
      eventLog: `手册师前往「智学知识库 RAG」提取适龄探究任务单模组`,
      stepId: 5,
    },
    {
      id: "h_visual_handbook",
      stepCode: "08",
      badgeText: "08 手册配图协同",
      kind: "pair",
      fromAgentId: "agent_visual",
      toAgentId: "agent_handbook",
      meetingPoint: { x: 248, y: 416 },
      meetingNode: "b_j1",
      fromSay: `同步${dest}专属实景配图给学生手册`,
      toSay: `收到！已自动清理细线描边并排版定稿`,
      fromAction: "wave",
      toAction: "jump_joy",
      carryAfter: "doc",
      eventLog: `视觉官向手册师同步配图资产，生成学生研学手册`,
      stepId: 5,
    },
    {
      id: "h_reflection_supplier_audit",
      stepCode: "09",
      badgeText: "09 商库资质双人复核",
      kind: "pair",
      focusRoomId: "suppliers_archive",
      fromAgentId: "agent_reflection",
      toAgentId: "agent_resource",
      meetingPoint: { x: 148, y: 382 },
      meetingNode: "m_j1_d",
      fromSay: `入库复查供应商支行信息、保单与过夜一致性`,
      toSay: `已核对收款资质与重复主体提示，随时可交付`,
      fromAction: "flip_archive",
      toAction: "flip_archive",
      carryAfter: "stamp",
      eventLog: `质检官与计调官在「24家供应商实库」完成资质与合规双人复核`,
      stepId: 6,
    },
    {
      id: "h_reflection_memory",
      stepCode: "10",
      badgeText: "10 质检归档上墙",
      kind: "pair",
      focusRoomId: "showcase",
      fromAgentId: "agent_reflection",
      toAgentId: "agent_memory",
      meetingPoint: { x: 593, y: 416 },
      meetingNode: "b_midR",
      fromSay:
        reviewScore !== undefined
          ? `五维反思 ${reviewScore} 分，红线校验完毕`
          : `师生比/预算/过夜/闭馆规则巡检就绪`,
      toSay: `已打包 Word/PPT/Excel/ZIP 写入长期记忆`,
      fromAction: "wave",
      toAction: "jump_joy",
      carryAfter: "stamp",
      eventLog: `质检官完成合规复核，交由档案官打包并沉淀至长期记忆`,
      stepId: 6,
    },
  ];
}

export function createInitialAgents(): StudioAgentRuntime[] {
  return STUDIO_AGENTS.map((def, idx) => {
    const room = ROOM_BY_ID[def.homeRoomId];
    return {
      ...def,
      x: room.seatPos.x,
      y: room.seatPos.y,
      facing: "down",
      state: "working",
      path: [],
      walkPhase: idx * 0.85,
      bubbleText: "",
      bubbleTimer: 0,
      taskLabel: def.roleTitle,
      microAction: "typing",
      microTimer: 2 + (idx % 3) * 1.1,
      roamCooldown: 2.2 + idx * 0.9,
      carriedItem: "none",
      errand: null,
    };
  });
}

export function createInitialStudioCat(): StudioCatRuntime {
  return {
    x: 560,
    y: 188,
    targetX: 612,
    targetY: 188,
    facing: "right",
    mode: "walk",
    timer: 3.5,
    walkPhase: 0,
    bubbleText: "",
    bubbleTimer: 0,
  };
}

import { Project, StepId } from "@/types/project";

export const WORLD_W = 960;
export const WORLD_H = 560;

export type CameraMode = "overview" | "handoff" | "patrol" | "follow";

export type AgentStateKind = "working" | "moving" | "handoff" | "idle" | "alert";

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
}

export interface HandoffChoreography {
  id: string;
  stepCode: string;
  badgeText: string;
  fromAgentId: string;
  toAgentId: string;
  meetingPoint: Point;
  meetingNode: string;
  fromSay: string;
  toSay: string;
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

/** 研学 Agent 专属数字工坊平面（8 大工位 + 5 大协作/知识/茶歇公共区） */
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
    seatPos: { x: 126, y: 128 },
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
    seatPos: { x: 355, y: 128 },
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
    seatPos: { x: 585, y: 136 },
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
    seatPos: { x: 830, y: 128 },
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
    seatPos: { x: 126, y: 264 },
    stepId: 4,
  },
  {
    id: "suppliers_archive",
    label: "24家供应商实库",
    x: 24,
    y: 316,
    w: 204,
    h: 88,
    floorColor: "#E0DDD2",
    headerColor: "#545E58",
    kind: "archive",
    door: { x: 228, y: 360 },
    corridorNode: "m_j1_d",
    seatPos: { x: 126, y: 374 },
  },

  // ===== 中排中左：智学 RAG 服务器 + 灵感茶歇吧 =====
  {
    id: "rag_server",
    label: "智学知识库 RAG",
    sublabel: "27 份蓝本 · 43 词条",
    x: 268,
    y: 206,
    w: 176,
    h: 96,
    floorColor: "#D6DCE0",
    headerColor: "#354B53",
    kind: "server",
    door: { x: 356, y: 302 },
    corridorNode: "m_j2_u",
    seatPos: { x: 356, y: 274 },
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
    seatPos: { x: 356, y: 376 },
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
    seatPos: { x: 585, y: 294 },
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
    seatPos: { x: 830, y: 264 },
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
    seatPos: { x: 830, y: 374 },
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
    seatPos: { x: 129, y: 496 },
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
    seatPos: { x: 357, y: 496 },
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
    seatPos: { x: 585, y: 496 },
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
    seatPos: { x: 830, y: 496 },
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

/** 计算两个坐标之间严格沿走廊行走的折线路径 */
export function buildCorridorPath(
  from: Point,
  fromRoomId: string | null,
  to: Point,
  toRoomId: string | null,
  explicitTargetNode?: string
): Point[] {
  const pts: Point[] = [];
  const startRoom = fromRoomId ? ROOM_BY_ID[fromRoomId] : null;
  const endRoom = toRoomId ? ROOM_BY_ID[toRoomId] : null;

  let startNode = nearestCorridorNode(from);
  if (startRoom && Math.hypot(from.x - startRoom.seatPos.x, from.y - startRoom.seatPos.y) < 42) {
    pts.push({ ...startRoom.door });
    startNode = startRoom.corridorNode;
  }

  const endNode = explicitTargetNode || endRoom?.corridorNode || nearestCorridorNode(to);
  const nodeIds = shortestNodePath(startNode, endNode);
  for (const nid of nodeIds) {
    pts.push({ ...CORRIDOR_NODES[nid] });
  }

  if (endRoom && Math.hypot(to.x - endRoom.seatPos.x, to.y - endRoom.seatPos.y) < 42) {
    pts.push({ ...endRoom.door });
  }
  pts.push({ ...to });
  return pts;
}

/** 基于真实项目数据动态编排 6 幕真实业务协作交接脚本 */
export function buildProjectChoreographies(snapshot: StudioLiveSnapshot): HandoffChoreography[] {
  const { project, workBuddyCount, workBuddyActiveJobs } = snapshot;
  const school = (project.form.schoolName || "当前学校").slice(0, 10);
  const dest = (project.form.destination || "目的地").slice(0, 6);
  const students = project.form.studentCount || 120;
  const teachers = project.form.teacherCount || 8;
  const days = Math.max(1, project.form.days || 1);
  const theme = (project.form.courseTheme || "综合实践").slice(0, 6);
  const budgetTotal = project.budget?.total || 0;
  const reviewScore = project.review?.score;

  return [
    {
      id: "h_intake_plan",
      stepCode: "01",
      badgeText: "01 需求交接",
      fromAgentId: "agent_intake",
      toAgentId: "agent_planner",
      meetingPoint: { x: 248, y: 188 },
      meetingNode: "t_j1",
      fromSay: `${school} ${students}生+${teachers}师，已齐备`,
      toSay: `收到！按${dest}${days}日${theme}拆课标`,
      eventLog: `需求采集官向总策划移交「${school} · ${students}生」表单`,
      stepId: 2,
    },
    {
      id: "h_plan_rag",
      stepCode: "02",
      badgeText: "02 智库检索",
      fromAgentId: "agent_planner",
      toAgentId: "agent_proposal",
      meetingPoint: { x: 463, y: 263 },
      meetingNode: "m_j2_u",
      fromSay: `调取智学 RAG 27 份蓝本对标行程`,
      toSay: `已锁定${days}日框架，同步方案大纲`,
      eventLog: `总策划与撰稿官在智库中枢完成 ${days} 日课程与目录对齐`,
      stepId: 2,
    },
    {
      id: "h_plan_resource",
      stepCode: "03",
      badgeText: "03 商库核价",
      fromAgentId: "agent_planner",
      toAgentId: "agent_resource",
      meetingPoint: { x: 706, y: 188 },
      meetingNode: "t_j3",
      fromSay: `请按${students}人匹配${dest}实库资源`,
      toSay:
        budgetTotal > 0
          ? `24家实库联调完成，合计 ¥${budgetTotal.toLocaleString("zh-CN")}`
          : `已挂载24家实库，等待填入单价核算`,
      eventLog: `计调官接手 ${dest} 基地/大巴/餐饮供应商匹配与报价测算`,
      stepId: 3,
    },
    {
      id: "h_proposal_visual",
      stepCode: "04",
      badgeText: workBuddyActiveJobs > 0 ? "04 视觉生图中" : "04 演播精修",
      fromAgentId: "agent_proposal",
      toAgentId: "agent_visual",
      meetingPoint: { x: 585, y: 294 },
      meetingNode: "m_j2_u",
      fromSay: `11章正文已定稿，请出实景 PPT`,
      toSay:
        workBuddyActiveJobs > 0
          ? `WorkBuddy 正在全页渲染 ${workBuddyActiveJobs} 项任务`
          : workBuddyCount > 0
          ? `演播厅已同步 ${workBuddyCount} 份视觉成品`
          : `随时待命，支持单页手术式精修`,
      eventLog: `撰稿官与视觉官在 AI 总策划室交接《研学方案》视觉渲染`,
      stepId: 4,
    },
    {
      id: "h_visual_handbook",
      stepCode: "05",
      badgeText: "05 手册排版",
      fromAgentId: "agent_visual",
      toAgentId: "agent_handbook",
      meetingPoint: { x: 248, y: 416 },
      meetingNode: "b_j1",
      fromSay: `同步${dest}实景配图给学生手册`,
      toSay: `收到！按探究任务单排 A4/A5 印刷版`,
      eventLog: `视觉官向手册师同步配图资产，生成学生研学手册`,
      stepId: 5,
    },
    {
      id: "h_reflection_memory",
      stepCode: "06",
      badgeText: "06 质检归档",
      fromAgentId: "agent_reflection",
      toAgentId: "agent_memory",
      meetingPoint: { x: 593, y: 416 },
      meetingNode: "b_midR",
      fromSay:
        reviewScore !== undefined
          ? `五维反思 ${reviewScore} 分，红线校验完毕`
          : `师生比/预算/闭馆规则巡检就绪`,
      toSay: `已打包 Word/PPT/Excel 写入长期记忆`,
      eventLog: `质检官完成合规复核，交由档案官执行多格式打包沉淀`,
      stepId: 6,
    },
  ];
}

export function createInitialAgents(): StudioAgentRuntime[] {
  return STUDIO_AGENTS.map((def) => {
    const room = ROOM_BY_ID[def.homeRoomId];
    return {
      ...def,
      x: room.seatPos.x,
      y: room.seatPos.y,
      facing: "down",
      state: "working",
      path: [],
      walkPhase: Math.random() * Math.PI * 2,
      bubbleText: "",
      bubbleTimer: 0,
      taskLabel: def.roleTitle,
    };
  });
}

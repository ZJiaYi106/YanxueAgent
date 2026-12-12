"use client";

import React, { useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  Camera,
  Check,
  ChevronDown,
  Coffee,
  Database,
  ExternalLink,
  FolderSearch,
  Hand,
  Pause,
  Play,
  RotateCcw,
  X,
} from "lucide-react";
import { StepId } from "@/types/project";
import { useProjectStore } from "@/lib/store/projectStore";
import {
  AgentMicroAction,
  buildCorridorPath,
  buildProjectChoreographies,
  CameraMode,
  createInitialAgents,
  createInitialStudioCat,
  HandoffChoreography,
  ROOM_BY_ID,
  STUDIO_ROOMS,
  StudioAgentRuntime,
  StudioCatRuntime,
  StudioRoom,
  WORLD_H,
  WORLD_W,
} from "./studioSimulation";

interface DigitalStudioModalProps {
  open: boolean;
  onClose: () => void;
  workBuddyCount: number;
  workBuddyActiveJobs: number;
  isBusy: boolean;
  onJumpToStep?: (step: StepId) => void;
}

const CAMERA_OPTIONS: Array<{ id: CameraMode; label: string }> = [
  { id: "handoff", label: "交接特写" },
  { id: "overview", label: "全景" },
  { id: "patrol", label: "自动巡镜" },
  { id: "follow", label: "角色跟随" },
];

const MICRO_ACTION_LABELS: Record<AgentMicroAction, string> = {
  typing: "工位敲键盘中",
  roaming: "工作区走动巡检",
  sip_coffee: "喝口热拿铁充电",
  stretch: "伸懒腰放松下",
  jump_joy: "开心雀跃中",
  thinking: "思考灵感中",
  scan_rag: "扫描智学 RAG 智库",
  flip_archive: "翻阅 24 家商库档案",
  wave: "热情打招呼",
};

const INTERACTIVE_PUBLIC_ROOMS = new Set(["rag_server", "suppliers_archive", "cafe", "lounge"]);

const CAT_QUIPS = [
  "喵~ 方案写得真不错 ♥",
  "咕噜咕噜…盯紧 RAG 机房中",
  "喵呜~ 给我留杯猫薄荷拿铁",
  "伸个大懒腰，祝研学顺利！",
  "蹭蹭~ 24 家商库都靠谱喵",
];

// 工坊橘猫「团子」沿走廊主干安全巡逻的节点表（确保只走木地板走廊，绝不踩墙）
const CAT_CORRIDOR_GRAPH: Record<string, { x: number; y: number; next: string[] }> = {
  c_top_l: { x: 356, y: 188, next: ["c_top_m"] },
  c_top_m: { x: 463, y: 188, next: ["c_top_l", "c_top_r", "c_mid_u"] },
  c_top_r: { x: 585, y: 188, next: ["c_top_m", "c_top_rr"] },
  c_top_rr: { x: 650, y: 188, next: ["c_top_r"] },
  c_mid_u: { x: 463, y: 274, next: ["c_top_m", "c_mid_d"] },
  c_mid_d: { x: 463, y: 368, next: ["c_mid_u", "c_bot_m"] },
  c_bot_m: { x: 463, y: 416, next: ["c_mid_d", "c_bot_r", "c_bot_l"] },
  c_bot_l: { x: 360, y: 416, next: ["c_bot_m"] },
  c_bot_r: { x: 585, y: 416, next: ["c_bot_m"] },
};

// 走廊与窗边角点像素绿植（全部严密约束在建筑内墙之内）
const PLANTS: Array<{ x: number; y: number }> = [
  { x: 24, y: 54 },
  { x: 248, y: 66 },
  { x: 463, y: 74 },
  { x: 706, y: 66 },
  { x: 936, y: 54 },
  { x: 248, y: 310 },
  { x: 463, y: 392 },
  { x: 706, y: 310 },
  { x: 248, y: 526 },
  { x: 463, y: 526 },
  { x: 706, y: 526 },
  { x: 936, y: 526 },
];

// ==================== 16-bit 像素工作室美术绘制引擎 ====================

function drawPixelWoodFloor(ctx: CanvasRenderingContext2D) {
  ctx.fillStyle = "#DECAA9";
  ctx.fillRect(0, 0, WORLD_W, WORLD_H);

  const plankW = 32;
  const plankH = 12;
  for (let row = 0; row < Math.ceil(WORLD_H / plankH); row++) {
    const y = row * plankH;
    const offset = (row % 2) * (plankW / 2);
    for (let col = -1; col < Math.ceil(WORLD_W / plankW) + 1; col++) {
      const x = col * plankW + offset;
      if (x + plankW <= 0 || x >= WORLD_W) continue;
      const hash = (row * 29 + col * 17 + 5) & 7;
      ctx.fillStyle =
        hash === 0
          ? "#D6C19D"
          : hash < 3
          ? "#DCC7A4"
          : hash < 6
          ? "#E3D0AF"
          : "#DFCBAA";
      ctx.fillRect(x, y, plankW - 1, plankH - 1);
      ctx.fillStyle = "rgba(136, 108, 72, 0.14)";
      ctx.fillRect(x, y + plankH - 1, plankW, 1);
      ctx.fillRect(x + plankW - 1, y, 1, plankH);
    }
  }
}

function drawPanoramicWindows(ctx: CanvasRenderingContext2D, t: number) {
  ctx.fillStyle = "#2E3F38";
  ctx.fillRect(0, 0, WORLD_W, 42);
  ctx.fillStyle = "#41574E";
  ctx.fillRect(0, 0, WORLD_W, 2);
  ctx.fillStyle = "#202D28";
  ctx.fillRect(0, 40, WORLD_W, 2);
  ctx.fillStyle = "rgba(32, 45, 40, 0.16)";
  ctx.fillRect(0, 42, WORLD_W, 4);

  const paneCount = 12;
  const gap = 6;
  const margin = 18;
  const paneW = Math.floor((WORLD_W - margin * 2 - gap * (paneCount - 1)) / paneCount);

  for (let i = 0; i < paneCount; i++) {
    const x = margin + i * (paneW + gap);
    const y = 6;
    const h = 30;
    ctx.fillStyle = "#C5D7D5";
    ctx.fillRect(x, y, paneW, h);
    ctx.fillStyle = "#D6E3E0";
    ctx.fillRect(x, y + 10, paneW, 12);
    ctx.fillStyle = "#E6E9E0";
    ctx.fillRect(x, y + 20, paneW, 10);

    // 城市像素天际线
    const seed = (i * 13 + 7) % 5;
    ctx.fillStyle = "#A2B6B4";
    ctx.fillRect(x + 4, y + 14 + (seed % 3), 12, 16 - (seed % 3));
    ctx.fillRect(x + 20, y + 9 + (seed % 4), 16, 21 - (seed % 4));
    ctx.fillRect(x + 40, y + 13 + ((seed + 2) % 3), 14, 17 - ((seed + 2) % 3));
    ctx.fillRect(x + 56, y + 11 + (seed % 3), Math.max(8, paneW - 60), 19 - (seed % 3));

    ctx.fillStyle = "rgba(255, 255, 255, 0.52)";
    ctx.fillRect(x + 24, y + 14, 2, 2);
    ctx.fillRect(x + 29, y + 14, 2, 2);
    ctx.fillRect(x + 24, y + 19, 2, 2);
    ctx.fillRect(x + 44, y + 18, 2, 2);

    // 缓慢飘动像素白云
    const cx = x + ((i * 23 + t * 3.5) % (paneW - 14));
    ctx.fillStyle = "rgba(255,255,255,0.74)";
    ctx.fillRect(Math.floor(cx), y + 4, 10, 2);
    ctx.fillRect(Math.floor(cx) + 2, y + 2, 6, 2);

    // 偶尔掠过天窗的像素小飞鸟
    if (i === 2 || i === 6 || i === 9) {
      const bx = x + ((t * 9 + i * 31) % (paneW - 10));
      const flap = Math.floor(t * 5 + i) % 2;
      ctx.fillStyle = "#5B736E";
      ctx.fillRect(Math.floor(bx), y + 7 + flap, 2, 1);
      ctx.fillRect(Math.floor(bx) + 2, y + 8, 2, 1);
      ctx.fillRect(Math.floor(bx) + 4, y + 7 + flap, 2, 1);
    }

    ctx.strokeStyle = "#486056";
    ctx.lineWidth = 2;
    ctx.strokeRect(x, y, paneW, h);
    ctx.fillStyle = "#5B756A";
    ctx.fillRect(x + 1, y + h - 4, paneW - 2, 1.5);
  }

  // 柔和斜射暖阳光束（洒在窗边沙盘区与走廊）
  ctx.save();
  ctx.fillStyle = "rgba(255, 247, 214, 0.08)";
  for (const sx of [130, 340, 560, 800]) {
    ctx.beginPath();
    ctx.moveTo(sx, 42);
    ctx.lineTo(sx + 56, 42);
    ctx.lineTo(sx + 28, 128);
    ctx.lineTo(sx - 24, 128);
    ctx.closePath();
    ctx.fill();
  }
  ctx.restore();
}

/** 走廊趣味微装饰：真实走时像素挂钟、饮水机、研学路线海报墙、公共中枢门垫 */
function drawCorridorDecorations(ctx: CanvasRenderingContext2D, t: number) {
  // 1. 公共中枢门口小地垫（柔和导引视觉，凸显 RAG / 供应商实库 / 茶歇吧 / 沙盘）
  const rugs: Array<{ x: number; y: number; w: number; h: number; bg: string; border: string }> = [
    { x: 447, y: 249, w: 12, h: 28, bg: "#6FA8B5", border: "#3B6673" }, // RAG 门口
    { x: 231, y: 346, w: 12, h: 28, bg: "#C89852", border: "#825C28" }, // 供应商实库门口
    { x: 447, y: 343, w: 12, h: 26, bg: "#B97D54", border: "#7A4C2E" }, // 茶歇吧门口
    { x: 569, y: 176, w: 32, h: 9, bg: "#6B967D", border: "#416350" }, // 沙盘区门口
  ];
  for (const r of rugs) {
    ctx.fillStyle = r.border;
    ctx.fillRect(r.x, r.y, r.w, r.h);
    ctx.fillStyle = r.bg;
    ctx.fillRect(r.x + 1, r.y + 1, r.w - 2, r.h - 2);
    ctx.fillStyle = "rgba(255,255,255,0.35)";
    ctx.fillRect(r.x + 2, r.y + 2, r.w - 4, 1);
  }

  // 2. 中间走廊复古圆挂钟（顶部过道立柱处，真实显示当前时间）
  const clockX = 463;
  const clockY = 47;
  ctx.fillStyle = "#2E3F38";
  ctx.fillRect(clockX - 7, clockY - 7, 14, 14);
  ctx.fillStyle = "#FFFDF5";
  ctx.fillRect(clockX - 5, clockY - 5, 10, 10);
  const now = new Date();
  const minAng = ((now.getMinutes() + now.getSeconds() / 60) / 60) * Math.PI * 2 - Math.PI / 2;
  const hrAng = (((now.getHours() % 12) + now.getMinutes() / 60) / 12) * Math.PI * 2 - Math.PI / 2;
  ctx.strokeStyle = "#2B3A33";
  ctx.lineWidth = 1.2;
  ctx.beginPath();
  ctx.moveTo(clockX, clockY);
  ctx.lineTo(clockX + Math.cos(hrAng) * 3, clockY + Math.sin(hrAng) * 3);
  ctx.stroke();
  ctx.strokeStyle = "#C86634";
  ctx.lineWidth = 1;
  ctx.beginPath();
  ctx.moveTo(clockX, clockY);
  ctx.lineTo(clockX + Math.cos(minAng) * 4.2, clockY + Math.sin(minAng) * 4.2);
  ctx.stroke();
  ctx.fillStyle = "#C86634";
  ctx.fillRect(clockX - 0.5, clockY - 0.5, 1.5, 1.5);

  // 3. 左纵走廊像素饮水机（靠墙角，带微气泡动画）
  const wx = 238;
  const wy = 285;
  ctx.fillStyle = "rgba(40, 32, 20, 0.18)";
  ctx.fillRect(wx + 1, wy + 18, 12, 3);
  ctx.fillStyle = "#DDE4E0";
  ctx.fillRect(wx, wy + 5, 12, 14);
  ctx.fillStyle = "#B8C4BE";
  ctx.fillRect(wx + 1, wy + 12, 10, 6);
  // 蓝色矿泉水桶 + 小气泡
  ctx.fillStyle = "#7DC5E8";
  ctx.fillRect(wx + 2, wy - 4, 8, 9);
  ctx.fillStyle = "#B7E4F9";
  ctx.fillRect(wx + 3, wy - 3, 3, 6);
  const bubY = Math.floor((t * 6) % 5);
  ctx.fillStyle = "#FFFFFF";
  ctx.fillRect(wx + 6, wy + 2 - bubY, 1.5, 1.5);
  // 红蓝冷热水龙头
  ctx.fillStyle = "#E05A47";
  ctx.fillRect(wx + 3, wy + 10, 2, 2);
  ctx.fillStyle = "#3B82F6";
  ctx.fillRect(wx + 7, wy + 10, 2, 2);

  // 4. 中右走廊下方研学路线打卡展示板（位于会议室南侧空墙 x=488..680, y=354..402）
  const bx = 502;
  const by = 360;
  const bw = 166;
  const bh = 34;
  ctx.fillStyle = "rgba(44, 34, 22, 0.14)";
  ctx.fillRect(bx + 2, by + 3, bw, bh);
  ctx.fillStyle = "#5B4A38";
  ctx.fillRect(bx, by, bw, bh);
  ctx.fillStyle = "#F5EFE1";
  ctx.fillRect(bx + 3, by + 3, bw - 6, bh - 6);
  // 研学路线虚线与 4 个彩色图钉打卡点
  ctx.strokeStyle = "#C86634";
  ctx.lineWidth = 1.2;
  ctx.setLineDash([3, 2]);
  ctx.beginPath();
  ctx.moveTo(bx + 18, by + 20);
  ctx.lineTo(bx + 58, by + 13);
  ctx.lineTo(bx + 104, by + 22);
  ctx.lineTo(bx + 148, by + 14);
  ctx.stroke();
  ctx.setLineDash([]);
  const pins = [
    { px: bx + 18, py: by + 20, c: "#4F8A8B" },
    { px: bx + 58, py: by + 13, c: "#C86634" },
    { px: bx + 104, py: by + 22, c: "#C98A2C" },
    { px: bx + 148, py: by + 14, c: "#34D399" },
  ];
  for (let i = 0; i < pins.length; i++) {
    const p = pins[i];
    const pulse = Math.floor(t * 2.5) % 4 === i;
    if (pulse) {
      ctx.fillStyle = "rgba(232, 150, 63, 0.35)";
      ctx.fillRect(p.px - 4, p.py - 4, 8, 8);
    }
    ctx.fillStyle = p.c;
    ctx.fillRect(p.px - 2, p.py - 2, 4, 4);
  }
  ctx.fillStyle = "#5C6862";
  ctx.font = 'bold 8px "SF Pro Text", "PingFang SC", sans-serif';
  ctx.textAlign = "left";
  ctx.textBaseline = "top";
  ctx.fillText("研学路线图", bx + 8, by + 5);
}

function drawPixelPlant(ctx: CanvasRenderingContext2D, x: number, y: number, t: number) {
  const sway = Math.round(Math.sin(t * 1.4 + x * 0.04) * 0.5);
  ctx.fillStyle = "rgba(44, 34, 22, 0.22)";
  ctx.fillRect(x - 6, y + 4, 12, 3);
  ctx.fillStyle = "#8D4D2A";
  ctx.fillRect(x - 5, y - 2, 10, 7);
  ctx.fillStyle = "#BA6C3F";
  ctx.fillRect(x - 4, y - 2, 7, 6);
  ctx.fillStyle = "#D18657";
  ctx.fillRect(x - 6, y - 4, 12, 2);
  ctx.fillStyle = "#2E6A45";
  ctx.fillRect(x - 7 + sway, y - 10, 14, 6);
  ctx.fillRect(x - 5 + sway, y - 14, 10, 5);
  ctx.fillStyle = "#4C9464";
  ctx.fillRect(x - 8 + sway, y - 9, 5, 4);
  ctx.fillRect(x + 3 + sway, y - 9, 5, 4);
  ctx.fillRect(x - 4 + sway, y - 15, 8, 5);
  ctx.fillStyle = "#7BC48E";
  ctx.fillRect(x - 5 + sway, y - 12, 4, 3);
  ctx.fillRect(x + 1 + sway, y - 13, 3, 3);
  ctx.fillRect(x - 1 + sway, y - 8, 4, 2);
}

function drawDeskEquipment(
  ctx: CanvasRenderingContext2D,
  deskX: number,
  deskY: number,
  deskW: number,
  t: number,
  active: boolean
) {
  // 左宽屏
  const m1x = deskX + 12;
  const m1y = deskY - 6;
  ctx.fillStyle = "#26302D";
  ctx.fillRect(m1x, m1y, 38, 20);
  ctx.fillStyle = active ? "#1D3C36" : "#222E2C";
  ctx.fillRect(m1x + 2, m1y + 2, 34, 14);
  const step = Math.floor(t * 2.5 + deskX) % 4;
  ctx.fillStyle = active ? "#6FE3B0" : "#5F8378";
  ctx.fillRect(m1x + 5, m1y + 5, 22, 2);
  ctx.fillStyle = active ? "#F3B659" : "#7F8E86";
  ctx.fillRect(m1x + 5, m1y + 9, 14 + step * 3, 2);
  ctx.fillStyle = active ? "#8CECC2" : "#5A726B";
  ctx.fillRect(m1x + 5, m1y + 12, 18, 1.5);
  // 屏幕边角的黄色小便利贴
  ctx.fillStyle = "#FDE047";
  ctx.fillRect(m1x + 34, m1y + 1, 5, 5);
  ctx.fillStyle = "#3E4A46";
  ctx.fillRect(m1x + 16, m1y + 20, 6, 3);

  // 中宽屏
  const m2x = deskX + 56;
  const m2y = deskY - 6;
  ctx.fillStyle = "#26302D";
  ctx.fillRect(m2x, m2y, 38, 20);
  ctx.fillStyle = active ? "#1E3639" : "#242D30";
  ctx.fillRect(m2x + 2, m2y + 2, 34, 14);
  const b1 = 4 + (Math.floor(t * 2 + m2x) % 3) * 2;
  const b2 = 8 - (Math.floor(t * 2 + m2x) % 2);
  ctx.fillStyle = active ? "#6FD49F" : "#607D73";
  ctx.fillRect(m2x + 6, m2y + 14 - b1, 5, b1);
  ctx.fillStyle = active ? "#F2B04D" : "#7E8C7D";
  ctx.fillRect(m2x + 13, m2y + 14 - b2, 5, b2);
  ctx.fillStyle = active ? "#7AC9F0" : "#647C8B";
  ctx.fillRect(m2x + 20, m2y + 7, 5, 7);
  ctx.fillStyle = active ? "#E88A54" : "#80756D";
  ctx.fillRect(m2x + 27, m2y + 5, 5, 9);
  ctx.fillStyle = "#3E4A46";
  ctx.fillRect(m2x + 16, m2y + 20, 6, 3);

  // 桌上迷你咖啡杯
  ctx.fillStyle = "#FFFDF8";
  ctx.fillRect(deskX + 100, deskY + 8, 6, 6);
  ctx.fillStyle = "#8A5334";
  ctx.fillRect(deskX + 101, deskY + 9, 4, 2);

  // 右侧米白色桌面打印机
  if (deskW >= 136) {
    const px = deskX + deskW - 38;
    const py = deskY + 1;
    ctx.fillStyle = "#BFB7A6";
    ctx.fillRect(px, py + 4, 28, 14);
    ctx.fillStyle = "#EFEAE0";
    ctx.fillRect(px + 1, py + 2, 26, 12);
    ctx.fillStyle = "#FFFFFF";
    ctx.fillRect(px + 5, py - 2, 18, 6);
    ctx.fillStyle = "#C7BFB0";
    ctx.fillRect(px + 7, py, 12, 1.5);
    ctx.fillStyle = active && Math.floor(t * 4) % 2 === 0 ? "#F59E0B" : "#34D399";
    ctx.fillRect(px + 22, py + 6, 2, 2);
  }
}

function drawRoom(
  ctx: CanvasRenderingContext2D,
  room: StudioRoom,
  t: number,
  statusColor: string | null,
  isHighlighted: boolean,
  hasArtifacts: boolean,
  ragActive: boolean,
  supplierActive: boolean,
  isRoomHovered: boolean
) {
  const { x, y, w, h } = room;
  const isDesk = room.kind === "desk";

  // 1. 房间外缘像素接触影
  ctx.fillStyle = "rgba(46, 36, 22, 0.13)";
  ctx.fillRect(x + 2, y + 3, w, h);

  // 2. 低饱和马卡龙地毯
  ctx.fillStyle = room.floorColor;
  ctx.fillRect(x, y, w, h);

  if (room.kind === "server") {
    ctx.fillStyle = ragActive ? "rgba(56, 189, 248, 0.12)" : "rgba(48, 66, 74, 0.08)";
    for (let gx = x + 8; gx < x + w - 4; gx += 12) ctx.fillRect(gx, y + 22, 1, h - 25);
    for (let gy = y + 24; gy < y + h - 4; gy += 12) ctx.fillRect(x + 4, gy, w - 8, 1);
  } else {
    ctx.strokeStyle = "rgba(255, 255, 255, 0.48)";
    ctx.lineWidth = 1;
    ctx.strokeRect(x + 4, y + (isDesk ? 4 : 22), w - 8, h - (isDesk ? 8 : 26));
  }

  // 3. 矮隔断墙（RAG 激活青蓝光 / 供应商激活暖金光 / 普通高亮）
  let borderStroke = "#9AA39C";
  let borderW = 1.5;
  if (room.id === "rag_server" && ragActive) {
    borderStroke = "#38BDF8";
    borderW = 2.4;
  } else if (room.id === "suppliers_archive" && supplierActive) {
    borderStroke = "#F59E0B";
    borderW = 2.4;
  } else if (isRoomHovered && INTERACTIVE_PUBLIC_ROOMS.has(room.id)) {
    borderStroke = "#E8A34D";
    borderW = 2;
  } else if (isHighlighted) {
    borderStroke = "#D9832E";
    borderW = 2;
  }
  ctx.strokeStyle = borderStroke;
  ctx.lineWidth = borderW;
  ctx.strokeRect(x, y, w, h);

  // 门洞贯通
  ctx.fillStyle = "#DECAA9";
  const post = "#7E8981";
  if (Math.abs(room.door.y - (y + h)) < 4) {
    ctx.fillRect(room.door.x - 18, y + h - 2, 36, 5);
    ctx.fillStyle = post;
    ctx.fillRect(room.door.x - 20, y + h - 2, 3, 4);
    ctx.fillRect(room.door.x + 17, y + h - 2, 3, 4);
  } else if (Math.abs(room.door.y - y) < 4) {
    ctx.fillRect(room.door.x - 18, y - 2, 36, 5);
    ctx.fillStyle = post;
    ctx.fillRect(room.door.x - 20, y - 1, 3, 4);
    ctx.fillRect(room.door.x + 17, y - 1, 3, 4);
  } else if (Math.abs(room.door.x - (x + w)) < 4) {
    ctx.fillRect(x + w - 2, room.door.y - 15, 5, 30);
    ctx.fillStyle = post;
    ctx.fillRect(x + w - 2, room.door.y - 17, 4, 3);
    ctx.fillRect(x + w - 2, room.door.y + 14, 4, 3);
  } else if (Math.abs(room.door.x - x) < 4) {
    ctx.fillRect(x - 2, room.door.y - 15, 5, 30);
    ctx.fillStyle = post;
    ctx.fillRect(x - 1, room.door.y - 17, 4, 3);
    ctx.fillRect(x - 1, room.door.y + 14, 4, 3);
  }

  // 4. 标题排版
  if (isDesk) {
    ctx.fillStyle = isHighlighted ? "#C86634" : "#8F9991";
    ctx.fillRect(x + 8, y + 6, 2.5, 11);
    ctx.fillStyle = "#4A524C";
    ctx.font = 'bold 10.5px "SF Pro Text", "PingFang SC", sans-serif';
    ctx.textAlign = "left";
    ctx.textBaseline = "middle";
    ctx.fillText(room.label, x + 15, y + 11.5);

    if (room.code) {
      ctx.fillStyle = "#8C938C";
      ctx.font = 'bold 9.5px ui-monospace, SFMono-Regular, monospace';
      ctx.textAlign = "right";
      ctx.fillText(room.code, x + w - (statusColor ? 18 : 8), y + 11.5);
    }
    if (statusColor) {
      ctx.fillStyle = statusColor;
      ctx.fillRect(x + w - 12, y + 8.5, 5, 5);
    }
  } else if (room.kind === "cafe") {
    ctx.fillStyle = "#5F4632";
    ctx.font = 'bold 10px "SF Pro Text", "PingFang SC", sans-serif';
    ctx.textAlign = "center";
    ctx.textBaseline = "middle";
    ctx.fillText(room.label, x + w / 2, y + 12);
  } else {
    ctx.fillStyle =
      room.id === "rag_server" && ragActive
        ? "#1F586E"
        : room.id === "suppliers_archive" && supplierActive
        ? "#7D521B"
        : "#476057";
    ctx.fillRect(x + 1, y + 1, w - 2, 18);
    ctx.fillStyle = "rgba(255,255,255,0.16)";
    ctx.fillRect(x + 1, y + 1, w - 2, 1.5);
    ctx.fillStyle = "#F5F7F2";
    ctx.font = 'bold 10px "SF Pro Text", "PingFang SC", sans-serif';
    ctx.textAlign = "center";
    ctx.textBaseline = "middle";
    ctx.fillText(room.label, x + w / 2, y + 10.5);
  }

  // ===== 5. 16-bit 精致像素家具与趣味装饰 =====
  if (isDesk) {
    const deskX = x + 18;
    const deskY = y + 38;
    const deskW = w - 36;
    const deskH = 26;
    ctx.fillStyle = "rgba(56, 42, 26, 0.16)";
    ctx.fillRect(deskX + 2, deskY + deskH, deskW, 4);
    ctx.fillStyle = "#9A7148";
    ctx.fillRect(deskX, deskY, deskW, deskH);
    ctx.fillStyle = "#CCA272";
    ctx.fillRect(deskX + 2, deskY + 2, deskW - 4, deskH - 7);
    ctx.fillStyle = "#DBB689";
    ctx.fillRect(deskX + 3, deskY + 3, deskW - 6, 3);
    ctx.fillStyle = "#855E38";
    ctx.fillRect(deskX + 2, deskY + deskH - 4, deskW - 4, 3);

    drawDeskEquipment(ctx, deskX, deskY, deskW, t, isHighlighted);

    // 视觉演播工坊专属趣味装饰：迷你摄影补光灯三脚架 + 配色色卡板
    if (room.id === "workbuddy") {
      // 右上角色卡墙贴
      const swColors = ["#B85A2B", "#4F8A8B", "#E8A34D", "#7E6494"];
      for (let i = 0; i < swColors.length; i++) {
        ctx.fillStyle = swColors[i];
        ctx.fillRect(x + w - 16, y + 24 + i * 7, 8, 5);
      }
      // 左侧小型摄影柔光灯
      const lx = x + 10;
      const ly = y + 66;
      ctx.fillStyle = "#3E4744";
      ctx.fillRect(lx, ly + 8, 2, 10);
      ctx.fillRect(lx - 3, ly + 17, 8, 2);
      ctx.fillStyle = "#FFF7DC";
      ctx.fillRect(lx - 3, ly, 8, 8);
      ctx.fillStyle = "rgba(255, 240, 178, 0.25)";
      ctx.fillRect(lx + 5, ly - 2, 12, 12);
    }
  } else if (room.kind === "server") {
    // 3 台主力机柜 + 右侧发光全息知识图谱终端
    for (let i = 0; i < 3; i++) {
      const sx = x + 10 + i * 36;
      const sy = y + 24;
      ctx.fillStyle = "rgba(25, 34, 38, 0.22)";
      ctx.fillRect(sx + 2, sy + 40, 30, 3);
      ctx.fillStyle = "#243036";
      ctx.fillRect(sx, sy, 30, 40);
      ctx.fillStyle = "#33444C";
      ctx.fillRect(sx + 2, sy + 2, 26, 36);
      for (let r = 0; r < 5; r++) {
        ctx.fillStyle = "#1B252A";
        ctx.fillRect(sx + 4, sy + 4.5 + r * 6.4, 22, 4.4);
        const speedMul = ragActive ? 9 : 4;
        const blink = Math.floor(t * speedMul + i * 3 + r) % 3 === 0;
        ctx.fillStyle = ragActive
          ? blink
            ? "#38BDF8"
            : "#6EE7B7"
          : blink
          ? "#F2B64E"
          : "#4ADE80";
        ctx.fillRect(sx + 6, sy + 6 + r * 6.4, 3, 2);
        ctx.fillStyle = (r + i) % 2 === 0 ? "#7DD3FC" : "#4ADE80";
        ctx.fillRect(sx + 11, sy + 6 + r * 6.4, 2, 2);
        ctx.fillStyle = ragActive ? "#38BDF8" : "#51646D";
        ctx.fillRect(sx + 15, sy + 6 + r * 6.4, 9, 2);
      }
      // 激活态青蓝扫描光扫过机柜
      if (ragActive) {
        const scanY = sy + 3 + ((t * 36 + i * 11) % 34);
        ctx.fillStyle = "rgba(56, 189, 248, 0.45)";
        ctx.fillRect(sx + 2, scanY, 26, 2);
      }
    }

    // 右侧全息知识图谱终端屏幕
    const hx = x + 120;
    const hy = y + 25;
    ctx.fillStyle = "#1B2830";
    ctx.fillRect(hx, hy, 44, 34);
    ctx.strokeStyle = ragActive ? "#38BDF8" : "#4E6A75";
    ctx.lineWidth = 1.2;
    ctx.strokeRect(hx, hy, 44, 34);
    // 图谱节点连线
    const nodes = [
      { nx: hx + 10, ny: hy + 11 },
      { nx: hx + 24, ny: hy + 8 },
      { nx: hx + 35, ny: hy + 17 },
      { nx: hx + 15, ny: hy + 24 },
      { nx: hx + 29, ny: hy + 26 },
    ];
    ctx.strokeStyle = ragActive ? "rgba(56, 189, 248, 0.72)" : "rgba(125, 211, 252, 0.35)";
    ctx.lineWidth = 1;
    ctx.beginPath();
    ctx.moveTo(nodes[0].nx, nodes[0].ny);
    ctx.lineTo(nodes[1].nx, nodes[1].ny);
    ctx.lineTo(nodes[2].nx, nodes[2].ny);
    ctx.lineTo(nodes[4].nx, nodes[4].ny);
    ctx.lineTo(nodes[3].nx, nodes[3].ny);
    ctx.lineTo(nodes[0].nx, nodes[0].ny);
    ctx.lineTo(nodes[4].nx, nodes[4].ny);
    ctx.stroke();
    for (let n = 0; n < nodes.length; n++) {
      const lit = ragActive && Math.floor(t * 6 + n) % nodes.length === n;
      ctx.fillStyle = lit ? "#FDE047" : ragActive ? "#38BDF8" : "#6EE7B7";
      ctx.fillRect(nodes[n].nx - 2, nodes[n].ny - 2, 4, 4);
    }

    // RAG 激活时的飘浮青蓝知识粒子
    if (ragActive) {
      for (let p = 0; p < 6; p++) {
        const px = x + 18 + ((p * 27 + t * 14) % (w - 36));
        const py = y + 68 - ((t * 22 + p * 13) % 36);
        ctx.fillStyle = p % 2 === 0 ? "#38BDF8" : "#A7F3D0";
        ctx.fillRect(Math.floor(px), Math.floor(py), 3, 3);
      }
    }

    if (room.sublabel) {
      ctx.fillStyle = ragActive ? "#0E526A" : "#3A5058";
      ctx.font = 'bold 8.5px "SF Pro Text", "PingFang SC", sans-serif';
      ctx.textAlign = "center";
      ctx.fillText(ragActive ? "⚡ RAG 检索脉冲同步中…" : room.sublabel, x + w / 2, y + h - 6);
    }
  } else if (room.kind === "meeting") {
    const tx = x + 28;
    const ty = y + 48;
    const tw = w - 56;
    const th = 36;
    for (let i = 0; i < 3; i++) {
      const cx = tx + 16 + i * 46;
      ctx.fillStyle = "#6F5F4F";
      ctx.fillRect(cx, ty - 10, 24, 8);
      ctx.fillStyle = "#917E6A";
      ctx.fillRect(cx + 2, ty - 8, 20, 5);
      ctx.fillStyle = "#6F5F4F";
      ctx.fillRect(cx, ty + th + 2, 24, 8);
      ctx.fillStyle = "#917E6A";
      ctx.fillRect(cx + 2, ty + th + 3, 20, 5);
    }
    ctx.fillStyle = "rgba(50, 36, 22, 0.16)";
    ctx.fillRect(tx + 2, ty + 3, tw, th);
    ctx.fillStyle = "#986E45";
    ctx.fillRect(tx, ty, tw, th);
    ctx.fillStyle = "#CAA070";
    ctx.fillRect(tx + 3, ty + 3, tw - 6, th - 8);
    ctx.fillStyle = "#D8B387";
    ctx.fillRect(tx + 4, ty + 4, tw - 8, 3);
    for (let p = 0; p < 3; p++) {
      const px = tx + 16 + p * 46;
      ctx.fillStyle = "#FFFDF8";
      ctx.fillRect(px, ty + 10, 24, 14);
      ctx.fillStyle = p === 1 ? "#C86634" : "#99A39E";
      ctx.fillRect(px + 3, ty + 13, 16, 2);
      ctx.fillStyle = "#C5BEB0";
      ctx.fillRect(px + 3, ty + 17, 14, 1.5);
      ctx.fillRect(px + 3, ty + 20, 10, 1.5);
    }
  } else if (room.kind === "archive") {
    // 2 组高密 24 家商库档案柜 + 右侧核验盖章台（留出底部宽敞过道供机器人走动翻档！）
    const colors = ["#A85032", "#4B7E7F", "#C48A34", "#557A5B", "#715A87", "#3E5D70"];
    for (let i = 0; i < 2; i++) {
      const bx = x + 12 + i * 64;
      const by = y + 23;
      ctx.fillStyle = "rgba(44, 34, 22, 0.16)";
      ctx.fillRect(bx + 2, by + 35, 56, 3);
      ctx.fillStyle = "#7D5634";
      ctx.fillRect(bx, by, 56, 35);
      ctx.fillStyle = "#9C7046";
      ctx.fillRect(bx + 1, by + 1, 54, 3);
      ctx.fillStyle = "#53361F";
      ctx.fillRect(bx + 3, by + 5, 50, 12);
      ctx.fillRect(bx + 3, by + 20, 50, 12);
      for (let b = 0; b < 8; b++) {
        const isGolden = supplierActive && Math.floor(t * 5 + i * 4) % 8 === b;
        ctx.fillStyle = isGolden ? "#FDE047" : colors[(i * 3 + b) % colors.length];
        ctx.fillRect(bx + 5 + b * 6, by + 6.5, 4.5, 9.5);
        ctx.fillStyle = colors[(i * 2 + b + 2) % colors.length];
        ctx.fillRect(bx + 5 + b * 6, by + 21.5, 4.5, 9.5);
      }
    }

    // 右侧资质核验盖章台（印泥盒 + 合同夹 + 认证小红旗）
    const vx = x + 144;
    const vy = y + 26;
    ctx.fillStyle = "rgba(44, 34, 22, 0.14)";
    ctx.fillRect(vx + 2, vy + 28, 46, 3);
    ctx.fillStyle = "#946A42";
    ctx.fillRect(vx, vy, 46, 28);
    ctx.fillStyle = "#CCA373";
    ctx.fillRect(vx + 2, vy + 2, 42, 22);
    // 资质纸稿 + 红章
    ctx.fillStyle = "#FFFDF8";
    ctx.fillRect(vx + 6, vy + 5, 22, 16);
    ctx.fillStyle = "#A39B8B";
    ctx.fillRect(vx + 9, vy + 8, 14, 1.5);
    ctx.fillRect(vx + 9, vy + 12, 10, 1.5);
    ctx.fillStyle = supplierActive ? "#EF4444" : "#DC2626";
    ctx.fillRect(vx + 20, vy + 14, 5, 5);
    // 红色公章印泥盒
    ctx.fillStyle = "#B91C1C";
    ctx.fillRect(vx + 32, vy + 8, 9, 9);
    ctx.fillStyle = "#FCA5A5";
    ctx.fillRect(vx + 34, vy + 10, 5, 5);

    // 商库激活时的金色核验脉冲粒子
    if (supplierActive) {
      for (let p = 0; p < 5; p++) {
        const px = x + 22 + ((p * 34 + t * 10) % (w - 44));
        const py = y + 60 - ((t * 18 + p * 11) % 30);
        ctx.fillStyle = p % 2 === 0 ? "#F59E0B" : "#34D399";
        ctx.fillRect(Math.floor(px), Math.floor(py), 3, 3);
      }
    }

    if (room.sublabel) {
      ctx.fillStyle = supplierActive ? "#92400E" : "#525C56";
      ctx.font = 'bold 8.5px "SF Pro Text", "PingFang SC", sans-serif';
      ctx.textAlign = "center";
      ctx.fillText(supplierActive ? "✓ 商库税号与资质实时核验中" : room.sublabel, x + w / 2, y + h - 5);
    }
  } else if (room.kind === "cafe") {
    const cx = x + 14;
    const cy = y + 26;
    const cw = w - 28;
    ctx.fillStyle = "rgba(48, 36, 22, 0.16)";
    ctx.fillRect(cx + 2, cy + 26, cw, 4);
    ctx.fillStyle = "#8C613B";
    ctx.fillRect(cx, cy, cw, 26);
    ctx.fillStyle = "#C39567";
    ctx.fillRect(cx + 2, cy + 2, cw - 4, 14);
    for (let sx = cx + 6; sx < cx + cw - 4; sx += 8) {
      ctx.fillStyle = "#754F2D";
      ctx.fillRect(sx, cy + 17, 2, 8);
    }
    // 意式咖啡机 + 袅袅热气
    ctx.fillStyle = "#2E2B29";
    ctx.fillRect(cx + 8, cy - 4, 22, 17);
    ctx.fillStyle = "#524C48";
    ctx.fillRect(cx + 10, cy - 2, 18, 4);
    ctx.fillStyle = "#4ADE80";
    ctx.fillRect(cx + 12, cy + 3, 3, 2);
    const steamY = Math.round(Math.sin(t * 2.4) * 1.5);
    ctx.fillStyle = "rgba(255,255,255,0.72)";
    ctx.fillRect(cx + 16, cy - 10 + steamY, 2, 4);
    ctx.fillRect(cx + 21, cy - 11 - steamY, 2, 4);

    // 3 只瓷杯
    for (let i = 0; i < 3; i++) {
      ctx.fillStyle = "#FFFDF8";
      ctx.fillRect(cx + 42 + i * 20, cy + 5, 9, 7);
      ctx.fillStyle = "#B85A2B";
      ctx.fillRect(cx + 44 + i * 20, cy + 6, 5, 2.5);
    }

    // 彩色小甜点玻璃罩 / 扭蛋零食机
    const gx = cx + cw - 28;
    ctx.fillStyle = "#E87A4F";
    ctx.fillRect(gx, cy + 2, 18, 12);
    ctx.fillStyle = "#E6F4F1";
    ctx.fillRect(gx + 2, cy - 8, 14, 10);
    ctx.fillStyle = "#F59E0B";
    ctx.fillRect(gx + 4, cy - 4, 3, 3);
    ctx.fillStyle = "#34D399";
    ctx.fillRect(gx + 8, cy - 5, 3, 3);
    ctx.fillStyle = "#F472B6";
    ctx.fillRect(gx + 11, cy - 3, 3, 3);
  } else if (room.kind === "lounge") {
    // 温暖角落落地灯
    ctx.fillStyle = "#5A4E3C";
    ctx.fillRect(x + 12, y + 34, 2, 22);
    ctx.fillStyle = "#F7CF79";
    ctx.fillRect(x + 8, y + 26, 10, 9);
    ctx.fillStyle = "rgba(255, 232, 156, 0.24)";
    ctx.fillRect(x + 4, y + 23, 18, 16);

    // 松绿软沙发
    ctx.fillStyle = "rgba(44, 34, 22, 0.14)";
    ctx.fillRect(x + 26, y + 54, w - 58, 4);
    ctx.fillStyle = "#5B7D6F";
    ctx.fillRect(x + 24, y + 28, w - 56, 25);
    ctx.fillStyle = "#7EA394";
    ctx.fillRect(x + 28, y + 36, w - 64, 14);
    ctx.fillStyle = "#668A7B";
    for (let c = 1; c < 4; c++) ctx.fillRect(x + 28 + c * 35, y + 35, 2, 15);
    // 沙发暖橘小抱枕
    ctx.fillStyle = "#E08B53";
    ctx.fillRect(x + 31, y + 38, 10, 9);

    // 右侧旋转像素地球仪
    const glx = x + w - 22;
    const gly = y + 36;
    ctx.fillStyle = "#7A5B36";
    ctx.fillRect(glx - 3, gly + 9, 8, 2);
    ctx.fillRect(glx, gly + 6, 2, 4);
    ctx.fillStyle = "#4EA3D6";
    ctx.fillRect(glx - 4, gly - 3, 10, 9);
    const spin = Math.floor(t * 2) % 6;
    ctx.fillStyle = "#63B877";
    ctx.fillRect(glx - 3 + (spin % 4), gly - 1, 4, 3);
    ctx.fillRect(glx - 1 + ((spin + 2) % 3), gly + 2, 3, 2);

    // 研学沙盘木茶几 + 自动巡游的迷你研学大巴！
    const stX = x + 46;
    const stY = y + 68;
    const stW = w - 92;
    ctx.fillStyle = "#A4784D";
    ctx.fillRect(stX, stY, stW, 26);
    ctx.fillStyle = "#D7E6C8";
    ctx.fillRect(stX + 4, stY + 4, stW - 8, 18);
    // 沙盘绿地、湖泊与环形公路
    ctx.fillStyle = "#83B091";
    ctx.fillRect(stX + 10, stY + 7, 22, 8);
    ctx.fillStyle = "#79BEDB";
    ctx.fillRect(stX + stW - 34, stY + 8, 22, 10);
    ctx.strokeStyle = "#8C8474";
    ctx.lineWidth = 2;
    ctx.strokeRect(stX + 8, stY + 6, stW - 16, 14);
    // 沿沙盘公路行驶的黄色小研学大巴
    const loopT = (t * 0.25) % 1;
    const innerW = stW - 22;
    const busX =
      loopT < 0.5
        ? stX + 9 + (loopT / 0.5) * innerW
        : stX + 9 + ((1 - loopT) / 0.5) * innerW;
    const busY = loopT < 0.5 ? stY + 5 : stY + 17;
    ctx.fillStyle = "#F59E0B";
    ctx.fillRect(Math.round(busX), busY, 8, 4);
    ctx.fillStyle = "#E0F2FE";
    ctx.fillRect(Math.round(busX) + 1, busY + 1, 6, 1.5);
  } else if (room.kind === "showcase") {
    // 顶部彩色小三角彩旗装饰
    const flagColors = ["#E8963F", "#34D399", "#38BDF8", "#F472B6", "#FDE047"];
    for (let f = 0; f < 9; f++) {
      ctx.fillStyle = flagColors[f % flagColors.length];
      ctx.fillRect(x + 14 + f * 21, y + 20, 7, 3);
      ctx.fillRect(x + 16 + f * 21, y + 23, 3, 2);
    }

    const titles = ["方案", "手册", "预算"];
    for (let i = 0; i < 3; i++) {
      const fx = x + 15 + i * 56;
      const fy = y + 29;
      ctx.fillStyle = "rgba(44, 34, 22, 0.14)";
      ctx.fillRect(fx + 2, fy + 38, 46, 3);
      ctx.fillStyle = hasArtifacts ? "#C9852B" : "#8F877A";
      ctx.fillRect(fx, fy, 46, 38);
      ctx.fillStyle = "#FFFDF8";
      ctx.fillRect(fx + 3, fy + 3, 40, 32);
      ctx.fillStyle = i === 0 ? "#B85A2B" : i === 1 ? "#7E6494" : "#10B981";
      ctx.fillRect(fx + 6, fy + 6, 34, 6);
      ctx.fillStyle = "#CFC7B8";
      ctx.fillRect(fx + 6, fy + 15, 26, 2);
      ctx.fillRect(fx + 6, fy + 20, 20, 2);
      ctx.fillStyle = "#52524E";
      ctx.font = 'bold 8.5px "SF Pro Text", "PingFang SC", sans-serif';
      ctx.textAlign = "center";
      ctx.fillText(titles[i], fx + 23, fy + 30);
    }

    // 右侧小金杯摆台
    const trX = x + w - 24;
    const trY = y + 40;
    ctx.fillStyle = "#6E553A";
    ctx.fillRect(trX - 2, trY + 14, 14, 10);
    ctx.fillStyle = hasArtifacts ? "#F5B841" : "#B5AEA0";
    ctx.fillRect(trX + 1, trY + 4, 8, 6);
    ctx.fillRect(trX + 4, trY + 10, 2, 3);
    ctx.fillRect(trX + 2, trY + 12, 6, 2);
  } else if (room.kind === "review") {
    const dx = x + 26;
    const dy = y + 36;
    const dw = w - 52;
    ctx.fillStyle = "rgba(48, 36, 22, 0.16)";
    ctx.fillRect(dx + 2, dy + 26, dw, 4);
    ctx.fillStyle = "#966D44";
    ctx.fillRect(dx, dy, dw, 26);
    ctx.fillStyle = "#CAA070";
    ctx.fillRect(dx + 2, dy + 2, dw - 4, 19);
    ctx.fillStyle = "#26302D";
    ctx.fillRect(dx + 14, dy - 6, 36, 19);
    ctx.fillStyle = "#1E3A34";
    ctx.fillRect(dx + 16, dy - 4, 32, 13);
    ctx.fillStyle = "#6FE3B0";
    ctx.fillRect(dx + 19, dy - 1, 22, 2);
    ctx.fillStyle = "#F3B659";
    ctx.fillRect(dx + 19, dy + 3, 16, 2);
    ctx.fillStyle = "#FFFDF8";
    ctx.fillRect(dx + 68, dy + 4, 30, 15);
    ctx.fillStyle = "#C9C0B1";
    ctx.fillRect(dx + 72, dy + 8, 16, 2);
    ctx.fillRect(dx + 72, dy + 12, 12, 2);
    ctx.fillStyle = "#DC2626";
    ctx.fillRect(dx + 90, dy + 12, 5, 5);
  }
}

/** 16-bit 橘猫吉祥物「团子」（走廊巡逻、打盹冒 zZz、点击跳跃卖萌！） */
function drawStudioCat(
  ctx: CanvasRenderingContext2D,
  cat: StudioCatRuntime,
  t: number,
  isHovered: boolean
) {
  const hop =
    cat.mode === "play"
      ? -Math.abs(Math.sin(t * 14)) * 6
      : cat.mode === "walk"
      ? -Math.abs(Math.sin(cat.walkPhase)) * 1.5
      : 0;
  const x = Math.round(cat.x);
  const y = Math.round(cat.y + hop);

  // 像素接触投影
  ctx.fillStyle = "rgba(32, 26, 18, 0.22)";
  ctx.fillRect(x - 7, Math.round(cat.y) + 5, 14, 3);

  if (isHovered) {
    ctx.strokeStyle = "#F59E0B";
    ctx.lineWidth = 1.5;
    ctx.strokeRect(x - 10, Math.round(cat.y) + 3, 20, 6);
  }

  const dir = cat.facing === "right" ? 1 : -1;

  if (cat.mode === "nap") {
    // 蜷缩成团的小橘猫
    ctx.fillStyle = "#D9822B";
    ctx.fillRect(x - 7, y - 2, 14, 7);
    ctx.fillStyle = "#F5B869";
    ctx.fillRect(x - 5, y - 1, 10, 5);
    ctx.fillStyle = "#B5621E";
    ctx.fillRect(x - 2, y - 2, 2, 4);
    ctx.fillRect(x + 2, y - 2, 2, 4);
    // 小耳朵
    ctx.fillStyle = "#D9822B";
    ctx.fillRect(x - 6, y - 4, 2, 2);
    ctx.fillRect(x - 2, y - 4, 2, 2);
    // 漂浮 zZz
    const zOffset = Math.floor((t * 3) % 5);
    ctx.fillStyle = "#4B6359";
    ctx.font = 'bold 8px ui-monospace, monospace';
    ctx.textAlign = "center";
    ctx.fillText("zZ", x + 7, y - 7 - zOffset);
  } else {
    // 摇摆猫尾
    const tailWag = Math.round(Math.sin(t * 7) * 2);
    ctx.fillStyle = "#C97222";
    ctx.fillRect(x - dir * 8, y - 5 + tailWag, 3, 5);
    ctx.fillRect(x - dir * 9, y - 7 + tailWag, 2, 3);

    // 小短腿
    const paw = cat.mode === "walk" ? Math.round(Math.sin(cat.walkPhase) * 1.5) : 0;
    ctx.fillStyle = "#FFF7EC";
    ctx.fillRect(x - 5, y + 3 + paw, 2, 3);
    ctx.fillRect(x + 2, y + 3 - paw, 2, 3);

    // 橘白身体 + 虎斑条纹
    ctx.fillStyle = "#D9822B";
    ctx.fillRect(x - 6, y - 3, 12, 7);
    ctx.fillStyle = "#F5B869";
    ctx.fillRect(x - 5, y - 2, 10, 4);
    ctx.fillStyle = "#B5621E";
    ctx.fillRect(x - 2, y - 3, 2, 3);
    ctx.fillRect(x + 1, y - 3, 2, 3);

    // 萌猫头 + 三角耳 + 小眼睛
    const hx = x + dir * 4;
    ctx.fillStyle = "#E8953E";
    ctx.fillRect(hx - 4, y - 7, 8, 6);
    ctx.fillRect(hx - 4, y - 9, 2, 2);
    ctx.fillRect(hx + 2, y - 9, 2, 2);
    ctx.fillStyle = "#222625";
    ctx.fillRect(hx + (dir > 0 ? 1 : -3), y - 5, 1.5, 1.5);
    ctx.fillStyle = "#F472B6";
    ctx.fillRect(hx + (dir > 0 ? 3 : -4), y - 3.5, 1.5, 1);

    if (cat.mode === "play") {
      ctx.fillStyle = "#F43F5E";
      ctx.fillRect(x - 1, y - 15, 2, 2);
      ctx.fillRect(x + 2, y - 15, 2, 2);
      ctx.fillRect(x, y - 13, 3, 2);
    }
  }
}

/** 16-bit 像素机器人（支持丰富微动作、RAG 激光扫描、商库翻档特效与手持道具！） */
function drawPixelAgent(
  ctx: CanvasRenderingContext2D,
  agent: StudioAgentRuntime,
  t: number,
  isSelected: boolean,
  isHovered: boolean
) {
  let bob = Math.sin(t * 2.6 + agent.walkPhase) * 0.7;
  if (agent.state === "moving") {
    bob = Math.abs(Math.sin(agent.walkPhase)) * -2.8;
  } else if (agent.microAction === "jump_joy") {
    bob = -Math.abs(Math.sin(t * 11)) * 6.5;
  } else if (agent.microAction === "typing") {
    bob = Math.sin(t * 14 + agent.walkPhase) * 0.5;
  }

  const x = Math.round(agent.x);
  const y = Math.round(agent.y + bob);

  // 像素接触投影
  ctx.fillStyle = "rgba(32, 26, 18, 0.24)";
  ctx.fillRect(x - 8, Math.round(agent.y) + 10, 16, 3);
  ctx.fillRect(x - 6, Math.round(agent.y) + 9, 12, 5);

  // 选中 / 悬停外框光圈
  if (isSelected || isHovered) {
    ctx.strokeStyle = isSelected ? "#E8963F" : "rgba(232, 163, 77, 0.78)";
    ctx.lineWidth = 1.8;
    ctx.strokeRect(x - 13, Math.round(agent.y) + 8, 26, 7);
  }

  // RAG 扫描时向上发射青蓝激光数据束！
  if (agent.state !== "moving" && agent.microAction === "scan_rag") {
    ctx.save();
    ctx.strokeStyle = "rgba(56, 189, 248, 0.75)";
    ctx.lineWidth = 1.6;
    ctx.setLineDash([3, 3]);
    ctx.lineDashOffset = -t * 24;
    ctx.beginPath();
    ctx.moveTo(x - 4, y - 14);
    ctx.lineTo(x - 10, y - 34);
    ctx.moveTo(x + 4, y - 14);
    ctx.lineTo(x + 10, y - 34);
    ctx.stroke();
    ctx.restore();
    // 扫描光波点
    const dotY = y - 18 - ((t * 28) % 16);
    ctx.fillStyle = "#7DD3FC";
    ctx.fillRect(x - 2, Math.round(dotY), 4, 2);
  }

  // 双脚交替行走
  const legStep = agent.state === "moving" ? Math.round(Math.sin(agent.walkPhase) * 2.5) : 0;
  ctx.fillStyle = "#242A28";
  ctx.fillRect(x - 6, y + 6 + legStep, 4, 5);
  ctx.fillRect(x + 2, y + 6 - legStep, 4, 5);

  // 左右手臂（根据微动作做伸懒腰 / 挥手 / 快速打字 / 举杯 / 翻档）
  const armSwing = agent.state === "moving" ? Math.round(Math.sin(agent.walkPhase) * 2) : 0;
  const typingTap =
    agent.state !== "moving" && agent.microAction === "typing"
      ? Math.round(Math.sin(t * 22 + agent.walkPhase) * 1.5)
      : 0;
  const isStretch = agent.state !== "moving" && (agent.microAction === "stretch" || agent.microAction === "jump_joy");
  const isWave = agent.state !== "moving" && agent.microAction === "wave";

  // 左臂
  ctx.fillStyle = "#222625";
  if (isStretch) {
    ctx.fillRect(x - 12, y - 10, 3, 7);
    ctx.fillStyle = agent.accentColor;
    ctx.fillRect(x - 11, y - 9, 2, 5);
  } else {
    ctx.fillRect(x - 11, y - 2 - armSwing + typingTap, 3, 7);
    ctx.fillStyle = agent.accentColor;
    ctx.fillRect(x - 10, y - 1 - armSwing + typingTap, 2, 5);
  }

  // 右臂
  ctx.fillStyle = "#222625";
  if (isStretch) {
    ctx.fillRect(x + 9, y - 10, 3, 7);
    ctx.fillStyle = agent.accentColor;
    ctx.fillRect(x + 9, y - 9, 2, 5);
  } else if (isWave) {
    const waveX = Math.round(Math.sin(t * 14) * 2);
    ctx.fillRect(x + 8 + waveX, y - 10, 3, 7);
    ctx.fillStyle = agent.accentColor;
    ctx.fillRect(x + 8 + waveX, y - 9, 2, 5);
  } else {
    ctx.fillRect(x + 8, y - 2 + armSwing - typingTap, 3, 7);
    ctx.fillStyle = agent.accentColor;
    ctx.fillRect(x + 8, y - 1 + armSwing - typingTap, 2, 5);
  }

  // 机身躯干
  ctx.fillStyle = "#222625";
  ctx.fillRect(x - 8, y - 4, 16, 11);
  ctx.fillStyle = agent.bodyColor;
  ctx.fillRect(x - 7, y - 3, 14, 9);
  ctx.fillStyle = agent.accentColor;
  ctx.fillRect(x - 4, y - 1, 8, 5);
  ctx.fillStyle =
    agent.microAction === "scan_rag"
      ? "#38BDF8"
      : agent.microAction === "flip_archive" || agent.state === "handoff"
      ? "#F59E0B"
      : "#34D399";
  ctx.fillRect(x - 1, y, 2, 2);

  // 大圆方头 + 左右耳钮
  ctx.fillStyle = "#222625";
  ctx.fillRect(x - 10, y - 18, 20, 14);
  ctx.fillRect(x - 9, y - 19, 18, 16);
  ctx.fillStyle = agent.accentColor;
  ctx.fillRect(x - 12, y - 14, 2, 6);
  ctx.fillRect(x + 10, y - 14, 2, 6);
  ctx.fillStyle = agent.bodyColor;
  ctx.fillRect(x - 9, y - 18, 18, 13);
  ctx.fillStyle = "rgba(255,255,255,0.28)";
  ctx.fillRect(x - 7, y - 18, 14, 2);

  // 面罩屏 + 随微动作变化的生动像素表情！
  ctx.fillStyle = "#1E2625";
  ctx.fillRect(x - 7, y - 15, 14, 8);
  const blink = Math.floor(t * 0.65 + agent.x) % 10 === 0 && t % 1 < 0.12;
  if (agent.state !== "moving" && agent.microAction === "scan_rag") {
    // 青蓝来回激光扫描条
    const scanBarX = x - 6 + Math.round(((Math.sin(t * 12) + 1) / 2) * 8);
    ctx.fillStyle = "#38BDF8";
    ctx.fillRect(scanBarX, y - 13, 4, 4);
    ctx.fillStyle = "#BAE6FD";
    ctx.fillRect(x - 6, y - 11, 12, 1);
  } else if (agent.state !== "moving" && (agent.microAction === "jump_joy" || agent.microAction === "stretch")) {
    // 开心 ^ ^ 笑眼
    ctx.fillStyle = "#FDE047";
    ctx.fillRect(x - 5, y - 12, 3, 1);
    ctx.fillRect(x - 4, y - 13, 1, 1);
    ctx.fillRect(x + 2, y - 12, 3, 1);
    ctx.fillRect(x + 3, y - 13, 1, 1);
  } else if (blink) {
    ctx.fillStyle = agent.visorColor;
    ctx.fillRect(x - 5, y - 11, 3, 1);
    ctx.fillRect(x + 2, y - 11, 3, 1);
  } else {
    ctx.fillStyle = agent.visorColor;
    ctx.fillRect(x - 5, y - 13, 3, 4);
    ctx.fillRect(x + 2, y - 13, 3, 4);
  }

  // 头顶精致配饰
  if (agent.accessory === "antenna") {
    ctx.fillStyle = "#222625";
    ctx.fillRect(x - 1, y - 23, 2, 4);
    ctx.fillStyle = agent.microAction === "scan_rag" ? "#38BDF8" : "#72D6A8";
    ctx.fillRect(x - 2, y - 25, 4, 2);
  } else if (agent.accessory === "crown") {
    ctx.fillStyle = "#F5B841";
    ctx.fillRect(x - 5, y - 22, 10, 3);
    ctx.fillRect(x - 5, y - 24, 2, 2);
    ctx.fillRect(x - 1, y - 24, 2, 2);
    ctx.fillRect(x + 3, y - 24, 2, 2);
  } else if (agent.accessory === "headphones") {
    ctx.fillStyle = "#E8963F";
    ctx.fillRect(x - 9, y - 20, 18, 2);
  } else if (agent.accessory === "beret") {
    ctx.fillStyle = agent.accentColor;
    ctx.fillRect(x - 7, y - 21, 14, 3);
  } else if (agent.accessory === "badge") {
    ctx.fillStyle = "#34D399";
    ctx.fillRect(x - 2, y - 22, 4, 3);
  }

  // 手持像素道具（咖啡杯 / 方案稿 / RAG 知识芯片 / 供应商档案夹 / 核验印章）
  const effectiveItem =
    agent.state !== "moving" && agent.microAction === "sip_coffee"
      ? "coffee"
      : agent.state !== "moving" && agent.microAction === "flip_archive"
      ? "supplier_folder"
      : agent.carriedItem;

  if (effectiveItem !== "none") {
    const ix = x + 10;
    const iy = y - 3 + armSwing;
    if (effectiveItem === "coffee") {
      ctx.fillStyle = "#FFFDF8";
      ctx.fillRect(ix, iy, 6, 6);
      ctx.fillStyle = "#8C4D27";
      ctx.fillRect(ix + 1, iy + 1, 4, 2);
      const st = Math.round(Math.sin(t * 5) * 1);
      ctx.fillStyle = "rgba(255,255,255,0.8)";
      ctx.fillRect(ix + 2, iy - 3 + st, 1.5, 2.5);
    } else if (effectiveItem === "rag_chip") {
      ctx.fillStyle = "#0284C7";
      ctx.fillRect(ix, iy - 1, 7, 7);
      ctx.fillStyle = "#7DD3FC";
      ctx.fillRect(ix + 1.5, iy + 0.5, 4, 4);
      ctx.fillStyle = "#FFFFFF";
      ctx.fillRect(ix + 3, iy + 2, 1.5, 1.5);
    } else if (effectiveItem === "supplier_folder") {
      ctx.fillStyle = "#B45309";
      ctx.fillRect(ix, iy - 1, 8, 7);
      ctx.fillStyle = "#FCD34D";
      ctx.fillRect(ix + 1, iy + 1, 6, 4);
      ctx.fillStyle = "#34D399";
      ctx.fillRect(ix + 5, iy + 2, 2, 2);
    } else if (effectiveItem === "doc") {
      ctx.fillStyle = "#FFFDF8";
      ctx.fillRect(ix, iy - 1, 6, 8);
      ctx.fillStyle = "#C86634";
      ctx.fillRect(ix + 1, iy + 1, 4, 1.5);
      ctx.fillStyle = "#9CA3AF";
      ctx.fillRect(ix + 1, iy + 4, 3, 1);
    } else if (effectiveItem === "stamp") {
      ctx.fillStyle = "#B91C1C";
      ctx.fillRect(ix + 1, iy - 2, 4, 4);
      ctx.fillStyle = "#F59E0B";
      ctx.fillRect(ix, iy + 2, 6, 3);
    }
  }

  // 头顶微情绪像素小特效（灵感灯泡 / 雀跃星星 / 翻档绿勾）
  if (agent.state !== "moving") {
    if (agent.microAction === "thinking") {
      const glow = Math.floor(t * 4) % 2 === 0;
      ctx.fillStyle = glow ? "#FDE047" : "#F59E0B";
      ctx.fillRect(x + 9, y - 27, 4, 4);
      ctx.fillStyle = "#92400E";
      ctx.fillRect(x + 10, y - 23, 2, 2);
    } else if (agent.microAction === "jump_joy") {
      ctx.fillStyle = "#FDE047";
      ctx.fillRect(x - 13, y - 24, 3, 1);
      ctx.fillRect(x - 12, y - 25, 1, 3);
      ctx.fillRect(x + 11, y - 26, 3, 1);
      ctx.fillRect(x + 12, y - 27, 1, 3);
    } else if (agent.microAction === "flip_archive") {
      const sp = Math.round(Math.sin(t * 8) * 1.5);
      ctx.fillStyle = "#34D399";
      ctx.fillRect(x + 11, y - 21 + sp, 2, 2);
      ctx.fillRect(x + 13, y - 23 + sp, 2, 2);
      ctx.fillRect(x + 9, y - 22 + sp, 2, 2);
    }
  }

  // 悬停或选中时显示名签
  if (isSelected || isHovered) {
    ctx.font = 'bold 9.5px "SF Pro Text", "PingFang SC", sans-serif';
    ctx.textAlign = "center";
    ctx.textBaseline = "top";
    const nameW = Math.ceil(ctx.measureText(agent.name).width) + 10;
    ctx.fillStyle = isSelected ? "#B85A2B" : "#1F2E28";
    ctx.fillRect(Math.round(x - nameW / 2), Math.round(agent.y) + 15, nameW, 14);
    ctx.strokeStyle = "#F5D7A4";
    ctx.lineWidth = 1;
    ctx.strokeRect(Math.round(x - nameW / 2), Math.round(agent.y) + 15, nameW, 14);
    ctx.fillStyle = "#FFFDF8";
    ctx.fillText(agent.name, x, Math.round(agent.y) + 17.5);
  }
}

function drawSpeechBubble(ctx: CanvasRenderingContext2D, x: number, y: number, text: string) {
  if (!text) return;
  ctx.font = '600 10px "SF Pro Text", "PingFang SC", sans-serif';
  const padX = 8;
  const bw = Math.min(230, Math.ceil(ctx.measureText(text).width) + padX * 2);
  const bh = 21;
  const bx = Math.max(12, Math.min(WORLD_W - bw - 12, Math.round(x - bw / 2)));
  const by = Math.max(8, Math.round(y - 46));

  ctx.fillStyle = "rgba(25, 36, 31, 0.22)";
  ctx.fillRect(bx + 2, by + 2, bw, bh);
  ctx.fillStyle = "#FFFEFA";
  ctx.fillRect(bx, by, bw, bh);
  ctx.strokeStyle = "#2E3F38";
  ctx.lineWidth = 1.5;
  ctx.strokeRect(bx, by, bw, bh);

  const tipX = Math.max(bx + 8, Math.min(bx + bw - 8, Math.round(x)));
  ctx.fillStyle = "#FFFEFA";
  ctx.fillRect(tipX - 3, by + bh - 1, 6, 2);
  ctx.fillRect(tipX - 2, by + bh + 1, 4, 2);
  ctx.fillStyle = "#2E3F38";
  ctx.fillRect(tipX - 4, by + bh, 1, 2);
  ctx.fillRect(tipX + 3, by + bh, 1, 2);
  ctx.fillRect(tipX - 2, by + bh + 2, 4, 1);

  ctx.fillStyle = "#1E2421";
  ctx.textAlign = "left";
  ctx.textBaseline = "middle";
  ctx.fillText(text, bx + padX, by + bh / 2 + 0.5, bw - padX * 2);
}

function drawHandoffBadge(
  ctx: CanvasRenderingContext2D,
  from: StudioAgentRuntime,
  to: StudioAgentRuntime,
  label: string,
  t: number
) {
  const isPair = from.id !== to.id;
  if (isPair) {
    ctx.save();
    ctx.strokeStyle = "#E8963F";
    ctx.lineWidth = 2;
    ctx.setLineDash([4, 4]);
    ctx.lineDashOffset = -t * 22;
    ctx.beginPath();
    ctx.moveTo(from.x, from.y - 6);
    ctx.lineTo(to.x, to.y - 6);
    ctx.stroke();
    ctx.restore();
  }

  const mx = isPair ? (from.x + to.x) / 2 : from.x;
  const my = isPair ? Math.min(from.y, to.y) - 20 : from.y + 18;
  ctx.font = 'bold 10px "SF Pro Text", "PingFang SC", sans-serif';
  const tw = Math.ceil(ctx.measureText(label).width) + 14;
  const bx = Math.max(12, Math.min(WORLD_W - tw - 12, Math.round(mx - tw / 2)));
  const by = Math.max(10, Math.min(WORLD_H - 40, Math.round(my)));

  ctx.fillStyle = "rgba(18, 28, 24, 0.25)";
  ctx.fillRect(bx + 2, by + 2, tw, 19);
  ctx.fillStyle = "#21322B";
  ctx.fillRect(bx, by, tw, 19);
  ctx.strokeStyle = "#628676";
  ctx.lineWidth = 1.2;
  ctx.strokeRect(bx, by, tw, 19);
  ctx.fillStyle = "#F7FBF8";
  ctx.textAlign = "center";
  ctx.textBaseline = "middle";
  ctx.fillText(label, bx + tw / 2, by + 10);
}

// ==================== 主弹窗组件 ====================

export function DigitalStudioModal({
  open,
  onClose,
  workBuddyCount,
  workBuddyActiveJobs,
  isBusy,
  onJumpToStep,
}: DigitalStudioModalProps) {
  const project = useProjectStore((s) => s.getCurrentProject());

  const [cameraMode, setCameraMode] = useState<CameraMode>("overview");
  const [cameraMenuOpen, setCameraMenuOpen] = useState(false);
  const [running, setRunning] = useState(true);
  const [elapsedSec, setElapsedSec] = useState(0);
  const [roundNo, setRoundNo] = useState(1);
  const [activeEventLog, setActiveEventLog] = useState("工坊实时连接中，8 位数字专员与橘猫「团子」协同就位...");
  const [selectedAgentId, setSelectedAgentId] = useState<string | null>(null);
  const [isPointerHover, setIsPointerHover] = useState(false);
  const [, setUiPulse] = useState(0);

  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const containerRef = useRef<HTMLDivElement | null>(null);
  const hoveredAgentIdRef = useRef<string | null>(null);
  const hoveredRoomIdRef = useRef<string | null>(null);
  const hoveredCatRef = useRef<boolean>(false);

  const liveRef = useRef({
    project,
    workBuddyCount,
    workBuddyActiveJobs,
    isBusy,
    running,
    cameraMode,
    selectedAgentId,
  });
  liveRef.current = {
    project,
    workBuddyCount,
    workBuddyActiveJobs,
    isBusy,
    running,
    cameraMode,
    selectedAgentId,
  };

  const choreographies = useMemo(
    () =>
      buildProjectChoreographies({
        project,
        workBuddyCount,
        workBuddyActiveJobs,
        isBusy,
      }),
    [project, workBuddyCount, workBuddyActiveJobs, isBusy]
  );
  const choreoRef = useRef<HandoffChoreography[]>(choreographies);
  choreoRef.current = choreographies;

  const agentsRef = useRef<StudioAgentRuntime[]>(createInitialAgents());
  const catRef = useRef<StudioCatRuntime>(createInitialStudioCat());
  const camRef = useRef({ x: WORLD_W / 2, y: WORLD_H / 2, zoom: 1 });
  const userPanRef = useRef({ dx: 0, dy: 0, zoomOffset: 1 });
  const dragRef = useRef<{
    active: boolean;
    sx: number;
    sy: number;
    ox: number;
    oy: number;
    moved: number;
  }>({
    active: false,
    sx: 0,
    sy: 0,
    ox: 0,
    oy: 0,
    moved: 0,
  });

  // 供外部按钮直接切到 RAG 或供应商库场景的触发器 ref
  const jumpChoreoRef = useRef<((focusRoom: "rag_server" | "suppliers_archive") => void) | null>(null);

  /** 给任意小机器人派发即时互动任务（查 RAG / 查商库 / 喝咖啡 / 沙盘 / 打招呼） */
  const dispatchAgentErrand = useCallback(
    (
      agent: StudioAgentRuntime,
      kind: "rag" | "supplier" | "cafe" | "lounge" | "wave"
    ) => {
      if (kind === "wave") {
        const quip = agent.quips[Math.floor(Math.random() * agent.quips.length)] || "你好呀！随时待命~";
        agent.microAction = Math.random() > 0.45 ? "jump_joy" : "wave";
        agent.microTimer = 2.8;
        agent.bubbleText = quip;
        agent.bubbleTimer = 3.0;
        setActiveEventLog(`👋 「${agent.name}」向你挥手：${quip}`);
        setUiPulse((p) => p + 1);
        return;
      }

      const targetRoomId =
        kind === "rag"
          ? "rag_server"
          : kind === "supplier"
          ? "suppliers_archive"
          : kind === "cafe"
          ? "cafe"
          : "lounge";
      const room = ROOM_BY_ID[targetRoomId];
      if (!room) return;
      const spot =
        room.roamSpots[Math.floor(Math.random() * room.roamSpots.length)] || room.seatPos;
      const sayMap = {
        rag: "立刻去智学 RAG 扫描蓝本词条！",
        supplier: "马上进 24 家商库核查资质报价！",
        cafe: "收到！去茶歇吧接杯热拿铁~",
        lounge: "去窗边沙盘区看看研学路线！",
      };
      const actSayMap = {
        rag: "正在扫描 27 份蓝本与 44 百科…",
        supplier: "核验 24 家真实商库税号与合同…",
        cafe: "现磨拿铁真香，充好电继续干！",
        lounge: "沙盘路线通顺，大巴车程刚好~",
      };

      agent.errand = {
        kind,
        targetRoomId,
        phase: "going",
        timer: 3.8,
        say: actSayMap[kind],
      };
      agent.path = buildCorridorPath({ x: agent.x, y: agent.y }, null, spot, targetRoomId);
      agent.state = "moving";
      agent.microAction = "roaming";
      agent.bubbleText = sayMap[kind];
      agent.bubbleTimer = 2.4;
      setActiveEventLog(`🎯 已派发「${agent.name}」前往「${room.label}」执行互动任务`);
      setUiPulse((p) => p + 1);
    },
    []
  );

  useEffect(() => {
    if (!open) return;
    const prev = document.body.style.overflow;
    document.body.style.overflow = "hidden";
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        if (cameraMenuOpen) setCameraMenuOpen(false);
        else onClose();
      }
    };
    window.addEventListener("keydown", onKey);
    return () => {
      document.body.style.overflow = prev;
      window.removeEventListener("keydown", onKey);
    };
  }, [open, onClose, cameraMenuOpen]);

  useEffect(() => {
    if (!open || !running) return;
    const id = window.setInterval(() => {
      setElapsedSec((s) => s + 1);
      setUiPulse((p) => p + 1);
    }, 1000);
    return () => window.clearInterval(id);
  }, [open, running]);

  useEffect(() => {
    if (!open) return;
    const canvas = canvasRef.current;
    if (!canvas) return;
    const ctx = canvas.getContext("2d");
    if (!ctx) return;

    agentsRef.current = createInitialAgents();
    catRef.current = createInitialStudioCat();
    let catNodeId = "c_top_r";
    catRef.current.x = CAT_CORRIDOR_GRAPH[catNodeId].x;
    catRef.current.y = CAT_CORRIDOR_GRAPH[catNodeId].y;
    catRef.current.targetX = CAT_CORRIDOR_GRAPH["c_top_m"].x;
    catRef.current.targetY = CAT_CORRIDOR_GRAPH["c_top_m"].y;
    let catTargetNodeId = "c_top_m";

    const stepIdx = Math.max(
      0,
      choreoRef.current.findIndex((c) => c.stepId >= liveRef.current.project.currentStep)
    );
    let currentIdx = stepIdx;
    let phase: "dispatch" | "talking" | "returning" = "dispatch";
    let phaseElapsed = 0;
    let activeChoreo = choreoRef.current[currentIdx] || choreoRef.current[0];

    const startHandoff = (choreo: HandoffChoreography) => {
      activeChoreo = choreo;
      setActiveEventLog(choreo.eventLog);
      const agents = agentsRef.current;
      const isSolo = choreo.kind === "solo_room" || choreo.fromAgentId === choreo.toAgentId;
      const fromAg = agents.find((a) => a.id === choreo.fromAgentId);
      const toAg = agents.find((a) => a.id === choreo.toAgentId);

      // 清理主线主角身上的旧支线，避免冲突
      if (fromAg) {
        fromAg.errand = null;
        const targetPt = isSolo
          ? choreo.meetingPoint
          : { x: choreo.meetingPoint.x - 16, y: choreo.meetingPoint.y };
        fromAg.path = buildCorridorPath(
          { x: fromAg.x, y: fromAg.y },
          null,
          targetPt,
          choreo.focusRoomId || null,
          choreo.meetingNode
        );
        fromAg.state = "moving";
        fromAg.microAction = "roaming";
        fromAg.taskLabel = choreo.badgeText;
        fromAg.bubbleText =
          choreo.focusRoomId === "rag_server"
            ? "前往 RAG 智库检索…"
            : choreo.focusRoomId === "suppliers_archive"
            ? "前往 24 家商库查档…"
            : "前往交接中…";
        fromAg.bubbleTimer = 5;
      }

      if (!isSolo && toAg) {
        toAg.errand = null;
        const rightSpot = { x: choreo.meetingPoint.x + 16, y: choreo.meetingPoint.y };
        toAg.path = buildCorridorPath(
          { x: toAg.x, y: toAg.y },
          null,
          rightSpot,
          choreo.focusRoomId || null,
          choreo.meetingNode
        );
        toAg.state = "moving";
        toAg.microAction = "roaming";
        toAg.taskLabel = choreo.badgeText;
        toAg.bubbleText = "";
        toAg.bubbleTimer = 0;
      }

      phase = "dispatch";
      phaseElapsed = 0;
    };

    jumpChoreoRef.current = (focusRoom: "rag_server" | "suppliers_archive") => {
      const list = choreoRef.current;
      const indices = list
        .map((c, idx) => (c.focusRoomId === focusRoom ? idx : -1))
        .filter((i) => i >= 0);
      if (indices.length === 0) return;
      const nextIdx = indices.find((i) => i > currentIdx) ?? indices[0];
      currentIdx = nextIdx;
      startHandoff(list[currentIdx]);
      setCameraMode("handoff");
      setRunning(true);
    };

    startHandoff(activeChoreo);

    let rafId = 0;
    let lastTs = performance.now();
    let simTime = 0;

    const tick = (now: number) => {
      rafId = requestAnimationFrame(tick);
      if (document.hidden) {
        lastTs = now;
        return;
      }

      const dt = Math.min(0.05, (now - lastTs) / 1000);
      lastTs = now;

      const {
        running: isRun,
        cameraMode: camMode,
        selectedAgentId: selId,
        project: curProj,
        workBuddyCount: wbCount,
      } = liveRef.current;

      const agents = agentsRef.current;
      const cat = catRef.current;

      if (isRun) {
        simTime += dt;
        phaseElapsed += dt;

        const speed = 108;
        const isSoloChoreo =
          activeChoreo.kind === "solo_room" || activeChoreo.fromAgentId === activeChoreo.toAgentId;
        const mainIds = new Set<string>([activeChoreo.fromAgentId, activeChoreo.toAgentId]);

        // 1. 更新所有小机器人的路径移动与气泡倒计时
        for (const ag of agents) {
          if (ag.path.length > 0) {
            const target = ag.path[0];
            const dx = target.x - ag.x;
            const dy = target.y - ag.y;
            const dist = Math.hypot(dx, dy);
            const curSpeed = ag.errand || mainIds.has(ag.id) ? speed : 68; // 室内漫步更悠闲自然
            if (dist <= curSpeed * dt + 1) {
              ag.x = target.x;
              ag.y = target.y;
              ag.path.shift();
            } else {
              ag.x += (dx / dist) * curSpeed * dt;
              ag.y += (dy / dist) * curSpeed * dt;
              ag.walkPhase += dt * (curSpeed > 80 ? 13 : 9.5);
              if (Math.abs(dx) > Math.abs(dy)) ag.facing = dx > 0 ? "right" : "left";
              else ag.facing = dy > 0 ? "down" : "up";
            }
          }

          if (!mainIds.has(ag.id) && ag.bubbleTimer > 0) {
            ag.bubbleTimer -= dt;
            if (ag.bubbleTimer <= 0) {
              ag.bubbleText = "";
              ag.bubbleTimer = 0;
            }
          }
        }

        // 2. 主线协作剧本状态机（完美支持双人交接 + 单人进入 RAG / 供应商实库互动！）
        const fromAg = agents.find((a) => a.id === activeChoreo.fromAgentId);
        const toAg = agents.find((a) => a.id === activeChoreo.toAgentId);

        if (
          phase === "dispatch" &&
          fromAg &&
          (isSoloChoreo ? fromAg.path.length === 0 : toAg && fromAg.path.length === 0 && toAg.path.length === 0)
        ) {
          phase = "talking";
          phaseElapsed = 0;
          fromAg.state = "handoff";
          fromAg.microAction = activeChoreo.fromAction || "wave";
          fromAg.bubbleText = activeChoreo.fromSay;
          if (!isSoloChoreo && toAg) {
            toAg.state = "handoff";
            toAg.microAction = activeChoreo.toAction || "thinking";
            toAg.bubbleText = "";
          }
        } else if (phase === "talking" && fromAg) {
          if (isSoloChoreo) {
            if (phaseElapsed > 2.1 && fromAg.bubbleText !== activeChoreo.toSay) {
              fromAg.bubbleText = activeChoreo.toSay;
              fromAg.microAction = activeChoreo.toAction || "jump_joy";
              if (activeChoreo.carryAfter) fromAg.carriedItem = activeChoreo.carryAfter;
            }
            if (phaseElapsed > 4.4) {
              phase = "returning";
              phaseElapsed = 0;
              fromAg.bubbleText = "";
              const fromHome = ROOM_BY_ID[fromAg.homeRoomId];
              fromAg.path = buildCorridorPath({ x: fromAg.x, y: fromAg.y }, null, fromHome.seatPos, fromAg.homeRoomId);
              fromAg.state = "moving";
              fromAg.microAction = "roaming";
            }
          } else if (toAg) {
            if (phaseElapsed > 1.7 && !toAg.bubbleText) {
              toAg.bubbleText = activeChoreo.toSay;
              toAg.microAction = activeChoreo.toAction || "jump_joy";
              if (activeChoreo.carryAfter) toAg.carriedItem = activeChoreo.carryAfter;
            }
            if (phaseElapsed > 4.3) {
              phase = "returning";
              phaseElapsed = 0;
              fromAg.bubbleText = "";
              toAg.bubbleText = "收到，立即执行！";
              const fromHome = ROOM_BY_ID[fromAg.homeRoomId];
              const toHome = ROOM_BY_ID[toAg.homeRoomId];
              fromAg.path = buildCorridorPath({ x: fromAg.x, y: fromAg.y }, null, fromHome.seatPos, fromAg.homeRoomId);
              toAg.path = buildCorridorPath({ x: toAg.x, y: toAg.y }, null, toHome.seatPos, toAg.homeRoomId);
              fromAg.state = "moving";
              toAg.state = "moving";
              fromAg.microAction = "roaming";
              toAg.microAction = "roaming";
            }
          }
        } else if (phase === "returning" && fromAg) {
          if (fromAg.path.length === 0) {
            fromAg.state = "working";
            fromAg.microAction = "typing";
          }
          if (!isSoloChoreo && toAg && toAg.path.length === 0) {
            toAg.state = "working";
            toAg.microAction = "typing";
            toAg.bubbleText = "";
          }
          const allHome =
            fromAg.path.length === 0 && (isSoloChoreo || !toAg || toAg.path.length === 0);
          if (phaseElapsed > 2.4 && allHome) {
            const list = choreoRef.current;
            currentIdx = (currentIdx + 1) % list.length;
            if (currentIdx === 0) setRoundNo((r) => r + 1);
            startHandoff(list[currentIdx]);
          }
        }

        // 3. 非主线小机器人的自主室内跑动 + 趣味小动作 + RAG/商库/茶歇支线互动！
        let activeAmbientErrands = agents.filter((a) => !mainIds.has(a.id) && Boolean(a.errand)).length;
        let ambientBubbleCount = agents.filter((a) => !mainIds.has(a.id) && Boolean(a.bubbleText)).length;

        for (const ag of agents) {
          if (mainIds.has(ag.id)) continue;

          // 3a. 正在执行支线任务（用户点击派发或自主前往 RAG / 商库 / 茶歇吧）
          if (ag.errand) {
            if (ag.errand.phase === "going") {
              if (ag.path.length === 0) {
                ag.errand.phase = "acting";
                ag.state = "working";
                ag.microAction =
                  ag.errand.kind === "rag"
                    ? "scan_rag"
                    : ag.errand.kind === "supplier"
                    ? "flip_archive"
                    : ag.errand.kind === "cafe"
                    ? "sip_coffee"
                    : "thinking";
                if (ambientBubbleCount < 2 || ag.id === selId) {
                  ag.bubbleText = ag.errand.say;
                  ag.bubbleTimer = 3.2;
                  ambientBubbleCount++;
                }
              }
            } else if (ag.errand.phase === "acting") {
              ag.errand.timer -= dt;
              if (ag.errand.timer <= 0) {
                ag.carriedItem =
                  ag.errand.kind === "rag"
                    ? "rag_chip"
                    : ag.errand.kind === "supplier"
                    ? "supplier_folder"
                    : ag.errand.kind === "cafe"
                    ? "coffee"
                    : "doc";
                ag.errand.phase = "returning";
                const home = ROOM_BY_ID[ag.homeRoomId];
                const backSpot =
                  home.roamSpots[Math.floor(Math.random() * home.roamSpots.length)] || home.seatPos;
                ag.path = buildCorridorPath({ x: ag.x, y: ag.y }, null, backSpot, ag.homeRoomId);
                ag.state = "moving";
                ag.microAction = "roaming";
              }
            } else if (ag.errand.phase === "returning") {
              if (ag.path.length === 0) {
                const gotCoffee = ag.carriedItem === "coffee";
                ag.errand = null;
                ag.state = "working";
                ag.microAction = gotCoffee ? "sip_coffee" : "typing";
                ag.microTimer = 3.2;
                ag.roamCooldown = 4.5 + Math.random() * 4;
              }
            }
            continue;
          }

          // 3b. 正在室内漫步走动中
          if (ag.path.length > 0) {
            ag.state = "moving";
            ag.microAction = "roaming";
            continue;
          }

          // 3c. 已停稳在工位或室内漫步点：轮换小动作 + 定时室内走动或出门查 RAG/商库
          ag.state = "working";
          ag.microTimer -= dt;
          ag.roamCooldown -= dt;

          if (ag.microTimer <= 0) {
            const home = ROOM_BY_ID[ag.homeRoomId];
            const atSeat = Math.hypot(ag.x - home.seatPos.x, ag.y - home.seatPos.y) < 10;
            const pool: AgentMicroAction[] = atSeat
              ? ["typing", "typing", "thinking", "stretch", "sip_coffee"]
              : ["thinking", "stretch", "wave", "sip_coffee", "jump_joy"];
            ag.microAction = pool[Math.floor(Math.random() * pool.length)];
            ag.microTimer = 2.4 + Math.random() * 2.2;

            // 偶尔冒一句符合角色人设的可爱气泡
            if (ambientBubbleCount < 1 && Math.random() < 0.24 && ag.quips.length > 0) {
              ag.bubbleText = ag.quips[Math.floor(Math.random() * ag.quips.length)];
              ag.bubbleTimer = 2.6;
              ambientBubbleCount++;
            }
          }

          if (ag.roamCooldown <= 0) {
            const roll = Math.random();
            // 38% 概率自主出发去 RAG 知识库 / 24家供应商实库 / 茶歇吧互动（上限同时 2 人）
            if (activeAmbientErrands < 2 && roll < 0.38) {
              const isRagRole =
                ag.id === "agent_planner" ||
                ag.id === "agent_proposal" ||
                ag.id === "agent_handbook";
              const isSupRole =
                ag.id === "agent_resource" ||
                ag.id === "agent_reflection" ||
                ag.id === "agent_intake";
              const subRoll = Math.random();
              let kind: "rag" | "supplier" | "cafe" | "lounge" = "rag";
              if (isRagRole) {
                kind = subRoll < 0.65 ? "rag" : subRoll < 0.85 ? "cafe" : "lounge";
              } else if (isSupRole) {
                kind = subRoll < 0.65 ? "supplier" : subRoll < 0.85 ? "cafe" : "rag";
              } else {
                kind = subRoll < 0.4 ? "rag" : subRoll < 0.75 ? "supplier" : "cafe";
              }

              const targetRoomId =
                kind === "rag"
                  ? "rag_server"
                  : kind === "supplier"
                  ? "suppliers_archive"
                  : kind === "cafe"
                  ? "cafe"
                  : "lounge";
              const targetRoom = ROOM_BY_ID[targetRoomId];
              const spot =
                targetRoom.roamSpots[Math.floor(Math.random() * targetRoom.roamSpots.length)] ||
                targetRoom.seatPos;
              const sayMap = {
                rag: "查下智学 RAG 蓝本词条…",
                supplier: "去 24 家商库核对报价单…",
                cafe: "接杯手冲拿铁续命~",
                lounge: "去沙盘看看车程路线~",
              };

              ag.errand = {
                kind,
                targetRoomId,
                phase: "going",
                timer: 3.4 + Math.random() * 1.2,
                say: sayMap[kind],
              };
              ag.path = buildCorridorPath({ x: ag.x, y: ag.y }, null, spot, targetRoomId);
              ag.state = "moving";
              ag.microAction = "roaming";
              ag.roamCooldown = 6 + Math.random() * 4;
              activeAmbientErrands++;
            } else {
              // 在自己的工作室内自由跑动到另一个点位！
              const home = ROOM_BY_ID[ag.homeRoomId];
              const candidates = home.roamSpots.filter(
                (pt) => Math.hypot(pt.x - ag.x, pt.y - ag.y) > 12
              );
              const nextSpot =
                candidates[Math.floor(Math.random() * candidates.length)] || home.seatPos;
              ag.path = buildCorridorPath({ x: ag.x, y: ag.y }, ag.homeRoomId, nextSpot, ag.homeRoomId);
              ag.state = "moving";
              ag.microAction = "roaming";
              ag.roamCooldown = 3.2 + Math.random() * 4.2;
            }
          }
        }

        // 4. 更新工坊吉祥物橘猫「团子」（严格沿走廊木地板巡逻，绝不穿墙）
        if (cat.bubbleTimer > 0) {
          cat.bubbleTimer -= dt;
          if (cat.bubbleTimer <= 0) {
            cat.bubbleText = "";
            cat.bubbleTimer = 0;
          }
        }
        cat.timer -= dt;
        if (cat.mode === "walk") {
          const dx = cat.targetX - cat.x;
          const dy = cat.targetY - cat.y;
          const dist = Math.hypot(dx, dy);
          const catSpeed = 34;
          if (dist <= catSpeed * dt + 1) {
            cat.x = cat.targetX;
            cat.y = cat.targetY;
            catNodeId = catTargetNodeId;
            cat.mode = Math.random() < 0.42 ? "nap" : "walk";
            cat.timer = cat.mode === "nap" ? 4.2 + Math.random() * 3.2 : 1.0;
            if (cat.mode === "walk") {
              const nexts = CAT_CORRIDOR_GRAPH[catNodeId]?.next || ["c_top_m"];
              catTargetNodeId = nexts[Math.floor(Math.random() * nexts.length)];
              cat.targetX = CAT_CORRIDOR_GRAPH[catTargetNodeId].x;
              cat.targetY = CAT_CORRIDOR_GRAPH[catTargetNodeId].y;
            }
          } else {
            cat.x += (dx / dist) * catSpeed * dt;
            cat.y += (dy / dist) * catSpeed * dt;
            cat.walkPhase += dt * 9;
            if (Math.abs(dx) > 1) cat.facing = dx > 0 ? "right" : "left";
          }
        } else if (cat.timer <= 0) {
          cat.mode = "walk";
          const nexts = CAT_CORRIDOR_GRAPH[catNodeId]?.next || ["c_top_m"];
          catTargetNodeId = nexts[Math.floor(Math.random() * nexts.length)];
          cat.targetX = CAT_CORRIDOR_GRAPH[catTargetNodeId].x;
          cat.targetY = CAT_CORRIDOR_GRAPH[catTargetNodeId].y;
          cat.timer = 8;
        }
      }

      // 5. 镜头插值
      let targetX = WORLD_W / 2;
      let targetY = WORLD_H / 2;
      let targetZoom = 1;

      const fromAg = agents.find((a) => a.id === activeChoreo.fromAgentId);
      const toAg = agents.find((a) => a.id === activeChoreo.toAgentId);

      if (camMode === "handoff" && fromAg && toAg) {
        targetX = (fromAg.x + toAg.x) / 2;
        targetY = (fromAg.y + toAg.y) / 2 - 12;
        targetZoom = 1.65;
      } else if (camMode === "patrol") {
        targetX = WORLD_W / 2 + Math.cos(simTime * 0.24) * 210;
        targetY = WORLD_H / 2 + Math.sin(simTime * 0.32) * 110;
        targetZoom = 1.38;
      } else if (camMode === "follow") {
        const targetAg = agents.find((a) => a.id === selId) || fromAg || agents[0];
        if (targetAg) {
          targetX = targetAg.x;
          targetY = targetAg.y - 10;
          targetZoom = 1.75;
        }
      } else {
        targetX = WORLD_W / 2 + userPanRef.current.dx;
        targetY = WORLD_H / 2 + userPanRef.current.dy;
        targetZoom = userPanRef.current.zoomOffset;
      }

      const lerp = 1 - Math.exp(-5.5 * dt);
      const parent = containerRef.current;
      if (!parent) return;
      const dpr = Math.min(window.devicePixelRatio || 1, 2);
      const cw = Math.max(320, Math.floor(parent.clientWidth));
      const ch = Math.max(240, Math.floor(parent.clientHeight));
      if (canvas.width !== Math.floor(cw * dpr) || canvas.height !== Math.floor(ch * dpr)) {
        canvas.width = Math.floor(cw * dpr);
        canvas.height = Math.floor(ch * dpr);
        canvas.style.width = `${cw}px`;
        canvas.style.height = `${ch}px`;
      }

      const baseScale = Math.min((cw - 24) / WORLD_W, (ch - 32) / WORLD_H);
      const nextZoom = camRef.current.zoom + (targetZoom - camRef.current.zoom) * lerp;
      const effScale = baseScale * nextZoom;
      const halfVisW = cw / (2 * effScale);
      const halfVisH = ch / (2 * effScale);

      // 视角边界钳位：特写/跟随最左列或最右列工位时不再露出大块深绿空边
      const clampedTargetX =
        halfVisW < WORLD_W / 2
          ? Math.max(halfVisW - 14, Math.min(WORLD_W - halfVisW + 14, targetX))
          : WORLD_W / 2;
      const clampedTargetY =
        halfVisH < WORLD_H / 2
          ? Math.max(halfVisH - 14, Math.min(WORLD_H - halfVisH + 14, targetY))
          : WORLD_H / 2;

      camRef.current.x += (clampedTargetX - camRef.current.x) * lerp;
      camRef.current.y += (clampedTargetY - camRef.current.y) * lerp;
      camRef.current.zoom = nextZoom;

      ctx.save();
      ctx.scale(dpr, dpr);
      ctx.imageSmoothingEnabled = false;

      ctx.fillStyle = "#1E2D27";
      ctx.fillRect(0, 0, cw, ch);

      const scale = baseScale * camRef.current.zoom;
      const offsetX = cw / 2 - camRef.current.x * scale;
      const offsetY = ch / 2 - camRef.current.y * scale;

      ctx.translate(offsetX, offsetY);
      ctx.scale(scale, scale);

      ctx.fillStyle = "rgba(8, 14, 12, 0.42)";
      ctx.fillRect(5, 6, WORLD_W, WORLD_H);

      ctx.save();
      ctx.beginPath();
      ctx.rect(0, 0, WORLD_W, WORLD_H);
      ctx.clip();

      drawPixelWoodFloor(ctx);
      drawPanoramicWindows(ctx, simTime);
      drawCorridorDecorations(ctx, simTime);

      ctx.fillStyle = "#2E3F38";
      ctx.fillRect(0, 42, 8, WORLD_H - 60);
      ctx.fillRect(WORLD_W - 8, 42, 8, WORLD_H - 60);

      // 检测当前是否有任意机器人正在 RAG 机房或 24 家供应商实库活跃互动
      const ragActive =
        (activeChoreo.focusRoomId === "rag_server" && phase === "talking") ||
        agents.some((a) => a.microAction === "scan_rag" && a.state !== "moving");
      const supplierActive =
        (activeChoreo.focusRoomId === "suppliers_archive" && phase === "talking") ||
        agents.some((a) => a.microAction === "flip_archive" && a.state !== "moving");

      for (const room of STUDIO_ROOMS) {
        let statusColor: string | null = null;
        if (room.stepId) {
          const st = curProj.stepStatuses[room.stepId];
          if (st === "done") statusColor = "#34D399";
          else if (st === "warning" || st === "stale") statusColor = "#F59E0B";
          else if (curProj.currentStep === room.stepId) statusColor = "#E8963F";
          else statusColor = "rgba(130, 140, 134, 0.45)";
        }
        const isHi =
          room.stepId === curProj.currentStep ||
          room.id === fromAg?.homeRoomId ||
          room.id === toAg?.homeRoomId ||
          room.id === activeChoreo.focusRoomId;
        drawRoom(
          ctx,
          room,
          simTime,
          statusColor,
          isHi,
          wbCount > 0 || Boolean(curProj.proposal),
          ragActive,
          supplierActive,
          hoveredRoomIdRef.current === room.id
        );
      }

      for (const p of PLANTS) {
        drawPixelPlant(ctx, p.x, p.y, simTime);
      }

      ctx.fillStyle = "#2E3F38";
      ctx.fillRect(0, WORLD_H - 18, WORLD_W, 18);
      ctx.fillStyle = "#486056";
      ctx.fillRect(0, WORLD_H - 18, WORLD_W, 1.5);
      ctx.fillStyle = "#D4E0D9";
      ctx.font = 'bold 9.5px ui-monospace, SFMono-Regular, monospace';
      ctx.textAlign = "center";
      ctx.textBaseline = "middle";
      ctx.fillText("YANXUE AGENT / STUDY TOUR STUDIO", WORLD_W / 2, WORLD_H - 8.5);

      // 按 y 深度混合排序渲染橘猫「团子」与 8 位机器人
      type RenderEntity =
        | { kind: "cat"; y: number }
        | { kind: "agent"; y: number; ag: StudioAgentRuntime };
      const entities: RenderEntity[] = [
        { kind: "cat" as const, y: cat.y },
        ...agents.map((ag) => ({ kind: "agent" as const, y: ag.y, ag })),
      ];
      entities.sort((a, b) => a.y - b.y);

      const hovId = hoveredAgentIdRef.current;
      for (const ent of entities) {
        if (ent.kind === "cat") {
          drawStudioCat(ctx, cat, simTime, hoveredCatRef.current);
        } else {
          drawPixelAgent(ctx, ent.ag, simTime, ent.ag.id === selId, ent.ag.id === hovId);
        }
      }

      if (phase === "talking" && fromAg && toAg) {
        drawHandoffBadge(ctx, fromAg, toAg, activeChoreo.badgeText, simTime);
      }

      // 渲染橘猫与机器人对话气泡
      if (cat.bubbleText) {
        drawSpeechBubble(ctx, cat.x, cat.y + 8, cat.bubbleText);
      }
      for (const ent of entities) {
        if (ent.kind === "agent" && ent.ag.bubbleText) {
          drawSpeechBubble(ctx, ent.ag.x, ent.ag.y, ent.ag.bubbleText);
        }
      }

      ctx.restore();
      ctx.strokeStyle = "#486056";
      ctx.lineWidth = 2;
      ctx.strokeRect(0, 0, WORLD_W, WORLD_H);

      ctx.restore();
    };

    rafId = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(rafId);
  }, [open]);

  /** 将屏幕坐标转换为画布世界坐标 */
  const clientToWorld = useCallback((clientX: number, clientY: number) => {
    const canvas = canvasRef.current;
    const parent = containerRef.current;
    if (!canvas || !parent) return null;
    const rect = canvas.getBoundingClientRect();
    const sx = clientX - rect.left;
    const sy = clientY - rect.top;
    const cw = parent.clientWidth;
    const ch = parent.clientHeight;
    const baseScale = Math.min((cw - 24) / WORLD_W, (ch - 32) / WORLD_H);
    const scale = baseScale * camRef.current.zoom;
    return {
      wx: (sx - cw / 2) / scale + camRef.current.x,
      wy: (sy - ch / 2) / scale + camRef.current.y,
    };
  }, []);

  const hitTestWorld = useCallback(
    (clientX: number, clientY: number) => {
      const pt = clientToWorld(clientX, clientY);
      if (!pt) return { cat: false, agent: null as StudioAgentRuntime | null, room: null as StudioRoom | null };

      // 1. 优先检测橘猫「团子」
      const cat = catRef.current;
      if (Math.hypot(cat.x - pt.wx, cat.y - pt.wy) < 20) {
        return { cat: true, agent: null, room: null };
      }

      // 2. 检测 8 位小机器人
      let hitAgent: StudioAgentRuntime | null = null;
      let bestD = 26;
      for (const ag of agentsRef.current) {
        const d = Math.hypot(ag.x - pt.wx, ag.y - pt.wy);
        if (d < bestD) {
          bestD = d;
          hitAgent = ag;
        }
      }
      if (hitAgent) return { cat: false, agent: hitAgent, room: null };

      // 3. 检测可点击公共房间（RAG / 供应商实库 / 茶歇吧 / 沙盘区）
      const hitRoom =
        STUDIO_ROOMS.find(
          (r) =>
            INTERACTIVE_PUBLIC_ROOMS.has(r.id) &&
            pt.wx >= r.x &&
            pt.wx <= r.x + r.w &&
            pt.wy >= r.y &&
            pt.wy <= r.y + r.h
        ) || null;
      return { cat: false, agent: null, room: hitRoom };
    },
    [clientToWorld]
  );

  const handleCanvasClick = useCallback(
    (e: React.MouseEvent<HTMLCanvasElement>) => {
      if (dragRef.current.moved > 5) return;
      const hit = hitTestWorld(e.clientX, e.clientY);

      if (hit.cat) {
        const cat = catRef.current;
        cat.mode = "play";
        cat.timer = 2.6;
        const line = CAT_QUIPS[Math.floor(Math.random() * CAT_QUIPS.length)];
        cat.bubbleText = line;
        cat.bubbleTimer = 3.0;
        setActiveEventLog(`🐱 撸了一把工坊橘猫「团子」：${line}`);
        return;
      }

      if (hit.agent) {
        setSelectedAgentId(hit.agent.id);
        setCameraMode("follow");
        const quip =
          hit.agent.quips[Math.floor(Math.random() * hit.agent.quips.length)] || hit.agent.roleTitle;
        if (hit.agent.state !== "moving") {
          hit.agent.microAction = "jump_joy";
          hit.agent.microTimer = 2.4;
        }
        hit.agent.bubbleText = quip;
        hit.agent.bubbleTimer = 2.8;
        setActiveEventLog(`🤖 已锁定跟随「${hit.agent.name}」— ${quip}`);
        setUiPulse((p) => p + 1);
        return;
      }

      if (hit.room) {
        const kind =
          hit.room.id === "rag_server"
            ? "rag"
            : hit.room.id === "suppliers_archive"
            ? "supplier"
            : hit.room.id === "cafe"
            ? "cafe"
            : "lounge";

        // 优先派当前选中的小机器人；否则挑最匹配的空闲专员前往互动
        const preferredIds =
          kind === "rag"
            ? ["agent_planner", "agent_proposal", "agent_handbook"]
            : kind === "supplier"
            ? ["agent_resource", "agent_reflection", "agent_intake"]
            : ["agent_visual", "agent_memory", "agent_intake"];

        const candidate =
          (selectedAgentId && agentsRef.current.find((a) => a.id === selectedAgentId)) ||
          agentsRef.current.find((a) => preferredIds.includes(a.id) && !a.errand && a.state !== "handoff") ||
          agentsRef.current.find((a) => !a.errand && a.state !== "handoff") ||
          agentsRef.current[0];

        if (candidate) {
          dispatchAgentErrand(candidate, kind);
        }
      }
    },
    [dispatchAgentErrand, hitTestWorld, selectedAgentId]
  );

  const handleWheel = useCallback((e: React.WheelEvent<HTMLCanvasElement>) => {
    e.preventDefault();
    setCameraMode("overview");
    const factor = e.deltaY < 0 ? 1.12 : 0.9;
    userPanRef.current.zoomOffset = Math.max(0.85, Math.min(2.3, userPanRef.current.zoomOffset * factor));
  }, []);

  const resetCamera = useCallback(() => {
    userPanRef.current = { dx: 0, dy: 0, zoomOffset: 1 };
    setSelectedAgentId(null);
    setCameraMode("overview");
  }, []);

  if (!open) return null;

  const mm = String(Math.floor(elapsedSec / 60)).padStart(2, "0");
  const ss = String(elapsedSec % 60).padStart(2, "0");
  const selectedAgent = selectedAgentId
    ? agentsRef.current.find((a) => a.id === selectedAgentId) || null
    : null;
  const activeCamLabel = CAMERA_OPTIONS.find((c) => c.id === cameraMode)?.label || "全景";

  return (
    <div
      className="animate-modal-backdrop fixed inset-0 z-[70] bg-[#0F1714]/72 backdrop-blur-sm flex items-center justify-center p-2.5 sm:p-5"
      onMouseDown={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
      role="dialog"
      aria-modal="true"
      aria-label="研学Agent 数字协作工坊"
    >
      <div
        className="animate-modal-panel w-full max-w-[1140px] h-[88vh] max-h-[820px] rounded-[24px] overflow-hidden border border-[#3E564B] bg-[#1E2D27] shadow-[0_32px_80px_-24px_rgba(0,0,0,0.75)] flex flex-col text-[#ECF3EE]"
        onMouseDown={(e) => e.stopPropagation()}
      >
        {/* 1. 顶部深松墨标题栏 */}
        <div className="px-5 py-3 bg-[#283C34] border-b border-[#3A5248] flex items-center justify-between gap-3 shrink-0">
          <div className="flex items-center gap-2.5 min-w-0">
            <span className="relative flex h-2.5 w-2.5 shrink-0">
              <span className="animate-ping absolute inline-flex h-full w-full rounded-full bg-emerald-400 opacity-60 motion-reduce:hidden" />
              <span className="relative inline-flex rounded-full h-2.5 w-2.5 bg-emerald-400" />
            </span>
            <h2 className="text-[14.5px] font-bold tracking-tight text-[#F6FAF7] truncate">
              研学数字协作工坊 · 实时项目驱动
            </h2>
            <span className="inline-flex items-center px-2 py-0.5 rounded-full bg-[#E8A34D]/20 border border-[#E8A34D]/55 text-[10.5px] font-bold text-[#F8C87A] shrink-0">
              试验品
            </span>
            <span className="hidden md:inline-flex items-center px-2.5 py-0.5 rounded-full bg-[#1C2C26] border border-[#3E5A4F] text-[11px] font-medium text-[#CBE0D5] truncate max-w-[260px]">
              {project.name}
            </span>
          </div>

          <button
            type="button"
            onClick={onClose}
            className="inline-flex items-center gap-1.5 px-3.5 py-1.5 rounded-xl bg-[#344B42] hover:bg-[#3F5B50] border border-[#4D6A5E] text-xs font-semibold text-[#ECF3EE] transition-colors shrink-0"
          >
            <span>关闭</span>
            <X className="w-3.5 h-3.5" strokeWidth={2} />
          </button>
        </div>

        {/* 2. 楼层信息、快捷联动按钮与镜头控制栏 */}
        <div className="px-5 py-2.5 bg-[#23352E] border-b border-[#344B42] flex flex-wrap items-center justify-between gap-3 shrink-0">
          <div className="space-y-0.5">
            <div className="flex items-center gap-2.5 flex-wrap">
              <span className="text-[14px] font-extrabold text-[#FAF6EC]">研学协作工坊</span>
              <span className="text-[11px] font-mono tracking-wider text-[#9BB5A8]">
                FLOOR 01 / 开放式研学协同空间
              </span>
            </div>
            <div className="flex items-center gap-3 text-[11px] font-mono text-[#8FA89C]">
              <span>
                {isBusy || workBuddyActiveJobs > 0 ? "LIVE" : "DEMO"} {mm}:{ss} / ROUND{" "}
                {String(roundNo).padStart(2, "0")}
              </span>
              <span>·</span>
              <span>STEP {project.currentStep}/6</span>
              <span>·</span>
              <span>WORKBUDDY 成品 {workBuddyCount} 份</span>
            </div>
          </div>

          <div className="flex items-center gap-2 flex-wrap">
            {/* 一键直达 RAG 智库互动场景 */}
            <button
              type="button"
              onClick={() => jumpChoreoRef.current?.("rag_server")}
              className="inline-flex items-center gap-1.5 h-8 px-2.5 rounded-lg bg-[#1D404D] hover:bg-[#235061] border border-[#38BDF8]/45 text-[11.5px] font-semibold text-[#CBEFFD] transition-colors whitespace-nowrap"
              title="立即调度专员进入智学 RAG 机房联调检索"
            >
              <Database className="w-3.5 h-3.5 text-[#38BDF8]" strokeWidth={2} />
              <span>触发 RAG 联调</span>
            </button>

            {/* 一键直达 24 家供应商实库查档场景 */}
            <button
              type="button"
              onClick={() => jumpChoreoRef.current?.("suppliers_archive")}
              className="inline-flex items-center gap-1.5 h-8 px-2.5 rounded-lg bg-[#47341B] hover:bg-[#594122] border border-[#F59E0B]/45 text-[11.5px] font-semibold text-[#FDE6B8] transition-colors whitespace-nowrap"
              title="立即调度专员进入 24 家供应商实库核验报价与资质"
            >
              <FolderSearch className="w-3.5 h-3.5 text-[#F59E0B]" strokeWidth={2} />
              <span>触发商库查档</span>
            </button>

            <button
              type="button"
              onClick={() => setRunning((r) => !r)}
              className={`inline-flex items-center gap-1.5 h-8 px-3 rounded-lg text-xs font-semibold border transition-colors whitespace-nowrap ${
                running
                  ? "bg-[#2F7D5B] hover:bg-[#286B4E] border-[#4AA37B] text-white"
                  : "bg-[#31453D] hover:bg-[#3C544A] border-[#4A6459] text-[#DDEAE3]"
              }`}
            >
              {running ? (
                <>
                  <Pause className="w-3.5 h-3.5" strokeWidth={2.2} />
                  <span>工作模式</span>
                </>
              ) : (
                <>
                  <Play className="w-3.5 h-3.5" strokeWidth={2.2} />
                  <span>继续演练</span>
                </>
              )}
            </button>

            <div className="relative">
              <button
                type="button"
                onClick={() => setCameraMenuOpen((v) => !v)}
                className="inline-flex items-center gap-1.5 h-8 px-3 rounded-lg bg-[#2E433B] hover:bg-[#385248] border border-[#486459] text-xs font-semibold text-[#EEF5F0] transition-colors whitespace-nowrap"
              >
                <Camera className="w-3.5 h-3.5 text-[#E8A34D]" strokeWidth={1.85} />
                <span>{activeCamLabel}</span>
                <ChevronDown className="w-3.5 h-3.5 opacity-80" />
              </button>

              {cameraMenuOpen && (
                <div className="absolute right-0 top-full mt-1.5 z-40 w-32 rounded-xl bg-[#F5F3EE] border border-[#DDD7CB] shadow-xl py-1 text-[#1E2220]">
                  {CAMERA_OPTIONS.map((opt) => {
                    const active = cameraMode === opt.id;
                    return (
                      <button
                        key={opt.id}
                        type="button"
                        onClick={() => {
                          setCameraMode(opt.id);
                          setCameraMenuOpen(false);
                          if (opt.id === "overview") {
                            userPanRef.current = { dx: 0, dy: 0, zoomOffset: 1 };
                          }
                        }}
                        className={`w-full px-3 py-1.5 text-left text-xs font-semibold flex items-center gap-2 transition-colors ${
                          active
                            ? "bg-[#E8E2D6] text-[#151514]"
                            : "text-[#4A4945] hover:bg-[#ECE7DD]"
                        }`}
                      >
                        <span className="w-3.5 inline-flex justify-center">
                          {active && <Check className="w-3.5 h-3.5 text-[#B85A2B]" strokeWidth={2.5} />}
                        </span>
                        <span>{opt.label}</span>
                      </button>
                    );
                  })}
                </div>
              )}
            </div>

            <button
              type="button"
              onClick={resetCamera}
              className="inline-flex items-center justify-center w-8 h-8 rounded-lg bg-[#2E433B] hover:bg-[#385248] border border-[#486459] text-[#CBE0D5] transition-colors"
              title="复位全景视图"
              aria-label="复位全景视图"
            >
              <RotateCcw className="w-3.5 h-3.5" strokeWidth={1.85} />
            </button>
          </div>
        </div>

        {/* 3. 16-bit 像素工坊交互画布 */}
        <div ref={containerRef} className="relative flex-1 min-h-0 overflow-hidden select-none">
          <canvas
            ref={canvasRef}
            onClick={handleCanvasClick}
            onDoubleClick={resetCamera}
            onWheel={handleWheel}
            onMouseDown={(e) => {
              dragRef.current = {
                active: cameraMode === "overview",
                sx: e.clientX,
                sy: e.clientY,
                ox: userPanRef.current.dx,
                oy: userPanRef.current.dy,
                moved: 0,
              };
            }}
            onMouseMove={(e) => {
              if (dragRef.current.active) {
                const dx = e.clientX - dragRef.current.sx;
                const dy = e.clientY - dragRef.current.sy;
                dragRef.current.moved = Math.hypot(dx, dy);
                if (dragRef.current.moved > 3) {
                  const zoom = camRef.current.zoom || 1;
                  userPanRef.current.dx = dragRef.current.ox - dx / zoom;
                  userPanRef.current.dy = dragRef.current.oy - dy / zoom;
                  return;
                }
              }
              const hit = hitTestWorld(e.clientX, e.clientY);
              hoveredCatRef.current = hit.cat;
              hoveredAgentIdRef.current = hit.agent?.id || null;
              hoveredRoomIdRef.current = hit.room?.id || null;
              const nextPointer = hit.cat || Boolean(hit.agent) || Boolean(hit.room);
              setIsPointerHover((prev) => (prev === nextPointer ? prev : nextPointer));
            }}
            onMouseUp={() => {
              dragRef.current.active = false;
            }}
            onMouseLeave={() => {
              dragRef.current.active = false;
              hoveredCatRef.current = false;
              hoveredAgentIdRef.current = null;
              hoveredRoomIdRef.current = null;
              setIsPointerHover(false);
            }}
            className={`block w-full h-full ${
              isPointerHover ? "cursor-pointer" : "cursor-grab active:cursor-grabbing"
            }`}
          />

          {/* 选中角色浮层详情与实时交互指令卡 */}
          {selectedAgent && (
            <div className="absolute bottom-3 left-4 right-4 sm:right-auto z-20 rounded-2xl bg-[#1C2C26]/95 border border-[#466357] backdrop-blur-md px-3.5 py-2.5 shadow-2xl flex flex-wrap items-center gap-2.5 max-w-[96%]">
              <div className="flex items-center gap-2.5 min-w-0">
                <span
                  className="w-3.5 h-3.5 rounded-full shrink-0 border border-white/40"
                  style={{ backgroundColor: selectedAgent.bodyColor }}
                />
                <div className="min-w-0">
                  <div className="flex items-center gap-2">
                    <span className="text-xs font-bold text-[#FAF6EC] whitespace-nowrap">
                      {selectedAgent.name}
                    </span>
                    <span className="px-1.5 py-0.5 rounded bg-[#2F463D] text-[#E8A34D] font-mono text-[10px] font-bold">
                      {selectedAgent.moduleTag}
                    </span>
                    <span className="hidden sm:inline text-[10.5px] text-emerald-300/90">
                      · {MICRO_ACTION_LABELS[selectedAgent.microAction]}
                    </span>
                  </div>
                  <div className="text-[11px] text-[#B7CCC1] truncate">
                    {selectedAgent.roleTitle} · 负责 Step {selectedAgent.stepId}
                  </div>
                </div>
              </div>

              {/* 4 个即时互动指令按钮 */}
              <div className="flex items-center gap-1.5 flex-wrap">
                <button
                  type="button"
                  onClick={() => dispatchAgentErrand(selectedAgent, "wave")}
                  className="inline-flex items-center gap-1 px-2 py-1 rounded-lg bg-[#2D443B] hover:bg-[#3A564B] border border-[#4D6C60] text-[11px] font-semibold text-[#ECF5F0] transition-colors"
                >
                  <Hand className="w-3 h-3 text-[#FDE047]" />
                  打招呼
                </button>
                <button
                  type="button"
                  onClick={() => dispatchAgentErrand(selectedAgent, "rag")}
                  className="inline-flex items-center gap-1 px-2 py-1 rounded-lg bg-[#1C3E4C] hover:bg-[#234F61] border border-[#38BDF8]/45 text-[11px] font-semibold text-[#D0F0FD] transition-colors"
                >
                  <Database className="w-3 h-3 text-[#38BDF8]" />
                  派去查 RAG
                </button>
                <button
                  type="button"
                  onClick={() => dispatchAgentErrand(selectedAgent, "supplier")}
                  className="inline-flex items-center gap-1 px-2 py-1 rounded-lg bg-[#47331A] hover:bg-[#5A4121] border border-[#F59E0B]/45 text-[11px] font-semibold text-[#FDE6B8] transition-colors"
                >
                  <FolderSearch className="w-3 h-3 text-[#F59E0B]" />
                  派去查商库
                </button>
                <button
                  type="button"
                  onClick={() => dispatchAgentErrand(selectedAgent, "cafe")}
                  className="inline-flex items-center gap-1 px-2 py-1 rounded-lg bg-[#3E3026] hover:bg-[#4F3D30] border border-[#C58E63]/45 text-[11px] font-semibold text-[#F5DFC9] transition-colors"
                >
                  <Coffee className="w-3 h-3 text-[#E8A34D]" />
                  喝杯咖啡
                </button>
                {onJumpToStep && (
                  <button
                    type="button"
                    onClick={() => {
                      onJumpToStep(selectedAgent.stepId);
                      onClose();
                    }}
                    className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg bg-[#B85A2B] hover:bg-[#9E481F] text-white text-[11px] font-semibold shrink-0 transition-colors"
                  >
                    前往 Step {selectedAgent.stepId}
                    <ExternalLink className="w-3 h-3" />
                  </button>
                )}
                <button
                  type="button"
                  onClick={resetCamera}
                  className="p-1 text-[#9AB3A6] hover:text-white"
                  title="取消跟随"
                >
                  <X className="w-3.5 h-3.5" />
                </button>
              </div>
            </div>
          )}
        </div>

        {/* 4. 底部状态图例与实时事件播报条 */}
        <div className="px-5 py-2.5 bg-[#23352E] border-t border-[#344B42] flex flex-wrap items-center justify-between gap-3 text-[11px] shrink-0">
          <div className="flex items-center gap-3.5 text-[#C6D8CE] min-w-0">
            <span className="inline-flex items-center gap-1.5 shrink-0">
              <span className="w-2 h-2 rounded-[2px] bg-[#34D399]" />
              工作 / 漫步
            </span>
            <span className="inline-flex items-center gap-1.5 shrink-0">
              <span className="w-2 h-2 rounded-[2px] bg-[#38BDF8]" />
              RAG 检索
            </span>
            <span className="inline-flex items-center gap-1.5 shrink-0">
              <span className="w-2 h-2 rounded-[2px] bg-[#F59E0B]" />
              商库查档 / 交接
            </span>
            <span className="hidden lg:inline text-[#6E8B7D]">|</span>
            <span className="hidden lg:inline text-[#E8D7B9] truncate max-w-[380px]">
              {activeEventLog}
            </span>
          </div>

          <div className="text-[#94AEA1]">
            点机器人派任务 · 点 RAG/商库/茶歇室召唤专员 · 点橘猫「团子」互动
          </div>
        </div>
      </div>
    </div>
  );
}

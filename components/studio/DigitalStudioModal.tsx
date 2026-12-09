"use client";

import React, { useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  Camera,
  Check,
  ChevronDown,
  ExternalLink,
  Pause,
  Play,
  RotateCcw,
  X,
} from "lucide-react";
import { StepId } from "@/types/project";
import { useProjectStore } from "@/lib/store/projectStore";
import {
  buildCorridorPath,
  buildProjectChoreographies,
  CameraMode,
  createInitialAgents,
  HandoffChoreography,
  ROOM_BY_ID,
  STUDIO_ROOMS,
  StudioAgentRuntime,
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

// 走廊与窗边角点像素绿植（全部严密约束在建筑内墙之内）
const PLANTS: Array<{ x: number; y: number }> = [
  { x: 24, y: 54 },
  { x: 248, y: 60 },
  { x: 463, y: 60 },
  { x: 706, y: 60 },
  { x: 936, y: 54 },
  { x: 248, y: 310 },
  { x: 463, y: 368 },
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
      // 柔和细木缝（像素感但低对比不花眼）
      ctx.fillStyle = "rgba(136, 108, 72, 0.14)";
      ctx.fillRect(x, y + plankH - 1, plankW, 1);
      ctx.fillRect(x + plankW - 1, y, 1, plankH);
    }
  }
}

function drawPanoramicWindows(ctx: CanvasRenderingContext2D, t: number) {
  // 顶墙外框
  ctx.fillStyle = "#2E3F38";
  ctx.fillRect(0, 0, WORLD_W, 42);
  ctx.fillStyle = "#41574E";
  ctx.fillRect(0, 0, WORLD_W, 2);
  ctx.fillStyle = "#202D28";
  ctx.fillRect(0, 40, WORLD_W, 2);
  // 窗台投向地面的微阴影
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
    // 清爽淡蓝灰天光背景
    ctx.fillStyle = "#C5D7D5";
    ctx.fillRect(x, y, paneW, h);
    ctx.fillStyle = "#D6E3E0";
    ctx.fillRect(x, y + 10, paneW, 12);
    ctx.fillStyle = "#E6E9E0";
    ctx.fillRect(x, y + 20, paneW, 10);

    // 精致像素高楼天际线
    const seed = (i * 13 + 7) % 5;
    ctx.fillStyle = "#A2B6B4";
    ctx.fillRect(x + 4, y + 14 + (seed % 3), 12, 16 - (seed % 3));
    ctx.fillRect(x + 20, y + 9 + (seed % 4), 16, 21 - (seed % 4));
    ctx.fillRect(x + 40, y + 13 + ((seed + 2) % 3), 14, 17 - ((seed + 2) % 3));
    ctx.fillRect(x + 56, y + 11 + (seed % 3), Math.max(8, paneW - 60), 19 - (seed % 3));

    // 高楼像素亮窗点
    ctx.fillStyle = "rgba(255, 255, 255, 0.5)";
    ctx.fillRect(x + 24, y + 14, 2, 2);
    ctx.fillRect(x + 29, y + 14, 2, 2);
    ctx.fillRect(x + 24, y + 19, 2, 2);
    ctx.fillRect(x + 44, y + 18, 2, 2);

    // 缓慢飘动像素白云
    const cx = x + ((i * 23 + t * 3.5) % (paneW - 14));
    ctx.fillStyle = "rgba(255,255,255,0.72)";
    ctx.fillRect(Math.floor(cx), y + 4, 10, 2);
    ctx.fillRect(Math.floor(cx) + 2, y + 2, 6, 2);

    // 细密窗框与中间分隔横档
    ctx.strokeStyle = "#486056";
    ctx.lineWidth = 2;
    ctx.strokeRect(x, y, paneW, h);
    ctx.fillStyle = "#5B756A";
    ctx.fillRect(x + 1, y + h - 4, paneW - 2, 1.5);
  }
}

function drawPixelPlant(ctx: CanvasRenderingContext2D, x: number, y: number, t: number) {
  const sway = Math.round(Math.sin(t * 1.4 + x * 0.04) * 0.5);
  // 像素接触投影
  ctx.fillStyle = "rgba(44, 34, 22, 0.22)";
  ctx.fillRect(x - 6, y + 4, 12, 3);
  // 陶土小花盆
  ctx.fillStyle = "#8D4D2A";
  ctx.fillRect(x - 5, y - 2, 10, 7);
  ctx.fillStyle = "#BA6C3F";
  ctx.fillRect(x - 4, y - 2, 7, 6);
  ctx.fillStyle = "#D18657";
  ctx.fillRect(x - 6, y - 4, 12, 2);
  // 饱满错落的 16-bit 圆叶像素团簇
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
  // 左宽屏（代码 / 绿黄双线趋势图）
  const m1x = deskX + 12;
  const m1y = deskY - 6;
  ctx.fillStyle = "#26302D";
  ctx.fillRect(m1x, m1y, 38, 20);
  ctx.fillStyle = active ? "#1D3C36" : "#222E2C";
  ctx.fillRect(m1x + 2, m1y + 2, 34, 14);
  // 屏幕细微亮线与微动画
  const step = Math.floor(t * 2.5 + deskX) % 4;
  ctx.fillStyle = active ? "#6FE3B0" : "#5F8378";
  ctx.fillRect(m1x + 5, m1y + 5, 22, 2);
  ctx.fillStyle = active ? "#F3B659" : "#7F8E86";
  ctx.fillRect(m1x + 5, m1y + 9, 14 + step * 3, 2);
  ctx.fillStyle = active ? "#8CECC2" : "#5A726B";
  ctx.fillRect(m1x + 5, m1y + 12, 18, 1.5);
  ctx.fillStyle = "#3E4A46";
  ctx.fillRect(m1x + 16, m1y + 20, 6, 3);

  // 中宽屏（柱状图 / 规划矩阵）
  const m2x = deskX + 56;
  const m2y = deskY - 6;
  ctx.fillStyle = "#26302D";
  ctx.fillRect(m2x, m2y, 38, 20);
  ctx.fillStyle = active ? "#1E3639" : "#242D30";
  ctx.fillRect(m2x + 2, m2y + 2, 34, 14);
  const b1 = 4 + ((Math.floor(t * 2 + m2x) % 3) * 2);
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

  // 右侧米白色桌面打印机 / 方案稿盒（经典参考图辨识细节）
  if (deskW >= 136) {
    const px = deskX + deskW - 38;
    const py = deskY + 1;
    ctx.fillStyle = "#BFB7A6";
    ctx.fillRect(px, py + 4, 28, 14);
    ctx.fillStyle = "#EFEAE0";
    ctx.fillRect(px + 1, py + 2, 26, 12);
    // 出纸口白纸
    ctx.fillStyle = "#FFFFFF";
    ctx.fillRect(px + 5, py - 2, 18, 6);
    ctx.fillStyle = "#C7BFB0";
    ctx.fillRect(px + 7, py, 12, 1.5);
    ctx.fillStyle = "#34D399";
    ctx.fillRect(px + 22, py + 6, 2, 2);
  }
}

function drawRoom(
  ctx: CanvasRenderingContext2D,
  room: StudioRoom,
  t: number,
  statusColor: string | null,
  isHighlighted: boolean,
  hasArtifacts: boolean
) {
  const { x, y, w, h } = room;
  const isDesk = room.kind === "desk";

  // 1. 房间外缘柔和像素接触影
  ctx.fillStyle = "rgba(46, 36, 22, 0.13)";
  ctx.fillRect(x + 2, y + 3, w, h);

  // 2. 低饱和马卡龙地毯
  ctx.fillStyle = room.floorColor;
  ctx.fillRect(x, y, w, h);

  // 机房微格纹 / 普通房柔和内边线
  if (room.kind === "server") {
    ctx.fillStyle = "rgba(48, 66, 74, 0.08)";
    for (let gx = x + 8; gx < x + w - 4; gx += 12) ctx.fillRect(gx, y + 22, 1, h - 25);
    for (let gy = y + 24; gy < y + h - 4; gy += 12) ctx.fillRect(x + 4, gy, w - 8, 1);
  } else {
    ctx.strokeStyle = "rgba(255, 255, 255, 0.48)";
    ctx.lineWidth = 1;
    ctx.strokeRect(x + 4, y + (isDesk ? 4 : 22), w - 8, h - (isDesk ? 8 : 26));
  }

  // 3. 柔和像素矮隔断墙（主次分明：浅灰墙体 + 内亮沿 + 高亮暖金边）
  ctx.strokeStyle = isHighlighted ? "#D9832E" : "#9AA39C";
  ctx.lineWidth = isHighlighted ? 2 : 1.5;
  ctx.strokeRect(x, y, w, h);

  // 门洞贯通（露出木地板 + 小巧门墩）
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

  // 4. 标题排版（核心美学分层：工位极简轻标题 vs 公共中枢深松墨铭牌！）
  if (isDesk) {
    // 轻盈竖条装饰 + 深褐清秀字 + 右上淡灰编号与状态点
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
    // 茶歇吧采用居中暖褐极简标牌
    ctx.fillStyle = "#5F4632";
    ctx.font = 'bold 10px "SF Pro Text", "PingFang SC", sans-serif';
    ctx.textAlign = "center";
    ctx.textBaseline = "middle";
    ctx.fillText(room.label, x + w / 2, y + 12);
  } else {
    // 公共核心区（智学 RAG / 总策划协作室 / 供应商实库 / 成果交付墙 / 人工复核席 / 窗边沙盘）用深松绿铭牌横条
    ctx.fillStyle = "#476057";
    ctx.fillRect(x + 1, y + 1, w - 2, 18);
    ctx.fillStyle = "rgba(255,255,255,0.14)";
    ctx.fillRect(x + 1, y + 1, w - 2, 1.5);
    ctx.fillStyle = "#F5F7F2";
    ctx.font = 'bold 10px "SF Pro Text", "PingFang SC", sans-serif';
    ctx.textAlign = "center";
    ctx.textBaseline = "middle";
    ctx.fillText(room.label, x + w / 2, y + 10.5);
  }

  // ===== 5. 16-bit 精致像素家具 =====
  if (isDesk) {
    const deskX = x + 18;
    const deskY = y + 38;
    const deskW = w - 36;
    const deskH = 26;
    // 桌底接触影
    ctx.fillStyle = "rgba(56, 42, 26, 0.16)";
    ctx.fillRect(deskX + 2, deskY + deskH, deskW, 4);
    // 浅橡木三联长桌（细腻双层立体桌板）
    ctx.fillStyle = "#9A7148";
    ctx.fillRect(deskX, deskY, deskW, deskH);
    ctx.fillStyle = "#CCA272";
    ctx.fillRect(deskX + 2, deskY + 2, deskW - 4, deskH - 7);
    ctx.fillStyle = "#DBB689";
    ctx.fillRect(deskX + 3, deskY + 3, deskW - 6, 3);
    ctx.fillStyle = "#855E38";
    ctx.fillRect(deskX + 2, deskY + deskH - 4, deskW - 4, 3);

    drawDeskEquipment(ctx, deskX, deskY, deskW, t, isHighlighted);
  } else if (room.kind === "server") {
    for (let i = 0; i < 4; i++) {
      const sx = x + 12 + i * 39;
      const sy = y + 28;
      ctx.fillStyle = "rgba(25, 34, 38, 0.2)";
      ctx.fillRect(sx + 2, sy + 42, 32, 3);
      ctx.fillStyle = "#2A363B";
      ctx.fillRect(sx, sy, 32, 42);
      ctx.fillStyle = "#3A4950";
      ctx.fillRect(sx + 2, sy + 2, 28, 38);
      for (let r = 0; r < 5; r++) {
        ctx.fillStyle = "#202A2E";
        ctx.fillRect(sx + 4, sy + 5 + r * 6.5, 24, 4.5);
        const blink = Math.floor(t * 4 + i * 3 + r) % 4 === 0;
        ctx.fillStyle = blink ? "#F2B64E" : "#4ADE80";
        ctx.fillRect(sx + 6, sy + 6.5 + r * 6.5, 3, 2);
        ctx.fillStyle = (r + i) % 2 === 0 ? "#7DD3FC" : "#4ADE80";
        ctx.fillRect(sx + 11, sy + 6.5 + r * 6.5, 2, 2);
        ctx.fillStyle = "#51646D";
        ctx.fillRect(sx + 16, sy + 6.5 + r * 6.5, 10, 2);
      }
    }
    if (room.sublabel) {
      ctx.fillStyle = "#3A5058";
      ctx.font = 'bold 9px "SF Pro Text", "PingFang SC", sans-serif';
      ctx.textAlign = "center";
      ctx.fillText(room.sublabel, x + w / 2, y + h - 9);
    }
  } else if (room.kind === "meeting") {
    const tx = x + 28;
    const ty = y + 48;
    const tw = w - 56;
    const th = 36;
    // 6 把木色会议椅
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
    // 桌上三份研学规划纸稿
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
    const colors = ["#A85032", "#4B7E7F", "#C48A34", "#557A5B", "#715A87", "#3E5D70"];
    for (let i = 0; i < 3; i++) {
      const bx = x + 15 + i * 60;
      const by = y + 28;
      ctx.fillStyle = "rgba(44, 34, 22, 0.16)";
      ctx.fillRect(bx + 2, by + 44, 52, 3);
      ctx.fillStyle = "#7D5634";
      ctx.fillRect(bx, by, 52, 44);
      ctx.fillStyle = "#9C7046";
      ctx.fillRect(bx + 1, by + 1, 50, 3);
      ctx.fillStyle = "#53361F";
      ctx.fillRect(bx + 3, by + 5, 46, 16);
      ctx.fillRect(bx + 3, by + 24, 46, 16);
      for (let b = 0; b < 7; b++) {
        ctx.fillStyle = colors[(i * 3 + b) % colors.length];
        ctx.fillRect(bx + 5 + b * 6, by + 7, 4.5, 13);
        ctx.fillStyle = colors[(i * 2 + b + 2) % colors.length];
        ctx.fillRect(bx + 5 + b * 6, by + 26, 4.5, 13);
      }
    }
  } else if (room.kind === "cafe") {
    const cx = x + 14;
    const cy = y + 26;
    const cw = w - 28;
    ctx.fillStyle = "rgba(48, 36, 22, 0.16)";
    ctx.fillRect(cx + 2, cy + 28, cw, 4);
    ctx.fillStyle = "#8C613B";
    ctx.fillRect(cx, cy, cw, 28);
    ctx.fillStyle = "#C39567";
    ctx.fillRect(cx + 2, cy + 2, cw - 4, 15);
    for (let sx = cx + 6; sx < cx + cw - 4; sx += 8) {
      ctx.fillStyle = "#754F2D";
      ctx.fillRect(sx, cy + 18, 2, 9);
    }
    // 意式咖啡机 + 动态热气
    ctx.fillStyle = "#2E2B29";
    ctx.fillRect(cx + 10, cy - 4, 22, 18);
    ctx.fillStyle = "#524C48";
    ctx.fillRect(cx + 12, cy - 2, 18, 4);
    ctx.fillStyle = "#4ADE80";
    ctx.fillRect(cx + 14, cy + 3, 3, 2);
    const steamY = Math.round(Math.sin(t * 2.4) * 1.5);
    ctx.fillStyle = "rgba(255,255,255,0.68)";
    ctx.fillRect(cx + 18, cy - 10 + steamY, 2, 4);
    ctx.fillRect(cx + 23, cy - 11 - steamY, 2, 4);
    // 4 只整齐暖白瓷杯
    for (let i = 0; i < 4; i++) {
      ctx.fillStyle = "#FFFDF8";
      ctx.fillRect(cx + 46 + i * 22, cy + 6, 10, 7);
      ctx.fillStyle = "#B85A2B";
      ctx.fillRect(cx + 48 + i * 22, cy + 7, 6, 2.5);
    }
  } else if (room.kind === "lounge") {
    // 松绿软沙发 + 研学沙盘茶几 + 落地灯
    ctx.fillStyle = "rgba(44, 34, 22, 0.14)";
    ctx.fillRect(x + 22, y + 54, w - 42, 4);
    ctx.fillStyle = "#5B7D6F";
    ctx.fillRect(x + 20, y + 28, w - 40, 25);
    ctx.fillStyle = "#7EA394";
    ctx.fillRect(x + 24, y + 36, w - 48, 14);
    ctx.fillStyle = "#668A7B";
    for (let c = 1; c < 4; c++) ctx.fillRect(x + 24 + c * 39, y + 35, 2, 15);
    // 沙盘木茶几
    ctx.fillStyle = "#A4784D";
    ctx.fillRect(x + 56, y + 72, w - 112, 22);
    ctx.fillStyle = "#D7E6C8";
    ctx.fillRect(x + 60, y + 76, w - 120, 14);
    ctx.fillStyle = "#83B091";
    ctx.fillRect(x + 68, y + 79, 18, 7);
    ctx.fillStyle = "#C86634";
    ctx.fillRect(x + 75, y + 81, 4, 4);
    ctx.fillRect(x + 114, y + 83, 4, 4);
  } else if (room.kind === "showcase") {
    const titles = ["方案", "手册", "预算"];
    for (let i = 0; i < 3; i++) {
      const fx = x + 17 + i * 62;
      const fy = y + 29;
      ctx.fillStyle = "rgba(44, 34, 22, 0.14)";
      ctx.fillRect(fx + 2, fy + 40, 50, 3);
      ctx.fillStyle = hasArtifacts ? "#C9852B" : "#8F877A";
      ctx.fillRect(fx, fy, 50, 40);
      ctx.fillStyle = "#FFFDF8";
      ctx.fillRect(fx + 3, fy + 3, 44, 34);
      ctx.fillStyle = i === 0 ? "#B85A2B" : i === 1 ? "#7E6494" : "#10B981";
      ctx.fillRect(fx + 7, fy + 7, 36, 6);
      ctx.fillStyle = "#CFC7B8";
      ctx.fillRect(fx + 7, fy + 16, 28, 2);
      ctx.fillRect(fx + 7, fy + 21, 22, 2);
      ctx.fillStyle = "#52524E";
      ctx.font = 'bold 8.5px "SF Pro Text", "PingFang SC", sans-serif';
      ctx.textAlign = "center";
      ctx.fillText(titles[i], fx + 25, fy + 31);
    }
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
    // 单屏复核端 + 审批红章文件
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

/** 16-bit 高萌复古像素机器人（去脚底黑条，圆润大屏脸 + 双耳旋钮 + 胸屏状态灯） */
function drawPixelAgent(
  ctx: CanvasRenderingContext2D,
  agent: StudioAgentRuntime,
  t: number,
  isSelected: boolean,
  isHovered: boolean
) {
  const bob =
    agent.state === "moving"
      ? Math.abs(Math.sin(agent.walkPhase)) * -2.8
      : Math.sin(t * 2.6 + agent.walkPhase) * 0.7;
  const x = Math.round(agent.x);
  const y = Math.round(agent.y + bob);

  // 像素脚底投影（像素阶梯椭圆）
  ctx.fillStyle = "rgba(32, 26, 18, 0.24)";
  ctx.fillRect(x - 8, Math.round(agent.y) + 10, 16, 3);
  ctx.fillRect(x - 6, Math.round(agent.y) + 9, 12, 5);

  // 选中 / 悬停外框光圈
  if (isSelected || isHovered) {
    ctx.strokeStyle = isSelected ? "#E8963F" : "rgba(232, 163, 77, 0.75)";
    ctx.lineWidth = 1.8;
    ctx.strokeRect(x - 13, Math.round(agent.y) + 8, 26, 7);
  }

  // 双脚交替行走
  const legStep = agent.state === "moving" ? Math.round(Math.sin(agent.walkPhase) * 2.5) : 0;
  ctx.fillStyle = "#242A28";
  ctx.fillRect(x - 6, y + 6 + legStep, 4, 5);
  ctx.fillRect(x + 2, y + 6 - legStep, 4, 5);

  // 左右小手臂
  const armSwing = agent.state === "moving" ? Math.round(Math.sin(agent.walkPhase) * 2) : 0;
  ctx.fillStyle = "#222625";
  ctx.fillRect(x - 11, y - 2 - armSwing, 3, 7);
  ctx.fillRect(x + 8, y - 2 + armSwing, 3, 7);
  ctx.fillStyle = agent.accentColor;
  ctx.fillRect(x - 10, y - 1 - armSwing, 2, 5);
  ctx.fillRect(x + 8, y - 1 + armSwing, 2, 5);

  // 机身躯干（圆角像素描边 + 胸前状态指示屏）
  ctx.fillStyle = "#222625";
  ctx.fillRect(x - 8, y - 4, 16, 11);
  ctx.fillStyle = agent.bodyColor;
  ctx.fillRect(x - 7, y - 3, 14, 9);
  ctx.fillStyle = agent.accentColor;
  ctx.fillRect(x - 4, y - 1, 8, 5);
  ctx.fillStyle = agent.state === "handoff" ? "#F59E0B" : "#34D399";
  ctx.fillRect(x - 1, y, 2, 2);

  // 大圆方头 + 左右耳麦/旋钮（像素倒角去尖刺）
  ctx.fillStyle = "#222625";
  ctx.fillRect(x - 10, y - 18, 20, 14);
  ctx.fillRect(x - 9, y - 19, 18, 16);
  // 左右小耳钮
  ctx.fillStyle = agent.accentColor;
  ctx.fillRect(x - 12, y - 14, 2, 6);
  ctx.fillRect(x + 10, y - 14, 2, 6);
  // 头部主体 + 顶高光
  ctx.fillStyle = agent.bodyColor;
  ctx.fillRect(x - 9, y - 18, 18, 13);
  ctx.fillStyle = "rgba(255,255,255,0.28)";
  ctx.fillRect(x - 7, y - 18, 14, 2);

  // 黑色像素面罩屏 + 萌态白方眼（带自然眨眼）
  ctx.fillStyle = "#1E2625";
  ctx.fillRect(x - 7, y - 15, 14, 8);
  ctx.fillStyle = agent.visorColor;
  const blink = Math.floor(t * 0.65 + agent.x) % 10 === 0 && t % 1 < 0.12;
  if (blink) {
    ctx.fillRect(x - 5, y - 11, 3, 1);
    ctx.fillRect(x + 2, y - 11, 3, 1);
  } else {
    ctx.fillRect(x - 5, y - 13, 3, 4);
    ctx.fillRect(x + 2, y - 13, 3, 4);
  }

  // 头顶精致配饰
  if (agent.accessory === "antenna") {
    ctx.fillStyle = "#222625";
    ctx.fillRect(x - 1, y - 23, 2, 4);
    ctx.fillStyle = "#72D6A8";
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

  // 仅在选中或鼠标悬停时显示干净浮签，平时绝不遮挡精致木地板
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
  const bw = Math.min(220, Math.ceil(ctx.measureText(text).width) + padX * 2);
  const bh = 21;
  const bx = Math.max(12, Math.min(WORLD_W - bw - 12, Math.round(x - bw / 2)));
  const by = Math.max(8, Math.round(y - 46));

  // 16-bit 硬投影 + 白底深松绿细框气泡
  ctx.fillStyle = "rgba(25, 36, 31, 0.22)";
  ctx.fillRect(bx + 2, by + 2, bw, bh);
  ctx.fillStyle = "#FFFEFA";
  ctx.fillRect(bx, by, bw, bh);
  ctx.strokeStyle = "#2E3F38";
  ctx.lineWidth = 1.5;
  ctx.strokeRect(bx, by, bw, bh);

  // 底部像素尖尾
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

  const mx = (from.x + to.x) / 2;
  const my = Math.min(from.y, to.y) - 18;
  ctx.font = 'bold 10px "SF Pro Text", "PingFang SC", sans-serif';
  const tw = Math.ceil(ctx.measureText(label).width) + 14;
  const bx = Math.round(mx - tw / 2);
  const by = Math.round(my);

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
  ctx.fillText(label, Math.round(mx), by + 10);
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
  const [activeEventLog, setActiveEventLog] = useState("工坊实时连接中，8 位数字专员协同就位...");
  const [selectedAgentId, setSelectedAgentId] = useState<string | null>(null);
  const [isHoveringAgent, setIsHoveringAgent] = useState(false);

  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const containerRef = useRef<HTMLDivElement | null>(null);
  const hoveredAgentIdRef = useRef<string | null>(null);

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
  const camRef = useRef({ x: WORLD_W / 2, y: WORLD_H / 2, zoom: 1 });
  const userPanRef = useRef({ dx: 0, dy: 0, zoomOffset: 1 });
  const dragRef = useRef<{ active: boolean; sx: number; sy: number; ox: number; oy: number }>({
    active: false,
    sx: 0,
    sy: 0,
    ox: 0,
    oy: 0,
  });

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
    const id = window.setInterval(() => setElapsedSec((s) => s + 1), 1000);
    return () => window.clearInterval(id);
  }, [open, running]);

  useEffect(() => {
    if (!open) return;
    const canvas = canvasRef.current;
    if (!canvas) return;
    const ctx = canvas.getContext("2d");
    if (!ctx) return;

    agentsRef.current = createInitialAgents();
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
      const fromAg = agents.find((a) => a.id === choreo.fromAgentId);
      const toAg = agents.find((a) => a.id === choreo.toAgentId);

      for (const ag of agents) {
        if (ag.id !== choreo.fromAgentId && ag.id !== choreo.toAgentId) {
          const home = ROOM_BY_ID[ag.homeRoomId];
          if (Math.hypot(ag.x - home.seatPos.x, ag.y - home.seatPos.y) > 8 && ag.path.length === 0) {
            ag.path = buildCorridorPath({ x: ag.x, y: ag.y }, null, home.seatPos, ag.homeRoomId);
            ag.state = "moving";
          } else if (ag.path.length === 0) {
            ag.state = "working";
          }
          ag.bubbleText = "";
        }
      }

      if (fromAg && toAg) {
        const leftSpot = { x: choreo.meetingPoint.x - 18, y: choreo.meetingPoint.y };
        const rightSpot = { x: choreo.meetingPoint.x + 18, y: choreo.meetingPoint.y };
        fromAg.path = buildCorridorPath(
          { x: fromAg.x, y: fromAg.y },
          fromAg.homeRoomId,
          leftSpot,
          null,
          choreo.meetingNode
        );
        toAg.path = buildCorridorPath(
          { x: toAg.x, y: toAg.y },
          toAg.homeRoomId,
          rightSpot,
          null,
          choreo.meetingNode
        );
        fromAg.state = "moving";
        toAg.state = "moving";
        fromAg.taskLabel = choreo.badgeText;
        toAg.taskLabel = choreo.badgeText;
        fromAg.bubbleText = "前往交接中…";
        toAg.bubbleText = "";
      }
      phase = "dispatch";
      phaseElapsed = 0;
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

      if (isRun) {
        simTime += dt;
        phaseElapsed += dt;

        const agents = agentsRef.current;
        const speed = 108;

        for (const ag of agents) {
          if (ag.path.length > 0) {
            const target = ag.path[0];
            const dx = target.x - ag.x;
            const dy = target.y - ag.y;
            const dist = Math.hypot(dx, dy);
            if (dist <= speed * dt + 1) {
              ag.x = target.x;
              ag.y = target.y;
              ag.path.shift();
            } else {
              ag.x += (dx / dist) * speed * dt;
              ag.y += (dy / dist) * speed * dt;
              ag.walkPhase += dt * 13;
              if (Math.abs(dx) > Math.abs(dy)) ag.facing = dx > 0 ? "right" : "left";
              else ag.facing = dy > 0 ? "down" : "up";
            }
          }
        }

        const fromAg = agents.find((a) => a.id === activeChoreo.fromAgentId);
        const toAg = agents.find((a) => a.id === activeChoreo.toAgentId);

        if (phase === "dispatch" && fromAg && toAg && fromAg.path.length === 0 && toAg.path.length === 0) {
          phase = "talking";
          phaseElapsed = 0;
          fromAg.state = "handoff";
          toAg.state = "handoff";
          fromAg.bubbleText = activeChoreo.fromSay;
          toAg.bubbleText = "";
        } else if (phase === "talking" && fromAg && toAg) {
          if (phaseElapsed > 1.7 && !toAg.bubbleText) {
            toAg.bubbleText = activeChoreo.toSay;
          }
          if (phaseElapsed > 4.2) {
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
          }
        } else if (phase === "returning" && fromAg && toAg) {
          if (fromAg.path.length === 0) fromAg.state = "working";
          if (toAg.path.length === 0) {
            toAg.state = "working";
            toAg.bubbleText = "";
          }
          if (phaseElapsed > 2.8 && fromAg.path.length === 0 && toAg.path.length === 0) {
            const list = choreoRef.current;
            currentIdx = (currentIdx + 1) % list.length;
            if (currentIdx === 0) setRoundNo((r) => r + 1);
            startHandoff(list[currentIdx]);
          }
        }
      }

      let targetX = WORLD_W / 2;
      let targetY = WORLD_H / 2;
      let targetZoom = 1;

      const agents = agentsRef.current;
      const fromAg = agents.find((a) => a.id === activeChoreo.fromAgentId);
      const toAg = agents.find((a) => a.id === activeChoreo.toAgentId);

      if (camMode === "handoff" && fromAg && toAg) {
        targetX = (fromAg.x + toAg.x) / 2;
        targetY = (fromAg.y + toAg.y) / 2 - 12;
        targetZoom = 1.62;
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
      camRef.current.x += (targetX - camRef.current.x) * lerp;
      camRef.current.y += (targetY - camRef.current.y) * lerp;
      camRef.current.zoom += (targetZoom - camRef.current.zoom) * lerp;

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

      ctx.save();
      ctx.scale(dpr, dpr);
      ctx.imageSmoothingEnabled = false;

      // 深松墨背景底板
      ctx.fillStyle = "#1E2D27";
      ctx.fillRect(0, 0, cw, ch);

      const baseScale = Math.min((cw - 24) / WORLD_W, (ch - 32) / WORLD_H);
      const scale = baseScale * camRef.current.zoom;
      const offsetX = cw / 2 - camRef.current.x * scale;
      const offsetY = ch / 2 - camRef.current.y * scale;

      ctx.translate(offsetX, offsetY);
      ctx.scale(scale, scale);

      // 建筑外框微投影 + 严格世界裁剪
      ctx.fillStyle = "rgba(8, 14, 12, 0.42)";
      ctx.fillRect(5, 6, WORLD_W, WORLD_H);

      ctx.save();
      ctx.beginPath();
      ctx.rect(0, 0, WORLD_W, WORLD_H);
      ctx.clip();

      drawPixelWoodFloor(ctx);
      drawPanoramicWindows(ctx, simTime);

      // 左右收口内墙
      ctx.fillStyle = "#2E3F38";
      ctx.fillRect(0, 42, 8, WORLD_H - 60);
      ctx.fillRect(WORLD_W - 8, 42, 8, WORLD_H - 60);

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
          room.id === toAg?.homeRoomId;
        drawRoom(ctx, room, simTime, statusColor, isHi, wbCount > 0 || Boolean(curProj.proposal));
      }

      for (const p of PLANTS) {
        drawPixelPlant(ctx, p.x, p.y, simTime);
      }

      // 底部深松墨建筑签章底座
      ctx.fillStyle = "#2E3F38";
      ctx.fillRect(0, WORLD_H - 18, WORLD_W, 18);
      ctx.fillStyle = "#486056";
      ctx.fillRect(0, WORLD_H - 18, WORLD_W, 1.5);
      ctx.fillStyle = "#D4E0D9";
      ctx.font = 'bold 9.5px ui-monospace, SFMono-Regular, monospace';
      ctx.textAlign = "center";
      ctx.textBaseline = "middle";
      ctx.fillText("YANXUE AGENT / STUDY TOUR STUDIO", WORLD_W / 2, WORLD_H - 8.5);

      const sortedAgents = [...agents].sort((a, b) => a.y - b.y);
      const hovId = hoveredAgentIdRef.current;
      for (const ag of sortedAgents) {
        drawPixelAgent(ctx, ag, simTime, ag.id === selId, ag.id === hovId);
      }

      if (phase === "talking" && fromAg && toAg) {
        drawHandoffBadge(ctx, fromAg, toAg, activeChoreo.badgeText, simTime);
      }

      for (const ag of sortedAgents) {
        if (ag.bubbleText) {
          drawSpeechBubble(ctx, ag.x, ag.y, ag.bubbleText);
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

  const hitTestAgent = useCallback((clientX: number, clientY: number): StudioAgentRuntime | null => {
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
    const wx = (sx - cw / 2) / scale + camRef.current.x;
    const wy = (sy - ch / 2) / scale + camRef.current.y;

    let hit: StudioAgentRuntime | null = null;
    let bestD = 28;
    for (const ag of agentsRef.current) {
      const d = Math.hypot(ag.x - wx, ag.y - wy);
      if (d < bestD) {
        bestD = d;
        hit = ag;
      }
    }
    return hit;
  }, []);

  const handleCanvasClick = useCallback(
    (e: React.MouseEvent<HTMLCanvasElement>) => {
      const hit = hitTestAgent(e.clientX, e.clientY);
      if (hit) {
        setSelectedAgentId(hit.id);
        setCameraMode("follow");
        setActiveEventLog(`已锁定跟随「${hit.name}」— ${hit.roleTitle}`);
      }
    },
    [hitTestAgent]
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

        {/* 2. 楼层信息与镜头控制栏 */}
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

          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={() => setRunning((r) => !r)}
              className={`inline-flex items-center gap-1.5 h-8 px-3.5 rounded-lg text-xs font-semibold border transition-colors ${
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
                className="inline-flex items-center gap-1.5 h-8 px-3 rounded-lg bg-[#2E433B] hover:bg-[#385248] border border-[#486459] text-xs font-semibold text-[#EEF5F0] transition-colors"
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
              if (cameraMode !== "overview") return;
              dragRef.current = {
                active: true,
                sx: e.clientX,
                sy: e.clientY,
                ox: userPanRef.current.dx,
                oy: userPanRef.current.dy,
              };
            }}
            onMouseMove={(e) => {
              if (dragRef.current.active) {
                const zoom = camRef.current.zoom || 1;
                userPanRef.current.dx = dragRef.current.ox - (e.clientX - dragRef.current.sx) / zoom;
                userPanRef.current.dy = dragRef.current.oy - (e.clientY - dragRef.current.sy) / zoom;
                return;
              }
              const hit = hitTestAgent(e.clientX, e.clientY);
              const nextId = hit?.id || null;
              if (hoveredAgentIdRef.current !== nextId) {
                hoveredAgentIdRef.current = nextId;
                setIsHoveringAgent(Boolean(nextId));
              }
            }}
            onMouseUp={() => {
              dragRef.current.active = false;
            }}
            onMouseLeave={() => {
              dragRef.current.active = false;
              hoveredAgentIdRef.current = null;
              setIsHoveringAgent(false);
            }}
            className={`block w-full h-full ${
              isHoveringAgent ? "cursor-pointer" : "cursor-grab active:cursor-grabbing"
            }`}
          />

          {/* 选中角色浮层详情卡 */}
          {selectedAgent && (
            <div className="absolute bottom-3 left-4 z-20 rounded-2xl bg-[#1F2F29]/95 border border-[#456055] backdrop-blur-md px-3.5 py-2.5 shadow-xl flex items-center gap-3 max-w-[92%]">
              <span
                className="w-3.5 h-3.5 rounded-full shrink-0 border border-white/40"
                style={{ backgroundColor: selectedAgent.bodyColor }}
              />
              <div className="min-w-0">
                <div className="flex items-center gap-2">
                  <span className="text-xs font-bold text-[#FAF6EC]">{selectedAgent.name}</span>
                  <span className="px-1.5 py-0.5 rounded bg-[#2F463D] text-[#E8A34D] font-mono text-[10px] font-bold">
                    {selectedAgent.moduleTag}
                  </span>
                </div>
                <div className="text-[11px] text-[#B7CCC1] truncate">
                  {selectedAgent.roleTitle} · 负责 Step {selectedAgent.stepId}
                </div>
              </div>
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
          )}
        </div>

        {/* 4. 底部状态图例与实时事件播报条 */}
        <div className="px-5 py-2.5 bg-[#23352E] border-t border-[#344B42] flex flex-wrap items-center justify-between gap-3 text-[11px] shrink-0">
          <div className="flex items-center gap-4 text-[#C6D8CE]">
            <span className="inline-flex items-center gap-1.5">
              <span className="w-2 h-2 rounded-[2px] bg-[#34D399]" />
              工作 / 协作
            </span>
            <span className="inline-flex items-center gap-1.5">
              <span className="w-2 h-2 rounded-[2px] bg-[#F59E0B]" />
              移动 / 交接
            </span>
            <span className="inline-flex items-center gap-1.5">
              <span className="w-2 h-2 rounded-[2px] bg-[#EF4444]" />
              异常提醒
            </span>
            <span className="hidden lg:inline text-[#6E8B7D]">|</span>
            <span className="hidden lg:inline text-[#E8D7B9] truncate max-w-[360px]">
              {activeEventLog}
            </span>
          </div>

          <div className="text-[#94AEA1]">
            悬停看名签 · 点击角色跟随 · 滚轮缩放 / 自动交接特写
          </div>
        </div>
      </div>
    </div>
  );
}

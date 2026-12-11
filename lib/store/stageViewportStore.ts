"use client";

import { create } from "zustand";
import { ActiveStageContext } from "@/types/workbuddy";

interface StageViewportState {
  /** 展播厅当前展示页或平铺视图中可见面积占比最大的页（纯运行态，不持久化） */
  activeStage: ActiveStageContext | null;
  /** 是否开启“偏向当前展播厅聚焦页”（默认开启，用户可一键临时暂停/恢复） */
  followStageEnabled: boolean;
  setActiveStage: (ctx: ActiveStageContext | null) => void;
  clearActiveStageForFile: (fileName: string) => void;
  setFollowStageEnabled: (enabled: boolean) => void;
}

export const useStageViewportStore = create<StageViewportState>((set) => ({
  activeStage: null,
  followStageEnabled: true,
  setActiveStage: (ctx) =>
    set((prev) => {
      const a = prev.activeStage;
      if (
        a &&
        ctx &&
        a.fileName === ctx.fileName &&
        a.kind === ctx.kind &&
        a.slideNumber === ctx.slideNumber &&
        a.totalSlides === ctx.totalSlides &&
        a.viewMode === ctx.viewMode &&
        a.slideTitle === ctx.slideTitle &&
        Math.abs(a.visibleRatio - ctx.visibleRatio) < 0.03
      ) {
        return prev;
      }
      return { activeStage: ctx };
    }),
  clearActiveStageForFile: (fileName) =>
    set((prev) => (prev.activeStage?.fileName === fileName ? { activeStage: null } : prev)),
  setFollowStageEnabled: (enabled) => set({ followStageEnabled: enabled }),
}));

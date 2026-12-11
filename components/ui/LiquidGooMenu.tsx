"use client";

import React, { useEffect, useId, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { ChevronLeft, ChevronRight, Sparkles } from "lucide-react";
import { softSpringEase } from "@/lib/motion/liquidGlass";

export interface LiquidGooSubItem {
  id: string;
  label: string;
  badge?: string;
  onClick: () => void;
}

export interface LiquidGooMenuItem {
  id: string;
  label: string;
  danger?: boolean;
  onClick?: () => void;
  submenu?: LiquidGooSubItem[];
}

interface LiquidGooMenuProps {
  triggerLabel?: string;
  items: LiquidGooMenuItem[];
  disabled?: boolean;
  /** 优先展开方向，空间不足时自动翻转防裁切 */
  submenuSide?: "left" | "right";
}

const TRIGGER_W = 104;
const TRIGGER_H = 32;
const MENU_W = 176;
const SUB_W = 160;
const ROW_H = 34;
const MENU_PAD_Y = 8;
const SUB_GAP = 10;
const STAGE_PAD = 24; // 四周预留 24px 给 SVG 融球模糊与悬浮投影，彻底杜绝边缘切影

/**
 * 源自组件 02「操作菜单液态融流（Actions Cascading Liquid Menu）」：
 * - 通过 Portal 挂载至 document.body（fixed 视口坐标），绝不被父级 overflow 容器裁切
 * - 单一 SVG 融球图层将触发按钮、主菜单与二级子菜单融合成连续液态玻璃体，自动适配左右方向
 */
export function LiquidGooMenu({
  triggerLabel = "快捷操作",
  items,
  disabled = false,
  submenuSide = "left",
}: LiquidGooMenuProps) {
  const rawUid = useId();
  const filterId = `lgMenuGoo${rawUid.replace(/[^a-zA-Z0-9]/g, "")}`;
  const [open, setOpen] = useState(false);
  const [menuP, setMenuP] = useState(0);
  const [subP, setSubP] = useState(0);
  const [hoverIdx, setHoverIdx] = useState<number>(0);
  const [activeSubOwnerIdx, setActiveSubOwnerIdx] = useState<number | null>(null);
  const [hoverSubIdx, setHoverSubIdx] = useState<number>(0);
  const [anchorRect, setAnchorRect] = useState<{
    left: number;
    top: number;
    right: number;
    width: number;
    height: number;
  } | null>(null);
  const [resolvedSide, setResolvedSide] = useState<"left" | "right">(submenuSide);

  const rootRef = useRef<HTMLDivElement | null>(null);
  const overlayRef = useRef<HTMLDivElement | null>(null);
  const menuPRef = useRef(0);
  const subPRef = useRef(0);
  const menuRafRef = useRef<number>(0);
  const subRafRef = useRef<number>(0);

  const animateRefValue = (
    rafSlot: React.MutableRefObject<number>,
    valRef: React.MutableRefObject<number>,
    setter: (v: number) => void,
    target: number,
    durationMs: number
  ) => {
    if (rafSlot.current) cancelAnimationFrame(rafSlot.current);
    const reduced =
      typeof window !== "undefined" &&
      window.matchMedia?.("(prefers-reduced-motion: reduce)").matches;
    if (reduced) {
      valRef.current = target;
      setter(target);
      return;
    }
    const from = valRef.current;
    const start = performance.now();
    const tick = (now: number) => {
      const t = Math.min(1, (now - start) / durationMs);
      const eased = target > from ? softSpringEase(t) : 1 - Math.pow(1 - t, 3);
      const next = from + (target - from) * eased;
      valRef.current = next;
      setter(next);
      if (t < 1) {
        rafSlot.current = requestAnimationFrame(tick);
      } else {
        rafSlot.current = 0;
      }
    };
    rafSlot.current = requestAnimationFrame(tick);
  };

  const measureAnchor = () => {
    const el = rootRef.current;
    if (!el || typeof window === "undefined") return;
    const r = el.getBoundingClientRect();
    setAnchorRect({
      left: r.left,
      top: r.top,
      right: r.right,
      width: r.width,
      height: r.height,
    });
    // 按视口剩余空间智能决定二级菜单朝向，防止左/右贴边裁切
    const spaceLeft = r.right - MENU_W - SUB_GAP - SUB_W - 12;
    const spaceRight = window.innerWidth - (r.left + MENU_W + SUB_GAP + SUB_W + 12);
    if (submenuSide === "left") {
      setResolvedSide(spaceLeft >= 0 || spaceLeft >= spaceRight ? "left" : "right");
    } else {
      setResolvedSide(spaceRight >= 0 || spaceRight >= spaceLeft ? "right" : "left");
    }
  };

  useEffect(() => {
    if (open) {
      measureAnchor();
    }
    animateRefValue(menuRafRef, menuPRef, setMenuP, open ? 1 : 0, open ? 430 : 240);
    if (!open) {
      setActiveSubOwnerIdx(null);
      animateRefValue(subRafRef, subPRef, setSubP, 0, 200);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open]);

  useEffect(() => {
    const wantsSub = open && activeSubOwnerIdx !== null;
    animateRefValue(subRafRef, subPRef, setSubP, wantsSub ? 1 : 0, wantsSub ? 380 : 210);
  }, [open, activeSubOwnerIdx]);

  // 外部点击 / Escape / 滚动 / 视口变化时自动收起，防止浮层脱锚
  useEffect(() => {
    if (!open) return;
    const onDown = (e: MouseEvent) => {
      const target = e.target as Node;
      const inRoot = rootRef.current?.contains(target);
      const inOverlay = overlayRef.current?.contains(target);
      if (!inRoot && !inOverlay) {
        setOpen(false);
      }
    };
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") setOpen(false);
    };
    const onViewportChange = () => setOpen(false);

    document.addEventListener("mousedown", onDown);
    window.addEventListener("keydown", onKey);
    window.addEventListener("resize", onViewportChange);
    window.addEventListener("scroll", onViewportChange, true);
    return () => {
      document.removeEventListener("mousedown", onDown);
      window.removeEventListener("keydown", onKey);
      window.removeEventListener("resize", onViewportChange);
      window.removeEventListener("scroll", onViewportChange, true);
    };
  }, [open]);

  useEffect(() => {
    return () => {
      if (menuRafRef.current) cancelAnimationFrame(menuRafRef.current);
      if (subRafRef.current) cancelAnimationFrame(subRafRef.current);
    };
  }, []);

  const menuH = items.length * ROW_H + MENU_PAD_Y * 2;
  const subOwner = activeSubOwnerIdx !== null ? items[activeSubOwnerIdx] : null;
  const subItems = subOwner?.submenu || [];
  const subH = Math.max(ROW_H + MENU_PAD_Y * 2, subItems.length * ROW_H + MENU_PAD_Y * 2);

  // 内部坐标系（四周留 STAGE_PAD 缓冲，确保融球滤镜阴影 100% 不被裁剪）
  const stageW = STAGE_PAD * 2 + MENU_W + SUB_GAP + SUB_W;
  const subTopOffset = MENU_PAD_Y + (activeSubOwnerIdx ?? Math.min(2, items.length - 1)) * ROW_H - 6;
  const bodyH = Math.max(menuH, subTopOffset + subH);
  const stageH = STAGE_PAD * 2 + TRIGGER_H + 10 + bodyH;

  const isLeft = resolvedSide === "left";
  const menuX = isLeft ? STAGE_PAD + SUB_W + SUB_GAP : STAGE_PAD;
  const triggerX = isLeft ? menuX + MENU_W - TRIGGER_W : menuX;
  const triggerY = STAGE_PAD;
  const menuY = triggerY + TRIGGER_H + 10;

  // 主菜单从触发胶囊液态融流展开
  const mp = Math.max(0, menuP);
  const curMenuW = TRIGGER_W + (MENU_W - TRIGGER_W) * Math.min(1.03, mp);
  const curMenuH = TRIGGER_H + (menuH - TRIGGER_H) * Math.min(1.04, mp);
  const curMenuX = triggerX + (menuX - triggerX) * Math.min(1, mp);
  const curMenuY = triggerY + (menuY - triggerY) * mp;
  const curMenuR = 16 + 4 * Math.min(1, mp);

  // 二级子菜单从对应行侧缘液态鼓包伸出
  const sp = Math.max(0, subP);
  const subAnchorRowY = menuY + subTopOffset;
  const targetSubX = isLeft ? menuX - SUB_W - SUB_GAP : menuX + MENU_W + SUB_GAP;
  const seedSubX = isLeft ? menuX + 16 : menuX + MENU_W - 44;
  const curSubW = 28 + (SUB_W - 28) * Math.min(1.03, sp);
  const curSubH = 28 + (subH - 28) * Math.min(1.03, sp);
  const curSubX = seedSubX + (targetSubX - seedSubX) * sp;
  const curSubY = subAnchorRowY;

  const showOverlay = (open || menuP > 0.02) && Boolean(anchorRect) && typeof document !== "undefined";
  const menuContentOpacity = Math.max(0, Math.min(1, (menuP - 0.32) / 0.55));
  const subContentOpacity = Math.max(0, Math.min(1, (subP - 0.35) / 0.55));

  // 将舞台精确对齐到视口中触发按钮的屏幕位置
  const stageLeft = anchorRect ? anchorRect.left - triggerX : 0;
  const stageTop = anchorRect ? anchorRect.top - triggerY : 0;

  const portalOverlay =
    showOverlay && anchorRect
      ? createPortal(
          <div
            ref={overlayRef}
            className="fixed z-[90]"
            style={{
              left: `${stageLeft}px`,
              top: `${stageTop}px`,
              width: `${stageW}px`,
              height: `${stageH}px`,
              pointerEvents: "none",
            }}
          >
            <svg
              aria-hidden="true"
              focusable="false"
              width="0"
              height="0"
              style={{
                position: "fixed",
                left: 0,
                top: 0,
                width: 0,
                height: 0,
                overflow: "hidden",
                pointerEvents: "none",
              }}
            >
              <defs>
                <filter
                  id={filterId}
                  x="-20%"
                  y="-20%"
                  width="140%"
                  height="140%"
                  colorInterpolationFilters="sRGB"
                >
                  <feGaussianBlur in="SourceGraphic" stdDeviation="6.2" result="blur" />
                  <feColorMatrix
                    in="blur"
                    mode="matrix"
                    values="1 0 0 0 0  0 1 0 0 0  0 0 1 0 0  0 0 0 22 -10"
                    result="goo"
                  />
                  <feGaussianBlur in="goo" stdDeviation="6" result="shBlur1" />
                  <feOffset in="shBlur1" dx="0" dy="5.5" result="shOff1" />
                  <feFlood floodColor="#1c2536" floodOpacity="0.16" result="shCol1" />
                  <feComposite in="shCol1" in2="shOff1" operator="in" result="shadow1" />

                  <feGaussianBlur in="goo" stdDeviation="1.5" result="shBlur2" />
                  <feOffset in="shBlur2" dx="0" dy="1" result="shOff2" />
                  <feFlood floodColor="#1c2536" floodOpacity="0.07" result="shCol2" />
                  <feComposite in="shCol2" in2="shOff2" operator="in" result="shadow2" />

                  <feFlood floodColor="#fcfcfd" floodOpacity="0.97" result="bodyCol" />
                  <feComposite in="bodyCol" in2="goo" operator="in" result="glassBody" />

                  <feGaussianBlur in="goo" stdDeviation="4" result="inBlur" />
                  <feComposite in="goo" in2="inBlur" operator="out" result="innerMask" />
                  <feFlood floodColor="#848da0" floodOpacity="0.25" result="innerCol" />
                  <feComposite in="innerCol" in2="innerMask" operator="in" result="innerShade" />

                  <feMorphology in="goo" operator="erode" radius="1.35" result="eroded" />
                  <feComposite in="goo" in2="eroded" operator="out" result="rimMask" />
                  <feFlood floodColor="#ffffff" floodOpacity="0.98" result="rimCol" />
                  <feComposite in="rimCol" in2="rimMask" operator="in" result="specularRim" />

                  <feMerge>
                    <feMergeNode in="shadow1" />
                    <feMergeNode in="shadow2" />
                    <feMergeNode in="glassBody" />
                    <feMergeNode in="innerShade" />
                    <feMergeNode in="specularRim" />
                  </feMerge>
                </filter>
              </defs>
            </svg>

            {/* 底层 SVG 融球玻璃层 */}
            <div
              aria-hidden="true"
              className="pointer-events-none absolute inset-0"
              style={{ filter: `url(#${filterId})` }}
            >
              <div
                style={{
                  position: "absolute",
                  left: `${triggerX}px`,
                  top: `${triggerY}px`,
                  width: `${TRIGGER_W}px`,
                  height: `${TRIGGER_H}px`,
                  borderRadius: "9999px",
                  background: "#fbfbfc",
                }}
              />
              {mp > 0.01 && (
                <div
                  style={{
                    position: "absolute",
                    left: `${curMenuX}px`,
                    top: `${curMenuY}px`,
                    width: `${curMenuW}px`,
                    height: `${curMenuH}px`,
                    borderRadius: `${curMenuR}px`,
                    background: "#fbfbfc",
                  }}
                />
              )}
              {sp > 0.02 && subItems.length > 0 && (
                <div
                  style={{
                    position: "absolute",
                    left: `${curSubX}px`,
                    top: `${curSubY}px`,
                    width: `${curSubW}px`,
                    height: `${curSubH}px`,
                    borderRadius: "18px",
                    background: "#fbfbfc",
                  }}
                />
              )}
            </div>

            {/* 顶部触发胶囊交互层 */}
            <button
              type="button"
              onClick={() => setOpen((v) => !v)}
              className="pointer-events-auto absolute inline-flex items-center justify-center gap-1.5 rounded-full text-xs font-bold text-[#16181d] whitespace-nowrap"
              style={{
                left: `${triggerX}px`,
                top: `${triggerY}px`,
                width: `${TRIGGER_W}px`,
                height: `${TRIGGER_H}px`,
              }}
            >
              <Sparkles className="w-3.5 h-3.5" style={{ color: "var(--lg-accent-hex)" }} />
              <span>{triggerLabel}</span>
            </button>

            {/* 主菜单列表 */}
            {menuContentOpacity > 0.01 && (
              <div
                className="pointer-events-auto absolute py-2 px-1.5"
                style={{
                  left: `${menuX}px`,
                  top: `${menuY}px`,
                  width: `${MENU_W}px`,
                  height: `${menuH}px`,
                  opacity: menuContentOpacity,
                }}
              >
                <div
                  aria-hidden="true"
                  className="pointer-events-none absolute left-1.5 right-1.5 rounded-xl transition-transform duration-250 ease-[cubic-bezier(0.34,1.36,0.64,1)]"
                  style={{
                    top: `${MENU_PAD_Y}px`,
                    height: `${ROW_H}px`,
                    transform: `translate3d(0, ${hoverIdx * ROW_H}px, 0)`,
                    background: "rgba(var(--lg-accent-rgb), 0.11)",
                  }}
                />

                {items.map((item, idx) => {
                  const hasSub = Boolean(item.submenu && item.submenu.length > 0);
                  const isHover = idx === hoverIdx;
                  return (
                    <button
                      key={item.id}
                      type="button"
                      onMouseEnter={() => {
                        setHoverIdx(idx);
                        if (hasSub) {
                          setActiveSubOwnerIdx(idx);
                          setHoverSubIdx(0);
                        } else {
                          setActiveSubOwnerIdx(null);
                        }
                      }}
                      onClick={() => {
                        if (hasSub) {
                          setActiveSubOwnerIdx((cur) => (cur === idx ? null : idx));
                        } else {
                          setOpen(false);
                          item.onClick?.();
                        }
                      }}
                      className={`relative z-10 w-full px-3 rounded-xl flex items-center justify-between text-xs font-semibold transition-colors ${
                        item.danger
                          ? "text-[#e5383b]"
                          : isHover
                          ? "text-[#16181d]"
                          : "text-[#3f3f3c]"
                      }`}
                      style={{ height: `${ROW_H}px` }}
                    >
                      {hasSub && isLeft ? (
                        <>
                          <ChevronLeft
                            className={`w-3.5 h-3.5 shrink-0 transition-transform duration-200 ${
                              activeSubOwnerIdx === idx
                                ? "-translate-x-0.5 text-[#16181d]"
                                : "text-[#8a8f99]"
                            }`}
                          />
                          <span className="truncate flex-1 text-left ml-1">{item.label}</span>
                        </>
                      ) : (
                        <>
                          <span className="truncate">{item.label}</span>
                          {hasSub && (
                            <ChevronRight
                              className={`w-3.5 h-3.5 shrink-0 transition-transform duration-200 ${
                                activeSubOwnerIdx === idx
                                  ? "translate-x-0.5 text-[#16181d]"
                                  : "text-[#8a8f99]"
                              }`}
                            />
                          )}
                        </>
                      )}
                    </button>
                  );
                })}
              </div>
            )}

            {/* 二级级联子菜单 */}
            {subContentOpacity > 0.01 && subItems.length > 0 && (
              <div
                className="pointer-events-auto absolute py-2 px-1.5"
                style={{
                  left: `${targetSubX}px`,
                  top: `${subAnchorRowY}px`,
                  width: `${SUB_W}px`,
                  height: `${subH}px`,
                  opacity: subContentOpacity,
                }}
              >
                <div
                  aria-hidden="true"
                  className="pointer-events-none absolute left-1.5 right-1.5 rounded-xl transition-transform duration-250 ease-[cubic-bezier(0.34,1.36,0.64,1)]"
                  style={{
                    top: `${MENU_PAD_Y}px`,
                    height: `${ROW_H}px`,
                    transform: `translate3d(0, ${hoverSubIdx * ROW_H}px, 0)`,
                    background: "rgba(var(--lg-accent-rgb), 0.12)",
                  }}
                />
                {subItems.map((sub, sIdx) => (
                  <button
                    key={sub.id}
                    type="button"
                    onMouseEnter={() => setHoverSubIdx(sIdx)}
                    onClick={() => {
                      setOpen(false);
                      sub.onClick();
                    }}
                    className="relative z-10 w-full px-3 rounded-xl flex items-center justify-between text-xs font-semibold text-[#16181d]"
                    style={{ height: `${ROW_H}px` }}
                  >
                    <span className="truncate">{sub.label}</span>
                    {sub.badge && (
                      <span className="text-[10px] font-mono text-[#8a8f99]">{sub.badge}</span>
                    )}
                  </button>
                ))}
              </div>
            )}
          </div>,
          document.body
        )
      : null;

  return (
    <div
      ref={rootRef}
      className="relative inline-block shrink-0"
      style={{ width: `${TRIGGER_W}px`, height: `${TRIGGER_H}px` }}
    >
      <button
        type="button"
        disabled={disabled}
        onClick={() => {
          measureAnchor();
          setOpen((v) => !v);
        }}
        className={`liquid-btn-ghost w-full h-full rounded-full inline-flex items-center justify-center gap-1.5 text-xs font-semibold whitespace-nowrap disabled:opacity-50 ${
          showOverlay ? "invisible" : ""
        }`}
      >
        <Sparkles className="w-3.5 h-3.5 text-[#C97A16]" />
        <span>{triggerLabel}</span>
      </button>
      {portalOverlay}
    </div>
  );
}

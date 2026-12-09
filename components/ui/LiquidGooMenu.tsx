"use client";

import React, { useEffect, useId, useRef, useState } from "react";
import { ChevronRight, Sparkles } from "lucide-react";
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
  /** 子菜单默认展开方向，防止右侧贴边裁切 */
  submenuSide?: "left" | "right";
}

const TRIGGER_W = 104;
const TRIGGER_H = 32;
const MENU_W = 176;
const SUB_W = 152;
const ROW_H = 34;
const MENU_PAD_Y = 8;

/**
 * 源自组件 02「操作菜单液态融流（Actions Cascading Liquid Menu）」：
 * - 单一 SVG #lg-glass 融球图层将触发按钮、主菜单与二级子菜单融合成连续液态玻璃体
 * - 展开/收起时可见明显的粘滞液桥拉丝；悬停项由弹簧高亮条丝滑跟踪；二级子菜单从边缘液态鼓包伸出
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

  const rootRef = useRef<HTMLDivElement | null>(null);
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

  useEffect(() => {
    animateRefValue(menuRafRef, menuPRef, setMenuP, open ? 1 : 0, open ? 430 : 240);
    if (!open) {
      setActiveSubOwnerIdx(null);
      animateRefValue(subRafRef, subPRef, setSubP, 0, 200);
    }
  }, [open]);

  useEffect(() => {
    const wantsSub = open && activeSubOwnerIdx !== null;
    animateRefValue(subRafRef, subPRef, setSubP, wantsSub ? 1 : 0, wantsSub ? 380 : 210);
  }, [open, activeSubOwnerIdx]);

  // 外部点击或 Escape 收起
  useEffect(() => {
    if (!open) return;
    const onDown = (e: MouseEvent) => {
      if (rootRef.current && !rootRef.current.contains(e.target as Node)) {
        setOpen(false);
      }
    };
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") setOpen(false);
    };
    document.addEventListener("mousedown", onDown);
    window.addEventListener("keydown", onKey);
    return () => {
      document.removeEventListener("mousedown", onDown);
      window.removeEventListener("keydown", onKey);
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

  // 坐标系：以右上角触发胶囊为锚点，构造足够容纳主菜单 + 侧出子菜单的局部画布
  const stageW = MENU_W + SUB_W + 24;
  const stageH = TRIGGER_H + 10 + Math.max(menuH, subH + 64) + 18;
  const triggerX = submenuSide === "left" ? stageW - TRIGGER_W - 8 : 8;
  const triggerY = 4;
  const menuX = submenuSide === "left" ? stageW - MENU_W - 8 : 8;
  const menuY = triggerY + TRIGGER_H + 10;

  // 主菜单从触发胶囊内部液态融流展开
  const mp = Math.max(0, menuP);
  const curMenuW = TRIGGER_W + (MENU_W - TRIGGER_W) * Math.min(1.04, mp);
  const curMenuH = TRIGGER_H + (menuH - TRIGGER_H) * Math.min(1.05, mp);
  const curMenuX = triggerX + (menuX - triggerX) * Math.min(1, mp);
  const curMenuY = triggerY + (menuY - triggerY) * mp;
  const curMenuR = 16 + 4 * Math.min(1, mp);

  // 二级子菜单从主菜单对应行侧缘鼓包伸出
  const sp = Math.max(0, subP);
  const subAnchorRowY =
    menuY + MENU_PAD_Y + (activeSubOwnerIdx ?? 1) * ROW_H - 6;
  const targetSubX = submenuSide === "left" ? menuX - SUB_W - 10 : menuX + MENU_W + 10;
  const seedSubX = submenuSide === "left" ? menuX + 18 : menuX + MENU_W - 44;
  const curSubW = 28 + (SUB_W - 28) * Math.min(1.04, sp);
  const curSubH = 28 + (subH - 28) * Math.min(1.04, sp);
  const curSubX = seedSubX + (targetSubX - seedSubX) * sp;
  const curSubY = subAnchorRowY;

  const showOverlay = open || menuP > 0.02;
  const menuContentOpacity = Math.max(0, Math.min(1, (menuP - 0.32) / 0.55));
  const subContentOpacity = Math.max(0, Math.min(1, (subP - 0.35) / 0.55));

  return (
    <div
      ref={rootRef}
      className="relative inline-block shrink-0"
      style={{ width: `${TRIGGER_W}px`, height: `${TRIGGER_H}px` }}
    >
      {/* 静默占位按钮（收起时独立展示标准液态玻璃按钮，零滤镜常驻开销） */}
      {!showOverlay && (
        <button
          type="button"
          disabled={disabled}
          onClick={() => setOpen(true)}
          className="liquid-btn-ghost w-full h-full rounded-full inline-flex items-center justify-center gap-1.5 text-xs font-semibold whitespace-nowrap disabled:opacity-50"
        >
          <Sparkles className="w-3.5 h-3.5 text-[#C97A16]" />
          <span>{triggerLabel}</span>
        </button>
      )}

      {/* 展开 / 动画态：图字分离 SVG Metaball 液态玻璃菜单舞台 */}
      {showOverlay && (
        <div
          className="absolute z-50"
          style={{
            top: `-${triggerY}px`,
            right: submenuSide === "left" ? `-8px` : undefined,
            left: submenuSide === "right" ? `-8px` : undefined,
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
                x="-30%"
                y="-30%"
                width="160%"
                height="160%"
                colorInterpolationFilters="sRGB"
              >
                <feGaussianBlur in="SourceGraphic" stdDeviation="6.5" result="blur" />
                <feColorMatrix
                  in="blur"
                  mode="matrix"
                  values="1 0 0 0 0  0 1 0 0 0  0 0 1 0 0  0 0 0 22 -10"
                  result="goo"
                />
                <feGaussianBlur in="goo" stdDeviation="6.5" result="shBlur1" />
                <feOffset in="shBlur1" dx="0" dy="6" result="shOff1" />
                <feFlood floodColor="#1c2536" floodOpacity="0.16" result="shCol1" />
                <feComposite in="shCol1" in2="shOff1" operator="in" result="shadow1" />

                <feGaussianBlur in="goo" stdDeviation="1.6" result="shBlur2" />
                <feOffset in="shBlur2" dx="0" dy="1" result="shOff2" />
                <feFlood floodColor="#1c2536" floodOpacity="0.07" result="shCol2" />
                <feComposite in="shCol2" in2="shOff2" operator="in" result="shadow2" />

                <feFlood floodColor="#fcfcfd" floodOpacity="0.97" result="bodyCol" />
                <feComposite in="bodyCol" in2="goo" operator="in" result="glassBody" />

                <feGaussianBlur in="goo" stdDeviation="4.2" result="inBlur" />
                <feComposite in="goo" in2="inBlur" operator="out" result="innerMask" />
                <feFlood floodColor="#848da0" floodOpacity="0.26" result="innerCol" />
                <feComposite in="innerCol" in2="innerMask" operator="in" result="innerShade" />

                <feMorphology in="goo" operator="erode" radius="1.4" result="eroded" />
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

          {/* 底层 SVG 融球玻璃层（几何体自身采用珍珠白 #fbfbfc，杜绝黑块兜底） */}
          <div
            aria-hidden="true"
            className="pointer-events-none absolute inset-0"
            style={{ filter: `url(#${filterId})` }}
          >
            {/* Trigger blob */}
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
            {/* Main dropdown blob */}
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
            {/* Cascading submenu blob */}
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

          {/* 上层清晰交互层 */}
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
              {/* 弹簧跟随选中高亮条 */}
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
                    <span className="truncate">{item.label}</span>
                    {hasSub && (
                      <ChevronRight
                        className={`w-3.5 h-3.5 shrink-0 transition-transform duration-200 ${
                          activeSubOwnerIdx === idx ? "translate-x-0.5 text-[#16181d]" : "text-[#8a8f99]"
                        }`}
                      />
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
        </div>
      )}
    </div>
  );
}

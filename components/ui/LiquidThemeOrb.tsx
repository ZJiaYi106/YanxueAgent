"use client";

import React, { useEffect, useRef, useState } from "react";
import {
  LIQUID_ACCENT_PRESETS,
  LIQUID_THEME_STORAGE_KEY,
  LiquidAccentPreset,
  applyLiquidAccentCssVars,
  mixColor,
  rgbaString,
} from "@/lib/motion/liquidGlass";

/**
 * 源自组件 04「液态玻璃取色器（Color Picker）」：
 * - 收起态：32×32 液态玻璃圆球，内置 4 颗微缩色珠
 * - 展开态：柔和弹簧弹出取色卡片，双环选色器滑动切换、滑块调节全站光学氛围强度
 * - 切色时通过 requestAnimationFrame + mixColor 连续插值更新全站 --lg-accent-rgb 与环境光晕
 */
export function LiquidThemeOrb() {
  const [open, setOpen] = useState(false);
  const [activeIndex, setActiveIndex] = useState(0);
  const [glowStrength, setGlowStrength] = useState(0.68);
  const [displayHex, setDisplayHex] = useState(LIQUID_ACCENT_PRESETS[0].hex);

  const rootRef = useRef<HTMLDivElement | null>(null);
  const currentHexRef = useRef(LIQUID_ACCENT_PRESETS[0].hex);
  const rafRef = useRef<number>(0);

  // 初始化恢复本地偏好
  useEffect(() => {
    try {
      const raw = localStorage.getItem(LIQUID_THEME_STORAGE_KEY);
      if (raw) {
        const parsed = JSON.parse(raw) as { id?: string; glow?: number };
        const idx = LIQUID_ACCENT_PRESETS.findIndex((p) => p.id === parsed.id);
        const safeIdx = idx >= 0 ? idx : 0;
        const safeGlow =
          typeof parsed.glow === "number" && !Number.isNaN(parsed.glow)
            ? Math.max(0.15, Math.min(1, parsed.glow))
            : 0.68;
        setActiveIndex(safeIdx);
        setGlowStrength(safeGlow);
        const hex = LIQUID_ACCENT_PRESETS[safeIdx].hex;
        currentHexRef.current = hex;
        setDisplayHex(hex);
        applyLiquidAccentCssVars(hex, safeGlow);
        return;
      }
    } catch {
      // ignore storage errors
    }
    applyLiquidAccentCssVars(LIQUID_ACCENT_PRESETS[0].hex, 0.68);
  }, []);

  // 点击外部或 Escape 收起
  useEffect(() => {
    if (!open) return;
    const onPointerDown = (e: MouseEvent) => {
      if (rootRef.current && !rootRef.current.contains(e.target as Node)) {
        setOpen(false);
      }
    };
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") setOpen(false);
    };
    document.addEventListener("mousedown", onPointerDown);
    window.addEventListener("keydown", onKey);
    return () => {
      document.removeEventListener("mousedown", onPointerDown);
      window.removeEventListener("keydown", onKey);
    };
  }, [open]);

  // 连续色彩插值过渡
  const selectPreset = (idx: number) => {
    const target: LiquidAccentPreset = LIQUID_ACCENT_PRESETS[idx];
    if (!target) return;
    setActiveIndex(idx);

    const fromHex = currentHexRef.current;
    const toHex = target.hex;
    if (rafRef.current) cancelAnimationFrame(rafRef.current);

    const start = performance.now();
    const duration = 360;
    const tick = (now: number) => {
      const p = Math.min(1, (now - start) / duration);
      const eased = 1 - Math.pow(1 - p, 3);
      const mixed = mixColor(fromHex, toHex, eased);
      currentHexRef.current = mixed;
      setDisplayHex(mixed);
      applyLiquidAccentCssVars(mixed, glowStrength);
      if (p < 1) {
        rafRef.current = requestAnimationFrame(tick);
      } else {
        rafRef.current = 0;
      }
    };
    rafRef.current = requestAnimationFrame(tick);

    try {
      localStorage.setItem(
        LIQUID_THEME_STORAGE_KEY,
        JSON.stringify({ id: target.id, glow: glowStrength })
      );
    } catch {
      // ignore
    }
  };

  const handleGlowChange = (nextVal: number) => {
    setGlowStrength(nextVal);
    applyLiquidAccentCssVars(currentHexRef.current, nextVal);
    try {
      localStorage.setItem(
        LIQUID_THEME_STORAGE_KEY,
        JSON.stringify({ id: LIQUID_ACCENT_PRESETS[activeIndex].id, glow: nextVal })
      );
    } catch {
      // ignore
    }
  };

  useEffect(() => {
    return () => {
      if (rafRef.current) cancelAnimationFrame(rafRef.current);
    };
  }, []);

  const activePreset = LIQUID_ACCENT_PRESETS[activeIndex];

  return (
    <div ref={rootRef} className="relative z-40 shrink-0">
      {/* 收起态：32×32 液态玻璃四色珠圆球 */}
      <button
        type="button"
        onClick={() => setOpen((v) => !v)}
        aria-expanded={open}
        aria-label="液态玻璃氛围光晕调色器"
        title={`液态玻璃氛围光晕：${activePreset.name}`}
        className="lg-surface relative w-8 h-8 rounded-full flex items-center justify-center transition-transform duration-200 ease-[cubic-bezier(0.34,1.4,0.64,1)] hover:scale-105 active:scale-95"
        style={{
          boxShadow: open
            ? `inset 0 0 0 1.25px rgba(255,255,255,0.98), 0 0 0 2px ${rgbaString(displayHex, 0.28)}, 0 10px 22px -6px ${rgbaString(displayHex, 0.36)}`
            : undefined,
        }}
      >
        <span className="grid grid-cols-2 gap-[3px]">
          {LIQUID_ACCENT_PRESETS.map((p, i) => (
            <span
              key={p.id}
              className="w-[6px] h-[6px] rounded-full transition-transform duration-200"
              style={{
                backgroundColor: p.hex,
                transform: i === activeIndex ? "scale(1.25)" : "scale(0.95)",
                boxShadow: i === activeIndex ? `0 0 4px ${rgbaString(p.hex, 0.65)}` : undefined,
              }}
            />
          ))}
        </span>
      </button>

      {/* 展开态：液态玻璃调色卡 + 动态环境光晕 */}
      <div
        className={`absolute right-0 top-full mt-2.5 w-[252px] origin-top-right transition-[opacity,transform] duration-250 ease-[cubic-bezier(0.34,1.32,0.64,1)] ${
          open
            ? "opacity-100 scale-100 translate-y-0 pointer-events-auto"
            : "opacity-0 scale-[0.86] -translate-y-2 pointer-events-none"
        }`}
      >
        {/* 实时染色的背景氛围光晕 .halo */}
        <div
          aria-hidden="true"
          className="pointer-events-none absolute -inset-5 rounded-[36px] blur-2xl transition-opacity duration-300"
          style={{
            background: `radial-gradient(circle at 50% 45%, ${rgbaString(
              displayHex,
              0.32 * glowStrength
            )} 0%, transparent 72%)`,
          }}
        />

        <div
          className="lg-surface relative rounded-[24px] p-4 space-y-3.5 overflow-hidden"
          style={{
            background: `radial-gradient(circle at 88% 12%, ${rgbaString(
              displayHex,
              0.12 * glowStrength
            )} 0%, transparent 55%), linear-gradient(180deg, #fcfcfd 0%, #f6f7f9 100%)`,
            boxShadow: `inset 0 0 0 1.25px rgba(255,255,255,0.96), inset 0 0 8px 1px rgba(132,141,160,0.2), 0 14px 32px -10px ${rgbaString(
              displayHex,
              0.28
            )}, 0 2px 6px rgba(28,37,54,0.08)`,
          }}
        >
          <div className="flex items-center justify-between">
            <div>
              <div className="text-[11.5px] font-bold text-[#16181d] tracking-tight">
                液态玻璃氛围光
              </div>
              <div className="text-[10px] text-[#8a8f99]">{activePreset.name} · {activePreset.description}</div>
            </div>
            <span
              className="w-2.5 h-2.5 rounded-full shrink-0"
              style={{
                backgroundColor: displayHex,
                boxShadow: `0 0 8px ${rgbaString(displayHex, 0.7)}`,
              }}
            />
          </div>

          {/* 4 枚玻璃色珠 + 双环滑动选色器 */}
          <div className="relative flex items-center justify-between px-2 py-1">
            {/* 滑动双环指示器 */}
            <div
              aria-hidden="true"
              className="pointer-events-none absolute top-1/2 w-[36px] h-[36px] rounded-full transition-all duration-300 ease-[cubic-bezier(0.34,1.38,0.64,1)]"
              style={{
                left: `calc(${activeIndex} * (100% - 44px) / 3 + 4px)`,
                transform: "translateY(-50%)",
                boxShadow: `inset 0 0 0 2px #ffffff, 0 0 0 2.5px ${rgbaString(
                  displayHex,
                  0.85
                )}, 0 4px 12px -2px ${rgbaString(displayHex, 0.45)}`,
              }}
            />

            {LIQUID_ACCENT_PRESETS.map((preset, idx) => (
              <button
                key={preset.id}
                type="button"
                onClick={() => selectPreset(idx)}
                className="relative z-10 w-7 h-7 rounded-full transition-transform duration-200 hover:scale-110 active:scale-95 focus:outline-none"
                style={{
                  backgroundColor: preset.hex,
                  boxShadow:
                    "inset 0 1.5px 2px rgba(255,255,255,0.45), 0 3px 8px -2px rgba(28,37,54,0.22)",
                }}
                title={preset.name}
                aria-label={`切换到${preset.name}`}
              />
            ))}
          </div>

          {/* 光学光晕强度滑块 */}
          <div className="space-y-1.5 pt-0.5">
            <div className="flex items-center justify-between text-[10px] font-medium text-[#8a8f99]">
              <span>折射光晕强度</span>
              <span className="font-mono font-semibold text-[#16181d]">
                {Math.round(glowStrength * 100)}%
              </span>
            </div>
            <div className="relative h-6 flex items-center">
              <div className="w-full h-1.5 rounded-full bg-[#e6e8ee] overflow-hidden">
                <div
                  className="h-full rounded-full"
                  style={{
                    width: `${glowStrength * 100}%`,
                    backgroundColor: displayHex,
                  }}
                />
              </div>
              {/* 自定义玻璃滑块圆点 */}
              <div
                aria-hidden="true"
                className="pointer-events-none absolute top-1/2 -translate-y-1/2 -translate-x-1/2 w-[18px] h-[18px] rounded-full bg-white flex items-center justify-center"
                style={{
                  left: `${glowStrength * 100}%`,
                  boxShadow: `0 2px 8px -1px rgba(28,37,54,0.26), inset 0 0 0 1px rgba(255,255,255,0.95)`,
                }}
              >
                <span
                  className="w-2 h-2 rounded-full"
                  style={{ backgroundColor: displayHex }}
                />
              </div>
              <input
                type="range"
                min={0.15}
                max={1}
                step={0.01}
                value={glowStrength}
                onChange={(e) => handleGlowChange(Number(e.target.value))}
                aria-label="调节液态玻璃折射光晕强度"
                className="absolute inset-0 w-full h-full opacity-0 cursor-pointer"
              />
            </div>
          </div>
        </div>
      </div>
    </div>
  );
}

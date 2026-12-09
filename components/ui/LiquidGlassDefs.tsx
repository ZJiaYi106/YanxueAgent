"use client";

import React from "react";

/**
 * 全局 SVG 液态融球玻璃滤镜定义（零占位体积，挂载于 RootLayout）：
 * - 通过 feGaussianBlur + feColorMatrix 在相邻黑块间生成粘滞液桥（Metaball）
 * - 再叠加磨砂白本体、内轮廓冷灰厚感阴影、1.4px 纯白高光切边与双层悬浮外投影
 * - 图字分离架构：底层 .lg-goo-layer 挂载此滤镜，上层 .lg-ui-layer 叠加清晰可交互文本
 */
export function LiquidGlassDefs() {
  return (
    <svg
      aria-hidden="true"
      focusable="false"
      width="0"
      height="0"
      style={{
        position: "fixed",
        width: 0,
        height: 0,
        overflow: "hidden",
        pointerEvents: "none",
      }}
    >
      <defs>
        {/* 1. 标准液态玻璃融球滤镜（用于快捷胶囊吐出与级联动作菜单） */}
        <filter
          id="lg-glass"
          x="-35%"
          y="-45%"
          width="170%"
          height="190%"
          colorInterpolationFilters="sRGB"
        >
          {/* Metaball 粘滞融球轮廓 */}
          <feGaussianBlur in="SourceGraphic" stdDeviation="6.5" result="blur" />
          <feColorMatrix
            in="blur"
            mode="matrix"
            values="1 0 0 0 0  0 1 0 0 0  0 0 1 0 0  0 0 0 22 -10"
            result="goo"
          />

          {/* 双层柔和外投影（远景环境影 + 近景接触影） */}
          <feGaussianBlur in="goo" stdDeviation="6.5" result="shBlur1" />
          <feOffset in="shBlur1" dx="0" dy="6" result="shOff1" />
          <feFlood floodColor="#1c2536" floodOpacity="0.16" result="shCol1" />
          <feComposite in="shCol1" in2="shOff1" operator="in" result="shadow1" />

          <feGaussianBlur in="goo" stdDeviation="1.6" result="shBlur2" />
          <feOffset in="shBlur2" dx="0" dy="1" result="shOff2" />
          <feFlood floodColor="#1c2536" floodOpacity="0.07" result="shCol2" />
          <feComposite in="shCol2" in2="shOff2" operator="in" result="shadow2" />

          {/* 通透珍珠白玻璃本体 */}
          <feFlood floodColor="#fcfcfd" floodOpacity="0.96" result="bodyCol" />
          <feComposite in="bodyCol" in2="goo" operator="in" result="glassBody" />

          {/* 边缘内轮廓厚感阴影（模拟玻璃曲面折射暗缘） */}
          <feGaussianBlur in="goo" stdDeviation="4.2" result="inBlur" />
          <feComposite in="goo" in2="inBlur" operator="out" result="innerMask" />
          <feFlood floodColor="#848da0" floodOpacity="0.26" result="innerCol" />
          <feComposite in="innerCol" in2="innerMask" operator="in" result="innerShade" />

          {/* 1.4px 锐利纯白内高光切边 */}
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

        {/* 2. 紧凑型融球滤镜（用于小尺寸快捷指令胶囊排布，液桥更利落） */}
        <filter
          id="lg-glass-compact"
          x="-28%"
          y="-55%"
          width="156%"
          height="210%"
          colorInterpolationFilters="sRGB"
        >
          <feGaussianBlur in="SourceGraphic" stdDeviation="4.8" result="blur" />
          <feColorMatrix
            in="blur"
            mode="matrix"
            values="1 0 0 0 0  0 1 0 0 0  0 0 1 0 0  0 0 0 21 -9.5"
            result="goo"
          />

          <feGaussianBlur in="goo" stdDeviation="4.5" result="shBlur1" />
          <feOffset in="shBlur1" dx="0" dy="4" result="shOff1" />
          <feFlood floodColor="#1c2536" floodOpacity="0.14" result="shCol1" />
          <feComposite in="shCol1" in2="shOff1" operator="in" result="shadow1" />

          <feFlood floodColor="#fcfcfd" floodOpacity="0.97" result="bodyCol" />
          <feComposite in="bodyCol" in2="goo" operator="in" result="glassBody" />

          <feGaussianBlur in="goo" stdDeviation="3.4" result="inBlur" />
          <feComposite in="goo" in2="inBlur" operator="out" result="innerMask" />
          <feFlood floodColor="#848da0" floodOpacity="0.22" result="innerCol" />
          <feComposite in="innerCol" in2="innerMask" operator="in" result="innerShade" />

          <feMorphology in="goo" operator="erode" radius="1.2" result="eroded" />
          <feComposite in="goo" in2="eroded" operator="out" result="rimMask" />
          <feFlood floodColor="#ffffff" floodOpacity="0.98" result="rimCol" />
          <feComposite in="rimCol" in2="rimMask" operator="in" result="specularRim" />

          <feMerge>
            <feMergeNode in="shadow1" />
            <feMergeNode in="glassBody" />
            <feMergeNode in="innerShade" />
            <feMergeNode in="specularRim" />
          </feMerge>
        </filter>
      </defs>
    </svg>
  );
}

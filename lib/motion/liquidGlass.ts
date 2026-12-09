/**
 * Liquid Glass Motion & Optics Core
 * 融合解析阻尼弹簧曲线、连续色彩插值与动态环境光主题令牌（零第三方依赖）
 */

export const clamp01 = (v: number): number => Math.max(0, Math.min(1, v));

/** 约 11% 过冲的清脆阻尼弹簧（胶囊吐出、筛选按钮、微交互） */
export function springEase(t: number): number {
  const x = clamp01(t);
  if (x <= 0) return 0;
  if (x >= 1) return 1;
  return 1 - Math.exp(-6.5 * x) * Math.cos(9.5 * x);
}

/** 约 5% 过冲的柔和阻尼弹簧（卡片变形、菜单展开、悬浮面板） */
export function softSpringEase(t: number): number {
  const x = clamp01(t);
  if (x <= 0) return 0;
  if (x >= 1) return 1;
  return 1 - Math.exp(-7.5 * x) * Math.cos(7.2 * x);
}

/** 顺滑三次缓出（位移滑出、棱镜扫光） */
export function easeInOutCubic(t: number): number {
  const x = clamp01(t);
  return x < 0.5 ? 4 * x * x * x : 1 - Math.pow(-2 * x + 2, 3) / 2;
}

export function mixNum(a: number, b: number, p: number): number {
  return a + (b - a) * p;
}

export function hexToRgb(hex: string): [number, number, number] {
  const clean = hex.replace("#", "").trim();
  const full =
    clean.length === 3
      ? clean
          .split("")
          .map((c) => c + c)
          .join("")
      : clean.padEnd(6, "0").slice(0, 6);
  const num = parseInt(full, 16);
  return [(num >> 16) & 255, (num >> 8) & 255, num & 255];
}

export function rgbToHex(r: number, g: number, b: number): string {
  const toHex = (n: number) =>
    Math.max(0, Math.min(255, Math.round(n)))
      .toString(16)
      .padStart(2, "0");
  return `#${toHex(r)}${toHex(g)}${toHex(b)}`;
}

export function mixColor(hexA: string, hexB: string, p: number): string {
  const t = clamp01(p);
  const [r1, g1, b1] = hexToRgb(hexA);
  const [r2, g2, b2] = hexToRgb(hexB);
  return rgbToHex(mixNum(r1, r2, t), mixNum(g1, g2, t), mixNum(b1, b2, t));
}

export function rgbaString(hex: string, alpha: number): string {
  const [r, g, b] = hexToRgb(hex);
  return `rgba(${r}, ${g}, ${b}, ${alpha})`;
}

export interface LiquidAccentPreset {
  id: "terracotta" | "cobalt" | "iris" | "jade";
  name: string;
  hex: string;
  rgb: string;
  haloTint: string;
  description: string;
}

export const LIQUID_ACCENT_PRESETS: LiquidAccentPreset[] = [
  {
    id: "terracotta",
    name: "暖陶琥珀",
    hex: "#C97A16",
    rgb: "201, 122, 22",
    haloTint: "#E8963F",
    description: "暖宣纸画廊默认光晕",
  },
  {
    id: "cobalt",
    name: "液态晴蓝",
    hex: "#0A84FF",
    rgb: "10, 132, 255",
    haloTint: "#3B9EFF",
    description: "苹果液态玻璃经典冷光",
  },
  {
    id: "iris",
    name: "暮光紫晶",
    hex: "#9B51E0",
    rgb: "155, 81, 224",
    haloTint: "#B04FDC",
    description: "高折射率紫晶氛围光",
  },
  {
    id: "jade",
    name: "清泉翡翠",
    hex: "#10B981",
    rgb: "16, 185, 129",
    haloTint: "#34D399",
    description: "自然研学清新光晕",
  },
];

export const LIQUID_THEME_STORAGE_KEY = "study-tour-liquid-glass-theme-v1";

export function applyLiquidAccentCssVars(hex: string, glowIntensity: number): void {
  if (typeof document === "undefined") return;
  const [r, g, b] = hexToRgb(hex);
  const root = document.documentElement;
  root.style.setProperty("--lg-accent-hex", hex);
  root.style.setProperty("--lg-accent-rgb", `${r}, ${g}, ${b}`);
  root.style.setProperty("--lg-halo-strength", String(clamp01(glowIntensity)));
}

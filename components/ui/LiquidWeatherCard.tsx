"use client";

import React, { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { CloudSun, Moon, RefreshCw, Sparkles, Sun } from "lucide-react";
import { WeatherInfo } from "@/lib/agent/mcp/connectors/types";
import { easeInOutCubic } from "@/lib/motion/liquidGlass";

interface LiquidWeatherCardProps {
  weather: WeatherInfo;
  loading?: boolean;
  onRefresh?: () => void;
}

const LOGICAL_W = 420;
const LOGICAL_H = 204;
const BLEED_M = 22;
const FULL_W = LOGICAL_W + BLEED_M * 2;
const FULL_H = LOGICAL_H + BLEED_M * 2;
const RADIUS = 24;

const VERT_SRC = `
attribute vec2 aPos;
varying vec2 vUv;
void main() {
  vUv = aPos * 0.5 + 0.5;
  gl_Position = vec4(aPos, 0.0, 1.0);
}
`;

/**
 * 源自 Liquid Glass Prism Refraction Shader：
 * - 圆角矩形 SDF 叠加高斯外凸项（2.5px 物理轮廓折射膨胀）
 * - 斜向棱镜法向位移 + 3-tap 柔焦 + RGB 三通道色散
 * - 暖橙 / 亮白 / 青蓝三道光谱高光边 + 玻璃内缘暗影与高光切边
 */
const FRAG_SRC = `
precision highp float;
varying vec2 vUv;
uniform sampler2D uLight;
uniform sampler2D uDark;
uniform vec2 uSize;
uniform vec2 uHalf;
uniform float uR;
uniform float uS;

float sdRoundRect(vec2 p, vec2 b, float r) {
  vec2 q = abs(p) - b + vec2(r);
  return min(max(q.x, q.y), 0.0) + length(max(q, 0.0)) - r;
}

vec4 sampleTex(sampler2D tex, vec2 px) {
  vec2 uv = px / uSize;
  return texture2D(tex, clamp(uv, 0.002, 0.998));
}

vec3 sampleDisp(sampler2D tex, vec2 basePx, vec2 n, float disp, float blurAmt) {
  vec2 pR = basePx + n * (disp * 1.22);
  vec2 pG = basePx + n * (disp * 1.00);
  vec2 pB = basePx + n * (disp * 0.78);

  vec2 t = vec2(-n.y, n.x) * blurAmt;
  float r = (sampleTex(tex, pR).r * 0.5 + sampleTex(tex, pR + t).r * 0.25 + sampleTex(tex, pR - t).r * 0.25);
  float g = (sampleTex(tex, pG).g * 0.5 + sampleTex(tex, pG + t).g * 0.25 + sampleTex(tex, pG - t).g * 0.25);
  float b = (sampleTex(tex, pB).b * 0.5 + sampleTex(tex, pB + t).b * 0.25 + sampleTex(tex, pB - t).b * 0.25);
  return vec3(r, g, b);
}

void main() {
  vec2 px = vec2(vUv.x * uSize.x, (1.0 - vUv.y) * uSize.y);
  vec2 p = px - uSize * 0.5;

  vec2 n = normalize(vec2(0.906, -0.424));
  float x = (dot(p, n) - uS) / 34.0;
  float band = exp(-x * x * 1.5);
  float sd = sdRoundRect(p, uHalf, uR) - 2.6 * band;

  // 外侧柔和悬浮投影
  if (sd > 0.5) {
    float shSd = sdRoundRect(p - vec2(0.0, 7.0), uHalf, uR);
    float shadow = exp(-max(shSd, 0.0) * 0.14) * 0.17;
    float contact = exp(-max(sd, 0.0) * 0.65) * 0.07;
    float a = clamp(shadow + contact, 0.0, 0.24);
    gl_FragColor = vec4(0.11 * a, 0.14 * a, 0.21 * a, a);
    return;
  }

  float disp = -18.0 * x * exp(-x * x * 0.7);
  float blurAmt = 5.0 * exp(-x * x);

  vec3 cLight = sampleDisp(uLight, px, n, disp, blurAmt);
  vec3 cDark  = sampleDisp(uDark,  px, n, disp, blurAmt);

  // uS = +380 -> x < 0 -> mixFac = 1.0（白昼）；uS = -380 -> x > 0 -> mixFac = 0.0（黑夜）
  float mixFac = 1.0 - smoothstep(-0.28, 0.28, x);
  vec3 col = mix(cDark, cLight, mixFac);

  // 三道棱镜光谱边缘（暖橙 + 亮白 + 青蓝）
  float gWarm  = exp(-pow((x + 0.42) / 0.34, 2.0));
  float gWhite = exp(-pow((x + 0.04) / 0.20, 2.0));
  float gCyan  = exp(-pow((x - 0.32) / 0.30, 2.0));
  col += vec3(1.0, 0.55, 0.24) * 0.46 * gWarm;
  col += vec3(1.0, 0.97, 0.92) * 0.48 * gWhite;
  col += vec3(0.42, 0.98, 1.0) * 0.42 * gCyan;

  // 玻璃边缘内暗角 + 锐利纯白高光切边
  float innerShade = exp(sd / 7.0);
  col = mix(col, col * vec3(0.88, 0.90, 0.95), innerShade * 0.26);
  float rim = 0.55 * smoothstep(-2.4, -0.5, sd);
  col = mix(col, vec3(1.0), rim * (0.45 + 0.4 * mixFac));

  float edgeAlpha = 1.0 - smoothstep(-0.7, 0.5, sd);
  gl_FragColor = vec4(col * edgeAlpha, edgeAlpha);
}
`;

function roundRectPath(
  ctx: CanvasRenderingContext2D,
  x: number,
  y: number,
  w: number,
  h: number,
  r: number
) {
  ctx.beginPath();
  ctx.moveTo(x + r, y);
  ctx.arcTo(x + w, y, x + w, y + h, r);
  ctx.arcTo(x + w, y + h, x, y + h, r);
  ctx.arcTo(x, y + h, x, y, r);
  ctx.arcTo(x, y, x + w, y, r);
  ctx.closePath();
}

function drawWeatherFace(
  canvas: HTMLCanvasElement,
  dpr: number,
  isNight: boolean,
  weather: WeatherInfo,
  dayIndex: number
) {
  canvas.width = Math.round(FULL_W * dpr);
  canvas.height = Math.round(FULL_H * dpr);
  const ctx = canvas.getContext("2d");
  if (!ctx) return;

  ctx.save();
  ctx.scale(dpr, dpr);

  // 整张带 22px 出血边距的背景底色，避免折射边界采样到透明黑边
  const bgGrad = ctx.createLinearGradient(0, 0, FULL_W, FULL_H);
  if (isNight) {
    bgGrad.addColorStop(0, "#232b4c");
    bgGrad.addColorStop(1, "#121830");
  } else {
    bgGrad.addColorStop(0, "#edf4fe");
    bgGrad.addColorStop(1, "#d5e5fb");
  }
  ctx.fillStyle = bgGrad;
  ctx.fillRect(0, 0, FULL_W, FULL_H);

  const ox = BLEED_M;
  const oy = BLEED_M;

  // 环境光晕 + 太阳 / 星空弯月装饰
  if (!isNight) {
    const sunX = ox + LOGICAL_W - 66;
    const sunY = oy + 58;
    const sunHalo = ctx.createRadialGradient(sunX, sunY, 8, sunX, sunY, 76);
    sunHalo.addColorStop(0, "rgba(255, 194, 68, 0.44)");
    sunHalo.addColorStop(0.55, "rgba(255, 210, 110, 0.16)");
    sunHalo.addColorStop(1, "rgba(255, 210, 110, 0)");
    ctx.fillStyle = sunHalo;
    ctx.beginPath();
    ctx.arc(sunX, sunY, 76, 0, Math.PI * 2);
    ctx.fill();

    const sunGrad = ctx.createLinearGradient(sunX - 20, sunY - 20, sunX + 20, sunY + 20);
    sunGrad.addColorStop(0, "#ffd15c");
    sunGrad.addColorStop(1, "#f59e0b");
    ctx.fillStyle = sunGrad;
    ctx.beginPath();
    ctx.arc(sunX, sunY, 21, 0, Math.PI * 2);
    ctx.fill();
  } else {
    // 星空微光点
    const stars = [
      [0.62, 0.19, 1.5, 0.85],
      [0.72, 0.13, 1.2, 0.65],
      [0.88, 0.18, 1.7, 0.8],
      [0.67, 0.36, 1.1, 0.5],
      [0.91, 0.34, 1.3, 0.6],
      [0.54, 0.25, 1.0, 0.45],
      [0.81, 0.44, 1.1, 0.55],
    ];
    for (const [rx, ry, sr, sa] of stars) {
      ctx.fillStyle = `rgba(226, 238, 255, ${sa})`;
      ctx.beginPath();
      ctx.arc(ox + LOGICAL_W * rx, oy + LOGICAL_H * ry, sr, 0, Math.PI * 2);
      ctx.fill();
    }

    // 弯月
    const mx = ox + LOGICAL_W - 64;
    const my = oy + 54;
    const moonGlow = ctx.createRadialGradient(mx, my, 6, mx, my, 58);
    moonGlow.addColorStop(0, "rgba(147, 197, 253, 0.28)");
    moonGlow.addColorStop(1, "rgba(147, 197, 253, 0)");
    ctx.fillStyle = moonGlow;
    ctx.beginPath();
    ctx.arc(mx, my, 58, 0, Math.PI * 2);
    ctx.fill();

    ctx.fillStyle = "#e8f1ff";
    ctx.beginPath();
    ctx.arc(mx, my, 17, 0, Math.PI * 2);
    ctx.fill();
    ctx.fillStyle = "#1d2543";
    ctx.beginPath();
    ctx.arc(mx + 7, my - 5, 15, 0, Math.PI * 2);
    ctx.fill();
  }

  const forecasts = weather.dailyForecasts || [];
  const activeDay = forecasts[dayIndex] || forecasts[0];
  const cityLabel = weather.city || "目的地";

  const parseFallbackTemps = (range: string): { min: string; max: string } => {
    const nums = range.match(/-?\d+/g);
    if (nums && nums.length >= 2) return { min: nums[0], max: nums[1] };
    if (nums && nums.length === 1) return { min: nums[0], max: nums[0] };
    return { min: "--", max: "--" };
  };
  const fallbackTemps = parseFallbackTemps(weather.tempRange || "");
  const tempVal = isNight
    ? activeDay?.tempMin ?? fallbackTemps.min
    : activeDay?.tempMax ?? fallbackTemps.max;
  const rawCondition = isNight
    ? activeDay?.textNight || weather.weatherSummary || "夜间预报"
    : activeDay?.textDay || weather.weatherSummary || "白昼预报";
  const conditionText =
    !weather.forecastAvailable && !activeDay
      ? "超出7日预报期"
      : rawCondition;
  const dateStr = activeDay?.date || weather.dateFrom || "";
  const windStr = activeDay?.windScaleDay ? `${activeDay.windScaleDay}级风` : "";
  const precipStr = activeDay?.precip && Number(activeDay.precip) > 0 ? `降水 ${activeDay.precip}mm` : "";

  const fontStack =
    '"SF Pro Display", "SF Pro Text", "PingFang SC", -apple-system, BlinkMacSystemFont, sans-serif';

  // 左上：城市名 + 和风数据源标签
  ctx.fillStyle = isNight ? "rgba(241, 245, 255, 0.94)" : "#162033";
  ctx.font = `700 15px ${fontStack}`;
  ctx.fillText(cityLabel, ox + 22, oy + 34);

  const subTag = isNight ? "和风天气 · 夜间低温" : "和风天气 · 白昼最高温";
  ctx.fillStyle = isNight ? "rgba(165, 190, 232, 0.85)" : "rgba(56, 86, 132, 0.82)";
  ctx.font = `600 11px ${fontStack}`;
  ctx.fillText(subTag, ox + 22, oy + 52);

  // 主气温大字
  ctx.fillStyle = isNight ? "#ffffff" : "#111827";
  ctx.font = `800 48px ${fontStack}`;
  const tempDisplay = tempVal === "--" ? "--°" : `${tempVal}°`;
  ctx.fillText(tempDisplay, ox + 20, oy + 105);

  // 温度右侧：天气实况 + 日期风力
  const tempW = ctx.measureText(tempDisplay).width;
  const infoX = ox + 28 + tempW;
  ctx.fillStyle = isNight ? "rgba(232, 240, 255, 0.92)" : "#1e293b";
  ctx.font = `700 14px ${fontStack}`;
  ctx.fillText(conditionText.slice(0, 12), infoX, oy + 82);

  ctx.fillStyle = isNight ? "rgba(168, 186, 224, 0.86)" : "rgba(71, 85, 105, 0.86)";
  ctx.font = `500 11px ${fontStack}`;
  const metaLine = [dateStr.slice(5) || dateStr, windStr, precipStr].filter(Boolean).join(" · ");
  ctx.fillText(metaLine || weather.tempRange || "实况预报", infoX, oy + 101);

  // 底部 4 日真实预报玻璃胶囊条
  const showDays = forecasts.slice(0, 4);
  const pillCount = Math.max(showDays.length, 1);
  const padX = 20;
  const gap = 8;
  const pillW = (LOGICAL_W - padX * 2 - gap * (pillCount - 1)) / pillCount;
  const pillH = 44;
  const pillY = oy + LOGICAL_H - pillH - 18;

  if (showDays.length === 1) {
    const d = showDays[0];
    const barW = LOGICAL_W - padX * 2;
    roundRectPath(ctx, ox + padX, pillY, barW, pillH, 13);
    if (isNight) {
      ctx.fillStyle = "rgba(86, 134, 245, 0.24)";
      ctx.fill();
      ctx.strokeStyle = "rgba(147, 197, 253, 0.42)";
    } else {
      ctx.fillStyle = "rgba(255, 255, 255, 0.78)";
      ctx.fill();
      ctx.strokeStyle = "rgba(255, 255, 255, 0.96)";
    }
    ctx.lineWidth = 1;
    ctx.stroke();

    const shortDate = d.date.length >= 10 ? d.date.slice(5) : d.date;
    const summaryText = `${shortDate}  ·  昼 ${d.textDay} / 夜 ${d.textNight || d.textDay}  ·  ${d.tempMin}° ~ ${d.tempMax}°${
      d.windScaleDay ? `  ·  ${d.windScaleDay}级风` : ""
    }`;
    ctx.fillStyle = isNight ? "rgba(235, 243, 255, 0.94)" : "#1e293b";
    ctx.font = `600 12px ${fontStack}`;
    ctx.fillText(summaryText, ox + padX + 14, pillY + 26);
  } else if (showDays.length > 1) {
    showDays.forEach((d, idx) => {
      const px = ox + padX + idx * (pillW + gap);
      const isSelected = idx === dayIndex;
      roundRectPath(ctx, px, pillY, pillW, pillH, 12);
      if (isNight) {
        ctx.fillStyle = isSelected ? "rgba(86, 134, 245, 0.34)" : "rgba(255, 255, 255, 0.08)";
        ctx.fill();
        ctx.strokeStyle = isSelected ? "rgba(147, 197, 253, 0.55)" : "rgba(255, 255, 255, 0.14)";
      } else {
        ctx.fillStyle = isSelected ? "rgba(255, 255, 255, 0.88)" : "rgba(255, 255, 255, 0.48)";
        ctx.fill();
        ctx.strokeStyle = isSelected ? "rgba(255, 255, 255, 0.98)" : "rgba(255, 255, 255, 0.65)";
      }
      ctx.lineWidth = 1;
      ctx.stroke();

      const shortDate = d.date.length >= 10 ? d.date.slice(5) : d.date;
      ctx.fillStyle = isNight ? "rgba(203, 218, 247, 0.85)" : "#475569";
      ctx.font = `600 10px ${fontStack}`;
      ctx.fillText(shortDate, px + 10, pillY + 16);

      ctx.fillStyle = isNight ? "#ffffff" : "#0f172a";
      ctx.font = `700 11.5px ${fontStack}`;
      const label = `${d.tempMin}~${d.tempMax}°`;
      ctx.fillText(label, px + 10, pillY + 34);
    });
  } else {
    roundRectPath(ctx, ox + padX, pillY, LOGICAL_W - padX * 2, pillH, 12);
    ctx.fillStyle = isNight ? "rgba(255,255,255,0.08)" : "rgba(255,255,255,0.62)";
    ctx.fill();
    ctx.fillStyle = isNight ? "#e2e8f0" : "#334155";
    ctx.font = `600 11.5px ${fontStack}`;
    const pillSummary = !weather.forecastAvailable
      ? "远期团期 · 出发前 7 天内自动同步实况预报"
      : (weather.weatherSummary || weather.tempRange || "已接入和风天气实时预报").slice(0, 24);
    ctx.fillText(
      pillSummary,
      ox + padX + 12,
      pillY + 26
    );
  }

  ctx.restore();
}

export function LiquidWeatherCard({
  weather,
  loading = false,
  onRefresh,
}: LiquidWeatherCardProps) {
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const containerRef = useRef<HTMLDivElement | null>(null);
  const [isNight, setIsNight] = useState(false);
  const [dayIndex, setDayIndex] = useState(0);
  const [webglReady, setWebglReady] = useState(true);
  const [sweeping, setSweeping] = useState(false);

  // WebGL 状态持有引用
  const glRef = useRef<{
    gl: WebGLRenderingContext;
    program: WebGLProgram;
    texLight: WebGLTexture;
    texDark: WebGLTexture;
    uS: WebGLUniformLocation | null;
    uSize: WebGLUniformLocation | null;
    uHalf: WebGLUniformLocation | null;
    uR: WebGLUniformLocation | null;
    lightCanvas: HTMLCanvasElement;
    darkCanvas: HTMLCanvasElement;
    dpr: number;
  } | null>(null);

  const sweepValRef = useRef(380); // +380 = 全白昼，-380 = 全黑夜
  const animRafRef = useRef<number>(0);
  const hasPlayedIntroRef = useRef(false);

  const forecasts = useMemo(() => (weather.dailyForecasts || []).slice(0, 4), [weather.dailyForecasts]);

  const drawFrame = useCallback((sVal: number) => {
    const state = glRef.current;
    if (!state) return;
    const { gl, uS } = state;
    gl.viewport(0, 0, gl.canvas.width, gl.canvas.height);
    gl.clearColor(0, 0, 0, 0);
    gl.clear(gl.COLOR_BUFFER_BIT);
    gl.uniform1f(uS, sVal);
    gl.drawArrays(gl.TRIANGLE_STRIP, 0, 4);
  }, []);

  const uploadFaces = useCallback(
    (targetDayIdx: number) => {
      const state = glRef.current;
      if (!state) return;
      const { gl, texLight, texDark, lightCanvas, darkCanvas, dpr } = state;
      drawWeatherFace(lightCanvas, dpr, false, weather, targetDayIdx);
      drawWeatherFace(darkCanvas, dpr, true, weather, targetDayIdx);

      gl.activeTexture(gl.TEXTURE0);
      gl.bindTexture(gl.TEXTURE_2D, texLight);
      gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, lightCanvas);

      gl.activeTexture(gl.TEXTURE1);
      gl.bindTexture(gl.TEXTURE_2D, texDark);
      gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, darkCanvas);

      drawFrame(sweepValRef.current);
    },
    [weather, drawFrame]
  );

  const animateSweep = useCallback(
    (fromS: number, toS: number, durationMs = 1080) => {
      if (animRafRef.current) cancelAnimationFrame(animRafRef.current);
      const reducedMotion =
        typeof window !== "undefined" &&
        window.matchMedia?.("(prefers-reduced-motion: reduce)").matches;
      if (reducedMotion || !glRef.current) {
        sweepValRef.current = toS;
        drawFrame(toS);
        return;
      }

      setSweeping(true);
      const start = performance.now();
      const tick = (now: number) => {
        const p = Math.min(1, (now - start) / durationMs);
        const eased = easeInOutCubic(p);
        const cur = fromS + (toS - fromS) * eased;
        sweepValRef.current = cur;
        drawFrame(cur);
        if (p < 1) {
          animRafRef.current = requestAnimationFrame(tick);
        } else {
          animRafRef.current = 0;
          setSweeping(false);
        }
      };
      animRafRef.current = requestAnimationFrame(tick);
    },
    [drawFrame]
  );

  // 初始化 WebGL 管线
  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const dpr = Math.min(2, window.devicePixelRatio || 1);
    canvas.width = Math.round(FULL_W * dpr);
    canvas.height = Math.round(FULL_H * dpr);

    const gl = canvas.getContext("webgl", {
      alpha: true,
      antialias: true,
      premultipliedAlpha: true,
    });
    if (!gl) {
      setWebglReady(false);
      return;
    }

    const compile = (type: number, src: string) => {
      const sh = gl.createShader(type);
      if (!sh) return null;
      gl.shaderSource(sh, src);
      gl.compileShader(sh);
      if (!gl.getShaderParameter(sh, gl.COMPILE_STATUS)) {
        gl.deleteShader(sh);
        return null;
      }
      return sh;
    };

    const vs = compile(gl.VERTEX_SHADER, VERT_SRC);
    const fs = compile(gl.FRAGMENT_SHADER, FRAG_SRC);
    if (!vs || !fs) {
      setWebglReady(false);
      return;
    }

    const program = gl.createProgram();
    if (!program) {
      setWebglReady(false);
      return;
    }
    gl.attachShader(program, vs);
    gl.attachShader(program, fs);
    gl.linkProgram(program);
    if (!gl.getProgramParameter(program, gl.LINK_STATUS)) {
      setWebglReady(false);
      return;
    }
    gl.useProgram(program);

    const buf = gl.createBuffer();
    gl.bindBuffer(gl.ARRAY_BUFFER, buf);
    gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([-1, -1, 1, -1, -1, 1, 1, 1]), gl.STATIC_DRAW);
    const loc = gl.getAttribLocation(program, "aPos");
    gl.enableVertexAttribArray(loc);
    gl.vertexAttribPointer(loc, 2, gl.FLOAT, false, 0, 0);

    const createTex = () => {
      const tex = gl.createTexture();
      gl.bindTexture(gl.TEXTURE_2D, tex);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
      return tex!;
    };

    const texLight = createTex();
    const texDark = createTex();
    const uLight = gl.getUniformLocation(program, "uLight");
    const uDark = gl.getUniformLocation(program, "uDark");
    const uSize = gl.getUniformLocation(program, "uSize");
    const uHalf = gl.getUniformLocation(program, "uHalf");
    const uR = gl.getUniformLocation(program, "uR");
    const uS = gl.getUniformLocation(program, "uS");

    gl.uniform1i(uLight, 0);
    gl.uniform1i(uDark, 1);
    gl.uniform2f(uSize, FULL_W, FULL_H);
    gl.uniform2f(uHalf, LOGICAL_W * 0.5, LOGICAL_H * 0.5);
    gl.uniform1f(uR, RADIUS);

    const lightCanvas = document.createElement("canvas");
    const darkCanvas = document.createElement("canvas");

    glRef.current = {
      gl,
      program,
      texLight,
      texDark,
      uS,
      uSize,
      uHalf,
      uR,
      lightCanvas,
      darkCanvas,
      dpr,
    };

    const onContextLost = (e: Event) => {
      e.preventDefault();
      setWebglReady(false);
    };
    canvas.addEventListener("webglcontextlost", onContextLost);

    return () => {
      canvas.removeEventListener("webglcontextlost", onContextLost);
      if (animRafRef.current) cancelAnimationFrame(animRafRef.current);
      glRef.current = null;
    };
  }, []);

  // 数据或选中日期变化时刷新双面纹理
  useEffect(() => {
    if (!webglReady) return;
    uploadFaces(dayIndex);
  }, [weather, dayIndex, webglReady, uploadFaces]);

  // 首次滚入视野播放一次从夜到昼的棱镜折射扫光开场
  useEffect(() => {
    if (!webglReady || hasPlayedIntroRef.current || !containerRef.current) return;
    const node = containerRef.current;
    const obs = new IntersectionObserver(
      (entries) => {
        if (entries.some((e) => e.isIntersecting) && !hasPlayedIntroRef.current) {
          hasPlayedIntroRef.current = true;
          obs.disconnect();
          sweepValRef.current = -360;
          drawFrame(-360);
          animateSweep(-360, 380, 1280);
        }
      },
      { threshold: 0.35 }
    );
    obs.observe(node);
    return () => obs.disconnect();
  }, [webglReady, animateSweep, drawFrame]);

  const handleToggleDayNight = () => {
    const nextNight = !isNight;
    setIsNight(nextNight);
    animateSweep(sweepValRef.current, nextNight ? -380 : 380, 1080);
  };

  const activeDay = forecasts[dayIndex] || forecasts[0];

  return (
    <div ref={containerRef} className="space-y-2">
      <div className="relative group">
        {/* 动态环境光晕衬底 */}
        <div
          aria-hidden="true"
          className="pointer-events-none absolute -inset-2 rounded-[28px] transition-opacity duration-500 opacity-75 group-hover:opacity-100"
          style={{
            background: isNight
              ? "radial-gradient(ellipse 68% 68% at 50% 50%, rgba(56, 114, 242, 0.22) 0%, transparent 72%)"
              : "radial-gradient(ellipse 68% 68% at 50% 50%, rgba(var(--lg-accent-rgb), calc(0.16 * var(--lg-halo-strength))) 0%, transparent 72%)",
          }}
        />

        {webglReady ? (
          <div
            role="button"
            tabIndex={0}
            onClick={handleToggleDayNight}
            onKeyDown={(e) => {
              if (e.key === "Enter" || e.key === " ") {
                e.preventDefault();
                handleToggleDayNight();
              }
            }}
            className="relative cursor-pointer select-none -mx-2 -my-3 focus:outline-none"
            title="点击触发 WebGL 光学棱镜折射，切换真实白昼 / 夜间天气预报"
          >
            <canvas
              ref={canvasRef}
              className="block w-full h-auto"
              style={{ aspectRatio: `${FULL_W} / ${FULL_H}` }}
            />
            <span
              className={`pointer-events-none absolute top-[28px] right-[28px] inline-flex items-center gap-1 px-2.5 py-0.5 rounded-full text-[10px] font-semibold backdrop-blur-md border transition-all duration-300 ${
                isNight
                  ? "bg-white/15 border-white/25 text-sky-100"
                  : "bg-white/80 border-white/95 text-slate-700 shadow-xs"
              }`}
            >
              {isNight ? <Moon className="w-2.5 h-2.5" /> : <Sun className="w-2.5 h-2.5 text-amber-500" />}
              {sweeping ? "棱镜折射中..." : isNight ? "点我切白昼" : "点我切夜间"}
            </span>
          </div>
        ) : (
          /* WebGL 不可用时的平滑降级液态玻璃卡片 */
          <button
            type="button"
            onClick={handleToggleDayNight}
            className={`relative w-full text-left rounded-[22px] p-4 transition-all duration-500 overflow-hidden ${
              isNight
                ? "bg-gradient-to-br from-[#232b4c] to-[#121830] text-white shadow-lg"
                : "bg-gradient-to-br from-[#edf4fe] to-[#d5e5fb] text-slate-900 lg-surface"
            }`}
          >
            <div className="flex items-start justify-between">
              <div>
                <div className="text-sm font-bold">{weather.city}</div>
                <div className="text-[11px] opacity-75">
                  和风天气 · {isNight ? "夜间低温" : "白昼最高温"}
                </div>
              </div>
              <span className="inline-flex items-center gap-1 text-[10px] px-2 py-0.5 rounded-full bg-white/20">
                <CloudSun className="w-3 h-3" />
                点击切换昼/夜
              </span>
            </div>
            <div className="mt-2 flex items-baseline gap-3">
              <span className="text-4xl font-extrabold tracking-tight">
                {isNight ? activeDay?.tempMin ?? "--" : activeDay?.tempMax ?? "--"}°
              </span>
              <span className="text-xs opacity-85">
                {isNight ? activeDay?.textNight || weather.weatherSummary : activeDay?.textDay || weather.weatherSummary}
              </span>
            </div>
          </button>
        )}
      </div>

      {/* 底部多日切换控制 + 实时刷新 */}
      <div className="flex flex-wrap items-center justify-between gap-2 px-1">
        <div className="flex items-center gap-1 flex-wrap">
          {forecasts.map((d, i) => (
            <button
              key={d.date}
              type="button"
              onClick={() => {
                setDayIndex(i);
                // 切日时给一道轻快棱镜闪光反馈
                if (webglReady && !sweeping) {
                  const target = isNight ? -380 : 380;
                  animateSweep(isNight ? -180 : 180, target, 620);
                }
              }}
              className={`px-2 py-0.5 rounded-full text-[10px] font-semibold transition-all ${
                i === dayIndex
                  ? "bg-foreground text-white shadow-xs"
                  : "bg-white/90 border border-[#E5E3DD] text-[#52524E] hover:border-[#D6D3CD]"
              }`}
            >
              {d.date.slice(5)} · {d.textDay}
            </button>
          ))}
        </div>

        <div className="flex items-center gap-1.5">
          <button
            type="button"
            onClick={handleToggleDayNight}
            className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-[10px] font-semibold bg-white border border-[#E5E3DD] text-[#52524E] hover:text-[#151514] transition-colors"
            title="触发棱镜折射切换昼夜视图"
          >
            <Sparkles className="w-2.5 h-2.5 text-[#C97A16]" />
            昼夜棱镜
          </button>
          {onRefresh && (
            <button
              type="button"
              onClick={onRefresh}
              disabled={loading}
              className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-[10px] font-semibold bg-white border border-[#E5E3DD] text-[#52524E] hover:text-[#151514] disabled:opacity-50"
              title="重新拉取和风天气实时预报"
            >
              <RefreshCw className={`w-2.5 h-2.5 ${loading ? "animate-spin" : ""}`} />
              刷新
            </button>
          )}
        </div>
      </div>

      {!weather.forecastAvailable && weather.weatherSummary && (
        <div className="rounded-xl bg-amber-50/90 border border-amber-200 px-3 py-2 text-[11px] text-amber-800 leading-relaxed">
          {weather.weatherSummary}
        </div>
      )}

      {weather.warnings && weather.warnings.length > 0 && (
        <div className="rounded-xl bg-[#FEF2F2] border border-[#FECACA] px-3 py-2 text-[11px] text-[#991B1B] font-medium">
          官方气象预警：{weather.warnings.join("；")}
        </div>
      )}
    </div>
  );
}

import React, { useMemo } from 'react';
import { AbsoluteFill, interpolate, useCurrentFrame, useVideoConfig } from 'remotion';
import { PALETTE } from '../constants';

interface Particle {
  id: number;
  x: number;
  y: number;
  size: number;
  speed: number;
  phase: number;
  opacity: number;
}

export const Background: React.FC<{
  accentColor?: string;
  intensity?: number;
}> = ({ accentColor = PALETTE.primary, intensity = 1 }) => {
  const frame = useCurrentFrame();
  const { width, height, durationInFrames } = useVideoConfig();

  const particles = useMemo<Particle[]>(() => {
    const items: Particle[] = [];
    for (let i = 0; i < 42; i++) {
      const seed1 = Math.sin(i * 12.9898 + 1.23) * 43758.5453;
      const seed2 = Math.sin(i * 78.233 + 4.56) * 24634.6345;
      const seed3 = Math.sin(i * 45.164 + 7.89) * 19283.1234;
      const r1 = seed1 - Math.floor(seed1);
      const r2 = seed2 - Math.floor(seed2);
      const r3 = seed3 - Math.floor(seed3);
      items.push({
        id: i,
        x: r1 * width,
        y: r2 * height,
        size: 1.5 + r3 * 3.0,
        speed: 0.35 + r1 * 0.75,
        phase: r2 * Math.PI * 2,
        opacity: 0.2 + r3 * 0.55,
      });
    }
    return items;
  }, [width, height]);

  const driftX = interpolate(frame, [0, durationInFrames], [0, -120]);
  const pulse = 0.88 + 0.12 * Math.sin(frame * 0.04);

  return (
    <AbsoluteFill
      style={{
        backgroundColor: PALETTE.bgDeep,
        overflow: 'hidden',
      }}
    >
      {/* Ambient radial glow 1 */}
      <div
        style={{
          position: 'absolute',
          left: '15%',
          top: '-18%',
          width: 1100,
          height: 1100,
          borderRadius: '50%',
          background: `radial-gradient(circle, ${accentColor}33 0%, ${accentColor}11 42%, transparent 72%)`,
          filter: 'blur(40px)',
          transform: `scale(${pulse}) translateX(${driftX * 0.4}px)`,
          opacity: intensity,
        }}
      />

      {/* Ambient radial glow 2 */}
      <div
        style={{
          position: 'absolute',
          right: '-10%',
          bottom: '-25%',
          width: 1000,
          height: 1000,
          borderRadius: '50%',
          background: `radial-gradient(circle, ${PALETTE.cyan}26 0%, ${PALETTE.indigo}0F 45%, transparent 72%)`,
          filter: 'blur(50px)',
          transform: `scale(${1.05 - (pulse - 0.88)}) translateX(${-driftX * 0.3}px)`,
          opacity: intensity,
        }}
      />

      {/* Subtle architectural grid */}
      <svg
        width={width}
        height={height}
        style={{
          position: 'absolute',
          inset: 0,
          opacity: 0.14,
        }}
      >
        <defs>
          <pattern
            id="ds-grid"
            width="80"
            height="80"
            patternUnits="userSpaceOnUse"
            patternTransform={`translate(${driftX * 0.25}, ${(frame * 0.2) % 80})`}
          >
            <path
              d="M 80 0 L 0 0 0 80"
              fill="none"
              stroke="#4D6BFE"
              strokeWidth="0.75"
              strokeOpacity="0.45"
            />
          </pattern>
          <radialGradient id="grid-mask-grad" cx="50%" cy="50%" r="60%">
            <stop offset="0%" stopColor="white" stopOpacity="1" />
            <stop offset="100%" stopColor="white" stopOpacity="0" />
          </radialGradient>
          <mask id="grid-mask">
            <rect width={width} height={height} fill="url(#grid-mask-grad)" />
          </mask>
        </defs>
        <rect
          width={width}
          height={height}
          fill="url(#ds-grid)"
          mask="url(#grid-mask)"
        />
      </svg>

      {/* Floating neural particles */}
      <svg
        width={width}
        height={height}
        style={{ position: 'absolute', inset: 0, pointerEvents: 'none' }}
      >
        {particles.map((p) => {
          const yPos = ((p.y - frame * p.speed * 0.8) % height + height) % height;
          const xPos = p.x + Math.sin(frame * 0.025 + p.phase) * 18;
          const twinkle = 0.55 + 0.45 * Math.sin(frame * 0.06 + p.phase);
          return (
            <circle
              key={p.id}
              cx={xPos}
              cy={yPos}
              r={p.size}
              fill={p.id % 3 === 0 ? PALETTE.cyan : PALETTE.primary}
              opacity={p.opacity * twinkle}
            />
          );
        })}
      </svg>
    </AbsoluteFill>
  );
};

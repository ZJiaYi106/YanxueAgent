import React from 'react';
import { interpolate, spring, useCurrentFrame, useVideoConfig } from 'remotion';
import { PALETTE } from '../constants';

export const DeepSeekLogo: React.FC<{
  size?: number;
  animateDraw?: boolean;
  showRipples?: boolean;
}> = ({ size = 180, animateDraw = true, showRipples = true }) => {
  const frame = useCurrentFrame();
  const { fps } = useVideoConfig();

  const scaleSpring = spring({
    frame,
    fps,
    config: { damping: 14, stiffness: 120 },
  });

  const drawProgress = animateDraw
    ? interpolate(frame, [0, 38], [0, 1], {
        extrapolateLeft: 'clamp',
        extrapolateRight: 'clamp',
      })
    : 1;

  const fillOpacity = animateDraw
    ? interpolate(frame, [26, 46], [0, 1], {
        extrapolateLeft: 'clamp',
        extrapolateRight: 'clamp',
      })
    : 1;

  const floatY = Math.sin(frame * 0.06) * 4;

  // Stylized geometric whale / deep-wave emblem representing DeepSeek
  const outerContour =
    'M 32 104 C 32 62, 68 38, 114 42 C 148 45, 174 68, 178 96 C 180 114, 166 128, 146 130 C 122 132, 108 118, 90 120 C 74 122, 60 134, 42 128 C 34 125, 32 115, 32 104 Z';
  const tailFin =
    'M 42 126 C 24 122, 16 106, 22 92 C 30 98, 38 102, 46 100';
  const waveLine =
    'M 48 96 Q 82 74, 114 92 T 164 88';
  const pathLength = 520;

  return (
    <div
      style={{
        position: 'relative',
        width: size,
        height: size,
        display: 'flex',
        alignItems: 'center',
        justifyContent: 'center',
        transform: `scale(${0.82 + 0.18 * scaleSpring}) translateY(${floatY}px)`,
      }}
    >
      {/* Sonar ripples */}
      {showRipples &&
        [0, 1, 2].map((idx) => {
          const cycle = ((frame + idx * 24) % 72) / 72;
          const ringScale = 0.85 + cycle * 0.95;
          const ringOpacity = (1 - cycle) * 0.42;
          return (
            <div
              key={idx}
              style={{
                position: 'absolute',
                inset: 0,
                borderRadius: '50%',
                border: `1.5px solid ${PALETTE.primary}`,
                transform: `scale(${ringScale})`,
                opacity: ringOpacity,
                pointerEvents: 'none',
              }}
            />
          );
        })}

      {/* Core glow */}
      <div
        style={{
          position: 'absolute',
          width: size * 0.85,
          height: size * 0.85,
          borderRadius: '50%',
          background: `radial-gradient(circle, ${PALETTE.primary}66 0%, ${PALETTE.cyan}22 50%, transparent 75%)`,
          filter: 'blur(18px)',
        }}
      />

      <svg
        viewBox="0 0 200 170"
        width={size}
        height={size * 0.85}
        style={{ overflow: 'visible', position: 'relative' }}
      >
        <defs>
          <linearGradient id="ds-whale-fill" x1="0%" y1="0%" x2="100%" y2="100%">
            <stop offset="0%" stopColor={PALETTE.primary} stopOpacity="0.95" />
            <stop offset="55%" stopColor="#3B82F6" stopOpacity="0.9" />
            <stop offset="100%" stopColor={PALETTE.cyan} stopOpacity="0.95" />
          </linearGradient>
          <linearGradient id="ds-whale-stroke" x1="0%" y1="0%" x2="100%" y2="0%">
            <stop offset="0%" stopColor={PALETTE.cyan} />
            <stop offset="100%" stopColor="#A5B4FC" />
          </linearGradient>
        </defs>

        {/* Filled silhouette */}
        <path
          d={outerContour}
          fill="url(#ds-whale-fill)"
          opacity={fillOpacity * 0.25}
        />

        {/* Animated vector draw */}
        <path
          d={outerContour}
          fill="none"
          stroke="url(#ds-whale-stroke)"
          strokeWidth="4.5"
          strokeLinecap="round"
          strokeLinejoin="round"
          strokeDasharray={pathLength}
          strokeDashoffset={pathLength * (1 - drawProgress)}
        />

        <path
          d={tailFin}
          fill="none"
          stroke={PALETTE.cyan}
          strokeWidth="4.5"
          strokeLinecap="round"
          strokeDasharray={160}
          strokeDashoffset={160 * (1 - drawProgress)}
        />

        <path
          d={waveLine}
          fill="none"
          stroke="#E0F2FE"
          strokeWidth="3.5"
          strokeLinecap="round"
          opacity={0.9}
          strokeDasharray={180}
          strokeDashoffset={180 * (1 - drawProgress)}
        />

        {/* Neural eye / core node */}
        <circle
          cx="144"
          cy="78"
          r="5.5"
          fill="#FFFFFF"
          opacity={fillOpacity}
        />
        <circle
          cx="144"
          cy="78"
          r="11"
          fill="none"
          stroke={PALETTE.cyan}
          strokeWidth="1.8"
          opacity={fillOpacity * 0.7}
        />
      </svg>
    </div>
  );
};

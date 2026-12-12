import React from 'react';
import {
  AbsoluteFill,
  interpolate,
  spring,
  useCurrentFrame,
  useVideoConfig,
} from 'remotion';
import { Background } from '../components/Background';
import { DeepSeekLogo } from '../components/DeepSeekLogo';
import { FONT_FAMILY, MONO_FONT_FAMILY, PALETTE } from '../constants';

export const Scene1Intro: React.FC = () => {
  const frame = useCurrentFrame();
  const { fps } = useVideoConfig();

  const brandSpring = spring({
    frame: Math.max(0, frame - 18),
    fps,
    config: { damping: 15, stiffness: 110 },
  });

  const headlineSpring = spring({
    frame: Math.max(0, frame - 34),
    fps,
    config: { damping: 16, stiffness: 120 },
  });

  const tagOpacity = interpolate(frame, [54, 74], [0, 1], {
    extrapolateLeft: 'clamp',
    extrapolateRight: 'clamp',
  });

  const pillOpacity = interpolate(frame, [70, 92], [0, 1], {
    extrapolateLeft: 'clamp',
    extrapolateRight: 'clamp',
  });

  const chips = ['DeepSeek-R1', 'DeepSeek-V3', 'MIT Open Source'];

  return (
    <AbsoluteFill>
      <Background accentColor={PALETTE.primary} intensity={1.1} />

      <AbsoluteFill
        style={{
          display: 'flex',
          flexDirection: 'column',
          alignItems: 'center',
          justifyContent: 'center',
          padding: '0 100px',
          fontFamily: FONT_FAMILY,
        }}
      >
        {/* Emblem */}
        <DeepSeekLogo size={200} animateDraw showRipples />

        {/* Wordmark */}
        <div
          style={{
            marginTop: 26,
            fontSize: 34,
            fontWeight: 700,
            letterSpacing: '0.28em',
            color: PALETTE.cyan,
            fontFamily: MONO_FONT_FAMILY,
            opacity: brandSpring,
            transform: `translateY(${(1 - brandSpring) * 18}px)`,
          }}
        >
          DEEPSEEK
        </div>

        {/* Main Hero Headline */}
        <h1
          style={{
            margin: '18px 0 18px',
            fontSize: 96,
            fontWeight: 800,
            letterSpacing: '-0.02em',
            lineHeight: 1.12,
            textAlign: 'center',
            background: 'linear-gradient(135deg, #FFFFFF 0%, #BAE6FD 52%, #818CF8 100%)',
            WebkitBackgroundClip: 'text',
            WebkitTextFillColor: 'transparent',
            opacity: headlineSpring,
            transform: `translateY(${(1 - headlineSpring) * 32}px) scale(${0.96 + 0.04 * headlineSpring})`,
          }}
        >
          探索未至之境
        </h1>

        {/* Sub-headline */}
        <p
          style={{
            margin: 0,
            fontSize: 32,
            color: PALETTE.textSecondary,
            fontWeight: 500,
            letterSpacing: '0.04em',
            opacity: tagOpacity,
            transform: `translateY(${(1 - tagOpacity) * 14}px)`,
          }}
        >
          Into the Deep · 开源推理大模型的全新纪元
        </p>

        {/* Bottom capability pills */}
        <div
          style={{
            display: 'flex',
            gap: 18,
            marginTop: 46,
            opacity: pillOpacity,
            transform: `translateY(${(1 - pillOpacity) * 16}px)`,
          }}
        >
          {chips.map((label, idx) => (
            <div
              key={label}
              style={{
                padding: '12px 26px',
                borderRadius: 999,
                backgroundColor:
                  idx === 0 ? 'rgba(77, 107, 254, 0.22)' : 'rgba(15, 23, 42, 0.72)',
                border: `1px solid ${
                  idx === 0 ? PALETTE.primary : 'rgba(148, 163, 184, 0.28)'
                }`,
                color: PALETTE.textPrimary,
                fontSize: 20,
                fontWeight: 600,
                fontFamily: MONO_FONT_FAMILY,
                boxShadow:
                  idx === 0 ? '0 0 28px rgba(77, 107, 254, 0.25)' : 'none',
              }}
            >
              {label}
            </div>
          ))}
        </div>
      </AbsoluteFill>
    </AbsoluteFill>
  );
};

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

export const Scene6Outro: React.FC = () => {
  const frame = useCurrentFrame();
  const { fps } = useVideoConfig();

  const titleSpring = spring({
    frame: Math.max(0, frame - 10),
    fps,
    config: { damping: 15, stiffness: 110 },
  });

  const subOpacity = interpolate(frame, [28, 48], [0, 1], {
    extrapolateLeft: 'clamp',
    extrapolateRight: 'clamp',
  });

  const ctaSpring = spring({
    frame: Math.max(0, frame - 44),
    fps,
    config: { damping: 14, stiffness: 120 },
  });

  return (
    <AbsoluteFill>
      <Background accentColor={PALETTE.primary} intensity={1.15} />

      <AbsoluteFill
        style={{
          display: 'flex',
          flexDirection: 'column',
          alignItems: 'center',
          justifyContent: 'center',
          fontFamily: FONT_FAMILY,
          padding: '0 100px',
        }}
      >
        <DeepSeekLogo size={170} animateDraw={false} showRipples />

        <div
          style={{
            marginTop: 28,
            fontSize: 84,
            fontWeight: 800,
            letterSpacing: '-0.02em',
            background: 'linear-gradient(135deg, #FFFFFF 0%, #93C5FD 55%, #38BDF8 100%)',
            WebkitBackgroundClip: 'text',
            WebkitTextFillColor: 'transparent',
            opacity: titleSpring,
            transform: `translateY(${(1 - titleSpring) * 26}px)`,
          }}
        >
          DeepSeek
        </div>

        <p
          style={{
            margin: '16px 0 0',
            fontSize: 36,
            fontWeight: 600,
            color: PALETTE.textPrimary,
            letterSpacing: '0.06em',
            opacity: subOpacity,
            transform: `translateY(${(1 - subOpacity) * 14}px)`,
          }}
        >
          让前沿智能，真正触手可及
        </p>

        <p
          style={{
            margin: '12px 0 0',
            fontSize: 22,
            color: PALETTE.textSecondary,
            fontFamily: MONO_FONT_FAMILY,
            letterSpacing: '0.1em',
            opacity: subOpacity,
          }}
        >
          INTELLIGENCE, OPEN TO ALL
        </p>

        {/* CTA Pill */}
        <div
          style={{
            marginTop: 52,
            display: 'flex',
            alignItems: 'center',
            gap: 24,
            padding: '18px 40px',
            borderRadius: 999,
            background:
              'linear-gradient(90deg, rgba(77, 107, 254, 0.35), rgba(56, 189, 248, 0.25))',
            border: `1.5px solid ${PALETTE.cyan}`,
            boxShadow: '0 0 42px rgba(77, 107, 254, 0.38)',
            opacity: ctaSpring,
            transform: `scale(${0.9 + 0.1 * ctaSpring})`,
          }}
        >
          <span
            style={{
              fontFamily: MONO_FONT_FAMILY,
              fontSize: 24,
              fontWeight: 700,
              color: '#FFFFFF',
            }}
          >
            deepseek.com
          </span>
          <span style={{ color: PALETTE.cyan, fontSize: 22 }}>·</span>
          <span
            style={{
              fontFamily: MONO_FONT_FAMILY,
              fontSize: 24,
              fontWeight: 700,
              color: PALETTE.cyan,
            }}
          >
            chat.deepseek.com
          </span>
        </div>
      </AbsoluteFill>
    </AbsoluteFill>
  );
};

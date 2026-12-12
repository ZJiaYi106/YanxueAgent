import React from 'react';
import { interpolate, spring, useCurrentFrame, useVideoConfig } from 'remotion';
import { FONT_FAMILY, PALETTE } from '../constants';

export const SceneHeader: React.FC<{
  eyebrow: string;
  title: string;
  subtitle: string;
  align?: 'left' | 'center';
  delay?: number;
}> = ({ eyebrow, title, subtitle, align = 'left', delay = 0 }) => {
  const frame = useCurrentFrame();
  const { fps } = useVideoConfig();

  const localFrame = Math.max(0, frame - delay);
  const badgeSpring = spring({
    frame: localFrame,
    fps,
    config: { damping: 16, stiffness: 160 },
  });
  const titleSpring = spring({
    frame: Math.max(0, localFrame - 6),
    fps,
    config: { damping: 16, stiffness: 130 },
  });
  const subOpacity = interpolate(localFrame, [16, 32], [0, 1], {
    extrapolateLeft: 'clamp',
    extrapolateRight: 'clamp',
  });

  const isCenter = align === 'center';

  return (
    <div
      style={{
        display: 'flex',
        flexDirection: 'column',
        alignItems: isCenter ? 'center' : 'flex-start',
        textAlign: isCenter ? 'center' : 'left',
        fontFamily: FONT_FAMILY,
      }}
    >
      <div
        style={{
          display: 'inline-flex',
          alignItems: 'center',
          gap: 10,
          padding: '8px 18px',
          borderRadius: 999,
          backgroundColor: 'rgba(77, 107, 254, 0.14)',
          border: `1px solid ${PALETTE.cardBorder}`,
          color: PALETTE.cyan,
          fontSize: 18,
          fontWeight: 600,
          letterSpacing: '0.14em',
          textTransform: 'uppercase',
          opacity: badgeSpring,
          transform: `translateY(${(1 - badgeSpring) * 16}px)`,
        }}
      >
        <span
          style={{
            width: 8,
            height: 8,
            borderRadius: '50%',
            backgroundColor: PALETTE.cyan,
            boxShadow: `0 0 10px ${PALETTE.cyan}`,
          }}
        />
        {eyebrow}
      </div>

      <h2
        style={{
          margin: '22px 0 16px',
          fontSize: 64,
          fontWeight: 800,
          lineHeight: 1.15,
          letterSpacing: '-0.02em',
          color: PALETTE.textPrimary,
          opacity: titleSpring,
          transform: `translateY(${(1 - titleSpring) * 28}px)`,
        }}
      >
        {title}
      </h2>

      <p
        style={{
          margin: 0,
          fontSize: 26,
          lineHeight: 1.55,
          color: PALETTE.textSecondary,
          maxWidth: isCenter ? 820 : 620,
          opacity: subOpacity,
          transform: `translateY(${(1 - subOpacity) * 12}px)`,
        }}
      >
        {subtitle}
      </p>
    </div>
  );
};

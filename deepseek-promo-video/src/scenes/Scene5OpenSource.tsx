import React from 'react';
import {
  AbsoluteFill,
  interpolate,
  spring,
  useCurrentFrame,
  useVideoConfig,
} from 'remotion';
import { Background } from '../components/Background';
import { SceneHeader } from '../components/SceneHeader';
import { FONT_FAMILY, MONO_FONT_FAMILY, PALETTE } from '../constants';

const MODEL_SIZES = ['1.5B', '7B', '8B', '14B', '32B', '70B', '671B'];

const PILLARS = [
  {
    title: 'MIT 协议完全开源',
    desc: '权重与论文全面开放，支持自由修改、商用部署与模型蒸馏。',
  },
  {
    title: '全尺寸蒸馏模型家族',
    desc: '从端侧 1.5B 到数据中心 671B，本地笔记本亦可流畅运行推理。',
  },
  {
    title: '极简兼容 OpenAI API',
    desc: '一行配置无缝接入现有生态，极低成本释放前沿级推理能力。',
  },
];

export const Scene5OpenSource: React.FC = () => {
  const frame = useCurrentFrame();
  const { fps } = useVideoConfig();

  const hubSpring = spring({
    frame: Math.max(0, frame - 8),
    fps,
    config: { damping: 14, stiffness: 110 },
  });

  const orbitAngleOffset = frame * 0.012;

  return (
    <AbsoluteFill>
      <Background accentColor={PALETTE.emerald} intensity={0.95} />

      <AbsoluteFill
        style={{
          display: 'flex',
          flexDirection: 'row',
          alignItems: 'center',
          justifyContent: 'space-between',
          padding: '0 100px',
          gap: 72,
          fontFamily: FONT_FAMILY,
        }}
      >
        {/* Left: Narrative & Open Source Pillars */}
        <div style={{ flex: 1.05 }}>
          <SceneHeader
            eyebrow="Open Weights · MIT License"
            title="开放生态，赋能每一位开发者"
            subtitle="打破算力与闭源壁垒，将顶尖推理能力真正交到全球研究者与企业手中。"
          />

          <div
            style={{
              display: 'flex',
              flexDirection: 'column',
              gap: 18,
              marginTop: 38,
            }}
          >
            {PILLARS.map((item, idx) => {
              const pSpring = spring({
                frame: Math.max(0, frame - (22 + idx * 12)),
                fps,
                config: { damping: 16, stiffness: 120 },
              });
              return (
                <div
                  key={item.title}
                  style={{
                    padding: '20px 26px',
                    borderRadius: 18,
                    backgroundColor: PALETTE.cardBg,
                    border: '1px solid rgba(52, 211, 153, 0.28)',
                    opacity: pSpring,
                    transform: `translateX(${(1 - pSpring) * -28}px)`,
                  }}
                >
                  <div
                    style={{
                      fontSize: 23,
                      fontWeight: 700,
                      color: PALETTE.emerald,
                      marginBottom: 6,
                    }}
                  >
                    ✦ {item.title}
                  </div>
                  <div
                    style={{
                      fontSize: 19,
                      lineHeight: 1.5,
                      color: PALETTE.textSecondary,
                    }}
                  >
                    {item.desc}
                  </div>
                </div>
              );
            })}
          </div>
        </div>

        {/* Right: MIT Orbiting Model Constellation */}
        <div
          style={{
            flex: 0.95,
            height: 620,
            position: 'relative',
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'center',
            opacity: hubSpring,
            transform: `scale(${0.86 + 0.14 * hubSpring})`,
          }}
        >
          {/* Orbit Rings */}
          <div
            style={{
              position: 'absolute',
              width: 470,
              height: 470,
              borderRadius: '50%',
              border: '1.5px dashed rgba(52, 211, 153, 0.3)',
            }}
          />
          <div
            style={{
              position: 'absolute',
              width: 310,
              height: 310,
              borderRadius: '50%',
              border: '1px solid rgba(77, 107, 254, 0.3)',
            }}
          />

          {/* Center MIT Hub */}
          <div
            style={{
              width: 196,
              height: 196,
              borderRadius: '50%',
              background:
                'radial-gradient(circle at 30% 30%, rgba(52, 211, 153, 0.32), rgba(13, 24, 52, 0.92))',
              border: `2px solid ${PALETTE.emerald}`,
              boxShadow: '0 0 60px rgba(52, 211, 153, 0.35)',
              display: 'flex',
              flexDirection: 'column',
              alignItems: 'center',
              justifyContent: 'center',
              zIndex: 2,
            }}
          >
            <div
              style={{
                fontFamily: MONO_FONT_FAMILY,
                fontSize: 42,
                fontWeight: 800,
                color: '#FFFFFF',
                letterSpacing: '0.06em',
              }}
            >
              MIT
            </div>
            <div
              style={{
                fontSize: 16,
                fontWeight: 600,
                color: PALETTE.emerald,
                marginTop: 4,
              }}
            >
              OPEN LICENSE
            </div>
          </div>

          {/* Orbiting Distilled Model Chips */}
          {MODEL_SIZES.map((size, idx) => {
            const angle =
              (idx / MODEL_SIZES.length) * Math.PI * 2 + orbitAngleOffset;
            const radius = 235;
            const x = Math.cos(angle) * radius;
            const y = Math.sin(angle) * radius;
            const isFlagship = size === '671B';
            const chipOpacity = interpolate(
              frame,
              [14 + idx * 4, 28 + idx * 4],
              [0, 1],
              { extrapolateLeft: 'clamp', extrapolateRight: 'clamp' }
            );

            return (
              <div
                key={size}
                style={{
                  position: 'absolute',
                  transform: `translate(${x}px, ${y}px)`,
                  padding: isFlagship ? '14px 24px' : '10px 20px',
                  borderRadius: 999,
                  backgroundColor: isFlagship
                    ? 'rgba(77, 107, 254, 0.9)'
                    : 'rgba(13, 24, 52, 0.92)',
                  border: `1.5px solid ${
                    isFlagship ? PALETTE.cyan : 'rgba(52, 211, 153, 0.55)'
                  }`,
                  color: '#FFFFFF',
                  fontFamily: MONO_FONT_FAMILY,
                  fontSize: isFlagship ? 22 : 18,
                  fontWeight: 700,
                  boxShadow: isFlagship
                    ? '0 0 28px rgba(56, 189, 248, 0.5)'
                    : '0 10px 24px rgba(0, 0, 0, 0.45)',
                  opacity: chipOpacity,
                  zIndex: 3,
                }}
              >
                {size}
              </div>
            );
          })}
        </div>
      </AbsoluteFill>
    </AbsoluteFill>
  );
};

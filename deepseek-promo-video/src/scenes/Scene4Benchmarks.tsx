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

const BENCHMARKS = [
  {
    name: 'MATH-500',
    category: '高阶数学竞赛推理 · Pass@1',
    score: 97.3,
    max: 100,
    display: (v: number) => `${v.toFixed(1)}%`,
    color: PALETTE.cyan,
    tag: 'Frontier Tier',
  },
  {
    name: 'AIME 2024',
    category: '美国数学邀请赛 · Pass@1',
    score: 79.8,
    max: 100,
    display: (v: number) => `${v.toFixed(1)}%`,
    color: PALETTE.primary,
    tag: 'Reasoning RL',
  },
  {
    name: 'Codeforces',
    category: '算法编程竞赛 · 超越 96.3% 人类选手',
    score: 2029,
    max: 2400,
    display: (v: number) => `${Math.round(v)} Elo`,
    color: PALETTE.indigo,
    tag: 'Candidate Master',
  },
  {
    name: 'MMLU',
    category: '跨学科综合知识与逻辑理解',
    score: 84.9,
    max: 100,
    display: (v: number) => `${v.toFixed(1)}%`,
    color: PALETTE.emerald,
    tag: 'General Knowledge',
  },
];

export const Scene4Benchmarks: React.FC = () => {
  const frame = useCurrentFrame();
  const { fps } = useVideoConfig();

  return (
    <AbsoluteFill>
      <Background accentColor={PALETTE.primary} intensity={1} />

      <AbsoluteFill
        style={{
          display: 'flex',
          flexDirection: 'column',
          justifyContent: 'center',
          padding: '0 120px',
          fontFamily: FONT_FAMILY,
        }}
      >
        <SceneHeader
          eyebrow="DeepSeek-R1 Benchmarks"
          title="数学、代码与逻辑的巅峰水准"
          subtitle="以开源模型之姿，比肩甚至超越闭源旗舰推理模型，让复杂科学与工程任务迎刃而解。"
          align="center"
        />

        <div
          style={{
            marginTop: 52,
            display: 'grid',
            gridTemplateColumns: '1fr 1fr',
            gap: 28,
          }}
        >
          {BENCHMARKS.map((item, idx) => {
            const cardSpring = spring({
              frame: Math.max(0, frame - (18 + idx * 10)),
              fps,
              config: { damping: 16, stiffness: 120 },
            });

            const fillProgress = interpolate(
              frame,
              [26 + idx * 10, 74 + idx * 10],
              [0, 1],
              {
                extrapolateLeft: 'clamp',
                extrapolateRight: 'clamp',
              }
            );

            // Ease out cubic
            const eased = 1 - Math.pow(1 - fillProgress, 3);
            const currentVal = item.score * eased;
            const barWidthPct = (item.score / item.max) * 100 * eased;

            return (
              <div
                key={item.name}
                style={{
                  backgroundColor: PALETTE.cardBg,
                  border: `1px solid ${PALETTE.cardBorder}`,
                  borderRadius: 22,
                  padding: '30px 34px',
                  boxShadow: '0 20px 50px rgba(0, 0, 0, 0.4)',
                  opacity: cardSpring,
                  transform: `translateY(${(1 - cardSpring) * 26}px)`,
                }}
              >
                <div
                  style={{
                    display: 'flex',
                    justifyContent: 'space-between',
                    alignItems: 'flex-start',
                    marginBottom: 18,
                  }}
                >
                  <div>
                    <div
                      style={{
                        display: 'flex',
                        alignItems: 'center',
                        gap: 12,
                      }}
                    >
                      <span
                        style={{
                          fontFamily: MONO_FONT_FAMILY,
                          fontSize: 28,
                          fontWeight: 800,
                          color: PALETTE.textPrimary,
                        }}
                      >
                        {item.name}
                      </span>
                      <span
                        style={{
                          fontFamily: MONO_FONT_FAMILY,
                          fontSize: 13,
                          fontWeight: 600,
                          padding: '4px 10px',
                          borderRadius: 999,
                          backgroundColor: `${item.color}22`,
                          color: item.color,
                          border: `1px solid ${item.color}55`,
                        }}
                      >
                        {item.tag}
                      </span>
                    </div>
                    <div
                      style={{
                        fontSize: 18,
                        color: PALETTE.textSecondary,
                        marginTop: 6,
                      }}
                    >
                      {item.category}
                    </div>
                  </div>

                  <div
                    style={{
                      fontFamily: MONO_FONT_FAMILY,
                      fontSize: 40,
                      fontWeight: 800,
                      color: item.color,
                    }}
                  >
                    {item.display(currentVal)}
                  </div>
                </div>

                {/* Progress Track */}
                <div
                  style={{
                    width: '100%',
                    height: 14,
                    borderRadius: 999,
                    backgroundColor: 'rgba(148, 163, 184, 0.14)',
                    overflow: 'hidden',
                    position: 'relative',
                  }}
                >
                  <div
                    style={{
                      width: `${barWidthPct}%`,
                      height: '100%',
                      borderRadius: 999,
                      background: `linear-gradient(90deg, ${item.color}88 0%, ${item.color} 100%)`,
                      boxShadow: `0 0 18px ${item.color}`,
                    }}
                  />
                </div>
              </div>
            );
          })}
        </div>
      </AbsoluteFill>
    </AbsoluteFill>
  );
};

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

const KPI_CARDS = [
  {
    value: 671,
    suffix: 'B',
    label: '总参数规模',
    sub: 'Total Parameters',
    color: PALETTE.primary,
  },
  {
    value: 37,
    suffix: 'B',
    label: '单 Token 激活参数',
    sub: 'Active per Token (~5.5%)',
    color: PALETTE.cyan,
  },
  {
    value: 128,
    suffix: 'K',
    label: '超长上下文窗口',
    sub: 'Context Window',
    color: PALETTE.indigo,
  },
];

// Deterministic active expert schedules per cycle
const ACTIVE_SETS = [
  [1, 6, 11],
  [2, 5, 14],
  [0, 9, 13],
  [3, 7, 12],
];

export const Scene3MoE: React.FC = () => {
  const frame = useCurrentFrame();
  const { fps } = useVideoConfig();

  const cycleIdx = Math.floor(frame / 28) % ACTIVE_SETS.length;
  const activeExperts = ACTIVE_SETS[cycleIdx];
  const pulseProgress = (frame % 28) / 28;

  const matrixSpring = spring({
    frame: Math.max(0, frame - 10),
    fps,
    config: { damping: 16, stiffness: 120 },
  });

  return (
    <AbsoluteFill>
      <Background accentColor={PALETTE.cyan} intensity={1} />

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
        {/* Left: MoE Sparse Routing Visualization */}
        <div
          style={{
            flex: 1.05,
            backgroundColor: PALETTE.cardBg,
            border: `1px solid ${PALETTE.cardBorder}`,
            borderRadius: 28,
            padding: 36,
            boxShadow: '0 28px 80px rgba(0, 0, 0, 0.5)',
            opacity: matrixSpring,
            transform: `scale(${0.94 + 0.06 * matrixSpring})`,
          }}
        >
          <div
            style={{
              display: 'flex',
              justifyContent: 'space-between',
              alignItems: 'center',
              marginBottom: 24,
            }}
          >
            <span
              style={{
                fontFamily: MONO_FONT_FAMILY,
                fontSize: 18,
                fontWeight: 700,
                color: PALETTE.cyan,
                letterSpacing: '0.08em',
              }}
            >
              MIXTURE OF EXPERTS · DYNAMIC ROUTING
            </span>
            <span
              style={{
                fontFamily: MONO_FONT_FAMILY,
                fontSize: 15,
                color: PALETTE.emerald,
                padding: '5px 12px',
                borderRadius: 999,
                backgroundColor: 'rgba(52, 211, 153, 0.14)',
              }}
            >
              Sparse Activation
            </span>
          </div>

          {/* Input Token Router Node */}
          <div style={{ position: 'relative', width: '100%', height: 470 }}>
            <svg
              viewBox="0 0 680 470"
              width="100%"
              height="100%"
              style={{ overflow: 'visible' }}
            >
              {/* Connection lines from Router (340, 32) to 4x4 Expert Grid */}
              {Array.from({ length: 16 }).map((_, idx) => {
                const col = idx % 4;
                const row = Math.floor(idx / 4);
                const ex = 85 + col * 170;
                const ey = 148 + row * 94;
                const isActive = activeExperts.includes(idx);

                const c1x = 340;
                const c1y = 95 + row * 12;
                const c2x = ex;
                const c2y = ey - 48;
                const endX = ex;
                const endY = ey - 24;
                const pathD = `M 340 44 C ${c1x} ${c1y}, ${c2x} ${c2y}, ${endX} ${endY}`;

                // Exact cubic Bezier evaluation B(t) so photon rides strictly on the curve
                const t = pulseProgress;
                const mt = 1 - t;
                const dotX =
                  mt * mt * mt * 340 +
                  3 * mt * mt * t * c1x +
                  3 * mt * t * t * c2x +
                  t * t * t * endX;
                const dotY =
                  mt * mt * mt * 44 +
                  3 * mt * mt * t * c1y +
                  3 * mt * t * t * c2y +
                  t * t * t * endY;

                return (
                  <g key={idx}>
                    <path
                      d={pathD}
                      fill="none"
                      stroke={isActive ? PALETTE.cyan : 'rgba(148, 163, 184, 0.12)'}
                      strokeWidth={isActive ? 2.6 : 1}
                    />
                    {isActive && (
                      <circle
                        cx={dotX}
                        cy={dotY}
                        r={5}
                        fill="#FFFFFF"
                        style={{
                          filter: `drop-shadow(0 0 8px ${PALETTE.cyan})`,
                        }}
                      />
                    )}
                  </g>
                );
              })}

              {/* Router Pill */}
              <rect
                x="230"
                y="8"
                width="220"
                height="42"
                rx="21"
                fill="rgba(77, 107, 254, 0.28)"
                stroke={PALETTE.primary}
                strokeWidth="2"
              />
              <text
                x="340"
                y="34"
                textAnchor="middle"
                fill={PALETTE.textPrimary}
                fontSize="16"
                fontWeight="700"
                fontFamily={MONO_FONT_FAMILY}
              >
                Token Router Gate
              </text>

              {/* 16 Expert Nodes */}
              {Array.from({ length: 16 }).map((_, idx) => {
                const col = idx % 4;
                const row = Math.floor(idx / 4);
                const ex = 85 + col * 170;
                const ey = 148 + row * 94;
                const isActive = activeExperts.includes(idx);

                return (
                  <g key={idx}>
                    <rect
                      x={ex - 62}
                      y={ey - 24}
                      width={124}
                      height={54}
                      rx={14}
                      fill={
                        isActive
                          ? 'rgba(56, 189, 248, 0.22)'
                          : 'rgba(15, 23, 42, 0.85)'
                      }
                      stroke={
                        isActive ? PALETTE.cyan : 'rgba(148, 163, 184, 0.22)'
                      }
                      strokeWidth={isActive ? 2.2 : 1.2}
                    />
                    <text
                      x={ex}
                      y={ey + 8}
                      textAnchor="middle"
                      fill={isActive ? '#FFFFFF' : PALETTE.textMuted}
                      fontSize="16"
                      fontWeight={isActive ? '700' : '500'}
                      fontFamily={MONO_FONT_FAMILY}
                    >
                      Expert #{String(idx + 1).padStart(2, '0')}
                    </text>
                  </g>
                );
              })}
            </svg>
          </div>
        </div>

        {/* Right: Narrative + Animated KPI Stack */}
        <div style={{ flex: 0.95 }}>
          <SceneHeader
            eyebrow="MoE 极致架构效率"
            title="超大参数，极低推理成本"
            subtitle="采用混合专家（MoE）与多头潜在注意力（MLA）架构，在保持顶尖智能密度的同时大幅降低算力开销。"
          />

          <div
            style={{
              display: 'flex',
              flexDirection: 'column',
              gap: 20,
              marginTop: 38,
            }}
          >
            {KPI_CARDS.map((kpi, idx) => {
              const cardProg = spring({
                frame: Math.max(0, frame - (20 + idx * 10)),
                fps,
                config: { damping: 15, stiffness: 110 },
              });
              const countVal = Math.round(
                interpolate(cardProg, [0, 1], [0, kpi.value])
              );

              return (
                <div
                  key={kpi.label}
                  style={{
                    display: 'flex',
                    alignItems: 'center',
                    justifyContent: 'space-between',
                    padding: '22px 28px',
                    borderRadius: 18,
                    backgroundColor: 'rgba(13, 24, 52, 0.65)',
                    border: `1px solid ${kpi.color}44`,
                    opacity: cardProg,
                    transform: `translateY(${(1 - cardProg) * 20}px)`,
                  }}
                >
                  <div>
                    <div
                      style={{
                        fontSize: 24,
                        fontWeight: 700,
                        color: PALETTE.textPrimary,
                      }}
                    >
                      {kpi.label}
                    </div>
                    <div
                      style={{
                        fontSize: 16,
                        color: PALETTE.textSecondary,
                        fontFamily: MONO_FONT_FAMILY,
                        marginTop: 4,
                      }}
                    >
                      {kpi.sub}
                    </div>
                  </div>
                  <div
                    style={{
                      fontSize: 54,
                      fontWeight: 800,
                      fontFamily: MONO_FONT_FAMILY,
                      color: kpi.color,
                      letterSpacing: '-0.02em',
                    }}
                  >
                    {countVal}
                    <span style={{ fontSize: 32, marginLeft: 2 }}>{kpi.suffix}</span>
                  </div>
                </div>
              );
            })}
          </div>
        </div>
      </AbsoluteFill>
    </AbsoluteFill>
  );
};

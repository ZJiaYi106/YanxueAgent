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

const THINK_LINES = [
  { prefix: '01 · 分析题意', text: '拆解核心约束条件，识别关键变量与边界情况...' },
  { prefix: '02 · 链式推导', text: '构造中间引理 f(x) = ∑(w_i · φ_i)，验证收敛性...' },
  { prefix: '03 · 自我反思', text: '等等——边界 x=0 时分母趋零，需重新校验等价变换。' },
  { prefix: '04 · 最终验证', text: '二次交叉验算通过，逻辑闭环成立，输出最优解。' },
];

const CHAIN_STEPS = ['问题拆解', '多步推演', '自我纠错', '结论验证'];

export const Scene2Reasoning: React.FC = () => {
  const frame = useCurrentFrame();
  const { fps } = useVideoConfig();

  const cardSpring = spring({
    frame: Math.max(0, frame - 12),
    fps,
    config: { damping: 16, stiffness: 120 },
  });

  // Streaming characters across thinking lines
  const streamProgress = interpolate(frame, [24, 155], [0, 1], {
    extrapolateLeft: 'clamp',
    extrapolateRight: 'clamp',
  });

  const totalChars = THINK_LINES.reduce((acc, l) => acc + l.text.length, 0);
  const visibleCharsTotal = Math.floor(streamProgress * totalChars);

  // Sync left verification chain node exactly with the currently streaming line
  let activeNodeIdx = 0;
  let accChars = 0;
  for (let i = 0; i < THINK_LINES.length; i++) {
    if (visibleCharsTotal > accChars) {
      activeNodeIdx = i;
    }
    accChars += THINK_LINES[i].text.length;
  }

  const answerOpacity = interpolate(frame, [145, 168], [0, 1], {
    extrapolateLeft: 'clamp',
    extrapolateRight: 'clamp',
  });

  let runningOffset = 0;

  return (
    <AbsoluteFill>
      <Background accentColor={PALETTE.indigo} intensity={1} />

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
        {/* Left Column: Narrative + Verification Graph */}
        <div style={{ flex: 1, maxWidth: 660 }}>
          <SceneHeader
            eyebrow="DeepThink · DeepSeek-R1"
            title="深度思考，每一步都清晰可见"
            subtitle="由大规模纯强化学习（Pure RL）驱动，自主涌现长链条思维、多路径回溯与自我验证能力。"
          />

          {/* 4-Step Verification Chain */}
          <div
            style={{
              display: 'flex',
              alignItems: 'center',
              gap: 14,
              marginTop: 48,
            }}
          >
            {CHAIN_STEPS.map((step, i) => {
              const isActive = i <= activeNodeIdx && frame > 24;
              const isCurrent = i === activeNodeIdx && frame > 24 && frame < 158;
              return (
                <React.Fragment key={step}>
                  <div
                    style={{
                      padding: '14px 18px',
                      borderRadius: 14,
                      backgroundColor: isActive
                        ? 'rgba(77, 107, 254, 0.22)'
                        : 'rgba(15, 23, 42, 0.65)',
                      border: `1px solid ${
                        isCurrent
                          ? PALETTE.cyan
                          : isActive
                            ? PALETTE.primary
                            : 'rgba(148, 163, 184, 0.2)'
                      }`,
                      color: isActive ? PALETTE.textPrimary : PALETTE.textMuted,
                      fontSize: 18,
                      fontWeight: 600,
                      boxShadow: isCurrent
                        ? `0 0 24px rgba(56, 189, 248, 0.35)`
                        : 'none',
                    }}
                  >
                    {step}
                  </div>
                  {i < CHAIN_STEPS.length - 1 && (
                    <div
                      style={{
                        width: 24,
                        height: 2,
                        backgroundColor:
                          i < activeNodeIdx ? PALETTE.cyan : 'rgba(148, 163, 184, 0.25)',
                      }}
                    />
                  )}
                </React.Fragment>
              );
            })}
          </div>
        </div>

        {/* Right Column: Live <think> Terminal */}
        <div
          style={{
            flex: 1.15,
            backgroundColor: PALETTE.cardBg,
            border: `1px solid ${PALETTE.cardBorder}`,
            borderRadius: 24,
            padding: 36,
            boxShadow: '0 28px 80px rgba(0, 0, 0, 0.55)',
            backdropFilter: 'blur(14px)',
            opacity: cardSpring,
            transform: `translateX(${(1 - cardSpring) * 48}px)`,
          }}
        >
          {/* Terminal Top Bar */}
          <div
            style={{
              display: 'flex',
              alignItems: 'center',
              justifyContent: 'space-between',
              paddingBottom: 22,
              borderBottom: '1px solid rgba(148, 163, 184, 0.16)',
            }}
          >
            <div style={{ display: 'flex', alignItems: 'center', gap: 12 }}>
              <div
                style={{
                  width: 12,
                  height: 12,
                  borderRadius: '50%',
                  backgroundColor: PALETTE.cyan,
                  boxShadow: `0 0 12px ${PALETTE.cyan}`,
                  opacity: frame % 24 < 14 ? 1 : 0.45,
                }}
              />
              <span
                style={{
                  fontFamily: MONO_FONT_FAMILY,
                  fontSize: 20,
                  fontWeight: 600,
                  color: PALETTE.cyan,
                }}
              >
                &lt;think&gt; DeepThink 深度推理中...
              </span>
            </div>
            <span
              style={{
                fontFamily: MONO_FONT_FAMILY,
                fontSize: 16,
                color: PALETTE.textMuted,
              }}
            >
              deepseek-reasoner
            </span>
          </div>

          {/* Streaming Thought Steps */}
          <div
            style={{
              marginTop: 26,
              display: 'flex',
              flexDirection: 'column',
              gap: 20,
            }}
          >
            {THINK_LINES.map((line, index) => {
              const lineStart = runningOffset;
              runningOffset += line.text.length;
              const charsToShow = Math.max(
                0,
                Math.min(line.text.length, visibleCharsTotal - lineStart)
              );
              const isVisible = charsToShow > 0;
              const showCursor =
                charsToShow > 0 && charsToShow < line.text.length;

              return (
                <div
                  key={line.prefix}
                  style={{
                    opacity: isVisible ? 1 : 0.18,
                    borderLeft: `3px solid ${
                      index === 2
                        ? '#FBBF24'
                        : isVisible
                          ? PALETTE.primary
                          : 'rgba(148, 163, 184, 0.2)'
                    }`,
                    paddingLeft: 18,
                  }}
                >
                  <div
                    style={{
                      fontFamily: MONO_FONT_FAMILY,
                      fontSize: 16,
                      fontWeight: 700,
                      color: index === 2 ? '#FCD34D' : PALETTE.indigo,
                      marginBottom: 6,
                    }}
                  >
                    {line.prefix}
                  </div>
                  <div
                    style={{
                      fontSize: 22,
                      lineHeight: 1.5,
                      color: PALETTE.textPrimary,
                    }}
                  >
                    {line.text.slice(0, charsToShow)}
                    {showCursor && (
                      <span
                        style={{
                          display: 'inline-block',
                          width: 10,
                          height: 22,
                          marginLeft: 4,
                          verticalAlign: 'middle',
                          backgroundColor: PALETTE.cyan,
                        }}
                      />
                    )}
                  </div>
                </div>
              );
            })}
          </div>

          {/* Final Verified Badge */}
          <div
            style={{
              marginTop: 28,
              padding: '16px 22px',
              borderRadius: 14,
              backgroundColor: 'rgba(52, 211, 153, 0.12)',
              border: '1px solid rgba(52, 211, 153, 0.4)',
              display: 'flex',
              alignItems: 'center',
              justifyContent: 'space-between',
              opacity: answerOpacity,
              transform: `translateY(${(1 - answerOpacity) * 10}px)`,
            }}
          >
            <span
              style={{
                fontSize: 20,
                fontWeight: 700,
                color: PALETTE.emerald,
              }}
            >
              ✓ 推理验证完成 · 准确率跃升
            </span>
            <span
              style={{
                fontFamily: MONO_FONT_FAMILY,
                fontSize: 16,
                color: PALETTE.textSecondary,
              }}
            >
              &lt;/think&gt;
            </span>
          </div>
        </div>
      </AbsoluteFill>
    </AbsoluteFill>
  );
};

export const VIDEO_FPS = 30;
export const VIDEO_WIDTH = 1920;
export const VIDEO_HEIGHT = 1080;

export const TRANSITION_FRAMES = 15;

export const SCENE_DURATIONS = {
  intro: 165,       // 5.5s
  reasoning: 195,   // 6.5s
  moe: 180,         // 6.0s
  benchmarks: 195,  // 6.5s
  openSource: 165,  // 5.5s
  outro: 150,       // 5.0s
} as const;

export const TOTAL_DURATION_FRAMES =
  SCENE_DURATIONS.intro +
  SCENE_DURATIONS.reasoning +
  SCENE_DURATIONS.moe +
  SCENE_DURATIONS.benchmarks +
  SCENE_DURATIONS.openSource +
  SCENE_DURATIONS.outro -
  TRANSITION_FRAMES * 5; // 975 frames (32.5s)

// Scene start times (accounting for transition overlaps) for audio sync
export const SCENE_STARTS = {
  intro: 0,
  reasoning: SCENE_DURATIONS.intro - TRANSITION_FRAMES, // 150 (5.0s)
  moe: SCENE_DURATIONS.intro + SCENE_DURATIONS.reasoning - TRANSITION_FRAMES * 2, // 330 (11.0s)
  benchmarks:
    SCENE_DURATIONS.intro +
    SCENE_DURATIONS.reasoning +
    SCENE_DURATIONS.moe -
    TRANSITION_FRAMES * 3, // 495 (16.5s)
  openSource:
    SCENE_DURATIONS.intro +
    SCENE_DURATIONS.reasoning +
    SCENE_DURATIONS.moe +
    SCENE_DURATIONS.benchmarks -
    TRANSITION_FRAMES * 4, // 675 (22.5s)
  outro:
    SCENE_DURATIONS.intro +
    SCENE_DURATIONS.reasoning +
    SCENE_DURATIONS.moe +
    SCENE_DURATIONS.benchmarks +
    SCENE_DURATIONS.openSource -
    TRANSITION_FRAMES * 5, // 825 (27.5s)
} as const;

export const PALETTE = {
  bgDeep: '#040814',
  bgNavy: '#081229',
  cardBg: 'rgba(13, 24, 52, 0.72)',
  cardBorder: 'rgba(77, 107, 254, 0.28)',
  primary: '#4D6BFE',      // DeepSeek signature vibrant blue
  cyan: '#38BDF8',         // Electric cyan accent
  indigo: '#818CF8',       // Soft violet-blue
  emerald: '#34D399',      // Verified / open-source accent
  textPrimary: '#F8FAFC',
  textSecondary: '#94A3B8',
  textMuted: '#64748B',
} as const;

export const FONT_FAMILY =
  '"PingFang SC", "Hiragino Sans GB", "Microsoft YaHei", "SF Pro Display", "Inter", system-ui, -apple-system, sans-serif';
export const MONO_FONT_FAMILY =
  '"SF Mono", "JetBrains Mono", "Fira Code", Menlo, Monaco, Consolas, monospace';

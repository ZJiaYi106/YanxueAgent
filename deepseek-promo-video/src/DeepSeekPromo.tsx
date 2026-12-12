import React from 'react';
import { AbsoluteFill, Audio, staticFile } from 'remotion';
import { TransitionSeries, linearTiming } from '@remotion/transitions';
import { fade } from '@remotion/transitions/fade';
import { slide } from '@remotion/transitions/slide';
import { SCENE_DURATIONS, TRANSITION_FRAMES } from './constants';
import { Scene1Intro } from './scenes/Scene1Intro';
import { Scene2Reasoning } from './scenes/Scene2Reasoning';
import { Scene3MoE } from './scenes/Scene3MoE';
import { Scene4Benchmarks } from './scenes/Scene4Benchmarks';
import { Scene5OpenSource } from './scenes/Scene5OpenSource';
import { Scene6Outro } from './scenes/Scene6Outro';

export const DeepSeekPromo: React.FC = () => {
  const timing = linearTiming({ durationInFrames: TRANSITION_FRAMES });

  return (
    <AbsoluteFill style={{ backgroundColor: '#040814' }}>
      <Audio src={staticFile('soundtrack.wav')} volume={0.85} />

      <TransitionSeries>
        <TransitionSeries.Sequence durationInFrames={SCENE_DURATIONS.intro}>
          <Scene1Intro />
        </TransitionSeries.Sequence>

        <TransitionSeries.Transition
          presentation={fade()}
          timing={timing}
        />

        <TransitionSeries.Sequence durationInFrames={SCENE_DURATIONS.reasoning}>
          <Scene2Reasoning />
        </TransitionSeries.Sequence>

        <TransitionSeries.Transition
          presentation={slide({ direction: 'from-right' })}
          timing={timing}
        />

        <TransitionSeries.Sequence durationInFrames={SCENE_DURATIONS.moe}>
          <Scene3MoE />
        </TransitionSeries.Sequence>

        <TransitionSeries.Transition
          presentation={fade()}
          timing={timing}
        />

        <TransitionSeries.Sequence durationInFrames={SCENE_DURATIONS.benchmarks}>
          <Scene4Benchmarks />
        </TransitionSeries.Sequence>

        <TransitionSeries.Transition
          presentation={slide({ direction: 'from-bottom' })}
          timing={timing}
        />

        <TransitionSeries.Sequence durationInFrames={SCENE_DURATIONS.openSource}>
          <Scene5OpenSource />
        </TransitionSeries.Sequence>

        <TransitionSeries.Transition
          presentation={fade()}
          timing={timing}
        />

        <TransitionSeries.Sequence durationInFrames={SCENE_DURATIONS.outro}>
          <Scene6Outro />
        </TransitionSeries.Sequence>
      </TransitionSeries>
    </AbsoluteFill>
  );
};

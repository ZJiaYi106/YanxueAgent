import React from 'react';
import { Composition } from 'remotion';
import { DeepSeekPromo } from './DeepSeekPromo';
import {
  TOTAL_DURATION_FRAMES,
  VIDEO_FPS,
  VIDEO_HEIGHT,
  VIDEO_WIDTH,
} from './constants';

export const RemotionRoot: React.FC = () => {
  return (
    <>
      <Composition
        id="DeepSeekPromo"
        component={DeepSeekPromo}
        durationInFrames={TOTAL_DURATION_FRAMES}
        fps={VIDEO_FPS}
        width={VIDEO_WIDTH}
        height={VIDEO_HEIGHT}
      />
    </>
  );
};

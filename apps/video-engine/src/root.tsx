import React from 'react';
import {Composition} from 'remotion';
import {MainVideo} from './video/MainVideo';
import {samplePlan} from './samplePlan';
import {scenePlanSchema, getPlanDurationInFrames} from './schema/scenePlan';

const validatedSample = scenePlanSchema.parse(samplePlan);

export const RemotionRoot: React.FC = () => {
  return (
    <Composition
      id="Main"
      component={MainVideo}
      durationInFrames={getPlanDurationInFrames(validatedSample)}
      fps={validatedSample.fps}
      width={validatedSample.width}
      height={validatedSample.height}
      defaultProps={{plan: validatedSample}}
    />
  );
};

import React from 'react';
import {Composition} from 'remotion';
import {MainVideo} from './video/MainVideo';
import {samplePlan} from './samplePlan';
import {scenePlanSchema, getPlanDurationInFrames} from './schema/scenePlan';

const validatedSample = scenePlanSchema.parse(samplePlan);

/**
 * `calculateMetadata` validates the *incoming* plan (sample props or a
 * Phase 3 generated timeline) and derives duration/fps/dimensions from it.
 * Unvalidated AI output can never reach the renderer: Zod parses here and
 * again inside MainVideo.
 */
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
      calculateMetadata={({props}) => {
        const plan = scenePlanSchema.parse(props.plan);
        return {
          durationInFrames: getPlanDurationInFrames(plan),
          fps: plan.fps,
          width: plan.width,
          height: plan.height,
          props: {plan}
        };
      }}
    />
  );
};

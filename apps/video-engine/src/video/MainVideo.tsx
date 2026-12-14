import React from 'react';
import {AbsoluteFill, Sequence} from 'remotion';
import type {ScenePlan} from '../schema/scenePlan';
import {
  getSceneDurationInFrames,
  scenePlanSchema
} from '../schema/scenePlan';
import {SceneView} from './SceneView';

/**
 * Validates the incoming plan at the composition boundary.
 *
 * `--props` input replaces defaultProps and bypasses the Zod parse done at
 * module load, so defaults (e.g. `layer.from = 0`) must be applied here —
 * otherwise a missing field becomes NaN and <Sequence> rejects it.
 */
const validatePlan = (plan: ScenePlan): ScenePlan => scenePlanSchema.parse(plan);

export const MainVideo: React.FC<{plan: ScenePlan}> = ({plan}) => {
  const validatedPlan = validatePlan(plan);
  let cursor = 0;

  return (
    <AbsoluteFill style={{backgroundColor: '#000'}}>
      {validatedPlan.scenes.map((scene) => {
        const duration = getSceneDurationInFrames(scene, validatedPlan.fps);
        const from = cursor;
        cursor += duration;

        return (
          <Sequence
            key={scene.id}
            from={from}
            durationInFrames={duration}
            name={scene.id}
          >
            <SceneView scene={scene} fps={validatedPlan.fps} />
          </Sequence>
        );
      })}
    </AbsoluteFill>
  );
};

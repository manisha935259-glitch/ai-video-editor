import React from 'react';
import {AbsoluteFill, Sequence} from 'remotion';
import type {ScenePlan} from '../schema/scenePlan';
import {scenePlanSchema, computeSequenceLayout} from '../schema/scenePlan';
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
  const layouts = computeSequenceLayout(validatedPlan);

  return (
    <AbsoluteFill style={{backgroundColor: '#000'}}>
      {validatedPlan.scenes.map((scene, i) => {
        const layout = layouts[i];
        return (
          <Sequence
            key={scene.id}
            from={layout.from}
            durationInFrames={layout.sequenceFrames}
            name={scene.id}
          >
            <SceneView
              scene={scene}
              fps={validatedPlan.fps}
              enter={layout.enter}
              exit={layout.exit}
              bodyFrames={layout.bodyFrames}
            />
          </Sequence>
        );
      })}
    </AbsoluteFill>
  );
};

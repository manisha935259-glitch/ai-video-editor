import React from 'react';
import {AbsoluteFill, Sequence} from 'remotion';
import type {ScenePlan} from '../schema/scenePlan';
import {getSceneDurationInFrames} from '../schema/scenePlan';
import {SceneView} from './SceneView';

export const MainVideo: React.FC<{plan: ScenePlan}> = ({plan}) => {
  let cursor = 0;

  return (
    <AbsoluteFill style={{backgroundColor: '#000'}}>
      {plan.scenes.map((scene) => {
        const duration = getSceneDurationInFrames(scene, plan.fps);
        const from = cursor;
        cursor += duration;

        return (
          <Sequence
            key={scene.id}
            from={from}
            durationInFrames={duration}
            name={scene.id}
          >
            <SceneView scene={scene} fps={plan.fps} />
          </Sequence>
        );
      })}
    </AbsoluteFill>
  );
};

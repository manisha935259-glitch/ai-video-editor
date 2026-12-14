import React from 'react';
import {AbsoluteFill, useCurrentFrame, useVideoConfig, interpolate} from 'remotion';
import type {Scene} from '../schema/scenePlan';
import {LayerView} from './layers/LayerView';

export const SceneView: React.FC<{scene: Scene; fps: number}> = ({scene, fps}) => {
  const frame = useCurrentFrame();
  const {durationInFrames} = useVideoConfig();
  const fade = Math.min(scene.transitionFrames, Math.floor(durationInFrames / 2));

  const opacity = fade > 0
    ? interpolate(
        frame,
        [0, fade, durationInFrames - fade, durationInFrames],
        [0, 1, 1, 0],
        {extrapolateLeft: 'clamp', extrapolateRight: 'clamp'}
      )
    : 1;

  return (
    <AbsoluteFill style={{backgroundColor: scene.background, opacity}}>
      {scene.layers.map((layer) => (
        <LayerView key={layer.id} layer={layer} sceneFps={fps} />
      ))}
    </AbsoluteFill>
  );
};

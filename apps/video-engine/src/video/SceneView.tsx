import React from 'react';
import {AbsoluteFill, useCurrentFrame, interpolate} from 'remotion';
import type {Scene, SceneTransitionSpec} from '../schema/scenePlan';
import {sceneTransitionStyle} from './transitions';
import {LayerView} from './layers/LayerView';

const clamp = {extrapolateLeft: 'clamp', extrapolateRight: 'clamp'} as const;

export interface SceneViewProps {
  scene: Scene;
  fps: number;
  /** How this scene enters (plays over its first frames). */
  enter: SceneTransitionSpec;
  /** How this scene exits into the next (plays over its tail frames). */
  exit: SceneTransitionSpec;
  /** Frames before the exit tail starts (scene body length). */
  bodyFrames: number;
}

/**
 * Scene renderer with overlapping entrance/exit transitions (Stage C engine
 * extension): fade (crossfade), wipe (clip reveal), slide-left/right, zoom,
 * cut (hard). Transforms apply to the whole scene so layers move together.
 */
export const SceneView: React.FC<SceneViewProps> = ({scene, fps, enter, exit, bodyFrames}) => {
  const frame = useCurrentFrame();

  const enterP =
    enter.frames > 0
      ? interpolate(frame, [0, enter.frames], [0, 1], clamp)
      : 1;
  const exitP =
    exit.frames > 0 && frame >= bodyFrames
      ? interpolate(frame, [bodyFrames, bodyFrames + exit.frames], [0, 1], clamp)
      : 0;

  const tStyle = sceneTransitionStyle(enter, enterP, exit, exitP);
  const style: React.CSSProperties = {
    backgroundColor: scene.background,
    opacity: tStyle.opacity,
    ...(tStyle.transform ? {transform: tStyle.transform} : {}),
    ...(tStyle.clipPath ? {clipPath: tStyle.clipPath} : {})
  };

  return (
    <AbsoluteFill style={style}>
      {scene.layers.map((layer) => (
        <LayerView key={layer.id} layer={layer} sceneFps={fps} />
      ))}
    </AbsoluteFill>
  );
};

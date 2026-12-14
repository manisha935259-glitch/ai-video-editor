import React from 'react';
import {AbsoluteFill, useCurrentFrame, interpolate} from 'remotion';
import type {Scene, SceneTransitionSpec} from '../schema/scenePlan';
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

  // Opacity: fade kind crossfades; others stay opaque (motion carries them).
  let opacity = 1;
  if (enter.kind === 'fade') {
    opacity *= enterP;
  }
  if (exit.kind === 'fade') {
    opacity *= 1 - exitP;
  }

  const transforms: string[] = [];
  let clipPath: string | undefined;

  if (enter.kind === 'slide-left') {
    transforms.push(`translateX(${(1 - enterP) * 100}%)`);
  } else if (enter.kind === 'slide-right') {
    transforms.push(`translateX(${-(1 - enterP) * 100}%)`);
  } else if (enter.kind === 'zoom') {
    transforms.push(`scale(${1 + 0.06 * (1 - enterP)})`);
  } else if (enter.kind === 'wipe') {
    clipPath = `inset(0 ${(1 - enterP) * 100}% 0 0)`;
  }

  if (exit.kind === 'slide-left') {
    transforms.push(`translateX(${-exitP * 100}%)`);
  } else if (exit.kind === 'slide-right') {
    transforms.push(`translateX(${exitP * 100}%)`);
  } else if (exit.kind === 'zoom') {
    transforms.push(`scale(${1 + 0.06 * exitP})`);
  } else if (exit.kind === 'wipe' && exitP > 0) {
    // Overwrites the enter clip only during the exit window.
    clipPath = `inset(0 ${exitP * 100}% 0 0)`;
  }

  const style: React.CSSProperties = {
    backgroundColor: scene.background,
    opacity,
    ...(transforms.length > 0 ? {transform: transforms.join(' ')} : {}),
    ...(clipPath ? {clipPath} : {})
  };

  return (
    <AbsoluteFill style={style}>
      {scene.layers.map((layer) => (
        <LayerView key={layer.id} layer={layer} sceneFps={fps} />
      ))}
    </AbsoluteFill>
  );
};

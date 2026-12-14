import React from 'react';
import {
  AbsoluteFill,
  Audio,
  Img,
  OffthreadVideo,
  Sequence,
  interpolate,
  staticFile,
  useCurrentFrame
} from 'remotion';
import type {Layer, LayerAnimation} from '../../schema/scenePlan';

/** Local public-dir assets go through staticFile; absolute URLs pass through. */
const assetSrc = (src: string): string =>
  /^https?:\/\//.test(src) ? src : staticFile(src);

const fitStyle = (fit: 'cover' | 'contain' | 'fill'): React.CSSProperties => ({
  width: '100%',
  height: '100%',
  objectFit: fit
});

/** Motion preset styles driven by the current frame (Phase 3 engine extension). */
const animationStyle = (
  animation: LayerAnimation,
  frame: number,
  durationInFrames: number,
  depth = 1
): React.CSSProperties => {
  const clamp = {extrapolateLeft: 'clamp', extrapolateRight: 'clamp'} as const;
  const dur = Math.max(1, durationInFrames);
  switch (animation) {
    case 'zoom-in': {
      const scale = interpolate(frame, [0, dur], [1, 1.14], clamp);
      return {transform: `scale(${scale})`};
    }
    case 'zoom-out': {
      const scale = interpolate(frame, [0, dur], [1.14, 1], clamp);
      return {transform: `scale(${scale})`};
    }
    case 'pan-left': {
      const x = interpolate(frame, [0, dur], [2.5, -2.5], clamp);
      return {transform: `scale(1.08) translateX(${x}%)`};
    }
    case 'pan-right': {
      const x = interpolate(frame, [0, dur], [-2.5, 2.5], clamp);
      return {transform: `scale(1.08) translateX(${x}%)`};
    }
    case 'parallax-left': {
      const x = interpolate(frame, [0, dur], [1.5 * depth, -1.5 * depth], clamp);
      return {transform: `scale(${1 + 0.04 * depth}) translateX(${x}%)`};
    }
    case 'parallax-right': {
      const x = interpolate(frame, [0, dur], [-1.5 * depth, 1.5 * depth], clamp);
      return {transform: `scale(${1 + 0.04 * depth}) translateX(${x}%)`};
    }
    case 'fade-in': {
      const opacity = interpolate(frame, [0, Math.min(15, dur)], [0, 1], clamp);
      return {opacity};
    }
    case 'slide-up': {
      const opacity = interpolate(frame, [0, Math.min(18, dur)], [0, 1], clamp);
      const y = interpolate(frame, [0, Math.min(18, dur)], [36, 0], clamp);
      return {opacity, transform: `translateY(${y}px)`};
    }
    default:
      return {};
  }
};

const wrapStyle = (
  animation: LayerAnimation,
  frame: number,
  durationInFrames: number,
  blur: number,
  depth = 1
): React.CSSProperties => ({
  ...animationStyle(animation, frame, durationInFrames, depth),
  ...(blur > 0 ? {filter: `blur(${blur}px)`} : {})
});

export const LayerView: React.FC<{layer: Layer; sceneFps: number}> = ({layer, sceneFps}) => {
  const frame = useCurrentFrame();
  const from = Math.round(layer.from * sceneFps);
  const duration = layer.duration
    ? Math.max(1, Math.round(layer.duration * sceneFps))
    : undefined;
  const durationInFrames = duration ?? Math.max(1, Math.round(5 * sceneFps));

  const content = (() => {
    switch (layer.type) {
      case 'video': {
        const trimBeforeFrames = Math.round(layer.trimBefore * sceneFps);
        return (
          <AbsoluteFill style={wrapStyle(layer.animation, frame, durationInFrames, layer.blur)}>
            <OffthreadVideo
              src={assetSrc(layer.src)}
              volume={layer.volume}
              trimBefore={trimBeforeFrames > 0 ? trimBeforeFrames : undefined}
              style={fitStyle(layer.fit)}
            />
          </AbsoluteFill>
        );
      }
      case 'image': {
        const maskStyle: React.CSSProperties =
          layer.mask === 'circle' ? {clipPath: 'circle(45% at 50% 50%)'} : {};
        return (
          <AbsoluteFill
            style={{
              ...wrapStyle(layer.animation, frame, durationInFrames, layer.blur, layer.depth),
              ...maskStyle
            }}
          >
            <Img src={assetSrc(layer.src)} style={fitStyle(layer.fit)} />
          </AbsoluteFill>
        );
      }
      case 'text':
        return (
          <div
            style={{
              position: 'absolute',
              left: layer.x,
              top: layer.y,
              color: layer.color,
              fontSize: layer.fontSize,
              fontWeight: layer.weight,
              textAlign: layer.align,
              fontFamily: 'Arial, sans-serif',
              lineHeight: 1.15,
              maxWidth: '82%',
              textShadow: '0 3px 18px rgba(0,0,0,0.45)',
              ...animationStyle(layer.animation, frame, durationInFrames)
            }}
          >
            {layer.text}
          </div>
        );
      case 'caption':
        return (
          <div
            style={{
              position: 'absolute',
              left: layer.x,
              top: layer.y,
              transform: 'translate(-50%, -50%)',
              color: layer.color,
              background: layer.background,
              padding: '12px 24px',
              borderRadius: 10,
              fontSize: layer.fontSize,
              fontWeight: 700,
              fontFamily: 'Arial, sans-serif',
              textAlign: 'center',
              maxWidth: '85%',
              ...animationStyle(layer.animation, frame, durationInFrames)
            }}
          >
            {layer.text}
          </div>
        );
      case 'audio': {
        // Volume automation: keyframes (ducking) x fade-in/out ramps.
        const layerDurationSeconds = layer.duration ?? durationInFrames / sceneFps;
        const volumeAt = (f: number): number => {
          const t = f / sceneFps;
          let v = layer.volume;
          if (layer.volumeKeys.length > 0) {
            v =
              layer.volumeKeys.length === 1
                ? layer.volumeKeys[0].value
                : interpolate(
                    t,
                    layer.volumeKeys.map((k) => k.at),
                    layer.volumeKeys.map((k) => k.value),
                    {extrapolateLeft: 'clamp', extrapolateRight: 'clamp'}
                  );
          }
          if (layer.fadeIn > 0 && t < layer.fadeIn) {
            v *= Math.max(0, t / layer.fadeIn);
          }
          if (layer.fadeOut > 0 && t > layerDurationSeconds - layer.fadeOut) {
            v *= Math.max(0, (layerDurationSeconds - t) / layer.fadeOut);
          }
          return Math.max(0, Math.min(1, v));
        };
        return <Audio src={assetSrc(layer.src)} volume={volumeAt} />;
      }
      default:
        return null;
    }
  })();

  return <Sequence from={from} durationInFrames={duration}>{content}</Sequence>;
};

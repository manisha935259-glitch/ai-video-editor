import React from 'react';
import {AbsoluteFill, Audio, Img, OffthreadVideo, Sequence} from 'remotion';
import type {Layer} from '../../schema/scenePlan';

const fitStyle = (fit: 'cover' | 'contain' | 'fill'): React.CSSProperties => ({
  width: '100%',
  height: '100%',
  objectFit: fit
});

export const LayerView: React.FC<{layer: Layer; sceneFps: number}> = ({layer, sceneFps}) => {
  const from = Math.round(layer.from * sceneFps);
  const duration = layer.duration ? Math.max(1, Math.round(layer.duration * sceneFps)) : undefined;

  const content = (() => {
    switch (layer.type) {
      case 'video':
        return (
          <AbsoluteFill>
            <OffthreadVideo
              src={layer.src}
              volume={layer.volume}
              style={fitStyle(layer.fit)}
            />
          </AbsoluteFill>
        );
      case 'image':
        return (
          <AbsoluteFill>
            <Img src={layer.src} style={fitStyle(layer.fit)} />
          </AbsoluteFill>
        );
      case 'text':
        return (
          <div style={{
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
            textShadow: '0 3px 18px rgba(0,0,0,0.45)'
          }}>
            {layer.text}
          </div>
        );
      case 'caption':
        return (
          <div style={{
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
            maxWidth: '85%'
          }}>
            {layer.text}
          </div>
        );
      case 'audio':
        return <Audio src={layer.src} volume={layer.volume} />;
      default:
        return null;
    }
  })();

  return (
    <Sequence from={from} durationInFrames={duration}>
      {content}
    </Sequence>
  );
};

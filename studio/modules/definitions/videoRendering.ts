import type {ModuleDefinition} from '../types';

export const videoRenderingModule: ModuleDefinition = {
  id: 'video-rendering',
  name: 'Video Rendering Engine',
  phase: 1,
  status: 'active',
  description: 'Scene-driven Remotion engine that renders a validated scene plan to MP4.'
  ,location: 'apps/video-engine'
};

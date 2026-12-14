import type {ScenePlanInput} from './schema/scenePlan';

export const samplePlan: ScenePlanInput = {
  version: 1,
  title: 'Core Engine Test',
  width: 1920,
  height: 1080,
  fps: 30,
  scenes: [
    {
      id: 'opening',
      durationSeconds: 5,
      background: '#071426',
      transitionFrames: 18,
      layers: [
        {
          id: 'title',
          from: 0,
          type: 'text',
          text: 'THE UNIVERSE IS FULL OF MYSTERIES',
          x: 150,
          y: 390,
          fontSize: 76,
          color: '#ffffff',
          weight: 800,
          align: 'left'
        },
        {
          id: 'subtitle',
          from: 0,
          type: 'text',
          text: 'AI VIDEO ENGINE · PART 02',
          x: 155,
          y: 510,
          fontSize: 32,
          color: '#9cc8ff',
          weight: 500,
          align: 'left'
        },
        {
          id: 'caption-1',
          from: 0,
          type: 'caption',
          text: 'A scene-driven editing foundation',
          x: 960,
          y: 930,
          fontSize: 34,
          color: '#ffffff',
          background: 'rgba(0,0,0,0.48)'
        }
      ]
    },
    {
      id: 'second-scene',
      durationSeconds: 5,
      background: '#10101c',
      transitionFrames: 18,
      layers: [
        {
          id: 'heading',
          from: 0,
          type: 'text',
          text: 'ONE ENGINE. MANY POSSIBILITIES.',
          x: 150,
          y: 430,
          fontSize: 70,
          color: '#ffffff',
          weight: 800,
          align: 'left'
        },
        {
          id: 'caption-2',
          from: 0,
          type: 'caption',
          text: 'Scenes, layers, audio and motion',
          x: 960,
          y: 930,
          fontSize: 34,
          color: '#ffffff',
          background: 'rgba(0,0,0,0.48)'
        }
      ]
    }
  ]
};

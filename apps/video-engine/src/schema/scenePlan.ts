import {z} from 'zod';

const baseLayer = z.object({
  id: z.string().min(1),
  from: z.number().int().nonnegative().default(0),
  duration: z.number().positive().optional()
});

export const videoLayerSchema = baseLayer.extend({
  type: z.literal('video'),
  src: z.string().min(1),
  volume: z.number().min(0).max(1).default(1),
  fit: z.enum(['cover', 'contain', 'fill']).default('cover')
});

export const imageLayerSchema = baseLayer.extend({
  type: z.literal('image'),
  src: z.string().min(1),
  fit: z.enum(['cover', 'contain', 'fill']).default('cover')
});

export const textLayerSchema = baseLayer.extend({
  type: z.literal('text'),
  text: z.string(),
  x: z.number().default(120),
  y: z.number().default(120),
  fontSize: z.number().positive().default(64),
  color: z.string().default('#ffffff'),
  weight: z.number().int().min(100).max(900).default(700),
  align: z.enum(['left', 'center', 'right']).default('left')
});

export const captionLayerSchema = baseLayer.extend({
  type: z.literal('caption'),
  text: z.string(),
  x: z.number().default(960),
  y: z.number().default(900),
  fontSize: z.number().positive().default(42),
  color: z.string().default('#ffffff'),
  background: z.string().default('rgba(0,0,0,0.55)')
});

export const audioLayerSchema = baseLayer.extend({
  type: z.literal('audio'),
  src: z.string().min(1),
  volume: z.number().min(0).max(1).default(1)
});

export const layerSchema = z.discriminatedUnion('type', [
  videoLayerSchema,
  imageLayerSchema,
  textLayerSchema,
  captionLayerSchema,
  audioLayerSchema
]);

export const sceneSchema = z.object({
  id: z.string().min(1),
  durationSeconds: z.number().positive(),
  background: z.string().default('#050914'),
  transitionFrames: z.number().int().nonnegative().default(12),
  layers: z.array(layerSchema).default([])
});

export const scenePlanSchema = z.object({
  version: z.literal(1),
  title: z.string().min(1),
  width: z.number().int().positive().default(1920),
  height: z.number().int().positive().default(1080),
  fps: z.number().int().positive().default(30),
  scenes: z.array(sceneSchema).min(1)
});

export type ScenePlan = z.infer<typeof scenePlanSchema>;
export type Scene = z.infer<typeof sceneSchema>;
export type Layer = z.infer<typeof layerSchema>;

export const getSceneDurationInFrames = (scene: Scene, fps: number) =>
  Math.max(1, Math.round(scene.durationSeconds * fps));

export const getPlanDurationInFrames = (plan: ScenePlan) =>
  plan.scenes.reduce((sum, scene) => sum + getSceneDurationInFrames(scene, plan.fps), 0);

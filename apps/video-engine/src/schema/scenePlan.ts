import {z} from 'zod';

const baseLayer = z.object({
  id: z.string().min(1),
  /** Seconds from scene start (fractional values supported). */
  from: z.number().min(0).default(0),
  duration: z.number().positive().optional()
});

/** Motion presets applied by the engine (Phase 3). Default keeps static behaviour. */
export const layerAnimationSchema = z
  .enum([
    'none',
    'zoom-in',
    'zoom-out',
    'pan-left',
    'pan-right',
    'fade-in',
    'slide-up',
    'parallax-left',
    'parallax-right'
  ])
  .default('none');

export const videoLayerSchema = baseLayer.extend({
  type: z.literal('video'),
  src: z.string().min(1),
  volume: z.number().min(0).max(1).default(1),
  fit: z.enum(['cover', 'contain', 'fill']).default('cover'),
  /** Seconds into the source file to start (clip trimming). */
  trimBefore: z.number().min(0).default(0),
  animation: layerAnimationSchema,
  blur: z.number().min(0).max(64).default(0)
});

export const imageLayerSchema = baseLayer.extend({
  type: z.literal('image'),
  src: z.string().min(1),
  fit: z.enum(['cover', 'contain', 'fill']).default('cover'),
  animation: layerAnimationSchema,
  blur: z.number().min(0).max(64).default(0),
  /** Circular mask (masking support). */
  mask: z.enum(['none', 'circle']).default('none'),
  /** Depth factor for parallax animations (1 = normal). */
  depth: z.number().min(0.1).max(4).default(1)
});

export const textLayerSchema = baseLayer.extend({
  type: z.literal('text'),
  text: z.string(),
  x: z.number().default(120),
  y: z.number().default(120),
  fontSize: z.number().positive().default(64),
  color: z.string().default('#ffffff'),
  weight: z.number().int().min(100).max(900).default(700),
  align: z.enum(['left', 'center', 'right']).default('left'),
  animation: layerAnimationSchema
});

export const captionLayerSchema = baseLayer.extend({
  type: z.literal('caption'),
  text: z.string(),
  x: z.number().default(960),
  y: z.number().default(900),
  fontSize: z.number().positive().default(42),
  color: z.string().default('#ffffff'),
  background: z.string().default('rgba(0,0,0,0.55)'),
  animation: layerAnimationSchema
});

export const audioLayerSchema = baseLayer.extend({
  type: z.literal('audio'),
  src: z.string().min(1),
  volume: z.number().min(0).max(1).default(1),
  /** Fade-in/out duration in seconds (audio fades + ducking support). */
  fadeIn: z.number().min(0).default(0),
  fadeOut: z.number().min(0).default(0),
  /**
   * Volume automation keyframes (seconds from layer start -> level).
   * Used for music ducking under narration.
   */
  volumeKeys: z
    .array(z.object({at: z.number().min(0), value: z.number().min(0).max(1)}))
    .default([])
});

export const layerSchema = z.discriminatedUnion('type', [
  videoLayerSchema,
  imageLayerSchema,
  textLayerSchema,
  captionLayerSchema,
  audioLayerSchema
]);

export const sceneTransitionKindSchema = z
  .enum(['fade', 'cut', 'wipe', 'slide-left', 'slide-right', 'zoom'])
  .default('fade');

export const sceneSchema = z.object({
  id: z.string().min(1),
  durationSeconds: z.number().positive(),
  background: z.string().default('#050914'),
  /** Overlap frames with the adjacent scene (0 = hard cut). */
  transitionFrames: z.number().int().nonnegative().default(12),
  /** How THIS scene enters from the previous one. */
  transition: sceneTransitionKindSchema,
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
/** Input forms (schema defaults still optional) for authoring literals. */
export type ScenePlanInput = z.input<typeof scenePlanSchema>;
export type SceneInput = z.input<typeof sceneSchema>;
export type LayerInput = z.input<typeof layerSchema>;
export type LayerAnimation = z.infer<typeof layerAnimationSchema>;

export const getSceneDurationInFrames = (scene: Scene, fps: number) =>
  Math.max(1, Math.round(scene.durationSeconds * fps));

export const getPlanDurationInFrames = (plan: ScenePlan) =>
  plan.scenes.reduce((sum, scene) => sum + getSceneDurationInFrames(scene, plan.fps), 0);

export interface SceneTransitionSpec {
  kind: 'fade' | 'cut' | 'wipe' | 'slide-left' | 'slide-right' | 'zoom';
  frames: number;
}

export interface SceneLayout {
  id: string;
  /** Sequence start frame in the composition. */
  from: number;
  /** Sequence length including the exit-overlap tail. */
  sequenceFrames: number;
  /** Frames the scene body is fully "at rest" (before exit animation). */
  bodyFrames: number;
  enter: SceneTransitionSpec;
  exit: SceneTransitionSpec;
}

/**
 * Compute the overlapping sequence layout: each scene's sequence extends into
 * the next one by the next scene's transitionFrames, so entrances and exits
 * play simultaneously (true crossfade/slide/wipe — not fade-through-black).
 * Total video length stays the sum of scene body durations.
 */
export const computeSequenceLayout = (plan: ScenePlan): SceneLayout[] => {
  const bodies = plan.scenes.map((scene) => getSceneDurationInFrames(scene, plan.fps));
  // Enter length is defined by each scene's own transitionFrames (halved as
  // a safety cap); the previous scene's exit mirrors it exactly so the two
  // animations stay in lockstep (no gap, no double-cover).
  const enters: SceneTransitionSpec[] = plan.scenes.map((scene, i) => ({
    kind: scene.transition,
    frames:
      scene.transition === 'cut'
        ? 0
        : Math.min(scene.transitionFrames, Math.floor(bodies[i] / 2))
  }));

  const layouts: SceneLayout[] = [];
  let cursor = 0;
  for (let i = 0; i < plan.scenes.length; i++) {
    const nextEnter = i + 1 < plan.scenes.length ? enters[i + 1] : {kind: 'fade' as const, frames: 0};
    // A fade entrance is a TRUE crossfade: the outgoing scene stays fully
    // opaque underneath (its sequence just extends) while the incoming one
    // fades in over it — no double-dip to black. Motion kinds (wipe/slide/
    // zoom) animate outwards; 'cut' with frames>0 = hold until covered.
    const exit =
      i + 1 < plan.scenes.length
        ? {kind: (nextEnter.kind === 'fade' ? 'cut' : nextEnter.kind) as SceneTransitionSpec['kind'], frames: nextEnter.frames}
        : nextEnter;
    layouts.push({
      id: plan.scenes[i].id,
      from: cursor,
      sequenceFrames: bodies[i] + nextEnter.frames,
      bodyFrames: bodies[i],
      enter: enters[i],
      exit
    });
    cursor += bodies[i];
  }
  return layouts;
};

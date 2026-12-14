import {z} from 'zod';

export const STORYBOARD_SCHEMA_VERSION = 1 as const;

export const cameraMovementSchema = z.enum([
  'push-in',
  'pull-out',
  'pan-left',
  'pan-right',
  'tilt-up',
  'slow-zoom',
  'static',
  'parallax'
]);
export type CameraMovement = z.infer<typeof cameraMovementSchema>;

export const sceneTransitionSchema = z.enum(['fade', 'cut', 'dissolve', 'wipe']);
export type SceneTransition = z.infer<typeof sceneTransitionSchema>;

export const assetTypeSchema = z.enum([
  'stock-footage',
  'scientific-illustration',
  '2.5d-animation',
  '3d-style'
]);
export type AssetType = z.infer<typeof assetTypeSchema>;

export const assetRequirementSchema = z.object({
  type: assetTypeSchema,
  /** Search query a future stock-media module can use. */
  query: z.string().min(1),
  priority: z.enum(['high', 'medium', 'low'])
});
export type AssetRequirement = z.infer<typeof assetRequirementSchema>;

export const storyboardSceneSchema = z.object({
  id: z.string().min(1),
  index: z.number().int().nonnegative(),
  /** Id of the script section this scene visualises. */
  sectionId: z.string().min(1),
  sectionType: z.enum(['hook', 'intro', 'body', 'outro']),
  title: z.string().min(1),
  durationSeconds: z.number().min(2).max(60),
  narration: z.string().min(1),
  visualDescription: z.string().min(1),
  cameraMovement: cameraMovementSchema,
  transitionIn: sceneTransitionSchema,
  caption: z.string().min(1),
  assetRequirements: z.array(assetRequirementSchema).default([])
});
export type StoryboardScene = z.infer<typeof storyboardSceneSchema>;

export const storyboardSchema = z.object({
  schemaVersion: z.literal(STORYBOARD_SCHEMA_VERSION),
  topic: z.string().min(1),
  scriptTitle: z.string().min(1),
  language: z.enum(['en', 'hinglish']),
  targetDurationSeconds: z.number().min(30).max(3600),
  totalDurationSeconds: z.number().positive(),
  scenes: z.array(storyboardSceneSchema).min(1),
  warnings: z.array(z.string()).default([])
});
export type Storyboard = z.infer<typeof storyboardSchema>;

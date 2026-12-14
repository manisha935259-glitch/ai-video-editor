import {z} from 'zod';

/** Schema version of the project file format. Bump on breaking changes. */
export const PROJECT_SCHEMA_VERSION = 1 as const;

export const projectStatusSchema = z.enum([
  'draft',
  'ready',
  'rendering',
  'completed',
  'failed'
]);
export type ProjectStatus = z.infer<typeof projectStatusSchema>;

export const videoSettingsSchema = z.object({
  width: z.number().int().min(16).max(7680).default(1920),
  height: z.number().int().min(16).max(4320).default(1080),
  fps: z.number().int().min(1).max(120).default(30)
});
export type VideoSettings = z.infer<typeof videoSettingsSchema>;

export const renderSettingsSchema = z.object({
  codec: z.enum(['h264', 'h265', 'vp9']).default('h264'),
  crf: z.number().int().min(0).max(51).default(18),
  pixelFormat: z.enum(['yuv420p', 'yuv422p', 'yuv444p']).default('yuv420p'),
  postprocess: z.boolean().default(true),
  /** Output directory relative to the project folder. */
  outputDir: z.string().min(1).default('output')
});
export type RenderSettings = z.infer<typeof renderSettingsSchema>;

export const projectMetadataSchema = z.object({
  author: z.string().default(''),
  tags: z.array(z.string()).default([]),
  language: z.string().min(2).default('en')
});
export type ProjectMetadata = z.infer<typeof projectMetadataSchema>;

/**
 * Future module outputs (research, script, storyboard) are reserved slots.
 * Later phases replace `null` with validated payloads from their own schemas.
 */
const futureModuleSlot = z.record(z.unknown()).nullable().default(null);

export const projectSchema = z.object({
  schemaVersion: z.literal(PROJECT_SCHEMA_VERSION),
  id: z
    .string()
    .regex(
      /^[a-z0-9][a-z0-9-]{1,63}$/,
      'id must be lowercase alphanumeric with hyphens (2-64 chars)'
    ),
  title: z.string().min(1).max(200),
  description: z.string().max(2000).default(''),
  status: projectStatusSchema.default('draft'),
  createdAt: z.string().min(1),
  updatedAt: z.string().min(1),
  metadata: projectMetadataSchema.default({author: '', tags: [], language: 'en'}),
  video: videoSettingsSchema.default({width: 1920, height: 1080, fps: 30}),
  render: renderSettingsSchema.default({
    codec: 'h264',
    crf: 18,
    pixelFormat: 'yuv420p',
    postprocess: true,
    outputDir: 'output'
  }),
  // Reserved for Phase 2+ module outputs.
  research: futureModuleSlot,
  script: futureModuleSlot,
  storyboard: futureModuleSlot
});

export type Project = z.infer<typeof projectSchema>;
export type ProjectInput = z.input<typeof projectSchema>;

/** What callers pass to createProject — timestamps/version are filled in by the store. */
export type CreateProjectInput = Omit<ProjectInput, 'schemaVersion' | 'createdAt' | 'updatedAt'>;

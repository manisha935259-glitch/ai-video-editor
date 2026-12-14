/**
 * Visual manifest schema (Stage B): traceable record of every generated or
 * placed visual asset, keyed by scene and bound to its plan layer.
 */
import {z} from 'zod';

export const MEDIA_KINDS = [
  'stock-image',
  'stock-video',
  'illustration',
  'parallax-far',
  'parallax-mid',
  'parallax-near',
  'chart-stage'
] as const;

export const visualAssetRecordSchema = z.object({
  id: z.string().min(1),
  sceneId: z.string().min(1),
  kind: z.enum(MEDIA_KINDS),
  path: z.string().min(1),
  width: z.number().int().positive(),
  height: z.number().int().positive(),
  /** Plan layer this visual is bound to (traceability). */
  layerId: z.string().min(1)
});
export type VisualAssetRecord = z.infer<typeof visualAssetRecordSchema>;

export const sceneVisualResultSchema = z.object({
  sceneId: z.string().min(1),
  visuals: z.array(visualAssetRecordSchema).min(1),
  warnings: z.array(z.string()).default([])
});
export type SceneVisualResult = z.infer<typeof sceneVisualResultSchema>;

export const visualManifestSchema = z.object({
  schemaVersion: z.literal(1),
  projectId: z.string().min(1),
  generatedAt: z.string().min(1),
  scenes: z.array(sceneVisualResultSchema).min(1),
  warnings: z.array(z.string()).default([])
});
export type VisualManifest = z.infer<typeof visualManifestSchema>;

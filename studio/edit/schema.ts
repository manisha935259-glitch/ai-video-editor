/**
 * Edit report schema (Stage C): full traceability of every editorial decision
 * — durations before/after, reasons, transitions, trims, sync status.
 */
import {z} from 'zod';

export const editSceneDecisionSchema = z.object({
  sceneId: z.string().min(1),
  durationBefore: z.number().positive(),
  durationAfter: z.number().positive(),
  /** Why the duration changed (or 'kept' when unchanged). */
  reason: z.enum(['kept', 'narration-extend', 'pacing-trim']),
  transition: z.enum(['fade', 'cut', 'wipe', 'slide-left', 'slide-right', 'zoom']),
  transitionFrames: z.number().int().nonnegative(),
  /** Seconds into the stock video the scene starts at (footage variety). */
  trimBefore: z.number().min(0),
  /** True when narration fits inside the scene (audio sync). */
  narrationSynced: z.boolean(),
  filledMissingVisual: z.boolean(),
  warnings: z.array(z.string()).default([])
});
export type EditSceneDecision = z.infer<typeof editSceneDecisionSchema>;

export const editReportSchema = z.object({
  schemaVersion: z.literal(1),
  projectId: z.string().min(1),
  generatedAt: z.string().min(1),
  totalDurationSeconds: z.number().nonnegative(),
  scenes: z.array(editSceneDecisionSchema).min(1),
  warnings: z.array(z.string()).default([])
});
export type EditReport = z.infer<typeof editReportSchema>;

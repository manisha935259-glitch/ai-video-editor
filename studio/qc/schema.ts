/**
 * QC report schema (Stage E): findings with severity, auto-fix tracking and
 * honest verdicts.
 */
import {z} from 'zod';

export const findingSchema = z.object({
  id: z.string().min(1),
  severity: z.enum(['error', 'warning']),
  message: z.string().min(1),
  /** Whether the correction loop can fix this automatically. */
  autoFixable: z.boolean().default(false),
  details: z.string().optional()
});
export type Finding = z.infer<typeof findingSchema>;

export const qcReportSchema = z.object({
  schemaVersion: z.literal(1),
  projectId: z.string().min(1),
  videoPath: z.string().min(1),
  generatedAt: z.string().min(1),
  verdict: z.enum(['pass', 'fail']),
  checksRun: z.array(z.string()).min(1),
  findings: z.array(findingSchema),
  corrections: z.array(z.string()).default([]),
  iterations: z.number().int().min(1),
  probe: z
    .object({
      durationSeconds: z.number(),
      width: z.number(),
      height: z.number(),
      fps: z.number(),
      videoCodec: z.string(),
      audioCodec: z.string().nullable(),
      format: z.string(),
      sizeBytes: z.number()
    })
    .nullable()
});
export type QcReport = z.infer<typeof qcReportSchema>;

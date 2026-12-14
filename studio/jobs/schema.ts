import {z} from 'zod';

export const jobStatusSchema = z.enum(['queued', 'running', 'succeeded', 'failed', 'cancelled']);
export type JobStatus = z.infer<typeof jobStatusSchema>;

export const jobKindSchema = z.enum([
  'validate',
  'research',
  'script',
  'storyboard',
  'render',
  'postprocess',
  'qc',
  'export'
]);
export type JobKind = z.infer<typeof jobKindSchema>;

export const logLevelSchema = z.enum(['debug', 'info', 'warn', 'error']);
export type LogLevel = z.infer<typeof logLevelSchema>;

export const errorReportSchema = z.object({
  message: z.string().min(1),
  /** Pipeline stage or module where the failure happened (e.g. "render", "video-engine"). */
  phase: z.string().optional(),
  stack: z.string().optional(),
  details: z.record(z.unknown()).optional()
});
export type ErrorReport = z.infer<typeof errorReportSchema>;

export const jobRecordSchema = z.object({
  id: z.string().min(1),
  projectId: z.string().min(1),
  kind: jobKindSchema,
  status: jobStatusSchema,
  createdAt: z.string().min(1),
  startedAt: z.string().nullable().default(null),
  finishedAt: z.string().nullable().default(null),
  attempt: z.number().int().min(1).default(1),
  /** Free-form inputs (e.g. render workflow inputs) stored for the execution log. */
  params: z.record(z.unknown()).default({}),
  error: errorReportSchema.nullable().default(null)
});
export type JobRecord = z.infer<typeof jobRecordSchema>;

export const logEntrySchema = z.object({
  timestamp: z.string().min(1),
  level: logLevelSchema,
  jobId: z.string().min(1),
  message: z.string().min(1),
  module: z.string().optional()
});
export type LogEntry = z.infer<typeof logEntrySchema>;

/** Allowed job state transitions. Terminal states can only be re-queued for retry. */
const TRANSITIONS: Record<JobStatus, readonly JobStatus[]> = {
  queued: ['running', 'cancelled'],
  running: ['succeeded', 'failed', 'cancelled'],
  succeeded: [],
  failed: ['queued'],
  cancelled: ['queued']
};

export const canTransition = (from: JobStatus, to: JobStatus): boolean =>
  TRANSITIONS[from].includes(to);

export const assertTransition = (from: JobStatus, to: JobStatus): void => {
  if (!canTransition(from, to)) {
    throw new Error(`Invalid job transition: ${from} -> ${to}`);
  }
};

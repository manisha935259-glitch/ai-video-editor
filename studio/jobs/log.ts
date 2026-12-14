import {existsSync, mkdirSync, readFileSync, readdirSync, writeFileSync, appendFileSync} from 'node:fs';
import path from 'node:path';
import {randomUUID} from 'node:crypto';
import {
  assertTransition,
  errorReportSchema,
  jobRecordSchema,
  logLevelSchema,
  type ErrorReport,
  type JobKind,
  type JobRecord,
  type JobStatus,
  type LogLevel,
  type LogEntry
} from './schema';

const nowIso = (): string => new Date().toISOString();

export const createJobId = (kind: JobKind): string =>
  `${kind}-${Date.now().toString(36)}-${randomUUID().slice(0, 8)}`;

const jobRecordFile = (logsDir: string, jobId: string): string =>
  path.join(logsDir, `job-${jobId}.json`);

const jobLogFile = (logsDir: string, jobId: string): string =>
  path.join(logsDir, `job-${jobId}.log`);

const ensureLogsDir = (logsDir: string): void => {
  mkdirSync(logsDir, {recursive: true});
};

/** Append one human-readable line to the job's execution log. */
export const appendLog = (
  logsDir: string,
  entry: Omit<LogEntry, 'timestamp'> & {timestamp?: string}
): LogEntry => {
  const full: LogEntry = {
    timestamp: entry.timestamp ?? nowIso(),
    level: logLevelSchema.parse(entry.level),
    jobId: entry.jobId,
    message: entry.message,
    ...(entry.module ? {module: entry.module} : {})
  };
  ensureLogsDir(logsDir);
  const moduleTag = full.module ? ` (${full.module})` : '';
  appendFileSync(
    jobLogFile(logsDir, full.jobId),
    `[${full.timestamp}] ${full.level.toUpperCase()} [${full.jobId}]${moduleTag} ${full.message}\n`,
    'utf8'
  );
  return full;
};

export const writeJobRecord = (logsDir: string, job: JobRecord): JobRecord => {
  const parsed = jobRecordSchema.parse(job);
  ensureLogsDir(logsDir);
  writeFileSync(jobRecordFile(logsDir, parsed.id), `${JSON.stringify(parsed, null, 2)}\n`, 'utf8');
  return parsed;
};

export const readJobRecord = (logsDir: string, jobId: string): JobRecord => {
  const file = jobRecordFile(logsDir, jobId);
  if (!existsSync(file)) {
    throw new Error(`Job "${jobId}" not found in ${logsDir}`);
  }
  return jobRecordSchema.parse(JSON.parse(readFileSync(file, 'utf8')) as unknown);
};

export const listJobRecords = (logsDir: string): JobRecord[] => {
  if (!existsSync(logsDir)) {
    return [];
  }
  const records: JobRecord[] = [];
  for (const entry of readdirSync(logsDir)) {
    if (entry.startsWith('job-') && entry.endsWith('.json')) {
      records.push(readJobRecord(logsDir, entry.slice('job-'.length, -'.json'.length)));
    }
  }
  return records.sort((a, b) => b.createdAt.localeCompare(a.createdAt));
};

export interface StartJobOptions {
  projectId: string;
  kind: JobKind;
  params?: Record<string, unknown>;
  attempt?: number;
}

/** Create a job in `running` state and write its record + first log line. */
export const startJob = (logsDir: string, options: StartJobOptions): JobRecord => {
  const job: JobRecord = jobRecordSchema.parse({
    id: createJobId(options.kind),
    projectId: options.projectId,
    kind: options.kind,
    status: 'running',
    createdAt: nowIso(),
    startedAt: nowIso(),
    finishedAt: null,
    attempt: options.attempt ?? 1,
    params: options.params ?? {},
    error: null
  });
  writeJobRecord(logsDir, job);
  appendLog(logsDir, {
    jobId: job.id,
    level: 'info',
    message: `Job started (${job.kind}) for project ${job.projectId}`,
    module: job.kind
  });
  return job;
};

export const transitionJob = (
  logsDir: string,
  jobId: string,
  to: JobStatus,
  error?: ErrorReport | string
): JobRecord => {
  const job = readJobRecord(logsDir, jobId);
  assertTransition(job.status, to);

  const next: JobRecord = {
    ...job,
    status: to,
    finishedAt: to === 'running' ? null : nowIso(),
    error:
      to === 'failed'
        ? errorReportSchema.parse(
            typeof error === 'string'
              ? {message: error, phase: job.kind}
              : (error ?? {message: 'Unknown error', phase: job.kind})
          )
        : null
  };

  writeJobRecord(logsDir, next);
  appendLog(logsDir, {
    jobId: next.id,
    level: to === 'failed' ? 'error' : to === 'succeeded' ? 'info' : 'warn',
    message:
      to === 'failed'
        ? `Job failed: ${next.error?.message ?? 'unknown error'}`
        : `Job ${to}`,
    module: next.kind
  });
  return next;
};

/** Report a failure with full context (message, phase, stack, details). */
export const failJob = (
  logsDir: string,
  jobId: string,
  report: ErrorReport | string
): JobRecord => transitionJob(logsDir, jobId, 'failed', report);

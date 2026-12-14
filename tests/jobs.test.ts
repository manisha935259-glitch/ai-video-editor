import {test} from 'node:test';
import assert from 'node:assert/strict';
import {mkdtempSync, rmSync, existsSync, readFileSync} from 'node:fs';
import {tmpdir} from 'node:os';
import path from 'node:path';
import {
  assertTransition,
  canTransition,
  failJob,
  listJobRecords,
  readJobRecord,
  startJob,
  transitionJob
} from '../studio/jobs';

const makeLogsDir = (): string => mkdtempSync(path.join(tmpdir(), 'studio-logs-'));

test('job state machine allows only valid transitions', () => {
  assert.equal(canTransition('queued', 'running'), true);
  assert.equal(canTransition('running', 'succeeded'), true);
  assert.equal(canTransition('running', 'failed'), true);
  assert.equal(canTransition('failed', 'queued'), true); // retry

  assert.equal(canTransition('queued', 'succeeded'), false);
  assert.equal(canTransition('succeeded', 'running'), false);
  assert.equal(canTransition('cancelled', 'failed'), false);
  assert.throws(() => assertTransition('succeeded', 'failed'), /Invalid job transition/);
});

test('startJob writes a job record and an execution log line', () => {
  const logsDir = makeLogsDir();
  try {
    const job = startJob(logsDir, {
      projectId: 'example-space-explainer',
      kind: 'render',
      params: {project_id: 'example-space-explainer'}
    });
    assert.equal(job.status, 'running');
    assert.equal(job.kind, 'render');
    assert.ok(job.startedAt);

    const recordFile = path.join(logsDir, `job-${job.id}.json`);
    const logFile = path.join(logsDir, `job-${job.id}.log`);
    assert.ok(existsSync(recordFile), 'job record json must exist');
    assert.ok(existsSync(logFile), 'job log file must exist');

    const raw = JSON.parse(readFileSync(recordFile, 'utf8')) as {status: string};
    assert.equal(raw.status, 'running');

    const logText = readFileSync(logFile, 'utf8');
    assert.match(logText, /Job started \(render\) for project example-space-explainer/);
  } finally {
    rmSync(logsDir, {recursive: true, force: true});
  }
});

test('a job can succeed and its record round-trips', () => {
  const logsDir = makeLogsDir();
  try {
    const job = startJob(logsDir, {projectId: 'p1', kind: 'validate'});
    const done = transitionJob(logsDir, job.id, 'succeeded');
    assert.equal(done.status, 'succeeded');
    assert.ok(done.finishedAt);

    const reloaded = readJobRecord(logsDir, job.id);
    assert.equal(reloaded.status, 'succeeded');
    assert.equal(reloaded.error, null);
  } finally {
    rmSync(logsDir, {recursive: true, force: true});
  }
});

test('failJob stores a structured error report', () => {
  const logsDir = makeLogsDir();
  try {
    const job = startJob(logsDir, {projectId: 'p1', kind: 'render'});
    const failed = failJob(logsDir, job.id, {
      message: 'FFmpeg exited with code 1',
      phase: 'postprocess',
      details: {exitCode: 1}
    });
    assert.equal(failed.status, 'failed');
    assert.equal(failed.error?.message, 'FFmpeg exited with code 1');
    assert.equal(failed.error?.phase, 'postprocess');
    assert.deepEqual(failed.error?.details, {exitCode: 1});

    const logText = readFileSync(path.join(logsDir, `job-${job.id}.log`), 'utf8');
    assert.match(logText, /ERROR.*Job failed: FFmpeg exited with code 1/);
  } finally {
    rmSync(logsDir, {recursive: true, force: true});
  }
});

test('failJob accepts a plain string message', () => {
  const logsDir = makeLogsDir();
  try {
    const job = startJob(logsDir, {projectId: 'p1', kind: 'qc'});
    const failed = failJob(logsDir, job.id, 'Scene plan validation failed');
    assert.equal(failed.error?.message, 'Scene plan validation failed');
    assert.equal(failed.error?.phase, 'qc');
  } finally {
    rmSync(logsDir, {recursive: true, force: true});
  }
});

test('a failed job can be retried via queued', () => {
  const logsDir = makeLogsDir();
  try {
    const job = startJob(logsDir, {projectId: 'p1', kind: 'render', attempt: 1});
    failJob(logsDir, job.id, 'transient failure');
    const retried = transitionJob(logsDir, job.id, 'queued');
    assert.equal(retried.status, 'queued');
    assert.equal(retried.error, null);
    assert.throws(() => transitionJob(logsDir, job.id, 'succeeded'), /Invalid job transition/);
  } finally {
    rmSync(logsDir, {recursive: true, force: true});
  }
});

test('listJobRecords returns records newest first', () => {
  const logsDir = makeLogsDir();
  try {
    startJob(logsDir, {projectId: 'p1', kind: 'validate'});
    startJob(logsDir, {projectId: 'p1', kind: 'render'});
    const records = listJobRecords(logsDir);
    assert.equal(records.length, 2);
    assert.ok(records[0].createdAt >= records[1].createdAt);
    assert.deepEqual(
      records.map((r) => r.kind).sort(),
      ['render', 'validate']
    );
  } finally {
    rmSync(logsDir, {recursive: true, force: true});
  }
});

test('readJobRecord fails clearly for unknown jobs', () => {
  const logsDir = makeLogsDir();
  try {
    assert.throws(() => readJobRecord(logsDir, 'nope'), /not found/);
  } finally {
    rmSync(logsDir, {recursive: true, force: true});
  }
});

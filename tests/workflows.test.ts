import {test} from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import yaml from 'js-yaml';

const readWorkflow = (name: string): Record<string, unknown> =>
  yaml.load(readFileSync(`.github/workflows/${name}`, 'utf8')) as Record<string, unknown>;

const stepsOf = (job: Record<string, unknown>): Array<Record<string, unknown>> =>
  (job.steps as Array<Record<string, unknown>>) ?? [];

/**
 * js-yaml parses the YAML key `on:` as the boolean true (YAML 1.1), so the
 * document may carry it under "on" or "true".
 */
const triggersOf = (doc: Record<string, unknown>): Record<string, unknown> => {
  const key = Object.keys(doc).find((k) => k === 'on' || k === 'true');
  return key ? ((doc[key] as Record<string, unknown>) ?? {}) : {};
};

const hasStepRunning = (job: Record<string, unknown>, command: string): boolean =>
  stepsOf(job).some((step) => typeof step.run === 'string' && step.run.includes(command));

test('ci.yml parses and supports manual workflow_dispatch', () => {
  const wf = readWorkflow('ci.yml');
  const on = triggersOf(wf);
  assert.ok(Object.keys(on).length > 0, 'workflow must define triggers');
  assert.ok('workflow_dispatch' in on, 'ci.yml must be manually dispatchable');
  assert.ok('push' in on || 'pull_request' in on, 'ci.yml should run on push/PR');
});

test('ci.yml runs install, typecheck, build and tests on GitHub-hosted runners', () => {
  const wf = readWorkflow('ci.yml');
  const jobs = wf.jobs as Record<string, Record<string, unknown>>;
  const jobNames = Object.keys(jobs);
  assert.ok(jobNames.length >= 1, 'ci.yml must define at least one job');

  for (const name of jobNames) {
    const job = jobs[name];
    const runsOn = String(job['runs-on'] ?? '');
    assert.match(runsOn, /ubuntu-/, `job ${name} must run on GitHub-hosted ubuntu runners`);
    assert.ok(hasStepRunning(job, 'npm ci'), `job ${name} must install dependencies with npm ci`);
    assert.ok(hasStepRunning(job, 'npm run typecheck'), `job ${name} must typecheck`);
    assert.ok(hasStepRunning(job, 'npm test'), `job ${name} must run the test suite`);
  }
});

test('ci.yml wires repository secrets without printing their values', () => {
  const wf = readWorkflow('ci.yml');
  const jobs = wf.jobs as Record<string, Record<string, unknown>>;
  const serialized = JSON.stringify(wf);

  // Secrets must be referenced through the secrets context only.
  const secretRefs = serialized.match(/\$\{\{\s*secrets\.[A-Z0-9_]+\s*\}\}/g) ?? [];
  assert.ok(secretRefs.length >= 1, 'ci.yml should demonstrate the GitHub Secrets wiring pattern');
  for (const ref of secretRefs) {
    assert.match(ref, /^\$\{\{\s*secrets\.[A-Z0-9_]+\s*\}\}$/, `malformed secret ref: ${ref}`);
  }
  // No step may echo an actual secret variable value.
  for (const name of Object.keys(jobs)) {
    for (const step of stepsOf(jobs[name])) {
      const run = typeof step.run === 'string' ? step.run : '';
      assert.ok(
        !/echo\s+\$\{?(OPENAI|STUDIO)[A-Z0-9_]*\}?/.test(run),
        `job ${name} must not echo secret values`
      );
    }
  }
});

test('render.yml parses, is manual-only and uploads artifacts', () => {
  const wf = readWorkflow('render.yml');
  const on = triggersOf(wf) as Record<string, Record<string, unknown>>;
  assert.ok('workflow_dispatch' in on, 'render.yml must be workflow_dispatch only (manual)');
  assert.ok(!('push' in on), 'render.yml must not render on every push');
  assert.ok(on.workflow_dispatch.inputs, 'render.yml must expose inputs');
  assert.ok('project_id' in (on.workflow_dispatch.inputs as Record<string, unknown>));

  const jobs = wf.jobs as Record<string, Record<string, unknown>>;
  const jobNames = Object.keys(jobs);
  assert.ok(jobNames.length >= 1);

  let sawArtifactUpload = false;
  let sawFfmpegCheck = false;
  let sawFfmpegInstall = false;
  let sawLogsUpload = false;
  for (const name of jobNames) {
    const job = jobs[name];
    assert.match(String(job['runs-on'] ?? ''), /ubuntu-/, `job ${name} must run in the cloud`);
    assert.ok(hasStepRunning(job, 'npm ci'), `job ${name} must install dependencies`);
    assert.ok(hasStepRunning(job, 'npm run render'), `job ${name} must render in CI`);

    for (const step of stepsOf(job)) {
      const uses = String(step.uses ?? '');
      if (uses.startsWith('actions/upload-artifact')) {
        sawArtifactUpload = true;
        if (String(step.name ?? '').toLowerCase().includes('log')) {
          sawLogsUpload = true;
        }
      }
      const run = typeof step.run === 'string' ? step.run : '';
      if (run.includes('ffmpeg -version')) {
        sawFfmpegCheck = true;
      }
      if (run.includes('apt-get install') && run.includes('ffmpeg')) {
        sawFfmpegInstall = true;
      }
    }
  }
  assert.ok(sawArtifactUpload, 'render.yml must upload the rendered MP4 as an artifact');
  assert.ok(sawLogsUpload, 'render.yml must upload execution logs (also on failure)');
  assert.ok(sawFfmpegCheck, 'render.yml must verify FFmpeg availability');
  assert.ok(
    sawFfmpegInstall,
    'render.yml must install FFmpeg when the runner image does not ship it'
  );
  assert.ok(
    jobNames.some((name) =>
      stepsOf(jobs[name]).some(
        (step) =>
          typeof step.run === 'string' &&
          step.run.includes('::error title=Cloud Render failed::')
      )
    ),
    'render.yml must surface render failures as GitHub annotations (readable diagnostics)'
  );
});

test('render.yml passes secrets to the render job environment', () => {
  const wf = readWorkflow('render.yml');
  const serialized = JSON.stringify(wf);
  const secretRefs = serialized.match(/\$\{\{\s*secrets\.[A-Z0-9_]+\s*\}\}/g) ?? [];
  assert.ok(secretRefs.length >= 1, 'render.yml must wire repository secrets for future phases');
});

test('phase2.yml is manual-only, validates outputs and uploads artifacts', () => {
  const wf = readWorkflow('phase2.yml');
  const on = triggersOf(wf) as Record<string, Record<string, unknown>>;
  assert.ok('workflow_dispatch' in on, 'phase2.yml must be workflow_dispatch only');
  assert.ok(!('push' in on), 'phase2.yml must not run automatically on push');
  const inputs = (on.workflow_dispatch.inputs ?? {}) as Record<string, unknown>;
  for (const key of ['topic', 'language', 'duration_minutes', 'project_id']) {
    assert.ok(key in inputs, `phase2.yml must expose input ${key}`);
  }

  const jobs = wf.jobs as Record<string, Record<string, unknown>>;
  const jobNames = Object.keys(jobs);
  assert.ok(jobNames.length >= 1);
  let sawOutputUpload = false;
  let sawLogUpload = false;
  let sawAnnotation = false;
  for (const name of jobNames) {
    const job = jobs[name];
    assert.match(String(job['runs-on'] ?? ''), /ubuntu-/, `job ${name} must run in the cloud`);
    assert.ok(hasStepRunning(job, 'npm ci'), `job ${name} must install dependencies`);
    assert.ok(hasStepRunning(job, 'phase2 -- run'), `job ${name} must run the Phase 2 pipeline`);
    assert.ok(hasStepRunning(job, 'phase2 -- validate'), `job ${name} must validate outputs`);

    for (const step of stepsOf(job)) {
      const uses = String(step.uses ?? '');
      const run = typeof step.run === 'string' ? step.run : '';
      if (uses.startsWith('actions/upload-artifact') && String(step.name ?? '').includes('research')) {
        sawOutputUpload = true;
      }
      if (uses.startsWith('actions/upload-artifact') && String(step.name ?? '').toLowerCase().includes('log')) {
        sawLogUpload = true;
      }
      if (run.includes('::error title=Phase 2 pipeline failed::')) {
        sawAnnotation = true;
      }
    }
  }
  assert.ok(sawOutputUpload, 'phase2.yml must upload research/script/storyboard/scene-plan artifacts');
  assert.ok(sawLogUpload, 'phase2.yml must upload execution logs');
  assert.ok(sawAnnotation, 'phase2.yml must surface pipeline failures as annotations');
});

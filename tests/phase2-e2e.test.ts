import {test} from 'node:test';
import assert from 'node:assert/strict';
import {mkdtempSync, rmSync, existsSync, readFileSync, writeFileSync} from 'node:fs';
import {tmpdir} from 'node:os';
import path from 'node:path';
import {
  runPhase2,
  savePhase2Outputs,
  validatePhase2Files,
  loadPhase2Outputs,
  OUTPUT_FILES
} from '../studio/pipeline';
import {FixtureSourceClient} from '../studio/research/sources';
import {createProject, getProjectPaths} from '../studio/project';

const FIXTURE_DIR = path.join('tests', 'fixtures', 'sources');

const setupProject = (): {root: string; projectDir: string; cleanup: () => void} => {
  const root = mkdtempSync(path.join(tmpdir(), 'phase2-projects-'));
  createProject(root, {id: 'e2e-project', title: 'E2E Project'});
  const paths = getProjectPaths(root, 'e2e-project');
  return {root, projectDir: paths.projectDir, cleanup: () => rmSync(root, {recursive: true, force: true})};
};

test('full Phase 2 pipeline runs offline against fixtures and validates', async () => {
  const {root, projectDir, cleanup} = setupProject();
  try {
    const paths = getProjectPaths(root, 'e2e-project');
    const outputs = await runPhase2({
      topic: 'Black hole',
      language: 'en',
      durationMinutes: 6,
      client: new FixtureSourceClient(FIXTURE_DIR),
      paths,
      now: () => '2026-12-14T00:00:00.000Z'
    });

    assert.ok(outputs.research.facts.length >= 5);
    assert.ok(outputs.script.sections.length >= 4);
    assert.ok(outputs.storyboard.scenes.length >= 4);
    assert.equal(outputs.scenePlan.plan.scenes.length, outputs.storyboard.scenes.length);

    const written = savePhase2Outputs(paths, outputs, {
      topic: 'Black hole',
      language: 'en',
      durationMinutes: 6
    });
    assert.ok(written.length >= 5);

    for (const file of [
      OUTPUT_FILES.research,
      OUTPUT_FILES.script,
      OUTPUT_FILES.storyboard,
      OUTPUT_FILES.scenePlan,
      OUTPUT_FILES.report
    ]) {
      assert.ok(existsSync(path.join(projectDir, file)), `${file} must be written`);
    }

    // Cross-reference validation must pass.
    const issues = validatePhase2Files(projectDir);
    assert.deepEqual(issues, [], `unexpected issues: ${JSON.stringify(issues)}`);

    // project.json slots updated (Phase 1 contract).
    const project = JSON.parse(readFileSync(path.join(projectDir, 'project.json'), 'utf8')) as {
      status: string;
      research: {file: string; factCount: number} | null;
      script: {file: string} | null;
      storyboard: {file: string; sceneCount: number} | null;
    };
    assert.equal(project.status, 'ready');
    assert.equal(project.research?.file, OUTPUT_FILES.research);
    assert.equal(project.research?.factCount, outputs.research.facts.length);
    assert.equal(project.script?.file, OUTPUT_FILES.script);
    assert.equal(project.storyboard?.sceneCount, outputs.storyboard.scenes.length);

    // Report mentions the topic and asset needs.
    const report = readFileSync(path.join(projectDir, OUTPUT_FILES.report), 'utf8');
    assert.match(report, /Black hole/);
    assert.match(report, /Asset needs/);

    // Loader round-trip.
    const loaded = loadPhase2Outputs(projectDir);
    assert.equal(loaded.script.topic, outputs.script.topic);
    assert.equal(loaded.storyboard.scenes.length, outputs.storyboard.scenes.length);
  } finally {
    cleanup();
  }
});

test('pipeline writes Phase 1 job records for each stage', async () => {
  const {root, projectDir, cleanup} = setupProject();
  try {
    const paths = getProjectPaths(root, 'e2e-project');
    await runPhase2({
      topic: 'Black hole',
      language: 'en',
      durationMinutes: 4,
      client: new FixtureSourceClient(FIXTURE_DIR),
      paths,
      now: () => '2026-12-14T00:00:00.000Z'
    });

    const jobFiles = ['research', 'script', 'storyboard'].map((kind) => `job-${kind}-`);
    const {readdirSync} = await import('node:fs');
    const files = readdirSync(paths.logsDir);
    for (const prefix of jobFiles) {
      assert.ok(
        files.some((f) => f.startsWith(prefix) && f.endsWith('.json')),
        `missing job record for ${prefix}`
      );
    }
    // All jobs succeeded.
    for (const f of files.filter((f) => f.endsWith('.json'))) {
      const record = JSON.parse(readFileSync(path.join(paths.logsDir, f), 'utf8')) as {
        status: string;
      };
      assert.equal(record.status, 'succeeded', `${f} should be succeeded`);
    }
    void projectDir;
  } finally {
    cleanup();
  }
});

test('validatePhase2Files reports corrupted outputs', async () => {
  const {projectDir, cleanup} = setupProject();
  try {
    const root = path.dirname(projectDir);
    const paths = getProjectPaths(root, 'e2e-project');
    const outputs = await runPhase2({
      topic: 'Black hole',
      language: 'en',
      durationMinutes: 4,
      client: new FixtureSourceClient(FIXTURE_DIR),
      now: () => '2026-12-14T00:00:00.000Z'
    });
    savePhase2Outputs(paths, outputs, {topic: 'Black hole', language: 'en', durationMinutes: 4});
    assert.deepEqual(validatePhase2Files(projectDir), []);

    // Corrupt the storyboard (bad enum) => validation fails with an issue.
    const sbFile = path.join(projectDir, OUTPUT_FILES.storyboard);
    const sb = JSON.parse(readFileSync(sbFile, 'utf8')) as {scenes: Array<{cameraMovement: string}>};
    sb.scenes[0].cameraMovement = 'hyperdrive';
    writeFileSync(sbFile, JSON.stringify(sb), 'utf8');

    const issues = validatePhase2Files(projectDir);
    assert.equal(issues.length, 1);
    assert.equal(issues[0].where, OUTPUT_FILES.storyboard);

    // Missing file is reported as a validation issue (CLI exits non-zero).
    rmSync(path.join(projectDir, OUTPUT_FILES.research));
    const missing = validatePhase2Files(projectDir);
    assert.equal(missing.length, 1);
    assert.equal(missing[0].where, OUTPUT_FILES.research);
    assert.match(missing[0].message, /Missing output file/);
  } finally {
    cleanup();
  }
});

test('pipeline surfaces research failures as failed Phase 1 jobs', async () => {
  const {root, cleanup} = setupProject();
  try {
    const paths = getProjectPaths(root, 'e2e-project');
    const failingClient = {
      searchPages: async () => {
        throw new Error('network down');
      },
      fetchExtract: async () => {
        throw new Error('unreachable');
      },
      searchArxiv: async () => []
    };

    await assert.rejects(
      runPhase2({
        topic: 'anything',
        language: 'en',
        durationMinutes: 4,
        client: failingClient,
        paths,
        now: () => '2026-12-14T00:00:00.000Z'
      }),
      /network down/
    );

    const {readdirSync} = await import('node:fs');
    const recordFile = readdirSync(paths.logsDir).find((f) => f.startsWith('job-research-') && f.endsWith('.json'));
    assert.ok(recordFile, 'research job record must exist');
    const record = JSON.parse(readFileSync(path.join(paths.logsDir, recordFile), 'utf8')) as {
      status: string;
      error: {message: string; phase: string} | null;
    };
    assert.equal(record.status, 'failed');
    assert.equal(record.error?.message, 'network down');
    assert.equal(record.error?.phase, 'research');
  } finally {
    cleanup();
  }
});

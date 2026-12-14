import {test} from 'node:test';
import assert from 'node:assert/strict';
import {mkdtempSync, rmSync, existsSync, readFileSync, mkdirSync, writeFileSync} from 'node:fs';
import {tmpdir} from 'node:os';
import path from 'node:path';
import {ZodError} from 'zod';
import {
  createProject,
  getProjectPaths,
  listProjects,
  loadProject,
  updateProject,
  validateProject,
  PROJECT_SCHEMA_VERSION
} from '../studio/project';

const makeRoot = (): string => mkdtempSync(path.join(tmpdir(), 'studio-projects-'));

test('the committed example project validates', () => {
  const project = loadProject('projects', 'example-space-explainer');
  assert.equal(project.id, 'example-space-explainer');
  assert.equal(project.schemaVersion, PROJECT_SCHEMA_VERSION);
  assert.equal(project.video.width, 1920);
  assert.equal(project.video.fps, 30);
  assert.equal(project.render.codec, 'h264');
  assert.equal(project.research, null);
});

test('createProject builds the standard folder layout', () => {
  const root = makeRoot();
  try {
    const project = createProject(root, {id: 'my-space-doc', title: 'My Space Doc'});
    assert.equal(project.status, 'draft');
    assert.ok(project.createdAt <= project.updatedAt);

    const paths = getProjectPaths(root, 'my-space-doc');
    assert.ok(existsSync(paths.projectFile), 'project.json must exist');
    assert.ok(existsSync(paths.logsDir), 'logs/ must exist');
    assert.ok(existsSync(path.join(paths.logsDir, '.gitkeep')), 'logs/.gitkeep must exist');
    assert.ok(existsSync(path.join(paths.outputDir, '.gitkeep')), 'output/.gitkeep must exist');
    assert.ok(existsSync(path.join(paths.assetsDir, '.gitkeep')), 'assets/.gitkeep must exist');

    const raw = JSON.parse(readFileSync(paths.projectFile, 'utf8')) as Record<string, unknown>;
    assert.equal(raw.id, 'my-space-doc');
  } finally {
    rmSync(root, {recursive: true, force: true});
  }
});

test('createProject refuses duplicate ids', () => {
  const root = makeRoot();
  try {
    createProject(root, {id: 'dup-project', title: 'First'});
    assert.throws(() => createProject(root, {id: 'dup-project', title: 'Second'}), /already exists/);
  } finally {
    rmSync(root, {recursive: true, force: true});
  }
});

test('project schema rejects invalid ids and settings', () => {
  assert.throws(
    () =>
      validateProject({
        schemaVersion: 1,
        id: 'Bad ID!',
        title: 'x',
        createdAt: 'now',
        updatedAt: 'now'
      }),
    ZodError
  );
  assert.throws(
    () =>
      validateProject({
        schemaVersion: 1,
        id: 'ok-id',
        title: 'x',
        createdAt: 'now',
        updatedAt: 'now',
        video: {width: 1920, height: 1080, fps: 999}
      }),
    ZodError
  );
  assert.throws(
    () =>
      validateProject({
        schemaVersion: 2,
        id: 'ok-id',
        title: 'x',
        createdAt: 'now',
        updatedAt: 'now'
      }),
    ZodError
  );
});

test('project schema applies defaults for optional blocks', () => {
  const project = validateProject({
    schemaVersion: 1,
    id: 'defaults-check',
    title: 'Defaults',
    createdAt: '2026-12-14T00:00:00.000Z',
    updatedAt: '2026-12-14T00:00:00.000Z'
  });
  assert.equal(project.status, 'draft');
  assert.deepEqual(project.video, {width: 1920, height: 1080, fps: 30});
  assert.equal(project.render.outputDir, 'output');
  assert.equal(project.metadata.language, 'en');
});

test('updateProject bumps updatedAt and persists changes', () => {
  const root = makeRoot();
  try {
    createProject(root, {id: 'upd-project', title: 'Before'});
    const updated = updateProject(root, 'upd-project', {title: 'After', status: 'ready'});
    assert.equal(updated.title, 'After');
    assert.equal(updated.status, 'ready');
    assert.ok(updated.updatedAt >= updated.createdAt);

    const reloaded = loadProject(root, 'upd-project');
    assert.equal(reloaded.title, 'After');
    assert.equal(reloaded.status, 'ready');
  } finally {
    rmSync(root, {recursive: true, force: true});
  }
});

test('listProjects reports valid and invalid folders', () => {
  const root = makeRoot();
  try {
    createProject(root, {id: 'valid-one', title: 'Valid'});
    // A folder with a broken project.json must be reported, not crash.
    const broken = getProjectPaths(root, 'broken-one');
    mkdirSync(broken.projectDir, {recursive: true});
    writeFileSync(broken.projectFile, '{"id": "broken-one"}');

    const {ids, invalid} = listProjects(root);
    assert.deepEqual(ids, ['valid-one']);
    assert.equal(invalid.length, 1);
    assert.equal(invalid[0].id, 'broken-one');
  } finally {
    rmSync(root, {recursive: true, force: true});
  }
});

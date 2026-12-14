import {test} from 'node:test';
import assert from 'node:assert/strict';
import {loadConfig} from '../studio/config';

test('loadConfig falls back to config/studio.defaults.json', () => {
  const config = loadConfig({});
  assert.equal(config.projectsDir, 'projects');
  assert.equal(config.outputRoot, 'out');
  assert.equal(config.environment, 'development');
  assert.equal(config.ffmpegPath, 'ffmpeg');
  assert.equal(config.artifactRetentionDays, 14);
});

test('loadConfig prefers STUDIO_ environment variables', () => {
  const config = loadConfig({
    STUDIO_PROJECTS_DIR: '/data/projects',
    STUDIO_OUTPUT_ROOT: '/data/out',
    STUDIO_FFMPEG_PATH: '/usr/local/bin/ffmpeg',
    STUDIO_ARTIFACT_RETENTION_DAYS: '30'
  });
  assert.equal(config.projectsDir, '/data/projects');
  assert.equal(config.outputRoot, '/data/out');
  assert.equal(config.ffmpegPath, '/usr/local/bin/ffmpeg');
  assert.equal(config.artifactRetentionDays, 30);
});

test('loadConfig detects CI environment from GITHUB_ACTIONS', () => {
  assert.equal(loadConfig({CI: 'true'}).environment, 'ci');
  assert.equal(loadConfig({GITHUB_ACTIONS: 'true'}).environment, 'ci');
  assert.equal(loadConfig({STUDIO_ENVIRONMENT: 'production'}).environment, 'production');
});

test('loadConfig ignores invalid retention values', () => {
  assert.equal(loadConfig({STUDIO_ARTIFACT_RETENTION_DAYS: 'not-a-number'}).artifactRetentionDays, 14);
  assert.equal(loadConfig({STUDIO_ARTIFACT_RETENTION_DAYS: '-5'}).artifactRetentionDays, 14);
});

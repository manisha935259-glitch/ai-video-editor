import {test} from 'node:test';
import assert from 'node:assert/strict';
import {
  modules,
  getModule,
  modulesByStatus,
  assertRegistryIntegrity,
  MODULE_STATUSES
} from '../studio/modules';

test('the registry declares all 12 architectural modules', () => {
  assert.equal(modules.length, 12);
  assertRegistryIntegrity();
});

test('every module has a unique id, valid status and a description', () => {
  const ids = new Set<string>();
  for (const module of modules) {
    assert.match(module.id, /^[a-z0-9][a-z0-9-]*$/, `bad id: ${module.id}`);
    assert.ok(!ids.has(module.id), `duplicate id: ${module.id}`);
    ids.add(module.id);
    assert.ok(MODULE_STATUSES.includes(module.status), `bad status on ${module.id}`);
    assert.ok(module.name.length > 0, `missing name on ${module.id}`);
    assert.ok(module.description.length > 10, `missing description on ${module.id}`);
    assert.ok(module.phase >= 1 && module.phase <= 5, `bad phase on ${module.id}`);
  }
});

test('every user-requested module is present', () => {
  const expected = [
    'project-dashboard',
    'video-project-management',
    'ai-research',
    'script-generation',
    'storyboard-generation',
    'stock-media',
    'editing-director',
    'voice-audio',
    'animation-engine',
    'video-rendering',
    'quality-control',
    'export-management'
  ];
  for (const id of expected) {
    assert.ok(getModule(id), `missing module: ${id}`);
  }
});

test('phase 1 modules reflect the real state of the repository', () => {
  assert.equal(getModule('video-rendering')?.status, 'active');
  assert.equal(getModule('video-rendering')?.location, 'apps/video-engine');
  assert.equal(getModule('video-project-management')?.status, 'foundation');
  assert.equal(getModule('export-management')?.status, 'foundation');

  // Future-phase modules must not claim to exist yet.
  for (const module of modulesByStatus('planned')) {
    assert.equal(module.location, undefined, `${module.id} is planned but claims a location`);
  }
});

test('modulesByStatus partitions the registry', () => {
  const total =
    modulesByStatus('active').length +
    modulesByStatus('foundation').length +
    modulesByStatus('planned').length;
  assert.equal(total, modules.length);
});

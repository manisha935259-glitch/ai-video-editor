import {test} from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {ZodError} from 'zod';
import {
  scenePlanSchema,
  getPlanDurationInFrames,
  getSceneDurationInFrames
} from '../apps/video-engine/src/schema/scenePlan';

/**
 * Guards the existing Video Rendering Engine feature without rendering:
 * the sample props shipped with the engine must stay valid.
 */
test('sample props validate against the scene plan schema', () => {
  const raw = JSON.parse(readFileSync('apps/video-engine/src/sample-props.json', 'utf8')) as {
    plan: unknown;
  };
  const plan = scenePlanSchema.parse(raw.plan);
  assert.equal(plan.width, 1920);
  assert.equal(plan.height, 1080);
  assert.equal(plan.fps, 30);
  assert.equal(plan.scenes.length, 2);
});

test('plan duration is computed from scene durations', () => {
  const raw = JSON.parse(readFileSync('apps/video-engine/src/sample-props.json', 'utf8')) as {
    plan: unknown;
  };
  const plan = scenePlanSchema.parse(raw.plan);
  const total = getPlanDurationInFrames(plan);
  assert.equal(
    total,
    plan.scenes.reduce((sum, scene) => sum + getSceneDurationInFrames(scene, plan.fps), 0)
  );
  assert.equal(total, 300); // two 5-second scenes at 30 fps
});

test('schema rejects malformed plans', () => {
  assert.throws(() => scenePlanSchema.parse({version: 1, title: 'x', scenes: []}), ZodError);
  assert.throws(
    () =>
      scenePlanSchema.parse({
        version: 1,
        title: 'x',
        scenes: [{id: 's', durationSeconds: -5, layers: []}]
      }),
    ZodError
  );
});

/**
 * Regression test for the first Cloud Render failure: `--props` input bypasses
 * the Zod parse, so every field a renderer multiplies into a Sequence `from`
 * (layer.from, durationSeconds, fps) must be explicit in the JSON file.
 */
test('sample props declare all renderer-critical fields explicitly', () => {
  const raw = JSON.parse(readFileSync('apps/video-engine/src/sample-props.json', 'utf8')) as {
    plan: {
      fps: unknown;
      scenes: Array<{id: string; durationSeconds: unknown; layers: Array<Record<string, unknown>>}>;
    };
  };
  assert.equal(typeof raw.plan.fps, 'number', 'plan.fps must be explicit');
  for (const scene of raw.plan.scenes) {
    assert.equal(
      typeof scene.durationSeconds,
      'number',
      `scene ${scene.id} must declare explicit durationSeconds`
    );
    for (const layer of scene.layers) {
      assert.equal(
        typeof layer.from,
        'number',
        `layer ${String(layer.id)} in scene ${scene.id} must declare explicit "from"`
      );
    }
  }

  // Derived Sequence `from` values must be finite (this is what NaN'd in CI).
  let cursor = 0;
  for (const scene of raw.plan.scenes) {
    const duration = Math.max(1, Math.round((scene.durationSeconds as number) * (raw.plan.fps as number)));
    assert.ok(Number.isFinite(duration), `duration of ${scene.id} must be finite`);
    cursor += duration;
  }
  assert.ok(Number.isFinite(cursor), 'total plan duration must be finite');
});

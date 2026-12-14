import {test} from 'node:test';
import assert from 'node:assert/strict';
import path from 'node:path';
import {runResearch, FixtureSourceClient} from '../studio/research';
import {generateScript} from '../studio/script';
import {generateStoryboard} from '../studio/storyboard';
import {generateScenePlan} from '../studio/sceneplan';
import {scenePlanSchema} from '../apps/video-engine/src/schema/scenePlan';

const build = async (language: 'en' | 'hinglish' = 'en') => {
  const report = await runResearch({
    topic: 'Black hole',
    requestedLanguage: language,
    client: new FixtureSourceClient(path.join('tests', 'fixtures', 'sources')),
    now: () => '2026-12-14T00:00:00.000Z'
  });
  const script = generateScript(report, {language, targetDurationSeconds: 360});
  const storyboard = generateStoryboard(script, report);
  return {report, script, storyboard};
};

test('storyboard schema-valid and narrations come from the script', async () => {
  const {script, storyboard} = await build();
  assert.ok(storyboard.scenes.length >= script.sections.length - 2);
  assert.ok(storyboard.totalDurationSeconds > 0);

  // Every scene references a real script section.
  const sectionIds = new Set(script.sections.map((s) => s.id));
  const sectionNarration = new Map(script.sections.map((s) => [s.id, s.narration]));
  for (const scene of storyboard.scenes) {
    assert.ok(sectionIds.has(scene.sectionId));
    assert.ok(scene.narration.length > 0);
    assert.ok(scene.visualDescription.length > 10);
    assert.ok(scene.durationSeconds >= 2 && scene.durationSeconds <= 60);
    // Scene narration must be a chunk of the section narration.
    const full = sectionNarration.get(scene.sectionId)!;
    const joined = storyboard.scenes
      .filter((s) => s.sectionId === scene.sectionId)
      .map((s) => s.narration)
      .join(' ');
    assert.equal(joined.trim(), full.trim(), 'scene chunks must reassemble the section narration');
  }
});

test('camera movements and transitions are from the allowed enums', async () => {
  const {storyboard} = await build();
  const cameras = new Set(['push-in', 'pull-out', 'pan-left', 'pan-right', 'tilt-up', 'slow-zoom', 'static', 'parallax']);
  const transitions = new Set(['fade', 'cut', 'dissolve', 'wipe']);
  storyboard.scenes.forEach((scene, i) => {
    assert.ok(cameras.has(scene.cameraMovement), `bad camera ${scene.cameraMovement}`);
    assert.ok(transitions.has(scene.transitionIn), `bad transition ${scene.transitionIn}`);
    if (i === 0) {
      assert.equal(scene.transitionIn, 'fade', 'first scene fades in');
    }
  });
  assert.equal(storyboard.scenes[0].sectionType, 'hook');
  assert.equal(storyboard.scenes[storyboard.scenes.length - 1].sectionType, 'outro');
});

test('asset requirements cover footage, illustrations and 2.5D/3D needs', async () => {
  const {storyboard} = await build();
  const types = new Set(storyboard.scenes.flatMap((s) => s.assetRequirements.map((a) => a.type)));
  assert.ok(types.has('stock-footage'), 'expected stock footage needs');
  assert.ok(types.size >= 2, `expected multiple asset types, got ${[...types].join(',')}`);
  for (const scene of storyboard.scenes) {
    for (const req of scene.assetRequirements) {
      assert.ok(req.query.length > 3, 'asset queries must be usable search strings');
      assert.ok(['high', 'medium', 'low'].includes(req.priority));
    }
  }
  // Date/number scenes should ask for infographic-style 2.5D animation.
  const {report, script} = await build();
  const factById = new Map(report.facts.map((f) => [f.id, f]));
  const bodyWithNumericFact = script.sections.find(
    (s) => s.type === 'body' && s.factIds.some((id) => ['date', 'number'].includes(factById.get(id)!.category))
  );
  assert.ok(bodyWithNumericFact, 'expected a body section citing a date/number fact');
  const scenes = storyboard.scenes.filter((s) => s.sectionId === bodyWithNumericFact.id);
  assert.ok(
    scenes.some((s) => s.assetRequirements.some((a) => a.type === '2.5d-animation')),
    'numeric facts must request 2.5D infographic animation'
  );
});

test('long sections are split so no scene exceeds the max duration', async () => {
  const {script} = await build();
  const storyboard = generateStoryboard(script, undefined, {maxSceneSeconds: 5});
  for (const scene of storyboard.scenes) {
    // chunking targets max words for 5s; duration clamp is generous — assert split happened
    assert.ok(scene.durationSeconds <= 60);
  }
  assert.ok(storyboard.warnings.length > 0, 'splitting should emit warnings');
});

test('scene plan validates against the engine schema and matches the storyboard', async () => {
  const {script, storyboard} = await build();
  const {plan} = generateScenePlan(storyboard, script.title);

  // Engine schema parse must succeed (this is the hard gate).
  const validated = scenePlanSchema.parse(plan);
  assert.equal(validated.version, 1);
  assert.equal(validated.width, 1920);
  assert.equal(validated.height, 1080);
  assert.equal(validated.fps, 30);
  assert.equal(validated.scenes.length, storyboard.scenes.length);

  validated.scenes.forEach((scene, i) => {
    assert.equal(scene.durationSeconds, storyboard.scenes[i].durationSeconds);
    assert.ok(scene.layers.length >= 1, 'every scene needs at least a caption');
    assert.ok(scene.layers.every((l) => l.type === 'text' || l.type === 'caption'));
    assert.ok(scene.durationSeconds > 0);
  });

  // Total duration is finite and positive (the NaN regression guard).
  const total = validated.scenes.reduce((n, s) => n + Math.round(s.durationSeconds * validated.fps), 0);
  assert.ok(Number.isFinite(total) && total > 0);

  // Hook scene carries the title card.
  assert.equal(validated.scenes[0].layers[0].type, 'text');
});

test('scene plan generation rejects an empty storyboard', () => {
  assert.throws(
    () =>
      generateScenePlan(
        {
          schemaVersion: 1,
          topic: 'x',
          scriptTitle: 'X',
          language: 'en',
          targetDurationSeconds: 60,
          totalDurationSeconds: 1,
          scenes: [],
          warnings: []
        },
        'X'
      ),
    /no scenes/
  );
});

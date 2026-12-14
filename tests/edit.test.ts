import {test} from 'node:test';
import assert from 'node:assert/strict';
import {mkdtempSync, rmSync, existsSync, writeFileSync, readFileSync} from 'node:fs';
import {tmpdir} from 'node:os';
import path from 'node:path';
import {
  directEdit,
  mapTransition,
  writeEditReport,
  NARRATION_PAD_SECONDS
} from '../studio/edit';
import {generateAudio} from '../studio/audio';
import {generateVisuals} from '../studio/visual';
import {acquireMedia} from '../studio/media';
import {generateStoryboard} from '../studio/storyboard';
import {generateScript} from '../studio/script';
import {generateScenePlan} from '../studio/sceneplan';
import {runResearch, FixtureSourceClient} from '../studio/research';
import {
  scenePlanSchema,
  computeSequenceLayout,
  getPlanDurationInFrames
} from '../apps/video-engine/src/schema/scenePlan';
import type {AudioManifest} from '../studio/audio/schema';

const sineWav = (seconds: number, freq = 240, amp = 0.7, sr = 22050): Buffer => {
  const n = Math.round(seconds * sr);
  const samples = new Int16Array(n);
  for (let i = 0; i < n; i++) {
    samples[i] = Math.round(Math.sin((2 * Math.PI * freq * i) / sr) * amp * 32767);
  }
  // reuse audio wav encoder via dynamic import is overkill — build minimal WAV
  const dataLength = n * 2;
  const buf = Buffer.alloc(44 + dataLength);
  buf.write('RIFF', 0);
  buf.writeUInt32LE(36 + dataLength, 4);
  buf.write('WAVE', 8);
  buf.write('fmt ', 12);
  buf.writeUInt32LE(16, 16);
  buf.writeUInt16LE(1, 20);
  buf.writeUInt16LE(1, 22);
  buf.writeUInt32LE(sr, 24);
  buf.writeUInt32LE(sr * 2, 28);
  buf.writeUInt16LE(2, 32);
  buf.writeUInt16LE(16, 34);
  buf.write('data', 36);
  buf.writeUInt32LE(dataLength, 40);
  for (let i = 0; i < n; i++) buf.writeInt16LE(samples[i], 44 + i * 2);
  return buf;
};

const buildFixture = async () => {
  const report = await runResearch({
    topic: 'Black hole',
    requestedLanguage: 'en',
    client: new FixtureSourceClient(path.join('tests', 'fixtures', 'sources')),
    now: () => '2026-12-14T00:00:00.000Z'
  });
  const script = generateScript(report, {language: 'en', targetDurationSeconds: 300});
  const storyboard = generateStoryboard(script, report);
  const plan = generateScenePlan(storyboard, script.title);
  return {report, script, storyboard, plan};
};

test('mapTransition maps storyboard transitions to engine kinds', () => {
  assert.deepEqual(mapTransition('cut'), {kind: 'cut', frames: 0});
  assert.deepEqual(mapTransition('wipe'), {kind: 'wipe', frames: 14});
  assert.equal(mapTransition('dissolve').kind, 'fade');
  assert.equal(mapTransition('fade').kind, 'fade');
});

test('computeSequenceLayout overlaps scenes and keeps total duration', () => {
  const scenes = [
    {id: 'a', durationSeconds: 10, transitionFrames: 12, transition: 'fade' as const, layers: []},
    {id: 'b', durationSeconds: 8, transitionFrames: 0, transition: 'cut' as const, layers: []},
    {id: 'c', durationSeconds: 6, transitionFrames: 14, transition: 'wipe' as const, layers: []}
  ];
  const plan = scenePlanSchema.parse({
    version: 1,
    title: 't',
    width: 1920,
    height: 1080,
    fps: 30,
    scenes
  });
  const layout = computeSequenceLayout(plan);
  assert.equal(layout.length, 3);

  // Total video length = sum of bodies (overlaps don't extend runtime).
  const totalBody = layout.reduce((sum, l) => sum + l.bodyFrames, 0);
  assert.equal(totalBody, getPlanDurationInFrames(plan));
  assert.equal(layout[0].from, 0);
  assert.equal(layout[1].from, layout[0].bodyFrames);

  // Scene 0's exit mirrors scene 1's enter (cut → no overlap).
  assert.equal(layout[0].exit.frames, layout[1].enter.frames);
  assert.equal(layout[0].exit.frames, 0);
  assert.equal(layout[0].sequenceFrames, layout[0].bodyFrames);

  // Scene 1 exits into scene 2's wipe (14 frames).
  assert.equal(layout[1].exit.frames, layout[2].enter.frames);
  assert.equal(layout[1].exit.frames, 14);
  assert.equal(layout[1].sequenceFrames, layout[1].bodyFrames + 14);

  // Last scene has no exit tail.
  assert.equal(layout[2].exit.frames, 0);
  assert.equal(layout[2].sequenceFrames, layout[2].bodyFrames);

  // Cut scenes never animate.
  assert.equal(layout[1].enter.frames, 0);
});

test('Phase 1 sample plan still lays out with the new transition engine', () => {
  const sample = JSON.parse(
    readFileSync('apps/video-engine/src/sample-props.json', 'utf8')
  ) as {plan: unknown};
  const plan = scenePlanSchema.parse(sample.plan);
  const layout = computeSequenceLayout(plan);
  assert.equal(layout.length, plan.scenes.length);
  const total = layout.reduce((sum, l) => sum + l.bodyFrames, 0);
  assert.equal(total, getPlanDurationInFrames(plan));
});

test('directEdit paces to narration, maps transitions and re-slices music', async () => {
  const dir = mkdtempSync(path.join(tmpdir(), 'edit-'));
  try {
    const {storyboard, plan} = await buildFixture();
    const audioDir = path.join(dir, 'audio');
    // Fake TTS: narration longer than scenes → extension path.
    const {manifest: audioManifest, plan: planWithAudio} = await generateAudio({
      storyboard,
      language: 'en',
      outDir: audioDir,
      projectId: 'test-project',
      plan,
      now: () => '2026-12-14T00:00:00.000Z',
      tts: async (_t, _l, outWav) => {
        writeFileSync(outWav, sineWav(30));
        return {engine: 'fake-tts', voice: 'v', attempts: []};
      }
    });

    const {plan: finalPlan, report} = await directEdit({
      storyboard,
      plan: planWithAudio,
      audioManifest,
      projectId: 'test-project',
      audioDir,
      visualDir: path.join(dir, 'visuals'),
      publicDir: dir,
      now: () => '2026-12-14T00:00:00.000Z'
    });

    const parsed = scenePlanSchema.parse(finalPlan.plan);
    assert.equal(report.scenes.length, storyboard.scenes.length);
    assert.ok(Math.abs(report.totalDurationSeconds - parsed.scenes.reduce((s, x) => s + x.durationSeconds, 0)) < 0.01);

    for (let i = 0; i < report.scenes.length; i++) {
      const decision = report.scenes[i];
      const scene = storyboard.scenes[i];
      const planScene = parsed.scenes.find((s) => s.id === scene.id);
      assert.ok(planScene);

      // 30s narration + pad → scene must have been extended and synced.
      assert.equal(decision.reason, 'narration-extend');
      assert.ok(decision.durationAfter >= 30 + NARRATION_PAD_SECONDS - 0.01);
      assert.equal(decision.narrationSynced, true);
      assert.ok(planScene.durationSeconds >= 30);

      // Transition mapped from the storyboard.
      const expected = mapTransition(scene.transitionIn);
      assert.equal(planScene.transition, expected.kind);
      assert.equal(planScene.transitionFrames, expected.frames);
      assert.equal(decision.transition, expected.kind);

      // Music re-sliced to the FINAL duration (beds never drift).
      const musicLayer = planScene.layers.find((l) => l.type === 'audio' && l.id.endsWith('-music'));
      assert.ok(musicLayer && musicLayer.type === 'audio');
      const musicPath = path.join(audioDir, musicLayer.src);
      const wav = readFileSync(musicPath);
      // dataSize / byteRate = seconds (byteRate at offset 28).
      const duration = wav.readUInt32LE(40) / wav.readUInt32LE(28);
      assert.ok(
        Math.abs(duration - planScene.durationSeconds) < 0.05,
        `music ${duration}s vs scene ${planScene.durationSeconds}s`
      );
      // Ducking keys match the new duration.
      const lastKey = musicLayer.volumeKeys[musicLayer.volumeKeys.length - 1];
      assert.ok(Math.abs(lastKey.at - planScene.durationSeconds) < 0.01);
    }

    // Report writes cleanly (traceability artifact).
    const reportPath = path.join(dir, 'edit-report.json');
    writeEditReport(report, reportPath);
    assert.ok(existsSync(reportPath));
  } finally {
    rmSync(dir, {recursive: true, force: true});
  }
});

test('directEdit trims dead air (pacing-trim) and varies video trims', async () => {
  const dir = mkdtempSync(path.join(tmpdir(), 'edit-trim-'));
  try {
    const {storyboard, plan} = await buildFixture();
    const audioDir = path.join(dir, 'audio');
    const {manifest: audioManifest, plan: planWithAudio} = await generateAudio({
      storyboard,
      language: 'en',
      outDir: audioDir,
      projectId: 'test-project',
      plan,
      now: () => '2026-12-14T00:00:00.000Z',
      // Short narration → any padded-long scene must be tightened.
      tts: async (_t, _l, outWav) => {
        writeFileSync(outWav, sineWav(2));
        return {engine: 'fake-tts', voice: 'v', attempts: []};
      },
      withMusic: false
    });

    // Inflate scene 1 duration (dead air) and give it a stock video layer
    // (as the visual stage would) so footage trimming applies.
    const inflated = {
      ...planWithAudio.plan,
      scenes: planWithAudio.plan.scenes.map((s, i) =>
        i === 1
          ? {
              ...s,
              durationSeconds: s.durationSeconds + 12,
              layers: [
                ...s.layers,
                {id: 'scene-video', type: 'video' as const, src: 'v.webm', from: 0}
              ]
            }
          : s
      )
    };

    // Media manifest: scene 1 has a long stock video → trim offset applied.
    const mediaManifest = {
      schemaVersion: 1,
      projectId: 'test-project',
      generatedAt: '2026-12-14T00:00:00.000Z',
      scenes: [
        {
          sceneId: storyboard.scenes[1].id,
          queries: ['q'],
          assets: [
            {
              id: 'vid-1',
              source: 'wikimedia',
              sourceUrl: 'https://commons.wikimedia.org/wiki/File:v',
              downloadUrl: 'https://upload.wikimedia.org/v.webm',
              title: 'Black hole timelapse',
              description: '',
              tags: ['black hole'],
              mediaType: 'video',
              mime: 'video/webm',
              license: {name: 'CC BY 4.0', url: 'https://creativecommons.org/licenses/by/4.0', attributionRequired: true},
              author: 'A',
              matchedQuery: 'black hole',
              sceneId: storyboard.scenes[1].id,
              localPath: path.join(dir, 'v.webm'),
              bytes: 1000,
              downloadedAt: '2026-12-14T00:00:00.000Z',
              relevanceScore: 0.9,
              extension: 'webm',
              durationSeconds: 60
            }
          ],
          rejected: [],
          warnings: []
        }
      ],
      warnings: []
    } as never;

    const {plan: finalPlan, report} = await directEdit({
      storyboard,
      plan: {plan: inflated} as never,
      audioManifest: audioManifest as AudioManifest,
      mediaManifest,
      projectId: 'test-project',
      audioDir,
      visualDir: path.join(dir, 'visuals'),
      publicDir: dir,
      now: () => '2026-12-14T00:00:00.000Z'
    });

    const trimDecision = report.scenes[1];
    assert.equal(trimDecision.reason, 'pacing-trim');
    assert.ok(trimDecision.durationAfter < trimDecision.durationBefore);

    // Video trim: scene index 1 → offset 2.5s into the 60s clip (variety).
    const planScene1 = finalPlan.plan.scenes[1];
    const videoLayer = planScene1.layers.find((l) => l.type === 'video');
    assert.ok(videoLayer && videoLayer.type === 'video');
    assert.equal(trimDecision.trimBefore, 2.5);
    assert.equal(videoLayer.trimBefore, 2.5);

    // Other scenes: 2s narration — durations tightened or kept, always synced.
    const others = report.scenes.filter((d, i) => i !== 1);
    for (const d of others) {
      assert.ok(
        d.reason === 'kept' || d.reason === 'pacing-trim',
        `unexpected reason ${d.reason}`
      );
      assert.ok(d.durationAfter >= 2 + NARRATION_PAD_SECONDS - 0.01);
      assert.equal(d.narrationSynced, true);
    }
    scenePlanSchema.parse(finalPlan.plan);
  } finally {
    rmSync(dir, {recursive: true, force: true});
  }
});

test('directEdit fills missing visuals so no scene is text-only', async () => {
  const dir = mkdtempSync(path.join(tmpdir(), 'edit-fill-'));
  try {
    const {storyboard, plan} = await buildFixture();
    const audioDir = path.join(dir, 'audio');
    const publicDir = path.join(dir, 'assets');
    const {manifest: audioManifest, plan: planWithAudio} = await generateAudio({
      storyboard,
      language: 'en',
      outDir: audioDir,
      projectId: 'test-project',
      plan,
      now: () => '2026-12-14T00:00:00.000Z',
      tts: async (_t, _l, outWav) => {
        writeFileSync(outWav, sineWav(5));
        return {engine: 'fake-tts', voice: 'v', attempts: []};
      },
      withMusic: false,
      withSfx: false
    });

    // Base plan from generateScenePlan has NO image/video layers at all.
    const {plan: finalPlan, report} = await directEdit({
      storyboard,
      plan: planWithAudio,
      audioManifest,
      projectId: 'test-project',
      audioDir,
      visualDir: path.join(publicDir, 'visuals'),
      publicDir,
      now: () => '2026-12-14T00:00:00.000Z'
    });

    const parsed = scenePlanSchema.parse(finalPlan.plan);
    for (const scene of parsed.scenes) {
      const hasVisual = scene.layers.some((l) => l.type === 'image' || l.type === 'video');
      assert.ok(hasVisual, `scene ${scene.id} must have a visual layer`);
      const fill = scene.layers.find((l) => l.id.endsWith('-fill-visual'));
      assert.ok(fill && fill.type === 'image');
      // src must be public-dir-relative for staticFile().
      assert.ok(!path.isAbsolute(fill.src), `src must be relative: ${fill.src}`);
      assert.ok(existsSync(path.join(publicDir, fill.src)), 'fill illustration rendered');
    }
    assert.ok(report.scenes.every((d) => d.filledMissingVisual));
    assert.ok(report.warnings.some((w) => w.includes('generated illustration')));
  } finally {
    rmSync(dir, {recursive: true, force: true});
  }
});

test('offline pipeline chain: media → visual → audio → edit validates end to end', async () => {
  const dir = mkdtempSync(path.join(tmpdir(), 'edit-e2e-'));
  try {
    const {report, storyboard, plan} = await buildFixture();
    const assetsDir = path.join(dir, 'assets');

    const mediaManifest = await acquireMedia({
      storyboard,
      topic: 'Black hole',
      projectId: 'test-project',
      assetsDir,
      fetchFn: async () => new Response('offline', {status: 503}),
      requestDelayMs: 0,
      now: () => '2026-12-14T00:00:00.000Z'
    });

    const {manifest: visualManifest, plan: planWithVisuals} = await generateVisuals({
      storyboard,
      plan,
      mediaManifest,
      outDir: path.join(dir, 'visuals'),
      projectId: 'test-project',
      facts: report.facts,
      now: () => '2026-12-14T00:00:00.000Z'
    });

    const {manifest: audioManifest, plan: planWithAudio} = await generateAudio({
      storyboard,
      language: 'en',
      outDir: assetsDir,
      projectId: 'test-project',
      plan: planWithVisuals,
      now: () => '2026-12-14T00:00:00.000Z',
      tts: async (_t, _l, outWav) => {
        writeFileSync(outWav, sineWav(6));
        return {engine: 'fake-tts', voice: 'v', attempts: []};
      }
    });

    const {plan: finalPlan, report: editReport} = await directEdit({
      storyboard,
      plan: planWithAudio,
      audioManifest,
      mediaManifest,
      projectId: 'test-project',
      audioDir: assetsDir,
      visualDir: path.join(assetsDir, 'visuals'),
      publicDir: assetsDir,
      now: () => '2026-12-14T00:00:00.000Z'
    });

    // Final plan validates and lays out for rendering.
    const parsed = scenePlanSchema.parse(finalPlan.plan);
    const layout = computeSequenceLayout(parsed);
    assert.equal(layout.length, storyboard.scenes.length);
    for (const scene of parsed.scenes) {
      const types = new Set(scene.layers.map((l) => l.type));
      assert.ok(types.has('image') || types.has('video'), 'visual present');
      assert.ok(types.has('audio'), 'audio present');
      assert.ok(types.has('caption'), 'caption present');
    }
    // Traceability: every stage recorded scenes for the same storyboard.
    assert.equal(mediaManifest.scenes.length, storyboard.scenes.length);
    assert.equal(visualManifest.scenes.length, storyboard.scenes.length);
    assert.equal(audioManifest.scenes.length, storyboard.scenes.length);
    assert.equal(editReport.scenes.length, storyboard.scenes.length);
  } finally {
    rmSync(dir, {recursive: true, force: true});
  }
});

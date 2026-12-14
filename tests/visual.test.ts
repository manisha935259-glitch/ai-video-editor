import {test} from 'node:test';
import assert from 'node:assert/strict';
import {mkdtempSync, rmSync, existsSync, readFileSync} from 'node:fs';
import {tmpdir} from 'node:os';
import path from 'node:path';
import {mulberry32, seedFrom, starfieldSvg, illustrationSvg, chartSvg, styleFor} from '../studio/visual';
import {renderSvgPng} from '../studio/visual/render';
import {groundedNumbers, generateVisuals} from '../studio/visual';
import {acquireMedia} from '../studio/media';
import {generateStoryboard} from '../studio/storyboard';
import {generateScript} from '../studio/script';
import {generateScenePlan} from '../studio/sceneplan';
import {runResearch, FixtureSourceClient} from '../studio/research';
import {scenePlanSchema} from '../apps/video-engine/src/schema/scenePlan';

test('seeded PRNG is deterministic', () => {
  const a = mulberry32(42);
  const b = mulberry32(42);
  assert.equal(a(), b());
  assert.equal(seedFrom('scene-01'), seedFrom('scene-01'));
  assert.notEqual(seedFrom('scene-01'), seedFrom('scene-02'));
});

test('SVG builders produce well-formed SVG with expected content', () => {
  const svg = starfieldSvg({width: 640, height: 360}, 7);
  assert.match(svg, /<svg xmlns/);
  assert.match(svg, /<circle/); // stars
  const ill = illustrationSvg({width: 640, height: 360}, 7, 'horizon', 'Event horizon');
  assert.match(ill, /Event horizon/);
  assert.ok(!ill.includes('<script'));
  const chart = chartSvg({width: 640, height: 360}, 'Speed', [{label: 'a', value: 3, display: '3x'}], 1);
  assert.match(chart, /Speed/);
  assert.match(chart, /3x/);
});

test('styleFor picks diagram style from scene text', () => {
  assert.equal(styleFor('accretion disk orbiting spin', 1), 'orbit');
  assert.equal(styleFor('event horizon gravity collapse', 1), 'horizon');
  assert.equal(styleFor('light wave frequency radiation', 1), 'waves');
});

test('renderSvgPng writes a real PNG of the requested size', async () => {
  const dir = mkdtempSync(path.join(tmpdir(), 'visual-'));
  try {
    const svg = starfieldSvg({width: 320, height: 180}, 3);
    const out = path.join(dir, 'test.png');
    const result = await renderSvgPng(svg, out, {width: 320, height: 180});
    assert.ok(existsSync(result.path));
    const sharp = (await import('sharp')).default;
    const meta = await sharp(readFileSync(result.path)).metadata();
    assert.equal(meta.width, 320);
    assert.equal(meta.height, 180);
    assert.equal(meta.format, 'png');
    assert.ok(result.bytes > 500, 'PNG must contain real pixel data');
  } finally {
    rmSync(dir, {recursive: true, force: true});
  }
});

test('groundedNumbers only uses numbers actually spoken in the scene', () => {
  const facts = [
    {text: 'The black hole has a mass of 4 million suns.'},
    {text: 'It spins at 1000 km per second.'},
    {text: 'Unrelated fact about 99 apples.'}
  ];
  const narration = 'A mass of 4 million suns sits at the centre.';
  const nums = groundedNumbers(narration, facts);
  assert.ok(nums.length >= 1);
  assert.ok(
    nums.every((n) => narration.toLowerCase().includes(n.display.toLowerCase().split(/\s+/)[0])),
    'every number must be grounded in the narration'
  );
  assert.ok(!nums.some((n) => n.display.startsWith('99')), 'unspoken numbers excluded');
});

const buildPipelineFixture = async () => {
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

test('generateVisuals produces real PNGs and a valid upgraded plan (offline)', async () => {
  const dir = mkdtempSync(path.join(tmpdir(), 'visual-gen-'));
  try {
    const {report, storyboard, plan} = await buildPipelineFixture();
    // Media manifest with zero assets (offline) → every scene must fall back
    // to a generated illustration; nothing blank, plan stays valid.
    const mediaManifest = await acquireMedia({
      storyboard,
      topic: 'Black hole',
      projectId: 'test-project',
      assetsDir: path.join(dir, 'assets'),
      fetchFn: async () => new Response('offline', {status: 503}),
      requestDelayMs: 0,
      now: () => '2026-12-14T00:00:00.000Z'
    });

    const {manifest, plan: newPlan} = await generateVisuals({
      storyboard,
      plan,
      mediaManifest,
      outDir: path.join(dir, 'visuals'),
      projectId: 'test-project',
      facts: report.facts,
      now: () => '2026-12-14T00:00:00.000Z'
    });

    // Manifest shape + traceability.
    assert.equal(manifest.schemaVersion, 1);
    assert.equal(manifest.scenes.length, storyboard.scenes.length);
    for (const scene of manifest.scenes) {
      assert.ok(scene.visuals.length >= 1, `scene ${scene.sceneId} must have visuals`);
      for (const v of scene.visuals) {
        assert.ok(existsSync(v.path), `visual file must exist: ${v.path}`);
        assert.ok(v.layerId.length > 0);
        const buf = readFileSync(v.path);
        assert.deepEqual([...buf.subarray(0, 4)], [0x89, 0x50, 0x4e, 0x47], 'must be a real PNG');
      }
    }

    // Updated plan still passes the engine's hard gate.
    const parsed = scenePlanSchema.parse(newPlan.plan);
    assert.equal(parsed.scenes.length, storyboard.scenes.length);
    for (const scene of parsed.scenes) {
      const imageOrVideo = scene.layers.filter((l) => l.type === 'image' || l.type === 'video');
      assert.ok(imageOrVideo.length >= 1, `scene ${scene.id} must have at least one visual layer`);
      // Text/caption layers gained entrance animations.
      const caption = scene.layers.find((l) => l.type === 'caption');
      assert.ok(caption && caption.animation === 'fade-in', 'caption animates');
      for (const layer of imageOrVideo) {
        if (layer.type === 'image') {
          assert.ok(layer.src.length > 0);
        }
      }
    }
  } finally {
    rmSync(dir, {recursive: true, force: true});
  }
});

test('generateVisuals places stock media when the manifest has it', async () => {
  const dir = mkdtempSync(path.join(tmpdir(), 'visual-stock-'));
  try {
    const {report, storyboard, plan} = await buildPipelineFixture();
    const scene0 = storyboard.scenes[0].id;
    const fakeAssetDir = path.join(dir, 'assets');
    const mediaManifest = {
      schemaVersion: 1,
      projectId: 'test-project',
      generatedAt: '2026-12-14T00:00:00.000Z',
      scenes: [
        {
          sceneId: scene0,
          queries: ['q'],
          assets: [
            {
              id: 'stock-1',
              source: 'wikimedia',
              sourceUrl: 'https://commons.wikimedia.org/wiki/File:x',
              downloadUrl: 'https://upload.wikimedia.org/x.jpg',
              title: 'Black hole',
              description: '',
              tags: [],
              mediaType: 'image',
              mime: 'image/jpeg',
              license: {name: 'CC BY 4.0', url: 'https://creativecommons.org/licenses/by/4.0', attributionRequired: true},
              author: 'A',
              matchedQuery: 'black hole',
              sceneId: scene0,
              localPath: path.join(fakeAssetDir, 'stock-1.jpg'),
              bytes: 100,
              downloadedAt: '2026-12-14T00:00:00.000Z',
              relevanceScore: 0.9,
              extension: 'jpg'
            }
          ],
          rejected: [],
          warnings: []
        }
      ],
      warnings: []
    } as never;

    const {manifest} = await generateVisuals({
      storyboard,
      plan,
      mediaManifest,
      outDir: path.join(dir, 'visuals'),
      projectId: 'test-project',
      facts: report.facts,
      now: () => '2026-12-14T00:00:00.000Z'
    });

    const sceneRec = manifest.scenes.find((s) => s.sceneId === scene0);
    assert.ok(sceneRec);
    const kinds = sceneRec.visuals.map((v) => v.kind);
    if (storyboard.scenes[0].cameraMovement === 'parallax') {
      assert.ok(kinds.includes('parallax-far') || kinds.includes('stock-image'));
    } else {
      assert.ok(kinds.includes('stock-image'), `stock image placed, got ${kinds.join(',')}`);
    }
  } finally {
    rmSync(dir, {recursive: true, force: true});
  }
});

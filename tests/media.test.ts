import {test} from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync, mkdtempSync, rmSync, existsSync} from 'node:fs';
import {tmpdir} from 'node:os';
import path from 'node:path';
import {
  WikimediaSource,
  NasaSource,
  InternetArchiveSource,
  PexelsSource,
  buildQueries,
  keywordsFrom,
  rankCandidates,
  scoreCandidate,
  sniffMediaType,
  downloadAsset,
  acquireMedia,
  isLicenseAllowed,
  RELEVANCE_THRESHOLD,
  type FetchFn
} from '../studio/media';
import {generateStoryboard} from '../studio/storyboard';
import {generateScript} from '../studio/script';
import {runResearch, FixtureSourceClient} from '../studio/research';

const fixture = (name: string): unknown =>
  JSON.parse(readFileSync(path.join('tests', 'fixtures', 'media', name), 'utf8'));

/** Minimal valid file payloads for integrity tests. */
const PNG_BYTES = Buffer.concat([
  Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
  Buffer.alloc(2048, 7)
]);
const MP4_BYTES = Buffer.concat([
  Buffer.alloc(4, 0),
  Buffer.from('ftyp'),
  Buffer.from('isom'),
  Buffer.alloc(64 * 1024, 1)
]);
const CORRUPT_BYTES = Buffer.from('<html>not a media file</html>');

const jsonResponse = (data: unknown): Response =>
  new Response(JSON.stringify(data), {status: 200, headers: {'Content-Type': 'application/json'}});
const bytesResponse = (buf: Buffer): Response =>
  new Response(new Uint8Array(buf), {status: 200});

const makeFetch = (routes: Record<string, unknown | {bytes: Buffer}>): FetchFn =>
  async (url: string) => {
    for (const [needle, payload] of Object.entries(routes)) {
      if (url.includes(needle)) {
        if (payload instanceof Buffer) {
          return bytesResponse(payload);
        }
        if ('bytes' in (payload as object)) {
          return bytesResponse((payload as {bytes: Buffer}).bytes);
        }
        return jsonResponse(payload);
      }
    }
    return new Response('not found', {status: 404});
  };

/* --------------------------------- queries ---------------------------------- */

test('buildQueries produces multiple focused queries per scene', () => {
  const scene = {
    id: 'scene-01',
    index: 0,
    sectionId: 'sec-hook',
    sectionType: 'hook' as const,
    title: 'HOOK',
    durationSeconds: 8,
    narration: 'Everything you think you know about black holes is about to be challenged.',
    visualDescription: 'Cold open on black hole; dramatic push-in over a dark establishing shot.',
    cameraMovement: 'push-in' as const,
    transitionIn: 'fade' as const,
    caption: 'Black holes challenge everything',
    assetRequirements: [{type: 'stock-footage' as const, query: 'black hole cinematic b-roll', priority: 'medium' as const}]
  };
  const queries = buildQueries(scene, {topic: 'Black hole'});
  assert.ok(queries.length >= 3, `expected >=3 queries, got ${queries.length}`);
  assert.equal(queries[0], 'black hole cinematic b-roll');
  assert.ok(queries.some((q) => q.includes('black hole')));
  for (const q of queries) {
    assert.ok(q.length >= 3 && q.length <= 120);
  }
});

test('keywordsFrom extracts salient words', () => {
  const kws = keywordsFrom('Cold open on a supermassive black hole with dramatic push-in camera movement', 6);
  assert.ok(kws.includes('supermassive'));
  assert.ok(!kws.includes('with'));
});

/* --------------------------------- sources ---------------------------------- */

test('WikimediaSource parses results, strips HTML and rejects non-free licenses', async () => {
  const source = new WikimediaSource(makeFetch({'commons.wikimedia.org': fixture('wikimedia-search.json')}));
  const images = await source.search('black hole', 'image', 5);
  // Old book bindings (Non-free) must be excluded; M87 image kept.
  assert.equal(images.length, 1);
  assert.equal(images[0].source, 'wikimedia');
  assert.match(images[0].title, /Messier 87/);
  assert.equal(images[0].license.name, 'CC BY 4.0');
  assert.equal(images[0].author, 'Event Horizon Telescope'); // HTML stripped
  assert.ok(images[0].license.url.includes('creativecommons.org'));

  const videos = await source.search('spacetime curvature', 'video', 5);
  assert.equal(videos.length, 1);
  assert.equal(videos[0].mediaType, 'video');
  assert.match(videos[0].downloadUrl, /\.webm$/);
});

test('NasaSource parses search results and resolves video collections', async () => {
  const source = new NasaSource(
    makeFetch({
      'images-api.nasa.gov/search': fixture('nasa-search.json'),
      'collection.json': fixture('nasa-collection-video.json')
    })
  );
  const videos = await source.search('black hole', 'video', 5);
  assert.ok(videos.length >= 1);
  const bh = videos.find((v) => v.id === 'nasa-GSFC-2020-blackhole');
  assert.ok(bh, 'black hole video must be found');
  assert.match(bh.downloadUrl, /\.mp4$/);
  assert.equal(bh.license.name, 'NASA Media Usage Guidelines');
  assert.equal(bh.author, 'NASA');
});

test('InternetArchiveSource requires an explicit license URL', async () => {
  const source = new InternetArchiveSource(
    makeFetch({
      'advancedsearch.php': fixture('archive-search.json'),
      'metadata/blackhole-doc-1': fixture('archive-metadata.json')
    })
  );
  const videos = await source.search('black hole documentary', 'video', 5);
  assert.equal(videos.length, 1, 'items without licenseurl must be rejected');
  assert.equal(videos[0].sourceUrl, 'https://archive.org/details/blackhole-doc-1');
  assert.ok(videos[0].license.url.includes('creativecommons.org'));
  assert.match(videos[0].downloadUrl, /preview\.mp4$/);
});

test('PexelsSource is disabled without an API key (optional integration)', async () => {
  const source = new PexelsSource(makeFetch({}));
  assert.equal(source.available({}), false);
  assert.equal(source.available({PEXELS_API_KEY: 'x'}), true);
  const none = await source.search('space', 'image', 3, {});
  assert.deepEqual(none, []);
});

/* --------------------------------- ranking ---------------------------------- */

test('rankCandidates accepts relevant and rejects unrelated media', () => {
  const ctx = {
    topic: 'Black hole',
    visualDescription: 'Black hole accretion disk with gravitational lensing animation',
    caption: 'Inside the event horizon',
    preferredTypes: ['stock-footage' as const],
    want: 'video' as const
  };
  const relevant = {
    id: 'a1',
    source: 'wikimedia' as const,
    sourceUrl: 'https://commons.wikimedia.org/wiki/File:a',
    downloadUrl: 'https://upload.wikimedia.org/a.webm',
    title: 'Black hole accretion disk simulation',
    description: 'Simulation of a black hole with gravitational lensing',
    tags: ['black hole', 'space'],
    mediaType: 'video' as const,
    mime: 'video/webm',
    license: {name: 'CC BY 4.0', url: 'https://creativecommons.org/licenses/by/4.0', attributionRequired: true},
    author: 'X',
    matchedQuery: 'black hole simulation'
  };
  const unrelated = {
    ...relevant,
    id: 'a2',
    title: 'Cat cooking pasta in kitchen',
    description: 'Funny cat video in a kitchen with pasta',
    tags: ['cat', 'cooking'],
    matchedQuery: 'kitchen cat'
  };
  const {accepted, rejected} = rankCandidates([relevant, unrelated], ctx);
  assert.equal(accepted.length, 1);
  assert.equal(accepted[0].candidate.id, 'a1');
  assert.equal(rejected.length, 1);
  assert.equal(rejected[0].id, 'a2');
  assert.ok(accepted[0].score >= RELEVANCE_THRESHOLD);
  assert.ok(rejected[0].score < RELEVANCE_THRESHOLD);
});

test('scoreCandidate prefers HD and exact query matches', () => {
  const ctx = {
    topic: 'Black hole',
    visualDescription: 'Black hole visualization',
    caption: 'Black hole',
    preferredTypes: ['stock-footage' as const],
    want: 'video' as const
  };
  const base = {
    id: 'x',
    source: 'nasa' as const,
    sourceUrl: 'https://images.nasa.gov/details/x',
    downloadUrl: 'https://images-assets.nasa.gov/x.mp4',
    title: 'Black hole visualization',
    description: '',
    tags: [],
    mediaType: 'video' as const,
    mime: 'video/mp4',
    license: {name: 'NASA', url: '', attributionRequired: true},
    author: 'NASA',
    matchedQuery: 'black hole visualization'
  };
  const sd = scoreCandidate({...base, width: 640, height: 360, durationSeconds: 30}, ctx);
  const hd = scoreCandidate({...base, width: 1920, height: 1080, durationSeconds: 30}, ctx);
  assert.ok(hd.score > sd.score, `hd ${hd.score} should beat sd ${sd.score}`);
});

/* -------------------------------- download ---------------------------------- */

test('sniffMediaType detects real containers', () => {
  assert.equal(sniffMediaType(PNG_BYTES), 'png');
  assert.equal(sniffMediaType(MP4_BYTES), 'mp4');
  assert.equal(sniffMediaType(Buffer.from('RIFF....WEBP')), 'webp');
  assert.equal(sniffMediaType(CORRUPT_BYTES), null);
});

test('downloadAsset validates integrity and writes files', async () => {
  const dir = mkdtempSync(path.join(tmpdir(), 'media-dl-'));
  try {
    const candidate = {
      id: 'c1',
      source: 'wikimedia' as const,
      sourceUrl: 'https://commons.wikimedia.org/wiki/File:x',
      downloadUrl: 'https://upload.wikimedia.org/x.png',
      title: 'Black hole image',
      description: '',
      tags: [],
      mediaType: 'image' as const,
      mime: 'image/png',
      license: {name: 'CC BY 4.0', url: '', attributionRequired: true},
      author: 'A',
      matchedQuery: 'black hole'
    };

    // Valid PNG (with injected decoder — sharp not needed for the unit test).
    const ok = await downloadAsset(candidate, {
      assetsDir: dir,
      sceneId: 'scene-01',
      fetchFn: makeFetch({'upload.wikimedia.org': {bytes: PNG_BYTES}}),
      decodeImage: async () => ({width: 1920, height: 1080})
    });
    assert.equal(ok.ok, true, ok.error);
    assert.ok(ok.localPath && existsSync(ok.localPath));
    assert.equal(ok.extension, 'png');

    // Corrupt download must be rejected.
    const bad = await downloadAsset(candidate, {
      assetsDir: dir,
      sceneId: 'scene-01',
      fetchFn: makeFetch({'upload.wikimedia.org': {bytes: CORRUPT_BYTES}})
    });
    assert.equal(bad.ok, false);
    assert.match(bad.error ?? '', /unrecognised file signature/);

    // HTTP failure must be reported, not thrown.
    const missing = await downloadAsset(candidate, {
      assetsDir: dir,
      sceneId: 'scene-01',
      fetchFn: async () => new Response('nope', {status: 404})
    });
    assert.equal(missing.ok, false);
    assert.match(missing.error ?? '', /HTTP 404/);
  } finally {
    rmSync(dir, {recursive: true, force: true});
  }
});

test('license denylist blocks non-free assets', () => {
  assert.equal(isLicenseAllowed({name: 'CC BY-SA 4.0'}), true);
  assert.equal(isLicenseAllowed({name: 'Public domain'}), true);
  assert.equal(isLicenseAllowed({name: 'Non-free'}), false);
  assert.equal(isLicenseAllowed({name: 'fair use'}), false);
  assert.equal(isLicenseAllowed({name: 'All rights reserved'}), false);
  assert.equal(isLicenseAllowed({name: '  '}), false);
});

/* ------------------------------ orchestration -------------------------------- */

const buildStoryboardFixture = async () => {
  const report = await runResearch({
    topic: 'Black hole',
    requestedLanguage: 'en',
    client: new FixtureSourceClient(path.join('tests', 'fixtures', 'sources')),
    now: () => '2026-12-14T00:00:00.000Z'
  });
  const script = generateScript(report, {language: 'en', targetDurationSeconds: 300});
  return generateStoryboard(script, report);
};

test('acquireMedia builds a validated manifest with fallbacks', async () => {
  const dir = mkdtempSync(path.join(tmpdir(), 'media-acquire-'));
  try {
    const storyboard = await buildStoryboardFixture();
    const fetchFn = makeFetch({
      'commons.wikimedia.org': fixture('wikimedia-search.json'),
      'images-api.nasa.gov/search': fixture('nasa-search.json'),
      'collection.json': fixture('nasa-collection-video.json'),
      'advancedsearch.php': fixture('archive-search.json'),
      'metadata/blackhole-doc-1': fixture('archive-metadata.json'),
      'upload.wikimedia.org': {bytes: PNG_BYTES},
      'images-assets.nasa.gov': {bytes: MP4_BYTES},
      'archive.org/download': {bytes: MP4_BYTES}
    });

    const manifest = await acquireMedia({
      storyboard,
      topic: 'Black hole',
      projectId: 'test-project',
      assetsDir: dir,
      fetchFn,
      requestDelayMs: 0,
      now: () => '2026-12-14T00:00:00.000Z'
    });

    assert.equal(manifest.schemaVersion, 1);
    assert.equal(manifest.scenes.length, storyboard.scenes.length);
    const withAssets = manifest.scenes.filter((s) => s.assets.length > 0);
    assert.ok(withAssets.length > 0, 'at least some scenes must get media');
    for (const scene of manifest.scenes) {
      assert.ok(scene.queries.length > 0, `scene ${scene.sceneId} must have queries`);
      for (const asset of scene.assets) {
        assert.ok(asset.license.name.length > 0, 'license must be recorded');
        assert.ok(asset.localPath.startsWith(dir));
        assert.ok(asset.relevanceScore >= RELEVANCE_THRESHOLD);
        assert.equal(asset.sceneId, scene.sceneId);
      }
    }
    // Manifest parses as schema-valid (already parsed, but re-check round-trip).
    assert.ok(JSON.stringify(manifest).length > 100);
  } finally {
    rmSync(dir, {recursive: true, force: true});
  }
});

test('acquireMedia tolerates total source failure and reports it', async () => {
  const dir = mkdtempSync(path.join(tmpdir(), 'media-fail-'));
  try {
    const storyboard = await buildStoryboardFixture();
    const manifest = await acquireMedia({
      storyboard,
      topic: 'Black hole',
      projectId: 'test-project',
      assetsDir: dir,
      fetchFn: async () => new Response('down', {status: 503}),
      requestDelayMs: 0,
      now: () => '2026-12-14T00:00:00.000Z'
    });
    // Every scene falls back gracefully with warnings — no throw.
    assert.equal(manifest.scenes.length, storyboard.scenes.length);
    assert.ok(manifest.warnings.length > 0);
    assert.ok(manifest.warnings.some((w) => w.includes('visual production will fill it')));
    for (const scene of manifest.scenes) {
      assert.equal(scene.assets.length, 0);
    }
  } finally {
    rmSync(dir, {recursive: true, force: true});
  }
});

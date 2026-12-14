import {test} from 'node:test';
import assert from 'node:assert/strict';
import {mkdtempSync, rmSync, existsSync, writeFileSync, readFileSync} from 'node:fs';
import {tmpdir} from 'node:os';
import path from 'node:path';
import {
  encodeWav,
  parseWav,
  measureLevels,
  normalizePeak,
  sliceWav,
  wavDuration,
  generateAmbientTrack,
  generateWhoosh,
  generateRiser,
  generateImpact,
  voicePlan,
  synthesizeSpeech,
  generateAudio,
  type ExecFn
} from '../studio/audio';
import {generateStoryboard} from '../studio/storyboard';
import {generateScript} from '../studio/script';
import {generateScenePlan} from '../studio/sceneplan';
import {runResearch, FixtureSourceClient} from '../studio/research';
import {scenePlanSchema} from '../apps/video-engine/src/schema/scenePlan';

const SR = 22050;

const sineWav = (seconds: number, freq = 440, amp = 0.5, sr = SR): Buffer => {
  const n = Math.round(seconds * sr);
  const samples = new Int16Array(n);
  for (let i = 0; i < n; i++) {
    samples[i] = Math.round(Math.sin((2 * Math.PI * freq * i) / sr) * amp * 32767);
  }
  return encodeWav(samples, sr, 1);
};

/* --------------------------------- wav ---------------------------------- */

test('WAV encode/parse round-trips duration and levels', () => {
  const buf = sineWav(1.5, 440, 0.5);
  const info = parseWav(buf);
  assert.equal(info.sampleRate, SR);
  assert.equal(info.channels, 1);
  assert.ok(Math.abs(info.durationSeconds - 1.5) < 0.01);
  const levels = measureLevels(buf);
  assert.ok(levels.peak > 0.45 && levels.peak <= 0.51, `peak ${levels.peak}`);
  assert.ok(levels.rms > 0.2 && levels.rms < 0.45, `rms ${levels.rms}`);
});

test('normalizePeak scales to target and detects silence', () => {
  const loud = sineWav(0.5, 330, 0.9);
  const norm = normalizePeak(loud, 0.84);
  assert.equal(norm.applied, true);
  const levels = measureLevels(norm.buffer);
  assert.ok(Math.abs(levels.peak - 0.84) < 0.01, `peak ${levels.peak}`);

  const silence = encodeWav(new Int16Array(SR / 2), SR, 1);
  const silentNorm = normalizePeak(silence, 0.84);
  assert.equal(silentNorm.applied, false);
});

test('sliceWav is sample-accurate and pads beyond the source', () => {
  // 2s of 440Hz — slice 0.5s..1.0s must contain the same waveform phase.
  const buf = sineWav(2, 440, 0.8);
  const seg = sliceWav(buf, 0.5, 0.5);
  assert.ok(Math.abs(wavDuration(seg) - 0.5) < 0.01);
  const {samples} = (() => {
    const info = parseWav(seg);
    const count = Math.floor(info.dataLength / 2);
    const arr = new Int16Array(count);
    for (let i = 0; i < count; i++) arr[i] = seg.readInt16LE(info.dataOffset + i * 2);
    return {samples: arr};
  })();
  const expected = Math.round(Math.sin(2 * Math.PI * 440 * 0.5) * 0.8 * 32767);
  assert.ok(Math.abs(samples[0] - expected) <= 2, `first=${samples[0]} expected≈${expected}`);

  // Beyond the source → silence of requested length, no throw.
  const beyond = sliceWav(buf, 10, 1);
  assert.ok(Math.abs(wavDuration(beyond) - 1) < 0.01);
  assert.equal(measureLevels(beyond).peak, 0);
});

/* -------------------------------- music/sfx -------------------------------- */

test('ambient track is deterministic, correctly sized and non-silent', () => {
  const a = generateAmbientTrack({durationSeconds: 3, seed: 42});
  const b = generateAmbientTrack({durationSeconds: 3, seed: 42});
  assert.equal(a.length, b.length);
  assert.deepEqual(Array.from(a.slice(0, 500)), Array.from(b.slice(0, 500)));
  let peak = 0;
  for (let i = 0; i < a.length; i++) peak = Math.max(peak, Math.abs(a[i]));
  assert.ok(peak > 3000, `track peak ${peak}`);
  // Edge fade: first 1000 samples quieter than the middle.
  let edge = 0;
  for (let i = 0; i < 1000; i++) edge = Math.max(edge, Math.abs(a[i]));
  assert.ok(edge < peak * 0.6, 'track fades in at the edge');
});

test('SFX generators produce enveloped, non-silent buffers', () => {
  const whoosh = generateWhoosh(0.7, 5);
  assert.equal(whoosh.length, Math.round(0.7 * SR));
  const riser = generateRiser(1.6, 5);
  assert.equal(riser.length, Math.round(1.6 * SR));
  const impact = generateImpact(0.5, 5);
  assert.equal(impact.length, Math.round(0.5 * SR));
  for (const buf of [whoosh, riser, impact]) {
    let peak = 0;
    for (let i = 0; i < buf.length; i++) peak = Math.max(peak, Math.abs(buf[i]));
    assert.ok(peak > 1000, 'sfx audible');
    assert.ok(Math.abs(buf[buf.length - 1]) < 3000, 'ends quiet (no click at cut)');
  }
  // Whoosh/riser fade in; impact intentionally starts with a click transient.
  assert.ok(Math.abs(whoosh[0]) < 3000, 'whoosh starts quiet');
  assert.ok(Math.abs(riser[0]) < 3000, 'riser starts quiet');
});

/* ---------------------------------- tts ----------------------------------- */

test('voicePlan maps languages honestly', () => {
  const en = voicePlan('en');
  assert.equal(en.chain[0].engine, 'piper');
  assert.equal(en.chain[1].engine, 'espeak-ng');
  const hl = voicePlan('hinglish');
  assert.equal(hl.chain[0].engine, 'espeak-ng');
  assert.equal(hl.chain[0].voice, 'en-in', 'hinglish uses Indian English prosody first');
  const hi = voicePlan('hi');
  assert.equal(hi.chain[0].voice, 'hi');
});

test('synthesizeSpeech falls back down the chain and records attempts', async () => {
  const dir = mkdtempSync(path.join(tmpdir(), 'tts-'));
  try {
    // piper unavailable (no PIPER_MODEL) → espeak-ng fake succeeds.
    const espeakExec: ExecFn = async (cmd, args) => {
      if (cmd === 'espeak-ng') {
        const outIdx = args.indexOf('-w');
        writeFileSync(args[outIdx + 1], sineWav(1.2, 220, 0.6));
        return {status: 0, stderr: ''};
      }
      return {status: 127, stderr: 'not found'};
    };
    const out = path.join(dir, 'x.wav');
    const result = await synthesizeSpeech({
      text: 'Black holes bend light.',
      language: 'en',
      outWav: out,
      exec: espeakExec
    });
    assert.equal(result.engine, 'espeak-ng');
    assert.ok(existsSync(out));
    assert.ok(result.attempts.some((a) => a.engine === 'piper' && !a.ok), 'piper attempt recorded');

    // Everything fails → throws with attempt log, no silent silence.
    await assert.rejects(
      synthesizeSpeech({
        text: 'x',
        language: 'en',
        outWav: path.join(dir, 'y.wav'),
        exec: async () => ({status: 1, stderr: 'boom'})
      }),
      /TTS failed.*boom/
    );
  } finally {
    rmSync(dir, {recursive: true, force: true});
  }
});

/* ----------------------------- orchestration ------------------------------- */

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
  return {report, storyboard, plan};
};

test('generateAudio produces validated narration/music/sfx and audio layers', async () => {
  const dir = mkdtempSync(path.join(tmpdir(), 'audio-gen-'));
  try {
    const {storyboard, plan} = await buildPipelineFixture();
    const {manifest, plan: newPlan} = await generateAudio({
      storyboard,
      language: 'en',
      outDir: path.join(dir, 'audio'),
      projectId: 'test-project',
      plan,
      now: () => '2026-12-14T00:00:00.000Z',
      // Fake TTS: 2.5s sine per scene (fast, deterministic, no OS deps).
      tts: async (_text, _lang, outWav) => {
        writeFileSync(outWav, sineWav(2.5, 240, 0.7));
        return {engine: 'fake-tts', voice: 'test-voice', attempts: [{engine: 'fake-tts', voice: 'test-voice', ok: true}]};
      }
    });

    assert.equal(manifest.schemaVersion, 1);
    assert.equal(manifest.language, 'en');
    assert.deepEqual(manifest.enginesAvailable, ['fake-tts']);
    assert.equal(manifest.scenes.length, storyboard.scenes.length);

    const parsed = scenePlanSchema.parse(newPlan.plan);
    for (let i = 0; i < manifest.scenes.length; i++) {
      const rec = manifest.scenes[i];
      const scene = storyboard.scenes[i];
      assert.ok(existsSync(rec.narration.path), 'narration file exists');
      assert.ok(Math.abs(rec.narration.durationSeconds - 2.5) < 0.05);
      assert.ok(rec.narration.words > 0);
      assert.ok(rec.narration.wpm > 0);
      assert.ok(rec.narration.peak >= 0.69 && rec.narration.peak <= 0.75, `peak ${rec.narration.peak}`);
      assert.ok(rec.music, 'music recorded');
      assert.ok(existsSync(rec.music.path));
      assert.ok(
        Math.abs(rec.music.durationSeconds - scene.durationSeconds) < 0.05,
        'music covers the scene exactly'
      );
      assert.ok(rec.sfx && existsSync(rec.sfx.path));

      const planScene = parsed.scenes.find((s) => s.id === scene.id);
      assert.ok(planScene);
      const audios = planScene.layers.filter((l) => l.type === 'audio');
      const ids = audios.map((l) => l.id);
      assert.ok(ids.includes(`${scene.id}-narration`));
      assert.ok(ids.includes(`${scene.id}-music`));
      assert.ok(ids.includes(`${scene.id}-sfx`));
      const music = audios.find((l) => l.id === `${scene.id}-music`);
      if (music && music.type === 'audio') {
        assert.ok(music.volumeKeys.length >= 2, 'ducking automation present');
        assert.ok(music.fadeIn > 0 && music.fadeOut > 0);
      }
      // Files referenced by the plan exist in the audio dir.
      for (const l of audios) {
        if (l.type === 'audio') {
          assert.ok(existsSync(path.join(dir, 'audio', l.src)), `missing ${l.src}`);
        }
      }
    }
  } finally {
    rmSync(dir, {recursive: true, force: true});
  }
});

test('generateAudio records a warning when narration outlasts the scene', async () => {
  const dir = mkdtempSync(path.join(tmpdir(), 'audio-long-'));
  try {
    const {storyboard, plan} = await buildPipelineFixture();
    const {manifest} = await generateAudio({
      storyboard,
      language: 'en',
      outDir: path.join(dir, 'audio'),
      projectId: 'test-project',
      plan,
      now: () => '2026-12-14T00:00:00.000Z',
      // 60s narration vs short scenes → every scene must warn.
      tts: async (_t, _l, outWav) => {
        writeFileSync(outWav, sineWav(60, 200, 0.7));
        return {engine: 'fake-tts', voice: 'v', attempts: []};
      },
      withMusic: false,
      withSfx: false
    });
    assert.ok(manifest.warnings.some((w) => w.includes('exceeds scene')));
    assert.equal(manifest.scenes[0].music, undefined);
    assert.equal(manifest.scenes[0].sfx, undefined);
  } finally {
    rmSync(dir, {recursive: true, force: true});
  }
});

test('generateAudio fails loudly when TTS is unavailable (never fakes narration)', async () => {
  const dir = mkdtempSync(path.join(tmpdir(), 'audio-fail-'));
  try {
    const {storyboard, plan} = await buildPipelineFixture();
    await assert.rejects(
      generateAudio({
        storyboard,
        language: 'en',
        outDir: path.join(dir, 'audio'),
        projectId: 'test-project',
        plan,
        tts: async () => {
          throw new Error('TTS failed for language=en — espeak-ng/nope: exit 1');
        }
      }),
      /narration failed/
    );
  } finally {
    rmSync(dir, {recursive: true, force: true});
  }
});

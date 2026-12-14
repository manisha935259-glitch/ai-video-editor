import {test} from 'node:test';
import assert from 'node:assert/strict';
import {mkdtempSync, rmSync, writeFileSync, mkdirSync} from 'node:fs';
import {tmpdir} from 'node:os';
import path from 'node:path';
import {
  runQc,
  checkPlan,
  checkProbe,
  checkAudioLevels,
  checkFrames,
  scaleAudioGains,
  parseVolumeDetect,
  parseBlackDetect,
  parseFreezeDetect,
  type ExecFn,
  type QcContext
} from '../studio/qc';
import {scenePlanSchema} from '../apps/video-engine/src/schema/scenePlan';

const GOOD_PROBE = {
  format: {format_name: 'mov,mp4,m4a,3gp,3g2,mj2', duration: '60.0', size: '10485760', bit_rate: '1400000'},
  streams: [
    {
      codec_type: 'video',
      codec_name: 'h264',
      pix_fmt: 'yuv420p',
      width: 1920,
      height: 1080,
      r_frame_rate: '30/1',
      avg_frame_rate: '30/1',
      duration: '60.0'
    },
    {
      codec_type: 'audio',
      codec_name: 'aac',
      sample_rate: '48000',
      channels: 2,
      duration: '60.0'
    }
  ]
};

const makePlan = () =>
  scenePlanSchema.parse({
    version: 1,
    title: 'Black holes',
    width: 1920,
    height: 1080,
    fps: 30,
    scenes: [
      {
        id: 'scene-01',
        durationSeconds: 10,
        transitionFrames: 12,
        transition: 'fade',
        layers: [
          {id: 'v', type: 'image', src: 'scene-01.png', from: 0},
          {id: 'c', type: 'caption', text: 'Black holes', from: 0},
          {id: 'scene-01-narration', type: 'audio', src: 'scene-01-narration.wav', from: 0}
        ]
      },
      {
        id: 'scene-02',
        durationSeconds: 10,
        transitionFrames: 12,
        transition: 'fade',
        layers: [
          {id: 'v2', type: 'image', src: 'scene-02.png', from: 0},
          {id: 'c2', type: 'caption', text: 'Event horizon', from: 0},
          {id: 'scene-02-narration', type: 'audio', src: 'scene-02-narration.wav', from: 0}
        ]
      }
    ]
  });

const makeCtx = (dir: string): QcContext => {
  // Touch referenced assets so plan checks pass.
  mkdirSync(dir, {recursive: true});
  for (const f of ['scene-01.png', 'scene-02.png', 'scene-01-narration.wav', 'scene-02-narration.wav']) {
    writeFileSync(path.join(dir, f), 'x');
  }
  return {plan: makePlan(), publicDir: dir, expectedDurationSeconds: 20};
};

/* ------------------------------ parsers ------------------------------ */

test('volumedetect/blackdetect/freezedetect parsers', () => {
  const vol = parseVolumeDetect(
    '[Parsed_volumedetect_0 @ 0x1] mean_volume: -18.5 dB\n[Parsed_volumedetect_0 @ 0x1] max_volume: -1.2 dB\n'
  );
  assert.deepEqual(vol, {meanVolumeDb: -18.5, maxVolumeDb: -1.2});
  assert.equal(parseVolumeDetect('nothing here'), null);

  const black = parseBlackDetect(
    '[Parsed_blackdetect_0] black_start:0 black_end:1.2\n[Parsed_blackdetect_0] black_start:30.5 black_end:31.0\n'
  );
  assert.deepEqual(black, [
    {start: 0, end: 1.2},
    {start: 30.5, end: 31}
  ]);

  const freeze = parseFreezeDetect(
    '[Parsed_freezedetect_0] freeze_start: 10.0\n[Parsed_freezedetect_0] freeze_end: 15.5\n'
  );
  assert.deepEqual(freeze, [{start: 10, end: 15.5}]);
});

/* ------------------------------ plan checks ------------------------------ */

test('checkPlan validates structure, assets and licences', () => {
  const dir = mkdtempSync(path.join(tmpdir(), 'qc-plan-'));
  try {
    const ctx = makeCtx(dir);
    const findings = checkPlan(ctx);
    assert.deepEqual(findings, [], `unexpected findings: ${JSON.stringify(findings)}`);

    // Missing file → error.
    rmSync(path.join(dir, 'scene-01.png'));
    const withMissing = checkPlan(ctx);
    assert.ok(withMissing.some((f) => f.id.startsWith('missing-file-') && f.severity === 'error'));

    // Missing caption → error.
    const noCaption = makePlan();
    noCaption.scenes[0].layers = noCaption.scenes[0].layers.filter((l) => l.type !== 'caption');
    const f2 = checkPlan({...ctx, plan: noCaption});
    assert.ok(f2.some((f) => f.id === 'plan-caption-scene-01' && f.severity === 'error'));

    // Non-free licence in media manifest → error.
    const withLicense = checkPlan({
      ...ctx,
      plan: makePlan(),
      mediaManifest: {
        schemaVersion: 1,
        projectId: 'p',
        generatedAt: 'now',
        scenes: [
          {
            sceneId: 'scene-01',
            queries: ['q'],
            assets: [
              {
                id: 'bad',
                source: 'wikimedia',
                sourceUrl: 'u',
                downloadUrl: 'd',
                title: 't',
                description: '',
                tags: [],
                mediaType: 'image',
                mime: 'image/jpeg',
                license: {name: 'Non-free', url: '', attributionRequired: false},
                author: 'A',
                matchedQuery: 'q',
                sceneId: 'scene-01',
                localPath: '/x.jpg',
                bytes: 1,
                downloadedAt: 'now',
                relevanceScore: 0.9,
                extension: 'jpg'
              }
            ],
            rejected: [],
            warnings: []
          }
        ],
        warnings: []
      }
    } as never);
    assert.ok(withLicense.some((f) => f.id === 'license-bad'));
  } finally {
    rmSync(dir, {recursive: true, force: true});
  }
});

/* ------------------------------ probe checks ------------------------------ */

test('checkProbe flags resolution/fps/codec/duration/AV problems', () => {
  const ctx: QcContext = {plan: makePlan(), publicDir: '/tmp', expectedDurationSeconds: 60};
  assert.deepEqual(checkProbe(GOOD_PROBE as never, ctx), []);

  const bad = JSON.parse(JSON.stringify(GOOD_PROBE));
  bad.streams[0].width = 1280;
  bad.streams[0].height = 720;
  bad.streams[0].avg_frame_rate = '25/1';
  bad.streams[0].codec_name = 'hevc';
  bad.streams[0].pix_fmt = 'yuv420p10le';
  bad.format.duration = '45.0';
  bad.streams[1].duration = '45.0';
  const findings = checkProbe(bad as never, ctx);
  const ids = findings.map((f) => f.id);
  assert.ok(ids.includes('resolution'));
  assert.ok(ids.includes('fps'));
  assert.ok(ids.includes('video-codec'));
  assert.ok(ids.includes('pixel-format'));
  assert.ok(ids.includes('duration'));

  // Missing audio stream → AV error.
  const noAudio = JSON.parse(JSON.stringify(GOOD_PROBE));
  noAudio.streams = [noAudio.streams[0]];
  assert.ok(checkProbe(noAudio as never, ctx).some((f) => f.id === 'no-audio-stream'));

  // AV sync drift.
  const drift = JSON.parse(JSON.stringify(GOOD_PROBE));
  drift.streams[1].duration = '50.0';
  assert.ok(checkProbe(drift as never, ctx).some((f) => f.id === 'av-sync'));
});

test('checkAudioLevels detects clipping (auto-fixable) and silence', () => {
  assert.deepEqual(checkAudioLevels({meanVolumeDb: -18, maxVolumeDb: -1.5}), []);
  const clip = checkAudioLevels({meanVolumeDb: -6, maxVolumeDb: 0});
  assert.equal(clip.length, 1);
  assert.equal(clip[0].id, 'audio-clipping');
  assert.equal(clip[0].autoFixable, true);
  const silence = checkAudioLevels({meanVolumeDb: -70, maxVolumeDb: -60});
  assert.ok(silence.some((f) => f.id === 'audio-silence'));
});

test('checkFrames allows opening/closing black but flags mid-video black', () => {
  const ctx = makeCtx(mkdtempSync(path.join(tmpdir(), 'qc-frames-')));
  const opening = checkFrames([{start: 0, end: 1.2}], [], ctx);
  assert.deepEqual(opening, []);
  const midBlack = checkFrames([{start: 10, end: 12}], [], ctx);
  assert.ok(midBlack.some((f) => f.id.startsWith('black-frame-')));
  const midFreeze = checkFrames([], [{start: 8, end: 14}], ctx);
  assert.ok(midFreeze.some((f) => f.id.startsWith('frozen-') && f.severity === 'warning'));
  const edgeFreeze = checkFrames([], [{start: 0.5, end: 6}], ctx);
  assert.deepEqual(edgeFreeze, []);
});

test('scaleAudioGains scales volumes and automation keys', () => {
  const plan = makePlan();
  const touched = scaleAudioGains(plan, 0.8);
  assert.equal(touched, 2);
  const audio = plan.scenes[0].layers.find((l) => l.type === 'audio');
  assert.ok(audio && audio.type === 'audio');
  assert.equal(audio.volume, 0.8);
  // Default volumeKeys are empty — gain still applied to `volume`.
  assert.ok(audio.volume < 1);
});

/* ------------------------------ runQc loop ------------------------------ */

const fakeExec = (opts: {
  probe?: unknown;
  probeFails?: boolean;
  maxVolumeDb?: number;
}): ExecFn =>
  async (cmd, args) => {
    if (cmd === 'ffprobe') {
      if (opts.probeFails) {
        return {status: 1, stdout: '', stderr: 'Invalid data found when processing input'};
      }
      return {status: 0, stdout: JSON.stringify(opts.probe ?? GOOD_PROBE), stderr: ''};
    }
    if (cmd === 'ffmpeg' && args.includes('volumedetect')) {
      const max = opts.maxVolumeDb ?? -1.5;
      return {
        status: 0,
        stdout: '',
        stderr: `[Parsed_volumedetect_0] mean_volume: -18.0 dB\n[Parsed_volumedetect_0] max_volume: ${max} dB\n`
      };
    }
    if (cmd === 'ffmpeg' && args.some((a) => a.includes('blackdetect'))) {
      return {status: 0, stdout: '', stderr: ''};
    }
    if (cmd === 'ffmpeg' && args.some((a) => a.includes('freezedetect'))) {
      return {status: 0, stdout: '', stderr: ''};
    }
    return {status: 1, stdout: '', stderr: `unexpected: ${cmd}`};
  };

test('runQc passes a clean render and reports probe summary', async () => {
  const dir = mkdtempSync(path.join(tmpdir(), 'qc-pass-'));
  try {
    const ctx = makeCtx(dir);
    const videoPath = path.join(dir, 'out.mp4');
    writeFileSync(videoPath, 'fake');
    const {report} = await runQc({
      videoPath,
      plan: {plan: ctx.plan},
      publicDir: dir,
      projectId: 'p',
      expectedDurationSeconds: 60,
      exec: fakeExec({}),
      now: () => '2026-12-14T00:00:00.000Z'
    });
    assert.equal(report.verdict, 'pass');
    assert.equal(report.findings.filter((f) => f.severity === 'error').length, 0);
    assert.equal(report.probe?.width, 1920);
    assert.equal(report.probe?.videoCodec, 'h264');
    assert.equal(report.probe?.audioCodec, 'aac');
    assert.ok(report.checksRun.includes('ffprobe#0'));
  } finally {
    rmSync(dir, {recursive: true, force: true});
  }
});

test('runQc corrects audio clipping: scale gains → re-render → re-validate', async () => {
  const dir = mkdtempSync(path.join(tmpdir(), 'qc-fix-'));
  try {
    const ctx = makeCtx(dir);
    const videoPath = path.join(dir, 'out.mp4');
    writeFileSync(videoPath, 'fake');

    let renderCount = 0;
    let phase: 'clip' | 'fixed' = 'clip';
    const exec: ExecFn = async (cmd, args) => {
      if (cmd === 'ffmpeg' && args.includes('volumedetect')) {
        const max = phase === 'clip' ? 0.0 : -2.5;
        return {status: 0, stdout: '', stderr: `mean_volume: -10.0 dB\nmax_volume: ${max} dB\n`};
      }
      return fakeExec({})(cmd, args);
    };

    const plan = {plan: ctx.plan};
    const {report} = await runQc({
      videoPath,
      plan,
      publicDir: dir,
      projectId: 'p',
      expectedDurationSeconds: 60,
      exec,
      render: async () => {
        renderCount++;
        phase = 'fixed';
      },
      now: () => '2026-12-14T00:00:00.000Z'
    });

    assert.equal(report.verdict, 'pass');
    assert.equal(renderCount, 1, 'exactly one corrective re-render');
    assert.equal(report.corrections.length, 1);
    assert.match(report.corrections[0], /audio layers by 0\.6/);
    assert.equal(report.iterations, 2);
    assert.ok(!report.findings.some((f) => f.id === 'audio-clipping'));
    // Gains were actually scaled on the plan used for re-render:
    // factor = 10^((-3.0 - 0)/20) × 0.85 ≈ 0.6017 (clamped 0.0 dBFS peak →
    // -3.0 dBFS target with safety for true peaks above full scale).
    const audio = plan.plan.scenes[0].layers.find((l) => l.type === 'audio');
    assert.ok(audio && audio.type === 'audio');
    assert.ok(Math.abs(audio.volume - 0.6017) < 0.01, `volume scaled: ${audio.volume}`);
  } finally {
    rmSync(dir, {recursive: true, force: true});
  }
});

test('runQc fails honestly when the probe fails (no fake pass)', async () => {
  const dir = mkdtempSync(path.join(tmpdir(), 'qc-fail-'));
  try {
    const ctx = makeCtx(dir);
    const videoPath = path.join(dir, 'out.mp4');
    writeFileSync(videoPath, 'corrupt');
    const {report} = await runQc({
      videoPath,
      plan: {plan: ctx.plan},
      publicDir: dir,
      projectId: 'p',
      expectedDurationSeconds: 60,
      exec: fakeExec({probeFails: true}),
      now: () => '2026-12-14T00:00:00.000Z'
    });
    assert.equal(report.verdict, 'fail');
    assert.ok(report.findings.some((f) => f.id === 'probe-failed'));
    assert.equal(report.probe, null);
    assert.equal(report.corrections.length, 0);
  } finally {
    rmSync(dir, {recursive: true, force: true});
  }
});

test('runQc does not auto-fix non-fixable errors (resolution)', async () => {
  const dir = mkdtempSync(path.join(tmpdir(), 'qc-nofix-'));
  try {
    const ctx = makeCtx(dir);
    const videoPath = path.join(dir, 'out.mp4');
    writeFileSync(videoPath, 'fake');
    const badProbe = JSON.parse(JSON.stringify(GOOD_PROBE));
    badProbe.streams[0].width = 1280;
    badProbe.streams[0].height = 720;
    let renders = 0;
    const {report} = await runQc({
      videoPath,
      plan: {plan: ctx.plan},
      publicDir: dir,
      projectId: 'p',
      expectedDurationSeconds: 60,
      exec: fakeExec({probe: badProbe}),
      render: async () => {
        renders++;
      },
      now: () => '2026-12-14T00:00:00.000Z'
    });
    assert.equal(report.verdict, 'fail');
    assert.equal(renders, 0, 'no blind re-render for unfixable issues');
    assert.equal(report.corrections.length, 0);
    assert.ok(report.findings.some((f) => f.id === 'resolution' && f.severity === 'error'));
  } finally {
    rmSync(dir, {recursive: true, force: true });
  }
});

import {test} from 'node:test';
import assert from 'node:assert/strict';
import {mkdtempSync, rmSync, existsSync, writeFileSync, readFileSync, mkdirSync} from 'node:fs';
import {tmpdir} from 'node:os';
import path from 'node:path';
import {runProduction} from '../scripts/produce';
import {FixtureSourceClient} from '../studio/research/sources';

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
    {codec_type: 'audio', codec_name: 'aac', sample_rate: '48000', channels: 2, duration: '60.0'}
  ]
};

const sineWav = (seconds: number, freq = 240, amp = 0.7, sr = 22050): Buffer => {
  const n = Math.round(seconds * sr);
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
  for (let i = 0; i < n; i++) {
    buf.writeInt16LE(Math.round(Math.sin((2 * Math.PI * freq * i) / sr) * amp * 32767), 44 + i * 2);
  }
  return buf;
};

test('runProduction: full offline pipeline writes every artifact + video + QC pass', async () => {
  const root = mkdtempSync(path.join(tmpdir(), 'produce-'));
  const prevProjects = process.env.STUDIO_PROJECTS_DIR;
  process.env.STUDIO_PROJECTS_DIR = path.join(root, 'projects');
  try {
    const projectId = 'test-black-hole';
    const projectDir = path.join(root, 'projects', projectId);
    const exec: Parameters<typeof runProduction>[0]['exec'] = async (cmd, args) => {
      if (cmd === 'ffprobe') {
        // Report the REAL planned duration so the duration check passes.
        const reportPath = path.join(projectDir, 'edit-report.json');
        const report = JSON.parse(readFileSync(reportPath, 'utf8')) as {
          totalDurationSeconds: number;
        };
        const probe = JSON.parse(JSON.stringify(GOOD_PROBE));
        const d = String(report.totalDurationSeconds);
        probe.format.duration = d;
        probe.streams[0].duration = d;
        probe.streams[1].duration = d;
        return {status: 0, stdout: JSON.stringify(probe), stderr: ''};
      }
      if (cmd === 'ffmpeg') {
        if (args.includes('volumedetect')) {
          return {status: 0, stdout: '', stderr: 'mean_volume: -18.0 dB\nmax_volume: -1.5 dB\n'};
        }
        return {status: 0, stdout: '', stderr: ''}; // black/frozen: clean
      }
      return {status: 1, stdout: '', stderr: `unexpected ${cmd}`};
    };

    const result = await runProduction({
      topic: 'Black hole',
      language: 'en',
      durationMinutes: 2,
      projectId,
      client: new FixtureSourceClient(path.join('tests', 'fixtures', 'sources')),
      // Offline media: sources unreachable → generated visuals fill in.
      fetchFn: async () => new Response('offline', {status: 503}),
      requestDelayMs: 0,
      // Fake TTS: 4s narration per scene.
      tts: async (_t, _l, outWav) => {
        writeFileSync(outWav, sineWav(4));
        return {engine: 'fake-tts', voice: 'v', attempts: []};
      },
      // Fake renderer: writes a placeholder file (the real one runs in CI).
      render: async ({outFile}) => {
        mkdirSync(path.dirname(outFile), {recursive: true});
        writeFileSync(outFile, 'fake-mp4');
      },
      exec,
      now: () => '2026-12-14T00:00:00.000Z',
      log: () => undefined
    });

    // Every stage artifact exists.
    const expectedFiles = [
      'research.json',
      'script.json',
      'storyboard.json',
      'scene-plan.json',
      'media-manifest.json',
      'visual-manifest.json',
      'audio-manifest.json',
      'edit-report.json',
      'qc-report.json',
      'phase2-report.md'
    ];
    for (const f of expectedFiles) {
      assert.ok(existsSync(path.join(projectDir, f)), `missing artifact: ${f}`);
    }
    assert.ok(result.videoPath && existsSync(result.videoPath), 'video artifact exists');
    assert.equal(result.qcVerdict, 'pass', JSON.stringify(result.qc?.findings, null, 2));

    // Traceability counts are consistent.
    assert.ok(result.manifests.research > 0);
    assert.ok(result.manifests.scenes > 0);
    assert.equal(result.manifests.audioScenes, result.manifests.scenes);
    assert.equal(result.manifests.editDecisions, result.manifests.scenes);
    assert.ok(result.manifests.visuals >= result.manifests.scenes);

    // Final scene-plan validates against the engine schema.
    const {scenePlanSchema} = await import('../apps/video-engine/src/schema/scenePlan');
    // scene-plan.json uses the {plan: ...} props shape (render input).
    const props = JSON.parse(readFileSync(path.join(projectDir, 'scene-plan.json'), 'utf8'));
    const parsed = scenePlanSchema.parse(props.plan);
    assert.equal(parsed.scenes.length, result.manifests.scenes);
    for (const scene of parsed.scenes) {
      assert.ok(scene.layers.some((l) => l.type === 'audio'), 'narration present');
      assert.ok(scene.layers.some((l) => l.type === 'image' || l.type === 'video'), 'visual present');
    }

    // QC report has a full audit trail.
    const qc = JSON.parse(readFileSync(path.join(projectDir, 'qc-report.json'), 'utf8'));
    assert.equal(qc.verdict, 'pass');
    assert.ok(qc.checksRun.length >= 5);
    assert.ok(qc.probe && qc.probe.width === 1920);
  } finally {
    if (prevProjects === undefined) {
      delete process.env.STUDIO_PROJECTS_DIR;
    } else {
      process.env.STUDIO_PROJECTS_DIR = prevProjects;
    }
    rmSync(root, {recursive: true, force: true});
  }
});

test('runProduction QC correction persists scaled gains to the props file before re-render', async () => {
  const root = mkdtempSync(path.join(tmpdir(), 'produce-fix-'));
  const prevProjects = process.env.STUDIO_PROJECTS_DIR;
  process.env.STUDIO_PROJECTS_DIR = path.join(root, 'projects');
  try {
    const projectId = 'clip-test';
    const projectDir = path.join(root, 'projects', projectId);
    let volumedetectCalls = 0;
    const captured: Array<{plan: {scenes: Array<{layers: Array<{type: string; volume?: number}>}>}}> = [];

    const exec: Parameters<typeof runProduction>[0]['exec'] = async (cmd, args) => {
      if (cmd === 'ffprobe') {
        const report = JSON.parse(
          readFileSync(path.join(projectDir, 'edit-report.json'), 'utf8')
        ) as {totalDurationSeconds: number};
        const probe = JSON.parse(JSON.stringify(GOOD_PROBE));
        const d = String(report.totalDurationSeconds);
        probe.format.duration = d;
        probe.streams[0].duration = d;
        probe.streams[1].duration = d;
        return {status: 0, stdout: JSON.stringify(probe), stderr: ''};
      }
      if (cmd === 'ffmpeg' && args.includes('volumedetect')) {
        volumedetectCalls++;
        // First pass clips; after the corrective re-render it is clean.
        const max = volumedetectCalls === 1 ? '0.0' : '-2.0';
        return {status: 0, stdout: '', stderr: `mean_volume: -6.0 dB\nmax_volume: ${max} dB\n`};
      }
      if (cmd === 'ffmpeg') {
        return {status: 0, stdout: '', stderr: ''};
      }
      return {status: 1, stdout: '', stderr: `unexpected ${cmd}`};
    };

    const result = await runProduction({
      topic: 'Black hole',
      language: 'en',
      durationMinutes: 2,
      projectId,
      client: new FixtureSourceClient(path.join('tests', 'fixtures', 'sources')),
      fetchFn: async () => new Response('offline', {status: 503}),
      requestDelayMs: 0,
      tts: async (_t, _l, outWav) => {
        writeFileSync(outWav, sineWav(4));
        return {engine: 'fake-tts', voice: 'v', attempts: []};
      },
      render: async ({planFile, outFile}) => {
        // The renderer consumes the props FILE — capture what it would use.
        captured.push(JSON.parse(readFileSync(planFile, 'utf8')));
        mkdirSync(path.dirname(outFile), {recursive: true});
        writeFileSync(outFile, 'fake-mp4');
      },
      exec,
      now: () => '2026-12-14T00:00:00.000Z',
      log: () => undefined
    });

    // QC corrected the clipping and the re-render saw scaled gains.
    assert.equal(result.qcVerdict, 'pass', JSON.stringify(result.qc?.findings));
    assert.ok(result.qc && result.qc.corrections.length >= 1, 'correction recorded');
    assert.ok(volumedetectCalls >= 2, 're-validated after correction');
    assert.ok(captured.length >= 2, 're-render happened');
    const volumes = captured[captured.length - 1].plan.scenes
      .flatMap((s) => s.layers)
      .filter((l) => l.type === 'audio')
      .map((l) => l.volume as number);
    assert.ok(volumes.length > 0);
    assert.ok(
      volumes.every((v) => v < 1),
      `re-render must see scaled gains, got ${JSON.stringify(volumes)}`
    );
    // The persisted props file carries the correction too.
    const persisted = JSON.parse(readFileSync(path.join(projectDir, 'scene-plan.json'), 'utf8')) as {
      plan: {scenes: Array<{layers: Array<{type: string; volume?: number}>}>};
    };
    const persistedAudio = persisted.plan.scenes
      .flatMap((s) => s.layers)
      .filter((l) => l.type === 'audio');
    assert.ok(persistedAudio.every((l) => (l.volume as number) < 1), 'props file updated');
  } finally {
    if (prevProjects === undefined) {
      delete process.env.STUDIO_PROJECTS_DIR;
    } else {
      process.env.STUDIO_PROJECTS_DIR = prevProjects;
    }
    rmSync(root, {recursive: true, force: true});
  }
});

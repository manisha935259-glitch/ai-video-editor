/**
 * QC checks: pure functions over probe results, plan and manifests.
 * Every check returns findings — nothing is silently skipped.
 */
import {existsSync} from 'node:fs';
import path from 'node:path';
import type {Finding} from './schema';
import type {ProbeResult, AudioLevels} from './probe';
import type {ScenePlan} from '../../apps/video-engine/src/schema/scenePlan';
import type {MediaManifest} from '../media/schema';
import type {AudioManifest} from '../audio/schema';
import {isLicenseAllowed} from '../media/schema';

export interface QcContext {
  plan: ScenePlan;
  publicDir: string;
  expectedDurationSeconds: number;
  mediaManifest?: MediaManifest;
  audioManifest?: AudioManifest;
}

const finding = (f: Finding): Finding => f;

/** Parse "30/1" style frame rate. */
export const parseFrameRate = (rate: string | undefined): number => {
  if (!rate) {
    return 0;
  }
  const [n, d] = rate.split('/').map(Number);
  if (!d) {
    return n;
  }
  return n / d;
};

/** Plan-level checks (run before render — cheap and precise). */
export const checkPlan = (ctx: QcContext): Finding[] => {
  const findings: Finding[] = [];
  const {plan, publicDir} = ctx;

  if (plan.scenes.length === 0) {
    findings.push(finding({id: 'plan-empty', severity: 'error', message: 'plan has no scenes', autoFixable: false}));
    return findings;
  }

  for (const scene of plan.scenes) {
    if (scene.durationSeconds <= 0) {
      findings.push(
        finding({
          id: `plan-duration-${scene.id}`,
          severity: 'error',
          message: `scene ${scene.id} has non-positive duration`,
          autoFixable: false
        })
      );
    }
    const hasCaption = scene.layers.some((l) => l.type === 'caption');
    if (!hasCaption) {
      findings.push(
        finding({
          id: `plan-caption-${scene.id}`,
          severity: 'error',
          message: `scene ${scene.id} missing caption layer (continuity/captions check)`,
          autoFixable: false
        })
      );
    }
    const hasVisual = scene.layers.some((l) => l.type === 'image' || l.type === 'video');
    if (!hasVisual) {
      findings.push(
        finding({
          id: `plan-visual-${scene.id}`,
          severity: 'error',
          message: `scene ${scene.id} has no visual layer (missing media)`,
          autoFixable: false
        })
      );
    }
    const hasNarration = scene.layers.some((l) => l.type === 'audio' && l.id.endsWith('-narration'));
    if (!hasNarration) {
      findings.push(
        finding({
          id: `plan-narration-${scene.id}`,
          severity: 'error',
          message: `scene ${scene.id} missing narration audio (AV sync impossible)`,
          autoFixable: false
        })
      );
    }
    // Every referenced asset must exist in the public dir (missing media).
    for (const layer of scene.layers) {
      if (layer.type === 'image' || layer.type === 'video' || layer.type === 'audio') {
        if (/^https?:\/\//.test(layer.src)) {
          continue; // remote URL (Phase 1 style) — existence checked at render
        }
        const file = path.join(publicDir, layer.src);
        if (!existsSync(file)) {
          findings.push(
            finding({
              id: `missing-file-${layer.id}`,
              severity: 'error',
              message: `referenced asset missing: ${layer.src} (scene ${scene.id})`,
              autoFixable: false
            })
          );
        }
      }
    }
    if (scene.transitionFrames > 0 && scene.transition === 'cut') {
      findings.push(
        finding({
          id: `transition-mismatch-${scene.id}`,
          severity: 'warning',
          message: `scene ${scene.id} is a cut but has ${scene.transitionFrames} overlap frames`,
          autoFixable: false
        })
      );
    }
  }

  // Licence check on acquired media.
  if (ctx.mediaManifest) {
    for (const sceneRec of ctx.mediaManifest.scenes) {
      for (const asset of sceneRec.assets) {
        if (!asset.license.name || !isLicenseAllowed(asset.license)) {
          findings.push(
            finding({
              id: `license-${asset.id}`,
              severity: 'error',
              message: `asset ${asset.id} has non-free/missing licence: ${asset.license.name || '(none)'}`,
              autoFixable: false
            })
          );
        }
        if (asset.license.attributionRequired && !asset.author) {
          findings.push(
            finding({
              id: `attribution-${asset.id}`,
              severity: 'warning',
              message: `asset ${asset.id} requires attribution but has no author recorded`,
              autoFixable: false
            })
          );
        }
      }
    }
  }

  return findings;
};

/** Probe-based checks (duration/resolution/fps/codecs/compat/AV sync). */
export const checkProbe = (probe: ProbeResult, ctx: QcContext): Finding[] => {
  const findings: Finding[] = [];
  const video = probe.streams.find((s) => s.codec_type === 'video');
  const audio = probe.streams.find((s) => s.codec_type === 'audio');

  if (!video) {
    findings.push(
      finding({id: 'no-video-stream', severity: 'error', message: 'MP4 has no video stream', autoFixable: false})
    );
    return findings;
  }

  if (video.width !== ctx.plan.width || video.height !== ctx.plan.height) {
    findings.push(
      finding({
        id: 'resolution',
        severity: 'error',
        message: `resolution ${video.width}x${video.height} != required ${ctx.plan.width}x${ctx.plan.height}`,
        autoFixable: false
      })
    );
  }

  const fps = parseFrameRate(video.avg_frame_rate || video.r_frame_rate);
  if (Math.abs(fps - ctx.plan.fps) > 0.5) {
    findings.push(
      finding({
        id: 'fps',
        severity: 'error',
        message: `fps ${fps.toFixed(2)} != required ${ctx.plan.fps}`,
        autoFixable: false
      })
    );
  }

  if (video.codec_name && video.codec_name !== 'h264') {
    findings.push(
      finding({
        id: 'video-codec',
        severity: 'error',
        message: `video codec ${video.codec_name} is not h264 (MP4 compatibility)`,
        autoFixable: false
      })
    );
  }
  if (video.pix_fmt && video.pix_fmt !== 'yuv420p') {
    findings.push(
      finding({
        id: 'pixel-format',
        severity: 'error',
        message: `pixel format ${video.pix_fmt} is not yuv420p (device compatibility)`,
        autoFixable: false
      })
    );
  }

  const duration = Number(probe.format.duration ?? 0);
  const diff = Math.abs(duration - ctx.expectedDurationSeconds);
  if (diff > 1.5) {
    findings.push(
      finding({
        id: 'duration',
        severity: 'error',
        message: `duration ${duration.toFixed(1)}s deviates ${diff.toFixed(1)}s from expected ${ctx.expectedDurationSeconds}s`,
        autoFixable: false
      })
    );
  }

  if (!audio) {
    findings.push(
      finding({
        id: 'no-audio-stream',
        severity: 'error',
        message: 'MP4 has no audio stream (narration missing)',
        autoFixable: false
      })
    );
  } else {
    const audioDuration = Number(audio.duration ?? probe.format.duration ?? 0);
    const avDiff = Math.abs(audioDuration - duration);
    if (avDiff > 0.75) {
      findings.push(
        finding({
          id: 'av-sync',
          severity: 'error',
          message: `audio duration ${audioDuration.toFixed(1)}s vs video ${duration.toFixed(1)}s (AV sync drift ${avDiff.toFixed(1)}s)`,
          autoFixable: false
        })
      );
    }
    if (audio.codec_name && !['aac', 'mp3'].includes(audio.codec_name)) {
      findings.push(
        finding({
          id: 'audio-codec',
          severity: 'warning',
          message: `audio codec ${audio.codec_name} (aac/mp3 expected for MP4)`,
          autoFixable: false
        })
      );
    }
  }

  const formatName = probe.format.format_name ?? '';
  if (!formatName.includes('mp4')) {
    findings.push(
      finding({
        id: 'container',
        severity: 'error',
        message: `container "${formatName}" is not MP4`,
        autoFixable: false
      })
    );
  }

  return findings;
};

/** Audio level checks: clipping (error, auto-fixable) and silence. */
export const checkAudioLevels = (levels: AudioLevels | null): Finding[] => {
  const findings: Finding[] = [];
  if (!levels) {
    findings.push(
      finding({
        id: 'levels-unavailable',
        severity: 'warning',
        message: 'could not measure audio levels (volumedetect produced no output)',
        autoFixable: false
      })
    );
    return findings;
  }
  if (levels.maxVolumeDb > -0.1) {
    findings.push(
      finding({
        id: 'audio-clipping',
        severity: 'error',
        message: `audio clips at ${levels.maxVolumeDb.toFixed(1)} dBFS (max_volume ≥ -0.1)`,
        autoFixable: true,
        details: `mean=${levels.meanVolumeDb}`
      })
    );
  }
  if (levels.meanVolumeDb < -55) {
    findings.push(
      finding({
        id: 'audio-silence',
        severity: 'error',
        message: `audio is effectively silent (mean ${levels.meanVolumeDb.toFixed(1)} dB)`,
        autoFixable: false
      })
    );
  }
  return findings;
};

/** Black/frozen frame checks with transition-window allowances. */
export const checkFrames = (
  blackWindows: Array<{start: number; end: number}>,
  freezeWindows: Array<{start: number; end: number | null}>,
  ctx: QcContext
): Finding[] => {
  const findings: Finding[] = [];
  const total = ctx.expectedDurationSeconds;

  // Allowed black windows: first/last 1.6s (open/close fades).
  const allowedBlack: Array<{start: number; end: number}> = [
    {start: 0, end: 1.6},
    {start: Math.max(0, total - 1.6), end: total + 10}
  ];
  for (const w of blackWindows) {
    const allowed = allowedBlack.some((a) => w.start >= a.start - 0.05 && w.end <= a.end + 0.05);
    if (!allowed) {
      findings.push(
        finding({
          id: `black-frame-${w.start.toFixed(1)}`,
          severity: 'error',
          message: `black frames ${w.start.toFixed(1)}s–${w.end.toFixed(1)}s outside transitions`,
          autoFixable: false
        })
      );
    }
  }

  for (const w of freezeWindows) {
    const end = w.end ?? total;
    const length = end - w.start;
    if (length < 4) {
      continue; // freezedetect d=4 already ensures ≥4s; keep as safety
    }
    // Freeze inside the first/last 2s is the static opening/closing card.
    if (w.start < 2 || end > total - 2) {
      continue;
    }
    findings.push(
      finding({
        id: `frozen-${w.start.toFixed(1)}`,
        severity: 'warning',
        message: `video frozen for ${length.toFixed(1)}s at ${w.start.toFixed(1)}s`,
        autoFixable: false
      })
    );
  }

  return findings;
};

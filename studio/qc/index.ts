/**
 * Automatic Quality Control orchestration (Stage E).
 *
 * identify → correct → re-render → re-validate (bounded loop), with an honest
 * verdict: auto-fixable findings (audio clipping) are corrected by scaling
 * audio gains and re-rendering; everything else is reported truthfully.
 */
import {qcReportSchema, type QcReport, type Finding} from './schema';
import {
  ffprobe,
  measureAudioLevels,
  detectBlackFrames,
  detectFrozenFrames,
  type ExecFn,
  defaultExec,
  type ProbeResult
} from './probe';
import {checkPlan, checkProbe, checkAudioLevels, checkFrames, type QcContext} from './checks';
import type {ScenePlan} from '../../apps/video-engine/src/schema/scenePlan';
import type {ScenePlanProps} from '../sceneplan/generate';
import type {MediaManifest} from '../media/schema';
import type {AudioManifest} from '../audio/schema';

export * from './schema';
export * from './probe';
export * from './checks';

export interface RunQcOptions {
  videoPath: string;
  /** Current plan — auto-corrections mutate audio gains in place. */
  plan: ScenePlanProps;
  publicDir: string;
  projectId: string;
  expectedDurationSeconds: number;
  mediaManifest?: MediaManifest;
  audioManifest?: AudioManifest;
  exec?: ExecFn;
  /** Re-render after a correction (CI provides the real renderer). */
  render?: () => Promise<void>;
  maxIterations?: number;
  now?: () => string;
  log?: (message: string) => void;
}

/** Scale all audio gains by `factor` (clipping correction). */
export const scaleAudioGains = (plan: ScenePlan, factor: number): number => {
  let touched = 0;
  for (const scene of plan.scenes) {
    for (const layer of scene.layers) {
      if (layer.type === 'audio') {
        layer.volume = Number((layer.volume * factor).toFixed(4));
        layer.volumeKeys = layer.volumeKeys.map((k) => ({
          ...k,
          value: Number((k.value * factor).toFixed(4))
        }));
        touched++;
      }
    }
  }
  return touched;
};

const summarizeProbe = (probe: ProbeResult, plan: ScenePlan) => {
  const video = probe.streams.find((s) => s.codec_type === 'video');
  const audio = probe.streams.find((s) => s.codec_type === 'audio');
  return {
    durationSeconds: Number(probe.format.duration ?? 0),
    width: video?.width ?? 0,
    height: video?.height ?? 0,
    fps: video ? Number((video.avg_frame_rate || video.r_frame_rate || '0').split('/')[0]) : 0,
    videoCodec: video?.codec_name ?? 'unknown',
    audioCodec: audio?.codec_name ?? null,
    format: probe.format.format_name ?? 'unknown',
    sizeBytes: Number(probe.format.size ?? 0),
    ...(plan ? {} : {})
  };
};

export const runQc = async (options: RunQcOptions): Promise<{report: QcReport; plan: ScenePlanProps}> => {
  const now = options.now ?? (() => new Date().toISOString());
  const log = options.log ?? (() => undefined);
  const exec = options.exec ?? defaultExec;
  const maxIterations = options.maxIterations ?? 3;

  const ctx: QcContext = {
    plan: options.plan.plan,
    publicDir: options.publicDir,
    expectedDurationSeconds: options.expectedDurationSeconds,
    mediaManifest: options.mediaManifest,
    audioManifest: options.audioManifest
  };

  const checksRun: string[] = ['plan'];
  const corrections: string[] = [];
  const planFindings: Finding[] = [...checkPlan(ctx)];
  // Probe-level findings are rebuilt each iteration (never accumulated).
  let probeFindings: Finding[] = [];
  checksRun.push('plan-licenses', 'plan-media-refs');

  let probe: ProbeResult | null = null;
  let iterations = 0;

  for (let iteration = 0; iteration < maxIterations; iteration++) {
    iterations = iteration + 1;

    /* ---- probe ---- */
    checksRun.push(`ffprobe#${iteration}`);
    try {
      probe = await ffprobe(options.videoPath, exec);
    } catch (error) {
      probeFindings = [
        {
          id: 'probe-failed',
          severity: 'error',
          message: `cannot probe rendered file: ${error instanceof Error ? error.message : String(error)}`,
          autoFixable: false
        }
      ];
      break;
    }

    probeFindings = [
      ...checkProbe(probe, ctx),
      ...(await (async () => {
        /* ---- audio levels ---- */
        checksRun.push(`volumedetect#${iteration}`);
        return checkAudioLevels(await measureAudioLevels(options.videoPath, exec));
      })()),
      ...(await (async () => {
        /* ---- black / frozen frames ---- */
        checksRun.push(`blackdetect#${iteration}`, `freezedetect#${iteration}`);
        const black = await detectBlackFrames(options.videoPath, exec);
        const freeze = await detectFrozenFrames(options.videoPath, exec);
        return checkFrames(black, freeze, ctx);
      })())
    ];

    /* ---- correction loop ---- */
    const fixable = probeFindings.filter((f) => f.severity === 'error' && f.autoFixable);
    if (fixable.length === 0) {
      break;
    }
    if (!options.render || iteration === maxIterations - 1) {
      break; // no renderer provided or budget exhausted → report honestly
    }

    // Precise gain: volumedetect reports CLAMPED peaks (0.0 dBFS) when the
    // true peak exceeded full scale, so the computed factor gets an extra
    // 0.9 safety and targets -2.0 dBFS (headroom for AAC overshoot).
    const clipFinding = fixable.find((f) => f.id === 'audio-clipping');
    const maxDb = Number(/(-?\d+(?:\.\d+)?) dBFS/.exec(clipFinding?.message ?? '')?.[1] ?? 0);
    const factor = Number(
      Math.min(0.9, Math.pow(10, (-3.0 - maxDb) / 20) * 0.85).toFixed(4)
    );
    const touched = scaleAudioGains(options.plan.plan, factor);
    const fixIds = fixable.map((f) => f.id).join(', ');
    const correction = `iteration ${iteration + 1}: scaled ${touched} audio layers by ${factor} (peak ${maxDb.toFixed(1)} dBFS → target -3.0) to fix ${fixIds}`;
    corrections.push(correction);
    log(`  QC correction: ${correction}`);
    // Surface as a CI annotation — corrections must be visible in the run.
    console.log(`::notice title=QC correction::${correction}`);
    await options.render();
  }

  const findings: Finding[] = [...planFindings, ...probeFindings];
  const hasErrors = findings.some((f) => f.severity === 'error');
  const report = qcReportSchema.parse({
    schemaVersion: 1,
    projectId: options.projectId,
    videoPath: options.videoPath,
    generatedAt: now(),
    verdict: hasErrors ? 'fail' : 'pass',
    checksRun: [...new Set(checksRun)],
    findings,
    corrections,
    iterations,
    probe: probe ? summarizeProbe(probe, options.plan.plan) : null
  } satisfies Parameters<typeof qcReportSchema.parse>[0]);

  log(
    `  QC ${report.verdict}: ${report.findings.filter((f) => f.severity === 'error').length} error(s), ${report.findings.filter((f) => f.severity === 'warning').length} warning(s), ${corrections.length} correction(s)`
  );
  return {report, plan: options.plan};
};

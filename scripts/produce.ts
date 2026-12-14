/**
 * Phase 3 production pipeline — command in → final MP4 out.
 *
 *   research → script → storyboard → scene plan → stock media (A) →
 *   visual production (B) → automated audio (D) → editing director (C) →
 *   cloud render → automatic QC with correction loop (E) → delivered MP4.
 *
 * Every stage persists a validated manifest (facts → sections → scenes →
 * assets → timeline → video) for full traceability. Runs in GitHub Actions
 * (produce.yml) — never on the user's device.
 *
 * Usage:
 *   npx tsx scripts/produce.ts --topic "Black hole" --language hinglish \
 *     --duration 5 --project black-holes
 *   ... [--fixture-dir tests/fixtures/sources] [--skip-render] [--skip-qc]
 */
import path from 'node:path';
import {writeFileSync, mkdirSync, existsSync} from 'node:fs';
import {spawn} from 'node:child_process';
import {loadConfig} from '../studio/config';
import {getProjectPaths, ensureProjectDirs, type ProjectPaths} from '../studio/project';
import {runPhase2, savePhase2Outputs, type Phase2Outputs} from '../studio/pipeline';
import {WikipediaArxivClient, FixtureSourceClient, type SourceClient} from '../studio/research/sources';
import {acquireMedia, type MediaManifest} from '../studio/media';
import {generateVisuals, type VisualManifest} from '../studio/visual';
import {generateAudio, type AudioManifest, type Language, type ExecFn as TtsExecFn} from '../studio/audio';
import {directEdit, writeEditReport, type EditReport} from '../studio/edit';
import {runQc, type QcReport, type ExecFn as QcExecFn} from '../studio/qc';

export interface ProduceOptions {
  topic: string;
  language: Language;
  durationMinutes: number;
  projectId: string;
  client: SourceClient;
  /** Media search/download fetch (injected in tests). */
  fetchFn?: typeof fetch;
  /** TTS synthesis (injected in tests). */
  tts?: Parameters<typeof generateAudio>[0]['tts'];
  /** Render implementation (injected in tests); default spawns Remotion. */
  render?: (options: {planFile: string; publicDir: string; outFile: string}) => Promise<void>;
  /** QC/ffmpeg exec (injected in tests). */
  exec?: QcExecFn;
  ttsExec?: TtsExecFn;
  requestDelayMs?: number;
  skipRender?: boolean;
  skipQc?: boolean;
  now?: () => string;
  log?: (message: string) => void;
}

export interface ProduceResult {
  projectDir: string;
  videoPath: string | null;
  qcVerdict: 'pass' | 'fail' | 'skipped';
  manifests: {
    research: number;
    scenes: number;
    mediaAssets: number;
    visuals: number;
    audioScenes: number;
    editDecisions: number;
    qcFindings: number;
  };
  qc: QcReport | null;
  stageFiles: string[];
}

const toJson = (data: unknown): string => `${JSON.stringify(data, null, 2)}\n`;

const runCommand = (
  cmd: string,
  args: string[],
  log: (m: string) => void
): Promise<void> =>
  new Promise((resolve, reject) => {
    log(`  $ ${cmd} ${args.join(' ')}`);
    const child = spawn(cmd, args, {stdio: ['ignore', 'pipe', 'pipe']});
    let stderr = '';
    child.stdout.on('data', (d: Buffer) => process.stdout.write(d));
    child.stderr.on('data', (d: Buffer) => {
      stderr += d.toString();
      process.stderr.write(d);
    });
    child.on('error', reject);
    child.on('close', (code) => {
      if (code === 0) {
        resolve();
      } else {
        reject(new Error(`${cmd} exited ${code}: ${stderr.slice(-2000)}`));
      }
    });
  });

/** Default renderer: Remotion in the cloud runner (cloud-first, no local render). */
const remotionRender = (log: (m: string) => void) =>
  async (options: {planFile: string; publicDir: string; outFile: string}): Promise<void> => {
    mkdirSync(path.dirname(options.outFile), {recursive: true});
    await runCommand(
      'npx',
      [
        'remotion',
        'render',
        'apps/video-engine/src/index.ts',
        'Main',
        options.outFile,
        `--props=${options.planFile}`,
        `--public-dir=${options.publicDir}`,
        '--codec=h264',
        '--crf=18',
        '--pixel-format=yuv420p'
      ],
      log
    );
  };

export const runProduction = async (options: ProduceOptions): Promise<ProduceResult> => {
  const now = options.now ?? (() => new Date().toISOString());
  const log = options.log ?? ((m: string) => console.log(m));
  const config = loadConfig();
  const paths: ProjectPaths = ensureProjectDirs(config.projectsDir, options.projectId);
  const stageFiles: string[] = [];

  const write = (name: string, data: unknown): string => {
    const file = path.join(paths.projectDir, name);
    writeFileSync(file, toJson(data));
    stageFiles.push(file);
    return file;
  };

  log(`[produce] topic="${options.topic}" language=${options.language} duration=${options.durationMinutes}min project=${options.projectId}`);

  /* ---- Stage 0: research → script → storyboard → scene plan (Phase 2) ---- */
  log('[produce] stage: research/script/storyboard/scene-plan');
  const phase2: Phase2Outputs = await runPhase2({
    topic: options.topic,
    language: options.language === 'hi' ? 'hinglish' : options.language,
    durationMinutes: options.durationMinutes,
    client: options.client,
    paths,
    now
  });
  savePhase2Outputs(paths, phase2, {
    topic: options.topic,
    language: options.language === 'hi' ? 'hinglish' : options.language,
    durationMinutes: options.durationMinutes
  });
  log(
    `[produce] research: ${phase2.research.facts.length} facts · script: ${phase2.script.sections.length} sections · storyboard: ${phase2.storyboard.scenes.length} scenes / ${phase2.storyboard.totalDurationSeconds}s`
  );

  /* ---- Stage A: stock media ---- */
  log('[produce] stage: stock media (A)');
  const mediaManifest: MediaManifest = await acquireMedia({
    storyboard: phase2.storyboard,
    topic: options.topic,
    projectId: options.projectId,
    assetsDir: paths.assetsDir,
    fetchFn: options.fetchFn,
    requestDelayMs: options.requestDelayMs,
    now,
    log
  });
  write('media-manifest.json', mediaManifest);
  const mediaAssets = mediaManifest.scenes.reduce((n, s) => n + s.assets.length, 0);
  log(`[produce] media: ${mediaAssets} asset(s) accepted, ${mediaManifest.warnings.length} warning(s)`);

  /* ---- Stage B: visual production ---- */
  log('[produce] stage: visual production (B)');
  const {manifest: visualManifest, plan: planWithVisuals} = await generateVisuals({
    storyboard: phase2.storyboard,
    plan: phase2.scenePlan,
    mediaManifest,
    outDir: paths.assetsDir,
    publicDir: paths.assetsDir,
    projectId: options.projectId,
    facts: phase2.research.facts,
    now,
    log
  });
  write('visual-manifest.json', visualManifest);
  const visualCount = visualManifest.scenes.reduce((n, s) => n + s.visuals.length, 0);
  log(`[produce] visuals: ${visualCount} rendered`);

  /* ---- Stage D: automated audio ---- */
  log('[produce] stage: automated audio (D)');
  const {manifest: audioManifest, plan: planWithAudio} = await generateAudio({
    storyboard: phase2.storyboard,
    language: options.language,
    outDir: paths.assetsDir,
    projectId: options.projectId,
    plan: planWithVisuals,
    tts: options.tts,
    exec: options.ttsExec,
    now,
    log
  });
  write('audio-manifest.json', audioManifest);
  log(
    `[produce] audio: narration via ${audioManifest.enginesAvailable.join('+') || 'none'} for ${audioManifest.scenes.length} scene(s)`
  );

  /* ---- Stage C: editing director ---- */
  log('[produce] stage: editing director (C)');
  const {plan: finalPlan, report: editReport} = await directEdit({
    storyboard: phase2.storyboard,
    plan: planWithAudio,
    audioManifest,
    mediaManifest,
    projectId: options.projectId,
    audioDir: paths.assetsDir,
    visualDir: paths.assetsDir,
    publicDir: paths.assetsDir,
    now,
    log
  });
  const planFile = write('scene-plan.json', finalPlan);
  writeEditReport(editReport, path.join(paths.projectDir, 'edit-report.json'));
  stageFiles.push(path.join(paths.projectDir, 'edit-report.json'));
  log(
    `[produce] edit: ${editReport.totalDurationSeconds}s final cut, ${editReport.scenes.filter((d) => d.reason !== 'kept').length} pacing change(s), ${editReport.warnings.length} warning(s)`
  );

  /* ---- Stage F: render ---- */
  const videoPath = path.join(paths.outputDir, 'final-video.mp4');
  if (options.skipRender) {
    log('[produce] stage: render SKIPPED (--skip-render)');
  } else {
    log('[produce] stage: cloud render (F)');
    const render = options.render ?? remotionRender(log);
    await render({planFile, publicDir: paths.assetsDir, outFile: videoPath});
    if (!existsSync(videoPath)) {
      throw new Error(`render produced no file at ${videoPath}`);
    }
    log(`[produce] rendered: ${videoPath}`);
  }

  /* ---- Stage E: quality control ---- */
  let qc: QcReport | null = null;
  let qcVerdict: ProduceResult['qcVerdict'] = 'skipped';
  if (options.skipRender || options.skipQc) {
    log('[produce] stage: QC SKIPPED');
  } else {
    log('[produce] stage: quality control (E)');
    const rerender = async (): Promise<void> => {
      // QC corrections mutate the in-memory plan — persist them to the props
      // file first, otherwise the re-render would use the stale audio gains.
      writeFileSync(planFile, toJson(finalPlan));
      const render = options.render ?? remotionRender(log);
      await render({planFile, publicDir: paths.assetsDir, outFile: videoPath});
    };
    // Correction loop re-renders with the real renderer when available; with
    // an injected exec (tests) and no renderer, corrections are skipped and
    // reported honestly instead of spawning anything.
    const qcRender = options.render ? rerender : options.exec ? undefined : rerender;
    const result = await runQc({
      videoPath,
      plan: finalPlan,
      publicDir: paths.assetsDir,
      projectId: options.projectId,
      expectedDurationSeconds: editReport.totalDurationSeconds,
      mediaManifest,
      audioManifest,
      exec: options.exec,
      render: qcRender,
      now,
      log
    });
    qc = result.report;
    qcVerdict = qc.verdict;
    const qcFile = write('qc-report.json', qc);
    stageFiles.push(qcFile);
    log(
      `[produce] QC ${qc.verdict}: ${qc.findings.filter((f) => f.severity === 'error').length} error(s), ${qc.corrections.length} correction(s)`
    );
    // Surface every finding as a CI annotation (readable via the checks API)
    // and on stdout for the job log.
    for (const f of qc.findings) {
      const line = `[QC ${f.severity}] ${f.id}: ${f.message}`;
      log(line);
      const level = f.severity === 'error' ? 'error' : 'warning';
      console.log(`::${level} title=QC ${f.id}::${f.message.replace(/\n/g, ' ')}`);
    }
    for (const c of qc.corrections) {
      log(`[QC correction] ${c}`);
    }
  }

  return {
    projectDir: paths.projectDir,
    videoPath: options.skipRender ? null : videoPath,
    qcVerdict,
    manifests: {
      research: phase2.research.facts.length,
      scenes: phase2.storyboard.scenes.length,
      mediaAssets,
      visuals: visualCount,
      audioScenes: audioManifest.scenes.length,
      editDecisions: editReport.scenes.length,
      qcFindings: qc ? qc.findings.length : 0
    },
    qc,
    stageFiles
  };
};

/* ---------------------------------- CLI ---------------------------------- */

const parseFlags = (args: string[]): Record<string, string> => {
  const flags: Record<string, string> = {};
  for (let i = 0; i < args.length; i++) {
    const arg = args[i];
    if (arg.startsWith('--')) {
      const key = arg.slice(2);
      const next = args[i + 1];
      if (next !== undefined && !next.startsWith('--')) {
        flags[key] = next;
        i++;
      } else {
        flags[key] = 'true';
      }
    }
  }
  return flags;
};

const main = async (): Promise<number> => {
  const flags = parseFlags(process.argv.slice(2));
  const topic = flags['topic'];
  const projectId = flags['project'];
  if (!topic || !projectId) {
    console.error(
      'Usage: npx tsx scripts/produce.ts --topic "<topic>" --project <id> ' +
        '[--language en|hinglish] [--duration <minutes>] [--fixture-dir <dir>] [--skip-render] [--skip-qc]'
    );
    return 1;
  }
  const language = (flags['language'] ?? 'en') as Language;
  if (language !== 'en' && language !== 'hinglish' && language !== 'hi') {
    console.error(`unsupported language: ${language}`);
    return 1;
  }
  const durationMinutes = Number(flags['duration'] ?? 5);
  if (!Number.isFinite(durationMinutes) || durationMinutes <= 0 || durationMinutes > 15) {
    console.error('--duration must be a number of minutes in (0, 15]');
    return 1;
  }

  const client = flags['fixture-dir']
    ? new FixtureSourceClient(path.resolve(flags['fixture-dir']))
    : new WikipediaArxivClient();

  try {
    const result = await runProduction({
      topic,
      language,
      durationMinutes,
      projectId,
      client,
      requestDelayMs: flags['fixture-dir'] ? 0 : 400,
      skipRender: flags['skip-render'] === 'true',
      skipQc: flags['skip-qc'] === 'true'
    });

    const summary =
      `topic="${topic}" language=${language}: ${result.manifests.research} facts · ` +
      `${result.manifests.scenes} scenes · ${result.manifests.mediaAssets} media · ` +
      `${result.manifests.visuals} visuals · ${result.manifests.audioScenes} narrations · ` +
      `QC=${result.qcVerdict}` +
      (result.videoPath ? ` · video=${result.videoPath}` : '');
    console.log(`::notice title=Production complete::${summary.replace(/\n/g, ' ')}`);

    if (result.qcVerdict === 'fail') {
      console.error('::error title=QC failed::see qc-report.json for findings');
      return 2;
    }
    return 0;
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    console.error(`::error title=Production failed::${message.replace(/\n/g, ' ')}`);
    return 1;
  }
};

if (require.main === module) {
  main().then((code) => {
    process.exitCode = code;
  });
}

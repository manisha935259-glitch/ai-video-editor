/**
 * Intelligent Editing Director (Stage C).
 *
 * Decides the final cut from validated stage outputs — never manual:
 *  - pacing: scene durations sync to the real narration audio (extend when
 *    the voiceover overruns, tighten dead air when it is far short)
 *  - transitions: storyboard transitionIn mapped to engine transition kinds
 *    with overlap frames (cut = 0 frames = hard cut)
 *  - footage selection: offsets long stock videos per scene so repeated
 *    scenes show different parts of the clip (trim/selection variety)
 *  - missing-asset handling: a scene without any visual layer gets a
 *    generated illustration — never a text-only frame
 *  - audio sync: narration must fit the scene; music is re-sliced to the
 *    final durations so beds never drift
 * Emits an EditReport (traceability) and the final ScenePlan (Zod-gated).
 */
import path from 'node:path';
import {writeFileSync, mkdirSync} from 'node:fs';
import {editReportSchema, type EditReport, type EditSceneDecision} from './schema';
import {scenePlanSchema, type ScenePlanInput, type LayerInput, type ScenePlan} from '../../apps/video-engine/src/schema/scenePlan';
import type {Storyboard, SceneTransition} from '../storyboard/schema';
import type {ScenePlanProps} from '../sceneplan/generate';
import type {AudioManifest} from '../audio/schema';
import type {MediaManifest} from '../media/schema';
import {sliceWav, encodeWav} from '../audio/wav';
import {generateAmbientTrack} from '../audio/music';
import {illustrationSvg, seedFrom, styleFor} from '../visual/svg';
import {renderSvgPng} from '../visual/render';

export * from './schema';

export interface DirectEditOptions {
  storyboard: Storyboard;
  plan: ScenePlanProps;
  audioManifest: AudioManifest;
  mediaManifest?: MediaManifest;
  projectId: string;
  /** Where music segments live (re-sliced after pacing changes). */
  audioDir?: string;
  /** Where fallback illustrations are rendered (inside the public dir). */
  visualDir?: string;
  /** Public assets root (Remotion --public-dir) — used to build layer srcs. */
  publicDir?: string;
  now?: () => string;
  log?: (message: string) => void;
}

/** Pad (seconds) kept after narration before the scene ends. */
export const NARRATION_PAD_SECONDS = 0.6;
/** Dead air above this (seconds) triggers a pacing trim. */
export const PADDING_TRIM_THRESHOLD = 2.5;

const MUSIC_SEED = 20261214; // must match studio/audio music seed

/** Map a storyboard transition to the engine transition + overlap frames. */
export const mapTransition = (
  transition: SceneTransition
): {kind: EditSceneDecision['transition']; frames: number} => {
  switch (transition) {
    case 'cut':
      return {kind: 'cut', frames: 0};
    case 'wipe':
      return {kind: 'wipe', frames: 14};
    case 'dissolve':
      return {kind: 'fade', frames: 16};
    case 'fade':
    default:
      return {kind: 'fade', frames: 12};
  }
};

export const directEdit = async (options: DirectEditOptions): Promise<{
  plan: ScenePlanProps;
  report: EditReport;
}> => {
  const now = options.now ?? (() => new Date().toISOString());
  const log = options.log ?? (() => undefined);

  // Editable plan (inferred): layers always present and input-typed so the
  // final scenePlanSchema.parse applies defaults and validates everything.
  const {scenes: _planScenes, ...planRest} = options.plan.plan;
  const planInput = {
    ...planRest,
    scenes: options.plan.plan.scenes.map((s) => ({...s, layers: [...(s.layers ?? [])] as LayerInput[]}))
  };

  const decisions: EditSceneDecision[] = [];
  const globalWarnings: string[] = [];

  for (const storyboardScene of options.storyboard.scenes) {
    const planScene = planInput.scenes.find((s) => s.id === storyboardScene.id);
    if (!planScene) {
      throw new Error(`edit director: plan scene ${storyboardScene.id} missing`);
    }
    const audioRec = options.audioManifest.scenes.find((a) => a.sceneId === storyboardScene.id);
    if (!audioRec) {
      throw new Error(`edit director: audio record for ${storyboardScene.id} missing`);
    }
    const warnings: string[] = [];
    const durationBefore = planScene.durationSeconds;

    /* ---- 1. Pacing: sync duration to real narration ---- */
    const target = audioRec.narration.durationSeconds + NARRATION_PAD_SECONDS;
    let reason: EditSceneDecision['reason'] = 'kept';
    let durationAfter = durationBefore;
    if (durationBefore < target - 0.05) {
      durationAfter = Math.ceil(target * 2) / 2; // extend to fit the voice
      reason = 'narration-extend';
    } else if (durationBefore > target + PADDING_TRIM_THRESHOLD) {
      durationAfter = Math.max(4, Math.ceil(target * 2) / 2); // tighten dead air
      reason = 'pacing-trim';
    }
    planScene.durationSeconds = durationAfter;

    const narrationSynced = audioRec.narration.durationSeconds <= durationAfter;
    if (!narrationSynced) {
      warnings.push('narration still exceeds scene after pacing pass');
    }

    /* ---- 2. Transitions ---- */
    const {kind, frames} = mapTransition(storyboardScene.transitionIn);
    planScene.transition = kind;
    planScene.transitionFrames = frames;

    /* ---- 3. Footage selection: vary trim offsets on long stock videos ---- */
    let trimBefore = 0;
    const mediaRec = options.mediaManifest?.scenes.find((m) => m.sceneId === storyboardScene.id);
    const videoLayer = planScene.layers.find((l) => l.type === 'video');
    const stockAsset = mediaRec?.assets.find((a) => a.mediaType === 'video');
    if (videoLayer && videoLayer.type === 'video' && stockAsset?.durationSeconds) {
      const usable = stockAsset.durationSeconds - durationAfter;
      if (usable > 1) {
        trimBefore = Number(
          (Math.min(usable, (storyboardScene.index % 4) * 2.5)).toFixed(2)
        );
        videoLayer.trimBefore = trimBefore;
      }
    }

    /* ---- 4. Missing-asset handling: never a text-only scene ---- */
    let filledMissingVisual = false;
    const hasVisual = planScene.layers.some((l) => l.type === 'image' || l.type === 'video');
    if (!hasVisual) {
      const seed = seedFrom(`${options.projectId}-${planScene.id}`);
      const style = styleFor(
        `${storyboardScene.visualDescription} ${storyboardScene.narration}`,
        seed
      );
      const svg = illustrationSvg(
        {width: 1920, height: 1080},
        seed,
        style,
        storyboardScene.caption || storyboardScene.title
      );
      const outDir = options.visualDir ?? path.join('.', 'visuals');
      const out = path.join(outDir, storyboardScene.id, `${planScene.id}-fill.png`);
      await renderSvgPng(svg, out, {width: 1920, height: 1080});
      // Layer src must be relative to the public dir (staticFile resolves it).
      const src = options.publicDir
        ? path.relative(options.publicDir, out).split(path.sep).join('/')
        : path.basename(out);
      planScene.layers = [
        {
          id: `${planScene.id}-fill-visual`,
          type: 'image',
          src,
          fit: 'fill',
          animation: 'zoom-out',
          from: 0
        } as LayerInput,
        ...planScene.layers
      ];
      filledMissingVisual = true;
      warnings.push('missing visual layer — filled with generated illustration');
    }

    decisions.push({
      sceneId: planScene.id,
      durationBefore,
      durationAfter,
      reason,
      transition: kind,
      transitionFrames: frames,
      trimBefore,
      narrationSynced,
      filledMissingVisual,
      warnings
    });
    globalWarnings.push(...warnings);
    log(
      `  ${planScene.id}: ${durationBefore}s → ${durationAfter}s (${reason}), transition ${kind}/${frames}f${trimBefore > 0 ? `, trim ${trimBefore}s` : ''}`
    );
  }

  /* ---- 5. Re-slice music to the FINAL durations (beds never drift) ---- */
  if (options.audioDir) {
    const total = planInput.scenes.reduce((sum, s) => sum + s.durationSeconds, 0);
    const track = encodeWav(
      generateAmbientTrack({durationSeconds: Math.ceil(total) + 2, seed: MUSIC_SEED}),
      44100,
      1
    );
    let cursor = 0;
    for (const scene of planInput.scenes) {
      const audioRec = options.audioManifest.scenes.find((a) => a.sceneId === scene.id);
      const musicPath = audioRec?.music?.path;
      if (musicPath) {
        const segment = sliceWav(track, cursor, scene.durationSeconds);
        writeFileSync(musicPath, segment);
        const musicLayer = scene.layers.find((l) => l.type === 'audio' && l.id.endsWith('-music'));
        if (musicLayer && musicLayer.type === 'audio') {
          const d = scene.durationSeconds;
          const duck = 0.12;
          musicLayer.volumeKeys = [
            {at: 0, value: Math.min(0.4, duck + 0.06)},
            {at: Math.min(0.8, d * 0.15), value: duck},
            {at: Math.max(0, d - 0.6), value: duck},
            {at: d, value: Math.min(0.4, duck + 0.05)}
          ];
        }
      }
      cursor += scene.durationSeconds;
    }
  }

  // Hard gate: the final cut must validate with the engine schema.
  const validated = scenePlanSchema.parse(planInput);
  const totalDurationSeconds = validated.scenes.reduce(
    (sum, s) => sum + s.durationSeconds,
    0
  );
  const report = editReportSchema.parse({
    schemaVersion: 1,
    projectId: options.projectId,
    generatedAt: now(),
    totalDurationSeconds: Number(totalDurationSeconds.toFixed(2)),
    scenes: decisions,
    warnings: globalWarnings
  } satisfies Parameters<typeof editReportSchema.parse>[0]);

  return {plan: {plan: validated as ScenePlan}, report};
};

/** Write the edit report next to other stage outputs. */
export const writeEditReport = (report: EditReport, outPath: string): void => {
  mkdirSync(path.dirname(outPath), {recursive: true});
  writeFileSync(outPath, `${JSON.stringify(report, null, 2)}\n`);
};

/**
 * Automated Audio orchestration (Stage D).
 *
 * Per scene: narration TTS (free engine chain) → measured + peak-normalised;
 * procedural ambient music sliced to the scene with ducking volume keys;
 * transition SFX (whoosh/riser). Adds audio layers to the scene plan so the
 * engine renders real sound. Every measurement lands in the AudioManifest.
 */
import {mkdirSync, writeFileSync, readFileSync, existsSync, statSync} from 'node:fs';
import path from 'node:path';
import {audioManifestSchema, type AudioManifest} from './schema';
import {encodeWav, measureLevels, normalizePeak, sliceWav, wavDuration} from './wav';
import {generateAmbientTrack} from './music';
import {generateWhoosh, generateRiser, generateImpact} from './sfx';
import {synthesizeSpeech, voicePlan, type Language, type ExecFn, type TtsAttempt} from './tts';
import type {Storyboard} from '../storyboard/schema';
import type {ScenePlanProps} from '../sceneplan/generate';
import {scenePlanSchema, type LayerInput, type ScenePlanInput} from '../../apps/video-engine/src/schema/scenePlan';

export * from './schema';
export * from './wav';
export * from './music';
export * from './sfx';
export * from './tts';

const SR = 22050;

export interface GenerateAudioOptions {
  storyboard: Storyboard;
  language: Language;
  outDir: string;
  projectId: string;
  plan: ScenePlanProps;
  now?: () => string;
  log?: (message: string) => void;
  /** Injected TTS (tests); defaults to the real engine chain. */
  tts?: (text: string, language: Language, outWav: string) => Promise<{engine: string; voice: string; attempts: TtsAttempt[]}>;
  exec?: ExecFn;
  /** Disable music/sfx generation (focused tests). */
  withMusic?: boolean;
  withSfx?: boolean;
  /** Ducking level under narration (0..1). Default 0.14. */
  musicDuckLevel?: number;
}

const writeSamples = (samples: Int16Array, outPath: string, sampleRate: number): void => {
  writeFileSync(outPath, encodeWav(samples, sampleRate, 1));
};

export const generateAudio = async (options: GenerateAudioOptions): Promise<{
  manifest: AudioManifest;
  plan: ScenePlanProps;
}> => {
  const now = options.now ?? (() => new Date().toISOString());
  const log = options.log ?? (() => undefined);
  const withMusic = options.withMusic ?? true;
  const withSfx = options.withSfx ?? true;
  const duck = options.musicDuckLevel ?? 0.12;
  mkdirSync(options.outDir, {recursive: true});

  const tts =
    options.tts ??
    (async (text: string, language: Language, outWav: string) =>
      synthesizeSpeech({text, language, outWav, exec: options.exec}));

  const totalSeconds = options.storyboard.scenes.reduce((sum, s) => sum + s.durationSeconds, 0);

  // Full-length ambient track (generated once, sliced per scene).
  const track = withMusic
    ? generateAmbientTrack({durationSeconds: Math.ceil(totalSeconds) + 2, seed: 20261214})
    : null;
  const trackWav = track ? encodeWav(track, SR, 1) : null;

  const sceneRecords: AudioManifest['scenes'] = [];
  const globalWarnings: string[] = [];
  const enginesAvailable: string[] = [];
  let cursorSeconds = 0;

  // ScenePlan (output) is assignable to ScenePlanInput; layers widened so
  // audio layers (input-typed, defaults applied by the final parse) can join.
  const planInput: ScenePlanInput = {
    ...options.plan.plan,
    scenes: options.plan.plan.scenes.map((s) => ({...s, layers: [...s.layers]}))
  };

  for (let i = 0; i < options.storyboard.scenes.length; i++) {
    const scene = options.storyboard.scenes[i];
    const planScene = planInput.scenes.find((s) => s.id === scene.id);
    if (!planScene) {
      throw new Error(`audio: plan scene ${scene.id} missing`);
    }
    const warnings: string[] = [];
    const audioLayers: LayerInput[] = [];

    /* ---- narration ---- */
    const narrationPath = path.join(options.outDir, `${scene.id}-narration.wav`);
    let engine = 'unknown';
    let voice = 'unknown';
    let attempts: TtsAttempt[] = [];
    try {
      const result = await tts(scene.narration, options.language, narrationPath);
      engine = result.engine;
      voice = result.voice;
      attempts = result.attempts;
      if (!enginesAvailable.includes(engine)) {
        enginesAvailable.push(engine);
      }
    } catch (error) {
      const message = `narration failed for ${scene.id}: ${error instanceof Error ? error.message : String(error)}`;
      globalWarnings.push(message);
      throw new Error(message); // TTS is mandatory — never fake narration
    }

    const narrationBuf = readFileSyncSafe(narrationPath);
    if (!narrationBuf) {
      throw new Error(`narration file missing after synthesis: ${narrationPath}`);
    }
    const narrationDuration = wavDuration(narrationBuf);
    const levels = measureLevels(narrationBuf);
    // 0.70 peak leaves mix headroom: narration + whoosh + music overlap at
    // scene starts must stay below full scale even before QC corrections.
    const norm = normalizePeak(narrationBuf, 0.70);
    if (norm.applied) {
      writeFileSync(narrationPath, norm.buffer);
    }
    const finalBuf = norm.applied ? norm.buffer : narrationBuf;
    const finalLevels = measureLevels(finalBuf);
    if (finalLevels.peak < 0.05) {
      warnings.push(`narration for ${scene.id} is near-silence (peak ${finalLevels.peak.toFixed(3)})`);
    }
    const words = scene.narration.trim().split(/\s+/).filter(Boolean).length;
    const wpm = narrationDuration > 0 ? words / (narrationDuration / 60) : 0;
    if (narrationDuration > scene.durationSeconds + 0.5) {
      warnings.push(
        `narration ${narrationDuration.toFixed(1)}s exceeds scene ${scene.durationSeconds}s — editor must extend scene`
      );
    }
    if (wpm > 0 && (wpm < 90 || wpm > 190)) {
      warnings.push(`unusual narration pace ${wpm.toFixed(0)} wpm for ${scene.id}`);
    }

    audioLayers.push({
      id: `${scene.id}-narration`,
      type: 'audio',
      src: path.basename(narrationPath),
      from: 0,
      volume: 1,
      fadeIn: 0.05,
      fadeOut: 0.15
    });

    /* ---- music (sliced + ducked) ---- */
    let musicRecord;
    if (trackWav) {
      const musicPath = path.join(options.outDir, `${scene.id}-music.wav`);
      const segment = sliceWav(trackWav, cursorSeconds, scene.durationSeconds);
      const musicNorm = normalizePeak(segment, 0.08);
      writeFileSync(musicPath, musicNorm.applied ? musicNorm.buffer : segment);
      const musicBuf = musicNorm.applied ? musicNorm.buffer : segment;
      const mLevels = measureLevels(musicBuf);
      musicRecord = {
        path: musicPath,
        durationSeconds: wavDuration(musicBuf),
        peak: mLevels.peak,
        rms: mLevels.rms,
        licence: 'CC0 (generated by this pipeline)'
      };
      const d = scene.durationSeconds;
      audioLayers.push({
        id: `${scene.id}-music`,
        type: 'audio',
        src: path.basename(musicPath),
        from: 0,
        volume: 0.4,
        fadeIn: 0.3,
        fadeOut: 0.4,
        // Ducking automation: lift at edges, dip under narration.
        volumeKeys: [
          {at: 0, value: Math.min(0.4, duck + 0.06)},
          {at: Math.min(0.8, d * 0.15), value: duck},
          {at: Math.max(0, d - 0.6), value: duck},
          {at: d, value: Math.min(0.4, duck + 0.05)}
        ]
      });
    }

    /* ---- sfx ---- */
    let sfxRecord;
    if (withSfx) {
      const isFirst = i === 0;
      const kind = isFirst ? 'riser' : 'whoosh';
      const samples = isFirst ? generateRiser(1.6, 100 + i) : generateWhoosh(0.7, 100 + i);
      const sfxPath = path.join(options.outDir, `${scene.id}-${kind}.wav`);
      // Normalise SFX peaks so the mix math stays predictable.
      const sfxNorm = normalizePeak(encodeWav(samples, SR, 1), 0.5);
      writeFileSync(sfxPath, sfxNorm.applied ? sfxNorm.buffer : encodeWav(samples, SR, 1));
      sfxRecord = {
        path: sfxPath,
        kind: kind as 'whoosh' | 'riser',
        licence: 'CC0 (generated by this pipeline)'
      };
      audioLayers.push({
        id: `${scene.id}-sfx`,
        type: 'audio',
        src: path.basename(sfxPath),
        from: 0,
        volume: isFirst ? 0.3 : 0.24,
        fadeIn: 0.02,
        fadeOut: 0.25
      });
    }

    // Audio layers sit alongside visuals/text (rendering order is irrelevant).
    planScene.layers = [...(planScene.layers ?? []), ...audioLayers];

    sceneRecords.push({
      sceneId: scene.id,
      narration: {
        path: narrationPath,
        durationSeconds: narrationDuration,
        words,
        wpm: Number(wpm.toFixed(1)),
        engine,
        voice,
        peak: finalLevels.peak,
        rms: finalLevels.rms,
        normalizedGain: Number(norm.gain.toFixed(3))
      },
      music: musicRecord,
      sfx: sfxRecord,
      warnings
    });
    globalWarnings.push(...warnings);
    log(
      `  scene ${scene.id}: narration ${narrationDuration.toFixed(1)}s via ${engine}/${voice} (${wpm.toFixed(0)} wpm)${musicRecord ? ' + music' : ''}`
    );
    cursorSeconds += scene.durationSeconds;
  }

  // Hard gate: plan with audio must still validate.
  const validated = scenePlanSchema.parse(planInput);
  const manifest = audioManifestSchema.parse({
    schemaVersion: 1,
    projectId: options.projectId,
    language: options.language,
    generatedAt: now(),
    enginesAvailable,
    scenes: sceneRecords,
    warnings: globalWarnings
  } satisfies Parameters<typeof audioManifestSchema.parse>[0]);

  return {manifest, plan: {plan: validated}};
};

const readFileSyncSafe = (p: string): Buffer | null => {
  try {
    if (!existsSync(p) || statSync(p).size === 0) {
      return null;
    }
    return readFileSync(p);
  } catch {
    return null;
  }
};

export {voicePlan};

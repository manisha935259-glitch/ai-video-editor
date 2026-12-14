/**
 * Audio manifest schema (Stage D): per-scene narration/music/sfx records with
 * engine, voice, measured levels and licences (all self-generated music/sfx
 * are CC0; TTS output licence follows the engine's licence — espeak-ng GPL,
 * piper MIT — recorded honestly).
 */
import {z} from 'zod';

export const narrationRecordSchema = z.object({
  path: z.string().min(1),
  durationSeconds: z.number().positive(),
  words: z.number().int().nonnegative(),
  wpm: z.number().positive(),
  engine: z.string().min(1),
  voice: z.string().min(1),
  peak: z.number().min(0).max(1),
  rms: z.number().min(0).max(1),
  normalizedGain: z.number().positive()
});
export type NarrationRecord = z.infer<typeof narrationRecordSchema>;

export const musicRecordSchema = z.object({
  path: z.string().min(1),
  durationSeconds: z.number().positive(),
  peak: z.number().min(0).max(1),
  rms: z.number().min(0).max(1),
  licence: z.string().min(1)
});
export type MusicRecord = z.infer<typeof musicRecordSchema>;

export const sfxRecordSchema = z.object({
  path: z.string().min(1),
  kind: z.enum(['whoosh', 'riser', 'impact']),
  licence: z.string().min(1)
});
export type SfxRecord = z.infer<typeof sfxRecordSchema>;

export const sceneAudioResultSchema = z.object({
  sceneId: z.string().min(1),
  narration: narrationRecordSchema,
  music: musicRecordSchema.optional(),
  sfx: sfxRecordSchema.optional(),
  warnings: z.array(z.string()).default([])
});
export type SceneAudioResult = z.infer<typeof sceneAudioResultSchema>;

export const audioManifestSchema = z.object({
  schemaVersion: z.literal(1),
  projectId: z.string().min(1),
  language: z.enum(['en', 'hi', 'hinglish']),
  generatedAt: z.string().min(1),
  enginesAvailable: z.array(z.string()),
  scenes: z.array(sceneAudioResultSchema).min(1),
  warnings: z.array(z.string()).default([])
});
export type AudioManifest = z.infer<typeof audioManifestSchema>;

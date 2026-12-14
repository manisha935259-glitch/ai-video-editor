/**
 * Procedural background music: a deterministic ambient/cinematic pad track.
 * Originally generated here — released as CC0 (no third-party license risk).
 */
import {mulberry32} from '../visual/svg';

const SR = 44100;

/** Chord progression (Hz): Am – F – C – G, one chord every `chordSeconds`. */
const CHORDS: number[][] = [
  [110.0, 220.0, 261.63, 329.63], // Am
  [87.31, 174.61, 261.63, 349.23], // F
  [130.81, 196.0, 261.63, 329.63], // C
  [98.0, 196.0, 246.94, 293.66] // G
];

export interface AmbientTrackOptions {
  durationSeconds: number;
  seed?: number;
  /** Peak amplitude 0..1 before final normalisation (default 0.32). */
  amplitude?: number;
}

/**
 * Render an ambient pad: sine chord tones with gentle detune, slow chord
 * crossfades, a low drone, and a soft shimmer. Deterministic for a given seed.
 */
export const generateAmbientTrack = (options: AmbientTrackOptions): Int16Array => {
  const duration = Math.max(1, options.durationSeconds);
  const total = Math.round(duration * SR);
  const out = new Int16Array(total);
  const rand = mulberry32(options.seed ?? 12345);
  const amp = options.amplitude ?? 0.32;
  const chordSeconds = 8;
  const crossfade = 2;

  // Per-partial static detune/phases (deterministic).
  const detunes = CHORDS.flat().map(() => 1 + (rand() - 0.5) * 0.004);
  const phases = CHORDS.flat().map(() => rand() * Math.PI * 2);

  for (let i = 0; i < total; i++) {
    const t = i / SR;
    const chordIdx = Math.floor(t / chordSeconds) % CHORDS.length;
    const nextIdx = (chordIdx + 1) % CHORDS.length;
    const posInChord = t % chordSeconds;
    // Crossfade window at the end of each chord.
    const mix =
      posInChord > chordSeconds - crossfade
        ? (posInChord - (chordSeconds - crossfade)) / crossfade
        : 0;

    let sample = 0;
    const current = CHORDS[chordIdx];
    const next = CHORDS[nextIdx];
    for (let n = 0; n < current.length; n++) {
      const fNow = current[n] * detunes[chordIdx * 4 + n];
      const fNext = next[n] * detunes[nextIdx * 4 + n];
      const sNow = Math.sin(2 * Math.PI * fNow * t + phases[chordIdx * 4 + n]);
      const sNext = Math.sin(2 * Math.PI * fNext * t + phases[nextIdx * 4 + n]);
      const tone = sNow * (1 - mix) + sNext * mix;
      // Higher partials quieter → warm pad.
      const partialAmp = n === 0 ? 0.5 : 0.3 / n;
      sample += tone * partialAmp;
    }

    // Low drone + slow tremolo.
    const drone = Math.sin(2 * Math.PI * 55 * t) * 0.18;
    const tremolo = 0.85 + 0.15 * Math.sin(2 * Math.PI * 0.12 * t);
    sample = (sample + drone) * tremolo;

    // Gentle global fade in/out to avoid click at track edges.
    const edge = Math.min(1, t / 2, (duration - t) / 2);
    sample *= amp * Math.max(0, edge);

    out[i] = Math.max(-32768, Math.min(32767, Math.round(sample * 32767)));
  }
  return out;
};

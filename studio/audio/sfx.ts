/**
 * Procedural sound effects (originally synthesised → CC0):
 *  - whoosh: filtered noise sweep for scene transitions
 *  - riser: rising tone into the first scene / act changes
 *  - impact: low thump for punchy cuts
 */

const SR = 22050;

const envelope = (t: number, duration: number, attack = 0.02, release = 0.15): number => {
  if (t < attack) {
    return t / attack;
  }
  if (t > duration - release) {
    return Math.max(0, (duration - t) / release);
  }
  return 1;
};

/** Whoosh: band-swept noise, `duration` seconds (default 0.7). */
export const generateWhoosh = (duration = 0.7, seed = 1): Int16Array => {
  const total = Math.round(duration * SR);
  const out = new Int16Array(total);
  let state = seed >>> 0 || 1;
  let lp = 0;
  for (let i = 0; i < total; i++) {
    const t = i / SR;
    const p = t / duration;
    // xorshift noise
    state ^= state << 13;
    state ^= state >>> 17;
    state ^= state << 5;
    const noise = ((state >>> 0) / 0xffffffff) * 2 - 1;
    // Cutoff sweeps 400 → 3500 Hz (one-pole lowpass).
    const cutoff = 400 + 3100 * p;
    const a = 1 - Math.exp((-2 * Math.PI * cutoff) / SR);
    lp += a * (noise - lp);
    const body = lp * envelope(t, duration, 0.08, 0.25);
    // Slight upward pitch whoosh on top.
    const tone = Math.sin(2 * Math.PI * (300 + 500 * p) * t) * 0.15 * envelope(t, duration, 0.1, 0.3);
    const sample = (body * 1.6 + tone) * 0.45;
    out[i] = Math.max(-32768, Math.min(32767, Math.round(sample * 32767)));
  }
  return out;
};

/** Riser: rising sine + noise build over `duration` seconds (default 1.6). */
export const generateRiser = (duration = 1.6, seed = 2): Int16Array => {
  const total = Math.round(duration * SR);
  const out = new Int16Array(total);
  let state = seed >>> 0 || 1;
  for (let i = 0; i < total; i++) {
    const t = i / SR;
    const p = t / duration;
    state ^= state << 13;
    state ^= state >>> 17;
    state ^= state << 5;
    const noise = ((state >>> 0) / 0xffffffff) * 2 - 1;
    const f = 180 + 720 * p * p;
    const tone = Math.sin(2 * Math.PI * f * t) * 0.5;
    const hiss = noise * 0.12 * p;
    const env = p * p * (t > duration - 0.12 ? Math.max(0, (duration - t) / 0.12) : 1);
    const sample = (tone + hiss) * env * 0.5;
    out[i] = Math.max(-32768, Math.min(32767, Math.round(sample * 32767)));
  }
  return out;
};

/** Impact: low sine thump with click transient, `duration` seconds (0.5). */
export const generateImpact = (duration = 0.5, seed = 3): Int16Array => {
  const total = Math.round(duration * SR);
  const out = new Int16Array(total);
  let state = seed >>> 0 || 1;
  for (let i = 0; i < total; i++) {
    const t = i / SR;
    const thump = Math.sin(2 * Math.PI * 62 * t) * Math.exp(-t * 9);
    state ^= state << 13;
    state ^= state >>> 17;
    state ^= state << 5;
    const click =
      t < 0.02 ? (((state >>> 0) / 0xffffffff) * 2 - 1) * (1 - t / 0.02) * 0.4 : 0;
    const sample = (thump * 0.8 + click) * 0.6;
    out[i] = Math.max(-32768, Math.min(32767, Math.round(sample * 32767)));
  }
  return out;
};

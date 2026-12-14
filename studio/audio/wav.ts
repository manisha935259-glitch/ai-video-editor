/**
 * Pure-Node WAV (PCM 16-bit) utilities: parse, encode, slice, measure,
 * normalise. No external tools required — works offline and in CI.
 */

export interface WavInfo {
  sampleRate: number;
  channels: number;
  bitsPerSample: number;
  byteRate: number;
  dataOffset: number;
  dataLength: number;
  durationSeconds: number;
}

const findChunk = (buf: Buffer, id: string, from = 12): number => {
  let pos = from;
  while (pos + 8 <= buf.length) {
    const chunkId = buf.toString('ascii', pos, pos + 4);
    const size = buf.readUInt32LE(pos + 4);
    if (chunkId === id) {
      return pos;
    }
    pos += 8 + size + (size % 2);
  }
  return -1;
};

/** Parse a 16-bit PCM WAV buffer. Throws on unsupported input. */
export const parseWav = (buf: Buffer): WavInfo => {
  if (buf.length < 44 || buf.toString('ascii', 0, 4) !== 'RIFF' || buf.toString('ascii', 8, 12) !== 'WAVE') {
    throw new Error('not a RIFF/WAVE file');
  }
  const fmtPos = findChunk(buf, 'fmt ');
  const dataPos = findChunk(buf, 'data');
  if (fmtPos < 0 || dataPos < 0) {
    throw new Error('WAV missing fmt/data chunk');
  }
  const audioFormat = buf.readUInt16LE(fmtPos + 8);
  if (audioFormat !== 1) {
    throw new Error(`unsupported WAV format ${audioFormat} (only PCM)`);
  }
  const channels = buf.readUInt16LE(fmtPos + 10);
  const sampleRate = buf.readUInt32LE(fmtPos + 12);
  const byteRate = buf.readUInt32LE(fmtPos + 16);
  const bitsPerSample = buf.readUInt16LE(fmtPos + 22);
  if (bitsPerSample !== 16) {
    throw new Error(`unsupported bits/sample ${bitsPerSample} (only 16)`);
  }
  const dataOffset = dataPos + 8;
  const dataLength = buf.readUInt32LE(dataPos + 4);
  return {
    sampleRate,
    channels,
    bitsPerSample,
    byteRate,
    dataOffset,
    dataLength,
    durationSeconds: byteRate > 0 ? dataLength / byteRate : 0
  };
};

/** Encode interleaved Int16 samples into a canonical WAV buffer. */
export const encodeWav = (samples: Int16Array, sampleRate: number, channels = 1): Buffer => {
  const dataLength = samples.length * 2;
  const buf = Buffer.alloc(44 + dataLength);
  buf.write('RIFF', 0);
  buf.writeUInt32LE(36 + dataLength, 4);
  buf.write('WAVE', 8);
  buf.write('fmt ', 12);
  buf.writeUInt32LE(16, 16);
  buf.writeUInt16LE(1, 20);
  buf.writeUInt16LE(channels, 22);
  buf.writeUInt32LE(sampleRate, 24);
  buf.writeUInt32LE(sampleRate * channels * 2, 28);
  buf.writeUInt16LE(channels * 2, 32);
  buf.writeUInt16LE(16, 34);
  buf.write('data', 36);
  buf.writeUInt32LE(dataLength, 40);
  for (let i = 0; i < samples.length; i++) {
    buf.writeInt16LE(samples[i], 44 + i * 2);
  }
  return buf;
};

/** Read PCM samples from a WAV buffer. */
export const readSamples = (buf: Buffer): {info: WavInfo; samples: Int16Array} => {
  const info = parseWav(buf);
  const count = Math.floor(info.dataLength / 2);
  const samples = new Int16Array(count);
  for (let i = 0; i < count; i++) {
    samples[i] = buf.readInt16LE(info.dataOffset + i * 2);
  }
  return {info, samples};
};

export interface Levels {
  peak: number;
  rms: number;
}

/** Measure peak (0..1) and RMS of a WAV buffer. */
export const measureLevels = (buf: Buffer): Levels => {
  const {samples} = readSamples(buf);
  if (samples.length === 0) {
    return {peak: 0, rms: 0};
  }
  let peak = 0;
  let sumSq = 0;
  for (let i = 0; i < samples.length; i++) {
    const v = Math.abs(samples[i]) / 32768;
    if (v > peak) {
      peak = v;
    }
    sumSq += v * v;
  }
  return {peak, rms: Math.sqrt(sumSq / samples.length)};
};

/**
 * Normalise a WAV to a target peak (0..1). Returns the scaled buffer and the
 * gain applied; silence (peak≈0) is returned unchanged with gain 1.
 */
export const normalizePeak = (
  buf: Buffer,
  targetPeak = 0.84
): {buffer: Buffer; gain: number; applied: boolean} => {
  const {info, samples} = readSamples(buf);
  let peak = 0;
  for (let i = 0; i < samples.length; i++) {
    const v = Math.abs(samples[i]);
    if (v > peak) {
      peak = v;
    }
  }
  if (peak === 0) {
    return {buffer: buf, gain: 1, applied: false};
  }
  const gain = (targetPeak * 32767) / peak;
  if (Math.abs(gain - 1) < 0.01) {
    return {buffer: buf, gain: 1, applied: false};
  }
  const out = new Int16Array(samples.length);
  for (let i = 0; i < samples.length; i++) {
    out[i] = Math.max(-32768, Math.min(32767, Math.round(samples[i] * gain)));
  }
  return {buffer: encodeWav(out, info.sampleRate, info.channels), gain, applied: true};
};

/** Slice a WAV by time range (sample-accurate, frame-aligned). */
export const sliceWav = (buf: Buffer, startSeconds: number, durationSeconds: number): Buffer => {
  const {info, samples} = readSamples(buf);
  const frameSize = info.channels;
  const startFrame = Math.max(0, Math.round(startSeconds * info.sampleRate));
  const frames = Math.round(durationSeconds * info.sampleRate);
  const startSample = startFrame * frameSize;
  const endSample = Math.min(samples.length, startSample + frames * frameSize);
  if (startSample >= samples.length) {
    // Range beyond the source → digital silence of the requested length.
    return encodeWav(new Int16Array(frames * frameSize), info.sampleRate, info.channels);
  }
  const out = samples.slice(startSample, endSample);
  if (out.length < frames * frameSize) {
    // Pad with silence so the segment always covers its scene.
    const padded = new Int16Array(frames * frameSize);
    padded.set(out);
    return encodeWav(padded, info.sampleRate, info.channels);
  }
  return encodeWav(out, info.sampleRate, info.channels);
};

/** Duration in seconds from a WAV buffer (throws on invalid WAV). */
export const wavDuration = (buf: Buffer): number => parseWav(buf).durationSeconds;

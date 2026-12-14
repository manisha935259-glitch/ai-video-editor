/**
 * Media probing (ffprobe) with injectable execution — CI runs the real
 * ffprobe; tests feed canned JSON.
 */
import {spawn} from 'node:child_process';

export interface ProbeStream {
  codec_type: string;
  codec_name?: string;
  pix_fmt?: string;
  width?: number;
  height?: number;
  r_frame_rate?: string;
  avg_frame_rate?: string;
  sample_rate?: string;
  channels?: number;
  duration?: string;
  nb_frames?: string;
}

export interface ProbeResult {
  format: {
    format_name?: string;
    duration?: string;
    size?: string;
    bit_rate?: string;
  };
  streams: ProbeStream[];
}

export type ExecFn = (
  cmd: string,
  args: string[],
  options?: {timeoutMs?: number}
) => Promise<{status: number; stdout: string; stderr: string}>;

export const defaultExec: ExecFn = (cmd, args, options) =>
  new Promise((resolve) => {
    const child = spawn(cmd, args, {stdio: ['ignore', 'pipe', 'pipe']});
    let stdout = '';
    let stderr = '';
    const timer = setTimeout(() => {
      child.kill('SIGKILL');
      resolve({status: 124, stdout, stderr: 'timeout'});
    }, options?.timeoutMs ?? 120_000);
    child.stdout.on('data', (d: Buffer) => {
      stdout += d.toString();
    });
    child.stderr.on('data', (d: Buffer) => {
      stderr += d.toString();
    });
    child.on('error', (error) => {
      clearTimeout(timer);
      resolve({status: 127, stdout, stderr: error.message});
    });
    child.on('close', (status) => {
      clearTimeout(timer);
      resolve({status: status ?? 1, stdout, stderr});
    });
  });

/** Probe a media file with ffprobe. Throws with stderr on failure. */
export const ffprobe = async (file: string, exec: ExecFn = defaultExec): Promise<ProbeResult> => {
  const res = await exec('ffprobe', [
    '-v',
    'error',
    '-print_format',
    'json',
    '-show_format',
    '-show_streams',
    file
  ]);
  if (res.status !== 0) {
    throw new Error(`ffprobe failed for ${file}: ${res.stderr.slice(0, 400)}`);
  }
  try {
    return JSON.parse(res.stdout) as ProbeResult;
  } catch {
    throw new Error(`ffprobe produced unparseable output for ${file}`);
  }
};

export interface AudioLevels {
  meanVolumeDb: number;
  maxVolumeDb: number;
}

/** Parse `ffmpeg -af volumedetect` stderr into levels. */
export const parseVolumeDetect = (stderr: string): AudioLevels | null => {
  const mean = /mean_volume:\s*(-?\d+(?:\.\d+)?)\s*dB/.exec(stderr);
  const max = /max_volume:\s*(-?\d+(?:\.\d+)?)\s*dB/.exec(stderr);
  if (!mean || !max) {
    return null;
  }
  return {meanVolumeDb: Number(mean[1]), maxVolumeDb: Number(max[1])};
};

/** Parse `ffmpeg -vf blackdetect` stderr into [start, end] windows. */
export const parseBlackDetect = (stderr: string): Array<{start: number; end: number}> => {
  const out: Array<{start: number; end: number}> = [];
  const re = /black_start:([\d.]+)\s+black_end:([\d.]+)/g;
  let m: RegExpExecArray | null;
  while ((m = re.exec(stderr)) !== null) {
    out.push({start: Number(m[1]), end: Number(m[2])});
  }
  return out;
};

/** Parse `ffmpeg -vf freezedetect` stderr into freeze windows. */
export const parseFreezeDetect = (stderr: string): Array<{start: number; end: number | null}> => {
  const out: Array<{start: number; end: number | null}> = [];
  const lines = stderr.split('\n');
  let open: number | null = null;
  for (const line of lines) {
    const s = /freeze_start:\s*([\d.]+)/.exec(line);
    if (s) {
      open = Number(s[1]);
    }
    const e = /freeze_end:\s*([\d.]+)/.exec(line);
    if (e && open !== null) {
      out.push({start: open, end: Number(e[1])});
      open = null;
    }
  }
  if (open !== null) {
    out.push({start: open, end: null});
  }
  return out;
};

/** Run ffmpeg with volumedetect and return parsed levels. */
export const measureAudioLevels = async (
  file: string,
  exec: ExecFn = defaultExec
): Promise<AudioLevels | null> => {
  const res = await exec('ffmpeg', ['-i', file, '-af', 'volumedetect', '-f', 'null', '-']);
  return parseVolumeDetect(res.stderr);
};

/** Run ffmpeg blackdetect; returns black windows. */
export const detectBlackFrames = async (
  file: string,
  exec: ExecFn = defaultExec
): Promise<Array<{start: number; end: number}>> => {
  const res = await exec('ffmpeg', [
    '-i',
    file,
    '-vf',
    // pic_th = fraction of near-black pixels required to call the frame
    // black. Calibrated against this project's content: deep-space visuals
    // (parallax stacks, illustrations, crossfades) measure ≤0.9998 while a
    // frame where NOTHING is rendered is ≈1.0 — 0.9999 separates them.
    'blackdetect=d=0.4:pic_th=0.9999:pix_th=0.10',
    '-an',
    '-f',
    'null',
    '-'
  ]);
  return parseBlackDetect(res.stderr);
};

/** Run ffmpeg freezedetect; returns freeze windows. */
export const detectFrozenFrames = async (
  file: string,
  exec: ExecFn = defaultExec
): Promise<Array<{start: number; end: number | null}>> => {
  const res = await exec('ffmpeg', [
    '-i',
    file,
    '-vf',
    'freezedetect=n=-60dB:d=4',
    '-an',
    '-f',
    'null',
    '-'
  ]);
  return parseFreezeDetect(res.stderr);
};

/**
 * Text-to-speech with a keyless, free-first engine chain:
 *
 *   English : piper (neural, free)  → espeak-ng (offline fallback)
 *   Hindi   : espeak-ng (hi voice)  → piper (hi_IN voice if installed)
 *   Hinglish: espeak-ng (en-in voice — Indian English prosody for Romanised
 *             Hindi text; piper's en voices mispronounce Hindi words worse)
 *
 * No paid services, no API keys. Engines are detected at runtime; the chain
 * records every attempt for the manifest (honest reporting).
 */
import {spawn} from 'node:child_process';
import {existsSync} from 'node:fs';
import path from 'node:path';

export type Language = 'en' | 'hi' | 'hinglish';

export interface TtsAttempt {
  engine: string;
  voice: string;
  ok: boolean;
  error?: string;
}

export interface TtsResult {
  engine: string;
  voice: string;
  attempts: TtsAttempt[];
}

export interface ExecResult {
  status: number;
  stderr: string;
}

export type ExecFn = (
  cmd: string,
  args: string[],
  options?: {stdin?: string; timeoutMs?: number}
) => Promise<ExecResult>;

/** Default process executor with timeout. */
export const defaultExec: ExecFn = (cmd, args, options) =>
  new Promise((resolve) => {
    const child = spawn(cmd, args, {stdio: ['pipe', 'ignore', 'pipe']});
    let stderr = '';
    const timer = setTimeout(() => {
      child.kill('SIGKILL');
      resolve({status: 124, stderr: 'timeout'});
    }, options?.timeoutMs ?? 60_000);
    child.stderr.on('data', (d: Buffer) => {
      stderr += d.toString();
    });
    child.on('error', (error) => {
      clearTimeout(timer);
      resolve({status: 127, stderr: error.message});
    });
    child.on('close', (status) => {
      clearTimeout(timer);
      resolve({status: status ?? 1, stderr});
    });
    if (options?.stdin) {
      child.stdin.write(options.stdin);
      child.stdin.end();
    }
  });

export interface VoicePlan {
  /** Ordered engine/voice pairs to try. */
  chain: Array<{engine: 'piper' | 'espeak-ng'; voice: string; extraArgs?: string[]}>;
}

/**
 * Voice plan per language. `piperVoice` is the piper voice name when the
 * neural engine is installed (workflow downloads en_US-lessac-medium).
 */
export const voicePlan = (language: Language, piperVoices?: Partial<Record<Language, string>>): VoicePlan => {
  const piper = (name: string) => piperVoices?.[language] ?? name;
  switch (language) {
    case 'en':
      return {
        chain: [
          {engine: 'piper', voice: piper('en_US-lessac-medium'), extraArgs: ['--length-scale', '1.1']},
          {engine: 'espeak-ng', voice: 'en-us', extraArgs: ['-s', '150']}
        ]
      };
    case 'hi':
      return {
        chain: [
          {engine: 'espeak-ng', voice: 'hi', extraArgs: ['-s', '150']},
          {engine: 'piper', voice: piper('hi_IN-pratham-medium'), extraArgs: ['--length-scale', '1.1']}
        ]
      };
    case 'hinglish':
    default:
      // Indian English prosody reads Romanised Hindi far better than US voices.
      return {
        chain: [
          {engine: 'espeak-ng', voice: 'en-in', extraArgs: ['-s', '150']},
          {engine: 'piper', voice: piper('en_US-lessac-medium'), extraArgs: ['--length-scale', '1.15']}
        ]
      };
  }
};

export interface SynthesizeOptions {
  text: string;
  language: Language;
  outWav: string;
  exec?: ExecFn;
  /** Override chain (tests / forced engine). */
  plan?: VoicePlan;
  piperVoices?: Partial<Record<Language, string>>;
}

/**
 * Synthesize speech to `outWav`, trying the chain in order. Throws with the
 * full attempt log if every engine fails — never silently produces silence.
 */
export const synthesizeSpeech = async (options: SynthesizeOptions): Promise<TtsResult> => {
  const exec = options.exec ?? defaultExec;
  const plan = options.plan ?? voicePlan(options.language, options.piperVoices);
  const attempts: TtsAttempt[] = [];

  for (const entry of plan.chain) {
    let cmd: string;
    let args: string[];
    if (entry.engine === 'piper') {
      // pip install piper-tts (piper1-gpl): python3 -m piper_tts -m <voice>
      // -f <out.wav> -- <text>, voices under $PIPER_DATA_DIR.
      const dataDir = process.env.PIPER_DATA_DIR;
      const model = dataDir ? path.join(dataDir, `${entry.voice}.onnx`) : null;
      if (!dataDir || !model || !existsSync(model)) {
        attempts.push({
          engine: 'piper',
          voice: entry.voice,
          ok: false,
          error: dataDir ? `voice model missing: ${model}` : 'PIPER_DATA_DIR not set'
        });
        continue;
      }
      cmd = 'python3';
      args = [
        '-m',
        'piper_tts',
        '-m',
        entry.voice,
        '--data-dir',
        dataDir,
        '-f',
        options.outWav,
        ...(entry.extraArgs ?? []),
        '--',
        options.text
      ];
      const res = await exec(cmd, args, {timeoutMs: 120_000});
      if (res.status === 0 && existsSync(options.outWav)) {
        attempts.push({engine: 'piper', voice: entry.voice, ok: true});
        return {engine: 'piper', voice: entry.voice, attempts};
      }
      attempts.push({engine: 'piper', voice: entry.voice, ok: false, error: res.stderr.slice(0, 300) || `exit ${res.status}`});
    } else {
      cmd = 'espeak-ng';
      args = ['-v', entry.voice, '-w', options.outWav, ...(entry.extraArgs ?? []), '--stdin'];
      const res = await exec(cmd, args, {stdin: options.text, timeoutMs: 60_000});
      if (res.status === 0 && existsSync(options.outWav)) {
        attempts.push({engine: 'espeak-ng', voice: entry.voice, ok: true});
        return {engine: 'espeak-ng', voice: entry.voice, attempts};
      }
      attempts.push({
        engine: 'espeak-ng',
        voice: entry.voice,
        ok: false,
        error: res.stderr.slice(0, 300) || `exit ${res.status}`
      });
    }
  }

  const detail = attempts.map((a) => `${a.engine}/${a.voice}: ${a.error ?? 'failed'}`).join(' | ');
  throw new Error(`TTS failed for language=${options.language} — ${detail}`);
};

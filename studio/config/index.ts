import defaults from '../../config/studio.defaults.json';

export type StudioEnvironment = 'development' | 'ci' | 'production';

export interface StudioConfig {
  /** Root directory that holds one folder per video project. */
  projectsDir: string;
  /** Root directory for rendered artifacts (videos, stills). */
  outputRoot: string;
  environment: StudioEnvironment;
  /** FFmpeg binary name or path. Rendering/post-processing runs in CI only. */
  ffmpegPath: string;
  /** Retention for uploaded CI artifacts (days). */
  artifactRetentionDays: number;
}

const resolveEnvironment = (env: Record<string, string | undefined>): StudioEnvironment => {
  const explicit = env.STUDIO_ENVIRONMENT?.toLowerCase();
  if (explicit === 'ci' || explicit === 'production' || explicit === 'development') {
    return explicit;
  }
  if (env.CI === 'true' || env.GITHUB_ACTIONS === 'true') {
    return 'ci';
  }
  return 'development';
};

/**
 * Build the effective studio configuration.
 * Precedence: environment variables > config/studio.defaults.json.
 * Environment variables use the STUDIO_ prefix (see .env.example / docs/SECRETS.md).
 */
export const loadConfig = (env: Record<string, string | undefined> = process.env): StudioConfig => {
  const retention = Number(env.STUDIO_ARTIFACT_RETENTION_DAYS ?? defaults.artifactRetentionDays);

  return {
    projectsDir: env.STUDIO_PROJECTS_DIR ?? defaults.projectsDir,
    outputRoot: env.STUDIO_OUTPUT_ROOT ?? defaults.outputRoot,
    environment: resolveEnvironment(env),
    ffmpegPath: env.STUDIO_FFMPEG_PATH ?? defaults.ffmpegPath,
    artifactRetentionDays:
      Number.isFinite(retention) && retention > 0 ? retention : defaults.artifactRetentionDays
  };
};

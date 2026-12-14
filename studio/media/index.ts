/**
 * Stock Media Engine orchestration (Stage A).
 *
 * For every storyboard scene: generate queries -> search keyless sources in
 * priority order (Wikimedia -> NASA -> Internet Archive -> optional Pexels) ->
 * rank against the real scene context -> download + validate integrity.
 * Source failures fall back to the next source; nothing unrelated is accepted.
 */
import {mediaManifestSchema, type AssetRecord, type MediaManifest, type SceneMediaResult} from './schema';
import {buildQueries} from './queries';
import {rankCandidates, RELEVANCE_THRESHOLD} from './rank';
import {downloadAsset} from './download';
import {defaultSources, type FetchFn, type MediaSource} from './sources';
import type {Storyboard, StoryboardScene} from '../storyboard/schema';

export * from './schema';
export * from './queries';
export * from './rank';
export * from './download';
export * from './sources';

export interface AcquireMediaOptions {
  storyboard: Storyboard;
  topic: string;
  projectId: string;
  assetsDir: string;
  sources?: MediaSource[];
  fetchFn?: FetchFn;
  env?: Record<string, string | undefined>;
  /** Polite delay between live requests (ms). Tests pass 0. */
  requestDelayMs?: number;
  now?: () => string;
  log?: (message: string) => void;
  /** How many validated assets to keep per scene (default 1). */
  maxPerScene?: number;
}

const sleep = (ms: number): Promise<void> =>
  ms > 0 ? new Promise((resolve) => setTimeout(resolve, ms)) : Promise.resolve();

const wantForScene = (scene: StoryboardScene): 'video' | 'image' => {
  const wantsFootage = scene.assetRequirements.some((r) => r.type === 'stock-footage');
  return wantsFootage ? 'video' : 'image';
};

const preferredTypesFor = (scene: StoryboardScene) =>
  scene.assetRequirements.map((r) => r.type);

export const acquireMedia = async (options: AcquireMediaOptions): Promise<MediaManifest> => {
  const now = options.now ?? (() => new Date().toISOString());
  const delay = options.requestDelayMs ?? 300;
  const log = options.log ?? (() => undefined);
  const maxPerScene = options.maxPerScene ?? 1;
  const env = options.env ?? {};
  const sources = (options.sources ?? defaultSources(options.fetchFn ?? fetch)).filter((s) =>
    s.available(env)
  );

  const sceneResults: SceneMediaResult[] = [];
  const globalWarnings: string[] = [];

  for (const scene of options.storyboard.scenes) {
    const want = wantForScene(scene);
    const queries = buildQueries(scene, {topic: options.topic});
    const assets: AssetRecord[] = [];
    const rejected: SceneMediaResult['rejected'] = [];
    const warnings: string[] = [];
    let searches = 0;

    queryLoop: for (const query of queries) {
      if (assets.length >= maxPerScene) {
        break;
      }
      for (const source of sources) {
        if (assets.length >= maxPerScene) {
          break queryLoop;
        }
        let candidates;
        try {
          await sleep(delay);
          searches++;
          candidates = await source.search(query, want, 4, env);
        } catch (error) {
          warnings.push(
            `${source.label} search failed for "${query}": ${error instanceof Error ? error.message : String(error)}`
          );
          continue; // fallback to next source
        }
        if (candidates.length === 0) {
          continue;
        }

        const {accepted, rejected: rej} = rankCandidates(candidates, {
          topic: options.topic,
          visualDescription: scene.visualDescription,
          caption: scene.caption,
          preferredTypes: preferredTypesFor(scene),
          want
        });
        rejected.push(...rej);

        for (const {candidate, score} of accepted) {
          if (assets.length >= maxPerScene) {
            break;
          }
          await sleep(delay);
          const download = await downloadAsset(candidate, {
            assetsDir: options.assetsDir,
            sceneId: scene.id,
            fetchFn: options.fetchFn
          });
          if (!download.ok) {
            warnings.push(
              `download failed for ${candidate.id} (${candidate.source}): ${download.error} — trying next candidate`
            );
            rejected.push({
              id: candidate.id,
              title: candidate.title,
              score: Number(score.toFixed(3)),
              reason: `download failed: ${download.error}`
            });
            continue;
          }
          assets.push({
            ...candidate,
            sceneId: scene.id,
            localPath: download.localPath as string,
            bytes: download.bytes as number,
            downloadedAt: now(),
            relevanceScore: Number(score.toFixed(3)),
            extension: download.extension as string,
            ...(download.width ? {width: download.width} : {}),
            ...(download.height ? {height: download.height} : {})
          });
          log(`  scene ${scene.id}: accepted ${candidate.source} "${candidate.title}" (score ${score.toFixed(2)})`);
        }
      }
    }

    if (assets.length === 0) {
      warnings.push(
        `no validated media for scene ${scene.id} after ${searches} searches — visual production will fill it`
      );
    }
    sceneResults.push({sceneId: scene.id, queries, assets, rejected, warnings});
    globalWarnings.push(...warnings);
  }

  return mediaManifestSchema.parse({
    schemaVersion: 1,
    projectId: options.projectId,
    generatedAt: now(),
    scenes: sceneResults,
    warnings: globalWarnings
  } satisfies Parameters<typeof mediaManifestSchema.parse>[0]);
};

/** Minimum accepted score — exported for docs/tests. */
export {RELEVANCE_THRESHOLD};

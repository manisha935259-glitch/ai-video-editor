/**
 * Search-query generation for the Stock Media Engine.
 * Produces multiple focused queries per scene from storyboard context.
 */
import type {StoryboardScene} from '../storyboard/schema';

export interface QueryOptions {
  topic: string;
  /** Max queries per scene. */
  max?: number;
}

const sanitize = (s: string): string =>
  s
    .toLowerCase()
    .replace(/[^\p{L}\p{N}\s-]/gu, ' ') // keep hyphens: "event-horizon" stays one token
    .replace(/\s+/g, ' ')
    .trim();

/** Extract salient keywords (long, non-stopword-ish) from free text. */
export const keywordsFrom = (text: string, limit = 4): string[] => {
  const stop = new Set([
    'the', 'and', 'with', 'that', 'this', 'from', 'into', 'over', 'under', 'while',
    'scene', 'shot', 'shows', 'showing', 'visual', 'footage', 'background', 'slow',
    'gentle', 'subtle', 'relevant', 'animated', 'style', 'frame'
  ]);
  const words = sanitize(text)
    .split(' ')
    .filter((w) => w.length >= 4 && !stop.has(w));
  return [...new Set(words)].slice(0, limit);
};

/**
 * Build ranked query variants for a scene:
 * requirement query > description keywords > caption keywords > topic.
 */
export const buildQueries = (scene: StoryboardScene, options: QueryOptions): string[] => {
  const max = options.max ?? 4;
  const topic = sanitize(options.topic);
  const queries: string[] = [];

  const push = (q: string): void => {
    const clean = sanitize(q);
    if (clean && clean.length >= 3 && !queries.includes(clean)) {
      queries.push(clean);
    }
  };

  for (const req of scene.assetRequirements) {
    push(req.query);
  }
  push(`${topic} ${keywordsFrom(scene.visualDescription, 3).join(' ')}`);
  for (const kw of keywordsFrom(scene.visualDescription, 3)) {
    push(`${topic} ${kw}`);
  }
  for (const kw of keywordsFrom(scene.caption, 2)) {
    push(`${topic} ${kw}`);
  }
  push(topic);

  return queries.slice(0, max);
};

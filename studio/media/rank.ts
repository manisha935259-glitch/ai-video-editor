/**
 * Relevance ranking: scores candidates against the actual scene context.
 * Rejected candidates are reported — unrelated media is never used silently.
 */
import {contentTokens} from '../research/extract';
import type {AssetCandidate} from './schema';

export interface RankContext {
  topic: string;
  visualDescription: string;
  caption: string;
  /** Preferred media types in priority order (from asset requirements). */
  preferredTypes: Array<'stock-footage' | 'scientific-illustration' | '2.5d-animation' | '3d-style'>;
  want: 'video' | 'image';
}

/** Minimum score for an asset to be accepted for a scene. */
export const RELEVANCE_THRESHOLD = 0.22;

const contextTokens = (ctx: RankContext): Set<string> => {
  const text = `${ctx.topic} ${ctx.visualDescription} ${ctx.caption} ${ctx.preferredTypes.join(' ')}`;
  return contentTokens(text);
};

export interface ScoredCandidate {
  candidate: AssetCandidate;
  score: number;
  reasons: string[];
}

export const scoreCandidate = (candidate: AssetCandidate, ctx: RankContext): ScoredCandidate => {
  const ctxTok = contextTokens(ctx);
  const candText = `${candidate.title} ${candidate.description} ${candidate.tags.join(' ')} ${candidate.matchedQuery}`;
  const candTok = contentTokens(candText);

  let overlap = 0;
  for (const t of candTok) {
    if (ctxTok.has(t)) {
      overlap++;
    }
  }
  const base = candTok.size > 0 ? overlap / Math.min(candTok.size, 12) : 0;
  const reasons: string[] = [`keyword-overlap=${overlap}/${candTok.size}`];
  // Base evidence is capped so quality signals (resolution, type, duration)
  // stay decisive instead of everything saturating at 1.0.
  let score = Math.min(0.5, base * 1.4);

  // Exact query phrase match is a strong signal.
  const query = candidate.matchedQuery.toLowerCase();
  if (query && candText.toLowerCase().includes(query)) {
    score += 0.25;
    reasons.push('exact-query-match');
  }

  // Media type fits an explicit scene requirement.
  const wantsVideo = ctx.preferredTypes.includes('stock-footage');
  if (ctx.want === 'video' && candidate.mediaType === 'video' && wantsVideo) {
    score += 0.15;
    reasons.push('type-preferred');
  }

  // Prefer HD.
  const width = candidate.width ?? 0;
  const height = candidate.height ?? 0;
  if ((width >= 1280 || height >= 720) && candidate.mediaType === 'image') {
    score += 0.1;
    reasons.push('hd-image');
  }
  if (width >= 1920 || height >= 1080) {
    score += 0.1;
    reasons.push('full-hd');
  }

  // Video duration sanity for scene usage.
  if (candidate.mediaType === 'video' && candidate.durationSeconds !== undefined) {
    if (candidate.durationSeconds >= 3 && candidate.durationSeconds <= 90) {
      score += 0.05;
      reasons.push('duration-fit');
    }
    if (candidate.durationSeconds < 2) {
      score -= 0.2;
      reasons.push('too-short');
    }
  }

  // Topic must appear somewhere — hard floor against random matches.
  const topicTokens = contentTokens(ctx.topic);
  const topicHit = [...topicTokens].some((t) => candTok.has(t));
  if (!topicHit && overlap < 3) {
    score = Math.min(score, 0.1);
    reasons.push('topic-miss');
  }

  return {candidate, score: Math.max(0, Math.min(1, score)), reasons};
};

export interface RankingResult {
  accepted: ScoredCandidate[];
  rejected: Array<{id: string; title: string; score: number; reason: string}>;
}

/** Score, sort and split candidates by the relevance threshold. */
export const rankCandidates = (candidates: AssetCandidate[], ctx: RankContext): RankingResult => {
  const scored = candidates.map((c) => scoreCandidate(c, ctx));
  scored.sort((a, b) => b.score - a.score);
  const accepted: ScoredCandidate[] = [];
  const rejected: RankingResult['rejected'] = [];
  for (const s of scored) {
    if (s.score >= RELEVANCE_THRESHOLD) {
      accepted.push(s);
    } else {
      rejected.push({
        id: s.candidate.id,
        title: s.candidate.title,
        score: Number(s.score.toFixed(3)),
        reason: `below threshold ${RELEVANCE_THRESHOLD} (${s.reasons.join(', ')})`
      });
    }
  }
  return {accepted, rejected};
};

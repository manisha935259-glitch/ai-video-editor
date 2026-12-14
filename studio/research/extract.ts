/**
 * Deterministic fact extraction and confidence classification.
 *
 * Confidence rules (no LLM, no paid API):
 *  - `verified`  — the same claim is corroborated by >=2 independent sources
 *                  (Wikipedia page + another page, or Wikipedia + arXiv), or it
 *                  is a concrete date/number claim that appears in >=2 sources.
 *  - `uncertain` — single-source claims and sentences carrying hedging language
 *                  ("may", "possibly", "estimated", ...).
 */
import type {Fact, FactCategory, ResearchSource} from './schema';

const HEDGE_PATTERNS = [
  /\bmay\b/i,
  /\bmight\b/i,
  /\bpossibly\b/i,
  /\bprobably\b/i,
  /\bperhaps\b/i,
  /\bsome scholars\b/i,
  /\bis estimated\b/i,
  /\bbelieved to\b/i,
  /\bsuggested\b/i,
  /\buncertain\b/i,
  /\bcontroversial\b/i
];

const SCIENCE_PATTERNS = [
  /\bquantum\b/i,
  /\bphysics\b/i,
  /\bchemical\b/i,
  /\bbiology\b/i,
  /\bgenes?\b/i,
  /\btheorem\b/i,
  /\bgravity\b/i,
  /\belectron\b/i,
  /\bmolecule\b/i,
  /\borbit\b/i,
  /\brelativity\b/i,
  /\balgorithm\b/i
];

const STOPWORDS = new Set([
  'the','a','an','and','or','but','of','in','on','at','to','for','with','as','by','is','are',
  'was','were','be','been','it','its','that','this','from','into','than','then','also','who',
  'which','their','his','her','they','we','you','not','has','have','had','can','will','would'
]);

/** Split a plain-text extract into candidate sentences (Latin + Devanagari). */
export const splitSentences = (text: string): string[] =>
  text
    .replace(/\n+/g, ' ')
    // Drop citation markers like [1] or [संदर्भ] before splitting.
    .replace(/\[\d+\]/g, ' ')
    .replace(/\[[^\]]{1,20}\]/g, ' ')
    // Latin: split after . ! ? (or the | separator some Wikipedia pages use)
    // + whitespace before the next letter/quote.
    // Devanagari: split after danda (।) even without a following space.
    .split(/(?<=[.!?|])\s+(?=[\p{Lu}\p{Lo}"'(])|(?<=।)/u)
    .map((s) => s.replace(/\s+/g, ' ').trim())
    .filter((s) => s.length >= 30 && s.length <= 400);

const classify = (sentence: string): FactCategory => {
  if (/\b\d{1,2}\s+(January|February|March|April|May|June|July|August|September|October|November|December)\s+\d{4}\b/.test(sentence) ||
      /\b\d{4}\b/.test(sentence) && /\b(born|died|founded|discovered|launched|established|created|first)\b/i.test(sentence)) {
    return 'date';
  }
  if (/\b\d[\d,.]*\s?(%|percent|km|kg|million|billion|trillion|light-years|au|px|meters?|kilometers?)\b/i.test(sentence)) {
    return 'number';
  }
  if (SCIENCE_PATTERNS.some((p) => p.test(sentence))) {
    return 'scientific';
  }
  if (/^(what|who|is|are)\b/i.test(sentence) && sentence.includes(' is ')) {
    return 'definition';
  }
  if (/\b(was|were|is|announced|occurred|happened|launched|built|developed)\b/i.test(sentence)) {
    return 'event';
  }
  return 'other';
};

const isHedged = (sentence: string): boolean => HEDGE_PATTERNS.some((p) => p.test(sentence));

const isSkippable = (sentence: string): boolean =>
  /^(see also|references|external links|further reading|notes)/i.test(sentence) ||
  /^\[\d+\]/.test(sentence) ||
  sentence.includes(' may refer to ') ||
  /citation needed/i.test(sentence);

const normalize = (s: string): string =>
  s
    .toLowerCase()
    // Keep combining marks (\p{M}) — Devanagari vowel signs/virama are marks
    // and stripping them shatters Hindi words into unusable fragments.
    .replace(/[^\p{L}\p{N}\p{M}\s]/gu, ' ')
    .split(/\s+/)
    .filter((w) => w.length > 2 && !STOPWORDS.has(w))
    .join(' ');

/** Content-word shingles used for cross-source corroboration. */
export const contentTokens = (s: string): Set<string> =>
  new Set(normalize(s).split(' ').filter(Boolean));

/**
 * How many distinct sources share enough content tokens with the sentence.
 * >=2 sources corroborate => verified.
 */
export const corroboratingSourceCount = (sentence: string, sourceTokens: Map<string, Set<string>>): number => {
  const tokens = contentTokens(sentence);
  if (tokens.size === 0) {
    return 0;
  }
  let count = 0;
  for (const [, sourceTok] of sourceTokens) {
    let overlap = 0;
    for (const t of tokens) {
      if (sourceTok.has(t)) {
        overlap++;
      }
    }
    // Require at least half of the sentence's content words in the source.
    if (overlap >= Math.max(2, Math.ceil(tokens.size * 0.5))) {
      count++;
    }
  }
  return count;
};

export interface ExtractOptions {
  /** Source id used for facts extracted from the primary page. */
  primarySourceId: string;
  /**
   * Content tokens for EVERY source (primary + corroborating pages/arXiv),
   * keyed by source id. The corroboration pass compares fact sentences
   * against each non-primary entry.
   */
  sourceTokens: Map<string, Set<string>>;
}

export interface FactExtractionResult {
  facts: Fact[];
  /** Sentences skipped with a reason (transparency for tests/logs). */
  skipped: Array<{text: string; reason: string}>;
}

let factCounter = 0;
const nextFactId = (): string => {
  factCounter += 1;
  return `fact-${String(factCounter).padStart(3, '0')}`;
};

/** Reset the id counter — tests rely on deterministic ids per run. */
export const resetFactIds = (): void => {
  factCounter = 0;
};

/**
 * Extract facts from one or more extracts. The primary extract's sentences are
 * the candidates; other texts only serve as corroboration.
 */
export const extractFacts = (
  primaryExtract: string,
  options: ExtractOptions
): FactExtractionResult => {
  const facts: Fact[] = [];
  const skipped: Array<{text: string; reason: string}> = [];
  const seen = new Set<string>();

  for (const sentence of splitSentences(primaryExtract)) {
    if (isSkippable(sentence)) {
      skipped.push({text: sentence, reason: 'boilerplate'});
      continue;
    }
    const key = normalize(sentence);
    if (key.length < 20 || seen.has(key)) {
      skipped.push({text: sentence, reason: 'too-short-or-duplicate'});
      continue;
    }
    seen.add(key);

    const category = classify(sentence);
    facts.push({
      id: nextFactId(),
      text: sentence,
      category,
      // Confidence + real source ids are resolved in the corroboration pass.
      confidence: 'uncertain',
      sourceIds: [options.primarySourceId],
      context: sentence.slice(0, 160)
    });
  }

  // Corroboration pass: count independent sources sharing enough content words.
  for (const fact of facts) {
    const ids = [options.primarySourceId];
    for (const [sourceId] of options.sourceTokens) {
      if (sourceId === options.primarySourceId) {
        continue;
      }
      const single = new Map([[sourceId, options.sourceTokens.get(sourceId)!]]);
      if (corroboratingSourceCount(fact.text, single) >= 1) {
        ids.push(sourceId);
      }
    }
    fact.sourceIds = ids;
    fact.confidence = ids.length >= 2 && !isHedged(fact.text) ? 'verified' : 'uncertain';
  }

  return {facts, skipped};
};

/** Build a source token index for a source id + text. */
export const indexSource = (sourceId: string, text: string, into: Map<string, Set<string>>): void => {
  into.set(sourceId, contentTokens(text));
};

export type {ResearchSource};

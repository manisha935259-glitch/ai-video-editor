import {
  researchReportSchema,
  type ResearchReport,
  type ResearchSource
} from './schema';
import {extractFacts, indexSource, resetFactIds, splitSentences} from './extract';
import type {SourceClient} from './sources';

export * from './schema';
export * from './sources';
export * from './extract';

export interface ResearchOptions {
  topic: string;
  /** 'hinglish' researches Hindi Wikipedia (facts in Hindi), scaffolding comes later. */
  requestedLanguage: 'en' | 'hinglish';
  client: SourceClient;
  /** Injected clock for deterministic tests. */
  now?: () => string;
  /** Max secondary Wikipedia pages fetched for corroboration. */
  secondaryPages?: number;
  /** Max arXiv entries indexed for scientific corroboration. */
  arxivResults?: number;
}

const slugSourceId = (kind: string, n: number): string => `${kind}-${n}`;

/**
 * Run the research pipeline for a topic.
 * Throws when no sources can be reached or no facts can be extracted —
 * callers (CLI/workflow) turn that into a failed job with an error report.
 */
export const runResearch = async (options: ResearchOptions): Promise<ResearchReport> => {
  const {topic, requestedLanguage, client} = options;
  const now = options.now ?? (() => new Date().toISOString());
  const secondaryPages = options.secondaryPages ?? 2;
  const arxivResults = options.arxivResults ?? 2;

  let lang: 'en' | 'hi' = requestedLanguage === 'hinglish' ? 'hi' : 'en';
  const warnings: string[] = [];
  resetFactIds();

  // 1. Locate candidate pages for the topic.
  let hits = await client.searchPages(topic, lang, 3);
  if (hits.length === 0 && lang === 'hi') {
    warnings.push(`No Hindi Wikipedia results for "${topic}" — falling back to English sources.`);
    lang = 'en';
    hits = await client.searchPages(topic, lang, 3);
  }
  if (hits.length === 0) {
    throw new Error(`Research failed: no Wikipedia results for "${topic}"`);
  }

  const sources: ResearchSource[] = [];
  const sourceTokens = new Map<string, Set<string>>();
  const fetchedAt = now();

  // 2. Primary extract — try candidates in order until one yields an extract.
  let primary: {title: string; url: string; extract: string; lede: string} | null = null;
  let primaryId = '';
  const triedTitles: string[] = [];
  for (const hit of hits) {
    try {
      const extract = await client.fetchExtract(hit.title, lang);
      primaryId = slugSourceId('wiki', 1);
      primary = extract;
      sources.push({
        id: primaryId,
        title: extract.title,
        url: extract.url,
        kind: 'wikipedia',
        fetchedAt,
        ok: true
      });
      break;
    } catch (error) {
      triedTitles.push(hit.title);
      warnings.push(
        `Primary extract failed for "${hit.title}": ${error instanceof Error ? error.message : String(error)}`
      );
    }
  }
  if (!primary) {
    throw new Error(
      `Research failed: could not fetch any extract for "${topic}" (tried: ${triedTitles.join(', ')})`
    );
  }

  // 3. Secondary Wikipedia pages for corroboration (non-fatal on failure).
  let wikiCounter = 1;
  for (const hit of hits) {
    if (sources.length >= 1 + secondaryPages) {
      break;
    }
    if (hit.title === primary.title) {
      continue;
    }
    wikiCounter += 1;
    const id = slugSourceId('wiki', wikiCounter);
    try {
      const extract = await client.fetchExtract(hit.title, lang);
      sources.push({id, title: extract.title, url: extract.url, kind: 'wikipedia', fetchedAt, ok: true});
      indexSource(id, extract.extract, sourceTokens);
    } catch (error) {
      warnings.push(
        `Secondary source failed for "${hit.title}": ${error instanceof Error ? error.message : String(error)}`
      );
      sources.push({
        id,
        title: hit.title,
        url: `https://${lang}.wikipedia.org/wiki/${encodeURIComponent(hit.title)}`,
        kind: 'wikipedia',
        fetchedAt,
        ok: false
      });
    }
  }

  // 4. arXiv for scientific corroboration (non-fatal — topics may be non-science).
  if (arxivResults > 0) {
    try {
      const arxivHits = await client.searchArxiv(topic, arxivResults);
      arxivHits.forEach((entry, i) => {
        const id = slugSourceId('arxiv', i + 1);
        sources.push({
          id,
          title: entry.title,
          url: entry.id,
          kind: 'arxiv',
          fetchedAt,
          ok: true
        });
        indexSource(id, `${entry.title} ${entry.summary}`, sourceTokens);
      });
      if (arxivHits.length === 0) {
        warnings.push(`No arXiv results for "${topic}" (fine for non-scientific topics).`);
      }
    } catch (error) {
      warnings.push(`arXiv unavailable: ${error instanceof Error ? error.message : String(error)}`);
      sources.push({
        id: 'arxiv-1',
        title: 'arXiv (unavailable)',
        url: 'https://arxiv.org',
        kind: 'arxiv',
        fetchedAt,
        ok: false
      });
    }
  }

  // 5. Index the primary page and extract facts from it.
  indexSource(primaryId, primary.extract, sourceTokens);
  const {facts, skipped} = extractFacts(primary.extract, {primarySourceId: primaryId, sourceTokens});

  if (facts.length === 0) {
    throw new Error(
      `Research failed: extracted 0 facts from "${primary.title}" (${skipped.length} sentences skipped)`
    );
  }
  if (facts.length < 3) {
    const splitCount = splitSentences(primary.extract).length;
    const skippedSummary = skipped.reduce<Record<string, number>>((acc, s) => {
      acc[s.reason] = (acc[s.reason] ?? 0) + 1;
      return acc;
    }, {});
    warnings.push(
      `Only ${facts.length} facts extracted from "${primary.title}" — script will be short. ` +
        `(candidates=${splitCount} skipped=${JSON.stringify(skippedSummary)}) ` +
        `EXTRACT<<<${primary.extract.slice(0, 3500)}>>>`
    );
  }

  const report = researchReportSchema.parse({
    schemaVersion: 1,
    topic,
    language: lang,
    requestedLanguage,
    generatedAt: now(),
    sources,
    facts,
    overview: primary.lede,
    warnings
  } satisfies Parameters<typeof researchReportSchema.parse>[0]);

  return report;
};

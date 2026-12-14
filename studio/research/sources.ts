/**
 * Source clients for the Research Engine.
 *
 * All sources are free and require no API key:
 *  - Wikipedia MediaWiki action API (search + plain-text extracts)
 *  - arXiv API (Atom feed, science preprints)
 *
 * `FixtureSourceClient` replays recorded responses for offline tests — the
 * sandbox and local dev machines may not have outbound network access, while
 * GitHub Actions runners do (the live client is exercised by phase2.yml).
 */

export interface SearchHit {
  title: string;
  pageid: number;
}

export interface ExtractResult {
  title: string;
  url: string;
  /** Full plain-text extract (may be truncated by the caller). */
  extract: string;
  /** Short lede/summary paragraph. */
  lede: string;
}

export interface ArxivResult {
  id: string;
  title: string;
  summary: string;
  published: string;
}

export interface SourceClient {
  searchPages(query: string, lang: 'en' | 'hi', limit: number): Promise<SearchHit[]>;
  fetchExtract(title: string, lang: 'en' | 'hi'): Promise<ExtractResult>;
  searchArxiv(query: string, limit: number): Promise<ArxivResult[]>;
}

const USER_AGENT = 'ai-video-editor-phase2/1.0 (GitHub Actions research pipeline)';

const getJson = async (url: string): Promise<unknown> => {
  const res = await fetch(url, {headers: {'User-Agent': USER_AGENT}});
  if (!res.ok) {
    throw new Error(`Source request failed (${res.status}) for ${url}`);
  }
  return (await res.json()) as unknown;
};

const stripHtml = (s: string): string =>
  s
    .replace(/<[^>]*>/g, '')
    .replace(/&quot;/g, '"')
    .replace(/&#039;|&apos;/g, "'")
    .replace(/&amp;/g, '&')
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/\s+/g, ' ')
    .trim();

/** Live client — real network calls. Only used where internet is available. */
export class WikipediaArxivClient implements SourceClient {
  async searchPages(query: string, lang: 'en' | 'hi', limit: number): Promise<SearchHit[]> {
    const url =
      `https://${lang}.wikipedia.org/w/api.php?action=query&list=search&srnamespace=0` +
      `&srlimit=${limit}&format=json&origin=*&srsearch=${encodeURIComponent(query)}`;
    const data = (await getJson(url)) as {
      query?: {search?: Array<{title: string; pageid: number}>};
    };
    return (data.query?.search ?? []).map((hit) => ({title: hit.title, pageid: hit.pageid}));
  }

  async fetchExtract(title: string, lang: 'en' | 'hi'): Promise<ExtractResult> {
    const url =
      `https://${lang}.wikipedia.org/w/api.php?action=query&prop=extracts|info` +
      `&inprop=url&explaintext=1&exsectionformat=plain&redirects=1` +
      `&titles=${encodeURIComponent(title)}&format=json&origin=*&exchars=8000`;
    const data = (await getJson(url)) as {
      query?: {
        pages?: Record<
          string,
          {title: string; extract?: string; fullurl?: string; missing?: unknown}
        >;
      };
    };
    const pages = data.query?.pages ?? {};
    const page = Object.values(pages)[0];
    if (!page || page.missing !== undefined || !page.extract) {
      throw new Error(`Wikipedia extract not found for "${title}" (${lang})`);
    }
    const extract = page.extract;
    const lede = extract.split(/\n\n+/)[0] ?? extract;
    return {
      title: page.title,
      url: page.fullurl ?? `https://${lang}.wikipedia.org/wiki/${encodeURIComponent(page.title)}`,
      extract,
      lede: stripHtml(lede)
    };
  }

  async searchArxiv(query: string, limit: number): Promise<ArxivResult[]> {
    const url =
      `https://export.arxiv.org/api/query?search_query=all:${encodeURIComponent(query)}` +
      `&start=0&max_results=${limit}`;
    const res = await fetch(url, {headers: {'User-Agent': USER_AGENT}});
    if (!res.ok) {
      throw new Error(`arXiv request failed (${res.status})`);
    }
    const xml = await res.text();
    return parseArxivFeed(xml);
  }
}

/** Minimal Atom feed parser (arXiv) — no external XML dependency. */
export const parseArxivFeed = (xml: string): ArxivResult[] => {
  const entries = [...xml.matchAll(/<entry>([\s\S]*?)<\/entry>/g)].map((m) => m[1]);
  const results: ArxivResult[] = [];
  for (const entry of entries) {
    const title = (entry.match(/<title>([\s\S]*?)<\/title>/)?.[1] ?? '').replace(/\s+/g, ' ').trim();
    const id = (entry.match(/<id>([\s\S]*?)<\/id>/)?.[1] ?? '').trim();
    const summary = (entry.match(/<summary>([\s\S]*?)<\/summary>/)?.[1] ?? '')
      .replace(/\s+/g, ' ')
      .trim();
    const published = (entry.match(/<published>([\s\S]*?)<\/published>/)?.[1] ?? '').trim();
    if (title && id) {
      results.push({id, title, summary, published});
    }
  }
  return results;
};

/**
 * Replays recorded API responses from a fixture directory for offline runs:
 *   <dir>/search-<lang>-<slug>.json
 *   <dir>/extract-<lang>-<slug>.json
 *   <dir>/arxiv-<slug>.json
 */
export class FixtureSourceClient implements SourceClient {
  constructor(private readonly dir: string) {}

  private async load<T>(name: string): Promise<T> {
    const {readFileSync} = await import('node:fs');
    const path = await import('node:path');
    const file = path.join(this.dir, name);
    return JSON.parse(readFileSync(file, 'utf8')) as T;
  }

  private static slug(query: string): string {
    return query.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '');
  }

  async searchPages(query: string, lang: 'en' | 'hi', limit: number): Promise<SearchHit[]> {
    try {
      const hits = await this.load<{query: {search: SearchHit[]}}>(
        `search-${lang}-${FixtureSourceClient.slug(query)}.json`
      );
      return (hits.query?.search ?? []).slice(0, limit);
    } catch (error) {
      // A missing search fixture means "no results for this topic".
      if ((error as NodeJS.ErrnoException).code === 'ENOENT') {
        return [];
      }
      throw error;
    }
  }

  async fetchExtract(title: string, lang: 'en' | 'hi'): Promise<ExtractResult> {
    const data = await this.load<{
      query: {pages: Record<string, {title: string; extract?: string; fullurl?: string}>};
    }>(`extract-${lang}-${FixtureSourceClient.slug(title)}.json`);
    const page = Object.values(data.query.pages)[0];
    if (!page?.extract) {
      throw new Error(`Fixture extract missing for "${title}"`);
    }
    const lede = page.extract.split(/\n\n+/)[0] ?? page.extract;
    return {
      title: page.title,
      url: page.fullurl ?? `https://${lang}.wikipedia.org/wiki/${encodeURIComponent(page.title)}`,
      extract: page.extract,
      lede
    };
  }

  async searchArxiv(query: string, limit: number): Promise<ArxivResult[]> {
    const {readFileSync} = await import('node:fs');
    const path = await import('node:path');
    const xml = readFileSync(
      path.join(this.dir, `arxiv-${FixtureSourceClient.slug(query)}.xml`),
      'utf8'
    );
    return parseArxivFeed(xml).slice(0, limit);
  }
}

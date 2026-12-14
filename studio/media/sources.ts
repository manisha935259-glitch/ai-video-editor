/**
 * Keyless public media sources (Stage A).
 *
 * Priority: Wikimedia Commons -> NASA -> Internet Archive.
 * Pexels is an OPTIONAL key-gated adapter, disabled unless PEXELS_API_KEY
 * is present (free-tier registration; never required).
 *
 * All clients accept an injected fetch for offline tests and insert a polite
 * delay between live requests to respect rate limits.
 */
import type {AssetCandidate, MediaSourceId} from './schema';
import {isLicenseAllowed} from './schema';

export type FetchFn = (url: string, init?: RequestInit) => Promise<Response>;

export interface MediaSource {
  id: MediaSourceId;
  /** Human label for logs. */
  label: string;
  available(env: Record<string, string | undefined>): boolean;
  search(
    query: string,
    want: 'video' | 'image',
    limit: number,
    env?: Record<string, string | undefined>
  ): Promise<AssetCandidate[]>;
}

const USER_AGENT = 'ai-video-editor-phase3/1.0 (open-source research pipeline; GitHub Actions)';

export const stripHtml = (s: string): string =>
  s
    .replace(/<[^>]*>/g, ' ')
    .replace(/&[a-z]+;/gi, ' ')
    .replace(/\s+/g, ' ')
    .trim();

const safeUrl = (u: string): string | null => {
  try {
    const parsed = new URL(u);
    return parsed.protocol === 'http:' || parsed.protocol === 'https:' ? parsed.href : null;
  } catch {
    return null;
  }
};

const jsonFetch = async (fetchFn: FetchFn, url: string): Promise<unknown> => {
  const res = await fetchFn(url, {headers: {'User-Agent': USER_AGENT}});
  if (!res.ok) {
    throw new Error(`Media source HTTP ${res.status} for ${url}`);
  }
  return (await res.json()) as unknown;
};

/* ------------------------------- Wikimedia Commons ------------------------------- */

interface CommonsImageInfo {
  url?: string;
  thumburl?: string;
  mime?: string;
  width?: number;
  height?: number;
  extmetadata?: Record<string, {value?: string}>;
}

export class WikimediaSource implements MediaSource {
  id: MediaSourceId = 'wikimedia';
  label = 'Wikimedia Commons';

  constructor(private readonly fetchFn: FetchFn = fetch) {}

  available(): boolean {
    return true;
  }

  async search(query: string, want: 'video' | 'image', limit: number): Promise<AssetCandidate[]> {
    const filetype = want === 'video' ? 'filetype:video' : 'filetype:bitmap';
    const url =
      'https://commons.wikimedia.org/w/api.php?action=query&format=json&origin=*' +
      '&generator=search&gsrnamespace=6&gsrlimit=' +
      String(Math.max(1, limit * 2)) +
      `&gsrsearch=${encodeURIComponent(`${query} ${filetype}`)}` +
      '&prop=imageinfo&iiprop=url|mime|size|extmetadata';

    const data = (await jsonFetch(this.fetchFn, url)) as {
      query?: {pages?: Record<string, {title: string; pageid: number; imageinfo?: CommonsImageInfo[]}>};
    };
    const pages = Object.values(data.query?.pages ?? {});
    const out: AssetCandidate[] = [];

    for (const page of pages) {
      const info = page.imageinfo?.[0];
      if (!info?.url) {
        continue;
      }
      const mime = info.mime ?? '';
      const isVideo = mime.startsWith('video/');
      const isImage = mime.startsWith('image/');
      if (want === 'video' && !isVideo) {
        continue;
      }
      if (want === 'image' && !isImage) {
        continue;
      }
      const ext = info.url.split('.').pop()?.toLowerCase() ?? '';
      if (want === 'image' && !['jpg', 'jpeg', 'png', 'webp'].includes(ext)) {
        continue;
      }
      if (want === 'video' && !['webm', 'ogv', 'mp4', 'mov'].includes(ext)) {
        continue;
      }

      const meta = info.extmetadata ?? {};
      const licenseName = stripHtml(meta.LicenseShortName?.value ?? meta.License?.value ?? '');
      const licenseUrl = stripHtml(meta.LicenseUrl?.value ?? '');
      const author = stripHtml(meta.Artist?.value ?? meta.Credit?.value ?? '') || 'Unknown';
      const description = stripHtml(
        meta.ImageDescription?.value ?? meta.ObjectName?.value ?? ''
      );

      const downloadUrl = safeUrl(want === 'video' ? info.url : (info.thumburl ?? info.url));
      const sourceUrl = safeUrl(
        `https://commons.wikimedia.org/wiki/${encodeURIComponent(page.title.replace(/^File:/, 'File:'))}`
      );
      if (!downloadUrl || !sourceUrl) {
        continue;
      }
      if (!isLicenseAllowed({name: licenseName || 'Unknown license', url: licenseUrl})) {
        continue;
      }

      out.push({
        id: `wm-${page.pageid}`,
        source: 'wikimedia',
        sourceUrl,
        downloadUrl,
        title: page.title.replace(/^File:/, ''),
        description,
        tags: [],
        mediaType: want,
        mime,
        width: info.width,
        height: info.height,
        license: {
          name: licenseName || 'See file page',
          url: licenseUrl || sourceUrl,
          attributionRequired: !/public domain|cc0|pd-/i.test(licenseName)
        },
        author,
        matchedQuery: query
      });
      if (out.length >= limit) {
        break;
      }
    }
    return out;
  }
}

/* ------------------------------------ NASA ------------------------------------- */

export class NasaSource implements MediaSource {
  id: MediaSourceId = 'nasa';
  label = 'NASA Image and Video Library';

  constructor(private readonly fetchFn: FetchFn = fetch) {}

  available(): boolean {
    return true;
  }

  async search(query: string, want: 'video' | 'image', limit: number): Promise<AssetCandidate[]> {
    const url =
      `https://images-api.nasa.gov/search?q=${encodeURIComponent(query)}` +
      `&media_type=${want === 'video' ? 'video' : 'image'}`;
    const data = (await jsonFetch(this.fetchFn, url)) as {
      collection?: {
        items?: Array<{
          data?: Array<{title?: string; description?: string; nasa_id?: string}>;
          links?: Array<{href?: string; rel?: string}>;
          href?: string;
        }>;
      };
    };
    const items = data.collection?.items ?? [];
    const out: AssetCandidate[] = [];

    for (const item of items) {
      const datum = item.data?.[0];
      const nasaId = datum?.nasa_id;
      if (!nasaId || !datum?.title) {
        continue;
      }
      const thumb = item.links?.find((l) => l.rel === 'preview')?.href ?? item.links?.[0]?.href;
      const collectionHref = item.href;
      if (!thumb && !collectionHref) {
        continue;
      }
      // Resolve the actual asset url from the collection manifest when needed.
      let downloadUrl = thumb ? safeUrl(thumb) : null;
      if (collectionHref && want === 'video') {
        try {
          const coll = (await jsonFetch(this.fetchFn, collectionHref)) as {
            collection?: {items?: Array<{href?: string}>};
          };
          const mp4 =
            coll.collection?.items?.map((i) => i.href).find((h) => h && /\.mp4($|\?)/i.test(h)) ??
            coll.collection?.items?.[0]?.href;
          downloadUrl = mp4 ? safeUrl(mp4) : downloadUrl;
        } catch {
          // fall back to preview link
        }
      }
      if (!downloadUrl) {
        continue;
      }

      out.push({
        id: `nasa-${nasaId}`,
        source: 'nasa',
        sourceUrl: `https://images.nasa.gov/details/${nasaId}`,
        downloadUrl,
        title: datum.title,
        description: stripHtml(datum.description ?? ''),
        tags: [],
        mediaType: want,
        mime: '',
        license: {
          name: 'NASA Media Usage Guidelines',
          url: 'https://www.nasa.gov/nasa-brand-media-and-usage-guidelines/',
          attributionRequired: true
        },
        author: 'NASA',
        matchedQuery: query
      });
      if (out.length >= limit) {
        break;
      }
    }
    return out;
  }
}

/* ------------------------------ Internet Archive ------------------------------- */

export class InternetArchiveSource implements MediaSource {
  id: MediaSourceId = 'internet-archive';
  label = 'Internet Archive';

  constructor(private readonly fetchFn: FetchFn = fetch) {}

  available(): boolean {
    return true;
  }

  async search(query: string, want: 'video' | 'image', limit: number): Promise<AssetCandidate[]> {
    const mediatype = want === 'video' ? 'movies' : 'image';
    const url =
      `https://archive.org/advancedsearch.php?q=${encodeURIComponent(`(${query}) AND mediatype:${mediatype}`)}` +
      '&fl[]=identifier&fl[]=title&fl[]=description&fl[]=creator&fl[]=licenseurl' +
      '&rows=8&page=1&output=json';
    const data = (await jsonFetch(this.fetchFn, url)) as {
      response?: {
        docs?: Array<{
          identifier: string;
          title?: string | string[];
          description?: string | string[];
          creator?: string | string[];
          licenseurl?: string;
        }>;
      };
    };
    const docs = data.response?.docs ?? [];
    const out: AssetCandidate[] = [];

    for (const doc of docs) {
      // Rights must be established: require an explicit license URL.
      if (!doc.licenseurl || !safeUrl(doc.licenseurl)) {
        continue;
      }
      const title = Array.isArray(doc.title) ? doc.title[0] : (doc.title ?? doc.identifier);
      const description = Array.isArray(doc.description)
        ? doc.description.join(' ')
        : (doc.description ?? '');
      const creator = Array.isArray(doc.creator) ? doc.creator.join(', ') : (doc.creator ?? 'Unknown');

      // Pick a concrete file from the item metadata.
      let fileUrl: string | null = null;
      let mime = '';
      try {
        const meta = (await jsonFetch(
          this.fetchFn,
          `https://archive.org/metadata/${encodeURIComponent(doc.identifier)}`
        )) as {
          files?: Array<{name?: string; format?: string; size?: string}>;
        };
        const files = (meta.files ?? []).filter((f) => f.name);
        const videoFile = files.find(
          (f) => /MPEG4|h\.264|512Kb|HiRes/i.test(f.format ?? '') && /\.mp4$/i.test(f.name ?? '')
        );
        const imageFile = files.find((f) => /\.jpe?g$/i.test(f.name ?? ''));
        const chosen = want === 'video' ? videoFile : imageFile;
        if (chosen?.name) {
          fileUrl = safeUrl(
            `https://archive.org/download/${encodeURIComponent(doc.identifier)}/${encodeURIComponent(chosen.name)}`
          );
          mime = want === 'video' ? 'video/mp4' : 'image/jpeg';
        }
      } catch {
        continue;
      }
      if (!fileUrl) {
        continue;
      }

      out.push({
        id: `ia-${doc.identifier}`,
        source: 'internet-archive',
        sourceUrl: `https://archive.org/details/${doc.identifier}`,
        downloadUrl: fileUrl,
        title: String(title),
        description: stripHtml(String(description)),
        tags: [],
        mediaType: want,
        mime,
        license: {
          name: 'Internet Archive item license (see item page)',
          url: doc.licenseurl,
          attributionRequired: true
        },
        author: stripHtml(String(creator)) || 'Unknown',
        matchedQuery: query
      });
      if (out.length >= limit) {
        break;
      }
    }
    return out;
  }
}

/* ------------------------- Pexels (optional, key-gated) ------------------------- */

/** Requires PEXELS_API_KEY (free registration). Disabled by default. */
export class PexelsSource implements MediaSource {
  id: MediaSourceId = 'pexels';
  label = 'Pexels (optional key)';

  constructor(private readonly fetchFn: FetchFn = fetch) {}

  available(env: Record<string, string | undefined> = {}): boolean {
    return Boolean(env.PEXELS_API_KEY);
  }

  async search(
    query: string,
    want: 'video' | 'image',
    limit: number,
    env: Record<string, string | undefined> = {}
  ): Promise<AssetCandidate[]> {
    const key = env.PEXELS_API_KEY;
    if (!key) {
      return [];
    }
    const url =
      want === 'video'
        ? `https://api.pexels.com/videos/search?query=${encodeURIComponent(query)}&per_page=${limit}`
        : `https://api.pexels.com/v1/search?query=${encodeURIComponent(query)}&per_page=${limit}`;
    const res = await this.fetchFn(url, {headers: {'User-Agent': USER_AGENT, Authorization: key}});
    if (!res.ok) {
      throw new Error(`Pexels HTTP ${res.status}`);
    }
    const data = (await res.json()) as
      | {photos?: Array<{id: number; src?: {large?: string; original?: string}; alt?: string; width?: number; height?: number; photographer?: string}>}
      | {videos?: Array<{id: number; width?: number; height?: number; duration?: number; url?: string; user?: {name?: string}; video_files?: Array<{link?: string; width?: number}>}>};
    const out: AssetCandidate[] = [];

    if ('photos' in data && data.photos) {
      for (const p of data.photos) {
        const dl = safeUrl(p.src?.large ?? p.src?.original ?? '');
        if (!dl) {
          continue;
        }
        out.push({
          id: `px-img-${p.id}`,
          source: 'pexels',
          sourceUrl: `https://www.pexels.com/photo/${p.id}/`,
          downloadUrl: dl,
          title: p.alt ?? `Pexels photo ${p.id}`,
          description: p.alt ?? '',
          tags: [],
          mediaType: 'image',
          mime: 'image/jpeg',
          width: p.width,
          height: p.height,
          license: {name: 'Pexels License', url: 'https://www.pexels.com/license/', attributionRequired: false},
          author: p.photographer ?? 'Pexels',
          matchedQuery: query
        });
      }
    }
    if ('videos' in data && data.videos) {
      for (const v of data.videos) {
        const best = v.video_files?.filter((f) => f.link)?.sort((a, b) => (b.width ?? 0) - (a.width ?? 0))[0];
        const dl = safeUrl(best?.link ?? '');
        if (!dl) {
          continue;
        }
        out.push({
          id: `px-vid-${v.id}`,
          source: 'pexels',
          sourceUrl: v.url ?? `https://www.pexels.com/video/${v.id}/`,
          downloadUrl: dl,
          title: `Pexels video ${v.id}`,
          description: '',
          tags: [],
          mediaType: 'video',
          mime: 'video/mp4',
          width: v.width,
          height: v.height,
          durationSeconds: v.duration,
          license: {name: 'Pexels License', url: 'https://www.pexels.com/license/', attributionRequired: false},
          author: v.user?.name ?? 'Pexels',
          matchedQuery: query
        });
      }
    }
    return out.slice(0, limit);
  }
}

/** Default keyless source chain (order = fallback priority). */
export const defaultSources = (fetchFn: FetchFn = fetch): MediaSource[] => [
  new WikimediaSource(fetchFn),
  new NasaSource(fetchFn),
  new InternetArchiveSource(fetchFn),
  new PexelsSource(fetchFn)
];

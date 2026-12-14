/**
 * Asset download with integrity validation.
 * A file is only accepted when its magic bytes and (for images) a real decode
 * confirm it is a valid media file.
 */
import {writeFileSync, mkdirSync} from 'node:fs';
import path from 'node:path';
import type {AssetCandidate} from './schema';
import type {FetchFn} from './sources';

export interface DownloadResult {
  ok: boolean;
  localPath?: string;
  bytes?: number;
  extension?: string;
  width?: number;
  height?: number;
  error?: string;
}

const extFromMimeOrUrl = (candidate: AssetCandidate, mime: string): string => {
  const urlExt = candidate.downloadUrl.split('?')[0].split('.').pop()?.toLowerCase() ?? '';
  if (['jpg', 'jpeg', 'png', 'webp', 'mp4', 'webm', 'ogv', 'mov'].includes(urlExt)) {
    return urlExt === 'jpeg' ? 'jpg' : urlExt;
  }
  if (mime.includes('png')) {
    return 'png';
  }
  if (mime.includes('jpeg') || mime.includes('jpg')) {
    return 'jpg';
  }
  if (mime.includes('webp')) {
    return 'webp';
  }
  if (mime.includes('webm')) {
    return 'webm';
  }
  if (mime.includes('mp4')) {
    return 'mp4';
  }
  return candidate.mediaType === 'video' ? 'mp4' : 'jpg';
};

/** Detect container from magic bytes. Returns extension or null if unknown. */
export const sniffMediaType = (buf: Uint8Array): string | null => {
  if (buf.length >= 8 && buf[0] === 0x89 && buf[1] === 0x50 && buf[2] === 0x4e && buf[3] === 0x47) {
    return 'png';
  }
  if (buf.length >= 3 && buf[0] === 0xff && buf[1] === 0xd8 && buf[2] === 0xff) {
    return 'jpg';
  }
  if (
    buf.length >= 12 &&
    buf[0] === 0x52 &&
    buf[1] === 0x49 &&
    buf[2] === 0x46 &&
    buf[3] === 0x46 &&
    buf[8] === 0x57 &&
    buf[9] === 0x45 &&
    buf[10] === 0x42 &&
    buf[11] === 0x50
  ) {
    return 'webp';
  }
  if (buf.length >= 8 && buf[4] === 0x66 && buf[5] === 0x74 && buf[6] === 0x79 && buf[7] === 0x70) {
    return 'mp4';
  }
  if (buf.length >= 4 && buf[0] === 0x1a && buf[1] === 0x45 && buf[2] === 0xdf && buf[3] === 0xa3) {
    return 'webm';
  }
  if (buf.length >= 4 && buf[0] === 0x4f && buf[1] === 0x67 && buf[2] === 0x67 && buf[3] === 0x53) {
    return 'ogv';
  }
  return null;
};

const safeFilename = (sceneId: string, candidate: AssetCandidate, ext: string): string => {
  const base = `${sceneId}-${candidate.source}-${candidate.id}`.replace(/[^a-zA-Z0-9._-]/g, '_');
  return `${base.slice(0, 90)}.${ext}`;
};

export interface DownloadOptions {
  assetsDir: string;
  sceneId: string;
  fetchFn?: FetchFn;
  /** Injected image decoder for tests; defaults to sharp. */
  decodeImage?: (buf: Buffer) => Promise<{width?: number; height?: number}>;
  maxBytes?: number;
}

const defaultDecodeImage = async (buf: Buffer): Promise<{width?: number; height?: number}> => {
  const sharp = (await import('sharp')).default;
  const meta = await sharp(buf).metadata();
  return {width: meta.width, height: meta.height};
};

/** Download one candidate and validate integrity. Never throws — returns a result. */
export const downloadAsset = async (
  candidate: AssetCandidate,
  options: DownloadOptions
): Promise<DownloadResult> => {
  const fetchFn = options.fetchFn ?? fetch;
  const maxBytes = options.maxBytes ?? 400 * 1024 * 1024;
  const decodeImage = options.decodeImage ?? defaultDecodeImage;

  try {
    const res = await fetchFn(candidate.downloadUrl, {
      headers: {'User-Agent': 'ai-video-editor-phase3/1.0'}
    });
    if (!res.ok) {
      return {ok: false, error: `HTTP ${res.status}`};
    }
    const buf = Buffer.from(await res.arrayBuffer());
    if (buf.length === 0) {
      return {ok: false, error: 'empty file'};
    }
    if (buf.length > maxBytes) {
      return {ok: false, error: `file too large (${buf.length} bytes)`};
    }

    const sniffed = sniffMediaType(buf);
    if (!sniffed) {
      return {ok: false, error: 'unrecognised file signature (corrupt or unsupported)'};
    }
    if (candidate.mediaType === 'image' && !['png', 'jpg', 'webp'].includes(sniffed)) {
      return {ok: false, error: `expected an image, got ${sniffed}`};
    }
    if (candidate.mediaType === 'video' && !['mp4', 'webm', 'ogv'].includes(sniffed)) {
      return {ok: false, error: `expected a video, got ${sniffed}`};
    }

    const extension = extFromMimeOrUrl(candidate, candidate.mime);
    if (extension !== sniffed && candidate.mediaType === 'image') {
      // Trust magic bytes over the declared extension.
    }
    const finalExt = sniffed;

    let width: number | undefined;
    let height: number | undefined;
    if (candidate.mediaType === 'image') {
      try {
        const meta = await decodeImage(buf);
        width = meta.width;
        height = meta.height;
        if (!width || !height || width < 200 || height < 200) {
          return {ok: false, error: `image too small (${width}x${height})`};
        }
      } catch (error) {
        return {ok: false, error: `image decode failed: ${error instanceof Error ? error.message : String(error)}`};
      }
    } else if (buf.length < 10 * 1024) {
      return {ok: false, error: 'video file suspiciously small'};
    }

    mkdirSync(options.assetsDir, {recursive: true});
    const localPath = path.join(options.assetsDir, safeFilename(options.sceneId, candidate, finalExt));
    writeFileSync(localPath, buf);

    return {
      ok: true,
      localPath,
      bytes: buf.length,
      extension: finalExt,
      width,
      height
    };
  } catch (error) {
    return {ok: false, error: error instanceof Error ? error.message : String(error)};
  }
};

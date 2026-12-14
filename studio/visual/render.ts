/**
 * SVG → PNG rasterisation (sharp) and visual asset helpers (Stage B).
 */
import {mkdirSync, writeFileSync} from 'node:fs';
import path from 'node:path';

export interface RenderOptions {
  width: number;
  height: number;
}

/** Rasterise an SVG string to a PNG file. Returns the path written. */
export const renderSvgPng = async (
  svg: string,
  outPath: string,
  options: RenderOptions
): Promise<{path: string; bytes: number}> => {
  const sharp = (await import('sharp')).default;
  mkdirSync(path.dirname(outPath), {recursive: true});
  const png = await sharp(Buffer.from(svg), {density: 96})
    .resize(options.width, options.height, {fit: 'fill'})
    .png({compressionLevel: 9})
    .toBuffer();
  writeFileSync(outPath, png);
  return {path: outPath, bytes: png.length};
};

/** Write raw SVG too (debuggability) next to the PNG. */
export const writeSvgSource = (svg: string, outPath: string): string => {
  mkdirSync(path.dirname(outPath), {recursive: true});
  writeFileSync(outPath, svg);
  return outPath;
};

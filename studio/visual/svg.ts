/**
 * SVG template builders for generated visuals (Stage B).
 * All graphics are procedurally generated from the scene context — deterministic
 * via seeded PRNG so tests are reproducible.
 */

/** Mulberry32 seeded PRNG — deterministic across runs. */
export const mulberry32 = (seed: number): (() => number) => {
  let a = seed >>> 0;
  return () => {
    a |= 0;
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
};

export const seedFrom = (text: string): number => {
  let h = 2166136261;
  for (let i = 0; i < text.length; i++) {
    h ^= text.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  return h >>> 0;
};

const esc = (s: string): string =>
  s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');

export interface SvgSize {
  width: number;
  height: number;
}

/** Inner elements of a starfield background (reusable inside other SVGs). */
export const starfieldBody = (
  size: SvgSize,
  seed: number,
  palette: [string, string] = ['#05070f', '#101a3a']
): string => {
  const rand = mulberry32(seed);
  const stars: string[] = [];
  const count = Math.floor((size.width * size.height) / 9000);
  for (let i = 0; i < count; i++) {
    const x = rand() * size.width;
    const y = rand() * size.height;
    const r = rand() * 1.8 + 0.3;
    const o = rand() * 0.7 + 0.25;
    stars.push(`<circle cx="${x.toFixed(1)}" cy="${y.toFixed(1)}" r="${r.toFixed(2)}" fill="#ffffff" opacity="${o.toFixed(2)}"/>`);
  }
  const gid = `g${seed}`;
  return `<defs>
    <radialGradient id="${gid}" cx="35%" cy="30%" r="90%">
      <stop offset="0%" stop-color="${palette[1]}"/>
      <stop offset="100%" stop-color="${palette[0]}"/>
    </radialGradient>
  </defs>
  <rect width="${size.width}" height="${size.height}" fill="url(#${gid})"/>
  ${stars.join('\n  ')}`;
};

/** Procedural starfield background as a standalone SVG document. */
export const starfieldSvg = (
  size: SvgSize,
  seed: number,
  palette: [string, string] = ['#05070f', '#101a3a']
): string =>
  `<svg xmlns="http://www.w3.org/2000/svg" width="${size.width}" height="${size.height}" viewBox="0 0 ${size.width} ${size.height}">
  ${starfieldBody(size, seed, palette)}
</svg>`;

/** Layered nebula blob (mid-depth parallax layer). */
export const nebulaSvg = (size: SvgSize, seed: number): string => {
  const rand = mulberry32(seed);
  const blobs: string[] = [];
  for (let i = 0; i < 4; i++) {
    const cx = rand() * size.width;
    const cy = rand() * size.height;
    const r = 140 + rand() * 280;
    const hue = 200 + Math.floor(rand() * 80);
    blobs.push(
      `<circle cx="${cx.toFixed(0)}" cy="${cy.toFixed(0)}" r="${r.toFixed(0)}" fill="hsla(${hue},70%,62%,0.32)"/>`
    );
  }
  return `<svg xmlns="http://www.w3.org/2000/svg" width="${size.width}" height="${size.height}" viewBox="0 0 ${size.width} ${size.height}">
  <g filter="url(#blur)">${blobs.join('')}
  <filter id="blur"><feGaussianBlur stdDeviation="40"/></filter></g>
</svg>`;
};

/** Foreground silhouette ridge (near-depth parallax layer). */
export const foregroundRidgeSvg = (size: SvgSize, seed: number): string => {
  const rand = mulberry32(seed);
  const points: string[] = [`0,${size.height}`];
  const steps = 9;
  for (let i = 0; i <= steps; i++) {
    const x = (i / steps) * size.width;
    const y = size.height * (0.78 + rand() * 0.16);
    points.push(`${x.toFixed(0)},${y.toFixed(0)}`);
  }
  points.push(`${size.width},${size.height}`);
  return `<svg xmlns="http://www.w3.org/2000/svg" width="${size.width}" height="${size.height}" viewBox="0 0 ${size.width} ${size.height}">
  <polygon points="${points.join(' ')}" fill="#04060d" opacity="0.92"/>
</svg>`;
};

export type IllustrationStyle = 'orbit' | 'horizon' | 'waves' | 'abstract';

/** Pick a diagram style from the scene context (deterministic). */
export const styleFor = (text: string, seed: number): IllustrationStyle => {
  const t = text.toLowerCase();
  if (/orbit|revolv|spin|rotation|accretion|galaxy/.test(t)) {
    return 'orbit';
  }
  if (/horizon|black hole|gravity|mass|collapse|singularity/.test(t)) {
    return 'horizon';
  }
  if (/wave|light|frequency|radiation|spectrum|sound/.test(t)) {
    return 'waves';
  }
  return seed % 2 === 0 ? 'abstract' : 'orbit';
};

/**
 * Science illustration generated from the scene — diagram-style graphics on a
 * starfield, honest "generated illustration" look (not a fake photo).
 */
export const illustrationSvg = (
  size: SvgSize,
  seed: number,
  style: IllustrationStyle,
  label: string
): string => {
  const rand = mulberry32(seed);
  const bg = starfieldBody(size, seed);
  const cx = size.width * 0.62;
  const cy = size.height * 0.46;
  const accent = `hsl(${190 + Math.floor(rand() * 60)}, 80%, 65%)`;
  let diagram = '';

  if (style === 'orbit') {
    const orbits = [90, 150, 215].map(
      (r, i) =>
        `<ellipse cx="${cx}" cy="${cy}" rx="${r * 1.5}" ry="${r * 0.62}" fill="none" stroke="${accent}" stroke-width="2" opacity="${0.75 - i * 0.2}"/>
         <circle cx="${cx + r * 1.5 * Math.cos(i * 2.1)}" cy="${cy + r * 0.62 * Math.sin(i * 2.1)}" r="${7 + i * 3}" fill="${accent}"/>`
    );
    diagram = `
    <circle cx="${cx}" cy="${cy}" r="54" fill="#1b2440" stroke="${accent}" stroke-width="3"/>
    <circle cx="${cx}" cy="${cy}" r="54" fill="url(#core)"/>
    <defs><radialGradient id="core"><stop offset="0%" stop-color="#ffd98a"/><stop offset="100%" stop-color="#ff8a3d"/></radialGradient></defs>
    ${orbits.join('')}`;
  } else if (style === 'horizon') {
    diagram = `
    <circle cx="${cx}" cy="${cy}" r="150" fill="#000000" stroke="${accent}" stroke-width="4"/>
    <circle cx="${cx}" cy="${cy}" r="176" fill="none" stroke="${accent}" stroke-width="10" opacity="0.35"/>
    <circle cx="${cx}" cy="${cy}" r="205" fill="none" stroke="${accent}" stroke-width="3" opacity="0.2" stroke-dasharray="6 10"/>
    <text x="${cx}" y="${cy + 6}" text-anchor="middle" fill="#ffffff" font-size="22" font-family="monospace" opacity="0.85">EH</text>`;
  } else if (style === 'waves') {
    const waves = [0, 1, 2]
      .map((i) => {
        const amp = 34 - i * 9;
        const y = cy - 60 + i * 62;
        let d = `M 140 ${y}`;
        for (let x = 140; x <= size.width - 140; x += 24) {
          d += ` Q ${x + 12} ${y + (Math.sin((x + i * 60) / 46) * amp)} ${x + 24} ${y}`;
        }
        return `<path d="${d}" fill="none" stroke="${accent}" stroke-width="${3 - i * 0.5}" opacity="${0.9 - i * 0.25}"/>`;
      })
      .join('');
    diagram = waves;
  } else {
    const shapes: string[] = [];
    for (let i = 0; i < 6; i++) {
      const x = 160 + rand() * (size.width - 320);
      const y = 140 + rand() * (size.height - 320);
      const s = 40 + rand() * 120;
      const rot = rand() * 90;
      shapes.push(
        `<rect x="${x.toFixed(0)}" y="${y.toFixed(0)}" width="${s.toFixed(0)}" height="${s.toFixed(0)}" rx="10" fill="none" stroke="${accent}" stroke-width="2.5" opacity="0.55" transform="rotate(${rot.toFixed(0)} ${x.toFixed(0)} ${y.toFixed(0)})"/>`
      );
    }
    diagram = shapes.join('');
  }

  // Topic label — honest caption, small and clear (not pretending to be photo).
  const labelY = size.height - 64;
  const labelSize = Math.min(46, Math.max(26, Math.floor(2400 / label.length)));
  return `<svg xmlns="http://www.w3.org/2000/svg" width="${size.width}" height="${size.height}" viewBox="0 0 ${size.width} ${size.height}">
  ${bg}
  <g>${diagram}</g>
  <rect x="80" y="${labelY - labelSize - 18}" width="${Math.min(size.width - 160, label.length * labelSize * 0.56 + 60)}" height="${labelSize + 34}" rx="10" fill="rgba(3,6,14,0.72)"/>
  <text x="104" y="${labelY}" fill="#ffffff" font-size="${labelSize}" font-weight="700" font-family="Arial, Helvetica, sans-serif">${esc(label)}</text>
</svg>`;
};

/** Bar chart from grounded numeric facts — rendered in growth stages. */
export const chartSvg = (
  size: SvgSize,
  title: string,
  bars: Array<{label: string; value: number; display: string}>,
  growth: number // 0..1
): string => {
  const max = Math.max(...bars.map((b) => b.value), 1);
  const chartW = size.width - 320;
  const chartH = size.height - 420;
  const barW = Math.min(150, Math.floor(chartW / Math.max(bars.length, 1)) - 36);
  const baseY = 240 + chartH;
  const rects = bars
    .map((b, i) => {
      const h = Math.max(8, (b.value / max) * chartH * growth);
      const x = 200 + i * (barW + 60);
      const hue = 195 + i * 30;
      return `<rect x="${x}" y="${(baseY - h).toFixed(1)}" width="${barW}" height="${h.toFixed(1)}" rx="8" fill="hsl(${hue},75%,58%)"/>
        <text x="${x + barW / 2}" y="${baseY + 40}" text-anchor="middle" fill="#cfe3ff" font-size="26" font-family="Arial, Helvetica, sans-serif">${esc(b.label.slice(0, 14))}</text>
        <text x="${x + barW / 2}" y="${(baseY - h - 16).toFixed(1)}" text-anchor="middle" fill="#ffffff" font-size="30" font-weight="700" font-family="Arial, Helvetica, sans-serif" opacity="${growth > 0.9 ? 1 : 0}">${esc(b.display)}</text>`;
    })
    .join('');
  return `<svg xmlns="http://www.w3.org/2000/svg" width="${size.width}" height="${size.height}" viewBox="0 0 ${size.width} ${size.height}">
  <rect width="${size.width}" height="${size.height}" fill="#0a1120"/>
  <text x="${size.width / 2}" y="130" text-anchor="middle" fill="#ffffff" font-size="52" font-weight="800" font-family="Arial, Helvetica, sans-serif">${esc(title)}</text>
  <line x1="160" y1="${baseY}" x2="${size.width - 120}" y2="${baseY}" stroke="#334155" stroke-width="3"/>
  ${rects}
</svg>`;
};

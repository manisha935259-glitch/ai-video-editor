/**
 * Visual Production Engine orchestration (Stage B).
 *
 * Turns storyboard + scene plan + acquired media into REAL rendered visuals:
 *  - stock footage/photos from the media manifest become animated layers
 *    (zoom/pan/parallax per the scene's camera movement)
 *  - scenes without stock media get procedurally generated science
 *    illustrations (SVG → PNG via sharp) — never a blank frame
 *  - parallax scenes get a 2.5D stack (far/mid/near with depth)
 *  - grounded numeric facts become animated stat cards / staged bar charts
 *  - captions & labels get entrance animations
 *
 * Output: a VisualManifest (traceability) + an updated ScenePlanProps whose
 * image/video layers point at real files (relative to the public assets dir).
 */
import path from 'node:path';
import {visualManifestSchema, type VisualAssetRecord, type VisualManifest} from './schema';
import {illustrationSvg, starfieldSvg, nebulaSvg, foregroundRidgeSvg, chartSvg, seedFrom, styleFor} from './svg';
import {renderSvgPng} from './render';
import type {Storyboard} from '../storyboard/schema';
import type {ScenePlanProps} from '../sceneplan/generate';
import {
  scenePlanSchema,
  type ScenePlanInput,
  type LayerInput,
  type ScenePlan,
  type Layer
} from '../../apps/video-engine/src/schema/scenePlan';
import type {MediaManifest} from '../media/schema';

export * from './schema';
export * from './svg';
export * from './render';

export interface GenerateVisualsOptions {
  storyboard: Storyboard;
  plan: ScenePlanProps;
  mediaManifest: MediaManifest;
  outDir: string;
  /** Public assets root (Remotion --public-dir). Layer srcs are relative to
   * it; defaults to outDir when visuals render directly into the public dir. */
  publicDir?: string;
  projectId: string;
  /** Research facts — used for grounded stat cards/charts (verbatim numbers). */
  facts?: Array<{text: string}>;
  now?: () => string;
  log?: (message: string) => void;
}

const SIZE = {width: 1920, height: 1080};

// Layer `from` is expressed in seconds (fractional allowed).
const frames = (seconds: number): number => Math.max(0, seconds);

/** Animation values valid on full-bleed image/video layers. */
type BgAnimation = 'none' | 'zoom-in' | 'zoom-out' | 'pan-left' | 'pan-right' | 'parallax-left' | 'parallax-right';

const animationForCamera = (
  movement: Storyboard['scenes'][number]['cameraMovement']
): BgAnimation => {
  switch (movement) {
    case 'push-in':
      return 'zoom-in';
    case 'pull-out':
      return 'zoom-out';
    case 'pan-left':
      return 'pan-left';
    case 'pan-right':
      return 'pan-right';
    case 'parallax':
      return 'parallax-left';
    case 'slow-zoom':
      return 'zoom-in';
    case 'static':
    default:
      return 'none';
  }
};

/** Extract scene-grounded numeric facts: number must appear in the narration. */
export const groundedNumbers = (
  narration: string,
  facts: Array<{text: string}>
): Array<{value: number; display: string; label: string}> => {
  const narrLower = narration.toLowerCase();
  const found: Array<{value: number; display: string; label: string}> = [];
  const seen = new Set<number>();
  const re = /(\d+(?:[.,]\d+)?)\s*(million|billion|thousand|km|light-years|ly|percent|%|times|°c|°|m\/s|km\/s)?/gi;
  for (const fact of facts) {
    let m: RegExpExecArray | null;
    const fre = new RegExp(re.source, 'gi');
    while ((m = fre.exec(fact.text)) !== null) {
      const raw = m[0].trim();
      if (!narrLower.includes(raw.toLowerCase().split(/\s+/)[0])) {
        continue; // number must be spoken in this scene (grounded)
      }
      const value = Number(m[1].replace(',', '.'));
      if (!Number.isFinite(value) || value <= 0 || seen.has(value)) {
        continue;
      }
      seen.add(value);
      const idx = fact.text.toLowerCase().indexOf(m[1].toLowerCase());
      const before = fact.text.slice(Math.max(0, idx - 40), idx).trim();
      const label = (before.split(/\s+/).slice(-3).join(' ') || 'fact').replace(/[.,;:]$/, '');
      found.push({value, display: raw, label});
      if (found.length >= 4) {
        return found;
      }
    }
  }
  return found;
};

interface SceneVisuals {
  visuals: VisualAssetRecord[];
  visualLayers: LayerInput[];
  warnings: string[];
}

const buildSceneVisuals = async (
  scene: Storyboard['scenes'][number],
  mediaScene: MediaManifest['scenes'][number] | undefined,
  options: GenerateVisualsOptions
): Promise<SceneVisuals> => {
  const seed = seedFrom(`${options.projectId}-${scene.id}`);
  const visuals: VisualAssetRecord[] = [];
  const visualLayers: LayerInput[] = [];
  const warnings: string[] = [];
  const sceneDir = path.join(options.outDir, scene.id);
  const anim = animationForCamera(scene.cameraMovement);
  const asset = mediaScene?.assets[0];
  const publicRoot = options.publicDir ?? options.outDir;
  /** Layer src relative to the public dir (staticFile resolves it). */
  const relSrc = (p: string): string =>
    path.relative(publicRoot, p).split(path.sep).join('/');

  const pushVisual = (v: Omit<VisualAssetRecord, 'sceneId'>) => {
    visuals.push({sceneId: scene.id, ...v});
  };

  /* ---- 1. Parallax stack (2.5D) or stock/base media ---- */
  if (scene.cameraMovement === 'parallax') {
    // Far: generated starfield (depth 0.3), Mid: stock photo or generated
    // nebula (depth 1.2), Near: foreground ridge (depth 3.0) — nearer layers
    // travel further under 'parallax-left' (engine depth-scaled motion).
    const midSpec: Array<{id: string; svg: string | null; src?: string; depth: number; kind: VisualAssetRecord['kind']}> = [
      {
        id: `${scene.id}-par-far`,
        svg: starfieldSvg(SIZE, seed, ['#04060f', '#0d1631']),
        depth: 0.3,
        kind: 'parallax-far'
      },
      asset && asset.mediaType === 'image'
        ? {id: `${scene.id}-par-mid`, svg: null, src: asset.localPath, depth: 1.2, kind: 'stock-image'}
        : {id: `${scene.id}-par-mid`, svg: nebulaSvg(SIZE, seed + 7), depth: 1.2, kind: 'parallax-mid'},
      {
        id: `${scene.id}-par-near`,
        svg: foregroundRidgeSvg(SIZE, seed + 13),
        depth: 3,
        kind: 'parallax-near'
      }
    ];
    for (const spec of midSpec) {
      let src: string;
      if (spec.svg !== null) {
        const out = path.join(sceneDir, `${spec.id}.png`);
        await renderSvgPng(spec.svg, out, SIZE);
        src = relSrc(out);
        pushVisual({id: spec.id, kind: spec.kind, path: out, width: SIZE.width, height: SIZE.height, layerId: spec.id});
      } else {
        src = relSrc(asset?.localPath ?? (spec.src as string));
        pushVisual({
          id: spec.id,
          kind: 'stock-image',
          path: asset?.localPath ?? src,
          width: asset?.width ?? SIZE.width,
          height: asset?.height ?? SIZE.height,
          layerId: spec.id
        });
      }
      visualLayers.push({
        id: spec.id,
        type: 'image',
        src,
        fit: 'cover',
        animation: 'parallax-left',
        depth: spec.depth,
        from: 0
      });
    }
  } else if (asset && asset.mediaType === 'video') {
    visualLayers.push({
      id: `${scene.id}-stock-video`,
      type: 'video',
      src: relSrc(asset.localPath),
      fit: 'cover',
      trimBefore: 0,
      animation: anim,
      from: 0
    });
    pushVisual({
      id: `${scene.id}-stock-video`,
      kind: 'stock-video',
      path: asset.localPath,
      width: asset.width ?? SIZE.width,
      height: asset.height ?? SIZE.height,
      layerId: `${scene.id}-stock-video`
    });
  } else if (asset && asset.mediaType === 'image') {
    // Full-bleed photo with camera move.
    visualLayers.push({
      id: `${scene.id}-stock-image`,
      type: 'image',
      src: relSrc(asset.localPath),
      fit: 'cover',
      animation: anim,
      from: 0
    });
    pushVisual({
      id: `${scene.id}-stock-image`,
      kind: 'stock-image',
      path: asset.localPath,
      width: asset.width ?? SIZE.width,
      height: asset.height ?? SIZE.height,
      layerId: `${scene.id}-stock-image`
    });
  } else {
    // No stock media → generated science illustration (never a blank frame).
    const label = scene.caption || scene.title;
    const style = styleFor(`${scene.visualDescription} ${scene.narration}`, seed);
    const svg = illustrationSvg(SIZE, seed, style, label);
    const out = path.join(sceneDir, `${scene.id}-illustration.png`);
    await renderSvgPng(svg, out, SIZE);
    if (mediaScene && mediaScene.warnings.length > 0) {
      warnings.push(`generated illustration replaces missing stock media for ${scene.id}`);
    }
    pushVisual({
      id: `${scene.id}-illustration`,
      kind: 'illustration',
      path: out,
      width: SIZE.width,
      height: SIZE.height,
      layerId: `${scene.id}-illustration`
    });
    visualLayers.push({
      id: `${scene.id}-illustration`,
      type: 'image',
      src: relSrc(out),
      fit: 'fill',
      animation: anim === 'none' ? 'zoom-out' : anim,
      from: 0
    });
  }

  /* ---- 2. Grounded stat cards (infographic) OR staged bar chart ----
   * A scene gets one infographic treatment: the chart when there are enough
   * grounded numbers, otherwise up to two stat cards. */
  const numbers = groundedNumbers(scene.narration, options.facts ?? []);
  const chartEligible = numbers.length >= 3 && scene.durationSeconds >= 12;
  const stats = chartEligible ? [] : numbers.slice(0, 2);
  stats.forEach((n, i) => {
    const layerId = `${scene.id}-stat-${i + 1}`;
    const x = 160 + i * 800;
    visualLayers.push({
      id: layerId,
      type: 'text',
      text: n.display,
      x,
      y: 300 + i * 170,
      fontSize: 132,
      weight: 800,
      color: '#ffd98a',
      align: 'left',
      animation: 'slide-up',
      from: frames(Math.min(1.5, scene.durationSeconds * 0.2 + i * 0.5))
    });
    visualLayers.push({
      id: `${layerId}-label`,
      type: 'text',
      text: n.label,
      x,
      y: 445 + i * 170,
      fontSize: 34,
      weight: 500,
      color: '#cfe3ff',
      align: 'left',
      animation: 'fade-in',
      from: frames(Math.min(1.7, scene.durationSeconds * 0.2 + i * 0.5 + 0.25))
    });
  });

  /* ---- 3. Staged bar chart (real growth animation) ---- */
  if (chartEligible) {
    const bars = numbers.slice(0, 3).map((n) => ({label: n.label, value: n.value, display: n.display}));
    const stages = [0.06, 0.55, 1];
    const base = Math.min(2.5, scene.durationSeconds * 0.3);
    for (let s = 0; s < stages.length; s++) {
      const svg = chartSvg(SIZE, scene.caption || 'By the numbers', bars, stages[s]);
      const out = path.join(sceneDir, `${scene.id}-chart-${s}.png`);
      await renderSvgPng(svg, out, SIZE);
      const layerId = `${scene.id}-chart-${s}`;
      pushVisual({id: layerId, kind: 'chart-stage', path: out, width: SIZE.width, height: SIZE.height, layerId});
      visualLayers.push({
        id: layerId,
        type: 'image',
        src: relSrc(out),
        fit: 'fill',
        animation: 'fade-in',
        from: frames(s === 0 ? base : base + 0.45 * s)
      });
    }
  }

  return {visuals, visualLayers, warnings};
};

/**
 * Generate all visuals and return the updated, re-validated plan.
 * The plan's text/caption layers also gain entrance animations here.
 */
export const generateVisuals = async (
  options: GenerateVisualsOptions
): Promise<{manifest: VisualManifest; plan: ScenePlanProps}> => {
  const now = options.now ?? (() => new Date().toISOString());
  const log = options.log ?? (() => undefined);
  const mediaByScene = new Map(options.mediaManifest.scenes.map((s) => [s.sceneId, s]));

  const planInput: ScenePlanInput = {
    ...options.plan.plan,
    scenes: []
  };

  const sceneRecords: VisualManifest['scenes'] = [];
  const globalWarnings: string[] = [];

  const originalScenes = options.plan.plan.scenes;
  for (let i = 0; i < originalScenes.length; i++) {
    const planScene = originalScenes[i];
    const storyboardScene = options.storyboard.scenes.find((s) => s.id === planScene.id);
    if (!storyboardScene) {
      throw new Error(`visual production: storyboard scene ${planScene.id} missing`);
    }
    const mediaScene = mediaByScene.get(planScene.id);
    const {visuals, visualLayers, warnings} = await buildSceneVisuals(
      storyboardScene,
      mediaScene,
      options
    );

    // Existing text/caption layers get entrance animations (text animations).
    const animatedText = planScene.layers.map((layer) => {
      if (layer.type === 'caption') {
        return {...layer, animation: 'fade-in' as const, from: 12};
      }
      if (layer.type === 'text') {
        return {...layer, animation: 'slide-up' as const, from: 6};
      }
      return layer;
    });

    planInput.scenes.push({
      ...planScene,
      // Visual layers first (bottom of stack), then text/captions on top.
      layers: [...visualLayers, ...animatedText] as LayerInput[]
    });
    sceneRecords.push({sceneId: planScene.id, visuals, warnings});
    globalWarnings.push(...warnings);
    log(`  scene ${planScene.id}: ${visuals.length} visual(s) (${[...new Set(visuals.map((v) => v.kind))].join(', ')})`);
  }

  // Hard gate: the updated plan must still parse with the engine schema.
  const validated = scenePlanSchema.parse(planInput);
  const manifest = visualManifestSchema.parse({
    schemaVersion: 1,
    projectId: options.projectId,
    generatedAt: now(),
    scenes: sceneRecords,
    warnings: globalWarnings
  } satisfies Parameters<typeof visualManifestSchema.parse>[0]);

  return {manifest, plan: {plan: validated as ScenePlan}};
};

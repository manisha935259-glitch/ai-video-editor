/**
 * Scene Plan integration: converts a validated Storyboard into the
 * schema-validated Scene Plan consumed by the existing Remotion engine
 * (`apps/video-engine`). Output shape matches `sample-props.json`
 * (`{ "plan": ScenePlan }`) so it can be passed to `--props` directly.
 *
 * The engine schema is imported (not modified) — Phase 1 behaviour preserved.
 */
import {
  scenePlanSchema,
  type ScenePlan,
  type ScenePlanInput,
  type LayerInput
} from '../../apps/video-engine/src/schema/scenePlan';
import type {Storyboard, StoryboardScene} from '../storyboard/schema';

export const ENGINE_SCENE_PLAN_SCHEMA = scenePlanSchema;

/** Props-file shape accepted by `remotion render --props`. */
export interface ScenePlanProps {
  plan: ScenePlan;
}

const BODY_BACKGROUNDS = ['#10101c', '#0d1a2e', '#111827', '#0b1224'];
const SECTION_BACKGROUND: Record<string, string> = {
  hook: '#071426',
  intro: '#0a1628',
  outro: '#050914'
};

const backgroundFor = (scene: StoryboardScene): string =>
  SECTION_BACKGROUND[scene.sectionType] ??
  BODY_BACKGROUNDS[scene.index % BODY_BACKGROUNDS.length];

const buildLayers = (scene: StoryboardScene, scriptTitle: string): LayerInput[] => {
  const layers = [];

  if (scene.sectionType === 'hook') {
    layers.push({
      id: `${scene.id}-title`,
      type: 'text' as const,
      from: 0,
      text: scriptTitle,
      x: 150,
      y: 420,
      fontSize: 84,
      color: '#ffffff',
      weight: 800,
      align: 'left' as const
    });
  } else {
    layers.push({
      id: `${scene.id}-label`,
      type: 'text' as const,
      from: 0,
      text: scene.sectionType === 'body' ? scene.title : scene.sectionType.toUpperCase(),
      x: 120,
      y: 110,
      fontSize: 34,
      color: '#9cc8ff',
      weight: 600,
      align: 'left' as const
    });
  }

  layers.push({
    id: `${scene.id}-caption`,
    type: 'caption' as const,
    from: 0,
    text: scene.caption,
    x: 960,
    y: 930,
    fontSize: 34,
    color: '#ffffff',
    background: 'rgba(0,0,0,0.55)'
  });

  return layers;
};

/**
 * Convert a storyboard into a validated engine Scene Plan.
 * Throws (ZodError) if the result would not be renderable — unvalidated
 * output never leaves this function.
 */
export const generateScenePlan = (storyboard: Storyboard, scriptTitle: string): ScenePlanProps => {
  if (storyboard.scenes.length === 0) {
    throw new Error('Scene plan generation failed: storyboard has no scenes');
  }

  const plan: ScenePlanInput = {
    version: 1,
    title: scriptTitle,
    width: 1920,
    height: 1080,
    fps: 30,
    scenes: storyboard.scenes.map((scene) => ({
      id: scene.id,
      durationSeconds: scene.durationSeconds,
      background: backgroundFor(scene),
      // Small cross-fade between scenes (engine clamps to half the scene).
      transitionFrames: 12,
      layers: buildLayers(scene, scriptTitle)
    }))
  };

  // Hard gate: parse with the engine's own schema before returning.
  const validated = scenePlanSchema.parse(plan);
  return {plan: validated};
};

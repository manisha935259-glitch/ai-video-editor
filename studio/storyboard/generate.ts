/**
 * Deterministic storyboard generator.
 *
 * Converts a ScriptDocument into scene-by-scene storyboard entries:
 * duration (from narration word counts), visual descriptions, camera moves,
 * transitions and asset requirements (stock footage / scientific illustration /
 * 2.5D / 3D-style) for the future Stock Media module.
 */
import type {Fact, ResearchReport} from '../research/schema';
import type {ScriptDocument, ScriptSection} from '../script/schema';
import {
  storyboardSchema,
  type AssetRequirement,
  type CameraMovement,
  type SceneTransition,
  type Storyboard,
  type StoryboardScene
} from './schema';

export interface StoryboardOptions {
  wordsPerMinute?: number;
  /** Max seconds before a section is split into multiple scenes. */
  maxSceneSeconds?: number;
  now?: () => string;
}

const SPACE_PATTERN =
  /\b(space|galaxy|galaxies|planet|planets|star|stars|cosmos|universe|nebula|orbit|black hole|astronomy|celestial)\b/i;

const BODY_CAMERAS: CameraMovement[] = ['static', 'slow-zoom', 'pan-left', 'tilt-up', 'pan-right', 'parallax'];
const BODY_TRANSITIONS: SceneTransition[] = ['cut', 'dissolve', 'wipe'];

const countWords = (text: string): number => text.split(/\s+/).filter(Boolean).length;

const chunkNarration = (narration: string, maxWords: number): string[] => {
  const words = narration.split(/\s+/).filter(Boolean);
  if (words.length <= maxWords) {
    return [narration];
  }
  const sentences = narration.match(/[^.!?]+[.!?]+|[^.!?]+$/g)?.map((s) => s.trim()) ?? [narration];
  const chunks: string[] = [];
  let current: string[] = [];
  for (const sentence of sentences) {
    const candidate = [...current, sentence].join(' ');
    if (current.length > 0 && countWords(candidate) > maxWords) {
      chunks.push(current.join(' '));
      current = [sentence];
    } else {
      current.push(sentence);
    }
    if (countWords(current.join(' ')) >= maxWords) {
      chunks.push(current.join(' '));
      current = [];
    }
  }
  if (current.length > 0) {
    chunks.push(current.join(' '));
  }
  return chunks.filter(Boolean);
};

const makeCaption = (narration: string, maxChars = 90): string => {
  const clean = narration.replace(/\s+/g, ' ').trim();
  if (clean.length <= maxChars) {
    return clean;
  }
  const cut = clean.slice(0, maxChars);
  const lastSpace = cut.lastIndexOf(' ');
  return `${cut.slice(0, lastSpace > 40 ? lastSpace : maxChars)}…`;
};

const assetsFor = (
  section: ScriptSection,
  topic: string,
  fact: Fact | undefined,
  corpus: string
): AssetRequirement[] => {
  const reqs: AssetRequirement[] = [];
  const spaceTopic = SPACE_PATTERN.test(topic) || SPACE_PATTERN.test(corpus);

  if (section.type === 'hook' || section.type === 'outro') {
    reqs.push({type: 'stock-footage', query: `${topic} cinematic b-roll`, priority: 'medium'});
    if (spaceTopic) {
      reqs.push({type: '3d-style', query: `${topic} 3d render space`, priority: 'low'});
    }
    return reqs;
  }

  switch (fact?.category) {
    case 'date':
    case 'number':
      reqs.push({type: '2.5d-animation', query: `${topic} ${fact.category} infographic`, priority: 'high'});
      reqs.push({type: 'stock-footage', query: `${topic} archival footage`, priority: 'medium'});
      break;
    case 'scientific':
      reqs.push({type: 'scientific-illustration', query: `${topic} scientific diagram`, priority: 'high'});
      if (spaceTopic) {
        reqs.push({type: '3d-style', query: `${topic} 3d visualization`, priority: 'medium'});
      }
      break;
    default:
      reqs.push({type: 'stock-footage', query: `${topic} b-roll`, priority: 'medium'});
      if (spaceTopic) {
        reqs.push({type: '3d-style', query: `${topic} space 3d animation`, priority: 'low'});
      }
  }
  return reqs;
};

const visualDescription = (
  section: ScriptSection,
  topic: string,
  fact: Fact | undefined,
  camera: CameraMovement
): string => {
  const move = camera.replace('-', ' ');
  switch (section.type) {
    case 'hook':
      return `Cold open on ${topic}; dramatic ${move} over a dark, high-contrast establishing shot, title text fading in.`;
    case 'intro':
      return `Wide establishing shot of ${topic} context with a slow ${move}; lower-third introduces the question.`;
    case 'outro':
      return `Reflective closing montage of ${topic}, camera pulling back as credits cue.`;
    default:
      if (fact?.category === 'date' || fact?.category === 'number') {
        return `Kinetic typography infographic visualising the key figure, ${move} to keep motion alive.`;
      }
      if (fact?.category === 'scientific') {
        return `Animated scientific illustration explaining the mechanism, subtle ${move} across the diagram.`;
      }
      return `Relevant b-roll of ${topic} matched to the narration, gentle ${move}.`;
  }
};

/**
 * Build a storyboard from a script (and optionally its research report for
 * fact-aware asset queries).
 */
export const generateStoryboard = (
  script: ScriptDocument,
  research?: ResearchReport,
  options: StoryboardOptions = {}
): Storyboard => {
  const wpm = options.wordsPerMinute ?? script.wordsPerMinute ?? 150;
  const maxSceneSeconds = options.maxSceneSeconds ?? 30;
  const maxSceneWords = Math.max(20, Math.round((maxSceneSeconds * wpm) / 60));

  const factById = new Map<string, Fact>((research?.facts ?? []).map((f) => [f.id, f]));
  const corpus = research ? `${research.overview} ${research.facts.map((f) => f.text).join(' ')}` : script.topic;

  const scenes: StoryboardScene[] = [];
  const warnings: string[] = [];
  let index = 0;
  let bodyCounter = 0;

  for (const section of script.sections) {
    const fact = section.factIds.length > 0 ? factById.get(section.factIds[0]) : undefined;
    const chunks = chunkNarration(section.narration, maxSceneWords);
    if (chunks.length > 1) {
      warnings.push(`Section ${section.id} split into ${chunks.length} scenes (over ${maxSceneSeconds}s).`);
    }

    for (const [ci, chunk] of chunks.entries()) {
      const camera: CameraMovement =
        section.type === 'hook'
          ? 'push-in'
          : section.type === 'intro'
            ? 'pan-right'
            : section.type === 'outro'
              ? 'pull-out'
              : BODY_CAMERAS[bodyCounter % BODY_CAMERAS.length];
      if (section.type === 'body') {
        bodyCounter += 1;
      }

      const transitionIn: SceneTransition =
        index === 0 ? 'fade' : BODY_TRANSITIONS[(index - 1) % BODY_TRANSITIONS.length];
      const durationSeconds = Math.min(
        60,
        Math.max(4, Math.round((countWords(chunk) / wpm) * 60))
      );

      scenes.push({
        id: `scene-${String(index + 1).padStart(2, '0')}`,
        index,
        sectionId: section.id,
        sectionType: section.type,
        title:
          section.type === 'body'
            ? `${script.title} · ${String(index + 1).padStart(2, '0')}`
            : section.type.toUpperCase(),
        durationSeconds,
        narration: chunk,
        visualDescription: visualDescription(section, script.topic, fact, camera),
        cameraMovement: camera,
        transitionIn,
        caption: makeCaption(chunk),
        assetRequirements: assetsFor(section, script.topic, fact, corpus)
      });
      index += 1;
      void ci;
    }
  }

  if (scenes.length === 0) {
    throw new Error('Storyboard generation failed: script produced no scenes');
  }

  return storyboardSchema.parse({
    schemaVersion: 1,
    topic: script.topic,
    scriptTitle: script.title,
    language: script.language,
    targetDurationSeconds: script.targetDurationSeconds,
    totalDurationSeconds: scenes.reduce((sum, s) => sum + s.durationSeconds, 0),
    scenes,
    warnings
  } satisfies Parameters<typeof storyboardSchema.parse>[0]);
};

/**
 * Phase 2 pipeline: research -> script -> storyboard -> scene plan.
 *
 * Uses the Phase 1 job system for execution logs and error reporting when a
 * project folder is provided. Every stage validates its output with Zod; the
 * scene plan is additionally parsed by the Remotion engine's own schema.
 */
import {writeFileSync, readFileSync, existsSync} from 'node:fs';
import path from 'node:path';
import {z} from 'zod';
import {runResearch, type ResearchOptions} from '../research';
import {generateScript, type ScriptOptions} from '../script';
import {generateStoryboard, type StoryboardOptions} from '../storyboard';
import {generateScenePlan, type ScenePlanProps} from '../sceneplan';
import {researchReportSchema, type ResearchReport} from '../research/schema';
import {scriptDocumentSchema, type ScriptDocument} from '../script/schema';
import {storyboardSchema, type Storyboard} from '../storyboard/schema';
import type {SourceClient} from '../research/sources';
import type {ProjectPaths} from '../project/store';
import {updateProject} from '../project/store';
import {scenePlanSchema} from '../../apps/video-engine/src/schema/scenePlan';
import {
  startJob,
  transitionJob,
  failJob,
  appendLog,
  type ErrorReport
} from '../jobs';

export interface Phase2RunOptions {
  topic: string;
  language: 'en' | 'hinglish';
  durationMinutes: number;
  client: SourceClient;
  /** When set, stage progress and failures are written to the project logs. */
  paths?: ProjectPaths;
  research?: Omit<ResearchOptions, 'topic' | 'requestedLanguage' | 'client'>;
  script?: Omit<ScriptOptions, 'language' | 'targetDurationSeconds'>;
  storyboard?: StoryboardOptions;
  now?: () => string;
}

export interface Phase2Outputs {
  research: ResearchReport;
  script: ScriptDocument;
  storyboard: Storyboard;
  scenePlan: ScenePlanProps;
}

const stage = async <T>(
  paths: ProjectPaths | undefined,
  projectId: string,
  kind: 'research' | 'script' | 'storyboard',
  label: string,
  fn: () => Promise<T> | T
): Promise<T> => {
  if (!paths) {
    return fn();
  }
  const job = startJob(paths.logsDir, {projectId, kind, params: {stage: kind}});
  try {
    const result = await fn();
    transitionJob(paths.logsDir, job.id, 'succeeded');
    return result;
  } catch (error) {
    const report: ErrorReport = {
      message: error instanceof Error ? error.message : String(error),
      phase: kind,
      ...(error instanceof Error && error.stack ? {stack: error.stack} : {})
    };
    failJob(paths.logsDir, job.id, report);
    appendLog(paths.logsDir, {
      jobId: job.id,
      level: 'error',
      message: `${label} failed: ${report.message}`,
      module: kind
    });
    throw error;
  }
};

/** Run all Phase 2 engines in memory (no filesystem writes). */
export const runPhase2 = async (options: Phase2RunOptions): Promise<Phase2Outputs> => {
  const now = options.now ?? (() => new Date().toISOString());
  const durationSeconds = Math.round(options.durationMinutes * 60);
  const projectId = options.paths?.projectDir.split(path.sep).pop() ?? 'adhoc';

  const research = await stage(options.paths, projectId, 'research', 'Research', () =>
    runResearch({
      topic: options.topic,
      requestedLanguage: options.language,
      client: options.client,
      now,
      ...(options.research ?? {})
    })
  );

  const script = await stage(options.paths, projectId, 'script', 'Script generation', () =>
    generateScript(research, {
      language: options.language,
      targetDurationSeconds: durationSeconds,
      ...(options.script ?? {})
    })
  );

  const {storyboard, scenePlan} = await stage(
    options.paths,
    projectId,
    'storyboard',
    'Storyboard + scene plan',
    () => {
      const sb = generateStoryboard(script, research, options.storyboard ?? {});
      const sp = generateScenePlan(sb, script.title);
      return {storyboard: sb, scenePlan: sp};
    }
  );

  return {research, script, storyboard, scenePlan};
};

export const OUTPUT_FILES = {
  research: 'research.json',
  script: 'script.json',
  storyboard: 'storyboard.json',
  scenePlan: 'scene-plan.json',
  report: 'phase2-report.md'
} as const;

const toJson = (data: unknown): string => `${JSON.stringify(data, null, 2)}\n`;

/** Persist Phase 2 outputs into the project folder and update project.json slots. */
export const savePhase2Outputs = (
  paths: ProjectPaths,
  outputs: Phase2Outputs,
  options: {topic: string; language: 'en' | 'hinglish'; durationMinutes: number}
): string[] => {
  const written: string[] = [];
  const write = (name: string, content: string): void => {
    const file = path.join(paths.projectDir, name);
    writeFileSync(file, content, 'utf8');
    written.push(file);
  };

  write(OUTPUT_FILES.research, toJson(outputs.research));
  write(OUTPUT_FILES.script, toJson(outputs.script));
  write(OUTPUT_FILES.storyboard, toJson(outputs.storyboard));
  write(OUTPUT_FILES.scenePlan, toJson(outputs.scenePlan));

  const report = renderReportMarkdown(outputs, options);
  write(OUTPUT_FILES.report, report);

  // Point project.json slots at the generated files (Phase 1 reserved slots).
  if (existsSync(paths.projectFile)) {
    updateProject(paths.root, paths.projectDir.split(path.sep).pop() as string, {
      status: 'ready',
      research: {
        file: OUTPUT_FILES.research,
        generatedAt: outputs.research.generatedAt,
        factCount: outputs.research.facts.length,
        verifiedCount: outputs.research.facts.filter((f) => f.confidence === 'verified').length,
        sourceCount: outputs.research.sources.length
      },
      script: {
        file: OUTPUT_FILES.script,
        language: outputs.script.language,
        sectionCount: outputs.script.sections.length,
        wordCount: outputs.script.wordCount,
        estimatedDurationSeconds: outputs.script.estimatedDurationSeconds
      },
      storyboard: {
        file: OUTPUT_FILES.storyboard,
        sceneCount: outputs.storyboard.scenes.length,
        totalDurationSeconds: outputs.storyboard.totalDurationSeconds
      }
    });
    written.push(paths.projectFile);
  }

  return written;
};

export const renderReportMarkdown = (
  outputs: Phase2Outputs,
  options: {topic: string; language: 'en' | 'hinglish'; durationMinutes: number}
): string => {
  const {research, script, storyboard} = outputs;
  const verified = research.facts.filter((f) => f.confidence === 'verified');
  const uncertain = research.facts.filter((f) => f.confidence === 'uncertain');
  const assetCounts = new Map<string, number>();
  for (const scene of storyboard.scenes) {
    for (const req of scene.assetRequirements) {
      assetCounts.set(req.type, (assetCounts.get(req.type) ?? 0) + 1);
    }
  }

  const lines = [
    `# Phase 2 Report — ${script.title}`,
    '',
    `- **Topic:** ${options.topic}`,
    `- **Language:** ${options.language}`,
    `- **Target duration:** ${options.durationMinutes} min`,
    `- **Generated:** ${research.generatedAt}`,
    '',
    '## Research',
    `- Sources: ${research.sources.filter((s) => s.ok).length} ok / ${research.sources.length} total`,
    `- Facts: ${research.facts.length} total — ${verified.length} verified, ${uncertain.length} uncertain`,
    '- Sources:',
    ...research.sources.map((s) => `  - [${s.ok ? 'ok' : 'failed'}] ${s.title} (${s.kind}) — ${s.url}`),
    '',
    '## Script',
    `- Sections: ${script.sections.map((s) => s.type).join(' → ')}`,
    `- Words: ${script.wordCount} (est. ${script.estimatedDurationSeconds}s of ${script.targetDurationSeconds}s target)`,
    `- Fact coverage: ${script.factCoverage.verifiedUsed}/${script.factCoverage.verifiedTotal} verified facts used`,
    '',
    '## Storyboard',
    `- Scenes: ${storyboard.scenes.length} (${storyboard.totalDurationSeconds}s total)`,
    ...storyboard.scenes.map(
      (s) =>
        `  ${s.index + 1}. [${s.sectionType}] ${s.durationSeconds}s — ${s.cameraMovement}/${s.transitionIn} — ${s.assetRequirements.map((a) => a.type).join(', ') || 'no assets'}`
    ),
    '',
    '## Asset needs (for Phase 3+ stock media)',
    ...[...assetCounts.entries()].map(([type, n]) => `- ${type}: ${n}`),
    '',
    '## Warnings',
    ...(research.warnings.length + storyboard.warnings.length > 0
      ? [...research.warnings, ...storyboard.warnings].map((w) => `- ${w}`)
      : ['- none'])
  ];
  return `${lines.join('\n')}\n`;
};

export interface ValidationIssue {
  where: string;
  message: string;
}

/**
 * Validate saved Phase 2 outputs (schemas + cross-references).
 * Used by the CLI, tests and the CI workflow.
 */
export const validatePhase2Files = (projectDir: string): ValidationIssue[] => {
  const issues: ValidationIssue[] = [];
  const load = (name: string): unknown => {
    const file = path.join(projectDir, name);
    if (!existsSync(file)) {
      throw new Error(`Missing output file: ${file}`);
    }
    return JSON.parse(readFileSync(file, 'utf8')) as unknown;
  };

  let research: ResearchReport;
  let script: ScriptDocument;
  let storyboard: Storyboard;
  let scenePlan: ScenePlanProps;

  try {
    research = researchReportSchema.parse(load(OUTPUT_FILES.research));
  } catch (error) {
    issues.push({where: OUTPUT_FILES.research, message: zMsg(error)});
    return issues;
  }
  try {
    script = scriptDocumentSchema.parse(load(OUTPUT_FILES.script));
  } catch (error) {
    issues.push({where: OUTPUT_FILES.script, message: zMsg(error)});
    return issues;
  }
  try {
    storyboard = storyboardSchema.parse(load(OUTPUT_FILES.storyboard));
  } catch (error) {
    issues.push({where: OUTPUT_FILES.storyboard, message: zMsg(error)});
    return issues;
  }
  try {
    const raw = load(OUTPUT_FILES.scenePlan) as ScenePlanProps;
    scenePlan = {plan: generateValidatedPlan(raw)};
  } catch (error) {
    issues.push({where: OUTPUT_FILES.scenePlan, message: zMsg(error)});
    return issues;
  }

  // Cross-references.
  const factIds = new Set(research.facts.map((f) => f.id));
  for (const section of script.sections) {
    for (const fid of section.factIds) {
      if (!factIds.has(fid)) {
        issues.push({where: OUTPUT_FILES.script, message: `section ${section.id} cites unknown fact ${fid}`});
      }
    }
  }
  if (script.topic !== research.topic) {
    issues.push({where: OUTPUT_FILES.script, message: 'script topic does not match research topic'});
  }
  const sectionIds = new Set(script.sections.map((s) => s.id));
  for (const scene of storyboard.scenes) {
    if (!sectionIds.has(scene.sectionId)) {
      issues.push({where: OUTPUT_FILES.storyboard, message: `scene ${scene.id} references unknown section ${scene.sectionId}`});
    }
  }
  if (storyboard.scenes.length !== scenePlan.plan.scenes.length) {
    issues.push({
      where: OUTPUT_FILES.scenePlan,
      message: `scene count mismatch: storyboard=${storyboard.scenes.length} plan=${scenePlan.plan.scenes.length}`
    });
  }
  storyboard.scenes.forEach((scene, i) => {
    const planScene = scenePlan.plan.scenes[i];
    if (planScene && Math.abs(planScene.durationSeconds - scene.durationSeconds) > 0.001) {
      issues.push({
        where: OUTPUT_FILES.scenePlan,
        message: `duration mismatch at scene ${i + 1}: storyboard=${scene.durationSeconds} plan=${planScene.durationSeconds}`
      });
    }
  });

  return issues;
};

/** Parse a raw scene-plan props object with the engine schema. */
const generateValidatedPlan = (raw: ScenePlanProps): ScenePlanProps['plan'] => {
  if (!raw || typeof raw !== 'object' || !('plan' in raw)) {
    throw new Error('scene-plan.json must contain { "plan": ... }');
  }
  // Re-parse through the engine's own schema — unvalidated plans never pass.
  return scenePlanSchema.parse(raw.plan);
};

const zMsg = (error: unknown): string => {
  if (error instanceof z.ZodError) {
    return error.issues.map((i) => `${i.path.join('.') || '(root)'}: ${i.message}`).join('; ');
  }
  return error instanceof Error ? error.message : String(error);
};

/** Convenience loader used by tests. */
export const loadPhase2Outputs = (projectDir: string): Phase2Outputs => {
  const load = <T>(name: string): T =>
    JSON.parse(readFileSync(path.join(projectDir, name), 'utf8')) as T;
  return {
    research: researchReportSchema.parse(load(OUTPUT_FILES.research)),
    script: scriptDocumentSchema.parse(load(OUTPUT_FILES.script)),
    storyboard: storyboardSchema.parse(load(OUTPUT_FILES.storyboard)),
    scenePlan: load<ScenePlanProps>(OUTPUT_FILES.scenePlan)
  };
};


/**
 * Phase 2 CLI — research, script, storyboard and scene plan generation.
 *
 * Usage:
 *   npm run phase2 -- run --topic "Black hole" --language en --duration 6 --project <id>
 *   npm run phase2 -- run --topic "Black hole" --fixture-dir tests/fixtures/sources
 *   npm run phase2 -- validate --project <id>
 *
 * `run` uses live free sources (Wikipedia/arXiv) unless --fixture-dir is given.
 * In GitHub Actions (phase2.yml) this runs on a hosted runner — never on the
 * user's device.
 */
import path from 'node:path';
import {loadConfig} from '../studio/config';
import {getProjectPaths, loadProject} from '../studio/project';
import {
  runPhase2,
  savePhase2Outputs,
  validatePhase2Files,
  OUTPUT_FILES
} from '../studio/pipeline';
import {WikipediaArxivClient, FixtureSourceClient} from '../studio/research/sources';
import type {SourceClient} from '../studio/research/sources';

const parseFlags = (args: string[]): {flags: Record<string, string>; positional: string[]} => {
  const flags: Record<string, string> = {};
  const positional: string[] = [];
  for (let i = 0; i < args.length; i++) {
    const arg = args[i];
    if (arg.startsWith('--')) {
      const key = arg.slice(2);
      const next = args[i + 1];
      if (next !== undefined && !next.startsWith('--')) {
        flags[key] = next;
        i++;
      } else {
        flags[key] = 'true';
      }
    } else {
      positional.push(arg);
    }
  }
  return {flags, positional};
};

const usage = (): void => {
  console.error(
    'Usage:\n' +
      '  npm run phase2 -- run --topic "<topic>" [--language en|hinglish] [--duration <minutes>] --project <id> [--fixture-dir <dir>]\n' +
      '  npm run phase2 -- validate --project <id>'
  );
};

const main = async (): Promise<number> => {
  const [command, ...rest] = process.argv.slice(2);
  const {flags} = parseFlags(rest);
  const config = loadConfig();

  try {
    switch (command) {
      case 'run': {
        const topic = flags.topic;
        const projectId = flags.project;
        if (!topic || !projectId) {
          usage();
          return 1;
        }
        const language = flags.language === 'hinglish' ? 'hinglish' : 'en';
        const durationMinutes = Number(flags.duration ?? '6');
        if (!Number.isFinite(durationMinutes) || durationMinutes < 1 || durationMinutes > 60) {
          console.error('--duration must be a number of minutes between 1 and 60');
          return 1;
        }

        const paths = getProjectPaths(config.projectsDir, projectId);
        loadProject(config.projectsDir, projectId); // fails fast if project missing

        const client: SourceClient = flags['fixture-dir']
          ? new FixtureSourceClient(path.resolve(flags['fixture-dir']))
          : new WikipediaArxivClient();

        console.log(
          `Phase 2 run: topic="${topic}" language=${language} duration=${durationMinutes}min project=${projectId}` +
            (flags['fixture-dir'] ? ' (fixture sources)' : ' (live sources)')
        );

        const outputs = await runPhase2({
          topic,
          language,
          durationMinutes,
          client,
          paths
        });

        const written = savePhase2Outputs(paths, outputs, {topic, language, durationMinutes});

        console.log(`Research: ${outputs.research.facts.length} facts ` +
          `(${outputs.research.facts.filter((f) => f.confidence === 'verified').length} verified) ` +
          `from ${outputs.research.sources.length} sources`);
        console.log(`Script: ${outputs.script.sections.length} sections, ${outputs.script.wordCount} words, ` +
          `est ${outputs.script.estimatedDurationSeconds}s / target ${outputs.script.targetDurationSeconds}s`);
        console.log(`Storyboard: ${outputs.storyboard.scenes.length} scenes, ` +
          `${outputs.storyboard.totalDurationSeconds}s total`);
        console.log(`Scene plan: validated against engine schema ` +
          `(${outputs.scenePlan.plan.scenes.length} scenes, ` +
          `${outputs.scenePlan.plan.scenes.reduce((n, s) => n + s.layers.length, 0)} layers)`);
        for (const file of written) {
          console.log(`  wrote ${path.relative(process.cwd(), file)}`);
        }
        for (const w of [...outputs.research.warnings, ...outputs.storyboard.warnings]) {
          console.warn(`  warning: ${w}`);
        }

        // Surface run stats in the Actions UI (and via the annotations API).
        if (process.env.GITHUB_ACTIONS === 'true') {
          const verified = outputs.research.facts.filter((f) => f.confidence === 'verified').length;
          const stats =
            `topic="${topic}" language=${language}: ` +
            `${outputs.research.facts.length} facts (${verified} verified) from ` +
            `${outputs.research.sources.filter((s) => s.ok).length} sources · ` +
            `${outputs.script.sections.length} script sections / ${outputs.script.wordCount} words · ` +
            `${outputs.storyboard.scenes.length} scenes / ${outputs.storyboard.totalDurationSeconds}s · ` +
            `scene plan validated (${outputs.scenePlan.plan.scenes.length} scenes)`;
          const safe = stats.replace(/%/g, '%25').replace(/\r/g, '%0D').replace(/\n/g, '%0A');
          console.log(`::notice title=Phase 2 complete::${safe}`);
          if (outputs.research.warnings.length > 0) {
            const warn = outputs.research.warnings.join(' | ').replace(/%/g, '%25');
            console.log(`::warning title=Phase 2 research warnings::${warn}`);
          }
        }
        return 0;
      }

      case 'validate': {
        const projectId = flags.project;
        if (!projectId) {
          usage();
          return 1;
        }
        const paths = getProjectPaths(config.projectsDir, projectId);
        const issues = validatePhase2Files(paths.projectDir);
        if (issues.length > 0) {
          for (const issue of issues) {
            console.error(`FAIL ${issue.where}: ${issue.message}`);
          }
          console.error(`Validation failed with ${issues.length} issue(s).`);
          return 1;
        }
        console.log(
          `OK ${projectId}: ${OUTPUT_FILES.research}, ${OUTPUT_FILES.script}, ` +
            `${OUTPUT_FILES.storyboard}, ${OUTPUT_FILES.scenePlan} — schemas + cross-references valid`
        );
        return 0;
      }

      default:
        usage();
        return 1;
    }
  } catch (error) {
    console.error(`Phase 2 ${command} failed: ${error instanceof Error ? error.message : String(error)}`);
    if (error instanceof Error && error.stack && process.env.STUDIO_DEBUG) {
      console.error(error.stack);
    }
    return 1;
  }
};

main().then((code) => process.exit(code));

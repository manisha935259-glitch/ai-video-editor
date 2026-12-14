/**
 * Project management CLI — foundation tooling for the studio.
 *
 * Usage:
 *   npm run project -- list
 *   npm run project -- create <id> [--title "Title"] [--description "..."]
 *   npm run project -- validate [id]
 *   npm run project -- show <id>
 *
 * Runs anywhere (locally or in GitHub Actions). Rendering never runs here —
 * only the Cloud Render workflow renders video.
 */
import {loadConfig} from '../studio/config';
import {
  createProject,
  listProjects,
  loadProject,
  getProjectPaths,
  validateProject,
  PROJECT_FILE
} from '../studio/project';
import {readFileSync, existsSync} from 'node:fs';
import path from 'node:path';
import {ZodError} from 'zod';

const printZodError = (error: ZodError): void => {
  for (const issue of error.issues) {
    console.error(`  - ${issue.path.join('.') || '(root)'}: ${issue.message}`);
  }
};

const parseFlags = (args: string[]): Record<string, string> => {
  const flags: Record<string, string> = {};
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
    }
  }
  return flags;
};

const main = (): number => {
  const [command = 'list', ...rest] = process.argv.slice(2);
  const flags = parseFlags(rest);
  const positional = rest.filter((arg) => !arg.startsWith('--') && rest[rest.indexOf(arg) - 1]?.startsWith('--') !== true);
  const config = loadConfig();
  const projectsRoot = config.projectsDir;

  try {
    switch (command) {
      case 'list': {
        const {ids, invalid} = listProjects(projectsRoot);
        if (ids.length === 0 && invalid.length === 0) {
          console.log(`No projects found in ${projectsRoot}/`);
          return 0;
        }
        for (const id of ids) {
          const project = loadProject(projectsRoot, id);
          console.log(`${id}  [${project.status}]  ${project.title}`);
        }
        for (const bad of invalid) {
          console.error(`INVALID ${bad.id}: ${bad.error}`);
        }
        return invalid.length > 0 ? 1 : 0;
      }

      case 'create': {
        const id = positional[0];
        if (!id) {
          console.error('Usage: npm run project -- create <id> [--title "Title"]');
          return 1;
        }
        const project = createProject(projectsRoot, {
          id,
          title: flags.title ?? id,
          description: flags.description ?? ''
        });
        const paths = getProjectPaths(projectsRoot, project.id);
        console.log(`Created project "${project.id}" at ${path.relative(process.cwd(), paths.projectDir)}/`);
        console.log(`  layout: ${PROJECT_FILE}, logs/, output/, assets/`);
        return 0;
      }

      case 'validate': {
        const {ids, invalid} = listProjects(projectsRoot);
        const targets =
          positional.length > 0 ? positional : [...ids, ...invalid.map((entry) => entry.id)];
        if (targets.length === 0) {
          console.error('No projects to validate.');
          return 1;
        }
        let failures = 0;
        for (const id of targets) {
          try {
            const {projectFile} = getProjectPaths(projectsRoot, id);
            if (!existsSync(projectFile)) {
              throw new Error(`missing ${projectFile}`);
            }
            const raw = JSON.parse(readFileSync(projectFile, 'utf8')) as unknown;
            const project = validateProject(raw);
            if (project.id !== id) {
              throw new Error(`project.json id "${project.id}" does not match folder "${id}"`);
            }
            console.log(`OK ${id}`);
          } catch (error) {
            failures++;
            console.error(`FAIL ${id}`);
            if (error instanceof ZodError) {
              printZodError(error);
            } else {
              console.error(`  - ${error instanceof Error ? error.message : String(error)}`);
            }
          }
        }
        console.log(`Validated ${targets.length} project(s), ${failures} failure(s).`);
        return failures > 0 ? 1 : 0;
      }

      case 'show': {
        const id = positional[0];
        if (!id) {
          console.error('Usage: npm run project -- show <id>');
          return 1;
        }
        const project = loadProject(projectsRoot, id);
        console.log(JSON.stringify(project, null, 2));
        return 0;
      }

      default:
        console.error(`Unknown command "${command}". Use: list | create | validate | show`);
        return 1;
    }
  } catch (error) {
    if (error instanceof ZodError) {
      console.error('Validation failed:');
      printZodError(error);
    } else {
      console.error(error instanceof Error ? error.message : String(error));
    }
    return 1;
  }
};

process.exit(main());

import {mkdirSync, readdirSync, readFileSync, writeFileSync, existsSync} from 'node:fs';
import path from 'node:path';
import {
  projectSchema,
  type Project,
  type CreateProjectInput,
  PROJECT_SCHEMA_VERSION
} from './schema';

export const PROJECT_FILE = 'project.json';
export const LOGS_DIR = 'logs';
export const OUTPUT_DIR = 'output';
export const ASSETS_DIR = 'assets';

export interface ProjectPaths {
  root: string;
  projectDir: string;
  projectFile: string;
  logsDir: string;
  outputDir: string;
  assetsDir: string;
}

export const getProjectPaths = (projectsRoot: string, projectId: string): ProjectPaths => {
  const projectDir = path.resolve(projectsRoot, projectId);
  return {
    root: path.resolve(projectsRoot),
    projectDir,
    projectFile: path.join(projectDir, PROJECT_FILE),
    logsDir: path.join(projectDir, LOGS_DIR),
    outputDir: path.join(projectDir, OUTPUT_DIR),
    assetsDir: path.join(projectDir, ASSETS_DIR)
  };
};

const nowIso = (): string => new Date().toISOString();

const assertSafeProjectId = (projectId: string): void => {
  if (!/^[a-z0-9][a-z0-9-]{1,63}$/.test(projectId)) {
    throw new Error(
      `Invalid project id "${projectId}": expected lowercase alphanumeric with hyphens (2-64 chars)`
    );
  }
};

/** Create the standard project folder layout (project.json, logs/, output/, assets/). */
export const ensureProjectDirs = (projectsRoot: string, projectId: string): ProjectPaths => {
  assertSafeProjectId(projectId);
  const paths = getProjectPaths(projectsRoot, projectId);
  for (const dir of [paths.projectDir, paths.logsDir, paths.outputDir, paths.assetsDir]) {
    mkdirSync(dir, {recursive: true});
  }
  return paths;
};

/** Write a .gitkeep into each runtime folder so empty dirs survive git. */
export const stampGitkeeps = (paths: ProjectPaths): void => {
  for (const dir of [paths.logsDir, paths.outputDir, paths.assetsDir]) {
    const keep = path.join(dir, '.gitkeep');
    if (!existsSync(keep)) {
      writeFileSync(keep, '');
    }
  }
};

export const validateProject = (data: unknown): Project => projectSchema.parse(data);

export const loadProject = (projectsRoot: string, projectId: string): Project => {
  assertSafeProjectId(projectId);
  const {projectFile} = getProjectPaths(projectsRoot, projectId);
  if (!existsSync(projectFile)) {
    throw new Error(`Project "${projectId}" not found (missing ${projectFile})`);
  }
  const raw = JSON.parse(readFileSync(projectFile, 'utf8')) as unknown;
  return validateProject(raw);
};

export const saveProject = (projectsRoot: string, project: Project): ProjectPaths => {
  const parsed = validateProject(project);
  const paths = ensureProjectDirs(projectsRoot, parsed.id);
  writeFileSync(paths.projectFile, `${JSON.stringify(parsed, null, 2)}\n`, 'utf8');
  stampGitkeeps(paths);
  return paths;
};

export const createProject = (projectsRoot: string, input: CreateProjectInput): Project => {
  const now = nowIso();
  const candidate = projectSchema.parse({
    ...input,
    schemaVersion: PROJECT_SCHEMA_VERSION,
    createdAt: now,
    updatedAt: now
  });

  const {projectFile} = getProjectPaths(projectsRoot, candidate.id);
  if (existsSync(projectFile)) {
    throw new Error(`Project "${candidate.id}" already exists (${projectFile})`);
  }
  saveProject(projectsRoot, candidate);
  return candidate;
};

/** List project ids that have a valid project.json. Invalid ones are reported, not thrown. */
export const listProjects = (
  projectsRoot: string
): {ids: string[]; invalid: Array<{id: string; error: string}>} => {
  const root = path.resolve(projectsRoot);
  if (!existsSync(root)) {
    return {ids: [], invalid: []};
  }

  const ids: string[] = [];
  const invalid: Array<{id: string; error: string}> = [];

  for (const entry of readdirSync(root, {withFileTypes: true})) {
    if (!entry.isDirectory()) {
      continue;
    }
    try {
      loadProject(root, entry.name);
      ids.push(entry.name);
    } catch (error) {
      invalid.push({id: entry.name, error: error instanceof Error ? error.message : String(error)});
    }
  }
  return {ids: ids.sort(), invalid};
};

export const updateProject = (
  projectsRoot: string,
  projectId: string,
  patch: Partial<Omit<CreateProjectInput, 'id'>>
): Project => {
  const current = loadProject(projectsRoot, projectId);
  const next = validateProject({
    ...current,
    ...patch,
    id: current.id,
    schemaVersion: current.schemaVersion,
    updatedAt: nowIso()
  });
  saveProject(projectsRoot, next);
  return next;
};

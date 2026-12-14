/**
 * Architectural module registry.
 *
 * Every planned capability of the studio is declared here as a ModuleDefinition.
 * Phase 1 only implements the foundation modules; the rest are placeholders that
 * future phases promote from `planned` -> `foundation` -> `active`.
 */

export type ModuleStatus =
  /** Working feature available today. */
  | 'active'
  /** Scaffold exists (schemas, folders, hooks) but the feature logic is future work. */
  | 'foundation'
  /** Declared only — no code yet. */
  | 'planned';

export interface ModuleDefinition {
  /** Stable kebab-case identifier used in logs, jobs and docs. */
  id: string;
  /** Human-readable module name. */
  name: string;
  /** Roadmap phase in which the module is expected to be completed. */
  phase: number;
  status: ModuleStatus;
  description: string;
  /** Repository path where the module lives, when it exists. */
  location?: string;
}

export const MODULE_STATUSES: readonly ModuleStatus[] = ['active', 'foundation', 'planned'];

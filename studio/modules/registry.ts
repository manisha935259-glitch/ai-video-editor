import type {ModuleDefinition, ModuleStatus} from './types';
import {projectDashboardModule} from './definitions/projectDashboard';
import {videoProjectManagementModule} from './definitions/videoProjectManagement';
import {aiResearchModule} from './definitions/aiResearch';
import {scriptGenerationModule} from './definitions/scriptGeneration';
import {storyboardGenerationModule} from './definitions/storyboardGeneration';
import {stockMediaModule} from './definitions/stockMedia';
import {editingDirectorModule} from './definitions/editingDirector';
import {voiceAudioModule} from './definitions/voiceAudio';
import {animationModule} from './definitions/animation';
import {videoRenderingModule} from './definitions/videoRendering';
import {qualityControlModule} from './definitions/qualityControl';
import {exportManagementModule} from './definitions/exportManagement';

/** Single source of truth for every architectural module of the studio. */
export const modules: readonly ModuleDefinition[] = Object.freeze([
  projectDashboardModule,
  videoProjectManagementModule,
  aiResearchModule,
  scriptGenerationModule,
  storyboardGenerationModule,
  stockMediaModule,
  editingDirectorModule,
  voiceAudioModule,
  animationModule,
  videoRenderingModule,
  qualityControlModule,
  exportManagementModule
]);

export const getModule = (id: string): ModuleDefinition | undefined =>
  modules.find((module) => module.id === id);

export const modulesByStatus = (status: ModuleStatus): ModuleDefinition[] =>
  modules.filter((module) => module.status === status);

/** Fail fast if the registry ever has duplicate ids. */
export const assertRegistryIntegrity = (): void => {
  const seen = new Set<string>();
  for (const module of modules) {
    if (seen.has(module.id)) {
      throw new Error(`Duplicate module id in registry: ${module.id}`);
    }
    seen.add(module.id);
  }
};

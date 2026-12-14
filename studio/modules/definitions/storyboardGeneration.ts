import type {ModuleDefinition} from '../types';

export const storyboardGenerationModule: ModuleDefinition = {
  id: 'storyboard-generation',
  name: 'Storyboard Generation',
  phase: 2,
  status: 'active',
  description: 'Converts the script into a scene-by-scene storyboard payload.'
  ,location: 'studio/storyboard'
};

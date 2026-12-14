import type {ModuleDefinition} from '../types';

export const exportManagementModule: ModuleDefinition = {
  id: 'export-management',
  name: 'Export Management',
  phase: 1,
  status: 'foundation',
  description: 'FFmpeg post-processing plus GitHub Actions artifact upload for final MP4s.'
  ,location: 'scripts/postprocess.mjs, .github/workflows/render.yml'
};

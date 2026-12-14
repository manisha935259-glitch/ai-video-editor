import type {ModuleDefinition} from '../types';

export const qualityControlModule: ModuleDefinition = {
  id: 'quality-control',
  name: 'Quality Control',
  phase: 5,
  status: 'planned',
  description: 'Automated checks for sync, encoding, brightness, silence and safe areas.'
};

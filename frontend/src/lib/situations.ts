import type { SituationOption } from './types';

export const SITUATIONS: SituationOption[] = [
  { id: 'casa', label: 'Problemas en casa', description: 'Neighbors, roommates, landlord drama' },
  { id: 'parcero', label: 'Con un parcero', description: 'Friends, plans, roasting, catching up' },
  { id: 'vueltas', label: 'Resolviendo vueltas', description: 'Errands, rides, delivery, markets' },
  { id: 'perros', label: 'Tirar los perros', description: 'Flirting or dating' },
  { id: 'otros', label: 'Otros', description: 'Anything else or ambiguous context' },
];


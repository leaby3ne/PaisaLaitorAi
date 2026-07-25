import type { SituationId, SituationProfile } from '../types.js';

export const SITUATIONS: Record<SituationId, SituationProfile> = {
  casa: {
    label: 'Problemas en casa',
    relationship: 'domestic_friction',
    stakes: 'medium',
    tone: 'firm_but_polite',
  },
  parcero: {
    label: 'Con un parcero',
    relationship: 'friend',
    stakes: 'low',
    tone: 'playful',
  },
  vueltas: {
    label: 'Resolviendo vueltas',
    relationship: 'transactional',
    stakes: 'low_medium',
    tone: 'direct',
  },
  perros: {
    label: 'Tirar los perros',
    relationship: 'flirty',
    stakes: 'low',
    tone: 'charming',
  },
  otros: {
    label: 'Otros',
    relationship: 'unknown',
    stakes: 'unknown',
    tone: 'adaptive',
  },
};

export function getSituationProfile(situationId: SituationId): SituationProfile {
  return SITUATIONS[situationId];
}
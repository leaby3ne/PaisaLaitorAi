import type { SituationId, SituationProfile } from '../types.js';

export const SITUATIONS: Record<SituationId, SituationProfile> = {
  casa: {
    label: 'Problemas en casa',
    relationship: 'neighbor_or_roommate_conflict',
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
    relationship: 'stranger_transactional',
    stakes: 'low_medium',
    tone: 'direct',
  },
  perros: {
    label: 'Tirar los perros',
    relationship: 'flirting_dating',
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
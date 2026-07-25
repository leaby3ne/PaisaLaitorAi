import { getSituationProfile } from '../corpus/situations.js';
import type { IntentResult, SituationId } from '../types.js';

export async function extractIntent(input: string, situationId: SituationId): Promise<IntentResult> {
  const profile = getSituationProfile(situationId);

  return {
    literalMeaning: input.trim(),
    speechAct: 'translate_request',
    relationship: profile.relationship,
    desiredTone: profile.tone,
    risk: situationId === 'perros' ? 'tone_can_read_too_crude_if_overdone' : 'low',
    contextConfidence: situationId === 'otros' ? 'medium' : 'high',
  };
}
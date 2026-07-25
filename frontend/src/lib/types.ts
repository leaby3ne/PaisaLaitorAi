export type SituationId = 'casa' | 'parcero' | 'vueltas' | 'perros' | 'otros';
export type TierId = 'textbook' | 'paisa' | 'nea';

export interface TierResult {
  translation: string;
  explanation: string;
  usedLexicon: string[];
  appropriateWhen?: string;
  avoidWhen?: string;
}


export interface SituationOption {
  id: SituationId;
  label: string;
  description: string;
}

export interface TranslateRequestBody {
  input: string;
  situationId: SituationId;
}

export interface TranslateResponseBody {
  tiers: Record<TierId, TierResult>;
  lowConfidence: boolean;
}

export interface TranscribeResponseBody {
  text: string;
}

export interface TtsRequestBody {
  text: string;
  tier: TierId;
}

export interface ErrorResponseBody {
  error: string;
  message?: string;
}

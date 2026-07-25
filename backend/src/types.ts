export type SituationId = 'casa' | 'parcero' | 'vueltas' | 'perros' | 'otros';
export type TierId = 'textbook' | 'paisa' | 'nea';

export interface TierResult {
  translation: string;
  explanation: string;
  usedLexicon: string[];
  appropriateWhen?: string;
  avoidWhen?: string;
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

export interface SituationProfile {
  label: string;
  relationship: string;
  stakes: string;
  tone: string;
}

export interface IntentResult {
  literalMeaning: string;
  speechAct: string;
  relationship: string;
  desiredTone: string;
  risk: string;
  contextConfidence: 'low' | 'medium' | 'high';
}

export interface PhraseBankEntry {
  id: string;
  english_intent: string;
  relationship: string;
  stakes: string;
  textbook: string;
  paisa: string;
  nea: string;
  notes?: {
    register_warning?: string;
  };
}

export interface ValidationIssue {
  tier: TierId;
  issues: string[];
}

export interface ValidationResult {
  tiers: Record<TierId, TierResult>;
  issues: ValidationIssue[];
  repairedTiers: TierId[];
}

export interface TranslateLogPayload {
  input: string;
  situationId: SituationId;
  intent: IntentResult;
  retrievedIds: string[];
  lowConfidence: boolean;
  deterministicIssues: ValidationIssue[];
  validation?: {
    llmIssues: ValidationIssue[];
  };
  repairedTiers?: TierId[];
}
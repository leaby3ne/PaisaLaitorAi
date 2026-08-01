import { getSituationProfile } from '../corpus/situations.js';
import { getGroundingLexicon, type GroundingLexiconItem } from '../corpus/retrieval.js';
import { generateStructuredGeminiJson, isGeminiConfigured } from '../llm/gemini.js';
import type { IntentResult, PhraseBankEntry, SituationId, TierResult } from '../types.js';
import { z } from 'zod';

function shouldUseLlmIntent(): boolean {
  return process.env.USE_LLM_INTENT !== 'false';
}

const tierSchema = z.object({
  translation: z.string().min(1),
  explanation: z.string().min(1),
  usedLexicon: z.array(z.string()).default([]),
  appropriateWhen: z.string().optional(),
  avoidWhen: z.string().optional(),
});

const combinedSchema = z.object({
  intent: z.object({
    literalMeaning: z.string().min(1),
    speechAct: z.string().min(1),
    relationship: z.string().min(1),
    desiredTone: z.string().min(1),
    risk: z.string().min(1),
    contextConfidence: z.enum(['low', 'medium', 'high']),
  }),
  textbook: tierSchema,
  paisa: tierSchema,
  nea: tierSchema,
});

const combinedResponseSchema = {
  type: 'OBJECT',
  required: ['intent', 'textbook', 'paisa', 'nea'],
  properties: {
    intent: {
      type: 'OBJECT',
      required: ['literalMeaning', 'speechAct', 'relationship', 'desiredTone', 'risk', 'contextConfidence'],
      properties: {
        literalMeaning: { type: 'STRING' },
        speechAct: { type: 'STRING' },
        relationship: { type: 'STRING' },
        desiredTone: { type: 'STRING' },
        risk: { type: 'STRING' },
        contextConfidence: { type: 'STRING', enum: ['low', 'medium', 'high'] },
      },
    },
    textbook: {
      type: 'OBJECT',
      required: ['translation', 'explanation', 'usedLexicon'],
      properties: {
        translation: { type: 'STRING' },
        explanation: { type: 'STRING' },
        usedLexicon: { type: 'ARRAY', items: { type: 'STRING' } },
        appropriateWhen: { type: 'STRING' },
        avoidWhen: { type: 'STRING' },
      },
    },
    paisa: {
      type: 'OBJECT',
      required: ['translation', 'explanation', 'usedLexicon'],
      properties: {
        translation: { type: 'STRING' },
        explanation: { type: 'STRING' },
        usedLexicon: { type: 'ARRAY', items: { type: 'STRING' } },
        appropriateWhen: { type: 'STRING' },
        avoidWhen: { type: 'STRING' },
      },
    },
    nea: {
      type: 'OBJECT',
      required: ['translation', 'explanation', 'usedLexicon'],
      properties: {
        translation: { type: 'STRING' },
        explanation: { type: 'STRING' },
        usedLexicon: { type: 'ARRAY', items: { type: 'STRING' } },
        appropriateWhen: { type: 'STRING' },
        avoidWhen: { type: 'STRING' },
      },
    },
  },
};

function inferConfidenceFromInput(input: string, situationId: SituationId): 'low' | 'medium' | 'high' {
  if (situationId !== 'otros') {
    return 'high';
  }
  const tokenCount = input.trim().split(/\s+/).filter(Boolean).length;
  if (tokenCount <= 2) {
    return 'low';
  }
  const ambiguousPatterns = /(this|that|it|thing|stuff)\b/i;
  return ambiguousPatterns.test(input) ? 'low' : 'medium';
}

function buildFallbackIntent(input: string, situationId: SituationId): IntentResult {
  const profile = getSituationProfile(situationId);
  return {
    literalMeaning: input.trim(),
    speechAct: 'translation_request',
    relationship: profile.relationship,
    desiredTone: profile.tone,
    risk: situationId === 'perros' ? 'flirty_tone_requires_charm_not_crudeness' : 'low',
    contextConfidence: inferConfidenceFromInput(input, situationId),
  };
}

function buildFallbackTier(translation: string, explanation: string, usedLexicon: string[]): TierResult {
  return { translation, explanation, usedLexicon };
}

function createDeterministicFallbackTiers(
  input: string,
  intent: IntentResult,
  retrieved: PhraseBankEntry[],
): Record<'textbook' | 'paisa' | 'nea', TierResult> {
  const sample = retrieved[0];
  const textbook = sample?.textbook ?? `Traduccion natural de: ${input}`;
  const paisa = sample?.paisa ?? textbook;
  const nea = sample?.nea ?? textbook;

  return {
    textbook: buildFallbackTier(textbook, `Neutral wording shaped for the ${intent.relationship} context.`, []),
    paisa: {
      translation: paisa,
      explanation: 'Paisa tier grounded in phrase-bank usage without forcing slang.',
      usedLexicon: [],
      appropriateWhen: 'Use with people who can handle relaxed, local Colombian phrasing.',
      avoidWhen: 'Skip this register in formal or institutional interactions.',
    },
    nea: {
      translation: nea,
      explanation: 'Most informal tier, only if the relationship supports that social risk.',
      usedLexicon: [],
      appropriateWhen: 'Only when trust and familiarity are explicit.',
      avoidWhen: 'Avoid with strangers, authority figures, and unclear social context.',
    },
  };
}

function tokenize(value: string): string[] {
  return value
    .toLowerCase()
    .split(/[^a-záéíóúñ0-9]+/i)
    .filter((token) => token.length >= 4);
}

function collectAllowedLexicon(retrieved: PhraseBankEntry[], groundingLexicon: GroundingLexiconItem[]): string[] {
  const tokens = new Set<string>();
  for (const entry of retrieved) {
    for (const sample of [entry.paisa, entry.nea]) {
      tokenize(sample).forEach((token) => tokens.add(token));
    }
  }
  for (const item of groundingLexicon) {
    tokenize(item.term).forEach((token) => tokens.add(token));
  }
  return Array.from(tokens).sort();
}

function sanitizeUsedLexicon(translation: string, usedLexicon: string[], allowedLexicon: Set<string>): string[] {
  const normalizedTranslation = translation.toLowerCase();
  return usedLexicon
    .map((item) => item.trim().toLowerCase())
    .filter((item) => item.length > 0)
    .filter((item) => allowedLexicon.has(item))
    .filter((item) => normalizedTranslation.includes(item));
}

function normalizeTierResult(candidate: Partial<TierResult> | undefined, fallback: TierResult): TierResult {
  return {
    translation: candidate?.translation?.trim() || fallback.translation,
    explanation: candidate?.explanation?.trim() || fallback.explanation,
    usedLexicon: Array.isArray(candidate?.usedLexicon) ? candidate.usedLexicon : fallback.usedLexicon,
    appropriateWhen: candidate?.appropriateWhen ?? fallback.appropriateWhen,
    avoidWhen: candidate?.avoidWhen ?? fallback.avoidWhen,
  };
}

export interface IntentAndTiersResult {
  intent: IntentResult;
  tiers: Record<'textbook' | 'paisa' | 'nea', TierResult>;
}

// Combines what used to be two separate Gemini calls (extractIntent + generateTiers) into one,
// since generation doesn't have a hard sequential dependency on intent extraction finishing first —
// both can be produced from the same input/context in a single structured response. This cuts one
// full round trip off every translation request.
export async function extractIntentAndGenerateTiers(
  input: string,
  situationId: SituationId,
  retrieved: PhraseBankEntry[],
): Promise<IntentAndTiersResult> {
  const profile = getSituationProfile(situationId);
  const fallbackIntent = buildFallbackIntent(input, situationId);
  const fallbackTiers = createDeterministicFallbackTiers(input, fallbackIntent, retrieved);

  if (!isGeminiConfigured() || !shouldUseLlmIntent()) {
    return { intent: fallbackIntent, tiers: fallbackTiers };
  }

  const groundingLexicon = getGroundingLexicon(situationId, retrieved);
  const allowedLexiconList = collectAllowedLexicon(retrieved, groundingLexicon);
  const allowedLexicon = new Set(allowedLexiconList);

  try {
    const rawPayload = await generateStructuredGeminiJson(
      {
        systemInstruction:
          'You do two things in one pass for a Spanish translation pipeline: (1) extract the intent behind an English input, and (2) generate three Colombian Spanish register tiers (textbook, paisa, nea) for it. Keep meaning faithful, keep each register distinct, and follow grounding constraints exactly.',
        prompt: [
          'Return a JSON object only, with keys: intent, textbook, paisa, nea.',
          `Input text: ${input}`,
          `Situation profile relationship: ${profile.relationship}`,
          `Situation profile stakes: ${profile.stakes}`,
          `Situation profile tone: ${profile.tone}`,
          `Situation id: ${situationId}`,
          'For "intent": set contextConfidence to low/medium/high according to how clear the social context is.',
          'For "textbook"/"paisa"/"nea":',
          '- Textbook must be standard, neutral Spanish suitable for a language-learning textbook: no regional slang, no casual attention-getting interjections (e.g. "oye", "parce", "ey", "quiubo"), and no informal tag-questions like "o qué". Prefer clear, grammatically complete phrasing (e.g. "¿Vienes o no?" not "¿Vas a venir o qué?").',
          '- Do not force slang. If no grounded slang fits naturally, use natural conversational Spanish and usedLexicon [].',
          '- Paisa and nea must be grounded in retrieved examples only.',
          '- usedLexicon values must be exact lowercase tokens from the allowed lexicon list.',
          '- Nea must be clearly distinct from paisa, not just paisa plus one slang word.',
          '- For flirting situations, keep tone charming and consensual, not explicit or crude.',
          '- Keep explanation to one short sentence (under 20 words). Keep appropriateWhen and avoidWhen to a single short phrase each (under 12 words). Do not write multi-clause justifications.',
          'Retrieved examples:',
          JSON.stringify(
            retrieved.map((entry) => ({
              id: entry.id,
              english_intent: entry.english_intent,
              relationship: entry.relationship,
              stakes: entry.stakes,
              textbook: entry.textbook,
              paisa: entry.paisa,
              nea: entry.nea,
              register_warning: entry.notes?.register_warning,
            })),
          ),
          'CSEP lexicon notes (register/risk/safe-usage-window for terms available in this situation — use only if they naturally fit, never force them):',
          JSON.stringify(
            groundingLexicon.map((item) => ({
              term: item.term,
              meaning: item.meaning,
              risk: item.risk,
              avoidWhen: item.avoidWhen,
            })),
          ),
          `Allowed lexicon: ${JSON.stringify(allowedLexiconList)}`,
        ].join('\n'),
        responseSchema: combinedResponseSchema,
      },
      (value) => value as unknown,
    );

    const parsed = combinedSchema.parse(rawPayload) as {
      intent: IntentResult;
      textbook?: Partial<TierResult>;
      paisa?: Partial<TierResult>;
      nea?: Partial<TierResult>;
    };

    const textbookTier = normalizeTierResult(parsed.textbook, fallbackTiers.textbook);
    const paisaTier = normalizeTierResult(parsed.paisa, fallbackTiers.paisa);
    const neaTier = normalizeTierResult(parsed.nea, fallbackTiers.nea);

    const paisaUsedLexicon = sanitizeUsedLexicon(paisaTier.translation, paisaTier.usedLexicon, allowedLexicon);
    const neaUsedLexicon = sanitizeUsedLexicon(neaTier.translation, neaTier.usedLexicon, allowedLexicon);

    console.log(
      JSON.stringify({
        event: 'csep_intent_and_generation',
        status: 'success',
        situationId,
        retrievedIds: retrieved.map((entry) => entry.id),
        paisaKeptAfterSanitize: paisaUsedLexicon,
        neaKeptAfterSanitize: neaUsedLexicon,
      }),
    );

    return {
      intent: parsed.intent,
      tiers: {
        textbook: { ...textbookTier, usedLexicon: [] },
        paisa: { ...paisaTier, usedLexicon: paisaUsedLexicon },
        nea: { ...neaTier, usedLexicon: neaUsedLexicon },
      },
    };
  } catch (error) {
    console.error(
      JSON.stringify({
        event: 'csep_intent_and_generation',
        status: 'failed_llm_error_fallback_used',
        situationId,
        error: error instanceof Error ? error.message : String(error),
      }),
    );
    return { intent: fallbackIntent, tiers: fallbackTiers };
  }
}
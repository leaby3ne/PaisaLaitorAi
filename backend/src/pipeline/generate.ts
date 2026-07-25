import { generateStructuredGeminiJson, isGeminiConfigured } from '../llm/gemini.js';
import { getGroundingLexicon, type GroundingLexiconItem } from '../corpus/retrieval.js';
import type { IntentResult, PhraseBankEntry, SituationId, TierResult } from '../types.js';
import { z } from 'zod';

const tierSchema = z.object({
  translation: z.string().min(1),
  explanation: z.string().min(1),
  usedLexicon: z.array(z.string()).default([]),
  appropriateWhen: z.string().optional(),
  avoidWhen: z.string().optional(),
});

const generationSchema = z.object({
  textbook: tierSchema,
  paisa: tierSchema,
  nea: tierSchema,
});

const generationResponseSchema = {
  type: 'OBJECT',
  required: ['textbook', 'paisa', 'nea'],
  properties: {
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

function buildFallbackTier(translation: string, explanation: string, usedLexicon: string[]): TierResult {
  return {
    translation,
    explanation,
    usedLexicon,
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

function createDeterministicFallback(
  input: string,
  intent: IntentResult,
  retrieved: PhraseBankEntry[],
): Record<'textbook' | 'paisa' | 'nea', TierResult> {
  const sample = retrieved[0];
  const textbook = sample?.textbook ?? `Traduccion natural de: ${input}`;
  const paisa = sample?.paisa ?? textbook;
  const nea = sample?.nea ?? textbook;

  return {
    textbook: buildFallbackTier(
      textbook,
      `Neutral wording shaped for the ${intent.relationship} context.`,
      [],
    ),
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

export async function generateTiers(
  input: string,
  intent: IntentResult,
  retrieved: PhraseBankEntry[],
  situationId: SituationId,
): Promise<Record<'textbook' | 'paisa' | 'nea', TierResult>> {
  const fallback = createDeterministicFallback(input, intent, retrieved);

  if (!isGeminiConfigured()) {
    console.log(
      JSON.stringify({
        event: 'csep_generation',
        status: 'skipped_gemini_not_configured',
        situationId,
      }),
    );
    return fallback;
  }

  const groundingLexicon = getGroundingLexicon(situationId, retrieved);
  const allowedLexiconList = collectAllowedLexicon(retrieved, groundingLexicon);
  const allowedLexicon = new Set(allowedLexiconList);

  console.log(
    JSON.stringify({
      event: 'csep_generation',
      status: 'attempting',
      situationId,
      retrievedIds: retrieved.map((entry) => entry.id),
      groundingLexiconTerms: groundingLexicon.map((item) => item.term),
      allowedLexiconSize: allowedLexiconList.length,
    }),
  );

  try {
    const raw = await generateStructuredGeminiJson(
      {
        systemInstruction:
          'Generate three Colombian Spanish tiers (textbook, paisa, nea) from English input. Keep meaning faithful, keep each register distinct, and follow grounding constraints exactly.',
        prompt: [
          'Return a JSON object only.',
          `Input: ${input}`,
          `Intent literalMeaning: ${intent.literalMeaning}`,
          `Intent speechAct: ${intent.speechAct}`,
          `Intent relationship: ${intent.relationship}`,
          `Intent desiredTone: ${intent.desiredTone}`,
          `Intent risk: ${intent.risk}`,
          'Constraints:',
          '- Do not force slang. If no grounded slang fits naturally, use natural conversational Spanish and usedLexicon [].',
          '- Paisa and nea must be grounded in retrieved examples only.',
          '- usedLexicon values must be exact lowercase tokens from the allowed lexicon list.',
          '- Nea must be clearly distinct from paisa, not just paisa plus one slang word.',
          '- For flirting situations, keep tone charming and consensual, not explicit or crude.',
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
        responseSchema: generationResponseSchema,
      },
      (value) => generationSchema.parse(value),
    );

    const paisaUsedLexicon = sanitizeUsedLexicon(raw.paisa.translation, raw.paisa.usedLexicon, allowedLexicon);
    const neaUsedLexicon = sanitizeUsedLexicon(raw.nea.translation, raw.nea.usedLexicon, allowedLexicon);
    const csepLexiconApplied = paisaUsedLexicon.length > 0 || neaUsedLexicon.length > 0;

    console.log(
      JSON.stringify({
        event: 'csep_generation',
        status: csepLexiconApplied ? 'success_lexicon_used' : 'success_no_lexicon_used',
        situationId,
        paisaModelProposed: raw.paisa.usedLexicon,
        paisaKeptAfterSanitize: paisaUsedLexicon,
        neaModelProposed: raw.nea.usedLexicon,
        neaKeptAfterSanitize: neaUsedLexicon,
      }),
    );

    return {
      textbook: {
        ...raw.textbook,
        usedLexicon: [],
      },
      paisa: {
        ...raw.paisa,
        usedLexicon: paisaUsedLexicon,
      },
      nea: {
        ...raw.nea,
        usedLexicon: neaUsedLexicon,
      },
    };
  } catch (error) {
    console.error(
      JSON.stringify({
        event: 'csep_generation',
        status: 'failed_llm_error_fallback_used',
        situationId,
        error: error instanceof Error ? error.message : String(error),
      }),
    );
    return fallback;
  }
}
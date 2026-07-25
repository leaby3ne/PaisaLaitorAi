import { generateStructuredGeminiJson, isGeminiConfigured } from '../llm/gemini.js';
import type { IntentResult, PhraseBankEntry, TierResult } from '../types.js';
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
      required: ['translation', 'explanation', 'usedLexicon', 'appropriateWhen', 'avoidWhen'],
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

function collectAllowedLexicon(retrieved: PhraseBankEntry[]): string[] {
  const tokens = new Set<string>();

  for (const entry of retrieved) {
    for (const sample of [entry.paisa, entry.nea]) {
      sample
        .toLowerCase()
        .split(/[^a-záéíóúñ0-9]+/i)
        .filter((token) => token.length >= 4)
        .forEach((token) => tokens.add(token));
    }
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
): Promise<Record<'textbook' | 'paisa' | 'nea', TierResult>> {
  const fallback = createDeterministicFallback(input, intent, retrieved);

  if (!isGeminiConfigured()) {
    return fallback;
  }

  const allowedLexiconList = collectAllowedLexicon(retrieved);
  const allowedLexicon = new Set(allowedLexiconList);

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
          `Allowed lexicon: ${JSON.stringify(allowedLexiconList)}`,
        ].join('\n'),
        responseSchema: generationResponseSchema,
      },
      (value) => generationSchema.parse(value),
    );

    return {
      textbook: {
        ...raw.textbook,
        usedLexicon: [],
      },
      paisa: {
        ...raw.paisa,
        usedLexicon: sanitizeUsedLexicon(raw.paisa.translation, raw.paisa.usedLexicon, allowedLexicon),
      },
      nea: {
        ...raw.nea,
        usedLexicon: sanitizeUsedLexicon(raw.nea.translation, raw.nea.usedLexicon, allowedLexicon),
      },
    };
  } catch {
    return fallback;
  }
}
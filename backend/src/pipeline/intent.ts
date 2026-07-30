import { getSituationProfile } from '../corpus/situations.js';
import { generateStructuredGeminiJson, getFastGeminiModel, isGeminiConfigured } from '../llm/gemini.js';
import type { IntentResult, SituationId } from '../types.js';
import { z } from 'zod';

function shouldUseLlmIntent(): boolean {
  return process.env.USE_LLM_INTENT !== 'false';
}

const intentSchema = z.object({
  literalMeaning: z.string().min(1),
  speechAct: z.string().min(1),
  relationship: z.string().min(1),
  desiredTone: z.string().min(1),
  risk: z.string().min(1),
  contextConfidence: z.enum(['low', 'medium', 'high']),
});

const intentResponseSchema = {
  type: 'OBJECT',
  required: ['literalMeaning', 'speechAct', 'relationship', 'desiredTone', 'risk', 'contextConfidence'],
  properties: {
    literalMeaning: { type: 'STRING' },
    speechAct: { type: 'STRING' },
    relationship: { type: 'STRING' },
    desiredTone: { type: 'STRING' },
    risk: { type: 'STRING' },
    contextConfidence: {
      type: 'STRING',
      enum: ['low', 'medium', 'high'],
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

export async function extractIntent(input: string, situationId: SituationId): Promise<IntentResult> {
  if (!isGeminiConfigured() || !shouldUseLlmIntent()) {
    return buildFallbackIntent(input, situationId);
  }

  const profile = getSituationProfile(situationId);

  try {
    const rawIntent = await generateStructuredGeminiJson(
      {
        systemInstruction:
          'Extract intent for a Spanish translation pipeline. Keep outputs concise, grounded in the provided situation profile, and avoid inventing context not implied by the input.',
        prompt: [
          'Return a JSON object only.',
          `Input text: ${input}`,
          `Situation profile relationship: ${profile.relationship}`,
          `Situation profile stakes: ${profile.stakes}`,
          `Situation profile tone: ${profile.tone}`,
          `Situation id: ${situationId}`,
          'Set contextConfidence to low/medium/high according to how clear the social context is.',
        ].join('\n'),
        responseSchema: intentResponseSchema,
        model: getFastGeminiModel(),
      },
      (value) => value as unknown,
    );

    const parsedIntent = intentSchema.parse(rawIntent);
    const extracted: IntentResult = {
      literalMeaning: parsedIntent.literalMeaning,
      speechAct: parsedIntent.speechAct,
      relationship: parsedIntent.relationship,
      desiredTone: parsedIntent.desiredTone,
      risk: parsedIntent.risk,
      contextConfidence: parsedIntent.contextConfidence,
    };
    return extracted;
  } catch {
    return buildFallbackIntent(input, situationId);
  }
}

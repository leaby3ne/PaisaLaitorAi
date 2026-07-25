import type { IntentResult, PhraseBankEntry, TierResult } from '../types.js';

function buildFallbackTier(translation: string, explanation: string, usedLexicon: string[]): TierResult {
  return {
    translation,
    explanation,
    usedLexicon,
  };
}

export async function generateTiers(
  input: string,
  intent: IntentResult,
  retrieved: PhraseBankEntry[],
): Promise<Record<'textbook' | 'paisa' | 'nea', TierResult>> {
  const sample = retrieved[0];
  const textbook = sample?.textbook ?? `Spanish translation placeholder for: ${input}`;
  const paisa = sample?.paisa ?? `Paisa phrasing placeholder for: ${input}`;
  const nea = sample?.nea ?? `Nea phrasing placeholder for: ${input}`;

  return {
    textbook: buildFallbackTier(
      textbook,
      `Neutral wording shaped for the ${intent.relationship} context.`,
      [],
    ),
    paisa: {
      translation: paisa,
      explanation: `Grounded in the phrase bank for a ${intent.desiredTone} Medellin tone.`,
      usedLexicon: sample ? ['parce'].filter((token) => paisa.toLowerCase().includes(token)) : [],
      appropriateWhen: 'Use with people who can handle relaxed, local Colombian phrasing.',
      avoidWhen: 'Skip this register in formal or institutional interactions.',
    },
    nea: {
      translation: nea,
      explanation: 'Most informal tier. Keep it for clearly appropriate, high-familiarity contexts.',
      usedLexicon: sample ? ['parce', 'chimba', 'embalado'].filter((token) => nea.toLowerCase().includes(token)) : [],
      appropriateWhen: 'Only when the relationship clearly supports rougher or highly informal speech.',
      avoidWhen: 'Avoid with strangers, authority figures, or unclear social context.',
    },
  };
}
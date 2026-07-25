import phraseBank from './phrase-bank.json';
import { getSituationProfile } from './situations.js';
import type { PhraseBankEntry, SituationId } from '../types.js';

function tokenize(value: string): string[] {
  return value
    .toLowerCase()
    .split(/[^a-záéíóúñ0-9]+/i)
    .filter(Boolean);
}

function scoreMatch(input: string, example: PhraseBankEntry): number {
  const sourceTokens = new Set(tokenize(input));
  const candidateTokens = tokenize(example.english_intent);
  return candidateTokens.reduce((score, token) => score + (sourceTokens.has(token) ? 1 : 0), 0);
}

export function retrieveExamples(input: string, situationId: SituationId, limit = 3): PhraseBankEntry[] {
  const profile = getSituationProfile(situationId);
  const matches = (phraseBank as PhraseBankEntry[])
    .filter((entry) => entry.relationship === profile.relationship || situationId === 'otros')
    .sort((left, right) => scoreMatch(input, right) - scoreMatch(input, left));

  return matches.slice(0, limit);
}
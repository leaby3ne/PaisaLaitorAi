import phraseBank from './phrase-bank.json' with { type: 'json' };
import { getSituationProfile } from './situations.js';
import type { PhraseBankEntry, SituationId } from '../types.js';

const ENGLISH_STOPWORDS = new Set([
  'a',
  'an',
  'and',
  'are',
  'can',
  'for',
  'from',
  'how',
  'i',
  'if',
  'in',
  'is',
  'it',
  'me',
  'my',
  'of',
  'on',
  'or',
  'please',
  'so',
  'that',
  'the',
  'this',
  'to',
  'too',
  'we',
  'with',
  'you',
  'your',
]);

function tokenize(value: string): string[] {
  return value
    .toLowerCase()
    .split(/[^a-záéíóúñ0-9]+/i)
    .filter((token) => Boolean(token) && !ENGLISH_STOPWORDS.has(token));
}

function scoreMatch(input: string, example: PhraseBankEntry): number {
  const sourceTokens = tokenize(input);
  const candidateTokens = tokenize(example.english_intent);

  if (sourceTokens.length === 0 || candidateTokens.length === 0) {
    return 0;
  }

  const sourceSet = new Set(sourceTokens);
  const overlap = candidateTokens.filter((token) => sourceSet.has(token)).length;
  const normalized = overlap / Math.max(sourceSet.size, candidateTokens.length);

  return normalized;
}

function relationshipWeight(situationId: SituationId, entry: PhraseBankEntry): number {
  const profile = getSituationProfile(situationId);

  if (situationId === 'otros') {
    return 0.15;
  }

  return entry.relationship === profile.relationship ? 0.4 : 0;
}

function stakesWeight(situationId: SituationId, entry: PhraseBankEntry): number {
  const profile = getSituationProfile(situationId);

  if (situationId === 'otros') {
    return 0.1;
  }

  if (entry.stakes === profile.stakes) {
    return 0.2;
  }

  const looselyCompatible =
    (entry.stakes === 'low' && profile.stakes === 'low_medium') ||
    (entry.stakes === 'low_medium' && profile.stakes === 'low');

  return looselyCompatible ? 0.1 : 0;
}

export function retrieveExamples(input: string, situationId: SituationId, limit = 6): PhraseBankEntry[] {
  const profile = getSituationProfile(situationId);

  const sameRelationship = (phraseBank as PhraseBankEntry[]).filter((entry) => entry.relationship === profile.relationship);
  const candidatePool = situationId === 'otros' || sameRelationship.length === 0 ? (phraseBank as PhraseBankEntry[]) : sameRelationship;

  const scored = candidatePool
    .map((entry) => ({
      entry,
      score: scoreMatch(input, entry) + relationshipWeight(situationId, entry) + stakesWeight(situationId, entry),
    }))
    .sort((left, right) => right.score - left.score);

  const matches = scored.map(({ entry }) => entry);

  return matches.slice(0, limit);
}
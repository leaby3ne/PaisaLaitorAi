import phraseBank from './phrase-bank.json' with { type: 'json' };
import csepConversations from './csep/conversations.json' with { type: 'json' };
import csepLexicon from './csep/lexicon.json' with { type: 'json' };
import csepExpressions from './csep/expressions.json' with { type: 'json' };
import { getSituationProfile } from './situations.js';
import type { ExpressionEntry, LexiconEntry, PhraseBankEntry, SituationId } from '../types.js';

const ALL_EXAMPLES: PhraseBankEntry[] = [...(phraseBank as PhraseBankEntry[]), ...(csepConversations as PhraseBankEntry[])];

export interface GroundingLexiconItem {
  term: string;
  meaning: string;
  risk: number;
  avoidWhen?: string;
}

// Risk scale is CSEP's own (1 = safe almost anywhere -> 5 = high social/identity risk).
// Higher-risk terms are only offered as grounding in looser-trust, higher-tolerance situations.
const RISK_CEILING: Record<SituationId, number> = {
  casa: 2,
  vueltas: 2,
  parcero: 4,
  perros: 3,
  otros: 3,
};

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

function isCsepEntry(entry: PhraseBankEntry): boolean {
  return entry.id.startsWith('csep_');
}

export function retrieveExamples(input: string, situationId: SituationId, limit = 6): PhraseBankEntry[] {
  const profile = getSituationProfile(situationId);

  const sameRelationship = ALL_EXAMPLES.filter((entry) => entry.relationship === profile.relationship);
  const candidatePool = situationId === 'otros' || sameRelationship.length === 0 ? ALL_EXAMPLES : sameRelationship;

  const scored = candidatePool
    .map((entry) => ({
      entry,
      score: scoreMatch(input, entry) + relationshipWeight(situationId, entry) + stakesWeight(situationId, entry),
    }))
    .sort((left, right) => right.score - left.score);

  const matches = scored.map(({ entry }) => entry).slice(0, limit);
  const csepMatchCount = matches.filter(isCsepEntry).length;

  console.log(
    JSON.stringify({
      event: 'csep_retrieval',
      status: matches.length > 0 ? 'success' : 'empty',
      situationId,
      candidatePoolSize: candidatePool.length,
      candidatePoolCsepCount: candidatePool.filter(isCsepEntry).length,
      csepEntriesRetrieved: csepMatchCount,
      returned: matches.map((entry) => ({ id: entry.id, isCsep: isCsepEntry(entry) })),
    }),
  );

  return matches;
}

export function getGroundingLexicon(
  situationId: SituationId,
  retrieved: PhraseBankEntry[],
  limit = 10,
): GroundingLexiconItem[] {
  const ceiling = RISK_CEILING[situationId];
  const retrievedText = retrieved.map((entry) => `${entry.paisa} ${entry.nea}`.toLowerCase()).join(' ');

  const candidates: GroundingLexiconItem[] = [
    ...(csepLexicon as LexiconEntry[])
      .filter((entry) => entry.risk <= ceiling)
      .map((entry) => ({ term: entry.headword, meaning: entry.def, risk: entry.risk, avoidWhen: entry.avoidWhen })),
    ...(csepExpressions as ExpressionEntry[])
      .filter((entry) => entry.risk <= ceiling)
      .map((entry) => ({ term: entry.expression, meaning: entry.meaning, risk: entry.risk })),
  ];

  const scored = candidates
    .map((item) => {
      const primaryTerm = item.term.split('/')[0].split('(')[0].trim().toLowerCase();
      const appearsInRetrieved = primaryTerm.length > 2 && retrievedText.includes(primaryTerm);
      return { item, score: appearsInRetrieved ? 1 : 0 };
    })
    .sort((left, right) => right.score - left.score);

  const selected = scored.slice(0, limit).map(({ item }) => item);

  console.log(
    JSON.stringify({
      event: 'csep_grounding_lexicon',
      status: selected.length > 0 ? 'success' : 'empty',
      situationId,
      riskCeiling: ceiling,
      candidateCount: candidates.length,
      selectedTerms: selected.map((item) => item.term),
    }),
  );

  return selected;
}
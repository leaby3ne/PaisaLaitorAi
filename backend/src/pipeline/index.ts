import { retrieveExamples } from '../corpus/retrieval.js';
import { getTranslationCache, makeTranslationCacheKey, setTranslationCache } from '../cache/index.js';
import type { SituationId, TranslateLogPayload, TranslateResponseBody } from '../types.js';
import { logTranslateRequest } from '../logging.js';
import { extractIntentAndGenerateTiers } from './intent-and-tiers.js';
import { validateTiers } from './validate.js';

export async function runTranslationPipeline(input: string, situationId: SituationId): Promise<TranslateResponseBody> {
  // Bumped to v3 since the shape of the underlying calls changed (combined intent+generation) —
  // avoids serving stale-shaped cache entries from before this change.
  const cacheKey = makeTranslationCacheKey(input, situationId, 'pipeline-v3');
  const cached = getTranslationCache<TranslateResponseBody>(cacheKey);
  if (cached) {
    return cached;
  }

  const retrievedExamples = retrieveExamples(input, situationId);
  const { intent, tiers: generatedTiers } = await extractIntentAndGenerateTiers(input, situationId, retrievedExamples);
  const validation = await validateTiers({
    input,
    situationId,
    intent,
    retrieved: retrievedExamples,
    tiers: generatedTiers,
  });
  const lowConfidence = intent.contextConfidence !== 'high';

  const logPayload: TranslateLogPayload = {
    input,
    situationId,
    intent,
    retrievedIds: retrievedExamples.map((entry) => entry.id),
    lowConfidence,
    deterministicIssues: validation.issues,
    validation: {
      llmIssues: validation.issues.filter((issue) => issue.issues.some((value) => value.startsWith('llm:'))),
    },
    repairedTiers: validation.repairedTiers,
  };

  logTranslateRequest(logPayload);

  const response: TranslateResponseBody = {
    tiers: validation.tiers,
    lowConfidence,
  };

  setTranslationCache(cacheKey, response);
  return response;
}
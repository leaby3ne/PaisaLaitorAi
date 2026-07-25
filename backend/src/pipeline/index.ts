import { retrieveExamples } from '../corpus/retrieval.js';
import { getTranslationCache, makeTranslationCacheKey, setTranslationCache } from '../cache/index.js';
import type { SituationId, TranslateLogPayload, TranslateResponseBody } from '../types.js';
import { logTranslateRequest } from '../logging.js';
import { generateTiers } from './generate.js';
import { extractIntent } from './intent.js';
import { validateTiers } from './validate.js';

export async function runTranslationPipeline(input: string, situationId: SituationId): Promise<TranslateResponseBody> {
  const cacheKey = makeTranslationCacheKey(input, situationId, 'pipeline-v2');
  const cached = getTranslationCache<TranslateResponseBody>(cacheKey);
  if (cached) {
    return cached;
  }

  const intent = await extractIntent(input, situationId);
  const retrievedExamples = retrieveExamples(input, situationId);
  const generatedTiers = await generateTiers(input, intent, retrievedExamples, situationId);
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
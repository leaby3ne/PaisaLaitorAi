import 'dotenv/config';
import cases from './cases.json' with { type: 'json' };
import { runTranslationPipeline } from '../src/pipeline/index.js';
import type { SituationId, TierId, TranslateResponseBody } from '../src/types.js';

interface EvalCase {
  id: string;
  input: string;
  situationId: SituationId;
}

interface EvalFailure {
  id: string;
  issue: string;
}

function tierHasContent(result: TranslateResponseBody, tier: TierId): boolean {
  const tierValue = result.tiers[tier];
  return tierValue.translation.trim().length > 0 && tierValue.explanation.trim().length > 0;
}

function lexicalDistance(a: string, b: string): number {
  const tokenize = (value: string) =>
    value
      .toLowerCase()
      .split(/[^a-záéíóúñ0-9]+/i)
      .filter((token) => token.length >= 3);

  const aSet = new Set(tokenize(a));
  const bSet = new Set(tokenize(b));
  if (aSet.size === 0 || bSet.size === 0) {
    return 1;
  }

  let overlap = 0;
  for (const token of aSet) {
    if (bSet.has(token)) {
      overlap += 1;
    }
  }

  return 1 - overlap / Math.max(aSet.size, bSet.size);
}

function validateCase(testCase: EvalCase, result: TranslateResponseBody): EvalFailure[] {
  const failures: EvalFailure[] = [];

  for (const tier of ['textbook', 'paisa', 'nea'] as TierId[]) {
    if (!tierHasContent(result, tier)) {
      failures.push({ id: testCase.id, issue: `missing_content:${tier}` });
    }
  }

  const expectedLowConfidence = testCase.situationId === 'otros';
  if (result.lowConfidence !== expectedLowConfidence) {
    failures.push({
      id: testCase.id,
      issue: `unexpected_low_confidence:${String(result.lowConfidence)} expected:${String(expectedLowConfidence)}`,
    });
  }

  const separation = lexicalDistance(result.tiers.paisa.translation, result.tiers.nea.translation);
  if (separation < 0.1) {
    failures.push({ id: testCase.id, issue: `weak_register_separation:${separation.toFixed(2)}` });
  }

  return failures;
}

async function main() {
  const typedCases = cases as EvalCase[];

  const outputs = await Promise.all(
    typedCases.map(async (testCase) => ({
      id: testCase.id,
      result: await runTranslationPipeline(testCase.input, testCase.situationId as SituationId),
    })),
  );

  const failures = outputs.flatMap(({ id, result }) => {
    const source = typedCases.find((candidate) => candidate.id === id)!;
    return validateCase(source, result);
  });

  const summary = {
    totalCases: outputs.length,
    passedCases: outputs.length - new Set(failures.map((failure) => failure.id)).size,
    failedCases: new Set(failures.map((failure) => failure.id)).size,
    failureCount: failures.length,
    failures,
  };

  console.log(JSON.stringify(summary, null, 2));

  if (failures.length > 0) {
    process.exitCode = 1;
    return;
  }

  console.log(JSON.stringify({ sampleOutputs: outputs.slice(0, 3) }, null, 2));
}

main().catch((error) => {
  console.error(error);
  process.exitCode = 1;
});
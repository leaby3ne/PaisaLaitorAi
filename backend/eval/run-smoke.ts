import 'dotenv/config';
import cases from './vocab-cases.json' with { type: 'json' };
import { runTranslationPipeline } from '../src/pipeline/index.js';
import type { SituationId, TierId, TranslateResponseBody } from '../src/types.js';

interface SmokeCase {
  id: string;
  input: string;
  situationId: SituationId;
  note?: string;
  structural?: {
    expectLowConfidence?: boolean;
    requireNonEmptyTiers?: boolean;
    requireRegisterSeparation?: boolean;
    requireNeaUsageGuidance?: boolean;
  };
  informational?: {
    tier: TierId;
    tokens: string[];
  };
}

interface StructuralFailure {
  id: string;
  issue: string;
}

interface InformationalNote {
  id: string;
  detail: string;
}

function tierHasContent(result: TranslateResponseBody, tier: TierId): boolean {
  const value = result.tiers[tier];
  return value.translation.trim().length > 0 && value.explanation.trim().length > 0;
}

function isDistinctEnough(a: string, b: string): boolean {
  const normalize = (value: string) => value.toLowerCase().replace(/\s+/g, ' ').trim();
  return normalize(a) !== normalize(b);
}

function runStructuralChecks(testCase: SmokeCase, result: TranslateResponseBody): StructuralFailure[] {
  const failures: StructuralFailure[] = [];
  const structural = testCase.structural;

  if (!structural) {
    return failures;
  }

  if (typeof structural.expectLowConfidence === 'boolean' && result.lowConfidence !== structural.expectLowConfidence) {
    failures.push({
      id: testCase.id,
      issue: `unexpected_low_confidence:${String(result.lowConfidence)} expected:${String(structural.expectLowConfidence)}`,
    });
  }

  if (structural.requireNonEmptyTiers) {
    for (const tier of ['textbook', 'paisa', 'nea'] as TierId[]) {
      if (!tierHasContent(result, tier)) {
        failures.push({ id: testCase.id, issue: `missing_content:${tier}` });
      }
    }
  }

  if (structural.requireRegisterSeparation) {
    if (!isDistinctEnough(result.tiers.paisa.translation, result.tiers.nea.translation)) {
      failures.push({ id: testCase.id, issue: 'paisa_and_nea_not_distinct' });
    }
  }

  if (structural.requireNeaUsageGuidance) {
    if (!result.tiers.nea.appropriateWhen?.trim() || !result.tiers.nea.avoidWhen?.trim()) {
      failures.push({ id: testCase.id, issue: 'missing_nea_usage_guidance' });
    }
  }

  return failures;
}

function collectInformationalNotes(testCase: SmokeCase, result: TranslateResponseBody): InformationalNote[] {
  const info = testCase.informational;
  if (!info) {
    return [];
  }

  const translation = result.tiers[info.tier].translation.toLowerCase();
  const matched = info.tokens.filter((token) => translation.includes(token.toLowerCase()));

  return [
    {
      id: testCase.id,
      detail: matched.length > 0
        ? `informational_match:${info.tier}:${matched.join('|')}`
        : `informational_no_match:${info.tier}`,
    },
  ];
}

async function main() {
  const typedCases = cases as SmokeCase[];

  const outputs = await Promise.all(
    typedCases.map(async (testCase) => ({
      id: testCase.id,
      note: testCase.note,
      result: await runTranslationPipeline(testCase.input, testCase.situationId as SituationId),
    })),
  );

  const structuralFailures = outputs.flatMap(({ id, result }) => {
    const source = typedCases.find((candidate) => candidate.id === id)!;
    return runStructuralChecks(source, result);
  });

  const informationalNotes = outputs.flatMap(({ id, result }) => {
    const source = typedCases.find((candidate) => candidate.id === id)!;
    return collectInformationalNotes(source, result);
  });

  const summary = {
    totalCases: outputs.length,
    structuralFailureCount: structuralFailures.length,
    structuralFailures,
    informationalNotes,
  };

  console.log(JSON.stringify(summary, null, 2));

  if (structuralFailures.length > 0) {
    process.exitCode = 1;
    return;
  }

  console.log(JSON.stringify({ sampleOutputs: outputs.slice(0, 2) }, null, 2));
}

main().catch((error) => {
  console.error(error);
  process.exitCode = 1;
});
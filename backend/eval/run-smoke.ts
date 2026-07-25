import cases from './vocab-cases.json';
import { runTranslationPipeline } from '../src/pipeline/index.js';
import type { SituationId } from '../src/types.js';

async function main() {
  const outputs = await Promise.all(
    cases.map(async (testCase) => ({
      id: testCase.id,
      note: testCase.note,
      result: await runTranslationPipeline(testCase.input, testCase.situationId as SituationId),
    })),
  );

  console.log(JSON.stringify({ totalCases: outputs.length, outputs }, null, 2));
}

main().catch((error) => {
  console.error(error);
  process.exitCode = 1;
});
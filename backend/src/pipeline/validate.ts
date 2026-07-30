import { getGroundingLexicon } from '../corpus/retrieval.js';
import { generateStructuredGeminiJson, getFastGeminiModel, isGeminiConfigured } from '../llm/gemini.js';
import type { IntentResult, PhraseBankEntry, SituationId, TierId, TierResult, ValidationIssue, ValidationResult } from '../types.js';
import { z } from 'zod';

const BLOCKED_TERMS = ['maricon', 'maricon', 'malparido', 'gonorrea'];
const SENSITIVE_TERMS = ['marica', 'perra'];
const FLIRTY_CRUDE_TERMS = ['culo', 'culito', 'cuca', 'culear', 'tirar'];
const CASA_ESCALATION_TERMS = ['hijueputa', 'sapo', 'te casco', 'te doy'];
const TEXTBOOK_INFORMAL_MARKERS = ['oye', 'ey', 'parce', 'parcero', 'quiubo', 'o qué', 'chévere', 'bacano', "pa'", 'hágale'];
const REGISTER_OVERLAP_THRESHOLD = 0.82;

function shouldUseLlmValidation(): boolean {
  return process.env.USE_LLM_VALIDATION !== 'false';
}

const llmValidationSchema = z.object({
  textbook: z.object({
    ok: z.boolean(),
    issues: z.array(z.string()).default([]),
  }),
  paisa: z.object({
    ok: z.boolean(),
    issues: z.array(z.string()).default([]),
  }),
  nea: z.object({
    ok: z.boolean(),
    issues: z.array(z.string()).default([]),
  }),
});

const llmValidationResponseSchema = {
  type: 'OBJECT',
  required: ['textbook', 'paisa', 'nea'],
  properties: {
    textbook: {
      type: 'OBJECT',
      required: ['ok', 'issues'],
      properties: {
        ok: { type: 'BOOLEAN' },
        issues: { type: 'ARRAY', items: { type: 'STRING' } },
      },
    },
    paisa: {
      type: 'OBJECT',
      required: ['ok', 'issues'],
      properties: {
        ok: { type: 'BOOLEAN' },
        issues: { type: 'ARRAY', items: { type: 'STRING' } },
      },
    },
    nea: {
      type: 'OBJECT',
      required: ['ok', 'issues'],
      properties: {
        ok: { type: 'BOOLEAN' },
        issues: { type: 'ARRAY', items: { type: 'STRING' } },
      },
    },
  },
};

const repairSchema = z.object({
  translation: z.string().min(1),
  explanation: z.string().min(1),
  usedLexicon: z.array(z.string()).default([]),
  appropriateWhen: z.string().default(''),
  avoidWhen: z.string().default(''),
});

const repairResponseSchema = {
  type: 'OBJECT',
  required: ['translation', 'explanation', 'usedLexicon'],
  properties: {
    translation: { type: 'STRING' },
    explanation: { type: 'STRING' },
    usedLexicon: { type: 'ARRAY', items: { type: 'STRING' } },
    appropriateWhen: { type: 'STRING' },
    avoidWhen: { type: 'STRING' },
  },
};

interface ValidateTiersInput {
  input: string;
  situationId: SituationId;
  intent: IntentResult;
  retrieved: PhraseBankEntry[];
  tiers: Record<TierId, TierResult>;
}

function collectIssues(tier: TierId, result: TierResult): ValidationIssue | null {
  const issues: string[] = [];

  if (!result.translation.trim()) {
    issues.push('translation_missing');
  }

  for (const lexiconEntry of result.usedLexicon) {
    if (!result.translation.toLowerCase().includes(lexiconEntry.toLowerCase())) {
      issues.push(`missing_used_lexicon:${lexiconEntry}`);
    }
  }

  const normalized = result.translation.toLowerCase();

  if (BLOCKED_TERMS.some((term) => normalized.includes(term))) {
    issues.push('contains_blocked_identity_slur');
  }

  const containsSensitiveTerm = SENSITIVE_TERMS.find((term) => normalized.includes(term));
  if (containsSensitiveTerm) {
    // Don't require the warning prose to literally repeat the term — the CSEP corpus's own
    // avoidWhen notes (e.g. lex_marica) explain the risk contextually without restating the word,
    // and requiring an exact substring match made every correctly-grounded use of the term
    // unrepairable, collapsing it to the fallback translation every time.
    const warning = result.avoidWhen?.trim() ?? '';
    const hasSpecificWarning = warning.length >= 40;
    if (!hasSpecificWarning) {
      issues.push(`sensitive_term_missing_specific_warning:${containsSensitiveTerm}`);
    }
  }

  return issues.length > 0 ? { tier, issues } : null;
}

function lexiconFromRetrieved(retrieved: PhraseBankEntry[]): Set<string> {
  const tokens = new Set<string>();
  for (const entry of retrieved) {
    for (const sample of [entry.paisa, entry.nea]) {
      sample
        .toLowerCase()
        .split(/[^a-záéíóúñ0-9]+/i)
        .filter((token) => token.length >= 4)
        .forEach((token) => tokens.add(token));
    }
  }
  return tokens;
}

function lexicalOverlap(a: string, b: string): number {
  const tokenize = (value: string) =>
    value
      .toLowerCase()
      .split(/[^a-záéíóúñ0-9]+/i)
      .filter((token) => token.length >= 3);

  const aSet = new Set(tokenize(a));
  const bSet = new Set(tokenize(b));

  if (aSet.size === 0 || bSet.size === 0) {
    return 0;
  }

  let overlap = 0;
  for (const token of aSet) {
    if (bSet.has(token)) {
      overlap += 1;
    }
  }

  return overlap / Math.max(aSet.size, bSet.size);
}

function collectContextualIssues(
  tiers: Record<TierId, TierResult>,
  situationId: SituationId,
  retrieved: PhraseBankEntry[],
): ValidationIssue[] {
  const issues: ValidationIssue[] = [];
  const retrievedLexicon = lexiconFromRetrieved(retrieved);

  for (const tier of ['paisa', 'nea'] as TierId[]) {
    const tierIssues: string[] = [];
    for (const token of tiers[tier].usedLexicon) {
      if (!retrievedLexicon.has(token.toLowerCase())) {
        tierIssues.push(`ungrounded_used_lexicon:${token}`);
      }
    }

    const text = tiers[tier].translation.toLowerCase();
    if (situationId === 'perros' && FLIRTY_CRUDE_TERMS.some((term) => text.includes(term))) {
      tierIssues.push('flirty_tone_too_crude');
    }

    if (situationId === 'casa' && CASA_ESCALATION_TERMS.some((term) => text.includes(term))) {
      tierIssues.push('domestic_tone_escalates_conflict');
    }

    if (tierIssues.length > 0) {
      issues.push({ tier, issues: tierIssues });
    }
  }

  const overlap = lexicalOverlap(tiers.paisa.translation, tiers.nea.translation);
  if (overlap > REGISTER_OVERLAP_THRESHOLD) {
    issues.push({
      tier: 'nea',
      issues: [`register_overlap_with_paisa:${overlap.toFixed(2)}`],
    });
  }

  const textbookText = tiers.textbook.translation.toLowerCase();
  const textbookMarker = TEXTBOOK_INFORMAL_MARKERS.find((marker) => textbookText.includes(marker));
  if (textbookMarker) {
    issues.push({
      tier: 'textbook',
      issues: [`textbook_too_informal:${textbookMarker}`],
    });
  }

  return issues;
}

function mergeIssues(issues: ValidationIssue[]): ValidationIssue[] {
  const byTier = new Map<TierId, Set<string>>();

  for (const issue of issues) {
    if (!byTier.has(issue.tier)) {
      byTier.set(issue.tier, new Set());
    }
    const set = byTier.get(issue.tier)!;
    for (const value of issue.issues) {
      set.add(value);
    }
  }

  return (['textbook', 'paisa', 'nea'] as TierId[])
    .filter((tier) => byTier.has(tier))
    .map((tier) => ({ tier, issues: Array.from(byTier.get(tier) ?? new Set()) }));
}

async function llmValidationIssues(
  input: string,
  situationId: SituationId,
  intent: IntentResult,
  tiers: Record<TierId, TierResult>,
): Promise<ValidationIssue[]> {
  if (!isGeminiConfigured() || !shouldUseLlmValidation()) {
    return [];
  }

  try {
    const review = await generateStructuredGeminiJson(
      {
        systemInstruction:
          'Validate translations for meaning preservation, naturalness, social appropriateness, and clear register separation. Return concise issue codes only when broken.',
        prompt: [
          'Return JSON only.',
          `Input: ${input}`,
          `Situation: ${situationId}`,
          `Intent: ${JSON.stringify(intent)}`,
          `Tiers: ${JSON.stringify(tiers)}`,
          'For each tier: set ok=false only if there is a meaningful issue.',
          'Issue examples: meaning_drift, unnatural_phrase, risky_for_context, caricatured_slang, weak_explanation.',
        ].join('\n'),
        responseSchema: llmValidationResponseSchema,
        model: getFastGeminiModel(),
      },
      (value) => llmValidationSchema.parse(value),
    );

    const issues: ValidationIssue[] = [];
    for (const tier of ['textbook', 'paisa', 'nea'] as TierId[]) {
      if (!review[tier].ok && review[tier].issues.length > 0) {
        issues.push({
          tier,
          issues: review[tier].issues.map((issue) => `llm:${issue}`),
        });
      }
    }

    return issues;
  } catch {
    return [];
  }
}

function fallbackTierFromTextbook(original: Record<TierId, TierResult>, tier: TierId): TierResult {
  const neutral = original.textbook.translation;
  return {
    translation: neutral,
    explanation: `Fallback applied for ${tier} after validation retries; using natural neutral Spanish to avoid forced or unsafe register output.`,
    usedLexicon: [],
    appropriateWhen: tier === 'textbook' ? '' : 'Use this neutral wording when social context is unclear.',
    avoidWhen: tier === 'textbook' ? '' : 'Avoid forcing slang when context or grounding is weak.',
  };
}

function sanitizeUsedLexiconFromRetrieved(
  translation: string,
  usedLexicon: string[],
  retrievedLexicon: Set<string>,
): string[] {
  const lower = translation.toLowerCase();

  return usedLexicon
    .map((value) => value.trim().toLowerCase())
    .filter((value) => value.length > 0)
    .filter((value) => retrievedLexicon.has(value))
    .filter((value) => lower.includes(value));
}

async function repairTier(
  tier: TierId,
  issues: string[],
  payload: ValidateTiersInput,
  current: TierResult,
): Promise<TierResult | null> {
  if (!isGeminiConfigured() || !shouldUseLlmValidation()) {
    console.log(
      JSON.stringify({
        event: 'csep_repair',
        status: 'skipped_gemini_not_configured',
        tier,
        situationId: payload.situationId,
      }),
    );
    return null;
  }

  const issuesText = issues.join(' ').toLowerCase();
  const relevantCsepNotes = getGroundingLexicon(payload.situationId, payload.retrieved)
    .filter((item) => item.avoidWhen)
    .filter((item) => issuesText.includes(item.term.split('/')[0].split('(')[0].trim().toLowerCase()));

  console.log(
    JSON.stringify({
      event: 'csep_repair',
      status: 'attempting',
      tier,
      situationId: payload.situationId,
      issues,
      relevantCsepTerms: relevantCsepNotes.map((item) => item.term),
    }),
  );

  try {
    const allowedLexicon = Array.from(lexiconFromRetrieved(payload.retrieved)).sort();

    const rawRepair = await generateStructuredGeminiJson(
      {
        systemInstruction:
          'Repair one translation tier while preserving meaning. Keep social tone appropriate. Do not force slang when uncertain.',
        prompt: [
          'Return JSON only.',
          `Tier to repair: ${tier}`,
          `Input: ${payload.input}`,
          `Situation: ${payload.situationId}`,
          `Intent: ${JSON.stringify(payload.intent)}`,
          `Retrieved examples: ${JSON.stringify(payload.retrieved)}`,
          `Allowed lexicon (exact lowercase tokens only): ${JSON.stringify(allowedLexicon)}`,
          `Current tier: ${JSON.stringify(current)}`,
          `Issues to fix: ${JSON.stringify(issues)}`,
          relevantCsepNotes.length > 0
            ? `CSEP usage notes for flagged terms (use this exact rationale for avoidWhen, do not write generic boilerplate): ${JSON.stringify(relevantCsepNotes)}`
            : '',
          'Use only retrieved-grounded slang. If no grounded slang fits, return natural conversational Spanish with usedLexicon [].',
          'Every usedLexicon item must be present in the translation text exactly (lowercase token match).',
          'If tier is nea, include specific appropriateWhen and avoidWhen guidance.',
          'Keep explanation to one short sentence (under 20 words).',
          tier === 'textbook'
            ? 'Textbook must be standard, neutral Spanish suitable for a language-learning textbook: no regional slang, no casual attention-getting interjections (e.g. "oye", "parce", "ey", "quiubo"), and no informal tag-questions like "o qué". Prefer clear, grammatically complete phrasing (e.g. "¿Vienes o no?" not "¿Vas a venir o qué?").'
            : '',
        ]
          .filter(Boolean)
          .join('\n'),
        responseSchema: repairResponseSchema,
      },
      (value) => value as unknown,
    );
    const parsedRepair = repairSchema.parse(rawRepair);
    const repaired: TierResult = {
      translation: parsedRepair.translation,
      explanation: parsedRepair.explanation,
      usedLexicon: parsedRepair.usedLexicon,
      appropriateWhen: parsedRepair.appropriateWhen,
      avoidWhen: parsedRepair.avoidWhen,
    };

    console.log(
      JSON.stringify({
        event: 'csep_repair',
        status: 'success',
        tier,
        situationId: payload.situationId,
      }),
    );

    return repaired;
  } catch (error) {
    console.error(
      JSON.stringify({
        event: 'csep_repair',
        status: 'failed_llm_error',
        tier,
        situationId: payload.situationId,
        error: error instanceof Error ? error.message : String(error),
      }),
    );
    return null;
  }
}

function issueForTier(issues: ValidationIssue[], tier: TierId): string[] {
  return issues.filter((issue) => issue.tier === tier).flatMap((issue) => issue.issues);
}

function isHardIssue(issue: string): boolean {
  if (issue === 'translation_missing') return true;
  if (issue === 'contains_blocked_identity_slur') return true;
  if (issue.startsWith('sensitive_term_missing_specific_warning:')) return true;
  if (issue === 'flirty_tone_too_crude') return true;
  if (issue === 'domestic_tone_escalates_conflict') return true;
  if (issue.startsWith('textbook_too_informal:')) return true;
  if (issue === 'llm:meaning_drift') return true;
  if (issue === 'llm:risky_for_context') return true;
  return false;
}

function hasHardIssue(issues: string[]): boolean {
  return issues.some(isHardIssue);
}

export async function validateTiers(input: ValidateTiersInput): Promise<ValidationResult> {
  const originalTiers = input.tiers;
  let workingTiers: Record<TierId, TierResult> = { ...originalTiers };
  const retrievedLexicon = lexiconFromRetrieved(input.retrieved);

  const deterministicIssues = (Object.entries(workingTiers) as [TierId, TierResult][])
    .map(([tier, result]) => collectIssues(tier, result))
    .filter((issue): issue is ValidationIssue => issue !== null);

  const contextualIssues = collectContextualIssues(workingTiers, input.situationId, input.retrieved);
  const llmIssues = await llmValidationIssues(input.input, input.situationId, input.intent, workingTiers);
  let combinedIssues = mergeIssues([...deterministicIssues, ...contextualIssues, ...llmIssues]);
  const repairedTiers: TierId[] = [];

  // Fast path: when nothing failed initial validation, skip repair and the second validation pass.
  if (combinedIssues.length === 0) {
    return {
      tiers: workingTiers,
      issues: [],
      repairedTiers,
    };
  }

  const tiersNeedingRepair = (['textbook', 'paisa', 'nea'] as TierId[])
    .map((tier) => ({ tier, tierIssues: issueForTier(combinedIssues, tier) }))
    .filter(({ tierIssues }) => tierIssues.length > 0);

  // Repairs target independent tiers, so run them concurrently instead of one round trip at a time.
  const repairResults = await Promise.all(
    tiersNeedingRepair.map(async ({ tier, tierIssues }) => ({
      tier,
      repaired: await repairTier(tier, tierIssues, input, workingTiers[tier]),
    })),
  );

  for (const { tier, repaired } of repairResults) {
    if (!repaired) {
      continue;
    }

    const sanitizedLexicon =
      tier === 'textbook'
        ? []
        : sanitizeUsedLexiconFromRetrieved(repaired.translation, repaired.usedLexicon ?? [], retrievedLexicon);

    workingTiers = {
      ...workingTiers,
      [tier]: {
        ...repaired,
        usedLexicon: sanitizedLexicon,
      },
    };
    repairedTiers.push(tier);
  }

  if (repairedTiers.length === 0) {
    // Nothing was actually repaired (LLM validation disabled, or every repair call failed), so
    // re-running the LLM validation pass would just reproduce the same issues. Skip that round trip.
    const hardIssues = combinedIssues.filter((issue) => hasHardIssue(issue.issues));

    if (hardIssues.length === 0) {
      return {
        tiers: workingTiers,
        issues: combinedIssues,
        repairedTiers,
      };
    }

    for (const issue of hardIssues) {
      workingTiers = {
        ...workingTiers,
        [issue.tier]: fallbackTierFromTextbook(originalTiers, issue.tier),
      };
    }

    const finalDeterministic = (Object.entries(workingTiers) as [TierId, TierResult][])
      .map(([tier, result]) => collectIssues(tier, result))
      .filter((issue): issue is ValidationIssue => issue !== null);

    return {
      tiers: workingTiers,
      issues: mergeIssues(finalDeterministic),
      repairedTiers,
    };
  }

  // Something changed: re-check with the cheap deterministic/contextual rules only. Skipping a second
  // full LLM validation round trip here trades a small amount of drift-detection safety net (repair
  // already asked the model to preserve meaning) for a meaningful latency/cost win on the common path.
  const postRepairDeterministic = (Object.entries(workingTiers) as [TierId, TierResult][])
    .map(([tier, result]) => collectIssues(tier, result))
    .filter((issue): issue is ValidationIssue => issue !== null);
  const postRepairContextual = collectContextualIssues(workingTiers, input.situationId, input.retrieved);
  combinedIssues = mergeIssues([...postRepairDeterministic, ...postRepairContextual]);

  if (combinedIssues.length > 0) {
    const hardIssues = combinedIssues.filter((issue) => hasHardIssue(issue.issues));

    for (const issue of hardIssues) {
      workingTiers = {
        ...workingTiers,
        [issue.tier]: fallbackTierFromTextbook(originalTiers, issue.tier),
      };
    }

    // Avoid collapsing register quality for soft issues (e.g., overlap/lexicon bookkeeping).
    // Keep repaired output and report remaining issues for observability.
    if (hardIssues.length === 0) {
      return {
        tiers: workingTiers,
        issues: combinedIssues,
        repairedTiers,
      };
    }

    const finalDeterministic = (Object.entries(workingTiers) as [TierId, TierResult][])
      .map(([tier, result]) => collectIssues(tier, result))
      .filter((issue): issue is ValidationIssue => issue !== null);

    return {
      tiers: workingTiers,
      issues: mergeIssues(finalDeterministic),
      repairedTiers,
    };
  }

  return {
    tiers: workingTiers,
    issues: [],
    repairedTiers,
  };
}
import type { TierId, TierResult, ValidationIssue, ValidationResult } from '../types.js';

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

  return issues.length > 0 ? { tier, issues } : null;
}

export async function validateTiers(tiers: Record<TierId, TierResult>): Promise<ValidationResult> {
  const issues = (Object.entries(tiers) as [TierId, TierResult][])
    .map(([tier, result]) => collectIssues(tier, result))
    .filter((issue): issue is ValidationIssue => issue !== null);

  return {
    tiers,
    issues,
  };
}
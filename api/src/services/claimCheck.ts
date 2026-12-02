import type { Suggestion } from './actionLoop';
import type { LedgerAssumption } from './beliefLedger';

/**
 * Re-verifies what the model claimed in a suggestion against the ledger, so nothing it says rests on evidence that is not there.
 * Pure: returns the reasons the suggestion fails, empty when it holds.
 */

const strip = (id: string) => id.replace(/^(amb|assm|dev|act)_/, '');
// shortcut: keyword match on the model's own wording; a structured "claims" field from the advisor would be exact.
const CLAIMS_CONFIRMATION = /\b(confirm(s|ed|ation)?|corroborat\w*|multiple (outlets|sources)|widely reported|independently reported)\b/i;

export function checkSuggestion(s: Suggestion, a: LedgerAssumption): string[] {
  const reasons: string[] = [];
  if (s.assumptionId !== strip(a.id)) reasons.push('The suggestion is about a different assumption than the one checked.');
  // Same rule as actionLoop.adviceWanted, kept here so this module stays types-only on actionLoop.
  if (!(a.verdict === 'under_pressure' || a.verdict === 'mixed' || a.events.some((e) => e.effect === 'challenges'))) {
    reasons.push('This assumption no longer needs advice: no event challenges it.');
  }
  if (s.developmentId !== null) {
    const cited = a.events.find((e) => strip(e.developmentId) === strip(s.developmentId!));
    if (!cited) reasons.push(`The cited report ${s.developmentId} is not among this assumption's evidence.`);
    else if (cited.effect !== 'challenges') reasons.push(`The cited report ${cited.effect === 'supports' ? 'supports' : 'does not challenge'} the assumption instead of challenging it.`);
  }
  const outlets = new Set(a.events.filter((e) => e.effect === 'challenges').flatMap((e) => e.outlets.map((o) => o.publisher)));
  if (CLAIMS_CONFIRMATION.test(`${s.title} ${s.whyNow}`) && outlets.size < 2) {
    reasons.push(`The suggestion claims confirmation but the challenging evidence comes from ${outlets.size} outlet${outlets.size === 1 ? '' : 's'}.`);
  }
  return reasons;
}

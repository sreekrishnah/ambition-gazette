import { ModelImpact, impactAccepted } from './attention';

export type Effect = 'challenges' | 'supports' | 'opportunity' | 'none';
export interface Verdict {
  effect: Effect;
  /** Id of the assumption the verdict is about; null when effect is none. */
  assumption: string | null;
}
export interface EvalResult {
  id: string;
  tag: string;
  expected: Verdict;
  actual: Verdict;
}

/** The eval applies exactly the production acceptance rule, so its score describes what users would see. */
export function judged(raw: ModelImpact, confidence: number, validIds: string[]): Verdict {
  return impactAccepted(raw, confidence, validIds) ? { effect: raw.effect, assumption: raw.assumption_id } : { effect: 'none', assumption: null };
}

// An opportunity is not tied to one assumption, so only its effect is checked.
export const isCorrect = (r: EvalResult): boolean =>
  r.actual.effect === r.expected.effect && (r.expected.effect === 'none' || r.expected.effect === 'opportunity' || r.actual.assumption === r.expected.assumption);

export interface Score {
  total: number;
  accuracy: number;
  challenge: { truePositive: number; falsePositive: number; falseNegative: number; precision: number | null; recall: number | null };
  failures: EvalResult[];
}

export function score(results: EvalResult[]): Score {
  const hit = (r: EvalResult) => r.expected.effect === 'challenges' && isCorrect(r);
  const truePositive = results.filter(hit).length;
  // A flagged challenge is false unless it is the expected challenge on the expected assumption.
  const falsePositive = results.filter((r) => r.actual.effect === 'challenges' && !hit(r)).length;
  const falseNegative = results.filter((r) => r.expected.effect === 'challenges' && !hit(r)).length;
  const failures = results.filter((r) => !isCorrect(r));
  return {
    total: results.length,
    accuracy: results.length === 0 ? 0 : (results.length - failures.length) / results.length,
    challenge: {
      truePositive,
      falsePositive,
      falseNegative,
      precision: truePositive + falsePositive === 0 ? null : truePositive / (truePositive + falsePositive),
      recall: truePositive + falseNegative === 0 ? null : truePositive / (truePositive + falseNegative),
    },
    failures,
  };
}

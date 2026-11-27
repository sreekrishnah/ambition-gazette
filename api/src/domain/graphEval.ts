/** Pure scoring for the factor-retrieval benchmark (api/eval/factor-cases.json). No I/O, so it is unit tested. */

export interface EvalCase { id: string; text: string; factor: string | null }
export interface Ranked { id: string; score: number }

export interface Metrics {
  floor: number;
  positives: number;
  negatives: number;
  /** Positives whose best match is the labelled factor, whatever the score. */
  top1: number;
  /** Positives whose labelled factor is in the best three. */
  top3: number;
  /** Positives whose best match is correct AND passes the floor, over everything the floor lets through. */
  precision: number;
  /** Correct, accepted positives over all positives. */
  recall: number;
  /** Negatives the floor rejects, over all negatives. */
  specificity: number;
  f1: number;
}

const ratio = (a: number, b: number) => (b === 0 ? 0 : a / b);

export function score(cases: EvalCase[], rankings: Ranked[][], floor: number): Metrics {
  let positives = 0, negatives = 0, top1 = 0, top3 = 0, tp = 0, accepted = 0, rejectedNeg = 0;
  cases.forEach((c, i) => {
    const ranked = rankings[i] ?? [];
    const best = ranked[0];
    const passes = Boolean(best && best.score >= floor);
    if (passes) accepted += 1;
    if (c.factor === null) {
      negatives += 1;
      if (!passes) rejectedNeg += 1;
      return;
    }
    positives += 1;
    if (best?.id === c.factor) top1 += 1;
    if (ranked.slice(0, 3).some((r) => r.id === c.factor)) top3 += 1;
    if (passes && best?.id === c.factor) tp += 1;
  });
  const precision = ratio(tp, accepted);
  const recall = ratio(tp, positives);
  return {
    floor, positives, negatives,
    top1: ratio(top1, positives), top3: ratio(top3, positives),
    precision, recall, specificity: ratio(rejectedNeg, negatives),
    f1: ratio(2 * precision * recall, precision + recall),
  };
}

/** Picks the floor with the best F1 on the given cases; ties go to the higher floor (stricter). */
export function chooseFloor(cases: EvalCase[], rankings: Ranked[][], grid: number[]): number {
  let best = grid[0];
  let bestF1 = -1;
  for (const f of grid) {
    const m = score(cases, rankings, f);
    if (m.f1 > bestF1 || (m.f1 === bestF1 && f > best)) { best = f; bestF1 = m.f1; }
  }
  return best;
}

const STOP = new Set(['the', 'and', 'for', 'of', 'in', 'to', 'a', 'on', 'as', 'at', 'by', 'with', 'from', 'is', 'are']);
export const tokens = (s: string): string[] => s.toLowerCase().split(/[^a-z0-9]+/).filter((t) => t.length > 2 && !STOP.has(t));

/** The naive baseline: the share of a factor's name words that also appear in the text. */
export function keywordRank(text: string, factors: Array<{ id: string; name: string }>): Ranked[] {
  const t = new Set(tokens(text));
  return factors
    .map((f) => {
      const words = tokens(f.name);
      return { id: f.id, score: ratio(words.filter((w) => t.has(w)).length, words.length) };
    })
    .sort((a, b) => b.score - a.score);
}

export const evenIndexes = <T>(xs: T[]) => xs.filter((_, i) => i % 2 === 0);
export const oddIndexes = <T>(xs: T[]) => xs.filter((_, i) => i % 2 === 1);

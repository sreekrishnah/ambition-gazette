import { describe, expect, it } from 'vitest';
import { chooseFloor, evenIndexes, EvalCase, keywordRank, oddIndexes, Ranked, score, tokens } from '../src/domain/graphEval';

const cases: EvalCase[] = [
  { id: 'a', text: 'x', factor: 'F1' },
  { id: 'b', text: 'x', factor: 'F2' },
  { id: 'c', text: 'x', factor: 'F3' },
  { id: 'n1', text: 'x', factor: null },
  { id: 'n2', text: 'x', factor: null },
];
const r = (...p: Array<[string, number]>): Ranked[] => p.map(([id, s]) => ({ id, score: s }));
const rankings: Ranked[][] = [
  r(['F1', 0.9], ['F2', 0.5]),             // correct, high
  r(['F1', 0.85], ['F2', 0.8]),            // wrong top-1, truth is second
  r(['F9', 0.7], ['F8', 0.6], ['F7', 0.5], ['F3', 0.4]), // truth outside top 3
  r(['F1', 0.6]),                          // negative, low
  r(['F2', 0.88]),                         // negative, high (a false accept)
];

describe('benchmark scoring', () => {
  it('computes top-1 and top-3 independent of the floor', () => {
    const m = score(cases, rankings, 0);
    expect(m.top1).toBeCloseTo(1 / 3);
    expect(m.top3).toBeCloseTo(2 / 3);
  });

  it('applies the floor to precision, recall and specificity', () => {
    const m = score(cases, rankings, 0.8);
    // accepted: case a (correct), b (wrong), n2 (false accept) -> precision 1/3; recall 1/3; negatives rejected 1/2
    expect(m.precision).toBeCloseTo(1 / 3);
    expect(m.recall).toBeCloseTo(1 / 3);
    expect(m.specificity).toBeCloseTo(0.5);
    expect(m.f1).toBeCloseTo(1 / 3);
  });

  it('a floor above every score accepts nothing and rejects every negative', () => {
    const m = score(cases, rankings, 0.99);
    expect(m.precision).toBe(0);
    expect(m.recall).toBe(0);
    expect(m.specificity).toBe(1);
  });

  it('chooseFloor takes the best F1 and prefers the stricter floor on a tie', () => {
    const grid = [0.5, 0.6, 0.7, 0.8, 0.9];
    const f = chooseFloor(cases, rankings, grid);
    expect(score(cases, rankings, f).f1).toBeGreaterThanOrEqual(Math.max(...grid.map((g) => score(cases, rankings, g).f1)) - 1e-12);
    expect(chooseFloor([cases[0]], [rankings[0]], [0.5, 0.9])).toBe(0.9); // both perfect: stricter wins
  });

  it('keyword baseline scores the share of a factor name found in the text', () => {
    const out = keywordRank('Government raises import tariffs on lithium battery cells', [
      { id: 'bat', name: 'Lithium Battery Cell Import Tariffs & Supply Chain' },
      { id: 'cloud', name: 'Hyperscaler Datacenter Capacity & Power Availability' },
    ]);
    expect(out[0].id).toBe('bat');
    expect(out[0].score).toBeGreaterThan(out[1].score);
    expect(tokens('The AI of a')).toEqual([]);
  });

  it('the calibrate/test split is disjoint and covers everything', () => {
    const xs = [1, 2, 3, 4, 5];
    expect([...evenIndexes(xs), ...oddIndexes(xs)].sort()).toEqual(xs);
  });
});

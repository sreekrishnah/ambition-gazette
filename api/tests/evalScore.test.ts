import { describe, expect, it } from 'vitest';
import { judged, score, type EvalResult } from '../src/domain/evalScore';

const r = (id: string, exp: [string, string | null], act: [string, string | null]): EvalResult => ({
  id,
  tag: 't',
  expected: { effect: exp[0] as never, assumption: exp[1] },
  actual: { effect: act[0] as never, assumption: act[1] },
});

describe('judged', () => {
  const impact = { effect: 'challenges' as const, direction: 'worsens' as const, assumption_id: 'a1', reason: 'Rule changed.' };
  it('accepts a confident challenge on a known assumption', () => {
    expect(judged(impact, 0.9, ['a1'])).toEqual({ effect: 'challenges', assumption: 'a1' });
  });
  it('never reports an improvement as a challenge, whatever the effect label says', () => {
    expect(judged({ ...impact, direction: 'improves' }, 0.95, ['a1']).effect).toBe('none');
    expect(judged({ ...impact, direction: 'none' }, 0.95, ['a1']).effect).toBe('none');
  });
  it('accepts supports only when the direction improves', () => {
    const supports = { ...impact, effect: 'supports' as const };
    expect(judged({ ...supports, direction: 'improves' }, 0.9, ['a1']).effect).toBe('supports');
    expect(judged({ ...supports, direction: 'worsens' }, 0.9, ['a1']).effect).toBe('none');
  });
  it('drops low confidence, unknown ids and empty reasons', () => {
    expect(judged(impact, 0.5, ['a1']).effect).toBe('none');
    expect(judged(impact, 0.9, ['a2']).effect).toBe('none');
    expect(judged({ ...impact, reason: ' ' }, 0.9, ['a1']).effect).toBe('none');
  });
});

describe('score', () => {
  it('counts a challenge on the wrong assumption as both a false positive and a miss', () => {
    const s = score([r('1', ['challenges', 'a1'], ['challenges', 'a2'])]);
    expect(s.challenge).toMatchObject({ truePositive: 0, falsePositive: 1, falseNegative: 1, precision: 0, recall: 0 });
  });
  it('computes precision and recall', () => {
    const s = score([
      r('1', ['challenges', 'a1'], ['challenges', 'a1']),
      r('2', ['none', null], ['challenges', 'a1']),
      r('3', ['challenges', 'a2'], ['none', null]),
      r('4', ['none', null], ['none', null]),
    ]);
    expect(s.challenge.precision).toBe(0.5);
    expect(s.challenge.recall).toBe(0.5);
    expect(s.accuracy).toBe(0.5);
    expect(s.failures.map((f) => f.id)).toEqual(['2', '3']);
  });
  it('reports null, not 100%, when nothing was flagged', () => {
    expect(score([r('1', ['none', null], ['none', null])]).challenge.precision).toBeNull();
  });
});

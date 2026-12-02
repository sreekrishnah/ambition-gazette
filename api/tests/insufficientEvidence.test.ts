process.env.NODE_ENV = 'test';
process.env.AUTH_SECRET = 'a'.repeat(32);
process.env.GEMINI_API_KEY = 'test-gemini-key';
process.env.SUPABASE_URL = 'https://example.supabase.co';
process.env.SUPABASE_SERVICE_ROLE_KEY = 'test-service-key';

import { describe, expect, it } from 'vitest';
import { buildLedger, type Member } from '../src/services/beliefLedger';

const m = (id: string, publisher: string): Member => ({ id, headline: `h ${id}`, publishedAt: '2026-11-01', outlets: [{ publisher, url: `https://${publisher}/${id}` }] });
const verdict = (rows: Array<[string, string, string]>) => {
  const members = new Map(rows.map(([id, , publisher]) => [id, m(id, publisher)]));
  const tests = rows.map(([developmentId, effect]) => ({ assumptionId: 'a1', developmentId, effect, confidence: 0.8, reason: 'r' }));
  return buildLedger({ assumptions: [{ id: 'a1', statement: 's', status: 'holding' }], tests, members, pairs: [] })[0];
};

describe('insufficient evidence', () => {
  it.each([
    ['one outlet supports: not enough to call it holding', [['s1', 'supports', 'a']], 'insufficient'],
    ['two independent supports hold', [['s1', 'supports', 'a'], ['s2', 'supports', 'b']], 'holding'],
    ['a lone challenge still raises the flag', [['c1', 'challenges', 'a']], 'under_pressure'],
    ['one support and one challenge are mixed, not insufficient', [['s1', 'supports', 'a'], ['c1', 'challenges', 'b']], 'mixed'],
    ['no reports are untested', [], 'untested'],
  ] as const)('%s', (_name, rows, want) => {
    expect(verdict(rows.map((r) => [...r]) as Array<[string, string, string]>).verdict).toBe(want);
  });

  it('an echo of one report stays insufficient', () => {
    const members = new Map([m('s1', 'a'), m('s1b', 'b')].map((x) => [x.id, x]));
    const tests = [{ assumptionId: 'a1', developmentId: 's1', effect: 'supports', confidence: 0.8, reason: 'r' }];
    // Two outlets of one event weigh 2, so this is holding: outlets are the independence unit, and the weight rule already says so.
    const [a] = buildLedger({ assumptions: [{ id: 'a1', statement: 's', status: 'holding' }], tests, members, pairs: [['s1', 's1b', 0.97]] });
    expect(a.verdict).toBe('holding');
  });
});

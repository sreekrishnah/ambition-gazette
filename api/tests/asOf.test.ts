process.env.NODE_ENV = 'test';
process.env.AUTH_SECRET = 'a'.repeat(32);
process.env.GEMINI_API_KEY = 'test-gemini-key';
process.env.SUPABASE_URL = 'https://example.supabase.co';
process.env.SUPABASE_SERVICE_ROLE_KEY = 'test-service-key';

import { describe, expect, it } from 'vitest';
import { buildLedger, type LedgerInput, type Member } from '../src/services/beliefLedger';

const m = (id: string, publishedAt: string, publisher: string): Member => ({ id, headline: `h ${id}`, publishedAt, outlets: [{ publisher, url: `https://${publisher}/${id}` }] });
const members = new Map([m('c1', '2026-11-01', 'a'), m('c2', '2026-11-10', 'b'), m('s1', '2026-11-12', 'c'), m('s2', '2026-11-20', 'd'), m('s3', '2026-11-25', 'e'), m('c1echo', '2026-11-15', 'f')].map((x) => [x.id, x]));
const row = (developmentId: string, effect: string) => ({ assumptionId: 'a1', developmentId, effect, confidence: 0.8, reason: 'r' });
const input: LedgerInput = {
  assumptions: [{ id: 'a1', statement: 's', status: 'holding' }],
  tests: [row('c1', 'challenges'), row('c2', 'challenges'), row('s1', 'supports'), row('s2', 'supports'), row('s3', 'supports')],
  members,
  pairs: [['c1', 'c1echo', 0.97]],
};
const at = (asOf?: string) => buildLedger({ ...input, asOf })[0];

describe('as-of ledger', () => {
  it('excludes events published after the day', () => {
    const a = at('2026-11-10');
    expect(a.events.map((e) => e.developmentId).sort()).toEqual(['c1', 'c2']);
    expect(a.signals).toBe(2);
  });
  it('is inclusive of the day itself', () => {
    expect(at('2026-11-12').events.map((e) => e.developmentId)).toContain('s1');
    expect(at('2026-11-11').events.map((e) => e.developmentId)).not.toContain('s1');
  });
  it('as of the latest day equals the current ledger', () => {
    expect(at('2026-11-25')).toEqual(at());
  });
  it('a verdict that flips later is not visible earlier', () => {
    expect(at('2026-11-20').verdict).toBe('under_pressure'); // weight 3 (c1 has two outlets by 11-15) vs 2
    expect(at('2026-11-25').verdict).toBe('mixed'); // the third support ties it
  });
  it('an echo published later does not add outlets to an earlier day', () => {
    expect(at('2026-11-10').events.find((e) => e.developmentId === 'c1')!.outlets).toHaveLength(1);
    expect(at('2026-11-15').events.find((e) => e.developmentId === 'c1')!.outlets).toHaveLength(2);
  });
  it('before any report everything is untested', () => {
    expect(at('2026-10-31').verdict).toBe('untested');
  });
  it('history stops at the as-of day and follows the real replay', () => {
    expect(at().history.map((h) => [h.date, h.verdict])).toEqual([['2026-11-01', 'under_pressure'], ['2026-11-25', 'mixed']]);
    expect(at('2026-11-20').history.map((h) => h.verdict)).toEqual(['under_pressure']);
  });
});

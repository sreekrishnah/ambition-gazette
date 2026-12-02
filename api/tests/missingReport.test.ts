process.env.NODE_ENV = 'test';
process.env.AUTH_SECRET = 'a'.repeat(32);
process.env.GEMINI_API_KEY = 'test-gemini-key';
process.env.SUPABASE_URL = 'https://example.supabase.co';
process.env.SUPABASE_SERVICE_ROLE_KEY = 'test-service-key';

import { describe, expect, it } from 'vitest';
import { verdictOf, type LedgerAssumption, type LedgerEvent } from '../src/services/beliefLedger';
import { missingReports, outletsToSettle } from '../src/services/missingReport';

let n = 0;
const ev = (effect: string, outlets = 1): LedgerEvent => ({ developmentId: `d${n++}`, headline: 'h', firstReported: '2026-11-01', effect, confidence: 0.8, reason: 'r', articles: outlets, outlets: Array.from({ length: outlets }, (_, i) => ({ publisher: `p${i}`, url: '' })), disputed: false });
const asm = (id: string, events: LedgerEvent[]): LedgerAssumption => ({ id, statement: `S ${id}`, status: 'holding', ambitionId: 'amb_x', ambition: 'x', verdict: verdictOf(events), headline: '', history: [], signals: events.length, events, witness: [] });

describe('smallest missing report', () => {
  // A lone challenge already counts as under_pressure (see verdictOf), so one outlet is enough to settle an untested assumption.
  it('untested needs one outlet', () => expect(outletsToSettle([])).toBe(1));
  it('one supporting outlet needs one more', () => expect(outletsToSettle([ev('supports')])).toBe(1));
  it('a 1-1 tie needs one', () => expect(outletsToSettle([ev('supports'), ev('challenges')])).toBe(1));
  it('a settled assumption needs nothing', () => {
    expect(outletsToSettle([ev('supports', 2)])).toBeNull();
    expect(outletsToSettle([ev('challenges')])).toBeNull();
  });
  it('ranks cheapest first and leaves settled assumptions out', () => {
    const list = missingReports([asm('a', []), asm('b', [ev('supports')]), asm('c', [ev('challenges')])]);
    expect(list.map((r) => [r.assumptionId, r.outlets])).toEqual([['a', 1], ['b', 1]]);
  });
});

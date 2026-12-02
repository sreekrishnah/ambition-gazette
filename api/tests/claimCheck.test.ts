process.env.NODE_ENV = 'test';
process.env.AUTH_SECRET = 'a'.repeat(32);
process.env.GEMINI_API_KEY = 'test-gemini-key';
process.env.SUPABASE_URL = 'https://example.supabase.co';
process.env.SUPABASE_SERVICE_ROLE_KEY = 'test-service-key';

import { describe, expect, it } from 'vitest';
import { checkSuggestion } from '../src/services/claimCheck';
import type { Suggestion } from '../src/services/actionLoop';
import type { LedgerAssumption, LedgerEvent } from '../src/services/beliefLedger';

const ev = (id: string, effect: string, publishers: string[]): LedgerEvent => ({ developmentId: `dev_${id}`, headline: id, firstReported: '2026-11-01', effect, confidence: 0.9, reason: 'r', articles: 1, outlets: publishers.map((p) => ({ publisher: p, url: `https://${p}/${id}` })), disputed: false });
const asm = (verdict: LedgerAssumption['verdict'], events: LedgerEvent[]): LedgerAssumption => ({ id: 'assm_x', statement: 's', status: 'holding', ambitionId: 'amb_y', ambition: 'a', verdict, headline: 'h', history: [], signals: events.length, events, witness: [] });
const sug = (over: Partial<Suggestion> = {}): Suggestion => ({ key: 'k', assumptionId: 'x', ambitionId: 'y', title: 'Act', whyNow: 'A report points the same way.', firstStep: 's', expectedOutcome: 'o', priority: 'high', dueInDays: 3, developmentId: 'c1', ...over });
const grounded = asm('under_pressure', [ev('c1', 'challenges', ['a']), ev('c2', 'challenges', ['b'])]);

describe('checkSuggestion', () => {
  it('passes a grounded suggestion', () => {
    expect(checkSuggestion(sug(), grounded)).toEqual([]);
    expect(checkSuggestion(sug({ developmentId: null }), grounded)).toEqual([]);
  });
  it.each([
    ['a development that is not in the evidence', sug({ developmentId: 'ghost' }), grounded, /not among/],
    ['an event that supports the assumption', sug({ developmentId: 's1' }), asm('mixed', [ev('c1', 'challenges', ['a']), ev('s1', 'supports', ['b'])]), /supports/],
    ['an event that is only an opportunity', sug({ developmentId: 'o1' }), asm('under_pressure', [ev('c1', 'challenges', ['a']), ev('o1', 'opportunity', ['b'])]), /does not challenge/],
    ['a confirmation claim on one outlet', sug({ whyNow: 'The change is confirmed.' }), asm('under_pressure', [ev('c1', 'challenges', ['a'])]), /1 outlet\./],
    ['an assumption that no longer needs advice', sug({ developmentId: null }), asm('holding', [ev('s1', 'supports', ['a'])]), /no longer needs advice/],
    ['a different assumption', sug({ assumptionId: 'other' }), grounded, /different assumption/],
  ])('fails %s', (_name, s, a, reason) => {
    expect(checkSuggestion(s, a).join(' ')).toMatch(reason);
  });
  it('accepts a confirmation claim backed by two outlets, and a stripped or prefixed id', () => {
    expect(checkSuggestion(sug({ whyNow: 'Two outlets independently confirmed it.', developmentId: 'dev_c2' }), grounded)).toEqual([]);
  });
  it('returns every reason, not just the first', () => {
    expect(checkSuggestion(sug({ developmentId: 'ghost', assumptionId: 'other' }), grounded)).toHaveLength(2);
  });
});

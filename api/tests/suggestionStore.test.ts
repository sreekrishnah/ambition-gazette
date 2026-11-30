process.env.NODE_ENV = 'test';
process.env.AUTH_SECRET = 'a'.repeat(32);
process.env.GEMINI_API_KEY = 'test-gemini-key';
process.env.SUPABASE_URL = 'https://example.supabase.co';
process.env.SUPABASE_SERVICE_ROLE_KEY = 'test-service-key';

import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { closeRelate, initRelate, type RelateService } from '../src/lib/relate';
import { ensureGraphSchema } from '../src/services/graphRetrieval';
import { relateSuggestionStore, SUGGESTION_TTL_MS } from '../src/services/suggestionStore';
import type { Suggestion } from '../src/services/actionLoop';

const ASSUMPTION = '22222222-2222-4222-8222-222222222222';
const s = (over: Partial<Suggestion> = {}): Suggestion => ({
  key: 'k1', assumptionId: ASSUMPTION, ambitionId: 'a1', title: 'Ask two installers how charges change your pricing', whyNow: 'Four outlets report a charge.',
  firstStep: 'Email two installers today.', expectedOutcome: 'Know if your margin survives.', priority: 'high', dueInDays: 5, developmentId: 'd1', ...over,
});

describe('suggestions saved in the Relate graph', () => {
  let relate: RelateService;
  let nowMs = Date.parse('2026-11-29T10:00:00Z');
  beforeEach(() => {
    closeRelate();
    relate = initRelate({ dbPath: ':memory:' });
    ensureGraphSchema(relate);
    relate.executeWrite(`CREATE (:Assumption {id: $id, statement: 'Net metering continues'})`, { id: `assm_${ASSUMPTION}` });
    nowMs = Date.parse('2026-11-29T10:00:00Z');
  });
  afterEach(() => closeRelate());
  const store = () => relateSuggestionStore(() => relate, () => nowMs);

  it('returns exactly what was saved and links it to the assumption it is about', () => {
    store().put('k1', ASSUMPTION, s());
    expect(store().get('k1')).toEqual(s());
    const linked = relate.query<{ n: number }>(`MATCH (:Assumption {id: $id})-[:SUGGESTS]->(g:Suggestion) RETURN count(g) AS n`, { id: `assm_${ASSUMPTION}` })[0].n;
    expect(Number(linked)).toBe(1);
  });

  it('remembers that the model declined, so it is not asked again for the same evidence', () => {
    expect(store().get('k2')).toBeUndefined();
    store().put('k2', ASSUMPTION, null);
    expect(store().get('k2')).toBeNull();
  });

  it('keeps a null development as null and drops a suggestion after a day', () => {
    store().put('k3', ASSUMPTION, s({ key: 'k3', developmentId: null }));
    expect(store().get('k3')?.developmentId).toBeNull();
    nowMs += SUGGESTION_TTL_MS + 1000;
    expect(store().get('k3')).toBeUndefined();
  });

  it('overwrites a saved step for the same key instead of duplicating the node', () => {
    store().put('k1', ASSUMPTION, s());
    store().put('k1', ASSUMPTION, s({ title: 'A different, newer step to take' }));
    expect(store().get('k1')?.title).toBe('A different, newer step to take');
    expect(Number(relate.query<{ n: number }>('MATCH (g:Suggestion) RETURN count(g) AS n')[0].n)).toBe(1);
  });
});

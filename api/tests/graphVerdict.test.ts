process.env.NODE_ENV = 'test';
process.env.AUTH_SECRET = 'a'.repeat(32);
process.env.GEMINI_API_KEY = 'test-gemini-key';
process.env.SUPABASE_URL = 'https://example.supabase.co';
process.env.SUPABASE_SERVICE_ROLE_KEY = 'test-service-key';

import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { closeRelate, initRelate, RelateService } from '../src/lib/relate';
import { ensureGraphSchema, EMBEDDING_DIMENSIONS } from '../src/services/graphRetrieval';
import { liveFounderId } from '../src/services/graphSync';
import { writeUserGraph, type SyncInput } from './fixtures/seedUser';
import { readLedger } from '../src/services/beliefLedger';
import { verdictsInGraph } from '../src/services/graphVerdict';

const USER = '11111111-1111-4111-8111-111111111111';
const FID = liveFounderId(USER);
// Orthogonal vectors: no two developments are echoes of each other.
const vec = (n: number) => new Array(EMBEDDING_DIMENSIONS).fill(0).map((_, i) => (i === n ? 1 : 0));
const sig = (assumption_id: string, development_id: string, effect: string, at = '2026-11-20T00:00:00Z') => ({ assumption_id, development_id, effect, reason: 'r', confidence: 0.8, publisher_count: 1, occurred_at: at });
const devs = ['d1', 'd2', 'd3', 'd4', 'd5', 'd6', 'd7'];
const input: SyncInput = {
  userId: USER, name: 'Asha',
  ambitions: [{ id: 'a1', title: 'Solar business', horizon: '3 years' }],
  assumptions: ['s1', 's2', 's3', 's4', 's5', 's6'].map((id) => ({ id, ambition_id: 'a1', statement: `Assumption ${id} is true`, status: 'holding' })),
  signals: [
    sig('s1', 'd1', 'challenges'), sig('s1', 'd2', 'supports'),       // two outlets vs one: under_pressure
    sig('s2', 'd3', 'supports'),                                      // one outlet: insufficient
    sig('s4', 'd1', 'supports'), sig('s4', 'd4', 'supports'),         // two supports: holding
    sig('s5', 'd5', 'challenges'), sig('s5', 'd6', 'supports'),       // one vs one: mixed
    sig('s6', 'd7', 'challenges'),                                    // d7 is published after the as-of day below
  ],                                                                  // s3 has no reports: untested
  developments: devs.map((id, i) => ({ id, story_id: `st${i}`, headline: `headline ${id}`, occurred_at: id === 'd7' ? '2026-11-30T00:00:00Z' : '2026-11-20T00:00:00Z', evidence_strength: 'strong', embedding: vec(i) })),
  stories: devs.map((_, i) => ({ id: `st${i}`, title: `Story ${i}`, category: 'policy' })),
  sources: [
    ...['A', 'B'].map((p) => ({ development_id: 'd1', url: `https://${p}.test/1`, publisher: p, published_at: '' })),
    ...['d2', 'd3', 'd4', 'd5', 'd6', 'd7'].map((d, i) => ({ development_id: d, url: `https://p${i}.test/${d}`, publisher: `P${i}`, published_at: '' })),
  ],
  actions: [],
};

describe('verdict computed in Relate', () => {
  let relate: RelateService;
  beforeEach(() => { closeRelate(); relate = initRelate({ dbPath: ':memory:' }); ensureGraphSchema(relate); writeUserGraph(relate, input); });
  afterEach(() => closeRelate());

  it('gives the expected verdict per assumption, with no model', () => {
    const v = verdictsInGraph(FID, relate);
    expect(Object.fromEntries([...v].map(([k, x]) => [k.replace(/^assm_/, ''), x]))).toEqual({
      s1: 'under_pressure', s2: 'insufficient', s3: 'untested', s4: 'holding', s5: 'mixed', s6: 'under_pressure',
    });
  });
  it('equals the JS ledger on every assumption (no echoes in this store)', () => {
    const js = new Map(readLedger(FID, relate).map((a) => [a.id, a.verdict]));
    expect(verdictsInGraph(FID, relate)).toEqual(js);
  });
  it('as-of: a later report is not counted, and equals the JS ledger as of that day', () => {
    const asOf = '2026-11-25';
    const js = new Map(readLedger(FID, relate, asOf).map((a) => [a.id, a.verdict]));
    const cypher = verdictsInGraph(FID, relate, asOf);
    expect(cypher).toEqual(js);
    expect(cypher.get('assm_s6')).toBe('untested');
  });
});

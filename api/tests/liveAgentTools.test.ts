process.env.NODE_ENV = 'test';
process.env.AUTH_SECRET = 'a'.repeat(32);
process.env.GEMINI_API_KEY = 'test-gemini-key';
process.env.SUPABASE_URL = 'https://example.supabase.co';
process.env.SUPABASE_SERVICE_ROLE_KEY = 'test-service-key';

import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { closeRelate, initRelate, RelateService } from '../src/lib/relate';
import { EMBEDDING_DIMENSIONS, ensureGraphSchema } from '../src/services/graphRetrieval';
import { SyncInput, writeUserGraph } from '../src/services/graphSync';
import { liveAmbitionImpacts, liveAssumptionContext, liveDevelopmentEvidence, liveExplainPath, liveRelatedEvidence } from '../src/services/liveAgentTools';

const oneHot = (i: number, blend?: [number, number]) => {
  const v = new Array(EMBEDDING_DIMENSIONS).fill(0);
  v[i] = 1;
  if (blend) v[blend[0]] = blend[1];
  return v;
};

const ME = '11111111-1111-4111-8111-111111111111';
const YOU = '22222222-2222-4222-8222-222222222222';

const plan = (userId: string, amb: string, assm: string, over: Partial<SyncInput> = {}): SyncInput => ({
  userId, name: 'Someone',
  ambitions: [{ id: amb, title: `Plan ${amb}`, horizon: null }],
  assumptions: [{ id: assm, ambition_id: amb, statement: `Assumption ${assm}`, status: 'challenged' }],
  signals: [
    { assumption_id: assm, development_id: 'd1', effect: 'challenges', reason: 'Duty raised', confidence: 0.8, publisher_count: 2, occurred_at: '2026-11-20T00:00:00Z' },
    { assumption_id: assm, development_id: 'd2', effect: 'supports', reason: 'Earlier similar report', confidence: 0.7, publisher_count: 1, occurred_at: '2026-11-10T00:00:00Z' },
  ],
  developments: [
    { id: 'd1', story_id: 's1', headline: 'Duty on solar cells rises', occurred_at: '2026-11-20T00:00:00Z', evidence_strength: 'strong', embedding: oneHot(1) },
    { id: 'd2', story_id: 's1', headline: 'Customs tightens solar rules', occurred_at: '2026-11-10T00:00:00Z', evidence_strength: 'moderate', embedding: oneHot(1, [2, 0.2]) },
  ],
  stories: [{ id: 's1', title: 'Solar import policy', category: 'policy' }],
  sources: [{ development_id: 'd1', url: 'https://example.test/a', publisher: 'Example Times', published_at: '2026-11-20T00:00:00Z' }],
  ...over,
});

describe('voice agent graph tools on a real user plan', () => {
  let relate: RelateService;
  beforeEach(() => {
    closeRelate();
    relate = initRelate({ dbPath: ':memory:' });
    ensureGraphSchema(relate);
    writeUserGraph(relate, plan(ME, 'a1', 's1'));
    writeUserGraph(relate, plan(YOU, 'b1', 'x1'));
  });
  afterEach(() => closeRelate());

  it('returns the stored judgement for a development, accepting a raw uuid-style id or the graph id', () => {
    const a = liveAmbitionImpacts(ME, 'd1', relate);
    const b = liveAmbitionImpacts(ME, 'dev_d1', relate);
    expect(a.impacts).toEqual(b.impacts);
    expect(a.totalImpacts).toBe(1);
    expect(a.impacts[0]).toMatchObject({ effect: 'challenges', assumptionStatus: 'challenged', ambition: 'Plan a1' });
    expect(a.impacts[0].confidence).toBeCloseTo(0.8);
  });

  it('never returns another user\'s plan, even for the same development', () => {
    const text = JSON.stringify(liveAmbitionImpacts(ME, 'd1', relate));
    expect(text).not.toContain('Plan b1');
    expect(text).not.toContain('Assumption x1');
    expect(liveAssumptionContext.bind(null, ME, 'x1', relate)).toThrow(/owned by your founder/);
    expect(liveExplainPath(ME, 'd1', 'b1', relate).paths).toEqual([]);
  });

  it('says so plainly when a development tested nothing of the caller\'s', () => {
    relate.executeWrite('MATCH ()-[t:TESTS]->() DELETE t'); // judgments leave the graph by retraction now, not by a re-sync
    writeUserGraph(relate, plan(ME, 'a1', 's1', { signals: [{ assumption_id: 's1', development_id: 'd2', effect: 'supports', reason: 'r', confidence: 0.7, publisher_count: 1, occurred_at: '2026-11-10T00:00:00Z' }] }));
    const r = liveAmbitionImpacts(ME, 'd1', relate);
    expect(r.totalImpacts).toBe(0);
    expect(r.summaryNote).toMatch(/not tested/);
  });

  it('rejects an unknown development instead of inventing one', () => {
    expect(() => liveAmbitionImpacts(ME, 'ghost', relate)).toThrow(/not found/i);
  });

  it('gives sources and story for a development', () => {
    const r = liveDevelopmentEvidence('d1', relate);
    expect(r.story?.title).toBe('Solar import policy');
    expect(r.sources).toHaveLength(1);
    expect(r.sources[0].publisher).toBe('Example Times');
  });

  it('lists the evidence behind one assumption, newest first', () => {
    const r = liveAssumptionContext(ME, 's1', relate);
    expect(r.evidence.map((e) => e.developmentId)).toEqual(['dev_d1', 'dev_d2']);
    expect(r.assumption.ambition).toBe('Plan a1');
  });

  it('traces development -> assumption -> ambition from stored edges', () => {
    const r = liveExplainPath(ME, 'd1', 'a1', relate);
    expect(r.paths).toHaveLength(1);
    expect(r.paths[0].steps[0].relationship).toContain('TESTS (challenges, 80% confidence)');
    expect(r.paths[0].story).toBe('Solar import policy');
  });

  it('finds related earlier evidence by vector similarity, scoped to the caller', () => {
    const r = liveRelatedEvidence(ME, 'd1', relate);
    expect(r.related.map((x) => x.developmentId)).toEqual(['dev_d2']);
    expect(JSON.stringify(r)).not.toContain('Plan b1');
  });
});

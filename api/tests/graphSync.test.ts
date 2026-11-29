process.env.NODE_ENV = 'test';
process.env.AUTH_SECRET = 'a'.repeat(32);
process.env.GEMINI_API_KEY = 'test-gemini-key';
process.env.SUPABASE_URL = 'https://example.supabase.co';
process.env.SUPABASE_SERVICE_ROLE_KEY = 'test-service-key';

import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { closeRelate, initRelate, RelateService } from '../src/lib/relate';
import { ensureGraphSchema, EMBEDDING_DIMENSIONS, findRelatedEvidence } from '../src/services/graphRetrieval';
import { liveFounderId, parseVector, writeUserGraph, SyncInput } from '../src/services/graphSync';
import { getLivePlanGraph, isLiveFounder, listLiveDevelopments } from '../src/services/liveGraph';
import { bootstrapGraph } from '../src/services/graphEmbed';

const oneHot = (i: number, blend?: [number, number]) => {
  const v = new Array(EMBEDDING_DIMENSIONS).fill(0);
  v[i] = 1;
  if (blend) v[blend[0]] = blend[1];
  return v;
};

const USER = '11111111-1111-4111-8111-111111111111';
const OTHER = '22222222-2222-4222-8222-222222222222';

const input = (over: Partial<SyncInput> = {}): SyncInput => ({
  userId: USER,
  name: 'Asha',
  ambitions: [{ id: 'a1', title: 'Launch a solar startup in India', horizon: '3 years' }],
  assumptions: [
    { id: 's1', ambition_id: 'a1', statement: 'Import duty on solar cells stays below 20 percent', status: 'challenged' },
    { id: 's2', ambition_id: 'a1', statement: 'Rooftop subsidies continue through 2028', status: 'holding' },
  ],
  signals: [
    { assumption_id: 's1', development_id: 'd1', effect: 'challenges', reason: 'Duty raised to 40 percent', confidence: 0.82, publisher_count: 2, occurred_at: '2026-11-20T00:00:00Z' },
    { assumption_id: 's1', development_id: 'd2', effect: 'challenges', reason: 'Customs rule tightened', confidence: 0.7, publisher_count: 1, occurred_at: '2026-11-10T00:00:00Z' },
  ],
  developments: [
    { id: 'd1', story_id: 'st1', headline: 'India lifts duty on imported solar cells', occurred_at: '2026-11-20T00:00:00Z', evidence_strength: 'strong', embedding: oneHot(1) },
    { id: 'd2', story_id: 'st1', headline: 'Customs tightens solar import rules', occurred_at: '2026-11-10T00:00:00Z', evidence_strength: 'moderate', embedding: oneHot(1, [2, 0.2]) },
    { id: 'd3', story_id: 'st2', headline: 'Local bakery wins award', occurred_at: '2026-11-21T00:00:00Z', evidence_strength: 'weak', embedding: oneHot(500) },
  ],
  stories: [
    { id: 'st1', title: 'Solar import policy', category: 'policy' },
    { id: 'st2', title: 'Food', category: 'lifestyle' },
  ],
  sources: [
    { development_id: 'd1', url: 'https://example.test/a', publisher: 'Example Times', published_at: '2026-11-20T00:00:00Z' },
    { development_id: 'd1', url: 'https://example.test/b', publisher: 'Other Wire', published_at: '2026-11-20T01:00:00Z' },
  ],
  ...over,
});

describe('live sync of a real plan into Relate', () => {
  let relate: RelateService;
  beforeEach(() => {
    closeRelate();
    relate = initRelate({ dbPath: ':memory:' });
    ensureGraphSchema(relate);
  });
  afterEach(() => closeRelate());

  const count = (cypher: string) => Number(relate.query<{ n: number }>(cypher)[0].n);

  it('writes the plan, the evidence and the TESTS edges', () => {
    const summary = writeUserGraph(relate, input());
    expect(summary).toEqual({ ambitions: 1, assumptions: 2, developments: 3, tests: 2, actions: 0 });
    expect(count('MATCH (:Founder)-[:PURSUES]->(:Ambition)-[:DEPENDS_ON]->(:Assumption) RETURN count(*) AS n')).toBe(2);
    const t = relate.query<{ effect: string; confidence: number }>('MATCH (:Development {id: "dev_d1"})-[t:TESTS]->(:Assumption {id: "assm_s1"}) RETURN t.effect AS effect, t.confidence AS confidence')[0];
    expect(t.effect).toBe('challenges');
    expect(t.confidence).toBeCloseTo(0.82);
    expect(count('MATCH (:Development {id: "dev_d1"})-[:CITED_BY]->(:Source) RETURN count(*) AS n')).toBe(2);
  });

  it('is idempotent; the graph is the first layer, so a sync adds what is missing but does not delete assumptions or judgments', () => {
    writeUserGraph(relate, input());
    writeUserGraph(relate, input());
    expect(count('MATCH (n:Assumption) RETURN count(n) AS n')).toBe(2);
    expect(count('MATCH ()-[t:TESTS]->() RETURN count(t) AS n')).toBe(2);
    // Supabase no longer lists one assumption (deleted straight in the backing store): Relate keeps it, deletions go through the graph.
    writeUserGraph(relate, input({ assumptions: [input().assumptions[1]], signals: [] }));
    expect(count('MATCH (n:Assumption) RETURN count(n) AS n')).toBe(2);
    expect(count('MATCH (:Ambition)-[:DEPENDS_ON]->(n:Assumption) RETURN count(n) AS n')).toBe(2); // and re-attaches it to the rebuilt ambition
    expect(count('MATCH ()-[t:TESTS]->() RETURN count(t) AS n')).toBe(2);
  });

  it('a newer backing copy replaces a synced graph copy; an older one does not', () => {
    writeUserGraph(relate, input({ assumptions: input().assumptions.map((x) => ({ ...x, updated_at: '2026-11-20T00:00:00Z' })) }));
    writeUserGraph(relate, input({ assumptions: input().assumptions.map((x) => ({ ...x, statement: 'EDITED ELSEWHERE', updated_at: '2026-11-25T00:00:00Z' })) }));
    expect(relate.query<{ s: string }>("MATCH (n:Assumption {id: 'assm_s1'}) RETURN n.statement AS s")[0].s).toBe('EDITED ELSEWHERE');
    writeUserGraph(relate, input({ assumptions: input().assumptions.map((x) => ({ ...x, statement: 'OLDER', updated_at: '2026-11-01T00:00:00Z' })) }));
    expect(relate.query<{ s: string }>("MATCH (n:Assumption {id: 'assm_s1'}) RETURN n.statement AS s")[0].s).toBe('EDITED ELSEWHERE');
  });

  it('ignores a signal that points at an assumption or development that is not in the input', () => {
    const base = input();
    const s = writeUserGraph(relate, input({ signals: [...base.signals, { ...base.signals[0], assumption_id: 'ghost' }, { ...base.signals[0], development_id: 'ghost' }] }));
    expect(s.tests).toBe(2);
  });

  it('keeps two users apart', () => {
    writeUserGraph(relate, input());
    writeUserGraph(relate, input({ userId: OTHER, name: 'Ben', ambitions: [{ id: 'b1', title: 'Open a bakery', horizon: null }], assumptions: [{ id: 'b2', ambition_id: 'b1', statement: 'Flour prices stay flat', status: 'holding' }], signals: [] }));
    const mine = getLivePlanGraph(USER, undefined, relate);
    expect(mine.founderId).toBe(liveFounderId(USER));
    expect(mine.nodes.some((n) => n.label === 'Open a bakery' || n.label === 'Flour prices stay flat')).toBe(false);
    // re-syncing one user must not touch the other
    writeUserGraph(relate, input());
    expect(getLivePlanGraph(OTHER, undefined, relate).nodes.some((n) => n.label === 'Flour prices stay flat')).toBe(true);
  });

  it('builds a my_reality payload from stored links only', () => {
    writeUserGraph(relate, input());
    const g = getLivePlanGraph(USER, undefined, relate);
    expect(g.mode).toBe('my_reality');
    expect(g.nodes.filter((n) => n.type === 'assumption')).toHaveLength(2);
    const ids = new Set(g.nodes.map((n) => n.id));
    expect(g.links.every((l) => ids.has(l.source) && ids.has(l.target))).toBe(true);
    expect(g.links.filter((l) => l.relationship === 'TESTS')).toHaveLength(2);
    expect(g.nodes.find((n) => n.id === 'assm_s1')?.status).toBe('challenged');
  });

  it('builds an event_impact payload with five stages for one development', () => {
    writeUserGraph(relate, input());
    const g = getLivePlanGraph(USER, 'dev_d1', relate);
    expect(g.mode).toBe('event_impact');
    expect(g.timeline).toHaveLength(5);
    expect(g.nodes.filter((n) => n.type === 'assumption').map((n) => n.id)).toEqual(['assm_s1']);
    expect(g.nodes.filter((n) => n.type === 'source')).toHaveLength(2);
    const last = g.timeline![4];
    expect(new Set(last.nodeIds)).toEqual(new Set(g.nodes.map((n) => n.id)));
    expect(() => getLivePlanGraph(USER, 'dev_d3', relate)).toThrow(/has not tested/);
  });

  it('lists the user developments that tested a plan, newest first', () => {
    writeUserGraph(relate, input());
    const list = listLiveDevelopments(USER, relate);
    expect(list.map((d) => d.id)).toEqual(['dev_d1', 'dev_d2']);
    expect(isLiveFounder(USER, relate)).toBe(true);
    expect(isLiveFounder('nobody', relate)).toBe(false);
  });

  it('finds related earlier evidence by embedding, then the assumptions it tested', () => {
    writeUserGraph(relate, input());
    const rows = findRelatedEvidence(relate, { developmentId: 'dev_d1', founderId: liveFounderId(USER) });
    expect(rows.map((r) => r.developmentId)).toEqual(['dev_d2']);
    expect(rows[0].assumptionId).toBe('assm_s1');
    expect(rows[0].similarity).toBeGreaterThan(0.9);
    // another founder gets nothing: the traversal is pinned to the founder
    expect(findRelatedEvidence(relate, { developmentId: 'dev_d1', founderId: liveFounderId(OTHER) })).toEqual([]);
  });

  it('parses pgvector strings and rejects wrong dimensions', () => {
    expect(parseVector(JSON.stringify(oneHot(3)))).toHaveLength(EMBEDDING_DIMENSIONS);
    expect(parseVector('[1,2,3]')).toBeNull();
    expect(parseVector(null)).toBeNull();
  });
});

describe('graph bootstrap', () => {
  afterEach(() => closeRelate());
  it('seeds an empty store so the explorer scenarios resolve (the 404 on a fresh deployment)', async () => {
    closeRelate();
    const relate = initRelate({ dbPath: ':memory:' });
    expect(Number(relate.query<{ n: number }>('MATCH (d:Development) RETURN count(d) AS n')[0].n)).toBe(0);
    const r = await bootstrapGraph(relate); // embedding fails here (fake key); the graph must still be usable
    expect(r.seeded).toBe(true);
    expect(Number(relate.query<{ n: number }>('MATCH (d:Development {id: "dev_synth_foundry_packaging_halt"}) RETURN count(d) AS n')[0].n)).toBe(1);
    expect((await bootstrapGraph(relate)).seeded).toBe(false);
  }, 60_000);
});

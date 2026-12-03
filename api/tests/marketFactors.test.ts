process.env.NODE_ENV = 'test';
process.env.AUTH_SECRET = 'a'.repeat(32);
process.env.GEMINI_API_KEY = 'test-gemini-key';
process.env.SUPABASE_URL = 'https://example.supabase.co';
process.env.SUPABASE_SERVICE_ROLE_KEY = 'test-service-key';

import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { closeRelate, initRelate, RelateService } from '../src/lib/relate';
import { backfillAssumptionFactors, linkAssumptionFactors } from '../src/services/assumptionFactors';
import { EMBEDDING_DIMENSIONS, ensureGraphSchema, findExposure, setEmbedding } from '../src/services/graphRetrieval';
import { liveFounderId } from '../src/services/graphSync';
import { writeUserGraph } from './fixtures/seedUser';
import { GENERAL_FACTORS, seedGeneralFactors } from '../src/services/marketFactors';

const USER = '11111111-1111-4111-8111-111111111111';
const FID = liveFounderId(USER);
/** Unit vector along one axis, optionally leaning toward another: similarity between two different axes is 0, to a leaning vector is close to 1. */
const axis = (i: number, lean?: [number, number]) => { const v = new Array(EMBEDDING_DIMENSIONS).fill(0); v[i] = 1; if (lean) v[lean[0]] = lean[1]; return v; };
const AXIS: Record<string, number> = Object.fromEntries(GENERAL_FACTORS.map((f, i) => [f.id, i + 1]));
const count = (r: RelateService, c: string) => Number(r.query<{ n: number }>(c)[0].n);

describe('cross-sector market factors', () => {
  let relate: RelateService;
  beforeEach(() => {
    closeRelate(); relate = initRelate({ dbPath: ':memory:' }); ensureGraphSchema(relate); seedGeneralFactors(relate);
    for (const f of GENERAL_FACTORS) setEmbedding(relate, 'MarketFactor', f.id, axis(AXIS[f.id]));
    writeUserGraph(relate, {
      userId: USER, name: 'Asha', ambitions: [{ id: 'a1', title: 'Solar installation business', horizon: '2y' }],
      assumptions: [
        { id: 's1', ambition_id: 'a1', statement: 'Imported solar module prices stay low enough to price competitively', status: 'holding' },
        { id: 's2', ambition_id: 'a1', statement: 'Net metering lets customers sell surplus power', status: 'holding' },
      ],
      signals: [], developments: [], stories: [], sources: [],
    });
  });
  afterEach(() => closeRelate());

  it('seeds idempotently and every propagation edge points at a factor that exists', () => {
    seedGeneralFactors(relate);
    const edges = GENERAL_FACTORS.reduce((n, f) => n + (f.propagatesTo?.length ?? 0), 0);
    expect(count(relate, 'MATCH (m:MarketFactor) RETURN count(m) AS n')).toBe(GENERAL_FACTORS.length);
    expect(count(relate, 'MATCH (:MarketFactor)-[r:PROPAGATES_TO]->(:MarketFactor) RETURN count(r) AS n')).toBe(edges);
    const ids = new Set(GENERAL_FACTORS.map((f) => f.id));
    for (const f of GENERAL_FACTORS) for (const p of f.propagatesTo ?? []) expect(ids.has(p.target)).toBe(true);
  });

  it('links an assumption to the best-matching factors only (floor, margin, at most two) and replaces them when it is relinked', async () => {
    // Two factors whose vectors are nearly the same (cosine 0.995), the rest orthogonal: both pass the floor and the margin.
    setEmbedding(relate, 'MarketFactor', 'mf_trade_tariffs', axis(AXIS.mf_component_prices, [AXIS.mf_trade_tariffs, 0.1]));
    expect(await linkAssumptionFactors(relate, 'assm_s1', 'x', async () => axis(AXIS.mf_component_prices))).toBe(2);
    expect(relate.query<{ f: string }>("MATCH (:Assumption {id: 'assm_s1'})-[:COVERS]->(m) RETURN m.id AS f ORDER BY f").map((r) => r.f)).toEqual(['mf_component_prices', 'mf_trade_tariffs']);
    expect(await linkAssumptionFactors(relate, 'assm_s1', 'x', async () => axis(AXIS.mf_customer_demand))).toBe(1);
    expect(relate.query<{ f: string }>("MATCH (:Assumption {id: 'assm_s1'})-[:COVERS]->(m) RETURN m.id AS f").map((r) => r.f)).toEqual(['mf_customer_demand']);
    expect(await linkAssumptionFactors(relate, 'assm_s1', 'x', async () => axis(500))).toBe(0); // nothing similar enough: no link, not a guess
  });

  it('backfill links only real, never-linked assumptions, and one failure does not stop the others', async () => {
    let calls = 0;
    const embed = async (text: string) => { calls++; if (text.startsWith('Imported')) throw new Error('quota'); return axis(AXIS.mf_energy_grid_policy); };
    expect(await backfillAssumptionFactors(relate, USER, embed)).toBe(1);
    expect(relate.query('MATCH (:Assumption {id: $id})-[:COVERS]->(m) RETURN m.id AS f', { id: 'assm_s2' })).toEqual([{ f: 'mf_energy_grid_policy' }]);
    calls = 0;
    await backfillAssumptionFactors(relate, USER, embed);
    expect(calls).toBe(1); // s2 is done; only the failed s1 is retried
  });

  it('a real development reaches a real assumption through factors, one hop away: duty -> component prices -> the module-price assumption', async () => {
    await linkAssumptionFactors(relate, 'assm_s1', 'x', async () => axis(AXIS.mf_component_prices));
    relate.executeWrite("MERGE (d:Development {id: 'dev_duty'}) SET d.headline = 'India raises basic customs duty on solar modules'");
    setEmbedding(relate, 'Development', 'dev_duty', axis(AXIS.mf_trade_tariffs, [AXIS.mf_trade_tariffs, 1]));
    const rows = findExposure(relate, { developmentId: 'dev_duty', founderId: FID });
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({ entryFactorId: 'mf_trade_tariffs', coveredFactorId: 'mf_component_prices', hops: 1, assumption: expect.stringContaining('module prices') });
    expect(rows[0].strength).toBeCloseTo(rows[0].similarity * 0.85, 5);
  });

  it('the tenant boundary holds for real plans: another founder sees nothing', async () => {
    await linkAssumptionFactors(relate, 'assm_s1', 'x', async () => axis(AXIS.mf_component_prices));
    relate.executeWrite("MERGE (d:Development {id: 'dev_duty'})");
    setEmbedding(relate, 'Development', 'dev_duty', axis(AXIS.mf_trade_tariffs));
    expect(findExposure(relate, { developmentId: 'dev_duty', founderId: 'founder_someone_else' })).toEqual([]);
  });
});

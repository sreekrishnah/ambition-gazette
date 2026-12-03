process.env.NODE_ENV = 'test';
process.env.AUTH_SECRET = 'a'.repeat(32);
process.env.GEMINI_API_KEY = 'test-gemini-key';
process.env.SUPABASE_URL = 'https://example.supabase.co';
process.env.SUPABASE_SERVICE_ROLE_KEY = 'test-service-key';

import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { closeRelate, initRelate, RelateService } from '../src/lib/relate';
import { ensureGraphSchema, findShockCascade } from '../src/services/graphRetrieval';
import { liveFounderId } from '../src/services/graphSync';
import { writeUserGraph } from './fixtures/seedUser';
import { seedGeneralFactors } from '../src/services/marketFactors';

const U1 = '11111111-1111-4111-8111-111111111111';
const U2 = '22222222-2222-4222-8222-222222222222';
const cover = (r: RelateService, a: string, f: string) => r.executeWrite('MATCH (x:Assumption {id: $a}), (m:MarketFactor {id: $f}) MERGE (x)-[:COVERS]->(m)', { a: `assm_${a}`, f });

describe('shock cascade', () => {
  let relate: RelateService;
  beforeEach(() => {
    closeRelate(); relate = initRelate({ dbPath: ':memory:' }); ensureGraphSchema(relate); seedGeneralFactors(relate);
    const plan = (userId: string, name: string, ids: string[]) => writeUserGraph(relate, {
      userId, name, ambitions: [{ id: `a-${name}`, title: `${name}'s plan`, horizon: '2y' }],
      assumptions: ids.map((id) => ({ id, ambition_id: `a-${name}`, statement: `Assumption ${id}`, status: 'holding' })),
      signals: [], developments: [], stories: [], sources: [],
    });
    plan(U1, 'Asha', ['s1', 's2', 's3', 's4']);
    plan(U2, 'Ben', ['o1']);
    cover(relate, 's1', 'mf_component_prices');
    cover(relate, 's2', 'mf_customer_demand');
    cover(relate, 's3', 'mf_trade_tariffs');
    cover(relate, 's4', 'mf_hiring_market'); // nothing a tariff shock moves
    cover(relate, 'o1', 'mf_component_prices');
  });
  afterEach(() => closeRelate());

  it('ranks the caller\'s assumptions by the product of reviewed edge weights, with the path it took', () => {
    const r = findShockCascade(relate, 'mf_trade_tariffs', liveFounderId(U1));
    expect(r.mine.map((x) => [x.assumptionId, x.hops])).toEqual([['assm_s3', 0], ['assm_s1', 1], ['assm_s2', 2]]);
    expect(r.mine.map((x) => +x.strength.toFixed(2))).toEqual([1, 0.85, 0.51]); // 1, 0.85, 0.85 x 0.6
    expect(r.mine[2].path).toHaveLength(3);
    expect(r.mine[2].path[0]).toContain('Import Duties');
    expect(r.mine.find((x) => x.assumptionId === 'assm_s4')).toBeUndefined();
  });

  it('keeps the strongest path when two reach the same assumption', () => {
    relate.executeWrite("MATCH (s:MarketFactor {id: 'mf_trade_tariffs'}), (t:MarketFactor {id: 'mf_customer_demand'}) MERGE (s)-[r:PROPAGATES_TO]->(t) SET r.weight = 0.3, r.mechanism = 'direct'");
    const s2 = findShockCascade(relate, 'mf_trade_tariffs', liveFounderId(U1)).mine.find((x) => x.assumptionId === 'assm_s2')!;
    expect(s2.strength).toBeCloseTo(0.51, 5); // via component prices, not the 0.3 shortcut
  });

  it('counts other real plans without naming them', () => {
    const r = findShockCascade(relate, 'mf_trade_tariffs', liveFounderId(U1));
    expect(r).toMatchObject({ otherPlans: 1, otherAssumptions: 1 });
    expect(JSON.stringify(r)).not.toContain('Ben');
  });

  it('never cascades through an unreviewed model-proposed edge', () => {
    relate.executeWrite("MATCH (s:MarketFactor {id: 'mf_trade_tariffs'}), (t:MarketFactor {id: 'mf_hiring_market'}) MERGE (s)-[r:PROPAGATES_TO]->(t) SET r.source = 'llm', r.reviewed = false, r.weight = 0.4");
    expect(findShockCascade(relate, 'mf_trade_tariffs', liveFounderId(U1)).mine.find((x) => x.assumptionId === 'assm_s4')).toBeUndefined();
  });

  it('returns nothing for an unknown factor', () => {
    expect(findShockCascade(relate, 'mf_nope', liveFounderId(U1))).toEqual({ factorId: 'mf_nope', mine: [], otherPlans: 0, otherAssumptions: 0 });
  });
});

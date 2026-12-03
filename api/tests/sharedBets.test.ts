process.env.NODE_ENV = 'test';
process.env.AUTH_SECRET = 'a'.repeat(32);
process.env.GEMINI_API_KEY = 'test-gemini-key';
process.env.SUPABASE_URL = 'https://example.supabase.co';
process.env.SUPABASE_SERVICE_ROLE_KEY = 'test-service-key';

import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { closeRelate, initRelate, RelateService } from '../src/lib/relate';
import { ensureGraphSchema, findSharedBets, groupBets, type RootReach } from '../src/services/graphRetrieval';
import { liveFounderId } from '../src/services/graphSync';
import { writeUserGraph } from './fixtures/seedUser';
import { seedGeneralFactors } from '../src/services/marketFactors';

const USER = '11111111-1111-4111-8111-111111111111';
const OTHER = '22222222-2222-4222-8222-222222222222';
const cover = (r: RelateService, a: string, f: string) => r.executeWrite('MATCH (x:Assumption {id: $a}), (m:MarketFactor {id: $f}) MERGE (x)-[:COVERS]->(m)', { a: `assm_${a}`, f });
const reach = (assumptionId: string, rootId: string, hops: number): RootReach => ({ assumptionId, statement: assumptionId, rootId, root: rootId, hops });

describe('hidden shared bets', () => {
  let relate: RelateService;
  beforeEach(() => {
    closeRelate(); relate = initRelate({ dbPath: ':memory:' }); ensureGraphSchema(relate); seedGeneralFactors(relate);
    const plan = (userId: string, name: string, ids: string[]) => writeUserGraph(relate, {
      userId, name, ambitions: [{ id: `a-${name}`, title: `${name}'s solar business`, horizon: '2y' }],
      assumptions: ids.map((id) => ({ id, ambition_id: `a-${name}`, statement: `Assumption ${id}`, status: 'holding' })),
      signals: [], developments: [], stories: [], sources: [],
    });
    plan(USER, 'Asha', ['s1', 's2', 's3', 's4', 's5', 's6']);
    plan(OTHER, 'Ben', ['o1', 'o2']);
    // Five look independent. Duties move component prices, which move demand, so s3, s1 and s2 are one bet. s6 has no factor link at all.
    cover(relate, 's1', 'mf_component_prices');
    cover(relate, 's2', 'mf_customer_demand');
    cover(relate, 's3', 'mf_trade_tariffs');
    cover(relate, 's4', 'mf_energy_grid_policy');
    cover(relate, 's5', 'mf_hiring_market');
    cover(relate, 'o1', 'mf_component_prices');
    cover(relate, 'o2', 'mf_component_prices');
  });
  afterEach(() => closeRelate());

  it('collapses five assumptions into three bets, naming the upstream factor, and reports the unlinked one instead of calling it independent', () => {
    const [plan] = findSharedBets(relate, liveFounderId(USER));
    expect(plan).toMatchObject({ ambitionTitle: "Asha's solar business", linked: 5, unlinked: 1 });
    expect(plan.bets).toHaveLength(3);
    expect(plan.bets[0].rootId).toBe('mf_trade_tariffs');
    expect(plan.bets[0].assumptions.map((a) => [a.id, a.hops])).toEqual([['assm_s3', 0], ['assm_s1', 1], ['assm_s2', 2]]);
    expect(plan.bets.slice(1).map((b) => b.assumptions.length)).toEqual([1, 1]);
  });

  it('never groups on an unreviewed model-proposed propagation edge', () => {
    relate.executeWrite("MATCH (s:MarketFactor {id: 'mf_hiring_market'}), (t:MarketFactor {id: 'mf_energy_grid_policy'}) MERGE (s)-[r:PROPAGATES_TO]->(t) SET r.source = 'llm', r.reviewed = false, r.weight = 0.4");
    const [plan] = findSharedBets(relate, liveFounderId(USER));
    expect(plan.bets).toHaveLength(3); // s4 and s5 would have merged through the proposed edge
  });

  it("is scoped to the caller's own plans", () => {
    const plans = findSharedBets(relate, liveFounderId(OTHER));
    expect(plans).toHaveLength(1);
    expect(plans[0].bets).toHaveLength(1); // o1 and o2 cover the same factor: one bet
    expect(plans[0].bets[0].assumptions.map((a) => a.id)).toEqual(['assm_o1', 'assm_o2']);
    expect(JSON.stringify(plans)).not.toContain('Asha');
  });

  it('prefers the nearest shared factor when two reach the same assumptions, and breaks remaining ties by name', () => {
    const bets = groupBets([reach('a', 'far', 1), reach('b', 'far', 2), reach('a', 'near', 0), reach('b', 'near', 1)]);
    expect(bets).toHaveLength(1);
    expect(bets[0].rootId).toBe('near');
    expect(groupBets([reach('a', 'x', 0), reach('b', 'x', 0), reach('a', 'w', 0), reach('b', 'w', 0)])[0].rootId).toBe('w');
  });

  it('leaves everything alone when nothing is shared, and returns nothing for an empty plan', () => {
    expect(groupBets([reach('a', 'x', 0), reach('b', 'y', 0)]).map((b) => b.assumptions.length)).toEqual([1, 1]);
    expect(groupBets([])).toEqual([]);
  });
});

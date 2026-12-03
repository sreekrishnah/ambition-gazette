process.env.NODE_ENV = 'test';
process.env.AUTH_SECRET = 'a'.repeat(32);
process.env.GEMINI_API_KEY = 'test-gemini-key';
process.env.SUPABASE_URL = 'https://example.supabase.co';
process.env.SUPABASE_SERVICE_ROLE_KEY = 'test-service-key';

import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { closeRelate, initRelate, RelateService } from '../src/lib/relate';
import type { ExtractedFactor } from '../src/ai/tasks';
import { linkAssumptionFactors } from '../src/services/assumptionFactors';
import { backfillDevelopmentFactors, type FactorDeps, LLM_AFFECTS_CONFIDENCE, LLM_EDGE_WEIGHT, resolveFactor } from '../src/services/factorExtraction';
import { EMBEDDING_DIMENSIONS, ensureGraphSchema, findExposure, findSharedFactors, setEmbedding } from '../src/services/graphRetrieval';
import { liveFounderId } from '../src/services/graphSync';
import { writeUserGraph } from './fixtures/seedUser';
import { GENERAL_FACTORS, seedGeneralFactors } from '../src/services/marketFactors';

const U1 = '11111111-1111-4111-8111-111111111111';
const U2 = '22222222-2222-4222-8222-222222222222';
const axis = (i: number) => { const v = new Array(EMBEDDING_DIMENSIONS).fill(0); v[i] = 1; return v; };
const AXIS: Record<string, number> = Object.fromEntries(GENERAL_FACTORS.map((f, i) => [f.id, i + 1]));
const count = (r: RelateService, c: string) => Number(r.query<{ n: number }>(c)[0].n);

/** A fake model: fixed answers and call counters, so no network is touched. */
function fakeDeps(opts: { factors?: ExtractedFactor[]; embedAxis?: number; links?: Array<{ other: string; direction: 'moves_other' | 'moved_by_other'; mechanism: string }>; fail?: boolean } = {}) {
  const calls = { extract: 0, propose: 0 };
  const deps: FactorDeps = {
    extract: async () => { calls.extract++; if (opts.fail) throw new Error('quota'); return opts.factors ?? []; },
    propose: async () => { calls.propose++; return opts.links ?? []; },
    embed: async () => axis(opts.embedAxis ?? 600),
  };
  return { deps, calls };
}
const duty: ExtractedFactor = { name: 'Solar Import Duty Regime', category: 'trade_policy', mechanism: 'A higher duty raises landed module cost' };

describe('factor extraction', () => {
  let relate: RelateService;
  beforeEach(() => {
    closeRelate(); relate = initRelate({ dbPath: ':memory:' }); ensureGraphSchema(relate); seedGeneralFactors(relate);
    for (const f of GENERAL_FACTORS) setEmbedding(relate, 'MarketFactor', f.id, axis(AXIS[f.id]));
    for (const [u, name] of [[U1, 'Asha'], [U2, 'Ben']] as const) {
      writeUserGraph(relate, {
        userId: u, name, ambitions: [{ id: `a-${name}`, title: 'Solar business', horizon: '2y' }],
        assumptions: [{ id: `s-${name}`, ambition_id: `a-${name}`, statement: 'Module prices stay low', status: 'holding' }],
        signals: [], developments: [], stories: [], sources: [],
      });
    }
    relate.executeWrite("MERGE (d:Development {id: 'dev_duty'}) SET d.headline = 'India raises customs duty on solar modules', d.publishedAt = '2026-11-26'");
    setEmbedding(relate, 'Development', 'dev_duty', axis(700));
  });
  afterEach(() => closeRelate());

  it('merges a named factor into the existing node when it is similar enough, and creates an embedded node when it is not', async () => {
    const merged = await resolveFactor(relate, duty, fakeDeps({ embedAxis: AXIS.mf_trade_tariffs }).deps);
    expect(merged).toEqual({ id: 'mf_trade_tariffs', created: false });
    expect(count(relate, 'MATCH (m:MarketFactor) RETURN count(m) AS n')).toBe(GENERAL_FACTORS.length);

    const made = await resolveFactor(relate, duty, fakeDeps({ embedAxis: 600 }).deps);
    expect(made.created).toBe(true);
    const node = relate.query<{ name: string; source: string; hasVec: boolean }>('MATCH (m:MarketFactor {id: $id}) RETURN m.name AS name, m.source AS source, m.embedding IS NOT NULL AS hasVec', { id: made.id })[0];
    expect(node).toMatchObject({ name: 'Solar Import Duty Regime', source: 'extracted', hasVec: true });
    expect((await resolveFactor(relate, duty, fakeDeps({ embedAxis: 600 }).deps)).created).toBe(false); // the same name resolves to the node just made
  });

  it('writes AFFECTS from an article once, marks it done, and does not call the model again', async () => {
    const { deps, calls } = fakeDeps({ factors: [{ name: 'Import duties', category: 'trade_policy', mechanism: 'raises cost' }], embedAxis: AXIS.mf_trade_tariffs });
    expect(await backfillDevelopmentFactors(relate, deps)).toBe(1);
    expect(relate.query("MATCH (:Development {id: 'dev_duty'})-[r:AFFECTS]->(m) RETURN m.id AS f, r.source AS s, r.confidence AS c")).toEqual([{ f: 'mf_trade_tariffs', s: 'llm', c: LLM_AFFECTS_CONFIDENCE }]);
    await backfillDevelopmentFactors(relate, deps);
    expect(calls.extract).toBe(1);
  });

  it('extracts the developments a person is shown before newer ones nobody sees', async () => {
    relate.executeWrite(`UNWIND range(1, 25) AS i CREATE (:Development {id: 'dev_x' + toString(i), headline: 'h' + toString(i), publishedAt: '2026-11-01T00:00:' + toString(10 + i)})`);
    relate.executeWrite("MATCH (d:Development {id: 'dev_x1'}) CREATE (:Founder {id: 'f_seen'})-[:SAW {shown: true}]->(d)");
    await backfillDevelopmentFactors(relate, fakeDeps({ factors: [duty] }).deps);
    const done = (id: string) => relate.query<{ at: string | null }>('MATCH (d:Development {id: $id}) RETURN d.factorsExtractedAt AS at', { id })[0].at;
    expect(done('dev_x1')).not.toBeNull();
    expect(done('dev_x2')).toBeNull();
  });

  it('retries an article whose extraction failed, and leaves it unmarked', async () => {
    const failing = fakeDeps({ fail: true });
    expect(await backfillDevelopmentFactors(relate, failing.deps)).toBe(0);
    const ok = fakeDeps({ factors: [duty] });
    expect(await backfillDevelopmentFactors(relate, ok.deps)).toBe(1);
    expect(ok.calls.extract).toBe(1);
  });

  it('keeps model-proposed propagation low-weight, unreviewed, exact-name only, and never overwrites a curated edge', async () => {
    const { deps } = fakeDeps({
      factors: [duty], embedAxis: 600,
      links: [
        { other: 'Import Duties, Tariffs & Customs Rules', direction: 'moved_by_other', mechanism: 'Tariff changes feed the duty regime' },
        { other: 'Not A Real Factor', direction: 'moves_other', mechanism: 'invented' },
        { other: 'Component & Raw-Material Prices (modules, chips, metals)', direction: 'moves_other', mechanism: 'Duty raises component prices' },
      ],
    });
    await backfillDevelopmentFactors(relate, deps);
    const edges = relate.query<{ s: string; t: string; w: number; src: string; reviewed: boolean }>(
      "MATCH (s)-[r:PROPAGATES_TO]->(t) WHERE r.source = 'llm' RETURN s.id AS s, t.id AS t, r.weight AS w, r.source AS src, r.reviewed AS reviewed ORDER BY t"
    );
    expect(edges).toHaveLength(2);
    expect(edges.every((e) => e.w === LLM_EDGE_WEIGHT && e.reviewed === false)).toBe(true);
    // the curated trade_tariffs -> component_prices edge is untouched
    expect(relate.query("MATCH (:MarketFactor {id: 'mf_trade_tariffs'})-[r:PROPAGATES_TO]->(:MarketFactor {id: 'mf_component_prices'}) RETURN r.weight AS w")).toEqual([{ w: 0.85 }]);
  });

  it('an article reaches an assumption through a factor the model named, with its hop and its lower strength', async () => {
    await linkAssumptionFactors(relate, 'assm_s-Asha', 'x', async () => axis(AXIS.mf_component_prices));
    const { deps } = fakeDeps({
      factors: [duty], embedAxis: 600,
      links: [{ other: 'Component & Raw-Material Prices (modules, chips, metals)', direction: 'moves_other', mechanism: 'Duty raises component prices' }],
    });
    await backfillDevelopmentFactors(relate, deps);
    const rows = findExposure(relate, { developmentId: 'dev_duty', founderId: liveFounderId(U1) });
    expect(rows).toHaveLength(1); // the dev vector (axis 700) is near no factor, so only the extracted path reaches the plan
    expect(rows[0]).toMatchObject({ assumptionId: 'assm_s-Asha', hops: 1, via: 'extracted', entryFactor: 'Solar Import Duty Regime' });
    expect(rows[0].strength).toBeCloseTo(LLM_AFFECTS_CONFIDENCE * LLM_EDGE_WEIGHT, 5);
  });

  it('adds model-named factors to an assumption, and keeps the embedding links but retries when extraction fails', async () => {
    const ok = fakeDeps({ factors: [duty], embedAxis: 600 });
    expect(await linkAssumptionFactors(relate, 'assm_s-Asha', 'x', async () => axis(AXIS.mf_customer_demand), ok.deps)).toBe(2);
    expect(relate.query("MATCH (:Assumption {id: 'assm_s-Asha'})-[c:COVERS]->(m) RETURN m.id AS f, c.source AS s ORDER BY s").map((r) => (r as { s: string }).s)).toEqual(['embedding', 'llm']);

    const bad = fakeDeps({ fail: true });
    expect(await linkAssumptionFactors(relate, 'assm_s-Ben', 'x', async () => axis(AXIS.mf_customer_demand), bad.deps)).toBe(1);
    expect(relate.query("MATCH (x:Assumption {id: 'assm_s-Ben'}) RETURN x.factorsLinkedAt IS NULL AS unmarked")).toEqual([{ unmarked: true }]);
  });

  it('shared factors: counts other real plans (not self), and lists recent articles, without exposing the other plan', async () => {
    await linkAssumptionFactors(relate, 'assm_s-Asha', 'x', async () => axis(AXIS.mf_component_prices));
    await linkAssumptionFactors(relate, 'assm_s-Ben', 'x', async () => axis(AXIS.mf_component_prices));
    relate.executeWrite("MATCH (d:Development {id: 'dev_duty'}), (m:MarketFactor {id: 'mf_component_prices'}) MERGE (d)-[:AFFECTS]->(m)");

    const rows = findSharedFactors(relate, liveFounderId(U1));
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({ factorId: 'mf_component_prices', otherPlans: 1 });
    expect(rows[0].recentEvidence).toEqual([{ developmentId: 'dev_duty', headline: 'India raises customs duty on solar modules' }]);
    expect(JSON.stringify(rows)).not.toContain('Ben');
  });

  it('gives the model the summary as well as the headline when the article has one (full text lived there), and only the headline when it does not', async () => {
    const seen: string[] = [];
    const deps: FactorDeps = { ...fakeDeps().deps, extract: async (input) => { seen.push(input.text); return []; } };
    await backfillDevelopmentFactors(relate, deps);
    relate.executeWrite("MATCH (d:Development {id: 'dev_duty'}) SET d.summary = 'The duty rises from 10 to 20 percent from 1 April.', d.factorsExtractedAt = null");
    await backfillDevelopmentFactors(relate, deps);
    expect(seen).toEqual(['India raises customs duty on solar modules', 'India raises customs duty on solar modules. The duty rises from 10 to 20 percent from 1 April.']);
  });
});

import fs from 'fs';
import path from 'path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { closeRelate, initRelate, RelateService } from '../src/lib/relate';
import {
  findCrossAmbitionImpact,
  findTenantAmbitionImpact,
  getAnonymizedCrossFounderPulse,
  seedRealityGraph,
  resolveFounderByUserId,
  SYNTHETIC_EVENT,
  SYNTHETIC_BATTERY_EVENT,
  SYNTHETIC_SOURCELESS_EVENT,
} from '../src/services/realityGraph';

const TEST_DIR = path.resolve(__dirname, '../data/test-reality-graph-suite');

function cleanupTestDir(): void {
  closeRelate();
  if (fs.existsSync(TEST_DIR)) {
    try {
      fs.rmSync(TEST_DIR, { recursive: true, force: true });
    } catch {
      // ignore directory lock on Windows during tests
    }
  }
}

describe('Phase 1C & Phase 2: Reality Graph Schema, Seed Data & Traversal', () => {
  let relate: RelateService;

  beforeEach(() => {
    cleanupTestDir();
    relate = initRelate({ dbPath: ':memory:' });
  });

  afterEach(() => {
    cleanupTestDir();
  });

  // 1. All expected node types can be created
  it('1. creates all 7 expected node types with required properties including ownerUserId and isSynthetic', async () => {
    await seedRealityGraph(relate);

    // Founder: id, ownerUserId, name, industry, isSynthetic
    const founders = relate.query<{ id: string; ownerUserId: string; name: string; industry: string; isSynthetic: boolean }>(
      'MATCH (f:Founder) RETURN f.id AS id, f.ownerUserId AS ownerUserId, f.name AS name, f.industry AS industry, f.isSynthetic AS isSynthetic'
    );
    expect(founders.length).toBe(5);
    for (const f of founders) {
      expect(f.id).toBeDefined();
      expect(f.ownerUserId).toBeDefined();
      expect(f.name).toBeDefined();
      expect(f.industry).toBeDefined();
      expect(f.isSynthetic).toBe(true);
    }

    // Ambition: id, title, horizon, priority, isSynthetic
    const ambitions = relate.query<{ id: string; title: string; horizon: string; priority: number; isSynthetic: boolean }>(
      'MATCH (a:Ambition) RETURN a.id AS id, a.title AS title, a.horizon AS horizon, a.priority AS priority, a.isSynthetic AS isSynthetic'
    );
    expect(ambitions.length).toBe(5);
    for (const a of ambitions) {
      expect(a.id).toBeDefined();
      expect(a.title).toBeDefined();
      expect(a.horizon).toBeDefined();
      expect(a.priority).toBeGreaterThanOrEqual(1);
      expect(a.isSynthetic).toBe(true);
    }

    // Assumption: id, statement, status, isSynthetic
    const assumptions = relate.query<{ id: string; statement: string; status: string; isSynthetic: boolean }>(
      'MATCH (assm:Assumption) RETURN assm.id AS id, assm.statement AS statement, assm.status AS status, assm.isSynthetic AS isSynthetic'
    );
    expect(assumptions.length).toBe(8);
    for (const assm of assumptions) {
      expect(assm.id).toBeDefined();
      expect(assm.statement).toBeDefined();
      expect(assm.status).toBe('holding');
      expect(assm.isSynthetic).toBe(true);
    }

    // MarketFactor: id, name, category
    const factors = relate.query<{ id: string; name: string; category: string }>(
      'MATCH (mf:MarketFactor) RETURN mf.id AS id, mf.name AS name, mf.category AS category'
    );
    expect(factors.length).toBe(6);
    for (const mf of factors) {
      expect(mf.id).toBeDefined();
      expect(mf.name).toBeDefined();
      expect(mf.category).toBeDefined();
    }

    // Development: id, headline, publishedAt, evidenceTier, isSynthetic
    const developments = relate.query<{ id: string; headline: string; publishedAt: string; evidenceTier: string; isSynthetic: boolean }>(
      'MATCH (d:Development) RETURN d.id AS id, d.headline AS headline, d.publishedAt AS publishedAt, d.evidenceTier AS evidenceTier, d.isSynthetic AS isSynthetic'
    );
    expect(developments.length).toBe(3);
    for (const d of developments) {
      expect(d.id).toBeDefined();
      expect(d.headline).toContain('[SYNTHETIC TEST EVENT]');
      expect(d.evidenceTier).toBe('synthetic_test_fixture');
      expect(d.isSynthetic).toBe(true);
    }

    // Story: id, title, category, isSynthetic
    const stories = relate.query<{ id: string; title: string; category: string; isSynthetic: boolean }>(
      'MATCH (st:Story) RETURN st.id AS id, st.title AS title, st.category AS category, st.isSynthetic AS isSynthetic'
    );
    expect(stories.length).toBe(3);
    for (const st of stories) {
      expect(st.isSynthetic).toBe(true);
    }

    // Source: id, publisher, url, publishedAt, isSynthetic
    const sources = relate.query<{ id: string; publisher: string; url: string; publishedAt: string; isSynthetic: boolean }>(
      'MATCH (s:Source) RETURN s.id AS id, s.publisher AS publisher, s.url AS url, s.publishedAt AS publishedAt, s.isSynthetic AS isSynthetic'
    );
    expect(sources.length).toBe(2);
    for (const s of sources) {
      expect(s.isSynthetic).toBe(true);
    }
  });

  // 2. All expected relationship directions are correct
  it('2. verifies all canonical relationship directions strictly match specifications', async () => {
    await seedRealityGraph(relate);

    // Founder -[:PURSUES]-> Ambition
    const pursues = relate.query('MATCH (f:Founder)-[:PURSUES]->(a:Ambition) RETURN count(*) AS cnt');
    expect(Number(pursues[0].cnt)).toBe(5);

    // Ambition -[:DEPENDS_ON]-> Assumption
    const dependsOn = relate.query('MATCH (a:Ambition)-[:DEPENDS_ON]->(assm:Assumption) RETURN count(*) AS cnt');
    expect(Number(dependsOn[0].cnt)).toBe(8);

    // Assumption -[:COVERS]-> MarketFactor
    const covers = relate.query('MATCH (assm:Assumption)-[:COVERS]->(mf:MarketFactor) RETURN count(*) AS cnt');
    expect(Number(covers[0].cnt)).toBe(8);

    // Development -[:AFFECTS]-> MarketFactor
    const affects = relate.query('MATCH (dev:Development)-[:AFFECTS]->(mf:MarketFactor) RETURN count(*) AS cnt');
    expect(Number(affects[0].cnt)).toBe(3);

    // Development -[:PART_OF]-> Story
    const partOf = relate.query('MATCH (dev:Development)-[:PART_OF]->(st:Story) RETURN count(*) AS cnt');
    expect(Number(partOf[0].cnt)).toBe(3);

    // Development -[:CITED_BY]-> Source
    const citedBy = relate.query('MATCH (dev:Development)-[:CITED_BY]->(src:Source) RETURN count(*) AS cnt');
    expect(Number(citedBy[0].cnt)).toBe(2);

    // MarketFactor -[:PROPAGATES_TO]-> MarketFactor
    const propagates = relate.query('MATCH (mf1:MarketFactor)-[:PROPAGATES_TO]->(mf2:MarketFactor) RETURN count(*) AS cnt');
    expect(Number(propagates[0].cnt)).toBe(2);
  });

  // 3. One development can traverse to multiple ambitions through shared factors
  it('3. traverses from one world development to distinct founder ambitions via shared market factors', async () => {
    await seedRealityGraph(relate);

    const impacts = findCrossAmbitionImpact(SYNTHETIC_EVENT.development.id, relate);
    expect(impacts.length).toBeGreaterThanOrEqual(4);

    const reachedFounders = new Set(impacts.map((i) => i.founderId));
    expect(reachedFounders.has('founder_synth_healthcare_01')).toBe(true);
    expect(reachedFounders.has('founder_synth_saas_02')).toBe(true);
    expect(reachedFounders.has('founder_synth_robotics_03')).toBe(true);

    // AI SaaS Founder reached via compute inference cost (propagated from packaging)
    const saasImpact = impacts.find((i) => i.founderId === 'founder_synth_saas_02');
    expect(saasImpact?.affectedFactorId).toBe('mf_inference_compute_cost');
    expect(saasImpact?.assumptionId).toBe('assm_synth_saas_tokens');
    expect(saasImpact?.impactType).toBe('propagated');
    expect(saasImpact?.propagationMechanism).toContain('Packaging shortages throttle');
    expect(saasImpact?.directConfidence).toBeCloseTo(0.94);
  });

  // 4. A founder's private ambition data cannot be returned by an unrelated tenant's query
  it('4. enforces tenant isolation and privacy boundaries in Cypher queries', async () => {
    await seedRealityGraph(relate);

    // Healthcare founder queries their impact
    const healthTenantImpact = findTenantAmbitionImpact(
      'founder_synth_healthcare_01',
      SYNTHETIC_EVENT.development.id,
      relate
    );
    expect(healthTenantImpact.length).toBe(1);
    expect(healthTenantImpact[0].ambitionTitle).toContain('Clinical Diagnostic AI');

    // Confirm that AI SaaS and Robotics data were NOT leaked in the tenant query
    const titles = healthTenantImpact.map((r) => r.ambitionTitle);
    expect(titles.some((t) => t.includes('Autonomous Agent Platform'))).toBe(false);
    expect(titles.some((t) => t.includes('Warehouse Logistics Fleet'))).toBe(false);

    // Resolving founder by userId
    const resolved = resolveFounderByUserId('user_synth_healthcare_01', relate);
    expect(resolved).not.toBeNull();
    expect(resolved?.id).toBe('founder_synth_healthcare_01');

    // Querying with non-existent user returns null
    const nonExistent = resolveFounderByUserId('user_unknown_999', relate);
    expect(nonExistent).toBeNull();
  });

  // 5. Synthetic data is clearly identifiable
  it('5. confirms all synthetic test nodes carry explicit synthetic markers', async () => {
    await seedRealityGraph(relate);

    const nonSyntheticFounders = relate.query(
      'MATCH (f:Founder) WHERE f.isSynthetic IS NULL OR f.isSynthetic = false RETURN f'
    );
    expect(nonSyntheticFounders).toHaveLength(0);

    const nonSyntheticDevelopments = relate.query(
      'MATCH (d:Development) WHERE d.isSynthetic IS NULL OR d.isSynthetic = false RETURN d'
    );
    expect(nonSyntheticDevelopments).toHaveLength(0);

    const syntheticDev = relate.query<{ headline: string; evidenceTier: string }>(
      'MATCH (d:Development {id: $id}) RETURN d.headline AS headline, d.evidenceTier AS evidenceTier',
      { id: SYNTHETIC_EVENT.development.id }
    );
    expect(syntheticDev[0].headline).toContain('[SYNTHETIC TEST EVENT]');
    expect(syntheticDev[0].evidenceTier).toBe('synthetic_test_fixture');
  });

  // 6. Re-running the seed operation is idempotent
  it('6. verifies seed execution is strictly idempotent with no duplicate nodes or relationships', async () => {
    const summary1 = await seedRealityGraph(relate);
    const summary2 = await seedRealityGraph(relate);

    expect(summary1.founders).toBe(5);
    expect(summary2.founders).toBe(5);

    expect(summary1.ambitions).toBe(5);
    expect(summary2.ambitions).toBe(5);

    expect(summary1.assumptions).toBe(8);
    expect(summary2.assumptions).toBe(8);

    expect(summary1.marketFactors).toBe(6);
    expect(summary2.marketFactors).toBe(6);

    expect(summary1.developments).toBe(3);
    expect(summary2.developments).toBe(3);

    expect(summary1.relationships).toBe(summary2.relationships);
  });

  // 7. Graph data survives a store restart
  it('7. verifies persistent graph data survives store restart and reload', async () => {
    cleanupTestDir();

    // Session 1: Seed persistent store and close
    {
      const persistentRelate = initRelate({ dbPath: TEST_DIR });
      await seedRealityGraph(persistentRelate);
      persistentRelate.checkpoint();
      closeRelate();
    }

    // Session 2: Reopen persistent store and query
    {
      const restartedRelate = initRelate({ dbPath: TEST_DIR });
      const health = await restartedRelate.healthCheck();
      expect(health.ok).toBe(true);
      expect(health.nodeCount).toBeGreaterThanOrEqual(25);

      const crossImpact = findCrossAmbitionImpact(SYNTHETIC_EVENT.development.id, restartedRelate);
      expect(crossImpact.length).toBeGreaterThanOrEqual(4);

      closeRelate();
    }
  });

  // 8. Attribute-level k-anonymity: rare industry suppressed (< 3), qualified industry included (>= 3)
  it('8. enforces attribute-level k-anonymity suppressing rare industries (<3) and retaining qualified cohorts (>=3)', async () => {
    await seedRealityGraph(relate);

    // Packaging event hits 3 founders with 'Enterprise AI SaaS & Workflow Automation' (Founders 2, 4, 5)
    // and 1 founder with 'Industrial Robotics & Autonomous Logistics' (Founder 3),
    // and 1 founder with 'Digital Diagnostics & Clinical AI' (Founder 1).
    const pulse = getAnonymizedCrossFounderPulse(SYNTHETIC_EVENT.development.id, relate);
    expect(pulse.suppressed).toBe(false);
    expect(pulse.peerCount).toBeGreaterThanOrEqual(3);

    // Qualified industry (count >= 3) MUST be included
    expect(pulse.peerIndustries).toContain('Enterprise AI SaaS & Workflow Automation');

    // Rare industries (count < 3) MUST be suppressed to prevent re-identification
    expect(pulse.peerIndustries).not.toContain('Digital Diagnostics & Clinical AI');
    expect(pulse.peerIndustries).not.toContain('Industrial Robotics & Autonomous Logistics');

    // Factor breakdown check
    expect(pulse.sharedFactors.length).toBeGreaterThanOrEqual(1);
    expect(pulse.sharedFactors.some((f) => f.includes('Inference'))).toBe(true);
  });

  // 9. Source-less development retains impacts with sourcePublisher: null
  it('9. retains cross and tenant ambition impacts for source-less developments without dropping paths', async () => {
    await seedRealityGraph(relate);

    const sourcelessDevId = SYNTHETIC_SOURCELESS_EVENT.development.id;
    const crossImpacts = findCrossAmbitionImpact(sourcelessDevId, relate);
    expect(crossImpacts.length).toBeGreaterThanOrEqual(1);

    for (const impact of crossImpacts) {
      expect(impact.sourcePublisher).toBeNull();
      expect(impact.sourceUrl).toBeNull();
      expect(impact.developmentHeadline).toContain('Regional Power Utility Approves');
    }

    const tenantImpacts = findTenantAmbitionImpact('founder_synth_saas_02', sourcelessDevId, relate);
    expect(tenantImpacts.length).toBeGreaterThanOrEqual(1);
    expect(tenantImpacts[0].sourcePublisher).toBeNull();
    expect(tenantImpacts[0].sourceUrl).toBeNull();
  });
});

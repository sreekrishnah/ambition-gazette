import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { closeRelate, initRelate, RelateService } from '../src/lib/relate';
import { FIXTURE_MARKET_FACTORS, seedGraphFixture } from './fixtures/graphFixture';
import { EMBEDDING_DIMENSIONS, findExposure, setEmbedding } from '../src/services/graphRetrieval';
import { THRESHOLDS } from '../src/domain/relevance';
import { readGate } from '../src/services/relevanceGraph';

const FOUNDRY = 'dev_fx_foundry_packaging_halt';
const oneHot = (i: number, blend?: [number, number]) => {
  const v = new Array(EMBEDDING_DIMENSIONS).fill(0);
  v[i] = 1;
  if (blend) v[blend[0]] = blend[1];
  return v;
};

describe('Reality Graph schema and hybrid retrieval', () => {
  let relate: RelateService;
  const idx = (id: string) => FIXTURE_MARKET_FACTORS.findIndex((f) => f.id === id);

  beforeEach(async () => {
    closeRelate();
    relate = initRelate({ dbPath: ':memory:' });
    await seedGraphFixture(relate);
    // factors get orthogonal vectors; the development is closest to the packaging factor
    FIXTURE_MARKET_FACTORS.forEach((f, i) => setEmbedding(relate, 'MarketFactor', f.id, oneHot(i)));
    setEmbedding(relate, 'Development', FOUNDRY, oneHot(idx('mf_advanced_packaging_foundry'), [idx('mf_battery_import_tariff'), 0.1]));
  });
  afterEach(() => closeRelate());

  it('seeding twice never duplicates nodes (idempotent MERGE under uniqueness constraints)', async () => {
    const before = relate.query<{ n: number }>('MATCH (n) RETURN count(n) AS n')[0].n;
    await seedGraphFixture(relate);
    expect(relate.query<{ n: number }>('MATCH (n) RETURN count(n) AS n')[0].n).toBe(before);
  });

  it('a duplicate id is rejected by the database, not by application code', () => {
    expect(() => relate.executeWrite("CREATE (:Founder {id: 'founder_fx_robotics_03'})")).toThrow(/unique/i);
  });

  it('finds the entry factor by similarity and walks PROPAGATES_TO to exposed ambitions', () => {
    const rows = findExposure(relate, { developmentId: FOUNDRY, k: 1, maxHops: 3 });
    expect(rows.length).toBeGreaterThan(0);
    expect(new Set(rows.map((r) => r.entryFactorId))).toEqual(new Set(['mf_advanced_packaging_foundry']));
    expect(rows.every((r) => r.curated)).toBe(true);
    expect(rows.some((r) => r.hops >= 1)).toBe(true);
    expect(rows.every((r) => r.strength <= r.similarity + 1e-9)).toBe(true);
    expect(rows).toEqual([...rows].sort((a, b) => b.strength - a.strength));
  });

  it('the one-statement gate reaches exactly the ambitions a direct findExposure reaches (floor, no hops), per person, and says path or none', () => {
    // the fixture's packaging factor is covered only through other factors, so give one founder's assumption a direct COVERS
    relate.executeWrite("MATCH (:Founder)-[:PURSUES]->(:Ambition)-[:DEPENDS_ON]->(a:Assumption) WITH a LIMIT 1 MATCH (m:MarketFactor {id: 'mf_advanced_packaging_foundry'}) MERGE (a)-[:COVERS]->(m)");
    const exposure = findExposure(relate, { developmentId: FOUNDRY, maxHops: 0, minScore: THRESHOLDS.pathFactorFloor }).filter((r) => r.via === 'similarity');
    const founders = new Set(exposure.map((r) => r.founderId));
    expect(founders.size).toBeGreaterThan(0);
    for (const fid of founders) {
      const gate = readGate(relate, { userId: fid.replace(/^founder_/, ''), storyId: 's', developmentId: FOUNDRY.replace(/^dev_/, ''), haystack: '', publishers: [], similarities: [], now: new Date() });
      expect([...gate.reached].sort()).toEqual([...new Set(exposure.filter((r) => r.founderId === fid).map((r) => r.ambitionId))].sort());
      expect(gate.route).toBe('path');
    }
    const stranger = readGate(relate, { userId: 'nobody', storyId: 's', developmentId: FOUNDRY.replace(/^dev_/, ''), haystack: '', publishers: [], similarities: [], now: new Date() });
    expect(stranger.reached).toEqual([]);
    expect(stranger.route).toBe('none');
  });

  it('maxHops 0 only returns assumptions that cover the entry factor itself', () => {
    expect(findExposure(relate, { developmentId: FOUNDRY, k: 1, maxHops: 0 }).every((r) => r.hops === 0)).toBe(true);
  });

  it('the founder filter is a hard tenant boundary', () => {
    const all = findExposure(relate, { developmentId: FOUNDRY, k: 1, maxHops: 3 });
    const one = all[0].founderId;
    const mine = findExposure(relate, { developmentId: FOUNDRY, k: 1, maxHops: 3, founderId: one });
    expect(mine.length).toBeGreaterThan(0);
    expect(mine.every((r) => r.founderId === one)).toBe(true);
    expect(findExposure(relate, { developmentId: FOUNDRY, founderId: 'nobody' })).toEqual([]);
  });

  it('an arbitrary vector (a new, unmodelled article) reaches the graph without any AFFECTS edge', () => {
    const rows = findExposure(relate, { vector: oneHot(idx('mf_battery_import_tariff')), k: 1, maxHops: 0 });
    expect(rows.length).toBeGreaterThan(0);
    expect(rows.every((r) => r.entryFactorId === 'mf_battery_import_tariff' && !r.curated)).toBe(true);
  });

  it('text unrelated to every market factor reaches nothing', () => {
    expect(findExposure(relate, { vector: oneHot(700), k: 3 })).toEqual([]);
  });

  it('fails with an actionable error when embeddings are missing', () => {
    expect(() => findExposure(relate, { developmentId: 'dev_fx_battery_tariff_spike' })).toThrow(/graph:embed/);
  });
});

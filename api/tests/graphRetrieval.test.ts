import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { closeRelate, initRelate, RelateService } from '../src/lib/relate';
import { SYNTHETIC_MARKET_FACTORS, seedRealityGraph } from '../src/services/realityGraph';
import { EMBEDDING_DIMENSIONS, findExposure, setEmbedding } from '../src/services/graphRetrieval';

const FOUNDRY = 'dev_synth_foundry_packaging_halt';
const oneHot = (i: number, blend?: [number, number]) => {
  const v = new Array(EMBEDDING_DIMENSIONS).fill(0);
  v[i] = 1;
  if (blend) v[blend[0]] = blend[1];
  return v;
};

describe('Reality Graph schema and hybrid retrieval', () => {
  let relate: RelateService;
  const idx = (id: string) => SYNTHETIC_MARKET_FACTORS.findIndex((f) => f.id === id);

  beforeEach(async () => {
    closeRelate();
    relate = initRelate({ dbPath: ':memory:' });
    await seedRealityGraph(relate);
    // factors get orthogonal vectors; the development is closest to the packaging factor
    SYNTHETIC_MARKET_FACTORS.forEach((f, i) => setEmbedding(relate, 'MarketFactor', f.id, oneHot(i)));
    setEmbedding(relate, 'Development', FOUNDRY, oneHot(idx('mf_advanced_packaging_foundry'), [idx('mf_battery_import_tariff'), 0.1]));
  });
  afterEach(() => closeRelate());

  it('seeding twice never duplicates nodes (idempotent MERGE under uniqueness constraints)', async () => {
    const before = relate.query<{ n: number }>('MATCH (n) RETURN count(n) AS n')[0].n;
    await seedRealityGraph(relate);
    expect(relate.query<{ n: number }>('MATCH (n) RETURN count(n) AS n')[0].n).toBe(before);
  });

  it('a duplicate id is rejected by the database, not by application code', () => {
    expect(() => relate.executeWrite("CREATE (:Founder {id: 'founder_synth_robotics_03'})")).toThrow(/unique/i);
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
    expect(() => findExposure(relate, { developmentId: 'dev_synth_battery_tariff_spike' })).toThrow(/graph:embed/);
  });
});

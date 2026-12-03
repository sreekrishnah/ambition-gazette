process.env.NODE_ENV = 'test';
process.env.AUTH_SECRET = 'a'.repeat(32);
process.env.GEMINI_API_KEY = 'test-gemini-key';
process.env.SUPABASE_URL = 'https://example.supabase.co';
process.env.SUPABASE_SERVICE_ROLE_KEY = 'test-service-key';

// The honest counter-argument to this project, executed: the traversals Relate runs here can also be written as recursive CTEs over three plain
// tables. This test builds the same fixture in SQLite (which supports the same recursive-CTE syntax as Postgres) and checks that the SQL returns the
// same answers as Relate. docs/WHY_A_GRAPH.md quotes this SQL and says what it does and does not show.
import type { DatabaseSync } from 'node:sqlite';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { closeRelate, initRelate, RelateService } from '../src/lib/relate';
import { ensureGraphSchema, findSharedBets, findShockCascade, groupBets, type RootReach } from '../src/services/graphRetrieval';
import { liveFounderId } from '../src/services/graphSync';
import { writeUserGraph } from './fixtures/seedUser';
import { GENERAL_FACTORS, seedGeneralFactors } from '../src/services/marketFactors';

const USER = '11111111-1111-4111-8111-111111111111';
const COVERS: Array<[string, string]> = [['s1', 'mf_component_prices'], ['s2', 'mf_customer_demand'], ['s3', 'mf_trade_tariffs'], ['s4', 'mf_energy_grid_policy'], ['s5', 'mf_hiring_market']];

// node:sqlite needs Node 22.5+; on older Node each test is skipped (not passed, not failed).
describe('the same traversals as recursive SQL', () => {
  let relate: RelateService;
  let db: DatabaseSync | null;
  beforeEach(async () => {
    closeRelate(); relate = initRelate({ dbPath: ':memory:' }); ensureGraphSchema(relate); seedGeneralFactors(relate);
    writeUserGraph(relate, {
      userId: USER, name: 'Asha', ambitions: [{ id: 'a1', title: 'Solar business', horizon: '2y' }],
      assumptions: COVERS.map(([id]) => ({ id, ambition_id: 'a1', statement: `Assumption ${id}`, status: 'holding' })), signals: [], developments: [], stories: [], sources: [],
    });
    const sqlite = await import('node:sqlite').catch(() => null);
    db = sqlite ? new sqlite.DatabaseSync(':memory:') : null;
    if (!db) return;
    db.exec(`CREATE TABLE factor (id TEXT PRIMARY KEY, name TEXT);
             CREATE TABLE propagates (src TEXT, dst TEXT, weight REAL);
             CREATE TABLE covers (assumption TEXT, factor TEXT);`);
    for (const f of GENERAL_FACTORS) db.prepare('INSERT INTO factor VALUES (?, ?)').run(f.id, f.name);
    for (const f of GENERAL_FACTORS) for (const p of f.propagatesTo ?? []) db.prepare('INSERT INTO propagates VALUES (?, ?, ?)').run(f.id, p.target, p.weight);
    for (const [a, f] of COVERS) {
      relate.executeWrite('MATCH (x:Assumption {id: $a}), (m:MarketFactor {id: $f}) MERGE (x)-[:COVERS]->(m)', { a: `assm_${a}`, f });
      db.prepare('INSERT INTO covers VALUES (?, ?)').run(`assm_${a}`, f);
    }
  });
  afterEach(() => { closeRelate(); db?.close(); });

  it('shock cascade: weighted multi-hop strength per assumption, strongest path kept', (ctx) => {
    if (!db) return ctx.skip();
    const sql = db.prepare(`
      WITH RECURSIVE reach(factor, hops, strength) AS (
        SELECT ?, 0, 1.0
        UNION ALL
        SELECT p.dst, r.hops + 1, r.strength * p.weight FROM reach r JOIN propagates p ON p.src = r.factor WHERE r.hops < 3
      )
      SELECT c.assumption AS id, MAX(r.strength) AS strength FROM reach r JOIN covers c ON c.factor = r.factor GROUP BY c.assumption ORDER BY strength DESC, id`).all('mf_trade_tariffs') as Array<{ id: string; strength: number }>;
    const graph = findShockCascade(relate, 'mf_trade_tariffs', liveFounderId(USER)).mine;
    expect(sql.map((r) => [r.id, +r.strength.toFixed(4)])).toEqual(graph.map((r) => [r.assumptionId, +r.strength.toFixed(4)]));
    expect(sql).toHaveLength(3); // s3, s1, s2: the same three assumptions
  });

  it('shared bets: the common-ancestor reach is one recursive query; the grouping is application code in both', (ctx) => {
    if (!db) return ctx.skip();
    const reach = db.prepare(`
      WITH RECURSIVE up(root, factor, hops) AS (
        SELECT id, id, 0 FROM factor
        UNION ALL
        SELECT u.root, p.dst, u.hops + 1 FROM up u JOIN propagates p ON p.src = u.factor WHERE u.hops < 2
      )
      SELECT c.assumption AS assumptionId, c.assumption AS statement, f.id AS rootId, f.name AS root, MIN(u.hops) AS hops
      FROM up u JOIN covers c ON c.factor = u.factor JOIN factor f ON f.id = u.root GROUP BY c.assumption, f.id`).all() as unknown as RootReach[];
    const statements = new Map(relate.query<{ id: string; s: string }>('MATCH (a:Assumption) RETURN a.id AS id, a.statement AS s').map((r) => [r.id, r.s]));
    const viaSql = groupBets(reach.map((r) => ({ ...r, statement: statements.get(r.assumptionId) ?? r.assumptionId })));
    const viaGraph = findSharedBets(relate, liveFounderId(USER))[0].bets;
    const shape = (bets: typeof viaSql) => bets.map((b) => [b.rootId, b.assumptions.map((a) => a.id)]);
    expect(shape(viaSql)).toEqual(shape(viaGraph));
    expect(viaSql.filter((b) => b.assumptions.length > 1)).toHaveLength(1); // duties -> component prices -> demand: one shared bet
  });
});

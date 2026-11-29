import fs from 'fs';
import path from 'path';
import { afterEach, describe, expect, it } from 'vitest';
import {
  closeRelate,
  getRelate,
  initRelate,
  resolveRelatePath,
  Database,
  Connection,
  Result,
  GRAPH_LABELS,
  GRAPH_RELATIONSHIPS,
} from '../src/lib/relate';

const TEST_DIR = path.resolve(__dirname, '../data/test-relate-suite');

function cleanupTestDir(): void {
  closeRelate();
  if (fs.existsSync(TEST_DIR)) {
    try {
      fs.rmSync(TEST_DIR, { recursive: true, force: true });
    } catch {
      // ignore transient directory cleanup lock on Windows
    }
  }
}

describe('Relate by Neo4j Embedded Graph Module (Phase 1A & 1B)', () => {
  afterEach(() => {
    cleanupTestDir();
  });

  // 1. Native package loads successfully
  it('1. loads native package and exports core classes', () => {
    expect(Database).toBeDefined();
    expect(typeof Database.open).toBe('function');
    expect(Connection).toBeDefined();
    expect(Result).toBeDefined();
  });

  // 2. In-memory graph creation works
  it('2. creates in-memory graph and reports healthy', async () => {
    const relate = initRelate({ dbPath: ':memory:' });
    expect(relate.isMemory()).toBe(true);
    expect(relate.getUri()).toBe(':memory:');

    // Create a node
    const writeRes = relate.executeWrite(
      'CREATE (f:Founder {id: $id, name: $name}) RETURN f.name AS name',
      { id: 'f_test_01', name: 'Devina' }
    );
    expect(writeRes.stats.nodes_created).toBe(1);
    expect(writeRes.rows[0].name).toBe('Devina');

    // Minimal health check
    const health = await relate.healthCheck();
    expect(health.ok).toBe(true);
    expect(health.status).toBe('healthy');
    expect(health.isMemory).toBe(true);
    expect(health.nodeCount).toBeGreaterThanOrEqual(1);
  });

  // 3. Persistent directory graph creation works
  it('3. creates persistent directory graph store under specified path', async () => {
    cleanupTestDir();
    const relate = initRelate({ dbPath: TEST_DIR });
    expect(relate.isMemory()).toBe(false);
    expect(fs.existsSync(TEST_DIR)).toBe(true);

    relate.executeWrite('CREATE (m:MarketFactor {name: $name, category: $cat})', {
      name: 'Battery Tariff',
      cat: 'regulation',
    });

    const rows = relate.query<{ name: string; cat: string }>(
      'MATCH (m:MarketFactor {name: $name}) RETURN m.name AS name, m.category AS cat',
      { name: 'Battery Tariff' }
    );
    expect(rows.length).toBe(1);
    expect(rows[0].name).toBe('Battery Tariff');
    expect(rows[0].cat).toBe('regulation');

    const health = await relate.healthCheck();
    expect(health.ok).toBe(true);
    expect(health.nodeCount).toBe(1);
  });

  // 4. Parameterized queries work
  it('4. executes parameterized read and write queries safely', () => {
    const relate = initRelate({ dbPath: ':memory:' });

    // Parameterized write
    relate.executeWrite(
      'CREATE (a:Ambition {id: $id, title: $title, priority: $priority})',
      { id: 'amb_100', title: 'Solar Grid AI', priority: 1 }
    );

    // Parameterized read
    const results = relate.query<{ id: string; title: string; priority: number }>(
      'MATCH (a:Ambition {id: $id}) RETURN a.id AS id, a.title AS title, a.priority AS priority',
      { id: 'amb_100' }
    );

    expect(results).toHaveLength(1);
    expect(results[0].id).toBe('amb_100');
    expect(results[0].title).toBe('Solar Grid AI');
    expect(results[0].priority).toBe(1);
  });

  // 5. Restart preserves committed graph data
  it('5. preserves committed graph data across store restarts', () => {
    cleanupTestDir();

    // Session 1: write and commit
    {
      const relate1 = initRelate({ dbPath: TEST_DIR });
      relate1.executeWrite(
        'CREATE (:Founder {id: $fid, name: $name})-[:PURSUES]->(:Ambition {id: $aid, title: $title})',
        { fid: 'f_persist', name: 'Arjun', aid: 'a_persist', title: 'Autonomous EV Fleet' }
      );
      relate1.checkpoint();
      closeRelate();
    }

    // Session 2: reopen same persistent directory
    {
      const relate2 = initRelate({ dbPath: TEST_DIR });
      const rows = relate2.query<{ founder: string; ambition: string }>(
        'MATCH (f:Founder {id: $fid})-[:PURSUES]->(a:Ambition) RETURN f.name AS founder, a.title AS ambition',
        { fid: 'f_persist' }
      );

      expect(rows).toHaveLength(1);
      expect(rows[0].founder).toBe('Arjun');
      expect(rows[0].ambition).toBe('Autonomous EV Fleet');
      closeRelate();
    }
  });

  // 6. Singleton prevents duplicate writable opens
  it('6. singleton manages instance lifecycle and avoids duplicate writable handles', () => {
    cleanupTestDir();
    const relate1 = initRelate({ dbPath: ':memory:' });
    const relate2 = getRelate();
    expect(relate1).toBe(relate2);

    // Initializing with same URI returns same instance without re-opening
    const relate3 = initRelate({ dbPath: ':memory:' });
    expect(relate3).toBe(relate1);

    // Switching URI closes previous instance cleanly
    const relate4 = initRelate({ dbPath: TEST_DIR });
    expect(relate4).not.toBe(relate1);
    expect(getRelate()).toBe(relate4);
  });

  // 7. Mandatory schema directions compliance
  it('7. executes canonical schema relationship directions without error', () => {
    const relate = initRelate({ dbPath: ':memory:' });

    // Canonical directions:
    // Founder -[:PURSUES]-> Ambition -[:DEPENDS_ON]-> Assumption -[:COVERS]-> MarketFactor
    // Development -[:AFFECTS]-> MarketFactor
    // Development -[:PART_OF]-> Story
    // Development -[:CITED_BY]-> Source
    // MarketFactor -[:PROPAGATES_TO]-> MarketFactor
    relate.executeWrite(`
      CREATE (f:Founder {id: 'f_1', name: 'Priya'})
      CREATE (amb:Ambition {id: 'amb_1', title: 'Rooftop Solar Platform'})
      CREATE (assm:Assumption {id: 'assm_1', statement: 'Silicon cell import duties stay under 15%'})
      CREATE (mf1:MarketFactor {id: 'mf_1', name: 'Silicon Cell Import Tariff'})
      CREATE (mf2:MarketFactor {id: 'mf_2', name: 'Solar Module Production Cost'})
      CREATE (dev:Development {id: 'dev_1', headline: 'Ministry announces 25% import tariff on cells'})
      CREATE (st:Story {id: 'st_1', title: 'National Solar Trade Policy Shift'})
      CREATE (src:Source {url: 'https://news.example.com/solar-tariff', publisher: 'Renewable Daily'})

      CREATE (f)-[:PURSUES]->(amb)
      CREATE (amb)-[:DEPENDS_ON]->(assm)
      CREATE (assm)-[:COVERS]->(mf1)
      CREATE (dev)-[:AFFECTS {effect: 'challenges', confidence: 0.88}]->(mf1)
      CREATE (dev)-[:PART_OF]->(st)
      CREATE (dev)-[:CITED_BY]->(src)
      CREATE (mf1)-[:PROPAGATES_TO {weight: 0.9}]->(mf2)
    `);

    // Traverse the full causal chain from Development to Founder
    const chain = relate.query<{
      founder: string;
      ambition: string;
      assumption: string;
      affectedFactor: string;
      downstreamFactor: string;
      development: string;
      story: string;
      source: string;
    }>(`
      MATCH (dev:Development {id: $devId})-[:PART_OF]->(st:Story)
      MATCH (dev)-[:CITED_BY]->(src:Source)
      MATCH (dev)-[:AFFECTS]->(mf1:MarketFactor)-[:PROPAGATES_TO]->(mf2:MarketFactor)
      MATCH (assm:Assumption)-[:COVERS]->(mf1)
      MATCH (amb:Ambition)-[:DEPENDS_ON]->(assm)
      MATCH (f:Founder)-[:PURSUES]->(amb)
      RETURN 
        f.name AS founder,
        amb.title AS ambition,
        assm.statement AS assumption,
        mf1.name AS affectedFactor,
        mf2.name AS downstreamFactor,
        dev.headline AS development,
        st.title AS story,
        src.publisher AS source
    `, { devId: 'dev_1' });

    expect(chain).toHaveLength(1);
    expect(chain[0].founder).toBe('Priya');
    expect(chain[0].ambition).toBe('Rooftop Solar Platform');
    expect(chain[0].affectedFactor).toBe('Silicon Cell Import Tariff');
    expect(chain[0].downstreamFactor).toBe('Solar Module Production Cost');
    expect(chain[0].development).toBe('Ministry announces 25% import tariff on cells');
    expect(chain[0].story).toBe('National Solar Trade Policy Shift');
    expect(chain[0].source).toBe('Renewable Daily');
  });

  // 8. Explicit transactions with commit and rollback
  it('8. supports explicit transactions with commit and rollback', () => {
    const relate = initRelate({ dbPath: ':memory:' });

    // Successful commit
    relate.transaction((tx) => {
      tx.query('CREATE (:Founder {id: $id, name: $name})', { id: 'tx_ok', name: 'Kavita' });
    });

    const check1 = relate.query('MATCH (f:Founder {id: $id}) RETURN f.name AS name', { id: 'tx_ok' });
    expect(check1).toHaveLength(1);

    // Rollback on error
    expect(() => {
      relate.transaction((tx) => {
        tx.query('CREATE (:Founder {id: $id, name: $name})', { id: 'tx_fail', name: 'Rohan' });
        throw new Error('Simulation of failure mid-transaction');
      });
    }).toThrow('Simulation of failure mid-transaction');

    const check2 = relate.query('MATCH (f:Founder {id: $id}) RETURN f.name AS name', { id: 'tx_fail' });
    expect(check2).toHaveLength(0);

    // Rejection of Promise-returning (async) callback in synchronous transaction
    expect(() => {
      relate.transaction((async () => {
        // illegal async callback in sync Koffi transaction
      }) as any);
    }).toThrow(/only accepts synchronous callbacks/);
  });

  // 9. Tests run without production credentials
  it('9. operates completely without external credentials or network dependencies', () => {
    // Verify resolveRelatePath works with default and custom paths
    expect(resolveRelatePath(':memory:')).toBe(':memory:');
    expect(resolveRelatePath('data/custom')).toContain('data');

    // Check GRAPH_LABELS and GRAPH_RELATIONSHIPS
    expect(GRAPH_LABELS.FOUNDER).toBe('Founder');
    expect(GRAPH_RELATIONSHIPS.PURSUES).toBe('PURSUES');
    expect(GRAPH_RELATIONSHIPS.DEPENDS_ON).toBe('DEPENDS_ON');
    expect(GRAPH_RELATIONSHIPS.COVERS).toBe('COVERS');
    expect(GRAPH_RELATIONSHIPS.AFFECTS).toBe('AFFECTS');
  });
});

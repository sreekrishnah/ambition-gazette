# Why a graph, and where it is not needed

The fair objection to this project: "A relational database with pgvector could do this." Mostly, yes. This page says exactly where, and the claim is executed, not asserted: [`api/tests/sqlEquivalence.test.ts`](../api/tests/sqlEquivalence.test.ts) builds the same fixture in SQLite (same recursive-CTE syntax as Postgres) and checks the SQL returns the same answers as Relate.

## What the SQL equivalent looks like (verified against Relate in that test)

Tables: `factor(id, name)`, `propagates(src, dst, weight)`, `covers(assumption, factor)`.

**"What if this factor moves?"** (`findShockCascade`): weighted multi-hop, strongest path per assumption.

```sql
WITH RECURSIVE reach(factor, hops, strength) AS (
  SELECT :start, 0, 1.0
  UNION ALL
  SELECT p.dst, r.hops + 1, r.strength * p.weight
  FROM reach r JOIN propagates p ON p.src = r.factor WHERE r.hops < 3
)
SELECT c.assumption, MAX(r.strength) AS strength
FROM reach r JOIN covers c ON c.factor = r.factor
GROUP BY c.assumption ORDER BY strength DESC;
```

**Hidden shared bets** (`findSharedBets`): the common-ancestor reach is one recursive query. The grouping into "bets" is a greedy set cover, which is application code in both versions.

```sql
WITH RECURSIVE up(root, factor, hops) AS (
  SELECT id, id, 0 FROM factor
  UNION ALL
  SELECT u.root, p.dst, u.hops + 1 FROM up u JOIN propagates p ON p.src = u.factor WHERE u.hops < 2
)
SELECT c.assumption, u.root, MIN(u.hops) FROM up u JOIN covers c ON c.factor = u.factor GROUP BY c.assumption, u.root;
```

The same Cypher is `MATCH path = (root)-[:PROPAGATES_TO*0..2]->(c)<-[:COVERS]-(a)`, one pattern.

## What the graph genuinely gave us

- **Path recovery and per-hop properties are native.** `nodes(path)` and `[r IN relationships(path) | r.weight]` come back with the row; in SQL you carry arrays or strings through the recursion.
- **Growth without migrations.** Factors the model extracts (`source: 'extracted'`), proposed edges (`reviewed: false`) and new properties are just nodes and edges. In SQL each would be a column or table change.
- **One engine for vector search, uniqueness and traversal.** `db.index.vector.queryNodes` feeding a `PROPAGATES_TO*0..2` pattern in one statement. (pgvector plus a CTE can do this too; we did not test that.)
- **Any agent can query the store.** The committed `graph-store/` is read by `relate serve --mcp stdio` with no API, schema or migration: see [`AGENT_DEMO.md`](AGENT_DEMO.md). A Postgres deployment can expose the same through a database MCP server, but a judge cannot inspect it without credentials.

## What it cost, and why a product might start in Postgres

- **A second store.** We once ran Supabase as the record and Relate as a view, with an outbox between them. That machinery is removed: ambitions and actions are single nodes now (see "What lives where" in EVIDENCE.md). The cost moved to deployment: Relate's disk is the only copy.
- **Operational weight.** An embedded store needs a persistent, backed-up disk, because it is now the only copy of a plan; `DEPLOYMENT.md` says what a redeploy loses without one.
- **No scale evidence.** Every number here is from tens of nodes. We have not measured Relate or Postgres at any scale.

## The relevance gate, measured (2026-12-04)

Measured with `npm run eval:gate` on 964 real developments per demo person: 13 to 16% reach the model, 49 of 50 shown items still pass, and the factor path adds 5 items beyond the ambition match. The ambition match does nearly all the gating; the path is a small precise extra. Everything else, including the variants we rejected, is in [EVIDENCE.md](EVIDENCE.md#the-relevance-gate-in-full). SQL could express the ladder, the path and the ambition lookup; what Relate gives is that both vector lookups, the path, the memory match and the ladder run in one statement over the same nodes (`readGate`, `tests/relevanceGraph.test.ts`).

## Is the graph essential? Our answer

**Expressiveness is not our argument.** The shock cascade, shared bets, the verdict and the gate can each be written as SQL (a test proves the first two).

**Our reason: the decision and its provenance are one thing.** Every shown item is the end of a stored path (event, source, assumption, ambition). The gate, the score, the attention level and the verdict are computed over that same path inside one engine (`readGate`, `scoreInGraph`, `graphVerdict.ts`), so the explanation shown to the person is the data the decision was computed from, not a reason written beside a computation. In a relational design the two live in different places and can drift. This is an engineering argument, not a measurement: nobody has compared maintenance cost or error rates.
1. **The relationships are the product, not an index over it.** The thing a person acts on is a path: verdict, then dated event, then the article and its publisher, then the assumption and ambition it threatens. In Relate that path is stored and returned as one object, so "why am I seeing this?", "which evidence led to this action?" and the impact panel are reads, not joins assembled per screen. 152 lines of Cypher across 29 files in `api/src` match a relationship pattern (a grep count, not 152 distinct queries).
2. **One store, which let us delete a second one.** Vector indexes (factors, developments, ambitions, memory), uniqueness constraints, the standing-rule query, the verdict aggregation and a transactional what-if that rolls back all run in the same embedded engine over the same nodes. The earlier design kept Postgres as the record and Relate as a view and needed an outbox between them; moving ambitions and actions into Relate removed that machinery.
3. **The context is portable and agent-readable.** The same store opens in the CLI, over MCP and, as WebAssembly, in a browser tab with no server. A Postgres deployment can expose data to an agent only with credentials.
4. **Cross-person structure.** Factors named from real text are merged by embedding into shared nodes, so "N other plans rest on this factor" is a count over one node. That is entity resolution plus traversal, which a per-user table does not give.

What would change our mind: a deployment at scale where Postgres with pgvector and recursive queries is simply cheaper to run. We have no scale evidence either way.

Not verified: Postgres or pgvector itself (SQLite is a syntax stand-in), query performance, and behaviour past a few dozen nodes.

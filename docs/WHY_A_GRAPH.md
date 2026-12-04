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

- **A second store.** We once ran Supabase as the record and Relate as a view, with an outbox between them. That machinery is removed: ambitions and actions are single nodes now (`docs/RELATE_FIRST.md`). The cost moved to deployment: Relate's disk is the only copy.
- **Operational weight.** An embedded store needs a persistent, backed-up disk, because it is now the only copy of a plan; `DEPLOYMENT.md` says what a redeploy loses without one.
- **No scale evidence.** Every number here is from tens of nodes. We have not measured Relate or Postgres at any scale.

## The relevance gate, measured (2026-12-04)

We measured the gate with `npm run eval:gate` on 964 real developments (20 days) for each demo person. Text similarity to an ambition at the old 0.55 floor admitted 40% (Mery) and 50% (Joe); at the 0.6 floor now used, 13% and 16%; a graph path to an assumption, 9% and 6%; either way in, 18% and 18%. The graph path alone admits 46 (Mery) and 17 (Joe) developments that text similarity misses. Reading those headlines ourselves, about a quarter look relevant (US tariffs on India for an import-duty assumption, AI hiring reports for a hiring assumption) and the rest are noise. None of them has been judged by the model yet, so whether they are worth the extra calls is not measured. Of the developments actually shown, text similarity alone would have admitted 29 of 30 (Mery) and 20 of 20 (Joe): on this data the text match does nearly all the gating, and the graph path is a second, noisier route that finds extra candidates. The shown set was produced under the earlier gate, so it is biased towards text matches. SQL could express the follow/suppress ladder and the path; what Relate gives is that the vector hit, the memory match and the path run in one engine over the same nodes (`relevanceGraph.ts`, `tests/relevanceGraph.test.ts`). Re-run with `npm run eval:gate`.

## Is the graph essential? Our answer

**For any single answer: no.** The shock cascade, shared bets, the verdict and the gate can each be written as SQL (a test proves the first two). The gate is mostly a vector-similarity decision. We will not claim otherwise.

**For the product as built: yes, and this is the argument we stand behind.**
1. **The relationships are the product, not an index over it.** The thing a person acts on is a path: verdict, then dated event, then the article and its publisher, then the assumption and ambition it threatens. In Relate that path is stored and returned as one object, so "why am I seeing this?", "which evidence led to this action?" and the impact panel are reads, not joins assembled per screen. 152 lines of Cypher across 29 files in `api/src` match a relationship pattern (a grep count, not 152 distinct queries).
2. **One store, which let us delete a second one.** Vector indexes (factors, developments, ambitions, memory), uniqueness constraints, the standing-rule query, the verdict aggregation and a transactional what-if that rolls back all run in the same embedded engine over the same nodes. The earlier design kept Postgres as the record and Relate as a view and needed an outbox between them; moving ambitions and actions into Relate removed that machinery.
3. **The graph picks the ambition the model is asked about.** The path from an event to an assumption names which ambition it touches, and the pipeline assesses that one even when another is textually closer: for Joe this overrides the text match in 20 of 59 graph-reached developments (5 of 87 for Mery, who has one dominant sector). It is a decision the vector index alone cannot make, because the link runs through an assumption the person wrote. We have not measured how often it is right. Corroboration between the two routes is only a weak signal (shown rate 10/42 against 10/114 for Joe, 10/41 against 19/84 for Mery).
4. **The context is portable and agent-readable.** The same store opens in the CLI, over MCP and, as WebAssembly, in a browser tab with no server. A Postgres deployment can expose data to an agent only with credentials.
5. **Cross-person structure.** Factors named from real text are merged by embedding into shared nodes, so "N other plans rest on this factor" is a count over one node. That is entity resolution plus traversal, which a per-user table does not give.

What would change our mind: a deployment at scale where Postgres with pgvector and recursive queries is simply cheaper to run. We have no scale evidence either way.

Not verified: Postgres or pgvector itself (SQLite is a syntax stand-in), query performance, and behaviour past a few dozen nodes.

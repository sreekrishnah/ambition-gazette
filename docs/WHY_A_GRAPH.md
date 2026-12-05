# Why the graph is required here

**Why the graph is required here.** Ambition Gazette answers one question: *which of today's events touches a bet this person is making, and through what chain?* The answer is a path, and the path is the product: event, source, assumption, ambition, plus the market factors that carry a shock between them. Four features exist because the data is a graph:
- **Reach nobody typed.** A shock to one market factor (tariffs) travels along weighted `PROPAGATES_TO` edges to assumptions it was never tagged with: "what if this factor moves?" (`findShockCascade`).
- **Hidden shared bets.** Assumptions that look independent but sit on the same upstream factor are found by walking up to common ancestors (`findSharedBets`). Across people, one factor node is a count of the other plans resting on it.
- **Provenance is the data.** Every decision is a stored path. The gate (`readGate`), the score (`scoreInGraph`) and the verdict are Cypher over that path, so "why am I seeing this?" is a read of what was computed, not a sentence written beside it.
- **Growth as data.** Factors the model extracts and edges it proposes are nodes and edges, so reach grows without a schema change.

Relate holds all of it in one embedded engine: vector indexes over `Ambition`, `Development`, factor and `Memory` nodes, uniqueness constraints, traversal and a transactional what-if, with no second store for the context.

## What each feature needs from the graph

- **Shock cascade** (`findShockCascade`, `npm run graph:shock -- mf_trade_tariffs`). A weighted walk of up to three `PROPAGATES_TO` hops from one factor to every assumption it reaches, strongest path first, each hop's weight returned with the row. `nodes(path)` and `[r IN relationships(path) | r.weight]` come back with the result, so the screen shows the chain, not just the answer.
- **Hidden shared bets** (`findSharedBets`). `MATCH path = (root)-[:PROPAGATES_TO*0..2]->(c)<-[:COVERS]-(a)` finds assumptions that share an upstream factor. Factors named from real text are merged by embedding into shared nodes, so "N other plans rest on this factor" is a count over one node.
- **The relevance gate** (`readGate`). The ambition vector index, the factor index, the direct `COVERS` path, the standing-rule match over `Memory` and `TRACKS`, and the route ladder run in one statement over the same nodes. `scoreInGraph` then scores from the same nodes. Measured with `npm run eval:gate` on 1007 real developments per demo person: 13 to 16% reach the model, 50 of 50 shown items still pass ([EVIDENCE.md](EVIDENCE.md#the-relevance-gate-in-full)).
- **Provenance.** Every shown item is the end of a stored path (event, source, assumption, ambition). The gate, score, attention level and verdict are computed over that path inside one engine, so the explanation shown to the person is the data the decision was computed from and the two cannot drift apart.
- **Actions.** `Action -ADDRESSES-> Assumption` and `TRIGGERED_BY` make "which evidence led to this action?" one traversal; "what if I accept this action?" writes it in a transaction, reads the new stage and rolls back.

## One store, readable by any agent

- Vector indexes (factors, developments, ambitions, memory), uniqueness constraints, the standing-rule query, the verdict aggregation and the transactional what-if all run in the same embedded engine. An earlier design kept Postgres as the record and Relate as a view, with an outbox between them; moving ambitions and actions into Relate removed that machinery.
- The context is portable. The committed `graph-store/` opens in the CLI, over MCP (`relate serve --mcp stdio`, no API, schema or migration: see [AGENT_DEMO.md](AGENT_DEMO.md)) and, as WebAssembly, in a browser tab with no server.

## What it costs

- **Deployment.** An embedded store needs a persistent, backed-up disk, because it is the only copy of a plan; [DEPLOYMENT.md](DEPLOYMENT.md) says what a redeploy loses without one. Embedded Relate has one writer.
- **No scale evidence.** Every number here is from tens of nodes and two demo plans. We have not measured Relate at scale.

# Architecture and how Relate is used

The long form of the README's "How Relate is used" and "Architecture" sections.

## What Relate does here

Relate is the system of record for the plan and for what happens to it. It is not a cache beside another database.

| Relate feature | Used for |
|---|---|
| **Embedded, in-process** (`@relate/relate`) | The Express API reads and writes the graph with no database server. Tests use `:memory:`. |
| **Uniqueness constraints** | Every node `id` is unique in the database, so idempotent `MERGE` seeding is safe with concurrent writers. |
| **Vector indexes** | A new article's embedding finds the market factors and earlier developments it relates to. |
| **Hybrid Cypher** | One statement: vector search picks the entry factor, then `PROPAGATES_TO*0..n -> COVERS -> DEPENDS_ON -> PURSUES` returns whose assumptions are exposed. |
| **Verdict in Cypher** | Under pressure, holding, mixed or untested is one aggregation inside Relate (`graphVerdict.ts`, `npm run graph:verdict`). |
| **Transactions with rollback** | "What if I accept this action?" writes it, reads the new stage, rolls back (`whatIf.ts`). |
| **Actions as nodes** | `Action -ADDRESSES-> Assumption`, `-TRIGGERED-BY-> Development`: "which evidence led to this action?" is one traversal. |
| **MCP** | `relate serve --mcp` lets any coding agent query the same store. |
| **WebAssembly** | The [browser demo](../demo/) runs the same Cypher in your tab. |
| **The core store** | The news corpus, every relevance decision, the evidence behind each judgement, briefings, memory and actions live in Relate. Postgres keeps only accounts and operational counters. Ambitions and actions are single `Ambition` / `Action` nodes with no second copy. |

**Why the graph is required here.** Ambition Gazette answers one question: *which of today's events touches a bet this person is making, and through what chain?* The answer is a path, and the path is the product: event, source, assumption, ambition, plus the market factors that carry a shock between them. Four features exist because the data is a graph:
- **Reach nobody typed.** A shock to one market factor (tariffs) travels along weighted `PROPAGATES_TO` edges to assumptions it was never tagged with: "what if this factor moves?" (`findShockCascade`).
- **Hidden shared bets.** Assumptions that look independent but sit on the same upstream factor are found by walking up to common ancestors (`findSharedBets`). Across people, one factor node is a count of the other plans resting on it.
- **Provenance is the data.** Every decision is a stored path. The gate (`readGate`), the score (`scoreInGraph`) and the verdict are Cypher over that path, so "why am I seeing this?" is a read of what was computed, not a sentence written beside it.
- **Growth as data.** Factors the model extracts and edges it proposes are nodes and edges, so reach grows without a schema change.

Relate holds all of it in one embedded engine: vector indexes over `Ambition`, `Development`, factor and `Memory` nodes, uniqueness constraints, traversal and a transactional what-if, with no second store for the context.

**What the graph decides here.** Before the model sees an event, one Cypher statement (`readGate`) decides whether it may. Both ways in are graph reads: a close vector match to the person's `Ambition` nodes, or a direct `COVERS` path from the event's nearest market factor to one of their assumptions (this is how a tariff story reaches an import-duty assumption without sharing its words). An explicit follow or tracked story also admits an event, and an explicit rejection wins. A second statement (`scoreInGraph`) computes the score, recency and attention level from the nodes. The model only judges what got through. On 1007 real developments per person (`npm run eval:gate`): **13 to 16%** reach the model, where a plain 0.55 text threshold sent 40 to 50%; **50 of the 50** items already shown would still pass. The full table, the variants we rejected and the caveats are in [docs/EVIDENCE.md](EVIDENCE.md#the-relevance-gate-in-full). Briefings and their items are nodes linked to the person, the development, the ambition and the assumption they flag, and the per-ambition history is a walk over those links.

## Architecture

Relate is the centre; Postgres is the back office.

```text
RSS feeds + Federal Register (+ GDELT, best effort) -> ingest (Gemini: match, extract, embed)
                                                          |
   +------------------------------------------------------v--------------------------------------------+
   |  Relate (embedded)                                                                                 |
   |  (Source)<-[:CITED_BY]-(Development)-[:PART_OF]->(Story)      the news corpus, as a graph          |
   |  (Founder)-[:SAW {shown, attention, why}]->(Development)     every decision, one edge each        |
   |  (Development)-[:TESTS {effect, confidence}]->(Assumption)   the model's judgement, written once  |
   |  (Action)-[:ADDRESSES]->(Assumption), -[:TRIGGERED_BY]->(Development)      MCP, vector indexes      |
   +--------+----------------------------------------------------------------------+------------------+
            | briefing, dossier, voice tools, ledger, what-if: all read Relate         | operational only
            v                                                                           v
     Express API -> Next.js app (briefing, ledger, next steps, voice via Gemini Live)      Postgres: users, daily run
                                                                                           and voice limits, job logs,
                                                                                           e-mail notifications
```

- `api/` Express + TypeScript. `app/` Next.js 16. `demo/` static browser demo. `graph-store/` and `graph-store.rl` the committed store.
- **Who decides what.** The model only judges: it writes one `TESTS` judgement per development and assumption, with a confidence, and the "why it matters" sentence. The graph decides eligibility, the standing rules, the score, the recency and the attention level, in Cypher. `decisions.briefing()` is one Cypher query that keeps the shown developments, takes the latest per story and orders them by attention, then personal before general, then relevance. Each decision is a `SAW` edge you can read back ("why am I seeing this?"). What stays in TypeScript is only the glue: assembling the decision object and wording the explanation (`domain/relevance.ts`), and the constants (`THRESHOLDS`, `ATTENTION_THRESHOLDS`), which are inserted into the Cypher text so there is one copy. The check on the model's output (`impactAccepted`) also stays in TypeScript because it validates model JSON before anything reaches the graph.
- **What is graph-native and what is not.** Stories, developments, sources, decisions, judgements, assumptions, tracked stories, feedback, memory (with a vector index), ambitions and actions are nodes and edges. Daily reports, report items, briefing scripts, action update logs and ambition summaries are rows kept in Relate through a Supabase-compatible adapter (`api/src/lib/relateDb.ts`, constraints and cascades enforced in code). Each row is joined to its node by an edge (for example `Founder -RECEIVED-> report -INCLUDES-> item -FOR_AMBITION-> Ambition`), so the per-ambition history is a graph walk, but the row content itself is a table, not a graph.
- `STORAGE=relate` additionally puts the operational tables in Relate, so the app runs with no Postgres at all. The default keeps accounts and limits in Postgres.
- Ingestion canonicalises URLs, drops duplicate headlines, caps model spend per run (`INGEST_MAX_ARTICLES`) and spreads it across publishers; articles it skips are seen again on the next run.

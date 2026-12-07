# Ambition Gazette

**It tells you when the news makes an assumption in your plan wrong, and shows the evidence.**

Entry for the Relate by Neo4j hackathon. Theme: *Context, Connected.*

You write the assumptions your plan rests on ("rooftop solar subsidies continue through 2027"). Ambition Gazette reads real news, links each story to the assumptions it tests, and gives each assumption a verdict you can audit down to the original articles. It is not a news feed: a story appears only when it tests something your plan depends on.

```text
Founder -> Ambition -> Assumption <- tests - Development -> Story -> Source (original article, publisher, date)
                           |
                      covers -> MarketFactor - propagates to -> MarketFactor
```

## Try it

| | | Needs |
|---|---|---|
| **Browser demo** | Relate running as WebAssembly in your tab: pick a plan, move the date back and watch a verdict change, ask "what if tariffs change?". [Open the demo](https://sreekrishnah.github.io/ambition-gazette/) | nothing |
| **Live app** | [Vercel app](https://ambition-gazette-ju2z.vercel.app) with a Render API on free hosting: it sleeps when idle (the first request takes about a minute) and its store resets, so sign-ups do not last. The demo logins are on the sign-in page. | |
| **Video (under 2 min)** | [docs/AmbitionGazette.mp4](docs/AmbitionGazette.mp4): one real headline followed through the graph to a founder's plan, then the running app. Script: [docs/VIDEO_SCRIPT.md](docs/VIDEO_SCRIPT.md) | |
| **One command** | `relate -d graph-store.rl "MATCH (a:Assumption)<-[t:TESTS]-(d:Development) RETURN a.statement, t.effect, d.headline LIMIT 10"` | the [`relate` CLI](https://relatedb.ai/docs/get-started/install) |
| **Full app** | accounts, daily briefing, voice agent, action loop. See [Run the full app](#run-the-full-app) | Node 20+, a Gemini key |

The committed store holds **real news** (89 articles, 15 to 30 Nov 2026, each linked to its original URL) judged against **four starter plans we wrote** (solar installer, AI job seeker, UPI lending app, EV charging). The plans are not real people; the verdicts are model judgements. More under [Scope and limits](#scope-and-limits).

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
| **WebAssembly** | The [browser demo](demo/) runs the same Cypher in your tab. |
| **The core store** | The news corpus, every relevance decision, the evidence behind each judgement, briefings, memory and actions live in Relate. Postgres keeps only accounts and operational counters. Ambitions and actions are single `Ambition` / `Action` nodes with no second copy. |

**Why the graph is required here.** Ambition Gazette answers one question: *which of today's events touches a bet this person is making, and through what chain?* The answer is a path, and the path is the product: event, source, assumption, ambition, plus the market factors that carry a shock between them. Four features exist because the data is a graph:
- **Reach nobody typed.** A shock to one market factor (tariffs) travels along weighted `PROPAGATES_TO` edges to assumptions it was never tagged with: "what if this factor moves?" (`findShockCascade`).
- **Hidden shared bets.** Assumptions that look independent but sit on the same upstream factor are found by walking up to common ancestors (`findSharedBets`). Across people, one factor node is a count of the other plans resting on it.
- **Provenance is the data.** Every decision is a stored path. The gate (`readGate`), the score (`scoreInGraph`) and the verdict are Cypher over that path, so "why am I seeing this?" is a read of what was computed, not a sentence written beside it.
- **Growth as data.** Factors the model extracts and edges it proposes are nodes and edges, so reach grows without a schema change.

Relate holds all of it in one embedded engine: vector indexes over `Ambition`, `Development`, factor and `Memory` nodes, uniqueness constraints, traversal and a transactional what-if, with no second store for the context.

**What the graph decides here.** Before the model sees an event, one Cypher statement (`readGate`) decides whether it may. Both ways in are graph reads: a close vector match to the person's `Ambition` nodes, or a direct `COVERS` path from the event's nearest market factor to one of their assumptions (this is how a tariff story reaches an import-duty assumption without sharing its words). An explicit follow or tracked story also admits an event, and an explicit rejection wins. A second statement (`scoreInGraph`) computes the score, recency and attention level from the nodes. The model only judges what got through. On 1007 real developments per person (`npm run eval:gate`): **13 to 16%** reach the model, where a plain 0.55 text threshold sent 40 to 50%; **50 of the 50** items already shown would still pass. The full table, the variants we rejected and the caveats are in [docs/EVIDENCE.md](docs/EVIDENCE.md#the-relevance-gate-in-full). Briefings and their items are nodes linked to the person, the development, the ambition and the assumption they flag, and the per-ambition history is a walk over those links.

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

## Run the full app

```bash
git clone https://github.com/sreekrishnah/ambition-gazette && cd ambition-gazette
cp api/.env.example api/.env && cp app/.env.example app/.env.local
```

Set `GEMINI_API_KEY`, `AUTH_SECRET` and `CRON_SECRET` (32+ characters) in `api/.env`. Then pick a storage:

```bash
# Relate only: no Postgres, no migrations. Data goes to RELATE_DATABASE_PATH (one writer, keep the folder).
cd api && npm install && STORAGE=relate npm run dev          # API on :5000
cd app && npm install && npm run dev                           # app on :3000

# or Relate core + Postgres for accounts and limits (default): set SUPABASE_URL, SUPABASE_SERVICE_ROLE_KEY, DATABASE_URL, then
cd api && npm install && npm run migrate && npm run dev
```

Keyless checks (no Gemini key, no Supabase):

```bash
cd api && npm install
npm test                                       # 74 files, 633 tests, no key needed
npm run graph:ask -- --dev dev_8079ea073c6d22f9   # who is exposed to "net metering charges"?
npm run graph:verdict && npm run graph:whatif     # verdict in Cypher, and a rolled-back what-if
npm run demo:build && npm run demo:serve          # the browser demo on http://localhost:8080
claude mcp add relate-reality -- relate serve --database graph-store --mcp stdio
```

Free-text search needs a Gemini key (the text must be embedded); everything keyed to a stored development does not.

## Scope and limits

The graph layer is the product, and it is measured: factor matching reaches 94% top-1 on 52 headlines we labelled (keywords 67%), and on 16 trap cases we wrote the evidence ledger plus claim checker fall for 2 where a naive rule falls for 9. Details and caveats for every number: [docs/EVIDENCE.md](docs/EVIDENCE.md). What those results cover:

- **Data.** Real news (89 articles, 15 to 30 Nov 2026, in the committed store; about 1,000 developments in the demo accounts' 20-day corpus), each linked to its original URL, judged against four starter plans we wrote. The plans are not real people.
- **Judgements.** Whether a story challenges an assumption is a Gemini judgement that nobody outside the authors has labelled yet (a blind pack is in `api/eval/labelling/`). Two reports of the same proposal were scored differently on the committed store, so read verdicts as judgements and check the linked sources. The benchmarks are small samples; `eval:outcomes` was inconclusive, and Relate has not been measured at scale.
- **Demo accounts.** When the free Gemini quota ran out, the strongest matches (28 and 23 events) were judged by a person from each article's text and stored in the model's format; the rest of the window was matched by similarity alone, and the gate and scoring statements have not been run through a real model. `npm run build:briefings` with a paid key re-judges all of it. The logins are public on purpose and the password is rotated after judging.
- **Where the graph is decisive.** The ambition vector match carries most of the recall on these two plans; the factor path adds few events. Equivalent recursive SQL exists for the cascade and shared bets, and a test checks it ([docs/WHY_A_GRAPH.md](docs/WHY_A_GRAPH.md)). The argument is provenance, one store and shared-structure queries, not that nothing else could compute them.
- **Early stage.** As of 29 Nov the production database had 11 accounts (4 demo, 7 real) and no actions created by real users; the demo accounts carry a seeded set of actions in every status (`npm run seed:demo-actions` in `api/`).
- **Operations.** Embedded Relate has one writer and its disk is the only copy of a user's plan and actions, so deploy it on a persistent, backed-up volume ([docs/DEPLOYMENT.md](docs/DEPLOYMENT.md)). `STORAGE=relate` was verified end to end on one real run and, after the corpus moved into the graph, on a short real run, not under load. Free-tier Gemini limits stopped the daily batch for several days in late November (a run now fails fast and records why); thousands of events a day need a paid key. GDELT has never answered reliably from our machine (its code is unit-tested and non-fatal). CI has passed on GitHub since 5 Dec 2026.

## Tools used (contest disclosure)

- **Relate by Neo4j**: `@relate/relate` (embedded, Node), `@relate/relate-wasm` 1.5.0 (browser), the `relate` CLI and MCP server.
- **Google Gemini**: text (`gemini-3.6-flash`, with fallbacks), live voice (`gemini-3.8-live`), embeddings (`gemini-embedding-001`, 768 dimensions).
- **Supabase/Postgres** (accounts and operational limits only), Next.js 16, Express, Vitest.
- **AI coding tools**, mainly Claude Code (Anthropic), were used to write and review code.
- **Built for the contest, from 25 Nov 2026:** the graph layer, which is the product: constraints, vector indexes, retrieval, the evidence ledger, shock cascade, shared bets, the in-graph gate, scoring and verdicts, actions as nodes, MCP and the browser demo, listed with dates in [docs/EVIDENCE.md](docs/EVIDENCE.md#what-is-new-in-this-entry-and-what-is-not). **Reused, written before it:** the host application (briefing pipeline, voice agent, web app, news ingestion).

## Documentation

| Read | For |
|---|---|
| [docs/WHY_A_GRAPH.md](docs/WHY_A_GRAPH.md) | why the graph is required here, and what it cost |
| [docs/EVIDENCE.md](docs/EVIDENCE.md) | every capability with its measurement, failures and limits |
| [docs/DEMO.md](docs/DEMO.md), [docs/VIDEO_SCRIPT.md](docs/VIDEO_SCRIPT.md), [docs/USE_CASES.md](docs/USE_CASES.md) | what to click and what to expect |
| [docs/AGENT_DEMO.md](docs/AGENT_DEMO.md) | an outside agent reading the store over MCP |
| [docs/API.md](docs/API.md), [docs/DEPLOYMENT.md](docs/DEPLOYMENT.md) | endpoints; hosting and data loss |

Licensed as in [LICENSE](LICENSE).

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
| **Video (2 min)** | *Not recorded yet.* Script: [docs/VIDEO_SCRIPT.md](docs/VIDEO_SCRIPT.md) | |
| **One command** | `relate -d graph-store.rl "MATCH (a:Assumption)<-[t:TESTS]-(d:Development) RETURN a.statement, t.effect, d.headline LIMIT 10"` | the [`relate` CLI](https://relatedb.ai/docs/get-started/install) |
| **Full app** | accounts, daily briefing, voice agent, action loop. See [Run the full app](#run-the-full-app) | Node 20+, a Gemini key |

The committed store holds **real news** (89 articles, 15 to 30 Nov 2026, each linked to its original URL) judged against **four starter plans we wrote** (solar installer, AI job seeker, UPI lending app, EV charging). The plans are not real people; the verdicts are model judgements. More under [Honest limits](#honest-limits).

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

**What a graph buys, and what it doesn't.** (Our straight answer to "is the graph essential?" is in [docs/WHY_A_GRAPH.md](docs/WHY_A_GRAPH.md): no single answer here needs one, and the product as a whole is built on one.) Following an event through factors to the assumptions and plans it reaches is a traversal, and the evidence behind any verdict is a path you can show. But the same answers can be produced by recursive SQL, and a test in the repo runs that SQL and checks it ([docs/WHY_A_GRAPH.md](docs/WHY_A_GRAPH.md)).

**What the graph decides here.** Before the model sees an event, the graph says whether it may. Two things open the gate: a path from the event through a market factor to one of the person's assumptions (vector index, then `COVERS`), or a close match to one of their ambitions (vector index on `Ambition`). The standing rules are one Cypher query over `Memory` and `TRACKS` edges: what they asked to follow or stop seeing, with an explicit rejection beating a follow of equal rank (`relevanceGraph.ts`). The model only judges what got through and writes the explanation; it does not decide who is eligible. We measured the gate with `npm run eval:gate` on 964 real developments (20 days) for each demo person. Text similarity to an ambition at the old 0.55 floor admitted 40% (Mery) and 50% (Joe); at the 0.6 floor now used, 13% and 16%; a graph path to an assumption, 9% and 6%; either way in, 18% and 18%. The graph path alone admits 46 (Mery) and 17 (Joe) developments that text similarity misses. Reading those headlines ourselves, about a quarter look relevant (US tariffs on India for an import-duty assumption, AI hiring reports for a hiring assumption) and the rest are noise. None of them has been judged by the model yet, so whether they are worth the extra calls is not measured. Of the developments actually shown, text similarity alone would have admitted 29 of 30 (Mery) and 20 of 20 (Joe): on this data the text match does nearly all the gating, and the graph path is a second, noisier route that finds extra candidates. The shown set was produced under the earlier gate, so it is biased towards text matches. Two further measurements from the same script. Routing: when the graph reaches an assumption, the pipeline assesses the ambition that assumption belongs to, even if another ambition is textually closer; for Joe (two ambitions) that overrides the text match in 20 of 59 graph-reached developments, for Mery in 5 of 87. We have not checked how often the graph is right in those cases. Corroboration: where text and graph both admit a development, 10 of 42 were shown for Joe against 10 of 114 where only text did; for Mery 10 of 41 against 19 of 84, so agreement is a weak and inconsistent signal. Briefings and their items are nodes linked to the person, the development, the ambition and the assumption they flag, and the per-ambition history is a walk over those links.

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
- **Who decides what.** The model only judges: it writes one `TESTS` judgement per development and assumption, with a confidence, and the "why it matters" sentence. The graph decides eligibility (a path to an assumption, or a close ambition match) and the standing rules (follow, stop seeing, tracked), each in Cypher. `decisions.briefing()` is one Cypher query that keeps the shown developments, takes the latest per story and orders them by attention, then personal before general, then relevance. Each decision is a `SAW` edge you can read back ("why am I seeing this?"). What stays in TypeScript: the pure function that combines those answers into shown or not shown (`domain/relevance.ts`), the score formula and the attention thresholds (`domain/attention.ts`).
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
npm test                                       # 73 files, 632 tests, no key needed
npm run graph:ask -- --dev dev_8079ea073c6d22f9   # who is exposed to "net metering charges"?
npm run graph:verdict && npm run graph:whatif     # verdict in Cypher, and a rolled-back what-if
npm run demo:build && npm run demo:serve          # the browser demo on http://localhost:8080
claude mcp add relate-reality -- relate serve --database graph-store --mcp stdio
```

Free-text search needs a Gemini key (the text must be embedded); everything keyed to a stored development does not.

## Honest limits

- **No real usage yet.** As of 29 Nov the production database had 11 accounts (4 demo, 7 real), 37 feedback clicks and zero actions created. The action loop is verified by tests and in the browser up to the suggestion, not by users.
- **Model judgements, ours to check.** Whether a story challenges an assumption is a Gemini judgement. On the committed store it is not consistent: two reports of the same proposal were scored differently. Nobody outside the authors has labelled them (a blind pack is in `api/eval/labelling/`).
- **Measured, small samples.** `eval:traps`: on 16 cases we wrote, a naive rule falls for 9 and our ledger plus claim checker for 2. `eval:graph`: factor matching 94% top-1 on 52 headlines we labelled. `eval:outcomes` (do a person's earlier outcomes improve the next suggestion?) was inconclusive. Details and caveats: [docs/EVIDENCE.md](docs/EVIDENCE.md).
- **Quota.** Free-tier Gemini limits stopped the daily batch for several days in late November; a run now fails fast and records why. Thousands of events per day need a paid key: processing is sequential on purpose (a story's history must be ordered).
- **Not verified:** GDELT as a source has never answered reliably from our machine (its code is unit-tested, non-fatal); the CI workflows have not run on GitHub; `STORAGE=relate` was verified end to end on one real run (sign-up, first briefing, assumptions), and after moving the corpus and decisions into the graph only on a short real run (2 articles ingested, 2 decisions written, no item relevant enough to show), not under load; embedded Relate has one writer, so a hosted Relate-only deployment needs a persistent disk.
- **Relate's disk is the only copy of a user's plan and actions.** There is no longer a Postgres backing for them, so deploy with a persistent, backed-up volume. The score formula and the attention rule are still TypeScript (`domain/relevance.ts`, `domain/attention.ts`).
- **The new gate has not been re-run through the model.** The quota was out, so the briefings you see were built with the earlier gate and hand-judged events.
- **Demo data was judged by hand.** The two demo accounts show the last 20 days of real news (copied into Relate with `npm run port:corpus`, matched with `npm run build:briefings`). When the Gemini quota ran out, the relevance judgements, assumption effects and factor links for the strongest matches (28 and 23 events) were written by a person from each article's text and stored in the same format the model writes; the rest of the window was matched by similarity only. A paid key re-judges all of it on the next build.
- **Demo accounts.** The login page has public demo accounts (a fictional founder and a career switcher) over real news. Their password is public on purpose and is rotated after judging.

## Tools used (contest disclosure)

- **Relate by Neo4j**: `@relate/relate` (embedded, Node), `@relate/relate-wasm` 1.5.0 (browser), the `relate` CLI and MCP server.
- **Google Gemini**: text (`gemini-3.5-flash-lite`), live voice (`gemini-3.8-live`), embeddings (`gemini-embedding-001`, 768 dimensions).
- **Supabase/Postgres** (accounts and operational limits only), Next.js 16, Express, Vitest.
- **AI coding tools**, mainly Claude Code (Anthropic), were used to write and review code.
- **Before the contest:** the application shell (briefing pipeline, voice agent, web app, news ingestion). **Built for it, from 25 Nov 2026:** everything graph-related, listed with dates in [docs/EVIDENCE.md](docs/EVIDENCE.md#what-is-new-in-this-entry-and-what-is-not).

## Documentation

Start at [docs/README.md](docs/README.md), which lists every document and says which are for judges.

| Read | For |
|---|---|
| [docs/WHY_A_GRAPH.md](docs/WHY_A_GRAPH.md) | where a graph is needed and where SQL would do (a test runs the SQL) |
| [docs/RELATE_FIRST.md](docs/RELATE_FIRST.md) | what lives in Relate, what in Postgres, and what that costs |
| [docs/EVIDENCE.md](docs/EVIDENCE.md) | every capability with its measurement, failures and limits |
| [docs/DEMO.md](docs/DEMO.md), [docs/VIDEO_SCRIPT.md](docs/VIDEO_SCRIPT.md), [docs/USE_CASES.md](docs/USE_CASES.md) | what to click and what to expect |
| [docs/AGENT_DEMO.md](docs/AGENT_DEMO.md) | an outside agent reading the store over MCP |
| [docs/API.md](docs/API.md), [docs/DEPLOYMENT.md](docs/DEPLOYMENT.md) | endpoints; hosting and data loss |

Licensed as in [LICENSE](LICENSE).

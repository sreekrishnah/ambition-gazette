<div align="center">

# Ambition Gazette

**It tells you when the news makes an assumption in your plan wrong, and shows the evidence.**

**[Live demo](https://sreekrishnah.github.io/ambition-gazette/)** (no install) · **[Live app](https://ambition-gazette-ju2z.vercel.app)** · **[Video, 1:59](https://youtu.be/2iJpb2KW63s)** · **[Code](https://github.com/sreekrishnah/ambition-gazette)**

Entry for the **Relate by Neo4j Hackathon 2026** · Theme: *Context, Connected.*

[**▶ Watch the 2-minute video on YouTube**](https://youtu.be/2iJpb2KW63s)

[![Ambition Gazette demo video: a tariff story travels through the graph to a founder's assumption](docs/img/video-poster.jpg)](https://youtu.be/2iJpb2KW63s)

</div>

[In 30 seconds](#in-30-seconds) · [Try it](#try-it-in-60-seconds) · [Why a graph](#why-a-graph) · [How it uses Relate](#how-it-uses-relate) · [For the judges](#for-the-judges) · [Run it](#run-it) · [Scope and limits](#scope-and-limits) · [Docs](#documentation)

## In 30 seconds

You write the assumptions your plan rests on ("rooftop solar subsidies continue through 2027"). Ambition Gazette reads real news, links each story to the assumptions it tests, and gives each assumption a verdict you can audit down to the original article. It is not a news feed: a story appears only when it tests something your plan depends on.

One real example from the demo, a solar installer called Mery:

```mermaid
flowchart LR
  N["News event<br/>US proposes tariffs on 14 economies"] -- AFFECTS --> F1["Market factor<br/>Import duties"]
  F1 -- PROPAGATES_TO --> F2["Market factor<br/>Component prices"]
  A["Assumption<br/>Import duty on solar modules<br/>does not rise sharply"] -- COVERS --> F1
  A -- COVERS --> F2
  G["Ambition<br/>Launch a rooftop solar business"] -- DEPENDS_ON --> A
  class A bad
  classDef bad fill:#FDECEA,stroke:#B42318,color:#1A1918
```

The story never mentions Mery's assumption. The graph connects them: the tariff hits import duties, the shock travels to component prices, an assumption covers both, and her ambition depends on it. The assumption turns **Challenged**, her plan **At risk**, and the app recommends a next step.

## Try it in 60 seconds

| | What you get | Needs |
|---|---|---|
| **[Browser demo](https://sreekrishnah.github.io/ambition-gazette/)** | Relate running as WebAssembly in your tab: pick a plan, move the date back and watch a verdict change, ask "what if tariffs change?" | nothing |
| **[Live app](https://ambition-gazette-ju2z.vercel.app)** | The full product: briefing, graph explorer, next steps, voice recaps. Demo logins are on the sign-in page. Free hosting: it sleeps when idle (first request takes about a minute) and its store resets. | nothing |
| **[Video](https://youtu.be/2iJpb2KW63s)** | The path from one headline to a founder's plan, then the running app (1:59; the file is also in the repo as [docs/AmbitionGazette.mp4](docs/AmbitionGazette.mp4)). Script: [docs/VIDEO_SCRIPT.md](docs/VIDEO_SCRIPT.md) | nothing |
| **One command** | `relate -d graph-store.rl "MATCH (a:Assumption)<-[t:TESTS]-(d:Development) RETURN a.statement, t.effect, d.headline LIMIT 10"` (it touches the file; `git checkout graph-store.rl` restores it) | the [`relate` CLI](https://relatedb.ai/docs/get-started/install) |

The committed store holds **real news** (89 articles, 15 to 30 Nov 2026, each linked to its original URL) judged against **four starter plans we wrote** (solar installer, AI job seeker, UPI lending app, EV charging). The plans are not real people.

## Why a graph

The answer to "which of today's events touches a bet this person is making, and through what chain?" is a path, and the path is the product. Four features exist because the data is a graph:

- **Reach nobody typed.** A shock to one market factor travels along weighted `PROPAGATES_TO` edges to assumptions it was never tagged with.
- **Hidden shared bets.** Assumptions that look independent but sit on the same upstream factor are found by walking up to a common ancestor.
- **Provenance is the data.** Every decision is a stored edge. The gate, the score and the verdict are Cypher over that path, so "why am I seeing this?" is a read, not a sentence written beside it.
- **Growth as data.** Factors the model extracts and edges it proposes are nodes and edges, so reach grows without a schema change.

The shape of the query behind the example above (SQL needs a join per hop; here the hop count is a number):

```cypher
MATCH p = (f:MarketFactor)-[:PROPAGATES_TO*0..2]->(t:MarketFactor)<-[:COVERS]-(a:Assumption)
```

Where the graph is and is not decisive, with a SQL equivalent that a test checks: [docs/WHY_A_GRAPH.md](docs/WHY_A_GRAPH.md).

## How it uses Relate

Relate is the system of record for the plan and for what happens to it, not a cache beside another database.

**Relate mode: directory.** The API opens the store as a directory (`RELATE_DATABASE_PATH`, default `data/reality`). The committed copy judges can read is [`graph-store/`](graph-store/), and [`graph-store.rl`](graph-store.rl) is the same data as a single file (made with `relate clone`) for the CLI and the browser demo. A directory fits a long-running API that is the one writer and must survive restarts; the single file is easy to ship to a browser tab.

| Relate feature | Used for |
|---|---|
| **Embedded, in-process** (`@relate/relate`) | The Express API reads and writes the graph with no database server. Tests use `:memory:`. |
| **Vector indexes** | A new article's embedding finds the market factors and earlier developments it relates to. |
| **Hybrid Cypher** | One statement: vector search picks the entry factor, then `PROPAGATES_TO*0..n -> COVERS -> DEPENDS_ON -> PURSUES` returns whose assumptions are exposed. |
| **The gate and the verdict in Cypher** | Before the model sees an event, one statement decides whether it may. Under pressure, holding, mixed or untested is one aggregation. Measured on 1,007 developments: **13 to 16%** reach the model (a plain text threshold sent 40 to 50%) and 50 of 50 shown items still pass ([details](docs/EVIDENCE.md#the-relevance-gate-in-full)). |
| **Transactions with rollback** | "What if I accept this action?" writes it, reads the new stage, rolls back. |
| **Actions as nodes** | `Action -ADDRESSES-> Assumption`, `-TRIGGERED-BY-> Development`: "which evidence led to this action?" is one traversal. |
| **Uniqueness constraints** | Every node `id` is unique, so idempotent `MERGE` seeding is safe with concurrent writers. |
| **MCP** | `relate serve --mcp` lets any coding agent query the same store ([docs/AGENT_DEMO.md](docs/AGENT_DEMO.md)). |
| **WebAssembly** | The [browser demo](demo/) runs the same Cypher in your tab. |

The model only judges: one `TESTS` judgement per development and assumption, plus the sentence explaining why it matters. The graph decides the rest. Architecture diagram, who decides what, and what is graph-native: [docs/ARCHITECTURE.md](docs/ARCHITECTURE.md).

## For the judges

The hackathon scores six criteria equally. Where to look for each:

| Criterion | Where it shows |
|---|---|
| **Creativity** | News tested against a person's *assumptions*, with shocks travelling through market factors to reach assumptions nobody tagged. [Video](https://youtu.be/2iJpb2KW63s), [browser demo](https://sreekrishnah.github.io/ambition-gazette/) |
| **Usefulness** | A verdict you can audit to the original article, a recommended next step, and a daily follow-up loop on the actions you take. |
| **Completeness** | Ingest, graph, verdict, action, voice and web app, plus MCP and a no-install browser demo. 633 tests run without any key (`cd api && npm test`). |
| **Clarity** | This README, the 1:59 video, and every number linked to its measurement and caveat in [docs/EVIDENCE.md](docs/EVIDENCE.md). |
| **Effective use of connected context** | The graph decides eligibility, score, recency, attention and verdict in Cypher. See [How it uses Relate](#how-it-uses-relate). |
| **Use of AI and agentic capabilities** | Gemini judges each story against each assumption, a Gemini Live voice agent works over the graph, open actions are re-reviewed every day, and any outside agent can read the store over MCP. |

Submission checklist: public repo ✔ · README with setup ([Run it](#run-it)) ✔ · demo video under 2 minutes ✔ ([docs/AmbitionGazette.mp4](https://youtu.be/2iJpb2KW63s)) · working code ✔ · tools statement ([below](#tools-used-contest-disclosure)) ✔ · submission text: [docs/DEVPOST_SUBMISSION.md](docs/DEVPOST_SUBMISSION.md).

**What is new in this entry.** The hackathon asks that the work submitted for judging is new. Built for the contest, from 25 Nov 2026: the graph layer, which is the product (constraints, vector indexes, retrieval, the evidence ledger, shock cascade, shared bets, the in-graph gate, scoring and verdicts, actions as nodes, MCP and the browser demo), dated in [docs/EVIDENCE.md](docs/EVIDENCE.md#what-is-new-in-this-entry-and-what-is-not). Reused, written before it: the host application (briefing pipeline, voice agent, web app, news ingestion).

## Run it

You need **Node 20+** and **git**. The optional [`relate` CLI](https://relatedb.ai/docs/get-started/install) is only for the one-line query in [Try it](#try-it-in-60-seconds). No Gemini key and no database are needed for the quick start.

### Quick start, no keys (about 2 minutes)

**1. Clone and install**

```bash
git clone https://github.com/sreekrishnah/ambition-gazette && cd ambition-gazette/api
npm install
```

**2. Run the tests** (633 tests, nothing else to set up)

```bash
npm test
```

**3. Set placeholder settings, once per terminal.** The graph scripts load the app's settings, which insist on a few values even though these commands never call Gemini or a database. These throwaway values satisfy the check and are used for nothing else:

<details open>
<summary><b>bash</b> (Git Bash, macOS, Linux)</summary>

```bash
export STORAGE=relate GEMINI_API_KEY=unused AUTH_SECRET=any-string-of-32-or-more-characters
```

</details>

<details>
<summary><b>PowerShell</b> (Windows)</summary>

```powershell
$env:STORAGE="relate"; $env:GEMINI_API_KEY="unused"; $env:AUTH_SECRET="any-string-of-32-or-more-characters"
```

</details>

**4. Look at the graph.** These read the committed store in [`graph-store/`](graph-store/) through a scratch copy, so the repo is left untouched:

| Command | What you see |
|---|---|
| `npm run graph:ask -- --dev dev_8079ea073c6d22f9` | Who is exposed to "net metering charges", through which market factor and how many hops (no placeholders needed for this one) |
| `npm run graph:verdict` | The verdict for every assumption computed in Cypher and checked against a second implementation: "10/11 assumptions agree; 0 unexplained differences" (the one listed difference is expected, with a stated reason) |
| `npm run graph:whatif` | "What if I accept this action?": each action is written in a transaction, the new stage is read, and it is rolled back |
| `npm run demo:build && npm run demo:serve` | Builds the browser demo's data (298 nodes, 257 relationships) and serves it at http://localhost:8080 |

**5. Optional: let a coding agent query the same store over MCP**

```bash
claude mcp add relate-reality -- relate serve --database graph-store --mcp stdio
```

Free-text search needs a Gemini key (the text must be embedded); everything keyed to a stored development does not.

<details>
<summary><b>Run the full app</b> (accounts, daily briefing, voice agent; needs a Gemini key)</summary>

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

Open http://localhost:3000. With `STORAGE=relate` the app's data is a Relate directory at `api/data/reality` (the default `RELATE_DATABASE_PATH`).

</details>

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
- **Sarvam** text-to-speech (`bulbul:v4-flash`) for the video narration.
- **AI coding tools**, mainly Claude Code (Anthropic), were used to write and review code and to produce the demo video.

## Documentation

| Read | For |
|---|---|
| [docs/WHY_A_GRAPH.md](docs/WHY_A_GRAPH.md) | why the graph is required here, and what it cost |
| [docs/EVIDENCE.md](docs/EVIDENCE.md) | every capability with its measurement, failures and limits |
| [docs/ARCHITECTURE.md](docs/ARCHITECTURE.md) | how Relate is used, who decides what, the architecture diagram |
| [docs/DEMO.md](docs/DEMO.md), [docs/VIDEO_SCRIPT.md](docs/VIDEO_SCRIPT.md), [docs/USE_CASES.md](docs/USE_CASES.md) | what to click and what to expect |
| [docs/AGENT_DEMO.md](docs/AGENT_DEMO.md) | an outside agent reading the store over MCP |
| [docs/API.md](docs/API.md), [docs/DEPLOYMENT.md](docs/DEPLOYMENT.md) | endpoints; hosting and data loss |

Licensed as in [LICENSE](LICENSE).

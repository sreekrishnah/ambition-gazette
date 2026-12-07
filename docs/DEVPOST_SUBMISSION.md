# Devpost submission text (paste into the form)

Fill the bracketed items yourself. Do not submit a claim you cannot show running. Where this text and the [README](../README.md) differ, the README is right; fix this file.

## Title
Ambition Gazette: tells you when the news breaks an assumption in your plan, on Relate

## Tagline
Real news, linked through a graph to the assumptions your plan rests on, with a verdict you can audit down to the original article.

## Description

**The problem.** People build plans on assumptions ("rooftop solar subsidies continue through 2027"). News feeds show everything and connect nothing. When something changes, the useful answer is a chain: this event hits that market factor, which this assumption covers, which your ambition depends on.

**What connects to what.** Relate holds the chain as a property graph:
`Founder -PURSUES-> Ambition -DEPENDS_ON-> Assumption <-TESTS {effect, confidence}- Development -PART_OF-> Story`, `Development -CITED_BY-> Source`, `Assumption -COVERS-> MarketFactor -PROPAGATES_TO {weight}-> MarketFactor`, `Founder -SAW {shown, attention}-> Development`, `Action -ADDRESSES-> Assumption`.

**Relate is the system of record, and decides, not just stores.**
- *Eligibility is one Cypher statement.* An event reaches the model through a close vector match to the person's `Ambition` nodes, a direct `COVERS` path from the event's nearest market factor to one of their assumptions, an explicit follow, or a tracked story; an explicit rejection wins. A second statement computes the score, recency and attention level from the nodes. Measured (`npm run eval:gate`, 1007 developments per person): 13 to 16% reach the model (a plain 0.55 text threshold sent 40 to 50%) and 50 of 50 shown items still pass. Details and rejected variants: [EVIDENCE.md](EVIDENCE.md#the-relevance-gate-in-full).
- *Standing rules are one Cypher query* over `Memory` and `TRACKS` edges: what the person asked to follow or stop seeing, temporary rules and expiry, with an explicit rejection beating a follow of equal rank.
- *Verdicts are Cypher.* Under pressure, holding or unclear is one aggregation inside Relate; the evidence ledger merges repeat coverage with the vector index.
- *Decisions are edges.* Every decision is a `SAW` edge, so "why am I seeing this?" is a read. Briefings and their items are nodes linked to the person, the development, the ambition and the assumption they flag.
- *Ambitions and actions are single nodes*, with no second copy. "Which evidence led to this action?" is one traversal; "what if I accept this action?" writes it in a transaction, reads the new stage and rolls back.
- The model only judges: it writes one `TESTS` judgement per development and assumption, and the sentence explaining why it matters.

**What works with no key.** `npm run graph:ask -- --dev dev_8079ea073c6d22f9`, `npm run graph:verdict`, `npm run graph:whatif`, `relate -d graph-store.rl "..."`, the MCP server, and the browser demo (Relate as WebAssembly: pick a plan, move the date back and watch a verdict change, ask "what if tariffs change?").

**Measured, not asserted.** `eval:graph`: 52 labelled headlines through the vector index, top-1 94% (100% on a held-out half, n=26) against 67% for keywords. `eval:traps`: on 16 cases we wrote, a naive rule falls for 9 and the ledger plus claim checker for 2. `eval:outcomes` (do earlier outcomes improve the next suggestion?) was inconclusive. Labels are ours and samples are small; [EVIDENCE.md](EVIDENCE.md) lists every number with its caveat.

**Scope and limits.**
- The committed store is 89 real articles (15 to 30 Nov 2026) judged against four plans we wrote. The plans are not real people and nobody outside the authors has labelled the model's judgements.
- The two demo accounts show 20 days of real news. When the Gemini quota ran out, the strongest matches (28 events and 23) were judged by a person from the article text and stored in the model's format; the rest was matched by similarity alone. The gate and scoring statements have not been run through a real model.
- Every number comes from tens of nodes and two demo plans; we have not measured Relate at scale ([WHY_A_GRAPH.md](WHY_A_GRAPH.md)).
- Only glue is TypeScript: assembling the decision and wording the explanation, plus the constants (inserted into the Cypher), and the check on the model's JSON.
- Relate's disk is the only copy of a user's plan and actions; it needs a persistent, backed-up volume ([DEPLOYMENT.md](DEPLOYMENT.md)).
- No real user has created an action yet (the demo accounts carry seeded actions in every status, written through the API by `npm run seed:demo-actions`); the loop is verified by tests and in the browser up to the suggestion. GDELT has never answered reliably from our machine. CI first failed at `npm ci` (the API lockfile lacked Linux optional packages), was fixed, and has passed on GitHub since 5 Dec 2026 (CI workflow, three pushes).

**Built with.** Relate (`@relate/relate` ^1.2.0 embedded, `@relate/relate-wasm` ^1.5.0 in the browser, `relate` CLI and MCP), TypeScript, Express, Next.js 16, Postgres (accounts and limits only), Gemini (text, live voice, embeddings), Vitest.

## Relate capabilities used
Embedded library with directory persistence and a single-file `graph-store.rl` (made with `relate clone`); parameterized Cypher including aggregation, `reduce`, list comprehensions and `CASE`; uniqueness constraints on nine labels; transactions, including one that is always rolled back (`whatIf.ts`); vector indexes and `db.index.vector.queryNodes` (factors, developments, ambitions, memory); variable-length traversal; MCP via `relate serve`; the CLI; WebAssembly in the browser (`demo/`). Not used: Bolt, HTTP, Neo4j/Aura.

## Provider, model and where a judge enters a key
Google Gemini: text `gemini-3.6-flash` (falls back through 3.8-flash, 3.7-flash, 3.5-flash and 3.5-flash-lite), live voice `gemini-3.8-live`, embeddings `gemini-embedding-001` (768 dimensions). A judge puts their own key in `api/.env` as `GEMINI_API_KEY`. With `STORAGE=relate` the app runs on Relate alone and needs no Postgres; the default keeps accounts and limits in Postgres. With no key and no database, the store, `graph:ask --dev ...`, `graph:verdict`, `graph:whatif`, the MCP path and the browser demo all run. Features that need a key are shown in the video.

## The action loop, in one paragraph
A news event is judged against one person's stated assumptions. The ledger merges repeat coverage into one event and gives each assumption a verdict with the fewest reports that decide it. An assumption under pressure can offer one suggested action; a claim checker drops suggestions that overstate their evidence; when the person finishes the action, what they report feeds the next suggestion.

## AI tools used
AI coding tools, mainly Claude Code (Anthropic), were used to write and review code, tests and documentation from the author's requirements, then run and checked by the author. Gemini models run inside the app and produce the verdicts, suggested actions and extracted factors at runtime.

## Prior work disclosure (Rules, Section 3)
The Ambition Gazette application shell (briefing pipeline, voice agent, web app, news ingestion, Postgres backend) was written before the contest and is reused. Built for the contest, with dates in [EVIDENCE.md](EVIDENCE.md#what-is-new-in-this-entry-and-what-is-not): from 25 Nov 2026 the constraints, vector indexes, hybrid retrieval, graph sync, the committed store, MCP and the `eval:graph` benchmark; 26 Nov actions as nodes, the evidence ledger, factor extraction; 27 to 30 Nov feeds and full-text reading, the claim checker, the verdict in Cypher, the what-if, `graph-store.rl`, the evals and CI; 30 Nov the store rebuilt from real news only; 2 to 4 Dec the browser demo (WebAssembly), `STORAGE=relate`, the corpus, decisions, memory, reports and feedback moved into Relate, the graph gate and the standing-rule Cypher query, and ambitions and actions made single nodes. Only that work is submitted for judging. Commit dates in the public repository must match these dates; they are not backdated.

## Links
- Repository: https://github.com/sreekrishnah/ambition-gazette (topics `relate` and `relate-neo4j-hackathon` added)
- Live demo, no install or login (Relate as WebAssembly): https://sreekrishnah.github.io/ambition-gazette/ (GitHub Pages, built by the Pages workflow)
- Demo video (1:59, public on YouTube): https://youtu.be/2iJpb2KW63s . The file is also in this repository: [AmbitionGazette.mp4](AmbitionGazette.mp4). Script: [VIDEO_SCRIPT.md](VIDEO_SCRIPT.md)

## Relate mode (form answers)
- Mode: Directory. Path in the repo: `graph-store/` (the same data as one file: `graph-store.rl`).
- Why: a directory fits a long-running API that is the single writer and must survive restarts, so the app keeps its data in a Relate directory (`RELATE_DATABASE_PATH`); the single file is for the CLI and the in-browser WebAssembly demo.

## Checklist before you submit (deadline Fri 2026-12-11, 6 PM PST)
- [x] Pages enabled (Source = GitHub Actions) and the "Demo (GitHub Pages)" workflow run on 7 Dec; the page and its graph.json answer 200 (the three panels not clicked through)
- [x] Video recorded (1:59, `docs/AmbitionGazette.mp4`)
- [x] Video uploaded to YouTube and linked above and in README.md
- [ ] Everything committed and pushed, including `README.md`, `docs/`, `.github/`, `graph-store/`, `graph-store.rl`, `demo/graph.json` (not `demo/vendor/`, which the workflow builds)
- [x] Repo public, topic `relate` added (also `relate-neo4j-hackathon`): GitHub repo page, gear icon next to About, Topics box, Save changes
- [ ] Postgres migrations applied (`npm run migrate`) and the API redeployed on a persistent disk
- [ ] Demo accounts present and a login tried on the deployed app; demo password rotated after judging
- [ ] `docs/TEST_ACCOUNTS.md` stays out of the repo (it is in `.gitignore`) and its passwords are rotated
- [ ] A real Gemini key in `api/.env`, then `npm run build:briefings` so the model re-judges the hand-judged events (or keep the disclosure above)
- [ ] `git clone` into a clean folder, then the README commands work
- [ ] Video is your own work and plays without login
- [ ] Prior-work disclosure above is filled in truthfully

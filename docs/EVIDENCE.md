# Ambition Gazette: full evidence, measurements and limits

This is the detailed record that used to be the README: every Relate capability, what was measured, what did not work, and what is new in the contest entry. The short version for judges is in [../README.md](../README.md).

**Read this first: the results in one table.** Everything below is detail for these.

| Question | Result | Command | Caveat |
|---|---|---|---|
| Does similarity pick the right factor? | top-1 94% vs 67% for keywords (52 headlines) | `npm run eval:graph` | labels are ours; n is small |
| How much does the relevance gate let through? | 13% (Mery) and 16% (Joe) of 1007 developments; 50 of 50 shown items still pass | `npm run eval:gate` | shown items were built under the old gate; nothing measures what the gate misses beyond it |
| Does the graph change which ambition is assessed? | yes: 20 of 59 graph-reached developments for Joe, 5 of 87 for Mery | `npm run eval:gate` | whether the graph is right in those cases is unmeasured |
| Does the ledger beat counting articles? | on 16 authored traps the naive rule fails 9, ledger plus claim checker 2 | `npm run eval:traps` | cases are ours |
| Do earlier outcomes improve the next suggestion? | inconclusive | `npm run eval:outcomes` | differences within noise |
| Has anyone outside the authors used or labelled it? | no | | the biggest gap |

**Ambition Gazette watches reality for changes that could make your plan wrong.**

Plans rest on assumptions. You state what must stay true for an ambition to work, and Ambition Gazette keeps each assumption as a belief it can test against real-world developments. It tells you when evidence builds against one, shows the sources and the chain from evidence to assumption to ambition, asks what you may want to reconsider, and records your decision.

It is not a news feed or a summarizer: a development is shown only when it tests something your plan depends on.

```text
Plan -> Assumptions -> Evidence (articles, stories, developments) -> Assumption test -> Plan status -> Your decision
```

### Plan status

Every assumption is **stable** (nothing against it), **on watch** (one report against it) or **reconsider** (two threatening developments, or one reported by two or more publishers). Developments can also confirm an assumption or reveal an opportunity it did not cover. Evidence is stored per assumption, so the state is derived and its history can be shown. Your decision (keep, modify, change the plan, dismiss) is recorded and resets which evidence still counts; later evidence can raise it again. The Evidence Ledger (below) is a second, stricter view of the same evidence: repeat coverage is merged into one event and each event is weighted by its independent outlets, giving under pressure, holding, mixed, untested or too little evidence.

Rules that keep it honest: only assumptions you write (or accept from our suggestions) are tested; a development can only test an assumption recorded before it happened; a challenge needs a direct link to the ambition and model confidence of at least 0.6; the "why it may no longer hold" and "what to reconsider" lines are labelled as our assessment, separate from what was reported.

## Relate by Neo4j hackathon entry

**Theme: Context, Connected.** A news item only matters if it connects to something you depend on. Ambition Gazette stores that chain as a graph in [Relate](https://relatedb.ai), so one query can answer "which of my assumptions does this development threaten?".

### Use case

Founders and professionals pursue a goal that rests on assumptions ("lithium cell import tariffs stay stable"). When the world changes, the relationships that matter are not in the headline: a foundry halt hits *advanced packaging capacity*, which feeds *edge-AI chip supply*, which an *assumption* covers, which an *ambition* depends on, which a *founder* pursues. Relate holds that chain, so the answer is a traversal, not a guess. For real plans the same chain runs over a curated cross-sector layer of 12 factors (a customs-duty change reaches *component prices*, which a module-price assumption covers); the committed store holds real articles judged against four starter plans. Be clear about what is judgment: the 12 backbone factors, their `PROPAGATES_TO` edges and weights are curated by us. Beyond that backbone the model names the factors a real article affects and a real assumption rests on, each name is merged into an existing factor by embedding or becomes a new factor node, and any propagation edge the model proposes for a new factor is stored unreviewed at a fixed low weight (0.4, below every curated edge). The real-article and real-assumption links are therefore computed (embeddings plus model extraction), not hand-written.

### How it uses Relate

- **Mode: directory** (a persistent embedded store, committed at [`graph-store/`](../graph-store)). Relate runs in-process inside the Express API through `@relate/relate`; there is no database server.
- **Why this mode:** memory would vanish when the app stops, and judges could not inspect it. The directory holds one Parquet file per node and relationship set, so it is readable with the `relate` CLI and any Parquet tool, and the repository ships the data itself. Tests use `:memory:`.
- **What the graph models:**

```text
Founder -[:PURSUES]-> Ambition -[:DEPENDS_ON]-> Assumption -[:COVERS]-> MarketFactor -[:PROPAGATES_TO {weight, mechanism}]-> MarketFactor
Development -[:AFFECTS]-> MarketFactor        Development -[:PART_OF]-> Story        Development -[:CITED_BY]-> Source
Development -[:TESTS {effect, confidence, publisherCount}]-> Assumption      (real users: evidence already judged by the app)
```

**What Relate does here, and what it does not.** Relate is the system of record for the plan and for what happens to it: ambitions, assumptions, judgments (`TESTS`), actions and their outcomes, and the suggested next steps (`SUGGESTS`), written to Relate only. Three things are decided by traversing the graph rather than by the model. (1) The evidence thread on an assumption, its earlier independent reports by day, is what marks a report as part of a pattern and what promotes a weakly tied report to "worth knowing" when the same assumption was already challenged on three or more earlier days over at least two weeks (`threadNote`, `promoteByThread` in `beliefLedger.ts`). (2) Whether an assumption is under pressure, holding or untested is computed from its graph edges, with echoes merged by vector similarity (`readLedger`). (3) Which action is open, finished or missing for each assumption, and which evidence led to it, is one traversal (`graphActions.ts`). Updated 2026-12-04: the graph gates the model and scores the result. One Cypher statement (`readGate`) decides eligibility: a close ambition (vector index on `Ambition`, 0.6), a direct `COVERS` path from the nearest factor (0.9) to one of the person's assumptions, the standing rules over `Memory` and `TRACKS` with rejection beating a follow of equal rank, and tracked stories. A second statement (`scoreInGraph`) computes the score, priority weight, recency and attention level from `Ambition.priorityRank` and `Development.occurredAt`. TypeScript is only the glue: assembling the decision object, wording the explanation, and the constants, which are inserted into the Cypher text so there is one copy (plus `impactAccepted`, which validates the model's JSON before anything reaches the graph). The numbers are in [the relevance gate in full](#the-relevance-gate-in-full). Remove Relate and the app loses its plans, evidence, decisions, actions, briefings and memory. Only accounts and limits are left in Postgres (see the table below).

**The loop from news to action to learning (Nov 29).** A development that challenges an assumption is flagged "needs your attention". Opening it asks the model for one concrete next step, shown on the item with a one-click "Add to my next steps"; it is loaded only when the item is opened, so the page itself makes no model call, and the step is saved in Relate (`suggestionStore.ts`) so a restart or a second request does not ask again and the click always finds the step that was shown. The voice agent can say the same step and add it, but only after the person says yes in words that the server checks against what they were heard saying (`suggest_next_step`, `add_next_step`). When the person finishes, blocks or drops an action, what they wrote is fed into the next suggestion for that assumption (`outcomesFor` in `actionLoop.ts`) and changes its evidence key, so a finished action no longer returns the same suggestion and the next one can be added. When newer reports arrive on the story of an open action, the daily scan only raises a prompt and never records a decision; the Next Steps list asks keep going, change it or close it, with a required reason (`ReassessPrompt.tsx`). Every item tied to an assumption carries a pattern sentence read from Relate's thread when there are three or more earlier independent reports at least two weeks back. Known limits: the thread promotion is unit-tested but has had no live candidate yet; the reassessment prompt and the voice tools were not exercised in a real session; suggestions live in the local Relate store, so an ephemeral redeploy regenerates them; the daily batch that rebuilds briefings cannot run without Gemini quota.

**What lives where.**

| In Relate (the only copy) | In Postgres (ops only) |
|---|---|
| Founder, Ambition, Assumption, Action nodes and their edges (`PURSUES`, `DEPENDS_ON`, `HAS_ACTION`, `ADDRESSES`, `TRIGGERED_BY`) | `users` (login, email alerts) |
| The news corpus: Story, Development, Source, MarketFactor and their edges | `daily_pipeline_counter`, `daily_voice_usage` (limits) |
| Judgements (`TESTS`), decisions (`SAW`), memory and tracked stories (`Memory`, `TRACKS`) | `fetch_jobs`, `batch_runs` (job state) |
| Briefings and items, feedback, action updates, evidence, reassessments, behavioural observations (rows linked to nodes by edges) | `commitment_job_runs`, `commitment_notifications` |

There is no outbox and no mirror. The app no longer reads or writes the old Postgres tables for these; migration 017 (destructive, applied by hand, after a backup) drops the corpus, memory and feedback ones. Older `ambitions` and `action_commitments` tables on an existing database are simply ignored.

**What did not work, measured (Nov 29).**
- *Making Relate the gate for the briefing (first attempt, Nov 29; reworked Dec 4).* The first attempt routed 76% (Mery) and 46% (Joe) of developments to an assumption at a 0.8 floor, so it filtered nothing. The current gate and its measured numbers are in the README and [WHY_A_GRAPH.md](WHY_A_GRAPH.md#the-relevance-gate-measured-2026-12-04) (`npm run eval:gate`). **Not verified:** recall against what a person would have wanted, and the model's verdict on the events only the graph path admits.
- *The daily batch.* It completed about an hour per day until Nov 23 and then failed on Nov 24 to 27 after 3 to 10 hours each. The error was not stored; the code and the quota message in the log point to the free tier's daily request limit, which each retry waited out for hours. It now fails fast when every model is out of quota, isolates one user's failure from the others and stores the reason (migration 014).
- *The action loop has no real use yet.* As of Nov 29 no action has ever been created in the production database. It is verified by tests and in the browser up to the suggestion, not by users.
- *Does showing the model what the person already did stop repeat suggestions?* Not measurably. On 12 authored cases (`npm run eval:outcomes`, 24 answers per condition, a repeat means embedding similarity of 0.85 or more to the finished action), the repeat rates were 46% plain, 50% with a generic caution note, 32% with the person's outcomes, and 36% with outcomes plus our repeat guard. An earlier run of the same script gave 33% plain and 41% with outcomes, so the direction flips between runs and the differences are within noise. The guard compares title words, so it only catches near-copies, not same-idea suggestions. What is deterministic and tested: a finished action changes the evidence key, so the same suggestion is not served again and can be re-added.
- *A confusing verdict.* One demo assumption shows 19 challenging reports and still reads "holding", because events are weighted by independent outlets and supporting reports outweigh them. The display did not explain this; an explanation by the smallest deciding set of reports is being added.

**One committed store, real news only.** The committed `graph-store/` holds real-news evidence: 89 articles published 15 to 30 Nov 2026 (87 since 18 Nov), matched from free feeds, judged against 4 starter plans written by us (solar, AI jobs, fintech, EV charging; 11 assumptions), 14 judgments and 1 model-proposed action. The news is real, the plans are not real people. The running app keeps each real user's plan, assumptions, judgments, actions and ambitions in its own local store (`RELATE_DATABASE_PATH`, never committed), Relate only, no Postgres copy (see "What lives where" above).

| Relate capability | What it does here, and why it is not decoration |
|---|---|
| Embedded library, parameterized Cypher | The API reads and writes the graph with no server hop; every query is parameterized. |
| **Uniqueness constraints** on every label's `id` | The seed is idempotent `MERGE`, and several agents can write at once. The database, not application code, refuses a duplicate node. |
| **Vector index** on `MarketFactor.embedding` and `Development.embedding` | A new article has no hand-made `AFFECTS` edge. Its embedding finds the market factors it is about. |
| **Two paths from real news to an assumption** | (1) **Direct and judged:** the model decides whether a development challenges or supports an assumption, stored as `Development -TESTS-> Assumption`; this is the precise signal and what the ledger, verdicts and actions use. (2) **Indirect and structural:** the development's vector enters the factor layer, then `PROPAGATES_TO*0..2` reaches assumptions whose `COVERS` links point at the downstream factor (`GET /api/graph/exposure`, `npm run graph:factors` links the real assumptions). Honest numbers on the first 14 real (solar) articles: the exposure path runs end to end, but every match in this sample is 0 hops (no article enters upstream of a covered factor, so multi-hop on real news is shown by a test, not by this data), and at the 0.88 floor about 3 of 14 articles reach a factor they are unrelated to; path (1) is the one to trust; path (2) is a second-order signal. Only its direct, high-similarity form feeds the relevance gate (see [the relevance gate in full](#the-relevance-gate-in-full)); the multi-hop form was noise on real news. Those numbers predate factor extraction and have not been re-run with it. |
| **Factors grown from real text** ([`factorExtraction.ts`](../api/src/services/factorExtraction.ts)) | Gemini names the 1-3 broad conditions an article affects (`Development -AFFECTS {source: 'llm'}->`) and an assumption covers (`-COVERS {source: 'llm'}->`). Each name is resolved against the vector index: at or above `MERGE_FLOOR` (0.92, see below) it reuses the existing node, otherwise a new `MarketFactor {source: 'extracted'}` is created and embedded, so two users' plans and several articles end up on the same factor node. `GET /api/graph/shared-factors` returns, per assumption, how many other real plans (a count only) share each factor and the latest articles affecting it. `findExposure` also uses the factors the model named for an article as entry points (`via: 'extracted'`). **Run on the committed store (26 Nov 2026, 56 articles, 4 plans):** 27 of 56 real articles got a model-named factor (the rest were judged to name none), and every name merged into an existing factor, so 0 new factor nodes and 0 proposed propagation edges were created: growth beyond the curated 12 is built and tested but not yet shown on real data. What the larger store does show is cross-plan reach: a tariff shock (`npm run graph:shock -- mf_trade_tariffs`) reaches assumptions in two plans and counts the other plans exposed, and several plans share factor nodes (three assumptions each on Hiring Market, Net-Metering Rules and the battery-tariff factor). Some merges look loose (a soiling-loss research article landed on component prices). A prompt change meant to create more new factors changed nothing on the benchmark and was reverted. A fifth plan (imported electronics) could not be fetched because the news API returned 403. **Measured (`npm run eval:extract`, 20 author-labelled headlines, results in `api/eval/extraction-results.json`):** when the model is shown the existing factor names (what production does) it copies one verbatim, so the nearest match scores about 1.0 and the floor barely matters; 13 of 13 headlines with a labelled factor merged correctly, and the model also mapped three "none fits" headlines onto existing factors (heatwave power demand to customer demand, a land ruling and a drug approval to sector regulation), which are debatable labels, not clear errors. The floor only decides things for names the model words freely; there, 0.92 gave the most correct outcomes (76.5%, no duplicates, 23.5% wrong merges), 0.90 over-merged (41% wrong), 0.94 made duplicates (35%), and requiring the model's category to match only made it worse. **Limits:** 17 free-wording names, labels are ours. A recursive CTE in Postgres could do the traversal; what a per-user table does not give you is resolution of the same factor across users and articles, and the evidence path from article to action. |
| **Hidden shared bets** (`findSharedBets` in [`graphRetrieval.ts`](../api/src/services/graphRetrieval.ts), `GET /api/graph/shared-bets`, a card on Today) | Assumptions that look independent but rest on the same upstream factor: for each plan, a greedy common-ancestor cover over `PROPAGATES_TO*0..2 -> COVERS` ("your 5 assumptions are really 3 bets"; the nearest shared factor wins). It counts only reviewed (curated) propagation edges, never model proposals, and reports assumptions without a factor link as not analysed rather than independent. When news is already pressing on a shared factor, the card says so once instead of once per assumption. **Honest limits:** the `COVERS` links it builds on include embedding matches at a 0.80 floor, which are noisy; on the committed real plan (3 assumptions) it finds 2 bets and the one shared pair (net metering and subsidies) rests on a 0.805 embedding link, so the strongest demonstration is the tested 5-assumption plan, not real data; only the 12 curated factors have reviewed propagation, so plans outside those sectors show no shared bets. |
| **"What if this factor moves?"** (`findShockCascade`, `GET /api/graph/shock?factorId=`, `npm run graph:shock -- mf_trade_tariffs`) | A weighted cascade: every reviewed `PROPAGATES_TO*0..3` path from a factor, strength as the product of its edge weights, then every assumption that covers a factor on the way, strongest path kept and shown (`nodes(path)`). You see your own assumptions ranked; every other real plan appears only as a count. It is the clearest case for the graph: see [`docs/WHY_A_GRAPH.md`](WHY_A_GRAPH.md). |
| **Hybrid query** (`db.index.vector.queryNodes` + variable-length traversal in one Cypher statement) | Similarity picks the entry point, then `PROPAGATES_TO*0..n -> COVERS -> DEPENDS_ON -> PURSUES` returns whose assumptions and ambitions are exposed, with the hop count and edge weights that ranked them. See [`graphRetrieval.ts`](../api/src/services/graphRetrieval.ts). |
| **Writes go to the graph first** | A user's ambitions, assumptions, judgements (`TESTS`), decisions (`SAW`) and actions are written to Relate directly, in a transaction where several nodes change together (`ambitions.ts`, `assumptions.ts`, `actionStore.ts`, the pipeline), so a half-written plan is never visible. There is no copy in Postgres. What `graphSync.ts` still does: make sure the `Founder` node exists and link assumptions to factors by embedding. |
| **Pipeline writes decisions as it runs** | `pipeline.ts` writes each decision as a `SAW` edge (and each judgement as a `TESTS` edge) when it is made, so the graph is current before anything reads it. |
| **Voice agent tools on real evidence** | `get_user_ambition_impacts`, `get_development_evidence`, `get_assumption_context`, `explain_impact_path` and the new `find_related_evidence` read `TESTS` paths for a real user (see [`liveAgentTools.ts`](../api/src/services/liveAgentTools.ts)). Before this change these tools could not find a real briefing item and answered "not found". |
| **Vector search over evidence** | `GET /api/graph/related-evidence`: earlier developments with a similar embedding, then the assumptions of *this* founder they tested. It finds relevant history even when two articles were never grouped into the same story. |
| **Evidence Ledger (new, Nov 26)** | News repeats itself: five outlets on one announcement are one event. The ledger (shown on Today, under "Is my plan on track?"; `GET /api/graph/belief-ledger`, `npm run graph:ledger`) merges near-identical developments with Relate's vector index, counts each independent event once weighted by its distinct outlets, and gives each assumption a plain verdict (under pressure, holding up, mixed, not tested). On the committed real-news store, 5 articles on one proposal collapse to 1 event, which flips the net-metering verdict from "holding" (by article count) to "under pressure". Each assumption also keeps a verdict history (on the real store: "holding up" on 22 Nov, "under pressure" on 24 Nov), an idea taken from bi-temporal agent memory ([Zep](https://arxiv.org/abs/2501.13956)). `npm run eval:echo` sweeps the echo threshold: 100% precision and recall at 0.94 on the one labelled event (10 same-event pairs, 81 different), but the safe window is only about 0.02 wide (0.923 to 0.946) and the labels are ours, so this is a sanity check, not independent accuracy. |
| **Actions live in the graph (new, Nov 26)** | Actions are `Action` nodes: `Ambition -HAS_ACTION-> Action -ADDRESSES-> Assumption` and `Action -TRIGGERED-BY-> Development`, written by `actionStore.ts` (`writeAction`, uniqueness constraint on `Action.id`). The graph then answers what a per-user table does not give cleanly: **"which evidence led to this action?"** is one traversal (`Action -> Assumption <-TESTS- Development -CITED_BY-> Source`, trigger first, in `graphActions.ts`), **"which challenged assumptions have no accepted action?"** is an anti-join on `ADDRESSES`, and each ambition's stage and open actions are read from the graph. In the app, every open action has a "Why this action?" list of the articles and outlets behind it. Keyless: `npm run graph:why` on the committed real-news store shows the model's proposed action, its five-article evidence chain and the still-open gap (nobody accepted it); the same store is queryable over `relate serve --mcp`. **Source of truth (updated 2026-12-04):** the `Action` node is the only record. Its state machine, version check, idempotency and duplicate rule run in one Relate transaction (`actionStore.ts`); the update log, evidence and reassessments are rows joined to the node by edges. There is no outbox and no second copy. Review notifications and accounts stay in Postgres. Tested with an in-memory Relate and a recording stand-in for the row adapter; not against a live database. |
| **Finding to action to follow-up (new, Nov 26)** | Only an assumption that needs action (independent evidence against it, or split) is analysed by the model (`adviseAction`), which sees the ambition and the merged evidence events and proposes one concrete action in the person's own business, or declines when the evidence is too thin. Holding-up and untested assumptions get no suggestion. One click adds it to the user's next steps (or they type their own); open actions are reviewed again every day for up to 30 days, and each ambition gets a stage (planning, needs action, acting, on track). **Email:** when evidence turns against an assumption the user gets one email with the suggested action and an "Add this to my next steps" button (the suggestion is stored at send time, so the button adds exactly what the email showed), and a daily digest while actions stay open. Each email is sent once per piece of evidence or per day. Try it on the committed real store: `npm run graph:advise` (needs a Gemini key). Limits: the model can invent small specifics (it wrote "three suppliers" though the input had no number), suggestions are stored in Relate (`suggestionStore.ts`) so a restart does not regenerate them, "urgent" is capped at high because the ledger cannot tell a proposal from a decision, and the logged-in flow and the email send have only been tested against stand-ins, not a live database or SMTP server. |
| **`relate serve --mcp`** | Any coding agent can read the same store with `read_cypher`, `write_cypher` and `get_schema`, with no code from us. |

Also used since 2 Dec 2026: Relate as WebAssembly in the browser (see ../demo) and, with `STORAGE=relate`, as the only database for the app. Not used: Bolt, HTTP API, and Neo4j/Aura push or pull.

### The relevance gate in full

`npm run eval:gate` (add `SHOW_GRAPH_ONLY=40` to print the headlines only the path admits) runs `readGate` over every stored development in the 20 days up to the newest one in the store (29 Nov 2026 for the committed data; pin it with `GATE_AS_OF`) (1007) for each demo person.

| | Joe (2 ambitions) | Mery (1 dominant sector) |
|---|---|---|
| Old gate: ambition similarity at 0.55 | 50.0% | 40.6% |
| Ambition match at 0.6 (leg 1) | 16.1% | 12.8% |
| Factor path, direct `COVERS`, factor cosine at 0.9 (leg 2) | 0.3% (3) | 1.0% (10) |
| Gate now (either leg) | 16.2% | 13.3% |
| Items only the path admits | 1 | 5 |
| Shown items (of 20 / of 30) the gate still admits | 20 | 30 |

That is about 8 to 9 model assessments per person per day. **Reading of the six path-only items** (ours, not a labelled set): "Best AI Recruiting Platforms for Businesses in 2027"; "Trump administration set to unveil new US tariffs"; "Lithium-Ion Batteries Need Help To Enter The 21st Century"; "South Korea opens storage subsidy call for community solar villages"; "Should Homeowners Still Invest In Home Solar Power Now That The Tax Credit Is Gone?"; "China To Meet All New Power Demand With Clean Energy, CCTV Says". All six are on topic for the plan they reached. The model has not judged them.

**What this says.** Both legs run in Relate. The vector match over `Ambition` nodes carries most of the recall on these two plans; the factor path admits events that share no wording with the plan (the six above), and the standing rules (one statement over `Memory` and `TRACKS`), the score and attention level (one statement over the ambition and development nodes) and the provenance on every decision are graph work throughout. The path leg is small on this sample because the two demo plans are narrow and the 20-day window short; we have not measured it on more plans.

**Variants we tried and rejected.**
- *Path through two `PROPAGATES_TO` hops, plus factors the model named for the article, factor cosine 0.88.* It admitted 9% (Mery) and 6% (Joe) and added 46 and 17 items the ambition match missed, about a quarter of which looked relevant by our reading. The multi-hop and model-named entries were almost all noise (shipping disruption reaching an import-duty assumption through component prices; "AI chips" reaching an employer-hiring assumption). It also admitted only 10 of 30 and 10 of 20 shown items on its own.
- *Path alone as the whole gate.* Same shortfall: it would have lost 20 of 30 and 10 of 20 shown items.
- *Raising the ambition floor to 0.62.* It would have admitted 21 of 30 and 17 of 20 shown items, so a tighter text floor loses items the model accepted.

**Multi-hop reach, label pack (5 Dec).** `npm run eval:reach -- pack` lists events that a 2 to 3 hop path through `PROPAGATES_TO` reaches but the ambition match does not, with the chain, for a person to label (`-- score` then prints precision). Before we added three curated chains (inference cost to AI tooling to hiring), the factor layer had no 2 to 3 hop path ending at a factor any plan covers, so the leg had nothing to traverse. With them, one demo plan (Joe) gets 55 candidates and the others none. Our unlabelled read of a sample is that most are weak (chip-market news reaching "employers accept non-engineers"), so the path stays out of the gate until the pack is labelled; we claim no precision yet.

**Retired claim.** An earlier version said the graph picked a different ambition than the text match for 20 of 59 of Joe's path-reached developments. That came from the two-hop path; with the direct path the number is 0 of 3 (Joe) and 0 of 9 (Mery), so we no longer claim routing as a benefit.

**Caveats.** The shown items were produced under the 0.55 gate, so recall can only be checked inside it; nothing measures what the current gate misses beyond it. The path-only reading is six items and ours. The gate and scoring statements have not been run through a real model (the quota was out).

### Benchmark: does similarity pick the right market factor?

`npm run eval:graph` (needs a Gemini key; results committed in [`api/eval/graph-results.json`](../api/eval/graph-results.json)) embeds 52 labelled headlines (36 that belong to one of the 6 factors, 16 that belong to none) and asks Relate's vector index for the closest factor. The similarity floor is chosen on half the cases and reported on the other half. Labels are ours, and n is small.

| Method (floor) | Top-1 | Top-3 | Precision | Recall | Negatives rejected |
|---|---|---|---|---|---|
| Vector search, new text as a query (0.80), all 52 | 94% | 100% | 87% | 94% | 13 of 16 |
| same, held-out test half (n=26) | 100% | 100% | 95% | 100% | 88% |
| Vector search, stored developments as documents (0.88), all 52 | 100% | 100% | 88% | 97% | 11 of 16 |
| Keyword matching on the factor name, all 52 | 67% | 78% | 100% | 11% | 16 of 16 |

What it shows, and what it does not:
- Similarity beats a naive keyword matcher on top-1 (94% against 67%) and on recall by a wide margin, which is the case for using a vector index at all.
- The two mistakes at top-1 are real ambiguity: an HBM supply headline and an interposer shortage were sent to edge-chip supply instead of advanced packaging.
- The three negatives the query floor lets through are the near-misses (solar import duty, a cloud outage, a neural processor announcement), at 0.80 to 0.81. Embedding scores cluster high, so a floor cannot cleanly separate related from near-miss text.
- A first, easier version of this benchmark (38 cases) scored 100% on every metric on the query path. That was a sign it was too easy, so the hard cases (positives that avoid a factor's vocabulary, near-miss negatives) were added before these numbers.
- The floors apply to development-to-factor similarity. The 0.8 floor used by `related-evidence` (development-to-development) is **not** measured by this benchmark.
- 6 factors, 52 headlines, labelled by the people who built it. Treat this as a sanity check, not an accuracy claim.

### Try it in about five minutes, with no API keys (most of it is `npm install`)

Fastest check, no install of this project at all (needs the [`relate` CLI](https://relatedb.ai/docs/get-started/install)): `relate -d graph-store.rl "MATCH (a:Assumption)<-[t:TESTS]-(d:Development) RETURN a.statement, t.effect, d.headline LIMIT 10"`.

Prerequisites: Node 20+. The store holds 89 real articles (87 published since 18 Nov 2026) judged against four stand-in plans written by us; no real person's data is in it.

```bash
git clone <this repo> && cd ambition-gazette/api && npm install

# 1. Who is exposed to a development? (vector search + traversal, reads the committed store)
npm run graph:ask -- --dev dev_8079ea073c6d22f9   # "Rooftop solar users face net metering charges": which plans it reaches, and through which factor
npm run graph:ask -- --dev dev_9631d06d006865ef   # "Delhi EV Policy 2026: no takers for electric auto subsidies"

# 2. See it in the UI (two terminals)
npm run graph:demo                                           # api/ : serves a throwaway copy of the store on :5000
cd ../app && npm install && npm run dev                      # then open http://localhost:3000/demo

# 3. Let your own coding agent query the store over MCP
claude mcp add relate-reality -- relate serve --database graph-store --mcp stdio
```

Install the `relate` CLI from [relatedb.ai/docs/get-started/install](https://relatedb.ai/docs/get-started/install) for step 3 and for direct queries:

```bash
relate -d graph-store "MATCH (a:Assumption)-[:COVERS]->(m:MarketFactor) RETURN a.statement, m.name"
```

Free-text queries (`npm run graph:ask -- "Port strike halts container shipping"`) need `GEMINI_API_KEY` in `api/.env`, because the text must be embedded. Querying by a stored development needs no key.

### Evidence ledger, action loop and what each part was checked by (Nov 27 to 30)

All of this reads the Relate graph (`Founder -> Ambition -> Assumption <-TESTS- Development -CITED_BY-> Source`). Everything marked "tests" runs with `npm test` in `api/` and needs no key.

| Part | What it does | Checked by |
|---|---|---|
| **Ledger verdict** (`beliefLedger.ts`) | Per assumption: under pressure, holding, mixed, untested, or **too little evidence** (one outlet in support is not "holding"; a lone challenge still raises the flag). Repeat coverage is merged into one event; outlets weight it. | tests |
| **As-of ledger and witness** | The ledger as it stood on any day, and the smallest set of reports that gives the same verdict ("Decided by these N of M reports"). | tests; seen in the browser |
| **Verdict in Cypher** (`graphVerdict.ts`, `npm run graph:verdict`) | The same verdict computed inside Relate with one aggregation, no model. It counts each development as its own event, so it differs from the ledger where echoes are merged. | tests; on the committed store 10 of 11 assumptions agree, the one difference is an echo-merged event |
| **What-if** (`whatIf.ts`, `npm run graph:whatif`) | "If I accept an action on this assumption, which stage is the ambition in?" Writes the action in a Relate transaction, reads the stage back, rolls it back. | tests (nothing is left in the store) |
| **Smallest missing report** (`missingReport.ts`) | For each unsettled assumption, how many more independent outlets would settle it. Counts per assumption; it does not find one report that settles several. | tests |
| **Stale-action flag** | An open action shows how many independent reports arrived after it was added. A count of later events, not a judgement that the action is wrong. | tests; not seen in the browser |
| **Suggested vs confirmed links** | A COVERS edge written from embedding similarity alone is shown as "suggested, not confirmed". | tests; not seen in the browser |
| **Claim checker** (`claimCheck.ts`) | A suggested action is dropped when it cites a report that is not in the evidence or claims more than the evidence shows. | tests; `npm run eval:traps` |
| **Calibration** | When an action is completed the person says whether it turned out as expected (stored with the update in Relate). | tests; the screen has not been seen in a browser |
| **Freshness** | The Today page says when the briefing is older than 30 hours and whether the daily run failed (the run error is kept on `batch_runs` in Postgres, migration `014`). | seen live |

Measured, and what it does not show:

- `npm run eval:traps`: on 16 authored cases a naive rule falls for 9 and the ledger plus claim checker for 2. The cases are written by us, several against the naive rule.
- `npm run eval:asof`: the stored news spans 8 days and a thread needs 14, so no lead time can be reported.
- `npm run eval:outcomes`: whether a person's earlier outcomes change the next suggestion was inconclusive (two runs, differences within noise).
- No action has ever been created by a real user, so the action loop is verified by tests and the browser up to the suggestion, not by use.

### Where the data lives

[`graph-store.rl`](../graph-store.rl) is the same store as one portable Relate file (299 nodes, 260 relationships). Query it with `relate -d graph-store.rl "MATCH (a:Assumption) RETURN a.statement"` or serve it over MCP with `relate serve --database graph-store.rl --mcp stdio`. Rebuild it from the directory with `npm run graph:pack` in `api/`.

[`graph-store/`](../graph-store): `nodes/` and `relationships/` hold Parquet snapshots, `manifest.json` lists 9 uniqueness constraints and 2 vector indexes. Lock and WAL files are not committed. To rebuild the real part: `cd api && npm run graph:real` then `npm run graph:advise -- --save` (needs a Gemini key; no news API key); `npm run graph:embed` prepares the schema, the curated factors and their vectors. No invented sample is in the store.

### What is new in this entry, and what is not

- **Built for the contest:** the graph layer, which is the product (dated below). **Reused, written before it:** the host application: briefing pipeline, Gemini Live voice agent, web app, Postgres backend for accounts, and news ingestion.
- **Built for the contest, by date** (commit dates in the public repository match these):

| Date | What |
|---|---|
| from 25 Nov | uniqueness constraints and vector indexes; hybrid retrieval (`graphRetrieval.ts`) and the exposure and related-evidence endpoints; live plan sync; the committed `graph-store/`; the keyless path; voice-agent graph tools; MCP; the `eval:graph` benchmark |
| 26 Nov | actions as nodes with evidence provenance (`graphActions.ts`); the Evidence Ledger (`beliefLedger.ts`); the real-news store; factor extraction, shared bets, shock cascade |
| 27 Nov | news without a search API: 21 free RSS feeds and the Federal Register (`feeds.ts`), full text read from each page with an SSRF guard (`fulltext.ts`) |
| 27 to 30 Nov | failure handling and freshness notice; as-of ledger and witness; claim checker; outcomes feed the next suggestion; calibration; verdict in Cypher; what-if; `graph-store.rl`; evals and CI |
| 30 Nov | store rebuilt from real news only; the invented sample was removed |
| 2 to 4 Dec | browser demo (WebAssembly); `STORAGE=relate`; corpus, decisions, memory, reports and feedback moved into Relate; the graph gate and the standing-rule query; ambitions and actions made single nodes |

- **The committed store** was first built from 56 articles found through a news API that has since been removed, judged from headlines; it now holds 89 real articles (15 to 30 Nov 2026) judged against four starter plans we wrote. Rebuild: `cd api && npm run graph:real -- --plan <solar|ai-job|fintech|ev-charging>` (needs a Gemini key; a re-run finds what the feeds list at that moment, not the original articles).
- **Honest quality note.** The judge is not consistent on this sample: "Power Ministry proposes mandatory battery storage" was scored `none` (a proposal, not a decision, by design) while "Govt proposes net metering charges, mandatory storage" was scored `challenges`, about the same proposal. Two `supports` look weak to us. Nobody outside the authors has labelled any of it (a blind pack is in `api/eval/labelling/`; no independent labels have been collected).
- **Feeds and full text.** Feeds list only the latest items, so a niche query may match nothing on a given day and coverage builds by running the pipeline regularly; keyword matching is loose, so the model step does the real filtering. Only a 700-character opening and a model-written summary are stored, never the whole article. On 56 stored URLs, 46 (82%) gave readable text (median 585 words); the rest were blocked, paywalled or dead.
- **Does reading the article change the answer?** (`npm run eval:fulltext`, 46 articles, headline only against headline plus the summary of the text.) Factor extraction gave the same answer for 26 of 46; on the 10 recorded verdicts that could be re-read, 3 changed, and only 2 of 10 were `challenges` or `supports` from the headline against 5 from the text. This measures change, not accuracy: the recorded verdicts are the model's own earlier answers.
- **AI tools:** Claude Code (Anthropic) was used to build and review code in this repository. Gemini models run inside the app.
- **Limits, stated plainly.** No real user's data is in the store. The 0.8 floor for `related-evidence` is a heuristic the benchmark does not measure. Model-extracted factors, their links and proposed `PROPAGATES_TO` edges are unreviewed (`eval:extract` checks the merge floor on 20 headlines we labelled, nothing more), and each costs one extra Gemini call per new article and per new or edited assumption. CI first failed at `npm ci` (the API lockfile lacked Linux optional packages), was fixed, and has passed on GitHub since 5 Dec 2026 (CI workflow, three pushes).

---

## How it works

- **Stories and developments.** A story is a persistent real-world event. Each update to it is a development (`Development -PART_OF-> Story`) classified as new, updated, confirmed, contradicted, escalated, resolved or consequence, with its articles as `Source` nodes (`CITED_BY`). New articles are matched to existing stories by vector similarity plus a model decision, so one event does not become many.
- **Memory.** `Memory` nodes hold identity facts, interests, temporary interests, tracked entities and explicit suppressions, with a vector index. Ambitions are `Ambition` nodes (priority, optional expiry, embedding).
- **Relevance.** The graph decides eligibility in one Cypher statement (a path to the person's assumptions, a close ambition at 0.6, an explicit follow, a tracked story, with rejections resolved on the ladder). The model then judges only what got through and must give a specific, explained link to an active ambition (or the person tracks the story). A second statement scores it. Inferred interests are ignored and importance alone never shows an item. Unavoidable world events are a separate pass that must state a concrete effect on the person. Measured gate numbers: `npm run eval:gate`.
- **Rejections and scores.** An explicit rejection (hide a story, stop seeing a topic) wins over a follow of the same rank and can be reversed with Show again. World significance and personal relevance are stored separately.
- **Impact path.** Each briefing item can open a path from its sources to the development to the ambition it matters to, a hedged "what this could change" line, and the story's earlier developments beneath it. It only shows stored links.
- **Your Lens and Learning strip.** Lens shows what is big in the world but not for you, what is quiet in the news but important to you, and what was hidden and why. The learning strip lists recent feedback with the effect it had.
- **Spoken briefing.** The voice agent hosts a long, two-sided briefing built from the person's stories, history and ambitions, and carries on until the person interrupts (Gemini Live through a server relay). Tool calls (track, feedback, preferences, timelines, graph reads) run against the real backend.
- **Language.** The "why it matters" and "what this could change" lines are written in the report language chosen at onboarding. Voice uses the voice language. Headlines stay in the source language.
- **Quiet days.** When developments were checked and none touch your goals, the dashboard says so instead of filling space.

## Repository

```text
app/           Next.js 16 frontend (React 19, Tailwind CSS 4)
api/           Express backend (Relate, Gemini; Postgres for accounts and limits)
demo/          static browser demo (Relate as WebAssembly)
graph-store/   committed Relate store (directory format): real-news evidence on four starter plans
graph-store.rl the same store as one Relate file (npm run graph:pack)
docs/          these documents
```

Setup, environment variables and the keyless checks are in the [README](../README.md#run-the-full-app); hosting is in [DEPLOYMENT.md](DEPLOYMENT.md). `npm run typecheck` and `npm test` in `api/` need no key; `npm run e2e` runs the full flow against a running API with a real database and Gemini.

## Free hosting: daily run and email

- **Render's free API sleeps** after about 15 minutes idle, so the built-in 06:00 timer can miss the day. Add a free external trigger (cron-job.org or a GitHub Actions schedule) that sends `POST <API_PUBLIC_URL>/api/pipeline/batch` with the header `x-cron-secret: <CRON_SECRET>` at 00:30 UTC (06:00 IST). A duplicate trigger is harmless.
- **Email uses nodemailer** with `SMTP_*` in `api/.env`. Render's free tier blocks outbound ports 25, 465 and 587, so use a relay that accepts port **2525** (Brevo's free plan does; Gmail SMTP will not work from Render free). Set `MAIL_FROM` to a sender you verified with the relay and `API_PUBLIC_URL` to the Render URL. Run `npm run migrate` in `api/` once (adds `users.email_alerts`, an accounts column that stays in Postgres).
- People are emailed only when a fresh briefing has something that needs attention. Each email has one-tap buttons (Plan around this, Got it, Not for me) and a Stop link; no login is needed.

## Daily schedule, limits and security

- **Schedule.** The API refreshes every user's briefing at 06:00 India time (a server that was down then catches up before 09:00). The scheduled run counts as one of a user's **2 refreshes per day**, so one manual refresh is left. A refresh runs as long as it needs to, waiting out model rate limits, and shows its progress.
- **What a refresh does.** It reads the feeds and official sources (RSS and the Federal Register, no news search API) plus the full text of each matched article, sorts articles into stories, lets the graph gate each event, has the model judge the ones that pass and write a specific reason, checks for unavoidable world events, and finally writes the complete voice script.
- **Voice limits.** 2 voice sessions per user per day, and token caps per session and per day (`VOICE_SESSIONS_PER_DAY`, `VOICE_TOKENS_PER_SESSION`, `VOICE_TOKENS_PER_DAY`, `VOICE_MAX_TOOL_CALLS` in `api/.env`). The limit is checked in the database before a session opens.
- **Guardrails.** Events and user text are cleaned and fenced as untrusted data in every model prompt, articles that try to give the model orders are dropped, model output is filtered, the voice agent has top-priority security rules, and any tool that changes the user's data only runs when the model quotes words the user was heard saying.

## Demo data and tests

- **Judge accounts.** The login page has two one-word tabs, **Founder** (Mery George, launching a rooftop solar installation business) and **Switcher** (Joe Bradski, a banking manager moving into AI product work). Each fills in a shared demo account, so a judge signs in with one click (`app/src/lib/demoAccounts.ts`). The password is public on purpose: rotate it after the contest and keep nothing private in those accounts. Both people are fictional; every article, outlet and date is real public news, over a 20-day window. What each account shows is in [USE_CASES.md](USE_CASES.md).
- **How the data was built, and what was judged by hand.** The corpus of the last 20 days was copied into Relate with `npm run port:corpus` and matched to each plan with `npm run build:briefings`. When the Gemini free quota ran out, the relevance judgements, assumption effects and factor links for the strongest matches (28 events for Mery, 23 for Joe) were written by a person from each article's text and stored in the format the model writes; the rest of the window was matched by similarity alone. A paid key re-judges everything on the next build.
- `npm test` in `api/` runs 633 tests (74 files) with no key: relevance, the standing-rule query, the ledger, the action lifecycle, adapter constraints, guardrails, tokens and voice limits.
- **Graph demo without keys.** `npm run graph:demo` in `api/` serves the committed Relate store; see [DEMO.md](DEMO.md).

## Deployment

See [DEPLOYMENT.md](DEPLOYMENT.md). The one thing to know first: Relate's disk holds the only copy of every plan and action, so it needs a persistent, backed-up volume.

## Models

Configured through `api/.env`: text `gemini-3.6-flash` (falls back through 3.8-flash, 3.7-flash, 3.5-flash and 3.5-flash-lite), live `gemini-3.8-live` (replies start in about 0.5 s), embeddings `gemini-embedding-001` at 768 dimensions. Ambitions, memory topics and searches are embedded as retrieval queries and stories and developments as retrieval documents, which separates related from unrelated text far better than symmetric similarity.

## Security model

The browser never holds the API token: the session lives in an httpOnly cookie and a same-origin Next route forwards requests with the token. The API resolves the user from the signed token only. The live socket uses a short-lived single-purpose token.

# API reference (graph endpoints)

Base path `/api`. Responses are `{ "success": true, ... }` or `{ "success": false, "error": { "code", "message" } }`. Every `/api/graph/*` route needs `Authorization: Bearer <session token>`. The founder is derived from the token, never from a parameter, so a caller can only read their own ambitions.

| Method and path | Query | Returns |
|---|---|---|
| `GET /graph/my-reality` | | The signed-in user's graph. A real user gets their ambitions, assumptions and the 10 most recent developments that tested them (`TESTS` edges), all read from the graph. The sample demo founders get the curated factor graph. |
| `GET /graph/my-developments` | | The signed-in user's own developments that tested their plan, newest first (feeds the explorer's picker). |
| `GET /graph/related-evidence` | `developmentId` | **Vector search over evidence.** Earlier developments with a similar embedding, then this founder's assumptions they tested: `similarity`, `effect`, `confidence`. |
| `GET /graph/belief-ledger` | none | **Evidence Ledger.** Each assumption with the evidence that tested it, echoes merged (vector index, cosine >= 0.94) into independent events: `verdict`, `events[]` with `articles`, `outlets`, `effect`, `disputed`. 404 for a user with no live plan. |
| `GET /graph/action-loop` | none | Ledger bound to actions: per ambition `stage` and, per assumption, its `open` actions or a model-written `suggestion` (`key`, `title`, `whyNow`, `firstStep`, `expectedOutcome`, `priority`, `dueInDays`), present only when the assumption needs action and the model judged it worthwhile. `adviceUnavailable` is true if the model call failed. |
| `GET /graph/action-provenance` | none | **Graph traversal.** Each of the user's actions with the evidence behind it (`evidence[]`: headline, effect, confidence, outlets, `triggering`), plus `unaddressed`: challenged assumptions with no accepted action (an anti-join on `ADDRESSES`). |
| `POST /graph/action-loop/actions` | `{ assumptionId, key }` or `{ assumptionId, title }` | One click: accept the suggestion shown (`key`; 400 if the evidence changed since), or add your own (`title`). Creates and accepts a commitment due in `dueInDays`, reviewed daily (max 30 days). |
| `GET /graph/event-impact/:developmentId` | | The causal subgraph from one development to this founder's assumptions and ambitions, plus a 5-stage `timeline`. For a user whose plan is in the graph the event is drawn against that plan (404 unless it tested one of their assumptions); for anyone else it uses the curated factor graph. |
| `GET /graph/shared-bets` | none | Per plan: `linked` and `unlinked` assumption counts and `bets`, each `{ rootId, root, assumptions: [{ id, statement, hops }] }`. A bet with two or more assumptions is a shared one (they rest on the same upstream factor). Reviewed propagation edges only. Ids have no graph prefix, matching `/graph/action-loop`. |
| `GET /graph/shock` | `factorId` | "What if this factor moves?" Reviewed `PROPAGATES_TO*0..3` paths from the factor; returns `mine` (the caller's assumptions reached: `strength` as the product of edge weights, `hops`, `path` of factor names, strongest first) and `otherPlans` / `otherAssumptions` (counts of other real plans reached, nothing about them). 404 for an unknown factor. |
| `GET /graph/shared-factors` | none | Per assumption and factor it covers: `otherPlans` (a count of other real plans on the same factor) and `recentEvidence` (latest articles affecting it). |
| `GET /graph/exposure` | `developmentId` | **Hybrid retrieval.** Vector search over `MarketFactor.embedding` using the development's stored embedding, then `PROPAGATES_TO*0..2 -> COVERS -> DEPENDS_ON -> PURSUES`. Rows carry `similarity`, `hops`, `strength` and `curated` (true when a hand-made `AFFECTS` edge also exists). Needs embeddings (`npm run graph:embed`). |
| `GET /graph/tenant-impact` | `developmentId` | This founder's ambitions reached by the development, with confidence, mechanism and evidence tier. |
| `GET /graph/cross-pulse` | `developmentId` | Anonymized count of peer founders affected. Suppressed when the cohort is smaller than 3. |
| `GET /graph/development-evidence` | `developmentId` | Sources and story for a development. |
| `GET /graph/assumption-context` | `assumptionId` | The factors an assumption covers and the developments that touched them. |
| `GET /graph/explain-path` | `developmentId`, `ambitionId` | The stored relationship path between a development and an ambition. |
| `GET /health` | | Service and Relate status (node and relationship counts). |

`strength` is `similarity` multiplied by every `PROPAGATES_TO` weight on the path. It ranks results; it is not a probability.

Errors: `UNAUTHENTICATED` (401), `NOT_FOUND` (404, unknown development or no founder profile), `VALIDATION_ERROR` (400).

The non-graph routes (`/auth`, `/dashboard`, `/ambition`, `/memory`, `/story`, `/feedback`, `/pipeline`, `/plan`, `/agent`, `/commitments`, `/mail`) are mounted in `api/src/routes/index.ts`.

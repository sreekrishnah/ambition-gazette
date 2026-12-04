# Relate is the store: what lives where

Updated 2026-12-04. This replaces the earlier "Relate first, Supabase as backing" plan, whose outbox and backing handlers are gone.

| Data | Where it lives | Notes |
|---|---|---|
| News corpus (stories, developments, sources) | Graph nodes and edges | written at ingest |
| Relevance decisions, judgements (`TESTS`), assumptions | Graph | the decision ladder is one Cypher read (`relevanceGraph.ts`) |
| Ambitions | One `Ambition` node (`ambitions.ts`) | embedding on the node; no row copy |
| Actions | One `Action` node (`actionNodes.ts`, `actionStore.ts`) | state machine and version check run in one Relate transaction; no row copy |
| Memory, tracked stories, feedback | Graph (`Memory`, `TRACKS`, `SAW`) | memory has a vector index |
| Daily reports, report items, briefing scripts, action update log, evidence, reassessments, ambition context and summaries | Rows kept in Relate through the adapter (`relateDb.ts`) | each row is joined to its node by an edge (`RECEIVED`, `INCLUDES`, `ABOUT`, `FOR_AMBITION`, `FLAGS`, `HAS_UPDATE`, `HAS_EVIDENCE`, `HAS_REASSESSMENT`, `HAS_CONTEXT`, `HAS_SUMMARY`), so they can be walked |
| Accounts, daily limits, job runs, review notifications | Postgres (default) or Relate (`STORAGE=relate`) | operational data only |

There is no outbox and no second copy of an ambition or an action.

## Consequences

- The Relate store directory is the only copy of a user's plan and actions. Run it on a persistent disk and back it up; a wiped disk loses them (the old design could restore from Postgres).
- Review notifications stay in Postgres, so they are not linked to the `Action` node by an edge.
- Tests that exercise the adapter's constraint features (checks, partial unique keys, append-only history, cascades) register stand-in `ambitions` and `action_commitments` tables in `tests/relateDb.test.ts`, because the app no longer has those tables.

import { getRelate, type RelateService } from '../lib/relate';
import type { Suggestion } from './actionLoop';

/**
 * Suggested next steps live in the Relate graph, next to the assumption they are about:
 *   (Assumption)-[:SUGGESTS]->(Suggestion {key, title, firstStep, expectedOutcome, ...})
 * so a restart or a second request never asks the model again for an evidence state it already analysed, and the person's accept click
 * always finds the step they were shown. The key changes with the evidence and with what the person did, so a stale step is never reused.
 */
export interface SuggestionStore {
  /** undefined: nothing saved, or too old. null: the model declined for this evidence state. */
  get(key: string): Suggestion | null | undefined;
  put(key: string, assumptionId: string, suggestion: Suggestion | null): void;
}

export const SUGGESTION_TTL_MS = 24 * 3_600_000;

interface Row {
  declined: boolean; at: string; assumptionId: string; ambitionId: string; title: string; whyNow: string; firstStep: string;
  expectedOutcome: string; priority: Suggestion['priority']; dueInDays: number; developmentId: string;
}

const id = (key: string) => `sug_${key}`;

export function relateSuggestionStore(relate: () => RelateService = getRelate, now: () => number = Date.now): SuggestionStore {
  return {
    get(key) {
      const r = relate().query<Row>(
        `MATCH (g:Suggestion {id: $id})
         RETURN g.declined AS declined, g.createdAt AS at, g.assumptionId AS assumptionId, g.ambitionId AS ambitionId, g.title AS title, g.whyNow AS whyNow,
                g.firstStep AS firstStep, g.expectedOutcome AS expectedOutcome, g.priority AS priority, g.dueInDays AS dueInDays, g.developmentId AS developmentId`,
        { id: id(key) },
      )[0];
      if (!r || now() - Date.parse(r.at) > SUGGESTION_TTL_MS) return undefined;
      if (r.declined) return null;
      return {
        key, assumptionId: r.assumptionId, ambitionId: r.ambitionId, title: r.title, whyNow: r.whyNow, firstStep: r.firstStep,
        expectedOutcome: r.expectedOutcome, priority: r.priority, dueInDays: Number(r.dueInDays), developmentId: r.developmentId || null,
      };
    },
    put(key, assumptionId, s) {
      relate().transaction((tx) => {
        tx.query(
          `MERGE (g:Suggestion {id: $id})
           SET g.key = $key, g.assumptionId = $aid, g.declined = $declined, g.ambitionId = $amb, g.title = $title, g.whyNow = $why, g.firstStep = $first,
               g.expectedOutcome = $outcome, g.priority = $priority, g.dueInDays = $due, g.developmentId = $dev, g.createdAt = $at`,
          {
            id: id(key), key, aid: assumptionId, declined: s === null, amb: s?.ambitionId ?? '', title: s?.title ?? '', why: s?.whyNow ?? '', first: s?.firstStep ?? '',
            outcome: s?.expectedOutcome ?? '', priority: s?.priority ?? 'medium', due: s?.dueInDays ?? 0, dev: s?.developmentId ?? '', at: new Date(now()).toISOString(),
          },
        );
        tx.query('MATCH (a:Assumption {id: $aid}), (g:Suggestion {id: $id}) MERGE (a)-[:SUGGESTS]->(g)', { aid: `assm_${assumptionId}`, id: id(key) });
        return null;
      });
    },
  };
}

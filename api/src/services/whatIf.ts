import type { RelateService } from '../lib/relate';
import { ambitionStage, type Stage } from './actionLoop';
import { readLedger, type Verdict } from './beliefLedger';
import { actionsByAssumption, isOpenStatus } from './graphActions';
import { writeAction } from './actionNodes';
import type { Tx } from './graphSync';

class RolledBack<T> extends Error { constructor(readonly value: T) { super('what-if rolled back'); } }
const bare = (id: string) => id.replace(/^(amb|assm)_/, '');

/**
 * Runs `fn` inside a Relate transaction and always rolls it back: whatever `fn` writes is visible to its own reads and to nothing else.
 * Relate's transaction() commits on return, so the result is carried out on a sentinel error, which rolls back.
 */
export function rolledBack<T>(relate: RelateService, fn: (tx: Tx) => T): T {
  try {
    relate.transaction((tx) => { throw new RolledBack(fn(tx)); });
  } catch (e) {
    if (e instanceof RolledBack) return e.value as T;
    throw e;
  }
  throw new Error('unreachable: the transaction callback always throws');
}

/** The ambition's stage, from the ledger verdicts and the open actions visible through `reader` (the live store, or a transaction). */
function stageOf(reader: Pick<RelateService, 'query'>, founderId: string, verdicts: Array<{ id: string; verdict: Verdict }>): Stage {
  const actions = actionsByAssumption(reader, founderId);
  return ambitionStage(verdicts.map((a) => ({ verdict: a.verdict, open: (actions.get(a.id) ?? []).filter((x) => isOpenStatus(x.status) && x.status !== 'proposed').length }))).stage;
}

export interface AcceptPreview { ambitionId: string; before: Stage; after: Stage }

/**
 * "If I accept an action on this assumption, where does the ambition move?" Writes the accepted action in a transaction, reads the stage
 * back through the same transaction, then rolls it back. Nothing is saved. Null when the assumption is not in the person's plan.
 */
export function previewAccept(relate: RelateService, founderId: string, assumptionId: string, now = new Date().toISOString()): AcceptPreview | null {
  const ledger = readLedger(founderId, relate);
  const target = ledger.find((a) => a.id === `assm_${bare(assumptionId)}`);
  if (!target) return null;
  const verdicts = ledger.filter((a) => a.ambitionId === target.ambitionId);
  const before = stageOf(relate, founderId, verdicts);
  const draft = { id: 'whatif', ambition_id: bare(target.ambitionId), assumption_id: bare(target.id), development_id: null, title: 'What-if action', status: 'accepted', priority: 'medium', due_at: null, review_at: null, created_at: now };
  const after = rolledBack(relate, (tx) => {
    writeAction(tx, draft, 'whatif');
    return stageOf({ query: (c, p) => tx.query(c, p).rows as never }, founderId, verdicts);
  });
  return { ambitionId: bare(target.ambitionId), before, after };
}

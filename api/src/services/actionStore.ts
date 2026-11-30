import crypto from 'crypto';
import { z } from 'zod';
import { canTransition, isTerminal, normalizeAction } from '../domain/commitmentLifecycle';
import { errors } from '../lib/errors';
import { createLogger } from '../lib/logger';
import { getRelate } from '../lib/relate';
import { supabase, unwrapMaybe } from '../lib/supabase';
import { CreateCommitmentSchema, UpdateCommitmentSchema, createCommitment, statusFor, updateCommitment } from './commitments';
import { enqueue, flushBacking, registerBacking } from './backing';
import { ensureUserSynced, liveFounderId, writeActions, type ActionRow } from './graphSync';
import { TERMINAL } from './graphActions';

const log = createLogger('action-store');

/**
 * Actions: Relate is the source of truth, Supabase is the durable backing.
 *
 * A write is decided and committed in the graph first (state machine, version check, idempotency), together with an
 * outbox record, in one Relate transaction. The same change is then replayed to Supabase through the existing
 * commitment code (which also keeps the update log, evidence and review notifications). If Supabase is down the
 * action is still created or changed, shows `backing: 'pending'`, and the outbox is retried every minute, in order,
 * per action. A change Supabase rejects (for example a transition it considers invalid) marks the action `conflict`
 * and stops its later changes until a person looks at it. Nothing is silently dropped, and nothing is silently overwritten:
 * sync only adds what the graph lacks or what another writer advanced (see reconcileActions).
 *
 * Limits: reassessments and the event-driven reassessment job still write Supabase first, and the graph picks those up by version
 * on the next sync. Article ingestion and users stay in Supabase. See docs/RELATE_FIRST.md for the full boundary.
 */

type CreateInput = z.infer<typeof CreateCommitmentSchema>;
type UpdateInput = z.infer<typeof UpdateCommitmentSchema>;

export interface ActionView {
  id: string; ambitionId: string; ambitionTitle: string; assumptionId: string | null; developmentId: string | null; title: string;
  expectedOutcome: string | null; rationale: string | null; priority: 'low' | 'medium' | 'high' | 'urgent'; status: string;
  dueAt: string | null; reviewAt: string | null; acceptedAt: string | null; resolvedAt: string | null; resolutionReason: string | null;
  version: number; createdAt: string; updatedAt: string; backing: 'synced' | 'pending' | 'conflict';
}

const orNull = (v: unknown): string | null => (typeof v === 'string' && v !== '' ? v : null);
export function readAction(userId: string, id: string): ActionView | null {
  const r = getRelate().query<Record<string, unknown>>(
    `MATCH (x:Action {id: $id, ownerUserId: $uid})
     OPTIONAL MATCH (a:Ambition)-[:HAS_ACTION]->(x)
     RETURN x.id AS id, x.ambitionId AS ambitionId, a.title AS ambitionTitle, x.assumptionId AS assumptionId, x.developmentId AS developmentId, x.title AS title,
            x.expectedOutcome AS expectedOutcome, x.rationale AS rationale, x.priority AS priority, x.status AS status, x.dueAt AS dueAt, x.reviewAt AS reviewAt,
            x.acceptedAt AS acceptedAt, x.resolvedAt AS resolvedAt, x.resolutionReason AS resolutionReason, x.version AS version, x.createdAt AS createdAt,
            x.updatedAt AS updatedAt, x.backing AS backing`,
    { id: `act_${id}`, uid: userId }
  )[0];
  if (!r) return null;
  return {
    id, ambitionId: String(r.ambitionId), ambitionTitle: orNull(r.ambitionTitle) ?? 'Ambition', assumptionId: orNull(r.assumptionId), developmentId: orNull(r.developmentId),
    title: String(r.title), expectedOutcome: orNull(r.expectedOutcome), rationale: orNull(r.rationale), priority: r.priority as ActionView['priority'], status: String(r.status),
    dueAt: orNull(r.dueAt), reviewAt: orNull(r.reviewAt), acceptedAt: orNull(r.acceptedAt), resolvedAt: orNull(r.resolvedAt), resolutionReason: orNull(r.resolutionReason),
    version: Number(r.version), createdAt: String(r.createdAt), updatedAt: String(r.updatedAt), backing: r.backing as ActionView['backing'],
  };
}

/** Creates an action in the graph (decided there: references, idempotency, duplicates) and queues it for Supabase. */
export async function createAction(userId: string, input: CreateInput): Promise<ActionView> {
  await ensureUserSynced(userId);
  const relate = getRelate();
  const fid = liveFounderId(userId);
  if (!relate.query('MATCH (:Founder {id: $fid})-[:PURSUES]->(a:Ambition {id: $aid}) RETURN a.id AS id', { fid, aid: `amb_${input.ambitionId}` }).length) throw errors.notFound('Ambition');
  if (input.assumptionId && !relate.query('MATCH (:Ambition {id: $aid})-[:DEPENDS_ON]->(s:Assumption {id: $sid}) RETURN s.id AS id', { aid: `amb_${input.ambitionId}`, sid: `assm_${input.assumptionId}` }).length) throw errors.notFound('Assumption');

  const existing = (cypher: string, params: Record<string, never>) => relate.query<{ id: string }>(cypher, params)[0]?.id;
  const fingerprint = normalizeAction(input.title);
  const dup =
    (input.idempotencyKey && existing('MATCH (x:Action {ownerUserId: $uid, idempotencyKey: $k}) RETURN x.id AS id', { uid: userId, k: input.idempotencyKey } as never)) ||
    (input.developmentId && existing(`MATCH (x:Action {ownerUserId: $uid, developmentId: $did, fingerprint: $fp}) WHERE NOT x.status IN ['${TERMINAL.join("', '")}'] RETURN x.id AS id`, { uid: userId, did: input.developmentId, fp: fingerprint } as never));
  if (dup) return readAction(userId, dup.replace(/^act_/, ''))!;

  const now = new Date().toISOString();
  const row: ActionRow = {
    id: crypto.randomUUID(), ambition_id: input.ambitionId, assumption_id: input.assumptionId ?? null, development_id: input.developmentId ?? null, title: input.title,
    status: 'proposed', priority: input.priority, due_at: input.dueAt ?? null, review_at: input.reviewAt ?? null, created_at: now, updated_at: now, version: 1,
    expected_outcome: input.expectedOutcome ?? null, rationale: input.rationale ?? null, idempotency_key: input.idempotencyKey ?? null, action_fingerprint: fingerprint,
  };
  relate.transaction((tx) => {
    writeActions(tx, [row], 'pending', userId);
    enqueue(tx, { userId, entity: 'action', key: row.id, nodeId: `act_${row.id}`, kind: 'create', payload: input });
    return null;
  });
  await flushBacking(userId).catch((err) => log.warn('outbox flush failed after create', { err }));
  return readAction(userId, row.id)!;
}

/** Applies a status change or note in the graph (state machine, version check) and queues the same change for Supabase. */
export async function updateAction(userId: string, id: string, input: UpdateInput): Promise<ActionView> {
  await ensureUserSynced(userId);
  const cur = readAction(userId, id);
  if (!cur) throw errors.notFound('Commitment');
  const changedElsewhere = 'This commitment was changed elsewhere. Refresh it before saving your update.';
  if (input.expectedVersion && input.expectedVersion !== cur.version) throw errors.validation(changedElsewhere);
  const next = statusFor[input.kind];
  if (next && !canTransition(cur.status as never, next)) throw errors.validation(`Cannot change a ${cur.status} commitment to ${next}.`);
  if (input.kind === 'reassessed' && isTerminal(cur.status as never)) throw errors.validation('A resolved commitment cannot be reassessed.');

  const now = new Date().toISOString();
  const status = next ?? cur.status;
  const { expectedVersion: _ignored, ...payload } = input;
  void _ignored;
  getRelate().transaction((tx) => {
    tx.query(
      `MATCH (x:Action {id: $id}) SET x.status = $status, x.reviewAt = $review, x.version = $v, x.updatedAt = $now, x.backing = 'pending',
         x.acceptedAt = $accepted, x.resolvedAt = $resolved, x.resolutionReason = $reason`,
      {
        id: `act_${id}`, status, review: input.reviewAt ?? cur.reviewAt ?? '', v: cur.version + 1, now,
        accepted: input.kind === 'accepted' ? now : cur.acceptedAt ?? '',
        resolved: next && isTerminal(next) ? now : cur.resolvedAt ?? '',
        reason: next && isTerminal(next) ? input.resolutionReason ?? input.note ?? '' : cur.resolutionReason ?? '',
      }
    );
    enqueue(tx as never, { userId, entity: 'action', key: id, nodeId: `act_${id}`, kind: 'update', payload, baseVersion: cur.version });
    return null;
  });
  await flushBacking(userId).catch((err) => log.warn('outbox flush failed after update', { err }));
  return readAction(userId, id)!;
}

/** Replays an action change to Supabase through the existing commitment code, which keeps the update log, evidence and notifications. */
registerBacking('action', async (op) => {
  const payload = op.payload as Record<string, unknown>;
  const row = unwrapMaybe('actionStore.backing', await supabase.from('action_commitments').select('id, version').eq('id', op.key).maybeSingle<{ id: string; version: number }>());
  if (op.kind === 'create') {
    if (!row) await createCommitment(op.userId, { ...(payload as CreateInput), id: op.key }); // a row with this id means a lost response, not a new action
  } else if (!row) {
    throw errors.notFound('Commitment');
  } else if (row.version <= op.baseVersion) {
    await updateCommitment(op.userId, op.key, { ...(payload as UpdateInput), expectedVersion: op.baseVersion });
  } // else Supabase is already past this change
});

export { flushBacking as flushOutbox, backingStatus } from './backing';

type Listed = Awaited<ReturnType<typeof import('./commitments').listCommitments>>;

/**
 * The Action Center list: Supabase supplies the update log and notifications, the graph supplies the truth. Any field the graph
 * holds wins (a change still in the outbox shows immediately), and an action that exists only in the graph (not yet in Supabase) is listed too.
 */
export function overlayGraph(userId: string, listed: Listed): Listed {
  const ids = getRelate().query<{ id: string }>('MATCH (x:Action {ownerUserId: $uid}) RETURN x.id AS id', { uid: userId }).map((r) => r.id.replace(/^act_/, ''));
  const byId = new Map(ids.map((id) => [id, readAction(userId, id)] as const));
  const seen = new Set<string>();
  const commitments = listed.commitments.map((c) => {
    const g = byId.get(c.id);
    seen.add(c.id);
    if (!g) return c;
    return { ...c, title: g.title, status: g.status as never, priority: g.priority, reviewAt: g.reviewAt, dueAt: g.dueAt, version: g.version, resolvedAt: g.resolvedAt, resolutionReason: g.resolutionReason, acceptedAt: g.acceptedAt, updatedAt: g.updatedAt };
  });
  for (const [id, g] of byId) {
    if (!g || seen.has(id) || !g.ambitionId) continue;
    commitments.push({ ...g, status: g.status as never, updates: [], pendingNotifications: [] } as never);
  }
  const now = Date.now();
  const dueCount = commitments.filter((c) => !isTerminal(c.status as never) && c.reviewAt && new Date(c.reviewAt).getTime() <= now).length;
  return { commitments, dueCount };
}

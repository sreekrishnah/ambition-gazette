import crypto from 'crypto';
import { z } from 'zod';
import { canTransition, CommitmentStatus, isTerminal, normalizeAction } from '../domain/commitmentLifecycle';
import { errors } from '../lib/errors';
import { getRelate } from '../lib/relate';
import { supabase, unwrapVoid } from '../lib/supabase';
import { actionRecords, ActionRecord, ownedAction, writeAction } from './actionNodes';
import { CreateCommitmentSchema, ReassessSchema, UpdateCommitmentSchema, logUpdate, map, recordBlockerObservation, scheduleReviewNotification, statusFor } from './commitments';
import { liveFounderId, type ActionRow } from './graphSync';
import { TERMINAL } from './graphActions';

/**
 * Actions are written once, to the graph: the state machine, version check, idempotency and duplicate rules are decided
 * here, in one Relate transaction, and the result is the Action node (see actionNodes.ts). The update log, evidence,
 * reassessments and review notifications are rows beside it. Nothing is copied to another store.
 */

type CreateInput = z.infer<typeof CreateCommitmentSchema>;
type UpdateInput = z.infer<typeof UpdateCommitmentSchema>;

/** Creates an action node, or returns the one that already answers the request (same idempotency key, or the same open action for the same development). */
export async function createAction(userId: string, input: CreateInput) {
  const relate = getRelate();
  if (!relate.query('MATCH (:Founder {id: $fid})-[:PURSUES]->(a:Ambition {id: $aid}) RETURN a.id AS id', { fid: liveFounderId(userId), aid: `amb_${input.ambitionId}` }).length) throw errors.notFound('Ambition');
  if (input.assumptionId && !relate.query('MATCH (:Ambition {id: $aid})-[:DEPENDS_ON]->(s:Assumption {id: $sid}) RETURN s.id AS id', { aid: `amb_${input.ambitionId}`, sid: `assm_${input.assumptionId}` }).length) throw errors.notFound('Assumption');
  if (input.developmentId && !relate.query('MATCH (d:Development {id: $did}) RETURN d.id AS id', { did: `dev_${input.developmentId}` }).length) throw errors.notFound('Development');

  const fingerprint = normalizeAction(input.title);
  const mine = actionRecords({ userId });
  const dup =
    (input.idempotencyKey && mine.find((a) => a.idempotency_key === input.idempotencyKey)) ||
    (input.developmentId && mine.find((a) => a.development_id === input.developmentId && a.action_fingerprint === fingerprint && !TERMINAL.includes(a.status)));
  if (dup) return map(dup);

  const now = new Date().toISOString();
  const row: ActionRow = {
    id: crypto.randomUUID(), ambition_id: input.ambitionId, assumption_id: input.assumptionId ?? null, development_id: input.developmentId ?? null, title: input.title,
    status: 'proposed', priority: input.priority, due_at: input.dueAt ?? null, review_at: input.reviewAt ?? null, created_at: now, updated_at: now, version: 1,
    expected_outcome: input.expectedOutcome ?? null, rationale: input.rationale ?? null, idempotency_key: input.idempotencyKey ?? null, action_fingerprint: fingerprint,
  };
  relate.transaction((tx) => { writeAction(tx, row, userId); return null; });
  return map(ownedAction(userId, row.id));
}

const changedElsewhere = 'This commitment was changed elsewhere. Refresh it before saving your update.';

/** Applies a status change or note: state machine and version check, then the node, then the log rows. The check and the write run with no await between, so two updates cannot both pass the same version. */
export async function updateAction(userId: string, id: string, input: UpdateInput) {
  const cur = ownedAction(userId, id);
  if (input.expectedVersion && input.expectedVersion !== cur.version) throw errors.validation(changedElsewhere);
  const next = statusFor[input.kind];
  if (next && !canTransition(cur.status as CommitmentStatus, next)) throw errors.validation(`Cannot change a ${cur.status} commitment to ${next}.`);
  if (input.kind === 'reassessed' && isTerminal(cur.status as CommitmentStatus)) throw errors.validation('A resolved commitment cannot be reassessed.');

  const now = new Date().toISOString();
  const closed = next !== null && isTerminal(next);
  const row: ActionRecord = {
    ...cur, status: next ?? cur.status, review_at: input.reviewAt ?? cur.review_at, version: cur.version + 1, updated_at: now,
    accepted_at: input.kind === 'accepted' ? now : cur.accepted_at,
    resolved_at: closed ? now : cur.resolved_at,
    resolution_reason: closed ? input.resolutionReason ?? input.note ?? null : cur.resolution_reason,
  };
  getRelate().transaction((tx) => { writeAction(tx, row, userId); return null; });

  await logUpdate({ commitment_id: id, user_id: userId, kind: input.kind, note: input.note ?? null, blocker: input.blocker ?? null, next_step: input.nextStep ?? null, review_at: input.reviewAt ?? null }, input.expectation);
  if (input.evidence) unwrapVoid('commitment.evidence', await supabase.from('commitment_evidence').insert({ commitment_id: id, user_id: userId, url: input.evidence.url ?? null, label: input.evidence.label ?? null, note: input.evidence.note ?? null }));
  if (input.kind === 'blocked' && input.blocker) await recordBlockerObservation(userId, input.blocker, id);
  if (input.reviewAt && !isTerminal(row.status as CommitmentStatus)) await scheduleReviewNotification(userId, id, input.reviewAt);
  return map(row);
}

/** Records the person's answer to "the story moved, does this still hold?"; closing the action goes through updateAction. */
export async function reassessCommitment(userId: string, id: string, input: z.infer<typeof ReassessSchema>) {
  const current = ownedAction(userId, id);
  if (isTerminal(current.status as CommitmentStatus)) throw errors.validation('A resolved commitment cannot be reassessed.');
  unwrapVoid('commitment.reassess', await supabase.from('commitment_reassessments').insert({ commitment_id: id, user_id: userId, development_id: input.developmentId ?? current.development_id, recommendation: input.recommendation, reason: input.reason }));
  const t = new Date().toISOString();
  unwrapVoid('commitment.reassess.resolve', await supabase.from('commitment_notifications').update({ status: 'delivered', delivered_at: t, read_at: t }).eq('commitment_id', id).eq('user_id', userId).eq('kind', 'reassessment_ready').eq('status', 'pending'));
  if (input.recommendation === 'close') return updateAction(userId, id, { kind: 'superseded', note: input.reason, resolutionReason: 'No longer justified after reassessment', expectedVersion: current.version });
  unwrapVoid('commitment.reassess_log', await supabase.from('commitment_updates').insert({ commitment_id: id, user_id: userId, kind: 'reassessed', note: input.reason }));
  return map(current);
}

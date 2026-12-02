import crypto from 'crypto';
import { z } from 'zod';
import { deriveBelief, storedStatus, type StoredStatus } from '../domain/beliefs';
import { env } from '../config/env';
import { errors } from '../lib/errors';
import { createLogger } from '../lib/logger';
import { getRelate } from '../lib/relate';
import { backfillAssumptionFactors } from './assumptionFactors';
import { defaultFactorDeps } from './factorExtraction';
import { enqueue, flushBacking, registerBacking } from './backing';
import { ensureUserSynced, liveFounderId } from './graphSync';
import {
  AssumptionPatchSchema, MAX_ASSUMPTIONS_PER_AMBITION, toSignal,
  sbCreateAssumption, sbDecideAssumption, sbDeleteAssumption, sbListAssumptions, sbRecordSignal, sbRetractSignals, sbUpdateAssumption,
  type AssumptionRow, type Decision, type SignalInput,
} from './assumptionsBacking';

export { AssumptionCreateSchema, AssumptionPatchSchema, DecisionSchema, MAX_ASSUMPTIONS_PER_AMBITION, assumptionsKey, toSignal } from './assumptionsBacking';
export type { AssumptionRow, Decision, SignalInput } from './assumptionsBacking';

const log = createLogger('assumptions');

/**
 * Assumptions and the evidence judgments on them (Development -TESTS-> Assumption) live in Relate first. Every change is decided in
 * the graph and queued in the same Relate transaction; the Supabase implementation (assumptionsBacking.ts, unchanged) replays it
 * through the shared outbox. Reads come from the graph and fall back to Supabase if the graph cannot answer.
 */

const aid = (id: string) => `assm_${id}`;
const flush = (userId: string) => flushBacking(userId).catch((err) => log.warn('backing flush failed', { err }));
/** Links new or reworded assumptions to market factors in the background; the model call must never delay or fail the request. */
const linkFactors = (userId: string) => void backfillAssumptionFactors(getRelate(), userId, undefined, env.FACTOR_EXTRACTION === 'on' ? defaultFactorDeps : undefined).catch((err) => log.warn('factor linking failed', { err }));
const str = (v: unknown): string | null => (typeof v === 'string' && v !== '' ? v : null);

const SELECT = `x.id AS id, x.ambitionId AS ambition_id, x.statement AS statement, x.status AS status, x.challengedByDevelopmentId AS challenged_by_development_id,
  x.challengedAt AS challenged_at, x.challengeReason AS challenge_reason, x.decidedAt AS decided_at, x.createdAt AS created_at, x.updatedAt AS updated_at`;

function toRow(r: Record<string, unknown>): AssumptionRow {
  return {
    id: String(r.id).replace(/^assm_/, ''), ambition_id: String(r.ambition_id), statement: String(r.statement), status: r.status as StoredStatus,
    challenged_by_development_id: str(r.challenged_by_development_id)?.replace(/^dev_/, '') ?? null, challenged_at: str(r.challenged_at), challenge_reason: str(r.challenge_reason),
    decided_at: str(r.decided_at), created_at: String(r.created_at ?? ''), updated_at: String(r.updated_at ?? ''),
  };
}

function readOne(userId: string, id: string): AssumptionRow | null {
  const r = getRelate().query<Record<string, unknown>>(`MATCH (x:Assumption {id: $id, ownerUserId: $uid}) RETURN ${SELECT}`, { id: aid(id), uid: userId })[0];
  return r ? toRow(r) : null;
}

/** Graph first; Supabase only if the graph cannot answer. */
export async function listAssumptions(userId: string, ambitionId?: string): Promise<AssumptionRow[]> {
  try {
    await ensureUserSynced(userId);
    return getRelate()
      .query<Record<string, unknown>>(`MATCH (x:Assumption {ownerUserId: $uid}) ${ambitionId ? 'WHERE x.ambitionId = $amb' : ''} RETURN ${SELECT} ORDER BY x.createdAt`, ambitionId ? { uid: userId, amb: ambitionId } : { uid: userId })
      .map(toRow);
  } catch (err) {
    log.warn('graph read failed; falling back to Supabase', { err });
    return sbListAssumptions(userId, ambitionId);
  }
}

/** The ambition must be in the graph. It may have been created in Supabase moments ago (onboarding is not inverted yet), so one forced sync is the fallback. */
async function requireAmbition(userId: string, ambitionId: string): Promise<void> {
  const has = () => getRelate().query('MATCH (:Founder {id: $fid})-[:PURSUES]->(a:Ambition {id: $a}) RETURN a.id AS id', { fid: liveFounderId(userId), a: `amb_${ambitionId}` }).length > 0;
  if (has()) return;
  await ensureUserSynced(userId, true);
  if (!has()) throw errors.notFound('Ambition');
}

function requireAssumption(userId: string, ambitionId: string, id: string): AssumptionRow {
  const row = readOne(userId, id);
  if (!row || row.ambition_id !== ambitionId) throw errors.notFound('Assumption');
  return row;
}

export async function createAssumption(userId: string, ambitionId: string, statement: string): Promise<AssumptionRow> {
  await requireAmbition(userId, ambitionId);
  const relate = getRelate();
  const count = Number(relate.query<{ n: number }>('MATCH (x:Assumption {ownerUserId: $uid, ambitionId: $a}) RETURN count(x) AS n', { uid: userId, a: ambitionId })[0]?.n ?? 0);
  if (count >= MAX_ASSUMPTIONS_PER_AMBITION) throw errors.validation(`At most ${MAX_ASSUMPTIONS_PER_AMBITION} assumptions per ambition.`);
  const id = crypto.randomUUID();
  const now = new Date().toISOString();
  relate.transaction((tx) => {
    tx.query(
      `MATCH (a:Ambition {id: $amb})
       MERGE (x:Assumption {id: $id})
       SET x.statement = $statement, x.status = 'holding', x.challengedByDevelopmentId = '', x.challengedAt = '', x.challengeReason = '', x.decidedAt = '',
           x.createdAt = $now, x.updatedAt = $now, x.ownerUserId = $uid, x.ambitionId = $ambitionId, x.backing = 'pending'
       MERGE (a)-[:DEPENDS_ON]->(x)`,
      { amb: `amb_${ambitionId}`, id: aid(id), statement, now, uid: userId, ambitionId }
    );
    enqueue(tx, { userId, entity: 'assumption', key: id, nodeId: aid(id), kind: 'create', payload: { ambitionId, statement } });
    return null;
  });
  await flush(userId);
  linkFactors(userId);
  return readOne(userId, id)!;
}

// Editing the statement makes it a new belief: earlier evidence is dropped and only later developments can test it.
// Restoring "holding" is the same as keeping the assumption.
export async function updateAssumption(userId: string, ambitionId: string, id: string, patch: z.infer<typeof AssumptionPatchSchema>): Promise<AssumptionRow> {
  if (patch.statement === undefined) return decideAssumption(userId, ambitionId, id, 'keep');
  await ensureUserSynced(userId);
  requireAssumption(userId, ambitionId, id);
  getRelate().transaction((tx) => {
    tx.query(
      `MATCH (x:Assumption {id: $id})
       SET x.statement = $statement, x.updatedAt = $now, x.status = 'holding', x.challengedByDevelopmentId = '', x.challengedAt = '', x.challengeReason = '', x.decidedAt = '', x.backing = 'pending', x.factorsLinkedAt = null`,
      { id: aid(id), statement: patch.statement as string, now: new Date().toISOString() }
    );
    tx.query('MATCH (:Development)-[t:TESTS]->(:Assumption {id: $id}) DELETE t', { id: aid(id) });
    tx.query('MATCH (:Assumption {id: $id})-[c:COVERS]->(:MarketFactor) DELETE c', { id: aid(id) }); // the new wording may depend on other factors
    enqueue(tx, { userId, entity: 'assumption', key: id, nodeId: aid(id), kind: 'update', payload: { ambitionId, statement: patch.statement } });
    return null;
  });
  await flush(userId);
  linkFactors(userId);
  return readOne(userId, id)!;
}

export async function deleteAssumption(userId: string, ambitionId: string, id: string): Promise<void> {
  await ensureUserSynced(userId);
  if (!readOne(userId, id)) return; // already gone: deleting twice is not an error
  getRelate().transaction((tx) => {
    tx.query('MATCH (x:Assumption {id: $id, ownerUserId: $uid}) DETACH DELETE x', { id: aid(id), uid: userId });
    enqueue(tx, { userId, entity: 'assumption', key: id, nodeId: '', kind: 'delete', payload: { ambitionId } });
    return null;
  });
  await flush(userId);
}

/** Re-derives the stored state from the evidence in the graph; the latest live threat is kept as the reason shown to the person. */
export function recomputeAssumption(assumptionId: string): void {
  const relate = getRelate();
  const node = relate.query<{ decided: string }>('MATCH (x:Assumption {id: $id}) RETURN x.decidedAt AS decided', { id: aid(assumptionId) })[0];
  if (!node) return;
  const decidedAt = str(node.decided);
  const rows = relate.query<{ dev: string; effect: string; reason: string; pc: number; at: string; created: string }>(
    `MATCH (d:Development)-[t:TESTS]->(:Assumption {id: $id})
     RETURN d.id AS dev, t.effect AS effect, t.reason AS reason, t.publisherCount AS pc, t.occurredAt AS at, t.createdAt AS created ORDER BY t.occurredAt DESC`,
    { id: aid(assumptionId) }
  ).map((r) => ({ ...r, created: str(r.created) ?? r.at, dev: r.dev.replace(/^dev_/, '') }));
  const belief = deriveBelief(rows.map((r) => toSignal({ development_id: r.dev, effect: r.effect as never, publisher_count: Number(r.pc), created_at: r.created })), decidedAt);
  const baseline = decidedAt ? new Date(decidedAt).getTime() : -Infinity;
  const threat = rows.find((r) => r.effect === 'challenges' && new Date(r.created).getTime() > baseline);
  const live = belief.state !== 'stable' && threat;
  relate.executeWrite(
    `MATCH (x:Assumption {id: $id}) SET x.status = $status, x.challengedByDevelopmentId = $dev, x.challengedAt = $at, x.challengeReason = $reason`,
    { id: aid(assumptionId), status: storedStatus(belief.state), dev: live ? threat.dev : '', at: live ? threat.created : '', reason: live ? threat.reason : '' }
  );
}

/** Stores one development's effect on one assumption. Re-evaluating the same development never adds a second row. */
export async function recordSignal(userId: string, assumptionId: string, input: SignalInput): Promise<void> {
  if (!readOne(userId, assumptionId)) {
    await ensureUserSynced(userId, true); // the assumption may have been created in Supabase moments ago
    if (!readOne(userId, assumptionId)) throw errors.notFound('Assumption');
  }
  getRelate().transaction((tx) => {
    // A stub Development is enough for the edge; the sync fills in its headline, vector and sources from Supabase.
    tx.query('MERGE (d:Development {id: $d})', { d: `dev_${input.developmentId}` });
    tx.query(
      `MATCH (d:Development {id: $d}), (x:Assumption {id: $a})
       MERGE (d)-[t:TESTS]->(x)
       SET t.effect = $effect, t.reason = $reason, t.reconsider = $reconsider, t.confidence = $confidence, t.publisherCount = $pc, t.occurredAt = $at, t.createdAt = $now`,
      { d: `dev_${input.developmentId}`, a: aid(assumptionId), effect: input.effect, reason: input.reason.slice(0, 300), reconsider: input.reconsider ?? '', confidence: input.confidence, pc: input.publisherCount, at: input.occurredAt, now: new Date().toISOString() }
    );
    // One key per user: all judgment records replay in the order they were made.
    enqueue(tx, { userId, entity: 'signal', key: `signals:${userId}`, nodeId: '', kind: 'record', payload: { assumptionId, input } });
    return null;
  });
  recomputeAssumption(assumptionId);
  await flush(userId);
}

/** The person's answer to the evidence: it is kept as history and resets which evidence still counts. */
export async function decideAssumption(userId: string, ambitionId: string, id: string, decision: Decision): Promise<AssumptionRow> {
  await ensureUserSynced(userId);
  requireAssumption(userId, ambitionId, id);
  getRelate().transaction((tx) => {
    tx.query(`MATCH (x:Assumption {id: $id}) SET x.decidedAt = $now, x.backing = 'pending'`, { id: aid(id), now: new Date().toISOString() });
    enqueue(tx, { userId, entity: 'assumption', key: id, nodeId: aid(id), kind: 'decide', payload: { ambitionId, decision } });
    return null;
  });
  recomputeAssumption(id);
  await flush(userId);
  return readOne(userId, id)!;
}

/** A development that no longer tests any assumption (after a stricter or newer judgement) stops counting as evidence. */
export async function retractSignals(userId: string, developmentId: string): Promise<void> {
  const relate = getRelate();
  const hit = relate.query<{ id: string }>('MATCH (:Development {id: $d})-[:TESTS]->(x:Assumption {ownerUserId: $uid}) RETURN x.id AS id', { d: `dev_${developmentId}`, uid: userId });
  if (hit.length === 0) return;
  relate.transaction((tx) => {
    tx.query('MATCH (:Development {id: $d})-[t:TESTS]->(:Assumption {ownerUserId: $uid}) DELETE t', { d: `dev_${developmentId}`, uid: userId });
    enqueue(tx, { userId, entity: 'signal', key: `signals:${userId}`, nodeId: '', kind: 'retract', payload: { developmentId } });
    return null;
  });
  for (const r of hit) recomputeAssumption(r.id.replace(/^assm_/, ''));
  await flush(userId);
}

/** Re-derives every stored state from the graph; the backing re-derives its own as it replays each judgment. */
export async function recomputeUserAssumptions(userId: string): Promise<void> {
  for (const r of getRelate().query<{ id: string }>('MATCH (x:Assumption {ownerUserId: $uid}) RETURN x.id AS id', { uid: userId })) recomputeAssumption(r.id.replace(/^assm_/, ''));
}

registerBacking('assumption', async (op) => {
  const p = op.payload as { ambitionId: string; statement?: string; decision?: Decision };
  if (op.kind === 'create') {
    const rows = await sbListAssumptions(op.userId, p.ambitionId);
    if (!rows.some((r) => r.id === op.key)) await sbCreateAssumption(op.userId, p.ambitionId, p.statement as string, op.key); // present means a lost response
  } else if (op.kind === 'update') await sbUpdateAssumption(op.userId, p.ambitionId, op.key, { statement: p.statement as string });
  else if (op.kind === 'delete') await sbDeleteAssumption(op.userId, p.ambitionId, op.key);
  else if (op.kind === 'decide') await sbDecideAssumption(op.userId, p.ambitionId, op.key, p.decision as Decision);
});

registerBacking('signal', async (op) => {
  if (op.kind === 'record') {
    const p = op.payload as { assumptionId: string; input: SignalInput };
    await sbRecordSignal(op.userId, p.assumptionId, p.input);
  } else await sbRetractSignals(op.userId, (op.payload as { developmentId: string }).developmentId);
});

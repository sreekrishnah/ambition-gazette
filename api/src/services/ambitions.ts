import crypto from 'crypto';
import type { AmbitionRow } from '../domain/types';
import { errors } from '../lib/errors';
import { createLogger } from '../lib/logger';
import { getRelate } from '../lib/relate';
import { enqueue, flushBacking, registerBacking } from './backing';
import { ensureUserSynced, liveFounderId } from './graphSync';
import {
  ambitionDescription, sbCreateAmbition, sbListAmbitions, sbUpdateAmbition,
  type AmbitionPatch, type Onboarding,
} from './ambitionsBacking';

export { AmbitionPatchSchema, OnboardingSchema, getProfile, refreshAmbitionIndex, refreshSearchConcepts } from './ambitionsBacking';
export type { AmbitionPatch, Onboarding, ProfileRow } from './ambitionsBacking';

const log = createLogger('ambitions');

/**
 * Ambitions live in Relate first. The record the person sees (title, description, horizon, geography, status, priority) is decided and
 * stored in the graph; the Supabase implementation (ambitionsBacking.ts) owns what is derived from it: the embedding, the search concepts,
 * the profile and the memories that the matching pipeline reads.
 *
 * Edits are queued with the shared outbox like every other first-layer write. Onboarding is the one exception, on purpose: it needs the model
 * and Supabase to succeed before anything counts (embedding and profile extraction first, then the rows), so it runs the backing step in the
 * request and removes the graph record again if it fails. The person simply retries; nothing half-created is left in either store.
 */

const aid = (id: string) => `amb_${id}`;
const flush = (userId: string) => flushBacking(userId).catch((err) => log.warn('backing flush failed', { err }));
const str = (v: unknown): string | null => (typeof v === 'string' && v !== '' ? v : null);

const SELECT = `a.id AS id, a.title AS title, a.description AS description, a.horizon AS horizon, a.geography AS geography, a.status AS status,
  a.priorityRank AS priority, a.createdAt AS created_at, a.updatedAt AS updated_at, a.backing AS backing`;

function toRow(userId: string, r: Record<string, unknown>): AmbitionRow {
  return {
    id: String(r.id).replace(/^amb_/, ''), user_id: userId, title: String(r.title), description: str(r.description), horizon: str(r.horizon), geography: str(r.geography),
    status: String(r.status ?? 'active'), priority: Number(r.priority ?? 2), expires_at: null, created_at: String(r.created_at ?? ''),
  };
}

function readOne(userId: string, id: string): AmbitionRow | null {
  const r = getRelate().query<Record<string, unknown>>(`MATCH (a:Ambition {id: $id, ownerUserId: $uid}) RETURN ${SELECT}`, { id: aid(id), uid: userId })[0];
  return r ? toRow(userId, r) : null;
}

/** Graph first; Supabase only if the graph cannot answer. */
export async function listAmbitions(userId: string): Promise<AmbitionRow[]> {
  try {
    await ensureUserSynced(userId);
    return getRelate()
      .query<Record<string, unknown>>(`MATCH (a:Ambition {ownerUserId: $uid}) WHERE a.status <> 'archived' RETURN ${SELECT} ORDER BY a.createdAt DESC`, { uid: userId })
      .map((r) => toRow(userId, r));
  } catch (err) {
    log.warn('graph read failed; falling back to Supabase', { err });
    return sbListAmbitions(userId);
  }
}

/** Active ambitions with the fields the relevance pipeline needs, ordered by priority. */
export async function listActiveAmbitions(userId: string): Promise<Array<AmbitionRow & { updated_at: string }>> {
  try {
    await ensureUserSynced(userId);
    return getRelate()
      .query<Record<string, unknown>>(`MATCH (a:Ambition {ownerUserId: $uid, status: 'active'}) RETURN ${SELECT} ORDER BY a.priorityRank, a.createdAt`, { uid: userId })
      .map((r) => ({ ...toRow(userId, r), updated_at: String(r.updated_at ?? r.created_at ?? '') }));
  } catch (err) {
    log.warn('graph read failed; falling back to Supabase', { err });
    return (await sbListAmbitions(userId)).filter((a) => a.status === 'active').map((a) => ({ ...a, updated_at: a.created_at }));
  }
}

export async function createAmbition(userId: string, input: Onboarding): Promise<AmbitionRow> {
  const id = crypto.randomUUID();
  const now = new Date().toISOString();
  const relate = getRelate();
  const fid = liveFounderId(userId);
  relate.transaction((tx) => {
    if (!tx.query('MATCH (f:Founder {id: $fid}) RETURN f.id AS id', { fid }).rows.length) {
      tx.query(`CREATE (f:Founder {id: $fid, ownerUserId: $uid, name: 'You', industry: 'Your plan'})`, { fid, uid: userId });
    }
    tx.query(
      `MATCH (f:Founder {id: $fid})
       MERGE (a:Ambition {id: $id})
       SET a.title = $title, a.description = $description, a.horizon = $horizon, a.geography = $geography, a.status = 'active', a.priorityRank = 2, a.priority = 'normal',
           a.createdAt = $now, a.updatedAt = $now, a.ownerUserId = $uid, a.backing = 'pending'
       MERGE (f)-[:PURSUES]->(a)`,
      { fid, id: aid(id), title: input.ambition, description: ambitionDescription(input), horizon: input.timeline, geography: input.geography || '', now, uid: userId }
    );
    return null;
  });
  try {
    const row = await sbCreateAmbition(userId, input, id);
    relate.executeWrite(`MATCH (a:Ambition {id: $id}) SET a.createdAt = $created, a.backing = 'synced'`, { id: aid(id), created: row.created_at });
    return row;
  } catch (err) {
    relate.executeWrite('MATCH (a:Ambition {id: $id}) DETACH DELETE a', { id: aid(id) }); // nothing half-created stays behind in either store
    throw err;
  }
}

const FIELDS: Record<keyof AmbitionPatch, string> = { title: 'title', description: 'description', horizon: 'horizon', geography: 'geography', status: 'status', priority: 'priorityRank' };

export async function updateAmbition(userId: string, id: string, patch: AmbitionPatch): Promise<AmbitionRow> {
  await ensureUserSynced(userId);
  if (!readOne(userId, id)) {
    await ensureUserSynced(userId, true); // it may have been created in Supabase moments ago
    if (!readOne(userId, id)) throw errors.notFound('Ambition');
  }
  const keys = (Object.keys(patch) as Array<keyof AmbitionPatch>).filter((k) => k in FIELDS && patch[k] !== undefined);
  const params: Record<string, string | number> = { id: aid(id), now: new Date().toISOString() };
  for (const k of keys) params[`p_${k}`] = (patch[k] ?? '') as string | number;
  getRelate().transaction((tx) => {
    // Field names come from the fixed map above, never from the request.
    tx.query(`MATCH (a:Ambition {id: $id}) SET ${[...keys.map((k) => `a.${FIELDS[k]} = $p_${k}`), 'a.updatedAt = $now', "a.backing = 'pending'"].join(', ')}`, params);
    enqueue(tx, { userId, entity: 'ambition', key: id, nodeId: aid(id), kind: 'update', payload: patch });
    return null;
  });
  await flush(userId);
  return readOne(userId, id)!;
}

registerBacking('ambition', async (op) => {
  await sbUpdateAmbition(op.userId, op.key, op.payload as AmbitionPatch); // repeating the same patch is harmless
});

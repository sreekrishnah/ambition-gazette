import crypto from 'crypto';
import { z } from 'zod';
import { AmbitionProfile, extractAmbitionProfile } from '../ai/tasks';
import type { AmbitionRow } from '../domain/types';
import { EMBEDDING_DIMENSIONS } from '../config/env';
import { errors } from '../lib/errors';
import { embedText, embedTexts } from '../lib/gemini';
import { createLogger } from '../lib/logger';
import { getRelate } from '../lib/relate';
import { supabase, unwrapMaybe, unwrapVoid } from '../lib/supabase';
import { listAssumptions } from './assumptions';
import { liveFounderId } from './graphSync';
import { remember } from './memory';

const log = createLogger('ambitions');

/**
 * An ambition is one node, and that node is the record:
 *
 *   (Founder)-[:PURSUES]->(Ambition {title, description, horizon, geography, status, priorityRank, expiresAt, embedding})
 *
 * What is derived from it lives beside it, joined by an edge: the search concepts (`ambition_context`, row node linked by HAS_CONTEXT) and the
 * person's profile. Nothing is copied into a second table and nothing is queued for later.
 *
 * Creating one needs the model (embedding and profile extraction) to succeed before anything is stored; a failure after the node exists
 * removes it again, so the person retries and nothing half-created is left behind.
 */

export const OnboardingSchema = z.object({
  role: z.string().trim().min(2).max(120),
  activity: z.string().trim().min(2).max(300),
  ambition: z.string().trim().min(5).max(500),
  direction: z.string().trim().max(500).default(''),
  timeline: z.string().trim().min(1).max(100),
  categories: z.array(z.string().trim().min(2).max(80)).min(1).max(12),
  geography: z.string().trim().max(120).default(''),
  depth: z.string().trim().max(50).default(''),
  bidiLang: z.string().trim().max(50).default('English'),
  reportLang: z.string().trim().max(50).default('English'),
});
export type Onboarding = z.infer<typeof OnboardingSchema>;

export const AmbitionPatchSchema = z
  .object({
    title: z.string().trim().min(5).max(500),
    description: z.string().trim().max(1500),
    horizon: z.string().trim().max(100),
    geography: z.string().trim().max(120),
    priority: z.number().int().min(1).max(3),
    status: z.enum(['active', 'paused', 'achieved', 'archived']),
  })
  .partial()
  .refine((v) => Object.keys(v).length > 0, { message: 'At least one field is required' });
export type AmbitionPatch = z.infer<typeof AmbitionPatchSchema>;

export interface ProfileRow {
  role: string | null;
  activity: string | null;
  depth: string | null;
  geography_focus: string | null;
  categories: string[] | null;
  prefered_language: string | null;
  report_language: string | null;
}

const aid = (id: string) => `amb_${id}`;
const str = (v: unknown): string | null => (typeof v === 'string' && v !== '' ? v : null);

const SELECT = `a.id AS id, a.title AS title, a.description AS description, a.horizon AS horizon, a.geography AS geography, a.status AS status,
  a.priorityRank AS priority, a.createdAt AS created_at, a.updatedAt AS updated_at, a.expiresAt AS expires_at`;

function toRow(userId: string, r: Record<string, unknown>): AmbitionRow {
  return {
    id: String(r.id).replace(/^amb_/, ''), user_id: userId, title: String(r.title), description: str(r.description), horizon: str(r.horizon), geography: str(r.geography),
    status: String(r.status ?? 'active'), priority: Number(r.priority ?? 2), expires_at: str(r.expires_at), created_at: String(r.created_at ?? ''),
  };
}

function readOne(userId: string, id: string): AmbitionRow | null {
  const r = getRelate().query<Record<string, unknown>>(`MATCH (a:Ambition {id: $id, ownerUserId: $uid}) RETURN ${SELECT}`, { id: aid(id), uid: userId })[0];
  return r ? toRow(userId, r) : null;
}

export async function listAmbitions(userId: string): Promise<AmbitionRow[]> {
  return getRelate()
    .query<Record<string, unknown>>(`MATCH (a:Ambition {ownerUserId: $uid}) WHERE a.status <> 'archived' RETURN ${SELECT} ORDER BY a.createdAt DESC`, { uid: userId })
    .map((r) => toRow(userId, r));
}

/** Active ambitions with the fields the relevance pipeline needs, ordered by priority. */
export async function listActiveAmbitions(userId: string): Promise<Array<AmbitionRow & { updated_at: string }>> {
  return getRelate()
    .query<Record<string, unknown>>(`MATCH (a:Ambition {ownerUserId: $uid, status: 'active'}) RETURN ${SELECT} ORDER BY a.priorityRank, a.createdAt`, { uid: userId })
    .map((r) => ({ ...toRow(userId, r), updated_at: String(r.updated_at ?? r.created_at ?? '') }));
}

/** The title of an ambition, or null if there is none. */
export function ambitionTitle(id: string): string | null {
  return str(getRelate().query<{ t: string }>('MATCH (a:Ambition {id: $id}) RETURN a.title AS t', { id: aid(id) })[0]?.t);
}

/** Whether this person owns the ambition. */
export function ownsAmbition(userId: string, id: string): boolean {
  return readOne(userId, id) !== null;
}

/** Whether the person has an active ambition. */
export function hasActiveAmbition(userId: string): boolean {
  return getRelate().query('MATCH (a:Ambition {ownerUserId: $uid, status: \'active\'}) RETURN a.id AS id LIMIT 1', { uid: userId }).length > 0;
}

/** Everyone who has an active ambition. */
export function usersWithActiveAmbition(): string[] {
  return getRelate().query<{ uid: string }>(`MATCH (a:Ambition {status: 'active'}) RETURN DISTINCT a.ownerUserId AS uid`).map((r) => r.uid);
}

export function ambitionDescription(input: Onboarding): string {
  return `As ${input.role}, currently ${input.activity}. Ambition: ${input.ambition}.${input.direction ? ` Direction: ${input.direction}.` : ''}`;
}

function embeddingText(parts: { title: string; direction?: string; role?: string; activity?: string; geography?: string | null }): string {
  return [
    parts.title,
    parts.direction,
    parts.role ? `Role: ${parts.role}.` : '',
    parts.activity ? `Current activity: ${parts.activity}.` : '',
    parts.geography ? `Location: ${parts.geography}.` : '',
  ]
    .filter(Boolean)
    .join(' ');
}

const setEmbedding = (id: string, vector: number[]) =>
  getRelate().executeWrite(`MATCH (a:Ambition {id: $id}) SET a.embedding = vector($v, ${EMBEDDING_DIMENSIONS}, FLOAT32)`, { id: aid(id), v: vector });

export async function getProfile(userId: string): Promise<ProfileRow | null> {
  return unwrapMaybe(
    'profile.get',
    await supabase
      .from('user_intelligence_profiles')
      .select('role, activity, depth, geography_focus, categories, prefered_language, report_language')
      .eq('user_id', userId)
      .maybeSingle<ProfileRow>(),
  );
}

// ambition_context has no unique key on ambition_id, so update-or-insert is done explicitly.
async function saveAmbitionContext(ambitionId: string, profile: AmbitionProfile): Promise<void> {
  const fields = {
    sector: profile.sector,
    geography: profile.geography,
    target_market: profile.target_market,
    time_horizon: profile.time_horizon,
    goals_json: profile.goals,
    search_concepts: profile.search_concepts,
    updated_at: new Date().toISOString(),
  };
  const existing = unwrapMaybe('ambition_context.find', await supabase.from('ambition_context').select('id').eq('ambition_id', ambitionId).limit(1).maybeSingle<{ id: string }>());
  if (existing) unwrapVoid('ambition_context.update', await supabase.from('ambition_context').update(fields).eq('id', existing.id));
  else unwrapVoid('ambition_context.insert', await supabase.from('ambition_context').insert({ ambition_id: ambitionId, ...fields }));
}

/** Creates an ambition from the onboarding answers. Embedding and profile extraction must both succeed before anything is stored. */
export async function createAmbition(userId: string, input: Onboarding): Promise<AmbitionRow> {
  const [vectors, profile] = await Promise.all([
    embedTexts([embeddingText({ title: input.ambition, direction: input.direction, role: input.role, activity: input.activity, geography: input.geography }), ...input.categories], 'query'),
    extractAmbitionProfile({ ambition: input.ambition, role: input.role, activity: input.activity, geography: input.geography }),
  ]);
  const [ambitionVector, ...categoryVectors] = vectors;
  const id = crypto.randomUUID();
  const now = new Date().toISOString();
  const relate = getRelate();
  const fid = liveFounderId(userId);
  relate.transaction((tx) => {
    tx.query(`MERGE (f:Founder {id: $fid}) ON CREATE SET f.ownerUserId = $uid, f.name = 'You', f.industry = 'Your plan'`, { fid, uid: userId });
    tx.query(
      `MATCH (f:Founder {id: $fid})
       CREATE (a:Ambition {id: $id, title: $title, description: $description, horizon: $horizon, geography: $geography, status: 'active', priorityRank: 2, priority: 'normal',
                           createdAt: $now, updatedAt: $now, ownerUserId: $uid, expiresAt: ''})
       SET a.embedding = vector($v, ${EMBEDDING_DIMENSIONS}, FLOAT32)
       CREATE (f)-[:PURSUES]->(a)`,
      { fid, id: aid(id), title: input.ambition, description: ambitionDescription(input), horizon: input.timeline, geography: input.geography || '', now, uid: userId, v: ambitionVector },
    );
    return null;
  });
  try {
    await saveAmbitionContext(id, profile);
    unwrapVoid(
      'profile.upsert',
      await supabase.from('user_intelligence_profiles').upsert(
        {
          user_id: userId, role: input.role, activity: input.activity, ambition: input.ambition, direction: input.direction || null, timeline: input.timeline,
          categories: input.categories, geography_focus: input.geography || null, depth: input.depth || null, prefered_language: input.bidiLang,
          report_language: input.reportLang, embedding: ambitionVector, updated_at: now,
        },
        { onConflict: 'user_id' },
      ),
    );
    const identity: Array<[string, string | null]> = [['role', input.role], ['profession', input.activity], ['industry', profile.sector], ['location', input.geography], ['language', input.bidiLang]];
    for (const [topic, value] of identity) {
      if (value) await remember({ userId, type: 'identity', topic, content: value, source: 'explicit', confidence: 1 });
    }
    for (let i = 0; i < input.categories.length; i += 1) {
      await remember({ userId, type: 'interest', topic: input.categories[i], strength: 0.6, confidence: 1, source: 'onboarding', embedding: categoryVectors[i] });
    }
  } catch (err) {
    relate.executeWrite('MATCH (a:Ambition {id: $id}) DETACH DELETE a', { id: aid(id) }); // nothing half-created stays behind
    await supabase.from('ambition_context').delete().eq('ambition_id', id);
    throw err;
  }
  log.info('ambition created', { userId, ambitionId: id, concepts: profile.search_concepts.length });
  return readOne(userId, id)!;
}

const FIELDS: Record<keyof AmbitionPatch, string> = { title: 'title', description: 'description', horizon: 'horizon', geography: 'geography', status: 'status', priority: 'priorityRank' };

export async function updateAmbition(userId: string, id: string, patch: AmbitionPatch): Promise<AmbitionRow> {
  const current = readOne(userId, id);
  if (!current) throw errors.notFound('Ambition');
  // Meaning changed: the embedding and the search concepts follow it, before the edit is stored.
  const textChanged = patch.title !== undefined || patch.description !== undefined || patch.geography !== undefined;
  let vector: number[] | null = null;
  if (textChanged) {
    const title = patch.title ?? current.title;
    const geography = patch.geography ?? current.geography;
    const profile = await getProfile(userId);
    vector = await embedText(embeddingText({ title, direction: patch.description ?? current.description ?? '', role: profile?.role ?? undefined, activity: profile?.activity ?? undefined, geography }), 'query');
    const refreshed = await extractAmbitionProfile({
      ambition: title, role: profile?.role ?? '', activity: profile?.activity ?? '', geography: geography ?? '',
      assumptions: (await listAssumptions(userId, id)).map((a) => a.statement),
    });
    await saveAmbitionContext(id, refreshed);
  }
  const keys = (Object.keys(patch) as Array<keyof AmbitionPatch>).filter((k) => k in FIELDS && patch[k] !== undefined);
  const params: Record<string, string | number | number[]> = { id: aid(id), now: new Date().toISOString() };
  for (const k of keys) params[`p_${k}`] = (patch[k] ?? '') as string | number;
  if (vector) params.v = vector;
  // Field names come from the fixed map above, never from the request.
  const sets = [...keys.map((k) => `a.${FIELDS[k]} = $p_${k}`), 'a.updatedAt = $now', ...(vector ? [`a.embedding = vector($v, ${EMBEDDING_DIMENSIONS}, FLOAT32)`] : [])];
  getRelate().executeWrite(`MATCH (a:Ambition {id: $id}) SET ${sets.join(', ')}`, params as never);
  return readOne(userId, id)!;
}

/** Regenerates the embedding and search concepts for an existing ambition (model or schema change). */
export async function refreshAmbitionIndex(ambition: AmbitionRow): Promise<void> {
  const profile = await getProfile(ambition.user_id);
  const vector = await embedText(embeddingText({ title: ambition.title, direction: ambition.description ?? '', role: profile?.role ?? undefined, activity: profile?.activity ?? undefined, geography: ambition.geography }), 'query');
  const extracted = await extractAmbitionProfile({
    ambition: ambition.title, role: profile?.role ?? '', activity: profile?.activity ?? '', geography: ambition.geography ?? '',
    assumptions: (await listAssumptions(ambition.user_id, ambition.id)).map((a) => a.statement),
  });
  setEmbedding(ambition.id, vector);
  await saveAmbitionContext(ambition.id, extracted);
  if (profile) unwrapVoid('profile.reindex', await supabase.from('user_intelligence_profiles').update({ embedding: vector }).eq('user_id', ambition.user_id));
}

/**
 * Re-derives the monitoring queries after the user's assumptions change. A failure keeps the previous
 * queries and is logged, so editing an assumption never blocks on the model.
 */
export async function refreshSearchConcepts(userId: string, ambitionId: string): Promise<void> {
  try {
    const ambition = readOne(userId, ambitionId);
    if (!ambition) return;
    const profile = await getProfile(userId);
    const extracted = await extractAmbitionProfile({
      ambition: ambition.title, role: profile?.role ?? '', activity: profile?.activity ?? '', geography: ambition.geography ?? '',
      assumptions: (await listAssumptions(userId, ambitionId)).map((a) => a.statement),
    });
    await saveAmbitionContext(ambitionId, extracted);
  } catch (err) {
    log.error('search concept refresh failed', { userId, ambitionId, err });
  }
}

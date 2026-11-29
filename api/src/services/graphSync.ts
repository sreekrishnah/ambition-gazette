import crypto from 'crypto';
import { getRelate, RelateService, type ParamValue } from '../lib/relate';
import { env } from '../config/env';
import { supabase, unwrap } from '../lib/supabase';
import { backfillAssumptionFactors } from './assumptionFactors';
import { backfillDevelopmentFactors, defaultFactorDeps } from './factorExtraction';
import { EMBEDDING_DIMENSIONS } from './graphRetrieval';

/**
 * Mirrors a real user's plan and the evidence already judged for it into the Relate graph:
 *
 *   Founder -PURSUES-> Ambition -DEPENDS_ON-> Assumption <-TESTS {effect, confidence}- Development -PART_OF-> Story
 *                      Ambition -HAS_ACTION-> Action -ADDRESSES-> Assumption,  Action -TRIGGERED_BY-> Development
 *                                                                                      Development -CITED_BY-> Source
 *
 * Relate is the first layer for the user's own plan (ambitions, assumptions, judgments, actions); Supabase is the durable backing and the
 * only place article ingestion writes. Sync therefore never deletes or rebuilds: it adds what the graph lacks (a new or wiped store is
 * restored from Supabase) and adopts a copy another writer advanced. Developments, stories and sources are shared public evidence and are only merged.
 */

export const liveFounderId = (userId: string) => `founder_${userId}`;
const hash = (s: string) => crypto.createHash('sha1').update(s).digest('hex').slice(0, 16);

// shortcut: newest 1000 judgments across all assumptions (the most one Supabase request returns); a long history on one assumption could still push the oldest out, so page or cap per assumption when users reach that.
const MAX_SIGNALS = 1000;
const MAX_SOURCES_PER_DEVELOPMENT = 5;

export interface AmbitionRow {
  id: string; title: string; horizon: string | null;
  description?: string | null; geography?: string | null; status?: string; priority?: number; created_at?: string; updated_at?: string | null;
}
export interface AssumptionRow {
  id: string; ambition_id: string; statement: string; status: string;
  challenged_by_development_id?: string | null; challenged_at?: string | null; challenge_reason?: string | null; decided_at?: string | null; created_at?: string; updated_at?: string;
}
interface SignalRow { assumption_id: string; development_id: string; effect: string; reason: string; confidence: number; publisher_count: number; occurred_at: string }
interface DevelopmentRow { id: string; story_id: string; headline: string; summary?: string | null; occurred_at: string | null; evidence_strength: string | null; embedding: string | number[] | null }
interface StoryRow { id: string; title: string; category: string | null }
interface SourceRow { development_id: string; url: string; publisher: string | null; published_at: string | null }

export interface SyncSummary { ambitions: number; assumptions: number; developments: number; tests: number; actions: number }

/** An action as Supabase stores it. Optional fields are only present when read from the backing table. */
export interface ActionRow {
  id: string; ambition_id: string; assumption_id: string | null; development_id: string | null; title: string; status: string; priority: string;
  due_at: string | null; review_at: string | null; created_at: string;
  expected_outcome?: string | null; rationale?: string | null; version?: number; updated_at?: string | null; resolved_at?: string | null;
  idempotency_key?: string | null; action_fingerprint?: string | null; accepted_at?: string | null; resolution_reason?: string | null;
}
/** Where an action's latest state is durably stored: synced to Supabase, waiting in the outbox, or rejected by Supabase (needs a human). */
export type Backing = 'synced' | 'pending' | 'conflict';
export interface Tx { query: (cypher: string, params?: Record<string, ParamValue>) => { rows: Array<Record<string, unknown>> } }

/** pgvector columns come back from PostgREST as a JSON string. */
export function parseVector(v: string | number[] | null | undefined): number[] | null {
  if (!v) return null;
  const arr = typeof v === 'string' ? (JSON.parse(v) as number[]) : v;
  return Array.isArray(arr) && arr.length === EMBEDDING_DIMENSIONS ? arr : null;
}

export interface SyncInput {
  userId: string;
  name: string;
  ambitions: AmbitionRow[];
  assumptions: AssumptionRow[];
  signals: SignalRow[];
  developments: DevelopmentRow[];
  stories: StoryRow[];
  sources: SourceRow[];
  actions?: ActionRow[];
}

/**
 * Relate is the source of truth for actions; Supabase is the durable backing. An action node carries its whole state
 * (status, version, review time, the ids it links to), so the graph can be rebuilt around it and it can be written
 * before Supabase has seen it. Edges are MATCHes: a missing assumption or development only means a missing edge.
 */
export function writeActions(tx: Tx, actions: ActionRow[], backing: Backing, ownerUserId: string): void {
  for (const x of actions) {
    const id = `act_${x.id}`;
    tx.query(
      `MERGE (x:Action {id: $id})
       SET x.title = $title, x.status = $status, x.priority = $priority, x.dueAt = $due, x.reviewAt = $review, x.createdAt = $created,
           x.updatedAt = $updated, x.resolvedAt = $resolved, x.version = $version, x.expectedOutcome = $outcome, x.rationale = $rationale,
           x.idempotencyKey = $idem, x.fingerprint = $fp, x.ownerUserId = $owner, x.ambitionId = $aid, x.assumptionId = $sid, x.developmentId = $did,
           x.acceptedAt = $accepted, x.resolutionReason = $reason, x.backing = $backing, x.isSynthetic = false`,
      {
        id, title: x.title, status: x.status, priority: x.priority, due: x.due_at ?? '', review: x.review_at ?? '', created: x.created_at,
        updated: x.updated_at ?? x.created_at, resolved: x.resolved_at ?? '', version: x.version ?? 1, outcome: x.expected_outcome ?? '', rationale: x.rationale ?? '',
        idem: x.idempotency_key ?? '', fp: x.action_fingerprint ?? '', owner: ownerUserId, aid: x.ambition_id, sid: x.assumption_id ?? '', did: x.development_id ?? '', accepted: x.accepted_at ?? '', reason: x.resolution_reason ?? '', backing,
      }
    );
    linkAction(tx, id, x.ambition_id, x.assumption_id, x.development_id);
  }
}

function linkAction(tx: Tx, id: string, ambitionId: string, assumptionId: string | null, developmentId: string | null): void {
  tx.query(`MATCH (a:Ambition {id: $aid}), (x:Action {id: $id}) MERGE (a)-[:HAS_ACTION]->(x)`, { aid: `amb_${ambitionId}`, id });
  if (assumptionId) tx.query(`MATCH (x:Action {id: $id}), (s:Assumption {id: $sid}) MERGE (x)-[:ADDRESSES]->(s)`, { id, sid: `assm_${assumptionId}` });
  if (developmentId) tx.query(`MATCH (x:Action {id: $id}), (d:Development {id: $did}) MERGE (x)-[:TRIGGERED_BY]->(d)`, { id, did: `dev_${developmentId}` });
}

/**
 * Brings Supabase's actions into the graph without overwriting it: a row the graph lacks is added (a fresh or wiped store
 * is restored from the backing), and a row that another writer advanced (higher version) replaces a graph copy that is
 * fully synced. A graph copy that is pending or in conflict always wins: it holds changes Supabase has not received.
 */
export function reconcileActions(tx: Tx, rows: ActionRow[], ownerUserId: string): void {
  for (const row of rows) {
    const have = tx.query('MATCH (x:Action {id: $id}) RETURN x.version AS version, x.backing AS backing', { id: `act_${row.id}` }).rows[0];
    if (!have || (have.backing === 'synced' && Number(row.version ?? 1) > Number(have.version ?? 0))) writeActions(tx, [row], 'synced', ownerUserId);
  }
}

/**
 * Ambitions follow the same rule as assumptions and actions: the graph holds the whole record; sync adds a missing one (new store, or
 * onboarding done in Supabase) and adopts a newer synced copy, and never deletes or rebuilds. There is no wipe any more, so the edges of
 * assumptions and actions are never dropped.
 */
export function reconcileAmbitions(tx: Tx, rows: AmbitionRow[], ownerUserId: string, founderId: string): void {
  for (const x of rows) {
    const have = tx.query('MATCH (a:Ambition {id: $id}) RETURN a.updatedAt AS u, a.backing AS b', { id: `amb_${x.id}` }).rows[0];
    const newer = have && have.b === 'synced' && String(x.updated_at ?? '') > String(have.u ?? '');
    if (have && have.b && !newer) continue;
    tx.query(
      `MATCH (f:Founder {id: $fid})
       MERGE (a:Ambition {id: $id})
       SET a.title = $title, a.description = $description, a.horizon = $horizon, a.geography = $geography, a.status = $status, a.priorityRank = $rank,
           a.priority = 'normal', a.createdAt = $created, a.updatedAt = $updated, a.ownerUserId = $owner, a.backing = 'synced', a.isSynthetic = false
       MERGE (f)-[:PURSUES]->(a)`,
      {
        fid: founderId, id: `amb_${x.id}`, title: x.title, description: x.description ?? '', horizon: x.horizon ?? '', geography: x.geography ?? '', status: x.status ?? 'active',
        rank: x.priority ?? 2, created: x.created_at ?? '', updated: x.updated_at ?? x.created_at ?? '', owner: ownerUserId,
      }
    );
  }
}

/**
 * Relate is the first layer for assumptions: the graph holds their whole state, including what the person decided. Sync adds an
 * assumption the graph lacks (a fresh or wiped store, or one created in Supabase by the onboarding flow), and replaces a graph copy only
 * when it is fully synced and Supabase's is newer. A pending or conflicting graph copy always wins. Deletions are graph operations, so
 * an assumption deleted straight in Supabase is not removed here.
 */
export function reconcileAssumptions(tx: Tx, rows: AssumptionRow[], ownerUserId: string): void {
  for (const x of rows) {
    const have = tx.query('MATCH (x:Assumption {id: $id}) RETURN x.updatedAt AS u, x.backing AS b', { id: `assm_${x.id}` }).rows[0];
    const newer = have && have.b === 'synced' && String(x.updated_at ?? '') > String(have.u ?? '');
    if (have && have.b && !newer) continue; // a node without a backing flag predates this model and is adopted here
    tx.query(
      `MERGE (x:Assumption {id: $id})
       SET x.statement = $statement, x.status = $status, x.challengedByDevelopmentId = $cdev, x.challengedAt = $cat, x.challengeReason = $creason,
           x.decidedAt = $decided, x.createdAt = $created, x.updatedAt = $updated, x.ownerUserId = $owner, x.ambitionId = $aid, x.backing = 'synced', x.isSynthetic = false`,
      {
        id: `assm_${x.id}`, statement: x.statement, status: x.status, cdev: x.challenged_by_development_id ?? '', cat: x.challenged_at ?? '', creason: x.challenge_reason ?? '',
        decided: x.decided_at ?? '', created: x.created_at ?? '', updated: x.updated_at ?? '', owner: ownerUserId, aid: x.ambition_id,
      }
    );
    tx.query('MATCH (a:Ambition {id: $aid}), (x:Assumption {id: $id}) MERGE (a)-[:DEPENDS_ON]->(x)', { aid: `amb_${x.ambition_id}`, id: `assm_${x.id}` });
  }
}

/** Pure graph write: everything it needs is passed in, so it is testable without Supabase. */
export function writeUserGraph(relate: RelateService, input: SyncInput): SyncSummary {
  const fid = liveFounderId(input.userId);
  const knownAssumptions = new Set(input.assumptions.map((a) => a.id));
  const knownDevelopments = new Set(input.developments.map((d) => d.id));
  const tests = input.signals.filter((s) => knownAssumptions.has(s.assumption_id) && knownDevelopments.has(s.development_id));

  relate.transaction((tx) => {
    tx.query(
      `MERGE (f:Founder {id: $fid})
       SET f.ownerUserId = $userId, f.name = $name, f.industry = 'Your plan', f.isSynthetic = false`,
      { fid, userId: input.userId, name: input.name }
    );
    reconcileAmbitions(tx, input.ambitions, input.userId, fid);
    reconcileAssumptions(tx, input.assumptions, input.userId);
    for (const st of input.stories) {
      tx.query(`MERGE (st:Story {id: $id}) SET st.title = $title, st.category = $category, st.isSynthetic = false`, {
        id: `story_${st.id}`, title: st.title, category: st.category ?? '',
      });
    }
    for (const d of input.developments) {
      const id = `dev_${d.id}`;
      tx.query(
        `MERGE (d:Development {id: $id})
         SET d.headline = $headline, d.summary = $summary, d.publishedAt = $at, d.evidenceTier = $tier, d.isSynthetic = false`,
        { id, headline: d.headline, summary: d.summary ?? '', at: d.occurred_at ?? '', tier: d.evidence_strength ?? 'unrated' }
      );
      const vec = parseVector(d.embedding);
      if (vec) tx.query(`MATCH (d:Development {id: $id}) SET d.embedding = vector($v, ${EMBEDDING_DIMENSIONS}, FLOAT32)`, { id, v: vec });
      tx.query(`MATCH (d:Development {id: $id}), (st:Story {id: $sid}) MERGE (d)-[:PART_OF]->(st)`, { id, sid: `story_${d.story_id}` });
    }
    const perDev = new Map<string, number>();
    for (const src of input.sources) {
      const n = perDev.get(src.development_id) ?? 0;
      if (n >= MAX_SOURCES_PER_DEVELOPMENT) continue;
      perDev.set(src.development_id, n + 1);
      const sid = `src_${hash(src.url)}`;
      tx.query(`MERGE (s:Source {id: $id}) SET s.publisher = $publisher, s.url = $url, s.publishedAt = $at, s.isSynthetic = false`, {
        id: sid, publisher: src.publisher ?? 'Unknown publisher', url: src.url, at: src.published_at ?? '',
      });
      tx.query(`MATCH (d:Development {id: $did}), (s:Source {id: $sid}) MERGE (d)-[:CITED_BY]->(s)`, { did: `dev_${src.development_id}`, sid });
    }
    for (const t of tests) {
      // Create-only: a judgment already in the graph is at least as new as the backing copy (the pipeline writes the graph first).
      const params = { did: `dev_${t.development_id}`, aid: `assm_${t.assumption_id}` };
      if (Number(tx.query('MATCH (:Development {id: $did})-[r:TESTS]->(:Assumption {id: $aid}) RETURN count(r) AS n', params).rows[0]?.n ?? 0) > 0) continue;
      tx.query(
        `MATCH (d:Development {id: $did}), (s:Assumption {id: $aid})
         MERGE (d)-[r:TESTS]->(s)
         SET r.effect = $effect, r.confidence = $confidence, r.publisherCount = $pc, r.reason = $reason, r.occurredAt = $at, r.createdAt = $at`,
        { ...params, effect: t.effect, confidence: Number(t.confidence), pc: Number(t.publisher_count), reason: t.reason.slice(0, 300), at: t.occurred_at }
      );
    }
    reconcileActions(tx, input.actions ?? [], input.userId);
    return null;
  });

  return { ambitions: input.ambitions.length, assumptions: input.assumptions.length, developments: input.developments.length, tests: tests.length, actions: (input.actions ?? []).length };
}

async function loadInput(userId: string): Promise<SyncInput> {
  const user = unwrap('graphSync.user', await supabase.from('users').select('full_name').eq('id', userId).maybeSingle<{ full_name: string | null }>());
  const ambitions = unwrap('graphSync.ambitions', await supabase.from('ambitions').select('id, title, horizon, description, geography, status, priority, created_at, updated_at').eq('user_id', userId).returns<AmbitionRow[]>());
  const assumptions = unwrap('graphSync.assumptions', await supabase.from('ambition_assumptions').select('id, ambition_id, statement, status, challenged_by_development_id, challenged_at, challenge_reason, decided_at, created_at, updated_at').eq('user_id', userId).returns<AssumptionRow[]>());
  const signals = unwrap(
    'graphSync.signals',
    await supabase.from('assumption_signals').select('assumption_id, development_id, effect, reason, confidence, publisher_count, occurred_at')
      .eq('user_id', userId).order('occurred_at', { ascending: false }).limit(MAX_SIGNALS).returns<SignalRow[]>()
  );
  const actions = unwrap('graphSync.actions', await supabase.from('action_commitments').select('id, ambition_id, assumption_id, development_id, title, status, priority, due_at, review_at, created_at, expected_outcome, rationale, version, updated_at, resolved_at, idempotency_key, action_fingerprint, accepted_at, resolution_reason').eq('user_id', userId).returns<ActionRow[]>());
  // An action's triggering development is loaded even when it fell outside the signal window, so the link can be drawn.
  const devIds = [...new Set([...signals.map((s) => s.development_id), ...actions.flatMap((a) => (a.development_id ? [a.development_id] : []))])];
  const developments = devIds.length
    ? unwrap('graphSync.developments', await supabase.from('developments').select('id, story_id, headline, summary, occurred_at, evidence_strength, embedding').in('id', devIds).returns<DevelopmentRow[]>())
    : [];
  const storyIds = [...new Set(developments.map((d) => d.story_id))];
  const stories = storyIds.length ? unwrap('graphSync.stories', await supabase.from('stories').select('id, title, category').in('id', storyIds).returns<StoryRow[]>()) : [];
  const sources = devIds.length
    ? unwrap('graphSync.sources', await supabase.from('story_sources').select('development_id, url, publisher, published_at').in('development_id', devIds).returns<SourceRow[]>())
    : [];
  return { userId, name: user?.full_name?.trim() || 'You', ambitions, assumptions, signals, developments, stories, sources, actions };
}

export async function syncUserToGraph(userId: string, relate: RelateService = getRelate()): Promise<SyncSummary> {
  const summary = writeUserGraph(relate, await loadInput(userId));
  // Restored or newly mirrored assumptions and new articles get their factor links in the background; this never delays or fails the sync.
  if (env.FACTOR_EXTRACTION === 'on') {
    void backfillAssumptionFactors(relate, userId, undefined, defaultFactorDeps).catch(() => undefined);
    void backfillDevelopmentFactors(relate).catch(() => undefined);
  } else {
    void backfillAssumptionFactors(relate, userId).catch(() => undefined); // embedding links only: no model call
  }
  return summary;
}

// One sync at a time per user, and not more often than every 20 s: the explorer fires several graph requests at once.
const inFlight = new Map<string, Promise<unknown>>();
const lastSynced = new Map<string, number>();
const MIN_INTERVAL_MS = 20_000;

/** Brings the user's part of the graph up to date. force skips the throttle; the pipeline forces it after it has decided. */
export async function ensureUserSynced(userId: string, force = false): Promise<void> {
  const running = inFlight.get(userId);
  if (running) { await running; return; }
  if (!force && Date.now() - (lastSynced.get(userId) ?? 0) < MIN_INTERVAL_MS) return;
  const job = syncUserToGraph(userId).finally(() => { inFlight.delete(userId); lastSynced.set(userId, Date.now()); });
  inFlight.set(userId, job);
  await job;
}

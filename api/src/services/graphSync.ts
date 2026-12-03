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
 * The user's own plan (ambitions, assumptions, judgments, actions) is written to the graph directly and lives only there, so sync never
 * deletes or rebuilds it. What is left here is the Founder node and the factor links.
 */

export const liveFounderId = (userId: string) => `founder_${userId}`;
const hash = (s: string) => crypto.createHash('sha1').update(s).digest('hex').slice(0, 16);

// shortcut: newest 1000 judgments across all assumptions (the most one Supabase request returns); a long history on one assumption could still push the oldest out, so page or cap per assumption when users reach that.
const MAX_SOURCES_PER_DEVELOPMENT = 5;

export interface AssumptionRow {
  id: string; ambition_id: string; statement: string; status: string;
  challenged_by_development_id?: string | null; challenged_at?: string | null; challenge_reason?: string | null; decided_at?: string | null; created_at?: string; updated_at?: string;
}
interface SignalRow { assumption_id: string; development_id: string; effect: string; reason: string; confidence: number; publisher_count: number; occurred_at: string }
interface DevelopmentRow { id: string; story_id: string; headline: string; summary?: string | null; occurred_at: string | null; evidence_strength: string | null; embedding: string | number[] | null }
interface StoryRow { id: string; title: string; category: string | null }
interface SourceRow { development_id: string; url: string; publisher: string | null; published_at: string | null }

export interface SyncSummary { assumptions: number; developments: number; tests: number }

/** An action as Supabase stores it. Optional fields are only present when read from the backing table. */
export interface ActionRow {
  id: string; ambition_id: string; assumption_id: string | null; development_id: string | null; title: string; status: string; priority: string;
  due_at: string | null; review_at: string | null; created_at: string;
  expected_outcome?: string | null; rationale?: string | null; version?: number; updated_at?: string | null; resolved_at?: string | null;
  idempotency_key?: string | null; action_fingerprint?: string | null; accepted_at?: string | null; resolution_reason?: string | null;
}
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
  assumptions: AssumptionRow[];
  signals: SignalRow[];
  developments: DevelopmentRow[];
  stories: StoryRow[];
  sources: SourceRow[];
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
           x.decidedAt = $decided, x.createdAt = $created, x.updatedAt = $updated, x.ownerUserId = $owner, x.ambitionId = $aid, x.backing = 'synced'`,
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
  // A judgement can only point at a development that is in the graph: one passed in, or one the corpus already wrote.
  const ids = [...new Set(input.signals.map((x) => x.development_id))];
  const stored = ids.length ? relate.query<{ id: string }>('MATCH (d:Development) WHERE d.id IN $ids RETURN d.id AS id', { ids: ids.map((i) => `dev_${i}`) }) : [];
  const knownDevelopments = new Set([...input.developments.map((d) => d.id), ...stored.map((r) => String(r.id).replace(/^dev_/, ''))]);
  const tests = input.signals.filter((s) => knownAssumptions.has(s.assumption_id) && knownDevelopments.has(s.development_id));

  relate.transaction((tx) => {
    tx.query(
      `MERGE (f:Founder {id: $fid})
       SET f.ownerUserId = $userId, f.name = $name, f.industry = 'Your plan'`,
      { fid, userId: input.userId, name: input.name }
    );
    reconcileAssumptions(tx, input.assumptions, input.userId);
    for (const st of input.stories) {
      tx.query(`MERGE (st:Story {id: $id}) SET st.title = $title, st.category = $category`, {
        id: `story_${st.id}`, title: st.title, category: st.category ?? '',
      });
    }
    for (const d of input.developments) {
      const id = `dev_${d.id}`;
      tx.query(
        `MERGE (d:Development {id: $id})
         SET d.headline = $headline, d.summary = $summary, d.publishedAt = $at, d.evidenceTier = $tier`,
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
      tx.query(`MERGE (s:Source {id: $id}) SET s.publisher = $publisher, s.url = $url, s.publishedAt = $at`, {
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
    return null;
  });

  return { assumptions: input.assumptions.length, developments: input.developments.length, tests: tests.length };
}

async function loadInput(userId: string): Promise<SyncInput> {
  const user = unwrap('graphSync.user', await supabase.from('users').select('full_name').eq('id', userId).maybeSingle<{ full_name: string | null }>());
  // Assumptions, their judgements and decisions are written to the graph directly (assumptions.ts); there is nothing to mirror.
  const assumptions: AssumptionRow[] = [];
  const signals: SignalRow[] = [];
  // The news corpus is written into the graph at ingest (corpus.ts), so Development, Story and Source nodes already exist; only the user's own nodes and edges are mirrored here.
  const developments: DevelopmentRow[] = [];
  const stories: StoryRow[] = [];
  const sources: SourceRow[] = [];
  return { userId, name: user?.full_name?.trim() || 'You', assumptions, signals, developments, stories, sources };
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

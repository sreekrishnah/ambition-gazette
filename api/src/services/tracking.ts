import crypto from 'crypto';
import { getRelate, RelateService } from '../lib/relate';
import { liveFounderId } from './graphSync';

/**
 * What a person does to a story, kept in Relate as edges from the Founder:
 *
 *   (Founder)-[:TRACKS {trackedAt, lastSeenDevelopmentId, ambitionId}]->(Story)     a story they follow
 *   (Founder)-[:GAVE_FEEDBACK {type, reason, developmentId, expiresAt}]->(Story)     each feedback click, newest last
 */

export interface Tracked {
  id: string;
  storyId: string;
  trackedAt: string;
  lastSeenDevelopmentId: string | null;
  ambitionId: string | null;
}

export interface FeedbackEntry {
  id: string;
  storyId: string;
  developmentId: string | null;
  reportItemId: string | null;
  type: string;
  reason: string | null;
  expiresAt: string | null;
  createdAt: string;
}

const STORY = 'story_';
const strip = (id: string): string => (id.startsWith(STORY) ? id.slice(STORY.length) : id);
const some = (v: unknown): string | null => (typeof v === 'string' && v !== '' ? v : null);

const toTracked = (r: { sid: string; p: Record<string, unknown> }): Tracked => ({
  id: String(r.p.id),
  storyId: strip(r.sid),
  trackedAt: String(r.p.trackedAt ?? ''),
  lastSeenDevelopmentId: some(r.p.lastSeenDevelopmentId),
  ambitionId: some(r.p.ambitionId),
});

export function createTracking(relate: () => RelateService = getRelate) {
  const read = <T>(cypher: string, params: Record<string, unknown>): T[] => relate().query<T>(cypher, params as never);

  return {
    /** The stories this person follows, most recently followed first. */
    list(userId: string): Tracked[] {
      return read<{ sid: string; p: Record<string, unknown> }>(
        'MATCH (:Founder {id: $fid})-[t:TRACKS]->(s:Story) RETURN s.id AS sid, properties(t) AS p ORDER BY t.trackedAt DESC',
        { fid: liveFounderId(userId) },
      ).map(toTracked);
    },

    get(userId: string, storyId: string): Tracked | null {
      const row = read<{ sid: string; p: Record<string, unknown> }>(
        'MATCH (:Founder {id: $fid})-[t:TRACKS]->(s:Story {id: $sid}) RETURN s.id AS sid, properties(t) AS p',
        { fid: liveFounderId(userId), sid: `${STORY}${storyId}` },
      )[0];
      return row ? toTracked(row) : null;
    },

    ids(userId: string): Set<string> {
      return new Set(this.list(userId).map((t) => t.storyId));
    },

    /** Follows a story, or refreshes what the person has seen of one they already follow. */
    track(userId: string, storyId: string, patch: { ambitionId: string | null; lastSeenDevelopmentId: string | null }): void {
      const fid = liveFounderId(userId);
      const done = relate().transaction((tx) => {
        if (Number(tx.query('MATCH (s:Story {id: $sid}) RETURN count(s) AS n', { sid: `${STORY}${storyId}` }).rows[0]?.n ?? 0) === 0) return false;
        tx.query(`MERGE (f:Founder {id: $fid}) ON CREATE SET f.ownerUserId = $uid, f.name = 'You'`, { fid, uid: userId });
        const now = new Date().toISOString();
        tx.query(
          `MATCH (f:Founder {id: $fid}), (s:Story {id: $sid})
           MERGE (f)-[t:TRACKS]->(s)
           ON CREATE SET t.id = $id, t.trackedAt = $now
           SET t.lastSeenDevelopmentId = $seen, t.ambitionId = $amb, t.updatedAt = $now`,
          { fid, sid: `${STORY}${storyId}`, id: crypto.randomUUID(), now, seen: patch.lastSeenDevelopmentId ?? '', amb: patch.ambitionId ?? '' },
        );
        return true;
      });
      if (!done) throw new Error(`Cannot follow story ${storyId}: it is not in the graph`);
    },

    markSeen(userId: string, storyId: string, developmentId: string): void {
      relate().executeWrite(
        'MATCH (:Founder {id: $fid})-[t:TRACKS]->(:Story {id: $sid}) SET t.lastSeenDevelopmentId = $seen, t.updatedAt = $now',
        { fid: liveFounderId(userId), sid: `${STORY}${storyId}`, seen: developmentId, now: new Date().toISOString() } as never,
      );
    },

    untrack(userId: string, storyId: string): void {
      relate().executeWrite('MATCH (:Founder {id: $fid})-[t:TRACKS]->(:Story {id: $sid}) DELETE t', { fid: liveFounderId(userId), sid: `${STORY}${storyId}` } as never);
    },

    /** Records one feedback click about a story. */
    addFeedback(userId: string, entry: Omit<FeedbackEntry, 'id' | 'createdAt'>): void {
      const fid = liveFounderId(userId);
      const done = relate().transaction((tx) => {
        if (Number(tx.query('MATCH (s:Story {id: $sid}) RETURN count(s) AS n', { sid: `${STORY}${entry.storyId}` }).rows[0]?.n ?? 0) === 0) return false;
        tx.query(`MERGE (f:Founder {id: $fid}) ON CREATE SET f.ownerUserId = $uid, f.name = 'You'`, { fid, uid: userId });
        tx.query(
          `MATCH (f:Founder {id: $fid}), (s:Story {id: $sid})
           CREATE (f)-[:GAVE_FEEDBACK {id: $id, type: $type, reason: $reason, developmentId: $dev, reportItemId: $item, expiresAt: $expires, createdAt: $now}]->(s)`,
          {
            fid, sid: `${STORY}${entry.storyId}`, id: crypto.randomUUID(), type: entry.type, reason: entry.reason ?? '', dev: entry.developmentId ?? '',
            item: entry.reportItemId ?? '', expires: entry.expiresAt ?? '', now: new Date().toISOString(),
          },
        );
        return true;
      });
      if (!done) throw new Error(`Cannot record feedback: story ${entry.storyId} is not in the graph`);
    },

    /** This person's feedback since a time, newest first. */
    feedbackSince(userId: string, since: Date, limit: number): FeedbackEntry[] {
      return read<{ sid: string; p: Record<string, unknown> }>(
        `MATCH (:Founder {id: $fid})-[g:GAVE_FEEDBACK]->(s:Story) WHERE g.createdAt >= $since
         RETURN s.id AS sid, properties(g) AS p ORDER BY g.createdAt DESC LIMIT $limit`,
        { fid: liveFounderId(userId), since: since.toISOString(), limit },
      ).map((r) => ({
        id: String(r.p.id),
        storyId: strip(r.sid),
        developmentId: some(r.p.developmentId),
        reportItemId: some(r.p.reportItemId),
        type: String(r.p.type),
        reason: some(r.p.reason),
        expiresAt: some(r.p.expiresAt),
        createdAt: String(r.p.createdAt),
      }));
    },
  };
}

export type Tracking = ReturnType<typeof createTracking>;
export const tracking: Tracking = createTracking();

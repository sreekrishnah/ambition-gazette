import { Standing, StandingHit, THRESHOLDS } from '../domain/relevance';
import type { RelateService } from '../lib/relate';
import { liveFounderId } from './graphSync';

/**
 * The standing rules of the relevance ladder, decided inside the graph in one Cypher query:
 *
 *   (Founder)-[:REMEMBERS]->(Memory)      what they asked to follow or stop seeing (rank 1 temporary, rank 2 lasting)
 *   (Founder)-[:TRACKS]->(Story)          a story they follow
 *
 * A memory matches a development by story id, development id, source domain, a topic word in the text, or a vector-index similarity
 * (the caller passes the index hits). The query then resolves the ladder: an explicit rejection beats a follow of equal or lower rank.
 * TypeScript only words the explanation and applies the score formula (domain/relevance.ts).
 */

/** Rank of each memory type on the ladder, lower wins. Tracked entities rank 4 and are only a boost. */
const RANK = `CASE m.type WHEN 'temporary_suppression' THEN 1 WHEN 'temporary_interest' THEN 1 WHEN 'suppression' THEN 2 WHEN 'interest' THEN 2 ELSE 4 END`;

export interface StandingQuery {
  userId: string;
  storyId: string;
  developmentId: string;
  /** Lower-cased story title, text and entities. */
  haystack: string;
  publishers: string[];
  /** Memory similarities from the memory vector index (plain cosine), for topics that are meaning rather than an id. */
  similarities: Array<{ id: string; similarity: number }>;
  now: Date;
}

interface Row {
  hits: Array<{ id: string; topic: string; content: string; rule: number; suppress: boolean }>;
  supRule: number;
  folRule: number;
  tracked: number;
}

const NONE = 99;

export function readStanding(relate: RelateService, q: StandingQuery): Standing {
  const row = relate.query<Row>(
    `MATCH (:Founder {id: $fid})-[:REMEMBERS]->(m:Memory {status: 'active'})
     WHERE m.type IN ['temporary_suppression', 'temporary_interest', 'suppression', 'interest', 'tracked_entity']
       AND NOT (m.type = 'interest' AND m.source = 'inferred')
       AND (m.validUntil = '' OR m.validUntil > $now)
     WITH m, ${RANK} AS rule, coalesce(m.topic, '') AS topic
     WHERE CASE
         WHEN topic STARTS WITH 'story:' THEN topic = 'story:' + $sid
         WHEN topic STARTS WITH 'development:' THEN topic = 'development:' + $did
         WHEN topic STARTS WITH 'source:' THEN size($pubs) > 0 AND all(p IN $pubs WHERE toLower(p) = substring(topic, 7))
         ELSE (size(topic) >= $minLen AND $hay CONTAINS toLower(topic)) OR any(s IN $sims WHERE s.id = m.id AND s.similarity >= $minSim)
       END
     ORDER BY m.createdAt, m.id
     WITH collect({id: m.id, topic: topic, content: m.content, rule: rule, suppress: m.type IN ['temporary_suppression', 'suppression']}) AS hits
     WITH hits,
          reduce(a = ${NONE}, h IN hits | CASE WHEN h.suppress AND h.rule < a THEN h.rule ELSE a END) AS supRule,
          reduce(a = ${NONE}, h IN hits | CASE WHEN NOT h.suppress AND h.rule < 4 AND h.rule < a THEN h.rule ELSE a END) AS folRule
     OPTIONAL MATCH (:Founder {id: $fid})-[t:TRACKS]->(:Story {id: $storyNode})
     RETURN hits, supRule, folRule, count(t) AS tracked`,
    {
      fid: liveFounderId(q.userId),
      now: q.now.toISOString(),
      sid: q.storyId,
      did: q.developmentId,
      storyNode: `story_${q.storyId}`,
      pubs: q.publishers,
      hay: q.haystack,
      sims: q.similarities,
      minLen: THRESHOLDS.minSubstringLength,
      minSim: THRESHOLDS.memoryMatch,
    } as never,
  )[0];
  if (!row) return { hits: [], suppressedBy: null, followedBy: null, tracked: false };
  const hits: StandingHit[] = row.hits.map((h) => ({ id: h.id, topic: h.topic, content: h.content, rule: Number(h.rule), effect: h.suppress ? 'suppress' : 'boost' }));
  const sup = Number(row.supRule);
  const fol = Number(row.folRule);
  return {
    hits,
    suppressedBy: sup < NONE && (fol === NONE || sup <= fol) ? hits.find((h) => h.effect === 'suppress' && h.rule === sup) ?? null : null,
    followedBy: fol < NONE ? hits.find((h) => h.effect === 'boost' && h.rule < 4 && h.rule === fol) ?? null : null,
    tracked: Number(row.tracked) > 0,
  };
}

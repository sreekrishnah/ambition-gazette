import { GateRoute, Standing, StandingHit, THRESHOLDS } from '../domain/relevance';
import type { RelateService } from '../lib/relate';
import { AMBITION_INDEX, FACTOR_INDEX } from './graphRetrieval';
import { liveFounderId } from './graphSync';

/**
 * The relevance gate, decided inside the graph in ONE Cypher statement. Whether the model is asked at all is answered here:
 *
 *   development vector -> ambition index                       a close match to one of the person's active ambitions
 *   development vector -> factor index (cosine >= THRESHOLDS.pathFactorFloor) -> COVERS -> (Assumption) <-DEPENDS_ON- (Ambition) <-PURSUES- (Founder)
 *   (Founder)-[:REMEMBERS]->(Memory)      what they asked to follow or stop seeing (rank 1 temporary, rank 2 lasting)
 *   (Founder)-[:TRACKS]->(Story)          a story they follow
 *
 * The statement returns the ambitions the path reaches and the ones that are close, resolves the ladder (an explicit rejection beats a
 * follow of equal or lower rank) and names the route: 'suppressed', 'path', 'ambition', 'follow', 'tracked' or 'none'. The path wins
 * over a close match, so the ambition the model assesses is the one the graph reaches. TypeScript only words the explanation.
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

/** The graph's answer: the standing rules and route (see Standing) plus the ambitions a path reaches. */
export interface Gate extends Standing {
  /** The person's ambition node ids (prefixed amb_) the graph reaches from this development through an assumption. */
  reached: string[];
  /** Ambition node ids whose embedding is within THRESHOLDS.ambitionCandidate of this development. */
  close: string[];
}

interface Row {
  hits: Array<{ id: string; topic: string; content: string; rule: number; suppress: boolean }>;
  supRule: number;
  folRule: number;
  tracked: number;
  reached: string[];
  close: string[];
  route: GateRoute;
}

const NONE = 99;

const TOPIC = "coalesce(m.topic, '')";

export function readGate(relate: RelateService, q: StandingQuery): Gate {
  const vec = relate.query<{ e: unknown }>('MATCH (d:Development {id: $id}) RETURN d.embedding AS e', { id: `dev_${q.developmentId}` })[0]?.e;
  if (!vec) throw new Error(`Development "${q.developmentId}" has no embedding, so the graph cannot gate it.`);
  const ka = Math.max(1, Number(relate.query<{ n: number }>('MATCH (a:Ambition) RETURN count(a) AS n')[0]?.n ?? 1)); // the index is global, so ask for every ambition and filter to this person
  const row = relate.query<Row>(
    `CALL db.index.vector.queryNodes('${FACTOR_INDEX}', $k, $vec) YIELD node AS entry, score
     WHERE score >= $floor
     WITH collect({e: entry, s: score}) AS hits
     WITH [h IN hits WHERE h.s >= reduce(b = 0.0, x IN hits | CASE WHEN x.s > b THEN x.s ELSE b END) - $margin | h.e] AS entries
     UNWIND CASE WHEN size(entries) = 0 THEN [null] ELSE entries END AS entry
     OPTIONAL MATCH (entry)<-[:COVERS]-(:Assumption)<-[:DEPENDS_ON]-(a1:Ambition)<-[:PURSUES]-(:Founder {id: $fid})
     WITH collect(DISTINCT a1.id) AS reached
     CALL {
       CALL db.index.vector.queryNodes('${AMBITION_INDEX}', $ka, $vec) YIELD node AS am, score
       WHERE am.ownerUserId = $uid AND am.status = 'active' AND (am.expiresAt = '' OR am.expiresAt > $now) AND 2 * score - 1 >= $ambFloor
       RETURN collect(am.id) AS close
     }
     OPTIONAL MATCH (:Founder {id: $fid})-[:REMEMBERS]->(m:Memory {status: 'active'})
     WHERE m.type IN ['temporary_suppression', 'temporary_interest', 'suppression', 'interest', 'tracked_entity']
       AND NOT (m.type = 'interest' AND m.source = 'inferred')
       AND (m.validUntil = '' OR m.validUntil > $now)
       AND CASE
         WHEN ${TOPIC} STARTS WITH 'story:' THEN ${TOPIC} = 'story:' + $sid
         WHEN ${TOPIC} STARTS WITH 'development:' THEN ${TOPIC} = 'development:' + $did
         WHEN ${TOPIC} STARTS WITH 'source:' THEN size($pubs) > 0 AND all(p IN $pubs WHERE toLower(p) = substring(${TOPIC}, 7))
         ELSE (size(${TOPIC}) >= $minLen AND $hay CONTAINS toLower(${TOPIC})) OR any(s IN $sims WHERE s.id = m.id AND s.similarity >= $minSim)
       END
     WITH reached, close, m, ${RANK} AS rule ORDER BY m.createdAt, m.id
     WITH reached, close, collect(CASE WHEN m IS NULL THEN null ELSE {id: m.id, topic: ${TOPIC}, content: m.content, rule: rule, suppress: m.type IN ['temporary_suppression', 'suppression']} END) AS hits
     WITH reached, close, hits,
          reduce(a = ${NONE}, h IN hits | CASE WHEN h.suppress AND h.rule < a THEN h.rule ELSE a END) AS supRule,
          reduce(a = ${NONE}, h IN hits | CASE WHEN NOT h.suppress AND h.rule < 4 AND h.rule < a THEN h.rule ELSE a END) AS folRule
     OPTIONAL MATCH (:Founder {id: $fid})-[t:TRACKS]->(:Story {id: $storyNode})
     WITH reached, close, hits, supRule, folRule, count(t) AS tracked
     RETURN hits, supRule, folRule, tracked, reached, close,
            CASE WHEN supRule < ${NONE} AND (folRule = ${NONE} OR supRule <= folRule) THEN 'suppressed'
                 WHEN size(reached) > 0 THEN 'path'
                 WHEN size(close) > 0 THEN 'ambition'
                 WHEN folRule < ${NONE} THEN 'follow'
                 WHEN tracked > 0 THEN 'tracked'
                 ELSE 'none' END AS route`,
    {
      vec: vec as never,
      k: 3,
      ka,
      uid: q.userId,
      ambFloor: THRESHOLDS.ambitionCandidate,
      floor: THRESHOLDS.pathFactorFloor,
      margin: 0.03,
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
  if (!row) return { hits: [], suppressedBy: null, followedBy: null, tracked: false, reached: [], close: [], route: 'none' };
  const hits: StandingHit[] = row.hits.map((h) => ({ id: h.id, topic: h.topic, content: h.content, rule: Number(h.rule), effect: h.suppress ? 'suppress' : 'boost' }));
  const sup = Number(row.supRule);
  const fol = Number(row.folRule);
  return {
    hits,
    suppressedBy: sup < NONE && (fol === NONE || sup <= fol) ? hits.find((h) => h.effect === 'suppress' && h.rule === sup) ?? null : null,
    followedBy: fol < NONE ? hits.find((h) => h.effect === 'boost' && h.rule < 4 && h.rule === fol) ?? null : null,
    tracked: Number(row.tracked) > 0,
    reached: row.reached,
    close: row.close,
    route: row.route,
  };
}

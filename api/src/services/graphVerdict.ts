import { getRelate, RelateService } from '../lib/relate';
import { MIN_SUPPORT_WEIGHT, type Verdict } from './beliefLedger';

/**
 * The assumption verdict computed inside Relate with one Cypher aggregation: no model, no JS rule. Same rule as `verdictOf`:
 * outlet-weighted challenge vs support, "insufficient" below MIN_SUPPORT_WEIGHT with no challenge.
 *
 * shortcut: counts each tested development as its own event. The JS ledger also merges near-duplicate articles (vector single-link
 * clustering), which Cypher cannot express; the two agree whenever no echoes exist, and `graph-verdict` prints where they differ.
 * Upgrade by storing the echo group on the Development at write time.
 */
export function verdictsInGraph(founderId: string, relate: RelateService = getRelate(), asOf?: string): Map<string, Verdict> {
  const rows = relate.query<{ id: string; verdict: Verdict }>(
    `MATCH (:Founder {id: $fid})-[:PURSUES]->(:Ambition)-[:DEPENDS_ON]->(s:Assumption)
     OPTIONAL MATCH (s)<-[t:TESTS]-(d:Development)
       WHERE t.effect IN ['challenges', 'supports'] AND ($asOf = '' OR substring(d.publishedAt, 0, 10) <= $asOf)
     OPTIONAL MATCH (d)-[:CITED_BY]->(src:Source)
     WITH s, d, t, count(DISTINCT src.publisher) AS outlets
     WITH s,
       sum(CASE WHEN t.effect = 'challenges' THEN CASE WHEN outlets > 1 THEN outlets ELSE 1 END ELSE 0 END) AS c,
       sum(CASE WHEN t.effect = 'supports' THEN CASE WHEN outlets > 1 THEN outlets ELSE 1 END ELSE 0 END) AS sup
     RETURN s.id AS id,
       CASE WHEN c = 0 AND sup = 0 THEN 'untested'
            WHEN c = 0 AND sup < ${MIN_SUPPORT_WEIGHT} THEN 'insufficient'
            WHEN c > sup THEN 'under_pressure'
            WHEN sup > c THEN 'holding'
            ELSE 'mixed' END AS verdict
     ORDER BY id`, { fid: founderId, asOf: asOf ?? '' });
  return new Map(rows.map((r) => [r.id, r.verdict]));
}

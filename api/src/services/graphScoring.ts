import { ATTENTION_THRESHOLDS } from '../domain/attention';
import type { ScoreArgs, Scored } from '../domain/relevance';
import { THRESHOLDS } from '../domain/relevance';
import type { RelateService } from '../lib/relate';

/**
 * The numbers behind "show it, and how loudly", computed inside Relate in one Cypher statement over the nodes themselves:
 * the ambition's priority rank (Ambition.priorityRank), the development's age (Development.occurredAt), the model's confidence
 * and relation, and what the graph already said (a follow, a tracked story). It returns whether the model's link is accepted
 * (relation, confidence >= 0.5, a stated reason), whether its claim about an assumption counts (direct and confidence >= 0.6),
 * the score (link 0.5 + 0.4 x confidence x priority weight, +0.05 for a follow, tracked stories 0.8, +0.04 for a location match,
 * times recency 1 / 0.92 / 0.8 / 0.65 at 2 / 7 / 30 days) and the attention level. TypeScript only assembles the decision and
 * words the explanation (domain/relevance.ts).
 */

/** Runs the scoring statement in Relate. The thresholds are the constants the rest of the code imports, so there is one copy. */
export function scoreInGraph(relate: RelateService, a: ScoreArgs): Scored {
  const row = relate.query<{ linked: boolean; impactCounts: boolean; score: number | null; topRule: number | null; attention: string | null }>(
    `MATCH (d:Development {id: $did})
     OPTIONAL MATCH (m:Ambition {id: $aid})
     WITH d, m,
          (m IS NOT NULL AND $relation <> 'none' AND $conf >= ${THRESHOLDS.ambitionConfidenceMin} AND $hasReason) AS linked,
          ($relation = 'direct' AND $conf >= ${ATTENTION_THRESHOLDS.challengeConfidence} AND $effect <> 'none') AS impactCounts
     WITH d, linked, impactCounts,
          CASE WHEN linked THEN 0.5 + 0.4 * $conf * CASE m.priorityRank WHEN 1 THEN 1.0 WHEN 2 THEN 0.92 ELSE 0.84 END
                              + CASE WHEN $followRule > 0 THEN 0.05 ELSE 0.0 END END AS link
     WITH d, linked, impactCounts, link,
          CASE WHEN link IS NOT NULL THEN CASE WHEN $followRule > 0 THEN $followRule ELSE 3 END WHEN $tracked THEN 4 END AS topRule,
          CASE WHEN link IS NULL AND NOT $tracked THEN null
               WHEN link IS NULL THEN 0.8
               WHEN $tracked AND 0.8 > link THEN 0.8
               ELSE link END AS base,
          datetime($now).epochMillis - datetime(d.occurredAt).epochMillis AS ageMs
     WITH linked, impactCounts, topRule,
          CASE WHEN base IS NULL THEN null ELSE (base + CASE WHEN $loc THEN 0.04 ELSE 0.0 END)
               * CASE WHEN ageMs < 172800000 THEN 1.0 WHEN ageMs < 604800000 THEN 0.92 WHEN ageMs < 2592000000 THEN 0.8 ELSE 0.65 END END AS raw
     WITH linked, impactCounts, topRule, raw AS score
     RETURN linked, impactCounts, score, topRule,
            CASE WHEN score IS NULL THEN null
                 WHEN impactCounts AND $effect = 'challenges' THEN 'act'
                 WHEN impactCounts AND $effect = 'opportunity' THEN 'know'
                 WHEN topRule IN [1, 2, 4] THEN 'know'
                 WHEN topRule = 3 AND score >= ${ATTENTION_THRESHOLDS.knowScore} THEN 'know'
                 ELSE 'fyi' END AS attention`,
    {
      did: a.developmentId.startsWith('dev_') ? a.developmentId : `dev_${a.developmentId}`,
      aid: a.ambitionId,
      relation: a.relation,
      conf: a.confidence,
      hasReason: a.hasReason,
      effect: a.impactEffect,
      followRule: a.followRule,
      tracked: a.tracked,
      loc: a.atLocation,
      now: a.now.toISOString(),
    } as never,
  )[0];
  if (!row) throw new Error(`Development "${a.developmentId}" is not in the graph, so it cannot be scored.`);
  return { linked: Boolean(row.linked), impactCounts: Boolean(row.impactCounts), score: row.score === null ? null : Number(row.score), topRule: row.topRule === null ? null : Number(row.topRule), attention: row.attention as Scored['attention'] };
}

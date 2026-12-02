import { embedText } from '../lib/gemini';
import { createLogger } from '../lib/logger';
import type { RelateService } from '../lib/relate';
import { extractAndResolve, type FactorDeps } from './factorExtraction';
import { DEFAULT_FLOOR, rankFactors } from './graphRetrieval';

const log = createLogger('assumption-factors');

/** At most this many factors per assumption, and none further than `MARGIN` below the best match: embedding scores cluster high, so a cutoff alone admits noise. */
const MAX_FACTORS = 2;
const MARGIN = 0.03;

type Embed = (text: string) => Promise<number[]>;
const embedStatement: Embed = (text) => embedText(text, 'query');

/**
 * Links a real assumption to the market factors it depends on (Assumption -COVERS-> MarketFactor), by embedding its statement and ranking
 * the factors in the vector index. This is what lets a real development reach a real assumption through factors, not only through a direct judgment.
 * With `factorDeps` the model also names the factors the statement rests on (new ones become nodes, see factorExtraction.ts); without it only the
 * embedding links are written. A failed extraction keeps the embedding links but leaves the assumption unmarked, so the next run retries it.
 * Replaces the assumption's earlier links (its wording may have changed). Returns how many links were written; 0 when nothing is similar enough.
 */
export async function linkAssumptionFactors(relate: RelateService, assumptionId: string, statement: string, embed: Embed = embedStatement, factorDeps?: FactorDeps): Promise<number> {
  const all = rankFactors(relate, await embed(statement));
  const ranked = all.filter((f) => f.score >= DEFAULT_FLOOR.query);
  const best = ranked[0]?.score ?? 0;
  const chosen = ranked.filter((f) => f.score >= best - MARGIN).slice(0, MAX_FACTORS);
  let named: Array<{ id: string; mechanism: string }> = [];
  let extractionFailed = false;
  if (factorDeps) {
    try {
      named = await extractAndResolve(relate, 'assumption', statement, factorDeps);
    } catch (err) {
      extractionFailed = true;
      log.warn('could not extract factors for assumption', { assumptionId, err });
    }
  }
  const similarity = new Map(all.map((f) => [f.id, f.score]));
  relate.transaction((tx) => {
    tx.query('MATCH (:Assumption {id: $id})-[c:COVERS]->(:MarketFactor) DELETE c', { id: assumptionId });
    for (const f of chosen) {
      tx.query('MATCH (x:Assumption {id: $id}), (m:MarketFactor {id: $f}) MERGE (x)-[c:COVERS]->(m) SET c.similarity = $s, c.source = $src', { id: assumptionId, f: f.id, s: f.score, src: 'embedding' });
    }
    for (const f of named) {
      tx.query(
        `MATCH (x:Assumption {id: $id}), (m:MarketFactor {id: $f}) MERGE (x)-[c:COVERS]->(m)
         ON CREATE SET c.source = 'llm', c.similarity = $s ON MATCH SET c.source = 'embedding+llm'
         SET c.mechanism = $mechanism`,
        { id: assumptionId, f: f.id, s: similarity.get(f.id) ?? 0, mechanism: f.mechanism }
      );
    }
    if (!extractionFailed) tx.query('MATCH (x:Assumption {id: $id}) SET x.factorsLinkedAt = $now', { id: assumptionId, now: new Date().toISOString() });
    return null;
  });
  return new Set([...chosen.map((f) => f.id), ...named.map((f) => f.id)]).size;
}

/**
 * Links every real assumption that has never been linked (new, or restored after the store was wiped). A failure for one is logged and
 * retried on the next run; it never blocks the caller. Needs the embedding model, so it is meant to run in the background.
 */
export async function backfillAssumptionFactors(relate: RelateService, userId?: string, embed: Embed = embedStatement, factorDeps?: FactorDeps): Promise<number> {
  const rows = relate.query<{ id: string; statement: string }>(
    `MATCH (x:Assumption) WHERE x.factorsLinkedAt IS NULL ${userId ? 'AND x.ownerUserId = $uid' : ''} RETURN x.id AS id, x.statement AS statement`,
    userId ? { uid: userId } : undefined
  );
  let linked = 0;
  for (const r of rows) {
    try {
      linked += await linkAssumptionFactors(relate, r.id, r.statement, embed, factorDeps);
    } catch (err) {
      log.warn('could not link assumption to factors', { assumptionId: r.id, err });
    }
  }
  return linked;
}

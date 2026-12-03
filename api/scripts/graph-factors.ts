/**
 * Makes the committed store's real plan and real articles part of the multi-hop path: seeds the cross-sector market factors, embeds the ones that
 * lack a vector, links every real assumption to the factors it depends on (Assumption -COVERS-> MarketFactor) and has the model name the factors
 * each real article affects (Development -AFFECTS-> MarketFactor). Needs GEMINI_API_KEY. Writes graph-store/.
 *   npm run graph:factors            only what is not yet linked
 *   npm run graph:factors -- --redo  re-extract for every real assumption (articles are never redone)
 */
import './graphStore';
import { closeRelate, getRelate } from '../src/lib/relate';
import { backfillAssumptionFactors } from '../src/services/assumptionFactors';
import { backfillDevelopmentFactors, defaultFactorDeps } from '../src/services/factorExtraction';
import { bootstrapGraph } from '../src/services/graphEmbed';

const remaining = (relate = getRelate()) =>
  Number(relate.query<{ n: number }>("MATCH (d:Development) WHERE d.factorsExtractedAt IS NULL AND d.headline IS NOT NULL AND d.headline <> '' RETURN count(d) AS n")[0].n);

async function main() {
  const relate = getRelate();
  await bootstrapGraph(relate);
  if (process.argv.includes('--redo')) relate.executeWrite('MATCH (x:Assumption) SET x.factorsLinkedAt = null');
  const linked = await backfillAssumptionFactors(relate, undefined, undefined, defaultFactorDeps);
  console.log(`Factor links written for real assumptions: ${linked}`);
  for (let left = remaining(); left > 0; ) {
    await backfillDevelopmentFactors(relate);
    const now = remaining();
    if (now >= left) break; // no progress: the model failed for the rest; they are retried on the next run
    left = now;
  }
  console.log(`Articles still without extracted factors: ${remaining()}`);
  for (const r of relate.query<{ s: string; f: string; sim: number; src: string }>(
    'MATCH (x:Assumption)-[c:COVERS]->(m:MarketFactor) RETURN x.statement AS s, m.name AS f, c.similarity AS sim, c.source AS src ORDER BY s, sim DESC'
  )) console.log(`  ${r.s.slice(0, 70)}  ->  ${r.f}  (${r.src}, ${Number(r.sim).toFixed(3)})`);
  for (const r of relate.query<{ h: string; f: string }>(
    "MATCH (d:Development)-[a:AFFECTS]->(m:MarketFactor) WHERE a.source = 'llm' RETURN d.headline AS h, m.name AS f ORDER BY h"
  )) console.log(`  ${r.h.slice(0, 70)}  ~>  ${r.f}`);
  closeRelate();
}

main().catch((err) => { console.error(err); process.exit(1); });

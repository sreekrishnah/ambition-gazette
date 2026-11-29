import type { RelateService } from '../lib/relate';
import { embedTexts } from '../lib/gemini';
import { seedRealityGraph } from './realityGraph';
import { seedGeneralFactors } from './marketFactors';
import { embeddingText, ensureGraphSchema, setEmbedding } from './graphRetrieval';

/**
 * Embeds market factors and synthetic developments that have no vector yet. Real developments are not embedded here:
 * their vectors already exist in Supabase and graphSync copies them. Needs GEMINI_API_KEY.
 */
export async function embedMissingNodes(relate: RelateService): Promise<{ factors: number; developments: number }> {
  const factors = relate.query<{ id: string; name: string; category: string }>(
    'MATCH (m:MarketFactor) WHERE m.embedding IS NULL RETURN m.id AS id, m.name AS name, m.category AS category ORDER BY id'
  );
  const devs = relate.query<{ id: string; headline: string }>(
    'MATCH (d:Development) WHERE d.embedding IS NULL AND d.isSynthetic = true RETURN d.id AS id, d.headline AS headline ORDER BY id'
  );
  // Developments are embedded from the headline only: the curated AFFECTS mechanism would leak the answer into the similarity test.
  const factorVecs = await embedTexts(factors.map(embeddingText), 'document');
  const devVecs = await embedTexts(devs.map((d) => embeddingText({ headline: d.headline })), 'document');
  factors.forEach((f, i) => setEmbedding(relate, 'MarketFactor', f.id, factorVecs[i]));
  devs.forEach((d, i) => setEmbedding(relate, 'Development', d.id, devVecs[i]));
  return { factors: factors.length, developments: devs.length };
}

/**
 * Makes a fresh or older runtime store usable: schema first, sample events when the graph is empty, then vectors.
 * Without this the explorer returned 404 on a new deployment until someone ran "npm run seed:graph" by hand.
 */
export async function bootstrapGraph(relate: RelateService): Promise<{ seeded: boolean; embedded: { factors: number; developments: number } | null }> {
  const factorCount = Number(relate.query<{ n: number }>('MATCH (m:MarketFactor) RETURN count(m) AS n')[0]?.n ?? 0);
  const seeded = factorCount === 0;
  if (seeded) await seedRealityGraph(relate);
  else ensureGraphSchema(relate);
  seedGeneralFactors(relate); // the cross-sector layer real plans connect to; idempotent
  let embedded: { factors: number; developments: number } | null = null;
  try {
    embedded = await embedMissingNodes(relate);
  } catch {
    // Without a working embedding key the graph still serves everything except similarity search.
  }
  return { seeded, embedded };
}

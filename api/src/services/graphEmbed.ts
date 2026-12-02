import type { RelateService } from '../lib/relate';
import { embedTexts } from '../lib/gemini';
import { seedGeneralFactors } from './marketFactors';
import { embeddingText, ensureGraphSchema, setEmbedding } from './graphRetrieval';

/**
 * Embeds market factors that have no vector yet. Developments are not embedded here: their vectors already exist in Supabase
 * and graphSync copies them. Needs GEMINI_API_KEY.
 */
export async function embedMissingNodes(relate: RelateService): Promise<{ factors: number }> {
  const factors = relate.query<{ id: string; name: string; category: string }>(
    'MATCH (m:MarketFactor) WHERE m.embedding IS NULL RETURN m.id AS id, m.name AS name, m.category AS category ORDER BY id'
  );
  const vecs = await embedTexts(factors.map(embeddingText), 'document');
  factors.forEach((f, i) => setEmbedding(relate, 'MarketFactor', f.id, vecs[i]));
  return { factors: factors.length };
}

/**
 * Makes a fresh or older runtime store usable: schema, the curated market factors, then their vectors. No events or plans are
 * invented: everything else arrives from real users and real news through graphSync.
 */
export async function bootstrapGraph(relate: RelateService): Promise<{ embedded: { factors: number } | null }> {
  ensureGraphSchema(relate);
  seedGeneralFactors(relate); // the cross-sector layer real plans connect to; idempotent
  let embedded: { factors: number } | null = null;
  try {
    embedded = await embedMissingNodes(relate);
  } catch {
    // Without a working embedding key the graph still serves everything except similarity search.
  }
  return { embedded };
}

/**
 * Who is exposed? Hybrid retrieval on the Relate store from the command line.
 *   npm run graph:ask -- --dev dev_fx_foundry_packaging_halt           (no API key needed)
 *   npm run graph:ask -- "Port strike halts container shipping from Asia"  (needs GEMINI_API_KEY to embed the text)
 */
import fs from 'fs';
import path from 'path';
import { useScratchCopy } from './graphStore';
import { closeRelate, getRelate } from '../src/lib/relate';
import { getDevelopmentById } from '../src/services/realityGraph';
import { findExposure } from '../src/services/graphRetrieval';

async function main() {
  useScratchCopy();
  const args = process.argv.slice(2);
  const devIdx = args.indexOf('--dev');
  const founderIdx = args.indexOf('--founder');
  const developmentId = devIdx >= 0 ? args[devIdx + 1] : undefined;
  const founderId = founderIdx >= 0 ? args[founderIdx + 1] : undefined;
  const valueIdx = new Set([devIdx, founderIdx].filter((i) => i >= 0).map((i) => i + 1));
  const text = args.filter((a, i) => !a.startsWith('--') && !valueIdx.has(i)).join(' ').trim();
  if (!developmentId && !text) {
    console.error('Usage: graph:ask -- --dev <developmentId> | "free text" [--founder <founderId>]');
    process.exit(2);
  }

  let vector: number[] | undefined;
  if (developmentId && !getDevelopmentById(developmentId)) {
    const known = getRelate().query<{ id: string }>('MATCH (d:Development) RETURN d.id AS id ORDER BY id').map((r) => r.id);
    console.error(`Unknown development "${developmentId}". Sample developments: ${known.join(', ')}`);
    process.exit(1);
  }
  if (!developmentId) {
    if (!process.env.GEMINI_API_KEY && !fs.existsSync(path.resolve(__dirname, '../.env'))) {
      console.error('Free-text search needs GEMINI_API_KEY to embed the text: copy api/.env.example to api/.env and set it. Searching a stored development (--dev <id>) needs no key.');
      process.exit(1);
    }
    const { embedText } = await import('../src/lib/gemini');
    vector = await embedText(text, 'query');
  }
  const rows = findExposure(getRelate(), { developmentId, vector, founderId, k: 3, maxHops: 2 });
  if (rows.length === 0) console.log('Nothing in the graph is exposed to this.');
  else console.table(rows.map((r) => ({
    founder: r.founderName, ambition: r.ambitionTitle.slice(0, 40), assumption: r.assumption.slice(0, 50),
    via: r.entryFactor.slice(0, 36), hops: r.hops, similarity: +r.similarity.toFixed(3), strength: +r.strength.toFixed(3), curatedEdge: r.curated,
  })));
  closeRelate();
}

main().catch((err) => { console.error(err instanceof Error ? err.message : err); process.exit(1); });

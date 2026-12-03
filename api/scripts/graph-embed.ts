/**
 * Prepares the committed Relate store (graph-store/): schema, curated market factors, and their vectors with the
 * configured Gemini embedding model. Needs GEMINI_API_KEY. Run once; the vectors live in the graph, so judges can query without a key.
 */
import './graphStore';
import { closeRelate, getRelate } from '../src/lib/relate';
import { bootstrapGraph } from '../src/services/graphEmbed';
import { embedMissingNodes } from '../src/services/graphEmbed';

async function main() {
  const relate = getRelate();
  await bootstrapGraph(relate);
  // bootstrapGraph swallows embedding errors so the app keeps running; a script must not.
  const embedded = await embedMissingNodes(relate);
  console.log(`Embedded ${embedded.factors} market factors still missing vectors in ${relate.getUri()}`);
  closeRelate();
}

main().catch((err) => { console.error(err); process.exit(1); });

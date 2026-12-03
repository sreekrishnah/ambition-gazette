/**
 * Belief ledger from the command line, on the committed real-news store. No API key needed.
 *   npm run graph:ledger
 */
import { useScratchCopy } from './graphStore';
import { closeRelate, getRelate } from '../src/lib/relate';
import { readLedger } from '../src/services/beliefLedger';

useScratchCopy();
const relate = getRelate();
const founders = relate.query<{ id: string }>('MATCH (f:Founder) RETURN f.id AS id ORDER BY id');
for (const f of founders) {
  for (const a of readLedger(f.id, relate)) {
    console.log(`\n[${a.verdict}] ${a.statement}\n  ${a.headline}`);
    for (const e of a.events) console.log(`  - ${e.firstReported.slice(0, 10)} ${e.effect.toUpperCase()}: ${e.headline}\n      ${e.articles} article(s), ${e.outlets.length} outlet(s)${e.disputed ? ', DISPUTED' : ''}`);
  }
}
closeRelate();

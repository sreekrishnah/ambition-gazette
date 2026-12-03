/**
 * The verdict computed in Relate (Cypher, no model) against the JS ledger, on the committed graph store (read through a scratch copy).
 *   npm run graph:verdict
 * Prints every assumption where they differ, and why that can happen (echo merging). Exit 1 on a difference with no echoes involved.
 */
import { useScratchCopy } from './graphStore';
import { closeRelate, getRelate } from '../src/lib/relate';
import { readLedger } from '../src/services/beliefLedger';
import { verdictsInGraph } from '../src/services/graphVerdict';

useScratchCopy();
const relate = getRelate();
let total = 0, same = 0, bad = 0;
for (const f of relate.query<{ id: string }>('MATCH (f:Founder) RETURN f.id AS id ORDER BY id')) {
  const cypher = verdictsInGraph(f.id, relate);
  for (const a of readLedger(f.id, relate)) {
    total++;
    const c = cypher.get(a.id);
    if (c === a.verdict) { same++; continue; }
    const echoed = a.events.some((e) => e.articles > 1);
    if (!echoed) bad++;
    console.log(`DIFF ${a.id}: js=${a.verdict} cypher=${c} ${echoed ? '(echo-merged events: expected)' : '(NO ECHOES: BUG)'}`);
  }
}
console.log(`${same}/${total} assumptions agree; ${bad} unexplained differences.`);
closeRelate();
if (bad) process.exit(1);

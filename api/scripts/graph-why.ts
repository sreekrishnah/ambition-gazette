/**
 * "Which evidence led to this action?" answered by a graph traversal on the committed real-news store. No API key needed.
 *   npm run graph:why
 */
import { useScratchCopy } from './graphStore';
import { closeRelate, getRelate } from '../src/lib/relate';
import { actionProvenance, unaddressedPressure } from '../src/services/graphActions';

useScratchCopy();
const relate = getRelate();
for (const f of relate.query<{ id: string }>('MATCH (f:Founder) RETURN f.id AS id ORDER BY id')) {
  const actions = actionProvenance(relate, f.id);
  if (actions.length === 0) console.log('No actions in the store yet. Run: npm run graph:advise -- --save');
  for (const a of actions) {
    console.log(`\n[${a.status}, ${a.priority}] ${a.title}\n  addresses: ${a.assumption ?? '(none)'}`);
    for (const e of a.evidence) console.log(`  ${e.triggering ? 'PROMPTED BY' : e.effect.toUpperCase().padEnd(11)} ${e.headline}\n      ${e.outlets.map((o) => o.publisher).join(', ') || 'no source recorded'} (confidence ${e.confidence})`);
  }
  const gaps = unaddressedPressure(relate, f.id);
  console.log(`\nChallenged assumptions with no open action: ${gaps.length ? gaps.map((g) => g.statement).join('; ') : 'none'}`);
}
closeRelate();

/**
 * Deterministic replay: flip one outcome on a real assumption and see what moves. No model call, no API key.
 *   npm run replay -- --outcome completed --result "Both installers will pass the charge on"
 *   --outcome completed|blocked|dismissed (default completed), --result "text" (the person's own words)
 * Takes the first assumption of the committed graph-store that has evidence events (read through a scratch copy; the store is never written),
 * adds one finished action to it, and prints the evidence key before and after, whether the same suggestion would be served again, and the
 * exact outcomes section the advisor model would receive.
 */
import { useScratchCopy } from './graphStore';
import { closeRelate, getRelate } from '../src/lib/relate';
import { outcomesPromptSection } from '../src/ai/tasks';
import { evidenceKey, type Outcome } from '../src/services/actionLoop';
import { readLedger } from '../src/services/beliefLedger';

const STATUSES = ['completed', 'blocked', 'dismissed'] as const;
const arg = (name: string) => { const i = process.argv.indexOf(`--${name}`); return i > 0 ? process.argv[i + 1] : undefined; };
const status = (arg('outcome') ?? 'completed') as (typeof STATUSES)[number];
if (!STATUSES.includes(status)) { console.error(`--outcome must be one of ${STATUSES.join(', ')}`); process.exit(1); }
const text = arg('result') ?? 'I checked with two people in the field and learned the effect is smaller than the headline suggests.';

useScratchCopy();
const relate = getRelate();
const founder = relate.query<{ id: string }>('MATCH (f:Founder) RETURN f.id AS id ORDER BY id')[0];
const a = founder && readLedger(founder.id, relate).find((x) => x.events.length > 0);
if (!a) { console.error('No assumption with evidence events in the graph store.'); process.exit(1); }

const outcome: Outcome = {
  id: 'replay-outcome', at: new Date().toISOString(), status,
  title: 'Check this assumption with two people who know the field',
  result: status === 'blocked' ? null : text,
  blocker: status === 'blocked' ? text : null,
  expected: 'Know whether the margin survives', expectation: status === 'completed' ? 'not_met' : null,
};
const before = evidenceKey(a);
const after = evidenceKey(a, [outcome]);

console.log(`Assumption: ${a.statement}`);
console.log(`Verdict: ${a.verdict}, ${a.events.length} independent event(s)`);
console.log(`Flipped: one ${status} action with "${text}"`);
console.log(`Evidence key before: ${before}`);
console.log(`Evidence key after:  ${after}`);
console.log(`Same suggestion served again: ${before === after ? 'YES (bug)' : 'no, the model is asked again'}`);
console.log('--- Outcomes section the model would receive ---');
console.log(outcomesPromptSection([outcome]));
closeRelate();
if (before === after) process.exit(1);

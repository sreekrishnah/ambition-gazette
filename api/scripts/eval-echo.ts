/**
 * Echo-merge precision/recall on the committed real-news store, swept over thresholds. No API key needed.
 *   npm run eval:echo
 * Labels are author-made (eval/echo-labels.json): read its note before quoting a number.
 */
import fs from 'fs';
import path from 'path';
import { useScratchCopy } from './graphStore';
import { closeRelate, getRelate } from '../src/lib/relate';
import { DEVELOPMENT_INDEX } from '../src/services/graphRetrieval';
import { ECHO_THRESHOLD } from '../src/services/beliefLedger';

useScratchCopy();
const relate = getRelate();
const labels = JSON.parse(fs.readFileSync(path.resolve(__dirname, '../eval/echo-labels.json'), 'utf8')) as { events: string[][] };
const eventOf = new Map<string, number>();
labels.events.forEach((g, i) => g.forEach((id) => eventOf.set(id, i)));
const same = (a: string, b: string) => eventOf.has(a) && eventOf.get(a) === eventOf.get(b);

const devs = relate.query<{ id: string; e: unknown }>('MATCH (d:Development) RETURN d.id AS id, d.embedding AS e ORDER BY id');
const sims = new Map<string, number>();
for (const d of devs) {
  const near = relate.query<{ id: string; score: number }>(
    `CALL db.index.vector.queryNodes('${DEVELOPMENT_INDEX}', ${devs.length + 50}, $v) YIELD node, score WHERE node.id <> $id RETURN node.id AS id, score`, { v: d.e as never, id: d.id });
  for (const n of near) sims.set([d.id, n.id].sort().join('|'), Number(n.score));
}
const rows = [...sims.entries()].map(([k, s]) => ({ s, same: same(...(k.split('|') as [string, string])) }));
const pos = rows.filter((r) => r.same), neg = rows.filter((r) => !r.same);
console.log(`${rows.length} article pairs: ${pos.length} same-event, ${neg.length} different-event`);
console.log(`weakest same-event pair ${Math.min(...pos.map((r) => r.s)).toFixed(3)}, strongest different-event pair ${Math.max(...neg.map((r) => r.s)).toFixed(3)}`);
for (const t of [0.88, 0.9, 0.92, 0.93, ECHO_THRESHOLD, 0.95, 0.96, 0.97]) {
  const tp = pos.filter((r) => r.s >= t).length, fp = neg.filter((r) => r.s >= t).length;
  console.log(`threshold ${t.toFixed(2)}${t === ECHO_THRESHOLD ? ' (used)' : '       '}  precision ${tp + fp ? ((tp / (tp + fp)) * 100).toFixed(0) : 'n/a'}%  recall ${((tp / pos.length) * 100).toFixed(0)}%  (TP ${tp}, FP ${fp}, FN ${pos.length - tp})`);
}
closeRelate();

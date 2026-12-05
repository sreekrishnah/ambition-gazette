// Does multi-hop reach find events the ambition match misses? Read-only.
//   npm run eval:reach -- pack [store]   writes eval/reach-pack.csv: events a 2-3 hop path reaches that the ambition vector does not, with the chain, for a person to label.
//   npm run eval:reach -- score          reads the filled-in eval/reach-pack.csv (column "relevant": y/n) and prints precision.
// Counts nothing as a win until a person has labelled the pack. Env: BRIEFING_WINDOW_DAYS (default 20), RELATE_DATABASE_PATH.
import dotenv from 'dotenv';
import fs from 'node:fs';
import { initRelate } from '../src/lib/relate';
import { corpus } from '../src/services/corpus';
import { findExposure } from '../src/services/graphRetrieval';
import { readGate } from '../src/services/relevanceGraph';
import { parseCsv, toCsv } from './csv';

dotenv.config();

const PACK = 'eval/reach-pack.csv';
const HEADER = ['person', 'headline', 'chain', 'hops', 'strength', 'other_plans_on_same_assumption_factor', 'relevant'];

function pack(): void {
  const relate = initRelate({ dbPath: process.argv[3] ?? process.env.RELATE_DATABASE_PATH ?? 'data/reality' });
  const people = relate.query<{ userId: string; name: string }>(`MATCH (f:Founder) WHERE f.ownerUserId <> '' AND f.id STARTS WITH 'founder_' RETURN f.ownerUserId AS userId, f.name AS name ORDER BY f.name`);
  const days = Number(process.env.BRIEFING_WINDOW_DAYS) || 20;
  const devs = corpus.developments({ since: new Date(Date.now() - days * 86_400_000), limit: 5000 }).filter((d) => d.embedding);
  const rows: string[][] = [HEADER];
  for (const p of people) {
    let caught = 0, unembedded = 0;
    for (const d of devs) {
      const gate = readGate(relate, { userId: p.userId, storyId: d.storyId, developmentId: d.id, haystack: '', publishers: [], similarities: [], now: new Date() });
      if (gate.close.length > 0) continue; // the ambition match already admits it
      const devId = `dev_${d.id}`;
      const hasVector = relate.query<{ e: unknown }>('MATCH (d:Development {id: $id}) RETURN d.embedding AS e', { id: devId })[0]?.e;
      if (!hasVector) { unembedded += 1; continue; }
      const reach = findExposure(relate, { developmentId: devId, founderId: `founder_${p.userId}`, maxHops: 3, k: 3 }).filter((r) => r.hops >= 2).sort((a, b) => b.strength - a.strength)[0];
      if (!reach) continue;
      caught += 1;
      const others = new Set(findExposure(relate, { developmentId: devId, maxHops: 3, k: 3 }).filter((r) => r.assumptionId === reach.assumptionId && r.founderId !== `founder_${p.userId}`).map((r) => r.founderId)).size;
      rows.push([p.name, d.headline, `${reach.entryFactor} -> ${reach.coveredFactor} -> "${reach.assumption}"`, String(reach.hops), reach.strength.toFixed(2), String(others), '']);
    }
    console.log(`${p.name}: ${caught} events reached only by a 2 to 3 hop path (${unembedded} skipped: no vector on the graph node)`);
  }
  fs.writeFileSync(PACK, toCsv(rows));
  console.log(`wrote ${PACK} (${rows.length - 1} rows). Fill the "relevant" column with y or n, then run: npm run eval:reach -- score`);
}

function score(): void {
  const [head, ...rows] = parseCsv(fs.readFileSync(PACK, 'utf8'));
  const col = head.indexOf('relevant');
  if (col < 0) throw new Error(`${PACK} has no "relevant" column`);
  const labelled = rows.filter((r) => /^[yn]$/i.test(r[col] ?? ''));
  if (labelled.length === 0) throw new Error('No labelled rows: put y or n in the "relevant" column first.');
  const yes = labelled.filter((r) => r[col].toLowerCase() === 'y').length;
  console.log(`labelled ${labelled.length} of ${rows.length}: ${yes} relevant, precision ${((100 * yes) / labelled.length).toFixed(0)}%`);
}

try {
  if (process.argv[2] === 'score') score();
  else if (process.argv[2] === 'pack') pack();
  else throw new Error('usage: eval:reach -- pack [store] | score');
} catch (err) {
  console.error(err instanceof Error ? err.message : err);
  process.exit(1);
}

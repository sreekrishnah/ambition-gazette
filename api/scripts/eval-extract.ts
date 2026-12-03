/**
 * Benchmark for factor extraction: when the model names a factor for an article, does the merge floor send it to the right existing
 * factor, or make a duplicate, or merge it into the wrong one? Sweeps the floor under two conditions and two merge rules. Needs GEMINI_API_KEY.
 * Writes eval/extraction-results.json. It does not change MERGE_FLOOR: read the table and set it yourself.
 *   npm run eval:extract
 *
 * Conditions: "known" is what production does (the model is shown the existing factor names and copies one verbatim, so the nearest match scores
 * about 1.0 and the floor barely matters); "free" shows no names, so the model words each factor its own way and the floor decides merge versus
 * duplicate. "free" is the one that tests the floor.
 */
import fs from 'fs';
import path from 'path';
import { extractFactors } from '../src/ai/tasks';
import { closeRelate, initRelate } from '../src/lib/relate';
import { embedTexts, MODELS } from '../src/lib/gemini';
import { embedMissingNodes } from '../src/services/graphEmbed';
import { MERGE_FLOOR } from '../src/services/factorExtraction';
import { embeddingText, ensureGraphSchema, rankFactors } from '../src/services/graphRetrieval';
import { seedGeneralFactors } from '../src/services/marketFactors';

interface Case { id: string; text: string; factors: string[] }
type Condition = 'known' | 'free';
const FLOORS = Array.from({ length: 17 }, (_, i) => +(0.8 + i * 0.01).toFixed(2));
const norm = (c: string) => c.trim().toLowerCase().replace(/\s+/g, '_');

async function main() {
  const { cases } = JSON.parse(fs.readFileSync(path.resolve(__dirname, '../eval/extraction-cases.json'), 'utf8')) as { cases: Case[] };
  const relate = initRelate({ dbPath: ':memory:' });
  ensureGraphSchema(relate);
  seedGeneralFactors(relate);
  await embedMissingNodes(relate);
  const known = relate.query<{ name: string }>('MATCH (m:MarketFactor) RETURN m.name AS name').map((r) => r.name);
  const categories = new Map(relate.query<{ id: string; c: string }>('MATCH (m:MarketFactor) RETURN m.id AS id, m.category AS c').map((r) => [r.id, r.c]));

  const report: Record<string, unknown> = {};
  for (const condition of ['known', 'free'] as Condition[]) {
    // One model call per article, then one embedding batch for every name the model produced.
    const named: Array<{ caseId: string; expected: string[]; name: string; category: string }> = [];
    for (const c of cases) {
      for (const f of await extractFactors({ kind: 'article', text: c.text, knownFactors: condition === 'known' ? known : [] })) named.push({ caseId: c.id, expected: c.factors, name: f.name, category: f.category });
    }
    const vectors = await embedTexts(named.map((n) => embeddingText({ name: n.name, category: n.category })), 'document');
    const best = vectors.map((v) => rankFactors(relate, v)[0]);

    const rows = FLOORS.flatMap((floor) => (['similarity', 'similarity+category'] as const).map((rule) => {
      let correct = 0, duplicate = 0, wrongMerge = 0;
      named.forEach((n, i) => {
        const merged = best[i].score >= floor && (rule === 'similarity' || norm(n.category) === categories.get(best[i].id));
        if (n.expected.length === 0) merged ? wrongMerge++ : correct++;
        else if (!merged) duplicate++;
        else n.expected.includes(best[i].id) ? correct++ : wrongMerge++;
      });
      const total = named.length || 1;
      return { rule, floor, correct: +(correct / total).toFixed(3), duplicate: +(duplicate / total).toFixed(3), wrongMerge: +(wrongMerge / total).toFixed(3) };
    }));
    console.log(`\n== condition: ${condition} (${named.length} names from ${cases.length} cases) ==`);
    console.table(rows.filter((r) => Math.round(r.floor * 100) % 2 === 0));
    report[condition] = {
      names: named.length, rows,
      perName: named.map((n, i) => ({ ...n, bestFactor: best[i].id, bestScore: +best[i].score.toFixed(3) })),
    };
  }
  console.log(`Current MERGE_FLOOR in code: ${MERGE_FLOOR}`);
  fs.writeFileSync(
    path.resolve(__dirname, '../eval/extraction-results.json'),
    JSON.stringify({ generatedAt: new Date().toISOString(), embeddingModel: MODELS.embedding, cases: cases.length, currentMergeFloor: MERGE_FLOOR, ...report }, null, 2) + '\n'
  );
  closeRelate();
}

main().catch((err) => { console.error(err); process.exit(1); });

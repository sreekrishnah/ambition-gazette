/**
 * Scores the model against a labeller's filled-in pack: eval/labelling/factors-filled.csv and verdicts-filled.csv (the pack files, filled in).
 * Reads the model's answers from the committed store; writes eval/labelling/results.json. Does nothing if the filled files are missing.
 *   npm run eval:labels-score
 */
import fs from 'fs';
import path from 'path';
import { useScratchCopy } from './graphStore';
import { parseCsv } from './csv';
import { closeRelate, getRelate } from '../src/lib/relate';

const DIR = path.resolve(__dirname, '../eval/labelling');
const read = (f: string) => { const p = path.join(DIR, f); return fs.existsSync(p) ? parseCsv(fs.readFileSync(p, 'utf8')).slice(1) : null; };
const factorRows = read('factors-filled.csv');
const verdictRows = read('verdicts-filled.csv');
if (!factorRows && !verdictRows) {
  console.log(`No filled files found in ${DIR}. Give the labeller factors-pack.csv and verdicts-pack.csv (not the scripts), and save their answers as factors-filled.csv and verdicts-filled.csv.`);
  process.exit(0);
}

useScratchCopy();
const relate = getRelate();
const result: Record<string, unknown> = { scoredAt: new Date().toISOString() };

if (factorRows) {
  const model = new Map<string, Set<string>>();
  for (const r of relate.query<{ d: string; m: string }>("MATCH (d:Development)-[a:AFFECTS]->(m:MarketFactor) WHERE a.source = 'llm' RETURN d.id AS d, m.id AS m")) {
    if (!model.has(r.d)) model.set(r.d, new Set());
    model.get(r.d)!.add(r.m);
  }
  let tp = 0, modelN = 0, labelN = 0, labelled = 0, bothNone = 0, noneLabelled = 0;
  for (const cols of factorRows) {
    const id = cols[0];
    const text = (cols[5] ?? '').trim().toLowerCase();
    if (!text) continue; // not labelled
    labelled++;
    const label = new Set(text.split(/[;,]/).map((s) => s.trim()).filter((s) => s && s !== 'none' && !s.startsWith('other')));
    const mine = model.get(id) ?? new Set<string>();
    tp += [...mine].filter((m) => label.has(m)).length;
    modelN += mine.size;
    labelN += label.size;
    if (text === 'none') { noneLabelled++; if (mine.size === 0) bothNone++; }
  }
  result.factors = {
    articlesLabelled: labelled, modelFactors: modelN, labelledFactors: labelN, matched: tp,
    precision: modelN ? +(tp / modelN).toFixed(3) : null, recall: labelN ? +(tp / labelN).toFixed(3) : null,
    labelledNoneModelAlsoNone: `${bothNone}/${noneLabelled}`,
    note: 'Labels of the form "other: ..." count against neither side: they name a factor outside the 12 curated ones.',
  };
}

if (verdictRows) {
  const model = new Map(relate.query<{ d: string; a: string; e: string }>('MATCH (d:Development)-[t:TESTS]->(a:Assumption) RETURN d.id AS d, a.id AS a, t.effect AS e').map((r) => [`${r.d}|${r.a}`, r.e]));
  const classes = ['challenges', 'supports', 'none'];
  const matrix: Record<string, Record<string, number>> = Object.fromEntries(classes.map((c) => [c, Object.fromEntries(classes.map((d) => [d, 0]))]));
  let n = 0, agree = 0;
  for (const cols of verdictRows) {
    const label = (cols[4] ?? '').trim().toLowerCase();
    const mine = model.get(cols[0]);
    if (!classes.includes(label) || !mine || !classes.includes(mine)) continue;
    matrix[mine][label]++;
    n++;
    if (mine === label) agree++;
  }
  const po = n ? agree / n : 0;
  const rowSum = (c: string) => classes.reduce((t, d) => t + matrix[c][d], 0);
  const colSum = (c: string) => classes.reduce((t, d) => t + matrix[d][c], 0);
  const pe = n ? classes.reduce((s, c) => s + (rowSum(c) / n) * (colSum(c) / n), 0) : 0;
  result.verdicts = {
    pairsLabelled: n, agreement: n ? +po.toFixed(3) : null, cohensKappa: n && pe < 1 ? +((po - pe) / (1 - pe)).toFixed(3) : null,
    confusion_modelRows_labellerColumns: matrix,
    note: 'Only verdicts the store recorded (challenges or supports) were sampled, so this measures precision of recorded verdicts, not recall: articles the model judged "none" are not stored with their plan.',
  };
}

fs.writeFileSync(path.join(DIR, 'results.json'), JSON.stringify(result, null, 2) + '\n');
console.log(JSON.stringify(result, null, 2));
closeRelate();

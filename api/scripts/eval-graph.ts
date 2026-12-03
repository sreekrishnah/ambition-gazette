/**
 * Benchmark: does similarity search in Relate send a headline to the right market factor, and does the floor reject
 * unrelated text? Needs GEMINI_API_KEY. Writes eval/graph-results.json.
 *   npm run eval:graph
 *
 * The floor is chosen on the even-indexed cases and reported on the odd-indexed ones, so the headline number is not
 * flattered by tuning on the same data. A keyword matcher is scored the same way as a baseline.
 */
import fs from 'fs';
import path from 'path';
import { closeRelate, initRelate } from '../src/lib/relate';
import { embedTexts, MODELS } from '../src/lib/gemini';
import { seedGraphFixture } from '../tests/fixtures/graphFixture';
import { embedMissingNodes } from '../src/services/graphEmbed';
import { rankFactors } from '../src/services/graphRetrieval';
import { chooseFloor, EvalCase, evenIndexes, keywordRank, oddIndexes, Ranked, score } from '../src/domain/graphEval';

const GRID = Array.from({ length: 61 }, (_, i) => +(0.4 + i * 0.01).toFixed(2));

async function main() {
  const { cases } = JSON.parse(fs.readFileSync(path.resolve(__dirname, '../eval/factor-cases.json'), 'utf8')) as { cases: EvalCase[] };

  const relate = initRelate({ dbPath: ':memory:' });
  await seedGraphFixture(relate);
  await embedMissingNodes(relate);
  const factors = relate.query<{ id: string; name: string }>('MATCH (m:MarketFactor) RETURN m.id AS id, m.name AS name');

  const texts = cases.map((c) => c.text);
  const byKind: Record<string, Ranked[][]> = {};
  for (const kind of ['query', 'document'] as const) {
    // Free-tier embedding quota is 100 requests per minute and each text is one request: wait out the window between passes.
    if (kind === 'document') { console.log('Waiting 65s for the embedding quota window...'); await new Promise((r) => setTimeout(r, 65_000)); }
    const vectors = await embedTexts(texts, kind);
    byKind[kind] = vectors.map((v) => rankFactors(relate, v).map(({ id, score: s }) => ({ id, score: s })));
  }
  byKind.keyword = cases.map((c) => keywordRank(c.text, factors));

  const report: Record<string, unknown> = {};
  for (const [kind, rankings] of Object.entries(byKind)) {
    const cal = { cases: evenIndexes(cases), rankings: evenIndexes(rankings) };
    const test = { cases: oddIndexes(cases), rankings: oddIndexes(rankings) };
    const floor = chooseFloor(cal.cases, cal.rankings, GRID);
    report[kind] = {
      floorChosenOnCalibrateSplit: floor,
      calibrate: score(cal.cases, cal.rankings, floor),
      test: score(test.cases, test.rankings, floor),
      all: score(cases, rankings, floor),
    };
  }

  const perCase = cases.map((c, i) => ({
    id: c.id, expected: c.factor,
    queryBest: byKind.query[i][0], queryRankOfTruth: c.factor ? byKind.query[i].findIndex((r) => r.id === c.factor) + 1 : null,
    documentBest: byKind.document[i][0],
  }));

  const out = {
    generatedAt: new Date().toISOString(),
    embeddingModel: MODELS.embedding,
    caseCount: cases.length,
    positives: cases.filter((c) => c.factor).length,
    negatives: cases.filter((c) => !c.factor).length,
    caveat: 'Labels written by the project authors; n is small. Treat as a sanity check, not an accuracy claim.',
    results: report,
    perCase,
  };
  fs.writeFileSync(path.resolve(__dirname, '../eval/graph-results.json'), JSON.stringify(out, null, 2) + '\n');

  const pct = (x: number) => `${(x * 100).toFixed(0)}%`;
  console.table(Object.entries(report).map(([kind, r]) => {
    const t = (r as { floorChosenOnCalibrateSplit: number; test: ReturnType<typeof score> });
    return { method: kind, floor: t.floorChosenOnCalibrateSplit, 'test top1': pct(t.test.top1), 'test top3': pct(t.test.top3), precision: pct(t.test.precision), recall: pct(t.test.recall), 'rejects negatives': pct(t.test.specificity), f1: t.test.f1.toFixed(2) };
  }));
  closeRelate();
}

main().catch((err) => { console.error(err); process.exit(1); });

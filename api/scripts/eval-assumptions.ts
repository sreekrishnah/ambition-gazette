// Measures how often the assumption check is right, using the production prompt (assessRelevance) on labelled cases.
// Usage: npm run eval:assumptions [-- --min-precision 0.85] [-- --file eval/other.json]
// Calls the real Gemini model, so it needs GEMINI keys in api/.env and costs a few cents per run.
import '../src/config/env';
import { readFileSync } from 'node:fs';
import { assessRelevance } from '../src/ai/tasks';
import { judged, score, type Effect, type EvalResult } from '../src/domain/evalScore';

interface Case {
  id: string;
  ambition: string;
  tag: string;
  development: { headline: string; whatChanged: string; continuity: string | null; occurredAt: string };
  // null means nobody has labelled it yet; such cases are skipped, never guessed.
  expect: { effect: Effect; assumption: string | null } | null;
  // 'holdout' cases must never be used to tune the prompt; their score is the one to trust.
  split?: 'dev' | 'holdout' | null;
}
interface Ambition {
  title: string;
  description: string;
  horizon: string;
  geography: string;
  assumptions: Array<{ id: string; statement: string }>;
}
interface CaseFile {
  ambitions: Record<string, Ambition>;
  cases: Case[];
}

const arg = (name: string, fallback: string): string => {
  const i = process.argv.indexOf(`--${name}`);
  return i >= 0 && process.argv[i + 1] ? process.argv[i + 1] : fallback;
};
const pct = (n: number | null): string => (n === null ? 'n/a' : `${(n * 100).toFixed(0)}%`);

async function main(): Promise<void> {
  const data = JSON.parse(readFileSync(arg('file', 'eval/assumption-cases.json'), 'utf8')) as CaseFile;
  const minPrecision = Number(arg('min-precision', '0.85'));
  const results: EvalResult[] = [];
  const errored: string[] = [];
  const unlabelled: string[] = [];
  const holdoutIds = new Set(data.cases.filter((c) => c.split === 'holdout').map((c) => c.id));

  for (const c of data.cases) {
    const a = data.ambitions[c.ambition];
    if (!a) throw new Error(`Case ${c.id} names unknown ambition "${c.ambition}"`);
    const expected = c.expect;
    if (!expected) {
      unlabelled.push(c.id);
      continue;
    }
    try {
      const ask = () =>
        assessRelevance({
          ambition: { title: a.title, description: a.description, horizon: a.horizon, geography: a.geography },
          identity: {},
          story: { title: c.development.headline, category: null, geography: null },
          development: c.development,
          recentHistory: [],
          assumptions: a.assumptions,
          language: 'English',
        });
      // shortcut: fixed spacing for the free tier (15 requests a minute), and one retry after a rate-limit error; raise --pace-ms or drop it on a paid key.
      await new Promise((r) => setTimeout(r, Number(arg('pace-ms', '4500'))));
      const out = await ask().catch(async (err: unknown) => {
        if (!/429|503|RESOURCE_EXHAUSTED|UNAVAILABLE/.test(String(err))) throw err;
        await new Promise((r) => setTimeout(r, 62_000));
        return ask();
      });
      const actual = judged(out.assumption_impact, out.confidence, a.assumptions.map((x) => x.id));
      results.push({ id: c.id, tag: c.tag, expected: expected, actual });
      const ok = actual.effect === expected.effect;
      console.log(`${ok ? 'ok  ' : 'MISS'} ${c.id} [${c.tag}] expected ${expected.effect}, got ${actual.effect}${actual.assumption ? ` on ${actual.assumption}` : ''}`);
    } catch (err) {
      // A failed call is not a pass: it is reported and fails the run.
      errored.push(c.id);
      console.log(`ERR  ${c.id} ${err instanceof Error ? err.message : String(err)}`);
    }
  }

  const s = score(results);
  console.log(`\nCases scored: ${s.total} of ${data.cases.length}  (errors: ${errored.length}, unlabelled and skipped: ${unlabelled.length})`);
  console.log(`Overall accuracy: ${pct(s.accuracy)}`);
  console.log(`"Challenges" precision: ${pct(s.challenge.precision)}  recall: ${pct(s.challenge.recall)}  (TP ${s.challenge.truePositive}, FP ${s.challenge.falsePositive}, FN ${s.challenge.falseNegative})`);
  for (const f of s.failures) console.log(`  wrong: ${f.id} [${f.tag}] expected ${f.expected.effect}${f.expected.assumption ? `/${f.expected.assumption}` : ''}, got ${f.actual.effect}${f.actual.assumption ? `/${f.actual.assumption}` : ''}`);
  // The number to trust is the holdout's: cases the prompt was never tuned against.
  const holdout = score(results.filter((r) => holdoutIds.has(r.id)));
  if (holdout.total > 0) {
    console.log(`\nHOLDOUT (${holdout.total} cases never used for tuning): accuracy ${pct(holdout.accuracy)}, "challenges" precision ${pct(holdout.challenge.precision)}, recall ${pct(holdout.challenge.recall)} (TP ${holdout.challenge.truePositive}, FP ${holdout.challenge.falsePositive}, FN ${holdout.challenge.falseNegative})`);
  } else {
    console.log('\nNo holdout cases: this score is optimistic if the prompt was tuned on these cases. Label real cases and mark some "split": "holdout".');
  }
  console.log('Small samples swing a lot: with few true challenges, one miss moves recall by more than 10 points.');

  const gate = holdout.total > 0 ? holdout.challenge.precision : s.challenge.precision;
  const bad = errored.length > 0 || gate === null || gate < minPrecision;
  if (bad) console.log(`FAIL: ${holdout.total > 0 ? 'holdout ' : ''}precision below ${pct(minPrecision)}, or errors present.`);
  process.exitCode = bad ? 1 : 0;
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});

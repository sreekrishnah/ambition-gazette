/**
 * Trap cases for the belief ledger and the suggestion checker, against a naive rule. Deterministic, no API key.
 *   npm run eval:traps
 * The cases are authored by us (eval/loop-traps.json): read its note before quoting a number.
 */
import fs from 'fs';
import path from 'path';
import { buildLedger, type Member, type TestRow, type Verdict } from '../src/services/beliefLedger';
import { checkSuggestion } from '../src/services/claimCheck';
import type { Suggestion } from '../src/services/actionLoop';

interface Article { id: string; date: string; outlet: string; effect: string; echoOf?: string }
interface Case {
  name: string; trap: string; articles: Article[]; expect: Verdict;
  suggestion?: { developmentId: string | null; whyNow: string }; expectCheck?: 'pass' | 'fail'; knownLimit?: boolean;
}
const file = path.resolve(__dirname, '../eval/loop-traps.json');
const { cases, note } = JSON.parse(fs.readFileSync(file, 'utf8')) as { cases: Case[]; note: string };

const NAIVE_THRESHOLD = 3; // naive rule: this many challenging articles means under pressure

function run(c: Case) {
  const members = new Map<string, Member>(c.articles.map((a) => [a.id, { id: a.id, headline: `headline ${a.id}`, publishedAt: a.date, outlets: [{ publisher: a.outlet, url: `https://example.test/${a.id}` }] }]));
  const tests: TestRow[] = c.articles.map((a) => ({ assumptionId: 'assm_a1', developmentId: a.id, effect: a.effect, confidence: 0.8, reason: 'authored' }));
  const pairs = c.articles.filter((a) => a.echoOf).map((a): [string, string, number] => [a.id, a.echoOf!, 0.97]);
  const [ledger] = buildLedger({ assumptions: [{ id: 'assm_a1', statement: 'authored', status: 'holding', ambitionId: 'amb_x', ambition: 'x' }], tests, members, pairs });

  const wantPressure = c.expect === 'under_pressure';
  const naivePressure = c.articles.filter((a) => a.effect === 'challenges').length >= NAIVE_THRESHOLD;
  const naiveFell = naivePressure !== wantPressure || c.expectCheck === 'fail'; // the naive rule has no checker, so it accepts every suggestion
  let ledgerFell = (ledger.verdict === 'under_pressure') !== wantPressure;
  let checkFell = false;
  let reasons: string[] = [];
  if (c.suggestion) {
    const s: Suggestion = { key: 'k', assumptionId: 'a1', ambitionId: 'x', title: 'Act', whyNow: c.suggestion.whyNow, firstStep: 'step', expectedOutcome: 'outcome', priority: 'high', dueInDays: 3, developmentId: c.suggestion.developmentId };
    reasons = checkSuggestion(s, ledger);
    checkFell = (reasons.length === 0) !== (c.expectCheck === 'pass');
  }
  ledgerFell ||= checkFell;
  return { name: c.name, expect: c.expect, ours: ledger.verdict, naive: naivePressure ? 'under_pressure' : 'not under pressure', naiveFell, ourFell: ledgerFell, knownLimit: !!c.knownLimit, reasons };
}

const results = cases.map(run);
console.log(`Authored trap cases (${results.length}). ${note}\n`);
console.log('case'.padEnd(44) + 'right answer'.padEnd(16) + 'ours'.padEnd(16) + 'naive'.padEnd(20) + 'naive fell  ours fell');
for (const r of results) {
  console.log(r.name.padEnd(44) + r.expect.padEnd(16) + r.ours.padEnd(16) + r.naive.padEnd(20) + (r.naiveFell ? 'FELL' : 'ok').padEnd(12) + (r.ourFell ? `FELL${r.knownLimit ? ' (known limit)' : ''}` : 'ok'));
  for (const reason of r.reasons) console.log(`    checker: ${reason}`);
}
const naiveFell = results.filter((r) => r.naiveFell).length;
const ourFell = results.filter((r) => r.ourFell).length;
console.log(`\nTraps fallen for: naive rule ${naiveFell}/${results.length}, ledger + checker ${ourFell}/${results.length}.`);
console.log('Limits: cases are authored by us and several are built against the naive rule; "right answer" is our judgement; the checker is keyword-based for confirmation claims.');
fs.writeFileSync(path.resolve(__dirname, '../eval/traps-results.json'), JSON.stringify({ ranAt: new Date().toISOString(), note, cases: results.length, naiveFell, ourFell, results }, null, 2) + '\n');

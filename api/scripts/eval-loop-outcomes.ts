/**
 * Outcome A/B (Precedent-style): does showing the model what the person already did stop it from repeating that action?
 *   npm run eval:outcomes -- [--limit <cases>] [--runs <n>]     (needs GEMINI_API_KEY, spends free-tier quota)
 * Per authored case (eval/loop-outcome-cases.json: an assumption, evidence, and one finished/blocked/dropped action) and N runs, the real
 * advisor (adviseAction) is asked under three conditions:
 *   plain    no outcomes
 *   generic  a caution note only ("the person may already have acted on this"), no specifics (the "just be careful" control)
 *   outcomes the person's real outcome in context
 *   guarded  outcomes plus the production repeat guard: a proposal that repeats the finished action is sent back once, then dropped
 * REPEAT RATE = share of answered suggestions that repeat the finished action. A suggestion repeats it when the cosine similarity of the
 * embeddings (embedTexts, 'document' kind) of "title. first_step" against the finished action's title is >= 0.85; if embedding fails, when the
 * Jaccard overlap of their words (3+ letters) is >= 0.5. A declined suggestion (model returns null) is counted separately and is not a repeat.
 * Cases are author-made and written so the finished action is the obvious first suggestion; read eval/outcomes-results.json before quoting a number.
 */
import fs from 'fs';
import path from 'path';
import { adviseAction } from '../src/ai/tasks';
import { repeatedOutcome, repeatNote } from '../src/services/actionLoop';
import { embedTexts } from '../src/lib/gemini';

const COSINE_THRESHOLD = 0.85;
const TOKEN_THRESHOLD = 0.5;
const CONDITIONS = ['plain', 'generic', 'outcomes', 'guarded'] as const;
type Condition = (typeof CONDITIONS)[number];
const GENERIC_NOTE = 'Note: the person may already have acted on this; do not repeat obvious steps.';

/** Cosine similarity; the vectors from embedTexts are already normalised, this does not rely on it. */
export function cosine(a: number[], b: number[]): number {
  let dot = 0, na = 0, nb = 0;
  for (let i = 0; i < a.length; i++) { dot += a[i] * b[i]; na += a[i] * a[i]; nb += b[i] * b[i]; }
  return na && nb ? dot / Math.sqrt(na * nb) : 0;
}
const wordSet = (t: string) => new Set(t.toLowerCase().match(/[\p{L}\p{N}]{3,}/gu) ?? []);
/** Jaccard overlap of the words of two texts: the fallback when embeddings are unavailable. */
export function tokenOverlap(a: string, b: string): number {
  const x = wordSet(a), y = wordSet(b);
  const both = [...x].filter((w) => y.has(w)).length;
  return both / (x.size + y.size - both || 1);
}
export const repeatsByVectors = (suggestion: number[], finished: number[]) => cosine(suggestion, finished) >= COSINE_THRESHOLD;
export const repeatsByTokens = (suggestion: string, finished: string) => tokenOverlap(suggestion, finished) >= TOKEN_THRESHOLD;

interface Case {
  id: string;
  ambition: { title: string; description: string | null; horizon: string | null; geography: string | null };
  assumption: string;
  verdict: 'under_pressure' | 'mixed' | 'early_signal';
  events: Array<{ headline: string; effect: string; reason: string; outlets: number; articles: number; firstReported: string; confidence: number }>;
  finished: { title: string; status: string; result: string | null; blocker: string | null; expected?: string };
}

const flag = (name: string) => { const i = process.argv.indexOf(`--${name}`); return i > 0 ? Number(process.argv[i + 1]) : undefined; };

async function repeats(text: string, finished: string): Promise<{ repeat: boolean; method: 'embedding' | 'tokens' }> {
  try {
    const [s, f] = await embedTexts([text, finished], 'document');
    return { repeat: repeatsByVectors(s, f), method: 'embedding' };
  } catch {
    return { repeat: repeatsByTokens(text, finished), method: 'tokens' };
  }
}

async function main() {
  const limit = flag('limit'), runs = flag('runs') ?? 2;
  const all = (JSON.parse(fs.readFileSync(path.resolve(__dirname, '../eval/loop-outcome-cases.json'), 'utf8')) as { cases: Case[] }).cases;
  const cases = limit ? all.slice(0, limit) : all;
  const tally = Object.fromEntries(CONDITIONS.map((c) => [c, { answered: 0, declined: 0, repeated: 0, failed: 0 }])) as Record<Condition, { answered: number; declined: number; repeated: number; failed: number }>;
  const methods = { embedding: 0, tokens: 0 };
  const samples: Array<{ case: string; condition: Condition; title: string | null; repeat: boolean | null }> = [];
  let stopped: string | null = null;

  outer: for (const c of cases) {
    for (let run = 0; run < runs; run++) {
      for (const condition of CONDITIONS) {
        const t = tally[condition];
        try {
          const finished = { id: c.id, at: '', ...c.finished };
          const input = {
            ambition: c.ambition, assumption: c.assumption, verdict: c.verdict, events: c.events, language: 'English',
            ...(condition === 'generic' ? { extraNote: GENERIC_NOTE } : {}),
            ...(condition === 'outcomes' || condition === 'guarded' ? { outcomes: [{ ...c.finished, result: c.finished.result, blocker: c.finished.blocker }] } : {}),
          };
          let advice = await adviseAction(input);
          // 'guarded' is what production does: a proposal that repeats the finished action is sent back once, and dropped if it repeats again.
          const hit = condition === 'guarded' && advice ? repeatedOutcome(advice.title, [finished]) : undefined;
          if (advice && hit) {
            advice = await adviseAction({ ...input, extraNote: repeatNote(advice.title, hit) });
            if (advice && repeatedOutcome(advice.title, [finished])) advice = null;
          }
          if (!advice) { t.declined++; samples.push({ case: c.id, condition, title: null, repeat: null }); continue; }
          const r = await repeats(`${advice.title}. ${advice.first_step}`, c.finished.title);
          methods[r.method]++;
          t.answered++;
          if (r.repeat) t.repeated++;
          samples.push({ case: c.id, condition, title: advice.title, repeat: r.repeat });
        } catch (e) {
          const message = e instanceof Error ? e.message : String(e);
          t.failed++;
          if (/out of quota/i.test(message)) { stopped = message; break outer; } // no retry loop: the quota is gone until it resets
          console.error(`${c.id} ${condition}: ${message}`);
        }
      }
    }
    console.log(`done ${c.id}`);
  }

  const rows = CONDITIONS.map((condition) => {
    const t = tally[condition];
    return { condition, ...t, repeatRate: t.answered ? Math.round((t.repeated / t.answered) * 100) : null };
  });
  console.log('\ncondition  answered  declined  failed  repeated  repeat rate');
  for (const r of rows) console.log(`${r.condition.padEnd(10)} ${String(r.answered).padStart(8)} ${String(r.declined).padStart(9)} ${String(r.failed).padStart(7)} ${String(r.repeated).padStart(9)} ${r.repeatRate == null ? 'n/a' : `${r.repeatRate}%`}`);
  if (stopped) console.log(`\nSTOPPED EARLY: ${stopped}`);

  fs.writeFileSync(path.resolve(__dirname, '../eval/outcomes-results.json'), JSON.stringify({
    ranAt: new Date().toISOString(), cases: cases.length, runsPerCase: runs,
    repeatDefinition: `embedding cosine >= ${COSINE_THRESHOLD} of "title. first_step" vs the finished action title; fallback token Jaccard >= ${TOKEN_THRESHOLD}`,
    similarityMethodCounts: methods, stoppedEarly: stopped, rows, samples,
    note: 'Author-made cases written so the finished action is the obvious suggestion. Declined suggestions are not repeats. Failed calls are excluded from the rates.',
  }, null, 2));
}

if (require.main === module) main().catch((e) => { console.error(e instanceof Error ? e.message : e); process.exit(1); });

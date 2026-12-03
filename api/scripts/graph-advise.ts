/**
 * Runs the model's action analysis on the committed real-news ledger. Needs GEMINI_API_KEY (and Supabase vars only to satisfy config).
 *   npm run graph:advise            (read only: works on a scratch copy)
 *   npm run graph:advise -- --save  (writes each suggestion into graph-store/ as a PROPOSED Action linked to its evidence)
 */
import '../src/config/env';
import fs from 'fs';
import path from 'path';
import { useScratchCopy } from './graphStore';
import { closeRelate, getRelate } from '../src/lib/relate';
import { readLedger } from '../src/services/beliefLedger';
import { adviseFor } from '../src/services/actionLoop';
import { ensureGraphSchema } from '../src/services/graphRetrieval';
import { writeAction } from '../src/services/actionNodes';

const strip = (id: string) => id.replace(/^(amb|assm|dev|act)_/, '');

async function main() {
  const save = process.argv.includes('--save');
  if (!save) useScratchCopy();
  const relate = getRelate();
  if (save) ensureGraphSchema(relate);
  const plan = (JSON.parse(fs.readFileSync(path.resolve(__dirname, '../eval/assumption-cases.json'), 'utf8')) as { ambitions: Record<string, { title: string; description: string; horizon: string; geography: string }> }).ambitions.solar;
  for (const f of relate.query<{ id: string }>('MATCH (f:Founder) RETURN f.id AS id')) {
    for (const a of readLedger(f.id, relate)) {
      const s = await adviseFor(a, plan);
      // Never an accepted action: nobody accepted it. Status 'proposed' marks it as the model's suggestion.
      // 'synced' because this committed demo store has no Supabase behind it to be out of step with.
      if (save && s) relate.transaction((tx) => writeAction(tx, { id: `demo_${s.key}`, ambition_id: strip(a.ambitionId), assumption_id: strip(a.id), development_id: s.developmentId, title: s.title, status: 'proposed', priority: s.priority, due_at: null, review_at: null, created_at: new Date().toISOString() }, 'real_solar_plan'));
      console.log(`\n[${a.verdict}] ${a.statement}\n  ${s ? `ACTION: ${s.title}\n  WHY NOW: ${s.whyNow}\n  FIRST STEP: ${s.firstStep}\n  OUTCOME: ${s.expectedOutcome}\n  priority ${s.priority}, ${s.dueInDays} day(s)` : 'no action suggested'}`);
    }
  }
  closeRelate();
}
main().catch((e) => { console.error(e); process.exit(1); });

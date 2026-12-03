/**
 * What-if and missing-report on the committed graph store (read through a scratch copy; nothing is saved). No model call.
 *   npm run graph:whatif
 */
import { useScratchCopy } from './graphStore';
import { closeRelate, getRelate } from '../src/lib/relate';
import { readLedger } from '../src/services/beliefLedger';
import { missingReports } from '../src/services/missingReport';
import { previewAccept } from '../src/services/whatIf';

useScratchCopy();
const relate = getRelate();
console.log('actions in the store before any preview:', relate.query('MATCH (x:Action) RETURN x.id AS id').length);
for (const f of relate.query<{ id: string }>('MATCH (f:Founder) RETURN f.id AS id ORDER BY id')) {
  const ledger = readLedger(f.id, relate);
  console.log(`\nFounder ${f.id}`);
  for (const a of ledger.slice(0, 4)) {
    const p = previewAccept(relate, f.id, a.id);
    console.log(`  accept an action on "${a.statement.slice(0, 50)}": ${p?.before} -> ${p?.after}`);
  }
  const left = relate.query('MATCH (x:Action) RETURN x.id AS id').length;
  console.log(`  actions left in the store after the previews: ${left}`);
  for (const m of missingReports(ledger).slice(0, 3)) console.log(`  ${m.outlets} more outlet(s) would settle "${m.statement.slice(0, 50)}" (${m.verdict})`);
}
closeRelate();

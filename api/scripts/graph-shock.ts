/**
 * "What if this factor moves?" on the committed store, keyless: every reviewed PROPAGATES_TO path from the factor, ranked by the product of its
 * weights, then each real plan's assumptions it reaches. Also prints the hidden shared bets for each plan. Works on a scratch copy.
 *   npm run graph:shock -- mf_trade_tariffs      (a factor id; with none, lists the factor ids)
 */
import { useScratchCopy } from './graphStore';
import { closeRelate, getRelate } from '../src/lib/relate';
import { findSharedBets, findShockCascade } from '../src/services/graphRetrieval';

useScratchCopy();
const relate = getRelate();
const factorId = process.argv[2];
if (!factorId) {
  for (const f of relate.query<{ id: string; name: string }>('MATCH (m:MarketFactor) RETURN m.id AS id, m.name AS name ORDER BY id')) console.log(`${f.id.padEnd(30)} ${f.name}`);
  closeRelate();
  process.exit(0);
}
for (const f of relate.query<{ id: string; name: string }>('MATCH (f:Founder) RETURN f.id AS id, f.name AS name ORDER BY id')) {
  const r = findShockCascade(relate, factorId, f.id);
  console.log(`\n${f.name}: shock to ${factorId} reaches ${r.mine.length} assumption(s) (${r.otherPlans} other real plan(s), ${r.otherAssumptions} assumption(s))`);
  for (const x of r.mine) console.log(`  ${x.strength.toFixed(2)}  ${x.assumption.slice(0, 70)}\n        via ${x.path.join(' -> ')}`);
  for (const p of findSharedBets(relate, f.id)) {
    const bets = p.bets.filter((b) => b.assumptions.length > 1);
    console.log(`  plan "${p.ambitionTitle.slice(0, 50)}": ${p.linked} linked assumptions are ${p.bets.length} bet(s)${bets.length ? `; shared: ${bets.map((b) => `${b.root} (${b.assumptions.length})`).join(', ')}` : ''}`);
  }
}
closeRelate();

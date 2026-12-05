// Measures the relevance gate (readGate) on a Relate store: for each person, how many developments each leg lets through, how many of the
// developments that were finally SHOWN each leg would have admitted, and what only the factor path admits (headlines printed for reading).
// Read-only. Usage: npm run eval:gate -- [path-to-store]   (default RELATE_DATABASE_PATH; stop the API first, or point it at a copy)
// Env: BRIEFING_WINDOW_DAYS (default 20), GATE_AS_OF (end of the window, default the newest development), SHOW_GRAPH_ONLY (how many path-only headlines to print per person, default 0).
import dotenv from 'dotenv';
import { THRESHOLDS } from '../src/domain/relevance';
import { initRelate } from '../src/lib/relate';
import { corpus } from '../src/services/corpus';
import { matchAmbitions } from '../src/services/graphRetrieval';
import { readGate } from '../src/services/relevanceGraph';

dotenv.config();

// The 0.55 floor the text route used before the gate was tightened; kept only to show what the change saved.
const OLD_TEXT_FLOOR = 0.55;

interface Person { userId: string; name: string }

async function main(): Promise<void> {
  const path = process.argv[2] ?? process.env.RELATE_DATABASE_PATH ?? 'data/reality';
  const relate = initRelate({ dbPath: path });
  const people = relate.query<Person>(`MATCH (f:Founder) WHERE f.ownerUserId <> '' AND f.id STARTS WITH 'founder_' RETURN f.ownerUserId AS userId, f.name AS name ORDER BY f.name`);
  const days = Number(process.env.BRIEFING_WINDOW_DAYS) || 20;
  // The window ends at the newest development in the store (or GATE_AS_OF), not today, so the result does not drift as the calendar moves.
  const all = corpus.developments({ limit: 5000 });
  const asOf = process.env.GATE_AS_OF ? new Date(process.env.GATE_AS_OF) : new Date(Math.max(0, ...all.map((d) => Date.parse(d.occurredAt)).filter((t) => !Number.isNaN(t))));
  if (Number.isNaN(asOf.getTime()) || asOf.getTime() === 0) throw new Error('No developments in the store, or GATE_AS_OF is not a date.');
  const devs = all.filter((d) => d.embedding && Date.parse(d.occurredAt) > asOf.getTime() - days * 86_400_000 && Date.parse(d.occurredAt) <= asOf.getTime());
  const showPathOnly = Number(process.env.SHOW_GRAPH_ONLY ?? 0);
  console.log(`store ${path}: ${devs.length} developments with embeddings in the ${days} days up to ${asOf.toISOString().slice(0, 10)}; ambition floor ${THRESHOLDS.ambitionCandidate}, path factor floor ${THRESHOLDS.pathFactorFloor}\n`);

  for (const p of people) {
    const ambitions = Number(relate.query<{ n: number }>('MATCH (a:Ambition {ownerUserId: $u, status: "active"}) RETURN count(a) AS n', { u: p.userId })[0]?.n ?? 0);
    if (ambitions === 0) continue;
    const shown = new Set(relate.query<{ id: string }>('MATCH (:Founder {id: $f})-[s:SAW]->(d:Development) WHERE s.shown = true RETURN d.id AS id', { f: `founder_${p.userId}` }).map((r) => r.id.replace(/^dev_/, '')));
    // Accounts that never received a briefing have no shown items and usually no linked assumptions, so the path leg is 0 for them by construction.
    if (shown.size === 0) { console.log(`${p.name}: skipped (no briefing shown; set GATE_ALL=1 to include)
`); if (!process.env.GATE_ALL) continue; }
    let old = 0, text = 0, path_ = 0, either = 0, pathOnly = 0, rerouted = 0, multi = 0, shownText = 0, shownPath = 0, shownEither = 0;
    const pathOnlyHeadlines: string[] = [];
    for (const d of devs) {
      const gate = readGate(relate, { userId: p.userId, storyId: d.storyId, developmentId: d.id, haystack: '', publishers: [], similarities: [], now: new Date() });
      const t = gate.close.length > 0;
      const g = gate.reached.length > 0;
      const matches = matchAmbitions(relate, p.userId, d.embedding as number[], ambitions);
      if (matches.some((m) => m.similarity >= OLD_TEXT_FLOOR)) old += 1;
      if (t) text += 1;
      if (g) path_ += 1;
      if (t || g) either += 1;
      if (g && !t) { pathOnly += 1; if (pathOnlyHeadlines.length < showPathOnly) pathOnlyHeadlines.push(d.headline); }
      // The model assesses the ambition the path reaches, even when another is textually closer.
      if (g && ambitions > 1) { multi += 1; if (matches[0] && !gate.reached.includes(`amb_${matches[0].id}`)) rerouted += 1; }
      if (shown.has(d.id)) { shownText += Number(t); shownPath += Number(g); shownEither += Number(t || g); }
    }
    const pct = (n: number) => `${n} (${((100 * n) / devs.length).toFixed(1)}%)`;
    console.log(`${p.name}: ${shown.size} developments shown in the briefing`);
    console.log(`  old text gate (>= ${OLD_TEXT_FLOOR}):       ${pct(old)}`);
    console.log(`  ambition match (>= ${THRESHOLDS.ambitionCandidate}):      ${pct(text)}`);
    console.log(`  factor path to an assumption: ${pct(path_)}`);
    console.log(`  either (the gate now):        ${pct(either)}`);
    console.log(`  only the path admits:         ${pathOnly}`);
    console.log(`  of the ${shown.size} shown, admitted by ambition match / path / either: ${shownText} / ${shownPath} / ${shownEither}`);
    console.log(`  of ${multi} path-reached developments for a person with several ambitions, the path points away from the text-closest ambition for ${rerouted}`);
    for (const h of pathOnlyHeadlines) console.log(`    path-only: ${h}`);
    console.log('');
  }
}

main().catch((err) => { console.error(err); process.exit(1); });

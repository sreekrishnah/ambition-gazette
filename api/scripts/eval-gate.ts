// Measures the relevance gate on a Relate store: for each person, how many developments each way into the model gate lets through,
// how many of the developments that were finally SHOWN each way would have admitted, and what only the graph path admits.
// Read-only. Usage: npm run eval:gate -- [path-to-store]   (default RELATE_DATABASE_PATH; stop the API first, or point it at a copy)
import dotenv from 'dotenv';
import { THRESHOLDS } from '../src/domain/relevance';
import { initRelate } from '../src/lib/relate';
import { corpus } from '../src/services/corpus';
import { findExposure, matchAmbitions } from '../src/services/graphRetrieval';

dotenv.config();

interface Person { userId: string; name: string }

async function main(): Promise<void> {
  const path = process.argv[2] ?? process.env.RELATE_DATABASE_PATH ?? 'data/reality';
  const relate = initRelate({ dbPath: path });
  const people = relate.query<Person>(`MATCH (f:Founder) WHERE f.ownerUserId <> '' AND f.id STARTS WITH 'founder_' RETURN f.ownerUserId AS userId, f.name AS name ORDER BY f.name`);
  const days = Number(process.env.BRIEFING_WINDOW_DAYS) || 20;
  const since = new Date(Date.now() - days * 86_400_000);
  const devs = corpus.developments({ since, limit: 5000 }).filter((d) => d.embedding);
  console.log(`store ${path}: ${devs.length} developments with embeddings in the last ${days} days; text floor ${THRESHOLDS.ambitionCandidate}\n`);

  for (const p of people) {
    const ambitions = Number(relate.query<{ n: number }>('MATCH (a:Ambition {ownerUserId: $u, status: "active"}) RETURN count(a) AS n', { u: p.userId })[0]?.n ?? 0);
    if (ambitions === 0) continue;
    const shown = new Set(relate.query<{ id: string }>('MATCH (:Founder {id: $f})-[s:SAW]->(d:Development) WHERE s.shown = true RETURN d.id AS id', { f: `founder_${p.userId}` }).map((r) => r.id.replace(/^dev_/, '')));
    let rerouted = 0, bothMulti = 0, both = 0, shownBoth = 0, shownTextOnly = 0, old = 0, text = 0, path_ = 0, either = 0, graphOnly = 0, shownText = 0, shownGraph = 0, shownEither = 0;
    const onlyGraph: string[] = [];
    for (const d of devs) {
      const matches = matchAmbitions(relate, p.userId, d.embedding as number[], ambitions);
      const best = Math.max(0, ...matches.map((m) => m.similarity));
      const exposure = findExposure(relate, { developmentId: `dev_${d.id}`, founderId: `founder_${p.userId}` });
      const reached = exposure.length > 0;
      // The pipeline assesses the ambition the graph reaches, even when another is textually closer.
      if (reached && ambitions > 1) { bothMulti += 1; if (matches[0] && !exposure.some((e) => e.ambitionId === `amb_${matches[0].id}`)) rerouted += 1; }
      const t = best >= THRESHOLDS.ambitionCandidate;
      if (best >= 0.55) old += 1;
      if (t) text += 1;
      if (reached) path_ += 1;
      if (t || reached) either += 1;
      if (t && reached) { both += 1; if (shown.has(d.id)) shownBoth += 1; } else if (t && shown.has(d.id)) shownTextOnly += 1;
      if (reached && !t) { graphOnly += 1; if (onlyGraph.length < Number(process.env.SHOW_GRAPH_ONLY ?? 6)) onlyGraph.push(`${best.toFixed(2)}  ${d.headline}`); }
      if (shown.has(d.id)) { shownText += Number(t); shownGraph += Number(reached); shownEither += Number(t || reached); }
    }
    const pct = (n: number) => `${n} (${((100 * n) / devs.length).toFixed(1)}%)`;
    console.log(`${p.name}: ${shown.size} developments shown in the briefing`);
    console.log(`  text similarity >= 0.55 (the old gate): ${pct(old)}`);
    console.log(`  text similarity >= ${THRESHOLDS.ambitionCandidate} (now):            ${pct(text)}`);
    console.log(`  graph path to an assumption:             ${pct(path_)}`);
    console.log(`  either (what reaches the model):         ${pct(either)}`);
    console.log(`  only the graph admits (text below floor): ${graphOnly}`);
    console.log(`  of the ${shown.size} shown, admitted by text / graph / either: ${shownText} / ${shownGraph} / ${shownEither}`);
    console.log(`  text AND graph agree: ${both}; shown rate when they agree ${shownBoth}/${both}, text only ${shownTextOnly}/${text - both}`);
    console.log(`  of ${bothMulti} graph-reached developments for a person with several ambitions, the graph picks a different ambition than the text match for ${rerouted}`);
    for (const h of onlyGraph) console.log(`    graph-only: ${h}`);
    console.log('');
  }
}

main().catch((err) => { console.error(err); process.exit(1); });

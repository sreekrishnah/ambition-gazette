/**
 * Does reading the article change the answer? Takes the real articles already in the committed store (they were judged from headlines) and, for
 * those whose page can be read with no news API, compares headline-only against full text:
 *   1. factor extraction: the factors the model names from the headline vs from the headline plus the model-written summary of the full text;
 *   2. the recorded verdicts (TESTS edges): the effect judged from the headline vs from the full text.
 * This measures CHANGE, not accuracy: only a labeller who is not an author can say which answer is right (see eval/labelling/). Needs GEMINI_API_KEY.
 * Writes eval/fulltext-results.json (headlines, effects and factor names only; no article text is kept). About 180 model calls: run it in the background.
 *   npm run eval:fulltext
 */
import fs from 'fs';
import path from 'path';
import { useScratchCopy } from './graphStore';
import { assessRelevance, extractDevelopment, extractFactors } from '../src/ai/tasks';
import { fetchFullText } from '../src/lib/fulltext';
import { closeRelate, getRelate } from '../src/lib/relate';
import { judged } from '../src/domain/evalScore';

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
async function patient<T>(call: () => Promise<T>): Promise<T> {
  for (let attempt = 0; ; attempt++) {
    try { return await call(); } catch (e) {
      if (attempt >= 3 || !/429|503|RESOURCE_EXHAUSTED|UNAVAILABLE|rate-limited/.test(String(e))) throw e;
      await sleep(62_000);
    }
  }
}
type Plan = { title: string; description: string; horizon: string; geography: string; assumptions: { id: string; statement: string }[] };
const plans = (f: string) => (JSON.parse(fs.readFileSync(path.resolve(__dirname, f), 'utf8')) as { ambitions: Record<string, Plan> }).ambitions;

async function main() {
  useScratchCopy();
  const relate = getRelate();
  const articles = relate.query<{ id: string; h: string; url: string; pub: string; at: string }>(
    `MATCH (d:Development)-[:CITED_BY]->(s:Source) RETURN DISTINCT d.id AS id, d.headline AS h, s.url AS url, s.publisher AS pub, d.publishedAt AS at ORDER BY id`
  );
  const known = relate.query<{ name: string }>('MATCH (m:MarketFactor) RETURN m.name AS name').map((r) => r.name);
  const pairs = relate.query<{ did: string; aid: string; statement: string; ambition: string; effect: string }>(
    `MATCH (d:Development)-[t:TESTS]->(a:Assumption)<-[:DEPENDS_ON]-(amb:Ambition) RETURN d.id AS did, a.id AS aid, a.statement AS statement, amb.title AS ambition, t.effect AS effect`
  );
  closeRelate();

  // 1. Read the pages (no news API).
  const read = new Map<string, { text: string; words: number }>();
  for (const a of articles) {
    try { const t = await fetchFullText(a.url); read.set(a.id, { text: t.text, words: t.words }); } catch { /* unreadable: stays headline-only */ }
  }
  console.log(`Readable: ${read.size} of ${articles.length}`);

  // 2. Factors: headline vs headline + model summary of the full text.
  const factorRows: Array<{ headline: string; fromHeadline: string[]; fromText: string[] }> = [];
  for (const a of articles.filter((x) => read.has(x.id))) {
    const text = read.get(a.id)!.text;
    const ext = await patient(() => extractDevelopment({ storyTitle: a.h, storySummary: null, history: [], articles: [{ url: a.url, title: a.h, snippet: text.slice(0, 700), text: text.slice(0, 3000), publisher: a.pub, publishedAt: a.at || new Date().toISOString() }] }));
    const fromHeadline = (await patient(() => extractFactors({ kind: 'article', text: a.h, knownFactors: known }))).map((f) => f.name).sort();
    const fromText = (await patient(() => extractFactors({ kind: 'article', text: `${a.h}. ${ext.summary}`, knownFactors: known }))).map((f) => f.name).sort();
    factorRows.push({ headline: a.h, fromHeadline, fromText });
    console.log(`factors ${factorRows.length}/${read.size}`);
    await sleep(1500);
  }
  const same = (x: string[], y: string[]) => JSON.stringify(x) === JSON.stringify(y);
  const factors = {
    compared: factorRows.length,
    identical: factorRows.filter((r) => same(r.fromHeadline, r.fromText)).length,
    headlineNoneTextNamed: factorRows.filter((r) => r.fromHeadline.length === 0 && r.fromText.length > 0).length,
    headlineNamedTextNone: factorRows.filter((r) => r.fromHeadline.length > 0 && r.fromText.length === 0).length,
    bothNamedButDifferent: factorRows.filter((r) => r.fromHeadline.length > 0 && r.fromText.length > 0 && !same(r.fromHeadline, r.fromText)).length,
    namedFromHeadline: factorRows.filter((r) => r.fromHeadline.length > 0).length,
    namedFromText: factorRows.filter((r) => r.fromText.length > 0).length,
  };

  // 3. Verdicts on the recorded pairs: headline-only vs full text.
  const planByTitle = new Map(Object.values({ ...plans('../eval/assumption-cases.json'), ...plans('../eval/starter-plans.json') }).map((p) => [p.title, p]));
  const verdictRows: Array<{ headline: string; assumption: string; stored: string; fromHeadline: string; fromText: string; reasonFromText: string }> = [];
  for (const p of pairs) {
    const a = articles.find((x) => x.id === p.did);
    const plan = planByTitle.get(p.ambition);
    if (!a || !plan || !read.has(a.id)) continue;
    const text = read.get(a.id)!.text;
    const judge = async (what: string, summaryFirst: boolean) => {
      const ext = await patient(() => extractDevelopment({ storyTitle: a.h, storySummary: null, history: [], articles: [{ url: a.url, title: a.h, snippet: summaryFirst ? text.slice(0, 700) : null, text: summaryFirst ? text.slice(0, 3000) : null, publisher: a.pub, publishedAt: a.at || new Date().toISOString() }] }));
      const out = await patient(() => assessRelevance({
        ambition: { title: plan.title, description: plan.description, horizon: plan.horizon, geography: plan.geography }, identity: {},
        story: { title: a.h, category: null, geography: null }, development: { headline: ext.headline, whatChanged: ext.what_changed, continuity: null, occurredAt: a.at }, recentHistory: [], assumptions: plan.assumptions, language: 'English',
      }));
      return { effect: judged(out.assumption_impact, out.confidence, plan.assumptions.map((x) => x.id)).effect as string, reason: out.assumption_impact.reason, what };
    };
    const h = await judge('headline', false);
    const t = await judge('text', true);
    verdictRows.push({ headline: a.h, assumption: p.statement, stored: p.effect, fromHeadline: h.effect, fromText: t.effect, reasonFromText: t.reason.slice(0, 200) });
    console.log(`verdict ${verdictRows.length}: stored ${p.effect}, headline ${h.effect}, text ${t.effect}`);
    await sleep(2000);
  }
  const verdicts = {
    compared: verdictRows.length,
    headlineMatchesText: verdictRows.filter((r) => r.fromHeadline === r.fromText).length,
    changedByReadingTheArticle: verdictRows.filter((r) => r.fromHeadline !== r.fromText).length,
    textNowNone: verdictRows.filter((r) => r.fromHeadline !== 'none' && r.fromText === 'none').length,
  };

  const result = { generatedAt: new Date().toISOString(), articlesInStore: articles.length, readable: read.size, medianWords: [...read.values()].map((r) => r.words).sort((x, y) => x - y)[Math.floor(read.size / 2)] ?? 0, factors, verdicts, factorRows, verdictRows };
  fs.writeFileSync(path.resolve(__dirname, '../eval/fulltext-results.json'), JSON.stringify(result, null, 2) + '\n');
  console.log(JSON.stringify({ readable: result.readable, factors, verdicts }, null, 2));
}

main().catch((err) => { console.error(err); process.exit(1); });

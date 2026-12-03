/**
 * Builds graph-store/: REAL public news (matched from free RSS feeds and official sources, full text read from each page) judged against a plan
 * with the app's production prompt (assessRelevance), then written to Relate with the same writeUserGraph the live
 * app uses. Only the plan is authored: a starter plan in eval/assumption-cases.json or eval/starter-plans.json
 * (a stand-in for a person; no real user's data is committed). Needs GEMINI_API_KEY. Feeds list only the latest items, so a run finds what is current.
 * Usage: npm run graph:real [-- --plan solar|ai-job|fintech|ev-charging|d2c-electronics] [-- --days 14] [-- --per-query 5]
 * Each plan is its own founder, so running several plans in one store gives plans that share market factors. Plans are in eval/assumption-cases.json and eval/starter-plans.json.
 * Output records the run date in the store itself (Founder.builtAt) so the disclosure can quote it.
 */
import crypto from 'crypto';
import path from 'path';
import fs from 'fs';
import './graphStore';
import '../src/config/env';
import { closeRelate, getRelate } from '../src/lib/relate';
import { searchFeeds } from '../src/lib/feeds';
import { withFullText } from '../src/lib/fulltext';
import type { NewsArticle } from '../src/lib/news';
import { embedTexts } from '../src/lib/gemini';
import { assessRelevance, extractDevelopment } from '../src/ai/tasks';
import { judged } from '../src/domain/evalScore';
import { ensureGraphSchema, embeddingText } from '../src/services/graphRetrieval';
import { writeUserGraph, type SyncInput } from '../src/services/graphSync';

const arg = (n: string, d: string) => { const i = process.argv.indexOf(`--${n}`); return i >= 0 && process.argv[i + 1] ? process.argv[i + 1] : d; };
const h = (s: string) => crypto.createHash('sha1').update(s).digest('hex').slice(0, 16);
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

async function main() {
  type Plan = { title: string; description: string; horizon: string; geography: string; assumptions: { id: string; statement: string }[]; queries: string[] };
  const read = (f: string) => (JSON.parse(fs.readFileSync(path.resolve(__dirname, f), 'utf8')) as { ambitions: Record<string, Plan> }).ambitions;
  const plans = { ...read('../eval/assumption-cases.json'), ...read('../eval/starter-plans.json') };
  const key = arg('plan', 'solar');
  const plan = plans[key];
  if (!plan) throw new Error(`Unknown plan "${key}". Choose one of: ${Object.keys(plans).join(', ')}`);
  const WHO: Record<string, string> = { solar: 'Solar installer', 'ai-job': 'AI job seeker', fintech: 'UPI lending app founder', 'ev-charging': 'EV charging operator', 'd2c-electronics': 'Electronics importer' };
  const days = Number(arg('days', '14'));
  const perQuery = Number(arg('per-query', '5'));

  const matched = (await searchFeeds(plan.queries, days)).articles;
  const perQ = new Map<string, number>();
  const picked = matched.filter((a) => { const n = perQ.get(a.query) ?? 0; perQ.set(a.query, n + 1); return n < perQuery; });
  const { articles: list, read: pagesRead, failed } = await withFullText(picked);
  console.log(`Matched ${matched.length} real articles, kept ${list.length}; full text read for ${pagesRead}, feed description only for ${failed}`);
  const vectors: number[][] = [];
  for (let i = 0; i < list.length; i += 20) { vectors.push(...(await embedTexts(list.slice(i, i + 20).map((a) => embeddingText({ headline: a.title })), 'document'))); await sleep(2000); }

  const ids = plan.assumptions.map((a) => a.id);
  const input: SyncInput = {
    userId: `real_${key.replace(/-/g, '_')}_plan`, name: `${WHO[key] ?? key} (starter plan, real news)`,
    assumptions: plan.assumptions.map((a) => ({ id: a.id, ambition_id: key, statement: a.statement, status: 'holding' })),
    signals: [], developments: [], stories: [], sources: [],
  };
  for (const [i, a] of list.entries()) {
    const id = h(a.url);
    // The same two steps the app runs: first what the article says (from its full text when it could be read), then what that means for this plan.
    const ext = await extractDevelopment({ storyTitle: a.title, storySummary: null, history: [], articles: [{ url: a.url, title: a.title, snippet: a.snippet, text: a.text ?? null, publisher: a.publisher, publishedAt: a.publishedAt.toISOString() }] })
      .catch(async (e: unknown) => { if (!/429|503|RESOURCE_EXHAUSTED|UNAVAILABLE/.test(String(e))) throw e; await sleep(62_000); return extractDevelopment({ storyTitle: a.title, storySummary: null, history: [], articles: [{ url: a.url, title: a.title, snippet: a.snippet, text: a.text ?? null, publisher: a.publisher, publishedAt: a.publishedAt.toISOString() }] }); });
    await sleep(2000);
    const development = { headline: ext.headline, whatChanged: ext.what_changed, continuity: null, occurredAt: a.publishedAt.toISOString() };
    const out = await assessRelevance({
      ambition: { title: plan.title, description: plan.description, horizon: plan.horizon, geography: plan.geography }, identity: {},
      story: { title: a.title, category: null, geography: null }, development, recentHistory: [], assumptions: plan.assumptions, language: 'English',
    }).catch(async (e: unknown) => { if (!/429|503|RESOURCE_EXHAUSTED|UNAVAILABLE/.test(String(e))) throw e; await sleep(62_000); return assessRelevance({
      ambition: { title: plan.title, description: plan.description, horizon: plan.horizon, geography: plan.geography }, identity: {},
      story: { title: a.title, category: null, geography: null }, development, recentHistory: [], assumptions: plan.assumptions, language: 'English' }); });
    await sleep(4500);
    const v = judged(out.assumption_impact, out.confidence, ids);
    console.log(`${v.effect.padEnd(10)} ${a.text ? 'text' : 'feed'} ${a.title.slice(0, 84)}`);
    input.stories.push({ id, title: a.title, category: null });
    input.developments.push({ id, story_id: id, headline: a.title, summary: ext.summary, occurred_at: a.publishedAt.toISOString(), evidence_strength: 'unrated', embedding: vectors[i] });
    input.sources.push({ development_id: id, url: a.url, publisher: a.publisher, published_at: a.publishedAt.toISOString() });
    if (v.assumption && v.effect !== 'none') input.signals.push({ assumption_id: v.assumption, development_id: id, effect: v.effect, reason: out.assumption_impact.reason, confidence: out.confidence, publisher_count: 1, occurred_at: a.publishedAt.toISOString() });
  }

  const relate = getRelate();
  ensureGraphSchema(relate);
  const summary = writeUserGraph(relate, input);
  relate.executeWrite(
    `MATCH (f:Founder {id: $f}) MERGE (a:Ambition {id: $id}) SET a.title = $title, a.horizon = $horizon, a.status = 'active', a.priorityRank = 2, a.ownerUserId = $uid MERGE (f)-[:PURSUES]->(a)`,
    { f: `founder_${input.userId}`, id: `amb_${key}`, title: plan.title, horizon: plan.horizon, uid: input.userId },
  );
  relate.query(`MATCH (f:Founder {id: $id}) SET f.builtAt = $at`, { id: `founder_${input.userId}`, at: new Date().toISOString() });
  console.log(`Wrote ${relate.getUri()}`); console.table(summary);
  closeRelate();
}

main().catch((e) => { console.error(e); process.exit(1); });

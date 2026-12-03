/**
 * As-of lead-time eval: replay the committed store day by day and ask when the thread sentence would have fired,
 * when the verdict became "under pressure", and how many alerts a naive "alert on every challenging article" would send.
 * No API key needed; works on a scratch copy and never writes the store.
 *   npm run eval:asof [-- --store <path to a Relate store>]
 * Limits (printed too): the store is small, the verdict rule is our own so this measures lead, not truth, and there are few assumptions.
 */
import fs from 'fs';
import path from 'path';
import { closeRelate, getRelate } from '../src/lib/relate';
import { readLedger, threadNote } from '../src/services/beliefLedger';

const storeArg = process.argv.indexOf('--store');
if (storeArg > 0) {
  if (!process.argv[storeArg + 1]) throw new Error('--store needs a path');
  process.env.RELATE_GRAPH_STORE = path.resolve(process.argv[storeArg + 1]); // must be set before graphStore is loaded
}
// eslint-disable-next-line @typescript-eslint/no-require-imports
const { GRAPH_STORE, useScratchCopy } = require('./graphStore') as typeof import('./graphStore');

const DAY_MS = 86_400_000;
const day = (iso: string) => iso.slice(0, 10);
const addDays = (d: string, n: number) => new Date(Date.parse(d) + n * DAY_MS).toISOString().slice(0, 10);
const daysBetween = (from: string, to: string) => Math.round((Date.parse(to) - Date.parse(from)) / DAY_MS);

useScratchCopy();
const relate = getRelate();
const founders = relate.query<{ id: string }>('MATCH (f:Founder) RETURN f.id AS id ORDER BY id');
const challenges = relate.query<{ fid: string; aid: string; at: string }>(
  `MATCH (f:Founder)-[:PURSUES]->(:Ambition)-[:DEPENDS_ON]->(s:Assumption)<-[t:TESTS]-(d:Development)
   WHERE t.effect = 'challenges' RETURN f.id AS fid, s.id AS aid, d.publishedAt AS at`).filter((r) => r.at);
const allDates = relate.query<{ at: string }>('MATCH (d:Development)-[:TESTS]->(:Assumption) RETURN d.publishedAt AS at').map((r) => day(r.at)).filter(Boolean).sort();

interface Row { founder: string; assumption: string; threadDay: string | null; underPressureDay: string | null; lead: number | null; articles: number; events: number }
const rows: Row[] = [];
const eventsByWeek = new Map<number, { articles: number; events: number }>();
const window = allDates.length ? { from: allDates[0], to: allDates[allDates.length - 1] } : null;
const bump = (d: string, key: 'articles' | 'events') => {
  const w = Math.floor(daysBetween(window!.from, d) / 7);
  const cur = eventsByWeek.get(w) ?? { articles: 0, events: 0 };
  cur[key]++;
  eventsByWeek.set(w, cur);
};

if (window) {
  for (const f of founders) {
    const stepDays: string[] = [];
    for (let d = window.from; d <= window.to; d = addDays(d, 1)) stepDays.push(d);
    const perAssumption = new Map<string, { threadDay: string | null; underPressureDay: string | null }>();
    for (const d of stepDays) {
      for (const a of readLedger(f.id, relate, d)) {
        const seen = perAssumption.get(a.id) ?? { threadDay: null, underPressureDay: null };
        const reportedToday = a.events.some((e) => e.effect === 'challenges' && day(e.firstReported) === d);
        if (!seen.threadDay && reportedToday && threadNote(a.events, 'challenges', d)) seen.threadDay = d;
        if (!seen.underPressureDay && a.verdict === 'under_pressure') seen.underPressureDay = d;
        perAssumption.set(a.id, seen);
      }
    }
    const last = readLedger(f.id, relate, window.to);
    for (const a of last) {
      const s = perAssumption.get(a.id)!;
      const articles = challenges.filter((c) => c.fid === f.id && c.aid === a.id);
      const events = a.events.filter((e) => e.effect === 'challenges');
      articles.forEach((c) => bump(day(c.at), 'articles'));
      events.forEach((e) => bump(day(e.firstReported), 'events'));
      rows.push({
        founder: f.id.replace('founder_real_', ''), assumption: a.statement.slice(0, 60), threadDay: s.threadDay, underPressureDay: s.underPressureDay,
        lead: s.threadDay && s.underPressureDay ? daysBetween(s.threadDay, s.underPressureDay) : null, articles: articles.length, events: events.length,
      });
    }
  }
}

const store = path.relative(process.cwd(), GRAPH_STORE) || GRAPH_STORE;
console.log(`As-of replay of ${store}, ${window ? `${window.from} to ${window.to} (${daysBetween(window.from, window.to) + 1} days)` : 'no reports'}\n`);
console.log('founder'.padEnd(18) + 'assumption'.padEnd(62) + 'thread fires'.padEnd(14) + 'under pressure'.padEnd(16) + 'lead (days)'.padEnd(13) + 'chall. articles  independent events');
for (const r of rows) {
  console.log(r.founder.padEnd(18) + r.assumption.padEnd(62) + (r.threadDay ?? '-').padEnd(14) + (r.underPressureDay ?? '-').padEnd(16) + (r.lead === null ? 'n/a' : String(r.lead)).padEnd(13) + `${String(r.articles).padStart(6)}${String(r.events).padStart(18)}`);
}
console.log('\nAlerts per week (all assumptions): naive = every challenging article, ours = independent events after merging echoes');
console.log('week starting'.padEnd(16) + 'naive'.padEnd(8) + 'ours');
const weeks = [...eventsByWeek.entries()].sort((x, y) => x[0] - y[0]);
for (const [w, v] of weeks) console.log(addDays(window!.from, w * 7).padEnd(16) + String(v.articles).padEnd(8) + v.events);
const naive = rows.reduce((n, r) => n + r.articles, 0);
const ours = rows.reduce((n, r) => n + r.events, 0);
console.log(`total: ${naive} naive alerts, ${ours} after merging echoes${naive ? ` (${Math.round((1 - ours / naive) * 100)}% fewer)` : ''}`);

const leads = rows.filter((r) => r.lead !== null);
const limits = [
  'Small store: a thread needs 3 earlier challenging reports spanning 14 days, and the store spans only a few days, so the thread sentence may never fire here.',
  'The verdict rule is our own (events weighted by outlets), so this measures how early it flags, not whether the flag is true.',
  'Few assumptions and no human labels; lead is positive when the thread sentence fired before the verdict went under pressure, negative when after.',
];
console.log(leads.length ? `\nLead times computed for ${leads.length} assumption(s).` : '\nNo assumption has both a thread firing and an under-pressure day, so no lead time can be reported from this store. None is invented.');
for (const l of limits) console.log(`Limit: ${l}`);
fs.writeFileSync(path.resolve(__dirname, '../eval/asof-results.json'), JSON.stringify({ store, ranAt: new Date().toISOString(), window, rows, alertsPerWeek: weeks.map(([w, v]) => ({ weekStarting: addDays(window!.from, w * 7), ...v })), limits }, null, 2) + '\n');
closeRelate();
